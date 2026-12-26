import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createActionHandlers } from "../handlers/actionHandlers.js";
import { DrcRules } from "../drcRules.js";
import { extensionMutations } from "./mutationManager.js";
import { preparePcbRoutingMutation } from "./pcbRoutingMutations.js";

function editor() {
  const job = { state: "running", progress: 40 } as Record<string, any>;
  const lines: object[] = [];
  let documentId = "pcb-1";
  const eda: Record<string, any> = {
    dmt_SelectControl: { getCurrentDocumentInfo: async () => ({ uuid: documentId, documentType: 3 }) },
    pcb_Document: {
      startAutoRouting: vi.fn(async (_props: unknown) => ({ jobId: "job-1" })),
      getAutoJobStatus: vi.fn(async () => (job.state ? { jobId: "job-1", ...job } : undefined)),
      getAutoJobLog: vi.fn(async () => ({ logs: [{ level: "error", message: "no space" }] })),
      cancelAutoJob: vi.fn(async () => {
        job.state = "canceled";
        return true;
      }),
      autoRouting: vi.fn()
    },
    sys_LoadingAndProgressBar: { destroyProgressBar: vi.fn() },
    pcb_PrimitiveLine: { getAll: async () => lines },
    pcb_Net: { getAllNetsName: async () => ["A"] }
  };
  const actions = createActionHandlers(() => eda, new DrcRules(() => eda));
  return {
    eda,
    job,
    lines,
    open: (id: string) => (documentId = id),
    actions,
    start: async (options = {}) => {
      const prepared = (await preparePcbRoutingMutation(() => eda, { action: "autoroute", ...options })) as any;
      const started = (await actions.confirmedAction({
        action: "mutation",
        confirmation: prepared.confirmation,
        params: { mutationId: prepared.mutationId }
      })) as Record<string, any>;
      return { prepared, started, result: () => extensionMutations.get(prepared.mutationId) };
    }
  };
}

describe("autorouting in the background", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("answers at once, shows the progress far past the usual deadline and reports what was drawn", async () => {
    const { eda, job, lines, start } = editor();
    const { started, result, prepared } = await start({ nets: ["A"], optimization: "speed" });
    expect(prepared.preview.impact).toContain("background");
    expect(started.status).toBe("running");
    expect(eda.pcb_Document.startAutoRouting).toHaveBeenCalledWith({ RoutingNets: ["A"], optimization: 0 });
    expect(eda.pcb_Document.autoRouting).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(result()).toMatchObject({
      status: "running",
      progress: { completed: 40, total: 100, jobId: "job-1" },
      execution: { lockHeld: true, cancelable: true }
    });
    expect(() => extensionMutations.assertIdle()).toThrow(/still pending/);
    lines.push({}, {});
    job.state = "completed";
    await vi.advanceTimersByTimeAsync(1_500);
    expect(result()).toMatchObject({
      status: "applied",
      after: { nativeResult: { before: { tracks: 0, vias: 0 }, after: { tracks: 2, vias: 0 } } },
      execution: { lockHeld: false, cancelable: false }
    });
  });

  it("cancels the job, also with another document open", async () => {
    const { actions, open, start, eda } = editor();
    const { result, prepared } = await start();
    open("pcb-2");
    await actions.cancelMutation({ mutationId: prepared.mutationId });
    expect(eda.pcb_Document.cancelAutoJob).toHaveBeenCalledWith("job-1");
    open("pcb-1");
    await vi.advanceTimersByTimeAsync(1_500);
    expect(result()).toMatchObject({ status: "canceled", execution: { lockHeld: false } });
    await expect(actions.cancelMutation({ mutationId: prepared.mutationId })).rejects.toMatchObject({
      code: "not_cancelable"
    });
  });

  it("gives the reason of a failed job", async () => {
    const { job, start } = editor();
    const { result } = await start();
    Object.assign(job, { state: "failed", error: { message: "engine stopped" } });
    await vi.advanceTimersByTimeAsync(1_500);
    expect(result()).toMatchObject({ status: "failed", error: expect.stringMatching(/engine stopped; no space/) });
  });

  it.each(["completed", "failed", ""])("closes the bar that the editor leaves behind (state '%s')", async (state) => {
    const { eda, job, start } = editor();
    const { result } = await start();
    job.state = state;
    await vi.advanceTimersByTimeAsync(12_000);
    expect(result().execution?.lockHeld).toBe(false);
    expect(eda.sys_LoadingAndProgressBar.destroyProgressBar).toHaveBeenCalledTimes(1);
  });

  it("holds the board while another document is open, because the job goes on", async () => {
    const { job, open, start } = editor();
    const { result } = await start();
    open("pcb-2");
    job.state = "";
    await vi.advanceTimersByTimeAsync(60_000);
    expect(result()).toMatchObject({
      status: "running",
      progress: { state: "waiting_for_pcb" },
      execution: { lockHeld: true }
    });
    open("pcb-1");
    job.state = "completed";
    await vi.advanceTimersByTimeAsync(1_500);
    expect(result().status).toBe("applied");
  });

  it("does not claim a result it cannot read", async () => {
    const second = editor();
    const lost = await second.start();
    second.job.state = "";
    await vi.advanceTimersByTimeAsync(15_000);
    expect(lost.result()).toMatchObject({ status: "unknown", error: expect.stringContaining("job-1") });
  });

  it("reports a refused start at once and releases the board", async () => {
    const { eda, start } = editor();
    eda.pcb_Document.startAutoRouting = async () => Promise.reject(new Error("engine refused"));
    await expect(start()).rejects.toThrow(/engine refused.*outline/);
    expect(() => extensionMutations.assertIdle()).not.toThrow();
    await expect(start({ optimization: "ultra_fast", nets: ["A"] })).rejects.toThrow(/every net/);
  });
});
