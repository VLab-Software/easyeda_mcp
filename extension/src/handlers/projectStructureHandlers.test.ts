import { describe, expect, it, vi } from "vitest";
import { createProjectStructureHandlers } from "./projectStructureHandlers.js";

describe("projectStructureHandlers", () => {
  it("returns complete project structure and environment info", async () => {
    const handlers = createProjectStructureHandlers(() => ({
      dmt_SelectControl: { getCurrentDocumentInfo: vi.fn().mockResolvedValue({ uuid: "sch-1", documentType: 1 }) },
      dmt_Project: { getCurrentProjectInfo: vi.fn().mockResolvedValue({ uuid: "proj-1", friendlyName: "Demo" }) },
      dmt_Board: {
        getAllBoardsInfo: vi.fn().mockResolvedValue([{ name: "Board1" }]),
        getCurrentBoardInfo: vi.fn().mockResolvedValue({ name: "Board1" })
      },
      dmt_Schematic: {
        getAllSchematicsInfo: vi.fn().mockResolvedValue([{ uuid: "sch-1" }]),
        getAllSchematicPagesInfo: vi.fn().mockResolvedValue([{ uuid: "pg-1" }, { uuid: "pg-2" }])
      },
      dmt_Pcb: { getAllPcbsInfo: vi.fn().mockResolvedValue([{ uuid: "pcb-1" }]) },
      dmt_Panel: { getAllPanelsInfo: vi.fn().mockResolvedValue([]) },
      sch_ManufactureData: {
        getAssemblyVariantsConfigs: vi.fn().mockResolvedValue([{ text: "Default", value: "def" }])
      },
      sys_Environment: {
        getEditorCurrentVersion: vi.fn().mockResolvedValue("4.2.0"),
        isEasyEDAProEdition: vi.fn().mockResolvedValue(true)
      }
    }));

    const res = (await handlers.getProjectStructure({})) as Record<string, unknown>;
    expect(res.counts).toEqual({ boards: 1, schematics: 1, schematicPages: 2, pcbs: 1, panels: 0 });
    expect((res.environment as Record<string, unknown>).editorVersion).toBe("4.2.0");
  });

  it("reads schematic text, rectangle, and polygon annotations", async () => {
    const handlers = createProjectStructureHandlers(() => ({
      dmt_SelectControl: { getCurrentDocumentInfo: vi.fn().mockResolvedValue({ uuid: "sch-1", documentType: 1 }) },
      sch_PrimitiveText: { getAll: vi.fn().mockResolvedValue([{ primitiveId: "t1", content: "Power Stage" }]) },
      sch_PrimitiveRectangle: { getAll: vi.fn().mockResolvedValue([{ primitiveId: "r1", width: 200, height: 100 }]) },
      sch_PrimitivePolygon: { getAll: vi.fn().mockResolvedValue([]) }
    }));

    const res = (await handlers.getSchematicAnnotations({})) as Record<string, unknown>;
    expect(res.counts).toEqual({ texts: 1, rectangles: 1, polygons: 0 });
  });
});
