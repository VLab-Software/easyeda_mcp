import { describe, expect, it, vi } from "vitest";
import { modifyPart, toPartProperties } from "./partProperties.js";

describe("part properties", () => {
  it("writes the value and unknown names as attributes, and keeps the properties of the part", () => {
    expect(toPartProperties({ designator: "R1", value: "10k", Tolerance: "1%", x: undefined })).toEqual({
      designator: "R1",
      otherProperty: { Value: "10k", Tolerance: "1%" }
    });
    expect(toPartProperties({ rotation: 90 })).toEqual({ rotation: 90 });
  });

  it("accepts a change that the editor applied, with an equivalent rotation", async () => {
    const part = {
      getState_Designator: () => "R1",
      getState_Rotation: () => 90,
      getState_OtherProperty: () => ({ Value: "10k", Type: "Resistor" })
    };
    const eda = { sch_PrimitiveComponent: { modify: vi.fn(), get: async () => part } } as any;
    await modifyPart(eda, "p1", { designator: "R1", rotation: 450, otherProperty: { Value: "10k" } });
  });

  it("names what the editor ignored, and fails when the part cannot be read back", async () => {
    const part = { designator: "R1", rotation: 0, otherProperty: { Value: "1k" } };
    const eda = { sch_PrimitiveComponent: { modify: vi.fn(), get: async () => part } } as any;
    await expect(
      modifyPart(eda, "p1", { designator: "R2", rotation: 90, otherProperty: { Value: "10k" } })
    ).rejects.toThrow(/did not apply designator, rotation, Value/);
    eda.sch_PrimitiveComponent.get = async () => undefined;
    await expect(modifyPart(eda, "p1", { designator: "R2" })).rejects.toThrow(/could not be read back/);
  });
});
