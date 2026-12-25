import { describe, expect, it, vi } from "vitest";
import { executeProjectDocumentMutation, prepareProjectDocumentMutation } from "./projectDocumentMutations.js";
import { createActionHandlers } from "../handlers/actionHandlers.js";
import { DrcRules } from "../drcRules.js";

describe("projectDocumentMutations & actionHandlers fixes", () => {
  it("bootstraps a brand new project with schematic, PCB, board, and opens the first schematic page", async () => {
    const createProject = vi.fn().mockResolvedValue("proj-new-1");
    const waitForReady = vi.fn().mockResolvedValue(true);
    const openProject = vi.fn().mockResolvedValue(true);
    const createSchematic = vi.fn().mockResolvedValue("sch-new-1");
    const createPcb = vi.fn().mockResolvedValue("pcb-new-1");
    const createBoard = vi.fn().mockResolvedValue("Board1");
    const openDocument = vi.fn().mockResolvedValue("tab-sch-1");

    const eda: Record<string, any> = {
      dmt_SelectControl: {
        getCurrentDocumentInfo: vi.fn().mockResolvedValue(undefined)
      },
      dmt_Project: {
        getCurrentProjectInfo: vi.fn().mockResolvedValue(undefined),
        createProject,
        waitForReady,
        openProject
      },
      dmt_Schematic: {
        createSchematic,
        getAllSchematicsInfo: vi.fn().mockResolvedValue([]),
        getAllSchematicPagesInfo: vi.fn().mockResolvedValue([{ uuid: "page-1", name: "P1" }])
      },
      dmt_Pcb: {
        createPcb,
        getAllPcbsInfo: vi.fn().mockResolvedValue([])
      },
      dmt_Board: {
        createBoard,
        getAllBoardsInfo: vi.fn().mockResolvedValue([])
      },
      dmt_Panel: {
        getAllPanelsInfo: vi.fn().mockResolvedValue([])
      },
      dmt_EditorControl: {
        openDocument
      }
    };

    const prepared = await prepareProjectDocumentMutation(() => eda, {
      action: "bootstrapProject",
      projectFriendlyName: "AI Blink Board",
      boardName: "MainBoard",
      description: "Created by AI"
    });

    expect(prepared.mutationId).toBeTruthy();
    expect(String(prepared.confirmation)).toContain("CONFIRM project:bootstrapProject");

    const actions = createActionHandlers(() => eda, new DrcRules(() => eda));
    const applied = (await actions.confirmedAction({
      action: "mutation",
      confirmation: prepared.confirmation,
      params: { mutationId: prepared.mutationId }
    })) as Record<string, any>;

    expect(applied.status).toBe("applied");
    expect(createProject).toHaveBeenCalledWith(
      "AI Blink Board",
      undefined,
      undefined,
      undefined,
      "Created by AI",
      undefined,
      undefined
    );
    expect(openProject).toHaveBeenCalledWith("proj-new-1");
    expect(createSchematic).toHaveBeenCalledWith("MainBoard");
    expect(createPcb).toHaveBeenCalledWith("MainBoard");
    expect(createBoard).toHaveBeenCalledWith("sch-new-1", "pcb-new-1");
    expect(openDocument).toHaveBeenCalledWith("page-1");
    expect(applied.after).toMatchObject({
      action: "bootstrapProject",
      projectUuid: "proj-new-1",
      schematicUuid: "sch-new-1",
      schematicPageUuid: "page-1",
      pcbUuid: "pcb-new-1",
      openedDocumentUuid: "page-1"
    });
  });

  it("names what a deletion removes and refuses an unknown document", async () => {
    const eda: Record<string, any> = {
      dmt_Pcb: { getAllPcbsInfo: async () => [{ uuid: "pcb-1", name: "Main PCB" }] },
      dmt_Board: { getAllBoardsInfo: async () => [{ name: "Board1" }] }
    };
    const prepare = (params: Record<string, unknown>) =>
      prepareProjectDocumentMutation(() => eda, params) as Promise<Record<string, any>>;

    const pcb = await prepare({ action: "deletePcb", pcbUuid: "pcb-1" });
    expect(pcb.preview.impact).toMatch(/Permanently deletes the PCB "Main PCB"/);
    const board = await prepare({ action: "deleteBoard", boardName: "Board1" });
    expect(board.preview.impact).toMatch(/Permanently deletes the board "Board1"/);
    await expect(prepare({ action: "deletePcb", pcbUuid: "pcb-2" })).rejects.toThrow(/no PCB "pcb-2"/);
  });

  it("supports createPanel, createSchematic, createPcb, and deleteBoard", async () => {
    const eda: Record<string, any> = {
      dmt_Schematic: { createSchematic: vi.fn().mockResolvedValue("sch-2") },
      dmt_Pcb: { createPcb: vi.fn().mockResolvedValue("pcb-2") },
      dmt_Panel: { createPanel: vi.fn().mockResolvedValue("pnl-1") },
      dmt_Board: { deleteBoard: vi.fn().mockResolvedValue(true) }
    };

    const r1 = await executeProjectDocumentMutation(() => eda, { action: "createSchematic", boardName: "B2" });
    expect(r1.executed).toBe(true);
    expect(r1.readback.result).toBe("sch-2");

    const r2 = await executeProjectDocumentMutation(() => eda, { action: "createPcb", boardName: "B2" });
    expect(r2.executed).toBe(true);
    expect(r2.readback.result).toBe("pcb-2");

    const r3 = await executeProjectDocumentMutation(() => eda, { action: "createPanel" });
    expect(r3.executed).toBe(true);
    expect(r3.readback.result).toBe("pnl-1");

    const r4 = await executeProjectDocumentMutation(() => eda, { action: "deleteBoard", boardName: "B2" });
    expect(r4.executed).toBe(true);
    expect(eda.dmt_Board.deleteBoard).toHaveBeenCalledWith("B2");
  });

  it("saves schematic with sch_Document.save when active document is schematic even if pcb_Document.save exists", async () => {
    const schSave = vi.fn().mockResolvedValue(true);
    const pcbSave = vi.fn().mockResolvedValue(true);
    const importChanges = vi.fn().mockResolvedValue(true);

    const eda: Record<string, any> = {
      dmt_SelectControl: {
        getCurrentDocumentInfo: vi.fn().mockResolvedValue({
          uuid: "sch-doc-1",
          name: "Schematic1",
          documentType: 1
        })
      },
      sch_Document: { save: schSave },
      pcb_Document: { save: pcbSave, importChanges }
    };

    const actions = createActionHandlers(() => eda, new DrcRules(() => eda));
    const saveRes = (await actions.confirmedAction({
      action: "save",
      confirmation: "confirma salvar"
    })) as Record<string, any>;

    expect(saveRes.saved).toBe(true);
    expect(saveRes.documentType).toBe("schematic");
    expect(schSave).toHaveBeenCalledTimes(1);
    expect(pcbSave).not.toHaveBeenCalled();

    const impRes = (await actions.confirmedAction({
      action: "importChanges",
      confirmation: "confirma importar",
      params: { uuid: "pcb-target-99" }
    })) as Record<string, any>;

    expect(impRes.imported).toBe(true);
    expect(impRes.documentUuid).toBe("pcb-target-99");
    expect(importChanges).toHaveBeenCalledWith("pcb-target-99", true);
  });
});
