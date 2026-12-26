import { describe, expect, it } from "vitest";
import { raiseClassClearances, withBoardClearances } from "./specctraDesign.js";

const block = (net: string, clearance: number) =>
  `(class ${net} ${net}\n  (circuit (use_via via0))\n  (rule (width 10) (clearance ${clearance})))\n`;
const design = (classes: string, unit = "mil") =>
  `(pcb "B"\n (unit ${unit})\n (structure (rule (width 10) (clearance 6.03)))\n (network\n${classes} )\n)`;
const table = (isSetDefault: boolean, mm: number) => ({
  isSetDefault,
  unit: "mm",
  row: ["Track", "SMD Pad", "TH Pad", "Via"],
  tables: { 1: { content: [[mm], [mm, mm], [mm, mm, mm], [mm, mm, mm, mm]] } }
});

describe("clearances of an exported DSN", () => {
  it("raises the classes that are too small and leaves the rest of the file as it was", () => {
    const source = design(block("GND", 4.02) + block('"NET (A) 1"', 4.02) + block("HV", 40));
    const { dsn, raised } = raiseClassClearances(source, () => 6);
    expect(raised).toEqual(["GND", "NET (A) 1"]);
    expect(dsn).toBe(design(block("GND", 6) + block('"NET (A) 1"', 6) + block("HV", 40)));
  });

  it("follows the unit of the file", () => {
    expect(raiseClassClearances(design(block("GND", 0.1), "mm"), () => 6).dsn).toContain("(clearance 0.153)");
    expect(raiseClassClearances(design(block("GND", 0.2), "mm"), () => 6).raised).toEqual([]);
  });

  it("uses the own spacing rule of a net, and changes nothing when the rules cannot be read", async () => {
    const file = new File([design(block("GND", 4.02) + block("HV", 4.02))], "b.dsn");
    const eda = {
      pcb_Drc: {
        getCurrentRuleConfiguration: async () => ({
          config: { Spacing: { "Safe Spacing": { normal: table(true, 0.1524), high: table(false, 1.016) } } }
        }),
        getNetRules: async () => [
          { name: "GND", "Safe Spacing": "default" },
          { name: "HV", "Safe Spacing": "high" }
        ]
      }
    };
    const { file: result, raised } = await withBoardClearances(eda, file);
    const text = await result.text();
    expect(raised).toEqual(["GND", "HV"]);
    expect(result.name).toBe("b.dsn");
    expect(text).toMatch(/class GND[^]*clearance 6(\.001)?\)[^]*class HV[^]*clearance 40(\.001)?\)/);
    expect((await withBoardClearances({}, file)).file).toBe(file);
  });
});
