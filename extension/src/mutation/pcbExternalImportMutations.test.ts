import { describe, expect, it } from "vitest";
import {
  parseSpecctraSes,
  parseEasyEdaRouterJson,
  parseEasyEdaLayoutJson,
  parseDxf,
  resolveLayerId,
  validateAndParseExternalContent,
  preparePcbExternalImportMutation,
  executePcbExternalImportMutation
} from "./pcbExternalImportMutations.js";
import { extensionMutations } from "./mutationManager.js";

const sampleSes = `
(session test_board
  (base_design "test.dsn")
  (routes
    (resolution mm 1000)
    (network
      (net GND
        (wire (path TopLayer 250 10000 20000 15000 20000 15000 30000))
        (via round_0.6 15000 30000)
      )
      (net VCC
        (wire (path BottomLayer 500 0 0 10000 10000))
      )
    )
  )
)
`;

const sampleRouterJson = JSON.stringify({
  routes: [
    {
      net: "NET_CLK",
      layer: 1,
      width: 0.2,
      points: [
        { x: 10, y: 10 },
        { x: 20, y: 10 },
        { x: 20, y: 30 }
      ]
    }
  ],
  vias: [
    {
      net: "NET_CLK",
      x: 20,
      y: 30,
      diameter: 0.6,
      hole: 0.3
    }
  ]
});

const sampleLayoutJson = JSON.stringify({
  placements: [
    { designator: "U1", x: 25.4, y: 30.0, rotation: 90, layer: 1 },
    { designator: "C1", x: 15.0, y: 30.0, rotation: 0, layer: 1 }
  ]
});

const sampleDxf = `
0
SECTION
2
HEADER
0
ENDSEC
0
SECTION
2
ENTITIES
0
LINE
8
Border
10
0.0
20
0.0
11
50.0
21
0.0
0
LINE
8
Border
10
50.0
20
0.0
11
50.0
21
30.0
0
LWPOLYLINE
8
Border
70
1
10
0.0
20
0.0
10
0.0
20
30.0
10
50.0
20
30.0
0
ENDSEC
0
EOF
`;

describe("pcbExternalImportMutations", () => {
  describe("parsers", () => {
    it("parses Specctra SES routing files with correct unit scale, wire segments and vias", () => {
      const parsed = parseSpecctraSes(sampleSes);
      expect(parsed.format).toBe("specctra_ses");
      expect(parsed.tracks).toHaveLength(3); // (10,20)->(15,20), (15,20)->(15,30), and (0,0)->(10,10)
      expect(parsed.vias).toHaveLength(1);
      expect(parsed.nets).toContain("GND");
      expect(parsed.nets).toContain("VCC");

      const gndTrack1 = parsed.tracks[0];
      expect(gndTrack1.net).toBe("GND");
      expect(gndTrack1.layer).toBe(1);
      expect(gndTrack1.startX).toBe(10);
      expect(gndTrack1.startY).toBe(20);
      expect(gndTrack1.endX).toBe(15);
      expect(gndTrack1.endY).toBe(20);
      expect(gndTrack1.width).toBe(0.25);

      const via = parsed.vias[0];
      expect(via.net).toBe("GND");
      expect(via.x).toBe(15);
      expect(via.y).toBe(30);
    });

    it("parses EasyEDA router JSON format", () => {
      const parsed = parseEasyEdaRouterJson(sampleRouterJson);
      expect(parsed.format).toBe("easyeda_router_json");
      expect(parsed.tracks).toHaveLength(2);
      expect(parsed.vias).toHaveLength(1);
      expect(parsed.nets).toEqual(["NET_CLK"]);
      expect(parsed.tracks[0].width).toBe(0.2);
    });

    it("parses EasyEDA layout JSON format", () => {
      const parsed = parseEasyEdaLayoutJson(sampleLayoutJson);
      expect(parsed.format).toBe("easyeda_layout_json");
      expect(parsed.placements).toHaveLength(2);
      expect(parsed.placements[0]).toMatchObject({
        designator: "U1",
        x: 25.4,
        y: 30.0,
        rotation: 90,
        layer: 1
      });
    });

    it("parses DXF lines and LWPOLYLINE geometries and maps BoardOutline to layer 11", () => {
      expect(resolveLayerId("BoardOutline")).toBe(11);
      expect(resolveLayerId("Edge.Cuts")).toBe(11);
      expect(resolveLayerId("Border")).toBe(11);
      const parsed = parseDxf(sampleDxf);
      expect(parsed.format).toBe("dxf");
      expect(parsed.lines.length).toBeGreaterThanOrEqual(4);
      expect(parsed.lines[0].layer).toBe(11);
      expect(parsed.boundingBox.maxX).toBe(50.0);
      expect(parsed.boundingBox.maxY).toBe(30.0);
    });

    it("maps inner layers to copper and not to the silkscreen", () => {
      expect(resolveLayerId("inner1")).toBe(15);
      expect(resolveLayerId("In2.Cu")).toBe(16);
    });

    it("honours the unit given for JSON and the one a DXF declares", () => {
      const router = JSON.stringify({ routes: [{ net: "A", layer: 1, startX: 0, startY: 0, endX: 1000, endY: 0 }] });
      const track = validateAndParseExternalContent("easyeda_router_json", router, { unit: "mil" }).tracks[0];
      expect(track.endX).toBeCloseTo(25.4);
      expect(track.width).toBeCloseTo(0.25);

      const dxf = (unit: number) =>
        `0\nSECTION\n2\nHEADER\n9\n$INSUNITS\n70\n${unit}\n0\nSECTION\n2\nENTITIES\n0\nLINE\n8\n0\n10\n0\n20\n0\n11\n2\n21\n0\n`;
      expect(validateAndParseExternalContent("dxf", dxf(1)).lines[0].endX).toBeCloseTo(50.8);
      expect(validateAndParseExternalContent("dxf", dxf(4)).lines[0].endX).toBe(2);
    });

    it("validates and rejects corrupt or unsupported formats", () => {
      expect(() => validateAndParseExternalContent("specctra_ses", "not a ses file")).toThrow(
        "Invalid Specctra SES content"
      );
      expect(() => validateAndParseExternalContent("easyeda_router_json", "{ invalid json")).toThrow(
        "Failed to parse EasyEDA router JSON"
      );
      expect(() => validateAndParseExternalContent("dxf", "not a dxf file")).toThrow("Invalid DXF content");
      expect(() => validateAndParseExternalContent("" as any, "something")).toThrow("Unsupported external format");
    });
  });

  describe("preparePcbExternalImportMutation", () => {
    const mockPcbDoc = {
      documentType: 3,
      uuid: "pcb-doc-1",
      parentProjectUuid: "project-1",
      tabId: "pcb@project-1"
    };

    it("performs dry run validation without staging a mutation", async () => {
      const api = () => ({
        dmt_SelectControl: {
          getCurrentDocumentInfo: async () => mockPcbDoc
        }
      });

      const res = await preparePcbExternalImportMutation(api, {
        format: "specctra_ses",
        content: sampleSes,
        dryRunOnly: true
      });

      expect(res.dryRun).toBe(true);
      expect(res.valid).toBe(true);
      expect(res.preview).toBeDefined();
      expect((res.preview as any).tracksToCreate).toBe(3);
    });

    it("stages a 2-phase mutation with preview and confirmation phrase", async () => {
      const api = () => ({
        dmt_SelectControl: {
          getCurrentDocumentInfo: async () => mockPcbDoc
        },
        pcb_PrimitiveTrack: {
          getAll: async () => [{ primitiveId: "trk-1" }]
        },
        pcb_PrimitiveVia: {
          getAll: async () => []
        },
        pcb_PrimitiveComponent: {
          getAll: async () => [{ primitiveId: "u1" }]
        }
      });

      const res = await preparePcbExternalImportMutation(api, {
        format: "specctra_ses",
        content: sampleSes
      });

      expect(res.action).toBe("import_external");
      expect(res.mutationId).toBeDefined();
      expect(res.confirmation).toBe(`CONFIRM pcb:import_external ${res.mutationId}`);
      expect((res.preview as any).tracksToCreate).toBe(3);
      expect((res.preview as any).viasToCreate).toBe(1);

      // Verify staged in manager
      const record = extensionMutations.get(String(res.mutationId));
      expect(record.action).toBe("import_external");
    });

    it("rejects non-PCB document targets", async () => {
      const api = () => ({
        dmt_SelectControl: {
          getCurrentDocumentInfo: async () => ({
            documentType: 1, // schematic
            uuid: "sch-1",
            parentProjectUuid: "p-1"
          })
        }
      });

      await expect(
        preparePcbExternalImportMutation(api, {
          format: "specctra_ses",
          content: sampleSes
        })
      ).rejects.toThrow("External import requires an active PCB document.");
    });
  });

  describe("executePcbExternalImportMutation", () => {
    it("executes track and via creation and validates readback", async () => {
      const createdTracks: any[] = [];
      const createdVias: any[] = [];
      let totalTracks = 0;
      let totalVias = 0;

      const api = () => ({
        pcb_PrimitiveTrack: {
          create: async (trk: any) => {
            createdTracks.push(trk);
            totalTracks++;
            return `trk-${totalTracks}`;
          },
          getAll: async () => Array.from({ length: totalTracks }, (_, i) => ({ primitiveId: `trk-${i}` }))
        },
        pcb_PrimitiveVia: {
          create: async (net: string, x: number, y: number, holeDiameter: number, diameter: number) => {
            expect(typeof net).toBe("string");
            expect(typeof holeDiameter).toBe("number");
            expect(typeof diameter).toBe("number");
            createdVias.push({ net, x, y, holeDiameter, diameter });
            totalVias++;
            return `via-${totalVias}`;
          },
          getAll: async () => Array.from({ length: totalVias }, (_, i) => ({ primitiveId: `via-${i}` }))
        }
      });

      const parsed = parseSpecctraSes(sampleSes);
      const res = await executePcbExternalImportMutation(
        api,
        {
          action: "import_external",
          parsedData: parsed
        },
        { totalTracks: 0, totalVias: 0 }
      );

      expect(res.executed).toBe(true);
      expect(res.readback.createdTracksCount).toBe(3);
      expect(res.readback.createdViasCount).toBe(1);
      expect(createdTracks[0].net).toBe("GND");
      expect(createdVias[0].net).toBe("GND");
    });

    it("throws readback_incomplete if created primitives are not reflected in readback", async () => {
      const api = () => ({
        pcb_PrimitiveTrack: {
          create: async () => undefined, // silent fail without returned id
          getAll: async () => [] // unchanged count
        },
        pcb_PrimitiveVia: {
          create: async () => undefined,
          getAll: async () => []
        }
      });

      const parsed = parseSpecctraSes(sampleSes);
      await expect(
        executePcbExternalImportMutation(
          api,
          { action: "import_external", parsedData: parsed },
          { totalTracks: 0, totalVias: 0 }
        )
      ).rejects.toThrow("Readback verification failed");
    });

    it("uses positional pcb_PrimitiveLine.create for tracks fallback and DXF lines (#58)", async () => {
      const lineCalls: unknown[][] = [];
      const viaCalls: unknown[][] = [];

      const api = () => ({
        pcb_PrimitiveLine: {
          create: async (...args: unknown[]) => {
            lineCalls.push(args);
            return `line-${lineCalls.length}`;
          },
          getAll: async () => lineCalls.map((_, i) => ({ primitiveId: `line-${i + 1}` }))
        },
        pcb_PrimitiveVia: {
          create: async (...args: unknown[]) => {
            viaCalls.push(args);
            return `via-${viaCalls.length}`;
          },
          getAll: async () => viaCalls.map((_, i) => ({ primitiveId: `via-${i + 1}` }))
        }
      });

      const parsedSes = parseSpecctraSes(sampleSes);
      const sesRes = await executePcbExternalImportMutation(
        api,
        { action: "import_external", parsedData: parsedSes },
        { totalTracks: 0, totalVias: 0 }
      );
      expect(sesRes.executed).toBe(true);
      // Positional: (net, layer, startX, startY, endX, endY, lineWidth, false)
      // The file is in mm (10,20 to 15,20) and the canvas works in mil.
      const mil = (mm: number) => expect.closeTo(mm / 0.0254, 5);
      expect(lineCalls[0]).toEqual(["GND", 1, mil(10), mil(20), mil(15), mil(20), mil(0.25), false]);
      // Positional: (net, x, y, holeDiameter, diameter)
      expect(viaCalls[0]).toEqual(["GND", mil(15), mil(30), mil(0.3), mil(0.6)]);

      lineCalls.length = 0;
      const parsedDxf = parseDxf(sampleDxf, 1);
      for (const line of parsedDxf.lines) line.layer = 1;
      const dxfRes = await executePcbExternalImportMutation(api, { action: "import_external", parsedData: parsedDxf });
      expect(dxfRes.executed).toBe(true);
      expect(lineCalls[0][0]).toBe("");
      expect(lineCalls[0][6]).toBe(8);
      expect(lineCalls[0][7]).toBe(false);
    });

    it("calls pcb_PrimitiveComponent.modify with (primitiveId, properties) for layout placement imports", async () => {
      const modifyCalls: unknown[][] = [];
      const api = () => ({
        pcb_PrimitiveComponent: {
          getAll: async () => [
            {
              getState_PrimitiveId: () => "comp-u1",
              getState_Designator: () => "U1",
              getState_Rotation: () => 0,
              getState_Layer: () => 1
            }
          ],
          modify: async (...args: unknown[]) => {
            modifyCalls.push(args);
          }
        }
      });

      const parsed = parseEasyEdaLayoutJson(sampleLayoutJson);
      const res = await executePcbExternalImportMutation(api, { action: "import_external", parsedData: parsed });
      expect(res.executed).toBe(true);
      expect(res.readback.modifiedComponentsCount).toBe(1);
      expect(modifyCalls).toEqual([
        ["comp-u1", { x: expect.closeTo(1000, 5), y: expect.closeTo(30 / 0.0254, 5), rotation: 90, layer: 1 }]
      ]);
    });

    it("throws api_unavailable if track create method is not available", async () => {
      const api = () => ({}); // no pcb_PrimitiveTrack or pcb_PrimitiveLine
      const parsed = parseSpecctraSes(sampleSes);

      await expect(
        executePcbExternalImportMutation(api, { action: "import_external", parsedData: parsed })
      ).rejects.toThrow(
        "PCB track creation API (pcb_PrimitiveTrack.create / pcb_PrimitiveLine.create) is unavailable."
      );
    });

    it("draws a track already cut where a branch or a pad of the board touches it", async () => {
      const drawn: number[][] = [];
      const lines = [{ primitiveId: "old", net: "A", layer: 1, startX: 80, startY: 0, endX: 80, endY: 50 }];
      const eda = {
        pcb_PrimitivePad: { getAll: async () => [{ net: "A", layer: 12, x: 60, y: 0 }] },
        pcb_PrimitiveLine: {
          getAll: async () => [...lines, ...drawn],
          create: async (_net: string, _layer: number, ...ends: number[]) => {
            drawn.push(ends.slice(0, 4).map((value) => Math.round(value)));
            return `new-${drawn.length}`;
          }
        }
      };
      const tracks = [
        [0, 0, 100, 0],
        [30, 0, 30, 40]
      ].map(([a, b, c, d]) => ({
        net: "A",
        layer: 1,
        width: 10,
        points: [
          [a, b],
          [c, d]
        ] as Array<[number, number]>
      }));
      const prepared: any = await preparePcbExternalImportMutation(() => eda, {
        format: "calculated",
        plan: { tracks, remove: { tracks: ["old"], arcs: [], vias: [] } } as any
      });
      expect(prepared.preview.tracksToCreate).toBe(4);
      const { operation } = extensionMutations.get(prepared.mutationId) as any;
      await executePcbExternalImportMutation(() => eda, { ...operation, remove: undefined });
      expect(drawn).toEqual([
        [0, 0, 30, 0],
        [60, 0, 100, 0],
        [30, 0, 30, 40],
        [30, 0, 60, 0]
      ]);
    });
  });
});
