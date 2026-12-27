import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  executeBoardOutlineMutation,
  getBoardOutlineSummary,
  prepareBoardOutlineMutation,
  resolveBoardOutlineLayer
} from "./pcbOutlineMutations.js";
import { extensionMutations } from "./mutationManager.js";
import { createActionHandlers } from "../handlers/actionHandlers.js";
import { DrcRules } from "../drcRules.js";

describe("PCB Board Outline Mutations & Inspection", () => {
  beforeEach(() => {
    extensionMutations.invalidateAll();
  });

  describe("resolveBoardOutlineLayer", () => {
    it("matches BoardOutline by name even when layer 10 (Bottom Assembly Layer) appears earlier (#64)", async () => {
      const eda = {
        pcb_Layer: {
          getAllLayers: vi.fn(async () => [
            { id: 1, name: "TopLayer", type: "signal" },
            { id: 10, name: "Bottom Assembly Layer", type: "assembly" },
            { id: 11, name: "Board Outline Layer", type: "boardoutline" }
          ])
        }
      };

      const layer = await resolveBoardOutlineLayer(eda);
      expect(layer).toEqual({ id: 11, name: "Board Outline Layer" });
    });

    it("falls back to official EasyEDA Pro layer 11 if layers are absent (#64)", async () => {
      const layer = await resolveBoardOutlineLayer({});
      expect(layer).toEqual({ id: 11, name: "BoardOutline" });
    });

    it("resolves SDK getter-backed layers, localized Chinese name, Pass-2 ID 11 fallback, and ignores layer 10 lines (#64)", async () => {
      // Localized name with SDK getters
      const localized = await resolveBoardOutlineLayer({
        pcb_Layer: {
          getAllLayers: vi.fn(async () => [
            { getState_Id: () => 10, getState_Name: () => "底层装配层", getState_Type: () => "assembly" },
            { getState_Id: () => 11, getState_Name: () => "边框层", getState_Type: () => "mechanical" }
          ])
        }
      });
      expect(localized).toEqual({ id: 11, name: "边框层" });

      // Pass 2: no outline keyword in names/types, falls back to official ID 11 (not 10)
      const byOfficialId = await resolveBoardOutlineLayer({
        pcb_Layer: {
          getAllLayers: vi.fn(async () => [
            { id: 10, name: "Layer 10", type: "other" },
            { id: 11, name: "Layer 11", type: "other" }
          ])
        }
      });
      expect(byOfficialId).toEqual({ id: 11, name: "Layer 11" });

      // Error fallback
      const onError = await resolveBoardOutlineLayer({
        pcb_Layer: {
          getAllLayers: vi.fn(async () => {
            throw new Error("layer API error");
          })
        }
      });
      expect(onError).toEqual({ id: 11, name: "BoardOutline" });

      // getBoardOutlineSummary ignores Bottom Assembly (layer 10) lines and reads layer 11
      const api = () => ({
        dmt_SelectControl: {
          getCurrentDocumentInfo: vi.fn(async () => ({ uuid: "pcb-1", documentType: 3 }))
        },
        pcb_Layer: {
          getAllLayers: vi.fn(async () => [
            { id: 10, name: "Bottom Assembly Layer", type: "assembly" },
            { id: 11, name: "Board Outline Layer", type: "boardoutline" }
          ])
        },
        pcb_PrimitiveLine: {
          getAll: vi.fn(async () => [
            { primitiveId: "asm-1", layer: 10, startX: 0, startY: 0, endX: 999, endY: 0 },
            { primitiveId: "out-1", layer: 11, startX: 0, startY: 0, endX: 50, endY: 0 },
            { primitiveId: "out-2", layer: 11, startX: 50, startY: 0, endX: 50, endY: 30 },
            { primitiveId: "out-3", layer: 11, startX: 50, startY: 30, endX: 0, endY: 30 },
            { primitiveId: "out-4", layer: 11, startX: 0, startY: 30, endX: 0, endY: 0 }
          ])
        }
      });

      const summary = await getBoardOutlineSummary(api);
      expect(summary.layer).toEqual({ id: 11, name: "Board Outline Layer" });
      expect(summary.segmentCount).toBe(4);
      expect(summary.bounds.width).toBe(50);
      expect(summary.segments.some((s) => s.primitiveId === "asm-1")).toBe(false);
    });
  });

  describe("getBoardOutlineSummary", () => {
    it("computes bounds, closure, perimeter, and area for rectangular lines", async () => {
      const lines = [
        { primitiveId: "l1", layer: 10, startX: 0, startY: 0, endX: 100, endY: 0 },
        { primitiveId: "l2", layer: 10, startX: 100, startY: 0, endX: 100, endY: 50 },
        { primitiveId: "l3", layer: 10, startX: 100, startY: 50, endX: 0, endY: 50 },
        { primitiveId: "l4", layer: 10, startX: 0, startY: 50, endX: 0, endY: 0 }
      ];

      const api = () => ({
        dmt_SelectControl: {
          getCurrentDocumentInfo: vi.fn(async () => ({
            uuid: "pcb-doc-1",
            name: "Board.PcbDoc",
            documentType: 3
          }))
        },
        pcb_Layer: {
          getAllLayers: vi.fn(async () => [{ id: 10, name: "BoardOutline" }])
        },
        pcb_PrimitiveLine: {
          getAll: vi.fn(async () => lines)
        }
      });

      const summary = await getBoardOutlineSummary(api);
      expect(summary.exists).toBe(true);
      expect(summary.segmentCount).toBe(4);
      expect(summary.isClosed).toBe(true);
      expect(summary.bounds).toEqual({
        minX: 0,
        minY: 0,
        maxX: 100,
        maxY: 50,
        width: 100,
        height: 50
      });
      expect(summary.estimatedArea).toBe(5000);
      expect(summary.perimeter).toBe(300);
      expect(summary.segments).toHaveLength(4);
    });

    it("detects unclosed open path outlines", async () => {
      const lines = [
        { primitiveId: "l1", layer: 11, startX: 0, startY: 0, endX: 100, endY: 0 },
        { primitiveId: "l2", layer: 11, startX: 100, startY: 0, endX: 100, endY: 50 }
      ];

      const api = () => ({
        dmt_SelectControl: {
          getCurrentDocumentInfo: vi.fn(async () => ({
            uuid: "pcb-doc-1",
            documentType: 3
          }))
        },
        pcb_PrimitiveLine: {
          getAll: vi.fn(async () => lines)
        }
      });

      const summary = await getBoardOutlineSummary(api);
      expect(summary.isClosed).toBe(false);
      expect(summary.segmentCount).toBe(2);
    });

    it("returns empty bounds when no outline primitives exist", async () => {
      const api = () => ({
        dmt_SelectControl: {
          getCurrentDocumentInfo: vi.fn(async () => ({
            uuid: "pcb-doc-1",
            documentType: 3
          }))
        },
        pcb_PrimitiveLine: {
          getAll: vi.fn(async () => [])
        }
      });

      const summary = await getBoardOutlineSummary(api);
      expect(summary.exists).toBe(false);
      expect(summary.segmentCount).toBe(0);
      expect(summary.bounds.width).toBe(0);
      expect(summary.bounds.height).toBe(0);
    });

    it("discovers and clears pcb_PrimitivePolyline board outlines on layer 11", async () => {
      let polylines: any[] = [
        {
          getState_PrimitiveId: () => "poly-outline-1",
          getState_Layer: () => 11,
          getState_LineWidth: () => 10,
          getState_Polygon: () => ({ getSource: () => [0, 0, "L", 1000, 0, 1000, 800, 0, 800, 0, 0] })
        }
      ];
      const deletePolyMock = vi.fn(async (ids: string[]) => {
        polylines = polylines.filter((p) => !ids.includes(p.getState_PrimitiveId()));
      });

      const api = () => ({
        dmt_SelectControl: {
          getCurrentDocumentInfo: vi.fn(async () => ({
            uuid: "pcb-doc-1",
            documentType: 3
          }))
        },
        pcb_Layer: {
          getAllLayers: vi.fn(async () => [{ id: 11, name: "BoardOutline" }])
        },
        pcb_PrimitiveLine: { getAll: vi.fn(async () => []) },
        pcb_PrimitivePolyline: {
          getAll: vi.fn(async () => polylines),
          delete: deletePolyMock
        }
      });

      const summary = await getBoardOutlineSummary(api);
      expect(summary.exists).toBe(true);
      expect(summary.segmentCount).toBe(4);
      expect(summary.isClosed).toBe(true);
      expect(summary.bounds).toMatchObject({ minX: 0, minY: 0, maxX: 1000, maxY: 800, width: 1000, height: 800 });

      const cleared = await executeBoardOutlineMutation(api, { action: "clear" });
      expect(cleared.executed).toBe(true);
      expect(deletePolyMock).toHaveBeenCalledWith(["poly-outline-1"]);
      expect(polylines).toHaveLength(0);
    });

    it("rejects non-PCB active documents", async () => {
      const api = () => ({
        dmt_SelectControl: {
          getCurrentDocumentInfo: vi.fn(async () => ({
            uuid: "sch-1",
            documentType: 1
          }))
        }
      });

      await expect(getBoardOutlineSummary(api)).rejects.toThrow(/requires an active PCB document/);
    });
  });

  describe("prepareBoardOutlineMutation", () => {
    const mockPcbApi = (lines: any[] = []) => {
      return () => ({
        dmt_SelectControl: {
          getCurrentDocumentInfo: vi.fn(async () => ({
            uuid: "pcb-doc-1",
            name: "Board.PcbDoc",
            documentType: 3
          }))
        },
        pcb_PrimitiveLine: {
          getAll: vi.fn(async () => lines)
        }
      });
    };

    it("prepares set_rectangle with valid dimensions and confirmation token", async () => {
      const api = mockPcbApi();
      const prepared = (await prepareBoardOutlineMutation(api, {
        action: "set_rectangle",
        x: 0,
        y: 0,
        width: 80,
        height: 60
      })) as Record<string, any>;

      expect(prepared.mutationId).toBeDefined();
      expect(prepared.confirmation).toBe(`CONFIRM pcb:setBoardOutline ${prepared.mutationId}`);
      expect(prepared.action).toBe("setBoardOutline");
      expect(prepared.preview).toMatchObject({
        before: { exists: false },
        requestedAfter: {
          exists: true,
          bounds: { width: 80, height: 60 },
          segmentCount: 4,
          isClosed: true
        },
        changedKeys: ["bounds", "width", "height", "segmentCount", "isClosed"]
      });
    });

    it("prepares set_polygon with vertex points", async () => {
      const api = mockPcbApi();
      const points = [
        { x: 0, y: 0 },
        { x: 50, y: 0 },
        { x: 60, y: 40 },
        { x: 0, y: 30 }
      ];

      const prepared = (await prepareBoardOutlineMutation(api, {
        action: "set_polygon",
        points
      })) as Record<string, any>;

      expect(prepared.action).toBe("setBoardOutline");
      expect(prepared.preview).toMatchObject({
        requestedAfter: {
          bounds: { width: 60, height: 40 },
          segmentCount: 4,
          isClosed: true
        }
      });
    });

    it("prepares clear action when outline exists", async () => {
      const existingLines = [
        { primitiveId: "l1", layer: 11, startX: 0, startY: 0, endX: 50, endY: 0 },
        { primitiveId: "l2", layer: 11, startX: 50, startY: 0, endX: 50, endY: 50 },
        { primitiveId: "l3", layer: 11, startX: 50, startY: 50, endX: 0, endY: 50 },
        { primitiveId: "l4", layer: 11, startX: 0, startY: 50, endX: 0, endY: 0 }
      ];

      const api = mockPcbApi(existingLines);
      const prepared = (await prepareBoardOutlineMutation(api, {
        action: "clear"
      })) as Record<string, any>;

      expect(prepared.confirmation).toBe(`CONFIRM pcb:clearBoardOutline ${prepared.mutationId}`);
      expect(prepared.preview).toMatchObject({
        before: { exists: true, segmentCount: 4 },
        requestedAfter: { exists: false, segmentCount: 0 }
      });
    });

    it("rejects clear action when outline does not exist", async () => {
      const api = mockPcbApi([]);
      await expect(prepareBoardOutlineMutation(api, { action: "clear" })).rejects.toThrow(
        /already has no board outline/
      );
    });

    it("prepares modify_segment for an existing segment", async () => {
      const existingLines = [{ primitiveId: "l1", layer: 11, startX: 0, startY: 0, endX: 50, endY: 0 }];

      const api = mockPcbApi(existingLines);
      const prepared = (await prepareBoardOutlineMutation(api, {
        action: "modify_segment",
        primitiveId: "l1",
        endX: 60
      })) as Record<string, any>;

      expect(prepared.confirmation).toBe(`CONFIRM pcb:modifyBoardOutline ${prepared.mutationId}`);
      expect(prepared.preview).toMatchObject({
        before: { primitiveId: "l1", endX: 50 },
        requestedAfter: { primitiveId: "l1", endX: 60 },
        changedKeys: ["endX"]
      });
    });
  });

  describe("executeBoardOutlineMutation & actionHandlers confirmation", () => {
    it("executes set_rectangle, draws one closed polyline, removes the old outline afterwards and verifies readback", async () => {
      let polylines: any[] = [{ primitiveId: "old", layer: 11, polygon: { polygon: [0, 0, "L", 5, 0, 5, 5, 0, 0] } }];
      const calls: string[] = [];
      const createMock = vi.fn(async (_net: string, layer: number, polygon: any, lineWidth: number) => {
        calls.push("create");
        const polyline = { primitiveId: "new", layer, polygon, lineWidth };
        polylines.push(polyline);
        return polyline;
      });

      const zoomMock = vi.fn(async () => true);

      const api = () => ({
        dmt_SelectControl: {
          getCurrentDocumentInfo: vi.fn(async () => ({
            uuid: "pcb-doc-1",
            documentType: 3
          }))
        },
        pcb_Layer: {
          getAllLayers: vi.fn(async () => [{ id: 11, name: "BoardOutline" }])
        },
        pcb_MathPolygon: { createPolygon: (source: unknown[]) => ({ polygon: source }) },
        pcb_PrimitivePolyline: {
          getAll: vi.fn(async () => polylines),
          create: createMock,
          delete: vi.fn(async (ids: string | string[]) => {
            calls.push("delete");
            polylines = polylines.filter((p) => ![ids].flat().includes(p.primitiveId));
            return true;
          })
        },
        pcb_Document: {
          zoomToBoardOutline: zoomMock
        }
      });

      const result = await executeBoardOutlineMutation(api, {
        action: "set_rectangle",
        x: 10,
        y: 20,
        width: 100,
        height: 80,
        clearExisting: true
      });

      expect(result.executed).toBe(true);
      expect(createMock).toHaveBeenCalledTimes(1);
      expect(calls).toEqual(["create", "delete"]);
      expect(polylines.map((p) => p.primitiveId)).toEqual(["new"]);
      expect(zoomMock).toHaveBeenCalled();
      expect(result.readback).toMatchObject({
        segmentCount: 4,
        isClosed: true,
        bounds: {
          minX: 10,
          minY: 20,
          maxX: 110,
          maxY: 100,
          width: 100,
          height: 80
        },
        verified: true
      });
    });

    it("fails when the editor ignores a new outline width", async () => {
      const outline = { primitiveId: "o1", layer: 11, lineWidth: 10 };
      const api = () => ({ pcb_PrimitivePolyline: { get: async () => outline, modify: vi.fn() } }) as any;
      const op = { action: "modify_segment", primitiveId: "o1", updates: { lineWidth: 6 } };
      await expect(executeBoardOutlineMutation(api, op)).rejects.toThrow(/did not apply lineWidth/);
      outline.lineWidth = 6.0001;
      expect((await executeBoardOutlineMutation(api, op)).readback).toMatchObject({ verified: true });
    });

    it("keeps the previous outline when the editor refuses the new one", async () => {
      const remove = vi.fn();
      const api = () => ({
        dmt_SelectControl: { getCurrentDocumentInfo: vi.fn(async () => ({ uuid: "pcb-doc-1", documentType: 3 })) },
        pcb_Layer: { getAllLayers: vi.fn(async () => [{ id: 11, name: "BoardOutline" }]) },
        pcb_MathPolygon: { createPolygon: (source: unknown[]) => ({ polygon: source }) },
        pcb_PrimitivePolyline: {
          getAll: vi.fn(async () => [
            { primitiveId: "old", layer: 11, polygon: { polygon: [0, 0, "L", 5, 0, 5, 5, 0, 0] } }
          ]),
          create: vi.fn(async () => undefined),
          delete: remove
        }
      });
      await expect(
        executeBoardOutlineMutation(api, {
          action: "set_rectangle",
          x: 0,
          y: 0,
          width: 10,
          height: 10,
          clearExisting: true
        })
      ).rejects.toThrow(/previous one was kept/);
      expect(remove).not.toHaveBeenCalled();
    });

    it("clears board outline and verifies via confirmed_action integration", async () => {
      let linesState = [
        { primitiveId: "l1", layer: 10, startX: 0, startY: 0, endX: 50, endY: 0 },
        { primitiveId: "l2", layer: 10, startX: 50, startY: 0, endX: 50, endY: 50 },
        { primitiveId: "l3", layer: 10, startX: 50, startY: 50, endX: 0, endY: 50 },
        { primitiveId: "l4", layer: 10, startX: 0, startY: 50, endX: 0, endY: 0 }
      ];

      const api = () => ({
        dmt_SelectControl: {
          getCurrentDocumentInfo: vi.fn(async () => ({
            uuid: "pcb-doc-1",
            name: "Board.PcbDoc",
            documentType: 3
          }))
        },
        pcb_Layer: {
          getAllLayers: vi.fn(async () => [{ id: 10, name: "BoardOutline" }])
        },
        pcb_PrimitiveLine: {
          getAll: vi.fn(async () => linesState),
          delete: vi.fn(async (ids: string[]) => {
            linesState = linesState.filter((l) => !ids.includes(l.primitiveId));
          })
        }
      });

      const prepared = (await prepareBoardOutlineMutation(api, {
        action: "clear"
      })) as Record<string, any>;

      const actionHandlers = createActionHandlers(api, new DrcRules(api));
      const confirmed = (await actionHandlers.confirmedAction({
        action: "mutation",
        confirmation: prepared.confirmation as string,
        params: {
          mutationId: prepared.mutationId as string
        }
      })) as Record<string, any>;

      expect(confirmed.status).toBe("applied");
      expect(confirmed.domain).toBe("pcb");
      expect(confirmed.action).toBe("clearBoardOutline");
      expect(confirmed.after).toMatchObject({
        cleared: true,
        segmentCount: 0,
        verified: true
      });
      expect(linesState).toHaveLength(0);
    });
  });
});
