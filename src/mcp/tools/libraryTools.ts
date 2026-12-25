import * as z from "zod/v4";
import type { McpServer } from "@modelcontextprotocol/server";
import type { EditorClient } from "../../editor/EditorClient.js";
import { ok, fail } from "../toolResult.js";
import { DefaultTimeoutSchema, DocumentTargetSchema, registerReadTool } from "./common.js";

export function registerLibraryTools(server: McpServer, bridge: EditorClient): void {
  registerReadTool(server, bridge, {
    name: "easyeda_batch_lookup_devices",
    title: "Batch Lookup Devices by LCSC IDs or Queries",
    description:
      "Look up multiple devices in a single call via eda.lib_Device.getByLcscIds (by LCSC C-codes), batchSearchDevices (up to 100 queries), or searchByProperties.",
    method: "batchLookupDevices",
    inputSchema: {
      lcscIds: z.array(z.string().min(1)).max(200).optional(),
      allowMultiMatch: z.boolean().default(false),
      queries: z.array(z.record(z.string(), z.unknown())).max(100).optional(),
      uid: z.string().optional(),
      properties: z.record(z.string(), z.unknown()).optional(),
      libraryUuid: z.string().optional(),
      timeoutMs: DefaultTimeoutSchema.default(30_000)
    },
    summary: "Completed batch device library lookup."
  });

  registerReadTool(server, bridge, {
    name: "easyeda_list_libraries_and_cbbs",
    title: "List Libraries & Search CBBs / 3D / SPICE Models",
    description:
      "List EasyEDA Pro system, personal, project, and favorite libraries via eda.lib_LibrariesList, and optionally search Circuit Building Blocks (CBBs), 3D models, simulation models, symbols, or footprints.",
    method: "listLibrariesAndCbbs",
    inputSchema: {
      assetType: z.enum(["none", "cbb", "3d_model", "simulation_model", "symbol", "footprint"]).default("none"),
      query: z.string().optional(),
      libraryUuid: z.string().optional(),
      limit: z.number().int().min(1).max(200).default(50),
      timeoutMs: DefaultTimeoutSchema.default(30_000)
    },
    summary: "Fetched libraries and optional asset search results."
  });

  registerReadTool(server, bridge, {
    name: "easyeda_inspect_library_asset",
    title: "Inspect Symbol or Footprint Geometry & Render Preview",
    description:
      "Fetch metadata, exact bounding/pin/pad geometry, and optional rendered preview image for a symbol or footprint via eda.lib_Symbol / eda.lib_Footprint.",
    method: "inspectLibraryAsset",
    inputSchema: {
      assetType: z.enum(["symbol", "footprint"]),
      uuid: z.string().min(1),
      libraryUuid: z.string().optional(),
      subPartName: z.string().optional(),
      includeGeometry: z.boolean().default(true),
      includeRenderImage: z.boolean().default(false),
      timeoutMs: DefaultTimeoutSchema.default(30_000)
    },
    summary: "Inspected library symbol/footprint asset."
  });

  server.registerTool(
    "easyeda_prepare_library_wizard",
    {
      title: "Prepare IPC Footprint or Symbol Wizard Generation",
      description:
        "Stage IPC footprint or symbol generation on the active library editor canvas (replaces what is drawn there) via eda.lib_Footprint.generateFootprintByWizard or eda.lib_Symbol.generateSymbolByWizard (requires EDA v4.1.109+). Requires confirmation via easyeda_confirmed_action.",
      inputSchema: {
        wizardType: z.enum(["footprint", "symbol"]),
        wizardParams: z
          .record(z.string(), z.unknown())
          .describe(
            "Wizard fields, with sizes in mm. 'type' selects the wizard. Symbols: DIP, SIP or QFP with pin counts, such as {type:'DIP', pinsOnLeft:4, pinsOnRight:4}. Footprints: such as {type:'DIP', pins:8, pinPitch:2.54, leadSpan:7.62}. Omitted footprint fields use the wizard's defaults."
          ),
        target: DocumentTargetSchema.optional(),
        timeoutMs: DefaultTimeoutSchema.default(30_000)
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false
      }
    },
    async (args) => {
      try {
        const { timeoutMs, ...params } = args;
        const result = await bridge.call("prepareLibraryWizard", params, timeoutMs);
        return ok("Prepared library wizard generation mutation.", { result });
      } catch (error) {
        return fail(error);
      }
    }
  );

  server.registerTool(
    "easyeda_prepare_library_item",
    {
      title: "Prepare Custom Library Symbol, Footprint, or Device Creation",
      description:
        "Stage creating a new custom symbol (eda.lib_Symbol.create), PCB footprint (eda.lib_Footprint.create), or bound device (eda.lib_Device.create) in the personal or specified library. Automatically resolves personal library UUID when libraryUuid is omitted. Requires confirmation via easyeda_confirmed_action.",
      inputSchema: {
        action: z.enum(["createSymbol", "createFootprint", "createDevice"]),
        name: z.string().min(1).describe("Name of the new symbol, footprint, or device"),
        libraryUuid: z.string().min(1).optional().describe("Target library UUID (defaults to personal library)"),
        classification: z.union([z.array(z.string()), z.record(z.string(), z.unknown())]).optional(),
        symbolType: z
          .union([z.number(), z.string()])
          .optional()
          .describe("ELIB_SymbolType for createSymbol (default 2, COMPONENT)"),
        association: z
          .record(z.string(), z.unknown())
          .optional()
          .describe("For createDevice: { symbolUuid, footprintUuid, model3D, ... }"),
        description: z.string().optional(),
        property: z
          .record(z.string(), z.unknown())
          .optional()
          .describe("For createDevice: { designator, addIntoBom, addIntoPcb, manufacturer, supplierId, ... }"),
        otherProperty: z.record(z.string(), z.unknown()).optional(),
        openAfterCreate: z.boolean().default(false).describe("Open the created library item in the editor immediately"),
        timeoutMs: DefaultTimeoutSchema.default(30_000)
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false
      }
    },
    async (args) => {
      try {
        const { timeoutMs, ...params } = args;
        const result = await bridge.call("prepareLibraryItem", params, timeoutMs);
        return ok("Prepared custom library item creation mutation.", { result });
      } catch (error) {
        return fail(error);
      }
    }
  );

  server.registerTool(
    "easyeda_prepare_symbol_pin",
    {
      title: "Prepare Custom Symbol Pin Mutation",
      description:
        "Stage creating (single or batch up to 200 pins), modifying, or deleting pins in the active Symbol Editor via eda.sch_PrimitivePin. Requires confirmation via easyeda_confirmed_action.",
      inputSchema: {
        action: z.enum(["createPin", "createPins", "modifyPin", "deletePin"]),
        x: z.number().optional().describe("Pin X coordinate (for createPin)"),
        y: z.number().optional().describe("Pin Y coordinate (for createPin)"),
        pinNumber: z.string().optional().describe("Pin number (for createPin)"),
        pinName: z.string().optional().describe("Pin name (for createPin)"),
        rotation: z.number().optional().describe("Pin rotation in degrees: 0, 90, 180, 270"),
        pinLength: z.number().positive().optional(),
        pinColor: z.string().optional(),
        pinShape: z.union([z.string(), z.number()]).optional(),
        pinType: z.union([z.string(), z.number()]).optional(),
        pins: z
          .array(
            z.object({
              x: z.number(),
              y: z.number(),
              pinNumber: z.string().min(1),
              pinName: z.string().optional(),
              rotation: z.number().optional(),
              pinLength: z.number().positive().optional(),
              pinColor: z.string().optional(),
              pinShape: z.union([z.string(), z.number()]).optional(),
              pinType: z.union([z.string(), z.number()]).optional()
            })
          )
          .max(200)
          .optional()
          .describe("Batch pin list for action='createPins'"),
        primitiveId: z.string().min(1).optional(),
        primitiveIds: z.array(z.string().min(1)).optional(),
        properties: z.record(z.string(), z.unknown()).optional(),
        target: DocumentTargetSchema.optional(),
        timeoutMs: DefaultTimeoutSchema.default(30_000)
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false
      }
    },
    async (args) => {
      try {
        const { timeoutMs, ...params } = args;
        const result = await bridge.call("prepareSymbolPin", params, timeoutMs);
        return ok("Prepared symbol pin mutation.", { result });
      } catch (error) {
        return fail(error);
      }
    }
  );
}
