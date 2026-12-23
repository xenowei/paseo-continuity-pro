import {
  antigravityQuotaGroup,
  configuredQuotaGroup,
  fallbackTargetKey,
  isCurrentFallbackTarget,
  isAntigravity,
} from "../shared/fallback-target";
import { modelIdOf, summarizeQuota, type UsageProvider } from "../shared/usage";
import { switchInPlace, type NativeSwitch } from "./native-switch";
import type { PaseoApi } from "./paseo-api";
import type { AgentTimelineItem } from "@getpaseo/protocol/agent-types";
import {
  TRANSITION_KIND,
  TRANSITION_ROW_ID,
  TRANSITION_VERSION,
  type FailureClass,
  type TransitionCard,
} from "../shared/contracts";
import { LABEL, buildSuccessorTitle, providerIdOf } from "../shared/labels";
import { providerSnapshotEntries } from "../shared/provider-snapshot";
import { extractContextUsage, type ContextUsage } from "../shared/session-health";
import type { ChainEntry, ContinuitySettings } from "../shared/settings";
import { checkBreaker, chainPositionFromLabels, nextConsecutive, pickNextEntry } from "./chain";
import { healthFromLoaded, latestTimestampMs } from "./session-health";
import { summarizeTimeline } from "./summarize";
import { writeHandoffFile } from "./handoff-file";
import { buildHandoffPrompt, enforceSingleReadCaps } from "./serialize";
import type { ContinuityState } from "./state";
import { userMessages } from "./timeline";

export interface FailedAgent {
  id: string;
  workspaceId: string | null;
  provider: string;
  model?: string | null;
  cwd: string;
  title: string | null;
}

export interface FailoverRequest {
  agent: FailedAgent;
  turnId: string | null;
  timeline: readonly AgentTimelineItem[];
  reason: FailureClass;
  evidence: string;
  resetAt?: number;
  /** Continue on this provider even if the chain would pick another or it is cooling down. */
  targetProvider?: string;
  /**
   * Manual only. Stay on the current provider and keep its model / mode / thinking level.
   * Ignored unless `reason` is `manual`, so automatic failover cannot retry the current quota group.
   */
  sameProvider?: boolean;
  handoff?: "inline" | "file";
}

/**
 * Automatic failover can move to another quota group within the same provider.
 * A manual compact may, either via `sameProvider` or by targeting the current provider.
 */
export function allowsSameProvider(input: {
  reason: FailureClass;
  sameProvider?: boolean;
  targetProvider?: string;
  currentProvider: string;
}): boolean {
  if (input.reason !== "manual") return false;
  if (input.sameProvider === true) return true;
  if (!input.targetProvider) return false;
  return !modelIdOf(input.targetProvider) &&
    providerIdOf(input.targetProvider) === providerIdOf(input.currentProvider);
}

/**
 * A one-entry chain can still compact into a new chat on the same model,
 * or move to an explicit target provider selected by the user.
 */
export function failoverBlockedByShortChain(
  chainLength: number,
  sameProvider: boolean,
  targetProvider?: string,
): boolean {
  if (sameProvider) return false;
  if (targetProvider && targetProvider.trim().length > 0) return false;
  return chainLength < 2;
}

export type FailoverResult =
  | { status: "created"; newAgentId: string; message: string }
  | { status: "failed" | "exhausted" | "halted" | "skipped"; newAgentId: null; message: string };

interface ResolvedTarget {
  entry: ChainEntry;
  provider: string;
  model: string;
  modeId: string | undefined;
  thinkingOptionId: string | undefined;
}

const TAIL_BUDGET_WITH_SUMMARY = 28_000;
let manualNonce = 0;

const log = (...args: unknown[]) => console.log("[continuity-pro]", ...args);

export async function runFailover(
  paseo: PaseoApi,
  settings: ContinuitySettings,
  state: ContinuityState,
  request: FailoverRequest,
  nativeSwitch: NativeSwitch = switchInPlace,
): Promise<FailoverResult> {
  const { agent, reason } = request;
  const fromProvider = providerIdOf(agent.provider);
  const oldHandle = paseo.agents.ref(agent.id);
  const refreshed = await oldHandle.refresh().catch((error: unknown) => {
    log("could not refresh failed agent", agent.id, errorText(error));
    return null;
  });
  const sourceModel = modelIdOf(agent.provider, agent.model ?? refreshed?.agent.model);
  const sourceTarget = fallbackTargetKey(agent.provider, sourceModel);
  const card = cardWriter(paseo, agent.id, {
    reason,
    evidence: request.evidence,
    fromProvider: sourceTarget,
  });
  if (reason !== "manual") {
    const minutes =
      reason === "quota" ? settings.cooldownMinutes.quota : settings.cooldownMinutes.rateLimit;
    state.coolDown(sourceTarget, request.resetAt ?? Date.now() + minutes * 60_000);
  }

  const labels = refreshed?.agent.labels ?? {};
  // A model/provider chosen outside the plugin (for example in Paseo's native
  // picker) resets the protection counters and clears any exhausted latch.
  state.noteExternalModelChange(agent.id, fromProvider, sourceModel);
  const recorded = state.automaticSwitches.get(agent.id);
  const tracked = recorded?.provider === fromProvider && recorded.model === sourceModel ? recorded : undefined;
  if (recorded && !tracked) {
    state.automaticSwitches.delete(agent.id);
    state.clearChainExhausted(recorded.position.chainId);
  }
  let position = tracked?.position ?? chainPositionFromLabels(agent.id, labels);
  const userTurns = userMessages(request.timeline).length;
  let madeProgress = tracked
    ? userTurns > tracked.userTurns + 1
    : !labels[LABEL.chainId] || userTurns > 1;
  const same = allowsSameProvider({
    reason,
    sameProvider: request.sameProvider,
    targetProvider: request.targetProvider,
    currentProvider: agent.provider,
  });

  // Manual attempts clear the exhausted state so the user can retry after changing settings.
  // A same-model compact is not a failover hop, so it also skips the circuit breaker.
  if (reason === "manual") {
    state.clearExhaustedChains();
    state.automaticSwitches.delete(agent.id);
    // Changing model/provider manually resets loop protection; a same-model
    // compact is not a model change and carries the chain counters forward.
    if (!same) {
      position = { ...position, sequence: 0, consecutive: 0 };
      madeProgress = true;
    }
  } else if (state.isChainExhausted(position.chainId)) {
    log("chain already exhausted, skipping auto-failover", position.chainId);
    return {
      status: "exhausted",
      newAgentId: null,
      message: "All providers in the chain have been tried. Add a new provider to your Fallback chain and use /continuity-pro or the composer pill to retry.",
    };
  }

  if (!same && reason !== "manual") {
    const breaker = checkBreaker({
      position,
      madeProgress,
      settings: {
        ...settings,
        chainLength: settings.chain.length,
      },
      recentFailovers: state.recentFailovers(),
    });
    if (!breaker.ok) {
      state.markChainExhausted(position.chainId, { provider: fromProvider, model: sourceModel });
      await card({ status: "halted", detail: breaker.reason });
      return { status: "halted", newAgentId: null, message: breaker.reason };
    }
  }

  const usage = reason === "manual" ? [] : (await paseo.providers.listUsage().catch(() => null))?.providers ?? [];
  const target = same
    ? await resolveSameProvider(paseo, settings, agent, refreshed?.agent ?? null)
    : await resolveTarget(paseo, settings, state, { ...agent, model: sourceModel }, request.targetProvider, { usage });
  if (!target) {
    const message = same
      ? "Could not open a new chat on the current model (no selectable model was found)."
      : "No fallback provider is available (all are cooling down, unavailable, or unconfigured).";
    if (!same) state.markChainExhausted(position.chainId, { provider: fromProvider, model: sourceModel });
    await card({ status: same ? "failed" : "exhausted", detail: message });
    return { status: same ? "failed" : "exhausted", newAgentId: null, message };
  }

  const targetKey = fallbackTargetKey(target.provider, target.model);
  await card({ status: "creating", toProvider: targetKey });

  if (!same) {
    const live = await oldHandle.refresh().catch(() => null);
    if (!live || !canSwitchAgent(live.agent) ||
      providerIdOf(live.agent.provider ?? agent.provider) !== fromProvider ||
      (live.agent.model != null && sourceModel !== live.agent.model)) {
      const message = "The agent is busy or its model changed. Try switching after the active turn.";
      await card({ status: "failed", toProvider: targetKey, detail: message });
      return { status: "skipped", newAgentId: null, message };
    }
    try {
      await nativeSwitch({
        agentId: agent.id,
        currentProvider: fromProvider,
        ...target,
        prompt: reason === "manual"
          ? "Continue from the conversation so far. If no work is pending, wait for my next instruction."
          : "The previous turn hit a provider limit. Continue the unfinished task from the conversation so far.",
        resumeOnSameProvider: reason !== "manual",
      });
      if (reason !== "manual") {
        state.recordFailover();
        state.automaticSwitches.set(agent.id, {
          provider: target.provider,
          model: target.model,
          position: { ...position, sequence: position.sequence + 1, consecutive: nextConsecutive(position, madeProgress) },
          userTurns,
        });
      }
      const message = `Switched to ${target.provider}/${target.model} in this chat.`;
      await card({ status: "created", toProvider: targetKey, detail: message });
      return { status: "created", newAgentId: agent.id, message };
    } catch (error) {
      const message = `Could not switch to ${target.provider}/${target.model}: ${errorText(error)}`;
      await card({ status: "failed", toProvider: targetKey, detail: message });
      return { status: "failed", newAgentId: null, message };
    }
  }

  const budget =
    settings.contextMode === "full" ? settings.budgets.fullChars : settings.budgets.automaticChars;
  const meta = {
    fromAgentId: agent.id,
    fromProvider: refreshed?.agent.model ? `${fromProvider}/${refreshed.agent.model}` : fromProvider,
    cwd: agent.cwd,
    reason,
    evidence: request.evidence,
  };
  const enforceCap = settings.contextMode !== "full";
  const summary = await summarizeTimeline(paseo, settings, agent, request.timeline, meta);
  const summaryPrefix = summary
    ? `## Summary of the work so far (written by ${summary.by})\n\n${summary.text.trim()}\n\n`
    : "";
  const cappedSummaryPrefix =
    enforceCap && summaryPrefix.length > 8_000
      ? `${summaryPrefix.slice(0, 7_950)}… [summary truncated]\n\n`
      : summaryPrefix;
  // With a summary, keep a generous verbatim tail within the single-read cap as ground truth next to it.
  const effectiveBodyBudget = summary
    ? Math.max(4_000, Math.min(budget, TAIL_BUDGET_WITH_SUMMARY) - cappedSummaryPrefix.length)
    : budget;
  const handoffBody = buildHandoffPrompt(
    request.timeline,
    meta,
    effectiveBodyBudget,
    { enforceSingleReadCap: enforceCap },
  );
  const rawHandoffText = cappedSummaryPrefix ? `${cappedSummaryPrefix}${handoffBody}` : handoffBody;
  const handoffText = enforceCap
    ? enforceSingleReadCaps(rawHandoffText, { maxChars: Math.min(budget, 30_000) })
    : rawHandoffText;
  let prompt = handoffText;
  if (request.handoff === "file") {
    try {
      prompt = await writeHandoffFile(agent.cwd, agent.id, handoffText);
    } catch (error) {
      log("could not write handoff file, sending inline", errorText(error));
    }
  }
  const title = buildSuccessorTitle({
    provider: target.provider,
    model: target.model,
    previousTitle: agent.title,
    fallbackText: userMessages(request.timeline)[0] ?? "",
    badges: settings.titleBadges,
  });

  try {
    const workspace = agent.workspaceId
      ? paseo.workspaces.ref(agent.workspaceId)
      : await paseo.workspaces.open(agent.cwd);
    const created = await workspace.agents.create({
      // Manual repeats must not collapse onto the first successor.
      idempotencyKey:
        reason === "manual"
          ? `continuity-pro:${agent.id}:manual:${Date.now()}:${(manualNonce += 1)}`
          : `continuity-pro:${agent.id}:${request.turnId ?? "auto"}`,
      config: {
        provider: `${target.provider}/${target.model}`,
        ...(target.modeId ? { modeId: target.modeId } : {}),
        ...(target.thinkingOptionId ? { thinkingOptionId: target.thinkingOptionId } : {}),
      },
      title,
      prompt,
      labels: {
        [LABEL.chainId]: position.chainId,
        [LABEL.previousAgentId]: agent.id,
        [LABEL.provider]: target.provider,
        [LABEL.sequence]: String(position.sequence),
        [LABEL.consecutive]: "0",
        [LABEL.reason]: reason,
      },
    });
    await card({
      status: "created",
      toProvider: targetKey,
      toAgentId: created.id,
      toTitle: title,
    });
    log("created successor", { from: agent.id, to: created.id, provider: target.provider, reason });
    return {
      status: "created",
      newAgentId: created.id,
      message: `Continued in ${title} (${created.id.slice(0, 8)}).`,
    };
  } catch (error) {
    const message = `Could not create the ${target.provider} agent: ${errorText(error)}`;
    log(message);
    await card({ status: "failed", toProvider: targetKey, detail: message });
    return { status: "failed", newAgentId: null, message };
  }
}

interface AgentSnapshotBits {
  model?: string | null;
  currentModeId?: string | null;
  thinkingOptionId?: string | null;
}

interface CatalogModel {
  id?: string;
  isDefault?: boolean;
  isSelectable?: boolean;
}

interface CatalogMode {
  id?: string;
}

interface CatalogEntry {
  provider?: string;
  enabled?: boolean;
  status?: string;
  models?: CatalogModel[];
  modes?: CatalogMode[];
  defaultModeId?: string | null;
}

/** Keeps the chat's current provider, preferring the live model / mode / thinking level. */
async function resolveSameProvider(
  paseo: PaseoApi,
  settings: ContinuitySettings,
  agent: FailedAgent,
  snapshot: AgentSnapshotBits | null,
): Promise<ResolvedTarget | null> {
  const provider = providerIdOf(agent.provider);
  const catalog = await paseo.providers.snapshot({ cwd: agent.cwd }).catch((error: unknown) => {
    log("provider snapshot failed", errorText(error));
    return null;
  });
  const entries = providerSnapshotEntries(catalog) as CatalogEntry[];
  const info = entries.find((entry) => providerIdOf(entry.provider ?? "") === provider);
  const models = selectableModels(info);
  const liveModel = modelIdOf(agent.provider, snapshot?.model ?? agent.model);
  const current = fallbackTargetKey(agent.provider, liveModel);
  const chainEntry =
    settings.chain.find((entry) => fallbackTargetKey(entry.provider, entry.model) === current) ??
    settings.chain.find((entry) => isCurrentFallbackTarget(current, fallbackTargetKey(entry.provider, entry.model))) ??
    settings.chain.find((entry) => current !== provider && entry.provider === provider && !entry.model);
  const model =
    liveModel ??
    chainEntry?.model ??
    models.find((candidate) => candidate.isDefault)?.id ??
    models[0]?.id ??
    null;
  if (!model) {
    log("same-provider handoff has no model", provider);
    return null;
  }
  const modes = info?.modes ?? [];
  const preferredMode = nonEmpty(snapshot?.currentModeId) ?? chainEntry?.modeId;
  const modeId =
    preferredMode && (modes.length === 0 || modes.some((mode) => mode.id === preferredMode))
      ? preferredMode
      : (info?.defaultModeId ?? undefined);
  const thinking = nonEmpty(snapshot?.thinkingOptionId) ?? chainEntry?.thinkingOptionId ?? undefined;
  return {
    entry: chainEntry ?? {
      provider,
      model,
      modeId: modeId ?? null,
      thinkingOptionId: thinking ?? null,
    },
    provider,
    model,
    modeId: modeId ?? undefined,
    thinkingOptionId: thinking ?? undefined,
  };
}

function nonEmpty(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

async function resolveTarget(
  paseo: PaseoApi,
  settings: ContinuitySettings,
  state: ContinuityState,
  agent: FailedAgent,
  forcedProvider?: string,
  options: { usage: readonly UsageProvider[]; recovery?: boolean } = { usage: [] },
): Promise<ResolvedTarget | null> {
  const snapshot = await paseo.providers.snapshot({ cwd: agent.cwd }).catch((error: unknown) => {
    log("provider snapshot failed", errorText(error));
    return null;
  });
  const rawEntries = providerSnapshotEntries(snapshot) as CatalogEntry[];
  const entries = new Map(rawEntries.map((entry) => [providerIdOf(entry.provider ?? ""), entry]));
  const defaults = settings.chain.map((entry) => {
    if (modelIdOf(entry.provider, entry.model)) return entry;
    const provider = providerIdOf(entry.provider);
    // A lone legacy default still represents its provider. In a multi-model
    // chain the default is a concrete candidate alongside the explicit models.
    if (!isAntigravity(provider) && !settings.chain.some(
      candidate => candidate !== entry && providerIdOf(candidate.provider) === provider,
    )) return entry;
    const models = selectableModels(entries.get(provider));
    return { ...entry, model: defaultModel(models) };
  });
  const forcedTarget = forcedProvider ? fallbackTargetKey(forcedProvider) : null;
  const forcedGroup = forcedProvider ? configuredQuotaGroup(forcedProvider) : null;
  const chain = forcedProvider
    ? [
        defaults.find((entry) => {
          const entryTarget = fallbackTargetKey(entry.provider, entry.model);
          if (entryTarget === forcedTarget) return true;
          if (forcedGroup) {
            const entryGroup =
              configuredQuotaGroup(entry.provider) ??
              antigravityQuotaGroup(modelIdOf(entry.provider, entry.model));
            return isAntigravity(entry.provider) && entryGroup === forcedGroup;
          }
          return !modelIdOf(forcedProvider) && providerIdOf(entry.provider) === providerIdOf(forcedProvider);
        }) ?? {
          provider: forcedProvider,
          model: null,
          modeId: null,
          thinkingOptionId: null,
        },
      ]
    : defaults;
  const current = fallbackTargetKey(agent.provider, agent.model);
  const currentIndex = chain.findIndex((entry) =>
    isCurrentFallbackTarget(current, fallbackTargetKey(entry.provider, entry.model)),
  );
  const candidates = options.recovery ? chain.slice(0, currentIndex < 0 ? undefined : currentIndex) : chain;
  const rejected = new Set<string>();

  for (;;) {
    const entry = pickNextEntry({
      currentProvider: agent.provider,
      currentModel: agent.model,
      chain: candidates,
      isCoolingDown: (target) => !forcedProvider && state.isCoolingDown(target),
      isAvailable: (target) => {
        if (rejected.has(target)) return false;
        const info = entries.get(providerIdOf(target));
        // A requested failover can surface a switch error. Recovery requires a ready snapshot.
        if (!snapshot) return !options.recovery;
        return info !== undefined && info.enabled !== false && info.status === "ready";
      },
    });
    if (!entry) return null;

    const provider = providerIdOf(entry.provider);
    const info = entries.get(provider);
    const group = configuredQuotaGroup(entry.provider);
    const models = selectableModels(info).filter(
      (model) => !group || antigravityQuotaGroup(model.id) === group,
    );
    let preferredModel = group ? entry.model : modelIdOf(entry.provider, entry.model);
    if (group && info?.models?.length) {
      preferredModel = models.find((model) => model.id === preferredModel)?.id ?? null;
    } else if (group && antigravityQuotaGroup(preferredModel) !== group) {
      preferredModel = null;
    }
    const model = preferredModel ?? defaultModel(models);
    const quota = model && !forcedProvider
      ? summarizeQuota(options.usage, provider, model, models.flatMap((candidate) => candidate.id ?? []))
      : null;
    if (!model || quota?.remainingPct === 0 ||
      (!forcedProvider && state.isCoolingDown(fallbackTargetKey(provider, model)))) {
      rejected.add(fallbackTargetKey(entry.provider, entry.model));
      continue;
    }
    const modes = info?.modes ?? [];
    const modeId =
      entry.modeId && (modes.length === 0 || modes.some((mode) => mode.id === entry.modeId))
        ? entry.modeId
        : (info?.defaultModeId ?? undefined);
    return {
      entry,
      provider,
      model,
      modeId: modeId ?? undefined,
      thinkingOptionId: entry.thinkingOptionId ?? undefined,
    };
  }
}

function canSwitchAgent(agent: { status?: string; activeTurn?: unknown; archivedAt?: unknown }): boolean {
  return !agent.archivedAt && !agent.activeTurn &&
    agent.status !== "running" && agent.status !== "initializing" && agent.status !== "closed";
}

/** Rechecks only chats that the plugin previously switched automatically. */
export async function recoverPreferredTargets(
  paseo: PaseoApi,
  settings: ContinuitySettings,
  state: ContinuityState,
  isStopped: () => boolean,
  nativeSwitch: NativeSwitch = switchInPlace,
): Promise<void> {
  if (isStopped() || !settings.enabled || state.automaticSwitches.size === 0) return;
  const usage = await paseo.providers.listUsage().catch(() => null);
  if (!usage) return;
  for (const [agentId, tracked] of state.automaticSwitches) {
    if (isStopped()) return;
    if (state.isInFlight(agentId)) continue;
    let locked = false;
    try {
      const handle = paseo.agents.ref(agentId);
      const snapshot = await handle.refresh();
      const agent = snapshot?.agent;
      if (!agent || agent.archivedAt || agent.status === "closed") {
        if (state.automaticSwitches.get(agentId) === tracked && !state.isInFlight(agentId)) {
          state.automaticSwitches.delete(agentId);
        }
        continue;
      }
      const agentProvider = providerIdOf(agent.provider);
      const agentModel = modelIdOf(agent.provider, agent.model);
      if (agentProvider !== tracked.provider || agentModel !== tracked.model) {
        state.noteExternalModelChange(agentId, agentProvider, agentModel);
        if (state.automaticSwitches.get(agentId) === tracked && !state.isInFlight(agentId)) {
          state.automaticSwitches.delete(agentId);
        }
        continue;
      }
      if (!canSwitchAgent(agent)) continue;
      const current = fallbackTargetKey(agent.provider, agent.model);
      const exactIndex = settings.chain.findIndex((entry) =>
        fallbackTargetKey(entry.provider, entry.model) === current,
      );
      const configuredCurrentIndex = exactIndex >= 0
        ? exactIndex
        : settings.chain.findIndex((entry) =>
            isCurrentFallbackTarget(current, fallbackTargetKey(entry.provider, entry.model)),
          );
      if (configuredCurrentIndex === 0) continue;
      const higher = configuredCurrentIndex < 0 ? settings.chain : settings.chain.slice(0, configuredCurrentIndex);
      const providers = [...new Set(higher
        .filter((entry) => !state.isCoolingDown(fallbackTargetKey(entry.provider, entry.model)))
        .map((entry) => providerIdOf(entry.provider)))];
      if (providers.length === 0) continue;
      await paseo.providers.refresh({ cwd: agent.cwd, providers }).catch(() => null);
      const target = await resolveTarget(paseo, settings, state, agent, undefined, {
        usage: usage.providers,
        recovery: true,
      });
      if (!target || isStopped() || state.automaticSwitches.get(agentId) !== tracked) continue;
      locked = state.startInFlight(agentId);
      if (!locked) continue;

      const live = (await handle.refresh())?.agent;
      if (!live || !canSwitchAgent(live) || providerIdOf(live.provider) !== tracked.provider ||
        modelIdOf(live.provider, live.model) !== tracked.model || isStopped()) continue;
      let nextTracked: typeof tracked = { ...tracked, provider: target.provider, model: target.model };
      let countedRecovery = false;
      if (settings.recoveryCountsAsSwitch) {
        const loaded = await loadTimeline(paseo, agentId).catch(() => null);
        const currentTurns = loaded ? userMessages(loaded.items).length : tracked.userTurns + 1;
        const madeProgress = currentTurns > tracked.userTurns + 1;
        const breaker = checkBreaker({
          position: tracked.position,
          madeProgress,
          settings: { ...settings, chainLength: settings.chain.length },
          recentFailovers: state.recentFailovers(),
        });
        if (!breaker.ok) {
          log("automatic recovery skipped by loop protection", agentId, breaker.reason);
          continue;
        }
        if (isStopped() || state.automaticSwitches.get(agentId) !== tracked) continue;
        countedRecovery = true;
        nextTracked = {
          ...tracked,
          provider: target.provider,
          model: target.model,
          userTurns: currentTurns,
          position: {
            ...tracked.position,
            sequence: tracked.position.sequence + 1,
            consecutive: nextConsecutive(tracked.position, madeProgress),
          },
        };
      }
      await nativeSwitch({
        agentId,
        currentProvider: tracked.provider,
        ...target,
        prompt: "The preferred provider has recovered. Use the prior conversation as context and wait for the next instruction.",
        resumeOnSameProvider: false,
      });
      if (countedRecovery) state.recordFailover();
      state.automaticSwitches.set(agentId, nextTracked);
      state.clearChainExhausted(tracked.position.chainId);
      await cardWriter(paseo, agentId, {
        reason: "recovered",
        evidence: "",
        fromProvider: fallbackTargetKey(tracked.provider, tracked.model),
      })({ status: "created", toProvider: fallbackTargetKey(target.provider, target.model) });
    } catch (error) {
      log("could not restore the preferred provider", agentId, errorText(error));
    } finally {
      if (locked) state.finishInFlight(agentId);
    }
  }
}

/**
 * Watches chats whose automatic-switch counters or exhausted latch are active and
 * resets protection state when the provider/model was changed outside the plugin
 * (for example from Paseo's native model picker).
 */
export async function resetCountsOnManualModelChanges(
  paseo: PaseoApi,
  state: ContinuityState,
  isStopped: () => boolean,
): Promise<void> {
  if (isStopped()) return;
  for (const agentId of state.modelTrackedAgentIds()) {
    if (isStopped()) return;
    if (state.isInFlight(agentId)) continue;
    try {
      const agent = (await paseo.agents.ref(agentId).refresh())?.agent;
      if (!agent || agent.archivedAt || agent.status === "closed") continue;
      const provider = providerIdOf(agent.provider);
      const model = modelIdOf(agent.provider, agent.model);
      if (state.noteExternalModelChange(agentId, provider, model)) {
        log("manual model change detected; reset loop protection counts", { agentId, provider, model });
      }
    } catch {
      // Missing or unreachable agents are handled by the recovery poll.
    }
  }
}

function selectableModels(info: CatalogEntry | undefined): CatalogModel[] {
  return info?.models?.filter((model) => model.isSelectable !== false && model.id) ?? [];
}

function defaultModel(models: CatalogModel[]): string | null {
  return models.find((candidate) => candidate.isDefault)?.id ?? models[0]?.id ?? null;
}

function cardWriter(
  paseo: PaseoApi,
  agentId: string,
  base: Pick<TransitionCard, "reason" | "evidence" | "fromProvider">,
) {
  return async (patch: Partial<TransitionCard> & Pick<TransitionCard, "status">) => {
    const data: TransitionCard = {
      toProvider: null,
      toAgentId: null,
      toTitle: null,
      detail: null,
      ...base,
      ...patch,
      at: new Date().toISOString(),
    };
    try {
      await paseo.agents.ref(agentId).timeline.append({
        type: "plugin",
        id: TRANSITION_ROW_ID,
        kind: TRANSITION_KIND,
        version: TRANSITION_VERSION,
        data,
      });
    } catch (error) {
      log("could not append transition card", agentId, errorText(error));
    }
  };
}

export interface LoadedTimeline {
  items: AgentTimelineItem[];
  /** Latest entry timestamp in milliseconds, or null when none parse. */
  lastTimestampMs: number | null;
}

/** Loads the full canonical timeline for manual failover and session-health fallback. */
export async function loadTimeline(paseo: PaseoApi, agentId: string): Promise<LoadedTimeline> {
  const page = await paseo.agents
    .ref(agentId)
    .timeline.refetch({ direction: "tail", limit: 0, projection: "canonical" });
  const entries = (page.entries ?? []) as Array<{ item?: AgentTimelineItem; timestamp?: unknown }>;
  const items = entries.map((entry) => entry.item as AgentTimelineItem);
  return { items, lastTimestampMs: latestTimestampMs(entries) };
}

/** Reads authoritative host-reported context window usage via `agents.ref(id).refresh()`. */
export async function fetchAgentContextUsage(
  paseo: PaseoApi,
  agentId: string,
): Promise<ContextUsage> {
  try {
    const handle = paseo.agents?.ref?.(agentId);
    if (!handle || typeof handle.refresh !== "function") {
      return { contextTokens: null, contextMaxTokens: null };
    }
    const refreshed = await handle.refresh();
    return extractContextUsage(refreshed?.agent?.lastUsage);
  } catch {
    return { contextTokens: null, contextMaxTokens: null };
  }
}

/** Session health rebuilt from a canonical timeline after the in-memory record is gone. */
export function sessionHealthFromTimeline(
  loaded: LoadedTimeline,
  usage?: ContextUsage | null,
) {
  return healthFromLoaded(loaded.items, loaded.lastTimestampMs, usage);
}

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
