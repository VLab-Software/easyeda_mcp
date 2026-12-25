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
    const { apply } = await run(setup({ pcb_PrimitiveLine: { create } }), [track, track]);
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
});
