import { assertModifyApplied, collectModifyProperties, same } from "./modifyProperties.js";
import { apiError, ensureApi, isNumber, optionalCall, sanitize, toArray } from "../helpers.js";
import { assertDocumentTargetMatch, extractDocumentIdentity } from "../identity.js";
import { extensionMutations } from "./mutationManager.js";
import type { EasyEdaApi } from "../types.js";

const VALID_ACTIONS = ["createPin", "createPins", "modifyPin", "deletePin"] as const;
type SymbolPinAction = (typeof VALID_ACTIONS)[number];

export interface PinSpec {
  x: number;
  y: number;
  pinNumber: string;
  pinName?: string;
  rotation?: number;
  pinLength?: number;
  pinColor?: string;
  pinShape?: string | number;
  pinType?: string | number;
}

function validatePinSpec(raw: Record<string, any>, label: string): PinSpec {
  if (!isNumber(raw.x) || !isNumber(raw.y)) {
    throw apiError("invalid_params", `${label}: numeric x and y coordinates are required.`);
  }
  const pinNumber = String(raw.pinNumber ?? "").trim();
  if (!pinNumber) {
    throw apiError("invalid_params", `${label}: pinNumber is required.`);
  }
  return {
    x: Number(raw.x),
    y: Number(raw.y),
    pinNumber,
    pinName: raw.pinName !== undefined ? String(raw.pinName) : undefined,
    rotation: isNumber(raw.rotation) ? Number(raw.rotation) : 0,
    pinLength: isNumber(raw.pinLength) ? Number(raw.pinLength) : undefined,
    pinColor: typeof raw.pinColor === "string" ? raw.pinColor : undefined,
    pinShape: raw.pinShape,
    pinType: raw.pinType
  };
}

export async function prepareSymbolPinMutation(
  api: () => EasyEdaApi,
  params: Record<string, any>
): Promise<Record<string, unknown>> {
  const eda = api();
  const documentInfo = await optionalCall(() => eda.dmt_SelectControl?.getCurrentDocumentInfo?.());
  const target = extractDocumentIdentity(documentInfo);
  if (params.target) {
    assertDocumentTargetMatch(params.target, target);
  }

  if (target.documentType !== "unknown" && target.documentType !== "symbol") {
    throw apiError(
      "invalid_params",
      `Open a symbol in the library editor first. The active document is a ${target.documentType}.`
    );
  }

  const action = String(params.action ?? "") as SymbolPinAction;
  if (!VALID_ACTIONS.includes(action)) {
    throw apiError(
      "invalid_params",
      `Unsupported symbol pin action: "${action}". Expected 'createPin', 'createPins', 'modifyPin', or 'deletePin'.`
    );
  }

  let pins: PinSpec[] | undefined;
  if (action === "createPin") {
    pins = [validatePinSpec(params, "createPin")];
  } else if (action === "createPins") {
    if (!Array.isArray(params.pins) || params.pins.length === 0) {
      throw apiError("invalid_params", "pins array with at least one pin specification is required for createPins.");
    }
    if (params.pins.length > 200) {
      throw apiError("invalid_params", "createPins supports at most 200 pins per batch.");
    }
    pins = params.pins.map((item, idx) => validatePinSpec(item ?? {}, `pins[${idx}]`));
  } else if (action === "modifyPin") {
    if (!params.primitiveId) {
      throw apiError("invalid_params", "primitiveId is required for modifyPin.");
    }
  } else if (action === "deletePin") {
    if (!params.primitiveId && (!Array.isArray(params.primitiveIds) || params.primitiveIds.length === 0)) {
      throw apiError("invalid_params", "primitiveId or primitiveIds array is required for deletePin.");
    }
  }

  const existingPins = toArray(await optionalCall(() => eda.sch_PrimitivePin?.getAll?.()));
  const before = {
    pinCount: existingPins.length,
    primitiveId: params.primitiveId
  };

  const operation = {
    action,
    pins,
    primitiveId: params.primitiveId,
    primitiveIds: params.primitiveIds,
    properties:
      action === "modifyPin"
        ? collectModifyProperties(
            action,
            params,
            same("x", "y", "pinNumber", "pinName", "rotation", "pinLength", "pinColor", "pinShape", "pinType")
          )
        : params.properties
  };

  const record = extensionMutations.prepare({
    domain: "library",
    action,
    operation,
    target,
    before,
    requestedAfter: sanitize(operation),
    scope: `symbol:${action}`,
    impact:
      action === "createPins"
        ? `Creates ${pins?.length ?? 0} symbol pin(s) on the active symbol canvas`
        : `Executes ${action} on the active symbol canvas`
  });

  return {
    mutationId: record.mutationId,
    confirmation: record.confirmation,
    expiresAt: record.expiresAt,
    target: record.target,
    preview: record.preview
  };
}

export async function executeSymbolPinMutation(
  api: () => EasyEdaApi,
  operation: Record<string, any>
): Promise<{ executed: boolean; readback: Record<string, unknown> }> {
  const eda = api();
  const action = String(operation.action ?? "");

  if (action === "createPin" || action === "createPins") {
    ensureApi("sch_PrimitivePin", "create", eda);
    const pins = Array.isArray(operation.pins) ? (operation.pins as PinSpec[]) : [];
    const created: Array<Record<string, unknown>> = [];

    for (const pin of pins) {
      const res = await eda.sch_PrimitivePin.create(
        pin.x,
        pin.y,
        pin.pinNumber,
        pin.pinName,
        pin.rotation,
        pin.pinLength,
        pin.pinColor,
        pin.pinShape,
        pin.pinType
      );
      const primitiveId =
        res?.getState_PrimitiveId?.() ??
        res?.primitiveId ??
        res?.id ??
        res?.uuid ??
        (typeof res === "string" ? res : undefined);
      if (!primitiveId) {
        throw apiError(
          "creation_failed",
          `Pin "${pin.pinNumber}" was rejected by EasyEDA Pro. ${created.length} earlier pin(s) were already created: ${JSON.stringify(
            created.map((entry) => entry.primitiveId)
          )}`
        );
      }
      created.push({
        primitiveId,
        pinNumber: pin.pinNumber,
        pinName: pin.pinName,
        x: pin.x,
        y: pin.y
      });
    }

    return {
      executed: created.length === pins.length && created.length > 0,
      readback: {
        action,
        createdCount: created.length,
        pins: created
      }
    };
  }

  if (action === "modifyPin") {
    if (eda.sch_PrimitivePin?.modify) {
      const result = await eda.sch_PrimitivePin.modify(operation.primitiveId, operation.properties);
      assertModifyApplied(action, operation.properties, result);
      return {
        executed: result !== false && result !== undefined,
        readback: { action, primitiveId: operation.primitiveId, result: sanitize(result) }
      };
    }

    ensureApi("sch_PrimitivePin", "get", eda);
    const pinObj = await eda.sch_PrimitivePin.get(operation.primitiveId);
    if (!pinObj) {
      throw apiError("not_found", `Symbol pin "${operation.primitiveId}" not found.`);
    }
    const target = typeof pinObj.toAsync === "function" ? pinObj.toAsync() : pinObj;
    const props = (operation.properties ?? {}) as Record<string, unknown>;
    const setterMap: Record<string, string> = {
      x: "setState_X",
      y: "setState_Y",
      pinNumber: "setState_PinNumber",
      pinName: "setState_PinName",
      rotation: "setState_Rotation",
      pinLength: "setState_PinLength",
      pinColor: "setState_PinColor",
      pinType: "setState_PinType"
    };
    for (const [key, value] of Object.entries(props)) {
      const setter = setterMap[key];
      if (setter && typeof target[setter] === "function") {
        target[setter](value);
      }
    }
    if (typeof target.done === "function") {
      await target.done();
    }
    return {
      executed: true,
      readback: { action, primitiveId: operation.primitiveId, properties: sanitize(props) }
    };
  }

  if (action === "deletePin") {
    ensureApi("sch_PrimitivePin", "delete", eda);
    const ids = Array.isArray(operation.primitiveIds)
      ? operation.primitiveIds
      : [operation.primitiveId].filter(Boolean);
    const result = await eda.sch_PrimitivePin.delete(ids);
    return {
      executed: result !== false && result !== undefined,
      readback: { action, deletedIds: ids, result: sanitize(result) }
    };
  }

  throw apiError("invalid_params", `Unsupported symbol pin action: ${action}`);
}
