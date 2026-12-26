import { optionalCall, sanitize, toArray } from "../helpers.js";
import { detectMethodCapabilities, extractDocumentIdentity } from "../identity.js";
import { readState } from "../pcbNative.js";
import type { EasyEdaApi, RpcHandler } from "../types.js";
import { getPcbComponents, getPcbNetNames } from "./pcbHandlers.js";
import { getSchematicComponents } from "./schematicHandlers.js";

export function createContextHandlers(
  api: () => EasyEdaApi,
  getStatus: () => Promise<Record<string, unknown>>
): Record<string, RpcHandler> {
  async function getContext(): Promise<Record<string, unknown>> {
    const eda = api();
    const documentInfo = await optionalCall(() => eda.dmt_SelectControl?.getCurrentDocumentInfo?.());
    const documentIdentity = extractDocumentIdentity(documentInfo);
    const methodCapabilities = detectMethodCapabilities(api);
    const splitScreenTree = await optionalCall(() => eda.dmt_EditorControl?.getSplitScreenTree?.());
    const pcbNets = await optionalCall(() => getPcbNetNames(api));
    const pcbComponents = await optionalCall(() => getPcbComponents(api));
    const schComponents = await optionalCall(() => getSchematicComponents(api));

    return {
      status: await getStatus(),
      documentIdentity,
      documentInfo: sanitize(documentInfo),
      methodCapabilities,
      splitScreenTree: sanitize(splitScreenTree),
      counts: {
        pcbNets: Array.isArray(pcbNets) ? pcbNets.length : undefined,
        pcbComponents: Array.isArray(pcbComponents) ? pcbComponents.length : undefined,
        schematicComponents: Array.isArray(schComponents) ? schComponents.length : undefined
      },
      betaApi: true
    };
  }

  async function getSelection(): Promise<Record<string, unknown>> {
    const eda = api();
    const documentInfo = await optionalCall(() => eda.dmt_SelectControl?.getCurrentDocumentInfo?.());
    const documentIdentity = extractDocumentIdentity(documentInfo);
    let selectedPrimitives: unknown[] = [];

    // The selection belongs to the active editor. Older versions kept it in dmt_SelectControl.
    const controls =
      documentIdentity.documentType === "pcb" || documentIdentity.documentType === "footprint"
        ? [eda.pcb_SelectControl, eda.dmt_SelectControl]
        : [eda.sch_SelectControl, eda.dmt_SelectControl];
    for (const control of controls) {
      const method = ["getAllSelectedPrimitives", "getSelectedPrimitives", "getSelected"].find(
        (name) => typeof control?.[name] === "function"
      );
      if (!method) continue;
      selectedPrimitives = toArray(await optionalCall(() => control[method]()));
      break;
    }

    const items = selectedPrimitives.map((item: any) => {
      if (!item || typeof item !== "object") return item;
      return {
        id: readState(item, "getState_PrimitiveId", "primitiveId") ?? item.id ?? item.uuid,
        type: readState(item, "getState_PrimitiveType", "primitiveType") ?? item.type ?? item.sourceType,
        name: readState(item, "getState_Designator", "designator") ?? item.name ?? item.title,
        layer: readState(item, "getState_Layer", "layer") ?? item.layerId
      };
    });

    return {
      documentIdentity,
      document: {
        uuid: documentIdentity.documentId,
        type: documentIdentity.documentType,
        name: documentIdentity.documentName
      },
      count: items.length,
      selection: sanitize(items),
      raw: sanitize(selectedPrimitives)
    };
  }

  return {
    getContext,
    getSelection
  };
}
