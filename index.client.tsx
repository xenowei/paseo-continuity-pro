import { defineTranslations, type PluginButtonRegistration, type PluginClientContext } from "@getpaseo/plugin/client";
import { ChainPanel } from "./client/chain-panel";
import { createCompactComposerItem } from "./client/compact-composer-item";
import { CompactionCard } from "./client/compaction-card";
import {
  getActiveLocale,
  resetLocaleStore,
  setHostLocaleGetter,
  setLanguageSetting,
  subscribeLocale,
} from "./client/locale-store";
import { SettingsScreen } from "./client/settings-screen";
import { createPillPopover, type LiveUsageStore } from "./client/pill-popover";
import { TransitionCard } from "./client/transition-card";
import { runManualFailoverAndWait } from "./client/wait-failover";
import {
  COMPACTION_KIND,
  COMPACTION_VERSION,
  CompactionCardSchema,
  TRANSITION_KIND,
  TRANSITION_VERSION,
  TransitionCardSchema,
  failoverNowRpc,
  getFailoverStatusRpc,
  getSessionHealthRpc,
  getSettingsRpc,
  type SessionHealth,
} from "./shared/contracts";
import { t } from "./shared/i18n";
import { providerBadge } from "./shared/labels";
import type { ContinuitySettings } from "./shared/settings";
import {
  extractContextUsage,
  formatContextTokensShort,
  overlayContextUsage,
  sessionWarnLabel,
  sessionWarning,
  type ContextUsage,
} from "./shared/session-health";
import { formatPct, isLowQuota, summarizeQuota, type UsageProvider } from "./shared/usage";

const zhContributionMessages = {
  panel: {
    chainTitle: "Continuity Pro 链路",
  },
  command: {
    showChain: "Continuity Pro：显示链路",
    switchNow: "Continuity Pro：立即切换至下一个模型",
    settings: "Continuity Pro：设置",
  },
  slash: {
    description: "在当前会话原地切换至 Continuity Pro 备用链路中的下一个可用模型",
  },
} as const;

const pluginMessages = defineTranslations({
  resources: {
    en: {
      panel: {
        chainTitle: "Continuity Pro chain",
      },
      command: {
        showChain: "Continuity Pro: show chain",
        switchNow: "Continuity Pro: switch to next provider now",
        settings: "Continuity Pro: settings",
      },
      slash: {
        description: "Switch this chat in place to the next available model in the Continuity Pro chain",
      },
    },
    zh: zhContributionMessages,
    "zh-CN": zhContributionMessages,
  },
});

export default function contribute(client: PluginClientContext) {
  setHostLocaleGetter(() => client.i18n?.locale);
  const lifetime = new AbortController();

  client.addTimelineRenderer({
    kind: TRANSITION_KIND,
    version: TRANSITION_VERSION,
    schema: TransitionCardSchema,
    Component: TransitionCard,
  });

  client.addTimelineRenderer({
    kind: COMPACTION_KIND,
    version: COMPACTION_VERSION,
    schema: CompactionCardSchema,
    Component: CompactionCard,
  });

  client.addWorkspacePanel({
    id: "continuity-pro-chain",
    title: pluginMessages.message("panel.chainTitle"),
    icon: "Link",
    context: "agent",
    Component: ChainPanel,
  });

  client.addSettingsScreen({
    id: "continuity-pro-settings",
    title: "Continuity Pro",
    icon: "Link",
    Component: SettingsScreen,
  });

  client.addCommandCenterItem({
    id: "continuity-pro-open-chain",
    title: pluginMessages.message("command.showChain"),
    icon: "Link",
    keywords: [
      "continuity",
      "continuity pro",
      "continuity-pro",
      "handoff",
      "provider",
      "fallback",
      "antigravity",
      "compact",
      "链路",
      "切换",
      "压缩",
    ],
    context: "agent",
    onSelect({ openPanel }) {
      openPanel("continuity-pro-chain");
    },
  });

  client.addCommandCenterItem({
    id: "continuity-pro-failover-now",
    title: pluginMessages.message("command.switchNow"),
    icon: "ArrowRightLeft",
    keywords: [
      "continuity",
      "continuity pro",
      "continuity-pro",
      "failover",
      "quota",
      "rate limit",
      "antigravity",
      "compact",
      "切换",
      "额度",
      "链路",
      "压缩",
    ],
    context: "agent",
    async onSelect({ agent, rpc, openPanel }) {
      const result = await runManualFailoverAndWait({
        input: { agentId: agent.id },
        start: (input) => rpc(failoverNowRpc, input),
        pollStatus: (input) => rpc(getFailoverStatusRpc, input),
        signal: lifetime.signal,
      });
      if (!result) return;
      if (result.status !== "created") throw new Error(result.message);
      openPanel("continuity-pro-chain");
    },
  });

  client.addCommandCenterItem({
    id: "continuity-pro-settings",
    title: pluginMessages.message("command.settings"),
    icon: "Settings",
    keywords: [
      "continuity",
      "continuity pro",
      "continuity-pro",
      "antigravity",
      "compact",
      "settings",
      "设置",
      "压缩",
      "切换",
    ],
    context: "global",
    onSelect({ openSettings }) {
      openSettings("continuity-pro-settings");
    },
  });

  client.addSlashCommand({
    name: "continuity-pro",
    description: pluginMessages.message("slash.description"),
    argumentHint: "",
    context: "agent",
    async onSubmit({ agent, rpc, openPanel }) {
      const result = await runManualFailoverAndWait({
        input: { agentId: agent.id },
        start: (input) => rpc(failoverNowRpc, input),
        pollStatus: (input) => rpc(getFailoverStatusRpc, input),
        signal: lifetime.signal,
      });
      if (!result) return;
      if (result.status !== "created") throw new Error(result.message);
      openPanel("continuity-pro-chain");
    },
  });

  // Composer pills & compact toolbar action management
  const pills = new Map<string, PluginButtonRegistration>();
  const agents = new Map<string, { provider: string; model: string | null; status?: string }>();
  const liveUsageByAgent = new Map<string, ContextUsage>();
  const liveUsageListeners = new Set<() => void>();
  const delayedHealthTimers = new Map<string, ReturnType<typeof setTimeout>>();

  const clearDelayedHealthTimer = (agentId: string) => {
    const existingTimer = delayedHealthTimers.get(agentId);
    if (existingTimer !== undefined) {
      clearTimeout(existingTimer);
      delayedHealthTimers.delete(agentId);
    }
  };

  const notifyLiveUsage = () => {
    for (const listener of liveUsageListeners) listener();
  };

  const updateLiveUsage = (agentId: string, rawLastUsage: unknown) => {
    const next = extractContextUsage(rawLastUsage);
    if (next.contextTokens === null && next.contextMaxTokens === null) return;
    const prev = liveUsageByAgent.get(agentId);
    if (
      prev &&
      prev.contextTokens === next.contextTokens &&
      prev.contextMaxTokens === next.contextMaxTokens
    ) {
      return;
    }
    liveUsageByAgent.set(agentId, next);
    notifyLiveUsage();
  };

  let cachedSettings: ContinuitySettings | null = null;
  let usage: UsageProvider[] = [];
  const healthByAgent = new Map<string, SessionHealth>();
  const healthRequested = new Set<string>();

  const pillPresentation = (agentId: string, provider: string, model: string | null) => {
    const locale = getActiveLocale();
    const settings = cachedSettings;
    const quota = summarizeQuota(usage, provider, model);
    const low = settings !== null && isLowQuota(quota, settings.warnAtRemainingPct);
    const health = overlayContextUsage(healthByAgent.get(agentId), liveUsageByAgent.get(agentId));
    const now = Date.now();
    const warning = settings && health ? sessionWarning(health, settings, now) : null;
    const warnText = warning && health ? sessionWarnLabel(health, warning, now, locale) : null;
    const critical = Boolean(warning?.critical);
    const shortTokens = health ? formatContextTokensShort(health, locale) : "";
    const name = providerBadge(provider, model).label;
    const quotaText = quota ? `${name} ${formatPct(quota.remainingPct)}` : null;
    const compactStatus = health?.compactStatus;
    if (compactStatus === "compacting") {
      return {
        visible: settings ? settings.enabled && settings.showComposerPill : true,
        title: t(locale, "pill.title.compacting"),
        label: `⏳ ${quotaText ?? name} · ${t(locale, "health.compactingShort")}`,
      };
    }
    if (compactStatus === "awaiting_sync") {
      return {
        visible: settings ? settings.enabled && settings.showComposerPill : true,
        title: t(locale, "pill.title.compactedSync"),
        label: `${low ? "⚠ " : "✓ "}${quotaText ?? name} · ${t(locale, "health.compactedShort")}`,
      };
    }
    return {
      visible: settings ? settings.enabled && settings.showComposerPill : true,
      title: critical
        ? t(locale, "pill.title.critical", { tokens: shortTokens })
        : warnText
          ? t(locale, "pill.title.warn", { tokens: shortTokens })
          : shortTokens
            ? t(locale, "pill.title.normal", { tokens: shortTokens })
            : t(locale, "pill.title.default"),
      label: warnText
        ? `${critical ? "🔴" : "⚠"} ${quotaText ?? name} · ${warnText}`
        : quotaText
          ? `${low ? "⚠ " : ""}${quotaText}`
          : t(locale, "brand.pillFallback"),
    };
  };

  const refreshPills = () => {
    for (const [agentId, pill] of pills) {
      const agent = agents.get(agentId);
      if (agent) pill.update(pillPresentation(agentId, agent.provider, agent.model));
    }
  };
  const unsubscribeLocale = subscribeLocale(refreshPills);

  const refreshAgentHealth = (agentId: string) => {
    void client
      .rpc(getSessionHealthRpc, { agentId, allowFallback: false })
      .then((health) => {
        if (!health) return undefined;
        healthByAgent.set(agentId, health);
        const agent = agents.get(agentId);
        const pill = pills.get(agentId);
        if (agent && pill) pill.update(pillPresentation(agentId, agent.provider, agent.model));
        return undefined;
      })
      .catch(() => {});
  };

  const liveUsageStore: LiveUsageStore = {
    get: (agentId) => liveUsageByAgent.get(agentId) ?? null,
    subscribe: (listener) => {
      liveUsageListeners.add(listener);
      return () => {
        liveUsageListeners.delete(listener);
      };
    },
    refreshHealth: (agentId) => {
      refreshAgentHealth(agentId);
    },
  };

  const PillPopover = createPillPopover(
    ({ workspaceId, agentId }) => client.openPanel("continuity-pro-chain", { workspaceId, agentId }),
    liveUsageStore,
  );
  const removeCompactComposerItem = client.addComposerItem({
    id: "continuity-pro-compact-context",
    Component: createCompactComposerItem({
      resolveComposers: (selector) => client.composers(selector),
      getActiveAgentIds: () => Array.from(agents.keys()),
      onCompacted: (agentId) => refreshAgentHealth(agentId),
    }),
  });

  const pollHealth = () => {
    for (const agentId of agents.keys()) refreshAgentHealth(agentId);
  };

  const pollUsage = () => {
    client.paseo.providers
      .listUsage()
      .then((result) => {
        usage = result.providers;
        refreshPills();
        return undefined;
      })
      .catch(() => {});
  };

  const registerPill = (agent: {
    id: string;
    workspaceId?: string | null;
    provider: string;
    model?: string | null;
    status?: string;
    lastUsage?: unknown;
  }) => {
    if (lifetime.signal.aborted || !agent.workspaceId) return;
    const agentId = agent.id;
    const workspaceId = agent.workspaceId;
    const model = agent.model ?? null;
    const prev = agents.get(agentId);
    updateLiveUsage(agentId, agent.lastUsage);
    agents.set(agentId, { provider: agent.provider, model, status: agent.status });
    const existing = pills.get(agentId);
    if (existing) {
      existing.update(pillPresentation(agentId, agent.provider, model));
      if (prev?.status !== "running" && agent.status === "running") {
        clearDelayedHealthTimer(agentId);
        refreshAgentHealth(agentId);
      } else if (prev?.status === "running" && agent.status && agent.status !== "running") {
        clearDelayedHealthTimer(agentId);
        refreshAgentHealth(agentId);
        delayedHealthTimers.set(
          agentId,
          setTimeout(() => {
            delayedHealthTimers.delete(agentId);
            if (!lifetime.signal.aborted) {
              refreshAgentHealth(agentId);
            }
          }, 600),
        );
      }
      return;
    }
    if (!healthRequested.has(agentId)) {
      healthRequested.add(agentId);
      refreshAgentHealth(agentId);
    }

    pills.set(
      agentId,
      client.addComposerPill({
        id: "continuity-pro-pill",
        workspaceId,
        agentId,
        button: {
          icon: "ArrowRightLeft",
          ...pillPresentation(agentId, agent.provider, model),
          behavior: { kind: "popover", Content: PillPopover },
        },
      }),
    );
  };

  const removeAllPills = () => {
    for (const timer of delayedHealthTimers.values()) clearTimeout(timer);
    delayedHealthTimers.clear();
    for (const pill of pills.values()) pill.remove();
    pills.clear();
    agents.clear();
    healthByAgent.clear();
    healthRequested.clear();
    if (liveUsageByAgent.size > 0) {
      liveUsageByAgent.clear();
      notifyLiveUsage();
    }
  };

  const pollSettings = () => {
    void client
      .rpc(getSettingsRpc, {})
      .then((settings) => {
        cachedSettings = settings;
        setLanguageSetting(settings.language);
        refreshPills();
        return undefined;
      })
      .catch(() => {});
  };

  const poll = () => {
    pollSettings();
    pollUsage();
    pollHealth();
  };
  poll();
  const usageTimer = setInterval(poll, 60_000);

  void client.paseo.agents
    // Paseo Bots chats live in background workspaces; without includeBackground the
    // daemon omits those agents and their composer pills are never registered.
    .list({ subscribe: {}, signal: lifetime.signal, includeBackground: true })
    .then(({ subscription }) => {
      subscription.subscribe({
        snapshot: ({ entries }) => {
          removeAllPills();
          for (const { agent } of entries) registerPill(agent);
        },
        update: (message) => {
          if (message.type !== "agent_update") return;
          const update = message.payload;
          if (update.kind === "upsert") {
            registerPill(update.agent);
          } else if ("agentId" in update && typeof update.agentId === "string") {
            clearDelayedHealthTimer(update.agentId);
            pills.get(update.agentId)?.remove();
            pills.delete(update.agentId);
            agents.delete(update.agentId);
            healthByAgent.delete(update.agentId);
            healthRequested.delete(update.agentId);
            if (liveUsageByAgent.delete(update.agentId)) notifyLiveUsage();
          }
        },
      });
      return undefined;
    })
    .catch((error) => {
      if (!lifetime.signal.aborted) console.error("[continuity-pro] agent observation failed", error);
    });

  return () => {
    clearInterval(usageTimer);
    lifetime.abort();
    for (const timer of delayedHealthTimers.values()) clearTimeout(timer);
    delayedHealthTimers.clear();
    unsubscribeLocale();
    resetLocaleStore();
    removeCompactComposerItem();
    removeAllPills();
  };
}
