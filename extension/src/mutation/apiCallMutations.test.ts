import { describe, expect, it, vi } from "vitest";
import { DrcRules } from "../drcRules.js";
import { createActionHandlers } from "../handlers/actionHandlers.js";
import { callApi, checkApiMethods, prepareApiCallsMutation } from "./apiCallMutations.js";
import { preparePcbBatchMutation } from "./pcbBatchMutations.js";

class Via {
  constructor(
    private id: string,
    private hole: number
  ) {}
  getState_PrimitiveId() {
    return this.id;
  }
  getState_HoleDiameter() {
    return this.hole;
  }
}

function setup(overrides: Record<string, any> = {}) {
  const vias = new Map([["v1", new Via("v1", 12)]]);
  const groups = {
    beginCommandGroup: vi.fn(async () => ({ groupId: "g1" })),
    commitCommandGroup: vi.fn(async () => true),
    rollbackCommandGroup: vi.fn(async () => {
      vias.delete("v2");
      return true;
    })
  };
  const eda: Record<string, any> = {
    dmt_SelectControl: {
      getCurrentDocumentInfo: async () => ({ uuid: "pcb-1", name: "Board1", documentType: 3 })
    },
    pcb_Document: { ...groups, fanout: vi.fn(async () => ({ accepted: true })) },
    pcb_MathPolygon: { createPolygon: (source: unknown[]) => ({ source }) },
    pcb_PrimitiveVia: {
      get: async (id: string) => vias.get(id),
      getAll: async () => [...vias.values()],
      create: vi.fn(async (_net: string, _x: number, _y: number, hole: number) => {
        const via = new Via("v2", hole);
        vias.set("v2", via);
        return via;
      }),
      modify: vi.fn(async (id: string) => vias.get(id)),
      delete: vi.fn(async (id: string) => vias.delete(id))
    },
    ...overrides
  };
  const actions = createActionHandlers(() => eda, new DrcRules(() => eda));
  const run = async (calls: unknown[]) => {
    const prepared = (await prepareApiCallsMutation(() => eda, { calls })) as any;
    const confirm = () =>
      actions.confirmedAction({
        action: "mutation",
        confirmation: prepared.confirmation,
        params: { mutationId: prepared.mutationId }
      }) as Promise<any>;
    return { prepared, confirm };
  };
  return { eda, groups, actions, run };
}

describe("callApi", () => {
  it("reads getter-based objects, projects fields and reports the document", async () => {
    const { eda } = setup();
    const result = await callApi(() => eda, { method: "pcb_PrimitiveVia.getAll", fields: ["primitiveId"] });
    expect(result).toMatchObject({ document: { documentId: "pcb-1" }, result: [{ primitiveId: "v1" }] });
  });

  it("refuses writes, blocked and missing methods, and a wrong target", async () => {
    const { eda } = setup();
    const call = (method: string, extra = {}) => callApi(() => eda, { method, ...extra });
    await expect(call("pcb_PrimitiveVia.delete", { args: ["v1"] })).rejects.toMatchObject({
      code: "confirmation_required"
    });
    await expect(call("pcb_ManufactureData.placePcbOrder")).rejects.toMatchObject({ code: "api_blocked" });
    await expect(call("pcb_Primitive.findPrimitives")).rejects.toMatchObject({ code: "api_unavailable" });
    await expect(call("pcb_PrimitiveVia.getAll", { target: { documentId: "other" } })).rejects.toMatchObject({
      code: "document_id_mismatch"
    });
    expect(eda.pcb_PrimitiveVia.delete).not.toHaveBeenCalled();
  });

  it("caps large results and says so", async () => {
    const { eda } = setup({
      pcb_Net: { getAllNetsName: async () => Array.from({ length: 500 }, (_, i) => `NET_${i}`) }
    });
    const items = await callApi(() => eda, { method: "pcb_Net.getAllNetsName", maxItems: 2 });
    expect(items.result).toEqual({ total: 500, returned: 2, items: ["NET_0", "NET_1"] });
    const cut = await callApi(() => eda, { method: "pcb_Net.getAllNetsName", maxItems: 500, maxChars: 200 });
    expect(cut).toMatchObject({ truncated: true });
    expect(String(cut.resultText)).toHaveLength(200);
  });

  it("reports which methods the installed editor has", async () => {
    const { eda } = setup();
    expect(await checkApiMethods(() => eda, { methods: ["pcb_Document.fanout", "pnl_Drc.check"] })).toEqual({
      available: { "pcb_Document.fanout": true, "pnl_Drc.check": false }
    });
  });
});

describe("prepareApiCallsMutation", () => {
  it("shows what a change affects and writes nothing before the confirmation", async () => {
    const { eda, run } = setup();
    const { prepared } = await run([{ method: "pcb_PrimitiveVia.delete", args: ["v1"] }]);
    expect(prepared.preview.before.affected).toEqual([{ call: 0, current: [{ primitiveId: "v1", holeDiameter: 12 }] }]);
    expect(eda.pcb_PrimitiveVia.delete).not.toHaveBeenCalled();
  });

  it("refuses to run when the primitive changed after the preview, or with another confirmation text", async () => {
    const { eda, run, actions } = setup();
    const { prepared, confirm } = await run([{ method: "pcb_PrimitiveVia.delete", args: ["v1"] }]);
    await expect(
      actions.confirmedAction({
        action: "mutation",
        confirmation: "I confirm",
        params: { mutationId: prepared.mutationId }
      })
    ).rejects.toMatchObject({ code: "confirmation_required" });
    eda.pcb_PrimitiveVia.get = async () => new Via("v1", 30);
    await expect(confirm()).rejects.toMatchObject({ code: "stale_mutation" });
    expect(eda.pcb_PrimitiveVia.delete).not.toHaveBeenCalled();
  });

  it("does not pass functions of an earlier result on", async () => {
    const { eda, run } = setup();
    const { confirm } = await run([
      { method: "pcb_PrimitiveVia.get", args: ["v1"] },
      { method: "pcb_PrimitiveVia.delete", args: [{ $ref: 0, path: "constructor" }] }
    ]);
    await expect(confirm()).rejects.toThrow(/has no "constructor"/);
    expect(eda.pcb_PrimitiveVia.delete).not.toHaveBeenCalled();
  });

  it("passes earlier results on, runs as one undo step and reports ignored properties", async () => {
    const { groups, run, eda } = setup();
    const { confirm } = await run([
      { method: "pcb_PrimitiveVia.create", args: ["GND", 0, 0, 12, 24, "$undefined"] },
      { method: "pcb_PrimitiveVia.modify", args: [{ $ref: 0, path: "primitiveId" }, { holeDiameter: 20 }] }
    ]);
    const applied = await confirm();
    expect(applied.status).toBe("applied");
    expect(eda.pcb_PrimitiveVia.create).toHaveBeenCalledWith("GND", 0, 0, 12, 24, undefined);
    expect(eda.pcb_PrimitiveVia.modify).toHaveBeenCalledWith("v2", { holeDiameter: 20 });
    expect(applied.after.undoGroup).toBe(true);
    expect(applied.after.calls[1].notApplied).toEqual(["holeDiameter"]);
    expect(groups.commitCommandGroup).toHaveBeenCalledWith("g1");
  });

  it("rolls back when a later call is rejected", async () => {
    const { groups, run, eda } = setup();
    eda.pcb_PrimitiveVia.modify.mockResolvedValue(undefined);
    const { confirm } = await run([
      { method: "pcb_PrimitiveVia.create", args: ["GND", 0, 0, 12, 24] },
      { method: "pcb_PrimitiveVia.modify", args: ["v1", { x: 5 }] }
    ]);
    await expect(confirm()).rejects.toThrow(/calls\[1\].*rolled back the earlier calls/);
    expect(groups.rollbackCommandGroup).toHaveBeenCalledWith("g1");
    expect(groups.commitCommandGroup).not.toHaveBeenCalled();
  });

  it("does not believe a confirmed rollback that leaves a via behind", async () => {
    const { groups, run, eda } = setup();
    groups.rollbackCommandGroup.mockResolvedValue(true);
    eda.pcb_PrimitiveVia.modify.mockResolvedValue(undefined);
    const { confirm } = await run([
      { method: "pcb_PrimitiveVia.create", args: ["GND", 0, 0, 12, 24] },
      { method: "pcb_PrimitiveVia.modify", args: ["v1", { x: 5 }] }
    ]);
    await expect(confirm()).rejects.toThrow(/NOT rolled back/);
  });

  it("does not open an undo group around jobs and refuses the wrong document type", async () => {
    const { groups, run, eda } = setup();
    const { confirm } = await run([{ method: "pcb_Document.fanout", args: [{ componentIds: ["u1"] }] }]);
    expect((await confirm()).after.undoGroup).toBe(false);
    expect(groups.beginCommandGroup).not.toHaveBeenCalled();
    eda.sch_PrimitiveWire = { create: vi.fn() };
    await expect(run([{ method: "sch_PrimitiveWire.create" }])).rejects.toMatchObject({ code: "invalid_target_type" });
  });
});

describe("PCB batch undo group", () => {
  const via = { type: "createVia", net: "GND", x: 0, y: 0, holeDiameter: 12, diameter: 24 };

  it.each([
    [true, /operations\[1\].*rolled back the whole batch/],
    [false, /operations\[1\].*NOT rolled back.*v2/]
  ])("reports honestly when the rollback returns %s", async (rolledBack, message) => {
    const { eda, groups, actions } = setup();
    groups.rollbackCommandGroup.mockResolvedValue(rolledBack);
    eda.pcb_PrimitiveVia.create.mockResolvedValueOnce(new Via("v2", 12)).mockResolvedValueOnce(undefined);
    const prepared = await preparePcbBatchMutation(() => eda, { operations: [via, { ...via, x: 50 }] });
    await expect(
      actions.confirmedAction({
        action: "mutation",
        confirmation: prepared.confirmation,
        params: { mutationId: prepared.mutationId }
      })
    ).rejects.toThrow(message);
  });
});
