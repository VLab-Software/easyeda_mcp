import { assertModifyApplied, collectModifyProperties, same } from "./modifyProperties.js";
import { apiError, ensureApi, optionalCall, sanitize, toArray } from "../helpers.js";
import { assertDocumentTargetMatch, extractDocumentIdentity } from "../identity.js";
import { extensionMutations } from "./mutationManager.js";
import type { EasyEdaApi } from "../types.js";

export async function preparePcbPadMutation(
  api: () => EasyEdaApi,
  params: Record<string, any>
): Promise<Record<string, unknown>> {
  const eda = api();
  const documentInfo = await optionalCall(() => eda.dmt_SelectControl?.getCurrentDocumentInfo?.());
  const target = extractDocumentIdentity(documentInfo);
  if (params.target) {
    assertDocumentTargetMatch(params.target, target);
  }

  const action = String(params.action ?? "");
  if (!["createPad", "modifyPad", "deletePad"].includes(action)) {
    throw apiError("invalid_params", `Unsupported PCB pad action: ${action}`);
  }

  if (action === "createPad") {
    if (typeof params.x !== "number" || typeof params.y !== "number") {
      throw apiError("invalid_params", "x and y coordinates are required for createPad.");
    }
  } else if (!params.primitiveId) {
    throw apiError("invalid_params", `primitiveId is required for ${action}.`);
  }

  const beforePadCount = toArray(await optionalCall(() => eda.pcb_PrimitivePad?.getAll?.())).length;
  const before = { standalonePadCount: beforePadCount, primitiveId: params.primitiveId };

  const operation = {
    action,
    primitiveId: params.primitiveId,
    layer: params.layer ?? 12,
    padNumber: String(params.padNumber ?? "1"),
    x: params.x,
    y: params.y,
    rotation: params.rotation ?? 0,
    padShape: params.padShape,
    net: params.net ?? "",
    hole: params.hole,
    properties:
      action === "modifyPad"
        ? collectModifyProperties(action, params, {
            padShape: "pad",
            ...same("layer", "padNumber", "x", "y", "rotation", "net", "hole")
          })
        : params.properties
  };

  const record = extensionMutations.prepare({
    domain: "pcb",
    action,
    operation,
    target,
    before,
    requestedAfter: sanitize(operation),
    scope: `pcb:${action}`,
    impact: `Executes ${action} on active PCB document`
  });

  return {
    mutationId: record.mutationId,
    confirmation: record.confirmation,
    expiresAt: record.expiresAt,
    target: record.target,
    preview: record.preview
  };
}

export async function executePcbPadMutation(
  api: () => EasyEdaApi,
  operation: Record<string, any>
): Promise<{ executed: boolean; readback: Record<string, unknown> }> {
  const eda = api();
  const action = String(operation.action ?? "");
  let result: unknown;

  if (action === "createPad") {
    ensureApi("pcb_PrimitivePad", "create", eda);
    result = await eda.pcb_PrimitivePad.create(
      operation.layer ?? 12,
      operation.padNumber ?? "1",
      operation.x,
      operation.y,
      operation.rotation ?? 0,
      operation.padShape,
      operation.net ?? "",
      operation.hole
    );
  } else if (action === "modifyPad") {
    ensureApi("pcb_PrimitivePad", "modify", eda);
    result = await eda.pcb_PrimitivePad.modify(operation.primitiveId, operation.properties);
    assertModifyApplied(action, operation.properties, result);
  } else if (action === "deletePad") {
    ensureApi("pcb_PrimitivePad", "delete", eda);
    result = await eda.pcb_PrimitivePad.delete(operation.primitiveId);
  } else {
    throw apiError("invalid_params", `Unsupported PCB pad action: ${action}`);
  }

  return {
    executed: result !== false && result !== undefined,
    readback: {
      action,
      result: sanitize(result)
    }
  };
}

export async function preparePcbLayerMutation(
  api: () => EasyEdaApi,
  params: Record<string, any>
): Promise<Record<string, unknown>> {
  const eda = api();
  const documentInfo = await optionalCall(() => eda.dmt_SelectControl?.getCurrentDocumentInfo?.());
  const target = extractDocumentIdentity(documentInfo);
  if (params.target) {
    assertDocumentTargetMatch(params.target, target);
  }

  const subAction = String(params.subAction ?? "");
  const allowed = [
    "set_copper_layers",
    "set_visible",
    "set_invisible",
    "lock",
    "unlock",
    "add_custom_layer",
    "remove_custom_layer",
    "modify_layer"
  ];
  if (!allowed.includes(subAction)) {
    throw apiError("invalid_params", `Unsupported PCB layer subAction: ${subAction}`);
  }

  const beforeCopperLayers = await optionalCall(() => eda.pcb_Layer?.getTheNumberOfCopperLayers?.());
  const beforeLayers = toArray(await optionalCall(() => eda.pcb_Layer?.getAllLayers?.()));
  const before = {
    copperLayerCount: sanitize(beforeCopperLayers),
    layerCount: beforeLayers.length
  };

  const operation = {
    subAction,
    numberOfCopperLayers: params.numberOfCopperLayers,
    layers: params.layers,
    layer: params.layer,
    properties: params.properties
  };

  const record = extensionMutations.prepare({
    domain: "pcb",
    action: "configureLayer",
    operation,
    target,
    before,
    requestedAfter: sanitize(operation),
    scope: `pcb:configureLayer:${subAction}`,
    impact: `Updates PCB layer configuration (${subAction})`
  });

  return {
    mutationId: record.mutationId,
    confirmation: record.confirmation,
    expiresAt: record.expiresAt,
    target: record.target,
    preview: record.preview
  };
}

export async function executePcbLayerMutation(
  api: () => EasyEdaApi,
  operation: Record<string, any>
): Promise<{ executed: boolean; readback: Record<string, unknown> }> {
  const eda = api();
  const subAction = String(operation.subAction ?? "");
  let result: unknown;

  switch (subAction) {
    case "set_copper_layers":
      ensureApi("pcb_Layer", "setTheNumberOfCopperLayers", eda);
      result = await eda.pcb_Layer.setTheNumberOfCopperLayers(operation.numberOfCopperLayers);
      break;
    case "set_visible":
      ensureApi("pcb_Layer", "setLayerVisible", eda);
      result = await eda.pcb_Layer.setLayerVisible(operation.layers ?? operation.layer);
      break;
    case "set_invisible":
      ensureApi("pcb_Layer", "setLayerInvisible", eda);
      result = await eda.pcb_Layer.setLayerInvisible(operation.layers ?? operation.layer);
      break;
    case "lock":
      ensureApi("pcb_Layer", "lockLayer", eda);
      result = await eda.pcb_Layer.lockLayer(operation.layers ?? operation.layer);
      break;
    case "unlock":
      ensureApi("pcb_Layer", "unlockLayer", eda);
      result = await eda.pcb_Layer.unlockLayer(operation.layers ?? operation.layer);
      break;
    case "add_custom_layer":
      ensureApi("pcb_Layer", "addCustomLayer", eda);
      result = await eda.pcb_Layer.addCustomLayer();
      break;
    case "remove_custom_layer":
      ensureApi("pcb_Layer", "removeLayer", eda);
      result = await eda.pcb_Layer.removeLayer(operation.layer);
      break;
    case "modify_layer":
      ensureApi("pcb_Layer", "modifyLayer", eda);
      result = await eda.pcb_Layer.modifyLayer(operation.layer, operation.properties ?? {});
      if (result === false) {
        throw apiError(
          "mutation_rejected",
          "EasyEDA Pro refused the layer change. Only inner and custom layers can be renamed or change type."
        );
      }
      break;
    default:
      throw apiError("invalid_params", `Unsupported PCB layer subAction: ${subAction}`);
  }

  const afterCopperLayers = await optionalCall(() => eda.pcb_Layer?.getTheNumberOfCopperLayers?.());
  return {
    executed: result !== false && result !== undefined,
    readback: {
      subAction,
      result: sanitize(result),
      copperLayerCount: sanitize(afterCopperLayers)
    }
  };
}
