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
    const rebuildAll = vi.fn().mockResolvedValue(true);

    const eda: Record<string, any> = {
      dmt_SelectControl: {
        getCurrentDocumentInfo: vi.fn().mockResolvedValue({ uuid: "pcb-1", name: "Board1", documentType: 3 })
      },
      pcb_PrimitiveComponent: {
        getAll: vi.fn().mockResolvedValue([
          { primitiveId: "c-r1", designator: "R1", x: 0, y: 0, rotation: 0, layer: 1 }
        ]),
        modify: modifyComp
      },
      pcb_PrimitiveLine: { create: createLine },
      pcb_PrimitiveVia: { getAll: vi.fn().mockResolvedValue([]), create: createVia },
      pcb_PrimitivePad: { create: createPad },
      pcb_PrimitiveArc: { create: createArc },
      pcb_PrimitiveString: { create: createString },
      pcb_PrimitivePour: { rebuildAll }
    };

    const prepared = await preparePcbBatchMutation(() => eda, {
      operations: [
        { type: "moveComponent", component: "R1", x: 1000, y: 500, rotation: 90 },
        { type: "createTrack", net: "VCC", layer: 1, points: [1000, 500, 1200, 500, 1200, 700], lineWidth: 12 },
        { type: "createVia", net: "VCC", x: 1200, y: 700, holeDiameter: 12, diameter: 24 },
        { type: "createPad", x: 100, y: 100, padNumber: "MH1", layer: 12 },
        { type: "createArc", net: "", layer: 3, startX: 0, startY: 0, endX: 100, endY: 100, arcAngle: 90, lineWidth: 6 },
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
    expect(createArc).toHaveBeenCalledTimes(1);
    expect(createString).toHaveBeenCalledTimes(1);
    expect(rebuildAll).toHaveBeenCalledTimes(1);
  });
});
