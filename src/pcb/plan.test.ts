import { describe, expect, it, vi } from "vitest";
import type { CopperItem, ShapeKind } from "./geometry.js";
import { preparePlacement, prepareRoutes } from "./plan.js";

const KINDS: ShapeKind[] = [
  "Track",
  "SMD Pad",
  "TH Pad",
  "Via",
  "Fill Region/Teardrop",
  "Slot Region",
  "Board Outline"
];
const base = { fresh: false, closed: false, layer: 1 };
const pad = (label: string, net: string, x: number, y: number): CopperItem => ({
  ...base,
  kind: "SMD Pad",
  net,
  label,
  pad: true,
  points: [[x, y]],
  radius: 20
});
const track = (id: string, net: string, y: number, extra: Partial<CopperItem> = {}): CopperItem => ({
  ...base,
  kind: "Track",
  net,
  label: id,
  id,
  points: [
    [200, y],
    [800, y]
  ],
  radius: 5,
  ...extra
});
const model = (items: CopperItem[], extra: object = {}): any => ({
  items,
  outline: [
    [
      [0, 0],
      [1000, 0],
      [1000, 1000],
      [0, 1000],
      [0, 0]
    ]
  ],
  keepouts: [],
  pours: [],
  layers: [1, 2],
  clearances: { kinds: KINDS, tables: [KINDS.map(() => KINDS.map(() => 6))], holeToHole: 12 },
  track: { min: 5, preferred: 10 },
  via: { diameter: 24, holeDiameter: 12 },
  netWidths: { A: 20 },
  parts: [],
  forbidden: [],
  pairNets: [],
  ruleSource: "default spacing rule of the board",
  notes: [],
  ...extra
});
function bridgeFor(board: any) {
  const call = vi.fn(async (method: string, _params?: any) =>
    method === "getPcbPlanModel"
      ? structuredClone(board)
      : { mutationId: "m1", confirmation: "CONFIRM", preview: { impact: "Apply." } }
  );
  return {
    bridge: { call } as any,
    call,
    planOf: () => call.mock.calls.find(([m]) => m === "preparePcbExternalImport")?.[1].plan
  };
}
const pads = [
  pad("R1.1", "A", 200, 200),
  pad("R2.1", "A", 800, 200),
  pad("R3.1", "B", 200, 600),
  pad("R4.1", "B", 800, 600)
];

describe("prepareRoutes", () => {
  it("stages the calculated routes with the width of the net rule", async () => {
    const { bridge, planOf } = bridgeFor(model(pads, { pairNets: ["B", "Z"] }));
    const result = await prepareRoutes(bridge, {}, 30_000);
    expect(
      new Set(
        planOf()
          .tracks.filter((t: any) => t.net === "A")
          .map((t: any) => t.width)
      )
    ).toEqual(new Set([20]));
    expect(result.mutationId).toBe("m1");
    expect(result.preview?.impact).toContain("Connected 2 net(s).");
    expect(result.preview?.impact).toMatch(/one by one.*: B\./);
    expect(result.preview?.calculation).toMatchObject({ routedNets: ["A", "B"], openNets: [] });
  });

  it("replaces only the unlocked routes of the chosen nets", async () => {
    const items = [
      ...pads,
      track("a1", "A", 200),
      track("a2", "A", 300, { arc: true }),
      track("a3", "A", 400, { locked: true }),
      track("b1", "B", 600),
      { ...track("v1", "A", 0), kind: "Via" as const, layer: 12, points: [[500, 200]] as any, radius: 12 }
    ];
    const { bridge, planOf } = bridgeFor(model(items));
    await prepareRoutes(bridge, { nets: ["A"], keepExistingRoutes: false }, 30_000);
    expect(planOf().remove).toEqual({ tracks: ["a1"], arcs: ["a2"], vias: ["v1"] });
  });

  it("refuses unknown nets and a board with nothing to route", async () => {
    await expect(prepareRoutes(bridgeFor(model(pads)).bridge, { nets: ["X"] }, 1)).rejects.toThrow("these nets: X");
    const done = bridgeFor(model([...pads, track("a", "A", 200), track("b", "B", 600)]));
    await expect(prepareRoutes(done.bridge, {}, 1)).rejects.toThrow("already connected");
    expect(done.planOf()).toBeUndefined();
  });
});

describe("an older extension", () => {
  it("is told apart from other errors", async () => {
    const failing = (message: string): any => ({ call: async () => Promise.reject(new Error(message)) });
    await expect(prepareRoutes(failing("Unsupported MCP bridge method: getPcbPlanModel"), {}, 1)).rejects.toThrow(
      "Install the current extension"
    );
    await expect(prepareRoutes(failing("offline"), {}, 1)).rejects.toThrow("offline");
  });
});

describe("preparePlacement", () => {
  it("stages the new positions and warns about tracks that stay behind", async () => {
    const part = (designator: string, x: number, net: string): object => ({
      designator,
      x,
      y: 500,
      rotation: 0,
      layer: 1,
      locked: false,
      box: [x - 20, 480, x + 20, 520],
      pads: [{ net, x, y: 500, through: false }]
    });
    const { bridge, planOf } = bridgeFor(
      model([track("a", "A", 500)], { parts: [part("R1", 100, "A"), part("R2", 900, "A")] })
    );
    const result = await preparePlacement(bridge, { keep: ["R1"] }, 30_000);
    expect(planOf().placements).toMatchObject([{ designator: "R2" }]);
    expect(planOf().placements[0].x).toBeLessThan(250);
    expect(result.preview?.impact).toContain("existing tracks do not follow");
  });
});
