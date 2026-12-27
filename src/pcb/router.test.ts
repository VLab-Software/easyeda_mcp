import { describe, expect, it } from "vitest";
import {
  ALL_LAYERS,
  apart,
  gapBetween,
  shareLayer,
  withBox,
  type CopperItem,
  type Point,
  type ShapeKind
} from "./geometry.js";
import { routeBoard, type BoardModel, type RouteResult } from "./router.js";

const KINDS: ShapeKind[] = [
  "Track",
  "SMD Pad",
  "TH Pad",
  "Via",
  "Fill Region/Teardrop",
  "Slot Region",
  "Board Outline"
];
const box = (x: number, y: number, w: number, h: number): Point[] => [
  [x - w / 2, y - h / 2],
  [x + w / 2, y - h / 2],
  [x + w / 2, y + h / 2],
  [x - w / 2, y + h / 2]
];
const pad = (label: string, net: string, x: number, y: number, extra: Partial<CopperItem> = {}): CopperItem => ({
  kind: "SMD Pad",
  net,
  layer: 1,
  label,
  fresh: false,
  pad: true,
  points: box(x, y, 40, 40),
  closed: true,
  radius: 0,
  ...extra
});
const table = (value: number): number[][] => KINDS.map(() => KINDS.map(() => value));
const board = (items: CopperItem[], extra: Partial<BoardModel> = {}): BoardModel => ({
  items,
  outline: [[...box(500, 500, 1000, 1000), [0, 0]]],
  keepouts: [],
  pours: [],
  layers: [1, 2],
  clearances: { kinds: KINDS, tables: [table(6)], holeToHole: 12 },
  track: { min: 5, preferred: 10 },
  via: { diameter: 24, holeDiameter: 12 },
  ...extra
});

/** The smallest distance between new copper and copper of another net, measured without the router's own grid. */
function smallestGap(model: BoardModel, result: RouteResult): number {
  const common = { label: "", fresh: true, closed: false };
  const all = [
    ...model.items,
    ...result.tracks.map((t): CopperItem => ({ ...common, ...t, kind: "Track", radius: t.width / 2 })),
    ...result.vias.map((v): CopperItem => ({
      ...common,
      kind: "Via",
      net: v.net,
      layer: ALL_LAYERS,
      points: [[v.x, v.y]],
      radius: v.diameter / 2
    }))
  ].map(withBox);
  let gap = Infinity;
  for (const [i, a] of all.entries()) {
    for (const b of all.slice(i + 1)) {
      if ((!a.fresh && !b.fresh) || a.net === b.net || !shareLayer(a, b) || apart(a.box, b.box, 50)) continue;
      gap = Math.min(gap, gapBetween(a, b));
    }
  }
  return gap;
}

describe("routeBoard", () => {
  it("joins two pads and leaves what is already connected alone", async () => {
    const model = board([pad("R1.1", "A", 200, 200), pad("R2.1", "A", 700, 350)]);
    const result = await routeBoard(model);
    expect(result).toMatchObject({ routedNets: ["A"], openNets: [], vias: [] });
    const tracks = result.tracks.map((t): CopperItem => ({
      ...pad("t", "A", 0, 0),
      ...t,
      kind: "Track",
      pad: false,
      closed: false,
      radius: 5
    }));
    expect((await routeBoard(board([...model.items, ...tracks]))).tracks).toEqual([]);
  });

  it("only draws at multiples of 45 degrees", async () => {
    const { tracks } = await routeBoard(board([pad("R1.1", "A", 200, 200), pad("R2.1", "A", 700, 350)]));
    for (const { points } of tracks) {
      const [dx, dy] = [points[1][0] - points[0][0], points[1][1] - points[0][1]].map(Math.abs);
      expect(Math.min(dx, dy, Math.abs(dx - dy))).toBeLessThan(1e-6);
    }
  });

  it("crosses other nets on the other side and keeps the spacing", async () => {
    const model = board([
      pad("R1.1", "A", 100, 500),
      pad("R2.1", "A", 900, 500),
      pad("R3.1", "B", 500, 100),
      pad("R4.1", "B", 500, 900),
      // A wall of another net on the top side.
      pad("wall", "C", 300, 500, { points: box(300, 500, 20, 990) })
    ]);
    const result = await routeBoard(model);
    expect(result.openNets).toEqual([]);
    expect(result.vias.length).toBeGreaterThanOrEqual(2);
    expect(smallestGap(model, result)).toBeGreaterThanOrEqual(5.99);
  });

  it("moves its own routes when a net has no other way", async () => {
    // B is shorter, so it goes first and its straight line closes the only gap in the wall. It has to go around A.
    const wall = (y: number, h: number): CopperItem =>
      pad(`wall${y}`, "", 500, y, { points: box(500, y, 40, h), pad: false });
    const model = board(
      [
        wall(240, 480),
        wall(760, 480),
        pad("R1.1", "A", 200, 500),
        pad("R2.1", "A", 800, 500),
        pad("R3.1", "B", 455, 400),
        pad("R4.1", "B", 455, 600)
      ],
      { layers: [1] }
    );
    const result = await routeBoard(model);
    expect(result.stats.ripUps).toBeGreaterThan(0);
    expect(result.openNets).toEqual([]);
    expect(smallestGap(model, result)).toBeGreaterThanOrEqual(5.99);
  });

  it("uses the larger spacing of a net with a rule of its own", async () => {
    const model = board(
      [
        pad("R1.1", "HV", 100, 500),
        pad("R2.1", "HV", 900, 500),
        pad("R3.1", "B", 500, 500),
        pad("R4.1", "B", 500, 560)
      ],
      { layers: [1] }
    );
    model.clearances = { ...model.clearances, tables: [table(6), table(60)], netTables: { HV: 1 } };
    const result = await routeBoard(model, { nets: ["HV"] });
    expect(result.routedNets).toEqual(["HV"]);
    expect(smallestGap(model, result)).toBeGreaterThanOrEqual(59.99);
  });

  it("reaches a copper zone with a via instead of a long track", async () => {
    const model = board([pad("C1.2", "GND", 200, 200), pad("C2.2", "GND", 800, 800)], {
      pours: [{ net: "GND", layer: 2, polygon: box(500, 500, 900, 900) }]
    });
    const result = await routeBoard(model);
    expect(result.openNets).toEqual([]);
    expect(result.vias).toHaveLength(2);
    expect(result.stats.trackLength).toBeLessThan(150);
  });

  it("stays out of keepouts, cut-outs and the edge of the board", async () => {
    const model = board([pad("R1.1", "A", 100, 500), pad("R2.1", "A", 900, 500)], {
      keepouts: [{ layer: ALL_LAYERS, polygon: box(400, 400, 80, 1000) }]
    });
    model.outline.push([...box(650, 500, 100, 300), [600, 350]]);
    const { tracks, openNets } = await routeBoard(model);
    expect(openNets).toEqual([]);
    const area = withBox({ ...pad("", "", 0, 0), points: box(400, 400, 80, 1000) });
    const hole = withBox({ ...pad("", "", 0, 0), points: box(650, 500, 100, 300) });
    for (const track of tracks) {
      const item = withBox({ ...pad("t", "A", 0, 0), points: track.points, closed: false, radius: track.width / 2 });
      expect(gapBetween(item, area)).toBeGreaterThan(0);
      expect(gapBetween(item, hole)).toBeGreaterThanOrEqual(5.99);
      expect(item.box[3]).toBeLessThanOrEqual(994.01);
    }
  });

  it("makes a track thinner when the asked width does not fit, and says so", async () => {
    const wall = (y: number, h: number): CopperItem =>
      pad(`wall${y}`, "", 500, y, { points: box(500, y, 40, h), pad: false });
    // The gap is 40 mil wide: 100 mil does not fit, 10 mil does.
    const model = board([wall(240, 480), wall(760, 480), pad("R1.1", "A", 100, 500), pad("R2.1", "A", 900, 500)], {
      layers: [1]
    });
    const result = await routeBoard(model, { netWidths: { A: 100 } });
    expect(result).toMatchObject({ openNets: [], narrowedNets: [{ net: "A", width: 10 }] });
  });

  it("reports the net that has no path", async () => {
    const model = board(
      [
        pad("wall", "", 500, 500, { points: box(500, 500, 40, 1000), pad: false }),
        pad("R1.1", "A", 100, 500),
        pad("R2.1", "A", 900, 500)
      ],
      {
        layers: [1]
      }
    );
    const result = await routeBoard(model);
    expect(result).toMatchObject({
      tracks: [],
      routedNets: [],
      openNets: [{ net: "A", groups: [["R1.1"], ["R2.1"]] }]
    });
  });

  it("needs a closed outline and a layer of the board", async () => {
    await expect(routeBoard(board([], { outline: [] }))).rejects.toThrow("closed outline");
    await expect(routeBoard(board([]), { layers: [15] })).rejects.toThrow("signal layer");
  });
});
