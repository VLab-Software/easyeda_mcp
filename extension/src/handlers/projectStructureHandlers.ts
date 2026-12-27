import { optionalCall, sanitize, toArray } from "../helpers.js";
import { assertDocumentTargetMatch, extractDocumentIdentity } from "../identity.js";
import type { EasyEdaApi, RpcHandler } from "../types.js";

export function createProjectStructureHandlers(api: () => EasyEdaApi): Record<string, RpcHandler> {
  async function getProjectStructure(params: Record<string, any>): Promise<Record<string, unknown>> {
    const eda = api();
    const documentInfo = await optionalCall(() => eda.dmt_SelectControl?.getCurrentDocumentInfo?.());
    const target = extractDocumentIdentity(documentInfo);

    const projectInfo = await optionalCall(() => eda.dmt_Project?.getCurrentProjectInfo?.());
    const boards = await optionalCall(() => eda.dmt_Board?.getAllBoardsInfo?.());
    const currentBoard = await optionalCall(() => eda.dmt_Board?.getCurrentBoardInfo?.());
    const schematics = await optionalCall(() => eda.dmt_Schematic?.getAllSchematicsInfo?.());
    const schematicPages = await optionalCall(() => eda.dmt_Schematic?.getAllSchematicPagesInfo?.());
    const pcbs = await optionalCall(() => eda.dmt_Pcb?.getAllPcbsInfo?.());
    const panels = await optionalCall(() => eda.dmt_Panel?.getAllPanelsInfo?.());
    const assemblyVariants =
      params.includeAssemblyVariants !== false
        ? await optionalCall(() => eda.sch_ManufactureData?.getAssemblyVariantsConfigs?.())
        : undefined;

    const editorVersion = await optionalCall(() => eda.sys_Environment?.getEditorCurrentVersion?.());
    const isEasyEdaPro = await optionalCall(() => eda.sys_Environment?.isEasyEDAProEdition?.());
    const isJlcEdaPro = await optionalCall(() => eda.sys_Environment?.isJLCEDAProEdition?.());
    const isPrivate = await optionalCall(() => eda.sys_Environment?.isProPrivateEdition?.());

    return {
      target,
      environment: {
        editorVersion: sanitize(editorVersion),
        isEasyEdaPro: Boolean(isEasyEdaPro),
        isJlcEdaPro: Boolean(isJlcEdaPro),
        isPrivateEdition: Boolean(isPrivate)
      },
      project: sanitize(projectInfo),
      currentBoard: sanitize(currentBoard),
      counts: {
        boards: toArray(boards).length,
        schematics: toArray(schematics).length,
        schematicPages: toArray(schematicPages).length,
        pcbs: toArray(pcbs).length,
        panels: toArray(panels).length
      },
      boards: sanitize(toArray(boards)),
      schematics: sanitize(toArray(schematics)),
      schematicPages: sanitize(toArray(schematicPages)),
      pcbs: sanitize(toArray(pcbs)),
      panels: sanitize(toArray(panels)),
      ...(assemblyVariants !== undefined ? { assemblyVariants: sanitize(toArray(assemblyVariants)) } : {})
    };
  }

  async function getSchematicAnnotations(params: Record<string, any>): Promise<Record<string, unknown>> {
    const eda = api();
    const documentInfo = await optionalCall(() => eda.dmt_SelectControl?.getCurrentDocumentInfo?.());
    const target = extractDocumentIdentity(documentInfo);
    if (params.target) {
      assertDocumentTargetMatch(params.target, target);
    }

    const limit = typeof params.limit === "number" ? Math.min(Math.max(1, params.limit), 1000) : 200;
    const includeRaw = params.includeRaw === true;

    const mapItem = (raw: unknown, kind: string) => {
      const item = sanitize(raw) as Record<string, unknown>;
      const base: Record<string, unknown> = {
        kind,
        primitiveId: item.primitiveId ?? item.id ?? item.uuid,
        x: item.x ?? item.topLeftX,
        y: item.y ?? item.topLeftY,
        content: item.content ?? item.text,
        width: item.width,
        height: item.height,
        color: item.color
      };
      if (includeRaw) base.raw = item;
      return base;
    };

    const texts =
      params.includeTexts !== false
        ? toArray(await optionalCall(() => eda.sch_PrimitiveText?.getAll?.()))
            .slice(0, limit)
            .map((item) => mapItem(item, "text"))
        : [];
    const rectangles =
      params.includeRectangles !== false
        ? toArray(await optionalCall(() => eda.sch_PrimitiveRectangle?.getAll?.()))
            .slice(0, limit)
            .map((item) => mapItem(item, "rectangle"))
        : [];
    const polygons =
      params.includePolygons !== false
        ? toArray(await optionalCall(() => eda.sch_PrimitivePolygon?.getAll?.()))
            .slice(0, limit)
            .map((item) => mapItem(item, "polygon"))
        : [];

    return {
      target,
      counts: {
        texts: texts.length,
        rectangles: rectangles.length,
        polygons: polygons.length
      },
      texts,
      rectangles,
      polygons
    };
  }

  async function listTeams(): Promise<Record<string, unknown>> {
    const eda = api();
    const available = Boolean(eda.dmt_Team?.getAllTeamsInfo || eda.dmt_Team?.getCurrentTeamInfo);
    const currentTeam = await optionalCall(() => eda.dmt_Team?.getCurrentTeamInfo?.());
    const directTeams = toArray(await optionalCall(() => eda.dmt_Team?.getAllTeamsInfo?.()));
    const involvedTeams = toArray(await optionalCall(() => eda.dmt_Team?.getAllInvolvedTeamInfo?.()));

    return {
      available,
      note: available
        ? "Team UUIDs can be passed to easyeda_prepare_project_document (createProject / bootstrapProject). Team APIs only return results in online mode; omit teamUuid to use personal workspace."
        : "eda.dmt_Team is unavailable in this EasyEDA Pro session (common in offline mode). Omit teamUuid to create projects in personal workspace.",
      currentTeam: sanitize(currentTeam),
      counts: {
        directTeams: directTeams.length,
        involvedTeams: involvedTeams.length
      },
      directTeams: sanitize(directTeams),
      involvedTeams: sanitize(involvedTeams)
    };
  }

  return {
    getProjectStructure,
    getSchematicAnnotations,
    listTeams
  };
}
