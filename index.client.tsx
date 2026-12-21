import { useSyncExternalStore } from "react";
import {
  defineTranslations,
  type PluginClientContext,
  type PluginComposerPillItemProps,
} from "@getpaseo/plugin/client";
import { ComposerPill } from "@getpaseo/plugin/client/ui";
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
  const agents = new Map<string, { provider: string; model: string | null; status?: string }>();
  const liveUsageByAgent = new Map<string, ContextUsage>();
  const liveUsageListeners = new Set<() => void>();
  const pillStateListeners = new Set<() => void>();
  let pillStateVersion = 0;
  const delayedHealthTimers = new Map<string, ReturnType<typeof setTimeout>>();

  const subscribePillState = (listener: () => void) => {
    pillStateListeners.add(listener);
    return () => {
      pillStateListeners.delete(listener);
    };
  };
  const getPillStateVersion = () => pillStateVersion;
  const notifyPillState = () => {
    pillStateVersion += 1;
    for (const listener of pillStateListeners) listener();
  };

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
    notifyPillState();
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

  const unsubscribeLocale = subscribeLocale(notifyPillState);

  const refreshAgentHealth = (agentId: string) => {
    void client
      .rpc(getSessionHealthRpc, { agentId, allowFallback: false })
      .then((health) => {
        if (!health) return undefined;
        healthByAgent.set(agentId, health);
        notifyPillState();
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
  // Declarative composer pill items keep per-mount popover state in the host. The legacy
  // addComposerPill button store shares one open flag per registration, so two mounted copies
  // of the same agent (for example two panes) open both popovers at once.
  function PillItem({ agentId, openPopover }: PluginComposerPillItemProps) {
    useSyncExternalStore(subscribePillState, getPillStateVersion, getPillStateVersion);
    const agent = agents.get(agentId);
    if (!agent) return null;
    const presentation = pillPresentation(agentId, agent.provider, agent.model);
    if (!presentation.visible) return null;
    return (
      <ComposerPill
        icon="ArrowRightLeft"
        title={presentation.title}
        label={presentation.label}
        onPress={() => openPopover(PillPopover)}
      />
    );
  }
  const removePillItem = client.addComposerPillItem({
    id: "continuity-pro-pill",
    title: "Continuity Pro",
    Component: PillItem,
  });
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
        notifyPillState();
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
    const model = agent.model ?? null;
    const prev = agents.get(agentId);
    updateLiveUsage(agentId, agent.lastUsage);
    agents.set(agentId, { provider: agent.provider, model, status: agent.status });
    if (!prev) {
      if (!healthRequested.has(agentId)) {
        healthRequested.add(agentId);
        refreshAgentHealth(agentId);
      }
    } else if (prev.status !== "running" && agent.status === "running") {
      clearDelayedHealthTimer(agentId);
      refreshAgentHealth(agentId);
    } else if (prev.status === "running" && agent.status && agent.status !== "running") {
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
    notifyPillState();
  };

  const removeTrackedAgent = (agentId: string) => {
    clearDelayedHealthTimer(agentId);
    agents.delete(agentId);
    healthByAgent.delete(agentId);
    healthRequested.delete(agentId);
    if (liveUsageByAgent.delete(agentId)) {
      notifyLiveUsage();
    }
    notifyPillState();
  };

  const clearTrackedAgents = () => {
    for (const timer of delayedHealthTimers.values()) clearTimeout(timer);
    delayedHealthTimers.clear();
    agents.clear();
    healthByAgent.clear();
    healthRequested.clear();
    if (liveUsageByAgent.size > 0) {
      liveUsageByAgent.clear();
      notifyLiveUsage();
    }
    notifyPillState();
  };

  const pollSettings = () => {
    void client
      .rpc(getSettingsRpc, {})
      .then((settings) => {
        cachedSettings = settings;
        setLanguageSetting(settings.language);
        notifyPillState();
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
    // daemon omits those agents and the pill has no usage/health data to render.
    .list({ subscribe: {}, signal: lifetime.signal, includeBackground: true })
    .then(({ subscription }) => {
      subscription.subscribe({
        snapshot: ({ entries }) => {
          const seen = new Set<string>();
          for (const { agent } of entries) {
            if (!agent.workspaceId) continue;
            seen.add(agent.id);
            registerPill(agent);
          }
          for (const agentId of Array.from(agents.keys())) {
            if (!seen.has(agentId)) removeTrackedAgent(agentId);
          }
          notifyPillState();
        },
        update: (message) => {
          if (message.type !== "agent_update") return;
          const update = message.payload;
          if (update.kind === "upsert") {
            registerPill(update.agent);
          } else if ("agentId" in update && typeof update.agentId === "string") {
            removeTrackedAgent(update.agentId);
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
    clearTrackedAgents();
    unsubscribeLocale();
    resetLocaleStore();
    removeCompactComposerItem();
    removePillItem();
  };
}
