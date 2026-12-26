import { describe, expect, it, vi } from "vitest";
import { createAdvancedExportHandlers } from "./advancedExportHandlers.js";
import { createPanelHandlers } from "./panelHandlers.js";

describe("advancedExportHandlers & panelHandlers", () => {
  it("guards against 2-byte empty IPC-2581C export files", async () => {
    const handlers = createAdvancedExportHandlers(() => ({
      pcb_ManufactureData: {
        getIpc2581CFile: vi.fn().mockResolvedValue({ name: "bad.xml", size: 2 })
      },
      sys_FileSystem: { saveFile: vi.fn() }
    }));

    await expect(handlers.exportManufacturingPackage({ format: "ipc2581c" })).rejects.toThrow(/empty/i);
  });

  it("exports Specctra DSN via exportEdaInterop", async () => {
    const saveFile = vi.fn().mockResolvedValue(true);
    const fakeFile = new File(["(pcb demo)"], "demo.dsn", { type: "text/plain" });
    const handlers = createAdvancedExportHandlers(() => ({
      pcb_ManufactureData: {
        getDsnFile: vi.fn().mockResolvedValue(fakeFile)
      },
      sys_FileSystem: { saveFile }
    }));

    const res = (await handlers.exportEdaInterop({ format: "dsn" })) as Record<string, unknown>;
    expect(res.format).toBe("dsn");
    expect(res.saved).toBe("unconfirmed");
    expect(saveFile).toHaveBeenCalledTimes(1);
  });

  it("saves the DSN with the clearance of the board", async () => {
    const saveFile = vi.fn();
    const dsn = "(pcb b (unit mil) (network (class GND GND (rule (width 10) (clearance 4.02)))))";
    const rule = { isSetDefault: true, unit: "mil", row: ["Track"], tables: { 1: { content: [[8]] } } };
    const handlers = createAdvancedExportHandlers(() => ({
      pcb_ManufactureData: { getDsnFile: async () => new File([dsn], "b.dsn") },
      pcb_Drc: { getCurrentRuleConfiguration: async () => ({ config: { Spacing: { "Safe Spacing": { rule } } } }) },
      sys_FileSystem: { saveFile }
    }));
    expect(await handlers.exportEdaInterop({ format: "dsn" })).toMatchObject({ clearancesRaised: 1 });
    expect(await (saveFile.mock.calls[0][0] as File).text()).toContain("(clearance 8)");
  });

  it("reads panel snapshot and runs panel DRC", async () => {
    const handlers = createPanelHandlers(() => ({
      dmt_Panel: {
        getAllPanelsInfo: vi.fn().mockResolvedValue([{ uuid: "pnl-1", name: "FrontPanel" }]),
        getCurrentPanelInfo: vi.fn().mockResolvedValue({ uuid: "pnl-1", name: "FrontPanel" })
      },
      pnl_Document: {
        getDocumentInfo: vi.fn().mockResolvedValue({ name: "FrontPanel" }),
        getProductSize: vi.fn().mockResolvedValue({ width: 120, height: 60 })
      },
      pnl_Layer: { getAllLayers: vi.fn().mockResolvedValue([{ id: 1, name: "Outline" }]) },
      pnl_PrimitiveRectangle: { getAll: vi.fn().mockResolvedValue([{ id: "r1" }]) },
      pnl_Drc: { check: vi.fn().mockResolvedValue({ passed: true, errors: [] }) },
      pnl_ManufactureData: { getSvgString: vi.fn().mockResolvedValue("<svg></svg>") }
    }));

    const snap = (await handlers.getPanelSnapshot({})) as Record<string, unknown>;
    expect(snap.available).toBe(true);
    expect((snap.primitiveCounts as Record<string, unknown>).rectangles).toBe(1);

    const drc = (await handlers.runPanelDrc({})) as Record<string, unknown>;
    expect((drc.result as Record<string, unknown>).passed).toBe(true);

    const svg = (await handlers.exportPanel({ format: "svg" })) as Record<string, unknown>;
    expect(svg.svg).toBe("<svg></svg>");
  });
});
