import * as z from "zod/v4";
import type { McpServer } from "@modelcontextprotocol/server";
import type { EditorClient } from "../../editor/EditorClient.js";
import { ok, fail } from "../toolResult.js";
import { DefaultTimeoutSchema, DocumentTargetSchema, registerReadTool } from "./common.js";

export function registerPcbAdvancedTools(server: McpServer, bridge: EditorClient): void {
  registerReadTool(server, bridge, {
    name: "easyeda_get_pcb_stackup",
    title: "Get PCB Physical Stackup",
    description:
      "Inspect the active PCB physical layer stackup (copper thickness, dielectric thickness, material, dielectric constant Er, copper layer count) via eda.pcb_Layer.getStackup and getCurrentPhysicalStackingConfiguration.",
    method: "getPcbStackup",
    inputSchema: {
      includeAllConfigurations: z.boolean().default(false),
      target: DocumentTargetSchema.optional(),
      timeoutMs: DefaultTimeoutSchema.default(15_000)
    },
    summary: "Fetched PCB physical stackup configuration."
  });

  registerReadTool(server, bridge, {
    name: "easyeda_run_pcb_dfm",
    title: "Run Native PCB DFM Check",
    description:
      "Check DFM availability and execute native Design for Manufacturing (DFM) checks via eda.pcb_Dfm (EDA v4.1.93+). Gracefully reports unavailability on builds where DFM is not enabled.",
    method: "runPcbDfm",
    inputSchema: {
      rules: z.array(z.string().min(1)).optional(),
      includeRules: z.boolean().default(true),
      rulesOnly: z.boolean().default(false),
      target: DocumentTargetSchema.optional(),
      timeoutMs: DefaultTimeoutSchema.default(60_000)
    },
    summary: "Completed PCB DFM inspection."
  });

  registerReadTool(server, bridge, {
    name: "easyeda_get_pcb_annotations",
    title: "Get PCB Silkscreen Strings, Dimensions & Fills",
    description:
      "Inspect PCB silkscreen/copper text strings (eda.pcb_PrimitiveString), mechanical dimensions (eda.pcb_PrimitiveDimension), solid fills (eda.pcb_PrimitiveFill), and images (eda.pcb_PrimitiveImage). Set includeComponentTexts to list the designator texts of the components with position, rotation, size and bounds; change them with modifyComponentText in easyeda_prepare_pcb_batch.",
    method: "getPcbAnnotations",
    inputSchema: {
      layer: z.union([z.number(), z.string()]).optional(),
      net: z.string().optional(),
      includeStrings: z.boolean().default(true),
      includeDimensions: z.boolean().default(true),
      includeFills: z.boolean().default(true),
      includeImages: z.boolean().default(true),
      includeComponentTexts: z.boolean().default(false),
      component: z.string().optional().describe("Only the texts of this component"),
      textKey: z.string().optional().describe("Attribute name, default Designator"),
      includeRaw: z.boolean().default(false),
      limit: z.number().int().min(1).max(1000).default(200),
      target: DocumentTargetSchema.optional(),
      timeoutMs: DefaultTimeoutSchema.default(30_000)
    },
    summary: "Fetched PCB annotations (strings, dimensions, fills, images)."
  });

  server.registerTool(
    "easyeda_prepare_pcb_layer",
    {
      title: "Prepare PCB Layer Configuration Mutation",
      description:
        "Stage a PCB layer configuration change (copper layer count, visibility, lock/unlock, add/remove custom layer, modify layer properties) via eda.pcb_Layer. Requires confirmation via easyeda_confirmed_action.",
      inputSchema: {
        subAction: z.enum([
          "set_copper_layers",
          "set_visible",
          "set_invisible",
          "lock",
          "unlock",
          "add_custom_layer",
          "remove_custom_layer",
          "modify_layer"
        ]),
        numberOfCopperLayers: z.number().int().min(1).max(32).optional(),
        layer: z.union([z.number(), z.string()]).optional(),
        layers: z.array(z.union([z.number(), z.string()])).optional(),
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
        const result = await bridge.call("preparePcbLayer", params, timeoutMs);
        return ok("Prepared PCB layer configuration mutation.", { result });
      } catch (error) {
        return fail(error);
      }
    }
  );

  server.registerTool(
    "easyeda_prepare_pcb_annotation",
    {
      title: "Prepare PCB String, Dimension, Fill, Arc or Line Mutation",
      description:
        "Stage creation, modification, or deletion of PCB silkscreen/copper text strings, mechanical dimensions, solid fills, arcs (eda.pcb_PrimitiveArc), or lines (eda.pcb_PrimitiveLine). Requires confirmation via easyeda_confirmed_action.",
      inputSchema: {
        action: z.enum([
          "createString",
          "modifyString",
          "deleteString",
          "createDimension",
          "modifyDimension",
          "deleteDimension",
          "createFill",
          "modifyFill",
          "deleteFill",
          "createArc",
          "modifyArc",
          "deleteArc",
          "createLine",
          "modifyLine",
          "deleteLine"
        ]),
        primitiveId: z.string().min(1).optional(),
        layer: z.union([z.number(), z.string()]).optional(),
        x: z.number().optional(),
        y: z.number().optional(),
        text: z.string().optional(),
        fontName: z.string().optional(),
        fontSize: z.number().positive().optional(),
        lineWidth: z.number().positive().optional(),
        rotation: z.number().optional(),
        dimensionType: z.string().optional(),
        coordinates: z.array(z.number()).optional(),
        startX: z.number().optional(),
        startY: z.number().optional(),
        endX: z.number().optional(),
        endY: z.number().optional(),
        arcAngle: z.number().optional(),
        primitiveLock: z.boolean().optional(),
        polygon: z.unknown().optional(),
        net: z.string().optional(),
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
        const result = await bridge.call("preparePcbAnnotation", params, timeoutMs);
        return ok("Prepared PCB annotation mutation.", { result });
      } catch (error) {
        return fail(error);
      }
    }
  );

  server.registerTool(
    "easyeda_prepare_pcb_pad",
    {
      title: "Prepare Standalone PCB Pad / Mounting Hole Mutation",
      description:
        "Stage creation, modification, or deletion of standalone PCB pads (mounting holes, test points, fiducials) via eda.pcb_PrimitivePad. Requires confirmation via easyeda_confirmed_action.",
      inputSchema: {
        action: z.enum(["createPad", "modifyPad", "deletePad"]),
        primitiveId: z.string().min(1).optional(),
        layer: z.union([z.number(), z.string()]).optional(),
        padNumber: z.string().optional(),
        x: z.number().optional(),
        y: z.number().optional(),
        rotation: z.number().optional(),
        padShape: z.unknown().optional(),
        net: z.string().optional(),
        hole: z.unknown().optional().describe('["ROUND", diameter], in mil'),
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
        const result = await bridge.call("preparePcbPad", params, timeoutMs);
        return ok("Prepared standalone PCB pad mutation.", { result });
      } catch (error) {
        return fail(error);
      }
    }
  );

  server.registerTool(
    "easyeda_prepare_pcb_batch",
    {
      title: "Prepare PCB Batch Layout & Routing Mutation",
      description:
        "Stage up to 100 ordered PCB operations (place parts, create, edit or delete tracks and vias, zones, texts) in one preview and one confirmation. The result's 'check' lists spacing violations, open nets and loose copper before anything is drawn. Requires easyeda_confirmed_action.",
      inputSchema: {
        operations: z
          .array(
            z.object({
              type: z.enum([
                "moveComponent",
                "rotateComponent",
                "flipComponent",
                "modifyComponentText",
                "createTrack",
                "modifyTrack",
                "deleteTrack",
                "createVia",
                "modifyVia",
                "deleteVia",
                "createPad",
                "createArc",
                "createLine",
                "createString",
                "createCopperZone",
                "createKeepout",
                "rebuildCopper"
              ]),
              component: z.string().optional().describe("Component designator or primitiveId"),
              primitiveId: z.string().optional().describe("Track or via to modify"),
              primitiveIds: z.array(z.string()).optional().describe("Tracks, arcs or vias to delete"),
              x: z.number().optional(),
              y: z.number().optional(),
              rotation: z.number().optional(),
              layer: z.union([z.number(), z.string()]).optional(),
              net: z.string().optional(),
              startX: z.number().optional(),
              startY: z.number().optional(),
              endX: z.number().optional(),
              endY: z.number().optional(),
              points: z
                .array(z.number())
                .optional()
                .describe("Multi-segment polyline [x1,y1,x2,y2,...] for createTrack"),
              arcAngle: z.number().optional(),
              lineWidth: z.number().positive().optional(),
              diameter: z.number().positive().optional(),
              holeDiameter: z.number().positive().optional(),
              padNumber: z.string().optional(),
              padShape: z.unknown().optional(),
              hole: z.unknown().optional(),
              text: z.string().optional(),
              fontName: z.string().optional(),
              fontSize: z.number().positive().optional(),
              polygon: z.unknown().optional().describe("Outline as [x1,y1,x2,y2,...]; closed automatically"),
              key: z.string().optional().describe("Text to change in modifyComponentText, default Designator"),
              visible: z.boolean().optional(),
              pourName: z.string().optional(),
              preserveSilos: z.boolean().optional(),
              pourFillMethod: z.union([z.string(), z.number()]).optional(),
              ruleType: z.unknown().optional(),
              regionName: z.string().optional(),
              primitiveLock: z.boolean().optional()
            })
          )
          .min(1)
          .max(100),
        stopOnError: z.boolean().default(true).describe("Abort remaining batch operations on first failure"),
        target: DocumentTargetSchema.optional(),
        timeoutMs: DefaultTimeoutSchema.default(60_000)
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false
      }
    },
    async ({ operations, stopOnError, target, timeoutMs }) => {
      try {
        const result = (await bridge.call("preparePcbBatch", { operations, stopOnError, target }, timeoutMs)) as Record<
          string,
          unknown
        >;
        const mutationId = String(result.mutationId ?? "");
        const confirmation = String(result.confirmation ?? "");
        const preview = (result.preview as { impact?: string }) ?? {};
        const summary = [
          `Prepared PCB batch (${operations.length} operations):`,
          `Impact: ${preview.impact ?? "none"}`,
          `Confirmation phrase required: "${confirmation}"`,
          `Run easyeda_confirmed_action with action="mutation", params={ mutationId: "${mutationId}" }, and the exact confirmation string.`
        ].join("\n");
        return ok(summary, result);
      } catch (error) {
        return fail(error);
      }
    }
  );
}
