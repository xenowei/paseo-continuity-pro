import { useAgent, usePaseo, useRpc, type PluginButtonContentProps } from "@getpaseo/plugin/client";
import { useToast, ScrollView } from "@getpaseo/plugin/client/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { canCompactAgentStatus } from "../shared/compact";
import {
  compactNowRpc,
  failoverNowRpc,
  getFailoverStatusRpc,
  getSessionHealthRpc,
  getSettingsRpc,
} from "../shared/contracts";
import { t } from "../shared/i18n";
import { fallbackTargetKey, isAntigravity, isCurrentFallbackTarget, quotaGroupLabel } from "../shared/fallback-target";
import { providerBadge, providerIdOf } from "../shared/labels";
import {
  DEFAULT_CRITICAL_TOKENS,
  extractContextUsage,
  formatContextTokens,
  formatIdleDuration,
  hasExactContextTokens,
  overlayContextUsage,
  sessionNeedsNewChat,
  sessionWarning,
  type ContextUsage,
} from "../shared/session-health";
import {
  formatPct,
  formatQuotaWindowLabel,
  isLowQuota,
  summarizeQuota,
} from "../shared/usage";
import { requestAgentJump } from "./agent-jump";
import { setLanguageSetting, useLocale } from "./locale-store";
import { runManualFailoverAndWait } from "./wait-failover";

export const USAGE_QUERY_KEY = ["continuity-pro-usage"];

export interface LiveUsageStore {
  get(agentId: string): ContextUsage | null;
  subscribe(listener: () => void): () => void;
  refreshHealth?(agentId: string): void;
}

/** Builds the pill popover; `onSwitched` lets the caller open the chain panel. */
export function createPillPopover(
  onSwitched: (input: { workspaceId: string; agentId: string }) => void,
  liveUsageStore?: LiveUsageStore,
) {
  return function PillPopover(props: PluginButtonContentProps) {
    if (props.context !== "agent") return null;
    return <AgentPopover {...props} agentId={props.agentId} />;
  };

  function AgentPopover({
    agentId,
    workspaceId,
    theme,
    layout,
    close,
  }: PluginButtonContentProps & { agentId: string }) {
    const compact = layout.compact;
    const paseo = usePaseo();
    const toast = useToast();
    const locale = useLocale();
    const queryClient = useQueryClient();
    const failover = useRpc(failoverNowRpc);
    const compactNow = useRpc(compactNowRpc);
    const readFailoverStatus = useRpc(getFailoverStatusRpc);
    const readSettings = useRpc(getSettingsRpc);
    const readHealth = useRpc(getSessionHealthRpc);
    const agent = useAgent(agentId, (a) => {
      const liveUsage = extractContextUsage((a as typeof a & { lastUsage?: unknown }).lastUsage);
      return {
        provider: a.provider,
        model: a.model,
        status: a.status,
        contextTokens: liveUsage.contextTokens,
        contextMaxTokens: liveUsage.contextMaxTokens,
      };
    });
    const subscribedUsage = useSyncExternalStore(
      (onStoreChange) => (liveUsageStore ? liveUsageStore.subscribe(onStoreChange) : () => {}),
      () => liveUsageStore?.get(agentId) ?? null,
      () => null,
    );
    const [busy, setBusy] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [now, setNow] = useState(() => Date.now());
    const activeAbortRef = useRef<AbortController | null>(null);

    useEffect(() => {
      return () => {
        activeAbortRef.current?.abort();
        activeAbortRef.current = null;
      };
    }, [agentId]);

    const settings = useQuery({ queryKey: ["continuity-pro-settings"], queryFn: () => readSettings({}) });
    useEffect(() => {
      if (settings.data?.language) {
        setLanguageSetting(settings.data.language);
      }
    }, [settings.data?.language]);
    const usage = useQuery({
      queryKey: USAGE_QUERY_KEY,
      refetchInterval: 60_000,
      queryFn: async () => (await paseo.providers.listUsage()).providers,
    });
    const health = useQuery({
      queryKey: ["continuity-pro-session-health", agentId],
      refetchInterval: 60_000,
      queryFn: async () => {
        const next = await readHealth({ agentId, allowFallback: true });
        setNow(Date.now());
        return next;
      },
    });

    const current = agent?.provider ?? "";
    const currentModel = agent?.model ?? null;
    const currentLabel = providerBadge(current, currentModel).label;
    const running = agent?.status === "running";
    const compactGuard = canCompactAgentStatus(agent?.status, locale);
    const warnAt = settings.data?.warnAtRemainingPct ?? 15;
    const currentQuota = summarizeQuota(usage.data ?? [], current, currentModel);
    const low = isLowQuota(currentQuota, warnAt);
    const liveUsage = useMemo<ContextUsage>(
      () => ({
        contextTokens: agent?.contextTokens ?? subscribedUsage?.contextTokens ?? null,
        contextMaxTokens: agent?.contextMaxTokens ?? subscribedUsage?.contextMaxTokens ?? null,
      }),
      [
        agent?.contextTokens,
        agent?.contextMaxTokens,
        subscribedUsage?.contextTokens,
        subscribedUsage?.contextMaxTokens,
      ],
    );
    const session = useMemo(
      () => overlayContextUsage(health.data, liveUsage),
      [health.data, liveUsage],
    );
    const warning = session && settings.data ? sessionWarning(session, settings.data, now) : null;
    const suggestNew = Boolean(warning && sessionNeedsNewChat(warning));
    const isCritical = Boolean(warning?.critical);
    const isCompacting = session?.compactStatus === "compacting";
    const isAwaitingSync = session?.compactStatus === "awaiting_sync";
    const compactBlocked = !compactGuard.ok || isCompacting;
    const hasExactTokens = Boolean(session && hasExactContextTokens(session));
    const criticalK = Math.round((settings.data?.warnCriticalTokens ?? DEFAULT_CRITICAL_TOKENS) / 1000);
    const currentTarget = fallbackTargetKey(current, currentModel);
    const targets = (settings.data?.chain ?? [])
      .map((entry) => ({ ...entry, target: fallbackTargetKey(entry.provider, entry.model) }))
      .filter((entry) => !isCurrentFallbackTarget(currentTarget, entry.target));

    const statusBadgeText = isCompacting
      ? t(locale, "popover.statusCompacting")
      : isAwaitingSync
        ? t(locale, "popover.statusCompacted")
        : running
          ? t(locale, "popover.statusRunning")
          : null;
    const statusBadgeColor = isCompacting
      ? theme.colors.accent
      : isAwaitingSync
        ? theme.colors.statusSuccess
        : theme.colors.foregroundMuted;
    const statusBadgeBorder = isCompacting
      ? theme.colors.accent
      : isAwaitingSync
        ? theme.colors.statusSuccess
        : theme.colors.border;
    const healthBorderAccent = isCompacting
      ? theme.colors.accent
      : isAwaitingSync
        ? theme.colors.statusSuccess
        : isCritical
          ? theme.colors.statusDanger
          : suggestNew
            ? theme.colors.statusWarning
            : theme.colors.border;

    const currentWindowLabel = currentQuota
      ? formatQuotaWindowLabel(currentQuota.windowLabel, currentLabel)
      : "";

    const styles = useMemo(
      () => ({
        root: compact
          ? { flex: 1, minHeight: 0, width: "100%" as const }
          : { flexGrow: 1, flexShrink: 1, minHeight: 0, width: 356, maxWidth: "100%" as const },
        scroll: compact
          ? { flex: 1 }
          : { flexGrow: 1, flexShrink: 1, minHeight: 0 },
        box: {
          paddingHorizontal: 12,
          paddingTop: compact ? 2 : 12,
          paddingBottom: 12,
          gap: compact ? 12 : 10,
        },
        healthCard: {
          backgroundColor: theme.colors.surface1,
          borderRadius: compact ? 12 : 10,
          borderWidth: 1,
          borderLeftWidth: 3,
          borderColor: theme.colors.border,
          borderLeftColor: healthBorderAccent,
          paddingHorizontal: compact ? 12 : 10,
          paddingVertical: compact ? 11 : 9,
          gap: compact ? 6 : 5,
        },
        healthHeader: {
          flexDirection: "row" as const,
          alignItems: "flex-start" as const,
          justifyContent: "space-between" as const,
          gap: 8,
        },
        session: {
          flex: 1,
          minWidth: 0,
          color: isCritical
            ? theme.colors.statusDanger
            : suggestNew
              ? theme.colors.statusWarning
              : theme.colors.foreground,
          fontSize: compact ? 14 : 13,
          lineHeight: compact ? 19 : 18,
          fontWeight: "600" as const,
        },
        statusBadge: {
          flexShrink: 0,
          paddingHorizontal: compact ? 8 : 7,
          paddingVertical: compact ? 3 : 2,
          borderRadius: 999,
          backgroundColor: theme.colors.surface2,
          borderWidth: 1,
          borderColor: statusBadgeBorder,
        },
        statusBadgeText: {
          fontSize: compact ? 11 : 10,
          fontWeight: "600" as const,
          color: statusBadgeColor,
        },
        muted: { color: theme.colors.foregroundMuted, fontSize: 12, lineHeight: compact ? 18 : 17 },
        hint: {
          color: theme.colors.foregroundMuted,
          fontSize: compact ? 12 : 11,
          lineHeight: compact ? 17 : 15,
        },
        warn: { color: theme.colors.statusDanger, fontSize: 12, lineHeight: compact ? 18 : 17 },
        actionsRow: {
          flexDirection: "row" as const,
          gap: compact ? 10 : 8,
        },
        compactButton: {
          flex: 1,
          minWidth: 0,
          gap: 2,
          minHeight: compact ? 52 : undefined,
          paddingHorizontal: compact ? 12 : 10,
          paddingVertical: compact ? 11 : 9,
          borderRadius: compact ? 11 : 9,
          alignItems: "center" as const,
          justifyContent: "center" as const,
          backgroundColor: theme.colors.accent,
          opacity: compactBlocked ? 0.5 : 1,
        },
        buttonText: {
          color: theme.colors.accentForeground,
          fontSize: 13,
          fontWeight: "600" as const,
          textAlign: "center" as const,
        },
        compactSubtext: {
          color: theme.colors.accentForeground,
          fontSize: 11,
          opacity: 0.85,
          textAlign: "center" as const,
        },
        sameButton: {
          flex: 1,
          minWidth: 0,
          gap: 2,
          minHeight: compact ? 52 : undefined,
          paddingHorizontal: compact ? 12 : 10,
          paddingVertical: compact ? 11 : 9,
          borderRadius: compact ? 11 : 9,
          alignItems: "center" as const,
          justifyContent: "center" as const,
          backgroundColor: theme.colors.surface1,
          borderWidth: suggestNew || isCritical ? 1.5 : 1,
          borderColor: isCritical
            ? theme.colors.statusDanger
            : suggestNew
              ? theme.colors.statusWarning
              : theme.colors.border,
          opacity: !current ? 0.5 : 1,
        },
        sameButtonText: {
          color: theme.colors.foreground,
          fontSize: 13,
          fontWeight: "600" as const,
          textAlign: "center" as const,
        },
        sameSubtext: {
          color: theme.colors.foregroundMuted,
          fontSize: 11,
          textAlign: "center" as const,
        },
        pressed: {
          opacity: 0.78,
        },
        divider: {
          height: 1,
          backgroundColor: theme.colors.border,
        },
        quotaSection: {
          gap: 7,
        },
        quotaHeaderRow: {
          flexDirection: "row" as const,
          alignItems: "center" as const,
          justifyContent: "space-between" as const,
          gap: 8,
        },
        sectionTitle: {
          flex: 1,
          minWidth: 0,
          color: theme.colors.foreground,
          fontSize: compact ? 14 : 13,
          fontWeight: "600" as const,
        },
        quotaPill: {
          flexShrink: 0,
          paddingHorizontal: 8,
          paddingVertical: 3,
          borderRadius: 999,
          backgroundColor: theme.colors.surface2,
          borderWidth: 1,
          borderColor: low ? theme.colors.statusWarning : theme.colors.border,
        },
        quotaPillText: {
          fontSize: compact ? 12 : 11,
          fontWeight: "600" as const,
          color: low
            ? theme.colors.statusWarning
            : currentQuota
              ? theme.colors.foreground
              : theme.colors.foregroundMuted,
        },
        subheading: {
          color: theme.colors.foregroundMuted,
          fontSize: compact ? 12 : 11,
          fontWeight: "600" as const,
        },
        targetList: {
          gap: compact ? 8 : 6,
        },
        row: {
          flexDirection: "row" as const,
          alignItems: "center" as const,
          gap: compact ? 10 : 9,
          paddingHorizontal: compact ? 12 : 10,
          paddingVertical: compact ? 10 : 8,
          borderRadius: compact ? 11 : 9,
          borderWidth: 1,
          borderColor: theme.colors.border,
          backgroundColor: theme.colors.surface1,
        },
        badgeBox: {
          width: compact ? 32 : 28,
          height: compact ? 32 : 28,
          borderRadius: compact ? 9 : 8,
          flexShrink: 0,
          backgroundColor: theme.colors.surface2,
          alignItems: "center" as const,
          justifyContent: "center" as const,
        },
        badgeGlyph: {
          fontSize: compact ? 14 : 13,
          fontWeight: "600" as const,
          color: theme.colors.foreground,
          textAlign: "center" as const,
        },
        rowText: {
          flex: 1,
          minWidth: 0,
          gap: 1,
        },
        rowTitle: {
          color: theme.colors.foreground,
          fontSize: compact ? 14 : 13,
          lineHeight: compact ? 19 : 18,
          fontWeight: "600" as const,
        },
        rowSubtitle: {
          color: theme.colors.foregroundMuted,
          fontSize: compact ? 12 : 11,
          lineHeight: compact ? 16 : 15,
        },
        switchButton: {
          flexShrink: 0,
          minHeight: compact ? 36 : 28,
          minWidth: compact ? 56 : undefined,
          paddingHorizontal: compact ? 14 : 10,
          paddingVertical: compact ? 7 : 5,
          borderRadius: compact ? 8 : 7,
          alignItems: "center" as const,
          justifyContent: "center" as const,
          backgroundColor: theme.colors.surface2,
          borderWidth: 1,
          borderColor: theme.colors.border,
        },
        switchButtonText: {
          color: theme.colors.foreground,
          fontSize: compact ? 13 : 12,
          fontWeight: "600" as const,
        },
        progressRow: {
          flexDirection: "row" as const,
          alignItems: "center" as const,
          gap: 6,
        },
      }),
      [
        theme,
        compact,
        healthBorderAccent,
        statusBadgeBorder,
        statusBadgeColor,
        suggestNew,
        isCritical,
        compactBlocked,
        current,
        low,
        currentQuota,
      ],
    );

    const compactInPlace = async () => {
      if (isCompacting) {
        const msg = t(locale, "compact.errCompacting");
        setError(msg);
        toast.show(msg, { variant: "warning" });
        return;
      }
      if (!compactGuard.ok) {
        setError(compactGuard.message);
        toast.show(compactGuard.message, { variant: "warning" });
        return;
      }
      setBusy("compact");
      setError(null);
      try {
        const result = await compactNow({
          agentId,
          locale,
        });
        if (!result.ok) {
          setError(result.message);
          toast.show(result.message, { variant: result.blocked ? "warning" : "error" });
          return;
        }
        void queryClient.invalidateQueries({ queryKey: ["continuity-pro-session-health", agentId] });
        liveUsageStore?.refreshHealth?.(agentId);
        toast.show(result.message, { variant: "success" });
        close();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setError(msg);
        toast.error(msg);
      } finally {
        setBusy(null);
      }
    };

    const move = async (provider: string) => {
      activeAbortRef.current?.abort();
      const controller = new AbortController();
      activeAbortRef.current = controller;
      setBusy(provider);
      setError(null);
      try {
        const result = await runManualFailoverAndWait({
          input: { agentId, targetProvider: provider },
          start: failover,
          pollStatus: readFailoverStatus,
          signal: controller.signal,
        });
        if (!result || controller.signal.aborted) return;
        if (result.status !== "created") {
          setError(result.message);
          return;
        }
        if (result.newAgentId && result.newAgentId !== agentId) {
          onSwitched({ workspaceId, agentId: result.newAgentId });
          requestAgentJump(result.newAgentId);
        }
        close();
      } catch (err) {
        if (!controller.signal.aborted) {
          setError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (!controller.signal.aborted) {
          setBusy(null);
        }
      }
    };

    const compactSame = async () => {
      if (!current) return;
      activeAbortRef.current?.abort();
      const controller = new AbortController();
      activeAbortRef.current = controller;
      setBusy("same");
      setError(null);
      try {
        const result = await runManualFailoverAndWait({
          input: {
            agentId,
            targetProvider: providerIdOf(current),
            sameProvider: true,
            handoff: "file",
          },
          start: failover,
          pollStatus: readFailoverStatus,
          signal: controller.signal,
        });
        if (!result || controller.signal.aborted) return;
        if (result.status !== "created" || !result.newAgentId) {
          setError(result.message);
          return;
        }
        onSwitched({ workspaceId, agentId: result.newAgentId });
        requestAgentJump(result.newAgentId);
        close();
      } catch (err) {
        if (!controller.signal.aborted) {
          setError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (!controller.signal.aborted) {
          setBusy(null);
        }
      }
    };

    return (
      <View style={styles.root}>
        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.box}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={!compact}
        >
          <View style={styles.healthCard}>
            <View style={styles.healthHeader}>
              <Text style={styles.session}>
                {health.data && session
                  ? `${isCritical ? "🔴 " : suggestNew ? "⚠ " : ""}${
                      isAwaitingSync
                        ? t(locale, "popover.sessionCompactedSummary", {
                            turns: session.turnCount,
                            idle: formatIdleDuration(session.lastTurnEndedAt, now, locale),
                          })
                        : t(locale, "popover.sessionSummary", {
                            turns: session.turnCount,
                            tokens: formatContextTokens(session, locale),
                            idle: formatIdleDuration(session.lastTurnEndedAt, now, locale),
                          })
                    }`
                  : session && hasExactTokens
                    ? `${isCritical ? "🔴 " : suggestNew ? "⚠ " : ""}${t(locale, "popover.sessionContextOnly", {
                        tokens: formatContextTokens(session, locale),
                      })}`
                    : health.isPending
                      ? t(locale, "popover.readingSize")
                      : t(locale, "popover.sizeUnavailable")}
              </Text>
              {statusBadgeText ? (
                <View style={styles.statusBadge}>
                  <Text style={styles.statusBadgeText}>{statusBadgeText}</Text>
                </View>
              ) : null}
            </View>
            {isCompacting ? (
              <Text style={styles.muted}>{t(locale, "popover.compactingNotice")}</Text>
            ) : isAwaitingSync ? (
              <Text style={styles.muted}>{t(locale, "popover.compactedSyncNotice")}</Text>
            ) : isCritical ? (
              <Text style={styles.warn}>
                {t(locale, hasExactTokens ? "popover.criticalWarnExact" : "popover.criticalWarnEst", {
                  criticalK,
                })}
              </Text>
            ) : suggestNew ? (
              <Text style={styles.warn}>{t(locale, "popover.suggestNewWarn")}</Text>
            ) : null}
          </View>

          <View style={styles.actionsRow}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t(locale, isCompacting ? "popover.compactBtnCompacting" : "popover.compactBtnShort")}
              disabled={busy !== null || compactBlocked}
              style={({ pressed }) => [
                styles.compactButton,
                pressed && !compactBlocked && busy === null ? styles.pressed : null,
              ]}
              onPress={() => void compactInPlace()}
            >
              {busy === "compact" ? (
                <ActivityIndicator size="small" color={theme.colors.accentForeground} />
              ) : (
                <>
                  <Text style={styles.buttonText} numberOfLines={1} ellipsizeMode="tail">
                    {t(locale, isCompacting ? "popover.compactBtnCompacting" : "popover.compactBtnShort")}
                  </Text>
                  <Text style={styles.compactSubtext} numberOfLines={1} ellipsizeMode="tail">
                    {t(
                      locale,
                      isCompacting ? "popover.compactSubtextCompacting" : "popover.compactSubtextShort",
                    )}
                  </Text>
                </>
              )}
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t(locale, "popover.sameBtnShort")}
              disabled={busy !== null || !current}
              style={({ pressed }) => [
                styles.sameButton,
                pressed && Boolean(current) && busy === null ? styles.pressed : null,
              ]}
              onPress={() => void compactSame()}
            >
              {busy === "same" ? (
                <ActivityIndicator size="small" color={theme.colors.foreground} />
              ) : (
                <>
                  <Text style={styles.sameButtonText} numberOfLines={1} ellipsizeMode="tail">
                    {t(locale, "popover.sameBtnShort")}
                  </Text>
                  <Text style={styles.sameSubtext} numberOfLines={1} ellipsizeMode="tail">
                    {t(locale, "popover.sameSubtextShort")}
                  </Text>
                </>
              )}
            </Pressable>
          </View>

          {running && !isCompacting ? (
            <Text style={styles.hint}>{t(locale, "popover.runningSingleHint")}</Text>
          ) : !compactGuard.ok && !isCompacting ? (
            <Text style={styles.hint}>{compactGuard.message}</Text>
          ) : null}

          <View style={styles.divider} />

          <View style={styles.quotaSection}>
            <View style={styles.quotaHeaderRow}>
              <Text style={styles.sectionTitle} numberOfLines={1} ellipsizeMode="tail">
                {currentWindowLabel ? `${currentLabel} · ${currentWindowLabel}` : currentLabel}
              </Text>
              <View style={styles.quotaPill}>
                <Text style={styles.quotaPillText}>
                  {currentQuota
                    ? t(locale, "popover.quotaBadgeLeft", { pct: formatPct(currentQuota.remainingPct) })
                    : t(locale, "popover.quotaBadgeUnknown")}
                </Text>
              </View>
            </View>
            {low ? <Text style={styles.warn}>{t(locale, "popover.lowQuotaWarn")}</Text> : null}
            {settings.isPending ? <ActivityIndicator size="small" color={theme.colors.accent} /> : null}
            {targets.length === 0 && settings.data ? (
              <Text style={styles.muted}>{t(locale, "popover.noOtherProvider")}</Text>
            ) : null}
            {targets.length > 0 ? (
              <>
                <Text style={styles.subheading}>{t(locale, "popover.fallbackHeading")}</Text>
                <View style={styles.targetList}>
                  {targets.map((entry, idx) => {
                    const { badge, label } = providerBadge(entry.provider, entry.model);
                    const group = quotaGroupLabel(entry.target);
                    const providerLabel = isAntigravity(entry.provider)
                      ? "Antigravity"
                      : providerBadge(providerIdOf(entry.provider)).label;
                    const siblingModels = (settings.data?.chain ?? []).flatMap((candidate) =>
                      providerIdOf(candidate.provider) === providerIdOf(entry.provider)
                        ? candidate.model ?? []
                        : [],
                    );
                    const quota = summarizeQuota(usage.data ?? [], entry.target, entry.model, siblingModels);
                    const targetTitle = group
                      ? `Antigravity · ${group}`
                      : entry.model
                        ? `${providerLabel} · ${entry.model}`
                        : label;
                    const windowText = quota
                      ? formatQuotaWindowLabel(quota.windowLabel, group ?? undefined)
                      : "";
                    const quotaSubtitle = quota
                      ? windowText
                        ? t(locale, "popover.targetQuotaInline", {
                            pct: formatPct(quota.remainingPct),
                            window: windowText,
                          })
                        : t(locale, "popover.quotaBadgeLeft", { pct: formatPct(quota.remainingPct) })
                      : t(locale, "popover.targetQuotaUnknown");
                    return (
                      <View key={`${entry.target}-${idx}`} style={styles.row}>
                        <View style={styles.badgeBox}>
                          <Text style={styles.badgeGlyph}>{badge}</Text>
                        </View>
                        <View style={styles.rowText}>
                          <Text style={styles.rowTitle} numberOfLines={1} ellipsizeMode="tail">
                            {targetTitle}
                          </Text>
                          <Text style={styles.rowSubtitle} numberOfLines={1} ellipsizeMode="tail">
                            {quotaSubtitle}
                          </Text>
                        </View>
                        <Pressable
                          accessibilityRole="button"
                          disabled={busy !== null}
                          hitSlop={compact ? 6 : 2}
                          style={({ pressed }) => [
                            styles.switchButton,
                            pressed && busy === null ? styles.pressed : null,
                          ]}
                          onPress={() => void move(entry.target)}
                        >
                          {busy === entry.target ? (
                            <ActivityIndicator size="small" color={theme.colors.foreground} />
                          ) : (
                            <Text style={styles.switchButtonText}>
                              {t(locale, "popover.switchBtnShort")}
                            </Text>
                          )}
                        </Pressable>
                      </View>
                    );
                  })}
                </View>
              </>
            ) : null}
          </View>

          {busy !== null && busy !== "compact" ? (
            <View style={styles.progressRow}>
              <ActivityIndicator size="small" color={theme.colors.accent} />
              <Text style={styles.muted}>{t(locale, "popover.handoffInProgress")}</Text>
            </View>
          ) : null}
          {error ? <Text style={styles.warn}>{error}</Text> : null}
        </ScrollView>
      </View>
    );
  }
}
