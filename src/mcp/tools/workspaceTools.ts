import * as z from "zod/v4";
import type { McpServer } from "@modelcontextprotocol/server";
import type { EditorClient } from "../../editor/EditorClient.js";
import { ok, fail } from "../toolResult.js";
import { DefaultTimeoutSchema, DocumentTargetSchema } from "./common.js";

const IndicatorMarkerSchema = z.object({
  type: z.enum(["point", "circle", "rectangle", "line", "arc"]),
  x: z.number().optional(),
  y: z.number().optional(),
  r: z.number().positive().optional(),
  startX: z.number().optional(),
  startY: z.number().optional(),
  endX: z.number().optional(),
  endY: z.number().optional(),
  left: z.number().optional(),
  right: z.number().optional(),
  top: z.number().optional(),
  bottom: z.number().optional(),
  angle: z.number().optional()
});

const RgbaColorSchema = z.object({
  r: z.number().min(0).max(255),
  g: z.number().min(0).max(255),
  b: z.number().min(0).max(255),
  alpha: z.number().min(0).max(1).optional()
});

const Vector3Schema = z.object({
  x: z.number(),
  y: z.number(),
  z: z.number()
});

export function registerWorkspaceTools(server: McpServer, bridge: EditorClient): void {
  server.registerTool(
    "easyeda_set_indicator_markers",
    {
      title: "Set or Clear Canvas Indicator Markers",
      description:
        "Draw or clear non-destructive visual review indicator markers (points, circles, rectangles, lines, arcs) directly on the EasyEDA Pro schematic or PCB canvas via eda.dmt_EditorControl.generateIndicatorMarkers / removeIndicatorMarkers.",
      inputSchema: {
        action: z.enum(["set", "clear"]).default("set"),
        markers: z.array(IndicatorMarkerSchema).max(200).optional(),
        color: RgbaColorSchema.optional(),
        lineWidth: z.number().positive().max(50).optional(),
        zoom: z.boolean().default(false),
        tabId: z.string().min(1).optional(),
        target: DocumentTargetSchema.optional(),
        timeoutMs: DefaultTimeoutSchema
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false
      }
    },
    async (args) => {
      try {
        const { timeoutMs, ...params } = args;
        const result = await bridge.call("setIndicatorMarkers", params, timeoutMs);
        return ok("Updated EasyEDA Pro canvas indicator markers.", { result });
      } catch (error) {
        return fail(error);
      }
    }
  );

  server.registerTool(
    "easyeda_cross_probe_select",
    {
      title: "Cross-Probe and Select Primitives",
      description:
        "Programmatically select or cross-probe components, pins, nets, or primitive IDs on the schematic or PCB canvas via eda.sch_SelectControl / eda.pcb_SelectControl, with optional zoom-to-selection or clear.",
      inputSchema: {
        scope: z.enum(["auto", "schematic", "pcb"]).default("auto"),
        clear: z.boolean().default(false),
        primitiveIds: z.array(z.string().min(1)).max(500).optional(),
        components: z.array(z.string().min(1)).max(200).optional(),
        pins: z.array(z.string().min(1)).max(200).optional(),
        nets: z.array(z.string().min(1)).max(200).optional(),
        zoomToSelected: z.boolean().default(false),
        tabId: z.string().min(1).optional(),
        target: DocumentTargetSchema.optional(),
        timeoutMs: DefaultTimeoutSchema
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false
      }
    },
    async (args) => {
      try {
        const { timeoutMs, ...params } = args;
        const result = await bridge.call("crossProbeSelect", params, timeoutMs);
        return ok("Updated EasyEDA Pro canvas selection.", { result });
      } catch (error) {
        return fail(error);
      }
    }
  );

  server.registerTool(
    "easyeda_manage_workspace_view",
    {
      title: "Manage Workspace Previews & Split Screens",
      description:
        "Open PCB 2D/3D previews, create or merge split-screen views, zoom to all primitives, or close a document tab via eda.dmt_EditorControl.",
      inputSchema: {
        action: z.enum([
          "open_2d_preview",
          "open_3d_preview",
          "create_split_screen",
          "tile_all",
          "merge_all",
          "close_tab",
          "zoom_all"
        ]),
        tabId: z.string().min(1).optional(),
        splitScreenId: z.string().min(1).optional(),
        direction: z.enum(["horizontal", "vertical"]).optional(),
        discardUnsavedChanges: z
          .boolean()
          .optional()
          .describe("Must be true to close a tab. EasyEDA Pro drops unsaved changes without asking."),

        timeoutMs: DefaultTimeoutSchema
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
        const result = await bridge.call("manageWorkspaceView", params, timeoutMs);
        return ok("Executed EasyEDA Pro workspace view action.", { result });
      } catch (error) {
        return fail(error);
      }
    }
  );

  server.registerTool(
    "easyeda_control_3d_camera",
    {
      title: "Inspect or Control PCB 3D Preview Camera",
      description:
        "Inspect the 3D preview engine (webgpu/cpu) and current camera pose, or move the 3D camera to a specific position/target/projection via eda.pcb_3DPreview.",
      inputSchema: {
        action: z.enum(["get", "set"]).default("get"),
        position: Vector3Schema.optional(),
        target: Vector3Schema.optional(),
        up: Vector3Schema.optional(),
        scale: z.number().positive().optional(),
        isOrth: z.boolean().optional(),
        timeoutMs: DefaultTimeoutSchema
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false
      }
    },
    async (args) => {
      try {
        const { timeoutMs, ...params } = args;
        const result = await bridge.call("control3dCamera", params, timeoutMs);
        return ok("Executed PCB 3D preview camera operation.", { result });
      } catch (error) {
        return fail(error);
      }
    }
  );
}
