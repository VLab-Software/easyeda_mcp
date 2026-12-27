import { describe, expect, it } from "vitest";
import { comparePinNets, parseEasyEdaNetlist, type PadNets } from "./pinNets.js";

type Parts = Record<string, Record<string, string>>;

const netlistOf = (parts: Parts, props: Record<string, unknown> = {}): string =>
  JSON.stringify({
    version: "2.0.0",
    components: Object.fromEntries(
      Object.entries(parts).map(([designator, pins], i) => [
        `gge${i}`,
        {
          props: { Designator: designator, FootprintName: "R0603", ...props },
          pinInfoMap: Object.fromEntries(
            Object.entries(pins).map(([number, net]) => [number, { number, net, name: `P${number}` }])
          )
        }
      ])
    )
  });

const padsOf = (parts: Record<string, Record<string, string | string[]>>): PadNets =>
  new Map(
    Object.entries(parts).map(([designator, pads]) => [
      designator,
      new Map(Object.entries(pads).map(([number, net]) => [number, new Set([net].flat())]))
    ])
  );

const compare = (sch: Parts, pcb: Record<string, Record<string, string | string[]>>) =>
  comparePinNets(parseEasyEdaNetlist(netlistOf(sch))!, padsOf(pcb));

describe("parseEasyEdaNetlist", () => {
  it("does not take other content for an empty circuit", () => {
    for (const text of [undefined, "", "PROTEL NETLIST 2.0", "{broken", "{}"]) {
      expect(parseEasyEdaNetlist(text)).toBeUndefined();
    }
  });

  it("reads pins, footprints, repeated designators and parts kept off the board", () => {
    const netlist = parseEasyEdaNetlist(netlistOf({ r1: { 1: "GND" } }, { "Convert to PCB": "no" }))!;
    expect(netlist.components.get("R1")).toMatchObject({ designator: "r1", footprint: "R0603", onBoard: false });
    expect(parseEasyEdaNetlist(netlistOf({ R1: {}, r1: {} }))!.duplicates).toEqual(["r1"]);
  });
});

describe("comparePinNets", () => {
  const good: Parts = { R1: { 1: "VCC", 2: "SIG" }, U1: { 1: "SIG", 2: "GND", 3: "" }, C1: { 1: "VCC", 2: "GND" } };

  it("finds nothing on equal sides, with several pads on one pin", () => {
    const result = compare(good, { ...good, U1: { 1: "SIG", 2: ["GND"], 3: "" } });
    expect(result).toEqual({ comparedPins: 7, mismatches: [], renamedNets: [] });
  });

  it("finds two swapped pins although every net name exists on both sides", () => {
    const result = compare(good, { ...good, C1: { 1: "GND", 2: "VCC" } });
    expect(result.mismatches).toEqual([
      { pin: "C1.1", pinName: "P1", schematicNet: "VCC", pcbNet: "GND", problem: "wrong_net" },
      { pin: "C1.2", pinName: "P2", schematicNet: "GND", pcbNet: "VCC", problem: "wrong_net" }
    ]);
  });

  it("tells a renamed net from a wrong connection", () => {
    const result = compare(good, { ...good, R1: { 1: "VCC", 2: "$1N9" }, U1: { 1: "$1N9", 2: "GND", 3: "" } });
    expect(result.mismatches).toEqual([]);
    expect(result.renamedNets).toEqual([{ schematicNet: "SIG", pcbNet: "$1N9" }]);
  });

  it("names pins without a net on one side, pins without a pad and one wrong pad among several", () => {
    const result = compare(good, {
      R1: { 1: "", 2: "SIG" },
      U1: { 1: "SIG", 2: ["GND", "VCC"], 3: "GND" },
      C1: { 1: "VCC" }
    });
    expect(result.mismatches.map(({ pin, problem }) => [pin, problem])).toEqual([
      ["C1.2", "no_pad"],
      ["R1.1", "not_connected_on_pcb"],
      ["U1.2", "wrong_net"],
      ["U1.3", "connected_only_on_pcb"]
    ]);
  });

  it("reports a connected pad that the symbol does not have and ignores one without a net", () => {
    const result = compare({ J1: { 1: "GND" } }, { J1: { 1: "GND", 2: "", 3: "VCC" } });
    expect(result.mismatches).toEqual([
      { pin: "J1.3", schematicNet: "", pcbNet: "VCC", problem: "connected_only_on_pcb" }
    ]);
  });

  it("leaves out parts of one side only and repeated designators", () => {
    const netlist = parseEasyEdaNetlist(netlistOf({ R1: { 1: "A" }, r1: { 1: "B" }, R2: { 1: "A" } }))!;
    expect(comparePinNets(netlist, padsOf({ R1: { 1: "Z" }, R3: { 1: "Z" } }))).toMatchObject({
      comparedPins: 0,
      mismatches: []
    });
  });
});
