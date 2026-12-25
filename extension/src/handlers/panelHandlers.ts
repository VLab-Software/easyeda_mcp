import { apiError, ensureApi, optionalCall, sanitize, toArray } from "../helpers.js";
import { saveApiFile } from "./exportHandlers.js";
import type { EasyEdaApi, RpcHandler } from "../types.js";

export function createPanelHandlers(api: () => EasyEdaApi): Record<string, RpcHandler> {
  async function getPanelSnapshot(params: Record<string, any>): Promise<Record<string, unknown>> {
    const eda = api();
    if (!eda.pnl_Document && !eda.dmt_Panel) {
      return {
        available: false,
        reason:
          "Front Panel Editor APIs (eda.pnl_Document / eda.dmt_Panel) are unavailable in this EasyEDA Pro version."
      };
    }

    const panels = await optionalCall(() => eda.dmt_Panel?.getAllPanelsInfo?.());
    const currentPanel = await optionalCall(() => eda.dmt_Panel?.getCurrentPanelInfo?.());
    const documentInfo = await optionalCall(() => eda.pnl_Document?.getDocumentInfo?.());
    const productSize = await optionalCall(() => eda.pnl_Document?.getProductSize?.());
    const gridSetting = await optionalCall(() => eda.pnl_Document?.getGridSetting?.());
    const layers = await optionalCall(() => eda.pnl_Layer?.getAllLayers?.());

    const includePrimitives = params.includePrimitives !== false;
    const limit = typeof params.limit === "number" ? Math.min(Math.max(1, params.limit), 500) : 200;

    const primitiveCollections = includePrimitives
      ? {
          rectangles: toArray(await optionalCall(() => eda.pnl_PrimitiveRectangle?.getAll?.())).slice(0, limit),
          ellipses: toArray(await optionalCall(() => eda.pnl_PrimitiveEllipse?.getAll?.())).slice(0, limit),
          arcs: toArray(await optionalCall(() => eda.pnl_PrimitiveArc?.getAll?.())).slice(0, limit),
          paths: toArray(await optionalCall(() => eda.pnl_PrimitivePath?.getAll?.())).slice(0, limit),
          texts: toArray(await optionalCall(() => eda.pnl_PrimitiveText?.getAll?.())).slice(0, limit),
          dimensions: toArray(await optionalCall(() => eda.pnl_PrimitiveDimension?.getAll?.())).slice(0, limit),
          images: toArray(await optionalCall(() => eda.pnl_PrimitiveImage?.getAll?.())).slice(0, limit)
        }
      : undefined;

    return {
      available: true,
      panels: sanitize(toArray(panels)),
      currentPanel: sanitize(currentPanel),
      documentInfo: sanitize(documentInfo),
      productSize: sanitize(productSize),
      gridSetting: sanitize(gridSetting),
      layers: sanitize(toArray(layers)),
      ...(primitiveCollections
        ? {
            primitiveCounts: {
              rectangles: primitiveCollections.rectangles.length,
              ellipses: primitiveCollections.ellipses.length,
              arcs: primitiveCollections.arcs.length,
              paths: primitiveCollections.paths.length,
              texts: primitiveCollections.texts.length,
              dimensions: primitiveCollections.dimensions.length,
              images: primitiveCollections.images.length
            },
            primitives: sanitize(primitiveCollections),
            ...(eda.pnl_PrimitiveRectangle
              ? {}
              : {
                  primitivesAvailable: false,
                  note: "This EasyEDA Pro version does not let extensions read what is drawn on a panel, so the counts above say nothing about its contents."
                })
          }
        : {})
    };
  }

  async function runPanelDrc(): Promise<Record<string, unknown>> {
    const eda = api();
    ensureApi("pnl_Drc", "check", eda);
    const startedAt = Date.now();
    const result = await eda.pnl_Drc.check();
    return {
      durationMs: Date.now() - startedAt,
      result: sanitize(result)
    };
  }

  async function exportPanel(params: Record<string, any>): Promise<Record<string, unknown>> {
    const eda = api();
    const format = String(params.format ?? "svg");

    if (format === "svg") {
      ensureApi("pnl_ManufactureData", "getSvgString", eda);
      const svg = await eda.pnl_ManufactureData.getSvgString(params.svgMargin);
      return {
        format: "svg",
        length: typeof svg === "string" ? svg.length : 0,
        svg: typeof svg === "string" ? svg : sanitize(svg)
      };
    }

    if (format === "preview_svg") {
      ensureApi("pnl_ManufactureData", "getPreviewSvg", eda);
      const svg = await eda.pnl_ManufactureData.getPreviewSvg();
      return {
        format: "preview_svg",
        length: typeof svg === "string" ? svg.length : 0,
        svg: typeof svg === "string" ? svg : sanitize(svg)
      };
    }

    if (format === "pdf") {
      ensureApi("pnl_ManufactureData", "getPdfFile", eda);
      const fileName = typeof params.fileName === "string" ? params.fileName : undefined;
      const file = await eda.pnl_ManufactureData.getPdfFile(fileName);
      const saved = await saveApiFile(api, file, fileName ?? "panel.pdf", false, params.destinationPath, "pdf");
      return {
        format: "pdf",
        ...saved
      };
    }

    throw apiError("invalid_params", `Unsupported panel export format: ${format}`);
  }

  return {
    getPanelSnapshot,
    runPanelDrc,
    exportPanel
  };
}
