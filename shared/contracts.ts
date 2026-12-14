import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { ContinuitySettingsSchema } from "./settings";

export const TRANSITION_KIND = "continuity-pro-transition";
export const TRANSITION_VERSION = 1;
export const TRANSITION_ROW_ID = "continuity-pro-transition";

export const COMPACTION_KIND = "continuity-pro-compaction";
export const COMPACTION_VERSION = 1;

export const CompactionStatusSchema = z.enum(["compacting", "completed", "interrupted", "failed"]);
export type CompactionStatus = z.output<typeof CompactionStatusSchema>;

export const CompactionTriggerSchema = z.enum(["auto", "manual"]);
export type CompactionTrigger = z.output<typeof CompactionTriggerSchema>;

export const CompactionCardSchema = z.object({
  status: CompactionStatusSchema,
  trigger: CompactionTriggerSchema,
  provider: z.string(),
  preTokens: z.number().int().nonnegative().nullable(),
  threshold: z.number().int().nonnegative().nullable(),
  startedAt: z.string(),
  finishedAt: z.string().nullable(),
  durationSec: z.number().int().nonnegative().nullable(),
  detail: z.string().nullable(),
});
export type CompactionCard = z.output<typeof CompactionCardSchema>;

export const FailureClassSchema = z.enum(["quota", "rate_limit", "overloaded", "manual"]);
export type FailureClass = z.output<typeof FailureClassSchema>;

export const TransitionStatusSchema = z.enum([
  "creating",
  "created",
  "failed",
  "exhausted",
  "halted",
]);
export type TransitionStatus = z.output<typeof TransitionStatusSchema>;

export const TransitionCardSchema = z.object({
  status: TransitionStatusSchema,
  reason: z.union([FailureClassSchema, z.literal("recovered")]),
  evidence: z.string(),
  fromProvider: z.string(),
  toProvider: z.string().nullable(),
  toAgentId: z.string().nullable(),
  toTitle: z.string().nullable(),
  detail: z.string().nullable(),
  at: z.string(),
});
export type TransitionCard = z.output<typeof TransitionCardSchema>;

export const ManualFailoverResultSchema = z.object({
  status: z.enum(["created", "failed", "exhausted", "halted", "skipped"]),
  newAgentId: z.string().nullable(),
  message: z.string(),
});
export type ManualFailoverResult = z.output<typeof ManualFailoverResultSchema>;

export const FailoverNowInputSchema = z.object({
  agentId: z.string().min(1),
  /** Provider to continue on; omitted picks the next ready provider in the chain. */
  targetProvider: z.string().min(1).optional(),
  /**
   * Manual only. Open the successor on the current provider and model.
   * Automatic quota / rate-limit failover ignores this.
   */
  sameProvider: z.boolean().optional(),
  /** "file" writes a compacted handoff file and points the successor at it. */
  handoff: z.enum(["inline", "file"]).optional(),
});
export type FailoverNowInput = z.input<typeof FailoverNowInputSchema>;

export const FailoverNowOutputSchema = z.object({
  status: z.enum(["started", "created", "failed", "exhausted", "halted", "skipped"]),
  newAgentId: z.string().nullable(),
  message: z.string(),
});
export type FailoverNowOutput = z.output<typeof FailoverNowOutputSchema>;

export const failoverNowRpc = defineRpc({
  name: "continuity-pro.failover-now",
  input: FailoverNowInputSchema,
  output: FailoverNowOutputSchema,
});

export const FailoverStatusSchema = z.object({
  phase: z.enum(["idle", "running", "done"]),
  result: ManualFailoverResultSchema.nullable(),
});
export type FailoverStatus = z.output<typeof FailoverStatusSchema>;

export const getFailoverStatusRpc = defineRpc({
  name: "continuity-pro.failover-status",
  input: z.object({
    agentId: z.string().min(1),
  }),
  output: FailoverStatusSchema,
});

export const SessionHealthSchema = z.object({
  /** Epoch milliseconds when the last turn ended. Null when the timeline has no timestamps. */
  lastTurnEndedAt: z.number().int().nullable(),
  turnCount: z.number().int().nonnegative(),
  timelineChars: z.number().int().nonnegative(),
  /** Authoritative context window token occupancy reported by Paseo host (`lastUsage.contextWindowUsedTokens`). */
  contextTokens: z.number().int().nonnegative().nullable().optional(),
  /** Context window maximum token capacity reported by Paseo host (`lastUsage.contextWindowMaxTokens`). */
  contextMaxTokens: z.number().int().nonnegative().nullable().optional(),
  /** True when the fallback timeline estimator sliced after a compaction boundary. */
  compacted: z.boolean().optional(),
  /** Transient compaction lifecycle status used to show progress and suppress stale post-compact usage. */
  compactStatus: z.enum(["compacting", "awaiting_sync"]).optional(),
  /** Pre-compaction token baseline used to detect stale post-compact host usage reports. */
  staleContextTokens: z.number().int().nonnegative().nullable().optional(),
});
export type SessionHealth = z.output<typeof SessionHealthSchema>;

export const CompactNowInputSchema = z.object({
  agentId: z.string().min(1),
  locale: z.enum(["en", "zh-CN"]).optional(),
});
export type CompactNowInput = z.input<typeof CompactNowInputSchema>;

export const CompactNowOutputSchema = z.object({
  ok: z.boolean(),
  blocked: z.enum(["running", "initializing", "closed"]).optional(),
  message: z.string(),
});
export type CompactNowOutput = z.output<typeof CompactNowOutputSchema>;

export const compactNowRpc = defineRpc({
  name: "continuity-pro.compact-now",
  input: CompactNowInputSchema,
  output: CompactNowOutputSchema,
});

export const getSessionHealthRpc = defineRpc({
  name: "continuity-pro.session-health",
  input: z.object({
    agentId: z.string().min(1),
    /**
     * When false, only return cached in-memory health without loading the full
     * timeline (avoids waking persisted agent sessions during background polling).
     */
    allowFallback: z.boolean().optional(),
  }),
  output: SessionHealthSchema.nullable(),
});

export const getSettingsRpc = defineRpc({
  name: "continuity-pro.get-settings",
  input: z.object({}),
  output: ContinuitySettingsSchema,
});

