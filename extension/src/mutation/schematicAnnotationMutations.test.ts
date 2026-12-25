import { expect, it, vi } from "vitest";
import {
  executeSchematicAnnotationMutation,
  prepareSchematicAnnotationMutation
} from "./schematicAnnotationMutations.js";
import { extensionMutations } from "./mutationManager.js";

it("sends the line color, fill color and line width of a rectangle in the order the API expects", async () => {
  const create = vi.fn(async (..._args: unknown[]) => ({ primitiveId: "r1" }));
  const api = () => ({
    dmt_SelectControl: { getCurrentDocumentInfo: async () => ({ uuid: "p1", documentType: 1 }) },
    sch_PrimitiveRectangle: { create, getAll: async () => [] }
  });
  const prepared = await prepareSchematicAnnotationMutation(api as any, {
    action: "createRectangle",
    x: 10,
    y: 20,
    width: 100,
    height: 50,
    color: "#FF0000",
    fillColor: "#FFFF00",
    lineWidth: 2
  });
  await executeSchematicAnnotationMutation(
    api as any,
    extensionMutations.get(String(prepared.mutationId)).operation as any
  );
  expect(create.mock.calls[0].slice(0, 9)).toEqual([10, 20, 100, 50, undefined, undefined, "#FF0000", "#FFFF00", 2]);
});
