import { describe, expect, it, vi } from "vitest";
import {
  createPcbSegment,
  deletePcbSegment,
  isCopperLayer,
  modifyPcbPolylineSegment,
  readRatlines,
  withoutKnownPads
} from "./pcbNative.js";

const polygons = { createPolygon: (source: unknown[]) => ({ polygon: source }) };

describe("pcbNative", () => {
  it("knows which layers accept lines and arcs", () => {
    expect([1, 2, 15, 46].every(isCopperLayer)).toBe(true);
    expect([3, 11, 12, 13].some(isCopperLayer)).toBe(false);
  });

  it("draws a line on copper and a polyline elsewhere", async () => {
    const line = vi.fn(async () => ({}));
    const polyline = vi.fn(async () => ({}));
    const eda = {
      pcb_PrimitiveLine: { create: line },
      pcb_PrimitivePolyline: { create: polyline },
      pcb_MathPolygon: polygons
    };
    const segment = { startX: 0, startY: 0, endX: 10, endY: 0, lineWidth: 6 };
    await createPcbSegment(eda, { ...segment, layer: 1, net: "VCC" });
    await createPcbSegment(eda, { ...segment, layer: 3 });
    expect(line).toHaveBeenCalledWith("VCC", 1, 0, 0, 10, 0, 6, false);
    expect(polyline).toHaveBeenCalledWith("", 3, { polygon: [0, 0, "L", 10, 0] }, 6, false);
  });

  it("moves one end of a polyline and keeps the other", async () => {
    const modify = vi.fn(async () => ({}));
    const eda = {
      pcb_PrimitivePolyline: { get: async () => ({ polygon: { polygon: [0, 0, "ARC", 90, 10, 0] } }), modify },
      pcb_MathPolygon: polygons
    };
    await modifyPcbPolylineSegment(eda, "p", { endX: 20 });
    expect(modify).toHaveBeenCalledWith("p", { polygon: { polygon: [0, 0, "ARC", 90, 20, 0] } });
  });

  it("leaves real lines to the line API", async () => {
    const remove = vi.fn(async () => true);
    const eda = { pcb_PrimitivePolyline: { get: async () => undefined }, pcb_PrimitiveLine: { delete: remove } };
    expect(await modifyPcbPolylineSegment(eda, "l", { endX: 1 })).toBeUndefined();
    await deletePcbSegment(eda, "pcb_PrimitiveLine", "l");
    expect(remove).toHaveBeenCalledWith("l");
  });

  it("returns undefined when the editor has no ratline API", async () => {
    expect(await readRatlines({})).toBeUndefined();
  });

  it("drops pads that belong to components", () => {
    expect(withoutKnownPads([{ primitiveId: "a" }, { primitiveId: "b" }], ["a", undefined])).toEqual([
      { primitiveId: "b" }
    ]);
  });
});
