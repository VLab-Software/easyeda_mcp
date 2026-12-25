import { describe, expect, it } from "vitest";
import { assertModifyApplied, collectModifyProperties, same } from "./modifyProperties.js";

describe("modify properties", () => {
  it("collects the named fields and lets explicit properties win", () => {
    const fields = { ...same("x", "y"), text: "content" };
    expect(collectModifyProperties("modifyText", { x: 1, text: "A", properties: { x: 2 } }, fields)).toEqual({
      x: 2,
      content: "A"
    });
  });

  it("refuses a change without any field", () => {
    expect(() => collectModifyProperties("modifyText", { primitiveId: "t" }, same("x"))).toThrow(/at least one field/);
  });

  it("fails when the editor ignored a value", () => {
    expect(() => assertModifyApplied("modifyText", { x: 5 }, { x: 1 })).toThrow(/did not take effect for: x/);
    expect(() => assertModifyApplied("modifyText", { x: 5 }, undefined)).toThrow(/did not apply/);
    expect(() => assertModifyApplied("modifyText", { x: 5 }, { x: 5.0001 })).not.toThrow();
  });
});
