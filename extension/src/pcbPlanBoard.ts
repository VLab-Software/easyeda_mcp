import { isRecord, optionalCall, toArray } from "./helpers.js";
import { isCopperLayer, readPrimitiveBounds, readState, toComponentLayer } from "./pcbNative.js";
import {
  ALL_LAYERS,
  arcPoints,
  checkPlan,
  clearancesFromRules,
  parseContour,
  type CopperItem,
  type Keepout,
  type PlanReport,
  type Point
} from "./pcbPlanCheck.js";
import type { EasyEdaApi } from "./types.js";

const NO_WIRES = 5;
const OUTLINE_LAYER = 11;

/** Operations whose result can break a clearance or a connection. */
const CHECKED_TYPES = new Set([
  "moveComponent",
  "rotateComponent",
  "flipComponent",
  "createTrack",
  "modifyTrack",
  "deleteTrack",
  "createVia",
  "modifyVia",
  "deleteVia",
  "createPad",
  "createArc",
  "createLine",
  "createCopperZone",
  "createKeepout"
]);

export type PlanCheck =
  | ({ state: "checked"; clearanceSource: string; notChecked: string[] } & PlanReport)
  | { state: "unavailable"; reason: string };

const text = (value: unknown): string => String(value ?? "");
const idOf = (raw: unknown): string => text(readState(raw, "getState_PrimitiveId", "primitiveId"));
const netOf = (raw: unknown): string => text(readState(raw, "getState_Net", "net"));
const layerOf = (raw: unknown): number => Number(readState(raw, "getState_Layer", "layer"));
const num = (raw: unknown, field: string): number =>
  Number(readState(raw, `getState_${field[0].toUpperCase()}${field.slice(1)}`, field));

export async function readAll(api: any): Promise<unknown[]> {
  return typeof api?.getAll === "function" ? toArray(await api.getAll()) : [];
}

function rotate([x, y]: Point, degrees: number): Point {
  const a = (degrees * Math.PI) / 180;
  return [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
}

export function planLayer(value: unknown, fallback: number): number {
  if (value === undefined) return fallback;
  const id = Number(value);
  if (Number.isFinite(id)) return id;
  try {
    return toComponentLayer(value);
  } catch {
    return Number.NaN;
  }
}

const shown = (value: number): number => Math.round(value * 100) / 100;

type Route = { net: string; layer: number; width: number; points: Point[] };

const trackItem = (route: Route, fresh: boolean): CopperItem => {
  const [start, end] = [route.points[0], route.points[route.points.length - 1]];
  return {
    kind: "Track",
    net: route.net,
    layer: route.layer,
    label: `track ${route.net || "(no net)"} (${start.map(shown).join(", ")}) to (${end.map(shown).join(", ")})`,
    fresh,
    points: route.points,
    closed: false,
    radius: route.width / 2
  };
};

const viaItem = (
  via: { net: string; x: number; y: number; diameter: number; holeDiameter: number },
  fresh: boolean
): CopperItem => ({
  kind: "Via",
  net: via.net,
  layer: ALL_LAYERS,
  label: `via ${via.net || "(no net)"} (${shown(via.x)}, ${shown(via.y)})`,
  fresh,
  points: [[via.x, via.y]],
  closed: false,
  radius: via.diameter / 2,
  hole: { x: via.x, y: via.y, radius: via.holeDiameter / 2 }
});

type PadSource = {
  id: string;
  number: string;
  net: string;
  layer: number;
  x: number;
  y: number;
  rotation: number;
  shape: unknown;
  hole: unknown;
};

function padItem(pad: PadSource, name: string, owner: string | undefined, fresh: boolean): CopperItem | undefined {
  const [type, w, h, corner] = toArray(pad.shape) as [string, number, number, number | undefined];
  const at = (dx: number, dy: number): Point => {
    const [x, y] = rotate([dx, dy], pad.rotation);
    return [pad.x + x, pad.y + y];
  };
  const [holeType, holeWidth, holeHeight] = toArray(pad.hole) as [string, number, number | undefined];
  const base = {
    kind: (pad.layer === ALL_LAYERS ? "TH Pad" : "SMD Pad") as CopperItem["kind"],
    net: pad.net,
    layer: pad.layer,
    label: name,
    fresh,
    pad: true,
    owner,
    // A slot has no single radius, so only round holes are compared.
    ...(holeType && Number(holeWidth) > 0 && Number(holeHeight ?? holeWidth) === Number(holeWidth)
      ? { hole: { x: pad.x, y: pad.y, radius: Number(holeWidth) / 2 } }
      : {})
  };
  if (type === "POLYGON") {
    // The points are positions on the board, already turned with the pad.
    const points = parseContour(toArray(pad.shape)[1]);
    return points && points.length > 3 ? { ...base, points: points.slice(0, -1), closed: true, radius: 0 } : undefined;
  }
  if (type === "NGON" && w > 0) return { ...base, points: [at(0, 0)], closed: false, radius: w / 2 };
  if (!(w > 0) || !(h > 0)) return undefined;
  if (type === "OVAL" || (type === "ELLIPSE" && w === h)) {
    const half = Math.abs(w - h) / 2;
    const points = half === 0 ? [at(0, 0)] : w > h ? [at(-half, 0), at(half, 0)] : [at(0, -half), at(0, half)];
    return { ...base, points, closed: false, radius: Math.min(w, h) / 2 };
  }
  if (type === "RECT" || type === "ELLIPSE") {
    // Rounded corners: a smaller rectangle with the corner radius around it.
    const r = type === "RECT" ? Math.max(0, Math.min(Number(corner) || 0, w / 2 - 0.01, h / 2 - 0.01)) : 0;
    const [x, y] = [w / 2 - r, h / 2 - r];
    return { ...base, points: [at(-x, -y), at(x, -y), at(x, y), at(-x, y)], closed: true, radius: r };
  }
  return undefined;
}

export function contourOf(raw: unknown, getter: string, field: string): Point[] | undefined {
  const value: any = readState(raw, getter, field);
  if (Array.isArray(value)) return parseContour(value);
  return isRecord(value) ? parseContour((value as any).getSource?.() ?? value.polygon) : undefined;
}

function segmentPath(op: Record<string, any>): Point[] {
  if (!Array.isArray(op.points) || op.points.length < 4) {
    return [
      [Number(op.startX), Number(op.startY)],
      [Number(op.endX), Number(op.endY)]
    ];
  }
  const path: Point[] = [];
  for (let i = 0; i + 1 < op.points.length; i += 2) path.push([Number(op.points[i]), Number(op.points[i + 1])]);
  return path;
}

type Placement = { x: number; y: number; rotation: number };

export interface BoardCopper {
  before: CopperItem[];
  after: CopperItem[];
  touched: Set<string>;
  outline: Point[][];
  keepouts: Keepout[];
  pourNets: Set<string>;
  notChecked: Set<string>;
  unknownNets: Set<string>;
  /** Copper, keepouts and pads whose form is not known. */
  unsupported: Array<{ id: string; layer: number; keepout?: boolean }>;
}

/** Reads the copper of the board, as it is now and as the operations leave it. */
export async function readBoardCopper(
  eda: EasyEdaApi,
  operations: Array<Record<string, any>> = []
): Promise<BoardCopper> {
  const notChecked = new Set<string>();
  const before: CopperItem[] = [];
  const after: CopperItem[] = [];
  const touched = new Set<string>();
  const outline: Point[][] = [];
  const keepouts: Keepout[] = [];
  const pourNets = new Set<string>();
  /** Nets with a pad whose place or shape is not known, so their connections cannot be judged. */
  const unknownNets = new Set<string>();

  const unsupported: BoardCopper["unsupported"] = [];

  const removed = new Set<string>();
  const changed = new Map<string, Record<string, any>>();
  for (const op of operations) {
    if (op.type === "deleteTrack" || op.type === "deleteVia") for (const id of op.primitiveIds) removed.add(id);
    if (op.type === "modifyTrack" || op.type === "modifyVia") changed.set(op.primitiveId, op);
  }

  // Existing tracks, arcs and vias, with the changes of the plan.
  const readRoute = (raw: unknown, isArc: boolean, edit: Record<string, any> = {}): Route => {
    const value = (field: string): number => Number(edit[field] ?? num(raw, field));
    const [start, end]: Point[] = [
      [value("startX"), value("startY")],
      [value("endX"), value("endY")]
    ];
    return {
      net: text(edit.net ?? netOf(raw)),
      layer: planLayer(edit.layer, layerOf(raw)),
      width: value("lineWidth"),
      points: isArc ? arcPoints(start, end, value("arcAngle")) : [start, end]
    };
  };
  const place = (raw: unknown, make: (edit?: Record<string, any>) => CopperItem): void => {
    const id = idOf(raw);
    const locked = Boolean(readState(raw, "getState_PrimitiveLock", "primitiveLock"));
    const original = { ...make(), id, locked };
    before.push(original);
    const edit = changed.get(id);
    if (removed.has(id)) touched.add(original.net);
    else if (edit) {
      const next = make(edit);
      after.push({ ...next, fresh: true });
      touched.add(original.net).add(next.net);
    } else after.push(original);
  };
  for (const [api, isArc] of [
    [eda.pcb_PrimitiveLine ?? eda.pcb_PrimitiveTrack, false],
    [eda.pcb_PrimitiveArc, true]
  ] as const) {
    for (const raw of await readAll(api)) {
      const route = readRoute(raw, isArc);
      if (route.layer === OUTLINE_LAYER) outline.push(route.points);
      else if (isCopperLayer(route.layer))
        place(raw, (edit) => ({ ...trackItem(readRoute(raw, isArc, edit), false), ...(isArc ? { arc: true } : {}) }));
    }
  }
  for (const raw of await readAll(eda.pcb_PrimitiveVia)) {
    place(raw, (edit = {}) =>
      viaItem(
        {
          net: text(edit.net ?? netOf(raw)),
          x: Number(edit.x ?? num(raw, "x")),
          y: Number(edit.y ?? num(raw, "y")),
          diameter: Number(edit.diameter ?? num(raw, "diameter")),
          holeDiameter: Number(edit.holeDiameter ?? num(raw, "holeDiameter"))
        },
        false
      )
    );
  }

  // Pads, which follow their component when the plan moves it.
  const components = (await readAll(eda.pcb_PrimitiveComponent)).map((raw) => ({
    id: idOf(raw),
    designator: text(readState(raw, "getState_Designator", "designator")),
    layer: layerOf(raw),
    placement: { x: num(raw, "x"), y: num(raw, "y"), rotation: num(raw, "rotation") || 0 }
  }));
  const moves = new Map<string, Placement>();
  const flipped = new Set<string>();
  for (const op of operations) {
    if (!["moveComponent", "rotateComponent", "flipComponent"].includes(op.type)) continue;
    const wanted = text(op.component).toLowerCase();
    const component = components.find((c) => c.id.toLowerCase() === wanted || c.designator.toLowerCase() === wanted);
    if (!component) {
      notChecked.add(`${text(op.component)}: the component was not found`);
      continue;
    }
    const current = moves.get(component.id) ?? component.placement;
    if (op.type === "flipComponent" || (op.layer !== undefined && planLayer(op.layer, 0) !== component.layer)) {
      flipped.add(component.id);
      notChecked.add(`${component.designator}: its pads after changing sides`);
    }
    const moved = op.type === "moveComponent" ? op : {};
    moves.set(component.id, {
      x: Number(moved.x ?? current.x),
      y: Number(moved.y ?? current.y),
      rotation: Number(op.rotation ?? current.rotation)
    });
  }
  for (const raw of await readAll(eda.pcb_PrimitivePad)) {
    const pad: PadSource = {
      id: idOf(raw),
      number: text(readState(raw, "getState_PadNumber", "padNumber")),
      net: netOf(raw),
      layer: layerOf(raw),
      x: num(raw, "x"),
      y: num(raw, "y"),
      rotation: num(raw, "rotation") || 0,
      shape: readState(raw, "getState_Pad", "pad"),
      hole: readState(raw, "getState_Hole", "hole")
    };
    const parent = text(readState(raw, "getState_ParentComponentPrimitiveId", "parentComponentPrimitiveId"));
    // The id of a component's pad starts with the id of the component.
    const component = components.find((c) => c.id && (c.id === parent || pad.id.startsWith(c.id)));
    const name = `${component?.designator || "pad"}${component?.designator ? "." : " "}${pad.number}`;
    let item = padItem(pad, name, component?.id, false);
    if (item && toArray(pad.shape)[0] === "POLYGON") {
      const bounds = await readPrimitiveBounds(eda, pad.id);
      const [xs, ys] = [item.points.map((p) => p[0]), item.points.map((p) => p[1])];
      const middle = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
      const wanted = bounds && [(bounds.minX + bounds.maxX) / 2, (bounds.minY + bounds.maxY) / 2];
      if (wanted && Math.hypot(middle[0] - wanted[0], middle[1] - wanted[1]) > 2) item = undefined;
    }
    if (!item) {
      unsupported.push({ id: pad.id, layer: pad.layer });
      notChecked.add(`${name}: its pad shape is not supported`);
      unknownNets.add(pad.net);
      continue;
    }
    if (toArray(readState(raw, "getState_SpecialPad", "specialPad")).length > 0) {
      notChecked.add(`${name}: its pad has another shape on some layers`);
    }
    before.push(item);
    const move = component && moves.get(component.id);
    if (!component || !move) after.push(item);
    else {
      touched.add(pad.net);
      if (flipped.has(component.id)) {
        unknownNets.add(pad.net);
        continue;
      }
      const { placement } = component;
      const turn = move.rotation - placement.rotation;
      const [dx, dy] = rotate([pad.x - placement.x, pad.y - placement.y], turn);
      const shape = toArray(pad.shape);
      const moved = {
        ...pad,
        ...(shape[0] === "POLYGON"
          ? {
              shape: [
                "POLYGON",
                item.points.concat([item.points[0]]).flatMap(([px, py]) => {
                  const [ox, oy] = rotate([px - placement.x, py - placement.y], turn);
                  return [move.x + ox, move.y + oy];
                })
              ]
            }
          : {}),
        x: move.x + dx,
        y: move.y + dy,
        rotation: pad.rotation + turn
      };
      const next = padItem(moved, name, component.id, true);
      if (next) after.push(next);
    }
  }

  // Copper areas, forbidden areas and the board outline.
  for (const raw of await readAll(eda.pcb_PrimitiveFill)) {
    const layer = layerOf(raw);
    if (!isCopperLayer(layer) && layer !== ALL_LAYERS) continue;
    const points = contourOf(raw, "getState_ComplexPolygon", "complexPolygon");
    if (!points) {
      unsupported.push({ id: idOf(raw), layer });
      notChecked.add("a fill with holes or an unsupported form");
      continue;
    }
    // A fill on all layers is a cut-out, for example a mounting hole.
    const slot = layer === ALL_LAYERS;
    const net = netOf(raw);
    const fill: CopperItem = {
      kind: slot ? "Slot Region" : "Fill Region/Teardrop",
      net,
      layer,
      label: slot ? "cut-out" : `fill ${net || "(no net)"}`,
      fresh: false,
      points,
      closed: true,
      radius: 0
    };
    before.push(fill);
    after.push(fill);
  }
  const forbidsTracks = (ruleType: unknown): boolean => toArray(ruleType).map(Number).includes(NO_WIRES);
  for (const raw of await readAll(eda.pcb_PrimitiveRegion)) {
    if (!forbidsTracks(readState(raw, "getState_RuleType", "ruleType"))) continue;
    const polygon = contourOf(raw, "getState_ComplexPolygon", "complexPolygon");
    if (polygon) keepouts.push({ layer: layerOf(raw), polygon, fresh: false });
    else {
      unsupported.push({ id: idOf(raw), layer: layerOf(raw), keepout: true });
      notChecked.add("a keepout area with holes or an unsupported form");
    }
  }
  for (const raw of await readAll(eda.pcb_PrimitivePolyline)) {
    if (layerOf(raw) !== OUTLINE_LAYER) continue;
    const points = contourOf(raw, "getState_Polygon", "polygon");
    if (points) outline.push(points);
    else notChecked.add("a board outline with an unsupported form");
  }
  if (outline.length === 0) notChecked.add("the distance to the board edge, because no usable outline was found");
  for (const raw of await readAll(eda.pcb_PrimitivePour)) pourNets.add(netOf(raw));
  pourNets.delete("");

  // What the plan adds.
  operations.forEach((op, index) => {
    const net = text(op.net);
    if (["createTrack", "createLine", "createArc"].includes(op.type)) {
      const layer = planLayer(op.layer, op.type === "createLine" ? 3 : 1);
      if (Number.isNaN(layer)) notChecked.add(`operations[${index}]: layer "${text(op.layer)}" was not recognized`);
      if (!isCopperLayer(layer)) return;
      const width = Number(op.lineWidth ?? 10);
      const path = segmentPath(op);
      touched.add(net);
      if (op.type === "createArc") {
        const points = arcPoints(path[0], path[1], Number(op.arcAngle));
        after.push(trackItem({ net, layer, width, points }, true));
        return;
      }
      for (let i = 1; i < path.length; i++) {
        after.push(trackItem({ net, layer, width, points: [path[i - 1], path[i]] }, true));
      }
    } else if (op.type === "createVia") {
      touched.add(net);
      const [x, y] = [Number(op.x), Number(op.y)];
      after.push(
        viaItem({ net, x, y, diameter: Number(op.diameter ?? 24), holeDiameter: Number(op.holeDiameter ?? 12) }, true)
      );
    } else if (op.type === "createPad") {
      touched.add(net);
      const name = `pad ${text(op.padNumber ?? "1")}`;
      const pad = {
        id: "",
        number: "",
        net,
        layer: planLayer(op.layer, ALL_LAYERS),
        x: Number(op.x),
        y: Number(op.y),
        rotation: Number(op.rotation ?? 0),
        shape: op.padShape,
        hole: op.hole
      };
      const item = padItem(pad, name, undefined, true);
      if (item) after.push(item);
      else notChecked.add(`operations[${index}]: the shape of the new pad is not given or not supported`);
    } else if (op.type === "createCopperZone") {
      pourNets.add(net);
      touched.add(net);
    } else if (op.type === "createKeepout" && forbidsTracks(op.ruleType)) {
      const polygon = parseContour(op.polygon);
      if (polygon) keepouts.push({ layer: planLayer(op.layer, 1), polygon, fresh: true });
      else notChecked.add(`operations[${index}]: the outline of the new keepout area`);
    }
  });

  return { before, after, touched, outline, keepouts, pourNets, notChecked, unknownNets, unsupported };
}

async function buildCheck(eda: EasyEdaApi, operations: Array<Record<string, any>>): Promise<PlanCheck> {
  const { before, after, touched, outline, keepouts, pourNets, notChecked, unknownNets } = await readBoardCopper(
    eda,
    operations
  );
  const rules = await optionalCall(() => eda.pcb_Drc?.getCurrentRuleConfiguration?.());
  const clearances = clearancesFromRules(rules);
  for (const rule of toArray(await optionalCall(() => eda.pcb_Drc?.getNetRules?.()))) {
    if (!isRecord(rule) || !touched.has(text(rule.name))) continue;
    const spacing = rule["Safe Spacing"];
    if (spacing && spacing !== "default") {
      notChecked.add(`net ${text(rule.name)}: its own spacing rule "${text(spacing)}"; the default one was used`);
    }
  }
  for (const net of unknownNets) {
    if (net && touched.delete(net)) notChecked.add(`net ${net}: its connections, because of one of its pads`);
  }
  return {
    state: "checked",
    ...checkPlan({ before, after, keepouts, outline, touchedNets: touched, pourNets }, clearances),
    clearanceSource: clearances.source,
    notChecked: [...notChecked].slice(0, 50)
  };
}

/** Undefined when nothing in the plan can break a clearance or a connection. A failed check never blocks the preview. */
export async function checkPcbPlan(
  eda: EasyEdaApi,
  operations: Array<Record<string, any>>
): Promise<PlanCheck | undefined> {
  if (!operations.some((op) => CHECKED_TYPES.has(op.type))) return undefined;
  try {
    return await buildCheck(eda, operations);
  } catch (error) {
    return { state: "unavailable", reason: error instanceof Error ? error.message : String(error) };
  }
}

/** One sentence for the preview. It never says that the board is free of errors: that is up to the DRC. */
export function describePlanCheck(check: PlanCheck | undefined): string {
  if (!check) return "";
  if (check.state === "unavailable") return ` The routing check could not run: ${check.reason}.`;
  const broken = check.openNets.filter((net) => net.islands > net.islandsBefore).length;
  const findings = [
    check.violationCount > 0 ? `${check.violationCount} spacing violation(s)` : "",
    check.openNets.length > 0
      ? `${check.openNets.length} net(s) still open${broken > 0 ? `, ${broken} of them opened by this change` : ""}`
      : "",
    check.looseCopper.length > 0 ? `${check.looseCopper.length} piece(s) of copper not connected to any pad` : ""
  ].filter(Boolean);
  const partial = check.notChecked.length > 0 ? ` ${check.notChecked.length} item(s) could not be checked.` : "";
  return findings.length > 0
    ? ` WARNING, routing check: ${findings.join("; ")}. See 'check'.${partial}`
    : ` The routing check found no problem.${partial}`;
}
