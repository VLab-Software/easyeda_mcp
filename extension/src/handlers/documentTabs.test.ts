import { describe, expect, it } from "vitest";
import { collectTabsFromTree } from "./documentHandlers.js";

describe("collectTabsFromTree", () => {
  it("takes the document id from the tab id, as the editor gives no separate field", () => {
    const tabs = collectTabsFromTree({
      id: "main",
      tabs: [{ tabId: "tab_page1", title: "Start Page" }],
      children: [{ id: "right", tabs: [{ tabId: "doc-1@project-1", title: "PCB1" }] }]
    });
    expect(tabs.map((tab) => [tab.documentUuid, tab.splitScreenId])).toEqual([
      ["", "main"],
      ["doc-1", "right"]
    ]);
  });
});
