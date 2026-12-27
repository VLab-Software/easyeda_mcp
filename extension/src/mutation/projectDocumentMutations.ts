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
      "Save the open documents first. With unsaved changes EasyEDA Pro can stop to ask on screen, or drop the changes when it switches projects.";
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
    createProject: `Creates a new EasyEDA Pro project "${projectFriendlyName}"${params.openAfterCreate !== false ? " and opens it (unsaved changes in the current project can be lost, so save first)" : ""}`,
    openProject: `Opens EasyEDA Pro project ${params.projectUuid} (unsaved changes in the current project can be lost, so save first)`,
    bootstrapProject: `Creates a new EasyEDA Pro project "${projectFriendlyName}", initializes schematic${params.createPcb !== false ? ", PCB, and board" : ""}, and opens the schematic ready for AI design (unsaved changes in the current project can be lost, so save first)`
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

/**
 * Right after openProject the editor can still list the documents of the project that was open before.
 * Without this filter a change meant for the new project could reach the previous one.
 */
function ofProject(items: unknown, projectUuid: string): Array<Record<string, any>> {
  return (toArray(items) as Array<Record<string, any>>).filter(
    (item) => item?.parentProjectUuid === undefined || item.parentProjectUuid === projectUuid
  );
}

async function listBoards(eda: EasyEdaApi, projectUuid: string): Promise<Array<Record<string, any>>> {
  return ofProject(await optionalCall(() => eda.dmt_Board?.getAllBoardsInfo?.()), projectUuid);
}

async function isCurrentProject(eda: EasyEdaApi, projectUuid: string): Promise<boolean> {
  return extractUuid(await optionalCall(() => eda.dmt_Project?.getCurrentProjectInfo?.())) === projectUuid;
}

/**
 * openProject resolves before the project tree is loaded, and a new project gets a default board shortly after that.
 * Returns once the project has a schematic or a PCB, or after the timeout for a project that really is empty.
 */
async function waitForProjectTree(eda: EasyEdaApi, projectUuid: string, timeoutMs = 4_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await isCurrentProject(eda, projectUuid)) {
      const documents = [
        ...ofProject(await optionalCall(() => eda.dmt_Schematic?.getAllSchematicsInfo?.()), projectUuid),
        ...ofProject(await optionalCall(() => eda.dmt_Pcb?.getAllPcbsInfo?.()), projectUuid)
      ];
      if (documents.length > 0) return;
    }
    if (Date.now() >= deadline) return;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

/** The editor needs the full page items, and dropping one from the list could lose it, so every page must be there. */
async function resolvePageOrder(eda: EasyEdaApi, schematicUuid: string, pageOrder: unknown[]): Promise<unknown[]> {
  const pages = toArray(await optionalCall(() => eda.dmt_Schematic?.getAllSchematicPagesInfo?.())).filter(
    (page) => (page as Record<string, unknown>)?.parentSchematicUuid === schematicUuid
  );
  const ordered = pageOrder.map((entry) => pages.find((page) => extractUuid(page) === extractUuid(entry)));
  if (ordered.includes(undefined) || new Set(ordered).size !== pages.length || ordered.length !== pages.length) {
    throw apiError(
      "invalid_params",
      `pageOrder must list each page of the schematic once: ${pages.map((page) => extractUuid(page)).join(", ")}.`
    );
  }
  return ordered;
}

const PROJECT_NOT_SWITCHED =
  "The editor did not switch to the project. It may be asking on screen whether to save the current one: answer it, or save first, and try again.";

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
        if (opened) {
          await waitForProjectTree(eda, projectUuid);
          opened = await isCurrentProject(eda, projectUuid);
        }
      }
      return {
        executed: true,
        readback: {
          action,
          projectUuid: sanitize(projectUuid),
          projectFriendlyName: operation.projectFriendlyName,
          opened,
          ...(operation.openAfterCreate !== false && !opened ? { warning: PROJECT_NOT_SWITCHED } : {})
        }
      };
    }

    case "openProject": {
      ensureApi("dmt_Project", "openProject", eda);
      const accepted = await eda.dmt_Project.openProject(operation.projectUuid);
      if (accepted !== false) await waitForProjectTree(eda, operation.projectUuid);
      const activeProject = await optionalCall(() => eda.dmt_Project?.getCurrentProjectInfo?.());
      if (accepted === false || extractUuid(activeProject) !== operation.projectUuid) {
        throw apiError("mutation_rejected", PROJECT_NOT_SWITCHED);
      }
      return {
        executed: true,
        readback: {
          action,
          projectUuid: operation.projectUuid,
          opened: true,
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
        throw apiError("bootstrap_incomplete", "dmt_Project.createProject returned empty UUID");
      }

      await optionalCall(() => eda.dmt_Project?.waitForReady?.());
      const openedProject = await eda.dmt_Project.openProject(projectUuid);
      if (openedProject === false) {
        throw apiError(
          "bootstrap_incomplete",
          `Project ${projectUuid} was created, but the setup stopped at openProject. Failed to open newly created project`
        );
      }
      await waitForProjectTree(eda, projectUuid);
      if (!(await isCurrentProject(eda, projectUuid))) {
        throw apiError(
          "bootstrap_incomplete",
          `Project ${projectUuid} was created, but the setup stopped at openProject. ${PROJECT_NOT_SWITCHED}`
        );
      }

      const boardName = operation.boardName ? String(operation.boardName).trim() : undefined;
      // EasyEDA Pro usually adds a default board with a schematic and a PCB, so use it instead of adding a second one.
      let boards = await listBoards(eda, projectUuid);
      let schematicUuid = extractUuid(boards[0]?.schematic);
      let pcbUuid = extractUuid(boards[0]?.pcb);
      if (!schematicUuid) {
        schematicUuid = extractUuid(await eda.dmt_Schematic.createSchematic(boards[0]?.name ?? boardName));
        await optionalCall(() => eda.dmt_Project?.waitForReady?.());
      }
      if (!schematicUuid) {
        throw apiError(
          "bootstrap_incomplete",
          `Project ${projectUuid} was created, but the setup stopped at createSchematic. EasyEDA Pro did not create a schematic`
        );
      }
      if (!pcbUuid && operation.createPcb !== false && eda.dmt_Pcb?.createPcb) {
        pcbUuid = extractUuid(await eda.dmt_Pcb.createPcb(boards[0]?.name ?? boardName));
        await optionalCall(() => eda.dmt_Project?.waitForReady?.());
      }

      let boardResult: unknown;
      boards = await listBoards(eda, projectUuid);
      if (boards.length === 0 && eda.dmt_Board?.createBoard) {
        boardResult = await optionalCall(() => eda.dmt_Board.createBoard(schematicUuid, pcbUuid));
        await optionalCall(() => eda.dmt_Project?.waitForReady?.());
        boards = await listBoards(eda, projectUuid);
      }

      const pages = (
        toArray(await optionalCall(() => eda.dmt_Schematic?.getAllSchematicPagesInfo?.())) as Array<Record<string, any>>
      ).filter((page) => page?.parentSchematicUuid === undefined || page.parentSchematicUuid === schematicUuid);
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

      // The editor names the board itself. A rename right after the project opens can be lost, so check that it stayed.
      for (let attempt = 0; attempt < 4 && boardName && eda.dmt_Board?.modifyBoardName; attempt++) {
        const currentName = boards.length === 1 ? pickString(boards[0], ["name"]) : undefined;
        if (!currentName || currentName === boardName) break;
        await optionalCall(() => eda.dmt_Board.modifyBoardName(currentName, boardName));
        await new Promise((resolve) => setTimeout(resolve, 500));
        boards = await listBoards(eda, projectUuid);
      }
      const linkedBoard = boards.find(
        (board) => extractUuid(board.schematic) === schematicUuid && (!pcbUuid || extractUuid(board.pcb) === pcbUuid)
      );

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
      result = await eda.dmt_Schematic.reorderSchematicPages(
        operation.schematicUuid,
        await resolvePageOrder(eda, operation.schematicUuid, operation.pageOrder)
      );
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
      if (result === false) {
        throw apiError("mutation_rejected", "EasyEDA Pro refused to change the project description.");
      }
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
