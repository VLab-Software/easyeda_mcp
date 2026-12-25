import { apiError, ensureApi, sanitize } from "../helpers.js";
import { extractFile, saveApiFile } from "./exportHandlers.js";
import type { EasyEdaApi, RpcHandler } from "../types.js";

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
        fallbackName = fileName ?? "board_odb.zip";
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
        fallbackName = fileName ?? `board_ipc2581c.${params.fileType ?? "xml"}`;
        break;
      }
      case "ibom":
        ensureApi("pcb_ManufactureData", "getInteractiveBomFile", eda);
        file = await eda.pcb_ManufactureData.getInteractiveBomFile(fileName);
        fallbackName = fileName ?? "interactive_bom.html";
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
        fallbackName = fileName ?? `board_shell.${params.fileType ?? "step"}`;
        betaApi = false;
        break;
      case "pcb_info":
        ensureApi("pcb_ManufactureData", "getPcbInfoFile", eda);
        file = await eda.pcb_ManufactureData.getPcbInfoFile(fileName);
        fallbackName = fileName ?? "pcb_info.json";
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
        fallbackName = fileName ?? `test_points.${params.fileType ?? "csv"}`;
        break;
      case "flying_probe":
        ensureApi("pcb_ManufactureData", "getFlyingProbeTestFile", eda);
        file = await eda.pcb_ManufactureData.getFlyingProbeTestFile(fileName);
        fallbackName = fileName ?? "flying_probe_test.zip";
        break;
      case "ipc_d_356a":
        ensureApi("pcb_ManufactureData", "getIpcD356AFile", eda);
        file = await eda.pcb_ManufactureData.getIpcD356AFile(fileName);
        fallbackName = fileName ?? "board_ipc_d_356a.ipc";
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

    switch (format) {
      case "dsn":
        ensureApi("pcb_ManufactureData", "getDsnFile", eda);
        file = await eda.pcb_ManufactureData.getDsnFile(fileName ?? "board");
        fallbackName = fileName ?? "board.dsn";
        break;
      case "altium":
        ensureApi("pcb_ManufactureData", "getAltiumDesignerFile", eda);
        file = await eda.pcb_ManufactureData.getAltiumDesignerFile(fileName);
        fallbackName = fileName ?? "board_altium.PcbDoc";
        break;
      case "pads":
        ensureApi("pcb_ManufactureData", "getPadsFile", eda);
        file = await eda.pcb_ManufactureData.getPadsFile(fileName);
        fallbackName = fileName ?? "board_pads.asc";
        break;
      default:
        throw apiError("invalid_params", `Unsupported EDA interop export format: ${format}`);
    }

    const saved = await saveApiFile(api, file, fallbackName, true, params.destinationPath, format);
    return {
      format,
      ...saved,
      rawSummary: sanitize({ format, fallbackName })
    };
  }

  return {
    exportManufacturingPackage,
    exportTestData,
    exportEdaInterop
  };
}
