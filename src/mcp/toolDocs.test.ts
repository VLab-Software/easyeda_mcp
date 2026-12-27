import fs from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { createDisconnectedStatus } from "../protocol/messages.js";
import { createMcpServer } from "./server.js";

const read = (name: string) => fs.readFileSync(new URL(`../../${name}`, import.meta.url), "utf8");
const client = new Client({ name: "docs-check", version: "0.0.0" });
let tools: Awaited<ReturnType<Client["listTools"]>>["tools"] = [];

beforeAll(async () => {
  const server = createMcpServer({
    endpoint: "ws://docs:1",
    getStatus: () => createDisconnectedStatus(),
    call: async () => ({})
  });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  tools = (await client.listTools()).tools;
});
afterAll(() => client.close());

describe("tool documentation", () => {
  const page = read("docs/tools.md");
  const sections = new Map(
    page
      .split(/^(?=#{2,3} )/m)
      .map((text) => [/^### `(easyeda_\w+)`/.exec(text)?.[1], text] as const)
      .filter(([name]) => name)
  );

  it("has the real number of tools in every place that states it", () => {
    expect(page).toContain(`exposes **${tools.length} tools**`);
    expect(read("README.md")).toContain(`## Available Tools (${tools.length})`);
    const catalog = [...page.matchAll(/^- \*\*\[.*\((\d+) tools?\)\n {2}- (.*)$/gm)];
    for (const [, count, names] of catalog) expect(names.split(" · ")).toHaveLength(Number(count));
    expect(catalog.reduce((sum, [, count]) => sum + Number(count), 0)).toBe(tools.length);
    const readmeRows = [...read("README.md").matchAll(/^\| \*\*.*?\*\* \| (\d+) \|/gm)];
    expect(readmeRows.reduce((sum, [, count]) => sum + Number(count), 0)).toBe(tools.length);
  });

  it("has a section for every tool and no section for a tool that does not exist", () => {
    expect([...sections.keys()].sort()).toEqual(tools.map((tool) => tool.name).sort());
  });

  it("names every parameter of a tool and none that the tool does not have", () => {
    const problems: string[] = [];
    for (const tool of tools) {
      const text = sections.get(tool.name) ?? "";
      const real = Object.keys(tool.inputSchema.properties ?? {});
      // Both are explained once for all tools at the top of the page.
      for (const name of real) {
        if (name !== "timeoutMs" && name !== "target" && !text.includes(`\`${name}\``)) {
          problems.push(`${tool.name}: ${name} is not documented`);
        }
      }
      const list = /\*\*Parameters:\*\*\n((?:[ -].*\n)+)/.exec(text)?.[1] ?? "";
      for (const line of list.split("\n").filter((entry) => entry.startsWith("- **`"))) {
        for (const [, name] of line.split(/\(|:/)[0].matchAll(/`(\w+)`/g)) {
          if (!real.includes(name)) problems.push(`${tool.name}: ${name} does not exist`);
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it("states the real safety hints", () => {
    const problems: string[] = [];
    for (const tool of tools) {
      const scope = /\*\*Scope:\*\*.*/.exec(sections.get(tool.name) ?? "")?.[0] ?? "";
      for (const hint of ["readOnlyHint", "destructiveHint", "idempotentHint"] as const) {
        const stated = new RegExp(`${hint}: (true|false)`).exec(scope)?.[1];
        if (stated && stated !== String(tool.annotations?.[hint])) problems.push(`${tool.name}: ${hint}`);
      }
    }
    expect(problems).toEqual([]);
  });
});
