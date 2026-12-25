import { apiError } from "../helpers.js";

/**
 * Builds the property object for an SDK `modify` call from the tool's named fields.
 * `fields` maps each tool field to the SDK property it sets; explicit `properties` win.
 */
export function collectModifyProperties(
  action: string,
  params: Record<string, any>,
  fields: Record<string, string>
): Record<string, unknown> {
  const properties: Record<string, unknown> = {};
  for (const [field, sdkName] of Object.entries(fields)) {
    if (params[field] !== undefined) properties[sdkName] = params[field];
  }
  Object.assign(properties, params.properties ?? {});
  if (Object.keys(properties).length === 0) {
    throw apiError("invalid_params", `${action} needs at least one field to change.`);
  }
  return properties;
}

/** The editor silently ignores properties it does not accept, so compare what it returns with what was asked. */
export function assertModifyApplied(action: string, properties: Record<string, unknown>, result: unknown): void {
  if (!result || typeof result !== "object") {
    throw apiError("mutation_rejected", `EasyEDA Pro did not apply ${action}.`);
  }
  const actual = result as Record<string, unknown>;
  const ignored = Object.entries(properties).filter(([key, expected]) => {
    const value = actual[key];
    if (value === undefined) return false;
    if (typeof expected === "number" && typeof value === "number") return Math.abs(expected - value) > 0.001;
    if (["string", "number", "boolean"].includes(typeof expected)) return String(value) !== String(expected);
    return false;
  });
  if (ignored.length > 0) {
    throw apiError(
      "readback_verification_failed",
      `${action} did not take effect for: ${ignored.map(([key]) => key).join(", ")}.`
    );
  }
}

/** Fields whose tool name and SDK name are the same. */
export function same(...names: string[]): Record<string, string> {
  return Object.fromEntries(names.map((name) => [name, name]));
}
