import { apiError, ensureApi, optionalCall, sanitize } from "../helpers.js";
import { extractDocumentIdentity } from "../identity.js";
import { extensionMutations } from "./mutationManager.js";
import type { EasyEdaApi } from "../types.js";

const VALID_ACTIONS = ["createSymbol", "createFootprint", "createDevice"] as const;
type LibraryItemAction = (typeof VALID_ACTIONS)[number];

export async function prepareLibraryItemMutation(
  api: () => EasyEdaApi,
  params: Record<string, any>
): Promise<Record<string, unknown>> {
  const eda = api();
  const documentInfo = await optionalCall(() => eda.dmt_SelectControl?.getCurrentDocumentInfo?.());
  const target = extractDocumentIdentity(documentInfo);

  const action = String(params.action ?? "") as LibraryItemAction;
  if (!VALID_ACTIONS.includes(action)) {
    throw apiError(
      "invalid_params",
      `Unsupported library item action: "${action}". Expected 'createSymbol', 'createFootprint', or 'createDevice'.`
    );
  }

  const name = String(params.name ?? "").trim();
  if (!name) {
    throw apiError("invalid_params", `Field 'name' is required for ${action}.`);
  }

  let libraryUuid =
    typeof params.libraryUuid === "string" && params.libraryUuid.trim() ? params.libraryUuid.trim() : undefined;
  if (!libraryUuid) {
    const personal = await optionalCall(() => eda.lib_LibrariesList?.getPersonalLibraryUuid?.());
    if (typeof personal === "string" && personal.trim()) {
      libraryUuid = personal.trim();
    }
  }

  const operation = {
    action,
    libraryUuid,
    name,
    classification: params.classification ?? [],
    // ELIB_SymbolType.COMPONENT
    symbolType: params.symbolType ?? 2,
    association: params.association,
    description: params.description ?? "",
    property: params.property,
    otherProperty: params.otherProperty,
    openAfterCreate: params.openAfterCreate === true
  };

  const before = {
    activeDocument: target,
    resolvedLibraryUuid: libraryUuid ?? "resolve_at_execution"
  };

  const record = extensionMutations.prepare({
    domain: "library",
    action,
    operation,
    target,
    before,
    requestedAfter: sanitize(operation),
    scope: `library:${action}`,
    impact: `Creates custom library item "${name}" via ${action}${libraryUuid ? ` in library ${libraryUuid}` : ""}`
  });

  return {
    mutationId: record.mutationId,
    confirmation: record.confirmation,
    expiresAt: record.expiresAt,
    target: record.target,
    preview: record.preview
  };
}

export async function executeLibraryItemMutation(
  api: () => EasyEdaApi,
  operation: Record<string, any>
): Promise<{ executed: boolean; readback: Record<string, unknown> }> {
  const eda = api();
  const action = String(operation.action ?? "");

  let libraryUuid = typeof operation.libraryUuid === "string" ? operation.libraryUuid.trim() : "";
  if (!libraryUuid) {
    ensureApi("lib_LibrariesList", "getPersonalLibraryUuid", eda);
    const personal = await eda.lib_LibrariesList.getPersonalLibraryUuid();
    if (typeof personal === "string" && personal.trim()) {
      libraryUuid = personal.trim();
    }
  }
  if (!libraryUuid) {
    throw apiError(
      "library_unavailable",
      "Could not resolve a target libraryUuid. Pass libraryUuid explicitly (see easyeda_list_libraries_and_cbbs)."
    );
  }

  let createdUuid: unknown;
  switch (action) {
    case "createSymbol":
      ensureApi("lib_Symbol", "create", eda);
      createdUuid = await eda.lib_Symbol.create(
        libraryUuid,
        operation.name,
        operation.classification ?? [],
        operation.symbolType ?? 2,
        operation.description ?? "",
        operation.otherProperty
      );
      break;
    case "createFootprint":
      ensureApi("lib_Footprint", "create", eda);
      createdUuid = await eda.lib_Footprint.create(
        libraryUuid,
        operation.name,
        operation.classification ?? [],
        operation.description ?? "",
        operation.otherProperty
      );
      break;
    case "createDevice":
      ensureApi("lib_Device", "create", eda);
      createdUuid = await eda.lib_Device.create(
        libraryUuid,
        operation.name,
        operation.classification ?? [],
        operation.association ?? {},
        operation.description ?? "",
        operation.property ?? {}
      );
      break;
    default:
      throw apiError("invalid_params", `Unsupported library item action: ${action}`);
  }

  const uuidStr = typeof createdUuid === "string" && createdUuid.trim() ? createdUuid.trim() : undefined;
  // Library documents do not open through dmt_EditorControl.openDocument.
  const library = action === "createSymbol" ? eda.lib_Symbol : action === "createFootprint" ? eda.lib_Footprint : null;
  let opened = false;
  if (operation.openAfterCreate && uuidStr && library?.openInEditor) {
    opened = Boolean(
      await Promise.race([
        optionalCall(() => library.openInEditor(uuidStr, libraryUuid)),
        new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), 20_000))
      ])
    );
  }

  return {
    executed: Boolean(uuidStr),
    readback: {
      action,
      libraryUuid,
      name: operation.name,
      uuid: uuidStr ?? sanitize(createdUuid),
      opened
    }
  };
}
