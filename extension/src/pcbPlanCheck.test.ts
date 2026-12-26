import { describe, expect, it } from "vitest";
import {
  arcPoints,
  checkPlan,
  clearancesFromRules,
  parseContour,
  type CopperItem,
  type PlanInput,
  type Point
} from "./pcbPlanCheck.js";

const rules = { between: () => 6, holeToHole: 12, source: "test", known: true };
const square = (x: number, y: number, size: number): Point[] => [
  [x, y],
  [x + size, y],
  [x + size, y + size],
  [x, y + size]
];
const pad = (label: string, net: string, x: number, y: number, extra: Partial<CopperItem> = {}): CopperItem => ({
  kind: "SMD Pad",
  net,
  layer: 1,
  label,
  fresh: false,
  pad: true,
  owner: label,
  points: square(x - 10, y - 10, 20),
  closed: true,
  radius: 0,
  ...extra
});
const track = (net: string, start: Point, end: Point, extra: Partial<CopperItem> = {}): CopperItem => ({
  kind: "Track",
  net,
  layer: 1,
  label: `track ${net}`,
  fresh: true,
  points: [start, end],
  closed: false,
  radius: 5,
  ...extra
});
const via = (net: string, x: number, y: number): CopperItem => ({
  kind: "Via",
  net,
  layer: 12,
  label: `via ${net}`,
  fresh: true,
  points: [[x, y]],
  closed: false,
  radius: 12,
  hole: { x, y, radius: 6 }
});
const pads = [pad("R1.1", "A", 100, 100), pad("R2.1", "A", 300, 100), pad("R3.1", "B", 200, 100)];
const check = (added: CopperItem[], extra: Partial<PlanInput> = {}) =>
  checkPlan(
    {
      before: pads,
      after: [...pads, ...added],
      keepouts: [],
      outline: [[...square(0, 0, 1000), [0, 0]]],
      touchedNets: ["A"],
      pourNets: [],
      ...extra
    },
    rules
  );

describe("checkPlan", () => {
  it("accepts a clean route and reports one through another net's pad", () => {
    const clean = [
      track("A", [100, 100], [100, 160]),
      track("A", [100, 160], [300, 160]),
      track("A", [300, 160], [300, 100])
    ];
    expect(check(clean)).toMatchObject({ violationCount: 0, openNets: [], looseCopper: [] });
    const crossing = check([track("A", [100, 100], [300, 100])]);
    expect(crossing.violations[0]).toMatchObject({ gap: 0, required: 6, layer: 1, x: 200, y: 100, rule: "clearance" });
    expect(crossing.violations[0].between).toContain("R3.1");
  });

  it("measures from copper edge to copper edge", () => {
    // The pad ends at y=110 and the edge of the track is at y=114.
    const { violations } = check([track("A", [150, 119], [250, 119])]);
    expect(violations).toHaveLength(1);
    expect(violations[0].gap).toBe(4);
    expect(check([track("A", [150, 121], [250, 121])]).violationCount).toBe(0);
  });

  it("does not report conflicts that were already there", () => {
    expect(check([track("A", [100, 100], [300, 100], { fresh: false })]).violationCount).toBe(0);
  });

  it("tells a net that was already open from one the plan opens", () => {
    const joined = [...pads.slice(0, 2), track("A", [100, 100], [300, 100], { fresh: false })];
    expect(check([]).openNets).toEqual([{ net: "A", islands: 2, islandsBefore: 2, groups: [["R1.1"], ["R2.1"]] }]);
    expect(check([], { before: joined }).openNets[0]).toMatchObject({ islands: 2, islandsBefore: 1 });
  });

  it("joins layers only through a via and finds loose copper", () => {
    const top = track("A", [100, 100], [100, 200]);
    const bottom = track("A", [100, 200], [300, 200], { layer: 2 });
    const back = track("A", [300, 200], [300, 100]);
    expect(check([top, bottom, back]).openNets).toHaveLength(1);
    expect(check([top, bottom, back, via("A", 100, 200), via("A", 300, 200)]).openNets).toEqual([]);
    expect(check([track("A", [500, 500], [600, 500])]).looseCopper).toEqual(["track A"]);
  });

  it("leaves nets with a copper zone out of the connection check", () => {
    expect(check([], { pourNets: ["A"] })).toMatchObject({ openNets: [], netsWithCopperZone: ["A"] });
  });

  it("checks holes of the same net, the board edge and keepout areas", () => {
    expect(check([via("A", 500, 500), via("A", 520, 500)]).violations[0]).toMatchObject({
      gap: 8,
      rule: "hole_to_hole"
    });
    expect(check([track("A", [8, 500], [8, 600])]).violations[0]).toMatchObject({ gap: 3, rule: "board_edge" });
    expect(check([track("A", [-50, 500], [-50, 600])]).violations[0].between).toContain("outside the board");
    const keepouts = [{ layer: 1, polygon: square(400, 400, 200), fresh: false }];
    expect(check([track("A", [450, 500], [550, 500])], { keepouts }).violations[0].rule).toBe("keepout");
    expect(check([track("A", [450, 500], [550, 500], { layer: 2 })], { keepouts }).violationCount).toBe(0);
  });

  it("understands an outline drawn as separate pieces, and cut-outs inside the board", () => {
    const pieces: Point[][] = [
      [
        [0, 0],
        [1000, 0]
      ],
      [
        [1000, 1000],
        [1000, 0]
      ],
      [
        [0, 1000],
        [0, 0]
      ],
      [
        [0, 1000],
        [1000, 1000]
      ]
    ];
    const outside = [track("A", [1500, 500], [1600, 500])];
    expect(check(outside, { outline: pieces }).violations[0].between).toContain("outside the board");
    const cutout: Point[] = [...square(400, 400, 200), [400, 400]];
    const inHole = [track("A", [490, 500], [510, 500])];
    expect(check(inHole, { outline: pieces }).violationCount).toBe(0);
    expect(check(inHole, { outline: [cutout, ...pieces] }).violations[0].rule).toBe("board_edge");
  });
});

describe("clearancesFromRules", () => {
  it("reads the default table in either order and says when there is none", () => {
    const rule = (isSetDefault: boolean, factor: number) => ({
      isSetDefault,
      unit: "mm",
      row: ["Track", "SMD Pad"],
      tables: { 1: { content: [[0.254 * factor], [0.508 * factor, 0.127 * factor]] } }
    });
    const other = { a: { isSetDefault: true, unit: "mm", form: { hole2Hole: 0.254 } } };
    const read = clearancesFromRules({
      config: { Spacing: { "Safe Spacing": { a: rule(false, 9), b: rule(true, 1) }, "Other Spacing": other } }
    });
    expect(read.between("Track", "SMD Pad")).toBeCloseTo(20);
    expect(read.between("SMD Pad", "Track")).toBeCloseTo(20);
    expect(read.holeToHole).toBeCloseTo(10);
    const named = clearancesFromRules({ config: { Spacing: { "Safe Spacing": { a: rule(false, 9) } } } }, "a");
    expect(named.between("Track", "Track")).toBeCloseTo(90);
    expect(clearancesFromRules(undefined)).toMatchObject({ holeToHole: 0, source: expect.stringContaining("6 mil") });
  });
});

describe("contours", () => {
  it("follows arcs through their middle point", () => {
    const points = arcPoints([0, 0], [100, 0], 180);
    const middle = points[Math.floor(points.length / 2)];
    expect(middle[0]).toBeCloseTo(50);
    expect(Math.abs(middle[1])).toBeCloseTo(50);
  });

  it("reads straight and curved contours and refuses other forms", () => {
    expect(parseContour([0, 0, "L", 10, 0, 10, 10])).toEqual([
      [0, 0],
      [10, 0],
      [10, 10]
    ]);
    expect(parseContour([0, 0, "ARC", 90, 10, 10, "L", 0, 10])?.at(-1)).toEqual([0, 10]);
    expect(parseContour(["CIRCLE", 5, 5, 5])).toHaveLength(73);
    // The editor draws this one from (1000, 1900) to (1300, 2000), and turned by 90 from (1000, 2000) to (1100, 2300).
    const box = (points: Point[] = []) =>
      [0, 1].flatMap((axis) => {
        const values = points.map((point) => Math.round(point[axis]));
        return [Math.min(...values), Math.max(...values)];
      });
    expect(box(parseContour(["R", 1000, 2000, 300, 100, 0, 0]))).toEqual([1000, 1300, 1900, 2000]);
    expect(box(parseContour(["R", 1000, 2000, 300, 100, 90, 0]))).toEqual([1000, 1100, 2000, 2300]);
    const rounded = parseContour(["R", 0, 0, 300, 100, 0, 20]);
    expect(box(rounded)).toEqual([0, 300, -100, 0]);
    expect(Math.min(...(rounded ?? []).map(([x, y]) => Math.hypot(x, y)))).toBeCloseTo(20 * (Math.SQRT2 - 1), 0);
    expect(parseContour([0, 0, "C", 1, 1, 2, 2, 3, 3])).toBeUndefined();
  });
});
