import { apiError, ensureApi, optionalCall, sanitize, toArray } from "../helpers.js";
import { assertDocumentTargetMatch, extractDocumentIdentity } from "../identity.js";
import { extensionMutations } from "./mutationManager.js";
import type { EasyEdaApi } from "../types.js";

const VALID_ACTIONS = [
  "createString",
  "modifyString",
  "deleteString",
  "createDimension",
  "modifyDimension",
  "deleteDimension",
  "createFill",
  "modifyFill",
  "deleteFill",
  "createArc",
  "modifyArc",
  "deleteArc",
  "createLine",
  "modifyLine",
  "deleteLine"
] as const;

type PcbAnnotationAction = (typeof VALID_ACTIONS)[number];

export async function preparePcbAnnotationMutation(
  api: () => EasyEdaApi,
  params: Record<string, any>
): Promise<Record<string, unknown>> {
  const eda = api();
  const documentInfo = await optionalCall(() => eda.dmt_SelectControl?.getCurrentDocumentInfo?.());
  const target = extractDocumentIdentity(documentInfo);
  if (params.target) {
    assertDocumentTargetMatch(params.target, target);
  }

  const action = String(params.action ?? "") as PcbAnnotationAction;
  if (!VALID_ACTIONS.includes(action)) {
    throw apiError("invalid_params", `Unsupported PCB annotation action: ${action}`);
  }

  if (action === "createString") {
    if (typeof params.text !== "string" || !params.text.trim()) {
      throw apiError("invalid_params", "text is required for createString.");
    }
    if (typeof params.x !== "number" || typeof params.y !== "number") {
      throw apiError("invalid_params", "x and y coordinates are required for createString.");
    }
  } else if (action === "createDimension") {
    if (!params.dimensionType || !Array.isArray(params.coordinates)) {
      throw apiError("invalid_params", "dimensionType and coordinates array are required for createDimension.");
    }
  } else if (action === "createFill") {
    if (!params.polygon) {
      throw apiError("invalid_params", "polygon is required for createFill.");
    }
  } else if (action === "createArc") {
    if (
      typeof params.startX !== "number" ||
      typeof params.startY !== "number" ||
      typeof params.endX !== "number" ||
      typeof params.endY !== "number" ||
      typeof params.arcAngle !== "number"
    ) {
      throw apiError("invalid_params", "startX, startY, endX, endY, and arcAngle are required for createArc.");
    }
  } else if (action === "createLine") {
    if (
      typeof params.startX !== "number" ||
      typeof params.startY !== "number" ||
      typeof params.endX !== "number" ||
      typeof params.endY !== "number"
    ) {
      throw apiError("invalid_params", "startX, startY, endX, and endY are required for createLine.");
    }
  } else if (!params.primitiveId) {
    throw apiError("invalid_params", `primitiveId is required for ${action}.`);
  }

  const beforeStrings = toArray(await optionalCall(() => eda.pcb_PrimitiveString?.getAll?.())).length;
  const beforeDimensions = toArray(await optionalCall(() => eda.pcb_PrimitiveDimension?.getAll?.())).length;
  const beforeFills = toArray(await optionalCall(() => eda.pcb_PrimitiveFill?.getAll?.())).length;

  const before = {
    counts: { strings: beforeStrings, dimensions: beforeDimensions, fills: beforeFills },
    primitiveId: params.primitiveId
  };

  const operation = {
    action,
    primitiveId: params.primitiveId,
    layer: params.layer ?? 3,
    x: params.x,
    y: params.y,
    text: params.text,
    fontName: params.fontName,
    fontSize: params.fontSize,
    lineWidth: params.lineWidth,
    rotation: params.rotation,
    dimensionType: params.dimensionType,
    coordinates: params.coordinates,
    startX: params.startX,
    startY: params.startY,
    endX: params.endX,
    endY: params.endY,
    arcAngle: params.arcAngle,
    primitiveLock: params.primitiveLock,
    polygon: params.polygon,
    net: params.net,
    properties: params.properties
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

export async function executePcbAnnotationMutation(
  api: () => EasyEdaApi,
  operation: Record<string, any>
): Promise<{ executed: boolean; readback: Record<string, unknown> }> {
  const eda = api();
  const action = String(operation.action ?? "");
  let result: unknown;

  switch (action) {
    case "createString":
      ensureApi("pcb_PrimitiveString", "create", eda);
      result = await eda.pcb_PrimitiveString.create(
        operation.layer ?? 3,
        operation.x,
        operation.y,
        operation.text,
        operation.fontName,
        operation.fontSize,
        operation.lineWidth,
        undefined,
        undefined,
        operation.rotation
      );
      break;
    case "modifyString":
      ensureApi("pcb_PrimitiveString", "modify", eda);
      result = await eda.pcb_PrimitiveString.modify(operation.primitiveId, operation.properties ?? {});
      break;
    case "deleteString":
      ensureApi("pcb_PrimitiveString", "delete", eda);
      result = await eda.pcb_PrimitiveString.delete(operation.primitiveId);
      break;
    case "createDimension":
      ensureApi("pcb_PrimitiveDimension", "create", eda);
      result = await eda.pcb_PrimitiveDimension.create(
        operation.dimensionType,
        operation.coordinates,
        operation.layer,
        operation.properties
      );
      break;
    case "modifyDimension":
      ensureApi("pcb_PrimitiveDimension", "modify", eda);
      result = await eda.pcb_PrimitiveDimension.modify(operation.primitiveId, operation.properties ?? {});
      break;
    case "deleteDimension":
      ensureApi("pcb_PrimitiveDimension", "delete", eda);
      result = await eda.pcb_PrimitiveDimension.delete(operation.primitiveId);
      break;
    case "createFill": {
      ensureApi("pcb_PrimitiveFill", "create", eda);
      const poly = eda.pcb_MathPolygon?.createPolygon
        ? eda.pcb_MathPolygon.createPolygon(operation.polygon)
        : operation.polygon;
      result = await eda.pcb_PrimitiveFill.create(operation.layer ?? 1, poly, operation.net);
      break;
    }
    case "modifyFill":
      ensureApi("pcb_PrimitiveFill", "modify", eda);
      result = await eda.pcb_PrimitiveFill.modify(operation.primitiveId, operation.properties ?? {});
      break;
    case "deleteFill":
      ensureApi("pcb_PrimitiveFill", "delete", eda);
      result = await eda.pcb_PrimitiveFill.delete(operation.primitiveId);
      break;
    case "createArc":
      ensureApi("pcb_PrimitiveArc", "create", eda);
      result = await eda.pcb_PrimitiveArc.create(
        operation.net ?? "",
        operation.layer ?? 1,
        operation.startX,
        operation.startY,
        operation.endX,
        operation.endY,
        operation.arcAngle,
        operation.lineWidth ?? 10,
        Boolean(operation.primitiveLock)
      );
      break;
    case "modifyArc":
      ensureApi("pcb_PrimitiveArc", "modify", eda);
      result = await eda.pcb_PrimitiveArc.modify(operation.primitiveId, operation.properties ?? {});
      break;
    case "deleteArc":
      ensureApi("pcb_PrimitiveArc", "delete", eda);
      result = await eda.pcb_PrimitiveArc.delete(operation.primitiveId);
      break;
    case "createLine":
      ensureApi("pcb_PrimitiveLine", "create", eda);
      result = await eda.pcb_PrimitiveLine.create(
        operation.net ?? "",
        operation.layer ?? 3,
        operation.startX,
        operation.startY,
        operation.endX,
        operation.endY,
        operation.lineWidth ?? 10,
        Boolean(operation.primitiveLock)
      );
      break;
    case "modifyLine":
      ensureApi("pcb_PrimitiveLine", "modify", eda);
      result = await eda.pcb_PrimitiveLine.modify(operation.primitiveId, operation.properties ?? {});
      break;
    case "deleteLine":
      ensureApi("pcb_PrimitiveLine", "delete", eda);
      result = await eda.pcb_PrimitiveLine.delete(operation.primitiveId);
      break;
    default:
      throw apiError("invalid_params", `Unsupported PCB annotation action: ${action}`);
  }

  return {
    executed: result !== false && result !== undefined,
    readback: {
      action,
      result: sanitize(result)
    }
  };
}
