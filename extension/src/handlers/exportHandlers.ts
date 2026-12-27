import { apiError, ensureApi, inferDocumentType, optionalCall, sanitize, timestamp, toArray } from "../helpers.js";
import {
  fetchDeviceDetails,
  compareDevices as compareDevicesFn,
  verifyPinPadMapping as verifyPinPadMappingFn
} from "../reporting/deviceLibraryReports.js";
import {
  export3dModel as export3dModelEnhancement,
  exportDxf as exportDxfEnhancement,
  exportImage as exportImageEnhancement,
  exportProjectArchive as exportProjectArchiveEnhancement,
  validateExportContent
} from "../reporting/exportEnhancements.js";
import type { EasyEdaApi, RpcHandler } from "../types.js";

export function extractFile(value: unknown): unknown {
  if (typeof File !== "undefined" && value instanceof File) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.find((item) => typeof File !== "undefined" && item instanceof File) ?? value[0];
  }
  if (value && typeof value === "object" && "file" in value) {
    return (value as { file: unknown }).file;
  }
  return value;
}

export async function pickManufactureApi(
  api: () => EasyEdaApi,
  scope: string | undefined,
  method: string
): Promise<any> {
  const eda = api();
  if (scope === "schematic") {
    ensureApi("sch_ManufactureData", method, eda);
    return eda.sch_ManufactureData;
  }
  if (scope === "pcb") {
    ensureApi("pcb_ManufactureData", method, eda);
    return eda.pcb_ManufactureData;
  }

  // Auto-detect from active document type so schematic tabs never invoke pcb_ManufactureData
  const docInfo = await optionalCall(() => eda.dmt_SelectControl?.getCurrentDocumentInfo?.());
  const docType = inferDocumentType(docInfo);
  if (docType === "schematic" && eda.sch_ManufactureData?.[method]) {
    return eda.sch_ManufactureData;
  }
  if (docType === "pcb" && eda.pcb_ManufactureData?.[method]) {
    return eda.pcb_ManufactureData;
  }
  if (eda.pcb_ManufactureData?.[method]) {
    return eda.pcb_ManufactureData;
  }
  ensureApi("sch_ManufactureData", method, eda);
  return eda.sch_ManufactureData;
}

const isAbsolutePath = (path: string): boolean => /^([\\/~]|[A-Za-z]:)/.test(path);

/** A folder inside the EasyEDA documents folder, created when it is missing. */
async function folderInDocuments(eda: EasyEdaApi, name: string): Promise<string> {
  const root = await optionalCall(() => eda.sys_FileSystem.getEdaPath?.());
  if (typeof root !== "string" || !root || name.split(/[\\/]/).includes("..")) {
    throw apiError("invalid_params", `Pass an absolute destinationPath. The folder "${name}" could not be placed.`);
  }
  const folder = `${root.replace(/\\/g, "/").replace(/\/$/, "")}/${name.replace(/\\/g, "/")}`;
  // It answers false for a folder that exists, so the write that follows is what tells whether the folder is usable.
  await optionalCall(() => eda.sys_FileSystem.createDirectoryInFileSystem?.(folder));
  return folder;
}

export async function saveApiFile(
  api: () => EasyEdaApi,
  file: unknown,
  fallbackFileName: string,
  betaApi: boolean,
  destinationPath?: string,
  explicitFormat?: string
): Promise<Record<string, unknown>> {
  const eda = api();
  const normalizedFile = extractFile(file);
  const ext = fallbackFileName.split(".").pop() ?? "dat";
  const format = explicitFormat ?? ext;

  if (!normalizedFile) {
    const validation = validateExportContent(format, file, fallbackFileName, destinationPath);
    return {
      saved: false,
      file: sanitize(file),
      reason: file
        ? "EasyEDA returned a non-File value; returning it without saving."
        : "EasyEDA Pro returned no file for this export.",
      betaApi,
      validation: sanitize(validation)
    };
  }

  ensureApi("sys_FileSystem", "saveFile", eda);
  const rawName = (normalizedFile as File).name || fallbackFileName;
  const hasExtension = /\.[^./\\]+$/.test(rawName);
  const fileName = !hasExtension && ext ? `${rawName}.${ext}` : rawName;
  const validation = validateExportContent(format, normalizedFile, fileName, destinationPath);
  const requested = destinationPath?.trim();
  if (requested) {
    if (!eda.sys_FileSystem.saveFileToFileSystem) {
      throw apiError(
        "capability_unavailable",
        "This EasyEDA Pro version cannot save to destinationPath. Omit it to use the save dialog."
      );
    }
    if (!validation.checks.every((check) => check.check !== "destination_hygiene" || check.passed)) {
      throw apiError("invalid_params", `destinationPath or file name is not valid: ${requested}`);
    }
    const directory = isAbsolutePath(requested) ? requested : await folderInDocuments(eda, requested);
    const uri = /[\\/]$/.test(directory) ? directory : `${directory}/`;
    const written = await eda.sys_FileSystem.saveFileToFileSystem(uri, normalizedFile, fileName);
    return {
      saved: written === true,
      fileName,
      ...(written === true
        ? { savedPath: `${uri}${fileName}` }
        : { reason: "EasyEDA Pro refused to write the file. It may already exist, or the folder may not be allowed." }),
      betaApi,
      validation: sanitize(validation)
    };
  }
  await eda.sys_FileSystem.saveFile(normalizedFile, fileName);
  return {
    // saveFile returns nothing, and the desktop app shows a save dialog the user can still cancel.
    saved: "unconfirmed",
    fileName,
    note: "Handed to EasyEDA Pro for saving. The desktop app may show a save dialog that must be accepted. Pass destinationPath to save without a dialog.",
    betaApi,
    validation: sanitize(validation)
  };
}

/** Values of EPCB_PdfOutputMethod. */
const PDF_OUTPUTS: Record<string, string> = {
  single_file: "paged",
  zip_per_layer: "separated",
  zip_per_drawing: "merged"
};

/** Names EasyEDA Pro 4.1.128 matches on. It exports the assembly and drill drawings whatever is chosen. */
const PDF_PAGES: Record<string, string[]> = {
  designators: ["顶面自动位号图", "底面自动位号图"],
  bom: ["BOM"]
};

export function createExportHandlers(api: () => EasyEdaApi): Record<string, RpcHandler> {
  async function exportBom(params: Record<string, any>): Promise<Record<string, unknown>> {
    const fileName = params.fileName ?? `easyeda-bom-${timestamp()}`;
    const format = params.format ?? "csv";
    const mfgApi = await pickManufactureApi(api, params.scope, "getBomFile");
    const file = await mfgApi.getBomFile(fileName, format);
    return saveApiFile(api, file, `${fileName}.${format}`, true, params.destinationPath, format);
  }

  async function exportNetlist(params: Record<string, any>): Promise<Record<string, unknown>> {
    const fileName = params.fileName ?? `easyeda-netlist-${timestamp()}`;
    const mfgApi = await pickManufactureApi(api, params.scope, "getNetlistFile");
    const file = await mfgApi.getNetlistFile(fileName, params.netlistType);
    return saveApiFile(api, file, `${fileName}.net`, true, params.destinationPath, "net");
  }

  async function exportGerber(params: Record<string, any>): Promise<Record<string, unknown>> {
    const eda = api();
    ensureApi("pcb_ManufactureData", "getGerberFile", eda);
    const fileName = params.fileName ?? `easyeda-gerber-${timestamp()}`;
    const layers = toArray(params.layers).map((layer) => ({ layerId: Number(layer), isMirror: false }));
    const file = layers.length
      ? await eda.pcb_ManufactureData.getGerberFile(fileName, undefined, undefined, undefined, undefined, layers)
      : await eda.pcb_ManufactureData.getGerberFile(fileName);
    return saveApiFile(api, file, `${fileName}.zip`, true, params.destinationPath, "zip");
  }

  async function exportPdf(params: Record<string, any>): Promise<Record<string, unknown>> {
    const eda = api();
    const fileName = params.fileName ?? `easyeda-export-${timestamp()}`;
    const docInfo = await optionalCall(() => eda.dmt_SelectControl?.getCurrentDocumentInfo?.());
    const activeDocType = inferDocumentType(docInfo);
    const useSchematic =
      params.scope === "schematic" ||
      (params.scope !== "pcb" && activeDocType === "schematic") ||
      (!eda.pcb_ManufactureData?.getPdfFile &&
        Boolean(eda.sch_ManufactureData?.getPdfFile || eda.sch_ManufactureData?.getExportDocumentFile));

    if (useSchematic) {
      let file: unknown;
      if (eda.sch_ManufactureData?.getPdfFile) {
        file = await eda.sch_ManufactureData.getPdfFile(fileName);
      } else if (eda.sch_ManufactureData?.getExportDocumentFile) {
        file = await eda.sch_ManufactureData.getExportDocumentFile(fileName, "PDF");
      } else {
        throw apiError(
          "capability_unavailable",
          "Schematic PDF export (sch_ManufactureData.getPdfFile / getExportDocumentFile) is unavailable in the connected EasyEDA Pro version."
        );
      }
      return saveApiFile(api, file, `${fileName}.pdf`, true, params.destinationPath, "pdf");
    }
    ensureApi("pcb_ManufactureData", "getPdfFile", eda);
    const output = PDF_OUTPUTS[String(params.pcbOutput ?? "")];
    // EasyEDA Pro exports every page that is not listed as unchecked.
    const wanted = toArray(params.pcbPages).map(String);
    const pages = params.pcbPages
      ? Object.entries(PDF_PAGES).flatMap(([key, names]) =>
          names.map((name) => ({ checked: wanted.includes(key), name }))
        )
      : [];
    const custom = Boolean(output || pages.length);
    const file = custom
      ? await eda.pcb_ManufactureData.getPdfFile(
          fileName,
          output ?? PDF_OUTPUTS.single_file,
          { displayAttributesAsMenu: false, showOutlineOnly: false },
          undefined,
          pages.length ? pages : undefined
        )
      : await eda.pcb_ManufactureData.getPdfFile(fileName);
    const extension = output && output !== PDF_OUTPUTS.single_file ? "zip" : "pdf";
    return saveApiFile(api, file, `${fileName}.${extension}`, true, params.destinationPath, extension);
  }

  async function exportCpl(params: Record<string, any>): Promise<Record<string, unknown>> {
    const eda = api();
    ensureApi("pcb_ManufactureData", "getPickAndPlaceFile", eda);
    const fileName = params.fileName ?? `easyeda-cpl-${timestamp()}`;
    const format = params.format ?? "csv";
    const unit = params.unit ?? "mm";
    const file = await eda.pcb_ManufactureData.getPickAndPlaceFile(fileName, format, unit);
    return saveApiFile(api, file, `${fileName}.${format}`, true, params.destinationPath, format);
  }

  async function searchLibrary(params: Record<string, any>): Promise<Record<string, unknown>> {
    const eda = api();
    const query = String(params.query ?? "").trim();
    if (!query) {
      throw apiError("missing_query", "query parameter is required to search the component library.");
    }
    const limit = Math.max(1, Math.min(100, Number(params.limit ?? 20)));

    let rawResults: unknown;
    if (eda.lib_Device?.search) {
      rawResults = await eda.lib_Device.search(query);
    } else if (eda.lib_Search?.search) {
      rawResults = await eda.lib_Search.search(query);
    } else {
      throw apiError("api_unavailable", "eda.lib_Device.search is unavailable in this EasyEDA Pro environment.");
    }

    const list = toArray(rawResults);
    const results = list.slice(0, limit).map((item: any) => {
      if (!item || typeof item !== "object") return item;
      const rawPkg = item.package ?? item.footprint ?? item.packageName;
      const pkgName =
        rawPkg && typeof rawPkg === "object"
          ? (rawPkg.name ?? rawPkg.footprintName ?? rawPkg.title ?? rawPkg.uuid)
          : rawPkg;
      return {
        uuid: item.uuid ?? item.id,
        name: item.name ?? item.title,
        lcscCode: item.lcscCode ?? item.code ?? item.orderCode ?? item.partNumber,
        deviceType: item.deviceType ?? item.type,
        package: pkgName,
        manufacturer: item.manufacturer ?? item.mfr,
        description: item.description ?? item.comment,
        inStock: item.inStock ?? item.stock,
        isJlcBasic: item.isJlcBasic ?? item.basicPart
      };
    });

    return {
      query,
      count: results.length,
      total: list.length,
      results: sanitize(results),
      raw: sanitize(list.slice(0, limit))
    };
  }

  return {
    exportBom,
    exportNetlist,
    exportGerber,
    exportPdf,
    exportCpl,
    exportImage: (params: Record<string, any>) =>
      exportImageEnhancement(
        api,
        (file, name) =>
          saveApiFile(api, file, name, true, params.destinationPath, name.endsWith(".zip") ? "zip" : params.format),
        params
      ),
    export3dModel: (params: Record<string, any>) =>
      export3dModelEnhancement(
        api,
        (file, name) => saveApiFile(api, file, name, true, params.destinationPath, params.format),
        params
      ),
    exportProjectArchive: (params: Record<string, any>) =>
      exportProjectArchiveEnhancement(
        api,
        (file, name) => saveApiFile(api, file, name, true, params.destinationPath, params.format),
        params
      ),
    exportDxf: (params: Record<string, any>) =>
      exportDxfEnhancement(
        api,
        (file, name) => saveApiFile(api, file, name, true, params.destinationPath, "dxf"),
        params
      ),
    searchLibrary,
    getDeviceDetails: (params: Record<string, any>) => fetchDeviceDetails(api, params as any),
    compareDevices: (params: Record<string, any>) => compareDevicesFn(api, params as any),
    verifyPinPadMapping: (params: Record<string, any>) => verifyPinPadMappingFn(api, params as any)
  };
}
