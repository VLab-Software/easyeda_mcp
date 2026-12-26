import * as fs from "node:fs";
import * as z from "zod/v4";
import type { McpServer } from "@modelcontextprotocol/server";
import type { EditorClient } from "../../editor/EditorClient.js";
import { ok, fail } from "../toolResult.js";
import { preparePlacement, prepareRoutes } from "../../pcb/plan.js";
import { DefaultTimeoutSchema, DocumentTargetSchema, registerReadTool } from "./common.js";

export function registerPcbTools(server: McpServer, bridge: EditorClient): void {
  registerReadTool(server, bridge, {
    name: "easyeda_run_drc",
    title: "Run PCB Design Rule Check (DRC)",
    description:
      "Executes the native EasyEDA Pro PCB Design Rule Check (DRC) on the active board and reports detailed violations, categorized counts, evidence, document target, and execution comparison.",
    method: "runDrc",
    inputSchema: {
      strict: z.boolean().default(true).describe("Enforce strict design rule checking."),
      severity: z
        .enum(["all", "error", "warning"])
        .optional()
        .describe("Filter reported violations by severity level ('all', 'error', or 'warning')."),
      rule: z
        .string()
        .min(1)
        .optional()
        .describe("Optional rule name or code filter (e.g. Clearance, ShortCircuit, UnroutedNet)."),
      limit: z
        .number()
        .int()
        .positive()
        .max(500)
        .optional()
        .describe("Maximum number of detailed violation records to return."),
      offset: z.number().int().nonnegative().optional(),
      compareWithEditor: z
        .boolean()
        .optional()
        .describe("Compare execution results against editor-side DRC error state if available."),
      target: DocumentTargetSchema.optional().describe(
        "Expected document target to assert execution on the intended PCB document."
      ),
      timeoutMs: DefaultTimeoutSchema.default(60_000)
    },
    summary: "Executed EasyEDA Pro PCB DRC check."
  });

  registerReadTool(server, bridge, {
    name: "easyeda_get_pcb_layers",
    title: "Get PCB Layer Stackup",
    description:
      "Returns the layer stackup and configuration of the active EasyEDA Pro PCB, including signal/copper layers, mechanical layers, colors, and visibility.",
    method: "getPcbLayers",
    inputSchema: {
      timeoutMs: DefaultTimeoutSchema
    },
    summary: "Fetched EasyEDA Pro PCB layer configuration."
  });

  registerReadTool(server, bridge, {
    name: "easyeda_get_routing_status",
    title: "Get PCB Routing Status",
    description:
      "Analyzes the PCB routing status, total nets, completion percentage, unrouted net connections (ratsnest), and optional net lengths.",
    method: "getRoutingStatus",
    inputSchema: {
      includeNetLengths: z.boolean().default(false).describe("Include calculated track length for each net."),
      timeoutMs: DefaultTimeoutSchema.default(30_000)
    },
    summary: "Fetched EasyEDA Pro PCB routing status."
  });

  registerReadTool(server, bridge, {
    name: "easyeda_list_pcb_components",
    title: "List PCB components",
    description:
      "Lists normalized PCB components with designator, footprint, placement layer, coordinates, and rotation angle.",
    method: "listPcbComponents",
    inputSchema: {
      query: z
        .string()
        .min(1)
        .optional()
        .describe("Optional text filter against component designator, footprint, or value."),
      layer: z.enum(["all", "top", "bottom"]).default("all").describe("Filter components by placement layer."),
      limit: z.number().int().positive().max(500).default(100),
      includePads: z.boolean().optional().describe("Include normalized pad details for each component."),
      includeProperties: z.boolean().optional().describe("Include custom properties and attributes."),
      includeRaw: z.boolean().default(false),
      target: DocumentTargetSchema.optional().describe("Expected active PCB target."),
      timeoutMs: DefaultTimeoutSchema.default(30_000)
    },
    summary: "Listed EasyEDA Pro PCB components."
  });

  registerReadTool(server, bridge, {
    name: "easyeda_get_pcb_pads",
    title: "Get PCB pads and pin connections",
    description:
      "Inspects PCB pads (both component footprint pins and free pads) with net connections, layers, drill sizes, shapes, and coordinates.",
    method: "getPcbPads",
    inputSchema: {
      component: z
        .string()
        .min(1)
        .optional()
        .describe("Filter pads by parent component designator (e.g. 'U1') or primitive ID."),
      net: z.string().min(1).optional().describe("Filter pads by assigned net name (e.g. 'GND', 'VCC')."),
      layer: z
        .enum(["all", "top", "bottom", "multi"])
        .default("all")
        .describe("Filter pads by layer or multi-layer through-hole."),
      padNumber: z.string().min(1).optional().describe("Filter pads by specific pin/pad number (e.g. '1', 'A1')."),
      includeComponentPads: z.boolean().default(true).describe("Include pads belonging to footprint components."),
      includeStandalonePads: z.boolean().default(true).describe("Include standalone / free canvas pads."),
      limit: z.number().int().positive().max(1000).default(200),
      offset: z.number().int().nonnegative().optional(),
      includeRaw: z.boolean().default(false),
      target: DocumentTargetSchema.optional().describe("Expected active PCB target."),
      timeoutMs: DefaultTimeoutSchema.default(30_000)
    },
    summary: "Fetched EasyEDA Pro PCB pads."
  });

  server.registerTool(
    "easyeda_prepare_pcb_component",
    {
      title: "Prepare PCB Component Transform",
      description:
        "Prepares a component transformation on the PCB (move, rotate, flip, or delete) with preview, scope, expected coordinates, and exact confirmation phrase. Does not modify the PCB until confirmed.",
      inputSchema: {
        action: z.enum(["move", "rotate", "flip", "delete"]).describe("PCB component transform action to perform"),
        component: z.string().min(1).describe("Target component designator (e.g. 'U1', 'R3') or primitive ID"),
        x: z
          .number()
          .optional()
          .describe("Absolute X target coordinate in mil (EasyEDA Pro native canvas unit; 1 mm ≈ 39.37 mil, for move)"),
        y: z
          .number()
          .optional()
          .describe("Absolute Y target coordinate in mil (EasyEDA Pro native canvas unit; 1 mm ≈ 39.37 mil, for move)"),
        dx: z
          .number()
          .optional()
          .describe("Relative X delta offset in mil (EasyEDA Pro native canvas unit; 1 mm ≈ 39.37 mil, for move)"),
        dy: z
          .number()
          .optional()
          .describe("Relative Y delta offset in mil (EasyEDA Pro native canvas unit; 1 mm ≈ 39.37 mil, for move)"),
        rotation: z.number().optional().describe("Absolute rotation angle in degrees (for rotate)"),
        dRotation: z.number().optional().describe("Relative rotation angle increment in degrees (for rotate)"),
        layer: z.enum(["top", "bottom"]).optional().describe("Explicit target layer/side for flip"),
        target: DocumentTargetSchema.optional().describe("Expected active PCB target"),
        timeoutMs: DefaultTimeoutSchema.default(30_000)
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false
      }
    },
    async ({ action, component, x, y, dx, dy, rotation, dRotation, layer, target, timeoutMs }) => {
      try {
        const result = (await bridge.call(
          "preparePcbComponent",
          { action, component, x, y, dx, dy, rotation, dRotation, layer, target },
          timeoutMs
        )) as Record<string, unknown>;

        const mutationId = String(result.mutationId ?? "");
        const confirmation = String(result.confirmation ?? "");
        const preview = (result.preview as { impact?: string; scope?: string }) ?? {};
        const summary = [
          `Prepared PCB component transformation '${action}':`,
          `Impact: ${preview.impact ?? "none"}`,
          `Scope: ${preview.scope ?? "active document"}`,
          `Confirmation phrase required: "${confirmation}"`,
          `Review the preview and run easyeda_confirmed_action with action="mutation", params={ mutationId: "${mutationId}" }, and the exact confirmation string.`
        ].join("\n");

        return ok(summary, result);
      } catch (error) {
        return fail(error);
      }
    }
  );

  registerReadTool(server, bridge, {
    name: "easyeda_get_board_outline",
    title: "Inspect PCB Board Outline",
    description:
      "Inspects the board outline boundary, bounding box (minX, minY, maxX, maxY, width, height), perimeter, estimated area, loop closure status, and segments on the active PCB. Lengths are in mil (1 mm ≈ 39.37 mil).",
    method: "getBoardOutline",
    inputSchema: {
      includeSegments: z.boolean().default(true).describe("Include individual segment coordinates and primitives."),
      includeRaw: z.boolean().default(false).describe("Include raw primitive payloads."),
      target: DocumentTargetSchema.optional().describe("Expected active PCB target."),
      timeoutMs: DefaultTimeoutSchema.default(30_000)
    },
    summary: "Inspected EasyEDA Pro PCB board outline."
  });

  server.registerTool(
    "easyeda_prepare_board_outline",
    {
      title: "Prepare Board Outline Mutation",
      description:
        "Prepares creation, rectangular/polygonal sizing, clearing, or segment modification of the board outline on the active PCB. All sizes are in mil (1 mm ≈ 39.37 mil). Returns a mutationId and exact confirmation phrase required for execution via easyeda_confirmed_action.",
      inputSchema: {
        action: z
          .enum(["set_rectangle", "create", "set_polygon", "clear", "modify_segment"])
          .default("set_rectangle")
          .describe("Board outline mutation action to perform."),
        x: z.number().default(0).describe("Origin X coordinate in mil (for set_rectangle / create)."),
        y: z.number().default(0).describe("Origin Y coordinate in mil (for set_rectangle / create)."),
        width: z.number().positive().optional().describe("Board width in mil (for set_rectangle / create)."),
        height: z.number().positive().optional().describe("Board height in mil (for set_rectangle / create)."),
        points: z
          .array(z.object({ x: z.number(), y: z.number() }))
          .min(3)
          .optional()
          .describe("Array of vertex coordinates in mil for polygonal outline (for set_polygon)."),
        lineWidth: z.number().positive().optional().describe("Outline line width in mil (default: 10 mil ≈ 0.254 mm)."),
        clearExisting: z
          .boolean()
          .default(true)
          .describe("Whether to delete existing board outline primitives before creating new ones."),
        primitiveId: z.string().optional().describe("Target segment primitive ID (for modify_segment)."),
        startX: z.number().optional().describe("New start X coordinate in mil (for modify_segment)."),
        startY: z.number().optional().describe("New start Y coordinate in mil (for modify_segment)."),
        endX: z.number().optional().describe("New end X coordinate in mil (for modify_segment)."),
        endY: z.number().optional().describe("New end Y coordinate in mil (for modify_segment)."),
        target: DocumentTargetSchema.optional().describe("Expected active PCB target."),
        timeoutMs: DefaultTimeoutSchema.default(30_000)
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false
      }
    },
    async ({
      action,
      x,
      y,
      width,
      height,
      points,
      lineWidth,
      clearExisting,
      primitiveId,
      startX,
      startY,
      endX,
      endY,
      target,
      timeoutMs
    }) => {
      try {
        const result = (await bridge.call(
          "prepareBoardOutline",
          {
            action,
            x,
            y,
            width,
            height,
            points,
            lineWidth,
            clearExisting,
            primitiveId,
            startX,
            startY,
            endX,
            endY,
            target
          },
          timeoutMs
        )) as Record<string, unknown>;

        const mutationId = String(result.mutationId ?? "");
        const confirmation = String(result.confirmation ?? "");
        const preview = (result.preview as { impact?: string; scope?: string }) ?? {};
        const summary = [
          `Prepared PCB board outline mutation '${action}':`,
          `Impact: ${preview.impact ?? "none"}`,
          `Scope: ${preview.scope ?? "active document"}`,
          `Confirmation phrase required: "${confirmation}"`,
          `Review the preview and run easyeda_confirmed_action with action="mutation", params={ mutationId: "${mutationId}" }, and the exact confirmation string.`
        ].join("\n");

        return ok(summary, result);
      } catch (error) {
        return fail(error);
      }
    }
  );

  server.registerTool(
    "easyeda_prepare_pcb_routing",
    {
      title: "Prepare PCB Auto-routing or Unrouting",
      description:
        "Prepares routing or unrouting of the active PCB, with a preview and an exact confirmation phrase. 'route' uses the router of this server: the preview shows what it connected before anything is drawn. 'autoroute' runs the EasyEDA router in the background: follow it with easyeda_get_mutation_result, stop it with easyeda_cancel_mutation.",
      inputSchema: {
        action: z.enum(["route", "autoroute", "unroute"]).describe("unroute deletes tracks and vias."),
        nets: z.array(z.string()).optional().describe("Net names to target. If omitted, all nets."),
        ignoreNets: z.array(z.string()).optional().describe("Net names to leave out of autorouting."),
        keepExistingRoutes: z.boolean().default(true).describe("Keep existing tracks during autorouting."),
        layers: z.array(z.number().int()).optional().describe("route: layer ids to use (1 top, 2 bottom, 15+ inner)."),
        netWidths: z.record(z.string(), z.number().positive()).optional().describe("route: track width per net, mil."),
        optimization: z
          .enum(["completion", "speed", "ultra_fast"])
          .optional()
          .describe("Autorouting goal, default completion. ultra_fast routes every net and takes no net lists."),
        target: DocumentTargetSchema.optional().describe("Expected active PCB target."),
        timeoutMs: DefaultTimeoutSchema.default(30_000)
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false
      }
    },
    async ({ action, nets, ignoreNets, keepExistingRoutes, layers, netWidths, optimization, target, timeoutMs }) => {
      try {
        const result =
          action === "route"
            ? await prepareRoutes(
                bridge,
                { nets, ignoreNets, keepExistingRoutes, layers, netWidths, target },
                timeoutMs
              )
            : ((await bridge.call(
                "preparePcbRouting",
                { action, nets, ignoreNets, keepExistingRoutes, optimization, target },
                timeoutMs
              )) as Record<string, unknown>);

        const mutationId = String(result.mutationId ?? "");
        const confirmation = String(result.confirmation ?? "");
        const preview = (result.preview as { impact?: string; scope?: string }) ?? {};
        const summary = [
          `Prepared PCB routing mutation '${action}':`,
          `Impact: ${preview.impact ?? "none"}`,
          `Scope: ${preview.scope ?? "active document"}`,
          `Confirmation phrase required: "${confirmation}"`,
          `Review the preview and run easyeda_confirmed_action with action="mutation", params={ mutationId: "${mutationId}" }, and the exact confirmation string.`
        ].join("\n");

        return ok(summary, result);
      } catch (error) {
        return fail(error);
      }
    }
  );

  server.registerTool(
    "easyeda_prepare_pcb_layout",
    {
      title: "Prepare PCB Auto-layout",
      description:
        "Prepares part placement on the active PCB, with a preview and an exact confirmation phrase. 'arrange' uses the placer of this server: short connections, no overlaps. 'autolayout' is the EasyEDA one.",
      inputSchema: {
        action: z.enum(["arrange", "autolayout"]).default("autolayout"),
        components: z
          .array(z.string())
          .optional()
          .describe("arrange: parts to move, default all unlocked. autolayout always moves the whole board."),
        keep: z.array(z.string()).optional().describe("arrange: parts that stay, such as connectors."),
        spacing: z.number().positive().optional().describe("arrange: mil between parts, default 20."),
        target: DocumentTargetSchema.optional().describe("Expected active PCB target."),
        timeoutMs: DefaultTimeoutSchema.default(30_000)
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false
      }
    },
    async ({ action, components, keep, spacing, target, timeoutMs }) => {
      try {
        const result =
          action === "arrange"
            ? await preparePlacement(bridge, { components, keep, spacing, target }, timeoutMs)
            : ((await bridge.call("preparePcbLayout", { action, components, target }, timeoutMs)) as Record<
                string,
                unknown
              >);

        const mutationId = String(result.mutationId ?? "");
        const confirmation = String(result.confirmation ?? "");
        const preview = (result.preview as { impact?: string; scope?: string }) ?? {};
        const summary = [
          `Prepared PCB layout mutation '${action}':`,
          `Impact: ${preview.impact ?? "none"}`,
          `Scope: ${preview.scope ?? "active document"}`,
          `Confirmation phrase required: "${confirmation}"`,
          `Review the preview and run easyeda_confirmed_action with action="mutation", params={ mutationId: "${mutationId}" }, and the exact confirmation string.`
        ].join("\n");

        return ok(summary, result);
      } catch (error) {
        return fail(error);
      }
    }
  );

  registerReadTool(server, bridge, {
    name: "easyeda_get_pcb_tracks",
    title: "Get PCB tracks",
    description:
      "Lists and inspects copper tracks and traces on the active PCB layout with net, layer, geometry coordinates (in mil; 1 mm ≈ 39.37 mil), width, and calculated length.",
    method: "getPcbTracks",
    inputSchema: {
      net: z.string().min(1).optional().describe("Optional filter by net name (e.g. 'GND', 'VCC')."),
      layer: z
        .union([z.string(), z.number()])
        .optional()
        .describe("Optional filter by layer name or layer ID (e.g. 1, 'TopLayer', 2, 'BottomLayer')."),
      primitiveId: z.string().min(1).optional().describe("Optional filter by track primitive ID."),
      limit: z.number().int().positive().max(500).default(100).describe("Maximum number of tracks to return."),
      offset: z.number().int().nonnegative().optional(),
      includeRaw: z.boolean().default(false).describe("Include raw underlying primitive data."),
      target: DocumentTargetSchema.optional(),
      timeoutMs: DefaultTimeoutSchema.default(30_000)
    },
    summary: "Fetched EasyEDA Pro PCB tracks."
  });

  registerReadTool(server, bridge, {
    name: "easyeda_get_pcb_vias",
    title: "Get PCB vias",
    description:
      "Lists and inspects vias on the active PCB layout with net, center coordinates (x, y in mil; 1 mm ≈ 39.37 mil), outer diameter (mil), hole/drill diameter (mil), and layers.",
    method: "getPcbVias",
    inputSchema: {
      net: z.string().min(1).optional().describe("Optional filter by net name (e.g. 'GND', 'VCC')."),
      primitiveId: z.string().min(1).optional().describe("Optional filter by via primitive ID."),
      limit: z.number().int().positive().max(500).default(100).describe("Maximum number of vias to return."),
      offset: z.number().int().nonnegative().optional(),
      includeRaw: z.boolean().default(false).describe("Include raw underlying primitive data."),
      target: DocumentTargetSchema.optional(),
      timeoutMs: DefaultTimeoutSchema.default(30_000)
    },
    summary: "Fetched EasyEDA Pro PCB vias."
  });

  server.registerTool(
    "easyeda_prepare_pcb_track_via",
    {
      title: "Prepare PCB track or via mutation",
      description:
        "Prepares creating, modifying, or destructively deleting copper tracks and vias on the active PCB canvas with safety preview and exact confirmation phrase. Does not modify the PCB until confirmed.",
      inputSchema: {
        entity: z.enum(["track", "via"]).describe("Entity type to mutate: 'track' or 'via'."),
        action: z.enum(["create", "modify", "delete"]).describe("Action: 'create', 'modify', or 'delete'."),
        trackId: z.string().min(1).optional().describe("Primitive ID of track to modify or delete."),
        viaId: z.string().min(1).optional().describe("Primitive ID of via to modify or delete."),
        net: z.string().min(1).optional().describe("Net name for created track or via (e.g. 'GND', 'VCC')."),
        layer: z
          .union([z.string(), z.number()])
          .optional()
          .describe("Placement layer for created track (default: 1 / TopLayer)."),
        startX: z.number().optional().describe("Start X in mil (1 mm ≈ 39.37 mil)."),
        startY: z.number().optional().describe("Start Y in mil (1 mm ≈ 39.37 mil)."),
        endX: z.number().optional().describe("End X in mil (1 mm ≈ 39.37 mil)."),
        endY: z.number().optional().describe("End Y in mil (1 mm ≈ 39.37 mil)."),
        lineWidth: z.number().positive().optional().describe("Track line width in mil (default: 10 mil ≈ 0.254 mm)."),
        x: z.number().optional().describe("Center X in mil (1 mm ≈ 39.37 mil)."),
        y: z.number().optional().describe("Center Y in mil (1 mm ≈ 39.37 mil)."),
        diameter: z
          .number()
          .positive()
          .optional()
          .describe("Via outer diameter in mil (default: 24 mil ≈ 0.61 mm; must be greater than holeDiameter)."),
        holeDiameter: z
          .number()
          .positive()
          .optional()
          .describe("Via drill hole diameter in mil (default: 12 mil ≈ 0.305 mm)."),
        properties: z
          .record(z.string(), z.unknown())
          .optional()
          .describe("Property modifications dictionary (for track/via modification)."),
        target: DocumentTargetSchema.optional().describe("Expected active PCB target."),
        timeoutMs: DefaultTimeoutSchema.default(30_000)
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false
      }
    },
    async (params) => {
      try {
        const timeoutMs = params.timeoutMs ?? 30_000;
        const result = (await bridge.call("preparePcbTrackVia", params, timeoutMs)) as Record<string, unknown>;

        const mutationId = String(result.mutationId ?? "");
        const confirmation = String(result.confirmation ?? "");
        const preview = (result.preview as { impact?: string; scope?: string }) ?? {};
        const summary = [
          `Prepared PCB ${params.entity} ${params.action} mutation:`,
          `Impact: ${preview.impact ?? "none"}`,
          `Scope: ${preview.scope ?? "active document"}`,
          `Confirmation phrase required: "${confirmation}"`,
          `Review the preview and run easyeda_confirmed_action with action="mutation", params={ mutationId: "${mutationId}" }, and the exact confirmation string.`
        ].join("\n");

        return ok(summary, result);
      } catch (error) {
        return fail(error);
      }
    }
  );

  registerReadTool(server, bridge, {
    name: "easyeda_highlight_net",
    title: "Highlight or clear PCB net",
    description: "Visually highlights a specified net on the EasyEDA Pro PCB canvas, or clears all highlighted nets.",
    method: "highlightNet",
    inputSchema: {
      net: z.string().min(1).optional().describe("Net name to highlight (e.g., 'GND', 'VCC_5V')."),
      clear: z.boolean().default(false).describe("When true, unhighlights all nets."),
      timeoutMs: DefaultTimeoutSchema
    },
    summary: "Updated EasyEDA Pro PCB net highlighting."
  });

  registerReadTool(server, bridge, {
    name: "easyeda_get_copper_zones",
    title: "Get PCB copper zones",
    description:
      "Lists and inspects copper zones (copper pours/areas) on the active PCB layout with net, layer, clearance, fillType, vertices, and bounding box.",
    method: "getCopperZones",
    inputSchema: {
      net: z.string().min(1).optional().describe("Optional filter by net name (e.g. 'GND', 'VCC')."),
      layer: z
        .union([z.string(), z.number()])
        .optional()
        .describe("Optional filter by layer name or layer ID (e.g. 1, 'TopLayer', 2, 'BottomLayer')."),
      primitiveId: z.string().min(1).optional().describe("Optional filter by copper zone primitive ID."),
      limit: z.number().int().positive().max(500).default(100).describe("Maximum number of copper zones to return."),
      includeRaw: z.boolean().default(false).describe("Include raw underlying primitive data."),
      target: DocumentTargetSchema.optional(),
      timeoutMs: DefaultTimeoutSchema.default(30_000)
    },
    summary: "Fetched EasyEDA Pro PCB copper zones."
  });

  registerReadTool(server, bridge, {
    name: "easyeda_get_keepouts",
    title: "Get PCB keepouts",
    description:
      "Lists and inspects keepout areas on the active PCB layout with layer, keepoutType, vertices, and bounding box.",
    method: "getKeepouts",
    inputSchema: {
      layer: z
        .union([z.string(), z.number()])
        .optional()
        .describe("Optional filter by layer name or layer ID (e.g. 1, 'TopLayer', 2, 'BottomLayer', or 'AllLayers')."),
      primitiveId: z.string().min(1).optional().describe("Optional filter by keepout primitive ID."),
      limit: z.number().int().positive().max(500).default(100).describe("Maximum number of keepouts to return."),
      includeRaw: z.boolean().default(false).describe("Include raw underlying primitive data."),
      target: DocumentTargetSchema.optional(),
      timeoutMs: DefaultTimeoutSchema.default(30_000)
    },
    summary: "Fetched EasyEDA Pro PCB keepout areas."
  });

  server.registerTool(
    "easyeda_prepare_copper_keepout",
    {
      title: "Prepare PCB copper zone or keepout mutation",
      description:
        "Prepares creating, modifying, deleting, or recalculating/rebuilding copper zones and keepouts on the active PCB canvas with safety preview and exact confirmation phrase. Does not modify the PCB until confirmed.",
      inputSchema: {
        entity: z.enum(["copperZone", "keepout"]).describe("Entity type to mutate: 'copperZone' or 'keepout'."),
        action: z
          .enum(["create", "modify", "delete", "rebuild"])
          .describe("Action: 'create', 'modify', 'delete', or 'rebuild' (rebuild applies to copperZone)."),
        zoneId: z.string().min(1).optional().describe("Primitive ID of copper zone to modify, delete, or rebuild."),
        keepoutId: z.string().min(1).optional().describe("Primitive ID of keepout to modify or delete."),
        net: z.string().min(1).optional().describe("Net name for copper zone creation (e.g. 'GND', 'VCC')."),
        layer: z.union([z.string(), z.number()]).optional().describe("Placement layer (default: 1 / TopLayer)."),
        points: z
          .array(z.object({ x: z.number(), y: z.number() }))
          .optional()
          .describe("Array of boundary vertices ({ x, y } in mil; 1 mm ≈ 39.37 mil). Minimum 3 vertices."),
        x: z.number().optional().describe("Shortcut start X coordinate in mil for rectangular area."),
        y: z.number().optional().describe("Shortcut start Y coordinate in mil for rectangular area."),
        width: z.number().positive().optional().describe("Shortcut width in mil for rectangular area."),
        height: z.number().positive().optional().describe("Shortcut height in mil for rectangular area."),
        clearance: z
          .number()
          .positive()
          .optional()
          .describe("Clearance in mm. EasyEDA Pro 4.1 ignores it and uses the design rules."),
        fillType: z.string().optional().describe("Fill style for copper zones: 'solid', 'grid', or 'none'."),
        keepoutType: z
          .string()
          .optional()
          .describe("Keepout restriction type: 'all', 'components', 'track' or 'copper'."),
        properties: z
          .record(z.string(), z.unknown())
          .optional()
          .describe("Property modifications dictionary (for modify action)."),
        target: DocumentTargetSchema.optional().describe("Expected active PCB target."),
        timeoutMs: DefaultTimeoutSchema.default(30_000)
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false
      }
    },
    async (params) => {
      try {
        const timeoutMs = params.timeoutMs ?? 30_000;
        const result = (await bridge.call("prepareCopperKeepout", params, timeoutMs)) as Record<string, unknown>;

        const mutationId = String(result.mutationId ?? "");
        const confirmation = String(result.confirmation ?? "");
        const preview = (result.preview as { impact?: string; scope?: string }) ?? {};
        const summary = [
          `Prepared PCB ${params.entity} ${params.action} mutation:`,
          `Impact: ${preview.impact ?? "none"}`,
          `Scope: ${preview.scope ?? "active document"}`,
          `Confirmation phrase required: "${confirmation}"`,
          `Review the preview and run easyeda_confirmed_action with action="mutation", params={ mutationId: "${mutationId}" }, and the exact confirmation string.`
        ].join("\n");

        return ok(summary, result);
      } catch (error) {
        return fail(error);
      }
    }
  );

  registerReadTool(server, bridge, {
    name: "easyeda_get_pcb_airwires",
    title: "Get PCB airwires and ratsnest connections",
    description:
      "Inspects unrouted ratsnest airwire lines on the active PCB layout with endpoints, coordinates, lengths, and inference method/tolerances.",
    method: "getPcbAirwires",
    inputSchema: {
      net: z.string().min(1).optional().describe("Optional filter by net name (e.g. 'GND', 'VCC')."),
      limit: z.number().int().positive().max(500).default(200).describe("Maximum number of airwires to return."),
      padSnapTolerance: z.number().positive().optional().describe("Pad snap tolerance in mm (default: 0.1)."),
      target: DocumentTargetSchema.optional(),
      timeoutMs: DefaultTimeoutSchema.default(30_000)
    },
    summary: "Fetched EasyEDA Pro PCB airwires report."
  });

  registerReadTool(server, bridge, {
    name: "easyeda_get_pcb_placement_report",
    title: "Get PCB component placement and collision report",
    description:
      "Generates a comprehensive component placement report including density, bounding boxes, layer distribution, and collision/clearance warnings.",
    method: "getPcbPlacementReport",
    inputSchema: {
      collisionTolerance: z
        .number()
        .positive()
        .optional()
        .describe("Clearance margin in mm to flag tight spacing or collision warnings (default: 0.2)."),
      boardMarginTolerance: z
        .number()
        .positive()
        .optional()
        .describe("Tolerance in mm beyond board outline before considering component unplaced (default: 1.0)."),
      target: DocumentTargetSchema.optional(),
      timeoutMs: DefaultTimeoutSchema.default(30_000)
    },
    summary: "Generated EasyEDA Pro PCB placement report."
  });

  registerReadTool(server, bridge, {
    name: "easyeda_get_pcb_net_report",
    title: "Get PCB net and routing completion report",
    description:
      "Generates detailed physical metrics for nets on the active PCB (pad counts, track length, via count, copper zone coverage, and completion percentage).",
    method: "getPcbNetReport",
    inputSchema: {
      net: z.string().min(1).optional().describe("Optional filter by specific net name."),
      category: z.enum(["all", "power", "ground", "signal"]).optional().describe("Filter nets by electrical category."),
      status: z
        .enum(["all", "routed", "partially_routed", "unrouted"])
        .optional()
        .describe("Filter nets by routing status."),
      limit: z.number().int().positive().max(500).default(200).describe("Maximum number of nets to return."),
      target: DocumentTargetSchema.optional(),
      timeoutMs: DefaultTimeoutSchema.default(30_000)
    },
    summary: "Generated EasyEDA Pro PCB net and routing report."
  });

  registerReadTool(server, bridge, {
    name: "easyeda_get_pcb_net_classes",
    title: "Get PCB net classes",
    description:
      "Lists net classes and their member net assignments, routing rules (trace width, clearance, via size) on the active PCB.",
    method: "getPcbNetClasses",
    inputSchema: {
      name: z.string().min(1).optional().describe("Optional filter by specific net class name."),
      includeRaw: z.boolean().default(false).describe("Include raw underlying primitive data."),
      target: DocumentTargetSchema.optional(),
      timeoutMs: DefaultTimeoutSchema.default(30_000)
    },
    summary: "Fetched EasyEDA Pro PCB net classes."
  });

  registerReadTool(server, bridge, {
    name: "easyeda_get_pcb_differential_pairs",
    title: "Get PCB differential pairs",
    description:
      "Lists differential pairs with positive and negative net assignments, target impedance, trace width, gap, actual routed track lengths, and skew tolerance compliance.",
    method: "getPcbDifferentialPairs",
    inputSchema: {
      name: z.string().min(1).optional().describe("Optional filter by specific differential pair name."),
      toleranceMm: z.number().positive().optional().describe("Length matching skew tolerance in mm (default: 0.15)."),
      includeRaw: z.boolean().default(false).describe("Include raw underlying primitive data."),
      target: DocumentTargetSchema.optional(),
      timeoutMs: DefaultTimeoutSchema.default(30_000)
    },
    summary: "Fetched EasyEDA Pro PCB differential pairs."
  });

  registerReadTool(server, bridge, {
    name: "easyeda_get_pcb_length_groups",
    title: "Get PCB equal length groups",
    description:
      "Lists equal length matching groups with member net lengths, reference length, max skew, and tolerance compliance.",
    method: "getPcbLengthGroups",
    inputSchema: {
      name: z.string().min(1).optional().describe("Optional filter by specific length group name."),
      toleranceMm: z.number().positive().optional().describe("Length matching tolerance in mm (default: 0.5)."),
      includeRaw: z.boolean().default(false).describe("Include raw underlying primitive data."),
      target: DocumentTargetSchema.optional(),
      timeoutMs: DefaultTimeoutSchema.default(30_000)
    },
    summary: "Fetched EasyEDA Pro PCB equal length groups."
  });

  server.registerTool(
    "easyeda_prepare_pcb_net_constraint",
    {
      title: "Prepare PCB net constraint mutation",
      description:
        "Prepares creating, modifying, or deleting net classes, differential pairs, or equal length groups with safety preview, API capability check, and exact confirmation phrase. Does not modify the PCB until confirmed. EasyEDA Pro 4.1 stores only the name and the nets: other values come back in notApplied and must be set in the design rules.",
      inputSchema: {
        entity: z
          .enum(["netClass", "differentialPair", "lengthGroup"])
          .describe("Entity type to mutate: 'netClass', 'differentialPair', or 'lengthGroup'."),
        action: z.enum(["create", "modify", "delete"]).describe("Action: 'create', 'modify', or 'delete'."),
        name: z.string().min(1).describe("Name of the net class, differential pair, or length group."),
        nets: z.array(z.string().min(1)).optional().describe("Member net names (for netClass or lengthGroup)."),
        positiveNet: z.string().min(1).optional().describe("Positive net name for differential pair."),
        negativeNet: z.string().min(1).optional().describe("Negative net name for differential pair."),
        targetImpedance: z
          .number()
          .positive()
          .optional()
          .describe("Target differential impedance in Ohms (e.g. 90, 100)."),
        traceWidth: z.number().positive().optional().describe("Trace width in mm."),
        differentialGap: z.number().positive().optional().describe("Differential pair spacing/gap in mm."),
        clearance: z.number().positive().optional().describe("Isolation clearance in mm (for netClass)."),
        viaDiameter: z.number().positive().optional().describe("Via outer diameter in mm (for netClass)."),
        viaHoleDiameter: z.number().positive().optional().describe("Via drill hole diameter in mm (for netClass)."),
        toleranceMm: z.number().positive().optional().describe("Length matching skew tolerance in mm."),
        targetLengthMm: z.number().positive().optional().describe("Target length in mm for length group."),
        properties: z
          .record(z.string(), z.unknown())
          .optional()
          .describe("Property modifications dictionary (for modify action)."),
        target: DocumentTargetSchema.optional().describe("Expected active PCB target."),
        timeoutMs: DefaultTimeoutSchema.default(30_000)
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false
      }
    },
    async (params) => {
      try {
        const timeoutMs = params.timeoutMs ?? 30_000;
        const result = (await bridge.call("prepareNetConstraint", params, timeoutMs)) as Record<string, unknown>;

        const mutationId = String(result.mutationId ?? "");
        const confirmation = String(result.confirmation ?? "");
        const preview = (result.preview as { impact?: string; scope?: string }) ?? {};
        const summary = [
          `Prepared PCB ${params.entity} ${params.action} mutation:`,
          `Impact: ${preview.impact ?? "none"}`,
          `Scope: ${preview.scope ?? "active document"}`,
          `Confirmation phrase required: "${confirmation}"`,
          `Review the preview and run easyeda_confirmed_action with action="mutation", params={ mutationId: "${mutationId}" }, and the exact confirmation string.`
        ].join("\n");

        return ok(summary, result);
      } catch (error) {
        return fail(error);
      }
    }
  );

  registerReadTool(server, bridge, {
    name: "easyeda_get_pcb_3d_inspection",
    title: "Inspect PCB 3D models and vertical clearance",
    description:
      "Inspects 3D models, vertical board envelope (substrate thickness, top/bottom max heights, total enclosure clearance), missing STEP/OBJ models ranked by criticality, and 3D spatial interference collisions between components on the active PCB.",
    method: "getPcb3dInspection",
    inputSchema: {
      maxHeightMm: z
        .number()
        .positive()
        .optional()
        .describe("Maximum allowed vertical component height in mm for clearance check."),
      enclosureHeightMm: z
        .number()
        .positive()
        .optional()
        .describe("Internal enclosure height available in mm to evaluate fit/tight/exceeded status."),
      checkInterference: z
        .boolean()
        .default(true)
        .describe("Check 3D spatial bounding box collisions between components."),
      target: DocumentTargetSchema.optional(),
      timeoutMs: DefaultTimeoutSchema.default(30_000)
    },
    summary: "Inspected EasyEDA Pro PCB 3D models and vertical clearance."
  });

  registerReadTool(server, bridge, {
    name: "easyeda_get_pcb_3d_view",
    title: "Get PCB 3D view and rendering status",
    description:
      "Retrieves 3D camera angles, rendering layer visibility, STEP/OBJ 3D export support, and shortcuts to open the native 3D WebGL viewport.",
    method: "getPcb3dView",
    inputSchema: {
      viewAngle: z
        .enum(["top", "bottom", "isometric_ne", "isometric_sw", "front", "side"])
        .default("isometric_ne")
        .describe("Camera angle preset for 3D inspection."),
      target: DocumentTargetSchema.optional(),
      timeoutMs: DefaultTimeoutSchema.default(30_000)
    },
    summary: "Fetched EasyEDA Pro PCB 3D view settings and rendering status."
  });

  server.registerTool(
    "easyeda_prepare_pcb_external_import",
    {
      title: "Prepare PCB external layout or routing import",
      description:
        "Validates and stages external layout or routing files (Specctra SES, EasyEDA router JSON, EasyEDA layout JSON, DXF) with geometry validation, safety preview, and exact confirmation phrase. Does not modify the PCB until confirmed.",
      inputSchema: {
        format: z
          .enum(["specctra_ses", "easyeda_router_json", "easyeda_layout_json", "dxf"])
          .describe("External format to parse and import."),
        content: z.string().optional().describe("Inline text or JSON content of the external file."),
        filePath: z.string().optional().describe("Path of the file on this computer."),
        targetLayer: z
          .union([z.number(), z.string()])
          .optional()
          .describe(
            "Default or target PCB layer for imported geometries (default: 1 for Top, 11 for BoardOutline/DXF)."
          ),
        defaultNet: z.string().optional().describe("Default net name for imported routing traces."),
        layerMapping: z
          .record(z.string(), z.union([z.number(), z.string()]))
          .optional()
          .describe("External layer names to EasyEDA layer IDs."),
        netMapping: z.record(z.string(), z.string()).optional().describe("External net names to project net names."),
        unit: z
          .enum(["mm", "mil", "inch"])
          .optional()
          .describe(
            "Unit of the JSON or DXF coordinates. Default: mm, or the unit the DXF declares. Specctra files declare their own."
          ),
        replaceExistingRoutes: z
          .boolean()
          .default(false)
          .describe("SES only: also delete the old unlocked routes of its nets."),
        dryRunOnly: z
          .boolean()
          .default(false)
          .describe("If true, validates and parses geometry without staging a mutation."),
        target: DocumentTargetSchema.optional().describe("Expected active PCB target."),
        timeoutMs: DefaultTimeoutSchema.default(30_000)
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false
      }
    },
    async (params) => {
      try {
        let content = params.content;
        if (!content && params.filePath) {
          try {
            content = fs.readFileSync(params.filePath, "utf-8");
          } catch (fileErr) {
            return fail(new Error(`Failed to read external import file at "${params.filePath}": ${String(fileErr)}`));
          }
        }

        if (!content) {
          return fail(new Error("Either 'content' or 'filePath' must be provided for external import."));
        }

        const timeoutMs = params.timeoutMs ?? 30_000;
        const payload = {
          ...params,
          content
        };

        const result = (await bridge.call("preparePcbExternalImport", payload, timeoutMs)) as Record<string, unknown>;

        if (params.dryRunOnly || result.dryRun) {
          const preview = (result.preview as { impact?: string; scope?: string }) ?? {};
          const summary = [
            `Validated external ${params.format} content:`,
            `Status: Valid geometry`,
            `Impact: ${preview.impact ?? "Dry run only (no changes staged)"}`,
            `Scope: ${preview.scope ?? "active document"}`
          ].join("\n");
          return ok(summary, result);
        }

        const mutationId = String(result.mutationId ?? "");
        const confirmation = String(result.confirmation ?? "");
        const preview = (result.preview as { impact?: string; scope?: string }) ?? {};
        const summary = [
          `Prepared PCB external import mutation (${params.format}):`,
          `Impact: ${preview.impact ?? "none"}`,
          `Scope: ${preview.scope ?? "active document"}`,
          `Confirmation phrase required: "${confirmation}"`,
          `Review the preview and run easyeda_confirmed_action with action="mutation", params={ mutationId: "${mutationId}" }, and the exact confirmation string.`
        ].join("\n");

        return ok(summary, result);
      } catch (error) {
        return fail(error);
      }
    }
  );
}
