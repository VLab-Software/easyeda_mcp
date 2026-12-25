import { describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { createDisconnectedStatus } from "../../protocol/messages.js";
import { createMcpServer } from "../server.js";

async function connect(connected: boolean) {
  const call = vi.fn(async (method: string, params?: any) =>
    method === "checkApiMethods"
      ? { available: Object.fromEntries(params.methods.map((name: string) => [name, name.startsWith("pcb_")])) }
      : { method }
  );
  const server = createMcpServer({
    endpoint: "ws://test",
    getStatus: () => ({ ...createDisconnectedStatus(), connected }),
    call
  } as any);
  const client = new Client({ name: "test", version: "0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(b), client.connect(a)]);
  const run = async (name: string, args: Record<string, unknown>) =>
    (await client.callTool({ name, arguments: args })) as any;
  return { client, call, run };
}

describe("EasyEDA API tools", () => {
  it("returns the signature, types and installed state of an exact method", async () => {
    const { run } = await connect(true);
    const { structuredContent } = await run("easyeda_search_api", { query: "pcb_Document.fanout" });
    expect(structuredContent.methods).toHaveLength(1);
    expect(structuredContent.methods[0]).toMatchObject({ access: "write", availableInEditor: true, since: "4.1.93" });
    expect(structuredContent.types.IPCB_FanoutOptions).toContain("componentIds");
  });

  it("finds methods by keyword while the editor is closed", async () => {
    const { run, call } = await connect(false);
    const { structuredContent } = await run("easyeda_search_api", { query: "pad pair group" });
    expect(structuredContent.methods[0].method).toMatch(/PadPairGroup/);
    expect(structuredContent.methods[0]).not.toHaveProperty("availableInEditor");
    expect(call).not.toHaveBeenCalled();
  });

  it("explains blocked methods and never forwards them or unconfirmed writes", async () => {
    const { run, call } = await connect(false);
    const order = "pcb_ManufactureData.placePcbOrder";
    expect((await run("easyeda_search_api", { query: order })).structuredContent.blocked).toMatch(/order/i);
    expect((await run("easyeda_call_api", { method: order })).isError).toBe(true);
    expect((await run("easyeda_call_api", { method: "pcb_PrimitiveVia.delete" })).isError).toBe(true);
    expect((await run("easyeda_prepare_api_calls", { calls: [{ method: order }] })).isError).toBe(true);
    const unknown = "pcb_Document.getAndDeleteEverything";
    expect((await run("easyeda_call_api", { method: unknown })).isError).toBe(true);
    expect((await run("easyeda_prepare_api_calls", { calls: [{ method: unknown }] })).isError).toBe(true);
    expect(call).not.toHaveBeenCalled();
    await run("easyeda_call_api", { method: "pcb_PrimitiveVia.getAll" });
    expect(call).toHaveBeenCalledWith("callApi", expect.objectContaining({ args: [] }), 30_000);
  });

  it("keeps the tool list within its size budget", async () => {
    const { client } = await connect(false);
    const size = JSON.stringify((await client.listTools()).tools).length;
    console.info(`tool list: ${size} characters`);
    expect(size).toBeLessThan(140_000);
  });
});
