import { apiError, ensureApi, optionalCall, pickString, sanitize, toArray } from "../helpers.js";
import { extractDocumentIdentity } from "../identity.js";
import { extensionMutations } from "./mutationManager.js";
import type { EasyEdaApi } from "../types.js";

const VALID_ACTIONS = [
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
] as const;

type ProjectDocumentAction = (typeof VALID_ACTIONS)[number];

function extractUuid(value: unknown): string | undefined {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (value && typeof value === "object") {
    return pickString(value as Record<string, unknown>, ["uuid", "documentUuid", "id"]);
  }
  return undefined;
}

export async function prepareProjectDocumentMutation(
  api: () => EasyEdaApi,
  params: Record<string, any>
): Promise<Record<string, unknown>> {
  const eda = api();
  const documentInfo = await optionalCall(() => eda.dmt_SelectControl?.getCurrentDocumentInfo?.());
  const target = extractDocumentIdentity(documentInfo);

  const action = String(params.action ?? "") as ProjectDocumentAction;
  if (!VALID_ACTIONS.includes(action)) {
    throw apiError("invalid_params", `Unsupported project document action: ${action}`);
  }

  if (action === "createProject" || action === "bootstrapProject") {
    const friendlyName = String(params.projectFriendlyName ?? params.name ?? "").trim();
    if (!friendlyName) {
      throw apiError("invalid_params", `projectFriendlyName (or name) is required for ${action}.`);
    }
  }
  if (action === "openProject" && !params.projectUuid) {
    throw apiError("invalid_params", "projectUuid is required for openProject.");
  }
  if (action === "modifySchematicName" && (!params.schematicUuid || !params.name)) {
    throw apiError("invalid_params", "schematicUuid and name are required for modifySchematicName.");
  }
  if (action === "deleteSchematic" && !params.schematicUuid) {
    throw apiError("invalid_params", "schematicUuid is required for deleteSchematic.");
  }
  if (action === "createSchematicPage" && !params.schematicUuid) {
    throw apiError("invalid_params", "schematicUuid is required for createSchematicPage.");
  }
  if (action === "modifySchematicPageName" && (!params.schematicPageUuid || !params.name)) {
    throw apiError("invalid_params", "schematicPageUuid and name are required for modifySchematicPageName.");
  }
  if (action === "reorderSchematicPages" && (!params.schematicUuid || !Array.isArray(params.pageOrder))) {
    throw apiError("invalid_params", "schematicUuid and pageOrder array are required for reorderSchematicPages.");
  }
  if (action === "deleteSchematicPage" && !params.schematicPageUuid) {
    throw apiError("invalid_params", "schematicPageUuid is required for deleteSchematicPage.");
  }
  if (action === "modifyPcbName" && (!params.pcbUuid || !params.name)) {
    throw apiError("invalid_params", "pcbUuid and name are required for modifyPcbName.");
  }
  if (action === "deletePcb" && !params.pcbUuid) {
    throw apiError("invalid_params", "pcbUuid is required for deletePcb.");
  }
  if (action === "modifyPanelName" && (!params.panelUuid || !params.name)) {
    throw apiError("invalid_params", "panelUuid and name are required for modifyPanelName.");
  }
  if (action === "deletePanel" && !params.panelUuid) {
    throw apiError("invalid_params", "panelUuid is required for deletePanel.");
  }
  if (action === "modifyBoardName" && (!params.originalBoardName || !params.name)) {
    throw apiError("invalid_params", "originalBoardName and name are required for modifyBoardName.");
  }
  if (action === "deleteBoard" && !params.boardName && !params.originalBoardName) {
    throw apiError("invalid_params", "boardName (or originalBoardName) is required for deleteBoard.");
  }
  if (action === "modifyProjectDescription" && !params.projectUuid) {
    throw apiError("invalid_params", "projectUuid is required for modifyProjectDescription.");
  }

  const currentProject = await optionalCall(() => eda.dmt_Project?.getCurrentProjectInfo?.());
  const pages = toArray(await optionalCall(() => eda.dmt_Schematic?.getAllSchematicPagesInfo?.()));
  const boards = toArray(await optionalCall(() => eda.dmt_Board?.getAllBoardsInfo?.()));
  const schematics = toArray(await optionalCall(() => eda.dmt_Schematic?.getAllSchematicsInfo?.()));
  const pcbs = toArray(await optionalCall(() => eda.dmt_Pcb?.getAllPcbsInfo?.()));
  const panels = toArray(await optionalCall(() => eda.dmt_Panel?.getAllPanelsInfo?.()));

  const before: Record<string, unknown> = {
    currentProjectUuid: currentProject
      ? pickString(currentProject as Record<string, unknown>, ["uuid", "id"])
      : undefined,
    schematicCount: schematics.length,
    schematicPageCount: pages.length,
    pcbCount: pcbs.length,
    panelCount: panels.length,
    boardCount: boards.length
  };

  const deletions: Partial<Record<ProjectDocumentAction, [kind: string, items: unknown[], key: string, id: unknown]>> =
    {
      deleteSchematic: ["schematic", schematics, "uuid", params.schematicUuid],
      deleteSchematicPage: ["schematic page", pages, "uuid", params.schematicPageUuid],
      deletePcb: ["PCB", pcbs, "uuid", params.pcbUuid],
      deletePanel: ["panel", panels, "uuid", params.panelUuid],
      deleteBoard: ["board", boards, "name", params.boardName ?? params.originalBoardName]
    };
  let deletionImpact: string | undefined;
  const deletion = deletions[action];
  if (deletion) {
    const [kind, items, key, id] = deletion;
    const found = (items as Array<Record<string, unknown>>).find((item) => item?.[key] === id);
    if (!found && items.length > 0) {
      throw apiError("not_found", `The open project has no ${kind} "${String(id)}".`);
    }
    const name = found ? pickString(found, ["name"]) : undefined;
    before.deletes = { kind, id, name };
    deletionImpact = `Permanently deletes the ${kind} "${name ?? String(id)}" from the open project`;
  }

  const opensProject =
    action === "openProject" ||
    action === "bootstrapProject" ||
    (action === "createProject" && params.openAfterCreate !== false);
  if (opensProject) {
    before.warning =
      "Opening or switching projects in EasyEDA Pro discards any unsaved changes in the currently open project without prompting. Save open documents first if needed.";
  }

  const projectFriendlyName = params.projectFriendlyName ?? params.name;

  const operation = {
    action,
    projectFriendlyName,
    projectName: params.projectName,
    teamUuid: params.teamUuid,
    folderUuid: params.folderUuid,
    collaborationMode: params.collaborationMode,
    fileFormat: params.fileFormat,
    openAfterCreate: params.openAfterCreate,
    openSchematic: params.openSchematic,
    createPcb: params.createPcb,
    boardName: params.boardName,
    schematicUuid: params.schematicUuid,
    schematicPageUuid: params.schematicPageUuid,
    pcbUuid: params.pcbUuid,
    panelUuid: params.panelUuid,
    projectUuid: params.projectUuid,
    originalBoardName: params.originalBoardName,
    name: params.name,
    description: params.description,
    pageOrder: params.pageOrder
  };

  const impactMap: Partial<Record<ProjectDocumentAction, string>> = {
    createProject: `Creates a new EasyEDA Pro project "${projectFriendlyName}"${params.openAfterCreate !== false ? " and opens it (unsaved changes in the current project will be discarded)" : ""}`,
    openProject: `Opens EasyEDA Pro project ${params.projectUuid} (unsaved changes in the current project will be discarded)`,
    bootstrapProject: `Creates a new EasyEDA Pro project "${projectFriendlyName}", initializes schematic${params.createPcb !== false ? ", PCB, and board" : ""}, and opens the schematic ready for AI design (unsaved changes in the current project will be discarded)`
  };

  const record = extensionMutations.prepare({
    domain: "project",
    action,
    operation,
    target,
    before,
    requestedAfter: sanitize(operation),
    scope: `project:${action}`,
    impact: deletionImpact ?? impactMap[action] ?? `Modifies project document structure (${action})`
  });

  return {
    mutationId: record.mutationId,
    confirmation: record.confirmation,
    expiresAt: record.expiresAt,
    target: record.target,
    preview: record.preview
  };
}

export async function executeProjectDocumentMutation(
  api: () => EasyEdaApi,
  operation: Record<string, any>
): Promise<{ executed: boolean; readback: Record<string, unknown> }> {
  const eda = api();
  const action = String(operation.action ?? "");
  let result: unknown;

  switch (action) {
    case "createProject": {
      ensureApi("dmt_Project", "createProject", eda);
      const projectUuid = await eda.dmt_Project.createProject(
        operation.projectFriendlyName,
        operation.projectName,
        operation.teamUuid,
        operation.folderUuid,
        operation.description,
        operation.collaborationMode,
        operation.fileFormat
      );
      if (!projectUuid) {
        return {
          executed: false,
          readback: { action, projectUuid: null, error: "dmt_Project.createProject returned empty UUID" }
        };
      }
      await optionalCall(() => eda.dmt_Project?.waitForReady?.());
      let opened = false;
      if (operation.openAfterCreate !== false && eda.dmt_Project?.openProject) {
        opened = Boolean(await eda.dmt_Project.openProject(projectUuid));
        await optionalCall(() => eda.dmt_Project?.waitForReady?.());
      }
      return {
        executed: true,
        readback: {
          action,
          projectUuid: sanitize(projectUuid),
          projectFriendlyName: operation.projectFriendlyName,
          opened
        }
      };
    }

    case "openProject": {
      ensureApi("dmt_Project", "openProject", eda);
      const opened = await eda.dmt_Project.openProject(operation.projectUuid);
      await optionalCall(() => eda.dmt_Project?.waitForReady?.());
      const activeProject = await optionalCall(() => eda.dmt_Project?.getCurrentProjectInfo?.());
      return {
        executed: opened !== false,
        readback: {
          action,
          projectUuid: operation.projectUuid,
          opened: opened !== false,
          activeProject: sanitize(activeProject)
        }
      };
    }

    case "bootstrapProject": {
      ensureApi("dmt_Project", "createProject", eda);
      ensureApi("dmt_Project", "openProject", eda);
      ensureApi("dmt_Schematic", "createSchematic", eda);

      const projectUuid = await eda.dmt_Project.createProject(
        operation.projectFriendlyName,
        operation.projectName,
        operation.teamUuid,
        operation.folderUuid,
        operation.description,
        operation.collaborationMode,
        operation.fileFormat
      );
      if (!projectUuid) {
        return {
          executed: false,
          readback: { action, step: "createProject", error: "dmt_Project.createProject returned empty UUID" }
        };
      }

      await optionalCall(() => eda.dmt_Project?.waitForReady?.());
      const openedProject = await eda.dmt_Project.openProject(projectUuid);
      await optionalCall(() => eda.dmt_Project?.waitForReady?.());
      if (openedProject === false) {
        return {
          executed: false,
          readback: { action, step: "openProject", projectUuid, error: "Failed to open newly created project" }
        };
      }

      const boardName = operation.boardName ? String(operation.boardName).trim() : undefined;
      const schematicUuid = extractUuid(await eda.dmt_Schematic.createSchematic(boardName));
      await optionalCall(() => eda.dmt_Project?.waitForReady?.());

      let pcbUuid: string | undefined;
      if (operation.createPcb !== false && eda.dmt_Pcb?.createPcb) {
        pcbUuid = extractUuid(await eda.dmt_Pcb.createPcb(boardName));
        await optionalCall(() => eda.dmt_Project?.waitForReady?.());
      }

      let boardResult: unknown;
      const existingBoards = toArray(await optionalCall(() => eda.dmt_Board?.getAllBoardsInfo?.()));
      if (existingBoards.length === 0 && eda.dmt_Board?.createBoard && (schematicUuid || pcbUuid)) {
        boardResult = await optionalCall(() => eda.dmt_Board.createBoard(schematicUuid, pcbUuid));
        await optionalCall(() => eda.dmt_Project?.waitForReady?.());
      }

      // The editor names the board itself, so apply the requested name and read back what exists.
      const listBoards = async () =>
        toArray(await optionalCall(() => eda.dmt_Board?.getAllBoardsInfo?.())) as Array<Record<string, any>>;
      let boards = await listBoards();
      const currentName = boards.length === 1 ? pickString(boards[0], ["name"]) : undefined;
      if (boardName && currentName && currentName !== boardName && eda.dmt_Board?.modifyBoardName) {
        await optionalCall(() => eda.dmt_Board.modifyBoardName(currentName, boardName));
        await optionalCall(() => eda.dmt_Project?.waitForReady?.());
        boards = await listBoards();
      }
      const linkedBoard = boards.find(
        (board) => extractUuid(board.schematic) === schematicUuid && (!pcbUuid || extractUuid(board.pcb) === pcbUuid)
      );

      const pages = toArray(await optionalCall(() => eda.dmt_Schematic?.getAllSchematicPagesInfo?.()));
      let schematicPageUuid = pages.length > 0 ? extractUuid(pages[0]) : undefined;
      if (!schematicPageUuid && schematicUuid && eda.dmt_Schematic?.createSchematicPage) {
        schematicPageUuid = extractUuid(await optionalCall(() => eda.dmt_Schematic.createSchematicPage(schematicUuid)));
      }

      let openedDocumentUuid: string | undefined;
      const docToOpen = schematicPageUuid ?? schematicUuid;
      if (operation.openSchematic !== false && docToOpen && eda.dmt_EditorControl?.openDocument) {
        // Right after creation the editor may not accept the document yet, so try a second time.
        for (let attempt = 0; attempt < 2 && !openedDocumentUuid; attempt++) {
          if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 1_000));
          const tabId = await optionalCall(() => eda.dmt_EditorControl.openDocument(docToOpen));
          if (tabId) openedDocumentUuid = docToOpen;
        }
      }

      const currentDocInfo = await optionalCall(() => eda.dmt_SelectControl?.getCurrentDocumentInfo?.());

      return {
        executed: true,
        readback: {
          action,
          projectUuid: sanitize(projectUuid),
          projectFriendlyName: operation.projectFriendlyName,
          boardName: linkedBoard?.name ?? sanitize(boardResult),
          boardLinked: Boolean(linkedBoard),
          ...(boardName && linkedBoard && linkedBoard.name !== boardName ? { requestedBoardName: boardName } : {}),
          schematicUuid,
          schematicPageUuid,
          pcbUuid,
          openedDocumentUuid,
          activeDocument: extractDocumentIdentity(currentDocInfo)
        }
      };
    }

    case "createSchematic":
      ensureApi("dmt_Schematic", "createSchematic", eda);
      result = await eda.dmt_Schematic.createSchematic(operation.boardName);
      await optionalCall(() => eda.dmt_Project?.waitForReady?.());
      break;
    case "modifySchematicName":
      ensureApi("dmt_Schematic", "modifySchematicName", eda);
      result = await eda.dmt_Schematic.modifySchematicName(operation.schematicUuid, operation.name);
      break;
    case "deleteSchematic":
      ensureApi("dmt_Schematic", "deleteSchematic", eda);
      result = await eda.dmt_Schematic.deleteSchematic(operation.schematicUuid);
      break;
    case "createSchematicPage":
      ensureApi("dmt_Schematic", "createSchematicPage", eda);
      result = await eda.dmt_Schematic.createSchematicPage(operation.schematicUuid);
      break;
    case "modifySchematicPageName":
      ensureApi("dmt_Schematic", "modifySchematicPageName", eda);
      result = await eda.dmt_Schematic.modifySchematicPageName(operation.schematicPageUuid, operation.name);
      break;
    case "reorderSchematicPages":
      ensureApi("dmt_Schematic", "reorderSchematicPages", eda);
      result = await eda.dmt_Schematic.reorderSchematicPages(operation.schematicUuid, operation.pageOrder);
      break;
    case "deleteSchematicPage":
      ensureApi("dmt_Schematic", "deleteSchematicPage", eda);
      result = await eda.dmt_Schematic.deleteSchematicPage(operation.schematicPageUuid);
      break;
    case "createPcb":
      ensureApi("dmt_Pcb", "createPcb", eda);
      result = await eda.dmt_Pcb.createPcb(operation.boardName);
      await optionalCall(() => eda.dmt_Project?.waitForReady?.());
      break;
    case "modifyPcbName":
      ensureApi("dmt_Pcb", "modifyPcbName", eda);
      result = await eda.dmt_Pcb.modifyPcbName(operation.pcbUuid, operation.name);
      break;
    case "deletePcb":
      ensureApi("dmt_Pcb", "deletePcb", eda);
      result = await eda.dmt_Pcb.deletePcb(operation.pcbUuid);
      break;
    case "createPanel":
      ensureApi("dmt_Panel", "createPanel", eda);
      result = await eda.dmt_Panel.createPanel();
      await optionalCall(() => eda.dmt_Project?.waitForReady?.());
      break;
    case "modifyPanelName":
      ensureApi("dmt_Panel", "modifyPanelName", eda);
      result = await eda.dmt_Panel.modifyPanelName(operation.panelUuid, operation.name);
      break;
    case "deletePanel":
      ensureApi("dmt_Panel", "deletePanel", eda);
      result = await eda.dmt_Panel.deletePanel(operation.panelUuid);
      break;
    case "createBoard":
      ensureApi("dmt_Board", "createBoard", eda);
      result = await eda.dmt_Board.createBoard(operation.schematicUuid, operation.pcbUuid);
      break;
    case "modifyBoardName":
      ensureApi("dmt_Board", "modifyBoardName", eda);
      result = await eda.dmt_Board.modifyBoardName(operation.originalBoardName, operation.name);
      break;
    case "deleteBoard":
      ensureApi("dmt_Board", "deleteBoard", eda);
      result = await eda.dmt_Board.deleteBoard(operation.boardName ?? operation.originalBoardName);
      break;
    case "modifyProjectDescription":
      ensureApi("dmt_Project", "modifyProjectDescription", eda);
      result = await eda.dmt_Project.modifyProjectDescription(operation.projectUuid, operation.description);
      break;
    default:
      throw apiError("invalid_params", `Unsupported project document action: ${action}`);
  }

  return {
    executed: result !== false && result !== undefined,
    readback: {
      action,
      result: sanitize(result)
    }
  };
}
