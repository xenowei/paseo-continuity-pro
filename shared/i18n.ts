export type Locale = "en" | "zh-CN";
export type LanguageSetting = "auto" | Locale;

/**
 * Resolves the active UI locale from the user's plugin language setting and
 * the host app's locale (e.g. `client.i18n?.locale`).
 */
export function resolveLocale(
  setting: LanguageSetting | null | undefined,
  hostLocale?: string | null,
): Locale {
  if (setting === "en" || setting === "zh-CN") {
    return setting;
  }
  const normalized = (hostLocale ?? "").trim().toLowerCase();
  if (normalized === "zh" || normalized.startsWith("zh-") || normalized.startsWith("zh_")) {
    return "zh-CN";
  }
  return "en";
}

export const MESSAGES = {
  en: {
    // Brand & general
    "brand.name": "Continuity Pro",
    "brand.pillFallback": "Continuity Pro",
    "common.loading": "Loading…",
    "common.default": "Default",
    "common.defaultModel": "Default model",
    "common.defaultMode": "Default mode",
    "common.open": "Open",
    "common.noMatches": "No matches",
    "common.filterOptions": "Filter {{count}} options…",

    // Pill tooltip
    "pill.title.critical": "Continuity Pro · High ({{tokens}})",
    "pill.title.warn": "Continuity Pro · Compact ({{tokens}})",
    "pill.title.normal": "Continuity Pro · {{tokens}}",
    "pill.title.default": "Continuity Pro",
    "pill.title.compacting": "Continuity Pro · Compacting…",
    "pill.title.compactedSync": "Continuity Pro · Compacted",

    // Pill popover
    "popover.sessionSummary": "{{turns}} turns · {{tokens}} · {{idle}}",
    "popover.sessionCompactedSummary": "{{turns}} turns · {{idle}}",
    "popover.sessionContextOnly": "Context {{tokens}}",
    "popover.readingSize": "Reading session size…",
    "popover.sizeUnavailable": "Session size unavailable (you can still open a new chat)",
    "popover.criticalWarnExact":
      "Context exceeds {{criticalK}}k tokens. Continuing here will snowball full-context cost — compact in place or open a new chat now.",
    "popover.criticalWarnEst":
      "Context exceeds {{criticalK}}k tokens (est.). Continuing here will snowball full-context cost — compact in place or open a new chat now.",
    "popover.suggestNewWarn":
      "Long or idle session. Compact in place or open a new chat to avoid resending the full history.",
    "popover.compactBtn": "Compact context (/compact)",
    "popover.compactSubtext": "Stay in this chat · compress history in place",
    "popover.compactBtnCompacting": "Compacting context…",
    "popover.compactSubtextCompacting": "Wait to finish · avoid interrupting",
    "popover.compactingNotice":
      "Compacting context in place… Wait for completion before sending a new message (Antigravity usually takes 30–40s; sending early interrupts compaction).",
    "popover.compactedSyncNotice":
      "In-place compaction finished. Providers such as Antigravity refresh live token occupancy after your next message.",
    "popover.sameBtn": "New chat on same model",
    "popover.sameSubtext": "Fresh context · carry over structured handoff",
    "popover.quotaLeft": "{{provider}}: {{pct}} left ({{window}})",
    "popover.quotaUnknown": "{{provider}}: quota unknown",
    "popover.lowQuotaWarn":
      "Quota is running low. Compact the context and continue on another provider?",
    "popover.runningHint":
      "The agent is working right now. Wait for this turn to finish before compacting in place; opening a new chat leaves this one running.",
    "popover.noOtherProvider":
      "No other provider is in the fallback chain. The buttons above stay on this model.",
    "popover.targetQuotaLeft": "{{pct}} left ({{window}})",
    "popover.targetQuotaUnknown": "quota unknown",
    "popover.switchInPlace": "Switch in this chat",
    "popover.handoffInProgress": "Summarizing & opening new chat…",
    "popover.statusRunning": "Running",
    "popover.statusCompacting": "Compacting",
    "popover.statusCompacted": "Compacted",
    "popover.compactBtnShort": "Compact (/compact)",
    "popover.compactSubtextShort": "Compress in place",
    "popover.sameBtnShort": "New chat",
    "popover.sameSubtextShort": "Fresh context handoff",
    "popover.runningSingleHint":
      "Turn in progress: wait to compact in place; New chat opens alongside without interrupting.",
    "popover.fallbackHeading": "Fallback chain · switch in place",
    "popover.switchBtnShort": "Switch",
    "popover.quotaBadgeLeft": "{{pct}} left",
    "popover.quotaBadgeUnknown": "Quota unknown",
    "popover.targetQuotaInline": "{{pct}} left · {{window}}",

    // Compact action & guards
    "compact.actionTitle": "Compact context",
    "compact.actionRunning": "Compact context (session running)",
    "compact.actionInitializing": "Compact context (initializing)",
    "compact.actionClosed": "Compact context (session closed)",
    "compact.insertedToast": "Inserted /compact — press Enter to compact context",
    "compact.errRunning":
      "This session is currently running. Wait for the current turn to finish before compacting.",
    "compact.errInitializing":
      "This session is still initializing. Try compacting again in a moment.",
    "compact.errClosed": "This session is closed and cannot be compacted in place.",
    "compact.errNoAgent": "Could not identify the active session to compact.",
    "compact.errNotFound": "This session no longer exists or has been archived.",
    "compact.errCompacting":
      "Context compaction is already in progress. Wait for it to finish before starting another.",
    "compact.sentToast": "Sent /compact to compact this session's context in place.",
    "compact.sentToastAntigravity":
      "Sent /compact. Antigravity usually takes 30–40s to compact — please wait before sending a new message.",

    // Compaction timeline card
    "compaction.headline.compactingAuto": "Continuity Pro: auto-compacting context in place…",
    "compaction.headline.compactingManual": "Continuity Pro: compacting context in place…",
    "compaction.headline.completedAuto": "Continuity Pro: auto-compaction completed",
    "compaction.headline.completedManual": "Continuity Pro: compaction completed",
    "compaction.headline.interrupted": "Continuity Pro: context compaction interrupted",
    "compaction.headline.failed": "Continuity Pro: context compaction failed",
    "compaction.body.compactingAntigravity":
      "Antigravity compaction usually takes 30–40s without a native progress bar. Wait for completion before sending a new message.",
    "compaction.body.compactingGeneric":
      "Compacting this session's context in place. Wait for completion before sending a new message.",
    "compaction.meta.preTokens": "Context before compact: {{tokens}}",
    "compaction.meta.preTokensWithThreshold":
      "Context before compact: {{tokens}} (threshold {{threshold}})",
    "compaction.body.completedWithTokens": "Before compact: {{tokens}} · took {{seconds}}s",
    "compaction.body.completedDurationOnly": "Took {{seconds}}s",
    "compaction.hint.syncNextTurn":
      "Context history has been compacted. If live token usage does not drop immediately, it will sync on the next turn.",
    "compaction.body.interrupted":
      "Compaction was canceled or interrupted by a new message before finishing. Context was not compacted — retry once idle.",
    "compaction.body.failedFallback": "The provider could not complete /compact.",
    "compaction.retry": "Retry compact",

    // Session health formatting
    "health.compactingShort": "compacting…",
    "health.compactedShort": "compacted",
    "health.compactedSync": "compacted (syncs next turn)",
    "health.chars": "{{count}} chars",
    "health.charsK": "{{count}}k chars",
    "health.estTokens": "~{{value}} tokens (est.)",
    "health.estTokensShort": "~{{value}} tok",
    "health.exactTokens": "{{used}} tokens",
    "health.exactTokensWithMax": "{{used}} / {{max}} tokens",
    "health.exactTokensShort": "{{used}} tok",
    "health.postCompact": "post-compact {{est}}",
    "health.idleUnknown": "idle unknown",
    "health.activeJustNow": "active just now",
    "health.idleMinutes": "idle {{minutes}}m",
    "health.idleHours": "idle {{hours}}h",
    "health.idleHoursMinutes": "idle {{hours}}h {{minutes}}m",
    "health.warnTurns": "{{turns}} turns",
    "health.warnCritical": "{{tokens}} · new chat",
    "health.warnIdleHours": "idle {{hours}}h",
    "health.warnIdleMinutes": "idle {{minutes}}m",

    // Chain panel
    "chainPanel.heading": "Continuity Pro chain",
    "chainPanel.switchNow": "⇄ Switch to next provider now",
    "chainPanel.empty": "This agent has not been handed over to another provider.",
    "chainPanel.thisChat": " · this chat",
    "chainPanel.archived": " · archived",
    "chainPanel.openLabel": "Open {{title}}",

    // Chain editor
    "chainEditor.loading": "Loading providers...",
    "chainEditor.loadError": "Failed to load providers.",
    "chainEditor.shortWarning":
      "Warning: A fallback chain needs at least 2 providers for automatic cross-provider failover.",
    "chainEditor.addModel": "Add model",
    "chainEditor.empty": "No providers available.",
    "chainEditor.unknownProvider": "Unknown or unavailable provider",

    // Transition card
    "transition.reason.quota": "usage quota exhausted",
    "transition.reason.rate_limit": "rate limited",
    "transition.reason.overloaded": "provider overloaded",
    "transition.reason.manual": "manual handoff",
    "transition.reason.recovered": "preferred provider recovered",
    "transition.headline.creating": "Continuity Pro: switching {{from}} → {{to}}…",
    "transition.headline.created": "Continued in {{target}}",
    "transition.headline.failed": "Continuity Pro: could not create the fallback agent",
    "transition.headline.exhausted": "Continuity Pro: no fallback provider available",
    "transition.headline.halted": "Continuity Pro: automatic switching stopped",
    "transition.fallbackLabel": "fallback",
    "transition.newAgentLabel": "a new agent",
    "transition.stoppedBody": "{{from}} stopped: {{reason}}",
    "transition.newAgentHint": "New agent {{shortId}} is in this workspace's agent list.",
    "transition.openSuccessor": "Open successor chat",
    "transition.retry": "Retry on next provider",

    // Settings screen
    "settings.unreadable": "Stored settings are unreadable",
    "settings.reset": "Reset to defaults",
    "settings.section.overview": "Overview",
    "settings.overview.summary":
      "Continuity Pro monitors idle prompt caches and context growth, triggers automatic or one-click in-place /compact, hands off to a fresh same-model chat with zero-token checkpoints, and switches models in the same tab with automatic recovery. Each mounted composer pill keeps its own popover state, so the same chat open in multiple panes only opens the clicked pill's popover.",
    "settings.overview.antigravity":
      "• Antigravity, OpenCode Go & multi-model chains: Detects Antigravity Individual quota reached warnings with full reset countdowns, tracks Gemini and Claude / GPT quota buckets separately, maps OpenCode opencode-go/* models to the OpenCode Go quota source, and lets any provider add multiple ordered models.",
    "settings.overview.autoCompact":
      "• Automatic & manual /compact: Enable Auto-compact context in place below to run /compact automatically when an idle completed turn crosses your token threshold, or use the composer compact icon anytime.",
    "settings.overview.sameTab":
      "• Same-tab failover & auto recovery: Quota/rate-limit failovers and manual switches stay in the current tab, Paseo Bots background chats included. Auto-switched sessions recheck every minute and restore the highest-priority recovered model once idle; choose below whether recovery counts toward loop protection, and manual model changes reset protection counters.",
    "settings.section.language": "Language / 界面语言",
    "settings.language.label": "Interface language",
    "settings.language.hint": "Follow Paseo's app language or pin English / Simplified Chinese.",
    "settings.language.auto": "Auto (follow Paseo)",
    "settings.language.en": "English",
    "settings.language.zhCN": "简体中文",
    "settings.section.failover": "Automatic failover",
    "settings.enable.label": "Enable Continuity Pro",
    "settings.enable.hint":
      "When a turn fails on quota or rate limits (including Antigravity quota notices), switch to the next available model in the same tab and restore higher-priority models once recovered.",
    "settings.trigger.quota": "Usage quota exhausted",
    "settings.trigger.rateLimit": "Rate limited",
    "settings.trigger.overloaded": "Provider overloaded",
    "settings.trigger.overloadedHint": "Usually transient; off by default.",
    "settings.section.chain": "Fallback chain",
    "settings.chain.info":
      "Select, add multiple models for any provider, and order fallback entries. Antigravity tracks Gemini and Claude / GPT quotas and cooldowns separately, and OpenCode opencode-go/* models use the OpenCode Go quota source.",
    "settings.showPill.label": "Show Continuity Pro pill in composer",
    "settings.showPill.hint":
      "Display a quick session health, compact, and handoff pill in the chat composer bar.",
    "settings.warnQuota.label": "Warn when remaining quota drops to",
    "settings.warnQuota.option": "{{pct}}% left",
    "settings.titleBadges.label": "Provider badge in new chat titles",
    "settings.section.session": "Long session warning",
    "settings.session.info":
      "The composer pill warns when a chat stays idle past the cache window with enough turns, or when turn count or context size crosses the limit. Compact in place or open a fresh chat on the same model before resending the full history.",
    "settings.warnIdle.label": "Warn after idle",
    "settings.warnIdle.hint":
      "Also requires the minimum turns below, so a short chat left open does not warn.",
    "settings.warnIdle.option": "{{minutes}} min",
    "settings.warnIdleTurns.label": "Minimum turns before an idle warning",
    "settings.warnTurns.label": "Warn at conversation turns",
    "settings.turns.option": "{{turns}} turns",
    "settings.warnChars.label": "Warn at transcript size",
    "settings.warnChars.option": "{{charsK}}k chars (~{{tokensK}}k tok)",
    "settings.warnCritical.label": "Critical alert at context tokens",
    "settings.warnCritical.hint":
      "Highlights the pill in red and strongly urges compacting or opening a new chat to prevent high-watermark snowballing.",
    "settings.warnCritical.option": "{{tokensK}}k tokens",
    "settings.autoCompact.label": "Auto-compact context in place (/compact)",
    "settings.autoCompact.hint":
      "When context reaches the threshold below and a completed turn leaves the session idle, automatically send /compact in place (requires provider /compact support).",
    "settings.autoCompactTokens.label": "Auto-compact threshold (tokens)",
    "settings.autoCompactTokens.hint":
      "Uses host-reported context tokens when available, otherwise falls back to transcript estimate.",
    "settings.section.context": "Context transfer",
    "settings.contextMode.label": "Mode",
    "settings.contextMode.hint":
      "Automatic sends a bounded structured handoff; Full sends up to the full budget.",
    "settings.contextMode.automatic": "Automatic",
    "settings.contextMode.full": "Full transcript",
    "settings.autoBudget.label": "Automatic budget",
    "settings.charsK.option": "{{charsK}}k chars",
    "settings.autoCheckpoint.label": "Auto-save turn checkpoints",
    "settings.autoCheckpoint.hint":
      "Write a redacted progress snapshot and LATEST.md index under .paseo/continuity-pro/ after each substantive turn (0 LLM tokens).",
    "settings.summary.enableLabel": "Use LLM summary",
    "settings.summary.enableHint":
      "Condense the transcript with a separate model before handing over. Pick something cheap or local. Falls back to the plain transcript if it fails.",
    "settings.summary.providerLabel": "Summary provider",
    "settings.summary.selectProvider": "Select provider…",
    "settings.summary.modelLabel": "Summary model",
    "settings.summary.inputSizeLabel": "Transcript size sent to summarizer",
    "settings.summary.missingProvider":
      "Choose a provider, otherwise the plain transcript is used.",
    "settings.section.loop": "Loop protection",
    "settings.maxSwitches.label": "Maximum switches per chain",
    "settings.maxConsecutive.label": "Maximum consecutive switches without progress",
    "settings.recoveryCounts.label": "Count recovery switches as automatic switches",
    "settings.recoveryCounts.hint":
      "When a higher-priority model recovers and the chat switches back automatically, count it toward the per-chain limit, the no-progress consecutive limit, and the host-wide failover window. Turn off to keep automatic recovery outside those limits.",
  },
  "zh-CN": {
    // Brand & general
    "brand.name": "Continuity Pro",
    "brand.pillFallback": "Continuity Pro",
    "common.loading": "正在加载…",
    "common.default": "默认",
    "common.defaultModel": "默认模型",
    "common.defaultMode": "默认模式",
    "common.open": "打开",
    "common.noMatches": "无匹配项",
    "common.filterOptions": "筛选 {{count}} 个选项…",

    // Pill tooltip
    "pill.title.critical": "Continuity Pro · 高水位 ({{tokens}})",
    "pill.title.warn": "Continuity Pro · 建议压缩 ({{tokens}})",
    "pill.title.normal": "Continuity Pro · {{tokens}}",
    "pill.title.default": "Continuity Pro",
    "pill.title.compacting": "Continuity Pro · 正在原地压缩…",
    "pill.title.compactedSync": "Continuity Pro · 上下文已压缩",

    // Pill popover
    "popover.sessionSummary": "当前会话 {{turns}} 轮 · {{tokens}} · {{idle}}",
    "popover.sessionCompactedSummary": "当前会话 {{turns}} 轮 · {{idle}}",
    "popover.sessionContextOnly": "当前上下文 {{tokens}}",
    "popover.readingSize": "正在读取当前会话体量…",
    "popover.sizeUnavailable": "暂无法读取会话体量（仍可直接开新窗继续）",
    "popover.criticalWarnExact":
      "上下文已超 {{criticalK}}k token，继续发送将按高水位滚雪球，强烈建议立刻原地压缩或换新窗！",
    "popover.criticalWarnEst":
      "上下文已超 {{criticalK}}k token（估），继续发送将按高水位滚雪球，强烈建议立刻原地压缩或换新窗！",
    "popover.suggestNewWarn":
      "会话偏长或已久置，缓存可能已过期。建议先原地压缩或开新窗继续，避免整段原价重算。",
    "popover.compactBtn": "原地压缩上下文（/compact）",
    "popover.compactSubtext": "留在当前窗口 · 原地压缩历史上下文",
    "popover.compactBtnCompacting": "正在压缩上下文…",
    "popover.compactSubtextCompacting": "请等待完成 · 避免中途打断",
    "popover.compactingNotice":
      "正在原地压缩上下文… 请等待完成后再发送新消息（Antigravity 通常需要 30–40 秒，中途发消息会打断压缩）。",
    "popover.compactedSyncNotice":
      "本次原地压缩已完成，Antigravity 等通道会在你发送下一条消息后刷新实时 token 数值。",
    "popover.sameBtn": "同模型开新窗继续",
    "popover.sameSubtext": "清空上下文 · 携带结构化交接单零冷读续跑",
    "popover.quotaLeft": "{{provider}}：剩余 {{pct}}（{{window}}）",
    "popover.quotaUnknown": "{{provider}}：额度未知",
    "popover.lowQuotaWarn": "当前通道额度告急，要压缩上下文并切换到备用通道吗？",
    "popover.runningHint":
      "当前会话正在运行中。原地压缩需等本轮结束；直接开新窗继续不会打断当前窗口。",
    "popover.noOtherProvider": "备用链路中没有其他通道，上方按钮均保持当前模型。",
    "popover.targetQuotaLeft": "剩余 {{pct}}（{{window}}）",
    "popover.targetQuotaUnknown": "额度未知",
    "popover.switchInPlace": "在当前会话切换",
    "popover.handoffInProgress": "正在摘要并创建新窗，请稍候…",
    "popover.statusRunning": "运行中",
    "popover.statusCompacting": "压缩中",
    "popover.statusCompacted": "已压缩",
    "popover.compactBtnShort": "原地压缩",
    "popover.compactSubtextShort": "当前窗 /compact",
    "popover.sameBtnShort": "同模型新窗",
    "popover.sameSubtextShort": "交接单零冷读继续",
    "popover.runningSingleHint": "当前回合运行中：原地压缩需等本轮结束，同模型新窗不会打断当前会话。",
    "popover.fallbackHeading": "备用链路 · 原标签切换",
    "popover.switchBtnShort": "切换",
    "popover.quotaBadgeLeft": "剩余 {{pct}}",
    "popover.quotaBadgeUnknown": "额度未知",
    "popover.targetQuotaInline": "剩余 {{pct}} · {{window}}",

    // Compact action & guards
    "compact.actionTitle": "压缩上下文",
    "compact.actionRunning": "压缩上下文（会话运行中）",
    "compact.actionInitializing": "压缩上下文（初始化中）",
    "compact.actionClosed": "压缩上下文（会话已关闭）",
    "compact.insertedToast": "已填入 /compact，请按回车确认压缩上下文",
    "compact.errRunning": "当前会话正在运行中，请等待本轮结束后再压缩上下文。",
    "compact.errInitializing": "当前会话仍在初始化，请稍后再试。",
    "compact.errClosed": "当前会话已关闭，无法原地压缩上下文。",
    "compact.errNoAgent": "未找到当前活动会话，无法压缩上下文。",
    "compact.errNotFound": "当前会话不存在或已归档，无法压缩上下文。",
    "compact.errCompacting": "上下文正在压缩中，请等待本次压缩完成。",
    "compact.sentToast": "已发送 /compact，正在当前窗口原地压缩上下文。",
    "compact.sentToastAntigravity":
      "已发送 /compact，Antigravity 通常需 30–40 秒完成压缩，请等待完成以免中途打断。",

    // Compaction timeline card
    "compaction.headline.compactingAuto": "Continuity Pro：正在自动原地压缩上下文…",
    "compaction.headline.compactingManual": "Continuity Pro：正在原地压缩上下文…",
    "compaction.headline.completedAuto": "Continuity Pro：已完成自动原地压缩",
    "compaction.headline.completedManual": "Continuity Pro：已完成原地压缩",
    "compaction.headline.interrupted": "Continuity Pro：上下文压缩已被打断",
    "compaction.headline.failed": "Continuity Pro：上下文压缩失败",
    "compaction.body.compactingAntigravity":
      "Antigravity 压缩通常需要 30–40 秒，且时间线无原生进度提示；请等待完成后再发消息，以免打断。",
    "compaction.body.compactingGeneric":
      "正在原地压缩当前窗口上下文，请等待完成后再发消息，以免打断。",
    "compaction.meta.preTokens": "压缩前上下文：{{tokens}}",
    "compaction.meta.preTokensWithThreshold":
      "触发时上下文：{{tokens}}（阈值 {{threshold}}）",
    "compaction.body.completedWithTokens": "压缩前 {{tokens}} · 耗时 {{seconds}} 秒",
    "compaction.body.completedDurationOnly": "耗时 {{seconds}} 秒",
    "compaction.hint.syncNextTurn":
      "底层上下文已压缩；若胶囊条 token 数值未立即回落，将在下一轮对话后自动同步。",
    "compaction.body.interrupted":
      "压缩在完成前被取消或被新消息打断，原上下文未被压缩。可在会话空闲后重新压缩。",
    "compaction.body.failedFallback": "当前通道未能完成 /compact 压缩。",
    "compaction.retry": "重新压缩",

    // Session health formatting
    "health.compactingShort": "压缩中…",
    "health.compactedShort": "已压缩",
    "health.compactedSync": "已压缩（下轮同步 token）",
    "health.chars": "{{count}} 字",
    "health.charsK": "{{count}}k 字",
    "health.estTokens": "约 {{value}} token（估）",
    "health.estTokensShort": "~{{value}} tok",
    "health.exactTokens": "{{used}} token",
    "health.exactTokensWithMax": "{{used}} / {{max}} token",
    "health.exactTokensShort": "{{used}} tok",
    "health.postCompact": "压缩后{{est}}",
    "health.idleUnknown": "闲置未知",
    "health.activeJustNow": "刚刚活跃",
    "health.idleMinutes": "闲置 {{minutes}} 分钟",
    "health.idleHours": "闲置 {{hours}} 小时",
    "health.idleHoursMinutes": "闲置 {{hours}} 小时 {{minutes}} 分",
    "health.warnTurns": "{{turns}} 轮",
    "health.warnCritical": "{{tokens}} · 建议换窗",
    "health.warnIdleHours": "闲置 {{hours}}h",
    "health.warnIdleMinutes": "闲置 {{minutes}}m",

    // Chain panel
    "chainPanel.heading": "Continuity Pro 链路",
    "chainPanel.switchNow": "⇄ 立即切换到下一个通道",
    "chainPanel.empty": "当前会话尚未交接给其他通道。",
    "chainPanel.thisChat": " · 当前窗口",
    "chainPanel.archived": " · 已归档",
    "chainPanel.openLabel": "打开 {{title}}",

    // Chain editor
    "chainEditor.loading": "正在加载通道列表…",
    "chainEditor.loadError": "加载通道列表失败。",
    "chainEditor.shortWarning": "提示：自动跨通道接力至少需要在备用链路中启用 2 个通道。",
    "chainEditor.addModel": "添加模型",
    "chainEditor.empty": "暂无可用通道。",
    "chainEditor.unknownProvider": "未知或不可用的通道",

    // Transition card
    "transition.reason.quota": "额度已耗尽",
    "transition.reason.rate_limit": "触发限流",
    "transition.reason.overloaded": "服务过载",
    "transition.reason.manual": "手动继续",
    "transition.reason.recovered": "优先通道已恢复",
    "transition.headline.creating": "Continuity Pro：正在切换 {{from}} → {{to}}…",
    "transition.headline.created": "已在 {{target}} 中继续",
    "transition.headline.failed": "Continuity Pro：创建接力会话失败",
    "transition.headline.exhausted": "Continuity Pro：无可用备用通道",
    "transition.headline.halted": "Continuity Pro：已停止自动切换",
    "transition.fallbackLabel": "备用通道",
    "transition.newAgentLabel": "新会话",
    "transition.stoppedBody": "{{from}} 已停止：{{reason}}",
    "transition.newAgentHint": "新会话 {{shortId}} 已加入当前工作区的会话列表。",
    "transition.openSuccessor": "打开接力会话",
    "transition.retry": "重试下一个通道",

    // Settings screen
    "settings.unreadable": "已保存的设置无法读取",
    "settings.reset": "恢复默认设置",
    "settings.section.overview": "功能简介",
    "settings.overview.summary":
      "Continuity Pro 监测会话冷缓存与上下文膨胀，支持自动与一键原地压缩上下文（/compact）、同模型零冷读开新窗继续及零 Token 自动快照，并支持在当前标签页内切换备用模型并在恢复后自动切回。每个输入框胶囊条独立持有弹层状态，同一会话在多个分栏中打开时只会弹出被点击的那一个弹层。",
    "settings.overview.antigravity":
      "• Antigravity、OpenCode Go 与多模型链路：自动识别 Antigravity 的 Individual quota reached 告警与完整重置倒计时、独立隔离 Gemini 与 Claude / GPT 配额冷却，支持将 OpenCode 下的 opencode-go/* 模型精准关联到 OpenCode Go 额度源，且任意通道均可添加多个模型并独立排序。",
    "settings.overview.autoCompact":
      "• 自动与手动原地压缩：开启下方「自动原地压缩上下文（/compact）」后，对话完成且空闲并达到 Token 阈值时会自动发送 /compact；也可随时点击输入框压缩图标手动触发。",
    "settings.overview.sameTab":
      "• 同标签切换与自动回切：额度耗尽或限流触发的自动切换与手动切换均在原标签完成（含 Paseo Bots 后台工作区会话）；仅插件自动切换的会话每分钟巡检一次，高优先级模型恢复后自动切回。可在防死循环保护中设置自动回切是否计入切换次数；手动修改模型会重置保护计数。",
    "settings.section.language": "Language / 界面语言",
    "settings.language.label": "界面语言",
    "settings.language.hint": "自动跟随 Paseo 语言，或手动锁定英文 / 简体中文。",
    "settings.language.auto": "自动跟随 Paseo",
    "settings.language.en": "English",
    "settings.language.zhCN": "简体中文",
    "settings.section.failover": "自动接力",
    "settings.enable.label": "启用 Continuity Pro",
    "settings.enable.hint":
      "当回合因额度耗尽或限流失败（含 Antigravity 配额告警）时，在当前标签页原地切换至下一个可用模型，并在高优先级模型恢复后自动切回。",
    "settings.trigger.quota": "额度耗尽时触发",
    "settings.trigger.rateLimit": "触发限流时触发",
    "settings.trigger.overloaded": "服务过载时触发",
    "settings.trigger.overloadedHint": "通常为瞬时波动，默认关闭。",
    "settings.section.chain": "备用链路",
    "settings.chain.info":
      "勾选、为任意通道添加多个模型并排序备用顺序；Antigravity 的 Gemini 与 Claude / GPT 各自独立计算额度与冷却，OpenCode 下的 opencode-go/* 模型自动关联 OpenCode Go 额度源。",
    "settings.showPill.label": "在输入框显示 Continuity Pro 胶囊条",
    "settings.showPill.hint": "在输入框上方显示会话体量预警、原地压缩与一键继续入口。",
    "settings.warnQuota.label": "剩余额度预警阈值",
    "settings.warnQuota.option": "剩余 {{pct}}%",
    "settings.titleBadges.label": "新会话标题附带通道徽标",
    "settings.section.session": "长会话与冷缓存预警",
    "settings.session.info":
      "当会话闲置超过缓存窗口且达到一定轮次，或轮次与体量触达阈值时，胶囊条会高亮提醒。发下一条前先原地压缩或同模型换新窗，避免整段冷读重算。",
    "settings.warnIdle.label": "闲置预警时长",
    "settings.warnIdle.hint": "需同时满足下方最少轮次，避免刚开不久的短对话误报。",
    "settings.warnIdle.option": "{{minutes}} 分钟",
    "settings.warnIdleTurns.label": "闲置预警最少轮次",
    "settings.warnTurns.label": "对话轮次预警阈值",
    "settings.turns.option": "{{turns}} 轮",
    "settings.warnChars.label": "对话体量预警阈值",
    "settings.warnChars.option": "{{charsK}}k 字（约 {{tokensK}}k tok）",
    "settings.warnCritical.label": "高水位红灯预警（Token）",
    "settings.warnCritical.hint":
      "达到后胶囊条标红，强烈建议立刻压缩或开新窗，防止高水位滚雪球烧额度。",
    "settings.warnCritical.option": "{{tokensK}}k token",
    "settings.autoCompact.label": "自动原地压缩上下文（/compact）",
    "settings.autoCompact.hint":
      "当上下文达到下方阈值、回合正常结束且会话空闲时，自动在当前窗口发送 /compact 原地压缩（需当前通道支持 /compact）。",
    "settings.autoCompactTokens.label": "自动压缩触发阈值（Token）",
    "settings.autoCompactTokens.hint":
      "优先使用宿主上报的上下文 Token，未上报时回退为对话体量估算。",
    "settings.section.context": "上下文交接",
    "settings.contextMode.label": "交接模式",
    "settings.contextMode.hint":
      "自动模式输出单次可读的结构化交接单；完整模式按完整预算发送。",
    "settings.contextMode.automatic": "自动（低噪精简）",
    "settings.contextMode.full": "完整转录",
    "settings.autoBudget.label": "自动模式字符预算",
    "settings.charsK.option": "{{charsK}}k 字",
    "settings.autoCheckpoint.label": "每轮自动保存进度快照",
    "settings.autoCheckpoint.hint":
      "每轮实质性交互后 0 Token 自动落盘脱敏快照与 LATEST.md 索引至 .paseo/continuity-pro/。",
    "settings.summary.enableLabel": "启用独立模型长总结",
    "settings.summary.enableHint":
      "交接前用单独的轻量或本地模型先做摘要，失败或超时自动回退纯结构化转录。",
    "settings.summary.providerLabel": "摘要通道",
    "settings.summary.selectProvider": "选择通道…",
    "settings.summary.modelLabel": "摘要模型",
    "settings.summary.inputSizeLabel": "送给摘要模型的最大字符数",
    "settings.summary.missingProvider": "请先选择摘要通道，否则将自动回退为纯结构化转录。",
    "settings.section.loop": "防死循环保护",
    "settings.maxSwitches.label": "单条链路最大自动切换次数",
    "settings.maxConsecutive.label": "无进展连续切换上限",
    "settings.recoveryCounts.label": "高优先级模型恢复后自动切回计入自动切换次数",
    "settings.recoveryCounts.hint":
      "开启后，自动切回高优先级模型会计入单条链路切换次数、无进展连续切换次数和主机 10 分钟切换窗口，并受防死循环保护约束；关闭则不计入。",
  },
} as const;

export type MessageKey = keyof typeof MESSAGES.en;

export function t(
  locale: Locale,
  key: MessageKey,
  params?: Readonly<Record<string, string | number>>,
): string {
  const table = MESSAGES[locale] ?? MESSAGES.en;
  let text: string = table[key] ?? MESSAGES.en[key];
  if (params) {
    for (const [name, value] of Object.entries(params)) {
      text = text.replaceAll(`{{${name}}}`, String(value));
    }
  }
  return text;
}
