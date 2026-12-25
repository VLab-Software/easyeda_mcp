import { describe, expect, it } from "vitest";
import { classifyApiMethod } from "./policy.js";
import { apiCatalog } from "./catalog.js";

describe("classifyApiMethod", () => {
  it.each([
    ["pcb_Primitive.findPrimitives", "read"],
    ["pcb_PrimitiveVia.get", "read"],
    ["pcb_Drc.checkDetailed", "read"],
    ["pcb_Document.getAutoJobStatus", "read"],
    ["sys_Unit.milToMm", "read"],
    ["pcb_Document.fanout", "write"],
    ["pcb_Document.startAutoRouting", "write"],
    ["pcb_PrimitiveVia.delete", "write"],
    ["sys_FileManager.setDocumentSource", "write"],
    ["pcb_ManufactureData.placePcbOrder", "blocked"],
    ["pcb_ManufactureData.getPcbOrderUrl", "blocked"],
    ["dmt_Project.deleteProject", "blocked"],
    ["sys_FileSystem.deleteFileInFileSystem", "blocked"],
    ["sys_Environment.getUserInfo", "blocked"],
    ["pcb_Event.addMouseEventListener", "blocked"],
    ["pcb_PrimitiveComponent.placeComponentWithMouse", "blocked"],
    ["pcb_Document.beginCommandGroup", "blocked"],
    ["constructor", "blocked"],
    ["pcb_Document.constructor.constructor", "blocked"]
  ])("%s is %s", (method, access) => {
    expect(classifyApiMethod(method).access).toBe(access);
  });

  it("never treats a method with a mutating name as a read", () => {
    const mutating =
      /\.(create|modify|delete|remove|add|set|import|overwrite|save|clear|place|update|undo|redo|start|cancel)/;
    const wrong = apiCatalog()
      .methods.filter((entry) => mutating.test(entry.method) && classifyApiMethod(entry.method).access === "read")
      .map((entry) => entry.method);
    // Polygon and unit helpers are pure functions.
    expect(wrong.filter((method) => !method.startsWith("pcb_MathPolygon."))).toEqual([]);
  });
});
