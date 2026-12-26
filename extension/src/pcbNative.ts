import { apiError, ensureApi, numeric, optionalCall, toArray } from "./helpers.js";
import type { EasyEdaApi } from "./types.js";

/** The PCB canvas works in mil. Every field named "Mm" must go through this. */
export const MM_PER_MIL = 0.0254;
export const milToMm = (mil: number): number => mil * MM_PER_MIL;
export const mmToMil = (mm: number): number => mm / MM_PER_MIL;

/** Reads an SDK object through its getter, or a plain object through its field. */
export function readState(obj: any, getter: string, prop: string): any {
  return typeof obj?.[getter] === "function" ? obj[getter]() : obj?.[prop];
}

/** Lines and arcs exist only on copper layers (top, bottom, inner). Other layers take polylines. */
export function isCopperLayer(layer: unknown): boolean {
  const id = Number(layer);
  return id === 1 || id === 2 || (id >= 15 && id <= 46);
}

/** Accepts 1, 2, "top", "bottom", "TopLayer" and "BottomLayer". */
export function toComponentLayer(value: unknown): 1 | 2 {
  const name = String(value).trim().toLowerCase();
  if (["1", "top", "toplayer"].includes(name)) return 1;
  if (["2", "bottom", "bottomlayer"].includes(name)) return 2;
  throw apiError("invalid_params", `Components can only be on the top or bottom layer, not "${String(value)}".`);
}

type Segment = {
  net?: string;
  layer: number;
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  arcAngle?: number;
  lineWidth?: number;
  primitiveLock?: boolean;
};

function segmentSource(s: Pick<Segment, "startX" | "startY" | "endX" | "endY" | "arcAngle">): unknown[] {
  return s.arcAngle === undefined
    ? [s.startX, s.startY, "L", s.endX, s.endY]
    : [s.startX, s.startY, "ARC", s.arcAngle, s.endX, s.endY];
}

function createPolygon(eda: EasyEdaApi, source: unknown[]): unknown {
  ensureApi("pcb_MathPolygon", "createPolygon", eda);
  const polygon = eda.pcb_MathPolygon.createPolygon(source);
  if (!polygon) throw apiError("invalid_params", "EasyEDA Pro rejected the polygon coordinates.");
  return polygon;
}

export async function createPcbPolyline(
  eda: EasyEdaApi,
  options: { net?: string; layer: number; source: unknown[]; lineWidth?: number; primitiveLock?: boolean }
): Promise<any> {
  ensureApi("pcb_PrimitivePolyline", "create", eda);
  return eda.pcb_PrimitivePolyline.create(
    options.net ?? "",
    options.layer,
    createPolygon(eda, options.source),
    options.lineWidth ?? 10,
    Boolean(options.primitiveLock)
  );
}

export async function createPcbSegment(eda: EasyEdaApi, s: Segment): Promise<any> {
  if (!isCopperLayer(s.layer)) {
    return createPcbPolyline(eda, { ...s, source: segmentSource(s) });
  }
  if (s.arcAngle === undefined) {
    ensureApi("pcb_PrimitiveLine", "create", eda);
    return eda.pcb_PrimitiveLine.create(
      s.net ?? "",
      s.layer,
      s.startX,
      s.startY,
      s.endX,
      s.endY,
      s.lineWidth ?? 10,
      Boolean(s.primitiveLock)
    );
  }
  ensureApi("pcb_PrimitiveArc", "create", eda);
  return eda.pcb_PrimitiveArc.create(
    s.net ?? "",
    s.layer,
    s.startX,
    s.startY,
    s.endX,
    s.endY,
    s.arcAngle,
    s.lineWidth ?? 10,
    undefined,
    Boolean(s.primitiveLock)
  );
}

async function findPolyline(eda: EasyEdaApi, primitiveId: string): Promise<any> {
  if (!eda.pcb_PrimitivePolyline?.get) return undefined;
  const found = await optionalCall(() => eda.pcb_PrimitivePolyline.get(primitiveId));
  return Array.isArray(found) ? found[0] : found;
}

/** Returns undefined when the primitive is not a polyline, so the caller uses the line or arc API. */
export async function modifyPcbPolylineSegment(
  eda: EasyEdaApi,
  primitiveId: string,
  properties: Record<string, any>
): Promise<any> {
  const polyline = await findPolyline(eda, primitiveId);
  if (!polyline) return undefined;
  const { startX, startY, endX, endY, arcAngle, ...rest } = properties;
  const changes: Record<string, unknown> = { ...rest };
  if ([startX, startY, endX, endY, arcAngle].some((value) => value !== undefined)) {
    const polygon = readState(polyline, "getState_Polygon", "polygon");
    const source = toArray(polygon?.getSource?.() ?? polygon?.polygon);
    const isArc = source[2] === "ARC";
    if (source.length !== (isArc ? 6 : 5)) {
      throw apiError("invalid_params", "Only polylines with a single segment can be moved by their end points.");
    }
    const [x1, y1] = source as number[];
    const [x2, y2] = source.slice(-2) as number[];
    changes.polygon = createPolygon(
      eda,
      segmentSource({
        startX: startX ?? x1,
        startY: startY ?? y1,
        endX: endX ?? x2,
        endY: endY ?? y2,
        arcAngle: isArc ? (arcAngle ?? Number(source[3])) : undefined
      })
    );
  }
  const result = await eda.pcb_PrimitivePolyline.modify(primitiveId, changes);
  if (!result) throw apiError("mutation_rejected", "EasyEDA Pro did not apply the change.");
  return result;
}

export async function deletePcbSegment(
  eda: EasyEdaApi,
  api: "pcb_PrimitiveLine" | "pcb_PrimitiveArc",
  primitiveId: string
): Promise<unknown> {
  if (await findPolyline(eda, primitiveId)) return eda.pcb_PrimitivePolyline.delete(primitiveId);
  ensureApi(api, "delete", eda);
  return eda[api].delete(primitiveId);
}

export type Ratline = {
  primitiveId: string;
  net: string;
  startId?: string;
  endId?: string;
  start: { x: number; y: number };
  end: { x: number; y: number };
  length: number;
};

/** The editor's own list of missing connections. Undefined when this EasyEDA version does not offer it. */
export async function readRatlines(eda: EasyEdaApi): Promise<Ratline[] | undefined> {
  if (typeof eda.pcb_Document?.getRatlines !== "function") return undefined;
  const items: Ratline[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 100; page++) {
    const query = { limit: 200, ...(cursor ? { cursor } : {}) };
    const result = (await optionalCall(() => eda.pcb_Document.getRatlines(query))) as any;
    if (!result || !Array.isArray(result.items)) return undefined;
    items.push(...result.items);
    if (!result.hasMore || !result.nextCursor) return items;
    cursor = result.nextCursor;
  }
  return items;
}

/** `pcb_PrimitivePad.getAll` also returns the pads that belong to components. This keeps only the loose ones. */
export function withoutKnownPads<T>(pads: T[], knownIds: Iterable<unknown>): T[] {
  const known = new Set([...knownIds].filter(Boolean).map(String));
  return pads.filter((pad) => !known.has(String(readState(pad, "getState_PrimitiveId", "primitiveId") ?? "")));
}

export type Bounds = { minX: number; minY: number; maxX: number; maxY: number };

export async function readPrimitiveBounds(eda: EasyEdaApi, primitiveId: string): Promise<Bounds | undefined> {
  if (!eda.pcb_Primitive?.getPrimitivesBBox || !primitiveId) return undefined;
  const box = (await optionalCall(() => eda.pcb_Primitive.getPrimitivesBBox([primitiveId]))) as any;
  const [minX, minY, maxX, maxY] = [box?.minX, box?.minY, box?.maxX, box?.maxY].map((value) => numeric(value));
  if (minX === undefined || minY === undefined || maxX === undefined || maxY === undefined) return undefined;
  return { minX, minY, maxX, maxY };
}
