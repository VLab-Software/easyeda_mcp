/** Reads what the server needs to calculate routes and part positions. Read only. */
import { apiError, isRecord, optionalCall, toArray } from "./helpers.js";
import { assertDocumentTargetMatch, extractDocumentIdentity } from "./identity.js";
import { contourOf, readAll, readBoardCopper } from "./pcbPlanBoard.js";
import { clearancesFromRules, type CopperItem, type Point, type ShapeKind } from "./pcbPlanCheck.js";
import { isCopperLayer, readPrimitiveBounds, readState } from "./pcbNative.js";
import type { EasyEdaApi } from "./types.js";
import { withBox, type Box } from "../../src/pcb/geometry.js";
import type { PlacementModel } from "../../src/pcb/placer.js";
import type { BoardModel } from "../../src/pcb/router.js";

const KINDS: ShapeKind[] = [
  "Track",
  "SMD Pad",
  "TH Pad",
  "Via",
  "Fill Region/Teardrop",
  "Slot Region",
  "Board Outline"
];
const ALL_LAYERS = 12;
const NO_COMPONENTS = 2;
const MIL_PER_UNIT: Record<string, number> = { mil: 1, mm: 1 / 0.0254, inch: 1000 };

export interface PlanModel extends BoardModel {
  parts: PlacementModel["parts"];
  forbidden: PlacementModel["forbidden"];
  netWidths: Record<string, number>;
  /** Nets that have to be routed next to each other, which the router does not do. */
  pairNets: string[];
  ruleSource: string;
  notes: string[];
}

const round = (value: number): number => Math.round(value * 1e4) / 1e4;
const roundPoints = (points: Point[]): Point[] => points.map(([x, y]) => [round(x), round(y)]);
const text = (value: unknown): string => String(value ?? "");

/** A rule by its name, or the default rule of the group. */
function pickRule(group: unknown, name?: string): any {
  if (!isRecord(group)) return undefined;
  return name ? group[name] : Object.values(group).find((rule: any) => rule?.isSetDefault);
}

function trackRule(rules: any, name?: string): { min: number; preferred: number } | undefined {
  const rule = pickRule(rules?.config?.Physics?.Track, name);
  const scale = MIL_PER_UNIT[text(rule?.unit)];
  const widths: any[] = isRecord(rule?.form?.data) ? Object.values(rule.form.data) : [];
  const [min, preferred] = ["minValue", "defaultValue"].map((field) =>
    Math.max(...widths.map((width) => Number(width?.[field])).filter(Number.isFinite))
  );
  if (!scale || !(min > 0) || !(preferred > 0)) return undefined;
  return { min: round(min * scale), preferred: round(Math.max(min, preferred) * scale) };
}

function viaRule(rules: any): { diameter: number; holeDiameter: number } | undefined {
  const rule = pickRule(rules?.config?.Physics?.["Via Size"]);
  const scale = MIL_PER_UNIT[text(rule?.unit)];
  const [diameter, hole] = [Number(rule?.form?.viaOuterdiameterDefault), Number(rule?.form?.viaInnerdiameterDefault)];
  if (!scale || !(diameter > hole) || !(hole > 0)) return undefined;
  return { diameter: round(diameter * scale), holeDiameter: round(hole * scale) };
}

/** Signal layers from top to bottom. Inner planes carry one net each and are not for tracks. */
async function signalLayers(eda: EasyEdaApi): Promise<number[]> {
  const count = Number(await optionalCall(() => eda.pcb_Layer?.getTheNumberOfCopperLayers?.()));
  const inner = Array.from({ length: Math.max(0, (count || 2) - 2) }, (_, index) => 15 + index);
  const planes = new Set(
    toArray(await optionalCall(() => eda.pcb_Layer?.getAllLayers?.()))
      .filter((layer: any) => layer?.type === "PLANE")
      .map((layer: any) => Number(layer.id))
  );
  return count === 1 ? [1] : [1, ...inner.filter((id) => !planes.has(id)), 2];
}

async function readParts(eda: EasyEdaApi, pads: CopperItem[]): Promise<PlacementModel["parts"]> {
  const parts: PlacementModel["parts"] = [];
  for (const raw of await readAll(eda.pcb_PrimitiveComponent)) {
    const read = (field: string): any => readState(raw, `getState_${field[0].toUpperCase()}${field.slice(1)}`, field);
    const id = text(read("primitiveId"));
    const own = pads.filter((pad) => pad.owner === id).map(withBox);
    const [x, y] = [Number(read("x")), Number(read("y"))];
    const bounds = await readPrimitiveBounds(eda, id);
    const boxes: Box[] = own.map((pad) => pad.box);
    if (bounds) boxes.push([bounds.minX, bounds.minY, bounds.maxX, bounds.maxY]);
    if (boxes.length === 0) boxes.push([x, y, x, y]);
    parts.push({
      designator: text(read("designator")),
      x,
      y,
      rotation: Number(read("rotation")) || 0,
      layer: Number(read("layer")),
      locked: Boolean(read("primitiveLock")),
      box: [
        round(Math.min(...boxes.map((box) => box[0]))),
        round(Math.min(...boxes.map((box) => box[1]))),
        round(Math.max(...boxes.map((box) => box[2]))),
        round(Math.max(...boxes.map((box) => box[3])))
      ],
      pads: own.map((pad) => ({
        net: pad.net,
        x: round((pad.box[0] + pad.box[2]) / 2),
        y: round((pad.box[1] + pad.box[3]) / 2),
        through: pad.layer === ALL_LAYERS
      }))
    });
  }
  return parts;
}

export async function readPcbPlanModel(api: () => EasyEdaApi, params: Record<string, any>): Promise<PlanModel> {
  const eda = api();
  const target = extractDocumentIdentity(
    await optionalCall(() => eda.dmt_SelectControl?.getCurrentDocumentInfo?.()),
    undefined,
    "native_api"
  );
  if (params.target) assertDocumentTargetMatch(params.target, target);
  if (target.documentType && target.documentType !== "pcb" && target.documentType !== "unknown") {
    throw apiError("wrong_document", "Calculating routes or positions needs an active PCB document.");
  }

  const copper = await readBoardCopper(eda);
  const notes = [...copper.notChecked];
  // What cannot be read exactly is kept free as a whole, and so is text on a copper layer.
  const obstacles: CopperItem[] = [];
  const blockedAreas: BoardModel["keepouts"] = [];
  const strings = (await readAll(eda.pcb_PrimitiveString))
    .map((raw) => ({
      id: text(readState(raw, "getState_PrimitiveId", "primitiveId")),
      layer: Number(readState(raw, "getState_Layer", "layer"))
    }))
    .filter(({ layer }) => isCopperLayer(layer));
  for (const { id, layer, keepout } of [
    ...copper.unsupported,
    ...strings.map((item) => ({ ...item, keepout: false }))
  ]) {
    const bounds = await readPrimitiveBounds(eda, id);
    if (!bounds) {
      throw apiError(
        "unsupported_shape",
        `The size of primitive ${id} on layer ${layer} could not be read, so a route could cross it.`
      );
    }
    const polygon: Point[] = [
      [bounds.minX, bounds.minY],
      [bounds.maxX, bounds.minY],
      [bounds.maxX, bounds.maxY],
      [bounds.minX, bounds.maxY]
    ];
    if (keepout) blockedAreas.push({ layer, polygon });
    else {
      obstacles.push({
        kind: layer === ALL_LAYERS ? "TH Pad" : "SMD Pad",
        net: "",
        layer,
        label: `obstacle ${id}`,
        fresh: false,
        points: polygon,
        closed: true,
        radius: 0
      });
    }
  }
  const pours: BoardModel["pours"] = [];
  for (const raw of await readAll(eda.pcb_PrimitivePour)) {
    const layer = Number(readState(raw, "getState_Layer", "layer"));
    const net = text(readState(raw, "getState_Net", "net"));
    const polygon = contourOf(raw, "getState_ComplexPolygon", "complexPolygon");
    if (!net || !isCopperLayer(layer)) continue;
    if (polygon) pours.push({ net, layer, polygon: roundPoints(polygon) });
    else notes.push(`copper zone ${net}: its outline has an unsupported form, so it is not used as a connection`);
  }
  const forbidden: PlanModel["forbidden"] = [];
  for (const raw of await readAll(eda.pcb_PrimitiveRegion)) {
    const types = toArray(readState(raw, "getState_RuleType", "ruleType")).map(Number);
    if (!types.includes(NO_COMPONENTS)) continue;
    const polygon = contourOf(raw, "getState_ComplexPolygon", "complexPolygon");
    if (polygon) forbidden.push({ layer: Number(readState(raw, "getState_Layer", "layer")), polygon });
    else notes.push("an area without components has an unsupported form");
  }
  for (const item of copper.after) {
    if (item.kind === "Slot Region") forbidden.push({ layer: ALL_LAYERS, polygon: item.points });
    // A pad that belongs to no part, such as a test point, stays where it is.
    if (item.pad && !item.owner) {
      const [left, bottom, right, top] = withBox(item).box;
      const polygon: Point[] = [
        [left, bottom],
        [right, bottom],
        [right, top],
        [left, top]
      ];
      forbidden.push({ layer: item.layer, polygon });
    }
  }

  const rules = await optionalCall(() => eda.pcb_Drc?.getCurrentRuleConfiguration?.());
  const clearances = clearancesFromRules(rules);
  if (!clearances.known) notes.push(clearances.source);
  const tableOf = (rule: ReturnType<typeof clearancesFromRules>): number[][] =>
    KINDS.map((a) => KINDS.map((b) => round(rule.between(a, b))));
  const tables = [tableOf(clearances)];
  const tableIndex = new Map<string, number>();
  const netTables: Record<string, number> = {};
  const netWidths: Record<string, number> = {};
  for (const rule of toArray(await optionalCall(() => eda.pcb_Drc?.getNetRules?.()))) {
    if (!isRecord(rule)) continue;
    const net = text(rule.name);
    const [spacing, track] = [rule["Safe Spacing"], rule.Track];
    if (typeof spacing === "string" && spacing && spacing !== "default") {
      const own = clearancesFromRules(rules, spacing);
      if (!own.known) notes.push(`net ${net}: its spacing rule "${spacing}" could not be read`);
      else {
        if (!tableIndex.has(spacing)) tableIndex.set(spacing, tables.push(tableOf(own)) - 1);
        netTables[net] = tableIndex.get(spacing)!;
      }
    }
    if (typeof track === "string" && track && track !== "default") {
      const own = trackRule(rules, track);
      if (own) netWidths[net] = own.preferred;
      else notes.push(`net ${net}: its track rule "${track}" could not be read`);
    }
  }
  const track = trackRule(rules);
  const via = viaRule(rules);
  if (!track) notes.push("the track width rule could not be read, so 6 to 10 mil is used");
  if (!via) notes.push("the via size rule could not be read, so 24/12 mil is used");
  const pairs = await optionalCall(() => eda.pcb_Drc?.getAllDifferentialPairs?.());
  const pairList: any[] = Array.isArray(pairs) ? pairs : isRecord(pairs) ? Object.values(pairs) : [];

  return {
    items: [...copper.after, ...obstacles].map((item) => ({
      ...item,
      points: roundPoints(item.points),
      radius: round(item.radius)
    })),
    outline: copper.outline.map(roundPoints),
    keepouts: [...copper.keepouts, ...blockedAreas].map(({ layer, polygon }) => ({
      layer,
      polygon: roundPoints(polygon)
    })),
    pours,
    layers: await signalLayers(eda),
    clearances: { kinds: KINDS, tables, netTables, holeToHole: round(clearances.holeToHole) },
    track: track ?? { min: 6, preferred: 10 },
    via: via ?? { diameter: 24, holeDiameter: 12 },
    parts: await readParts(eda, copper.after),
    forbidden: forbidden.map(({ layer, polygon }) => ({ layer, polygon: roundPoints(polygon) })),
    netWidths,
    pairNets: pairList.flatMap((pair) => [text(pair?.positiveNet), text(pair?.negativeNet)]).filter(Boolean),
    ruleSource: clearances.source,
    notes: [...new Set(notes)].slice(0, 50)
  };
}
