import { describe, expect, it, vi } from "vitest";
import { zoomToRegion } from "./navigationHandlers.js";

describe("zoomToRegion", () => {
  it("works out the scale from zoomTo, whatever unit the reported area uses", async () => {
    for (const unit of [1, 10]) {
      // At 100% the canvas shows 1000 x 500 canvas units.
      const zoomTo = vi.fn(async (x: number, y: number, scale: number) => ({
        left: (x - 50_000 / scale) / unit,
        right: (x + 50_000 / scale) / unit,
        top: (y + 25_000 / scale) / unit,
        bottom: (y - 25_000 / scale) / unit
      }));
      const nativeZoom = vi.fn();
      await zoomToRegion(() => ({ dmt_EditorControl: { zoomTo, zoomToRegion: nativeZoom } }), 400, 1100, 650, 350);
      const [x, y, scale] = zoomTo.mock.calls.at(-1)!;
      expect([x, y]).toEqual([750, 500]);
      expect(scale).toBeCloseTo(90 * Math.min(1000 / 700, 500 / 300));
      expect(nativeZoom).not.toHaveBeenCalled();
    }
  });

  it("falls back to the native call when zoomTo is not supported", async () => {
    const nativeZoom = vi.fn(async () => true);
    const zoomTo = vi.fn(async () => false);
    await zoomToRegion(() => ({ dmt_EditorControl: { zoomTo, zoomToRegion: nativeZoom } }), 0, 10, 10, 0);
    expect(nativeZoom).toHaveBeenCalledWith(0, 10, 10, 0);
  });
});
