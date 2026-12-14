import { describe, expect, it } from "vitest";
import { ContinuityState, MANUAL_JOB_TTL_MS } from "./state";

describe("ContinuityState manualJobs lifecycle & TTL", () => {
  it("transitions from idle -> running -> done and expires after TTL", () => {
    let now = 1_000;
    const state = new ContinuityState(() => now);

    expect(state.getManualJob("agent-1")).toEqual({ phase: "idle", result: null });

    state.startManualJob("agent-1");
    expect(state.getManualJob("agent-1")).toEqual({ phase: "running", result: null });

    now += 25_000;
    const finalResult = {
      status: "created" as const,
      newAgentId: "agent-2",
      message: "Continued in new chat.",
    };
    state.finishManualJob("agent-1", finalResult);
    expect(state.getManualJob("agent-1")).toEqual({
      phase: "done",
      result: finalResult,
    });

    // Just before TTL expiry, result is still readable.
    now += MANUAL_JOB_TTL_MS - 1;
    expect(state.getManualJob("agent-1")).toEqual({
      phase: "done",
      result: finalResult,
    });

    // At TTL boundary, job record expires back to idle.
    now += 1;
    expect(state.getManualJob("agent-1")).toEqual({ phase: "idle", result: null });
  });

  it("prunes stale entries from other agents and allows restarting a completed agent", () => {
    let now = 5_000;
    const state = new ContinuityState(() => now);

    state.startManualJob("stale-agent");
    now += MANUAL_JOB_TTL_MS + 100;

    // Starting another job prunes the expired one.
    state.startManualJob("fresh-agent");
    expect(state.getManualJob("stale-agent")).toEqual({ phase: "idle", result: null });
    expect(state.getManualJob("fresh-agent")).toEqual({ phase: "running", result: null });

    state.finishManualJob("fresh-agent", {
      status: "failed",
      newAgentId: null,
      message: "provider unavailable",
    });
    expect(state.getManualJob("fresh-agent").phase).toBe("done");

    // Re-running on the same agent resets phase back to running.
    state.startManualJob("fresh-agent");
    expect(state.getManualJob("fresh-agent")).toEqual({ phase: "running", result: null });
  });
});

describe("ContinuityState autoCompacts backoff tracking", () => {
  it("records, retrieves, clears individual, and clears all auto-compact attempts", () => {
    let now = 10_000;
    const state = new ContinuityState(() => now);

    expect(state.nowMs()).toBe(10_000);
    expect(state.getAutoCompact("agent-1")).toBeNull();

    state.recordAutoCompact("agent-1", 6);
    now = 25_000;
    state.recordAutoCompact("agent-2", 9);

    expect(state.getAutoCompact("agent-1")).toEqual({ at: 10_000, userTurns: 6 });
    expect(state.getAutoCompact("agent-2")).toEqual({ at: 25_000, userTurns: 9 });

    state.clearAutoCompact("agent-1");
    expect(state.getAutoCompact("agent-1")).toBeNull();
    expect(state.getAutoCompact("agent-2")).toEqual({ at: 25_000, userTurns: 9 });

    state.clearAutoCompacts();
    expect(state.getAutoCompact("agent-2")).toBeNull();
  });
});
