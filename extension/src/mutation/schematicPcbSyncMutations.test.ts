import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  areFootprintsCompatible,
  compareSchematicPcb,
  normalizeFootprintName,
  prepareSchematicPcbSyncMutation
} from "./schematicPcbSyncMutations.js";
import { extensionMutations } from "./mutationManager.js";
import { createActionHandlers } from "../handlers/actionHandlers.js";
import type { EasyEdaApi } from "../types.js";

describe("schematicPcbSyncMutations", () => {
  beforeEach(() => {
    extensionMutations.invalidateAll();
  });

  describe("footprint normalization and compatibility", () => {
    it("normalizes footprint names by stripping component prefixes and non-alphanumerics", () => {
      expect(normalizeFootprintName("R_0603")).toBe("0603");
      expect(normalizeFootprintName("CAP-0805")).toBe("0805");
      expect(normalizeFootprintName("SOIC-8_150mil")).toBe("soic8150mil");
    });

    it("evaluates compatibility between schematic and PCB footprints", () => {
      expect(areFootprintsCompatible("R_0603", "0603")).toBe(true);
      expect(areFootprintsCompatible("SOIC-8_150MIL", "SOIC-8")).toBe(true);
      expect(areFootprintsCompatible("0603", "0805")).toBe(false);
      expect(areFootprintsCompatible("SOT-23", "SOIC-8")).toBe(false);
      expect(areFootprintsCompatible(undefined, "0603")).toBe(true);
    });
  });

  describe("compareSchematicPcb", () => {
    it("warns about sheets that are not open, because their parts look like PCB-only parts", async () => {
      const report = await compareSchematicPcb(() => ({
        dmt_SelectControl: { getCurrentDocumentInfo: async () => ({ documentType: 1, uuid: "p1" }) },
        dmt_EditorControl: { getSplitScreenTree: async () => ({ tabs: [{ tabId: "t1", documentUuid: "p1" }] }) },
        dmt_Schematic: {
          getAllSchematicPagesInfo: async () => [
            { uuid: "p1", name: "Power" },
            { uuid: "p2", name: "Relays" }
          ]
        },
        sch_PrimitiveComponent: { getAll: async () => [{ primitiveId: "s1", designator: "R1" }] },
        pcb_PrimitiveComponent: {
          getAll: async () => [
            { primitiveId: "b1", designator: "R1" },
            { primitiveId: "b2", designator: "K1" }
          ]
        }
      }));
      expect(report.summary.untrackedComponentCount).toBe(1);
      expect(report.warnings?.join(" ")).toMatch(/Not compared: Relays\./);
    });

    it("reports in_sync when schematic and PCB match completely", async () => {
      const mockApi: EasyEdaApi = {
        dmt_SelectControl: {
          getCurrentDocumentInfo: vi.fn(async () => ({
            documentType: "schematic",
            uuid: "doc-sch-1",
            title: "Main.json"
          }))
        },
        sch_PrimitiveComponent: {
          getAll: vi.fn(async (): Promise<any[]> => [
            { primitiveId: "sch-r1", designator: "R1", value: "10k", footprint: "0603" },
            { primitiveId: "sch-c1", designator: "C1", value: "100nF", footprint: "0402" }
          ])
        },
        sch_Net: {
          getAllNetsName: vi.fn(async () => ["GND", "VCC", "SIG"])
        },
        pcb_PrimitiveComponent: {
          getAll: vi.fn(async () => [
            { primitiveId: "pcb-r1", designator: "R1", footprint: "R_0603", layer: 1 },
            { primitiveId: "pcb-c1", designator: "C1", footprint: "0402", layer: 1 }
          ])
        },
        pcb_Net: {
          getAllNetsName: vi.fn(async () => ["GND", "VCC", "SIG"])
        }
      };

      const report = await compareSchematicPcb(() => mockApi);
      expect(report.syncStatus).toBe("names_in_sync");
      expect(report.syncScore).toBe(100);
      expect(report.summary.totalDiscrepancies).toBe(0);
      expect(report.summary.matchedComponentCount).toBe(2);
      expect(report.summary.matchedNetCount).toBe(3);
      expect(report.components).toHaveLength(2);
      expect(report.components.every((c) => c.status === "matched")).toBe(true);
    });

    it("detects unplaced components and unrouted nets", async () => {
      const mockApi: EasyEdaApi = {
        dmt_SelectControl: {
          getCurrentDocumentInfo: vi.fn(async () => ({
            documentType: "schematic",
            uuid: "doc-sch-1",
            title: "Main.json"
          }))
        },
        sch_PrimitiveComponent: {
          getAll: vi.fn(async (): Promise<any[]> => [
            { primitiveId: "sch-r1", designator: "R1", value: "10k", footprint: "0603" },
            { primitiveId: "sch-r2", designator: "R2", value: "4.7k", footprint: "0603" }
          ])
        },
        sch_Net: {
          getAllNetsName: vi.fn(async () => ["GND", "NET_CLK"])
        },
        pcb_PrimitiveComponent: {
          getAll: vi.fn(async () => [{ primitiveId: "pcb-r1", designator: "R1", footprint: "0603", layer: 1 }])
        },
        pcb_Net: {
          getAllNetsName: vi.fn(async () => ["GND"])
        }
      };

      const report = await compareSchematicPcb(() => mockApi);
      expect(report.summary.unplacedComponentCount).toBe(1);
      expect(report.summary.unroutedSchematicNetCount).toBe(1);
      expect(report.summary.matchedComponentCount).toBe(1);
      expect(report.summary.matchedNetCount).toBe(1);

      const r2 = report.components.find((c) => c.designator === "R2");
      expect(r2?.status).toBe("schematic_only");
      expect(r2?.discrepancies[0]).toContain("not placed on the PCB");

      const clkNet = report.nets.find((n) => n.name === "NET_CLK");
      expect(clkNet?.status).toBe("schematic_only");
    });

    it("detects untracked PCB components and footprint mismatches", async () => {
      const mockApi: EasyEdaApi = {
        dmt_SelectControl: {
          getCurrentDocumentInfo: vi.fn(async () => ({
            documentType: "pcb",
            uuid: "doc-pcb-1",
            title: "Board.pcb"
          }))
        },
        sch_PrimitiveComponent: {
          getAll: vi.fn(async (): Promise<any[]> => [{ primitiveId: "sch-u1", designator: "U1", footprint: "SOIC-8" }])
        },
        sch_Net: {
          getAllNetsName: vi.fn(async () => ["VCC"])
        },
        pcb_PrimitiveComponent: {
          getAll: vi.fn(async () => [
            { primitiveId: "pcb-u1", designator: "U1", footprint: "QFN-32", layer: 1 },
            { primitiveId: "pcb-tp1", designator: "TP1", footprint: "TEST_POINT", layer: 1 }
          ])
        },
        pcb_Net: {
          getAllNetsName: vi.fn(async () => ["VCC", "5V_EXT"])
        }
      };

      const report = await compareSchematicPcb(() => mockApi);
      expect(report.summary.mismatchedComponentCount).toBe(1);
      expect(report.summary.untrackedComponentCount).toBe(1);
      expect(report.summary.extraPcbNetCount).toBe(1);

      const u1 = report.components.find((c) => c.designator === "U1");
      expect(u1?.status).toBe("footprint_mismatch");
      expect(u1?.discrepancies[0]).toContain("Footprint mismatch");

      const tp1 = report.components.find((c) => c.designator === "TP1");
      expect(tp1?.status).toBe("pcb_only");
    });

    it("detects footprint mismatches when EasyEDA Pro returns footprint object references", async () => {
      const mockApi: EasyEdaApi = {
        dmt_SelectControl: {
          getCurrentDocumentInfo: vi.fn(async () => ({
            documentType: "schematic",
            uuid: "doc-sch-1"
          }))
        },
        sch_PrimitiveComponent: {
          getAll: vi.fn(async (): Promise<any[]> => [
            {
              primitiveId: "sch-r1",
              designator: "R1",
              getState_Footprint: () => ({ libraryUuid: "lib-1", uuid: "fp-0603", name: "R_0603" })
            }
          ])
        },
        sch_Net: {
          getAllNetsName: vi.fn(async () => ["GND"])
        },
        pcb_PrimitiveComponent: {
          getAll: vi.fn(async () => [
            {
              primitiveId: "pcb-r1",
              designator: "R1",
              getState_Footprint: () => ({ libraryUuid: "lib-1", uuid: "fp-1206", name: "R_1206" }),
              layer: 1
            }
          ])
        },
        pcb_Net: {
          getAllNetsName: vi.fn(async () => ["GND"])
        }
      };

      const report = await compareSchematicPcb(() => mockApi);
      expect(report.summary.mismatchedComponentCount).toBe(1);
      const r1 = report.components.find((c) => c.designator === "R1");
      expect(r1?.status).toBe("footprint_mismatch");
      expect(r1?.schematic?.footprint).toBe("R_0603");
      expect(r1?.pcb?.footprint).toBe("R_1206");
    });

    it("temporarily focuses the counterpart tab when EasyEDA Pro scopes sch_/pcb_ APIs to the active tab and restores original focus", async () => {
      let activeDoc: "schematic" | "pcb" = "schematic";
      const openDocSpy = vi.fn(async (docId: string) => {
        if (docId === "pcb-1") activeDoc = "pcb";
        if (docId === "sch-1") activeDoc = "schematic";
        return true;
      });

      const scopedApi: EasyEdaApi = {
        dmt_SelectControl: {
          getCurrentDocumentInfo: vi.fn(async () =>
            activeDoc === "schematic"
              ? { uuid: "sch-1", documentType: 1, parentProjectUuid: "proj-1", tabId: "tab-sch" }
              : { uuid: "pcb-1", documentType: 3, parentProjectUuid: "proj-1", tabId: "tab-pcb" }
          )
        },
        dmt_Pcb: {
          getAllPcbsInfo: vi.fn(async () => [{ uuid: "pcb-1", name: "Main.epcb" }])
        },
        dmt_Schematic: {
          getAllSchematicsInfo: vi.fn(async () => [{ uuid: "sch-1", name: "Main.esch" }])
        },
        dmt_EditorControl: {
          openDocument: openDocSpy
        },
        sch_PrimitiveComponent: {
          getAll: vi.fn(async () =>
            activeDoc === "schematic" ? [{ primitiveId: "s1", designator: "R1", footprint: { name: "0603" } }] : []
          )
        },
        sch_Net: {
          getAllNetsName: vi.fn(async () => (activeDoc === "schematic" ? ["GND", "VCC"] : []))
        },
        pcb_PrimitiveComponent: {
          getAll: vi.fn(async () =>
            activeDoc === "pcb" ? [{ primitiveId: "p1", designator: "R1", footprint: { name: "0603" }, layer: 1 }] : []
          )
        },
        pcb_Net: {
          getAllNetsName: vi.fn(async () => (activeDoc === "pcb" ? ["GND", "VCC"] : []))
        }
      };

      const fromSch = await compareSchematicPcb(() => scopedApi);
      expect(fromSch.syncStatus).toBe("names_in_sync");
      expect(fromSch.syncScore).toBe(100);
      expect(fromSch.summary.matchedComponentCount).toBe(1);
      expect(fromSch.summary.matchedNetCount).toBe(2);
      expect(activeDoc).toBe("schematic");

      activeDoc = "pcb";
      const fromPcb = await compareSchematicPcb(() => scopedApi);
      expect(fromPcb.syncStatus).toBe("names_in_sync");
      expect(fromPcb.syncScore).toBe(100);
      expect(fromPcb.summary.matchedComponentCount).toBe(1);
      expect(fromPcb.summary.matchedNetCount).toBe(2);
      expect(activeDoc).toBe("pcb");
    });

    describe("the net of every pin", () => {
      const NETS: Record<string, Record<string, string>> = { R1: { 1: "VCC", 2: "SIG" }, K1: { 1: "SIG", 2: "GND" } };

      /** A project whose sheet with K1 is closed. The editor gives each side only while its tab is in front. */
      function project(pads: Record<string, Record<string, string>>, start: "sch-1" | "pcb-1" = "pcb-1") {
        let active: string = start;
        const onPcb = (): boolean => active.startsWith("pcb");
        const nets = ["VCC", "SIG", "GND"];
        const eda: EasyEdaApi = {
          dmt_SelectControl: {
            getCurrentDocumentInfo: async () => ({ uuid: active, documentType: onPcb() ? 3 : 1, tabId: `t-${active}` })
          },
          dmt_Board: {
            getCurrentBoardInfo: async () => ({
              pcb: { uuid: "pcb-1" },
              schematic: { uuid: "s0", page: [{ uuid: "sch-1" }] }
            })
          },
          dmt_Pcb: { getAllPcbsInfo: async () => [{ uuid: "pcb-other" }, { uuid: "pcb-1" }] },
          dmt_Schematic: {
            getAllSchematicsInfo: async () => [{ uuid: "s0", page: [{ uuid: "sch-other" }, { uuid: "sch-1" }] }],
            getAllSchematicPagesInfo: async () => [
              { uuid: "sch-1", name: "Main" },
              { uuid: "sch-2", name: "Relays" }
            ]
          },
          // As in the editor, only pages and boards open. A schematic id does nothing.
          dmt_EditorControl: { openDocument: async (id: string) => (/^(sch|pcb)-/.test(id) && (active = id), true) },
          sch_PrimitiveComponent: { getAll: async () => [{ primitiveId: "s1", designator: "R1" }] },
          sch_Net: { getAllNetsName: async () => (onPcb() ? [] : ["VCC", "SIG"]) },
          sch_Netlist: {
            getNetlist: async () =>
              onPcb()
                ? ""
                : JSON.stringify({
                    components: Object.fromEntries(
                      Object.entries(NETS).map(([designator, pins]) => [
                        designator,
                        {
                          props: { Designator: designator },
                          pinInfoMap: Object.fromEntries(
                            Object.entries(pins).map(([number, net]) => [number, { number, net }])
                          )
                        }
                      ])
                    )
                  })
          },
          pcb_PrimitiveComponent: {
            getAll: async () =>
              onPcb()
                ? Object.entries(pads).map(([designator, nets]) => ({
                    primitiveId: designator,
                    designator,
                    pads: Object.entries(nets).map(([padNumber, net]) => ({ padNumber, net }))
                  }))
                : []
          },
          pcb_Net: { getAllNetsName: async () => (onPcb() ? nets : []) }
        };
        return { eda, active: () => active };
      }

      it.each(["sch-1", "pcb-1"] as const)(
        "is in sync from %s, with a closed sheet and the same board",
        async (start) => {
          const { eda, active } = project(NETS, start);
          const report = await compareSchematicPcb(() => eda);
          expect(report.syncStatus).toBe("in_sync");
          expect(report.pins).toEqual({ compared: true, comparedPinCount: 4, mismatches: [], renamedNets: [] });
          expect(report.summary.untrackedComponentCount).toBe(0);
          expect(report.warnings?.join(" ")).not.toMatch(/Not compared/);
          expect(report.schematicTarget?.documentId).toBe("sch-1");
          expect(active()).toBe(start);
        }
      );

      it("counts pads that share a number as one pin", async () => {
        const { eda } = project(NETS);
        const getAll = eda.pcb_PrimitiveComponent.getAll;
        eda.pcb_PrimitiveComponent.getAll = async () =>
          (await getAll()).map((part: { pads: unknown[] }) => ({ ...part, pads: [...part.pads, part.pads[1]] }));
        expect((await compareSchematicPcb(() => eda)).syncStatus).toBe("in_sync");
      });

      it("compares nothing from the start page instead of calling two empty sides equal", async () => {
        const eda: EasyEdaApi = { dmt_SelectControl: { getCurrentDocumentInfo: async () => undefined } };
        await expect(compareSchematicPcb(() => eda)).rejects.toThrow(/Nothing was compared/);
      });

      it("diverges when a pin is on another net and all names still match", async () => {
        const { eda } = project({ ...NETS, K1: { 1: "GND", 2: "SIG" } });
        const report = await compareSchematicPcb(() => eda);
        expect(report.summary).toMatchObject({ extraPcbNetCount: 0, mismatchedPinCount: 2, totalDiscrepancies: 2 });
        expect(report.syncStatus).toBe("diverged");
        expect(report.syncScore).toBeLessThan(100);
        expect(report.recommendations.join(" ")).toMatch(/Correct 2 pins/);
      });

      it("names in the import preview what the import removes, and refuses it without a preview", async () => {
        const { eda } = project({ ...NETS, TP1: { 1: "GND" } });
        eda.pcb_Document = { importChanges: vi.fn(async () => true) };
        const prepared = await prepareSchematicPcbSyncMutation(() => eda, { action: "syncToPcb" });
        expect((prepared.preview as { impact: string }).impact).toMatch(/exist only on the PCB.*TP1/);
        const actions = createActionHandlers(() => eda, {} as any, extensionMutations);
        await expect(actions.confirmedAction({ action: "importChanges" })).rejects.toThrow(/TP1/);
        expect(eda.pcb_Document.importChanges).not.toHaveBeenCalled();
      });

      it("imports directly when nothing would be lost", async () => {
        const { eda } = project(NETS);
        eda.pcb_Document = { importChanges: vi.fn(async () => true) };
        const actions = createActionHandlers(() => eda, {} as any, extensionMutations);
        await actions.confirmedAction({ action: "importChanges", params: { uuid: "s0" } });
        expect(eda.pcb_Document.importChanges).toHaveBeenCalledWith("s0", true);
      });

      it("refuses the import when a part that the preview did not name would be removed", async () => {
        const pads: Record<string, Record<string, string>> = { ...NETS };
        const { eda } = project(pads);
        eda.pcb_Document = { importChanges: vi.fn(async () => true) };
        const { mutationId, confirmation } = await prepareSchematicPcbSyncMutation(() => eda, { action: "syncToPcb" });
        pads.TP2 = { 1: "GND" };
        const actions = createActionHandlers(() => eda, {} as any, extensionMutations);
        const run = actions.confirmedAction({ action: "mutation", params: { mutationId }, confirmation });
        await expect(run).rejects.toThrow(/TP2/);
        expect(eda.pcb_Document.importChanges).not.toHaveBeenCalled();
      });

      it("does not call an empty PCB in sync when its schematic could not be read", async () => {
        const { eda } = project({});
        eda.dmt_EditorControl.openDocument = async () => false;
        eda.sch_PrimitiveComponent.getAll = async () => [];
        expect((await compareSchematicPcb(() => eda)).syncStatus).toBe("no_schematic");
      });
    });

    it("reports no_pcb when no PCB components or nets exist", async () => {
      const mockApi: EasyEdaApi = {
        dmt_SelectControl: {
          getCurrentDocumentInfo: vi.fn(async () => ({
            documentType: "schematic",
            uuid: "doc-sch-1",
            title: "Main.json"
          }))
        },
        sch_PrimitiveComponent: {
          getAll: vi.fn(async (): Promise<any[]> => [
            { primitiveId: "sch-r1", designator: "R1", value: "10k", footprint: "0603" }
          ])
        },
        sch_Net: {
          getAllNetsName: vi.fn(async () => ["GND"])
        },
        pcb_PrimitiveComponent: {
          getAll: vi.fn(async () => [])
        },
        pcb_Net: {
          getAllNetsName: vi.fn(async () => [])
        }
      };

      const report = await compareSchematicPcb(() => mockApi);
      expect(report.syncStatus).toBe("no_pcb");
      expect(report.syncScore).toBe(0);
      expect(report.recommendations[0]).toContain("createPcbFromSchematic");
    });

    it("reads SDK state getters, ignores 0-pin empty responses, skips non-part symbols, and falls back to Protel2 netlist (#63)", async () => {
      const protel2 = ["[", "R1", "0603", "10k", "]", "(", "GND", "R1-1", ")", "(", "VCC", "R1-2", ")"].join("\n");

      const mockApi: EasyEdaApi = {
        dmt_SelectControl: {
          getCurrentDocumentInfo: vi.fn(async () => ({
            documentType: 3,
            uuid: "doc-pcb-1",
            name: "Board.epcb"
          }))
        },
        sch_PrimitiveComponent: {
          getAll: vi.fn(async (): Promise<any[]> => [
            {
              getState_PrimitiveId: () => "sch-r1",
              getState_Designator: () => "R1",
              getState_ComponentType: () => "part",
              getState_Footprint: () => "R_0603",
              getState_Value: () => "10k"
            },
            {
              getState_PrimitiveId: () => "sch-np1",
              getState_Designator: () => "GND",
              getState_ComponentType: () => "netport"
            }
          ]),
          getAllPinsByPrimitiveId: vi.fn(async () => []) // empty cross-tab response
        },
        sch_Net: {
          getAllNetsName: vi.fn(async () => [])
        },
        sch_ManufactureData: {
          getNetlistFile: vi.fn(async () => ({
            text: async () => protel2
          }))
        },
        pcb_PrimitiveComponent: {
          getAll: vi.fn(async () => [
            {
              getState_PrimitiveId: () => "pcb-r1",
              getState_Designator: () => "R1",
              getState_Footprint: () => "0603",
              getState_Layer: () => 1,
              getState_X: () => 100,
              getState_Y: () => 200
            }
          ])
        },
        pcb_PrimitivePad: {
          getAll: vi.fn(async () => [
            { getState_ParentComponentPrimitiveId: () => "pcb-r1", getState_PadNumber: () => "1" },
            { getState_ParentComponentPrimitiveId: () => "pcb-r1", getState_PadNumber: () => "2" }
          ])
        },
        pcb_Net: {
          getAllNetsName: vi.fn(async () => ["GND", "VCC"])
        }
      };

      const report = await compareSchematicPcb(() => mockApi);
      expect(report.syncStatus).toBe("names_in_sync");
      expect(report.syncScore).toBe(100);
      expect(report.components).toHaveLength(1);
      expect(report.components[0].status).toBe("matched");
      expect(report.components[0].schematic?.pinCount).toBe(2);
      expect(report.components[0].pcb?.padCount).toBe(2);
      expect(report.summary.matchedNetCount).toBe(2);
      expect(report.summary.extraPcbNetCount).toBe(0);
    });

    it("avoids false pin_pad_count_mismatch (pinCount: 0) and false pcb_only nets when schematic nets are unreadable from a PCB tab (#63)", async () => {
      const mockApi: EasyEdaApi = {
        dmt_SelectControl: {
          getCurrentDocumentInfo: vi.fn(async () => ({
            documentType: 3,
            uuid: "doc-pcb-1",
            name: "Board.epcb"
          }))
        },
        sch_PrimitiveComponent: {
          getAll: vi.fn(async (): Promise<any[]> => [
            {
              getState_PrimitiveId: () => "sch-r1",
              getState_Designator: () => "R1",
              getState_Footprint: () => "0603"
            }
          ]),
          getAllPinsByPrimitiveId: vi.fn(async () => [])
        },
        sch_Net: {
          getAllNetsName: vi.fn(async () => [])
        },
        pcb_PrimitiveComponent: {
          getAll: vi.fn(async () => [
            {
              getState_PrimitiveId: () => "pcb-r1",
              getState_Designator: () => "R1",
              getState_Footprint: () => "0603",
              pads: [{ padNumber: "1" }, { padNumber: "2" }]
            }
          ])
        },
        pcb_Net: {
          getAllNetsName: vi.fn(async () => ["GND", "VCC"])
        }
      };

      const report = await compareSchematicPcb(() => mockApi);
      expect(report.components[0].status).toBe("matched");
      expect(report.components[0].schematic?.pinCount).toBeUndefined();
      expect(report.summary.mismatchedComponentCount).toBe(0);
      expect(report.summary.extraPcbNetCount).toBe(0);
      expect(report.warnings?.[0]).toContain("Schematic net names could not be queried");
    });

    it("reports no_schematic on PCB tab when schematic components are unreadable, and derives nets from pins & sch_Netlist (#63)", async () => {
      // 1. no_schematic when active tab is PCB and no schematic components returned
      const pcbOnlyApi: EasyEdaApi = {
        dmt_SelectControl: {
          getCurrentDocumentInfo: vi.fn(async () => ({ documentType: 3, uuid: "doc-pcb-1" }))
        },
        sch_PrimitiveComponent: {
          getAll: vi.fn(async (): Promise<any[]> => [])
        },
        pcb_PrimitiveComponent: {
          getAll: vi.fn(async () => [{ getState_PrimitiveId: () => "p1", getState_Designator: () => "U1" }])
        },
        pcb_Net: {
          getAllNetsName: vi.fn(async () => ["GND"])
        }
      };

      const noSchReport = await compareSchematicPcb(() => pcbOnlyApi);
      expect(noSchReport.syncStatus).toBe("no_schematic");
      expect(noSchReport.syncScore).toBe(0);
      expect(noSchReport.recommendations[0]).toContain("Switch to a schematic tab");

      // 2. pinDerivedSchNets + pad count by designator
      const pinDerivedApi: EasyEdaApi = {
        dmt_SelectControl: {
          getCurrentDocumentInfo: vi.fn(async () => ({ documentType: 3, uuid: "doc-pcb-1" }))
        },
        sch_PrimitiveComponent: {
          getAll: vi.fn(async (): Promise<any[]> => [
            {
              getState_PrimitiveId: () => "s1",
              getState_Designator: () => "R1",
              getState_Pins: () => [{ getState_Net: () => "GND" }, { getState_Net: () => "VIN" }]
            }
          ])
        },
        sch_Net: {
          getAllNetsName: vi.fn(async () => [])
        },
        pcb_PrimitiveComponent: {
          getAll: vi.fn(async () => [{ getState_PrimitiveId: () => "p1", getState_Designator: () => "R1" }])
        },
        pcb_PrimitivePad: {
          getAll: vi.fn(async () => [
            { getState_ComponentDesignator: () => "R1", getState_PadNumber: () => "1" },
            { getState_ComponentDesignator: () => "R1", getState_PadNumber: () => "2" }
          ])
        },
        pcb_Net: {
          getAllNetsName: vi.fn(async () => ["GND", "VIN"])
        }
      };

      const pinReport = await compareSchematicPcb(() => pinDerivedApi);
      expect(pinReport.syncStatus).toBe("names_in_sync");
      expect(pinReport.summary.matchedNetCount).toBe(2);
      expect(pinReport.components[0].pcb?.padCount).toBe(2);
    });
  });

  describe("prepareSchematicPcbSyncMutation & confirmed execution", () => {
    it("prepares and executes syncToPcb mutation", async () => {
      let importedChanges = false;
      const mockApi: EasyEdaApi = {
        dmt_SelectControl: {
          getCurrentDocumentInfo: vi.fn(async () => ({
            documentType: "schematic",
            uuid: "doc-sch-1",
            title: "Main.json"
          }))
        },
        sch_PrimitiveComponent: {
          getAll: vi.fn(async (): Promise<any[]> => [
            { primitiveId: "sch-r1", designator: "R1", value: "10k", footprint: "0603" }
          ])
        },
        sch_Net: {
          getAllNetsName: vi.fn(async () => ["GND", "VCC"])
        },
        pcb_PrimitiveComponent: {
          getAll: vi.fn(async () =>
            importedChanges ? [{ primitiveId: "pcb-r1", designator: "R1", footprint: "0603" }] : []
          )
        },
        pcb_Net: {
          getAllNetsName: vi.fn(async () => (importedChanges ? ["GND", "VCC"] : []))
        },
        pcb_Document: {
          importChanges: vi.fn(async () => {
            importedChanges = true;
            return { success: true };
          })
        }
      };

      const prep = await prepareSchematicPcbSyncMutation(() => mockApi, {
        action: "syncToPcb"
      });

      expect(typeof prep.mutationId).toBe("string");
      expect(prep.confirmation).toContain("CONFIRM sync:syncToPcb");
      expect((prep.preview as any).impact).toContain("Synchronizes schematic to PCB");

      const actionHandlers = createActionHandlers(() => mockApi, {} as any, extensionMutations);
      const res = (await actionHandlers.confirmedAction({
        action: "mutation",
        params: { mutationId: prep.mutationId },
        confirmation: prep.confirmation
      })) as any;

      expect(res.status).toBe("applied");
      expect(res.after.action).toBe("syncToPcb");
      expect(res.after.verified).toBe(true);
      expect(mockApi.pcb_Document.importChanges).toHaveBeenCalled();
    });

    it("prepares and executes createPcbFromSchematic mutation", async () => {
      let boardCreated = false;
      const mockApi: EasyEdaApi = {
        dmt_SelectControl: {
          getCurrentDocumentInfo: vi.fn(async () => ({
            documentType: "schematic",
            uuid: "doc-sch-1",
            title: "Main.json"
          }))
        },
        sch_PrimitiveComponent: {
          getAll: vi.fn(async (): Promise<any[]> => [
            { primitiveId: "sch-u1", designator: "U1", value: "STM32", footprint: "LQFP-48" }
          ])
        },
        sch_Net: {
          getAllNetsName: vi.fn(async () => ["GND", "3V3"])
        },
        pcb_PrimitiveComponent: {
          getAll: vi.fn(async () =>
            boardCreated ? [{ primitiveId: "pcb-u1", designator: "U1", footprint: "LQFP-48" }] : []
          )
        },
        pcb_Net: {
          getAllNetsName: vi.fn(async () => (boardCreated ? ["GND", "3V3"] : []))
        },
        pcb_Document: {
          create: vi.fn(async (params) => {
            boardCreated = true;
            return { uuid: "new-board-uuid", ...params };
          })
        }
      };

      const prep = await prepareSchematicPcbSyncMutation(() => mockApi, {
        action: "createPcbFromSchematic",
        boardName: "SensorNode_PCB",
        layerCount: 4,
        width: 120,
        height: 80
      });

      expect(typeof prep.mutationId).toBe("string");
      expect(prep.confirmation).toContain("CONFIRM sync:createPcbFromSchematic");
      expect((prep.preview as any).impact).toContain("SensorNode_PCB");
      expect((prep.preview as any).impact).toContain("4 copper layers");

      const actionHandlers = createActionHandlers(() => mockApi, {} as any, extensionMutations);
      const res = (await actionHandlers.confirmedAction({
        action: "mutation",
        params: { mutationId: prep.mutationId },
        confirmation: prep.confirmation
      })) as any;

      expect(res.status).toBe("applied");
      expect(res.after.action).toBe("createPcbFromSchematic");
      expect(res.after.boardName).toBe("SensorNode_PCB");
      expect(res.after.layerCount).toBe(4);
      expect(res.after.verified).toBe(true);
      expect(mockApi.pcb_Document.create).toHaveBeenCalledWith({
        name: "SensorNode_PCB",
        layerCount: 4,
        width: 120,
        height: 80
      });
    });

    it("prepares and executes syncToSchematic back-annotation mutation", async () => {
      let backAnnotated = false;
      const mockApi: EasyEdaApi = {
        dmt_SelectControl: {
          getCurrentDocumentInfo: vi.fn(async () => ({
            documentType: "pcb",
            uuid: "doc-pcb-1",
            title: "Board.pcb"
          }))
        },
        sch_PrimitiveComponent: {
          getAll: vi.fn(async (): Promise<any[]> => [{ primitiveId: "sch-r1", designator: "R1" }])
        },
        sch_Net: {
          getAllNetsName: vi.fn(async () => ["GND"])
        },
        pcb_PrimitiveComponent: {
          getAll: vi.fn(async () => [{ primitiveId: "pcb-r1", designator: "R1" }])
        },
        pcb_Net: {
          getAllNetsName: vi.fn(async () => ["GND"])
        },
        pcb_Document: {
          updateSchematic: vi.fn(async () => {
            backAnnotated = true;
            return { success: true };
          })
        }
      };

      const prep = await prepareSchematicPcbSyncMutation(() => mockApi, {
        action: "syncToSchematic"
      });

      expect(typeof prep.mutationId).toBe("string");
      expect(prep.confirmation).toContain("CONFIRM sync:syncToSchematic");

      const actionHandlers = createActionHandlers(() => mockApi, {} as any, extensionMutations);
      const res = (await actionHandlers.confirmedAction({
        action: "mutation",
        params: { mutationId: prep.mutationId },
        confirmation: prep.confirmation
      })) as any;

      expect(res.status).toBe("applied");
      expect(res.after.action).toBe("syncToSchematic");
      expect(mockApi.pcb_Document.updateSchematic).toHaveBeenCalled();
      expect(backAnnotated).toBe(true);
    });
  });

  it("opens the schematic to read nets when the PCB tab shows components but no nets", async () => {
    let active = "pcb-1";
    const part = [{ primitiveId: "x1", designator: "R1", footprint: "0603" }];
    const api: EasyEdaApi = {
      dmt_SelectControl: {
        getCurrentDocumentInfo: async () => ({ uuid: active, documentType: active === "pcb-1" ? 3 : 1 })
      },
      dmt_Schematic: { getAllSchematicsInfo: async () => [{ uuid: "sch-1", name: "Main" }] },
      dmt_EditorControl: {
        openDocument: async (id: string) => {
          active = id;
          return true;
        }
      },
      sch_PrimitiveComponent: { getAll: async () => part },
      sch_Net: { getAllNetsName: async () => (active === "sch-1" ? ["GND"] : []) },
      pcb_PrimitiveComponent: { getAll: async () => part },
      pcb_Net: { getAllNetsName: async () => ["GND", "EXTRA"] }
    };
    const report = await compareSchematicPcb(() => api);
    expect(report.summary).toMatchObject({ matchedNetCount: 1, extraPcbNetCount: 1 });
    expect(active).toBe("pcb-1");
  });
});
