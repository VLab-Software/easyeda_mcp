import * as z from "zod/v4";
import type { McpServer } from "@modelcontextprotocol/server";
import type { EditorClient } from "../../editor/EditorClient.js";
import { apiCatalog, isDocumentedMethod, searchApi, typesFor } from "../../api/catalog.js";
import { classifyApiMethod, type ApiPolicy } from "../../api/policy.js";
import { ok, fail } from "../toolResult.js";
import { DefaultTimeoutSchema, DocumentTargetSchema } from "./common.js";

const ArgsSchema = z
  .array(z.unknown())
  .default([])
  .describe(
    'Positional arguments. Enums as raw values. Special values: "$undefined", {"$polygon":[...]}, {"$file":{"name","text"|"base64"}}.'
  );

/** The policy judges methods by name, so a name that is not in the official API is refused instead of guessed. */
function policyFor(method: string): ApiPolicy {
  const policy = classifyApiMethod(method);
  return policy.access === "blocked" || isDocumentedMethod(method)
    ? policy
    : { access: "blocked", reason: "It is not in the official API. Use easyeda_search_api to find the right name." };
}

export function registerApiTools(server: McpServer, bridge: EditorClient): void {
  server.registerTool(
    "easyeda_search_api",
    {
      title: "Search the EasyEDA Pro API",
      description:
        "Find official EasyEDA Pro API methods for anything the other easyeda_* tools do not cover. An exact name such as pcb_Document.fanout also returns its types. Then use easyeda_call_api (access read) or easyeda_prepare_api_calls (access write).",
      inputSchema: {
        query: z.string().min(1).describe("English keywords or an exact method name."),
        limit: z.number().int().min(1).max(50).default(12)
      },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
    },
    async ({ query, limit }) => {
      try {
        const { total, matches } = searchApi(query, limit);
        const exact = matches[0]?.method.toLowerCase() === query.trim().toLowerCase();
        const shown = exact ? matches.slice(0, 1) : matches;
        let available: Record<string, boolean> | undefined;
        if (shown.length > 0 && bridge.getStatus().connected) {
          // Documented methods can be missing from the installed editor. Search still works without this.
          available = await bridge
            .call("checkApiMethods", { methods: shown.map((entry) => entry.method) }, 5_000)
            .then((value) => (value as { available?: Record<string, boolean> }).available)
            .catch(() => undefined);
        }
        const policy = classifyApiMethod(query.trim());
        return ok(`Found ${total} EasyEDA Pro API method(s).`, {
          apiVersion: apiCatalog().version,
          total,
          methods: shown.map((entry) => ({
            ...entry,
            access: classifyApiMethod(entry.method).access,
            ...(available ? { availableInEditor: available[entry.method] === true } : {})
          })),
          ...(exact ? { types: typesFor(shown[0]) } : {}),
          ...(!exact && query.includes(".") && policy.access === "blocked" ? { blocked: policy.reason } : {})
        });
      } catch (error) {
        return fail(error);
      }
    }
  );

  server.registerTool(
    "easyeda_call_api",
    {
      title: "Call a read-only EasyEDA Pro API method",
      description:
        "Call one official EasyEDA Pro API method that only reads, on the active document. Methods that change something are refused; stage those with easyeda_prepare_api_calls.",
      inputSchema: {
        method: z.string().describe("For example pcb_Primitive.findPrimitives."),
        args: ArgsSchema,
        fields: z.array(z.string()).optional().describe("Keep only these fields of each returned item."),
        maxItems: z.number().int().min(1).max(1000).default(100),
        maxChars: z.number().int().min(200).max(100_000).default(12_000),
        target: DocumentTargetSchema.optional(),
        timeoutMs: DefaultTimeoutSchema.default(30_000)
      },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: false }
    },
    async ({ timeoutMs, ...params }) => {
      try {
        const policy = policyFor(params.method);
        if (policy.access !== "read") {
          return fail(
            new Error(
              policy.access === "blocked"
                ? `${params.method} is not available through MCP. ${policy.reason}`
                : `${params.method} changes the project. Stage it with easyeda_prepare_api_calls.`
            )
          );
        }
        return ok(`Called ${params.method}.`, { result: await bridge.call("callApi", params, timeoutMs) });
      } catch (error) {
        return fail(error);
      }
    }
  );

  server.registerTool(
    "easyeda_prepare_api_calls",
    {
      title: "Prepare EasyEDA Pro API Calls",
      description:
        'Stage 1 to 20 official EasyEDA Pro API calls that change the project, run in order after one easyeda_confirmed_action (action "mutation"). It stops at the first failure. Calls that only touch pcb_Primitive* are undone together when one fails. {"$ref":0} passes the result of an earlier call, {"$ref":0,"path":"primitiveId"} a field of it. Prefer a specific easyeda_prepare_* tool when one exists.',
      inputSchema: {
        calls: z
          .array(z.object({ method: z.string(), args: ArgsSchema }))
          .min(1)
          .max(20),
        target: DocumentTargetSchema.optional(),
        timeoutMs: DefaultTimeoutSchema.default(30_000)
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false }
    },
    async ({ timeoutMs, ...params }) => {
      try {
        const blocked = params.calls
          .map((call) => ({ call, policy: policyFor(call.method) }))
          .find(({ policy }) => policy.access === "blocked");
        if (blocked) {
          return fail(new Error(`${blocked.call.method} is not available through MCP. ${blocked.policy.reason}`));
        }
        return ok("Prepared EasyEDA Pro API calls.", {
          result: await bridge.call("prepareApiCalls", params, timeoutMs)
        });
      } catch (error) {
        return fail(error);
      }
    }
  );
}
