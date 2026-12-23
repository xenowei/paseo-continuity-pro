# Continuity Pro

Continuity Pro monitors Paseo agent session health, warns before idle prompt caches expire or contexts grow large, provides automatic and one-click in-place `/compact`, opens zero-cold-read same-model handoff chats on demand, saves zero-token turn checkpoints to the workspace, and switches providers or models in the same tab (including Antigravity and OpenCode Go quota tracking and multi-model chains) with automatic priority recovery.

## How it works

Continuity Pro runs a client UI inside the Paseo app and a background handler in the Paseo daemon.

- **Session health and composer controls**: A composer pill tracks the active provider's tightest model-scoped quota window, host-reported context window occupancy (falling back to transcript character estimates when host usage is absent), turn count, and idle duration since the last completed turn. When idle time, turn count, transcript size, or critical token thresholds are exceeded, the pill highlights the warning so you can act before resending a cold full context. A composer toolbar action sends `/compact` in place when the session is idle. Agents in background workspaces (including Paseo Bots chats) are included, so their composer pills and chain member panels work too. Each mounted pill keeps its own popover open state and trigger anchor, so a chat visible in multiple panes opens only the clicked pill’s popover without duplicates.
- **Automatic and manual in-place `/compact` with compaction cards**: When **Auto-compact context in place** is enabled, after each completed turn left idle with no queued follow-up messages, Continuity Pro checks live host `contextTokens` (falling back to transcript estimates) against `autoCompactTokens` (default `250,000`) and sends `/compact` in place. Guard rails skip failed, active, queued, `/compact`, compaction, or error turns and enforce a 10-minute / 2-user-turn retry backoff. Each automatic or manual compaction appends a `continuity-pro-compaction` timeline status card showing compacting, completed, interrupted, or failed state (with a retry button on failure or interruption), and suppresses stale high-watermark warnings after a completed compaction until host `lastUsage` refreshes on the next turn.
- **Antigravity, OpenCode Go quota support & multi-model chains**: Continuity Pro detects Antigravity `Individual quota reached` notices (across turn errors, notifications, or short assistant status lines) and parses full reset countdowns (`Resets in XhYmZs`) into cooldown timers while tracking `Gemini` and `Claude / GPT` quota buckets independently. OpenCode models prefixed with `opencode-go/` automatically map to Paseo's `opencode-go` usage source for pill/popover quota display and 0%-quota failover skipping, without leaking unrelated OpenCode or multi-account sources (such as `opencode/*` or `magpie/*`). Any provider in the fallback chain supports adding and ordering multiple models; known-exhausted or cooling-down entries are skipped cleanly without counting against the switch circuit breaker.
- **Same-tab failover & automatic priority recovery**: When a turn hits quota or rate limits (or provider overload if enabled), Continuity Pro keeps the same Paseo chat and tab and switches to the next ready fallback model in place via Paseo's native switching RPCs. A background check runs every 60 seconds and automatically restores the highest-priority recovered target in place once an auto-switched chat is idle. By default recovery switches count toward loop protection (`recoveryCountsAsSwitch: true`), and the setting can turn that counting off. Manual switches clear automatic recovery tracking so user choices are preserved; changing the model/provider directly in Paseo's native UI resets the loop-protection counters and exhausted latch.
- **Same-model fresh chat handoff**: From the composer pill popover, **New chat on same model** extracts a structured, secret-redacted handoff from the current timeline, writes it under `.paseo/continuity-pro/` (self-ignored by Git), and opens a new agent in the same workspace preserving the live provider, model, mode, and thinking setting.
- **Structured extraction and optional summary**: Handoffs lift original and latest user requests, modified files, the latest task list, deduplicated failed or blocked actions, sub-agent or review verdicts, and numbered choice menus awaiting user confirmation, while stripping intermediate tool noise. In automatic mode, handoffs degrade across ten tiers to stay within single-read caps (30,000 characters, 44,000 UTF-8 bytes, and 600 lines). If **Use LLM summary** is enabled, a separate configured provider condenses up to the configured input budget (default 120,000 characters) and places the summary ahead of up to 28,000 characters of verbatim tail; any summary failure falls back to the structured transcript.
- **Automatic turn checkpoints**: After each substantive turn, the daemon writes a redacted Markdown checkpoint under `.paseo/continuity-pro/checkpoints/` and updates `.paseo/continuity-pro/LATEST.md` (keeping up to 15 sessions from the last 7 days) without calling any LLM.

## Setup

- **Paseo version**: Requires Paseo `>=0.21.0`. Provider catalog reads accept both full `entries` and the compact `compactSnapshot.entries` shape returned by Paseo 0.22.3's wire-mode plugin runtime.
- **Operating systems**: Works on macOS, Linux, and Windows.
- **Providers and accounts**: Uses providers already configured and authenticated in Paseo. Automatic failover requires at least two ready entries in the fallback chain (such as Antigravity Gemini and Claude/GPT models, Codex, Claude, or OpenCode). Same-model fresh chat handoffs, automatic and manual in-place `/compact`, session health warnings, and automatic checkpoints work with a single provider.
- **Settings**: Open **Settings → Plugins → Continuity Pro** to view the localized plugin overview, set the interface language (`auto`, `en`, or `zh-CN`), configure automatic in-place `/compact` thresholds, arrange multi-model fallback chains, adjust idle/size/critical thresholds, toggle auto-checkpoints, or configure an optional summarizer model.
- **Manual triggers**: Use the composer pill, the in-place compact composer button, the `/continuity-pro` slash command, or Command Center actions (localized automatically to match Paseo's language).

## Capabilities, settings, data access, permissions, and limitations

### Capabilities

- Composer pill showing model-scoped remaining quota, session health, and handoff/compact actions, with per-mount popover state so a chat open in multiple panes opens only the clicked pill’s popover.
- Composer toolbar button to trigger in-place `/compact` safely (blocked while the session is running, initializing, or closed).
- Opt-in automatic post-turn in-place `/compact` with threshold configuration and collision/backoff guards.
- Antigravity `Individual quota reached` countdown detection with separate `Gemini` vs `Claude / GPT` quota cooldown buckets, plus automatic `opencode-go/*` mapping to Paseo's `opencode-go` usage source.
- Multi-model fallback chains for any provider with same-tab native failover, skip-on-exhausted selection, minute-by-minute automatic recovery for auto-switched sessions, configurable recovery-switch counting (`recoveryCountsAsSwitch`), and automatic reset of loop-protection counters after native manual model changes. Composer pills cover background-workspace agents such as Paseo Bots chats.
- Workspace panel (**Continuity Pro chain** / **Continuity Pro 链路**) listing linked same-model handoff chats.
- Timeline transition cards (`continuity-pro-transition`) with same-tab switch status, successor navigation, and retry actions, plus compaction status cards (`continuity-pro-compaction`) tracking compacting, completed, interrupted, and failed `/compact` runs with one-click retry and post-compaction stale-usage warning suppression.
- Localized slash command (`/continuity-pro`) and Command Center actions, plus localized Settings overview and controls.
- Daemon `agent.turn.after` hook for health tracking, automatic checkpoints, quota/rate-limit failover, and automatic `/compact`.

### Settings

- `language` (`auto`, `en`, or `zh-CN`, default `auto`): Interface language. Follows Paseo's locale in `auto` mode, or pins English or Simplified Chinese.
- `enabled` (default `true`): Master toggle for automatic failover, automatic priority recovery, and composer pill visibility.
- `triggers` (`quota: true`, `rateLimit: true`, `overloaded: false`): Failure classes that trigger automatic failover.
- `chain`: Ordered list of fallback entries (`provider`, optional `model`, `modeId`, `thinkingOptionId`); supports multiple models per provider.
- `contextMode` (`automatic` or `full`, default `automatic`) and `budgets` (`automaticChars: 30000`, `fullChars: 200000`).
- `summary` (`enabled: false`, `provider: null`, `model: null`, `inputChars: 120000`, `timeoutSeconds: 180`): Optional helper model for condensing long same-model handoffs.
- `autoCheckpoint` (default `true`): Automatically write turn checkpoints and `LATEST.md` under `.paseo/continuity-pro/`.
- `warnAtRemainingPct` (default `15`), `warnIdleMinutes` (default `20`), `warnIdleMinTurns` (default `4`), `warnTurnCount` (default `30`), `warnTimelineChars` (default `120000`), `warnCriticalTokens` (default `250000`).
- `autoCompact` (default `false`), `autoCompactTokens` (default `250000`, range `30000`–`1000000`): Opt-in switch and token threshold to automatically send `/compact` in place after a completed turn when idle.
- `maxSwitchesPerChain` (default `3`), `maxConsecutiveFailovers` (default `2`), `recoveryCountsAsSwitch` (default `true`), `cooldownMinutes` (`quota: 60`, `rateLimit: 5`), `includeSubagents` (default `false`), `titleBadges` (default `true`), `showComposerPill` (default `true`).

### Data access and where data is sent

- **Local reads**: Reads agent metadata, host-reported `lastUsage`, provider catalog/usage snapshots, and canonical agent timelines from the local Paseo daemon. For in-place provider/model switching, it also reads `paseo.pid` (normalized to loopback when bound to `0.0.0.0` or `[::]`) and `local-credential` inside `PASEO_HOME` / `~/.paseo` to invoke Paseo's native client RPCs (`switchAgentProvider`, `setAgentModel`, `setAgentMode`, `setAgentThinkingOption`, `sendAgentMessage`).
- **Local writes**: Writes redacted handoff files, turn checkpoints, `LATEST.md`, and a self-ignoring `.gitignore` (`*`) inside `<workspace>/.paseo/continuity-pro/`. An optional diagnostic file (`shadow-health.jsonl`) is disabled by default and written only when `PASEO_CONTINUITY_DEBUG_SHADOW=1` is explicitly set in the daemon environment.
- **Outbound transmissions**: Continuity Pro does not contact any third-party service of its own. Redacted conversation excerpts are sent only to providers you configure in Paseo: (1) to your selected summarizer provider/model when **Use LLM summary** is enabled, and (2) to the target provider/model when you trigger **New chat on same model**. Same-tab failover continues on the configured fallback provider/model using Paseo's conversation context.
- **Secret redaction**: Common API key, token, and `Bearer` patterns are masked with `[REDACTED]` before writing checkpoints, handoffs, or summaries.

### Permissions and limitations

- Paseo plugins run as trusted, unsandboxed code with access to the daemon filesystem, `~/.paseo` local daemon credentials, and Paseo APIs.
- Automatic failover and manual provider/model switches update the active chat in place; only **New chat on same model** creates a new agent chat in the workspace to reset context.
- In-place `/compact` (both manual and automatic) relies on the active provider supporting the `/compact` command.
- Context window occupancy uses authoritative host `lastUsage` when provided by the backend and falls back to character-based estimation otherwise.
- In-memory failover cooldowns, automatic recovery tracking, session health caches, and auto-compact backoffs reset on daemon restart or plugin reload; durable chain links remain in agent labels (`continuity-pro.*`).
- When installed from Git, Paseo runs the declared preparation step (`npm ci --omit=dev --ignore-scripts`) against the committed `package-lock.json` solely to install `@getpaseo/client` for same-tab native provider and model switching.
