import { createPcbSegment, deletePcbSegment, modifyPcbPolylineSegment } from "../pcbNative.js";
import { assertModifyApplied, collectModifyProperties, same } from "./modifyProperties.js";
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

/** Arguments after `text` in PCB_PrimitiveString.create, all of which the SDK declares as required. */
export function pcbStringStyleArgs(op: Record<string, any>): unknown[] {
  const LEFT_BOTTOM = 3;
  return [
    op.fontName ?? "default",
    op.fontSize ?? 45,
    op.lineWidth ?? 6,
    LEFT_BOTTOM,
    op.rotation ?? 0,
    false,
    0,
    false,
    Boolean(op.primitiveLock)
  ];
}

/** The SDK returns undefined, rather than throwing, when the polygon source is invalid. */
export function toPcbPolygon(eda: EasyEdaApi, source: unknown): unknown {
  if (!eda.pcb_MathPolygon?.createPolygon) return source;
  const polygon = eda.pcb_MathPolygon.createPolygon(source);
  if (!polygon) {
    throw apiError("invalid_params", "EasyEDA Pro rejected the polygon source data.");
  }
  return polygon;
}

const DIMENSION_TYPES: Record<string, string> = {
  length: "Length Dimension",
  radius: "Radius Dimension",
  angle: "Protractor Dimension"
};

/** Accepts length, radius or angle as well as the editor's own names. */
function toDimensionType(value: unknown): string {
  const name = String(value ?? "length").trim();
  const known = DIMENSION_TYPES[name.toLowerCase()] ?? Object.values(DIMENSION_TYPES).find((type) => type === name);
  if (!known) throw apiError("invalid_params", "dimensionType must be length, radius or angle.");
  return known;
}

const MODIFY_FIELDS: Record<string, Record<string, string>> = {
  modifyString: {
    fontName: "fontFamily",
    ...same("layer", "x", "y", "text", "fontSize", "lineWidth", "rotation", "primitiveLock")
  },
  modifyDimension: { coordinates: "coordinateSet", ...same("layer", "dimensionType", "lineWidth", "primitiveLock") },
  modifyFill: { polygon: "complexPolygon", ...same("layer", "net", "lineWidth", "primitiveLock") },
  modifyArc: same("layer", "net", "startX", "startY", "endX", "endY", "arcAngle", "lineWidth", "primitiveLock"),
  modifyLine: same("layer", "net", "startX", "startY", "endX", "endY", "lineWidth", "primitiveLock")
};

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

  if (
    (action === "createFill" || action === "modifyFill") &&
    (params.lineWidth !== undefined || params.properties?.lineWidth !== undefined)
  ) {
    // The editor echoes the value back but keeps its own.
    throw apiError("invalid_params", "EasyEDA Pro does not let extensions set the line width of a fill.");
  }

  const operation = {
    action,
    primitiveId: params.primitiveId,
    // Fills and arcs belong on copper by default; the rest on the top silkscreen.
    layer: params.layer ?? (action === "createFill" || action === "createArc" ? 1 : 3),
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
    properties: MODIFY_FIELDS[action]
      ? collectModifyProperties(action, params, MODIFY_FIELDS[action])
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
        ...pcbStringStyleArgs(operation)
      );
      break;
    case "modifyString":
      ensureApi("pcb_PrimitiveString", "modify", eda);
      result = await eda.pcb_PrimitiveString.modify(operation.primitiveId, operation.properties);
      assertModifyApplied(action, operation.properties, result);
      break;
    case "deleteString":
      ensureApi("pcb_PrimitiveString", "delete", eda);
      result = await eda.pcb_PrimitiveString.delete(operation.primitiveId);
      break;
    case "createDimension":
      ensureApi("pcb_PrimitiveDimension", "create", eda);
      result = await eda.pcb_PrimitiveDimension.create(
        toDimensionType(operation.dimensionType),
        operation.coordinates,
        operation.layer,
        operation.properties?.unit,
        operation.lineWidth ?? operation.properties?.lineWidth,
        operation.properties?.precision,
        Boolean(operation.primitiveLock)
      );
      break;
    case "modifyDimension":
      ensureApi("pcb_PrimitiveDimension", "modify", eda);
      result = await eda.pcb_PrimitiveDimension.modify(operation.primitiveId, operation.properties);
      assertModifyApplied(action, operation.properties, result);
      break;
    case "deleteDimension":
      ensureApi("pcb_PrimitiveDimension", "delete", eda);
      result = await eda.pcb_PrimitiveDimension.delete(operation.primitiveId);
      break;
    case "createFill": {
      ensureApi("pcb_PrimitiveFill", "create", eda);
      const poly = toPcbPolygon(eda, operation.polygon);
      result = await eda.pcb_PrimitiveFill.create(
        operation.layer ?? 1,
        poly,
        operation.net,
        undefined,
        undefined,
        Boolean(operation.primitiveLock)
      );
      break;
    }
    case "modifyFill": {
      ensureApi("pcb_PrimitiveFill", "modify", eda);
      const { complexPolygon, ...rest } = operation.properties;
      result = await eda.pcb_PrimitiveFill.modify(operation.primitiveId, {
        ...rest,
        ...(complexPolygon !== undefined ? { complexPolygon: toPcbPolygon(eda, complexPolygon) } : {})
      });
      assertModifyApplied(action, rest, result);
      break;
    }
    case "deleteFill":
      ensureApi("pcb_PrimitiveFill", "delete", eda);
      result = await eda.pcb_PrimitiveFill.delete(operation.primitiveId);
      break;
    case "createArc":
      result = await createPcbSegment(eda, { ...operation, layer: operation.layer ?? 1 } as any);
      break;
    case "modifyArc":
      result = await modifyPcbPolylineSegment(eda, operation.primitiveId, operation.properties);
      if (!result) {
        ensureApi("pcb_PrimitiveArc", "modify", eda);
        result = await eda.pcb_PrimitiveArc.modify(operation.primitiveId, operation.properties);
        assertModifyApplied(action, operation.properties, result);
      }
      break;
    case "deleteArc":
      result = await deletePcbSegment(eda, "pcb_PrimitiveArc", operation.primitiveId);
      break;
    case "createLine":
      result = await createPcbSegment(eda, { ...operation, layer: operation.layer ?? 3, arcAngle: undefined } as any);
      break;
    case "modifyLine":
      result = await modifyPcbPolylineSegment(eda, operation.primitiveId, operation.properties);
      if (!result) {
        ensureApi("pcb_PrimitiveLine", "modify", eda);
        result = await eda.pcb_PrimitiveLine.modify(operation.primitiveId, operation.properties);
        assertModifyApplied(action, operation.properties, result);
      }
      break;
    case "deleteLine":
      result = await deletePcbSegment(eda, "pcb_PrimitiveLine", operation.primitiveId);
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
