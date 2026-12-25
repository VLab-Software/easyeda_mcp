import { describe, expect, it } from "vitest";
import { unappliedProperties } from "../helpers.js";
import { createAdvancedExportHandlers } from "../handlers/advancedExportHandlers.js";
import { compareSchematicPcb } from "./schematicPcbSyncMutations.js";
import { executePcbCopperKeepoutMutation, preparePcbCopperKeepoutMutation } from "./pcbCopperKeepoutMutations.js";
import { executePcbNetConstraintMutation, preparePcbNetConstraintMutation } from "./pcbNetConstraintMutations.js";

function drcOnlyEditor(): Record<string, any> {
  let classes: Array<{ name: string; nets: string[] }> = [];
  return {
    dmt_SelectControl: { getCurrentDocumentInfo: async () => ({ uuid: "pcb-1", documentType: 3 }) },
    pcb_Drc: {
      createNetClass: async (name: string, nets: string[]) => {
        classes.push({ name, nets });
        return true;
      },
      getAllNetClasses: async () => classes,
      addNetToNetClass: async (name: string, nets: string[]) => {
        classes = classes.map((c) => (c.name === name ? { name, nets: [...c.nets, ...nets] } : c));
        return true;
      },
      removeNetFromNetClass: async (name: string, nets: string[]) => {
        classes = classes.map((c) => (c.name === name ? { name, nets: c.nets.filter((n) => !nets.includes(n)) } : c));
        return true;
      }
    }
  };
}

function regionEditor(): Record<string, any> {
  const region = {
    ruleType: [2],
    getState_PrimitiveId: () => "ko-1",
    getState_Layer: () => 1,
    getState_RuleType: () => region.ruleType,
    getState_RegionName: () => null,
    getState_PrimitiveLock: () => false,
    getState_ComplexPolygon: () => ({ polygon: [0, 0, "L", 10, 0, 10, 10, 0, 10, 0, 0] })
  };
  return {
    pcb_PrimitiveRegion: {
      get: async () => region,
      getAll: async () => [region],
      modify: async () => region
    }
  };
}

describe("changes that EasyEDA Pro does not store", () => {
  it("compares requested values with the values read back", () => {
    const primitive = { getState_LineWidth: () => 0.2, getState_Net: () => "GND" };
    expect(unappliedProperties(primitive, { net: "GND", lineWidth: 9, regionName: "KO", points: [1] })).toEqual([
      "lineWidth",
      "regionName"
    ]);
    expect(unappliedProperties(undefined, { net: "GND" })).toEqual([]);
  });

  it("warns before and after when a net class asks for widths the editor cannot store", async () => {
    const eda = drcOnlyEditor();
    const prepared = await preparePcbNetConstraintMutation(() => eda, {
      entity: "netClass",
      action: "create",
      name: "PWR",
      nets: ["VCC", "GND"],
      traceWidth: 0.5
    });
    expect(prepared.notApplied).toEqual(["traceWidth"]);
    expect(prepared.warning).toMatch(/design rules/);

    const created = await executePcbNetConstraintMutation(() => eda, {
      entity: "netClass",
      action: "create",
      name: "PWR",
      nets: ["VCC", "GND"],
      routingWidth: 0.5
    });
    expect(created.readback.notApplied).toEqual(["routingWidth"]);
  });

  it("accepts nets at the top level when modifying a net class", async () => {
    const eda = drcOnlyEditor();
    await eda.pcb_Drc.createNetClass("PWR", ["VCC", "GND"]);
    const prepared = (await preparePcbNetConstraintMutation(() => eda, {
      entity: "netClass",
      action: "modify",
      name: "PWR",
      nets: ["VCC"]
    })) as Record<string, any>;
    expect(prepared.mutationId).toBeTruthy();
    expect(prepared.notApplied).toBeUndefined();
  });

  it("rejects a keepout change that the editor ignored", async () => {
    const eda = regionEditor();
    await expect(
      executePcbCopperKeepoutMutation(() => eda, {
        entity: "keepout",
        action: "modify",
        keepoutId: "ko-1",
        properties: { regionName: "KO" } as any
      })
    ).rejects.toThrow(/ignored the requested change: regionName/);
  });

  it("does not promise a copper zone clearance", async () => {
    const eda = { pcb_PrimitivePour: { create: async () => undefined } } as Record<string, any>;
    const prepared = (await preparePcbCopperKeepoutMutation(() => eda, {
      entity: "copperZone",
      action: "create",
      net: "GND",
      layer: 1,
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      clearance: 0.3
    })) as Record<string, any>;
    expect(prepared.preview.impact).toMatch(/clearance is not applied/);
  });

  it("does not call the design synchronized when the nets were not compared", async () => {
    const part = { getState_PrimitiveId: () => "p1", getState_Designator: () => "R1" };
    const eda: Record<string, any> = {
      dmt_SelectControl: { getCurrentDocumentInfo: async () => ({ uuid: "pcb-1", documentType: 3 }) },
      sch_PrimitiveComponent: { getAll: async () => [part] },
      pcb_PrimitiveComponent: { getAll: async () => [part] },
      pcb_Net: { getAllNetsName: async () => ["GND"] }
    };
    const report = await compareSchematicPcb(() => eda);
    expect(report.syncStatus).toBe("components_in_sync");
    expect(report.recommendations.join(" ")).toMatch(/nets were not compared/);
  });

  it("adds the extension of the format to a custom export name", async () => {
    const eda: Record<string, any> = {
      pcb_ManufactureData: { getAltiumDesignerFile: async (name: string) => new File(["PK-data"], name) },
      sys_FileSystem: { saveFile: async () => undefined, saveFileToFileSystem: async () => true }
    };
    const { exportEdaInterop } = createAdvancedExportHandlers(() => eda) as Record<string, any>;
    const saved = await exportEdaInterop({ format: "altium", fileName: "board", destinationPath: "/tmp/out" });
    expect(saved.savedPath).toBe("/tmp/out/board.zip");
  });
});
