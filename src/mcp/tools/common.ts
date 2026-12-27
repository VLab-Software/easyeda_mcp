import * as z from "zod/v4";
import type { McpServer } from "@modelcontextprotocol/server";
import type { EditorClient } from "../../editor/EditorClient.js";
import type { EditorStatus } from "../../protocol/messages.js";
import { EXTENSION_VERSION } from "../../version.js";
import { ok, fail } from "../toolResult.js";

export const DefaultTimeoutSchema = z.number().int().positive().max(120_000).default(10_000);

/** Loose on purpose: the extension checks every identity field, and listing them all in 50+ tools costs tokens. */
export const DocumentTargetSchema = z
  .looseObject({
    documentId: z.string().optional(),
    documentName: z.string().optional(),
    tabId: z.string().optional()
  })
  .describe("Refuse unless this document is active. Accepts a target returned by another tool.");

export const mutatingConfirmationRegex =
  /(?:^|[^a-z0-9_])(?:confirm|confirmed|confirma|confirmo|confirmar|confirmado)(?:$|[^a-z0-9_])/i;

export function hasExplicitMutationConfirmation(confirmation: string): boolean {
  return mutatingConfirmationRegex.test(confirmation);
}

export type ReadToolConfig = {
  name: string;
  title: string;
  description: string;
  method: string;
  inputSchema: Record<string, z.ZodType>;
  summary: string;
};

export function registerReadTool(server: McpServer, bridge: EditorClient, config: ReadToolConfig): void {
  server.registerTool(
    config.name,
    {
      title: config.title,
      description: config.description,
      inputSchema: config.inputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false
      }
    },
    async (args: Record<string, unknown>) => {
      try {
        const { timeoutMs, ...params } = args as Record<string, unknown> & { timeoutMs?: number };
        const result = await bridge.call(config.method, params, timeoutMs);
        return ok(config.summary, {
          result
        });
      } catch (error) {
        return fail(error);
      }
    }
  );
}

/** Which half to update when the installed extension is not the one released with this server. */
export function versionMismatch(installed?: string): "extension" | "server" | undefined {
  if (!installed || installed === EXTENSION_VERSION) return undefined;
  const parts = (version: string) => version.split("-")[0].split(".").map(Number);
  const mine = parts(EXTENSION_VERSION);
  const difference = parts(installed)
    .map((part, index) => part - mine[index])
    .find((part) => part !== 0);
  return difference !== undefined && difference > 0 ? "server" : "extension";
}

export function doctorNextSteps(status: EditorStatus): string[] {
  if (status.connectionState === "port-in-use") {
    return [
      "The bridge port is held by a program that cannot share it: usually an older EasyEDA MCP server started by another MCP client session, or an unrelated process.",
      "Close the other MCP client session (or upgrade its EasyEDA MCP server), or stop the process using the port; this server retries automatically and takes over the port."
    ];
  }

  if (!status.connected) {
    return [
      "Open EasyEDA Pro.",
      "Install or reload the EasyEDA MCP extension.",
      "Enable external interaction/WebSocket permission in EasyEDA Pro.",
      "Wait a few seconds: the extension connects by itself. If it does not, click Advanced -> MCP Bridge -> Reconnect in EasyEDA Pro."
    ];
  }

  if (status.compatibility?.compatible === false) {
    return [
      "Rebuild and reload the EasyEDA Pro extension.",
      "Restart the MCP client session so it reloads the latest tool catalog.",
      "Verify that the extension and MCP server are built from the same repository state."
    ];
  }

  const outdated = versionMismatch(status.extensionVersion);
  if (outdated) {
    return [
      `EasyEDA Pro runs extension ${status.extensionVersion}, and this MCP server was released with ${EXTENSION_VERSION}. Tools can fail or be missing until both match.`,
      outdated === "extension"
        ? "Run `npx -y @vlabsoftware/easyeda-pro-mcp@latest setup` to get easyeda_mcp_bridge.eext, then import it in Advanced -> Extensions Manager and keep external interaction allowed."
        : "Update the MCP server to the latest version and restart the MCP client session."
    ];
  }

  if (!status.documentName && !status.projectName && !status.activeDocumentType && !status.documentInfo) {
    return [
      "Open a schematic or PCB document in EasyEDA Pro.",
      "Run easyeda_get_context or easyeda_live_status again after the document finishes loading."
    ];
  }

  return [
    "The bridge looks healthy.",
    "Use easyeda_live_status for quick checks and easyeda_get_context for deeper editor state."
  ];
}
