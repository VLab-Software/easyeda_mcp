import type { DrcRules } from "../drcRules.js";
import { apiError, ensureApi, optionalCall, pickString } from "../helpers.js";
import { extractDocumentIdentity } from "../identity.js";
import { nameUndoStep, newestUndoStep, undoPcbMutation } from "../commandGroup.js";
import { guardDocumentWrites } from "../documentGuard.js";
import { executeApiCallsMutation, readAffected } from "../mutation/apiCallMutations.js";
import { extensionMutations } from "../mutation/mutationManager.js";
import { executeLibraryItemMutation } from "../mutation/libraryItemMutations.js";
import { executeLibraryWizardMutation } from "../mutation/libraryMutations.js";
import { executePcbAnnotationMutation } from "../mutation/pcbAnnotationMutations.js";
import { executePcbBatchMutation, readBatchBefore } from "../mutation/pcbBatchMutations.js";
import { executeBoardOutlineMutation } from "../mutation/pcbOutlineMutations.js";
import { executePcbComponentMutation } from "../mutation/pcbComponentMutations.js";
import { executePcbCopperKeepoutMutation } from "../mutation/pcbCopperKeepoutMutations.js";
import { executePcbExternalImportMutation } from "../mutation/pcbExternalImportMutations.js";
import { executePcbNetConstraintMutation } from "../mutation/pcbNetConstraintMutations.js";
import { executePcbLayerMutation, executePcbPadMutation } from "../mutation/pcbPadLayerMutations.js";
import {
  executePcbLayoutMutation,
  executePcbRoutingMutation,
  fetchLayoutSummary,
  fetchRoutingSummary,
  clearRouting,
  runAutoLayout,
  runAutoRouting
} from "../mutation/pcbRoutingMutations.js";
import { executePcbTrackViaMutation } from "../mutation/pcbTrackViaMutations.js";
import { executeProjectDocumentMutation } from "../mutation/projectDocumentMutations.js";
import { executeSchematicAnnotationMutation } from "../mutation/schematicAnnotationMutations.js";
import { executeSchematicBatchMutation } from "../mutation/schematicBatchMutations.js";
import { executeSchematicComponentMutation } from "../mutation/schematicComponentMutations.js";
import { compareSchematicPcb, executeSchematicPcbSyncMutation } from "../mutation/schematicPcbSyncMutations.js";
import { executeSchematicBusMutation, executeSchematicPortMutation } from "../mutation/schematicPortBusMutations.js";
import { executeSchematicWireMutation } from "../mutation/schematicWireMutations.js";
import { executeSymbolPinMutation } from "../mutation/symbolPinMutations.js";
import type { MutationRecord } from "../../../src/mutation/contracts.js";
import type { MutationJob } from "../../../src/mutation/MutationLifecycle.js";
import type { EasyEdaApi, RpcHandler } from "../types.js";

export function createActionHandlers(
  liveApi: () => EasyEdaApi,
  drcRules: DrcRules,
  mutations = extensionMutations
): Record<string, RpcHandler> {
  async function currentBefore(eda: EasyEdaApi, record: MutationRecord<any, any>): Promise<unknown> {
    if (record.domain === "api") return readAffected(eda, record.operation.calls);
    return record.action === "batchPcb" ? readBatchBefore(eda, record) : record.before;
  }

  async function confirmedAction(params: Record<string, any>): Promise<Record<string, unknown>> {
    let api = liveApi;
    const eda = api();
    const action = String(params.action ?? "");
    if (action === "editDrcRules") return drcRules.apply(params.params, params.confirmation);

    if (action === "mutation" && params.params?.mutationId) {
      const documentInfo = await optionalCall(() => eda.dmt_SelectControl?.getCurrentDocumentInfo?.());
      const currentTarget = extractDocumentIdentity(documentInfo);
      const record = mutations.get(params.params.mutationId);

      // Sync, project and library mutations move between documents on purpose.
      const drawsOnTab = ["schematic", "pcb", "api"].includes(record.domain) || /Pins?$/.test(record.action);
      if (drawsOnTab) api = guardDocumentWrites(liveApi, record.target);

      let executeFn: (job: MutationJob) => Promise<boolean | void> = async () => true;
      let readbackFn: () => Promise<unknown> = async () => record.before;

      if (record.domain === "schematic") {
        let resultReadback: Record<string, unknown> = {};
        executeFn = async () => {
          let res: { executed: boolean; readback: Record<string, unknown> };
          if (["createWire", "modifyWire", "deleteWire", "addNetLabel"].includes(record.action)) {
            res = await executeSchematicWireMutation(record, api);
          } else if (["createPort", "modifyPort", "deletePort"].includes(record.action)) {
            res = await executeSchematicPortMutation(record, api);
          } else if (
            ["createBus", "modifyBus", "deleteBus", "createBusEntry", "deleteBusEntry"].includes(record.action)
          ) {
            res = await executeSchematicBusMutation(record, api);
          } else if (record.action === "batchSchematic") {
            res = await executeSchematicBatchMutation(api, (record as any).operation ?? record);
          } else if (
            [
              "createText",
              "modifyText",
              "deleteText",
              "createRectangle",
              "modifyRectangle",
              "deleteRectangle",
              "createPolygon",
              "modifyPolygon",
              "deletePolygon",
              "createArc",
              "deleteArc",
              "createCircle",
              "deleteCircle",
              "modifyTitleBlock"
            ].includes(record.action)
          ) {
            res = await executeSchematicAnnotationMutation(api, (record as any).operation ?? record);
          } else {
            res = await executeSchematicComponentMutation(record, api);
          }
          resultReadback = res.readback;
          return res.executed;
        };
        readbackFn = async () => resultReadback;
      } else if (record.domain === "api") {
        let resultReadback: Record<string, unknown> = {};
        executeFn = async () => {
          const res = await executeApiCallsMutation(api, (record as any).operation ?? record);
          resultReadback = res.readback;
          return res.executed;
        };
        readbackFn = async () => resultReadback;
      } else if (record.domain === "library") {
        let resultReadback: Record<string, unknown> = {};
        executeFn = async () => {
          let res: { executed: boolean; readback: Record<string, unknown> };
          if (["createSymbol", "createFootprint", "createDevice"].includes(record.action)) {
            res = await executeLibraryItemMutation(api, (record as any).operation ?? record);
          } else if (["createPin", "createPins", "modifyPin", "deletePin"].includes(record.action)) {
            res = await executeSymbolPinMutation(api, (record as any).operation ?? record);
          } else {
            res = await executeLibraryWizardMutation(api, (record as any).operation ?? record);
          }
          resultReadback = res.readback;
          return res.executed;
        };
        readbackFn = async () => resultReadback;
      } else if (record.domain === "project") {
        let resultReadback: Record<string, unknown> = {};
        executeFn = async () => {
          const res = await executeProjectDocumentMutation(api, (record as any).operation ?? record);
          resultReadback = res.readback;
          return res.executed;
        };
        readbackFn = async () => resultReadback;
      } else if (record.domain === "sync") {
        let resultReadback: Record<string, unknown> = {};
        executeFn = async () => {
          const res = await executeSchematicPcbSyncMutation(record, api);
          resultReadback = res.readback;
          return res.executed;
        };
        readbackFn = async () => resultReadback;
      } else if (record.domain === "pcb") {
        let resultReadback: Record<string, unknown> = {};
        executeFn = async (job) => {
          let res: { executed: boolean; readback: Record<string, unknown> };
          if (["autoroute", "unroute"].includes(record.action)) {
            res = await executePcbRoutingMutation(api, (record as any).operation ?? record, job);
          } else if (record.action === "autolayout") {
            res = await executePcbLayoutMutation(api, (record as any).operation ?? record, record.before);
          } else if (["setBoardOutline", "clearBoardOutline", "modifyBoardOutline"].includes(record.action)) {
            res = await executeBoardOutlineMutation(api, (record as any).operation ?? record, record.before);
          } else if (
            [
              "createCopperZone",
              "modifyCopperZone",
              "deleteCopperZone",
              "rebuildCopper",
              "createKeepout",
              "modifyKeepout",
              "deleteKeepout"
            ].includes(record.action)
          ) {
            res = await executePcbCopperKeepoutMutation(api, (record as any).operation ?? record, record.before);
          } else if (
            [
              "createNetClass",
              "modifyNetClass",
              "deleteNetClass",
              "createDifferentialPair",
              "modifyDifferentialPair",
              "deleteDifferentialPair",
              "createLengthGroup",
              "modifyLengthGroup",
              "deleteLengthGroup"
            ].includes(record.action)
          ) {
            res = await executePcbNetConstraintMutation(api, (record as any).operation ?? record, record.before);
          } else if (record.action === "import_external") {
            res = await executePcbExternalImportMutation(api, (record as any).operation ?? record, record.before);
          } else if (
            ["createTrack", "modifyTrack", "deleteTrack", "createVia", "modifyVia", "deleteVia"].includes(record.action)
          ) {
            res = await executePcbTrackViaMutation(api, (record as any).operation ?? record, record.before);
          } else if (record.action === "batchPcb") {
            res = await executePcbBatchMutation(api, (record as any).operation ?? record);
          } else if (
            [
              "createString",
              "modifyString",
              "deleteString",
              "createDimension",
              "modifyDimension",
              "deleteDimension",
              "createFill",
              "modifyFill",
              "deleteFill",
              "createArc",
              "modifyArc",
              "deleteArc",
              "createLine",
              "modifyLine",
              "deleteLine"
            ].includes(record.action)
          ) {
            res = await executePcbAnnotationMutation(api, (record as any).operation ?? record);
          } else if (["createPad", "modifyPad", "deletePad"].includes(record.action)) {
            res = await executePcbPadMutation(api, (record as any).operation ?? record);
          } else if (record.action === "configureLayer") {
            res = await executePcbLayerMutation(api, (record as any).operation ?? record);
          } else {
            res = await executePcbComponentMutation(api, (record as any).operation ?? record, record.before);
          }
          resultReadback = res.readback;
          return res.executed;
        };
        readbackFn = async () => resultReadback;
      }

      const previousStep = newestUndoStep();
      const applied = await mutations.apply({
        mutationId: params.params.mutationId,
        confirmation: String(params.confirmation ?? ""),
        currentTarget,
        currentBefore: await currentBefore(eda, record),
        execute: executeFn,
        readback: readbackFn,
        readbackTarget: currentTarget
      });
      if (applied.status === "applied") {
        nameUndoStep(params.params.mutationId, currentTarget.documentId, previousStep);
      }
      return applied;
    }

    mutations.assertIdle();
    const documentInfo = await optionalCall(() => eda.dmt_SelectControl?.getCurrentDocumentInfo?.());
    const documentIdentity = extractDocumentIdentity(documentInfo);
    const documentUuid = pickString(documentInfo, ["uuid", "documentUuid", "id"]);

    if (action === "save") {
      const docType = documentIdentity.documentType;
      if ((docType === "schematic" || docType === "symbol") && eda.sch_Document?.save) {
        const saved = await eda.sch_Document.save(documentUuid);
        return {
          action,
          saved: saved !== false,
          documentType: docType,
          documentUuid,
          target: documentIdentity
        };
      }
      if ((docType === "pcb" || docType === "footprint") && eda.pcb_Document?.save) {
        const saved = await eda.pcb_Document.save(documentUuid);
        return {
          action,
          saved: saved !== false,
          documentType: docType,
          documentUuid,
          target: documentIdentity
        };
      }
      if (String(docType) === "panel" && eda.pnl_Document?.save) {
        const saved = await eda.pnl_Document.save(documentUuid);
        return {
          action,
          saved: saved !== false,
          documentType: docType,
          documentUuid,
          target: documentIdentity
        };
      }
      if (eda.pcb_Document?.save) {
        const saved = await eda.pcb_Document.save(documentUuid);
        return { action, saved: saved !== false, documentType: docType, documentUuid, target: documentIdentity };
      }
      if (eda.sch_Document?.save) {
        const saved = await eda.sch_Document.save(documentUuid);
        return { action, saved: saved !== false, documentType: docType, documentUuid, target: documentIdentity };
      }
    }

    if (action === "undoMutation") {
      const mutationId = String(params.params?.mutationId ?? "");
      if (!mutationId || params.confirmation !== `CONFIRM undo ${mutationId}`) {
        throw apiError("confirmation_mismatch", "Pass params.mutationId and the exact text CONFIRM undo <mutationId>.");
      }
      return {
        action,
        ...(await undoPcbMutation(eda, mutationId, documentIdentity.documentId)),
        target: documentIdentity
      };
    }

    if (action === "importChanges") {
      ensureApi("pcb_Document", "importChanges", eda);
      // The id is the one of a schematic. Without it the editor takes the schematic of the same board.
      const targetUuid = params.params?.uuid ?? params.uuid;
      // This action has no preview, so it must not take parts away unseen.
      const board = (await optionalCall(() => eda.dmt_Board?.getCurrentBoardInfo?.())) as
        { schematic?: { uuid?: string } } | undefined;
      if (targetUuid && targetUuid !== board?.schematic?.uuid) {
        throw apiError(
          "invalid_params",
          "uuid must be the schematic of the active board. Leave it out to import that one. Nothing was imported."
        );
      }
      const comparison = await compareSchematicPcb(api);
      if (comparison.syncStatus === "no_pcb" || comparison.syncStatus === "no_schematic") {
        throw apiError(
          "import_not_checked",
          "The schematic and the PCB could not both be read, so what the import would remove is not known. Nothing was imported."
        );
      }
      const pcbOnly = comparison.components
        .filter((component) => component.status === "pcb_only")
        .map((component) => component.designator);
      if (pcbOnly.length > 0) {
        throw apiError(
          "import_would_remove_parts",
          `These parts exist only on the PCB, and the import removes them: ${pcbOnly.join(", ")}. Nothing was imported. ` +
            "Use easyeda_prepare_schematic_pcb_sync with action syncToPcb, whose preview shows them before the confirmation."
        );
      }
      const imported = await eda.pcb_Document.importChanges(targetUuid, true);
      return {
        action,
        imported: imported !== false,
        documentUuid: targetUuid,
        target: documentIdentity
      };
    }

    if (action === "autoroute" || action === "nativeAutoRoute") {
      if (params.params?.file) {
        ensureApi("pcb_Document", "importAutoRouteJsonFile", eda);
        await eda.pcb_Document.importAutoRouteJsonFile(params.params.file);
        return {
          action: "autoroute",
          method: "external_import",
          imported: true,
          betaApi: true,
          target: extractDocumentIdentity(documentInfo)
        };
      }

      if (!eda.pcb_Document?.autoRouting && !eda.pcb_Document?.autoRoute) {
        ensureApi("pcb_Document", "autoRouting", eda);
      }
      await runAutoRouting(eda, params.params ?? {});
      const routingStatus = await fetchRoutingSummary(api);
      return {
        action: "autoroute",
        method: "native",
        routed: true,
        routingStatus,
        target: extractDocumentIdentity(documentInfo)
      };
    }

    if (action === "autolayout" || action === "nativeAutoLayout") {
      if (params.params?.file) {
        ensureApi("pcb_Document", "importAutoLayoutJsonFile", eda);
        await eda.pcb_Document.importAutoLayoutJsonFile(params.params.file);
        return {
          action: "autolayout",
          method: "external_import",
          imported: true,
          betaApi: true,
          target: extractDocumentIdentity(documentInfo)
        };
      }

      await runAutoLayout(eda, params.params?.components);
      const layoutStatus = await fetchLayoutSummary(api);
      return {
        action: "autolayout",
        method: "native",
        arranged: true,
        layoutStatus,
        target: extractDocumentIdentity(documentInfo)
      };
    }

    if (action === "unroute") {
      await clearRouting(eda, params.params?.nets);
      const routingStatus = await fetchRoutingSummary(api);
      return {
        action: "unroute",
        method: "native",
        unrouted: true,
        routingStatus,
        target: extractDocumentIdentity(documentInfo)
      };
    }

    if (action === "importAutoRouteFile") {
      ensureApi("pcb_Document", "importAutoRouteJsonFile", eda);
      if (!params.params?.file) {
        throw apiError(
          "missing_file",
          "importAutoRouteFile requires params.file from an EasyEDA-compatible autoroute JSON/SES file."
        );
      }
      await eda.pcb_Document.importAutoRouteJsonFile(params.params.file);
      return {
        action: "importAutoRouteFile",
        method: "external_import",
        imported: true,
        betaApi: true,
        target: extractDocumentIdentity(documentInfo)
      };
    }

    if (action === "importAutoLayoutFile") {
      ensureApi("pcb_Document", "importAutoLayoutJsonFile", eda);
      if (!params.params?.file) {
        throw apiError(
          "missing_file",
          "importAutoLayoutFile requires params.file from an EasyEDA-compatible autolayout JSON file."
        );
      }
      await eda.pcb_Document.importAutoLayoutJsonFile(params.params.file);
      return {
        action: "importAutoLayoutFile",
        method: "external_import",
        imported: true,
        betaApi: true,
        target: extractDocumentIdentity(documentInfo)
      };
    }

    throw apiError("unsupported_action", `Unsupported or unavailable confirmed action: ${action}.`);
  }

  function getMutationResult(params: Record<string, any>): Record<string, unknown> {
    const mutationId = String(params.mutationId ?? "");
    return mutations.get(mutationId);
  }

  function cancelMutation(params: Record<string, any>): Promise<Record<string, unknown>> {
    return mutations.cancel(String(params.mutationId ?? ""));
  }

  return {
    confirmedAction,
    cancelMutation,
    getMutationResult
  };
}
