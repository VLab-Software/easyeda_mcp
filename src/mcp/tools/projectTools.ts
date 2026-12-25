import * as z from "zod/v4";
import type { McpServer } from "@modelcontextprotocol/server";
import type { EditorClient } from "../../editor/EditorClient.js";
import { ok, fail } from "../toolResult.js";
import { DefaultTimeoutSchema, DocumentTargetSchema, registerReadTool } from "./common.js";

export function registerProjectTools(server: McpServer, bridge: EditorClient): void {
  registerReadTool(server, bridge, {
    name: "easyeda_get_project_structure",
    title: "Get Full Project Structure & Assembly Variants",
    description:
      "Inspect the complete EasyEDA Pro project hierarchy (project metadata, boards, schematics, schematic pages, PCBs, front panels, assembly variants, and editor version/edition) via eda.dmt_Project, eda.dmt_Board, eda.dmt_Schematic, eda.dmt_Pcb, eda.dmt_Panel, and eda.sys_Environment.",
    method: "getProjectStructure",
    inputSchema: {
      includeAssemblyVariants: z.boolean().default(true),
      timeoutMs: DefaultTimeoutSchema.default(15_000)
    },
    summary: "Fetched full EasyEDA Pro project structure."
  });

  registerReadTool(server, bridge, {
    name: "easyeda_list_teams",
    title: "List EasyEDA Pro Teams",
    description:
      "List direct and involved EasyEDA Pro teams plus the current team via eda.dmt_Team (online mode). Useful to obtain teamUuid when creating a new project.",
    method: "listTeams",
    inputSchema: {
      timeoutMs: DefaultTimeoutSchema.default(15_000)
    },
    summary: "Fetched EasyEDA Pro team listing."
  });

  registerReadTool(server, bridge, {
    name: "easyeda_get_schematic_annotations",
    title: "Get Schematic Notes, Rectangles & Polygons",
    description:
      "Inspect text notes (eda.sch_PrimitiveText), functional block frames (eda.sch_PrimitiveRectangle), and graphic polygons (eda.sch_PrimitivePolygon) on the active schematic sheet.",
    method: "getSchematicAnnotations",
    inputSchema: {
      includeTexts: z.boolean().default(true),
      includeRectangles: z.boolean().default(true),
      includePolygons: z.boolean().default(true),
      includeRaw: z.boolean().default(false),
      limit: z.number().int().min(1).max(1000).default(200),
      target: DocumentTargetSchema.optional(),
      timeoutMs: DefaultTimeoutSchema.default(20_000)
    },
    summary: "Fetched schematic annotations."
  });

  server.registerTool(
    "easyeda_prepare_schematic_annotation",
    {
      title: "Prepare Schematic Annotation or Title Block Mutation",
      description:
        "Stage creating, modifying, or deleting schematic text notes, functional block rectangles, polygons, or updating the schematic sheet title block (via eda.dmt_Schematic.modifySchematicPageTitleBlock). Requires confirmation via easyeda_confirmed_action.",
      inputSchema: {
        action: z.enum([
          "createText",
          "modifyText",
          "deleteText",
          "createRectangle",
          "modifyRectangle",
          "deleteRectangle",
          "createPolygon",
          "modifyPolygon",
          "deletePolygon",
          "createArc",
          "deleteArc",
          "createCircle",
          "deleteCircle",
          "modifyTitleBlock"
        ]),
        primitiveId: z.string().min(1).optional(),
        x: z.number().optional(),
        y: z.number().optional(),
        content: z.string().optional(),
        rotation: z.number().optional(),
        textColor: z.string().optional(),
        fontName: z.string().optional(),
        fontSize: z.number().positive().optional(),
        width: z.number().positive().optional(),
        height: z.number().positive().optional(),
        radius: z.number().positive().optional(),
        startX: z.number().optional(),
        startY: z.number().optional(),
        referenceX: z.number().optional(),
        referenceY: z.number().optional(),
        endX: z.number().optional(),
        endY: z.number().optional(),
        line: z.array(z.number()).optional(),
        color: z.string().optional(),
        fillColor: z.string().optional(),
        lineWidth: z.number().positive().optional(),
        lineType: z.union([z.string(), z.number()]).optional(),
        fillStyle: z.union([z.string(), z.number()]).optional(),
        showTitleBlock: z.boolean().optional(),
        titleBlockData: z.record(z.string(), z.unknown()).optional(),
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
        const result = await bridge.call("prepareSchematicAnnotation", params, timeoutMs);
        return ok("Prepared schematic annotation mutation.", { result });
      } catch (error) {
        return fail(error);
      }
    }
  );

  server.registerTool(
    "easyeda_prepare_project_document",
    {
      title: "Prepare Project, Board, Schematic, PCB or Panel Mutation",
      description:
        "Stage creating/opening/bootstrapping a brand-new EasyEDA Pro project from scratch, or creating/renaming/reordering/deleting schematics, schematic pages, PCBs, panels, boards, or updating project description via eda.dmt_Project, eda.dmt_Schematic, eda.dmt_Pcb, eda.dmt_Panel, and eda.dmt_Board. Use action='bootstrapProject' to create a project + schematic + PCB + board and open the schematic in a single confirmed step. Requires confirmation via easyeda_confirmed_action.",
      inputSchema: {
        action: z.enum([
          "createProject",
          "openProject",
          "bootstrapProject",
          "createSchematic",
          "modifySchematicName",
          "deleteSchematic",
          "createSchematicPage",
          "modifySchematicPageName",
          "reorderSchematicPages",
          "deleteSchematicPage",
          "createPcb",
          "modifyPcbName",
          "deletePcb",
          "createPanel",
          "modifyPanelName",
          "deletePanel",
          "createBoard",
          "modifyBoardName",
          "deleteBoard",
          "modifyProjectDescription"
        ]),
        projectFriendlyName: z.string().min(1).optional().describe("Display name for createProject / bootstrapProject"),
        projectName: z
          .string()
          .min(1)
          .optional()
          .describe("Optional internal project slug (letters, digits, hyphens) for createProject / bootstrapProject"),
        teamUuid: z
          .string()
          .min(1)
          .optional()
          .describe("Optional team UUID from easyeda_list_teams (defaults to personal)"),
        folderUuid: z.string().min(1).optional().describe("Optional destination folder UUID"),
        collaborationMode: z.union([z.string(), z.number()]).optional(),
        fileFormat: z.union([z.string(), z.number()]).optional(),
        openAfterCreate: z
          .boolean()
          .optional()
          .describe("Open project automatically after createProject (default true)"),
        openSchematic: z
          .boolean()
          .optional()
          .describe("Open created schematic page automatically after bootstrapProject (default true)"),
        createPcb: z
          .boolean()
          .optional()
          .describe("Also create a linked PCB document in bootstrapProject (default true)"),
        boardName: z
          .string()
          .min(1)
          .optional()
          .describe("Optional board name for bootstrapProject/createSchematic/createPcb/deleteBoard"),
        schematicUuid: z.string().min(1).optional(),
        schematicPageUuid: z.string().min(1).optional(),
        pcbUuid: z.string().min(1).optional(),
        panelUuid: z.string().min(1).optional(),
        projectUuid: z.string().min(1).optional(),
        originalBoardName: z.string().min(1).optional(),
        name: z.string().min(1).optional(),
        description: z.string().optional(),
        pageOrder: z
          .array(z.union([z.string().min(1), z.record(z.string(), z.unknown())]))
          .optional()
          .describe("All page UUIDs of the schematic in the new order, for reorderSchematicPages"),
        timeoutMs: DefaultTimeoutSchema.default(45_000)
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
        const result = await bridge.call("prepareProjectDocument", params, timeoutMs);
        return ok("Prepared project document mutation.", { result });
      } catch (error) {
        return fail(error);
      }
    }
  );
}
