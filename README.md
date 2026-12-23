# Continuity Pro

> Forked and extended from [hibyezero/paseo-continuity-plus](https://github.com/hibyezero/paseo-continuity-plus) (MIT), which builds on [keefeere/paseo-continuity](https://github.com/keefeere/paseo-continuity) (MIT).

Session-health guardrails, automatic & one-click in-place `/compact`, zero-cold-read same-model handoffs, automatic zero-token turn checkpoints, and same-tab failover & automatic recovery (with Antigravity & OpenCode Go quota tracking and multi-model fallback chains) for [Paseo](https://paseo.sh).

## What's new in Continuity Pro (over Continuity Plus)

1. **Antigravity & OpenCode Go quota support**

   Detects `Individual quota reached` warnings (across turn errors, notifications, and short assistant messages) and parses full reset countdowns (`Resets in XhYmZs`) into cooldown timers while keeping `Gemini` and `Claude / GPT` quota buckets isolated. OpenCode models prefixed with `opencode-go/` automatically map to Paseo's `opencode-go` usage source for pill/popover quota display and 0%-quota failover skipping without leaking to unrelated `opencode/*` or `magpie/*` models.
2. **Opt-in automatic in-place `/compact` & compaction timeline cards**

   Adds an opt-in `autoCompact` switch and `autoCompactTokens` threshold (default `250k` tokens) to run `/compact` automatically after an idle completed turn, guarded by active-turn, message-queue, error/compact-turn, and retry-backoff checks. Both automatic and manual `/compact` runs render `continuity-pro-compaction` timeline status cards (compacting, completed, interrupted, failed with one-click retry) and suppress stale high-watermark warnings right after compaction until host `lastUsage` updates.
3. **Same-tab native failover & minute-by-minute auto recovery**

   Automatic failover and manual provider/model switches update the active chat in the same Paseo tab (`paseo >= 0.21.0`). Auto-switched sessions recheck every 60 seconds and restore the highest-priority recovered target once idle, while manual switches clear automatic recovery tracking.
4. **Multi-model fallback chains for any provider**

   Any provider can be added multiple times with independently ordered models. Automatic failover skips entries with known 0% quota or active cooldowns without counting skipped candidates against the switch limit.
5. **Live localized overview, compact mobile UI & Paseo contributions**

   Adds a bilingual Settings **Overview / 功能简介** card, redesigned 3-section composer pill popover, full compact/mobile bottom-sheet layout adaptation (`layout.compact` with Paseo `ScrollView`/`TextInput`), and live-localized panel, Command Center, and `/continuity-pro` slash command labels that follow Paseo's language (`en` / `zh-CN`).
6. **Paseo Bots background chats & loop-protection controls**

   Composer pills and chain lookups now include agents in background workspaces such as Paseo Bots chats. Loop protection adds a **Count recovery switches as automatic switches** toggle (default on) so automatic priority recovery can count toward per-chain, no-progress, and host-wide limits; changing the model/provider directly in Paseo's native UI resets the protection counters and exhausted latch.
7. **Isolated composer popovers across panes**

   Composer pills use Paseo's declarative per-mount pill slot (`addComposerPillItem` + `ComposerPill`), so every mounted pill owns its popover open state and trigger anchor. When the same conversation is visible in multiple panes, clicking a pill opens only one popover anchored to that pill — no duplicate popovers and no top-left ghost popover.
8. **Paseo 0.22.3 wire snapshot compatibility**

   Provider snapshots now handle Paseo's compact "wire" responses (`compactSnapshot.entries`) in addition to full `entries`, so the fallback-chain editor, summarizer provider picker, and automatic failover all read the live provider catalog on Paseo 0.22.3+ without showing "No providers available" or "Unknown or unavailable provider" for valid chain entries.

## Inherited capabilities from Continuity Plus & Continuity

1. **20-minute idle cache-expiry warnings + authoritative context tracking**  
   Prompt caches typically expire after brief idle breaks, turning the next message into a full cold-read of your entire context window. Continuity Pro defaults to warning after **20 minutes idle** (once a chat reaches **4+ turns**), tracks authoritative host-reported `contextWindowUsedTokens` (falling back to transcript estimates when unavailable), and flags critical red alerts at **250k tokens** so you never accidentally snowball a massive cold context.
2. **Zero-cold-read same-model fresh chat handoffs**  
   One click on **New chat on same model** opens a fresh chat in the same workspace preserving your live provider, model, mode, and thinking level — carrying over a compact redacted handoff instead of replaying a bloated cold history. Works even with a single provider configured and does not consume your automatic failover circuit-breaker budget.
3. **10-tier structured low-noise extraction**  
   Instead of dumping raw tool logs, the handoff builder lifts lifelines into dedicated sections: original & latest user requests, modified files (including batch edit tools), latest task list (`todo` / `update_steps`), deduplicated failed or hook-blocked actions, sub-agent/review verdicts, and awaiting-user-choice menus (so the successor never redoes already-answered work). In automatic mode, it degrades across 10 tiers to guarantee single-read caps (`<= 30,000` chars, `<= 44,000` UTF-8 bytes, `<= 600` lines).
4. **Optional 120k adaptive LLM summary + 28k verbatim tail**  
   Enable **Use LLM summary** with a fast/cheap or local helper model to condense up to **120,000 characters** (configurable up to 400k) without dropping key numbers, file paths, or rejected approaches, placed right above a generous **28,000-character verbatim tail**. Any timeout or error transparently falls back to the structured transcript.
5. **Zero-token automatic per-turn checkpoints (`LATEST.md`)**  
   After every substantive turn, Continuity Pro writes a redacted Markdown checkpoint under `.paseo/continuity-pro/checkpoints/` and refreshes `.paseo/continuity-pro/LATEST.md` (rolling 7-day window, up to 15 sessions, self-ignored via `.gitignore`). Resume seamlessly after disconnects, restarts, or manual chat switches at **0 LLM token cost**.
6. **One-click in-place `/compact`, model-scoped quotas & failover circuit breakers**

   A dedicated composer toolbar button triggers `/compact` in place with active-turn collision guards (`running` / `initializing` / `closed`). Multi-family providers match quota windows to the active model family (preventing false 0% alarms from unrelated buckets), backed by failover cooldowns, circuit breakers, timeline transition cards, and the **Continuity Pro chain** workspace panel.

## Coexistence with upstream plugins

Continuity Pro is fully isolated (`id: "continuity-pro"`) so it can coexist alongside both upstream `paseo-continuity` and `paseo-continuity-plus` without collisions:

- Separate RPC namespace (`continuity-pro.*`), labels (`continuity-pro.*`), timeline item kinds (`continuity-pro-transition`, `continuity-pro-compaction`), slash command (`/continuity-pro`), workspace panel (`continuity-pro-chain`), composer items, and query keys.
- Separate workspace storage directory (`.paseo/continuity-pro/`).

## Install

Requires Paseo `>=0.21.0`. Enable plugins under **Settings → Plugins**, then install from GitHub or a local checkout:

```bash
paseo plugin install git:xenowei/paseo-continuity-pro
# Or from a local directory checkout:
paseo plugin install /absolute/path/to/paseo-continuity-pro
```

> Plugins are trusted, unsandboxed code. Continuity Pro runs in the Paseo daemon to read timelines, write redacted files under `<workspace>/.paseo/continuity-pro/`, and create successor agents in the same workspace.

## Configuration

Open **Settings → Plugins → Continuity Pro**. The UI supports **English** and **Simplified Chinese** (`Auto (follow Paseo)` by default, or pinned manually at the top of the settings page).

| Setting | Default | Description |
| --- | --- | --- |
| `language` | `auto` | Interface language: `auto` (follow Paseo app locale), `en` (English), or `zh-CN` (Simplified Chinese) |
| `enabled` | `true` | Enable automatic failover and composer pill |
| `triggers.quota` / `rateLimit` / `overloaded` | `true` / `true` / `false` | Failure classes that trigger automatic cross-provider failover |
| `chain` | `codex:auto`, `claude:default` | Ordered fallback provider chain with optional model/mode/thinking overrides |
| `showComposerPill` | `true` | Show session health, quota, and handoff pill in the composer |
| `warnAtRemainingPct` | `15` | Warn in the pill when tightest model-scoped quota drops to or below this percentage |
| `warnIdleMinutes` | `20` | Warn after this many idle minutes (helps avoid expired prompt-cache cold reads) |
| `warnIdleMinTurns` | `4` | Minimum user turns before the idle warning activates |
| `warnTurnCount` | `30` | Warn when turn count reaches this threshold |
| `warnTimelineChars` | `120000` | Warn when transcript size (or equivalent tokens) reaches this threshold |
| `warnCriticalTokens` | `250000` | Red critical alert urging immediate compact or new chat |
| `autoCompact` | `false` | Automatically send `/compact` in place after a completed turn when idle and over `autoCompactTokens` |
| `autoCompactTokens` | `250000` | Context token threshold for automatic in-place `/compact` |
| `contextMode` | `automatic` | `automatic` (30k single-read cap) or `full` (up to 200k chars) |
| `autoCheckpoint` | `true` | Auto-save redacted per-turn checkpoints and `LATEST.md` (0 LLM tokens) |
| `summary.enabled` | `false` | Use a separate helper model to summarize before handoff |
| `summary.inputChars` | `120000` | Max transcript characters passed to the summarizer |
| `summary.timeoutSeconds` | `180` | Timeout before falling back to structured plain transcript |
| `maxSwitchesPerChain` | `3` | Circuit breaker: max automatic switches per chain |
| `maxConsecutiveFailovers` | `2` | Circuit breaker: max consecutive switches without user progress |
| `recoveryCountsAsSwitch` | `true` | Count automatic recovery switch-backs toward the switch limits and host-wide failover window |
| `cooldownMinutes.quota` / `rateLimit` | `60` / `5` | Provider cooldown duration after automatic failover |

Add multiple models from **any provider** (including Antigravity, Claude, Codex, OpenCode, and custom providers) using **Add model** in the fallback chain, and order each model independently. Automatic failover skips models with known exhausted quota or an active cooldown, and skipped entries do not count toward the switch limit.

For Antigravity, Gemini models and Claude / GPT models still share quota tracking and cooldowns within their respective quota group (`Gemini` vs `Claude / GPT`). When one Antigravity group reaches its quota, Continuity Pro cools down that group until its reported reset and can continue on a model from the other group if one is next in the chain.

Provider and model moves keep the same Paseo chat and tab. After automatic failover, the plugin checks provider readiness and quota once a minute and restores the highest available entry above the active one when the chat is idle. By default recovery switches count toward loop protection (`recoveryCountsAsSwitch: true`); turn it off to keep recovery outside the switch limits. Manual moves do not enable automatic restoration, and changing the model/provider directly in Paseo's native UI resets the loop-protection counters and exhausted latch. Recovery tracking is kept in the running plugin process. The separate same-model fresh-chat action still opens a new chat.

### Optional debug shadow log

By default Continuity Pro does not write any debug logs to user repositories. To record legacy-vs-v2 character-counting diagnostics to `.paseo/continuity-pro/shadow-health.jsonl`, set `PASEO_CONTINUITY_DEBUG_SHADOW=1` in the daemon environment.

## Develop

```bash
npm install --ignore-scripts
npm run typecheck
npm test
paseo plugin install "$PWD"
paseo plugin reload continuity-pro
paseo plugin logs continuity-pro
```

## Acknowledgments

Continuity Pro stands on the work of two upstream MIT projects:

- **Chechulin Serhii ([keefeere/paseo-continuity](https://github.com/keefeere/paseo-continuity))** (MIT) — for the original Paseo Continuity plugin, failover chain architecture, timeline serialization, transition cards, and circuit breakers.
- **hibyezero and Continuity Plus contributors ([hibyezero/paseo-continuity-plus](https://github.com/hibyezero/paseo-continuity-plus))** (MIT) — for the direct fork base (`v0.3.1`, commit `9af6370`), including idle cache-expiry and high-watermark warnings, zero-cold-read same-model fresh chat handoffs, 10-tier structured low-noise extraction, optional LLM summarization, zero-token turn checkpoints (`LATEST.md`), one-click `/compact`, and bilingual UI.

## License & Third-Party Notices

MIT — see [LICENSE](./LICENSE) and [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md). Preserves upstream MIT copyright notices for Chechulin Serhii ([keefeere/paseo-continuity](https://github.com/keefeere/paseo-continuity)) and Continuity Plus contributors ([hibyezero/paseo-continuity-plus](https://github.com/hibyezero/paseo-continuity-plus)), extended as `Continuity Pro`.
