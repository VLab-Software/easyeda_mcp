import { assertModifyApplied, collectModifyProperties, same } from "./modifyProperties.js";
import { apiError, ensureApi, optionalCall, sanitize, toArray } from "../helpers.js";
import { assertDocumentTargetMatch, extractDocumentIdentity } from "../identity.js";
import { extensionMutations } from "./mutationManager.js";
import type { EasyEdaApi } from "../types.js";

const VALID_ACTIONS = [
  "createText",
  "modifyText",
  "deleteText",
  "createRectangle",
  "modifyRectangle",
  "deleteRectangle",
  "createPolygon",
  "modifyPolygon",
  "deletePolygon",
  "createArc",
  "deleteArc",
  "createCircle",
  "deleteCircle",
  "modifyTitleBlock"
] as const;

const MODIFY_FIELDS: Record<string, Record<string, string>> = {
  modifyText: same("x", "y", "content", "rotation", "textColor", "fontName", "fontSize"),
  modifyRectangle: {
    x: "topLeftX",
    y: "topLeftY",
    ...same("width", "height", "rotation", "color", "fillColor", "lineWidth", "lineType", "fillStyle")
  },
  modifyPolygon: same("line", "color", "fillColor", "lineWidth", "lineType")
};

type SchematicAnnotationAction = (typeof VALID_ACTIONS)[number];

export async function prepareSchematicAnnotationMutation(
  api: () => EasyEdaApi,
  params: Record<string, any>
): Promise<Record<string, unknown>> {
  const eda = api();
  const documentInfo = await optionalCall(() => eda.dmt_SelectControl?.getCurrentDocumentInfo?.());
  const target = extractDocumentIdentity(documentInfo);
  if (params.target) {
    assertDocumentTargetMatch(params.target, target);
  }

  const action = String(params.action ?? "") as SchematicAnnotationAction;
  if (!VALID_ACTIONS.includes(action)) {
    throw apiError("invalid_params", `Unsupported schematic annotation action: ${action}`);
  }

  if (action === "createText") {
    if (typeof params.content !== "string" || !params.content.trim()) {
      throw apiError("invalid_params", "content is required for createText.");
    }
    if (typeof params.x !== "number" || typeof params.y !== "number") {
      throw apiError("invalid_params", "x and y coordinates are required for createText.");
    }
  } else if (action === "createRectangle") {
    if (
      typeof params.x !== "number" ||
      typeof params.y !== "number" ||
      typeof params.width !== "number" ||
      typeof params.height !== "number"
    ) {
      throw apiError("invalid_params", "x, y, width, and height are required for createRectangle.");
    }
  } else if (action === "createPolygon") {
    if (!Array.isArray(params.line) || params.line.length < 4) {
      throw apiError("invalid_params", "line coordinate array with at least 4 numbers is required for createPolygon.");
    }
  } else if (action === "createArc") {
    if (
      typeof params.startX !== "number" ||
      typeof params.startY !== "number" ||
      typeof params.referenceX !== "number" ||
      typeof params.referenceY !== "number" ||
      typeof params.endX !== "number" ||
      typeof params.endY !== "number"
    ) {
      throw apiError(
        "invalid_params",
        "startX, startY, referenceX, referenceY, endX, and endY are required for createArc."
      );
    }
  } else if (action === "createCircle") {
    if (typeof params.x !== "number" || typeof params.y !== "number" || typeof params.radius !== "number") {
      throw apiError("invalid_params", "x, y, and radius are required for createCircle.");
    }
  } else if (action === "modifyTitleBlock") {
    if (params.showTitleBlock === undefined && (!params.titleBlockData || typeof params.titleBlockData !== "object")) {
      throw apiError("invalid_params", "Provide showTitleBlock and/or titleBlockData for modifyTitleBlock.");
    }
  } else if (!params.primitiveId) {
    throw apiError("invalid_params", `primitiveId is required for ${action}.`);
  }

  const before = {
    textCount: toArray(await optionalCall(() => eda.sch_PrimitiveText?.getAll?.())).length,
    rectangleCount: toArray(await optionalCall(() => eda.sch_PrimitiveRectangle?.getAll?.())).length,
    polygonCount: toArray(await optionalCall(() => eda.sch_PrimitivePolygon?.getAll?.())).length
  };

  const operation = {
    action,
    primitiveId: params.primitiveId,
    x: params.x,
    y: params.y,
    content: params.content,
    rotation: params.rotation,
    textColor: params.textColor,
    fontName: params.fontName,
    fontSize: params.fontSize,
    width: params.width,
    height: params.height,
    radius: params.radius,
    startX: params.startX,
    startY: params.startY,
    referenceX: params.referenceX,
    referenceY: params.referenceY,
    endX: params.endX,
    endY: params.endY,
    line: params.line,
    color: params.color,
    fillColor: params.fillColor,
    lineWidth: params.lineWidth,
    lineType: params.lineType,
    fillStyle: params.fillStyle,
    showTitleBlock: params.showTitleBlock,
    titleBlockData: params.titleBlockData,
    properties: MODIFY_FIELDS[action]
      ? collectModifyProperties(action, params, MODIFY_FIELDS[action])
      : params.properties
  };

  const record = extensionMutations.prepare({
    domain: "schematic",
    action,
    operation,
    target,
    before,
    requestedAfter: sanitize(operation),
    scope: `schematic:${action}`,
    impact: `Executes ${action} on active schematic sheet`
  });

  return {
    mutationId: record.mutationId,
    confirmation: record.confirmation,
    expiresAt: record.expiresAt,
    target: record.target,
    preview: record.preview
  };
}

export async function executeSchematicAnnotationMutation(
  api: () => EasyEdaApi,
  operation: Record<string, any>
): Promise<{ executed: boolean; readback: Record<string, unknown> }> {
  const eda = api();
  const action = String(operation.action ?? "");
  let result: unknown;

  switch (action) {
    case "createText":
      ensureApi("sch_PrimitiveText", "create", eda);
      result = await eda.sch_PrimitiveText.create(
        operation.x,
        operation.y,
        operation.content,
        operation.rotation,
        operation.textColor,
        operation.fontName,
        operation.fontSize
      );
      break;
    case "modifyText":
      ensureApi("sch_PrimitiveText", "modify", eda);
      result = await eda.sch_PrimitiveText.modify(operation.primitiveId, operation.properties);
      assertModifyApplied(action, operation.properties, result);
      break;
    case "deleteText":
      ensureApi("sch_PrimitiveText", "delete", eda);
      result = await eda.sch_PrimitiveText.delete(operation.primitiveId);
      break;
    case "createRectangle":
      ensureApi("sch_PrimitiveRectangle", "create", eda);
      result = await eda.sch_PrimitiveRectangle.create(
        operation.x,
        operation.y,
        operation.width,
        operation.height,
        undefined,
        undefined,
        undefined,
        operation.color,
        operation.fillColor,
        operation.lineWidth
      );
      break;
    case "modifyRectangle":
      ensureApi("sch_PrimitiveRectangle", "modify", eda);
      result = await eda.sch_PrimitiveRectangle.modify(operation.primitiveId, operation.properties);
      assertModifyApplied(action, operation.properties, result);
      break;
    case "deleteRectangle":
      ensureApi("sch_PrimitiveRectangle", "delete", eda);
      result = await eda.sch_PrimitiveRectangle.delete(operation.primitiveId);
      break;
    case "createPolygon":
      ensureApi("sch_PrimitivePolygon", "create", eda);
      result = await eda.sch_PrimitivePolygon.create(
        operation.line,
        operation.color,
        operation.fillColor,
        operation.lineWidth
      );
      break;
    case "modifyPolygon":
      ensureApi("sch_PrimitivePolygon", "modify", eda);
      result = await eda.sch_PrimitivePolygon.modify(operation.primitiveId, operation.properties);
      assertModifyApplied(action, operation.properties, result);
      break;
    case "deletePolygon":
      ensureApi("sch_PrimitivePolygon", "delete", eda);
      result = await eda.sch_PrimitivePolygon.delete(operation.primitiveId);
      break;
    case "createArc":
      ensureApi("sch_PrimitiveArc", "create", eda);
      result = await eda.sch_PrimitiveArc.create(
        operation.startX,
        operation.startY,
        operation.referenceX,
        operation.referenceY,
        operation.endX,
        operation.endY,
        operation.color,
        operation.fillColor,
        operation.lineWidth,
        operation.lineType
      );
      break;
    case "deleteArc":
      ensureApi("sch_PrimitiveArc", "delete", eda);
      result = await eda.sch_PrimitiveArc.delete(operation.primitiveId);
      break;
    case "createCircle":
      ensureApi("sch_PrimitiveCircle", "create", eda);
      result = await eda.sch_PrimitiveCircle.create(
        operation.x,
        operation.y,
        operation.radius,
        operation.color,
        operation.fillColor,
        operation.lineWidth,
        operation.lineType,
        operation.fillStyle
      );
      break;
    case "deleteCircle":
      ensureApi("sch_PrimitiveCircle", "delete", eda);
      result = await eda.sch_PrimitiveCircle.delete(operation.primitiveId);
      break;
    case "modifyTitleBlock":
      ensureApi("dmt_Schematic", "modifySchematicPageTitleBlock", eda);
      result = await eda.dmt_Schematic.modifySchematicPageTitleBlock(
        operation.showTitleBlock,
        operation.titleBlockData
      );
      break;
    default:
      throw apiError("invalid_params", `Unsupported schematic annotation action: ${action}`);
  }

  return {
    executed: result !== false && result !== undefined,
    readback: {
      action,
      result: sanitize(result)
    }
  };
}
