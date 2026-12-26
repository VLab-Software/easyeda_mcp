import { describe, expect, it, vi } from "vitest";
import { preparePcbBatchMutation } from "./pcbBatchMutations.js";
import { createActionHandlers } from "../handlers/actionHandlers.js";
import { DrcRules } from "../drcRules.js";

describe("pcbBatchMutations", () => {
  it("moves components, routes multi-segment tracks, places vias/pads/arcs/strings, and rebuilds copper in one batch", async () => {
    const modifyComp = vi.fn().mockResolvedValue(true);
    const createLine = vi.fn().mockResolvedValue({ getState_PrimitiveId: () => "trk-1" });
    const createVia = vi.fn().mockResolvedValue({ getState_PrimitiveId: () => "via-1" });
    const createPad = vi.fn().mockResolvedValue({ getState_PrimitiveId: () => "pad-1" });
    const createArc = vi.fn().mockResolvedValue({ getState_PrimitiveId: () => "arc-1" });
    const createString = vi.fn().mockResolvedValue({ getState_PrimitiveId: () => "str-1" });
    const rebuildAll = vi.fn().mockResolvedValue([]);

    const eda: Record<string, any> = {
      dmt_SelectControl: {
        getCurrentDocumentInfo: vi.fn().mockResolvedValue({ uuid: "pcb-1", name: "Board1", documentType: 3 })
      },
      pcb_PrimitiveComponent: {
        getAll: vi
          .fn()
          .mockResolvedValue([{ primitiveId: "c-r1", designator: "R1", x: 0, y: 0, rotation: 0, layer: 1 }]),
        modify: modifyComp
      },
      pcb_PrimitiveLine: { create: createLine },
      pcb_PrimitiveVia: { getAll: vi.fn().mockResolvedValue([]), create: createVia },
      pcb_PrimitivePad: { create: createPad },
      pcb_PrimitivePolyline: { create: createArc },
      pcb_MathPolygon: { createPolygon: (source: unknown[]) => ({ source }) },
      pcb_PrimitiveString: { create: createString },
      pcb_PrimitivePour: { rebuildAllCopperRegions: rebuildAll }
    };

    const prepared = await preparePcbBatchMutation(() => eda, {
      operations: [
        { type: "moveComponent", component: "R1", x: 1000, y: 500, rotation: 90 },
        { type: "createTrack", net: "VCC", layer: 1, points: [1000, 500, 1200, 500, 1200, 700], lineWidth: 12 },
        { type: "createVia", net: "VCC", x: 1200, y: 700, holeDiameter: 12, diameter: 24 },
        { type: "createPad", x: 100, y: 100, padNumber: "MH1", layer: 12 },
        {
          type: "createArc",
          net: "",
          layer: 3,
          startX: 0,
          startY: 0,
          endX: 100,
          endY: 100,
          arcAngle: 90,
          lineWidth: 6
        },
        { type: "createString", layer: 3, x: 500, y: 200, text: "REV 1.0" },
        { type: "rebuildCopper" }
      ]
    });

    const actions = createActionHandlers(() => eda, new DrcRules(() => eda));
    const applied = (await actions.confirmedAction({
      action: "mutation",
      confirmation: prepared.confirmation,
      params: { mutationId: prepared.mutationId }
    })) as Record<string, any>;

    expect(applied.status).toBe("applied");
    expect(applied.after).toMatchObject({
      totalOperations: 7,
      succeeded: 7,
      failed: 0
    });
    expect(modifyComp).toHaveBeenCalledWith("c-r1", { x: 1000, y: 500, rotation: 90 });
    // 2 segments from 3-point polyline
    expect(createLine).toHaveBeenCalledTimes(2);
    expect(createLine).toHaveBeenNthCalledWith(1, "VCC", 1, 1000, 500, 1200, 500, 12, false);
    expect(createLine).toHaveBeenNthCalledWith(2, "VCC", 1, 1200, 500, 1200, 700, 12, false);
    expect(createVia).toHaveBeenCalledWith("VCC", 1200, 700, 12, 24);
    expect(createPad).toHaveBeenCalledTimes(1);
    // The editor refuses arcs on the silkscreen, so they are drawn as polylines there.
    expect(createArc).toHaveBeenCalledWith("", 3, { source: [0, 0, "ARC", 90, 100, 100] }, 6, false);
    expect(createString).toHaveBeenCalledWith(3, 500, 200, "REV 1.0", "default", 45, 6, 3, 0, false, 0, false, false);
    expect(rebuildAll).toHaveBeenCalledTimes(1);
  });

  function setup(pcb: Record<string, any>): Record<string, any> {
    return {
      dmt_SelectControl: {
        getCurrentDocumentInfo: vi.fn().mockResolvedValue({ uuid: "pcb-1", name: "Board1", documentType: 3 })
      },
      ...pcb
    };
  }

  async function run(eda: Record<string, any>, operations: unknown[]) {
    const prepared = await preparePcbBatchMutation(() => eda, { operations });
    const actions = createActionHandlers(() => eda, new DrcRules(() => eda));
    return {
      prepared: prepared as Record<string, any>,
      apply: () =>
        actions.confirmedAction({
          action: "mutation",
          confirmation: prepared.confirmation,
          params: { mutationId: prepared.mutationId }
        }) as Promise<Record<string, any>>
    };
  }

  it("passes copper zone arguments in the official order", async () => {
    const create = vi.fn().mockResolvedValue({ getState_PrimitiveId: () => "pour-1" });
    const { apply } = await run(setup({ pcb_PrimitivePour: { create } }), [
      {
        type: "createCopperZone",
        net: "GND",
        layer: 1,
        polygon: [0, 0],
        pourName: "GND top",
        preserveSilos: true,
        pourFillMethod: "solid",
        lineWidth: 8
      }
    ]);
    await apply();
    expect(create).toHaveBeenCalledWith("GND", 1, [0, 0], "solid", true, "GND top", undefined, 8, false);
  });

  it("shows every operation in the preview", async () => {
    const operations = [{ type: "createTrack", net: "A", startX: 0, startY: 0, endX: 5, endY: 5 }];
    const { prepared } = await run(setup({}), operations);
    expect(prepared.preview.requestedAfter.operations).toEqual(operations);
  });

  it("reports what was already applied when the editor rejects a later operation", async () => {
    const create = vi
      .fn()
      .mockResolvedValueOnce({ getState_PrimitiveId: () => "trk-1" })
      .mockResolvedValueOnce(undefined);
    const track = { type: "createTrack", startX: 0, startY: 0, endX: 5, endY: 5 };
    const { apply } = await run(setup({ pcb_PrimitiveLine: { create } }), [track, { ...track, startX: 50 }]);
    await expect(apply()).rejects.toThrow(/operations\[1\].*NOT rolled back.*trk-1/);
  });

  it("reports the segments a failed multi-segment track left behind", async () => {
    const create = vi
      .fn()
      .mockResolvedValueOnce({ getState_PrimitiveId: () => "seg-1" })
      .mockResolvedValueOnce(undefined);
    const { apply } = await run(setup({ pcb_PrimitiveLine: { create } }), [
      { type: "createTrack", points: [0, 0, 10, 0, 10, 10] }
    ]);
    await expect(apply()).rejects.toThrow(/left behind: \["seg-1"\]/);
  });

  /** A board with a line list that grows as the batch draws. */
  function board(extra: Record<string, any> = {}) {
    const drawn: number[][] = [];
    const calls: string[] = [];
    const create = vi.fn(async (_net: string, _layer: number, ...place: number[]) => {
      calls.push("draw");
      drawn.push(place.slice(0, 4));
      return { getState_PrimitiveId: () => `t${drawn.length}` };
    });
    return { drawn, calls, create, eda: setup({ pcb_PrimitiveLine: { create, getAll: async () => [] }, ...extra }) };
  }

  it("draws tracks already cut at a branch and joined, so that one undo removes them", async () => {
    const { drawn, eda } = board();
    const track = { type: "createTrack", net: "A", layer: 1 };
    const { apply } = await run(eda, [
      { ...track, points: [0, 0, 50, 0] },
      { ...track, points: [30, 40, 30, 0] },
      { ...track, points: [50, 0, 100, 0] }
    ]);
    const { after } = await apply();
    expect(drawn).toEqual([
      [30, 40, 30, 0],
      [0, 0, 30, 0],
      [30, 0, 100, 0]
    ]);
    // A joined piece belongs to every operation that asked for a part of it.
    expect(after.results.map((r: any) => [r.index, r.ok, r.primitiveIds])).toEqual([
      [0, true, ["t2", "t3"]],
      [1, true, ["t1"]],
      [2, true, ["t3"]]
    ]);
    expect(after).toMatchObject({ succeeded: 3, failed: 0 });
  });

  it("does not join tracks that differ in width, lock, layer or net", async () => {
    const { drawn, eda } = board();
    const track = { type: "createTrack", net: "A", layer: 1, points: [0, 0, 50, 0] };
    const next = { ...track, points: [50, 0, 100, 0] };
    const { apply } = await run(eda, [
      track,
      { ...next, lineWidth: 20 },
      { ...track, layer: "BottomLayer" },
      { ...next, layer: "BottomLayer", primitiveLock: true },
      { ...next, net: "B" },
      { ...track, layer: "Inner1" }
    ]);
    const { after } = await apply();
    expect(drawn).toHaveLength(6);
    expect(after.results.map((r: any) => r.primitiveIds.length)).toEqual([1, 1, 1, 1, 1, 1]);
  });

  it("draws the tracks after the pads and moves of the batch, and before the copper is rebuilt", async () => {
    const calls: string[] = [];
    const { calls: draws, eda } = board({
      pcb_PrimitiveComponent: {
        getAll: async () => [{ primitiveId: "c1", designator: "R1", x: 0, y: 0, layer: 1 }],
        modify: async () => (calls.push(`move after ${draws.length}`), true)
      },
      pcb_PrimitivePour: { rebuildAllCopperRegions: async () => void calls.push(`rebuild after ${draws.length}`) }
    });
    const { apply } = await run(eda, [
      { type: "createTrack", net: "A", points: [0, 0, 50, 0] },
      { type: "moveComponent", component: "R1", x: 5, y: 5 },
      { type: "rebuildCopper" }
    ]);
    const { after } = await apply();
    expect(calls).toEqual(["move after 0", "rebuild after 1"]);
    expect(after.results.map((r: any) => r.index)).toEqual([0, 1, 2]);
  });

  it("goes on after a refused track when asked, and names the operation it belongs to", async () => {
    const create = vi
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce({ getState_PrimitiveId: () => "t2" });
    const track = { type: "createTrack", net: "A" };
    const eda = setup({ pcb_PrimitiveLine: { create } });
    const prepared = await preparePcbBatchMutation(() => eda, {
      stopOnError: false,
      operations: [
        { ...track, points: [0, 0, 50, 0] },
        { ...track, points: [0, 90, 50, 90] }
      ]
    });
    const actions = createActionHandlers(() => eda, new DrcRules(() => eda));
    const { after } = (await actions.confirmedAction({
      action: "mutation",
      confirmation: prepared.confirmation,
      params: { mutationId: prepared.mutationId }
    })) as Record<string, any>;
    expect(after).toMatchObject({ succeeded: 1, failed: 1 });
    expect(after.results).toMatchObject([
      { index: 0, ok: false },
      { index: 1, ok: true, primitiveIds: ["t2"] }
    ]);
  });

  it("refuses a segment with no length and explains one the editor throws on", async () => {
    const create = vi.fn().mockRejectedValue(new Error("Cannot read properties of undefined"));
    const eda = setup({ pcb_PrimitiveLine: { create } });
    await expect(run(eda, [{ type: "createTrack", points: [0, 0, 10, 0, 10, 0] }])).rejects.toThrow(/no length/);
    const { apply } = await run(eda, [{ type: "createTrack", points: [0, 0, 10, 0], layer: 99 }]);
    await expect(apply()).rejects.toThrow(/refused the segment \(0, 0\) to \(10, 0\) on layer 99/);
  });

  it("flips to the named side and refuses an unknown one", async () => {
    const modify = vi.fn().mockResolvedValue({});
    const component = { primitiveId: "c1", designator: "R1", x: 0, y: 0, layer: 1 };
    const eda = setup({ pcb_PrimitiveComponent: { getAll: async () => [component], modify } });
    await (await run(eda, [{ type: "flipComponent", component: "R1", layer: "BottomLayer" }])).apply();
    expect(modify).toHaveBeenCalledWith("c1", { layer: 2 });
    await expect(run(eda, [{ type: "flipComponent", component: "R1", layer: "Inner1" }])).rejects.toThrow(
      /top or bottom/
    );
  });

  it("rejects a via whose pad is not larger than its hole", async () => {
    await expect(run(setup({}), [{ type: "createVia", x: 0, y: 0, holeDiameter: 24, diameter: 24 }])).rejects.toThrow(
      /diameter > holeDiameter/
    );
  });

  /** A PCB with one designator text whose getters read the live state, as in the editor. */
  function withText(apply: (state: Record<string, any>, change: Record<string, any>) => void = Object.assign) {
    const state: Record<string, any> = { X: 10, Y: 20, Rotation: 180, FontSize: 31.5, ValueVisible: true };
    const text = {
      getState_PrimitiveId: () => "t1",
      getState_ParentPrimitiveId: () => "c1",
      getState_Key: () => "Designator",
      getState_Value: () => "R1",
      ...Object.fromEntries(Object.keys(state).map((key) => [`getState_${key}`, () => state[key]]))
    };
    const names: Record<string, string> = { x: "X", y: "Y", rotation: "Rotation", fontSize: "FontSize" };
    const modify = vi.fn(async (_id: string, change: Record<string, any>) => {
      apply(state, Object.fromEntries(Object.entries(change).map(([key, value]) => [names[key], value])));
    });
    const value = { ...text, getState_PrimitiveId: () => "t2", getState_Key: () => "Value" };
    const eda = setup({
      pcb_PrimitiveComponent: { getAll: async () => [{ primitiveId: "c1", designator: "R1", x: 0, y: 0, layer: 1 }] },
      pcb_PrimitiveAttribute: { getAll: vi.fn().mockResolvedValue([value, text]), modify }
    });
    return { eda, modify };
  }

  it("turns and resizes a designator text, showing the old values first and reading the new ones back", async () => {
    const { eda, modify } = withText();
    const { prepared, apply } = await run(eda, [
      { type: "modifyComponentText", component: "R1", x: 50, rotation: 0, fontSize: 39.37 }
    ]);
    expect(prepared.preview.before.componentTexts).toMatchObject([{ component: "R1", text: "R1", rotation: 180 }]);
    const applied = await apply();
    expect(modify).toHaveBeenCalledWith("t1", { x: 50, rotation: 0, fontSize: 39.37 });
    expect(applied.after.results[0]).toMatchObject({
      designator: "R1",
      before: { x: 10, rotation: 180 },
      after: { x: 50, y: 20, rotation: 0, fontSize: 39.37 }
    });
    expect(applied.progress).toEqual({ completed: 1, total: 1 });
  });

  it("fails when the editor ignores a text change, and refuses one without fields", async () => {
    const { apply } = await run(withText(() => undefined).eda, [
      { type: "modifyComponentText", component: "R1", rotation: 0 }
    ]);
    await expect(apply()).rejects.toThrow(/did not apply rotation/);
    await expect(run(withText().eda, [{ type: "modifyComponentText", component: "R1" }])).rejects.toThrow(
      /at least one/
    );
  });

  it("closes a zone outline given as points and fills in what the editor requires", async () => {
    const create = vi.fn().mockResolvedValue({ getState_PrimitiveId: () => "pour-1" });
    const eda = setup({
      pcb_PrimitivePour: { create },
      pcb_MathPolygon: { createPolygon: (source: unknown[]) => ({ source }) }
    });
    const zone = { type: "createCopperZone", net: "GND", polygon: [0, 0, 10, 0, 10, 10] };
    await (await run(eda, [zone])).apply();
    expect(create.mock.calls[0].slice(0, 5)).toEqual([
      "GND",
      1,
      { source: [0, 0, "L", 10, 0, 10, 10, 0, 0] },
      "solid",
      false
    ]);
    await expect(run(eda, [{ ...zone, net: "" }])).rejects.toThrow(/existing 'net'/);
  });
});
