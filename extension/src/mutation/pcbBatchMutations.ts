import { runInCommandGroup } from "../commandGroup.js";
import { componentTextProperties, findComponentText, modifyComponentText } from "../pcbComponentTexts.js";
import { createPcbSegment, toComponentLayer } from "../pcbNative.js";
import { apiError, ensureApi, isNumber, isRecord, optionalCall, toArray } from "../helpers.js";
import { assertDocumentTargetMatch, extractDocumentIdentity } from "../identity.js";
import { extensionMutations } from "./mutationManager.js";
import { pcbStringStyleArgs } from "./pcbAnnotationMutations.js";
import { findComponentInPcb } from "./pcbComponentMutations.js";
import { toOutlinePolygon } from "./pcbCopperKeepoutMutations.js";
import { overlap, type Segment } from "../../../src/pcb/joints.js";
import { settleTracksOnBoard } from "../pcbSettleTracks.js";
import { checkPcbPlan, describePlanCheck, planLayer } from "../pcbPlanBoard.js";
import {
  assertRoutesEditable,
  deleteRoutes,
  modifyRoute,
  readEditedRoutes,
  validateRouteEdit,
  validateRouteEditsAreDistinct
} from "./pcbRouteEdits.js";
import type { EasyEdaApi } from "../types.js";

const VALID_OP_TYPES = [
  "moveComponent",
  "rotateComponent",
  "flipComponent",
  "modifyComponentText",
  "createTrack",
  "modifyTrack",
  "deleteTrack",
  "createVia",
  "modifyVia",
  "deleteVia",
  "createPad",
  "createArc",
  "createLine",
  "createString",
  "createCopperZone",
  "createKeepout",
  "rebuildCopper"
] as const;

type PcbBatchOpType = (typeof VALID_OP_TYPES)[number];

function validatePcbOp(raw: unknown, index: number): Record<string, any> {
  if (!isRecord(raw)) {
    throw apiError("invalid_params", `operations[${index}] must be an object.`);
  }
  const type = String(raw.type ?? "") as PcbBatchOpType;
  if (!VALID_OP_TYPES.includes(type)) {
    throw apiError(
      "invalid_params",
      `operations[${index}]: unsupported type "${type}". Allowed: ${VALID_OP_TYPES.join(", ")}.`
    );
  }

  if (type === "moveComponent") {
    if (!raw.component) {
      throw apiError(
        "invalid_params",
        `operations[${index}] (moveComponent) requires 'component' (designator or primitiveId).`
      );
    }
    if (!isNumber(raw.x) || !isNumber(raw.y)) {
      throw apiError("invalid_params", `operations[${index}] (moveComponent) requires numeric 'x' and 'y'.`);
    }
    if (raw.layer !== undefined) toComponentLayer(raw.layer);
  } else if (type === "rotateComponent") {
    if (!raw.component || !isNumber(raw.rotation)) {
      throw apiError(
        "invalid_params",
        `operations[${index}] (rotateComponent) requires 'component' and numeric 'rotation'.`
      );
    }
  } else if (type === "flipComponent") {
    if (!raw.component) {
      throw apiError("invalid_params", `operations[${index}] (flipComponent) requires 'component'.`);
    }
    if (raw.layer !== undefined) toComponentLayer(raw.layer);
  } else if (type === "modifyComponentText") {
    if (!raw.component) {
      throw apiError("invalid_params", `operations[${index}] (modifyComponentText) requires 'component'.`);
    }
    componentTextProperties(raw);
  } else if (type === "createTrack") {
    const hasEndpoints = isNumber(raw.startX) && isNumber(raw.startY) && isNumber(raw.endX) && isNumber(raw.endY);
    const hasPoints =
      Array.isArray(raw.points) &&
      raw.points.length >= 4 &&
      raw.points.length % 2 === 0 &&
      raw.points.every((n) => typeof n === "number" && Number.isFinite(n));
    if (!hasEndpoints && !hasPoints) {
      throw apiError(
        "invalid_params",
        `operations[${index}] (createTrack) requires either (startX, startY, endX, endY) or a flat 'points' array [x1,y1,x2,y2,...].`
      );
    }
    const path = hasPoints ? (raw.points as number[]) : [raw.startX, raw.startY, raw.endX, raw.endY];
    for (let i = 2; i < path.length; i += 2) {
      if (path[i] === path[i - 2] && path[i + 1] === path[i - 1]) {
        throw apiError("invalid_params", `operations[${index}] (createTrack) has a segment with no length.`);
      }
    }
  } else if (type === "modifyTrack" || type === "modifyVia" || type === "deleteTrack" || type === "deleteVia") {
    return validateRouteEdit(raw, type, index);
  } else if (type === "createVia") {
    if (!isNumber(raw.x) || !isNumber(raw.y) || !isNumber(raw.holeDiameter) || !isNumber(raw.diameter)) {
      throw apiError(
        "invalid_params",
        `operations[${index}] (createVia) requires numeric 'x', 'y', 'holeDiameter', and 'diameter'.`
      );
    }
    if (Number(raw.holeDiameter) <= 0 || Number(raw.diameter) <= Number(raw.holeDiameter)) {
      throw apiError("invalid_params", `operations[${index}] (createVia) requires diameter > holeDiameter > 0.`);
    }
  } else if (type === "createPad") {
    if (!isNumber(raw.x) || !isNumber(raw.y)) {
      throw apiError("invalid_params", `operations[${index}] (createPad) requires numeric 'x' and 'y'.`);
    }
  } else if (type === "createArc") {
    if (
      !isNumber(raw.startX) ||
      !isNumber(raw.startY) ||
      !isNumber(raw.endX) ||
      !isNumber(raw.endY) ||
      !isNumber(raw.arcAngle)
    ) {
      throw apiError(
        "invalid_params",
        `operations[${index}] (createArc) requires startX, startY, endX, endY, arcAngle.`
      );
    }
  } else if (type === "createLine") {
    if (!isNumber(raw.startX) || !isNumber(raw.startY) || !isNumber(raw.endX) || !isNumber(raw.endY)) {
      throw apiError("invalid_params", `operations[${index}] (createLine) requires startX, startY, endX, endY.`);
    }
  } else if (type === "createString") {
    if (typeof raw.text !== "string" || !raw.text.trim() || !isNumber(raw.x) || !isNumber(raw.y)) {
      throw apiError("invalid_params", `operations[${index}] (createString) requires 'text', 'x', and 'y'.`);
    }
  } else if (type === "createCopperZone" || type === "createKeepout") {
    if (!raw.polygon) {
      throw apiError("invalid_params", `operations[${index}] (${type}) requires 'polygon'.`);
    }
    if (type === "createCopperZone" && (typeof raw.net !== "string" || !raw.net.trim())) {
      throw apiError(
        "invalid_params",
        `operations[${index}] (createCopperZone) requires the name of an existing 'net'.`
      );
    }
  }

  return raw;
}

export async function preparePcbBatchMutation(
  api: () => EasyEdaApi,
  params: Record<string, any>
): Promise<Record<string, unknown>> {
  const eda = api();
  const documentInfo = await optionalCall(() => eda.dmt_SelectControl?.getCurrentDocumentInfo?.());
  const currentTarget = extractDocumentIdentity(documentInfo);

  if (params.target) {
    assertDocumentTargetMatch(params.target, currentTarget);
  }
  if (currentTarget.documentType !== "pcb") {
    throw apiError(
      "invalid_target_type",
      `Active document is '${currentTarget.documentType}'. PCB batch mutations require an active PCB document.`
    );
  }

  if (!Array.isArray(params.operations) || params.operations.length === 0) {
    throw apiError("invalid_params", "Field 'operations' must be a non-empty array of PCB operations.");
  }
  if (params.operations.length > 100) {
    throw apiError("invalid_params", "PCB batch supports at most 100 operations per confirmation.");
  }

  const validatedOps = params.operations.map((op: unknown, idx: number) => validatePcbOp(op, idx));
  validateRouteEditsAreDistinct(validatedOps);
  const stopOnError = params.stopOnError !== false;

  const countsByType: Record<string, number> = {};
  for (const op of validatedOps) {
    countsByType[op.type] = (countsByType[op.type] ?? 0) + 1;
  }

  const componentTexts: Array<Record<string, unknown>> = [];
  for (const op of validatedOps) {
    if (op.type !== "modifyComponentText") continue;
    const component = await findComponentInPcb(api, String(op.component));
    componentTexts.push({ component: component.designator, ...(await findComponentText(eda, component, op.key)) });
  }

  const editedRoutes = await readEditedRoutes(eda, validatedOps);
  assertRoutesEditable(validatedOps, editedRoutes);
  const check = await checkPcbPlan(eda, validatedOps);

  const before = {
    componentCount: toArray(await optionalCall(() => eda.pcb_PrimitiveComponent?.getAll?.())).length,
    viaCount: toArray(await optionalCall(() => eda.pcb_PrimitiveVia?.getAll?.())).length,
    ...(componentTexts.length > 0 ? { componentTexts } : {}),
    ...(editedRoutes.length > 0 ? { editedRoutes } : {})
  };

  const operation = {
    action: "batchPcb",
    stopOnError,
    operations: validatedOps
  };

  const summaryParts = Object.entries(countsByType).map(([k, v]) => `${v}× ${k}`);
  const record = extensionMutations.prepare({
    domain: "pcb",
    action: "batchPcb",
    target: currentTarget,
    operation,
    before,
    requestedAfter: {
      operationCount: validatedOps.length,
      stopOnError,
      countsByType,
      operations: validatedOps
    },
    changedKeys: Object.keys(countsByType),
    scope: `document:${currentTarget.documentId ?? "active_pcb"}`,
    impact: `Executes ${validatedOps.length} PCB operation(s) in a single batch: ${summaryParts.join(", ")}.${describePlanCheck(check)}`,
    ttlMs: 10 * 60_000
  });

  return {
    mutationId: record.mutationId,
    confirmation: record.confirmation,
    action: record.action,
    target: record.target,
    preview: record.preview,
    ...(check ? { check } : {}),
    expiresAt: record.expiresAt
  };
}

/** The state to compare with the preview: tracks and vias that the batch edits must still be as they were shown. */
export async function readBatchBefore(eda: EasyEdaApi, record: { before: any; operation: any }): Promise<unknown> {
  if (!record.before?.editedRoutes) return record.before;
  return { ...record.before, editedRoutes: await readEditedRoutes(eda, record.operation.operations) };
}

function extractPrimitiveId(res: unknown): string | undefined {
  if (typeof res === "string" && res.trim()) return res.trim();
  if (isRecord(res)) {
    const fn = res.getState_PrimitiveId;
    if (typeof fn === "function") {
      try {
        const val = fn.call(res);
        if (typeof val === "string" && val.trim()) return val.trim();
      } catch {
        // ignore
      }
    }
    for (const key of ["primitiveId", "id", "uuid"]) {
      if (typeof res[key] === "string" && (res[key] as string).trim()) return (res[key] as string).trim();
    }
  }
  return undefined;
}

function requirePrimitiveId(created: unknown, type: string): string {
  const id = extractPrimitiveId(created);
  if (!id) {
    throw apiError(
      "creation_failed",
      `${type} did not return a created primitive; EasyEDA Pro rejected the operation.`
    );
  }
  return id;
}

function assertModified(result: unknown, type: string): void {
  if (result === undefined || result === null || result === false) {
    throw apiError("modification_failed", `${type} was rejected by EasyEDA Pro.`);
  }
}

/** The whole batch is one undo step, and a batch that stops halfway is rolled back when the editor allows it. */
export async function executePcbBatchMutation(
  api: () => EasyEdaApi,
  operation: Record<string, any>
): Promise<{ executed: boolean; readback: Record<string, unknown> }> {
  const { result, undoGroup } = await runInCommandGroup(
    api(),
    "MCP: PCB batch",
    () => runPcbBatch(api, operation),
    (error, rolledBack) => {
      const { code, details } = error as { code?: string; details?: { stoppedAt?: string; remains?: string } };
      if (code !== "batch_aborted" || !details) return error;
      return apiError(
        "batch_aborted",
        `${details.stoppedAt} ${rolledBack ? "EasyEDA Pro rolled back the whole batch." : details.remains}`
      );
    }
  );
  return { ...result, readback: { ...result.readback, undoGroup } };
}

/** Everything that decides where the editor cuts a track, or that takes an old track away, comes before the new ones. */
const BEFORE_TRACKS = new Set([
  "createTrack",
  "modifyTrack",
  "deleteTrack",
  "modifyVia",
  "deleteVia",
  "createPad",
  "moveComponent",
  "rotateComponent",
  "flipComponent"
]);

/** The operation after which the batch draws its tracks, or -1 when it has none. */
function lastBeforeTracks(ops: Array<Record<string, any>>): number {
  if (!ops.some((op) => op.type === "createTrack")) return -1;
  return ops.reduce((last, op, i) => (BEFORE_TRACKS.has(op.type) ? i : last), -1);
}

interface BatchTrack extends Segment {
  /** The layer as the operation gave it. */
  givenLayer: unknown;
}

function trackSegments(op: Record<string, any>): BatchTrack[] {
  const path: number[] =
    Array.isArray(op.points) && op.points.length >= 4
      ? op.points
      : [Number(op.startX), Number(op.startY), Number(op.endX), Number(op.endY)];
  const givenLayer = op.layer ?? 1;
  const segments: BatchTrack[] = [];
  for (let i = 0; i + 3 < path.length; i += 2) {
    segments.push({
      net: String(op.net ?? ""),
      layer: planLayer(givenLayer, 1),
      givenLayer,
      width: isNumber(op.lineWidth) ? Number(op.lineWidth) : 10,
      startX: path[i],
      startY: path[i + 1],
      endX: path[i + 2],
      endY: path[i + 3],
      locked: Boolean(op.primitiveLock)
    });
  }
  return segments;
}

/**
 * Draws the tracks of the whole batch together. A piece can belong to several operations when they continue or cover
 * each other, so each operation reports the pieces that it shares a stretch with.
 */
async function drawBatchTracks(
  eda: EasyEdaApi,
  ops: Array<Record<string, any>>,
  stopOnError: boolean
): Promise<{
  results: Array<Record<string, unknown>>;
  failures: Array<{ index: number; message: string; leftoverIds: string[] }>;
}> {
  const wanted = ops.flatMap((op, index) =>
    op.type === "createTrack" ? [{ index, segments: trackSegments(op) }] : []
  );
  const pieces = await settleTracksOnBoard(
    eda,
    wanted.flatMap(({ segments }) => segments)
  );
  const ids = new Map<BatchTrack, string>();
  const errors = new Map<BatchTrack, string>();
  for (const piece of pieces) {
    try {
      ids.set(piece, requirePrimitiveId(await drawTrack(eda, piece), "createTrack"));
    } catch (error) {
      errors.set(piece, error instanceof Error ? error.message : String(error));
      if (stopOnError) break;
    }
  }

  const results: Array<Record<string, unknown>> = [];
  const failures: Array<{ index: number; message: string; leftoverIds: string[] }> = [];
  for (const { index, segments } of wanted) {
    const own = pieces.filter(
      (piece) =>
        piece.width === segments[0].width &&
        piece.locked === segments[0].locked &&
        segments.some((segment) => overlap(piece, segment))
    );
    const primitiveIds = own.flatMap((piece) => ids.get(piece) ?? []);
    const message = own.map((piece) => errors.get(piece)).find(Boolean);
    if (message) failures.push({ index, message, leftoverIds: primitiveIds });
    else if (primitiveIds.length === own.length) {
      const { net, givenLayer } = segments[0];
      results.push({
        index,
        type: "createTrack",
        ok: true,
        net,
        layer: givenLayer,
        segmentCount: primitiveIds.length,
        primitiveIds
      });
    }
  }
  return { results, failures };
}

async function drawTrack(eda: EasyEdaApi, track: BatchTrack): Promise<unknown> {
  const { net, givenLayer: layer, startX, startY, endX, endY, width: lineWidth } = track;
  try {
    if (eda.pcb_PrimitiveLine?.create) {
      return await eda.pcb_PrimitiveLine.create(
        net,
        layer,
        startX,
        startY,
        endX,
        endY,
        lineWidth,
        Boolean(track.locked)
      );
    }
    if (eda.pcb_PrimitiveTrack?.create) {
      return await eda.pcb_PrimitiveTrack.create({ net, layer, startX, startY, endX, endY, lineWidth });
    }
  } catch (error) {
    throw apiError(
      "creation_failed",
      `EasyEDA Pro refused the segment (${startX}, ${startY}) to (${endX}, ${endY}) on layer ${layer}: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }
  return ensureApi("pcb_PrimitiveLine", "create", eda);
}

async function runPcbBatch(
  api: () => EasyEdaApi,
  operation: Record<string, any>
): Promise<{ executed: boolean; readback: Record<string, unknown> }> {
  const eda = api();
  const ops = Array.isArray(operation.operations) ? (operation.operations as Array<Record<string, any>>) : [];
  const stopOnError = operation.stopOnError !== false;

  const results: Array<Record<string, unknown>> = [];
  let succeeded = 0;
  let failed = 0;

  const fail = (index: number, message: string, leftoverIds: string[] = []): void => {
    failed++;
    const type = String(ops[index].type);
    results.push({ index, type, ok: false, error: message, ...(leftoverIds.length > 0 ? { leftoverIds } : {}) });
    if (!stopOnError) return;
    const applied = results.filter((entry) => entry.ok);
    const remains =
      `${applied.length} other operation(s) were already applied and were NOT rolled back: ${JSON.stringify(
        applied.map(({ index, type, primitiveId, primitiveIds }) => ({ index, type, primitiveId, primitiveIds }))
      )}` + (leftoverIds.length > 0 ? `. The failed operation also left behind: ${JSON.stringify(leftoverIds)}` : "");
    throw apiError("batch_aborted", `Batch stopped at operations[${index}].`, {
      stoppedAt: `Batch stopped at operations[${index}] (${type}): ${message}.`,
      remains
    });
  };

  const drawAfter = lastBeforeTracks(ops);
  for (let i = 0; i < ops.length; i++) {
    const op = ops[i];
    extensionMutations.reportProgress(i, ops.length);
    let problem: string | undefined;
    try {
      if (op.type === "moveComponent") {
        const comp = await findComponentInPcb(api, String(op.component));
        const mod: Record<string, unknown> = { x: Number(op.x), y: Number(op.y) };
        if (isNumber(op.rotation)) mod.rotation = Number(op.rotation);
        if (op.layer !== undefined) {
          mod.layer = toComponentLayer(op.layer);
        }
        ensureApi("pcb_PrimitiveComponent", "modify", eda);
        assertModified(await eda.pcb_PrimitiveComponent.modify(comp.primitiveId, mod), op.type);
        results.push({
          index: i,
          type: op.type,
          ok: true,
          primitiveId: comp.primitiveId,
          designator: comp.designator,
          ...mod
        });
        succeeded++;
      } else if (op.type === "rotateComponent") {
        const comp = await findComponentInPcb(api, String(op.component));
        ensureApi("pcb_PrimitiveComponent", "modify", eda);
        assertModified(
          await eda.pcb_PrimitiveComponent.modify(comp.primitiveId, { rotation: Number(op.rotation) }),
          op.type
        );
        results.push({
          index: i,
          type: op.type,
          ok: true,
          primitiveId: comp.primitiveId,
          designator: comp.designator,
          rotation: Number(op.rotation)
        });
        succeeded++;
      } else if (op.type === "flipComponent") {
        const comp = await findComponentInPcb(api, String(op.component));
        const toLayer = op.layer !== undefined ? toComponentLayer(op.layer) : comp.side === "top" ? 2 : 1;
        ensureApi("pcb_PrimitiveComponent", "modify", eda);
        assertModified(await eda.pcb_PrimitiveComponent.modify(comp.primitiveId, { layer: toLayer }), op.type);
        results.push({
          index: i,
          type: op.type,
          ok: true,
          primitiveId: comp.primitiveId,
          designator: comp.designator,
          layer: toLayer
        });
        succeeded++;
      } else if (op.type === "modifyComponentText") {
        const comp = await findComponentInPcb(api, String(op.component));
        const { before, after } = await modifyComponentText(eda, comp, op);
        results.push({ index: i, type: op.type, ok: true, designator: comp.designator, before, after });
        succeeded++;
      } else if (op.type === "modifyTrack" || op.type === "modifyVia") {
        results.push({ index: i, type: op.type, ok: true, ...(await modifyRoute(eda, op)) });
        succeeded++;
      } else if (op.type === "deleteTrack" || op.type === "deleteVia") {
        results.push({ index: i, type: op.type, ok: true, deletedIds: await deleteRoutes(eda, op) });
        succeeded++;
      } else if (op.type === "createVia") {
        ensureApi("pcb_PrimitiveVia", "create", eda);
        const created = await eda.pcb_PrimitiveVia.create(
          String(op.net ?? ""),
          Number(op.x),
          Number(op.y),
          op.holeDiameter,
          op.diameter
        );
        results.push({
          index: i,
          type: op.type,
          ok: true,
          primitiveId: requirePrimitiveId(created, op.type),
          net: String(op.net ?? ""),
          x: Number(op.x),
          y: Number(op.y)
        });
        succeeded++;
      } else if (op.type === "createPad") {
        ensureApi("pcb_PrimitivePad", "create", eda);
        const created = await eda.pcb_PrimitivePad.create(
          op.layer ?? 12,
          String(op.padNumber ?? "1"),
          Number(op.x),
          Number(op.y),
          op.rotation ?? 0,
          op.padShape,
          String(op.net ?? ""),
          op.hole
        );
        results.push({
          index: i,
          type: op.type,
          ok: true,
          primitiveId: requirePrimitiveId(created, op.type),
          x: Number(op.x),
          y: Number(op.y)
        });
        succeeded++;
      } else if (op.type === "createArc") {
        const created = await createPcbSegment(eda, {
          net: String(op.net ?? ""),
          layer: Number(op.layer ?? 1),
          startX: Number(op.startX),
          startY: Number(op.startY),
          endX: Number(op.endX),
          endY: Number(op.endY),
          arcAngle: Number(op.arcAngle),
          lineWidth: op.lineWidth,
          primitiveLock: Boolean(op.primitiveLock)
        });
        results.push({ index: i, type: op.type, ok: true, primitiveId: requirePrimitiveId(created, op.type) });
        succeeded++;
      } else if (op.type === "createLine") {
        const created = await createPcbSegment(eda, {
          net: String(op.net ?? ""),
          layer: Number(op.layer ?? 3),
          startX: Number(op.startX),
          startY: Number(op.startY),
          endX: Number(op.endX),
          endY: Number(op.endY),
          arcAngle: undefined,
          lineWidth: op.lineWidth,
          primitiveLock: Boolean(op.primitiveLock)
        });
        results.push({ index: i, type: op.type, ok: true, primitiveId: requirePrimitiveId(created, op.type) });
        succeeded++;
      } else if (op.type === "createString") {
        ensureApi("pcb_PrimitiveString", "create", eda);
        const created = await eda.pcb_PrimitiveString.create(
          op.layer ?? 3,
          Number(op.x),
          Number(op.y),
          String(op.text),
          ...pcbStringStyleArgs(op)
        );
        results.push({ index: i, type: op.type, ok: true, primitiveId: requirePrimitiveId(created, op.type) });
        succeeded++;
      } else if (op.type === "createCopperZone") {
        ensureApi("pcb_PrimitivePour", "create", eda);
        const poly = toOutlinePolygon(eda, op.polygon);
        const created = await eda.pcb_PrimitivePour.create(
          String(op.net).trim(),
          op.layer ?? 1,
          poly,
          op.pourFillMethod ?? "solid",
          Boolean(op.preserveSilos),
          op.pourName,
          undefined,
          op.lineWidth,
          Boolean(op.primitiveLock)
        );
        results.push({ index: i, type: op.type, ok: true, primitiveId: requirePrimitiveId(created, op.type) });
        succeeded++;
      } else if (op.type === "createKeepout") {
        ensureApi("pcb_PrimitiveRegion", "create", eda);
        const poly = toOutlinePolygon(eda, op.polygon);
        const created = await eda.pcb_PrimitiveRegion.create(
          op.layer ?? 1,
          poly,
          op.ruleType,
          op.regionName,
          op.lineWidth,
          Boolean(op.primitiveLock)
        );
        results.push({ index: i, type: op.type, ok: true, primitiveId: requirePrimitiveId(created, op.type) });
        succeeded++;
      } else if (op.type === "rebuildCopper") {
        ensureApi("pcb_PrimitivePour", "rebuildAllCopperRegions", eda);
        await eda.pcb_PrimitivePour.rebuildAllCopperRegions();
        results.push({ index: i, type: op.type, ok: true });
        succeeded++;
      }
    } catch (error) {
      problem = error instanceof Error ? error.message : String(error);
    }
    if (problem !== undefined) fail(i, problem);
    if (i !== drawAfter) continue;

    const drawn = await drawBatchTracks(eda, ops, stopOnError);
    results.push(...drawn.results);
    succeeded += drawn.results.length;
    for (const { index, message, leftoverIds } of drawn.failures) fail(index, message, leftoverIds);
  }
  results.sort((a, b) => Number(a.index) - Number(b.index));

  extensionMutations.reportProgress(ops.length, ops.length);
  return {
    executed: failed === 0 || succeeded > 0,
    readback: {
      action: "batchPcb",
      totalOperations: ops.length,
      succeeded,
      failed,
      results
    }
  };
}
