import { apiError, isNumber, toArray } from "../helpers.js";
import { overlap, type Segment } from "../../../src/pcb/joints.js";
import { isCopperLayer, readState } from "../pcbNative.js";
import { deleteReplaced, drawTrack, readTracks, settleTracksOnBoard } from "../pcbSettleTracks.js";
import type { EasyEdaApi } from "../types.js";

/** Editing and deleting existing tracks and vias inside a PCB batch. */
type RouteApi = "pcb_PrimitiveLine" | "pcb_PrimitiveArc" | "pcb_PrimitiveVia";
type EditedRoute = { primitiveId: string; api: RouteApi; locked: boolean } & Record<string, unknown>;

const TRACK_FIELDS = ["net", "layer", "startX", "startY", "endX", "endY", "lineWidth", "primitiveLock"];
const VIA_FIELDS = ["net", "x", "y", "diameter", "holeDiameter", "primitiveLock"];
const MAX_EDITED = 500;
/** The editor stores lengths in its own unit, so a value comes back slightly different. */
const LENGTH_TOLERANCE = 0.02;

const isVia = (type: string): boolean => type.endsWith("Via");
const fieldsOf = (type: string): string[] => (isVia(type) ? VIA_FIELDS : TRACK_FIELDS);
const isRouteEdit = (op: Record<string, any>): boolean => /^(modify|delete)(Track|Via)$/.test(op.type);
const idsOf = (op: Record<string, any>): string[] => op.primitiveIds ?? [op.primitiveId];

export function validateRouteEdit(raw: Record<string, any>, type: string, index: number): Record<string, any> {
  const where = `operations[${index}] (${type})`;
  if (type.startsWith("delete")) {
    const ids = [...toArray(raw.primitiveIds), ...(raw.primitiveId ? [raw.primitiveId] : [])];
    if (ids.length === 0 || ids.some((id) => typeof id !== "string" || !id.trim())) {
      throw apiError("invalid_params", `${where} requires 'primitiveIds' or 'primitiveId'.`);
    }
    return { type, primitiveIds: [...new Set(ids as string[])] };
  }
  if (typeof raw.primitiveId !== "string" || !raw.primitiveId.trim()) {
    throw apiError("invalid_params", `${where} requires 'primitiveId'.`);
  }
  const changes = Object.fromEntries(
    fieldsOf(type)
      .filter((field) => raw[field] !== undefined)
      .map((field) => [field, raw[field]])
  );
  if (Object.keys(changes).length === 0) {
    throw apiError("invalid_params", `${where} needs at least one of: ${fieldsOf(type).join(", ")}.`);
  }
  if (changes.layer !== undefined && !isCopperLayer(changes.layer)) {
    throw apiError("invalid_params", `${where}: 'layer' must be the number of a copper layer.`);
  }
  for (const field of ["lineWidth", "diameter", "holeDiameter"]) {
    if (changes[field] !== undefined && !(isNumber(changes[field]) && Number(changes[field]) > 0)) {
      throw apiError("invalid_params", `${where}: '${field}' must be greater than 0.`);
    }
  }
  return { type, primitiveId: raw.primitiveId, ...changes };
}

export function validateRouteEditsAreDistinct(operations: Array<Record<string, any>>): void {
  const seen = new Set<string>();
  for (const id of operations.filter(isRouteEdit).flatMap(idsOf)) {
    if (seen.has(id)) {
      throw apiError("invalid_params", `The batch edits ${id} more than once. Put all its changes in one operation.`);
    }
    seen.add(id);
  }
  if (seen.size > MAX_EDITED) {
    throw apiError("invalid_params", `A batch can edit at most ${MAX_EDITED} tracks and vias.`);
  }
}

function describe(raw: unknown, api: RouteApi): EditedRoute {
  const read = (field: string): unknown => readState(raw, `getState_${field[0].toUpperCase()}${field.slice(1)}`, field);
  const fields = api === "pcb_PrimitiveVia" ? VIA_FIELDS : TRACK_FIELDS;
  return {
    primitiveId: String(read("primitiveId")),
    api,
    ...Object.fromEntries(fields.filter((f) => f !== "primitiveLock").map((field) => [field, read(field) ?? null])),
    ...(api === "pcb_PrimitiveArc" ? { arcAngle: read("arcAngle") ?? null } : {}),
    locked: Boolean(read("primitiveLock"))
  };
}

async function readRoutes(eda: EasyEdaApi, via: boolean): Promise<Map<string, EditedRoute>> {
  const found = new Map<string, EditedRoute>();
  const apis: RouteApi[] = via ? ["pcb_PrimitiveVia"] : ["pcb_PrimitiveLine", "pcb_PrimitiveArc"];
  for (const api of apis) {
    if (typeof eda[api]?.getAll !== "function") continue;
    for (const raw of toArray(await eda[api].getAll())) {
      const route = describe(raw, api);
      if (via || isCopperLayer(route.layer)) found.set(route.primitiveId, route);
    }
  }
  return found;
}

/** The current state of every track, arc and via that the batch edits. Missing ones are left out. */
export async function readEditedRoutes(
  eda: EasyEdaApi,
  operations: Array<Record<string, any>>
): Promise<EditedRoute[]> {
  const edits = operations.filter(isRouteEdit);
  const result: EditedRoute[] = [];
  for (const via of [false, true]) {
    const ids = edits.filter((op) => isVia(op.type) === via).flatMap(idsOf);
    if (ids.length === 0) continue;
    const routes = await readRoutes(eda, via);
    for (const id of ids) {
      const route = routes.get(id);
      if (route) result.push(route);
    }
  }
  return result;
}

export function assertRoutesEditable(operations: Array<Record<string, any>>, routes: EditedRoute[]): void {
  const byId = new Map(routes.map((route) => [route.primitiveId, route]));
  for (const op of operations.filter(isRouteEdit)) {
    const missing = idsOf(op).filter((id) => !byId.has(id));
    if (missing.length > 0) {
      const kind = isVia(op.type) ? "via" : "copper track or arc";
      throw apiError("not_found", `No ${kind} on the active PCB has these ids: ${missing.join(", ")}.`);
    }
    const locked = idsOf(op).filter((id) => byId.get(id)?.locked);
    if (locked.length > 0 && op.primitiveLock !== false) {
      throw apiError(
        "primitive_locked",
        `These are locked and were left alone: ${locked.join(", ")}. Unlock them first with primitiveLock: false in a modify operation.`
      );
    }
    if (op.type === "modifyVia") {
      const via = byId.get(op.primitiveId);
      const [diameter, hole] = [op.diameter ?? via?.diameter, op.holeDiameter ?? via?.holeDiameter].map(Number);
      if (diameter <= hole) {
        throw apiError("invalid_params", `Via ${op.primitiveId} would have a hole as large as the via itself.`);
      }
    }
  }
}

async function findRoute(eda: EasyEdaApi, op: Record<string, any>, id: string): Promise<EditedRoute | undefined> {
  return (await readRoutes(eda, isVia(op.type))).get(id);
}

const MOVES = ["net", "layer", "startX", "startY", "endX", "endY"];

/**
 * The editor cuts or joins a track that lands on a pad, a via or another track of its net. The track then has other ids,
 * and an undo leaves pieces behind. Such a track is deleted and drawn again in its final pieces instead.
 */
async function redrawTrack(
  eda: EasyEdaApi,
  before: EditedRoute,
  changes: Record<string, unknown>
): Promise<Record<string, unknown> | undefined> {
  const { primitiveId, api: _api, locked, lineWidth, ...place } = { ...before, ...changes } as EditedRoute;
  const target = {
    ...place,
    net: String(place.net ?? ""),
    width: Number(lineWidth),
    locked: Boolean(changes.primitiveLock ?? locked)
  } as unknown as Segment;
  const { tracks: pieces, replaced } = await settleTracksOnBoard(eda, [target], new Set([primitiveId]));
  if (pieces.length === 0) throw apiError("invalid_params", `${primitiveId} would have no length.`);
  if (pieces.length === 1 && replaced.length === 0) return undefined;

  await deleteReplaced(eda, [primitiveId, ...replaced]);
  for (const piece of pieces) {
    if (!(await drawTrack(eda, piece))) {
      throw apiError("mutation_rejected", `EasyEDA Pro removed ${primitiveId} but did not draw it in its new place.`);
    }
  }
  const primitiveIds = (await readTracks(eda))
    .filter((track) => pieces.some((piece) => overlap(track, piece)))
    .map((track) => track.primitiveId);
  if (primitiveIds.length === 0) {
    throw apiError("readback_failed", `${primitiveId} could not be read back after the change.`);
  }
  return {
    primitiveId: primitiveIds[0],
    primitiveIds,
    before,
    after: { ...before, ...changes, primitiveId: primitiveIds[0] },
    note: "The track meets others of its net, so EasyEDA Pro keeps it as other tracks with new ids."
  };
}

export async function modifyRoute(eda: EasyEdaApi, op: Record<string, any>): Promise<Record<string, unknown>> {
  const before = await findRoute(eda, op, op.primitiveId);
  if (!before) throw apiError("not_found", `${op.primitiveId} is no longer on the PCB.`);
  const { type: _type, primitiveId, ...changes } = op;
  if (before.api === "pcb_PrimitiveLine" && MOVES.some((field) => changes[field] !== undefined)) {
    const redrawn = await redrawTrack(eda, before, changes);
    if (redrawn) return redrawn;
  }
  const result = await eda[before.api].modify(primitiveId, changes);
  if (!result) throw apiError("mutation_rejected", `EasyEDA Pro did not change ${primitiveId}.`);
  const returnedId = readState(result, "getState_PrimitiveId", "primitiveId");
  const after = await findRoute(eda, op, String(returnedId ?? primitiveId));
  if (!after) throw apiError("readback_failed", `${primitiveId} could not be read back after the change.`);
  const ignored = Object.entries(changes).filter(([field, wanted]) => {
    const actual = field === "primitiveLock" ? after.locked : after[field];
    return typeof wanted === "number"
      ? !(Math.abs(Number(actual) - wanted) <= LENGTH_TOLERANCE)
      : String(actual ?? "") !== String(wanted);
  });
  if (ignored.length > 0) {
    throw apiError(
      "readback_verification_failed",
      `EasyEDA Pro did not apply ${ignored.map(([field]) => field).join(", ")} to ${primitiveId}.`
    );
  }
  return { primitiveId: after.primitiveId, before, after };
}

export async function deleteRoutes(eda: EasyEdaApi, op: Record<string, any>): Promise<string[]> {
  const routes = await readRoutes(eda, isVia(op.type));
  const byApi = new Map<RouteApi, string[]>();
  for (const id of op.primitiveIds as string[]) {
    const route = routes.get(id);
    if (!route) throw apiError("not_found", `${id} is no longer on the PCB.`);
    byApi.set(route.api, [...(byApi.get(route.api) ?? []), id]);
  }
  for (const [api, ids] of byApi) {
    if ((await eda[api].delete(ids)) === false) {
      throw apiError("mutation_rejected", `EasyEDA Pro did not delete ${ids.join(", ")}.`);
    }
  }
  const left = await readRoutes(eda, isVia(op.type));
  const remaining = (op.primitiveIds as string[]).filter((id) => left.has(id));
  if (remaining.length > 0) {
    throw apiError("readback_failed", `Still on the PCB after the deletion: ${remaining.join(", ")}.`);
  }
  return op.primitiveIds;
}
