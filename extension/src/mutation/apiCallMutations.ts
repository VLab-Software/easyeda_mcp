import { classifyApiMethod } from "../../../src/api/policy.js";
import { runInCommandGroup } from "../commandGroup.js";
import { apiError, isRecord, optionalCall, toArray, unappliedProperties } from "../helpers.js";
import { assertDocumentTargetMatch, extractDocumentIdentity } from "../identity.js";
import { extensionMutations } from "./mutationManager.js";
import type { EasyEdaApi } from "../types.js";

type ApiCall = { method: string; args: unknown[] };
type SerializeOptions = { maxItems?: number; fields?: string[] };

const MAX_CALLS = 20;

function decodeBase64(data: string): Uint8Array {
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function resolveArgument(eda: EasyEdaApi, value: unknown, results: unknown[]): unknown {
  if (value === "$undefined") return undefined;
  if (Array.isArray(value)) return value.map((item) => resolveArgument(eda, item, results));
  if (!isRecord(value)) return value;
  if (Array.isArray(value.$polygon)) {
    const polygon = eda.pcb_MathPolygon?.createPolygon?.(value.$polygon);
    if (!polygon) throw apiError("invalid_params", "EasyEDA Pro rejected the $polygon coordinates.");
    return polygon;
  }
  if (isRecord(value.$file)) {
    const { name, text, base64, type } = value.$file as Record<string, any>;
    const content = typeof base64 === "string" ? decodeBase64(base64) : String(text ?? "");
    return new File([content as BlobPart], String(name ?? "file.bin"), {
      type: String(type ?? "application/octet-stream")
    });
  }
  if (typeof value.$ref === "number") {
    if (value.$ref < 0 || value.$ref >= results.length) {
      throw apiError("invalid_params", `$ref ${value.$ref} does not point to an earlier call.`);
    }
    const source = results[value.$ref];
    if (typeof value.path !== "string") return source;
    const found = value.path.split(".").reduce<unknown>((item, key) => readField(item, key), source);
    if (found === undefined || typeof found === "function") {
      throw apiError("invalid_params", `The result of call ${value.$ref} has no "${value.path}".`);
    }
    return found;
  }
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, resolveArgument(eda, item, results)]));
}

function readField(item: any, key: string): unknown {
  const getter = item?.[`getState_${key.charAt(0).toUpperCase()}${key.slice(1)}`];
  return typeof getter === "function" ? getter.call(item) : item?.[key];
}

function stateGetters(value: object): string[] {
  const names = new Set<string>();
  for (let proto: any = value; proto && Object.getPrototypeOf(proto) !== null; proto = Object.getPrototypeOf(proto)) {
    for (const name of Object.getOwnPropertyNames(proto)) {
      if (name.startsWith("getState_")) names.add(name);
    }
  }
  return [...names];
}

/** SDK objects keep their data behind `getState_*` getters, so plain JSON would lose it. */
export function serializeApiValue(value: unknown, options: SerializeOptions = {}, depth = 0): unknown {
  if (typeof value === "bigint") return String(value);
  if (value === null || typeof value !== "object") return typeof value === "function" ? undefined : value;
  if (typeof Blob !== "undefined" && value instanceof Blob) {
    return { file: (value as File).name, size: value.size, type: value.type };
  }
  if (depth > 7) return "[MaxDepth]";
  if (Array.isArray(value)) {
    const items = value.slice(0, options.maxItems ?? 100).map((item) => serializeApiValue(item, options, depth + 1));
    return items.length < value.length ? { total: value.length, returned: items.length, items } : items;
  }
  const entries: Array<[string, unknown]> = [];
  const getters = stateGetters(value);
  if (getters.length > 0) {
    for (const getter of getters) {
      const fn = (value as any)[getter];
      if (typeof fn !== "function" || fn.length > 0) continue;
      const key = getter.charAt(9).toLowerCase() + getter.slice(10);
      try {
        entries.push([key, fn.call(value)]);
      } catch {
        // A getter that does not apply to this primitive is left out.
      }
    }
  } else {
    entries.push(...Object.entries(value));
  }
  const kept =
    options.fields && entries.some(([key]) => options.fields!.includes(key))
      ? entries.filter(([key]) => options.fields!.includes(key))
      : entries;
  return Object.fromEntries(
    kept.map(([key, item]) => [key, serializeApiValue(item, { maxItems: options.maxItems }, depth + 1)])
  );
}

function resolveMethod(eda: EasyEdaApi, method: string): (...args: unknown[]) => unknown {
  const [className, name] = method.split(".");
  const target = eda[className];
  if (typeof target?.[name] !== "function") {
    throw apiError(
      "api_unavailable",
      `eda.${method} does not exist in the installed EasyEDA Pro. Use easyeda_search_api to find an alternative.`
    );
  }
  return (...args) => target[name](...args);
}

function assertAccess(method: string, allowed: Array<"read" | "write">): void {
  const policy = classifyApiMethod(method);
  if (policy.access === "blocked") {
    throw apiError("api_blocked", `${method} is not available through MCP. ${policy.reason}`);
  }
  if (!allowed.includes(policy.access)) {
    throw apiError(
      "confirmation_required",
      `${method} changes the project. Stage it with easyeda_prepare_api_calls instead.`
    );
  }
}

export async function checkApiMethods(
  api: () => EasyEdaApi,
  params: Record<string, any>
): Promise<Record<string, unknown>> {
  const eda = api();
  return {
    available: Object.fromEntries(
      toArray(params.methods)
        .map(String)
        .map((method) => {
          const [className, name] = method.split(".");
          return [method, typeof eda[className]?.[name] === "function"];
        })
    )
  };
}

export async function callApi(api: () => EasyEdaApi, params: Record<string, any>): Promise<Record<string, unknown>> {
  const eda = api();
  const method = String(params.method ?? "");
  assertAccess(method, ["read"]);
  const target = extractDocumentIdentity(await optionalCall(() => eda.dmt_SelectControl?.getCurrentDocumentInfo?.()));
  if (params.target) assertDocumentTargetMatch(params.target, target);

  const args = toArray(params.args).map((arg) => resolveArgument(eda, arg, []));
  const value = await resolveMethod(eda, method)(...args);
  const maxChars = Number(params.maxChars ?? 12_000);
  let result = serializeApiValue(value, { maxItems: params.maxItems, fields: params.fields });
  if (typeof Blob !== "undefined" && value instanceof Blob && /text|json|xml|csv/.test(value.type)) {
    result = { ...(result as object), text: (await value.text()).slice(0, maxChars) };
  }
  const text = JSON.stringify(result) ?? "";
  return {
    method,
    document: { documentId: target.documentId, documentName: target.documentName, documentType: target.documentType },
    ...(text.length > maxChars
      ? {
          truncated: true,
          totalChars: text.length,
          hint: "Narrow the query, pass fields or lower maxItems, or raise maxChars.",
          resultText: text.slice(0, maxChars)
        }
      : { result: result ?? null })
  };
}

/** Ids that a `modify` or `delete` call names directly, so the preview can show what they are now. */
function targetIds(call: ApiCall): string[] {
  if (!/^(pcb|sch)_Primitive\w*\.(modify|delete)$/.test(call.method)) return [];
  return toArray(call.args[0]).filter((id): id is string => typeof id === "string" && id !== "$undefined");
}

async function readPrimitives(eda: EasyEdaApi, call: ApiCall): Promise<unknown[]> {
  const reader = eda[call.method.split(".")[0]];
  if (typeof reader?.get !== "function") return [];
  const found: unknown[] = [];
  for (const id of targetIds(call).slice(0, 20)) {
    const primitive = await optionalCall(() => reader.get(id));
    found.push(...toArray(primitive).filter(Boolean));
  }
  return found;
}

/** What the calls are about to change. It is read again before the write, so that a newer edit is not overwritten. */
export async function readAffected(eda: EasyEdaApi, calls: ApiCall[]): Promise<{ affected: unknown[] }> {
  const affected: unknown[] = [];
  for (const [index, call] of calls.entries()) {
    const current = await readPrimitives(eda, call);
    if (current.length > 0) affected.push({ call: index, current: serializeApiValue(current) });
  }
  return { affected };
}

export async function prepareApiCallsMutation(
  api: () => EasyEdaApi,
  params: Record<string, any>
): Promise<Record<string, unknown>> {
  const eda = api();
  const calls = toArray(params.calls).map((raw, index): ApiCall => {
    if (!isRecord(raw) || typeof raw.method !== "string") {
      throw apiError("invalid_params", `calls[${index}] needs a 'method'.`);
    }
    if (raw.args !== undefined && !Array.isArray(raw.args)) {
      throw apiError("invalid_params", `calls[${index}].args must be an array.`);
    }
    assertAccess(raw.method, ["read", "write"]);
    resolveMethod(eda, raw.method);
    return { method: raw.method, args: (raw.args as unknown[]) ?? [] };
  });
  if (calls.length === 0 || calls.length > MAX_CALLS) {
    throw apiError("invalid_params", `Field 'calls' needs between 1 and ${MAX_CALLS} calls.`);
  }

  const target = extractDocumentIdentity(await optionalCall(() => eda.dmt_SelectControl?.getCurrentDocumentInfo?.()));
  if (params.target) assertDocumentTargetMatch(params.target, target);
  for (const { method } of calls) {
    const [, domain] = /^(pcb|sch)_/.exec(method) ?? [];
    const accepted = domain === "pcb" ? ["pcb", "footprint"] : domain === "sch" ? ["schematic", "symbol"] : undefined;
    if (accepted && !method.startsWith("pcb_MathPolygon.") && !accepted.includes(String(target.documentType))) {
      throw apiError(
        "invalid_target_type",
        `${method} needs an active ${accepted.join(" or ")} document. The active document is '${target.documentType}'.`
      );
    }
  }

  const before = await readAffected(eda, calls);
  const names = calls.map((call) => call.method);
  const record = extensionMutations.prepare({
    domain: "api",
    action: "apiCalls",
    target,
    operation: { action: "apiCalls", calls },
    before,
    requestedAfter: { calls },
    changedKeys: [...new Set(names)],
    scope: `document:${target.documentId ?? "active"}`,
    impact: `Runs ${calls.length} EasyEDA Pro API call(s) in order: ${names.join(", ")}.`,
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

export async function executeApiCallsMutation(
  api: () => EasyEdaApi,
  operation: Record<string, any>
): Promise<{ executed: boolean; readback: Record<string, unknown> }> {
  const eda = api();
  const calls = operation.calls as ApiCall[];
  const results: unknown[] = [];
  const report: Array<Record<string, unknown>> = [];

  const run = async (): Promise<void> => {
    for (const [index, call] of calls.entries()) {
      // The calls were checked when they were prepared. This repeats it right before the write.
      assertAccess(call.method, ["read", "write"]);
      try {
        const args = call.args.map((arg) => resolveArgument(eda, arg, results));
        const value = await resolveMethod(eda, call.method)(...args);
        const creates = /\.(create|modify)$/.test(call.method);
        if (value === false || (creates && (value === undefined || value === null))) {
          throw apiError("api_rejected", `EasyEDA Pro did not accept the call (it returned ${String(value)}).`);
        }
        results.push(value);
        const entry: Record<string, unknown> = {
          call: index,
          method: call.method,
          result: serializeApiValue(value, { maxItems: 20 }) ?? null
        };
        if (call.method.endsWith(".modify") && isRecord(args[1])) {
          const [current] = await readPrimitives(eda, { method: call.method, args });
          const notApplied = current ? unappliedProperties(current, args[1]) : [];
          if (notApplied.length > 0) entry.notApplied = notApplied;
        }
        if (call.method.endsWith(".delete")) {
          const left = await readPrimitives(eda, { method: call.method, args });
          if (left.length > 0) entry.stillPresent = left.length;
        }
        report.push(entry);
      } catch (error) {
        throw Object.assign(new Error(error instanceof Error ? error.message : String(error)), { index });
      }
    }
  };
  const onFailure = (error: unknown, rolledBack: boolean): unknown => {
    const index = (error as { index?: number }).index ?? 0;
    const done = report.map(({ call, method }) => ({ call, method }));
    return apiError(
      "api_calls_aborted",
      `Stopped at calls[${index}] (${calls[index]?.method}): ${(error as Error).message} ` +
        (rolledBack
          ? "EasyEDA Pro rolled back the earlier calls."
          : done.length > 0
            ? `Earlier calls were already applied and were NOT rolled back: ${JSON.stringify(report)}`
            : "No earlier call was applied.")
    );
  };

  // Only primitive edits belong in one undo step. Jobs, imports and undo itself manage their own history.
  const writes = calls.filter((call) => classifyApiMethod(call.method).access === "write");
  const undoable = writes.length > 0 && writes.every((call) => call.method.startsWith("pcb_Primitive"));
  let undoGroup = false;
  if (undoable) {
    ({ undoGroup } = await runInCommandGroup(eda, "MCP: API calls", run, onFailure));
  } else {
    await run().catch((error) => {
      throw onFailure(error, false);
    });
  }
  return { executed: true, readback: { action: "apiCalls", undoGroup, calls: report } };
}
