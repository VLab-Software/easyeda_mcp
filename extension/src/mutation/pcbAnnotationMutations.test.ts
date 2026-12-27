import { describe, expect, it, vi } from "vitest";
import { executePcbAnnotationMutation, preparePcbAnnotationMutation } from "./pcbAnnotationMutations.js";

function setup() {
  const create = vi.fn().mockResolvedValue({ primitiveId: "f1" });
  const modify = vi.fn().mockResolvedValue({ primitiveId: "f1" });
  const eda: Record<string, any> = {
    dmt_SelectControl: { getCurrentDocumentInfo: async () => ({ uuid: "pcb-1", documentType: 3 }) },
    pcb_PrimitiveFill: { getAll: async () => [], create, modify },
    pcb_MathPolygon: { createPolygon: (source: unknown) => ({ source }) }
  };
  return { api: () => eda, create, modify };
}

const polygon = [0, 0, "L", 10, 0, 10, 10, 0, 0];

describe("pcbAnnotationMutations", () => {
  it("previews fills and arcs on copper and text on the silkscreen by default", async () => {
    const { api } = setup();
    const layerOf = async (params: Record<string, unknown>) =>
      ((await preparePcbAnnotationMutation(api, params)) as any).preview.requestedAfter.layer;
    expect(await layerOf({ action: "createFill", polygon })).toBe(1);
    expect(await layerOf({ action: "createArc", startX: 0, startY: 0, endX: 1, endY: 1, arcAngle: 90 })).toBe(1);
    expect(await layerOf({ action: "createString", text: "A", x: 0, y: 0 })).toBe(3);
  });

  it("passes the lock when creating a fill", async () => {
    const { api, create } = setup();
    await executePcbAnnotationMutation(api, {
      action: "createFill",
      layer: 1,
      polygon,
      net: "GND",
      primitiveLock: true
    });
    expect(create).toHaveBeenCalledWith(1, { source: polygon }, "GND", undefined, undefined, true);
  });

  it("converts the polygon when modifying a fill", async () => {
    const { api, modify } = setup();
    await executePcbAnnotationMutation(api, {
      action: "modifyFill",
      primitiveId: "f1",
      properties: { complexPolygon: polygon, net: "GND" }
    });
    expect(modify).toHaveBeenCalledWith("f1", { net: "GND", complexPolygon: { source: polygon } });
  });

  it("refuses a fill line width, which the editor ignores", async () => {
    const { api } = setup();
    await expect(preparePcbAnnotationMutation(api, { action: "createFill", polygon, lineWidth: 8 })).rejects.toThrow(
      /line width of a fill/
    );
    await expect(
      preparePcbAnnotationMutation(api, { action: "modifyFill", primitiveId: "f1", properties: { lineWidth: 8 } })
    ).rejects.toThrow(/line width of a fill/);
  });
});
