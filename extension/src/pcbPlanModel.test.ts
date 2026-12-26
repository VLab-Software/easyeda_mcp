import { describe, expect, it } from "vitest";
import { extensionMutations } from "./mutation/mutationManager.js";
import {
  executePcbExternalImportMutation,
  preparePcbExternalImportMutation
} from "./mutation/pcbExternalImportMutations.js";
import { readPcbPlanModel } from "./pcbPlanModel.js";

const spacing = (isSetDefault: boolean, value: number): object => ({
  isSetDefault,
  unit: "mil",
  row: ["Track"],
  tables: { 1: { content: [[value]] } }
});
const width = (isSetDefault: boolean, minValue: number, defaultValue: number): object => ({
  isSetDefault,
  unit: "mil",
  form: { data: { 1: { minValue, defaultValue } } }
});
const rules = {
  config: {
    Spacing: {
      "Safe Spacing": { normal: spacing(true, 6), high: spacing(false, 60) },
      "Other Spacing": { o: { isSetDefault: true, unit: "mil", form: { hole2Hole: 12 } } }
    },
    Physics: {
      Track: { normal: width(true, 5, 8), power: width(false, 10, 40) },
      "Via Size": {
        v: { isSetDefault: true, unit: "mil", form: { viaOuterdiameterDefault: 20, viaInnerdiameterDefault: 10 } }
      }
    }
  }
};
const usb = [90, 90, "L", 110, 90, 110, 130, 90, 130, 90, 90];
const list = (items: object[]): object => ({ getAll: async () => items });

function editor(extra: Record<string, unknown> = {}, bounds: Record<string, number[]> = {}): any {
  return {
    dmt_SelectControl: { getCurrentDocumentInfo: async () => ({ documentType: 3, uuid: "pcb", tabId: "pcb@p" }) },
    pcb_PrimitiveComponent: list([{ primitiveId: "c1", designator: "J1", x: 100, y: 100, rotation: 90, layer: 2 }]),
    pcb_PrimitivePad: list([
      { primitiveId: "c1p1", padNumber: "1", net: "A", layer: 2, x: 100, y: 110, rotation: 90, pad: ["POLYGON", usb] },
      {
        primitiveId: "tp",
        padNumber: "1",
        net: "A",
        layer: 12,
        x: 500,
        y: 500,
        pad: ["ELLIPSE", 60, 60],
        hole: ["ROUND", 30]
      }
    ]),
    pcb_PrimitiveLine: list([
      {
        primitiveId: "t1",
        net: "A",
        layer: 1,
        startX: 0,
        startY: 0,
        endX: 9,
        endY: 0,
        lineWidth: 8,
        primitiveLock: true
      }
    ]),
    pcb_Primitive: {
      getPrimitivesBBox: async ([id]: string[]) => {
        const box = bounds[id];
        return box && { minX: box[0], minY: box[1], maxX: box[2], maxY: box[3] };
      }
    },
    pcb_Layer: {
      getTheNumberOfCopperLayers: async () => 4,
      getAllLayers: async () => [
        { id: 15, type: "PLANE" },
        { id: 16, type: "SIGNAL" }
      ]
    },
    pcb_Drc: {
      getCurrentRuleConfiguration: async () => rules,
      getNetRules: async () => [
        { name: "A", "Safe Spacing": "high", Track: "power" },
        { name: "B", "Safe Spacing": "default", Track: "default" }
      ],
      getAllDifferentialPairs: async () => [{ name: "USB", positiveNet: "DP", negativeNet: "DN" }]
    },
    ...extra
  };
}

describe("readPcbPlanModel", () => {
  it("reads layers, rules, copper and parts", async () => {
    const model = await readPcbPlanModel(() => editor({}, { c1: [60, 60, 140, 140] }), {});
    expect(model).toMatchObject({
      layers: [1, 16, 2],
      track: { min: 5, preferred: 8 },
      via: { diameter: 20, holeDiameter: 10 },
      netWidths: { A: 40 },
      pairNets: ["DP", "DN"],
      notes: [expect.stringContaining("no usable outline")]
    });
    expect(model.clearances).toMatchObject({ netTables: { A: 1 }, holeToHole: 12 });
    expect(model.clearances.tables.map((table) => table[0][0])).toEqual([6, 60]);
    expect(model.items.find((item) => item.id === "t1")).toMatchObject({ kind: "Track", locked: true });
    expect(model.parts).toEqual([
      {
        designator: "J1",
        x: 100,
        y: 100,
        rotation: 90,
        layer: 2,
        locked: false,
        box: [60, 60, 140, 140],
        pads: [{ net: "A", x: 100, y: 110, through: false }]
      }
    ]);
    // The test point belongs to no part, so no part may be put on it.
    expect(model.forbidden).toMatchObject([{ layer: 12 }]);
  });

  it("keeps what it cannot read free, and refuses when it does not even know its size", async () => {
    const strange = list([
      { primitiveId: "p", padNumber: "7", net: "A", layer: 1, x: 0, y: 0, pad: ["POLYGON", ["C", 1]] }
    ]);
    const model = await readPcbPlanModel(() => editor({ pcb_PrimitivePad: strange }, { p: [-10, -20, 10, 20] }), {});
    expect(model.items.at(-1)).toMatchObject({ net: "", layer: 1, points: expect.arrayContaining([[10, 20]]) });
    expect(model.items.at(-1)?.pad).toBeUndefined();
    expect(model.notes.join()).toContain("not supported");
    await expect(readPcbPlanModel(() => editor({ pcb_PrimitivePad: strange }), {})).rejects.toMatchObject({
      code: "unsupported_shape"
    });
  });

  it("does not trust a polygon pad that the editor draws somewhere else", async () => {
    const model = await readPcbPlanModel(() => editor({}, { c1p1: [890, 890, 930, 910] }), {});
    expect(model.items.at(-1)).toMatchObject({ net: "", points: expect.arrayContaining([[930, 910]]) });
  });
});

describe("calculated plan", () => {
  const plan = { placements: [{ designator: "J1", x: 300, y: 400, rotation: 180 }] };
  const withModify = (apply: boolean): { eda: any; calls: any[] } => {
    const calls: any[] = [];
    const part: any = { primitiveId: "c1", designator: "J1", x: 100, y: 100, rotation: 90, layer: 2 };
    const eda = editor({
      pcb_PrimitiveComponent: {
        getAll: async () => [part],
        modify: async (_id: string, change: object) => {
          calls.push(change);
          if (apply) Object.assign(part, change);
        }
      }
    });
    return { eda, calls };
  };

  it("moves parts without changing their side, and checks where they ended", async () => {
    const { eda, calls } = withModify(true);
    const prepared: any = await preparePcbExternalImportMutation(() => eda, { format: "calculated", plan });
    expect(prepared.preview.placementsToApply).toBe(1);
    const { operation, before } = extensionMutations.get(prepared.mutationId) as any;
    const { readback } = await executePcbExternalImportMutation(() => eda, operation, before);
    expect(readback).toMatchObject({ modifiedComponentsCount: 1, verified: true });
    expect(calls).toHaveLength(1);
    expect(Object.keys(calls[0]).sort()).toEqual(["rotation", "x", "y"]);
    expect([calls[0].x, calls[0].y]).toEqual([expect.closeTo(300), expect.closeTo(400)]);
  });

  it("fails when the editor leaves a part where it was", async () => {
    const { eda } = withModify(false);
    const prepared: any = await preparePcbExternalImportMutation(() => eda, { format: "calculated", plan });
    const { operation, before } = extensionMutations.get(prepared.mutationId) as any;
    await expect(executePcbExternalImportMutation(() => eda, operation, before)).rejects.toMatchObject({
      code: "readback_incomplete"
    });
  });

  it("refuses values that are not numbers and an empty plan", async () => {
    const bad = { vias: [{ net: "A", x: Number.NaN, y: 0, diameter: 24, holeDiameter: 12 }] };
    await expect(
      preparePcbExternalImportMutation(() => editor(), { format: "calculated", plan: bad })
    ).rejects.toMatchObject({ code: "invalid_params" });
    await expect(preparePcbExternalImportMutation(() => editor(), { format: "calculated" })).rejects.toMatchObject({
      code: "empty_import"
    });
  });
});
