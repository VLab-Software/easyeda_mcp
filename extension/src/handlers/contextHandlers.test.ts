import { describe, expect, it, vi } from "vitest";
import { createContextHandlers } from "./contextHandlers.js";

function handlersFor(documentType: number, controls: Record<string, unknown>) {
  const eda = {
    dmt_SelectControl: { getCurrentDocumentInfo: vi.fn(async () => ({ uuid: "doc-1", documentType })) },
    ...controls
  };
  return createContextHandlers(
    () => eda as any,
    async () => ({})
  );
}

describe("getSelection", () => {
  it("reads the PCB selection from the PCB editor", async () => {
    const component = {
      getState_PrimitiveId: () => "c1",
      getState_PrimitiveType: () => "Component",
      getState_Designator: () => "R1",
      getState_Layer: () => 1
    };
    const handlers = handlersFor(3, {
      pcb_SelectControl: { getAllSelectedPrimitives: async () => [component] },
      sch_SelectControl: { getAllSelectedPrimitives: async () => [] }
    });
    expect(await handlers.getSelection({})).toMatchObject({
      count: 1,
      selection: [{ id: "c1", type: "Component", name: "R1", layer: 1 }]
    });
  });

  it("reads the schematic selection from the schematic editor", async () => {
    const handlers = handlersFor(1, {
      pcb_SelectControl: { getAllSelectedPrimitives: async () => [] },
      sch_SelectControl: { getAllSelectedPrimitives: async () => [{ primitiveId: "w1", primitiveType: "Wire" }] }
    });
    expect(await handlers.getSelection({})).toMatchObject({ count: 1, selection: [{ id: "w1", type: "Wire" }] });
  });
});
