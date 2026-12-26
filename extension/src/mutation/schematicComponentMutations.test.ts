import { describe, expect, it, vi, beforeEach } from "vitest";
import {
  findComponentInSchematic,
  prepareSchematicComponentMutation,
  executeSchematicComponentMutation
} from "./schematicComponentMutations.js";
import { extensionMutations } from "./mutationManager.js";
import { createActionHandlers } from "../handlers/actionHandlers.js";
import { DrcRules } from "../drcRules.js";

describe("Schematic Component Mutations", () => {
  beforeEach(() => {
    extensionMutations.invalidateAll();
  });

  describe("findComponentInSchematic", () => {
    it("prefers the active sheet and refuses a component that is only on another one", async () => {
      const here = { primitiveId: "here", designator: "R1" };
      const there = { primitiveId: "there", designator: "R1" };
      const other = { primitiveId: "other", designator: "R2" };
      const getAll = async (_type: unknown, allPages: boolean) => (allPages ? [there, other, here] : [here]);
      const api = () => ({ sch_PrimitiveComponent: { getAll } }) as any;
      expect((await findComponentInSchematic(api, "R1")).primitiveId).toBe("here");
      await expect(findComponentInSchematic(api, "R2")).rejects.toMatchObject({ code: "component_on_other_page" });
    });

    it("resolves component by primitiveId and by designator case-insensitively", async () => {
      const api = () => ({
        sch_PrimitiveComponent: {
          getAll: vi.fn(async () => [
            { primitiveId: "prim-1", designator: "R1", x: 100, y: 200, value: "10k" },
            { id: "prim-2", name: "U1", x: 500, y: 600, comment: "ESP32" }
          ])
        }
      });

      const byId = await findComponentInSchematic(api, "prim-1");
      expect(byId.primitiveId).toBe("prim-1");
      expect(byId.designator).toBe("R1");
      expect(byId.x).toBe(100);

      const byDesignator = await findComponentInSchematic(api, "r1");
      expect(byDesignator.primitiveId).toBe("prim-1");

      const byU1 = await findComponentInSchematic(api, "u1");
      expect(byU1.primitiveId).toBe("prim-2");
      expect(byU1.designator).toBe("U1");
    });

    it("throws component_not_found if component does not exist", async () => {
      const api = () => ({
        sch_PrimitiveComponent: {
          getAll: vi.fn(async () => [])
        }
      });

      await expect(findComponentInSchematic(api, "C99")).rejects.toThrow(/was not found/);
    });
  });

  describe("prepareSchematicComponentMutation", () => {
    const mockSchematicApi =
      (components: any[] = []) =>
      () => ({
        dmt_SelectControl: {
          getCurrentDocumentInfo: vi.fn(async () => ({
            uuid: "sch-doc-1",
            name: "Sheet1.SchDoc",
            documentType: 1
          }))
        },
        sch_PrimitiveComponent: {
          getAll: vi.fn(async () => components)
        }
      });

    it("prepares a create component mutation with preview and confirmation", async () => {
      const api = () => ({
        ...mockSchematicApi()(),
        lib_Device: { getByLcscIds: async () => [{ uuid: "d1", libraryUuid: "lib-1", name: "0402WGF1002TCE" }] }
      });
      const result = await prepareSchematicComponentMutation(api, {
        action: "create",
        device: "C1523",
        x: 1500,
        y: 2500,
        designator: "R1"
      });

      expect(result.mutationId).toBeDefined();
      expect(result.confirmation).toBe(`CONFIRM schematic:createComponent ${result.mutationId}`);
      expect(result.preview).toMatchObject({
        requestedAfter: {
          device: "0402WGF1002TCE",
          searchedFor: "C1523",
          x: 1500,
          y: 2500,
          designator: "R1"
        },
        changedKeys: ["device", "x", "y", "designator"]
      });
    });

    it("prepares a move component mutation with relative deltas", async () => {
      const api = mockSchematicApi([{ primitiveId: "prim-1", designator: "R1", x: 100, y: 200 }]);

      const result = await prepareSchematicComponentMutation(api, {
        action: "move",
        component: "R1",
        dx: 50,
        dy: -20
      });

      expect(result.preview).toMatchObject({
        before: { x: 100, y: 200 },
        requestedAfter: { x: 150, y: 180 },
        changedKeys: ["x", "y"]
      });
    });

    it("prepares an update component mutation", async () => {
      const api = mockSchematicApi([{ primitiveId: "prim-1", designator: "R1", x: 100, y: 200, value: "10k" }]);

      const result = await prepareSchematicComponentMutation(api, {
        action: "update",
        component: "R1",
        value: "22k",
        designator: "R2"
      });

      expect(result.preview).toMatchObject({
        before: { designator: "R1", value: "10k" },
        requestedAfter: { designator: "R2", otherProperty: { Value: "22k" } },
        changedKeys: expect.arrayContaining(["designator", "value"])
      });
    });

    it("refuses to edit a footprint, which the editor would ignore", async () => {
      const api = mockSchematicApi([{ primitiveId: "prim-1", designator: "R1", x: 0, y: 0 }]);
      for (const params of [{ footprint: "R0805" }, { properties: { footprint: "R0805" } }]) {
        await expect(
          prepareSchematicComponentMutation(api, { action: "update", component: "R1", ...params })
        ).rejects.toThrow(/replaceDevice/);
      }
    });

    it("prepares a delete component mutation", async () => {
      const api = mockSchematicApi([{ primitiveId: "prim-1", designator: "R1", x: 100, y: 200 }]);

      const result = await prepareSchematicComponentMutation(api, {
        action: "delete",
        component: "prim-1"
      });

      expect(result.preview).toMatchObject({
        before: { primitiveId: "prim-1", designator: "R1" },
        requestedAfter: null,
        changedKeys: ["deleted"]
      });
    });

    it("rejects when active document is not schematic", async () => {
      const api = () => ({
        dmt_SelectControl: {
          getCurrentDocumentInfo: vi.fn(async () => ({
            uuid: "pcb-doc-1",
            documentType: 3
          }))
        }
      });

      await expect(
        prepareSchematicComponentMutation(api, { action: "create", device: "C1", x: 0, y: 0 })
      ).rejects.toThrow(/Schematic component mutations require an active schematic document/);
    });

    it("rejects when document target does not match", async () => {
      const api = mockSchematicApi();
      await expect(
        prepareSchematicComponentMutation(api, {
          action: "create",
          device: "C1",
          x: 0,
          y: 0,
          target: { documentId: "other-doc" }
        })
      ).rejects.toThrow(/Active document ID changed/);
    });
  });

  describe("executeSchematicComponentMutation & ActionHandler integration", () => {
    it("executes createComponent mutation and verifies readback", async () => {
      let createdDoc: any = null;
      const api = () => ({
        dmt_SelectControl: {
          getCurrentDocumentInfo: vi.fn(async () => ({
            uuid: "sch-doc-1",
            name: "Sheet1.SchDoc",
            documentType: 1
          }))
        },
        lib_Device: {
          search: vi.fn(async () => [{ uuid: "dev-c1523", name: "10k 0603" }])
        },
        sch_PrimitiveComponent: {
          getAll: vi.fn(async () => (createdDoc ? [createdDoc] : [])),
          create: vi.fn(async (device, x, y) => {
            createdDoc = { primitiveId: "prim-new-1", designator: "R10", x, y };
            return { getState_PrimitiveId: () => "prim-new-1" };
          }),
          modify: vi.fn(async (id, props) => {
            if (createdDoc) Object.assign(createdDoc, props);
          }),
          get: vi.fn(async (id) => (createdDoc?.primitiveId === id ? createdDoc : null))
        }
      });

      // 1. Prepare
      const prep = await prepareSchematicComponentMutation(api, {
        action: "create",
        device: "10k 0603",
        x: 1000,
        y: 2000,
        designator: "R10"
      });

      // 2. Apply via actionHandlers
      const actionHandlers = createActionHandlers(api, new DrcRules(api));
      const res = (await actionHandlers.confirmedAction({
        action: "mutation",
        confirmation: prep.confirmation,
        params: { mutationId: prep.mutationId }
      })) as any;

      expect(res.status).toBe("applied");
      expect(res.documentSaved).toBe(false);
      expect(res.after).toMatchObject({
        primitiveId: "prim-new-1",
        designator: "R10",
        x: 1000,
        y: 2000,
        verified: true
      });

      // 3. Query result via getMutationResult
      const queryRes = actionHandlers.getMutationResult({ mutationId: prep.mutationId }) as any;
      expect(queryRes.status).toBe("applied");
      expect(queryRes.after.verified).toBe(true);
    });

    it("executes moveComponent mutation and verifies readback position", async () => {
      const comp = { primitiveId: "prim-1", designator: "R1", x: 100, y: 200 };
      const api = () => ({
        dmt_SelectControl: {
          getCurrentDocumentInfo: vi.fn(async () => ({
            uuid: "sch-doc-1",
            documentType: 1
          }))
        },
        sch_PrimitiveComponent: {
          getAll: vi.fn(async () => [comp]),
          modify: vi.fn(async (id, props) => {
            if (props.x !== undefined) comp.x = props.x;
            if (props.y !== undefined) comp.y = props.y;
          })
        }
      });

      const prep = await prepareSchematicComponentMutation(api, {
        action: "move",
        component: "R1",
        x: 350,
        y: 450
      });

      const record = extensionMutations.get(String(prep.mutationId));
      const exec = await executeSchematicComponentMutation(record, api);

      expect(exec.executed).toBe(true);
      expect(exec.readback).toMatchObject({
        primitiveId: "prim-1",
        x: 350,
        y: 450,
        verified: true
      });
      expect(comp.x).toBe(350);
      expect(comp.y).toBe(450);
    });

    it("executes deleteComponent and verifies absence in readback", async () => {
      let components = [{ primitiveId: "prim-del", designator: "U5", x: 0, y: 0 }];
      const api = () => ({
        dmt_SelectControl: {
          getCurrentDocumentInfo: vi.fn(async () => ({
            uuid: "sch-doc-1",
            documentType: 1
          }))
        },
        sch_PrimitiveComponent: {
          getAll: vi.fn(async () => components),
          delete: vi.fn(async () => {
            components = [];
          })
        }
      });

      const prep = await prepareSchematicComponentMutation(api, {
        action: "delete",
        component: "U5"
      });

      const record = extensionMutations.get(String(prep.mutationId));
      const exec = await executeSchematicComponentMutation(record, api);

      expect(exec.executed).toBe(true);
      expect(exec.readback).toMatchObject({
        primitiveId: "prim-del",
        deleted: true,
        verified: true
      });
      expect(components).toHaveLength(0);
    });

    it("rejects component update and move during prepare for componentType 'netport' (#56)", async () => {
      const modifySpy = vi.fn();
      const api = () => ({
        dmt_SelectControl: {
          getCurrentDocumentInfo: vi.fn(async () => ({
            uuid: "sch-doc-32",
            documentType: 1
          }))
        },
        sch_PrimitiveComponent: {
          getAll: vi.fn(async () => [
            {
              primitiveId: "e56-netport-1",
              primitiveType: "Component",
              componentType: "netport",
              net: "ETH_SCSN",
              name: "ETH_SCSN",
              x: 100,
              y: 200,
              component: { name: "Netport-BI" },
              symbol: { name: "Netport-BI" }
            }
          ]),
          modify: modifySpy
        }
      });

      await expect(
        prepareSchematicComponentMutation(api, {
          action: "update",
          component: "e56-netport-1",
          properties: { net: "ETH_SCS_N", name: "ETH_SCS_N" }
        })
      ).rejects.toMatchObject({
        code: "unsupported_component_subtype",
        message: expect.stringContaining("easyeda_prepare_schematic_port")
      });

      await expect(
        prepareSchematicComponentMutation(api, {
          action: "move",
          component: "e56-netport-1",
          x: 200,
          y: 300
        })
      ).rejects.toMatchObject({
        code: "unsupported_component_subtype"
      });

      expect(modifySpy).not.toHaveBeenCalled();
    });
  });

  describe("setNoConnect", () => {
    const setup = (net?: string, wires: unknown[] = []) => {
      const marked = new Set<string>();
      const setNoConnect = vi.fn(async (o: any) => {
        if (o.noConnect) marked.add(o.pinId);
        else marked.delete(o.pinId);
        return { ok: true, value: { primitiveId: o.primitiveId, pinId: o.pinId, noConnect: o.noConnect } };
      });
      const api = () => ({
        dmt_SelectControl: { getCurrentDocumentInfo: async () => ({ uuid: "page-1", documentType: 1 }) },
        dmt_Schematic: {
          getCurrentSchematicInfo: async () => ({ name: "Main", parentProjectUuid: "proj-1" }),
          getCurrentSchematicPageInfo: async () => ({ name: "P1" })
        },
        sch_PrimitiveComponent: {
          getAll: async () => [{ primitiveId: "u1", designator: "U1", x: 0, y: 0 }],
          getAllPinsByPrimitiveId: async () => [
            { pinNumber: "3", pinName: "IO3", x: 0, y: 0, net, noConnected: marked.has("u1-a") },
            { pinNumber: "4", pinName: "IO4", x: 0, y: 10, noConnected: marked.has("u1-b") }
          ]
        },
        sch_SourcePrimitiveComponent: {
          get: async () => ({
            ok: true,
            value: {
              pins: [
                { pinId: "u1-a", pinNumber: "3", pinName: "IO3" },
                { pinId: "u1-b", pinNumber: "4", pinName: "IO4" }
              ]
            }
          })
        },
        sch_PrimitiveWire: { getAll: async () => wires },
        sch_SourcePin: { setNoConnect }
      });
      return { api, setNoConnect };
    };

    it("marks the pins and reads them back from the canvas", async () => {
      const { api, setNoConnect } = setup();
      const prepared = await prepareSchematicComponentMutation(api, {
        action: "setNoConnect",
        component: "U1",
        pins: ["3", "4"]
      });
      expect(setNoConnect).not.toHaveBeenCalled();
      const record = extensionMutations.get(String(prepared.mutationId))!;
      const result = await executeSchematicComponentMutation(record as any, api);
      expect(setNoConnect).toHaveBeenCalledWith({
        projectId: "proj-1",
        schematicName: "Main",
        pageName: "P1",
        primitiveId: "u1",
        pinId: "u1-a",
        noConnect: true
      });
      expect(result.readback).toMatchObject({ pins: ["3", "4"], noConnect: true, verified: true });
    });

    it("refuses pins that a wire touches", async () => {
      const { api } = setup(undefined, [{ line: [-20, 0, 20, 0], net: "SIG" }]);
      const prepare = (pins: string[]) =>
        prepareSchematicComponentMutation(api, { action: "setNoConnect", component: "U1", pins });
      await expect(prepare(["3"])).rejects.toThrow(/3 \(SIG\)/);
      await expect(prepare(["4"])).resolves.toMatchObject({ action: "setNoConnect" });
    });

    it("refuses pins that are on a net or do not exist", async () => {
      const { api } = setup("GND");
      const prepare = (pins: string[]) =>
        prepareSchematicComponentMutation(api, { action: "setNoConnect", component: "U1", pins });
      await expect(prepare(["3"])).rejects.toThrow(/on a net/);
      await expect(prepare(["99"])).rejects.toThrow(/0 pins with number "99"/);
    });
  });

  it("replaceDevice keeps the component and reports the pins that moved", async () => {
    let pins = [
      { pinId: "a", pinNumber: "1", pinName: "1", x: 0, y: 0 },
      { pinId: "b", pinNumber: "2", pinName: "2", x: 40, y: 0 }
    ];
    const replace = vi.fn(async (o: any) => {
      pins = [pins[0], { ...pins[1], x: 60 }];
      return { ok: true, value: { primitiveId: o.primitiveId, designator: "R1" } };
    });
    const api = () => ({
      dmt_SelectControl: { getCurrentDocumentInfo: async () => ({ uuid: "page-1", documentType: 1 }) },
      dmt_Schematic: {
        getCurrentSchematicInfo: async () => ({ name: "Main", parentProjectUuid: "proj-1" }),
        getCurrentSchematicPageInfo: async () => ({ name: "P1" })
      },
      lib_Device: { getByLcscIds: async () => [{ name: "NEW", libraryUuid: "lib-1" }] },
      sch_PrimitiveComponent: { getAll: async () => [{ primitiveId: "r1", designator: "R1", x: 0, y: 0 }] },
      sch_SourcePrimitiveComponent: {
        get: async () => ({ ok: true, value: { properties: { Footprint: "fp" }, pins } }),
        replace
      }
    });
    const prepared = await prepareSchematicComponentMutation(api, {
      action: "replaceDevice",
      component: "R1",
      device: "C25744"
    });
    const record = extensionMutations.get(String(prepared.mutationId));
    const result = await executeSchematicComponentMutation(record as any, api);
    expect(replace).toHaveBeenCalledWith({
      projectId: "proj-1",
      schematicName: "Main",
      pageName: "P1",
      primitiveId: "r1",
      name: "NEW",
      libraryUuid: "lib-1"
    });
    expect(result.readback).toMatchObject({ designator: "R1", changedPins: ["2"] });
  });

  it("replaceDevice trusts the uuid over a name given with it", async () => {
    const api = () => ({
      dmt_SelectControl: { getCurrentDocumentInfo: async () => ({ uuid: "page-1", documentType: 1 }) },
      dmt_Schematic: {
        getCurrentSchematicInfo: async () => ({ name: "Main", parentProjectUuid: "proj-1" }),
        getCurrentSchematicPageInfo: async () => ({ name: "P1" })
      },
      lib_Device: { get: async () => ({ name: "RIGHT", libraryUuid: "lib-1" }) },
      sch_PrimitiveComponent: { getAll: async () => [{ primitiveId: "r1", designator: "R1", x: 0, y: 0 }] },
      sch_SourcePrimitiveComponent: { get: async () => ({ ok: true, value: { pins: [] } }), replace: vi.fn() }
    });
    const prepared: any = await prepareSchematicComponentMutation(api, {
      action: "replaceDevice",
      component: "R1",
      device: { uuid: "d1", libraryUuid: "lib-1", name: "WRONG" }
    });
    expect(prepared.preview.requestedAfter.device).toEqual({ name: "RIGHT", libraryUuid: "lib-1" });
  });
});
