import { describe, expect, it, vi } from "vitest";
import { createExportHandlers, pickManufactureApi, saveApiFile } from "./exportHandlers.js";

describe("exportHandlers", () => {
  it("places a relative folder in the EasyEDA documents folder and keeps an absolute one", async () => {
    const written: string[] = [];
    const sys_FileSystem = {
      saveFile: vi.fn(),
      getEdaPath: async () => "C:\\Users\\me\\EasyEDA-Pro",
      createDirectoryInFileSystem: vi.fn(async () => true),
      saveFileToFileSystem: async (uri: string, _file: File, name: string) => written.push(uri + name) > 0
    };
    const save = (folder: string) =>
      saveApiFile(() => ({ sys_FileSystem }) as any, new File(["x"], "b.csv"), "b.csv", true, folder);
    await save("exports/rev1");
    expect(sys_FileSystem.createDirectoryInFileSystem).toHaveBeenCalledWith("C:/Users/me/EasyEDA-Pro/exports/rev1");
    await save("/tmp/out");
    await save("D:\\out\\");
    expect(written).toEqual(["C:/Users/me/EasyEDA-Pro/exports/rev1/b.csv", "/tmp/out/b.csv", "D:\\out\\b.csv"]);
    await expect(save("../out")).rejects.toThrow(/not valid/);
  });

  describe("pickManufactureApi", () => {
    it("selects sch_ManufactureData automatically when active document is a schematic", async () => {
      const schMfg = { getBomFile: vi.fn() };
      const pcbMfg = { getBomFile: vi.fn() };
      const api = () => ({
        dmt_SelectControl: {
          getCurrentDocumentInfo: vi.fn(async () => ({ documentType: 1, title: "Main.esch" }))
        },
        sch_ManufactureData: schMfg,
        pcb_ManufactureData: pcbMfg
      });

      const picked = await pickManufactureApi(api as any, undefined, "getBomFile");
      expect(picked).toBe(schMfg);
    });

    it("selects pcb_ManufactureData automatically when active document is a PCB", async () => {
      const schMfg = { getBomFile: vi.fn() };
      const pcbMfg = { getBomFile: vi.fn() };
      const api = () => ({
        dmt_SelectControl: {
          getCurrentDocumentInfo: vi.fn(async () => ({ documentType: 3, title: "Main.epcb" }))
        },
        sch_ManufactureData: schMfg,
        pcb_ManufactureData: pcbMfg
      });

      const picked = await pickManufactureApi(api as any, undefined, "getBomFile");
      expect(picked).toBe(pcbMfg);
    });

    it("respects explicit scope override regardless of active document", async () => {
      const schMfg = { getBomFile: vi.fn() };
      const pcbMfg = { getBomFile: vi.fn() };
      const api = () => ({
        dmt_SelectControl: {
          getCurrentDocumentInfo: vi.fn(async () => ({ documentType: 1, title: "Main.esch" }))
        },
        sch_ManufactureData: schMfg,
        pcb_ManufactureData: pcbMfg
      });

      const picked = await pickManufactureApi(api as any, "pcb", "getBomFile");
      expect(picked).toBe(pcbMfg);
    });
  });

  describe("exportPdf", () => {
    it("prefers sch_ManufactureData.getPdfFile before getExportDocumentFile on schematics", async () => {
      const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34]);
      const getPdfFile = vi.fn(async () => pdfBytes);
      const getExportDocumentFile = vi.fn(async () => pdfBytes);
      const saveFile = vi.fn(async () => ({ ok: true }));

      const handlers = createExportHandlers(
        () =>
          ({
            dmt_SelectControl: {
              getCurrentDocumentInfo: vi.fn(async () => ({ documentType: 1, title: "Main.esch" }))
            },
            sch_ManufactureData: { getPdfFile, getExportDocumentFile },
            pcb_ManufactureData: { getPdfFile: vi.fn() },
            sys_FileSystem: { saveFile }
          }) as any
      );

      const res = (await handlers.exportPdf({ fileName: "sheet-out" })) as Record<string, unknown>;
      expect(res.saved).toBe("unconfirmed");
      expect(res.fileName).toBe("sheet-out.pdf");
      expect(getPdfFile).toHaveBeenCalledWith("sheet-out");
      expect(getExportDocumentFile).not.toHaveBeenCalled();
    });

    it("throws capability_unavailable when schematic PDF APIs are absent", async () => {
      const handlers = createExportHandlers(
        () =>
          ({
            dmt_SelectControl: {
              getCurrentDocumentInfo: vi.fn(async () => ({ documentType: 1, title: "Main.esch" }))
            },
            sch_ManufactureData: {},
            pcb_ManufactureData: { getPdfFile: vi.fn() },
            sys_FileSystem: { saveFile: vi.fn() }
          }) as any
      );

      await expect(handlers.exportPdf({ scope: "schematic", fileName: "sheet-out" })).rejects.toThrow(
        /Schematic PDF export/i
      );
    });
  });

  describe("searchLibrary", () => {
    it("unwraps footprint/package object metadata to a clean string name", async () => {
      const handlers = createExportHandlers(
        () =>
          ({
            lib_Device: {
              search: vi.fn(async () => [
                {
                  uuid: "dev-1",
                  name: "R_10k",
                  footprint: { libraryUuid: "lib-1", uuid: "fp-1", name: "R0402" }
                }
              ])
            }
          }) as any
      );

      const res = (await handlers.searchLibrary({ query: "10k" })) as any;
      expect(res.count).toBe(1);
      expect(res.results[0].package).toBe("R0402");
    });
  });

  describe("PCB PDF and Gerber options", () => {
    const setup = () => {
      const getPdfFile = vi.fn(async (..._args: unknown[]) => new Uint8Array([1]));
      const getGerberFile = vi.fn(async (..._args: unknown[]) => new Uint8Array([1]));
      const handlers = createExportHandlers(
        () =>
          ({
            dmt_SelectControl: { getCurrentDocumentInfo: async () => ({ documentType: 3 }) },
            pcb_ManufactureData: { getPdfFile, getGerberFile },
            sys_FileSystem: { saveFile: vi.fn() }
          }) as any
      );
      return { handlers, getPdfFile, getGerberFile };
    };

    it("passes the PDF output, pages and outline options", async () => {
      const { handlers, getPdfFile } = setup();
      const res = (await handlers.exportPdf({
        fileName: "b",
        scope: "pcb",
        pcbOutput: "zip_per_drawing",
        pcbPages: ["bom"]
      })) as any;
      expect(getPdfFile).toHaveBeenCalledWith(
        "b",
        "merged",
        { displayAttributesAsMenu: false, showOutlineOnly: false },
        undefined,
        expect.arrayContaining([
          { checked: true, name: "BOM" },
          { checked: false, name: "顶面自动位号图" }
        ])
      );
      expect(res.fileName).toBe("b.zip");
      await handlers.exportPdf({ fileName: "b", scope: "pcb" });
      expect(getPdfFile).toHaveBeenLastCalledWith("b");
    });

    it("passes the Gerber layers", async () => {
      const { handlers, getGerberFile } = setup();
      await handlers.exportGerber({ fileName: "g", layers: [1, 11] });
      expect(getGerberFile.mock.calls[0][5]).toEqual([
        { layerId: 1, isMirror: false },
        { layerId: 11, isMirror: false }
      ]);
    });
  });
});
