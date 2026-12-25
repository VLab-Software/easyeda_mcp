import { apiError, ensureApi, optionalCall, sanitize } from "../helpers.js";
import { assertDocumentTargetMatch, extractDocumentIdentity } from "../identity.js";
import { extensionMutations } from "./mutationManager.js";
import type { EasyEdaApi } from "../types.js";

export async function prepareLibraryWizardMutation(
  api: () => EasyEdaApi,
  params: Record<string, any>
): Promise<Record<string, unknown>> {
  const eda = api();
  const documentInfo = await optionalCall(() => eda.dmt_SelectControl?.getCurrentDocumentInfo?.());
  const target = extractDocumentIdentity(documentInfo);
  if (params.target) {
    assertDocumentTargetMatch(params.target, target);
  }

  const wizardType = String(params.wizardType ?? "");
  if (wizardType !== "footprint" && wizardType !== "symbol") {
    throw apiError("invalid_params", `Unsupported wizardType: ${wizardType}. Expected 'footprint' or 'symbol'.`);
  }
  if (target.documentType !== "unknown" && target.documentType !== wizardType) {
    throw apiError(
      "invalid_params",
      `Open a ${wizardType} in the library editor first. The active document is a ${target.documentType}.`
    );
  }
  if (!params.wizardParams || typeof params.wizardParams !== "object") {
    throw apiError("invalid_params", "wizardParams object is required.");
  }

  const action = wizardType === "footprint" ? "generateFootprintByWizard" : "generateSymbolByWizard";
  const apiObject = wizardType === "footprint" ? "lib_Footprint" : "lib_Symbol";
  const available = Boolean(eda[apiObject]?.[action]);
  if (!available) {
    throw apiError(
      "api_unavailable",
      `EasyEDA Pro API eda.${apiObject}.${action} is unavailable (requires EDA v4.1.109+).`
    );
  }

  const before = {
    activeDocument: target,
    warning:
      wizardType === "symbol"
        ? "Running generateSymbolByWizard clears existing primitives on the active symbol sub-part canvas before creating the generated symbol."
        : "Running generateFootprintByWizard updates the active footprint editor canvas."
  };

  const operation = {
    wizardType,
    wizardParams: params.wizardParams
  };

  const record = extensionMutations.prepare({
    domain: "library",
    action,
    operation,
    target,
    before,
    requestedAfter: sanitize(operation),
    scope: `library:${action}`,
    impact: `Generates ${wizardType} on the active library editor canvas via official EasyEDA wizard`
  });

  return {
    mutationId: record.mutationId,
    confirmation: record.confirmation,
    expiresAt: record.expiresAt,
    target: record.target,
    preview: record.preview
  };
}

export async function executeLibraryWizardMutation(
  api: () => EasyEdaApi,
  operation: Record<string, any>
): Promise<{ executed: boolean; readback: Record<string, unknown> }> {
  const eda = api();
  const wizardType = String(operation.wizardType ?? "");
  let result: unknown;

  if (wizardType === "footprint") {
    ensureApi("lib_Footprint", "generateFootprintByWizard", eda);
    result = await eda.lib_Footprint.generateFootprintByWizard(operation.wizardParams);
  } else if (wizardType === "symbol") {
    ensureApi("lib_Symbol", "generateSymbolByWizard", eda);
    result = await eda.lib_Symbol.generateSymbolByWizard(operation.wizardParams);
  } else {
    throw apiError("invalid_params", `Unsupported wizardType: ${wizardType}`);
  }

  if (result === false) {
    throw apiError(
      "mutation_rejected",
      "EasyEDA Pro refused the wizard parameters, or is waiting for a confirmation window about locked items. Check the required fields for this wizard type."
    );
  }

  return {
    executed: result === true,
    readback: {
      wizardType,
      generated: result === true,
      result: sanitize(result)
    }
  };
}
