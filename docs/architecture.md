# Architecture

EasyEDA Pro MCP bridges any `stdio` MCP client to the live `eda.*` runtime inside EasyEDA Pro over a localhost WebSocket link.

```mermaid
flowchart LR
    A["MCP Client (stdio)"] --> B["MCP Server (Node.js)"]
    B --> C["WebSocket Bridge (127.0.0.1:8765)"]
    C --> D["EasyEDA Pro Extension (.eext)"]
    D --> E["EasyEDA Pro eda.* APIs"]
```

## Design Principles

1. **Live editor source of truth**: queries run against the active schematic or PCB open in EasyEDA Pro rather than fragile offline file exports.
2. **Read-first by default**: inspection tools never alter the project, and project edits need a preview and a confirmation.
3. **Two-phase confirmed mutations**: high-impact edits (such as routing or PCB DRC rules) require an immutable preview from a `prepare` tool, human approval of an exact confirmation token, target-identity checks, and native readback verification.
4. **Actionable diagnostics**: every error returns a deterministic `errorCode` (`wrong_document`, `stale_edit`, `api_unavailable`, etc.) and remediation steps.

## Core Modules

| Module | Source Path | Responsibility |
| --- | --- | --- |
| **CLI Entrypoint** | `src/index.ts` | Starts the WebSocket server, attaches `StdioServerTransport`, and manages process shutdown. |
| **WebSocket Bridge** | `src/bridge/EasyEdaBridge.ts` | Listens on `ws://127.0.0.1:8765`, tracks extension handshake and version compatibility, and dispatches timed RPC requests. |
| **MCP Tool Registry** | `src/mcp/registerTools.ts` | Registers all MCP tools, Zod input schemas, MCP tool annotations, and server-side confirmation guards. |
| **Schematic Engine** | `src/schematic/analysis.ts` | Normalizes schematic primitives, traces nets and components, and evaluates graph-based circuit assertions. |
| **DRC Contracts** | `src/drc/contracts.ts` | Shared browser-safe Zod schemas and canonical JSON validation for PCB design rule operations. |
| **Extension Host** | `extension/src/index.ts` | Connects via `eda.sys_WebSocket`, reports active document metadata, and routes bridge RPC methods to `eda.*` APIs. |
| **DRC Handler** | `extension/src/drcRules.ts` | Reads `eda.pcb_Drc` surfaces, stages immutable previews with 15-minute TTL, verifies PCB identity, and performs readback checks. |
| **PCB Router and Placer** | `src/pcb/` | Calculates routes (`router.ts`) and part positions (`placer.ts`) from a board model, and stages the result as one change (`plan.ts`). `geometry.ts` is shared with the extension's plan check, and `joints.ts` with its imports. |
| **Board Model** | `extension/src/pcbPlanModel.ts` | Reads the copper, parts, rules and layers of the open PCB for that calculation. Read only. |
| **Release Identity** | `src/version.ts` | Server and extension versions, written by the release workflow and compared with every manifest in `src/version.test.ts`. The bridge protocol version is in `src/protocol/messages.ts`. |

## Why the Server Has Its Own Router

The alternative was to drive an external router, such as Freerouting, through Specctra files. The router is built in because:

- Nothing else has to be installed or started, and no board data leaves the process.
- It reads the board's real rules. The DSN that EasyEDA Pro writes asks for less clearance than the board does, and cannot be trusted alone.
- The calculation is a pure function with unit tests, it runs in the server (not in the EasyEDA sandbox, where it would freeze the editor), and its result goes through the same preview, spacing check, confirmation and undo step as every other change.

An external router remains possible: `easyeda_export_eda_interop` writes the DSN and `easyeda_prepare_pcb_external_import` reads the SES.

The router searches a grid with 45 degree steps (A\*), lets a net cross routes that it drew before at a price, and then routes the crossed nets again (rip-up and reroute). The placer uses simulated annealing on the estimated wire length, followed by a step that removes every overlap.

## Request Lifecycle

1. **Tool invocation**: The AI client calls an MCP tool over `stdio` JSON-RPC.
2. **Schema & guard validation**: The MCP server validates parameters with Zod and rejects unconfirmed mutations before touching the WebSocket bridge.
3. **Bridge RPC dispatch**: The server sends `{ kind: "call", requestId, method, params }` over `ws://127.0.0.1:8765`.
4. **Native `eda.*` execution**: The extension executes the requested `eda.*` API calls on the open project and responds with `{ kind: "result", result }` or `{ kind: "error", error }`.
5. **Structured response**: The server returns both formatted text and `structuredContent` to the AI client.

::: warning Stdio Transport Integrity
The MCP server communicates over `stdout` using JSON-RPC. Any diagnostic or debug logging inside `src/` **must** write to `stderr` (`console.error`), never `console.log`.
:::
