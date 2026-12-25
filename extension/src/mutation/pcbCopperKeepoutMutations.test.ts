import { beforeEach, describe, expect, it, vi } from "vitest";
import { extensionMutations } from "./mutationManager.js";
import {
  executePcbCopperKeepoutMutation,
  fetchPcbCopperZones,
  fetchPcbKeepouts,
  normalizeCopperZone,
  normalizeKeepout,
  preparePcbCopperKeepoutMutation
} from "./pcbCopperKeepoutMutations.js";

describe("pcbCopperKeepoutMutations", () => {
  beforeEach(() => {
    extensionMutations.invalidateAll();
  });

  const pcbDocInfo = {
    uuid: "pcb-doc-1",
    documentType: 3,
    parentProjectUuid: "proj-1",
    name: "Board.PcbDoc"
  };

  const mockZone1 = {
    getState_PrimitiveId: () => "zone-1",
    getState_Net: () => "GND",
    getState_Layer: () => 1,
    getState_Clearance: () => 0.254,
    getState_FillStyle: () => "solid",
    getState_IsPoured: () => true,
    getState_Points: () => [
      { x: 0, y: 0 },
      { x: 50, y: 0 },
      { x: 50, y: 40 },
      { x: 0, y: 40 }
    ],
    getState_PrimitiveLock: () => false
  };

  const mockZone2 = {
    getState_PrimitiveId: () => "zone-2",
    getState_Net: () => "VCC_3V3",
    getState_Layer: () => 2,
    getState_Clearance: () => 0.3,
    getState_FillStyle: () => "grid",
    getState_IsPoured: () => false,
    getState_Points: () => [
      { x: 10, y: 10 },
      { x: 30, y: 10 },
      { x: 30, y: 30 },
      { x: 10, y: 30 }
    ],
    getState_PrimitiveLock: () => false
  };

  const mockKeepout1 = {
    getState_PrimitiveId: () => "keepout-1",
    getState_Layer: () => "AllLayers",
    getState_KeepoutType: () => "all",
    getState_Points: () => [
      { x: 5, y: 5 },
      { x: 15, y: 5 },
      { x: 15, y: 15 },
      { x: 5, y: 15 }
    ],
    getState_PrimitiveLock: () => false
  };

  function createMockApi(zones: any[] = [mockZone1, mockZone2], keepouts: any[] = [mockKeepout1]) {
    return {
      dmt_SelectControl: {
        getCurrentDocumentInfo: vi.fn(async () => pcbDocInfo)
      },
      pcb_PrimitiveCopperArea: {
        getAll: vi.fn(async () => zones),
        create: vi.fn(async (params) => ({
          getState_PrimitiveId: () => "zone-created-1",
          ...params
        })),
        modify: vi.fn(async () => true),
        delete: vi.fn(async () => true),
        rebuildAll: vi.fn(async () => true)
      },
      pcb_PrimitiveKeepout: {
        getAll: vi.fn(async () => keepouts),
        create: vi.fn(async (params) => ({
          getState_PrimitiveId: () => "keepout-created-1",
          ...params
        })),
        modify: vi.fn(async () => true),
        delete: vi.fn(async () => true)
      },
      pcb_Document: {
        rebuildAllCopperArea: vi.fn(async () => true),
        rebuildCopperArea: vi.fn(async () => true)
      }
    };
  }

  describe("normalization", () => {
    it("normalizes copper zone and calculates bounds and vertex count", () => {
      const normalized = normalizeCopperZone(mockZone1);
      expect(normalized).toBeDefined();
      expect(normalized?.primitiveId).toBe("zone-1");
      expect(normalized?.net).toBe("GND");
      expect(normalized?.layer).toBe(1);
      expect(normalized?.clearance).toBe(0.254);
      expect(normalized?.fillType).toBe("solid");
      expect(normalized?.isPoured).toBe(true);
      expect(normalized?.vertexCount).toBe(4);
      expect(normalized?.bounds).toEqual({
        minX: 0,
        minY: 0,
        maxX: 50,
        maxY: 40,
        width: 50,
        height: 40
      });
    });

    it("normalizes keepout area and calculates bounds", () => {
      const normalized = normalizeKeepout(mockKeepout1);
      expect(normalized).toBeDefined();
      expect(normalized?.primitiveId).toBe("keepout-1");
      expect(normalized?.layer).toBe("AllLayers");
      expect(normalized?.keepoutType).toBe("all");
      expect(normalized?.vertexCount).toBe(4);
      expect(normalized?.bounds).toEqual({
        minX: 5,
        minY: 5,
        maxX: 15,
        maxY: 15,
        width: 10,
        height: 10
      });
    });
  });

  describe("fetching", () => {
    it("fetches copper zones with net and layer filter", async () => {
      const api = createMockApi();
      const res = await fetchPcbCopperZones(api as any, { net: "GND" });
      expect(res.total).toBe(2);
      expect(res.count).toBe(1);
      expect(res.zones[0].net).toBe("GND");
      expect(res.zones[0].primitiveId).toBe("zone-1");
    });

    it("discovers copper pours and fill regions via EasyEDA Pro pcb_PrimitivePour and pcb_PrimitiveFill (#66)", async () => {
      const api = {
        pcb_PrimitivePour: {
          getAll: vi.fn(async () => [
            {
              getState_PrimitiveId: () => "pour-gnd-top",
              getState_PourName: () => "GND_POUR_TOP",
              getState_Net: () => "GND",
              getState_Layer: () => 1,
              getState_PourFillMethod: () => "SOLID",
              getState_Polygon: () => ({
                getSource: () => [[0, 0, "L", 1000, 0, "L", 1000, 800, "L", 0, 800]]
              }),
              getState_PrimitiveLock: () => false
            }
          ])
        },
        pcb_PrimitiveFill: {
          getAll: vi.fn(async () => [
            {
              getState_PrimitiveId: () => "fill-vcc-bot",
              getState_Net: () => "VCC_5V",
              getState_Layer: () => 2,
              getState_FillMode: () => "SOLID",
              getState_ComplexPolygon: () => ({
                source: [[100, 100, 500, 100, 500, 400, 100, 400]]
              }),
              getState_PrimitiveLock: () => true
            }
          ])
        }
      };

      const res = await fetchPcbCopperZones(api as any);
      expect(res.total).toBe(2);
      expect(res.count).toBe(2);

      const pour = res.zones.find((z) => z.primitiveId === "pour-gnd-top");
      expect(pour).toMatchObject({
        name: "GND_POUR_TOP",
        source: "pour",
        net: "GND",
        layer: 1,
        fillType: "SOLID",
        vertexCount: 4,
        bounds: { minX: 0, minY: 0, maxX: 1000, maxY: 800, width: 1000, height: 800 }
      });

      const fill = res.zones.find((z) => z.primitiveId === "fill-vcc-bot");
      expect(fill).toMatchObject({
        source: "fill",
        net: "VCC_5V",
        layer: 2,
        locked: true,
        vertexCount: 4,
        bounds: { minX: 100, minY: 100, maxX: 500, maxY: 400, width: 400, height: 300 }
      });
    });

    it("deduplicates overlapping IDs across Pour/Fill/CopperArea and supports ARC polylines (#66)", async () => {
      const api = {
        pcb_PrimitivePour: {
          getAll: vi.fn(async () => [
            {
              getState_PrimitiveId: () => "dup-1",
              getState_Net: () => "GND",
              getState_Layer: () => 1,
              getState_ClearanceWidth: () => 8,
              getState_Polygon: () => ({
                getSource: () => [[0, 0, "L", 200, 0, "ARC", 90, 200, 100, "L", 0, 100]]
              })
            }
          ])
        },
        pcb_PrimitiveCopperArea: {
          getAll: vi.fn(async () => [
            { primitiveId: "dup-1", net: "GND", layer: 1, points: [{ x: 0, y: 0 }] },
            {
              primitiveId: "area-2",
              net: "3V3",
              layer: 2,
              points: [
                [10, 20],
                [50, 20],
                [50, 60]
              ]
            }
          ])
        }
      };

      const res = await fetchPcbCopperZones(api as any, { includeRaw: true });
      expect(res.total).toBe(2);
      const first = res.zones.find((z) => z.primitiveId === "dup-1");
      expect(first?.source).toBe("pour");
      expect(first?.clearance).toBe(8);
      expect(first?.vertexCount).toBe(4);
      expect(first?.bounds).toEqual({ minX: 0, minY: 0, maxX: 200, maxY: 100, width: 200, height: 100 });
      expect(first?.raw).toBeDefined();

      const filtered = await fetchPcbCopperZones(api as any, { layer: 2, primitiveId: "area-2" });
      expect(filtered.count).toBe(1);
      expect(filtered.zones[0].source).toBe("copper_area");
      expect(filtered.zones[0].vertexCount).toBe(3);
    });

    it("falls back to pcb_PrimitivePoured when Pour/Fill/CopperArea are empty (#66)", async () => {
      const api = {
        pcb_PrimitivePour: { getAll: vi.fn(async () => []) },
        pcb_PrimitivePoured: {
          getAll: vi.fn(async () => [
            {
              getState_PrimitiveId: () => "poured-1",
              getState_Net: () => "GND",
              getState_Layer: () => 2,
              getState_Path: () => [
                { coordX: 0, coordY: 0 },
                { coordX: 100, coordY: 0 },
                { coordX: 100, coordY: 50 }
              ]
            }
          ])
        }
      };

      const res = await fetchPcbCopperZones(api as any);
      expect(res.total).toBe(1);
      expect(res.zones[0]).toMatchObject({
        primitiveId: "poured-1",
        source: "poured",
        net: "GND",
        layer: 2,
        vertexCount: 3
      });
    });

    it("falls back to copper/net-bearing pcb_PrimitiveRegion records and excludes non-copper regions (#66)", async () => {
      const api = {
        pcb_PrimitiveRegion: {
          getAll: vi.fn(async (): Promise<any[]> => [
            { getState_PrimitiveId: () => "reg-keepout", getState_Type: () => "keepout", getState_Layer: () => 1 },
            {
              getState_PrimitiveId: () => "reg-gnd",
              getState_Type: () => "solid",
              getState_Net: () => "GND",
              getState_Layer: () => 1,
              contour: [0, 0, 50, 0, 50, 50, 0, 50]
            },
            {
              getState_PrimitiveId: () => "reg-fill",
              getState_Type: () => "copper_fill",
              getState_Layer: () => 2,
              boundary: [10, 10, 40, 10, 40, 40]
            }
          ])
        }
      };

      const res = await fetchPcbCopperZones(api as any);
      expect(res.total).toBe(2);
      expect(res.zones.map((z) => z.primitiveId)).toEqual(["reg-gnd", "reg-fill"]);
      expect(res.zones.every((z) => z.source === "region")).toBe(true);
    });

    it("fetches keepouts with layer filter", async () => {
      const api = createMockApi();
      const res = await fetchPcbKeepouts(api as any, { layer: "AllLayers" });
      expect(res.total).toBe(1);
      expect(res.count).toBe(1);
      expect(res.keepouts[0].primitiveId).toBe("keepout-1");
    });
  });

  describe("preparation", () => {
    it("prepares copper zone creation mutation", async () => {
      const api = createMockApi();
      const res = await preparePcbCopperKeepoutMutation(() => api as any, {
        entity: "copperZone",
        action: "create",
        net: "GND",
        layer: 1,
        points: [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
          { x: 100, y: 50 },
          { x: 0, y: 50 }
        ]
      });

      expect(res.mutationId).toBeDefined();
      expect(res.confirmation).toContain("CONFIRM pcb:createCopperZone");
      expect(res.preview).toBeDefined();
    });

    it("prepares copper zone creation using rectangular shortcut (x, y, width, height)", async () => {
      const api = createMockApi();
      const res = await preparePcbCopperKeepoutMutation(() => api as any, {
        entity: "copperZone",
        action: "create",
        net: "PWR_5V",
        layer: 2,
        x: 10,
        y: 10,
        width: 40,
        height: 20
      });

      expect(res.mutationId).toBeDefined();
      expect(res.confirmation).toContain("CONFIRM pcb:createCopperZone");
    });

    it("prepares copper zone rebuild mutation", async () => {
      const api = createMockApi();
      const res = await preparePcbCopperKeepoutMutation(() => api as any, {
        entity: "copperZone",
        action: "rebuild"
      });

      expect(res.mutationId).toBeDefined();
      expect(res.confirmation).toContain("CONFIRM pcb:rebuildCopper");
    });

    it("prepares keepout creation mutation", async () => {
      const api = createMockApi();
      const res = await preparePcbCopperKeepoutMutation(() => api as any, {
        entity: "keepout",
        action: "create",
        layer: 1,
        keepoutType: "track",
        points: [
          { x: 0, y: 0 },
          { x: 20, y: 0 },
          { x: 20, y: 20 },
          { x: 0, y: 20 }
        ]
      });

      expect(res.mutationId).toBeDefined();
      expect(res.confirmation).toContain("CONFIRM pcb:createKeepout");
    });
  });

  describe("execution and readback", () => {
    it("executes copper zone creation and verifies readback", async () => {
      const createdZone = {
        getState_PrimitiveId: () => "zone-created-1",
        getState_Net: () => "GND",
        getState_Layer: () => 1,
        getState_Clearance: () => 0.254,
        getState_FillStyle: () => "solid",
        getState_IsPoured: () => true,
        getState_Points: () => [
          { x: 0, y: 0 },
          { x: 30, y: 0 },
          { x: 30, y: 30 },
          { x: 0, y: 30 }
        ]
      };
      const api = createMockApi([createdZone]);

      const res = await executePcbCopperKeepoutMutation(() => api as any, {
        entity: "copperZone",
        action: "create",
        net: "GND",
        layer: 1,
        points: [
          { x: 0, y: 0 },
          { x: 30, y: 0 },
          { x: 30, y: 30 },
          { x: 0, y: 30 }
        ]
      });

      expect(res.executed).toBe(true);
      expect(res.readback.primitiveId).toBe("zone-created-1");
      expect(api.pcb_PrimitiveCopperArea.create).toHaveBeenCalled();
    });

    it("executes copper rebuild across PCB", async () => {
      const api = createMockApi();

      const res = await executePcbCopperKeepoutMutation(() => api as any, {
        entity: "copperZone",
        action: "rebuild"
      });

      expect(res.executed).toBe(true);
      expect(res.readback.rebuilt).toBe(true);
      expect(api.pcb_Document.rebuildAllCopperArea).toHaveBeenCalled();
    });

    it("executes keepout creation and verifies readback", async () => {
      const createdKeepout = {
        getState_PrimitiveId: () => "keepout-created-1",
        getState_Layer: () => "AllLayers",
        getState_KeepoutType: () => "all",
        getState_Points: () => [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
          { x: 10, y: 10 },
          { x: 0, y: 10 }
        ]
      };
      const api = createMockApi([], [createdKeepout]);

      const res = await executePcbCopperKeepoutMutation(() => api as any, {
        entity: "keepout",
        action: "create",
        layer: "AllLayers",
        points: [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
          { x: 10, y: 10 },
          { x: 0, y: 10 }
        ]
      });

      expect(res.executed).toBe(true);
      expect(res.readback.primitiveId).toBe("keepout-created-1");
      expect(api.pcb_PrimitiveKeepout.create).toHaveBeenCalled();
    });

    it("decodes EasyEDA Pro ['R', x, y, w, h, ...] rectangle and ['CIRCLE', cx, cy, r] math polygons", () => {
      const rectZone = normalizeCopperZone(
        {
          getState_PrimitiveId: () => "pour-rect-1",
          getState_Net: () => "GND",
          getState_Layer: () => 1,
          getState_Polygon: () => ({ getSource: () => ["R", 2000, 2000, 500, 300, 0, 0] })
        },
        false,
        "pour"
      );
      expect(rectZone).not.toBeNull();
      expect(rectZone?.vertexCount).toBe(4);
      expect(rectZone?.bounds).toEqual({
        minX: 2000,
        minY: 2000,
        maxX: 2500,
        maxY: 2300,
        width: 500,
        height: 300
      });

      const circleZone = normalizeCopperZone(
        {
          getState_PrimitiveId: () => "pour-circle-1",
          getState_Net: () => "VCC",
          getState_Layer: () => 2,
          getState_Polygon: () => ({ getSource: () => ["CIRCLE", 100, 200, 50] })
        },
        false,
        "fill"
      );
      expect(circleZone?.vertexCount).toBe(4);
      expect(circleZone?.bounds).toEqual({
        minX: 50,
        minY: 150,
        maxX: 150,
        maxY: 250,
        width: 100,
        height: 100
      });
    });

    it("executes copper zone via official pcb_PrimitivePour + pcb_MathPolygon and keepout via pcb_PrimitiveRegion positional args", async () => {
      const rebuildSpy = vi.fn(async () => true);
      const poursStore: any[] = [];
      const regionsStore: any[] = [];
      const createPolygonSpy = vi.fn((source: unknown[]) => ({ getSource: () => source }));

      const proApi: any = {
        dmt_SelectControl: {
          getCurrentDocumentInfo: vi.fn(async () => ({ documentType: 3, uuid: "pcb-1" }))
        },
        pcb_MathPolygon: {
          createPolygon: createPolygonSpy
        },
        pcb_PrimitivePour: {
          getAll: vi.fn(async () => poursStore),
          create: vi.fn(async (net: string, layer: number, poly: any) => {
            const pour = {
              getState_PrimitiveId: () => "pour-real-1",
              getState_Net: () => net,
              getState_Layer: () => layer,
              getState_ComplexPolygon: () => poly,
              rebuildCopperRegion: rebuildSpy
            };
            poursStore.push(pour);
            return pour;
          })
        },
        pcb_PrimitiveRegion: {
          getAll: vi.fn(async () => regionsStore),
          create: vi.fn(async (layer: number, poly: any, ruleType: number[]) => {
            const region = {
              getState_PrimitiveId: () => "region-real-1",
              getState_Layer: () => layer,
              getState_RuleType: () => ruleType,
              getState_ComplexPolygon: () => poly
            };
            regionsStore.push(region);
            return region;
          })
        }
      };

      const pourRes = await executePcbCopperKeepoutMutation(() => proApi, {
        entity: "copperZone",
        action: "create",
        net: "GND",
        layer: 1,
        points: [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
          { x: 100, y: 100 },
          { x: 0, y: 100 }
        ]
      });
      expect(pourRes.executed).toBe(true);
      expect(pourRes.readback.primitiveId).toBe("pour-real-1");
      expect(createPolygonSpy).toHaveBeenCalledWith([0, 0, "L", 100, 0, 100, 100, 0, 100, 0, 0]);
      expect(rebuildSpy).toHaveBeenCalledTimes(1);

      const keepoutRes = await executePcbCopperKeepoutMutation(() => proApi, {
        entity: "keepout",
        action: "create",
        layer: 1,
        keepoutType: "components",
        points: [
          { x: 10, y: 10 },
          { x: 50, y: 10 },
          { x: 50, y: 50 },
          { x: 10, y: 50 }
        ]
      });
      expect(keepoutRes.executed).toBe(true);
      expect(keepoutRes.readback.primitiveId).toBe("region-real-1");
      expect((keepoutRes.readback.keepout as any).keepoutType).toBe("components");
      expect(proApi.pcb_PrimitiveRegion.create).toHaveBeenCalledWith(1, expect.anything(), [2]);
    });
  });
});
