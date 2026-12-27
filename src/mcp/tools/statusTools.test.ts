import type { EditorStatus } from "../../protocol/messages.js";
import { describe, expect, it, vi } from "vitest";
import { McpServer } from "@modelcontextprotocol/server";
import { registerStatusTools } from "./statusTools.js";
import { doctorNextSteps, versionMismatch } from "./common.js";
import { EXTENSION_VERSION } from "../../version.js";

describe("statusTools", () => {
  it("registers status and context tools on the McpServer", () => {
    const server = new McpServer({ name: "test", version: "1.0.0" });
    const registerToolSpy = vi.spyOn(server, "registerTool");
    const bridge = {
      endpoint: "ws://127.0.0.1:8765",
      getStatus: vi.fn((): EditorStatus => ({ connected: true, updatedAt: "2026-11-01T00:00:00.000Z" })),
      call: vi.fn()
    };

    registerStatusTools(server, bridge);

    const registeredToolNames = registerToolSpy.mock.calls.map((call) => call[0]);
    expect(registeredToolNames).toEqual([
      "easyeda_live_status",
      "easyeda_doctor",
      "easyeda_get_context",
      "easyeda_get_selection"
    ]);
  });

  it("produces appropriate next steps in doctorNextSteps depending on connection", () => {
    const disconnectedSteps = doctorNextSteps({
      connected: false,
      updatedAt: new Date().toISOString()
    });
    expect(disconnectedSteps[0]).toContain("Open EasyEDA Pro");

    const portInUseSteps = doctorNextSteps({
      connected: false,
      connectionState: "port-in-use",
      updatedAt: new Date().toISOString()
    });
    expect(portInUseSteps[0]).toContain("bridge port");

    const healthySteps = doctorNextSteps({
      connected: true,
      documentName: "Board.pcb",
      updatedAt: new Date().toISOString()
    });
    expect(healthySteps[0]).toContain("The bridge looks healthy");
  });

  it("says which half to update when the extension is from another release", () => {
    expect(versionMismatch(undefined)).toBeUndefined();
    expect(versionMismatch(EXTENSION_VERSION)).toBeUndefined();
    expect(versionMismatch("0.6.2")).toBe("extension");
    expect(versionMismatch(`${EXTENSION_VERSION.split("-")[0]}-alpha.0`)).toBe("extension");
    expect(versionMismatch("99.0.0")).toBe("server");

    const connected = { connected: true, documentName: "Board", updatedAt: "2026-11-01T00:00:00.000Z" };
    expect(doctorNextSteps({ ...connected, extensionVersion: "0.6.2" }).join(" ")).toContain("easyeda_mcp_bridge.eext");
    expect(doctorNextSteps({ ...connected, extensionVersion: EXTENSION_VERSION })[0]).toContain("looks healthy");
  });
});
