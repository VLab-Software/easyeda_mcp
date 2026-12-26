import { modifyPart, toPartProperties } from "../partProperties.js";
import { findDevice, toNetFlagType, type FoundDevice } from "../deviceLookup.js";
import { apiError, ensureApi, isNumber, isRecord, optionalCall, toArray } from "../helpers.js";
import { assertDocumentTargetMatch, extractDocumentIdentity } from "../identity.js";
import { extensionMutations } from "./mutationManager.js";
import {
  findComponentInSchematic,
  readComponentPins,
  type ResolvedComponentPin
} from "./schematicComponentMutations.js";
import { normalizeLineCoordinates } from "./schematicWireMutations.js";
import type { EasyEdaApi } from "../types.js";

const VALID_OP_TYPES = [
  "createComponent",
  "createNetFlag",
  "createPort",
  "createWire",
  "addNetLabel",
  "createText",
  "createRectangle"
] as const;

type SchematicBatchOpType = (typeof VALID_OP_TYPES)[number];

export interface PinReference {
  component: string;
  pin: string;
}

export function parsePinReference(ref: string): PinReference {
  const trimmed = ref.trim();
  const dotIdx = trimmed.indexOf(".");
  if (dotIdx <= 0 || dotIdx === trimmed.length - 1) {
    throw apiError(
      "invalid_params",
      `Invalid pin reference "${ref}". Expected format "<designator>.<pinNumberOrName>", e.g. "R1.2" or "U1.GND".`
    );
  }
  return {
    component: trimmed.slice(0, dotIdx).trim(),
    pin: trimmed.slice(dotIdx + 1).trim()
  };
}

export function buildRoutedCoordinates(
  p1: { x: number; y: number },
  p2: { x: number; y: number },
  routing: "direct" | "orthogonal_h" | "orthogonal_v" = "orthogonal_h"
): number[] {
  if (routing === "direct" || p1.x === p2.x || p1.y === p2.y) {
    return [p1.x, p1.y, p2.x, p2.y];
  }
  if (routing === "orthogonal_v") {
    return [p1.x, p1.y, p1.x, p2.y, p2.x, p2.y];
  }
  return [p1.x, p1.y, p2.x, p1.y, p2.x, p2.y];
}

function validateOperation(raw: unknown, index: number): Record<string, any> {
  if (!isRecord(raw)) {
    throw apiError("invalid_params", `operations[${index}] must be an object.`);
  }
  const type = String(raw.type ?? "") as SchematicBatchOpType;
  if (!VALID_OP_TYPES.includes(type)) {
    throw apiError(
      "invalid_params",
      `operations[${index}]: unsupported type "${type}". Allowed: ${VALID_OP_TYPES.join(", ")}.`
    );
  }

  if (type === "createComponent") {
    if (!raw.device && !raw.lcscId) {
      throw apiError("invalid_params", `operations[${index}] (createComponent) requires 'device' or 'lcscId'.`);
    }
    if (!isNumber(raw.x) || !isNumber(raw.y)) {
      throw apiError("invalid_params", `operations[${index}] (createComponent) requires numeric 'x' and 'y'.`);
    }
  } else if (type === "createNetFlag") {
    if (typeof raw.net !== "string" || !raw.net.trim()) {
      throw apiError("invalid_params", `operations[${index}] (createNetFlag) requires 'net'.`);
    }
    if (!raw.attachToPin && (!isNumber(raw.x) || !isNumber(raw.y))) {
      throw apiError(
        "invalid_params",
        `operations[${index}] (createNetFlag) requires numeric 'x' and 'y' or 'attachToPin'.`
      );
    }
    if (typeof raw.attachToPin === "string") parsePinReference(raw.attachToPin);
    if (raw.flagType !== undefined) toNetFlagType(raw.flagType);
  } else if (type === "createPort") {
    toNetPortDirection(raw.portType ?? raw.direction);
    if (typeof raw.name !== "string" || !raw.name.trim()) {
      throw apiError("invalid_params", `operations[${index}] (createPort) requires 'name'.`);
    }
    if (!raw.attachToPin && (!isNumber(raw.x) || !isNumber(raw.y))) {
      throw apiError(
        "invalid_params",
        `operations[${index}] (createPort) requires numeric 'x' and 'y' or 'attachToPin'.`
      );
    }
    if (typeof raw.attachToPin === "string") parsePinReference(raw.attachToPin);
  } else if (type === "createWire") {
    const hasCoords = raw.coordinates !== undefined || raw.line !== undefined;
    const hasPins = typeof raw.fromPin === "string" && typeof raw.toPin === "string";
    if (!hasCoords && !hasPins) {
      throw apiError(
        "invalid_params",
        `operations[${index}] (createWire) requires either 'coordinates' or both 'fromPin' and 'toPin'.`
      );
    }
    if (hasCoords) {
      normalizeLineCoordinates(raw.coordinates ?? raw.line);
    }
    if (hasPins) {
      parsePinReference(String(raw.fromPin));
      parsePinReference(String(raw.toPin));
    }
  } else if (type === "addNetLabel") {
    if (typeof raw.net !== "string" || !raw.net.trim()) {
      throw apiError("invalid_params", `operations[${index}] (addNetLabel) requires 'net'.`);
    }
    if (!raw.attachToPin && (!isNumber(raw.x) || !isNumber(raw.y))) {
      throw apiError(
        "invalid_params",
        `operations[${index}] (addNetLabel) requires numeric 'x' and 'y' or 'attachToPin'.`
      );
    }
    if (typeof raw.attachToPin === "string") parsePinReference(raw.attachToPin);
  } else if (type === "createText") {
    if (typeof raw.content !== "string" || !raw.content.trim() || !isNumber(raw.x) || !isNumber(raw.y)) {
      throw apiError("invalid_params", `operations[${index}] (createText) requires 'content', 'x', and 'y'.`);
    }
  } else if (type === "createRectangle") {
    if (!isNumber(raw.x) || !isNumber(raw.y) || !isNumber(raw.width) || !isNumber(raw.height)) {
      throw apiError(
        "invalid_params",
        `operations[${index}] (createRectangle) requires 'x', 'y', 'width', and 'height'.`
      );
    }
  }

  return raw;
}

export async function prepareSchematicBatchMutation(
  api: () => EasyEdaApi,
  params: Record<string, any>
): Promise<Record<string, unknown>> {
  const eda = api();
  const documentInfo = await optionalCall(() => eda.dmt_SelectControl?.getCurrentDocumentInfo?.());
  const currentTarget = extractDocumentIdentity(documentInfo);

  if (params.target) {
    assertDocumentTargetMatch(params.target, currentTarget);
  }
  if (currentTarget.documentType !== "schematic") {
    throw apiError(
      "invalid_target_type",
      `Active document is '${currentTarget.documentType}'. Schematic batch mutations require an active schematic document.`
    );
  }

  if (!Array.isArray(params.operations) || params.operations.length === 0) {
    throw apiError("invalid_params", "Field 'operations' must be a non-empty array of schematic operations.");
  }
  if (params.operations.length > 100) {
    throw apiError("invalid_params", "Schematic batch supports at most 100 operations per confirmation.");
  }

  const validatedOps = params.operations.map((op: unknown, idx: number) => validateOperation(op, idx));
  const stopOnError = params.stopOnError !== false;

  const { operations, devices } = await resolveDevices(eda, validatedOps);

  const countsByType: Record<string, number> = {};
  for (const op of validatedOps) {
    countsByType[op.type] = (countsByType[op.type] ?? 0) + 1;
  }

  const before = {
    componentCount: toArray(await optionalCall(() => eda.sch_PrimitiveComponent?.getAll?.(undefined, false))).length,
    wireCount: toArray(await optionalCall(() => eda.sch_PrimitiveWire?.getAll?.())).length
  };

  const operation = {
    action: "batchSchematic",
    stopOnError,
    operations
  };

  const summaryParts = Object.entries(countsByType).map(([k, v]) => `${v}× ${k}`);
  const record = extensionMutations.prepare({
    domain: "schematic",
    action: "batchSchematic",
    target: currentTarget,
    operation,
    before,
    requestedAfter: {
      operationCount: validatedOps.length,
      stopOnError,
      countsByType,
      operations
    },
    changedKeys: Object.keys(countsByType),
    scope: `document:${currentTarget.documentId ?? "active"}`,
    impact: `Executes ${validatedOps.length} schematic operation(s) in a single batch: ${summaryParts.join(", ")}.${partsNote(devices)}${slowBatchNote(countsByType.createComponent)}`,
    ttlMs: 10 * 60_000
  });

  return {
    mutationId: record.mutationId,
    confirmation: record.confirmation,
    action: record.action,
    target: record.target,
    preview: record.preview,
    expiresAt: record.expiresAt
  };
}

function partsNote(devices: Array<Record<string, unknown>>): string {
  const names = devices.map(({ query, name, uuid }) => `"${query}" is ${String(name ?? uuid)}`);
  return names.length > 0 ? ` Parts found in the library: ${names.join("; ")}.` : "";
}

/** The editor takes up to 2 s to place a component, and a call stops waiting after 45 s. */
function slowBatchNote(components = 0): string {
  if (components * 2 < 45) return "";
  return (
    ` Placing ${components} components can take about ${components * 2} s. If the call returns "unknown", the batch is ` +
    "still running: poll easyeda_get_mutation_result until lockHeld is false, and do not open another document."
  );
}

/** Looks every part up before anything is drawn, so that the preview shows which parts the batch places. */
async function resolveDevices(
  eda: EasyEdaApi,
  ops: Array<Record<string, any>>
): Promise<{ operations: Array<Record<string, any>>; devices: Array<Record<string, unknown>> }> {
  const found = new Map<string, FoundDevice>();
  const operations: Array<Record<string, any>> = [];
  for (const op of ops) {
    const lcscId = String(op.lcscId ?? "").trim();
    const query = lcscId || op.device;
    if (op.type !== "createComponent" || typeof query !== "string") {
      operations.push(op);
      continue;
    }
    const known = found.get(query) ?? (await findDevice(eda, query, Boolean(lcscId)));
    found.set(query, known);
    operations.push({ ...op, device: known });
  }
  return { operations, devices: [...found].map(([query, device]) => ({ query, ...device })) };
}

async function resolvePinCoords(
  api: () => EasyEdaApi,
  pinRegistry: Map<string, ResolvedComponentPin[]>,
  refString: string
): Promise<{ x: number; y: number; component: string; pin: ResolvedComponentPin }> {
  const ref = parsePinReference(refString);
  const compKey = ref.component.toUpperCase();

  let pins = pinRegistry.get(compKey);
  if (!pins) {
    const comp = await findComponentInSchematic(api, ref.component);
    pins = await readComponentPins(api, comp.primitiveId);
    pinRegistry.set(compKey, pins);
    if (comp.designator) pinRegistry.set(comp.designator.toUpperCase(), pins);
    if (comp.primitiveId) pinRegistry.set(comp.primitiveId.toUpperCase(), pins);
  }

  const targetUpper = ref.pin.toUpperCase();
  const matched =
    pins.find((p) => p.pinNumber.toUpperCase() === targetUpper) ??
    pins.find((p) => p.pinName.toUpperCase() === targetUpper);

  if (!matched) {
    const available = pins.map(
      (p) => `${p.pinNumber}${p.pinName && p.pinName !== p.pinNumber ? `(${p.pinName})` : ""}`
    );
    throw apiError(
      "pin_not_found",
      `Pin "${ref.pin}" not found on component "${ref.component}". Available pins: [${available.join(", ")}].`
    );
  }

  return { x: matched.x, y: matched.y, component: ref.component, pin: matched };
}

function requirePrimitiveId(created: any, type: string): string {
  const id =
    created?.getState_PrimitiveId?.() ??
    created?.primitiveId ??
    created?.id ??
    (typeof created === "string" ? created : undefined);
  if (!id) {
    throw apiError(
      "creation_failed",
      `${type} did not return a created primitive; EasyEDA Pro rejected the operation.`
    );
  }
  return String(id);
}

/** Any other value makes createNetPort hang in the editor, so unknown ones are rejected. */
export function toNetPortDirection(value: unknown): "IN" | "OUT" | "BI" {
  const key = String(value ?? "BI")
    .trim()
    .toUpperCase();
  if (key === "IN" || key === "INPUT") return "IN";
  if (key === "OUT" || key === "OUTPUT") return "OUT";
  if (["BI", "BIDIRECTIONAL", "INOUT", "UNSPECIFIED", ""].includes(key)) return "BI";
  throw apiError("invalid_params", `Unsupported port type "${String(value)}". Use input, output or bidirectional.`);
}

export async function executeSchematicBatchMutation(
  api: () => EasyEdaApi,
  operation: Record<string, any>
): Promise<{ executed: boolean; readback: Record<string, unknown> }> {
  const eda = api();
  const ops = Array.isArray(operation.operations) ? (operation.operations as Array<Record<string, any>>) : [];
  const stopOnError = operation.stopOnError !== false;

  const pinRegistry = new Map<string, ResolvedComponentPin[]>();
  const results: Array<Record<string, unknown>> = [];
  const createdComponents: Array<Record<string, unknown>> = [];
  const createdWires: Array<Record<string, unknown>> = [];
  const createdFlags: Array<Record<string, unknown>> = [];
  const createdPorts: Array<Record<string, unknown>> = [];

  let succeeded = 0;
  let failed = 0;

  for (let i = 0; i < ops.length; i++) {
    const op = ops[i];
    extensionMutations.reportProgress(i, ops.length);
    // What this operation has already created, so that a failure halfway can report it.
    const createdIds: string[] = [];
    try {
      if (op.type === "createComponent") {
        ensureApi("sch_PrimitiveComponent", "create", eda);
        const created = await eda.sch_PrimitiveComponent.create(
          op.device,
          Number(op.x),
          Number(op.y),
          op.subPartName,
          isNumber(op.rotation) ? Number(op.rotation) : 0,
          Boolean(op.mirror),
          op.addIntoBom !== false,
          op.addIntoPcb !== false
        );
        const primitiveId =
          created?.getState_PrimitiveId?.() ??
          created?.primitiveId ??
          created?.id ??
          created?.uuid ??
          (typeof created === "string" ? created : undefined);

        if (!primitiveId) {
          throw apiError("creation_failed", `operations[${i}] createComponent did not return a primitiveId.`);
        }

        createdIds.push(String(primitiveId));

        const modProps: Record<string, unknown> = {};
        if (op.designator) modProps.designator = String(op.designator).trim();
        if (op.value !== undefined) modProps.value = String(op.value).trim();
        if (Object.keys(modProps).length > 0) await modifyPart(eda, primitiveId, toPartProperties(modProps));

        const pins = await readComponentPins(api, primitiveId);
        const assignedDesignator = String(
          op.designator ?? created?.getState_Designator?.() ?? created?.designator ?? primitiveId
        ).trim();

        pinRegistry.set(primitiveId.toUpperCase(), pins);
        if (assignedDesignator) {
          pinRegistry.set(assignedDesignator.toUpperCase(), pins);
        }

        const entry = {
          index: i,
          type: op.type,
          ok: true,
          primitiveId,
          designator: assignedDesignator,
          ...(isRecord(op.device) && op.device.name ? { device: op.device.name } : {}),
          x: Number(op.x),
          y: Number(op.y),
          pins
        };
        createdComponents.push(entry);
        results.push(entry);
        succeeded++;
      } else if (op.type === "createNetFlag") {
        ensureApi("sch_PrimitiveComponent", "createNetFlag", eda);
        let x = Number(op.x);
        let y = Number(op.y);
        let stubWireId: string | undefined;

        if (typeof op.attachToPin === "string") {
          const resolved = await resolvePinCoords(api, pinRegistry, op.attachToPin);
          const offsetX = isNumber(op.offsetX) ? Number(op.offsetX) : 0;
          const offsetY = isNumber(op.offsetY) ? Number(op.offsetY) : 0;
          x = resolved.x + offsetX;
          y = resolved.y + offsetY;
          if ((offsetX !== 0 || offsetY !== 0) && eda.sch_PrimitiveWire?.create) {
            const stub = await eda.sch_PrimitiveWire.create([resolved.x, resolved.y, x, y], op.net);
            stubWireId = requirePrimitiveId(stub, "createNetFlag stub wire");
            createdIds.push(stubWireId);
          }
        }

        const flagType = toNetFlagType(op.flagType ?? (op.net.trim().toUpperCase() === "GND" ? "Ground" : "Power"));
        const created = await eda.sch_PrimitiveComponent.createNetFlag(
          flagType,
          String(op.net).trim(),
          x,
          y,
          isNumber(op.rotation) ? Number(op.rotation) : 0,
          Boolean(op.mirror)
        );
        const primitiveId = requirePrimitiveId(created, op.type);

        const entry = {
          index: i,
          type: op.type,
          ok: true,
          primitiveId,
          flagType,
          net: String(op.net).trim(),
          x,
          y,
          ...(stubWireId ? { stubWireId } : {})
        };
        createdFlags.push(entry);
        results.push(entry);
        succeeded++;
      } else if (op.type === "createPort") {
        let x = Number(op.x);
        let y = Number(op.y);
        if (typeof op.attachToPin === "string") {
          const resolved = await resolvePinCoords(api, pinRegistry, op.attachToPin);
          x = resolved.x + (isNumber(op.offsetX) ? Number(op.offsetX) : 0);
          y = resolved.y + (isNumber(op.offsetY) ? Number(op.offsetY) : 0);
        }

        const direction = toNetPortDirection(op.portType ?? op.direction);
        let created: unknown;
        if (eda.sch_PrimitiveComponent?.createNetPort) {
          created = await eda.sch_PrimitiveComponent.createNetPort(
            direction,
            String(op.name).trim(),
            x,
            y,
            isNumber(op.rotation) ? Number(op.rotation) : 0,
            Boolean(op.mirror)
          );
        } else if (eda.sch_PrimitiveNetPort?.create) {
          created = await eda.sch_PrimitiveNetPort.create(
            String(op.name).trim(),
            direction,
            x,
            y,
            isNumber(op.rotation) ? Number(op.rotation) : 0
          );
        } else {
          ensureApi("sch_PrimitiveComponent", "createNetPort", eda);
        }

        const primitiveId = requirePrimitiveId(created, op.type);
        const entry = {
          index: i,
          type: op.type,
          ok: true,
          primitiveId,
          name: String(op.name).trim(),
          x,
          y
        };
        createdPorts.push(entry);
        results.push(entry);
        succeeded++;
      } else if (op.type === "createWire") {
        ensureApi("sch_PrimitiveWire", "create", eda);
        let coordinates: number[];
        if (typeof op.fromPin === "string" && typeof op.toPin === "string") {
          const from = await resolvePinCoords(api, pinRegistry, op.fromPin);
          const to = await resolvePinCoords(api, pinRegistry, op.toPin);
          const routing = (op.routing ?? "orthogonal_h") as "direct" | "orthogonal_h" | "orthogonal_v";
          coordinates = buildRoutedCoordinates(from, to, routing);
        } else {
          coordinates = normalizeLineCoordinates(op.coordinates ?? op.line);
        }

        const created = await eda.sch_PrimitiveWire.create(
          coordinates,
          op.net ? String(op.net).trim() : undefined,
          op.color,
          op.lineWidth
        );
        const primitiveId = requirePrimitiveId(created, op.type);

        const entry = {
          index: i,
          type: op.type,
          ok: true,
          primitiveId,
          coordinates,
          ...(op.fromPin ? { fromPin: op.fromPin, toPin: op.toPin } : {}),
          ...(op.net ? { net: String(op.net).trim() } : {})
        };
        createdWires.push(entry);
        results.push(entry);
        succeeded++;
      } else if (op.type === "addNetLabel") {
        let x = Number(op.x);
        let y = Number(op.y);
        if (typeof op.attachToPin === "string") {
          const resolved = await resolvePinCoords(api, pinRegistry, op.attachToPin);
          x = resolved.x + (isNumber(op.offsetX) ? Number(op.offsetX) : 0);
          y = resolved.y + (isNumber(op.offsetY) ? Number(op.offsetY) : 0);
        }
        ensureApi("sch_PrimitiveAttribute", "createNetLabel", eda);
        const net = String(op.net).trim();
        const labelsBefore = new Set(
          toArray(await optionalCall(() => eda.sch_PrimitiveAttribute.getAllPrimitiveId?.()))
        );
        // Some editor versions draw the label but return nothing, so look for the new attribute before failing.
        const created =
          (await eda.sch_PrimitiveAttribute.createNetLabel(x, y, net)) ??
          toArray(await optionalCall(() => eda.sch_PrimitiveAttribute.getAllPrimitiveId?.())).find(
            (id) => !labelsBefore.has(id)
          );
        results.push({
          index: i,
          type: op.type,
          ok: true,
          primitiveId: requirePrimitiveId(created, op.type),
          net: String(op.net).trim(),
          x,
          y
        });
        succeeded++;
      } else if (op.type === "createText") {
        ensureApi("sch_PrimitiveText", "create", eda);
        const created = await eda.sch_PrimitiveText.create(
          Number(op.x),
          Number(op.y),
          String(op.content),
          op.rotation,
          op.textColor,
          op.fontName,
          op.fontSize
        );
        results.push({ index: i, type: op.type, ok: true, primitiveId: requirePrimitiveId(created, op.type) });
        succeeded++;
      } else if (op.type === "createRectangle") {
        ensureApi("sch_PrimitiveRectangle", "create", eda);
        const created = await eda.sch_PrimitiveRectangle.create(
          Number(op.x),
          Number(op.y),
          Number(op.width),
          Number(op.height),
          undefined,
          op.rotation,
          op.color,
          op.fillColor,
          op.lineWidth
        );
        results.push({ index: i, type: op.type, ok: true, primitiveId: requirePrimitiveId(created, op.type) });
        succeeded++;
      }
    } catch (error) {
      failed++;
      const message = error instanceof Error ? error.message : String(error);
      results.push({
        index: i,
        type: op.type,
        ok: false,
        error: message,
        ...(createdIds.length > 0 ? { leftoverIds: createdIds } : {})
      });
      if (stopOnError) {
        const applied = results.filter((entry) => entry.ok);
        throw apiError(
          "batch_aborted",
          `Batch stopped at operations[${i}] (${String(op.type)}): ${message}. ` +
            `${applied.length} earlier operation(s) were already applied and were NOT rolled back: ${JSON.stringify(
              applied.map(({ index, type, primitiveId, primitiveIds }) => ({ index, type, primitiveId, primitiveIds }))
            )}` +
            (createdIds.length > 0 ? `. The failed operation also left behind: ${JSON.stringify(createdIds)}` : "")
        );
      }
    }
  }

  extensionMutations.reportProgress(ops.length, ops.length);
  return {
    executed: failed === 0 || succeeded > 0,
    readback: {
      action: "batchSchematic",
      totalOperations: ops.length,
      succeeded,
      failed,
      createdComponents,
      createdWires,
      createdFlags,
      createdPorts,
      results
    }
  };
}
