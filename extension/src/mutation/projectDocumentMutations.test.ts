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
        getCurrentProjectInfo: vi.fn().mockResolvedValue({ uuid: "proj-new-1" }),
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

  it("waits for the default board of a new project and uses it instead of adding documents", async () => {
    let boards: Array<Record<string, any>> = [];
    const defaultBoard = {
      name: "Board1",
      schematic: { uuid: "sch-1", page: [{ uuid: "page-1" }] },
      pcb: { uuid: "pcb-1" }
    };
    const createSchematic = vi.fn();
    const createPcb = vi.fn();
    const eda: Record<string, any> = {
      dmt_Project: {
        createProject: async () => "proj-1",
        // The editor resolves this call before the project tree has its documents.
        openProject: async () => {
          setTimeout(() => (boards = [defaultBoard]), 300);
          return true;
        },
        getCurrentProjectInfo: async () => ({ uuid: "proj-1" })
      },
      dmt_Schematic: {
        createSchematic,
        getAllSchematicsInfo: async () => boards.map((board) => board.schematic),
        getAllSchematicPagesInfo: async () => boards.flatMap((board) => board.schematic.page)
      },
      dmt_Pcb: { createPcb, getAllPcbsInfo: async () => boards.map((board) => board.pcb) },
      dmt_Board: {
        getAllBoardsInfo: async () => boards,
        modifyBoardName: async (from: string, to: string) => {
          boards = boards.map((board) => (board.name === from ? { ...board, name: to } : board));
          return true;
        }
      },
      dmt_EditorControl: { openDocument: async () => "tab-1" }
    };

    const result = await executeProjectDocumentMutation(() => eda, {
      action: "bootstrapProject",
      projectFriendlyName: "New",
      boardName: "Main"
    });

    expect(result.executed).toBe(true);
    expect(result.readback).toMatchObject({
      boardName: "Main",
      boardLinked: true,
      schematicUuid: "sch-1",
      schematicPageUuid: "page-1",
      pcbUuid: "pcb-1",
      openedDocumentUuid: "page-1"
    });
    expect(createSchematic).not.toHaveBeenCalled();
    expect(createPcb).not.toHaveBeenCalled();
  });

  it("never touches the previous project while the editor still lists its documents", async () => {
    const board = (project: string) => ({
      name: "Board1",
      parentProjectUuid: project,
      schematic: { uuid: `sch-${project}`, parentProjectUuid: project },
      pcb: { uuid: `pcb-${project}`, parentProjectUuid: project }
    });
    let boards = [board("old")];
    const renamed: string[] = [];
    const eda: Record<string, any> = {
      dmt_Project: {
        createProject: async () => "new",
        openProject: async () => {
          setTimeout(() => (boards = [board("new")]), 300);
          return true;
        },
        getCurrentProjectInfo: async () => ({ uuid: "new" })
      },
      dmt_Schematic: {
        createSchematic: vi.fn(),
        getAllSchematicsInfo: async () => boards.map((item) => item.schematic),
        getAllSchematicPagesInfo: async () =>
          boards.map((item) => ({ uuid: `page-${item.parentProjectUuid}`, parentSchematicUuid: item.schematic.uuid }))
      },
      dmt_Pcb: { getAllPcbsInfo: async () => boards.map((item) => item.pcb) },
      dmt_Board: {
        getAllBoardsInfo: async () => boards,
        modifyBoardName: async (_from: string, to: string) => {
          renamed.push(boards[0]!.parentProjectUuid);
          boards = boards.map((item) => ({ ...item, name: to }));
          return true;
        }
      },
      dmt_EditorControl: { openDocument: async () => "tab" }
    };
    const { readback } = await executeProjectDocumentMutation(() => eda, {
      action: "bootstrapProject",
      projectFriendlyName: "New",
      boardName: "Main"
    });
    expect(renamed).toEqual(["new"]);
    expect(readback).toMatchObject({ schematicUuid: "sch-new", pcbUuid: "pcb-new", schematicPageUuid: "page-new" });
  });

  it("does not report a project as open while the editor stays on the previous one", async () => {
    const eda: Record<string, any> = {
      dmt_Project: {
        createProject: async () => "new",
        openProject: async () => true,
        getCurrentProjectInfo: async () => ({ uuid: "old" })
      },
      dmt_Schematic: { createSchematic: vi.fn(), getAllSchematicsInfo: async () => [{ uuid: "s" }] }
    };
    const run = (operation: Record<string, unknown>) => executeProjectDocumentMutation(() => eda, operation);
    const [opened, created, bootstrapped] = await Promise.allSettled([
      run({ action: "openProject", projectUuid: "new" }),
      run({ action: "createProject", projectFriendlyName: "New" }),
      run({ action: "bootstrapProject", projectFriendlyName: "New" })
    ]);
    expect(opened).toMatchObject({ status: "rejected", reason: { message: expect.stringMatching(/did not switch/) } });
    expect(created).toMatchObject({ value: { executed: true, readback: { projectUuid: "new", opened: false } } });
    expect(bootstrapped).toMatchObject({
      status: "rejected",
      reason: { message: expect.stringMatching(/new was created, but the setup stopped at openProject/) }
    });
    expect(eda.dmt_Schematic.createSchematic).not.toHaveBeenCalled();
  });

  it("does not report success when the new project has no schematic", async () => {
    const eda: Record<string, any> = {
      dmt_Project: {
        createProject: async () => "proj-1",
        openProject: async () => true,
        getCurrentProjectInfo: async () => ({ uuid: "proj-1" })
      },
      dmt_Schematic: { createSchematic: async () => undefined, getAllSchematicsInfo: async () => [] }
    };
    await expect(
      executeProjectDocumentMutation(() => eda, { action: "bootstrapProject", projectFriendlyName: "New" })
    ).rejects.toThrow(/proj-1 was created, but the setup stopped at createSchematic/);
  });

  it("reorders pages by UUID and refuses an incomplete list", async () => {
    const pages = ["a", "b"].map((uuid) => ({ uuid, name: uuid, parentSchematicUuid: "sch-1" }));
    const reorderSchematicPages = vi.fn(async (_uuid: string, _pages: unknown[]) => true);
    const eda: Record<string, any> = {
      dmt_Schematic: {
        reorderSchematicPages,
        getAllSchematicPagesInfo: async () => [...pages, { uuid: "c", parentSchematicUuid: "sch-2" }]
      }
    };
    const reorder = (pageOrder: unknown[]) =>
      executeProjectDocumentMutation(() => eda, {
        action: "reorderSchematicPages",
        schematicUuid: "sch-1",
        pageOrder
      });
    expect((await reorder(["b", pages[0]])).executed).toBe(true);
    expect(reorderSchematicPages).toHaveBeenCalledWith("sch-1", [pages[1], pages[0]]);
    await expect(reorder(["b"])).rejects.toThrow(/each page of the schematic once/);
    await expect(reorder(["b", "b"])).rejects.toThrow(/each page/);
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

    // Neither side can be read here, so what the import would remove is not known.
    const direct = (params?: object) =>
      actions.confirmedAction({ action: "importChanges", confirmation: "confirma importar", params });
    await expect(direct()).rejects.toThrow(/could not both be read/);
    await expect(direct({ uuid: "pcb-target-99" })).rejects.toThrow(/schematic of the active board/);
    expect(importChanges).not.toHaveBeenCalled();
  });
});
