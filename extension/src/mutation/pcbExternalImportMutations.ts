import { runInCommandGroup } from "../commandGroup.js";
import { createPcbSegment, isCopperLayer, MM_PER_MIL, readState } from "../pcbNative.js";
import { checkPcbPlan, describePlanCheck, type PlanCheck } from "../pcbPlanBoard.js";
import { readSpecctraSession, sessionOffset, type SessionPlacement } from "./specctraSession.js";
import { apiError, isRecord, numeric, optionalCall, toArray } from "../helpers.js";
import { settleTracks, type Joint } from "../../../src/pcb/joints.js";
import { assertDocumentTargetMatch, extractDocumentIdentity } from "../identity.js";
import { extensionMutations } from "./mutationManager.js";
import type { EasyEdaApi } from "../types.js";

export type ExternalImportFormat =
  "specctra_ses" | "easyeda_router_json" | "easyeda_layout_json" | "dxf" | "calculated";

export interface ParsedTrackSegment {
  net: string;
  layer: number | string;
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  width: number;
}

export interface ParsedVia {
  net: string;
  x: number;
  y: number;
  diameter: number;
  hole: number;
}

export interface ParsedPlacement {
  designator: string;
  x: number;
  y: number;
  rotation?: number;
  layer?: number | string;
}

export interface ParsedLineEntity {
  layer: number | string;
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  entityType: "LINE" | "LWPOLYLINE" | "POLYLINE" | "ARC" | "CIRCLE";
}

export interface ParsedExternalData {
  format: ExternalImportFormat;
  tracks: ParsedTrackSegment[];
  vias: ParsedVia[];
  placements: ParsedPlacement[];
  lines: ParsedLineEntity[];
  nets: string[];
  layers: string[];
  boundingBox: {
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
  };
  totalPrimitives: number;
  /** Specctra only: where the parts were when the board was exported. */
  sessionPlacements?: SessionPlacement[];
  skippedWires?: number;
}

/** Routes and part positions that the server calculated, in mil. */
export interface CalculatedPlan {
  tracks?: Array<{ net: string; layer: number; width: number; points: Array<[number, number]> }>;
  vias?: Array<{ net: string; x: number; y: number; diameter: number; holeDiameter: number }>;
  placements?: Array<{ designator: string; x: number; y: number; rotation: number }>;
  /** Routes that the plan replaces. */
  remove?: Partial<OldRoutes>;
}

export interface PrepareExternalImportParams {
  plan?: CalculatedPlan;
  format?: ExternalImportFormat;
  content?: string;
  filePath?: string;
  targetLayer?: number | string;
  defaultNet?: string;
  layerMapping?: Record<string, number | string>;
  netMapping?: Record<string, string>;
  /** Unit of the JSON and DXF coordinates. DXF files that declare their unit do not need it. */
  unit?: ImportUnit;
  /** Specctra only: delete the other unlocked routes of the nets in the file. */
  replaceExistingRoutes?: boolean;
  dryRunOnly?: boolean;
  target?: Record<string, unknown>;
  timeoutMs?: number;
}

const MM_PER_UNIT = { mm: 1, mil: MM_PER_MIL, inch: 25.4 };
export type ImportUnit = keyof typeof MM_PER_UNIT;

function scaleParsed(data: ParsedExternalData, factor: number): ParsedExternalData {
  if (factor === 1) return data;
  const scale = <T extends object>(item: T, keys: string[]): T => {
    const copy: Record<string, any> = { ...item };
    for (const key of keys) if (typeof copy[key] === "number") copy[key] *= factor;
    return copy as T;
  };
  const ends = ["startX", "startY", "endX", "endY"];
  return {
    ...data,
    tracks: data.tracks.map((item) => scale(item, [...ends, "width"])),
    vias: data.vias.map((item) => scale(item, ["x", "y", "diameter", "hole"])),
    placements: data.placements.map((item) => scale(item, ["x", "y"])),
    lines: data.lines.map((item) => scale(item, ends)),
    boundingBox: scale(data.boundingBox, ["minX", "minY", "maxX", "maxY"])
  };
}

/** Millimetres per DXF unit, from the $INSUNITS header (1 inch, 4 mm, 5 cm, 6 m, 9 mil). */
function dxfDeclaredScale(content: string): number | undefined {
  const code = content.match(/\$INSUNITS\s+70\s+(\d+)/)?.[1];
  return ({ "1": 25.4, "4": 1, "5": 10, "6": 1000, "9": MM_PER_MIL } as Record<string, number>)[code ?? ""];
}

/**
 * Normalizes layer names to EasyEDA Pro layer IDs
 */
export function resolveLayerId(
  rawLayer: string | number | undefined,
  mapping?: Record<string, number | string>,
  defaultLayer: number | string = 1
): number | string {
  if (rawLayer === undefined || rawLayer === null) return defaultLayer;
  if (mapping && typeof rawLayer === "string" && mapping[rawLayer] !== undefined) {
    return mapping[rawLayer];
  }
  if (typeof rawLayer === "number") return rawLayer;

  const lower = String(rawLayer).trim().toLowerCase();
  if (lower === "top" || lower === "toplayer" || lower === "f.cu" || lower === "1") return 1;
  if (lower === "bottom" || lower === "bottomlayer" || lower === "b.cu" || lower === "2") return 2;
  // Inner copper layers start at 15 (3 and 4 are the silkscreens).
  const inner = lower.match(/^(?:inner(?:layer)?\s*|in)(\d+)(?:\.cu)?$/);
  if (inner && Number(inner[1]) >= 1 && Number(inner[1]) <= 32) return 14 + Number(inner[1]);
  if (lower === "border" || lower === "boardoutline" || lower === "edge.cuts" || lower === "11") return 11;
  if (lower === "mechanical" || lower === "dimension") return 14;

  const parsedNum = Number(rawLayer);
  return Number.isFinite(parsedNum) ? parsedNum : defaultLayer;
}

/**
 * Parses Specctra SES (Session) routing text
 */
export function parseSpecctraSes(
  content: string,
  layerMapping?: Record<string, number | string>,
  netMapping?: Record<string, string>
): ParsedExternalData {
  const session = readSpecctraSession(content);
  const unknownLayers = new Set<string>();
  const layerOf = (name: string): number | string => {
    const layer = resolveLayerId(name, layerMapping, "");
    if (layer === "") unknownLayers.add(name);
    return layer;
  };
  const netOf = (name: string): string => netMapping?.[name] ?? name;

  const tracks: ParsedTrackSegment[] = session.tracks.flatMap((track) => {
    const layer = layerOf(track.layer);
    return track.points.slice(1).map(([endX, endY], index) => ({
      net: netOf(track.net),
      layer,
      startX: track.points[index][0],
      startY: track.points[index][1],
      endX,
      endY,
      width: track.width > 0 ? track.width : 0.25
    }));
  });
  if (unknownLayers.size > 0) {
    throw apiError(
      "unknown_layer",
      `These layers of the file were not recognized: ${[...unknownLayers].join(", ")}. Map them with 'layerMapping', for example { "${[...unknownLayers][0]}": 1 }.`
    );
  }
  // The file gives the size of a via but not of its hole, so the hole is half of it.
  const vias: ParsedVia[] = session.vias.map(({ net, x, y, diameter = 0.6 }) => ({
    net: netOf(net),
    x,
    y,
    diameter,
    hole: diameter / 2
  }));

  const xs = [...tracks.flatMap((track) => [track.startX, track.endX]), ...vias.map((via) => via.x)];
  const ys = [...tracks.flatMap((track) => [track.startY, track.endY]), ...vias.map((via) => via.y)];
  const limit = (values: number[], pick: (a: number, b: number) => number): number =>
    values.length > 0 ? values.reduce((a, b) => pick(a, b)) : 0;
  return {
    format: "specctra_ses",
    tracks,
    vias,
    placements: [],
    lines: [],
    nets: [...new Set([...tracks, ...vias].map((item) => item.net).filter(Boolean))],
    layers: [...new Set(tracks.map((track) => String(track.layer)))],
    boundingBox: {
      minX: limit(xs, Math.min),
      minY: limit(ys, Math.min),
      maxX: limit(xs, Math.max),
      maxY: limit(ys, Math.max)
    },
    totalPrimitives: tracks.length + vias.length,
    sessionPlacements: session.placements,
    skippedWires: session.skippedWires
  };
}

/**
 * Parses EasyEDA Router JSON format
 */
export function parseEasyEdaRouterJson(
  rawContent: string | Record<string, any>,
  layerMapping?: Record<string, number | string>,
  netMapping?: Record<string, string>,
  mmPerUnit = 1
): ParsedExternalData {
  let json: Record<string, any>;
  if (typeof rawContent === "string") {
    try {
      json = JSON.parse(rawContent);
    } catch (e) {
      throw apiError("invalid_json", `Failed to parse EasyEDA router JSON: ${String(e)}`);
    }
  } else if (isRecord(rawContent)) {
    json = rawContent;
  } else {
    throw apiError("invalid_format", "Invalid router JSON content.");
  }

  const tracks: ParsedTrackSegment[] = [];
  const vias: ParsedVia[] = [];
  const netsSet = new Set<string>();
  const layersSet = new Set<string>();

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  function updateBBox(x: number, y: number) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }

  // Handle routes format: [{ net, layer, width, points: [{x, y}] }]
  const rawRoutes = toArray(json.routes ?? json.tracks ?? []);
  for (const route of rawRoutes) {
    if (!isRecord(route)) continue;
    const rawNet = String(route.net ?? route.netName ?? "");
    const net = netMapping?.[rawNet] ?? rawNet;
    if (net) netsSet.add(net);

    const layer = resolveLayerId(route.layer as any, layerMapping, 1);
    layersSet.add(String(layer));

    const width = numeric(route.width) ?? 0.25 / mmPerUnit;

    // Point sequence
    if (Array.isArray(route.points) && route.points.length >= 2) {
      for (let i = 0; i < route.points.length - 1; i++) {
        const pt1 = route.points[i];
        const pt2 = route.points[i + 1];
        const sx = numeric(pt1?.x);
        const sy = numeric(pt1?.y);
        const ex = numeric(pt2?.x);
        const ey = numeric(pt2?.y);
        if (sx !== undefined && sy !== undefined && ex !== undefined && ey !== undefined) {
          updateBBox(sx, sy);
          updateBBox(ex, ey);
          tracks.push({
            net,
            layer,
            startX: sx,
            startY: sy,
            endX: ex,
            endY: ey,
            width
          });
        }
      }
    } else if (
      numeric(route.startX) !== undefined &&
      numeric(route.startY) !== undefined &&
      numeric(route.endX) !== undefined &&
      numeric(route.endY) !== undefined
    ) {
      const sx = numeric(route.startX)!;
      const sy = numeric(route.startY)!;
      const ex = numeric(route.endX)!;
      const ey = numeric(route.endY)!;
      updateBBox(sx, sy);
      updateBBox(ex, ey);
      tracks.push({
        net,
        layer,
        startX: sx,
        startY: sy,
        endX: ex,
        endY: ey,
        width
      });
    }
  }

  // Handle vias: [{ net, x, y, diameter, hole }]
  const rawVias = toArray(json.vias ?? []);
  for (const via of rawVias) {
    if (!isRecord(via)) continue;
    const rawNet = String(via.net ?? via.netName ?? "");
    const net = netMapping?.[rawNet] ?? rawNet;
    if (net) netsSet.add(net);

    const x = numeric(via.x);
    const y = numeric(via.y);
    if (x !== undefined && y !== undefined) {
      updateBBox(x, y);
      vias.push({
        net,
        x,
        y,
        diameter: numeric(via.diameter) ?? 0.6 / mmPerUnit,
        hole: numeric(via.hole ?? via.holeDiameter) ?? 0.3 / mmPerUnit
      });
    }
  }

  return {
    format: "easyeda_router_json",
    tracks,
    vias,
    placements: [],
    lines: [],
    nets: Array.from(netsSet),
    layers: Array.from(layersSet),
    boundingBox: {
      minX: minX === Infinity ? 0 : minX,
      minY: minY === Infinity ? 0 : minY,
      maxX: maxX === -Infinity ? 0 : maxX,
      maxY: maxY === -Infinity ? 0 : maxY
    },
    totalPrimitives: tracks.length + vias.length
  };
}

/**
 * Parses EasyEDA Layout JSON format
 */
export function parseEasyEdaLayoutJson(
  rawContent: string | Record<string, any>,
  layerMapping?: Record<string, number | string>
): ParsedExternalData {
  let json: Record<string, any>;
  if (typeof rawContent === "string") {
    try {
      json = JSON.parse(rawContent);
    } catch (e) {
      throw apiError("invalid_json", `Failed to parse EasyEDA layout JSON: ${String(e)}`);
    }
  } else if (isRecord(rawContent)) {
    json = rawContent;
  } else {
    throw apiError("invalid_format", "Invalid layout JSON content.");
  }

  const placements: ParsedPlacement[] = [];
  const layersSet = new Set<string>();

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const rawList = toArray(json.placements ?? json.components ?? json.elements ?? []);
  for (const item of rawList) {
    if (!isRecord(item)) continue;
    const designator = String(item.designator ?? item.id ?? item.prefix ?? "");
    const x = numeric(item.x);
    const y = numeric(item.y);
    if (!designator || x === undefined || y === undefined) continue;

    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;

    const layer = resolveLayerId(item.layer as any, layerMapping, 1);
    layersSet.add(String(layer));

    placements.push({
      designator,
      x,
      y,
      rotation: numeric(item.rotation) ?? 0,
      layer
    });
  }

  return {
    format: "easyeda_layout_json",
    tracks: [],
    vias: [],
    placements,
    lines: [],
    nets: [],
    layers: Array.from(layersSet),
    boundingBox: {
      minX: minX === Infinity ? 0 : minX,
      minY: minY === Infinity ? 0 : minY,
      maxX: maxX === -Infinity ? 0 : maxX,
      maxY: maxY === -Infinity ? 0 : maxY
    },
    totalPrimitives: placements.length
  };
}

/**
 * Parses ASCII DXF format (LINE, LWPOLYLINE, POLYLINE, ARC, CIRCLE)
 */
export function parseDxf(
  content: string,
  targetLayer: number | string = 11,
  layerMapping?: Record<string, number | string>
): ParsedExternalData {
  if (!content || typeof content !== "string" || (!content.includes("ENTITIES") && !content.includes("HEADER"))) {
    throw apiError("invalid_format", "Invalid DXF content: missing 'ENTITIES' or 'HEADER' section.");
  }

  const lines: ParsedLineEntity[] = [];
  const layersSet = new Set<string>();

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  function updateBBox(x: number, y: number) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }

  // Codes and values alternate, so an empty value must keep its line.
  const linesRaw = content
    .trim()
    .split(/\r?\n/)
    .map((l) => l.trim());
  let i = 0;

  while (i < linesRaw.length) {
    const code = linesRaw[i]?.trim();
    const val = linesRaw[i + 1]?.trim();

    if (code === "0" && val === "LINE") {
      i += 2;
      let startX: number | undefined;
      let startY: number | undefined;
      let endX: number | undefined;
      let endY: number | undefined;
      let layerName: string | undefined;

      while (i < linesRaw.length && linesRaw[i]?.trim() !== "0") {
        const c = linesRaw[i]?.trim();
        const v = linesRaw[i + 1]?.trim();
        if (c === "8") layerName = v;
        if (c === "10") startX = parseFloat(v);
        if (c === "20") startY = parseFloat(v);
        if (c === "11") endX = parseFloat(v);
        if (c === "21") endY = parseFloat(v);
        i += 2;
      }

      if (
        startX !== undefined &&
        startY !== undefined &&
        endX !== undefined &&
        endY !== undefined &&
        Number.isFinite(startX) &&
        Number.isFinite(startY) &&
        Number.isFinite(endX) &&
        Number.isFinite(endY)
      ) {
        updateBBox(startX, startY);
        updateBBox(endX, endY);
        const resolvedLayer = resolveLayerId(layerName, layerMapping, targetLayer);
        layersSet.add(String(resolvedLayer));
        lines.push({
          entityType: "LINE",
          layer: resolvedLayer,
          startX,
          startY,
          endX,
          endY
        });
      }
      continue;
    }

    if (code === "0" && val === "LWPOLYLINE") {
      i += 2;
      const vertices: Array<{ x: number; y: number }> = [];
      let layerName: string | undefined;
      let closed = false;

      while (i < linesRaw.length && linesRaw[i]?.trim() !== "0") {
        const c = linesRaw[i]?.trim();
        const v = linesRaw[i + 1]?.trim();
        if (c === "8") layerName = v;
        if (c === "70") {
          const flag = parseInt(v, 10);
          if ((flag & 1) === 1) closed = true;
        }
        if (c === "10") {
          const vx = parseFloat(v);
          // Look ahead for 20
          let vy = 0;
          if (linesRaw[i + 2]?.trim() === "20") {
            vy = parseFloat(linesRaw[i + 3]?.trim());
            i += 2;
          }
          if (Number.isFinite(vx) && Number.isFinite(vy)) {
            vertices.push({ x: vx, y: vy });
            updateBBox(vx, vy);
          }
        }
        i += 2;
      }

      const resolvedLayer = resolveLayerId(layerName, layerMapping, targetLayer);
      layersSet.add(String(resolvedLayer));

      if (vertices.length >= 2) {
        for (let idx = 0; idx < vertices.length - 1; idx++) {
          lines.push({
            entityType: "LWPOLYLINE",
            layer: resolvedLayer,
            startX: vertices[idx].x,
            startY: vertices[idx].y,
            endX: vertices[idx + 1].x,
            endY: vertices[idx + 1].y
          });
        }
        if (closed && vertices.length > 2) {
          lines.push({
            entityType: "LWPOLYLINE",
            layer: resolvedLayer,
            startX: vertices[vertices.length - 1].x,
            startY: vertices[vertices.length - 1].y,
            endX: vertices[0].x,
            endY: vertices[0].y
          });
        }
      }
      continue;
    }

    i += 2;
  }

  return {
    format: "dxf",
    tracks: [],
    vias: [],
    placements: [],
    lines,
    nets: [],
    layers: Array.from(layersSet),
    boundingBox: {
      minX: minX === Infinity ? 0 : minX,
      minY: minY === Infinity ? 0 : minY,
      maxX: maxX === -Infinity ? 0 : maxX,
      maxY: maxY === -Infinity ? 0 : maxY
    },
    totalPrimitives: lines.length
  };
}

/**
 * Validates external content and returns structured geometry data
 */
export function validateAndParseExternalContent(
  format: ExternalImportFormat,
  content: string,
  options: {
    targetLayer?: number | string;
    layerMapping?: Record<string, number | string>;
    netMapping?: Record<string, string>;
    unit?: ImportUnit;
  } = {}
): ParsedExternalData {
  if (!content || typeof content !== "string" || !content.trim()) {
    throw apiError("empty_content", "External file content is empty.");
  }

  // Parsed data is always in mm. A given unit describes the JSON or DXF numbers, defaults included.
  const factor = options.unit ? MM_PER_UNIT[options.unit] : 1;
  switch (format) {
    case "specctra_ses":
      return parseSpecctraSes(content, options.layerMapping, options.netMapping);
    case "easyeda_router_json":
      return scaleParsed(parseEasyEdaRouterJson(content, options.layerMapping, options.netMapping, factor), factor);
    case "easyeda_layout_json":
      return scaleParsed(parseEasyEdaLayoutJson(content, options.layerMapping), factor);
    case "dxf":
      return scaleParsed(
        parseDxf(content, options.targetLayer ?? 11, options.layerMapping),
        options.unit ? factor : (dxfDeclaredScale(content) ?? 1)
      );
    default:
      throw apiError("unsupported_format", `Unsupported external format: ${String(format)}`);
  }
}

function shiftParsed(data: ParsedExternalData, dx: number, dy: number): ParsedExternalData {
  const box = data.boundingBox;
  return {
    ...data,
    tracks: data.tracks.map((track) => ({
      ...track,
      startX: track.startX + dx,
      startY: track.startY + dy,
      endX: track.endX + dx,
      endY: track.endY + dy
    })),
    vias: data.vias.map((via) => ({ ...via, x: via.x + dx, y: via.y + dy })),
    boundingBox: { minX: box.minX + dx, minY: box.minY + dy, maxX: box.maxX + dx, maxY: box.maxY + dy }
  };
}

function parseCalculatedPlan(plan: CalculatedPlan): ParsedExternalData {
  const tracks = (plan.tracks ?? []).flatMap(({ net, layer, width, points }) =>
    points.slice(1).map(([endX, endY], index) => {
      const [startX, startY] = points[index];
      return { net, layer, width, startX, startY, endX, endY };
    })
  );
  const vias = (plan.vias ?? []).map(({ holeDiameter, ...via }) => ({ ...via, hole: holeDiameter }));
  const placements = plan.placements ?? [];
  const xs = [
    ...tracks.flatMap((track) => [track.startX, track.endX]),
    ...[...vias, ...placements].map((item) => item.x)
  ];
  const ys = [
    ...tracks.flatMap((track) => [track.startY, track.endY]),
    ...[...vias, ...placements].map((item) => item.y)
  ];
  const numbers = [
    ...xs,
    ...ys,
    ...tracks.map((track) => track.width),
    ...vias.flatMap((via) => [via.diameter, via.hole])
  ];
  if (![...numbers, ...placements.map((item) => item.rotation)].every(Number.isFinite)) {
    throw apiError("invalid_params", "The calculated plan has a value that is not a number.");
  }
  const lowest = (values: number[]): number => values.reduce((a, b) => Math.min(a, b), Infinity);
  const highest = (values: number[]): number => values.reduce((a, b) => Math.max(a, b), -Infinity);
  return scaleParsed(
    {
      format: "calculated",
      tracks,
      vias,
      placements,
      lines: [],
      nets: [...new Set([...tracks, ...vias].map((item) => item.net))],
      layers: [...new Set(tracks.map((track) => String(track.layer)))],
      boundingBox: { minX: lowest(xs), minY: lowest(ys), maxX: highest(xs), maxY: highest(ys) },
      totalPrimitives: tracks.length + vias.length + placements.length
    },
    MM_PER_MIL
  );
}

/** Moves the routes of a Specctra session to where the board really is. */
async function alignSession(
  eda: EasyEdaApi,
  data: ParsedExternalData,
  replace: boolean
): Promise<{ data: ParsedExternalData; warnings: string[]; remove: OldRoutes }> {
  const warnings: string[] = [];
  const board = new Map<string, { x: number; y: number }>();
  for (const raw of toArray(await optionalCall(() => eda.pcb_PrimitiveComponent?.getAll?.()))) {
    const name = String(readState(raw, "getState_Designator", "designator") ?? "").toUpperCase();
    const x = Number(readState(raw, "getState_X", "x"));
    const y = Number(readState(raw, "getState_Y", "y"));
    if (name && Number.isFinite(x) && Number.isFinite(y)) board.set(name, { x: x * MM_PER_MIL, y: y * MM_PER_MIL });
  }
  const offset = sessionOffset(data.sessionPlacements ?? [], board);
  if (!offset) {
    warnings.push(
      "No part of the file is on this board, so its position could not be checked. The routes may land in the wrong place."
    );
  }
  if (data.skippedWires) warnings.push(`${data.skippedWires} wire(s) of the file are not paths and were left out.`);
  const known = toArray(await optionalCall(() => eda.pcb_Net?.getAllNetsName?.())).map(String);
  const unknown = known.length > 0 ? data.nets.filter((net) => !known.includes(net)) : [];
  if (unknown.length > 0) warnings.push(`Nets that are not on this board: ${unknown.slice(0, 20).join(", ")}.`);
  const placed = offset ? shiftParsed(data, offset.dx, offset.dy) : data;
  const fresh = await withoutExistingRoutes(eda, withoutRepeats(placed));
  if (fresh.repeated > 0)
    warnings.push(`${fresh.repeated} route(s) of the file are already on the board and are left out.`);
  const remove: OldRoutes = replace ? fresh.others : { tracks: [], arcs: [], vias: [] };
  if (countOf(remove) > 0) {
    warnings.push(
      `${countOf(remove)} other track(s) or via(s) of these nets will be deleted, because the file replaces them.`
    );
  } else if (countOf(fresh.others) > 0) {
    warnings.push(
      `${countOf(fresh.others)} other track(s) or via(s) of these nets stay on the board. A router usually sends back the whole route of a net, so pass 'replaceExistingRoutes: true' to delete the old ones in the same step.`
    );
  }
  if (fresh.locked > 0) warnings.push(`${fresh.locked} locked track(s) or via(s) of these nets stay on the board.`);
  if (toArray(await optionalCall(() => eda.pcb_PrimitivePour?.getAll?.())).length > 0) {
    warnings.push(
      "The copper zones of this board do not move away from the new routes by themselves. Rebuild them after the import, before the DRC."
    );
  }
  return { data: fresh.data, warnings, remove };
}

/** Some routers write the same piece of a route more than once. */
function withoutRepeats(data: ParsedExternalData): ParsedExternalData {
  const seen = new Set<string>();
  const first = (parts: Array<string | number>): boolean => {
    const key = parts.map((part) => (typeof part === "number" ? part.toFixed(4) : part)).join("|");
    return !seen.has(key) && Boolean(seen.add(key));
  };
  const tracks = data.tracks.filter(({ net, layer, width, ...track }) => {
    const ends = [
      [track.startX, track.startY],
      [track.endX, track.endY]
    ].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    return first(["track", net, String(layer), width, ...ends.flat()]);
  });
  const vias = data.vias.filter((via) => first(["via", via.net, via.x, via.y]));
  return { ...data, tracks, vias, totalPrimitives: tracks.length + vias.length };
}

/** Ids of the routes that an import deletes. */
interface OldRoutes {
  tracks: string[];
  arcs: string[];
  vias: string[];
}
const countOf = (old: OldRoutes): number => old.tracks.length + old.arcs.length + old.vias.length;

/** Compares the new routes with the spacing rules and the connections of the board. */
async function checkRoutes(
  eda: EasyEdaApi,
  data: ParsedExternalData,
  remove: OldRoutes
): Promise<PlanCheck | undefined> {
  const mil = scaleParsed(data, 1 / MM_PER_MIL);
  return checkPcbPlan(eda, [
    ...(countOf(remove) > 0
      ? [
          { type: "deleteTrack", primitiveIds: [...remove.tracks, ...remove.arcs] },
          { type: "deleteVia", primitiveIds: remove.vias }
        ]
      : []),
    ...(data.format === "calculated"
      ? mil.placements.map(({ designator, ...place }) => ({ type: "moveComponent", component: designator, ...place }))
      : []),
    ...mil.tracks.map(({ width, ...track }) => ({ type: "createTrack", ...track, lineWidth: width })),
    ...mil.vias.map(({ hole, ...via }) => ({ type: "createVia", ...via, holeDiameter: hole }))
  ]);
}

/** Joins, cuts and orders the new tracks as the editor would, so that one undo removes them all. */
async function settleOnBoard(
  eda: EasyEdaApi,
  data: ParsedExternalData,
  remove: OldRoutes
): Promise<ParsedExternalData> {
  if (data.tracks.length === 0) return data;
  const removed = new Set([...remove.tracks, ...remove.vias]);
  const read = async (className: string, fields: string[]): Promise<any[]> =>
    toArray(await optionalCall(() => eda[className]?.getAll?.()))
      .map((raw) =>
        Object.fromEntries(
          ["primitiveId", "net", ...fields].map((field) => [
            field,
            readState(raw, `getState_${field[0].toUpperCase()}${field.slice(1)}`, field)
          ])
        )
      )
      .filter((item) => !removed.has(String(item.primitiveId)));
  const mil = scaleParsed(data, 1 / MM_PER_MIL);
  const lines = await read("pcb_PrimitiveLine", ["layer", "startX", "startY", "endX", "endY"]);
  const pads = await read("pcb_PrimitivePad", ["layer", "x", "y"]);
  const vias = await read("pcb_PrimitiveVia", ["x", "y"]);
  const tracks = settleTracks(
    mil.tracks.map((track) => ({ ...track, layer: Number(track.layer) })),
    [...pads, ...vias.map((via) => ({ ...via, layer: 12 }))] as Joint[],
    lines.map((line) => ({ ...line, width: 0 }))
  );
  return scaleParsed(
    { ...mil, tracks, totalPrimitives: data.totalPrimitives - data.tracks.length + tracks.length },
    MM_PER_MIL
  );
}

/** A DSN carries the existing routes and the router sends them back, so the same track would be drawn twice. */
async function withoutExistingRoutes(
  eda: EasyEdaApi,
  data: ParsedExternalData
): Promise<{ data: ParsedExternalData; repeated: number; others: OldRoutes; locked: number }> {
  const near = (a: number, b: number): boolean => Math.abs(a - b) <= 0.02;
  const read = (raw: unknown, field: string): any =>
    readState(raw, `getState_${field[0].toUpperCase()}${field.slice(1)}`, field);
  const mm = (raw: unknown, field: string): number => Number(read(raw, field)) * MM_PER_MIL;
  const nets = new Set(data.nets);
  const ofTheseNets = (raw: unknown): boolean => nets.has(String(read(raw, "net") ?? ""));
  const common = (raw: unknown): { id: string; net: string; locked: boolean } => ({
    id: String(read(raw, "primitiveId") ?? ""),
    net: String(read(raw, "net")),
    locked: Boolean(read(raw, "primitiveLock"))
  });
  const onCopper = (raw: unknown): boolean => isCopperLayer(Number(read(raw, "layer")));

  const trackApi = eda.pcb_PrimitiveTrack?.getAll ? eda.pcb_PrimitiveTrack : eda.pcb_PrimitiveLine;
  const oldTracks = toArray(await optionalCall(() => trackApi?.getAll?.()))
    .filter((raw) => ofTheseNets(raw) && onCopper(raw))
    .map((raw) => ({
      ...common(raw),
      layer: Number(read(raw, "layer")),
      ends: ["startX", "startY", "endX", "endY"].map((field) => mm(raw, field))
    }));
  const oldVias = toArray(await optionalCall(() => eda.pcb_PrimitiveVia?.getAll?.()))
    .filter(ofTheseNets)
    .map((raw) => ({ ...common(raw), x: mm(raw, "x"), y: mm(raw, "y") }));
  const oldArcs = toArray(await optionalCall(() => eda.pcb_PrimitiveArc?.getAll?.()))
    .filter((raw) => ofTheseNets(raw) && onCopper(raw))
    .map(common);

  const matched = new Set<object>();
  const tracks = data.tracks.filter((track) => {
    const forward = [track.startX, track.startY, track.endX, track.endY];
    const backward = [track.endX, track.endY, track.startX, track.startY];
    const same = oldTracks.find(
      ({ net, layer, ends }) =>
        net === track.net &&
        layer === Number(track.layer) &&
        [forward, backward].some((way) => way.every((value, index) => near(value, ends[index])))
    );
    if (same) matched.add(same);
    return !same;
  });
  const vias = data.vias.filter((via) => {
    const same = oldVias.find((old) => old.net === via.net && near(old.x, via.x) && near(old.y, via.y));
    if (same) matched.add(same);
    return !same;
  });
  const left = <T extends { id: string; locked: boolean }>(items: T[]): T[] =>
    items.filter((item) => !matched.has(item));
  const free = (items: Array<{ id: string; locked: boolean }>): string[] =>
    left(items)
      .filter((item) => !item.locked)
      .map((item) => item.id);
  return {
    data: { ...data, tracks, vias, totalPrimitives: tracks.length + vias.length },
    repeated: data.tracks.length + data.vias.length - tracks.length - vias.length,
    others: { tracks: free(oldTracks), arcs: free(oldArcs), vias: free(oldVias) },
    locked: [...left(oldTracks), ...left(oldArcs), ...left(oldVias)].filter((item) => item.locked).length
  };
}

/**
 * 2-Phase preparation for external layout/routing imports
 */
export async function preparePcbExternalImportMutation(
  api: () => EasyEdaApi,
  params: PrepareExternalImportParams
): Promise<Record<string, unknown>> {
  const eda = api();
  const documentInfo = await optionalCall(() => eda.dmt_SelectControl?.getCurrentDocumentInfo?.());
  const currentTarget = extractDocumentIdentity(documentInfo, undefined, "native_api");

  if (params.target) {
    assertDocumentTargetMatch(params.target, currentTarget);
  }

  if (currentTarget.documentType && currentTarget.documentType !== "pcb" && currentTarget.documentType !== "unknown") {
    throw apiError("wrong_document", "External import requires an active PCB document.");
  }

  if (!params.format) {
    throw apiError("missing_parameter", "Parameter 'format' is required for external import.");
  }

  // Parse and validate the payload
  const file =
    params.format === "calculated"
      ? parseCalculatedPlan(params.plan ?? {})
      : validateAndParseExternalContent(params.format, params.content ?? "", {
          targetLayer: params.targetLayer,
          layerMapping: params.layerMapping,
          netMapping: params.netMapping,
          unit: params.unit
        });

  if (file.totalPrimitives === 0) {
    throw apiError("empty_import", `No valid geometry primitives found in ${params.format} content.`);
  }

  const {
    data: aligned,
    warnings,
    remove
  } = params.format === "specctra_ses"
    ? await alignSession(eda, file, params.replaceExistingRoutes === true)
    : {
        data: file,
        warnings: [],
        remove: { tracks: [], arcs: [], vias: [], ...(params.format === "calculated" ? params.plan?.remove : {}) }
      };

  if (aligned.totalPrimitives === 0) {
    throw apiError("empty_import", "Every route of the file is already on the board, so there is nothing to import.");
  }

  const parsed = await settleOnBoard(eda, aligned, remove);

  const check = await checkRoutes(eda, parsed, remove);

  // Read current PCB status
  let initialTracksCount = 0;
  if (eda.pcb_PrimitiveTrack?.getAll) {
    initialTracksCount = toArray(await optionalCall(() => eda.pcb_PrimitiveTrack.getAll())).length;
  } else if (eda.pcb_PrimitiveLine?.getAll) {
    initialTracksCount = toArray(await optionalCall(() => eda.pcb_PrimitiveLine.getAll())).length;
  }
  let initialViasCount = 0;
  if (eda.pcb_PrimitiveVia?.getAll) {
    initialViasCount = toArray(await optionalCall(() => eda.pcb_PrimitiveVia.getAll())).length;
  }
  let initialComponentsCount = 0;
  if (eda.pcb_PrimitiveComponent?.getAll) {
    initialComponentsCount = toArray(await optionalCall(() => eda.pcb_PrimitiveComponent.getAll())).length;
  }

  const beforeSummary = {
    totalTracks: initialTracksCount,
    totalVias: initialViasCount,
    totalComponents: initialComponentsCount
  };

  const preview = {
    format: params.format,
    filePath: params.filePath,
    tracksToCreate: parsed.tracks.length,
    viasToCreate: parsed.vias.length,
    ...(countOf(remove) > 0 ? { routesToDelete: countOf(remove) } : {}),
    placementsToApply: parsed.placements.length,
    linesToCreate: parsed.lines.length,
    netsAffected: parsed.nets,
    layersAffected: parsed.layers,
    boundingBox: { ...parsed.boundingBox, unit: "mm" },
    totalPrimitivesToImport: parsed.totalPrimitives,
    impact: `${params.format === "calculated" ? "Apply" : "Import"} ${parsed.totalPrimitives} ${params.format === "calculated" ? "calculated" : "external"} primitives (${parsed.tracks.length} tracks, ${parsed.vias.length} vias, ${parsed.placements.length} placements, ${parsed.lines.length} lines) onto active PCB.${warnings.length > 0 ? ` WARNING: ${warnings.join(" ")}` : ""}${describePlanCheck(check)}`,
    ...(warnings.length > 0 ? { warnings } : {}),
    ...(check ? { check } : {}),
    scope: `PCB: ${currentTarget.documentName ?? currentTarget.documentId ?? "active document"}`,
    before: beforeSummary,
    requestedAfter: {
      estimatedTracks: initialTracksCount - remove.tracks.length + parsed.tracks.length,
      estimatedVias: initialViasCount - remove.vias.length + parsed.vias.length,
      estimatedLines: parsed.lines.length
    },
    changedKeys: ["tracks", "vias", "components", "lines"],
    safetyWarning:
      "External imports write primitives directly onto the active PCB. Ensure target PCB is a disposable scratch board or backed up before confirming."
  };

  if (params.dryRunOnly) {
    return {
      dryRun: true,
      valid: true,
      preview,
      target: currentTarget
    };
  }

  const record = extensionMutations.prepare({
    domain: "pcb",
    action: "import_external",
    target: currentTarget,
    operation: {
      action: "import_external",
      format: params.format,
      parsedData: parsed,
      remove,
      targetLayer: params.targetLayer
    },
    before: preview.before,
    requestedAfter: preview.requestedAfter,
    changedKeys: preview.changedKeys,
    scope: preview.scope,
    impact: preview.impact,
    ttlMs: 5 * 60_000
  });

  return {
    mutationId: record.mutationId,
    confirmation: record.confirmation,
    action: "import_external",
    target: record.target,
    preview: {
      ...preview,
      ...record.preview
    },
    expiresAt: record.expiresAt
  };
}

/**
 * Executes external import mutation on the active PCB
 */
export async function executePcbExternalImportMutation(
  api: () => EasyEdaApi,
  op: Record<string, any>,
  expectedBefore?: unknown
): Promise<{ executed: true; readback: Record<string, unknown> }> {
  const { result, undoGroup } = await runInCommandGroup(
    api(),
    "MCP: external import",
    () => runExternalImport(api, op, expectedBefore),
    (error, rolledBack) => {
      const { code, message } = error as { code?: string; message?: string };
      const outcome = rolledBack
        ? "EasyEDA Pro rolled back the whole import."
        : "Part of the import may be on the board.";
      return apiError(code ?? "import_failed", `${message ?? String(error)} ${outcome}`);
    }
  );
  return { ...result, readback: { ...result.readback, undoGroup } };
}

async function runExternalImport(
  api: () => EasyEdaApi,
  op: Record<string, any>,
  expectedBefore?: unknown
): Promise<{ executed: true; readback: Record<string, unknown> }> {
  const eda = api();
  const parsedMm = (op.parsedData ?? op.operation?.parsedData) as ParsedExternalData;

  if (!parsedMm) {
    throw apiError("invalid_operation", "Missing parsed external data in import mutation operation.");
  }
  // The files are parsed to mm; the canvas works in mil.
  const parsedData = scaleParsed(parsedMm, 1 / MM_PER_MIL);

  const format = parsedData.format;
  const createdTrackIds: string[] = [];
  const createdViaIds: string[] = [];
  const createdLineIds: string[] = [];
  const modifiedComponents: string[] = [];
  const missingComponents: string[] = [];

  // 1. Execute layout placements
  if (parsedData.placements.length > 0) {
    if (!eda.pcb_PrimitiveComponent?.getAll || !eda.pcb_PrimitiveComponent?.modify) {
      throw apiError("api_unavailable", "PCB component placement API (pcb_PrimitiveComponent.modify) is unavailable.");
    }
    const allComponents = toArray(await optionalCall(() => eda.pcb_PrimitiveComponent.getAll()));
    const compMap = new Map<string, any>();
    for (const comp of allComponents) {
      const c = comp as Record<string, any>;
      const des = c.getState_Designator?.() ?? c.designator ?? c.prefix;
      if (des) compMap.set(String(des).toUpperCase(), c);
    }

    for (const plc of parsedData.placements) {
      const targetComp = compMap.get(plc.designator.toUpperCase());
      if (targetComp) {
        const primId = targetComp.getState_PrimitiveId?.() ?? targetComp.primitiveId ?? targetComp.id;
        await eda.pcb_PrimitiveComponent.modify(primId, {
          x: plc.x,
          y: plc.y,
          // Only what the file says: a part keeps its side of the board and its rotation otherwise.
          ...(plc.rotation !== undefined ? { rotation: plc.rotation } : {}),
          ...(plc.layer !== undefined ? { layer: plc.layer } : {})
        });
        modifiedComponents.push(plc.designator);
      } else {
        missingComponents.push(plc.designator);
      }
    }
  }

  // The old routes go first, so that the new ones are not joined to them.
  const remove = (op.remove ?? op.operation?.remove) as OldRoutes | undefined;
  for (const [className, ids] of [
    ["pcb_PrimitiveLine", remove?.tracks],
    ["pcb_PrimitiveArc", remove?.arcs],
    ["pcb_PrimitiveVia", remove?.vias]
  ] as const) {
    if (!ids?.length) continue;
    if ((await eda[className].delete(ids)) === false) {
      throw apiError("delete_failed", "EasyEDA Pro did not delete the routes that the file replaces.");
    }
  }

  // 2. Execute tracks creation
  if (parsedData.tracks.length > 0) {
    if (!eda.pcb_PrimitiveTrack?.create && !eda.pcb_PrimitiveLine?.create) {
      throw apiError(
        "api_unavailable",
        "PCB track creation API (pcb_PrimitiveTrack.create / pcb_PrimitiveLine.create) is unavailable."
      );
    }
    for (const trk of parsedData.tracks) {
      const res = eda.pcb_PrimitiveTrack?.create
        ? await eda.pcb_PrimitiveTrack.create({
            net: trk.net,
            layer: trk.layer,
            startX: trk.startX,
            startY: trk.startY,
            endX: trk.endX,
            endY: trk.endY,
            lineWidth: trk.width
          })
        : await eda.pcb_PrimitiveLine.create(
            trk.net ?? "",
            trk.layer ?? 1,
            trk.startX,
            trk.startY,
            trk.endX,
            trk.endY,
            trk.width,
            false
          );
      const id = typeof res === "string" ? res : (res?.getState_PrimitiveId?.() ?? res?.primitiveId ?? res?.id);
      if (id) createdTrackIds.push(String(id));
    }
  }

  // 3. Execute vias creation
  if (parsedData.vias.length > 0) {
    if (!eda.pcb_PrimitiveVia?.create) {
      throw apiError("api_unavailable", "PCB via creation API (pcb_PrimitiveVia.create) is unavailable.");
    }
    for (const v of parsedData.vias) {
      const res = await eda.pcb_PrimitiveVia.create(v.net ?? "", v.x, v.y, v.hole, v.diameter);
      const id = typeof res === "string" ? res : (res?.getState_PrimitiveId?.() ?? res?.primitiveId ?? res?.id);
      if (id) createdViaIds.push(String(id));
    }
  }

  // 4. Execute CAD / DXF lines creation
  if (parsedData.lines.length > 0) {
    if (!eda.pcb_PrimitiveLine?.create && !eda.pcb_PrimitiveTrack?.create) {
      throw apiError("api_unavailable", "PCB line creation API (pcb_PrimitiveLine.create) is unavailable.");
    }
    for (const ln of parsedData.lines) {
      const res = eda.pcb_PrimitiveLine?.create
        ? await createPcbSegment(eda, {
            layer: Number(ln.layer),
            startX: ln.startX,
            startY: ln.startY,
            endX: ln.endX,
            endY: ln.endY,
            lineWidth: 8
          })
        : await eda.pcb_PrimitiveTrack.create({
            layer: ln.layer,
            startX: ln.startX,
            startY: ln.startY,
            endX: ln.endX,
            endY: ln.endY,
            lineWidth: 8
          });
      const id = typeof res === "string" ? res : (res?.getState_PrimitiveId?.() ?? res?.primitiveId ?? res?.id);
      if (id) createdLineIds.push(String(id));
    }
  }

  // 5. Readback verification: strictly query editor state to verify primitives were created
  let finalTracksCount = 0;
  if (eda.pcb_PrimitiveTrack?.getAll) {
    finalTracksCount = toArray(await optionalCall(() => eda.pcb_PrimitiveTrack.getAll())).length;
  } else if (eda.pcb_PrimitiveLine?.getAll) {
    finalTracksCount = toArray(await optionalCall(() => eda.pcb_PrimitiveLine.getAll())).length;
  }
  let finalViasCount = 0;
  if (eda.pcb_PrimitiveVia?.getAll) {
    finalViasCount = toArray(await optionalCall(() => eda.pcb_PrimitiveVia.getAll())).length;
  }

  // The editor has to report the calculated positions, or the routes would be judged against the wrong pads.
  if (format === "calculated" && parsedData.placements.length > 0) {
    const now = new Map(
      toArray(await eda.pcb_PrimitiveComponent.getAll()).map((raw) => [
        String(readState(raw, "getState_Designator", "designator") ?? "").toUpperCase(),
        raw
      ])
    );
    const misplaced: string[] = [];
    for (const { designator, x, y, rotation } of parsedData.placements) {
      const raw = now.get(designator.toUpperCase());
      const read = (field: string): number => Number(readState(raw, `getState_${field}`, field.toLowerCase()));
      const turn = Math.abs(((((read("Rotation") - (rotation ?? 0)) % 360) + 540) % 360) - 180);
      if (!raw || !(Math.hypot(read("X") - x, read("Y") - y) < 0.1) || !(turn < 0.1)) misplaced.push(designator);
    }
    if (misplaced.length > 0) {
      throw apiError(
        "readback_incomplete",
        `These parts are not where the plan puts them: ${misplaced.slice(0, 20).join(", ")}.`
      );
    }
  }

  const expectedTracks = parsedData.tracks.length;
  const expectedVias = parsedData.vias.length;

  const beforeObj = isRecord(expectedBefore) ? expectedBefore : {};
  const beforeTracks = (numeric(beforeObj.totalTracks) ?? 0) - (remove?.tracks.length ?? 0);
  const beforeVias = (numeric(beforeObj.totalVias) ?? 0) - (remove?.vias.length ?? 0);

  // Verify that newly created items are accounted for
  if (
    (expectedTracks > 0 && finalTracksCount < beforeTracks + expectedTracks && createdTrackIds.length === 0) ||
    (expectedVias > 0 && finalViasCount < beforeVias + expectedVias && createdViaIds.length === 0)
  ) {
    throw apiError(
      "readback_incomplete",
      `Readback verification failed: expected tracks >= ${beforeTracks + expectedTracks} (found ${finalTracksCount}) and vias >= ${beforeVias + expectedVias} (found ${finalViasCount}). External import may have failed silently.`
    );
  }

  return {
    executed: true,
    readback: {
      format,
      createdTracksCount: createdTrackIds.length,
      createdViasCount: createdViaIds.length,
      createdLinesCount: createdLineIds.length,
      ...(remove && countOf(remove) > 0 ? { deletedRoutesCount: countOf(remove) } : {}),
      modifiedComponentsCount: modifiedComponents.length,
      ...(missingComponents.length > 0 ? { componentsNotOnBoard: missingComponents } : {}),
      totalImportedPrimitives: parsedData.totalPrimitives,
      finalTracksTotal: finalTracksCount,
      finalViasTotal: finalViasCount,
      verified:
        createdTrackIds.length === expectedTracks &&
        createdViaIds.length === expectedVias &&
        createdLineIds.length === parsedData.lines.length &&
        missingComponents.length === 0
    }
  };
}
