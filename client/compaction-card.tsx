import { useAgent, useRpc, type PluginTimelineItemProps } from "@getpaseo/plugin/client";
import { useToast } from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { canCompactAgentStatus } from "../shared/compact";
import { compactNowRpc, type CompactionCard as CardData } from "../shared/contracts";
import { isAntigravity } from "../shared/fallback-target";
import { t } from "../shared/i18n";
import { formatTokenCompact } from "../shared/session-health";
import { useLocale } from "./locale-store";

export function CompactionCard({ item, agentId, theme, layout }: PluginTimelineItemProps<CardData>) {
  const locale = useLocale();
  const toast = useToast();
  const data = item.data;
  const agentStatus = useAgent(agentId, (agent) => agent.status);
  const compactNow = useRpc(compactNowRpc);
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (data.status !== "compacting") return;
    const timer = setInterval(() => setNowMs(Date.now()), 5_000);
    return () => clearInterval(timer);
  }, [data.status]);

  const startedMs = Date.parse(data.startedAt);
  const showSpinner =
    data.status === "compacting" &&
    (agentStatus === "running" || (Number.isFinite(startedMs) && nowMs - startedMs < 15_000));

  const tone =
    data.status === "completed"
      ? theme.colors.statusSuccess
      : data.status === "compacting"
        ? theme.colors.accent
        : data.status === "interrupted"
          ? theme.colors.statusWarning
          : theme.colors.statusDanger;

  const styles = useMemo(
    () => ({
      card: {
        marginVertical: 8,
        padding: layout.compact ? 10 : 12,
        gap: 6,
        borderRadius: 10,
        borderWidth: 1,
        borderLeftWidth: 4,
        borderColor: theme.colors.border,
        borderLeftColor: tone,
        backgroundColor: theme.colors.surface1,
      },
      headerRow: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: 8,
      },
      title: {
        flex: 1,
        minWidth: 0,
        color: theme.colors.foreground,
        fontSize: 14,
        lineHeight: 20,
        fontWeight: "600" as const,
      },
      body: { color: theme.colors.foreground, fontSize: 13, lineHeight: 19 },
      muted: { color: theme.colors.foregroundMuted, fontSize: 12, lineHeight: 17 },
      retryError: { flexShrink: 1 },
      buttonRow: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        flexWrap: "wrap" as const,
        gap: 8,
        marginTop: 4,
      },
      button: {
        minHeight: layout.compact ? 36 : undefined,
        paddingHorizontal: layout.compact ? 14 : 12,
        paddingVertical: layout.compact ? 8 : 6,
        justifyContent: "center" as const,
        borderRadius: 8,
        backgroundColor: theme.colors.accent,
        alignSelf: "flex-start" as const,
      },
      buttonDisabled: {
        opacity: 0.5,
      },
      buttonText: {
        color: theme.colors.accentForeground,
        fontSize: 12,
        fontWeight: "600" as const,
      },
    }),
    [theme, layout.compact, tone],
  );

  const headline = (() => {
    switch (data.status) {
      case "compacting":
        return t(
          locale,
          data.trigger === "auto"
            ? "compaction.headline.compactingAuto"
            : "compaction.headline.compactingManual",
        );
      case "completed":
        return t(
          locale,
          data.trigger === "auto"
            ? "compaction.headline.completedAuto"
            : "compaction.headline.completedManual",
        );
      case "interrupted":
        return t(locale, "compaction.headline.interrupted");
      case "failed":
        return t(locale, "compaction.headline.failed");
    }
  })();

  const canRetry = data.status === "interrupted" || data.status === "failed";
  const compactGuard = canCompactAgentStatus(agentStatus, locale);
  const retryDisabled = retrying || !compactGuard.ok;

  const handleRetry = async () => {
    if (retryDisabled) return;
    setRetrying(true);
    setRetryError(null);
    try {
      const result = await compactNow({ agentId, locale });
      if (!result.ok) {
        setRetryError(result.message);
        toast.show(result.message, { variant: result.blocked ? "warning" : "error" });
        return;
      }
      toast.show(result.message, { variant: "success" });
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      setRetryError(msg);
      toast.error(msg);
    } finally {
      setRetrying(false);
    }
  };

  return (
    <View style={styles.card} accessibilityRole="summary">
      <View style={styles.headerRow}>
        {showSpinner ? <ActivityIndicator size="small" color={theme.colors.accent} /> : null}
        <Text style={styles.title}>{headline}</Text>
      </View>

      {data.status === "compacting" ? (
        <>
          <Text style={styles.body}>
            {t(
              locale,
              isAntigravity(data.provider)
                ? "compaction.body.compactingAntigravity"
                : "compaction.body.compactingGeneric",
            )}
          </Text>
          {data.preTokens !== null ? (
            <Text style={styles.muted}>
              {data.threshold !== null
                ? t(locale, "compaction.meta.preTokensWithThreshold", {
                    tokens: formatTokenCompact(data.preTokens),
                    threshold: formatTokenCompact(data.threshold),
                  })
                : t(locale, "compaction.meta.preTokens", {
                    tokens: formatTokenCompact(data.preTokens),
                  })}
            </Text>
          ) : null}
        </>
      ) : null}

      {data.status === "completed" ? (
        <>
          <Text style={styles.body}>
            {data.preTokens !== null
              ? t(locale, "compaction.body.completedWithTokens", {
                  tokens: formatTokenCompact(data.preTokens),
                  seconds: data.durationSec ?? 0,
                })
              : t(locale, "compaction.body.completedDurationOnly", {
                  seconds: data.durationSec ?? 0,
                })}
          </Text>
          <Text style={styles.muted}>{t(locale, "compaction.hint.syncNextTurn")}</Text>
        </>
      ) : null}

      {data.status === "interrupted" ? (
        <>
          <Text style={styles.body}>{t(locale, "compaction.body.interrupted")}</Text>
          {data.detail ? <Text style={styles.muted}>{data.detail}</Text> : null}
        </>
      ) : null}

      {data.status === "failed" ? (
        <Text style={styles.body}>{data.detail || t(locale, "compaction.body.failedFallback")}</Text>
      ) : null}

      {canRetry ? (
        <View style={styles.buttonRow}>
          <Pressable
            accessibilityRole="button"
            disabled={retryDisabled}
            style={[styles.button, retryDisabled ? styles.buttonDisabled : null]}
            onPress={() => void handleRetry()}
          >
            {retrying ? (
              <ActivityIndicator size="small" color={theme.colors.accentForeground} />
            ) : (
              <Text style={styles.buttonText}>{t(locale, "compaction.retry")}</Text>
            )}
          </Pressable>
          {retryError ? <Text style={[styles.muted, styles.retryError]}>{retryError}</Text> : null}
        </View>
      ) : null}
    </View>
  );
}
