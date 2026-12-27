import { apiError, ensureApi, isNumber, isRecord, optionalCall, toArray } from "./helpers.js";
import type { EasyEdaApi } from "./types.js";

/** Fields that callers may change, and the SDK property and state getter behind each one. */
const TEXT_FIELDS: Record<string, { property: string; state: string }> = {
  x: { property: "x", state: "X" },
  y: { property: "y", state: "Y" },
  rotation: { property: "rotation", state: "Rotation" },
  layer: { property: "layer", state: "Layer" },
  fontName: { property: "fontFamily", state: "FontFamily" },
  fontSize: { property: "fontSize", state: "FontSize" },
  lineWidth: { property: "lineWidth", state: "LineWidth" },
  visible: { property: "valueVisible", state: "ValueVisible" },
  primitiveLock: { property: "primitiveLock", state: "PrimitiveLock" }
};

function readState(raw: unknown, state: string): unknown {
  if (!isRecord(raw)) return undefined;
  const getter = raw[`getState_${state}`];
  if (typeof getter === "function") return getter.call(raw);
  return raw[state.charAt(0).toLowerCase() + state.slice(1)];
}

function describe(raw: unknown): Record<string, unknown> {
  const fields = Object.entries(TEXT_FIELDS).map(([field, { state }]) => [field, readState(raw, state)]);
  return {
    primitiveId: readState(raw, "PrimitiveId"),
    componentId: readState(raw, "ParentPrimitiveId"),
    key: readState(raw, "Key"),
    text: readState(raw, "Value"),
    ...Object.fromEntries(fields)
  };
}

/** The texts drawn next to components, such as the designator. `key` is the attribute name. */
export async function readComponentTexts(
  eda: EasyEdaApi,
  options: { componentId?: string; key?: string; bounds?: boolean; limit?: number }
): Promise<Array<Record<string, unknown>>> {
  ensureApi("pcb_PrimitiveAttribute", "getAll", eda);
  const key = (options.key ?? "Designator").toLowerCase();
  const texts = toArray(await eda.pcb_PrimitiveAttribute.getAll(options.componentId))
    .map(describe)
    .filter((text) => String(text.key ?? "").toLowerCase() === key)
    .slice(0, options.limit);
  if (options.bounds && eda.pcb_Primitive?.getPrimitivesBBox) {
    for (const text of texts) {
      text.bounds = await optionalCall(() => eda.pcb_Primitive.getPrimitivesBBox([text.primitiveId]));
    }
  }
  return texts;
}

export function componentTextProperties(op: Record<string, any>): Record<string, unknown> {
  const properties: Record<string, unknown> = {};
  for (const [field, { property }] of Object.entries(TEXT_FIELDS)) {
    if (op[field] !== undefined) properties[property] = op[field];
  }
  if (Object.keys(properties).length === 0) {
    throw apiError(
      "invalid_params",
      `modifyComponentText needs at least one of: ${Object.keys(TEXT_FIELDS).join(", ")}.`
    );
  }
  return properties;
}

export async function findComponentText(
  eda: EasyEdaApi,
  component: { primitiveId: string; designator: string },
  key?: string
): Promise<Record<string, unknown>> {
  const [text] = await readComponentTexts(eda, { componentId: component.primitiveId, key });
  if (!text?.primitiveId) {
    throw apiError(
      "component_text_not_found",
      `Component "${component.designator}" has no "${key ?? "Designator"}" text on this PCB.`
    );
  }
  return text;
}

const sameAngle = (a: number, b: number): boolean => {
  const difference = Math.abs(a - b) % 360;
  return Math.min(difference, 360 - difference) < 0.01;
};

/** Changes one text and reads it back, because `modify` does not return the values the canvas ended up with. */
export async function modifyComponentText(
  eda: EasyEdaApi,
  component: { primitiveId: string; designator: string },
  op: Record<string, any>
): Promise<{ before: Record<string, unknown>; after: Record<string, unknown> }> {
  ensureApi("pcb_PrimitiveAttribute", "modify", eda);
  const properties = componentTextProperties(op);
  const before = await findComponentText(eda, component, op.key);
  await eda.pcb_PrimitiveAttribute.modify(String(before.primitiveId), properties);
  const after = await findComponentText(eda, component, op.key);
  const ignored = Object.keys(TEXT_FIELDS).filter((field) => {
    const wanted = op[field];
    const actual = after[field];
    if (wanted === undefined || actual === undefined) return false;
    if (isNumber(wanted) && isNumber(actual)) {
      return field === "rotation"
        ? !sameAngle(Number(wanted), Number(actual))
        : Math.abs(Number(wanted) - Number(actual)) > 0.01;
    }
    return String(wanted) !== String(actual);
  });
  if (ignored.length > 0) {
    throw apiError(
      "readback_verification_failed",
      `EasyEDA Pro did not apply ${ignored.join(", ")} to the text of "${component.designator}".`
    );
  }
  return { before, after };
}
