import type { McpServer } from "@modelcontextprotocol/server";
import type { EditorClient } from "../editor/EditorClient.js";
import { registerStatusTools } from "./tools/statusTools.js";
import { registerSchematicTools } from "./tools/schematicTools.js";
import { registerPcbTools } from "./tools/pcbTools.js";
import { registerDrcTools } from "./tools/drcTools.js";
import { registerExportTools } from "./tools/exportTools.js";
import { registerDocumentTools } from "./tools/documentTools.js";
import { registerSchematicMutationTools } from "./tools/schematicMutationTools.js";
import { registerActionTools } from "./tools/actionTools.js";
import { registerSpiceTools } from "./tools/spiceTools.js";
import { registerWorkspaceTools } from "./tools/workspaceTools.js";
import { registerPcbAdvancedTools } from "./tools/pcbAdvancedTools.js";
import { registerLibraryTools } from "./tools/libraryTools.js";
import { registerProjectTools } from "./tools/projectTools.js";
import { registerAdvancedExportTools } from "./tools/advancedExportTools.js";
import { registerApiTools } from "./tools/apiTools.js";
import { registerPanelTools } from "./tools/panelTools.js";
import { DefaultTimeoutSchema, hasExplicitMutationConfirmation, registerReadTool } from "./tools/common.js";

export { DefaultTimeoutSchema, hasExplicitMutationConfirmation, registerReadTool };

export function registerEasyEdaTools(server: McpServer, bridge: EditorClient): void {
  registerStatusTools(server, bridge);
  registerSchematicTools(server, bridge);
  registerPcbTools(server, bridge);
  registerPcbAdvancedTools(server, bridge);
  registerDrcTools(server, bridge);
  registerExportTools(server, bridge);
  registerAdvancedExportTools(server, bridge);
  registerDocumentTools(server, bridge);
  registerProjectTools(server, bridge);
  registerWorkspaceTools(server, bridge);
  registerLibraryTools(server, bridge);
  registerPanelTools(server, bridge);
  registerSchematicMutationTools(server, bridge);
  registerActionTools(server, bridge);
  registerSpiceTools(server, bridge);
  registerApiTools(server, bridge);
}
