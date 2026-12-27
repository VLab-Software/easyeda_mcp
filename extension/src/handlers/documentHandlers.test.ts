import { extensionMutations } from "../mutation/mutationManager.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  collectTabsFromTree,
  convertBlobToDataUrl,
  createDocumentHandlers,
  downscaleCapture,
  extractProjectDocuments,
  withOnlyLayers
} from "./documentHandlers.js";

describe("downscaleCapture", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("shrinks a large capture to JPEG and keeps the original without canvas support", async () => {
    const png = new Blob(["x"], { type: "image/png" });
    vi.stubGlobal("createImageBitmap", undefined);
    expect(await downscaleCapture(png, 1800, 0.85)).toEqual({ blob: png, mimeType: "image/png" });

    const jpeg = new Blob(["y"], { type: "image/jpeg" });
    vi.stubGlobal("createImageBitmap", async () => ({ width: 3600, height: 1200 }));
    vi.stubGlobal(
      "OffscreenCanvas",
      class {
        getContext = () => ({ fillRect() {}, drawImage() {} });
        convertToBlob = async () => jpeg;
      }
    );
    expect(await downscaleCapture(png, 1800, 0.85)).toEqual({
      blob: jpeg,
      mimeType: "image/jpeg",
      size: { width: 1800, height: 600, originalWidth: 3600, originalHeight: 1200 }
    });
  });
});

describe("withOnlyLayers", () => {
  function layersApi() {
    const status = new Map([
      [1, 1],
      [2, 1],
      [3, 2],
      [11, 1],
      [15, 0]
    ]);
    const eda = {
      pcb_Layer: {
        getAllLayers: async () => [...status].map(([id, layerStatus]) => ({ id, layerStatus })),
        setLayerVisible: async (layers: number[]) => {
          for (const [id, value] of status) if (value) status.set(id, layers.includes(id) ? 1 : 2);
          return true;
        }
      }
    };
    const visible = (): number[] => [...status].filter(([, value]) => value === 1).map(([id]) => id);
    return { eda, visible };
  }

  it("shows the chosen layers for the capture and the earlier ones afterwards, also when it fails", async () => {
    const { eda, visible } = layersApi();
    expect(await withOnlyLayers(eda, [2, 11], async () => visible(), 0)).toEqual({
      result: [2, 11],
      layersRestored: true
    });
    const failing = withOnlyLayers(eda, [2], () => Promise.reject(new Error("no image")), 0);
    await expect(failing).rejects.toThrow("no image");
    expect(visible()).toEqual([1, 2, 11]);
  });

  it("refuses layers that the board does not use and documents without layers", async () => {
    await expect(withOnlyLayers(layersApi().eda, [1, 15, 99], async () => 1, 0)).rejects.toThrow(/15, 99/);
    await expect(withOnlyLayers({}, [1], async () => 1, 0)).rejects.toThrow(/only be chosen on a PCB/);
  });
});

describe("Extension Document Handlers", () => {
  describe("collectTabsFromTree", () => {
    it("extracts tabs from nested split screen tree", () => {
      const tree = {
        id: "root-split",
        tabs: [{ tabId: "tab-1", documentUuid: "doc-1", title: "Main.PcbDoc", documentType: 3 }],
        children: [
          {
            id: "child-split",
            tabs: [{ id: "tab-2", uuid: "doc-2", name: "Power.SchDoc", documentType: 1 }]
          }
        ]
      };

      const tabs = collectTabsFromTree(tree);
      expect(tabs).toHaveLength(2);
      expect(tabs[0]).toEqual({
        tabId: "tab-1",
        documentUuid: "doc-1",
        title: "Main.PcbDoc",
        documentType: 3,
        splitScreenId: "root-split"
      });
      expect(tabs[1]).toEqual({
        tabId: "tab-2",
        documentUuid: "doc-2",
        title: "Power.SchDoc",
        documentType: 1,
        splitScreenId: "child-split"
      });
    });

    it("returns empty array for invalid tree", () => {
      expect(collectTabsFromTree(null)).toEqual([]);
      expect(collectTabsFromTree(undefined)).toEqual([]);
    });
  });

  describe("extractProjectDocuments", () => {
    it("recursively collects project documents", () => {
      const data = [
        {
          uuid: "sch-1",
          name: "Sheet1.SchDoc",
          documentType: 1,
          children: [{ uuid: "sch-2", name: "Sheet2.SchDoc", documentType: 1 }]
        },
        {
          uuid: "pcb-1",
          name: "Board.PcbDoc",
          documentType: 3
        }
      ];

      const docs = extractProjectDocuments(data);
      expect(docs.map((d) => d.uuid)).toEqual(["sch-1", "sch-2", "pcb-1"]);
    });
  });

  describe("convertBlobToDataUrl", () => {
    it("handles data url strings directly", async () => {
      const res = await convertBlobToDataUrl("data:image/png;base64,QUJD");
      expect(res.dataUrl).toBe("data:image/png;base64,QUJD");
      expect(res.base64).toBe("QUJD");
    });

    it("handles raw base64 strings", async () => {
      const res = await convertBlobToDataUrl("QUJD");
      expect(res.dataUrl).toBe("data:image/png;base64,QUJD");
      expect(res.base64).toBe("QUJD");
    });

    it("handles object with arrayBuffer", async () => {
      const bytes = new Uint8Array([65, 66, 67]); // "ABC"
      const blobLike = {
        type: "image/png",
        arrayBuffer: async () => bytes.buffer
      };
      const res = await convertBlobToDataUrl(blobLike);
      expect(res.base64).toBe("QUJD");
      expect(res.dataUrl).toBe("data:image/png;base64,QUJD");
    });
  });

  describe("createDocumentHandlers", () => {
    it("lists project documents and correlates open tabs and active document", async () => {
      const api = () => ({
        dmt_SelectControl: {
          getCurrentDocumentInfo: vi.fn(async () => ({
            uuid: "doc-pcb",
            name: "Main.PcbDoc",
            documentType: 3,
            tabId: "tab-1",
            parentProjectUuid: "proj-1",
            projectName: "TestProject"
          }))
        },
        dmt_Project: {
          getCurrentProjectInfo: vi.fn(async () => ({
            uuid: "proj-1",
            name: "TestProject",
            data: [
              { uuid: "doc-pcb", name: "Main.PcbDoc", documentType: 3 },
              { uuid: "doc-sch", name: "Power.SchDoc", documentType: 1 }
            ]
          }))
        },
        dmt_EditorControl: {
          getSplitScreenTree: vi.fn(async () => ({
            id: "screen-1",
            tabs: [{ tabId: "tab-1", documentUuid: "doc-pcb", title: "Main.PcbDoc", documentType: 3 }]
          })),
          openDocument: vi.fn(),
          activateDocument: vi.fn(),
          getCurrentRenderedAreaImage: vi.fn()
        }
      });

      const handlers = createDocumentHandlers(api);
      const result = (await handlers.listDocuments({})) as any;

      expect(result.total).toBe(2);
      expect(result.openCount).toBe(1);
      expect(result.activeDocument.documentId).toBe("doc-pcb");
      expect(result.capabilities).toEqual({
        canOpenDocument: true,
        canActivateDocument: true,
        canRenderView: true
      });

      const pcb = result.documents.find((d: any) => d.documentId === "doc-pcb");
      const sch = result.documents.find((d: any) => d.documentId === "doc-sch");
      expect(pcb).toMatchObject({ isOpen: true, isActive: true, tabId: "tab-1" });
      expect(sch).toMatchObject({ isOpen: false, isActive: false });
    });

    it("activates an existing tab when opening an already open document", async () => {
      let activeDoc: any = {
        uuid: "doc-pcb",
        name: "Main.PcbDoc",
        documentType: 3,
        tabId: "tab-1"
      };

      const activateDocumentMock = vi.fn(async (tabId: string) => {
        if (tabId === "tab-2") {
          activeDoc = {
            uuid: "doc-sch",
            name: "Power.SchDoc",
            documentType: 1,
            tabId: "tab-2"
          };
        }
      });

      const api = () => ({
        dmt_SelectControl: {
          getCurrentDocumentInfo: vi.fn(async () => activeDoc)
        },
        dmt_EditorControl: {
          getSplitScreenTree: vi.fn(async () => ({
            id: "screen-1",
            tabs: [
              { tabId: "tab-1", documentUuid: "doc-pcb", title: "Main.PcbDoc", documentType: 3 },
              { tabId: "tab-2", documentUuid: "doc-sch", title: "Power.SchDoc", documentType: 1 }
            ]
          })),
          activateDocument: activateDocumentMock
        }
      });

      const handlers = createDocumentHandlers(api);
      const result = (await handlers.openDocument({ documentId: "doc-sch" })) as any;

      expect(activateDocumentMock).toHaveBeenCalledWith("tab-2");
      expect(result.opened).toBe(true);
      expect(result.methodUsed).toBe("activateDocument");
      expect(result.focusChanged).toBe(true);
      expect(result.readbackConfirmed).toBe(true);
      expect(result.currentTarget.documentId).toBe("doc-sch");
    });

    it("opens a new document tab when not currently open", async () => {
      let activeDoc: any = {
        uuid: "doc-pcb",
        name: "Main.PcbDoc",
        documentType: 3,
        tabId: "tab-1"
      };

      const openDocumentMock = vi.fn(async (uuid: string) => {
        activeDoc = {
          uuid,
          name: "NewSheet.SchDoc",
          documentType: 1,
          tabId: "tab-new"
        };
      });

      const api = () => ({
        dmt_SelectControl: {
          getCurrentDocumentInfo: vi.fn(async () => activeDoc)
        },
        dmt_EditorControl: {
          getSplitScreenTree: vi.fn(async () => ({
            id: "screen-1",
            tabs: [{ tabId: "tab-1", documentUuid: "doc-pcb", title: "Main.PcbDoc", documentType: 3 }]
          })),
          openDocument: openDocumentMock
        }
      });

      const handlers = createDocumentHandlers(api);
      const result = (await handlers.openDocument({ documentId: "doc-new-sheet" })) as any;

      expect(openDocumentMock).toHaveBeenCalledWith("doc-new-sheet", undefined);
      expect(result.opened).toBe(true);
      expect(result.methodUsed).toBe("openDocument");
      expect(result.focusChanged).toBe(true);
      expect(result.readbackConfirmed).toBe(true);
    });

    it("opens the first sheet of a schematic, and does not claim success when nothing opened", async () => {
      let active: any = { uuid: "pcb-1", documentType: 3 };
      const openDocument = vi.fn(async (uuid: string) => {
        if (uuid === "sheet-1") active = { uuid, documentType: 1 };
      });
      const handlers = createDocumentHandlers(() => ({
        dmt_SelectControl: { getCurrentDocumentInfo: async () => active },
        dmt_Schematic: { getAllSchematicsInfo: async () => [{ uuid: "sch-1", page: [{ uuid: "sheet-1" }] }] },
        dmt_EditorControl: { getSplitScreenTree: async () => undefined, openDocument }
      }));
      expect(await handlers.openDocument({ documentId: "missing" })).toMatchObject({ opened: false });
      expect(await handlers.openDocument({ documentId: "sch-1" })).toMatchObject({
        opened: true,
        documentId: "sheet-1"
      });
    });

    it("throws capability_unavailable when editor control lacks open and activate methods", async () => {
      const api = () => ({
        dmt_SelectControl: {
          getCurrentDocumentInfo: vi.fn(async () => ({ uuid: "doc-1" }))
        },
        dmt_EditorControl: {}
      });

      const handlers = createDocumentHandlers(api);
      await expect(handlers.openDocument({ documentId: "doc-2" })).rejects.toThrow(/not available/);
    });

    it("renders document view when capability is supported", async () => {
      const bytes = new Uint8Array([1, 2, 3]);
      const api = () => ({
        dmt_SelectControl: {
          getCurrentDocumentInfo: vi.fn(async () => ({
            uuid: "doc-1",
            name: "Main.PcbDoc",
            documentType: 3,
            tabId: "tab-1"
          }))
        },
        dmt_EditorControl: {
          getCurrentRenderedAreaImage: vi.fn(async () => ({
            type: "image/png",
            arrayBuffer: async () => bytes.buffer
          }))
        }
      });

      const handlers = createDocumentHandlers(api);
      const result = (await handlers.renderDocumentView({})) as any;

      expect(result.target.documentId).toBe("doc-1");
      expect(result.tabId).toBe("tab-1");
      expect(result.viewport.type).toBe("visible_canvas_area");
      expect(result.viewport.limits).toHaveLength(3);
      expect(result.mimeType).toBe("image/png");
      expect(result.dataUrl).toBeUndefined();
    });

    it("enforces target validation on renderDocumentView and rejects on target mismatch", async () => {
      const api = () => ({
        dmt_SelectControl: {
          getCurrentDocumentInfo: vi.fn(async () => ({
            uuid: "doc-current",
            name: "Main.PcbDoc",
            documentType: 3
          }))
        },
        dmt_EditorControl: {
          getCurrentRenderedAreaImage: vi.fn()
        }
      });

      const handlers = createDocumentHandlers(api);
      await expect(
        handlers.renderDocumentView({
          target: { documentId: "expected-other-doc" }
        })
      ).rejects.toThrow(/Active document ID changed/);
    });

    it("throws capability_unavailable on renderDocumentView when getCurrentRenderedAreaImage is missing", async () => {
      const api = () => ({
        dmt_SelectControl: {
          getCurrentDocumentInfo: vi.fn(async () => ({
            uuid: "doc-1",
            name: "Main.PcbDoc",
            documentType: 3
          }))
        },
        dmt_EditorControl: {}
      });

      const handlers = createDocumentHandlers(api);
      await expect(handlers.renderDocumentView({})).rejects.toThrow(/not supported/);
    });

    it("lists closed schematic and PCB documents via dmt_Schematic and dmt_Pcb when projectInfo.data is absent", async () => {
      const api = () => ({
        dmt_SelectControl: {
          getCurrentDocumentInfo: vi.fn(async () => ({
            uuid: "sch-open-1",
            name: "Main.esch",
            documentType: 1,
            parentProjectUuid: "proj-1",
            tabId: "sch-open-1@proj-1"
          }))
        },
        dmt_Project: {
          getCurrentProjectInfo: vi.fn(async () => ({
            uuid: "proj-1",
            name: "BiME"
          }))
        },
        dmt_Schematic: {
          getAllSchematicsInfo: vi.fn(async () => [{ uuid: "sch-open-1", name: "Main.esch" }])
        },
        dmt_Pcb: {
          getAllPcbsInfo: vi.fn(async () => [{ uuid: "pcb-closed-1", name: "Board.epcb" }])
        },
        dmt_EditorControl: {
          getSplitScreenTree: vi.fn(async () => ({
            id: "root",
            tabs: [{ tabId: "sch-open-1@proj-1", documentUuid: "sch-open-1", documentType: 1 }]
          }))
        }
      });

      const handlers = createDocumentHandlers(api);
      const res = (await handlers.listDocuments({})) as any;

      expect(res.total).toBe(2);
      expect(res.openCount).toBe(1);
      const pcbDoc = res.documents.find((d: any) => d.documentId === "pcb-closed-1");
      expect(pcbDoc).toBeDefined();
      expect(pcbDoc.documentType).toBe("pcb");
      expect(pcbDoc.isOpen).toBe(false);
    });
  });

  it("refuses to change documents while a mutation is still writing", async () => {
    const target = { documentId: "d1", documentType: "schematic" } as any;
    const record = extensionMutations.prepare({
      domain: "schematic",
      action: "batchSchematic",
      target,
      operation: {},
      before: null,
      requestedAfter: null,
      scope: "test"
    });
    let finish = () => {};
    const running = extensionMutations.apply({
      mutationId: record.mutationId,
      confirmation: record.confirmation,
      currentTarget: target,
      currentBefore: null,
      execute: () => new Promise<void>((resolve) => (finish = resolve)),
      readback: async () => null
    });
    const activateDocument = vi.fn();
    const handlers = createDocumentHandlers(() => ({ dmt_EditorControl: { activateDocument } }) as any);
    await expect(handlers.openDocument({ documentId: "d2" })).rejects.toMatchObject({ code: "mutation_busy" });
    await expect(handlers.closeDocument({ tabId: "d1" })).rejects.toMatchObject({ code: "mutation_busy" });
    expect(activateDocument).not.toHaveBeenCalled();
    finish();
    await running;
  });
});
