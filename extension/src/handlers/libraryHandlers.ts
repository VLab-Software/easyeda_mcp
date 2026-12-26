import { convertBlobToDataUrl } from "./documentHandlers.js";
import { apiError, ensureApi, optionalCall, sanitize, toArray } from "../helpers.js";
import type { EasyEdaApi, RpcHandler } from "../types.js";

export function createLibraryHandlers(api: () => EasyEdaApi): Record<string, RpcHandler> {
  async function batchLookupDevices(params: Record<string, any>): Promise<Record<string, unknown>> {
    const eda = api();
    const lcscIds = toArray(params.lcscIds).map(String).filter(Boolean);
    const queries = toArray(params.queries);
    const properties = params.properties && typeof params.properties === "object" ? params.properties : undefined;
    const libraryUuid = typeof params.libraryUuid === "string" ? params.libraryUuid : undefined;

    if (lcscIds.length > 0) {
      ensureApi("lib_Device", "getByLcscIds", eda);
      const devices = await eda.lib_Device.getByLcscIds(lcscIds, libraryUuid, params.allowMultiMatch === true);
      const list = toArray(devices);
      return {
        mode: "lcsc_ids",
        requestedCount: lcscIds.length,
        matchedCount: list.length,
        devices: sanitize(list)
      };
    }

    if (queries.length > 0) {
      ensureApi("lib_Device", "batchSearchDevices", eda);
      const result = await eda.lib_Device.batchSearchDevices({
        uid: typeof params.uid === "string" ? params.uid : undefined,
        queries: queries.slice(0, 100)
      });
      return {
        mode: "batch_search",
        requestedCount: Math.min(queries.length, 100),
        results: sanitize(result)
      };
    }

    if (properties) {
      ensureApi("lib_Device", "searchByProperties", eda);
      const devices = await eda.lib_Device.searchByProperties(properties, libraryUuid);
      const list = toArray(devices);
      return {
        mode: "properties",
        matchedCount: list.length,
        devices: sanitize(list)
      };
    }

    throw apiError("invalid_params", "Provide at least one of lcscIds, queries, or properties.");
  }

  async function listLibrariesAndCbbs(params: Record<string, any>): Promise<Record<string, unknown>> {
    const eda = api();
    const librariesListApi = eda.lib_LibrariesList;

    const systemLibraryUuid = await optionalCall(() => librariesListApi?.getSystemLibraryUuid?.());
    const personalLibraryUuid = await optionalCall(() => librariesListApi?.getPersonalLibraryUuid?.());
    const projectLibraryUuid = await optionalCall(() => librariesListApi?.getProjectLibraryUuid?.());
    const favoriteLibraryUuid = await optionalCall(() => librariesListApi?.getFavoriteLibraryUuid?.());
    const allLibraries = await optionalCall(() => librariesListApi?.getAllLibrariesList?.());
    const readyState = await optionalCall(() => librariesListApi?.getLibrariesReadyState?.());

    const query = typeof params.query === "string" && params.query.trim() ? params.query.trim() : undefined;
    const assetType = String(params.assetType ?? "none");
    const libraryUuid = typeof params.libraryUuid === "string" ? params.libraryUuid : undefined;

    let assets: unknown;
    if (query && assetType !== "none") {
      if (assetType === "cbb" && eda.lib_Cbb?.search) {
        assets = await eda.lib_Cbb.search(query, libraryUuid);
      } else if (assetType === "3d_model" && eda.lib_3DModel?.search) {
        assets = await eda.lib_3DModel.search(query, libraryUuid);
      } else if (assetType === "simulation_model" && eda.lib_SimulationModel?.search) {
        assets = await eda.lib_SimulationModel.search(query, libraryUuid);
      } else if (assetType === "symbol" && eda.lib_Symbol?.search) {
        assets = await eda.lib_Symbol.search(query, libraryUuid);
      } else if (assetType === "footprint" && eda.lib_Footprint?.search) {
        assets = await eda.lib_Footprint.search(query, libraryUuid);
      }
    }

    return {
      wellKnownLibraries: {
        system: sanitize(systemLibraryUuid),
        personal: sanitize(personalLibraryUuid),
        project: sanitize(projectLibraryUuid),
        favorite: sanitize(favoriteLibraryUuid)
      },
      readyState: sanitize(readyState),
      libraries: sanitize(toArray(allLibraries)),
      ...(assets !== undefined
        ? {
            search: {
              assetType,
              query,
              count: toArray(assets).length,
              items: sanitize(toArray(assets).slice(0, params.limit ?? 50))
            }
          }
        : {})
    };
  }

  async function inspectLibraryAsset(params: Record<string, any>): Promise<Record<string, unknown>> {
    const eda = api();
    const assetType = String(params.assetType ?? "");
    const uuid = String(params.uuid ?? "").trim();
    if (!uuid) {
      throw apiError("invalid_params", "uuid is required to inspect a library asset.");
    }

    const libraryUuid =
      typeof params.libraryUuid === "string" && params.libraryUuid.trim()
        ? params.libraryUuid.trim()
        : await optionalCall(() => eda.lib_LibrariesList?.getSystemLibraryUuid?.());

    const includeGeometry = params.includeGeometry !== false;
    const includeRenderImage = params.includeRenderImage === true;

    if (assetType === "symbol") {
      ensureApi("lib_Symbol", "get", eda);
      const asset = await eda.lib_Symbol.get(uuid, libraryUuid);
      const geometry =
        includeGeometry && libraryUuid
          ? await optionalCall(() => eda.lib_Symbol.getGeometry?.(uuid, libraryUuid, params.subPartName))
          : undefined;
      const renderImage =
        includeRenderImage && libraryUuid
          ? await optionalCall(() => eda.lib_Symbol.getRenderImage?.({ symbolUuid: uuid, libraryUuid }))
          : undefined;
      return {
        assetType: "symbol",
        uuid,
        libraryUuid: sanitize(libraryUuid),
        asset: sanitize(asset),
        ...(geometry !== undefined ? { geometry: sanitize(geometry) } : {}),
        ...(renderImage ? { renderImage: (await convertBlobToDataUrl(renderImage)).dataUrl } : {})
      };
    }

    if (assetType === "footprint") {
      ensureApi("lib_Footprint", "get", eda);
      const asset = await eda.lib_Footprint.get(uuid, libraryUuid);
      const geometry =
        includeGeometry && libraryUuid
          ? await optionalCall(() => eda.lib_Footprint.getGeometry?.(uuid, libraryUuid))
          : undefined;
      const renderImage =
        includeRenderImage && libraryUuid
          ? await optionalCall(() => eda.lib_Footprint.getRenderImage?.({ footprintUuid: uuid, libraryUuid }))
          : undefined;
      return {
        assetType: "footprint",
        uuid,
        libraryUuid: sanitize(libraryUuid),
        asset: sanitize(asset),
        ...(geometry !== undefined ? { geometry: sanitize(geometry) } : {}),
        ...(renderImage ? { renderImage: (await convertBlobToDataUrl(renderImage)).dataUrl } : {})
      };
    }

    throw apiError("invalid_params", `Unsupported assetType: ${assetType}. Expected 'symbol' or 'footprint'.`);
  }

  return {
    batchLookupDevices,
    listLibrariesAndCbbs,
    inspectLibraryAsset
  };
}
