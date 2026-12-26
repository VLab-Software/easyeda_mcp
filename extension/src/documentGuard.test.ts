import { describe, expect, it, vi } from "vitest";
import { guardDocumentWrites, trackActiveDocument } from "./documentGuard.js";
import { DrcRules } from "./drcRules.js";
import { createActionHandlers } from "./handlers/actionHandlers.js";
import { extractDocumentIdentity } from "./identity.js";
import { preparePcbBatchMutation } from "./mutation/pcbBatchMutations.js";
import { prepareSymbolPinMutation } from "./mutation/symbolPinMutations.js";

const pcb = (uuid: string) => ({ uuid, name: uuid, documentType: 3, tabId: `tab-${uuid}` });

describe("guardDocumentWrites", () => {
  it("stops a batch when the active tab changes halfway", async () => {
    let active = pcb("a");
    const create = vi.fn(async () => {
      active = pcb("b");
      return { primitiveId: "v1" };
    });
    const eda = {
      dmt_SelectControl: { getCurrentDocumentInfo: async () => active },
      pcb_PrimitiveVia: { getAll: async () => [], create }
    };
    const via = { type: "createVia", net: "GND", x: 0, y: 0, holeDiameter: 12, diameter: 24 };
    const prepared = await preparePcbBatchMutation(() => eda, { operations: [via, { ...via, x: 50 }] });
    const actions = createActionHandlers(() => eda, new DrcRules(() => eda));

    await expect(
      actions.confirmedAction({
        action: "mutation",
        confirmation: prepared.confirmation,
        params: { mutationId: prepared.mutationId }
      })
    ).rejects.toThrow(/operations\[1\].*active document changed from "a" to "b".*NOT rolled back.*v1/);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("stops drawing symbol pins when the active tab changes halfway", async () => {
    let active = { ...pcb("sym"), documentType: 2 };
    const create = vi.fn(async () => {
      active = pcb("b");
      return { primitiveId: "p1" };
    });
    const eda = {
      dmt_SelectControl: { getCurrentDocumentInfo: async () => active },
      sch_PrimitivePin: { getAll: async () => [], create }
    };
    const pin = { x: 0, y: 0, pinNumber: "1", pinName: "A" };
    const prepared = await prepareSymbolPinMutation(() => eda, {
      action: "createPins",
      pins: [pin, { ...pin, y: 10, pinNumber: "2" }]
    });
    await expect(
      createActionHandlers(() => eda, new DrcRules(() => eda)).confirmedAction({
        action: "mutation",
        confirmation: prepared.confirmation,
        params: { mutationId: prepared.mutationId }
      })
    ).rejects.toThrow(/active document changed/);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("keeps refusing after the user returns to the tab, keeps `this`, and leaves reads alone", async () => {
    let active: unknown = pcb("a");
    class Via {
      #items = ["v1"];
      getAll() {
        return this.#items;
      }
      async delete() {
        return this.#items.pop();
      }
    }
    const eda = Object.freeze({
      dmt_SelectControl: { getCurrentDocumentInfo: async () => active },
      pcb_PrimitiveVia: Object.freeze(new Via())
    });
    const guarded = guardDocumentWrites(() => eda, extractDocumentIdentity(active))();
    expect(guarded.pcb_PrimitiveVia.getAll()).toEqual(["v1"]);
    active = undefined;
    await expect(guarded.pcb_PrimitiveVia.delete()).rejects.toMatchObject({ code: "document_changed" });
    active = pcb("a");
    await expect(guarded.pcb_PrimitiveVia.delete()).rejects.toMatchObject({ code: "document_changed" });
    expect(guarded.pcb_PrimitiveVia.getAll()).toEqual(["v1"]);
  });
});

describe("trackActiveDocument", () => {
  function setup() {
    const state = { active: pcb("a") };
    const prepare = vi.fn(async () => ({ mutationId: "m" }));
    const tracker = trackActiveDocument(
      () => ({ dmt_SelectControl: { getCurrentDocumentInfo: async () => state.active } }),
      {
        getContext: async () => ({}),
        preparePcbBatch: prepare,
        prepareLibraryItem: prepare,
        confirmedAction: async (params) => ({ domain: params.domain })
      }
    );
    return { state, prepare, tracker };
  }

  it("refuses one prepare after an unannounced tab change, then accepts the repeated call", async () => {
    const { state, prepare, tracker } = setup();
    await tracker.handlers.getContext({});
    state.active = pcb("b");
    await expect(tracker.handlers.preparePcbBatch({})).rejects.toMatchObject({ code: "active_document_changed" });
    expect(prepare).not.toHaveBeenCalled();
    await tracker.handlers.preparePcbBatch({});
    expect(prepare).toHaveBeenCalledTimes(1);
  });

  it("covers direct actions such as unroute, and skips library work and explicit targets", async () => {
    const { state, prepare, tracker } = setup();
    await tracker.handlers.getContext({});
    state.active = pcb("b");
    await tracker.handlers.prepareLibraryItem({});
    await expect(tracker.handlers.confirmedAction({ action: "unroute" })).rejects.toMatchObject({
      code: "active_document_changed"
    });
    state.active = pcb("c");
    await tracker.handlers.preparePcbBatch({ target: { documentId: "c" } });
    expect(prepare).toHaveBeenCalledTimes(2);
  });

  it("follows the document that a sync mutation opened", async () => {
    const { state, tracker } = setup();
    await tracker.handlers.getContext({});
    state.active = pcb("b");
    await tracker.handlers.confirmedAction({ action: "mutation", domain: "sync" });
    await expect(tracker.handlers.preparePcbBatch({})).resolves.toBeDefined();
  });
});
