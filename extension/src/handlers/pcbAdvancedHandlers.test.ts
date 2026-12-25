import { describe, expect, it, vi } from "vitest";
import { createPcbAdvancedHandlers } from "./pcbAdvancedHandlers.js";

describe("pcbAdvancedHandlers", () => {
  it("reads physical PCB stackup", async () => {
    const handlers = createPcbAdvancedHandlers(() => ({
      dmt_SelectControl: { getCurrentDocumentInfo: vi.fn().mockResolvedValue({ uuid: "pcb-1", documentType: 3 }) },
      pcb_Layer: {
        getTheNumberOfCopperLayers: vi.fn().mockResolvedValue(4),
        getStackup: vi.fn().mockResolvedValue({ layers: [{ name: "Top", copperThickness: 0.035 }] }),
        getCurrentPhysicalStackingConfigurationName: vi.fn().mockResolvedValue("JLC04161H-7628"),
        getAllLayers: vi.fn().mockResolvedValue([{ id: 1 }, { id: 2 }])
      }
    }));

    const res = (await handlers.getPcbStackup({})) as Record<string, unknown>;
    expect(res.copperLayerCount).toBe(4);
    expect(res.stackupAvailable).toBe(true);
    expect(res.currentConfigurationName).toBe("JLC04161H-7628");
  });

  it("reports unavailable DFM gracefully when not supported in build", async () => {
    const handlers = createPcbAdvancedHandlers(() => ({
      dmt_SelectControl: { getCurrentDocumentInfo: vi.fn().mockResolvedValue({ uuid: "pcb-1", documentType: 3 }) },
      pcb_Dfm: {
        getDfmAvailability: vi.fn().mockResolvedValue({ available: false, reason: "private_build_only" })
      }
    }));

    const res = (await handlers.runPcbDfm({})) as Record<string, unknown>;
    expect(res.available).toBe(false);
    expect(res.reason).toBe("private_build_only");
  });

  it("reads PCB annotations across strings, dimensions, fills, and images", async () => {
    const handlers = createPcbAdvancedHandlers(() => ({
      dmt_SelectControl: { getCurrentDocumentInfo: vi.fn().mockResolvedValue({ uuid: "pcb-1", documentType: 3 }) },
      pcb_PrimitiveString: { getAll: vi.fn().mockResolvedValue([{ primitiveId: "s1", text: "REV 1.0", layer: 3 }]) },
      pcb_PrimitiveDimension: { getAll: vi.fn().mockResolvedValue([{ primitiveId: "d1", layer: 12 }]) },
      pcb_PrimitiveFill: { getAll: vi.fn().mockResolvedValue([]) },
      pcb_PrimitiveImage: { getAll: vi.fn().mockResolvedValue([]) }
    }));

    const res = (await handlers.getPcbAnnotations({})) as Record<string, unknown>;
    expect(res.counts).toEqual({ strings: 1, dimensions: 1, fills: 0, images: 0 });
  });
});
