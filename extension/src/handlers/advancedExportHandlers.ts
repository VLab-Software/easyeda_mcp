import { apiError, ensureApi, optionalCall, sanitize } from "../helpers.js";
import { extractFile, saveApiFile } from "./exportHandlers.js";
import { withBoardClearances } from "../specctraDesign.js";
import type { EasyEdaApi, RpcHandler } from "../types.js";

/** A custom name without an extension gets the one of the format, because the editor does not add it. */
function exportFileName(fileName: string | undefined, defaultName: string): string {
  if (!fileName) return defaultName;
  return /\.[^./\\]+$/.test(fileName) ? fileName : `${fileName}${defaultName.slice(defaultName.lastIndexOf("."))}`;
}

export function createAdvancedExportHandlers(api: () => EasyEdaApi): Record<string, RpcHandler> {
  async function exportManufacturingPackage(params: Record<string, any>): Promise<Record<string, unknown>> {
    const eda = api();
    const format = String(params.format ?? "");
    const fileName = typeof params.fileName === "string" && params.fileName.trim() ? params.fileName.trim() : undefined;

    let file: unknown;
    let fallbackName: string;
    let betaApi = true;

    switch (format) {
      case "odb++":
        ensureApi("pcb_ManufactureData", "getOpenDatabaseDoublePlusFile", eda);
        file = await eda.pcb_ManufactureData.getOpenDatabaseDoublePlusFile(
          fileName,
          params.unit,
          params.otherData,
          params.layers,
          params.objects
        );
        fallbackName = exportFileName(fileName, "board_odb.tgz");
        break;
      case "ipc2581c": {
        ensureApi("pcb_ManufactureData", "getIpc2581CFile", eda);
        file = await eda.pcb_ManufactureData.getIpc2581CFile(fileName, params.fileType ?? "xml", params.unit);
        const extracted = extractFile(file) as { size?: number } | undefined;
        if (extracted && typeof extracted.size === "number" && extracted.size <= 2) {
          throw apiError(
            "export_empty_file",
            "EasyEDA Pro returned an empty (<= 2 bytes) IPC-2581C file, indicating silent export failure."
          );
        }
        fallbackName = exportFileName(fileName, `board_ipc2581c.${params.fileType ?? "xml"}`);
        break;
      }
      case "ibom":
        ensureApi("pcb_ManufactureData", "getInteractiveBomFile", eda);
        file = await eda.pcb_ManufactureData.getInteractiveBomFile(fileName);
        fallbackName = exportFileName(fileName, "interactive_bom.html");
        break;
      case "3d_shell":
        ensureApi("pcb_ManufactureData", "get3DShellFile", eda);
        file = await eda.pcb_ManufactureData.get3DShellFile(fileName, params.fileType ?? "step");
        if (!file) {
          throw apiError(
            "export_empty_file",
            "EasyEDA Pro exported no 3D shell. The board needs a 3D shell outline first (Place menu). The editor may be showing a warning that must be closed."
          );
        }
        fallbackName = exportFileName(fileName, `board_shell.${params.fileType ?? "step"}`);
        betaApi = false;
        break;
      case "pcb_info":
        ensureApi("pcb_ManufactureData", "getPcbInfoFile", eda);
        file = await eda.pcb_ManufactureData.getPcbInfoFile(fileName);
        fallbackName = exportFileName(fileName, "pcb_info.txt");
        break;
      default:
        throw apiError("invalid_params", `Unsupported manufacturing package format: ${format}`);
    }

    const saved = await saveApiFile(api, file, fallbackName, betaApi, params.destinationPath, format);
    return {
      format,
      ...saved
    };
  }

  async function exportTestData(params: Record<string, any>): Promise<Record<string, unknown>> {
    const eda = api();
    const format = String(params.format ?? "");
    const fileName = typeof params.fileName === "string" && params.fileName.trim() ? params.fileName.trim() : undefined;

    let file: unknown;
    let fallbackName: string;

    switch (format) {
      case "test_point":
        ensureApi("pcb_ManufactureData", "getTestPointFile", eda);
        file = await eda.pcb_ManufactureData.getTestPointFile(fileName, params.fileType ?? "csv");
        fallbackName = exportFileName(fileName, `test_points.${params.fileType ?? "csv"}`);
        break;
      case "flying_probe":
        ensureApi("pcb_ManufactureData", "getFlyingProbeTestFile", eda);
        file = await eda.pcb_ManufactureData.getFlyingProbeTestFile(fileName);
        fallbackName = exportFileName(fileName, "flying_probe_test.zip");
        break;
      case "ipc_d_356a":
        ensureApi("pcb_ManufactureData", "getIpcD356AFile", eda);
        file = await eda.pcb_ManufactureData.getIpcD356AFile(fileName);
        fallbackName = exportFileName(fileName, "board_ipc_d_356a.356a");
        break;
      default:
        throw apiError("invalid_params", `Unsupported test data export format: ${format}`);
    }

    const saved = await saveApiFile(api, file, fallbackName, true, params.destinationPath, format);
    return {
      format,
      ...saved
    };
  }

  async function exportEdaInterop(params: Record<string, any>): Promise<Record<string, unknown>> {
    const eda = api();
    const format = String(params.format ?? "");
    const fileName = typeof params.fileName === "string" && params.fileName.trim() ? params.fileName.trim() : undefined;

    let file: unknown;
    let fallbackName: string;
    let raised: string[] = [];

    switch (format) {
      case "dsn":
        ensureApi("pcb_ManufactureData", "getDsnFile", eda);
        file = extractFile(await eda.pcb_ManufactureData.getDsnFile(fileName ?? "board"));
        if (typeof (file as File | undefined)?.text === "function") {
          // The correction is an extra, so a failure in it never blocks the export.
          const corrected = await optionalCall(() => withBoardClearances(eda, file as File));
          if (corrected) ({ file, raised } = corrected);
        }
        fallbackName = exportFileName(fileName, "board.dsn");
        break;
      case "altium":
        ensureApi("pcb_ManufactureData", "getAltiumDesignerFile", eda);
        file = await eda.pcb_ManufactureData.getAltiumDesignerFile(fileName);
        fallbackName = exportFileName(fileName, "board_altium.zip");
        break;
      case "pads":
        ensureApi("pcb_ManufactureData", "getPadsFile", eda);
        file = await eda.pcb_ManufactureData.getPadsFile(fileName);
        fallbackName = exportFileName(fileName, "board_pads.zip");
        break;
      default:
        throw apiError("invalid_params", `Unsupported EDA interop export format: ${format}`);
    }

    const saved = await saveApiFile(api, file, fallbackName, true, params.destinationPath, format);
    return {
      format,
      ...saved,
      ...(raised.length > 0
        ? {
            clearancesRaised: raised.length,
            clearanceNote:
              "EasyEDA Pro wrote a smaller clearance for these nets than the board's spacing rule. The file now has the clearance of the board."
          }
        : {}),
      rawSummary: sanitize({ format, fallbackName })
    };
  }

  return {
    exportManufacturingPackage,
    exportTestData,
    exportEdaInterop
  };
}
