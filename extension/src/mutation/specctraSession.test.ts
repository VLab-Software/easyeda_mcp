import { describe, expect, it } from "vitest";
import { parseSpecctraSes, preparePcbExternalImportMutation } from "./pcbExternalImportMutations.js";

// The parts are at (500, 500) and (900, 500) mil on the board; the exported file uses the board corner as its origin.
const session = (options: { x2?: number; layer?: string; placement?: boolean } = {}) => `
(session PCB1
  (base_design PCB1)
  ${
    options.placement === false
      ? ""
      : `(placement (resolution mil 1000)
    (component R0402 (place R1 300000 1100000 front 180))
    (component R0603 (place R2 ${options.x2 ?? 700000} 1100000 front 180)))`
  }
  (was_is)
  (routes (resolution mil 1000)
    (parser (string_quote ") (space_in_quoted_tokens on) (host_cad "EasyEDA Pro"))
    (library_out
      (padstack "Via 0" (shape (circle TopLayer 20000 0 0)) (shape (circle BottomLayer 24000 0 0)) (attach off)))
    (network_out
      (net "NET (A) 1"
        (wire (path ${options.layer ?? "TopLayer"} 10000 317000 1100000 500000 1100000 600000 1200000) (type route))
        (wire (circle TopLayer 5000 0 0))
        (via "Via 0" 600000 1200000)))))
`;

const api = () => ({
  dmt_SelectControl: {
    getCurrentDocumentInfo: async () => ({ documentType: 3, uuid: "pcb", parentProjectUuid: "p", tabId: "pcb@p" })
  },
  pcb_PrimitiveComponent: {
    getAll: async () => [
      { primitiveId: "1", designator: "R1", x: 500, y: 500 },
      { primitiveId: "2", designator: "R2", x: 900, y: 500 }
    ]
  },
  pcb_Net: { getAllNetsName: async () => ["NET (A) 1"] }
});
const dryRun = async (content: string): Promise<any> =>
  (await preparePcbExternalImportMutation(api, { format: "specctra_ses", content, dryRunOnly: true })).preview;

describe("Specctra session import", () => {
  it("reads quoted names, via sizes, and the lone quote of the parser section", () => {
    const parsed = parseSpecctraSes(session());
    expect(parsed.nets).toEqual(["NET (A) 1"]);
    expect(parsed.tracks).toHaveLength(2);
    expect(parsed.tracks[0]).toMatchObject({ layer: 1, width: 0.254 });
    expect(parsed.vias[0].diameter).toBeCloseTo(0.6096);
    expect(parsed.vias[0].hole).toBeCloseTo(0.3048);
  });

  it("moves the routes to where the parts of the board are", async () => {
    const { boundingBox, impact } = await dryRun(session());
    // 317 + 200 and 600 + 200 mil, 1100 - 600 and 1200 - 600 mil.
    expect(boundingBox.minX / 0.0254).toBeCloseTo(517);
    expect(boundingBox.maxX / 0.0254).toBeCloseTo(800);
    expect(boundingBox.minY / 0.0254).toBeCloseTo(500);
    expect(boundingBox.maxY / 0.0254).toBeCloseTo(600);
    expect(impact).toContain("1 wire(s) of the file are not paths");
  });

  it("refuses a file whose parts have moved since the export", async () => {
    await expect(dryRun(session({ x2: 750000 }))).rejects.toMatchObject({ code: "placement_mismatch" });
  });

  it("warns when the position cannot be checked, and never guesses an unknown layer", async () => {
    expect((await dryRun(session({ placement: false }))).warnings[0]).toContain("could not be checked");
    expect(() => parseSpecctraSes(session({ layer: "Signal7" }))).toThrow("Signal7");
    expect(parseSpecctraSes(session({ layer: "Signal7" }), { Signal7: 16 }).tracks[0].layer).toBe(16);
  });

  it("does not draw again the routes that were already on the board", async () => {
    const line = (startX: number, startY: number, endX: number, endY: number) => ({
      net: "NET (A) 1",
      layer: 1,
      startX,
      startY,
      endX,
      endY
    });
    const board = {
      ...api(),
      // The first is in the file, drawn the other way round. The second is not in the file.
      pcb_PrimitiveLine: { getAll: async () => [line(700, 500, 517, 500), line(0, 0, 50, 0)] },
      pcb_PrimitiveVia: { getAll: async () => [{ net: "NET (A) 1", x: 800, y: 600 }] }
    };
    const { preview } = (await preparePcbExternalImportMutation(() => board, {
      format: "specctra_ses",
      content: session(),
      dryRunOnly: true
    })) as any;
    expect(preview).toMatchObject({ tracksToCreate: 1, viasToCreate: 0 });
    expect(preview.warnings.join()).toMatch(/2 route.*already on the board.*1 other track/);
  });

  it("refuses a file that was cut short", () => {
    expect(() => parseSpecctraSes(session().slice(0, 400))).toThrow("ends too early");
  });
});
