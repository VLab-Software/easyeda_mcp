import { afterEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport, McpServer } from "@modelcontextprotocol/server";
import type { EditorClient } from "../../editor/EditorClient.js";
import type { EditorStatus } from "../../protocol/messages.js";
import { registerEasyEdaTools } from "../registerTools.js";

const clients: Client[] = [];

afterEach(async () => {
  await Promise.all(clients.splice(0).map((client) => client.close()));
});

async function makeClient(bridge: EditorClient): Promise<Client> {
  const server = new McpServer({ name: "test-server", version: "0.0.0" });
  registerEasyEdaTools(server, bridge);
  const client = new Client({ name: "test-client", version: "0.0.0" });
  clients.push(client);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return client;
}

describe("Official SDK expansion tools registration & dispatch", () => {
  const expectedNewTools = [
    // Phase 1
    "easyeda_set_indicator_markers",
    "easyeda_cross_probe_select",
    "easyeda_manage_workspace_view",
    "easyeda_control_3d_camera",
    // Phase 2
    "easyeda_get_pcb_stackup",
    "easyeda_prepare_pcb_layer",
    "easyeda_run_pcb_dfm",
    "easyeda_get_pcb_annotations",
    "easyeda_prepare_pcb_annotation",
    "easyeda_prepare_pcb_pad",
    // Phase 3
    "easyeda_batch_lookup_devices",
    "easyeda_list_libraries_and_cbbs",
    "easyeda_inspect_library_asset",
    "easyeda_prepare_library_wizard",
    // Phase 4
    "easyeda_get_project_structure",
    "easyeda_get_schematic_annotations",
    "easyeda_prepare_schematic_annotation",
    "easyeda_prepare_project_document",
    // Phase 5
    "easyeda_export_manufacturing_package",
    "easyeda_export_test_data",
    "easyeda_export_eda_interop",
    // Phase 6
    "easyeda_get_panel_snapshot",
    "easyeda_run_panel_drc",
    "easyeda_export_panel",
    // Phase 7 (From-zero AI creation & batch builders)
    "easyeda_list_teams",
    "easyeda_close_document",
    "easyeda_prepare_library_item",
    "easyeda_prepare_symbol_pin",
    "easyeda_prepare_schematic_batch",
    "easyeda_prepare_pcb_batch"
  ];

  it("registers all 30 new official SDK expansion and creation tools", async () => {
    const bridge: EditorClient = {
      endpoint: "ws://127.0.0.1:8765",
      getStatus: (): EditorStatus => ({ connected: true, updatedAt: "2026-12-16T00:00:00.000Z" }),
      call: vi.fn().mockResolvedValue({ ok: true })
    };
    const client = await makeClient(bridge);
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining(expectedNewTools));
  });

  it("asks for board outline and copper geometry in mil, the unit the canvas uses", async () => {
    const call = vi.fn().mockResolvedValue({});
    const client = await makeClient({
      endpoint: "ws://127.0.0.1:8765",
      getStatus: (): EditorStatus => ({ connected: true, updatedAt: "2026-12-16T00:00:00.000Z" }),
      call
    });
    const { tools } = await client.listTools();
    for (const name of ["easyeda_prepare_board_outline", "easyeda_prepare_copper_keepout"]) {
      const fields = tools.find((tool) => tool.name === name)?.inputSchema.properties as Record<string, any>;
      for (const field of ["x", "y", "width", "height", "points"]) {
        expect(fields[field].description, `${name}.${field}`).toMatch(/in mil/);
      }
    }
    // A default width here would also change the width of a segment that is only being moved.
    await client.callTool({
      name: "easyeda_prepare_board_outline",
      arguments: { action: "modify_segment", primitiveId: "l1", endX: 60 }
    });
    expect(call.mock.calls[0][1].lineWidth).toBeUndefined();
  });

  it("dispatches sample calls across all 6 phases to expected RPC methods", async () => {
    const call = vi.fn().mockResolvedValue({ ok: true });
    const bridge: EditorClient = {
      endpoint: "ws://127.0.0.1:8765",
      getStatus: (): EditorStatus => ({ connected: true, updatedAt: "2026-12-16T00:00:00.000Z" }),
      call
    };
    const client = await makeClient(bridge);

    await client.callTool({
      name: "easyeda_set_indicator_markers",
      arguments: { action: "set", markers: [{ type: "point", x: 10, y: 20 }] }
    });
    expect(call).toHaveBeenLastCalledWith("setIndicatorMarkers", expect.objectContaining({ action: "set" }), 10_000);

    await client.callTool({ name: "easyeda_get_pcb_stackup", arguments: {} });
    expect(call).toHaveBeenLastCalledWith("getPcbStackup", expect.any(Object), 15_000);

    await client.callTool({ name: "easyeda_batch_lookup_devices", arguments: { lcscIds: ["C1523"] } });
    expect(call).toHaveBeenLastCalledWith(
      "batchLookupDevices",
      expect.objectContaining({ lcscIds: ["C1523"] }),
      30_000
    );

    await client.callTool({ name: "easyeda_get_project_structure", arguments: {} });
    expect(call).toHaveBeenLastCalledWith("getProjectStructure", expect.any(Object), 15_000);

    await client.callTool({ name: "easyeda_export_eda_interop", arguments: { format: "dsn" } });
    expect(call).toHaveBeenLastCalledWith("exportEdaInterop", expect.objectContaining({ format: "dsn" }), 60_000);

    await client.callTool({ name: "easyeda_run_panel_drc", arguments: {} });
    expect(call).toHaveBeenLastCalledWith("runPanelDrc", {}, 30_000);

    await client.callTool({ name: "easyeda_list_teams", arguments: {} });
    expect(call).toHaveBeenLastCalledWith("listTeams", {}, 15_000);

    await client.callTool({ name: "easyeda_close_document", arguments: { tabId: "tab-1" } });
    expect(call).toHaveBeenLastCalledWith("closeDocument", { tabId: "tab-1", documentId: undefined }, 20_000);

    await client.callTool({
      name: "easyeda_prepare_schematic_batch",
      arguments: { operations: [{ type: "createText", x: 10, y: 20, content: "Power Block" }] }
    });
    expect(call).toHaveBeenLastCalledWith(
      "prepareSchematicBatch",
      expect.objectContaining({ stopOnError: true }),
      60_000
    );

    await client.callTool({
      name: "easyeda_prepare_pcb_batch",
      arguments: { operations: [{ type: "rebuildCopper" }] }
    });
    expect(call).toHaveBeenLastCalledWith("preparePcbBatch", expect.objectContaining({ stopOnError: true }), 60_000);
  });
});
