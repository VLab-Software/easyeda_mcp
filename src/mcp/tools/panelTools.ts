import * as z from "zod/v4";
import type { McpServer } from "@modelcontextprotocol/server";
import type { EditorClient } from "../../editor/EditorClient.js";
import { DefaultTimeoutSchema, registerReadTool } from "./common.js";

export function registerPanelTools(server: McpServer, bridge: EditorClient): void {
  registerReadTool(server, bridge, {
    name: "easyeda_get_panel_snapshot",
    title: "Get Front Panel Snapshot",
    description:
      "Inspect EasyEDA Pro Front Panel / Enclosure documents, dimensions, layers, and primitives (rectangles, ellipses, arcs, paths, texts, dimensions, images) via eda.dmt_Panel, eda.pnl_Document, eda.pnl_Layer, and eda.pnl_Primitive*.",
    method: "getPanelSnapshot",
    inputSchema: {
      includePrimitives: z.boolean().default(true),
      limit: z.number().int().min(1).max(500).default(200),
      timeoutMs: DefaultTimeoutSchema.default(20_000)
    },
    summary: "Fetched EasyEDA Pro front panel snapshot."
  });

  registerReadTool(server, bridge, {
    name: "easyeda_run_panel_drc",
    title: "Run Front Panel DRC",
    description: "Execute the native Front Panel Design Rule Check via eda.pnl_Drc.check.",
    method: "runPanelDrc",
    inputSchema: {
      timeoutMs: DefaultTimeoutSchema.default(30_000)
    },
    summary: "Executed Front Panel DRC check."
  });

  registerReadTool(server, bridge, {
    name: "easyeda_export_panel",
    title: "Export Front Panel SVG or PDF",
    description:
      "Export the active Front Panel document as manufacturing SVG (svg), preview SVG (preview_svg), or PDF (pdf) via eda.pnl_ManufactureData.",
    method: "exportPanel",
    inputSchema: {
      format: z.enum(["svg", "preview_svg", "pdf"]).default("svg"),
      svgMargin: z.number().min(0).optional(),
      fileName: z.string().min(1).optional(),
      destinationPath: z.string().optional(),
      timeoutMs: DefaultTimeoutSchema.default(60_000)
    },
    summary: "Exported EasyEDA Pro front panel output."
  });
}
