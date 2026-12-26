import { describe, expect, it, vi } from "vitest";
import { createActionHandlers } from "../handlers/actionHandlers.js";
import { DrcRules } from "../drcRules.js";
import { preparePcbBatchMutation } from "./pcbBatchMutations.js";
import { preparePcbTrackViaMutation } from "./pcbTrackViaMutations.js";

function board() {
  const line = (primitiveId: string, net: string, startX: number, endX: number, extra = {}) => ({
    primitiveId,
    net,
    layer: 1,
    startX,
    startY: 100,
    endX,
    endY: 100,
    lineWidth: 10,
    primitiveLock: false,
    ...extra
  });
  const store = {
    pcb_PrimitiveLine: [
      line("t1", "A", 100, 200),
      line("t2", "A", 200, 300),
      line("t3", "B", 100, 300, { startY: 300, endY: 300 })
    ],
    pcb_PrimitiveArc: [{ ...line("arc1", "B", 400, 500), arcAngle: 90 }],
    pcb_PrimitiveVia: [
      { primitiveId: "v1", net: "B", x: 300, y: 300, diameter: 24, holeDiameter: 12, primitiveLock: false }
    ]
  } as Record<string, any[]>;
  const table = (name: string) => ({
    getAll: vi.fn(async () => store[name].map((item) => ({ ...item }))),
    modify: vi.fn(async (id: string, changes: object) => {
      const item = store[name].find((entry) => entry.primitiveId === id);
      return item && Object.assign(item, changes);
    }),
    delete: vi.fn(async (ids: string[]) => {
      store[name] = store[name].filter((item) => !ids.includes(item.primitiveId));
      return true;
    })
  });
  const pad = (primitiveId: string, net: string, x: number, y: number) => ({
    primitiveId,
    net,
    layer: 1,
    x,
    y,
    rotation: 0,
    padNumber: "1",
    pad: ["RECT", 20, 20, 0]
  });
  const eda: Record<string, any> = {
    dmt_SelectControl: { getCurrentDocumentInfo: async () => ({ uuid: "pcb-1", documentType: 3 }) },
    pcb_PrimitiveLine: table("pcb_PrimitiveLine"),
    pcb_PrimitiveArc: table("pcb_PrimitiveArc"),
    pcb_PrimitiveVia: table("pcb_PrimitiveVia"),
    pcb_PrimitiveComponent: {
      getAll: async () => [
        { primitiveId: "c1", designator: "R1", x: 100, y: 100, rotation: 0, layer: 1 },
        { primitiveId: "c2", designator: "R2", x: 300, y: 100, rotation: 0, layer: 1 },
        { primitiveId: "c3", designator: "R3", x: 200, y: 200, rotation: 0, layer: 1 }
      ]
    },
    pcb_PrimitivePad: {
      getAll: async () => [pad("c1e1", "A", 100, 100), pad("c2e1", "A", 300, 100), pad("c3e1", "C", 200, 200)]
    }
  };
  const actions = createActionHandlers(() => eda, new DrcRules(() => eda));
  return {
    eda,
    store,
    prepare: (operations: unknown[]) =>
      preparePcbBatchMutation(() => eda, { operations }) as Promise<Record<string, any>>,
    apply: (prepared: Record<string, any>) =>
      actions.confirmedAction({
        action: "mutation",
        confirmation: prepared.confirmation,
        params: { mutationId: prepared.mutationId }
      }) as Promise<Record<string, any>>
  };
}

describe("batch edits of tracks and vias", () => {
  it("shows the current values, changes tracks and vias, deletes arcs and reads everything back", async () => {
    const { prepare, apply, store } = board();
    const prepared = await prepare([
      { type: "modifyTrack", primitiveId: "t1", lineWidth: 20 },
      { type: "modifyVia", primitiveId: "v1", x: 320, diameter: 30 },
      { type: "deleteTrack", primitiveIds: ["t3", "arc1"] }
    ]);
    expect(prepared.preview.before.editedRoutes).toHaveLength(4);
    expect(prepared.preview.before.editedRoutes[0]).toMatchObject({ primitiveId: "t1", lineWidth: 10 });
    const applied = await apply(prepared);
    expect(applied.status).toBe("applied");
    expect(applied.after.results[0]).toMatchObject({ before: { lineWidth: 10 }, after: { lineWidth: 20 } });
    expect(applied.after.results[2].deletedIds).toEqual(["t3", "arc1"]);
    expect(store.pcb_PrimitiveLine.map((item) => item.primitiveId)).toEqual(["t1", "t2"]);
    expect(store.pcb_PrimitiveArc).toEqual([]);
    expect(store.pcb_PrimitiveVia[0]).toMatchObject({ x: 320, diameter: 30, holeDiameter: 12 });
  });

  it("draws a track again when its new place meets others of its net, and reports the ids on the board", async () => {
    const { prepare, apply, store, eda } = board();
    let made = 0;
    eda.pcb_PrimitiveLine.create = vi.fn(async (net, layer, startX, startY, endX, endY, lineWidth, primitiveLock) => {
      const item = { primitiveId: `n${++made}`, net, layer, startX, startY, endX, endY, lineWidth, primitiveLock };
      store.pcb_PrimitiveLine.push(item);
      return item;
    });
    // t3 changes to net A and crosses the end of t1, which is also the start of t2.
    const place = { net: "A", startX: 200, startY: 0, endX: 200, endY: 200 };
    const cut = await apply(await prepare([{ type: "modifyTrack", primitiveId: "t3", ...place }]));
    expect(cut.after.results[0]).toMatchObject({ primitiveIds: ["n1", "n2"], after: { net: "A", primitiveId: "n1" } });
    expect(eda.pcb_PrimitiveLine.modify).not.toHaveBeenCalled();
    expect(store.pcb_PrimitiveLine.map((item) => item.primitiveId)).toEqual(["t1", "t2", "n1", "n2"]);

    // A free place keeps the track and its id.
    const free = await apply(await prepare([{ type: "modifyTrack", primitiveId: "t2", startY: 500, endY: 500 }]));
    expect(free.after.results[0]).toMatchObject({ primitiveId: "t2" });
    expect(made).toBe(2);
  });

  it("reports the joined track when the editor adds a new track to an old one", async () => {
    const { prepare, apply, store, eda } = board();
    eda.pcb_PrimitiveLine.create = vi.fn(async () => {
      store.pcb_PrimitiveLine[2] = { ...store.pcb_PrimitiveLine[2], primitiveId: "joined", endX: 400 };
      return { primitiveId: "gone" };
    });
    const applied = await apply(await prepare([{ type: "createTrack", net: "B", points: [300, 300, 400, 300] }]));
    expect(applied.after.results[0].primitiveIds).toEqual(["joined"]);
  });

  it("refuses the batch when a track changed after the preview", async () => {
    const { prepare, apply, store, eda } = board();
    const prepared = await prepare([{ type: "deleteTrack", primitiveId: "t1" }]);
    store.pcb_PrimitiveLine[0].endX = 250;
    await expect(apply(prepared)).rejects.toMatchObject({ code: "stale_mutation" });
    expect(eda.pcb_PrimitiveLine.delete).not.toHaveBeenCalled();
  });

  it("refuses missing, locked, repeated and empty edits", async () => {
    const { prepare, store } = board();
    store.pcb_PrimitiveLine[1].primitiveLock = true;
    await expect(prepare([{ type: "deleteTrack", primitiveIds: ["t1", "nope"] }])).rejects.toThrow(/nope/);
    await expect(prepare([{ type: "deleteTrack", primitiveId: "t2" }])).rejects.toMatchObject({
      code: "primitive_locked"
    });
    await expect(prepare([{ type: "modifyTrack", primitiveId: "t2", primitiveLock: false }])).resolves.toBeTruthy();
    await expect(prepare([{ type: "modifyTrack", primitiveId: "t1" }])).rejects.toThrow(/at least one/);
    await expect(prepare([{ type: "modifyTrack", primitiveId: "t1", layer: 3 }])).rejects.toThrow(/copper layer/);
    await expect(prepare([{ type: "modifyVia", primitiveId: "v1", holeDiameter: 24 }])).rejects.toThrow(/hole/);
    await expect(
      prepare([
        { type: "modifyTrack", primitiveId: "t1", net: "B" },
        { type: "deleteTrack", primitiveId: "t1" }
      ])
    ).rejects.toThrow(/more than once/);
  });

  it("reports a change that the editor ignored", async () => {
    const { prepare, apply, eda } = board();
    eda.pcb_PrimitiveLine.modify = vi.fn(async () => ({ primitiveId: "t1" }));
    const prepared = await prepare([{ type: "modifyTrack", primitiveId: "t1", lineWidth: 20 }]);
    await expect(apply(prepared)).rejects.toThrow(/did not apply lineWidth/);
  });
});

describe("routing check in the preview", () => {
  it("says which net a deletion opens", async () => {
    const { prepare } = board();
    const { check, preview } = await prepare([{ type: "deleteTrack", primitiveId: "t2" }]);
    expect(check.openNets).toEqual([{ net: "A", islands: 2, islandsBefore: 1, groups: [["R1.1"], ["R2.1"]] }]);
    expect(preview.impact).toContain("1 of them opened by this change");
  });

  it("follows edited tracks and moved components to their new place", async () => {
    const { prepare } = board();
    const moved = await prepare([{ type: "modifyTrack", primitiveId: "t1", startY: 200, endY: 200 }]);
    expect(moved.check.violations[0].between).toContain("R3.1");
    const onTrack = await prepare([{ type: "moveComponent", component: "R3", x: 200, y: 105 }]);
    expect(onTrack.check.violations.map((item: any) => item.between).flat()).toContain("R3.1");
    // Where the pads of a turned part go is not known, so its net is not reported as open.
    const flipped = (await prepare([{ type: "flipComponent", component: "R1" }])).check;
    expect(flipped.notChecked.join()).toMatch(/R1.*net A/);
    expect(flipped).toMatchObject({ openNets: [], looseCopper: [] });
  });

  it("also checks a single track, and never blocks a preview when the board cannot be read", async () => {
    const { eda, prepare } = board();
    const single = (await preparePcbTrackViaMutation(() => eda, {
      entity: "track",
      action: "create",
      net: "A",
      layer: 1,
      startX: 200,
      startY: 100,
      endX: 200,
      endY: 200
    })) as Record<string, any>;
    expect(single.check.violations[0].between).toContain("R3.1");
    expect(single.preview.impact).toContain("1 spacing violation");
    eda.pcb_PrimitivePad.getAll = async () => Promise.reject(new Error("no pads"));
    const failed = await prepare([{ type: "createTrack", net: "A", points: [0, 0, 50, 0] }]);
    expect(failed.check).toEqual({ state: "unavailable", reason: "no pads" });
    expect(failed.preview.impact).toContain("could not run");
  });
});
