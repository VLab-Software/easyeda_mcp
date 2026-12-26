import { describe, expect, it } from "vitest";
import { settleTracks, type Segment } from "./joints.js";

const track = (startX: number, startY: number, endX: number, endY: number, more = {}): Segment => ({
  net: "A",
  layer: 1,
  width: 10,
  startX,
  startY,
  endX,
  endY,
  ...more
});
const ends = (items: Segment[]) =>
  items.map(({ startX, startY, endX, endY }) => [startX, startY, endX, endY].join(" "));

describe("settling new tracks", () => {
  it("cuts a track where a branch leaves it, and draws the branch between the halves", () => {
    expect(ends(settleTracks([track(600, 700, 900, 700), track(700, 700, 700, 800)]))).toEqual([
      "600 700 700 700",
      "700 700 700 800",
      "700 700 900 700"
    ]);
  });

  it("joins tracks of one line, also when they were cut before", () => {
    expect(ends(settleTracks([track(600, 0, 700, 0), track(900, 0, 700, 0)]))).toEqual(["600 0 900 0"]);
    expect(ends(settleTracks([track(0, 0, 200, 0), track(100, 0, 300, 0), track(400, 0, 500, 0)]))).toEqual([
      "0 0 300 0",
      "400 0 500 0"
    ]);
    const halves = [track(600, 700, 700, 700), track(700, 700, 900, 700), track(700, 700, 700, 800)];
    expect(ends(settleTracks(halves))[1]).toBe("700 700 700 800");
  });

  it("cuts crossing tracks of one net only", () => {
    const items = [track(0, 50, 100, 50), track(50, 0, 50, 100)];
    expect(settleTracks(items)).toHaveLength(4);
    expect(settleTracks([items[0], { ...items[1], net: "B" }])).toHaveLength(2);
    expect(settleTracks([items[0], { ...items[1], layer: 2 }])).toHaveLength(2);
  });

  it("cuts at the pads, vias and tracks of the board", () => {
    const item = [track(0, 0, 100, 0)];
    expect(settleTracks(item, [{ net: "A", layer: 12, x: 40, y: 0 }])).toHaveLength(2);
    expect(settleTracks(item, [{ net: "A", layer: 2, x: 40, y: 0 }])).toHaveLength(1);
    expect(settleTracks(item, [], [track(30, 0, 30, 50), track(60, -50, 60, 50)])).toHaveLength(3);
  });

  it("keeps tracks of different widths apart", () => {
    expect(settleTracks([track(0, 0, 50, 0), track(50, 0, 100, 0, { width: 20 })])).toHaveLength(2);
  });

  it("keeps the whole length of the copper", () => {
    const items = Array.from({ length: 60 }, (_, i) =>
      i % 2 ? track(i * 10, -100, i * 10, 100) : track(-50, i * 3, 700, i * 3)
    );
    const length = (list: Segment[]) =>
      list.reduce((sum, t) => sum + Math.hypot(t.endX - t.startX, t.endY - t.startY), 0);
    expect(length(settleTracks(items))).toBeCloseTo(length(items), 3);
  });
});
