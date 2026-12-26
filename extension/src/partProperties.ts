import { apiError, isRecord, optionalCall, unappliedProperties } from "./helpers.js";
import { readState } from "./pcbNative.js";
import type { EasyEdaApi } from "./types.js";

/** What sch_PrimitiveComponent.modify accepts. It ignores any other name without an error. */
const EDITOR_KEYS = [
  "x",
  "y",
  "rotation",
  "mirror",
  "addIntoBom",
  "addIntoPcb",
  "designator",
  "name",
  "uniqueId",
  "manufacturer",
  "manufacturerId",
  "supplier",
  "supplierId",
  "subPartName"
];

/** Sorts requested properties into those of the part itself and its attributes, such as Value. */
export function toPartProperties(requested: Record<string, unknown>): Record<string, unknown> {
  const own: Record<string, unknown> = {};
  const attributes: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(requested)) {
    if (value === undefined) continue;
    if (/^(footprint|symbol|device|component)$/i.test(key)) {
      throw apiError(
        "invalid_params",
        `The ${key.toLowerCase()} of a placed part cannot be edited. Use action "replaceDevice" with a device that has the one you need.`
      );
    }
    if (key === "otherProperty" && isRecord(value)) Object.assign(attributes, value);
    else if (EDITOR_KEYS.includes(key)) own[key] = value;
    else attributes[key.toLowerCase() === "value" ? "Value" : key] = value;
  }
  return Object.keys(attributes).length > 0 ? { ...own, otherProperty: attributes } : own;
}

/** Changes a part and reads it back, because the editor does not report what it ignored. */
export async function modifyPart(
  eda: EasyEdaApi,
  primitiveId: string,
  properties: Record<string, unknown>
): Promise<void> {
  await eda.sch_PrimitiveComponent.modify(primitiveId, properties);
  const found = await optionalCall(() => eda.sch_PrimitiveComponent.get(primitiveId));
  const part = Array.isArray(found) ? found[0] : found;
  if (!isRecord(part)) {
    throw apiError("readback_verification_failed", `Part ${primitiveId} could not be read back after the change.`);
  }
  const { otherProperty, rotation, ...own } = properties;
  const ignored = unappliedProperties(part, own);
  if (typeof rotation === "number") {
    const turn = (Number(readState(part, "getState_Rotation", "rotation")) - rotation) / 360;
    if (!(Math.abs(turn - Math.round(turn)) < 1e-4)) ignored.push("rotation");
  }
  const attributes = readState(part, "getState_OtherProperty", "otherProperty");
  for (const [key, value] of Object.entries(isRecord(otherProperty) ? otherProperty : {})) {
    if (!isRecord(attributes) || String(attributes[key]) !== String(value)) ignored.push(key);
  }
  if (ignored.length > 0) {
    throw apiError(
      "readback_verification_failed",
      `EasyEDA Pro did not apply ${ignored.join(", ")} to part ${primitiveId}.`
    );
  }
}
