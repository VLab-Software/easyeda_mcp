import { classifyApiMethod } from "../../src/api/policy.js";
import { apiError, optionalCall } from "./helpers.js";
import { assertDocumentTargetMatch, extractDocumentIdentity, type DocumentIdentity } from "./identity.js";
import type { EasyEdaApi, RpcHandler } from "./types.js";

const DOCUMENT_CLASS = /^(sch|pcb|pnl)_|^sys_FileManager$/;
/** Stopping a job must work whichever document is open: it draws nothing. */
const DOCUMENT_FREE_CALLS = new Set(["cancelAutoJob"]);
const PURE_CLASS = /^(pcb_MathPolygon|sch_Utils)$/;

async function currentIdentity(eda: EasyEdaApi): Promise<DocumentIdentity> {
  return extractDocumentIdentity(await optionalCall(() => eda.dmt_SelectControl?.getCurrentDocumentInfo?.()));
}

/**
 * EasyEDA Pro writes to whichever tab is active, so a tab change in the middle of a mutation would send the rest of
 * it to another document. This wraps `eda` so that every write first checks the active document. After the first
 * mismatch all later writes are refused too, even if the user goes back to the original tab.
 */
export function guardDocumentWrites(api: () => EasyEdaApi, expected: DocumentIdentity): () => EasyEdaApi {
  let changedTo: DocumentIdentity | undefined;

  async function assertSameDocument(): Promise<void> {
    if (!changedTo) {
      const current = await currentIdentity(api());
      try {
        assertDocumentTargetMatch(expected, current, { requireTabMatch: true, requirePageMatch: true });
        if (current.documentId || !expected.documentId) return;
        changedTo = current;
      } catch {
        changedTo = current;
      }
    }
    throw apiError(
      "document_changed",
      `The active document changed from "${expected.documentName ?? expected.documentId}" to ` +
        `"${changedTo.documentName ?? changedTo.documentId ?? "none"}" while the mutation was running. ` +
        "The remaining writes were not sent, but the write in progress may have landed on the new document. Reopen the original document, check what was applied, and prepare the rest again.",
      { expected, current: changedTo }
    );
  }

  const wrapped = new Map<string, unknown>();
  function wrapClass(name: string, target: Record<string, any>): unknown {
    // The proxies stand on empty objects because the editor may define its own members as read-only.
    return new Proxy({} as Record<string, any>, {
      has: (_, key) => key in target,
      get(_, key) {
        const value = target[key as string];
        if (typeof value !== "function") return value;
        // Everything that is not known to only read counts as a write.
        if (
          typeof key !== "string" ||
          DOCUMENT_FREE_CALLS.has(key) ||
          classifyApiMethod(`${name}.${key}`).access === "read"
        )
          return value.bind(target);
        return async (...args: unknown[]) => {
          await assertSameDocument();
          return value.apply(target, args);
        };
      }
    });
  }

  return () =>
    new Proxy({} as EasyEdaApi, {
      has: (_, key) => key in api(),
      get(_, key) {
        const value = api()[key as string];
        if (typeof key !== "string" || !value || !DOCUMENT_CLASS.test(key) || PURE_CLASS.test(key)) return value;
        if (!wrapped.has(key)) wrapped.set(key, wrapClass(key, value));
        return wrapped.get(key);
      }
    });
}

const REPORTS_DOCUMENT = new Set(["getContext", "getSelection", "openDocument"]);
const NOT_DOCUMENT_BOUND = new Set(["prepareLibraryItem", "prepareLibraryWizard", "prepareProjectDocument"]);
const MOVES_DOCUMENT = new Set(["project", "sync", "library", "api"]);

/**
 * Remembers the last document the MCP client was told about. A write prepared without a `target` is refused once when
 * another document has become active since then, so nothing is drawn on a sheet the client does not know is open.
 */
export function trackActiveDocument(
  api: () => EasyEdaApi,
  handlers: Record<string, RpcHandler>
): { handlers: Record<string, RpcHandler>; reset: () => void } {
  let known: DocumentIdentity | undefined;

  const remember = async (): Promise<void> => {
    known = await currentIdentity(api());
  };

  async function assertKnown(): Promise<void> {
    const previous = known;
    const current = await currentIdentity(api());
    if (!current.documentId) return;
    known = current;
    if (previous?.documentId && previous.documentId !== current.documentId) {
      throw apiError(
        "active_document_changed",
        `The active document is now "${current.documentName ?? current.documentId}", not ` +
          `"${previous.documentName ?? previous.documentId}". Nothing was changed. Call easyeda_open_document to go back, ` +
          "or repeat this call to work on the document that is open now.",
        { previous, current }
      );
    }
  }

  const tracked = Object.fromEntries(
    Object.entries(handlers).map(([method, handler]): [string, RpcHandler] => [
      method,
      async (params) => {
        const preparesDocument = method.startsWith("prepare") && !NOT_DOCUMENT_BOUND.has(method);
        const directAction =
          method === "confirmedAction" && params.action !== "mutation" && params.action !== "editDrcRules";
        if ((preparesDocument && !params.target) || directAction) await assertKnown();
        const result = await handler(params);
        if (
          REPORTS_DOCUMENT.has(method) ||
          preparesDocument ||
          (method === "confirmedAction" && MOVES_DOCUMENT.has(String((result as { domain?: unknown })?.domain)))
        ) {
          await remember();
        }
        return result;
      }
    ])
  );

  return { handlers: tracked, reset: () => (known = undefined) };
}
