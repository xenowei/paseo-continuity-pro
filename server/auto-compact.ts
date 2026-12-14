import type { PluginTurnOutcome } from "@getpaseo/plugin/server";
import type { AgentTimelineItem } from "@getpaseo/protocol/agent-types";
import { randomUUID } from "node:crypto";
import { COMPACT_COMMAND, canCompactAgentStatus } from "../shared/compact";
import {
  COMPACTION_KIND,
  COMPACTION_VERSION,
  type CompactNowOutput,
  type CompactionCard,
  type CompactionStatus,
  type CompactionTrigger,
  type SessionHealth,
} from "../shared/contracts";
import { isAntigravity } from "../shared/fallback-target";
import { t, type Locale } from "../shared/i18n";
import { effectiveContextTokens, extractContextUsage } from "../shared/session-health";
import { DEFAULT_SETTINGS, type ContinuitySettings } from "../shared/settings";
import type { Classification } from "./classify";
import { errorText } from "./failover";
import type { PaseoApi } from "./paseo-api";
import type { ContinuityState } from "./state";
import { latestTurnItems, userMessages } from "./timeline";

export const AUTO_COMPACT_RETRY_COOLDOWN_MS = 10 * 60_000;
export const AUTO_COMPACT_MIN_NEW_TURNS = 2;

const COMPACT_COMMAND_RE = /^\/compact(?:\s|$)/i;

export interface AutoCompactRequest {
  agent: {
    id: string;
    provider: string;
    model?: string | null;
  };
  outcome: PluginTurnOutcome;
  timeline: readonly AgentTimelineItem[];
  health: SessionHealth | null;
  classification: Classification | null;
  isStopped?: () => boolean;
}

export type AutoCompactSkipReason =
  | "stopped"
  | "disabled"
  | "no_health"
  | "below_threshold"
  | "non_completed_outcome"
  | "failure_classified"
  | "no_turns"
  | "already_compact_turn"
  | "already_compacted_turn"
  | "turn_had_error"
  | "cooldown"
  | "in_flight"
  | "not_found"
  | "archived"
  | "busy"
  | "queued_messages";

export type AutoCompactResult =
  | { status: "sent"; tokens: number; threshold: number }
  | { status: "skipped"; reason: AutoCompactSkipReason }
  | { status: "failed"; message: string };

export interface FinalizedCompaction {
  status: CompactionStatus;
  preTokens: number | null;
  trigger: CompactionTrigger;
  durationSec: number;
  cardItem: AgentTimelineItem;
}

/** Appends or updates the continuity-pro compaction card on an agent's timeline without throwing. */
export async function appendCompactionCard(
  paseo: PaseoApi,
  agentId: string,
  rowId: string,
  data: CompactionCard,
): Promise<void> {
  try {
    const handle = paseo?.agents?.ref?.(agentId);
    if (!handle || typeof handle.timeline?.append !== "function") {
      return;
    }
    await handle.timeline.append({
      type: "plugin",
      id: rowId,
      kind: COMPACTION_KIND,
      version: COMPACTION_VERSION,
      data,
    });
  } catch (error: unknown) {
    console.error("[continuity-pro] compaction card update failed", agentId, errorText(error));
  }
}

async function dispatchCompaction(
  paseo: PaseoApi,
  state: ContinuityState,
  input: {
    agentId: string;
    trigger: CompactionTrigger;
    provider: string;
    preTokens: number | null;
    threshold: number | null;
    showCard: boolean;
  },
): Promise<void> {
  const rowId = `continuity-pro-compact-${randomUUID()}`;
  const startedAtMs = state.nowMs();
  const prevSession = state.session(input.agentId);

  state.startActiveCompact(input.agentId, {
    rowId,
    trigger: input.trigger,
    provider: input.provider,
    preTokens: input.preTokens,
    threshold: input.threshold,
    startedAtMs,
    turnId: null,
    showCard: input.showCard,
    initialWrite: Promise.resolve(),
  });
  state.recordSession(input.agentId, {
    ...(prevSession ?? {
      lastTurnEndedAt: startedAtMs,
      turnCount: 0,
      timelineChars: 0,
    }),
    compactStatus: "compacting",
  });

  const handle = paseo.agents.ref(input.agentId);
  try {
    await handle.send(COMPACT_COMMAND);
  } catch (error) {
    state.clearActiveCompact(input.agentId, rowId);
    if (prevSession) {
      state.recordSession(input.agentId, prevSession);
    } else {
      state.clearSession(input.agentId);
    }
    throw error;
  }

  if (input.showCard && state.getActiveCompact(input.agentId)?.rowId === rowId) {
    const data: CompactionCard = {
      status: "compacting",
      trigger: input.trigger,
      provider: input.provider,
      preTokens: input.preTokens,
      threshold: input.threshold,
      startedAt: new Date(startedAtMs).toISOString(),
      finishedAt: null,
      durationSec: null,
      detail: null,
    };
    const writePromise = appendCompactionCard(paseo, input.agentId, rowId, data);
    state.setActiveCompactInitialWrite(input.agentId, rowId, writePromise);
    await writePromise;
  }
}

/**
 * Automatically sends `/compact` in place after a completed turn when context
 * crosses the configured threshold and the session is confirmed idle.
 */
export async function maybeAutoCompact(
  paseo: PaseoApi,
  settings: ContinuitySettings,
  state: ContinuityState,
  request: AutoCompactRequest,
): Promise<AutoCompactResult> {
  if (request.isStopped?.()) {
    return { status: "skipped", reason: "stopped" };
  }
  if (!settings.autoCompact) {
    return { status: "skipped", reason: "disabled" };
  }
  if (!request.health) {
    return { status: "skipped", reason: "no_health" };
  }

  const threshold = settings.autoCompactTokens ?? DEFAULT_SETTINGS.autoCompactTokens;
  const tokens = effectiveContextTokens(request.health);
  if (tokens < threshold) {
    state.clearAutoCompact(request.agent.id);
    return { status: "skipped", reason: "below_threshold" };
  }
  if (request.outcome.kind !== "completed") {
    return { status: "skipped", reason: "non_completed_outcome" };
  }
  if (request.classification !== null) {
    return { status: "skipped", reason: "failure_classified" };
  }

  const users = userMessages(request.timeline);
  if (users.length === 0) {
    return { status: "skipped", reason: "no_turns" };
  }
  if (COMPACT_COMMAND_RE.test((users[users.length - 1] ?? "").trim())) {
    return { status: "skipped", reason: "already_compact_turn" };
  }

  const latestTurn = latestTurnItems(request.timeline);
  if (latestTurn.some((item) => item.type === "compaction")) {
    return { status: "skipped", reason: "already_compacted_turn" };
  }
  if (latestTurn.some((item) => item.type === "error")) {
    return { status: "skipped", reason: "turn_had_error" };
  }

  const prev = state.getAutoCompact(request.agent.id);
  if (
    prev &&
    (state.nowMs() - prev.at < AUTO_COMPACT_RETRY_COOLDOWN_MS ||
      users.length < prev.userTurns + 1 + AUTO_COMPACT_MIN_NEW_TURNS)
  ) {
    return { status: "skipped", reason: "cooldown" };
  }

  if (!state.startInFlight(request.agent.id)) {
    return { status: "skipped", reason: "in_flight" };
  }

  try {
    const handle = paseo.agents.ref(request.agent.id);
    const refreshed = await handle.refresh().catch(() => null);
    const live = refreshed?.agent;
    if (!live) {
      return { status: "skipped", reason: "not_found" };
    }
    if (live.archivedAt) {
      return { status: "skipped", reason: "archived" };
    }
    if (live.activeTurn || !canCompactAgentStatus(live.status).ok) {
      return { status: "skipped", reason: "busy" };
    }

    const liveUsage = extractContextUsage((live as { lastUsage?: unknown }).lastUsage);
    if (liveUsage.contextTokens !== null && liveUsage.contextTokens < threshold) {
      state.clearAutoCompact(request.agent.id);
      return { status: "skipped", reason: "below_threshold" };
    }

    if (typeof handle.queue?.list === "function") {
      const queueState = await handle.queue.list().catch(() => null);
      if (queueState && Array.isArray(queueState.items) && queueState.items.length > 0) {
        return { status: "skipped", reason: "queued_messages" };
      }
    }

    if (request.isStopped?.()) {
      return { status: "skipped", reason: "stopped" };
    }

    // Record before dispatching so unsupported providers or failed sends back off too.
    const effectiveTokens = liveUsage.contextTokens ?? tokens;
    state.recordAutoCompact(request.agent.id, users.length);
    await dispatchCompaction(paseo, state, {
      agentId: request.agent.id,
      trigger: "auto",
      provider: request.agent.provider,
      preTokens: effectiveTokens,
      threshold,
      showCard: true,
    });

    console.log("[continuity-pro] auto-compact sent", {
      agentId: request.agent.id,
      provider: request.agent.provider,
      tokens: effectiveTokens,
      threshold,
    });
    return { status: "sent", tokens: effectiveTokens, threshold };
  } catch (error: unknown) {
    const message = errorText(error);
    console.error("[continuity-pro] auto-compact failed", request.agent.id, message);
    return { status: "failed", message };
  } finally {
    state.finishInFlight(request.agent.id);
  }
}

/**
 * Sends a manual `/compact` command through the server so compaction progress
 * and outcome are tracked on both the timeline card and session health cache.
 */
export async function runManualCompact(
  paseo: PaseoApi,
  state: ContinuityState,
  input: { agentId: string; locale?: Locale },
): Promise<CompactNowOutput> {
  const locale: Locale = input.locale ?? "en";
  const agentId = input.agentId.trim();
  if (!agentId) {
    return { ok: false, message: t(locale, "compact.errNoAgent") };
  }
  if (state.getActiveCompact(agentId)) {
    return { ok: false, blocked: "running", message: t(locale, "compact.errCompacting") };
  }
  if (!state.startInFlight(agentId)) {
    return { ok: false, blocked: "running", message: t(locale, "compact.errRunning") };
  }

  try {
    const handle = paseo.agents.ref(agentId);
    const refreshed = await handle.refresh().catch(() => null);
    const live = refreshed?.agent;
    if (!live || live.archivedAt) {
      return { ok: false, message: t(locale, "compact.errNotFound") };
    }
    if (live.activeTurn) {
      return { ok: false, blocked: "running", message: t(locale, "compact.errRunning") };
    }
    const guard = canCompactAgentStatus(live.status, locale);
    if (!guard.ok) {
      return { ok: false, blocked: guard.reason, message: guard.message };
    }

    const cached = state.session(agentId);
    const liveUsage = extractContextUsage((live as { lastUsage?: unknown }).lastUsage);
    const preTokens =
      liveUsage.contextTokens ?? (cached ? effectiveContextTokens(cached) : null);

    await dispatchCompaction(paseo, state, {
      agentId,
      trigger: "manual",
      provider: live.provider ?? "",
      preTokens,
      threshold: null,
      showCard: true,
    });

    return {
      ok: true,
      message: t(
        locale,
        isAntigravity(live.provider ?? "") ? "compact.sentToastAntigravity" : "compact.sentToast",
      ),
    };
  } catch (error: unknown) {
    return { ok: false, message: errorText(error) };
  } finally {
    state.finishInFlight(agentId);
  }
}

/**
 * Binds turnIds for plugin-dispatched `/compact` runs and detects user-typed
 * `/compact` turns on `agent.turn.before` so Antigravity receives progress cards.
 */
export async function observeTypedCompactTurnBefore(
  paseo: PaseoApi,
  state: ContinuityState,
  input: {
    agent: { id: string; provider: string };
    turnId: string | null;
    isStopped?: () => boolean;
  },
): Promise<void> {
  if (input.isStopped?.()) return;
  if (state.getActiveCompact(input.agent.id)) {
    state.bindActiveCompactTurn(input.agent.id, input.turnId);
    return;
  }

  const handle = paseo?.agents?.ref?.(input.agent.id);
  if (!handle?.timeline?.refetch) return;
  const page = await handle.timeline
    .refetch({ direction: "tail", limit: 1, projection: "canonical" })
    .catch(() => null);
  const entries = (page?.entries ?? []) as Array<{ item?: AgentTimelineItem }>;
  const lastItem = entries[entries.length - 1]?.item;
  if (
    !lastItem ||
    lastItem.type !== "user_message" ||
    !COMPACT_COMMAND_RE.test(lastItem.text.trim())
  ) {
    return;
  }

  if (input.isStopped?.()) return;
  if (state.getActiveCompact(input.agent.id)) {
    state.bindActiveCompactTurn(input.agent.id, input.turnId);
    return;
  }
  if (state.wasTurnCompleted(input.turnId)) return;

  const showCard = isAntigravity(input.agent.provider);
  const prevSession = state.session(input.agent.id);
  const preTokens = prevSession
    ? prevSession.contextTokens ?? effectiveContextTokens(prevSession)
    : null;
  const rowId = `continuity-pro-compact-${randomUUID()}`;
  const startedAtMs = state.nowMs();

  state.startActiveCompact(input.agent.id, {
    rowId,
    trigger: "manual",
    provider: input.agent.provider,
    preTokens,
    threshold: null,
    startedAtMs,
    turnId: input.turnId,
    showCard,
    initialWrite: Promise.resolve(),
  });
  state.recordSession(input.agent.id, {
    ...(prevSession ?? {
      lastTurnEndedAt: startedAtMs,
      turnCount: 0,
      timelineChars: 0,
    }),
    compactStatus: "compacting",
  });

  if (showCard) {
    const data: CompactionCard = {
      status: "compacting",
      trigger: "manual",
      provider: input.agent.provider,
      preTokens,
      threshold: null,
      startedAt: new Date(startedAtMs).toISOString(),
      finishedAt: null,
      durationSec: null,
      detail: null,
    };
    const writePromise = appendCompactionCard(paseo, input.agent.id, rowId, data);
    state.setActiveCompactInitialWrite(input.agent.id, rowId, writePromise);
    await writePromise;
  }
}

/** Finalizes an active `/compact` run when its turn finishes and updates the timeline card. */
export async function finalizeCompactionTurn(
  paseo: PaseoApi,
  state: ContinuityState,
  input: {
    agent: { id: string; provider: string };
    turnId: string | null;
    outcome: PluginTurnOutcome;
    timeline: readonly AgentTimelineItem[];
  },
): Promise<FinalizedCompaction | null> {
  state.markTurnCompleted(input.turnId);
  const active = state.takeActiveCompactForTurn(input.agent.id, input.turnId);
  if (!active) return null;

  let compactUserIndex = -1;
  for (let i = input.timeline.length - 1; i >= 0; i -= 1) {
    const item = input.timeline[i]!;
    if (item.type === "user_message" && COMPACT_COMMAND_RE.test(item.text.trim())) {
      compactUserIndex = i;
      break;
    }
  }
  const tailItems =
    compactUserIndex >= 0
      ? input.timeline.slice(compactUserIndex + 1)
      : latestTurnItems(input.timeline);
  let compactErrorMsg: string | null = null;
  for (const item of tailItems) {
    if (compactUserIndex >= 0 && item.type === "user_message") break;
    if (item.type === "error") {
      compactErrorMsg = item.message || "Error";
    }
  }

  let finalStatus: CompactionStatus;
  let detail: string | null;
  if (input.outcome.kind === "canceled") {
    finalStatus = "interrupted";
    detail = input.outcome.reason || null;
  } else if (input.outcome.kind === "failed") {
    finalStatus = "failed";
    detail = input.outcome.error.message || null;
  } else if (compactErrorMsg !== null) {
    finalStatus = "failed";
    detail = compactErrorMsg;
  } else {
    finalStatus = "completed";
    detail = null;
  }

  await active.initialWrite.catch(() => {});

  const finishedAtMs = state.nowMs();
  const durationSec = Math.max(0, Math.round((finishedAtMs - active.startedAtMs) / 1000));
  const data: CompactionCard = {
    status: finalStatus,
    trigger: active.trigger,
    provider: input.agent.provider || active.provider,
    preTokens: active.preTokens,
    threshold: active.threshold,
    startedAt: new Date(active.startedAtMs).toISOString(),
    finishedAt: new Date(finishedAtMs).toISOString(),
    durationSec,
    detail,
  };
  const cardItem: AgentTimelineItem = {
    type: "plugin",
    pluginId: "continuity-pro",
    id: active.rowId,
    kind: COMPACTION_KIND,
    version: COMPACTION_VERSION,
    data,
  };

  if (active.showCard) {
    await appendCompactionCard(paseo, input.agent.id, active.rowId, data);
  }

  return {
    status: finalStatus,
    preTokens: active.preTokens,
    trigger: active.trigger,
    durationSec,
    cardItem,
  };
}

/**
 * Inserts or updates a finalized compaction card inside a fetched timeline snapshot
 * so boundary slicing sees `completed`/`interrupted`/`failed` accurately even if an
 * interrupting follow-up message already arrived or the append hadn't synced back yet.
 */
export function mergeCompactionCardIntoTimeline(
  timeline: readonly AgentTimelineItem[],
  cardItem: AgentTimelineItem | null | undefined,
): readonly AgentTimelineItem[] {
  if (!cardItem || cardItem.type !== "plugin") return timeline;
  const existingIndex = timeline.findIndex(
    (item) =>
      item.type === "plugin" && item.kind === cardItem.kind && item.id === cardItem.id,
  );
  if (existingIndex >= 0) {
    const copy = timeline.slice();
    copy[existingIndex] = cardItem;
    return copy;
  }
  for (let i = timeline.length - 1; i >= 0; i -= 1) {
    const item = timeline[i]!;
    if (item.type === "user_message" && COMPACT_COMMAND_RE.test(item.text.trim())) {
      const copy = timeline.slice();
      copy.splice(i + 1, 0, cardItem);
      return copy;
    }
  }
  return [...timeline, cardItem];
}
