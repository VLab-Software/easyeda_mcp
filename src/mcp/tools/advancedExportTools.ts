import * as z from "zod/v4";
import type { McpServer } from "@modelcontextprotocol/server";
import type { EditorClient } from "../../editor/EditorClient.js";
import { DefaultTimeoutSchema, registerReadTool } from "./common.js";

export function registerAdvancedExportTools(server: McpServer, bridge: EditorClient): void {
  registerReadTool(server, bridge, {
    name: "easyeda_export_manufacturing_package",
    title: "Export Advanced PCB Manufacturing Package",
    description:
      "Export advanced PCB fabrication and assembly packages via eda.pcb_ManufactureData: ODB++ (odb++), IPC-2581C (ipc2581c), Interactive HTML BOM (ibom), 3D Enclosure Shell (3d_shell), or PCB manufacturing info (pcb_info).",
    method: "exportManufacturingPackage",
    inputSchema: {
      format: z.enum(["odb++", "ipc2581c", "ibom", "3d_shell", "pcb_info"]),
      fileName: z.string().min(1).optional(),
      fileType: z.enum(["xml", "cvg", "2581", "stl", "step", "obj"]).optional(),
      unit: z.enum(["mm", "inch"]).optional(),
      otherData: z.record(z.string(), z.unknown()).optional(),
      layers: z.array(z.record(z.string(), z.unknown())).optional(),
      objects: z.array(z.record(z.string(), z.unknown())).optional(),
      destinationPath: z.string().optional(),
      timeoutMs: DefaultTimeoutSchema.default(60_000)
    },
    summary: "Exported advanced PCB manufacturing package."
  });

  registerReadTool(server, bridge, {
    name: "easyeda_export_test_data",
    title: "Export Electrical Test Data (Test Points / Flying Probe / IPC-D-356A)",
    description:
      "Export PCB electrical test files via eda.pcb_ManufactureData: Test Point table (test_point), Flying Probe test file (flying_probe), or IPC-D-356A test netlist (ipc_d_356a).",
    method: "exportTestData",
    inputSchema: {
      format: z.enum(["test_point", "flying_probe", "ipc_d_356a"]),
      fileName: z.string().min(1).optional(),
      fileType: z.enum(["csv", "xlsx"]).optional(),
      destinationPath: z.string().optional(),
      timeoutMs: DefaultTimeoutSchema.default(60_000)
    },
    summary: "Exported PCB electrical test data."
  });

  registerReadTool(server, bridge, {
    name: "easyeda_export_eda_interop",
    title: "Export EDA Interop File (Specctra DSN / Altium / PADS)",
    description:
      "Export the active PCB to external EDA / autorouter formats via eda.pcb_ManufactureData: Specctra DSN (dsn), Altium Designer (altium), or PADS (pads).",
    method: "exportEdaInterop",
    inputSchema: {
      format: z.enum(["dsn", "altium", "pads"]),
      fileName: z.string().min(1).optional(),
      destinationPath: z.string().optional(),
      timeoutMs: DefaultTimeoutSchema.default(60_000)
    },
    summary: "Exported PCB EDA interop file."
  });
}
