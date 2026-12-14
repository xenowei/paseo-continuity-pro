import type { PluginTurnOutcome } from "@getpaseo/plugin/server";
import type { AgentTimelineItem } from "@getpaseo/protocol/agent-types";
import { describe, expect, it, vi } from "vitest";
import {
  COMPACT_COMMAND,
} from "../shared/compact";
import {
  COMPACTION_KIND,
  COMPACTION_VERSION,
  type CompactionCard,
  type SessionHealth,
} from "../shared/contracts";
import { DEFAULT_SETTINGS, type ContinuitySettings } from "../shared/settings";
import {
  AUTO_COMPACT_MIN_NEW_TURNS,
  AUTO_COMPACT_RETRY_COOLDOWN_MS,
  finalizeCompactionTurn,
  maybeAutoCompact,
  mergeCompactionCardIntoTimeline,
  observeTypedCompactTurnBefore,
  runManualCompact,
} from "./auto-compact";
import type { PaseoApi } from "./paseo-api";
import { ContinuityState } from "./state";

const user = (text: string): AgentTimelineItem => ({ type: "user_message", text });
const assistant = (text: string): AgentTimelineItem => ({ type: "assistant_message", text });

function makeTimeline(turns: number): AgentTimelineItem[] {
  const items: AgentTimelineItem[] = [];
  for (let i = 1; i <= turns; i += 1) {
    items.push(user(`turn ${i}`), assistant(`reply ${i}`));
  }
  return items;
}

function makeHealth(overrides: Partial<SessionHealth> = {}): SessionHealth {
  return {
    lastTurnEndedAt: 1_000,
    turnCount: 5,
    timelineChars: 10_000,
    contextTokens: 260_000,
    contextMaxTokens: 1_000_000,
    ...overrides,
  };
}

function makeSettings(overrides: Partial<ContinuitySettings> = {}): ContinuitySettings {
  return {
    ...DEFAULT_SETTINGS,
    autoCompact: true,
    autoCompactTokens: 250_000,
    ...overrides,
  };
}

function createMockPaseo(options: {
  agent?: {
    status?: string | null;
    archivedAt?: string | null;
    activeTurn?: unknown;
    lastUsage?: unknown;
  } | null;
  queueItems?: unknown[];
  tailEntries?: Array<{ item: AgentTimelineItem }>;
  sendImpl?: (text: string) => Promise<void>;
  appendImpl?: (item: unknown) => Promise<{ seq: number; epoch: string }>;
} = {}) {
  const send = vi.fn(options.sendImpl ?? (async () => {}));
  const append = vi.fn(options.appendImpl ?? (async () => ({ seq: 1, epoch: "e1" })));
  const refetch = vi.fn(async () => ({ entries: options.tailEntries ?? [] }));
  const refresh = vi.fn(async () =>
    options.agent === null
      ? null
      : {
          agent: {
            id: "agent-1",
            provider: "antigravity",
            status: "idle",
            archivedAt: null,
            activeTurn: null,
            lastUsage: undefined,
            ...options.agent,
          },
        },
  );
  const queueList = vi.fn(async () => ({
    held: false,
    items: options.queueItems ?? [],
  }));
  const paseo = {
    agents: {
      ref: () => ({
        refresh,
        send,
        queue: { list: queueList },
        timeline: { append, refetch },
      }),
    },
  } as unknown as PaseoApi;

  return { paseo, refresh, send, queueList, append, refetch };
}

const COMPLETED: PluginTurnOutcome = { kind: "completed" };

describe("maybeAutoCompact", () => {
  it("skips without refreshing or sending when autoCompact is disabled by default", async () => {
    expect(DEFAULT_SETTINGS.autoCompact).toBe(false);
    expect(DEFAULT_SETTINGS.autoCompactTokens).toBe(250_000);

    const { paseo, refresh, send } = createMockPaseo();
    const state = new ContinuityState(() => 1_000);
    const result = await maybeAutoCompact(paseo, DEFAULT_SETTINGS, state, {
      agent: { id: "agent-1", provider: "antigravity" },
      outcome: COMPLETED,
      timeline: makeTimeline(3),
      health: makeHealth({ contextTokens: 400_000 }),
      classification: null,
    });

    expect(result).toEqual({ status: "skipped", reason: "disabled" });
    expect(refresh).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it("sends /compact when autoCompact is enabled, idle, queue empty, and contextTokens >= threshold", async () => {
    const { paseo, refresh, send, queueList } = createMockPaseo();
    const state = new ContinuityState(() => 50_000);
    const result = await maybeAutoCompact(paseo, makeSettings({ autoCompactTokens: 250_000 }), state, {
      agent: { id: "agent-1", provider: "antigravity" },
      outcome: COMPLETED,
      timeline: makeTimeline(4),
      health: makeHealth({ contextTokens: 250_000 }),
      classification: null,
    });

    expect(result).toEqual({ status: "sent", tokens: 250_000, threshold: 250_000 });
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(queueList).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(COMPACT_COMMAND);
    expect(state.getAutoCompact("agent-1")).toEqual({ at: 50_000, userTurns: 4 });
    expect(state.isInFlight("agent-1")).toBe(false);
  });

  it("falls back to timelineChars token estimate when exact contextTokens is unavailable", async () => {
    const { paseo, send } = createMockPaseo();
    const state = new ContinuityState(() => 10_000);
    // 250_000 * 3.5 = 875_000 chars
    const result = await maybeAutoCompact(paseo, makeSettings({ autoCompactTokens: 250_000 }), state, {
      agent: { id: "agent-1", provider: "codex" },
      outcome: COMPLETED,
      timeline: makeTimeline(2),
      health: {
        lastTurnEndedAt: 9_000,
        turnCount: 2,
        timelineChars: 875_000,
      },
      classification: null,
    });

    expect(result).toEqual({ status: "sent", tokens: 250_000, threshold: 250_000 });
    expect(send).toHaveBeenCalledWith("/compact");
  });

  it("skips when below threshold and clears prior backoff so rising back triggers immediately", async () => {
    let now = 10_000;
    const state = new ContinuityState(() => now);
    state.recordAutoCompact("agent-1", 5);

    const { paseo, send } = createMockPaseo();
    const below = await maybeAutoCompact(paseo, makeSettings({ autoCompactTokens: 250_000 }), state, {
      agent: { id: "agent-1", provider: "antigravity" },
      outcome: COMPLETED,
      timeline: makeTimeline(5),
      health: makeHealth({ contextTokens: 120_000 }),
      classification: null,
    });
    expect(below).toEqual({ status: "skipped", reason: "below_threshold" });
    expect(state.getAutoCompact("agent-1")).toBeNull();
    expect(send).not.toHaveBeenCalled();

    now += 1_000;
    const risen = await maybeAutoCompact(paseo, makeSettings({ autoCompactTokens: 250_000 }), state, {
      agent: { id: "agent-1", provider: "antigravity" },
      outcome: COMPLETED,
      timeline: makeTimeline(6),
      health: makeHealth({ contextTokens: 260_000 }),
      classification: null,
    });
    expect(risen).toEqual({ status: "sent", tokens: 260_000, threshold: 250_000 });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("skips on failed/canceled outcomes or non-null failure classification", async () => {
    const { paseo, send } = createMockPaseo();
    const state = new ContinuityState(() => 10_000);
    const settings = makeSettings();

    const failedRes = await maybeAutoCompact(paseo, settings, state, {
      agent: { id: "agent-1", provider: "antigravity" },
      outcome: { kind: "failed", error: { message: "boom" } },
      timeline: makeTimeline(3),
      health: makeHealth(),
      classification: null,
    });
    expect(failedRes).toEqual({ status: "skipped", reason: "non_completed_outcome" });

    const canceledRes = await maybeAutoCompact(paseo, settings, state, {
      agent: { id: "agent-1", provider: "antigravity" },
      outcome: { kind: "canceled", reason: "user" },
      timeline: makeTimeline(3),
      health: makeHealth(),
      classification: null,
    });
    expect(canceledRes).toEqual({ status: "skipped", reason: "non_completed_outcome" });

    const classifiedRes = await maybeAutoCompact(paseo, settings, state, {
      agent: { id: "agent-1", provider: "antigravity" },
      outcome: COMPLETED,
      timeline: makeTimeline(3),
      health: makeHealth(),
      classification: { class: "quota", evidence: "Individual quota reached" },
    });
    expect(classifiedRes).toEqual({ status: "skipped", reason: "failure_classified" });
    expect(send).not.toHaveBeenCalled();
  });

  it("skips when latest turn is /compact, contains compaction, or contains error", async () => {
    const { paseo, send } = createMockPaseo();
    const state = new ContinuityState(() => 10_000);
    const settings = makeSettings();

    const compactTurn = await maybeAutoCompact(paseo, settings, state, {
      agent: { id: "agent-1", provider: "antigravity" },
      outcome: COMPLETED,
      timeline: [...makeTimeline(2), user("/compact keep decisions"), assistant("Compacted.")],
      health: makeHealth(),
      classification: null,
    });
    expect(compactTurn).toEqual({ status: "skipped", reason: "already_compact_turn" });

    const compactedTurn = await maybeAutoCompact(paseo, settings, state, {
      agent: { id: "agent-1", provider: "antigravity" },
      outcome: COMPLETED,
      timeline: [
        ...makeTimeline(2),
        { type: "compaction", status: "completed", trigger: "auto", preTokens: 260_000 },
        assistant("Resumed."),
      ],
      health: makeHealth(),
      classification: null,
    });
    expect(compactedTurn).toEqual({ status: "skipped", reason: "already_compacted_turn" });

    const errorTurn = await maybeAutoCompact(paseo, settings, state, {
      agent: { id: "agent-1", provider: "antigravity" },
      outcome: COMPLETED,
      timeline: [...makeTimeline(2), { type: "error", message: "tool failed" }],
      health: makeHealth(),
      classification: null,
    });
    expect(errorTurn).toEqual({ status: "skipped", reason: "turn_had_error" });
    expect(send).not.toHaveBeenCalled();
  });

  it("enforces both cooldown duration and minimum new turns before retrying if tokens stay high", async () => {
    let now = 100_000;
    const state = new ContinuityState(() => now);
    const { paseo, send } = createMockPaseo();
    const settings = makeSettings();

    const first = await maybeAutoCompact(paseo, settings, state, {
      agent: { id: "agent-1", provider: "antigravity" },
      outcome: COMPLETED,
      timeline: makeTimeline(5),
      health: makeHealth({ contextTokens: 270_000 }),
      classification: null,
    });
    expect(first.status).toBe("sent");

    // Time passed, but not enough new user turns yet (5 + 1 + 2 = 8 required; only 7 turns).
    now += AUTO_COMPACT_RETRY_COOLDOWN_MS + 1_000;
    const tooFewTurns = await maybeAutoCompact(paseo, settings, state, {
      agent: { id: "agent-1", provider: "antigravity" },
      outcome: COMPLETED,
      timeline: makeTimeline(5 + 1 + AUTO_COMPACT_MIN_NEW_TURNS - 1),
      health: makeHealth({ contextTokens: 280_000 }),
      classification: null,
    });
    expect(tooFewTurns).toEqual({ status: "skipped", reason: "cooldown" });

    // Enough new turns, but reset clock to before cooldown elapsed -> still blocked.
    now = 100_000 + AUTO_COMPACT_RETRY_COOLDOWN_MS - 1;
    const tooSoon = await maybeAutoCompact(paseo, settings, state, {
      agent: { id: "agent-1", provider: "antigravity" },
      outcome: COMPLETED,
      timeline: makeTimeline(5 + 1 + AUTO_COMPACT_MIN_NEW_TURNS),
      health: makeHealth({ contextTokens: 280_000 }),
      classification: null,
    });
    expect(tooSoon).toEqual({ status: "skipped", reason: "cooldown" });

    // Both cooldown and minimum new turns satisfied -> allowed to retry.
    now = 100_000 + AUTO_COMPACT_RETRY_COOLDOWN_MS;
    const retry = await maybeAutoCompact(paseo, settings, state, {
      agent: { id: "agent-1", provider: "antigravity" },
      outcome: COMPLETED,
      timeline: makeTimeline(5 + 1 + AUTO_COMPACT_MIN_NEW_TURNS),
      health: makeHealth({ contextTokens: 280_000 }),
      classification: null,
    });
    expect(retry).toEqual({ status: "sent", tokens: 280_000, threshold: 250_000 });
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("skips when live agent is busy, archived, missing, queued, or usage dropped below threshold", async () => {
    const settings = makeSettings();

    for (const status of ["running", "initializing", "closed"]) {
      const { paseo, send } = createMockPaseo({ agent: { status } });
      const state = new ContinuityState(() => 10_000);
      const res = await maybeAutoCompact(paseo, settings, state, {
        agent: { id: "agent-1", provider: "antigravity" },
        outcome: COMPLETED,
        timeline: makeTimeline(3),
        health: makeHealth(),
        classification: null,
      });
      expect(res).toEqual({ status: "skipped", reason: "busy" });
      expect(send).not.toHaveBeenCalled();
    }

    {
      const { paseo, send } = createMockPaseo({ agent: { activeTurn: { turnId: "t2" } } });
      const res = await maybeAutoCompact(paseo, settings, new ContinuityState(() => 10_000), {
        agent: { id: "agent-1", provider: "antigravity" },
        outcome: COMPLETED,
        timeline: makeTimeline(3),
        health: makeHealth(),
        classification: null,
      });
      expect(res).toEqual({ status: "skipped", reason: "busy" });
      expect(send).not.toHaveBeenCalled();
    }

    {
      const { paseo, send } = createMockPaseo({ agent: { archivedAt: "2026-12-13T00:00:00Z" } });
      const res = await maybeAutoCompact(paseo, settings, new ContinuityState(() => 10_000), {
        agent: { id: "agent-1", provider: "antigravity" },
        outcome: COMPLETED,
        timeline: makeTimeline(3),
        health: makeHealth(),
        classification: null,
      });
      expect(res).toEqual({ status: "skipped", reason: "archived" });
      expect(send).not.toHaveBeenCalled();
    }

    {
      const { paseo, send } = createMockPaseo({ agent: null });
      const res = await maybeAutoCompact(paseo, settings, new ContinuityState(() => 10_000), {
        agent: { id: "agent-1", provider: "antigravity" },
        outcome: COMPLETED,
        timeline: makeTimeline(3),
        health: makeHealth(),
        classification: null,
      });
      expect(res).toEqual({ status: "skipped", reason: "not_found" });
      expect(send).not.toHaveBeenCalled();
    }

    {
      const { paseo, send } = createMockPaseo({ queueItems: [{ messageId: "m1" }] });
      const res = await maybeAutoCompact(paseo, settings, new ContinuityState(() => 10_000), {
        agent: { id: "agent-1", provider: "antigravity" },
        outcome: COMPLETED,
        timeline: makeTimeline(3),
        health: makeHealth(),
        classification: null,
      });
      expect(res).toEqual({ status: "skipped", reason: "queued_messages" });
      expect(send).not.toHaveBeenCalled();
    }

    {
      let now = 10_000;
      const state = new ContinuityState(() => now);
      state.recordAutoCompact("agent-1", 1);
      now += AUTO_COMPACT_RETRY_COOLDOWN_MS;
      const { paseo, send } = createMockPaseo({
        agent: { lastUsage: { contextWindowUsedTokens: 150_000 } },
      });
      const res = await maybeAutoCompact(paseo, settings, state, {
        agent: { id: "agent-1", provider: "antigravity" },
        outcome: COMPLETED,
        timeline: makeTimeline(4),
        health: makeHealth({ contextTokens: 260_000 }),
        classification: null,
      });
      expect(res).toEqual({ status: "skipped", reason: "below_threshold" });
      expect(state.getAutoCompact("agent-1")).toBeNull();
      expect(send).not.toHaveBeenCalled();
    }
  });

  it("records backoff, returns failed, and releases inFlight if handle.send throws", async () => {
    const { paseo } = createMockPaseo({
      sendImpl: async () => {
        throw new Error("provider rejected /compact");
      },
    });
    const state = new ContinuityState(() => 42_000);
    const result = await maybeAutoCompact(paseo, makeSettings(), state, {
      agent: { id: "agent-1", provider: "opencode" },
      outcome: COMPLETED,
      timeline: makeTimeline(4),
      health: makeHealth({ contextTokens: 275_000 }),
      classification: null,
    });

    expect(result).toEqual({ status: "failed", message: "provider rejected /compact" });
    expect(state.getAutoCompact("agent-1")).toEqual({ at: 42_000, userTurns: 4 });
    expect(state.isInFlight("agent-1")).toBe(false);
    expect(state.getActiveCompact("agent-1")).toBeNull();
  });

  it("appends a compacting timeline card on maybeAutoCompact and updates it in place when turn completes", async () => {
    let now = 100_000;
    const state = new ContinuityState(() => now);
    const { paseo, append } = createMockPaseo();

    const sent = await maybeAutoCompact(paseo, makeSettings({ autoCompactTokens: 250_000 }), state, {
      agent: { id: "agent-1", provider: "antigravity" },
      outcome: COMPLETED,
      timeline: makeTimeline(4),
      health: makeHealth({ contextTokens: 272_000 }),
      classification: null,
    });
    expect(sent).toEqual({ status: "sent", tokens: 272_000, threshold: 250_000 });
    expect(state.session("agent-1")?.compactStatus).toBe("compacting");
    expect(append).toHaveBeenCalledTimes(1);

    const firstAppend = append.mock.calls[0]![0] as {
      id: string;
      kind: string;
      version: number;
      data: CompactionCard;
    };
    expect(firstAppend.kind).toBe(COMPACTION_KIND);
    expect(firstAppend.version).toBe(COMPACTION_VERSION);
    expect(firstAppend.data).toMatchObject({
      status: "compacting",
      trigger: "auto",
      provider: "antigravity",
      preTokens: 272_000,
      threshold: 250_000,
      finishedAt: null,
      durationSec: null,
    });

    await observeTypedCompactTurnBefore(paseo, state, {
      agent: { id: "agent-1", provider: "antigravity" },
      turnId: "turn-compact-1",
    });
    expect(state.getActiveCompact("agent-1")?.turnId).toBe("turn-compact-1");

    now += 38_000;
    const finalized = await finalizeCompactionTurn(paseo, state, {
      agent: { id: "agent-1", provider: "antigravity" },
      turnId: "turn-compact-1",
      outcome: COMPLETED,
      timeline: [...makeTimeline(4), user("/compact")],
    });
    expect(finalized).not.toBeNull();
    expect(finalized?.status).toBe("completed");
    expect(finalized?.durationSec).toBe(38);
    expect(append).toHaveBeenCalledTimes(2);
    const secondAppend = append.mock.calls[1]![0] as typeof firstAppend;
    expect(secondAppend.id).toBe(firstAppend.id);
    expect(secondAppend.data).toMatchObject({
      status: "completed",
      trigger: "auto",
      preTokens: 272_000,
      threshold: 250_000,
      durationSec: 38,
      detail: null,
    });
    expect(state.getActiveCompact("agent-1")).toBeNull();
  });

  it("supports runManualCompact with localized Antigravity warning and duplicate guard", async () => {
    let now = 50_000;
    const state = new ContinuityState(() => now);
    state.recordSession("agent-1", makeHealth({ contextTokens: 180_000 }));
    const { paseo, send, append } = createMockPaseo({
      agent: { lastUsage: { contextWindowUsedTokens: 185_000 } },
    });

    const manual = await runManualCompact(paseo, state, { agentId: "agent-1", locale: "zh-CN" });
    expect(manual).toEqual({
      ok: true,
      message: "已发送 /compact，Antigravity 通常需 30–40 秒完成压缩，请等待完成以免中途打断。",
    });
    expect(send).toHaveBeenCalledWith("/compact");
    expect(append).toHaveBeenCalledTimes(1);
    expect((append.mock.calls[0]![0] as { data: CompactionCard }).data).toMatchObject({
      status: "compacting",
      trigger: "manual",
      preTokens: 185_000,
      threshold: null,
    });

    // Rejects a second manual compact while one is still active.
    const dup = await runManualCompact(paseo, state, { agentId: "agent-1", locale: "zh-CN" });
    expect(dup).toEqual({
      ok: false,
      blocked: "running",
      message: "上下文正在压缩中，请等待本次压缩完成。",
    });
  });

  it("tracks typed /compact cards only on Antigravity and marks interrupted turns accurately", async () => {
    let now = 10_000;
    const state = new ContinuityState(() => now);
    state.recordSession("agent-1", makeHealth({ contextTokens: 260_000 }));

    // Codex typed /compact -> observes active state without duplicating native timeline divider.
    const codexMock = createMockPaseo({ tailEntries: [{ item: user("/compact") }] });
    await observeTypedCompactTurnBefore(codexMock.paseo, state, {
      agent: { id: "agent-1", provider: "codex" },
      turnId: "turn-codex-1",
    });
    expect(codexMock.append).not.toHaveBeenCalled();
    expect(state.getActiveCompact("agent-1")?.showCard).toBe(false);
    await finalizeCompactionTurn(codexMock.paseo, state, {
      agent: { id: "agent-1", provider: "codex" },
      turnId: "turn-codex-1",
      outcome: COMPLETED,
      timeline: [user("/compact"), { type: "compaction", status: "completed" }],
    });
    expect(codexMock.append).not.toHaveBeenCalled();

    // Antigravity typed /compact interrupted by user after 12s -> emits compacting then interrupted.
    const agyMock = createMockPaseo({ tailEntries: [{ item: user("/compact") }] });
    let resolveInitialWrite!: () => void;
    agyMock.append.mockImplementationOnce(
      () =>
        new Promise<{ seq: number; epoch: string }>((resolve) => {
          resolveInitialWrite = () => resolve({ seq: 1, epoch: "e1" });
        }),
    );

    const observePromise = observeTypedCompactTurnBefore(agyMock.paseo, state, {
      agent: { id: "agent-1", provider: "antigravity" },
      turnId: "turn-agy-1",
    });

    // Allow refetch microtask to settle before finalize arrives while initialWrite is still pending.
    await new Promise((r) => setTimeout(r, 0));
    now += 12_000;
    const timelineWithInterrupt: AgentTimelineItem[] = [
      user("prior prompt"),
      user("/compact"),
      user("interrupting question"),
    ];
    const finalizePromise = finalizeCompactionTurn(agyMock.paseo, state, {
      agent: { id: "agent-1", provider: "antigravity" },
      turnId: "turn-agy-1",
      outcome: { kind: "canceled", reason: "Interrupted" },
      timeline: timelineWithInterrupt,
    });

    // Finalize waits for initialWrite before sending the interrupted update.
    expect(agyMock.append).toHaveBeenCalledTimes(1);
    resolveInitialWrite();
    const [_, finalized] = await Promise.all([observePromise, finalizePromise]);
    expect(finalized?.status).toBe("interrupted");
    expect(agyMock.append).toHaveBeenCalledTimes(2);
    const updatedCard = agyMock.append.mock.calls[1]![0] as { id: string; data: CompactionCard };
    expect(updatedCard.data.status).toBe("interrupted");
    expect(updatedCard.data.durationSec).toBe(12);
    expect(updatedCard.data.detail).toBe("Interrupted");

    // Merging interrupted card into timeline places it immediately after /compact (before interrupting msg).
    const merged = mergeCompactionCardIntoTimeline(timelineWithInterrupt, finalized?.cardItem);
    expect(merged.map((i) => i.type)).toEqual(["user_message", "user_message", "plugin", "user_message"]);
  });

  it("marks /compact as failed if the compact turn contains an error item", async () => {
    let now = 20_000;
    const state = new ContinuityState(() => now);
    const { paseo, append } = createMockPaseo({ tailEntries: [{ item: user("/compact") }] });
    await observeTypedCompactTurnBefore(paseo, state, {
      agent: { id: "agent-1", provider: "antigravity" },
      turnId: "turn-err-1",
    });
    now += 5_000;
    const finalized = await finalizeCompactionTurn(paseo, state, {
      agent: { id: "agent-1", provider: "antigravity" },
      turnId: "turn-err-1",
      outcome: COMPLETED,
      timeline: [user("/compact"), { type: "error", message: "compact unsupported" }],
    });
    expect(finalized?.status).toBe("failed");
    expect((append.mock.calls[1]![0] as { data: CompactionCard }).data.detail).toBe("compact unsupported");
  });
});
