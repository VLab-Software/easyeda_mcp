import { describe, expect, it, vi } from "vitest";
import type { Point } from "./geometry.js";
import { placeParts, type Part, type PlacementModel, type PlacementResult } from "./placer.js";

const part = (designator: string, x: number, y: number, nets: string[], extra: Partial<Part> = {}): Part => ({
  designator,
  x,
  y,
  rotation: 0,
  layer: 1,
  locked: false,
  box: [x - 50, y - 25, x + 50, y + 25],
  pads: nets.map((net, i) => ({ net, x: x - 30 + (60 * i) / Math.max(1, nets.length - 1), y, through: false })),
  ...extra
});
const square: Point[] = [
  [0, 0],
  [1000, 0],
  [1000, 1000],
  [0, 1000],
  [0, 0]
];
const model = (parts: Part[], extra: Partial<PlacementModel> = {}): PlacementModel => ({
  parts,
  outline: [square],
  forbidden: [],
  pourNets: [],
  ...extra
});
const chain = (count: number): Part[] =>
  Array.from({ length: count }, (_, i) => part(`R${i + 1}`, -500, -500, [`N${i}`, `N${i + 1}`]));

/** Boxes of all parts after the placement. */
function boxesAfter(
  board: PlacementModel,
  result: PlacementResult
): Array<{ name: string; layer: number; box: number[] }> {
  return board.parts.map((p) => {
    const to = result.placements.find((item) => item.designator === p.designator) ?? p;
    const angle = ((to.rotation - p.rotation) * Math.PI) / 180;
    const corners = [
      [p.box[0], p.box[1]],
      [p.box[2], p.box[3]]
    ].map(([x, y]) => [
      to.x + (x - p.x) * Math.cos(angle) - (y - p.y) * Math.sin(angle),
      to.y + (x - p.x) * Math.sin(angle) + (y - p.y) * Math.cos(angle)
    ]);
    const [xs, ys] = [corners.map((c) => c[0]), corners.map((c) => c[1])];
    return {
      name: p.designator,
      layer: p.layer,
      box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
    };
  });
}
function expectLegal(board: PlacementModel, result: PlacementResult, spacing = 20): void {
  const boxes = boxesAfter(board, result);
  for (const [i, { name, box, layer }] of boxes.entries()) {
    expect(Math.min(box[0], box[1], 1000 - box[2], 1000 - box[3]), name).toBeGreaterThanOrEqual(39.9);
    for (const other of boxes.slice(i + 1)) {
      if (other.layer !== layer) continue;
      const dx = Math.max(box[0], other.box[0]) - Math.min(box[2], other.box[2]);
      const dy = Math.max(box[1], other.box[1]) - Math.min(box[3], other.box[3]);
      expect(Math.max(dx, dy), `${name}/${other.name}`).toBeGreaterThanOrEqual(spacing - 0.1);
    }
  }
}

describe("placeParts", () => {
  it("brings parts onto the board without overlaps and shortens the connections", async () => {
    const board = model(chain(12));
    const result = await placeParts(board);
    expect(result.unplaced).toEqual([]);
    expectLegal(board, result);
    // Twelve parts in a row, each next to the one it is connected to.
    expect(result.stats.wireLengthAfter).toBeLessThan(12 * 150);
  });

  it("gives the same answer every time", async () => {
    const [first, second] = [await placeParts(model(chain(6))), await placeParts(model(chain(6)))];
    expect(first.placements).toEqual(second.placements);
  });

  it("gives the same answer on a slow computer", async () => {
    const fast = await placeParts(model(chain(6)));
    const clock = vi.spyOn(Date, "now");
    let now = 0;
    clock.mockImplementation(() => (now += 5));
    const slow = await placeParts(model(chain(6)));
    clock.mockRestore();
    expect(slow.placements).toEqual(fast.placements);
  });

  it("does not move locked parts or the ones to keep, and works around them", async () => {
    const parts = [part("J1", 500, 500, ["N0"]), part("U1", 300, 500, ["N3"], { locked: true }), ...chain(3)];
    const board = model(parts);
    const result = await placeParts(board, { keep: ["j1"], spacing: 40 });
    expect(result.placements.map((item) => item.designator).sort()).toEqual(["R1", "R2", "R3"]);
    expectLegal(board, result, 40);
  });

  it("moves only the parts it is asked to, and keeps their rotation when told so", async () => {
    const parts = [part("R1", 100, 100, ["A", "B"]), part("R2", 900, 900, ["B", "C"])];
    const result = await placeParts(model(parts), { components: ["R2"], rotate: false });
    expect(result.placements).toMatchObject([{ designator: "R2", rotation: 0 }]);
  });

  it("lets parts on both sides share a place, except under pins that go through the board", async () => {
    const tall = (through: boolean): Part =>
      part("J1", 500, 500, ["A", "B"], {
        locked: true,
        box: [60, 60, 940, 940],
        pads: [
          { net: "A", x: 100, y: 100, through },
          { net: "B", x: 900, y: 900, through }
        ]
      });
    const below = part("R1", 500, 500, ["A", "B"], { layer: 2 });
    expect((await placeParts(model([tall(false), below]))).unplaced).toEqual([]);
    const blocked = await placeParts(model([tall(true), below]));
    expect(blocked.unplaced).toEqual(["R1"]);
    expect(blocked.placements).toEqual([]);
  });

  it("stays out of forbidden areas and cut-outs", async () => {
    const half: Point[] = [
      [0, 0],
      [500, 0],
      [500, 1000],
      [0, 1000]
    ];
    const board = model(chain(5), { forbidden: [{ layer: 12, polygon: half }] });
    const result = await placeParts(board);
    expectLegal(board, result);
    for (const { box } of boxesAfter(board, result)) expect(box[0]).toBeGreaterThanOrEqual(500);
  });

  it("puts a bypass capacitor next to a supply pin", async () => {
    const chip = part("U1", 500, 500, [], {
      locked: true,
      box: [400, 400, 600, 600],
      pads: ["VCC", "GND", "S1", "S2", "S3"].map((net, i) => ({ net, x: 410, y: 420 + i * 40, through: false }))
    });
    const others = Array.from({ length: 9 }, (_, i) =>
      part(`R${i}`, 900, 60 + i * 80, ["VCC"], { locked: true, box: [890, 50 + i * 80, 910, 70 + i * 80] })
    );
    const board = model([chip, ...others, part("C1", 100, 900, ["VCC", "GND"])], { pourNets: ["GND"] });
    const [c1] = (await placeParts(board)).placements;
    expect(c1.designator).toBe("C1");
    expect(Math.hypot(c1.x - 410, c1.y - 420)).toBeLessThan(130);
  });

  it("explains what it cannot do", async () => {
    const locked = model([part("R1", 100, 100, ["A"], { locked: true })]);
    await expect(placeParts(locked)).rejects.toThrow("No part can move");
    await expect(placeParts(locked, { components: ["R1"] })).rejects.toThrow("Locked");
    await expect(placeParts(locked, { keep: ["X9"] })).rejects.toThrow("Not on this board: X9");
    await expect(placeParts(model(chain(2), { outline: [] }))).rejects.toThrow("closed outline");
  });
});
