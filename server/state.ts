import type {
  CompactionTrigger,
  FailoverStatus,
  ManualFailoverResult,
  SessionHealth,
} from "../shared/contracts";
import { cooldownKey } from "../shared/fallback-target";
import { providerIdOf } from "../shared/labels";
import { GLOBAL_WINDOW_MS, type ChainPosition } from "./chain";

export const SESSION_FAILURE_TTL_MS = 10 * 60_000;
export const MANUAL_JOB_TTL_MS = 10 * 60_000;

interface ManualJobRecord {
  phase: "running" | "done";
  result: ManualFailoverResult | null;
  updatedAt: number;
}

/**
 * In-memory failover state for one plugin process. Lost on reload or daemon
 * restart; durable chain counters live in agent labels instead.
 */
export interface AutomaticSwitch {
  provider: string;
  model: string;
  position: ChainPosition;
  userTurns: number;
}

export interface AutoCompactAttempt {
  at: number;
  userTurns: number;
}

export interface ActiveCompaction {
  rowId: string;
  trigger: CompactionTrigger;
  provider: string;
  preTokens: number | null;
  threshold: number | null;
  startedAtMs: number;
  turnId: string | null;
  showCard: boolean;
  initialWrite: Promise<void>;
}

const COMPACT_ACTIVE_STALE_MS = 10 * 60_000;
const MAX_COMPLETED_TURNS = 100;

export class ContinuityState {
  readonly automaticSwitches = new Map<string, AutomaticSwitch>();
  private readonly inFlight = new Set<string>();
  private readonly cooldowns = new Map<string, number>();
  private failoverTimes: number[] = [];
  /** Chains where all providers are cooling down or unavailable. */
  private readonly exhaustedChains = new Set<string>();
  /** Provider/model the chain was exhausted on, used to detect a manual model change. */
  private readonly exhaustedSnapshots = new Map<string, { provider: string; model: string | null }>();
  /** Per-agent session size. Lost on reload; the health RPC rebuilds it on demand. */
  private readonly sessions = new Map<string, SessionHealth>();
  /** Negative cache for agents whose timeline fetch failed (epoch ms until expiry). */
  private readonly sessionFailures = new Map<string, number>();
  /** In-memory tracking for detached manual handoff jobs. */
  private readonly manualJobs = new Map<string, ManualJobRecord>();
  /** Per-agent cooldown and turn tracking for automatic in-place `/compact` retries. */
  private readonly autoCompacts = new Map<string, AutoCompactAttempt>();
  /** Per-agent active in-place `/compact` tracking for timeline card lifecycle & anti-interrupt guards. */
  private readonly activeCompacts = new Map<string, ActiveCompaction>();
  /** Bounded set of recently completed turn IDs to prevent late turn.before hooks from reviving finished turns. */
  private readonly completedTurns = new Set<string>();

  constructor(private readonly now: () => number = Date.now) {}

  /** Current clock timestamp in epoch milliseconds. */
  nowMs(): number {
    return this.now();
  }

  /** Marks an agent as having started an active failover attempt. */
  startInFlight(agentId: string): boolean {
    if (this.inFlight.has(agentId)) {
      return false;
    }
    this.inFlight.add(agentId);
    return true;
  }

  finishInFlight(agentId: string): void {
    this.inFlight.delete(agentId);
  }

  isInFlight(agentId: string): boolean {
    return this.inFlight.has(agentId);
  }

  coolDown(provider: string, until: number): void {
    const id = cooldownKey(provider);
    this.cooldowns.set(id, Math.max(until, this.cooldowns.get(id) ?? 0));
  }

  isCoolingDown(provider: string): boolean {
    const until = Math.max(
      this.cooldowns.get(cooldownKey(provider)) ?? 0,
      this.cooldowns.get(providerIdOf(provider)) ?? 0,
    );
    return until > this.now();
  }

  recordFailover(): void {
    this.failoverTimes.push(this.now());
  }

  recentFailovers(): number {
    const cutoff = this.now() - GLOBAL_WINDOW_MS;
    this.failoverTimes = this.failoverTimes.filter((time) => time > cutoff);
    return this.failoverTimes.length;
  }

  /** Mark a chain as exhausted so auto-failover stops retrying it. */
  markChainExhausted(chainId: string, snapshot?: { provider: string; model: string | null }): void {
    this.exhaustedChains.add(chainId);
    if (snapshot) this.exhaustedSnapshots.set(chainId, snapshot);
  }

  clearChainExhausted(chainId: string): void {
    this.exhaustedChains.delete(chainId);
    this.exhaustedSnapshots.delete(chainId);
  }

  isChainExhausted(chainId: string): boolean {
    return this.exhaustedChains.has(chainId);
  }

  /** Clear exhausted state — called when settings change. */
  clearExhaustedChains(): void {
    this.exhaustedChains.clear();
    this.exhaustedSnapshots.clear();
  }

  /** Agent ids whose model choice matters to automatic switch counters. */
  modelTrackedAgentIds(): string[] {
    return [...new Set([...this.automaticSwitches.keys(), ...this.exhaustedSnapshots.keys()])];
  }

  /**
   * Detect a provider/model change made outside Continuity Pro's own auto-switch flow.
   * Resets the per-agent automatic switch counters and clears any exhausted latch.
   */
  noteExternalModelChange(agentId: string, provider: string, model: string | null): boolean {
    let changed = false;
    const tracked = this.automaticSwitches.get(agentId);
    if (tracked && (tracked.provider !== provider || tracked.model !== model)) {
      this.automaticSwitches.delete(agentId);
      this.clearChainExhausted(tracked.position.chainId);
      changed = true;
    }
    const snapshot = this.exhaustedSnapshots.get(agentId);
    if (snapshot && (snapshot.provider !== provider || snapshot.model !== model)) {
      this.clearChainExhausted(agentId);
      changed = true;
    }
    return changed;
  }

  recordSession(agentId: string, health: SessionHealth): void {
    this.sessionFailures.delete(agentId);
    this.sessions.set(agentId, health);
  }

  session(agentId: string): SessionHealth | null {
    return this.sessions.get(agentId) ?? null;
  }

  clearSession(agentId: string): void {
    this.sessions.delete(agentId);
  }

  recordSessionFailure(agentId: string, ttlMs = SESSION_FAILURE_TTL_MS): void {
    this.sessionFailures.set(agentId, this.now() + ttlMs);
  }

  isSessionFailed(agentId: string): boolean {
    const until = this.sessionFailures.get(agentId);
    if (until === undefined) return false;
    if (until <= this.now()) {
      this.sessionFailures.delete(agentId);
      return false;
    }
    return true;
  }

  private pruneManualJobs(ttlMs = MANUAL_JOB_TTL_MS): void {
    const cutoff = this.now() - ttlMs;
    for (const [agentId, record] of this.manualJobs) {
      if (record.updatedAt <= cutoff) {
        this.manualJobs.delete(agentId);
      }
    }
  }

  startManualJob(agentId: string, ttlMs = MANUAL_JOB_TTL_MS): void {
    this.pruneManualJobs(ttlMs);
    this.manualJobs.set(agentId, {
      phase: "running",
      result: null,
      updatedAt: this.now(),
    });
  }

  finishManualJob(
    agentId: string,
    result: ManualFailoverResult,
    ttlMs = MANUAL_JOB_TTL_MS,
  ): void {
    this.pruneManualJobs(ttlMs);
    this.manualJobs.set(agentId, {
      phase: "done",
      result,
      updatedAt: this.now(),
    });
  }

  getManualJob(agentId: string, ttlMs = MANUAL_JOB_TTL_MS): FailoverStatus {
    this.pruneManualJobs(ttlMs);
    const record = this.manualJobs.get(agentId);
    if (!record) {
      return { phase: "idle", result: null };
    }
    return { phase: record.phase, result: record.result };
  }

  /** Records an automatic `/compact` attempt for retry backoff checks. */
  recordAutoCompact(agentId: string, userTurns: number): void {
    this.autoCompacts.set(agentId, { at: this.now(), userTurns });
  }

  getAutoCompact(agentId: string): AutoCompactAttempt | null {
    return this.autoCompacts.get(agentId) ?? null;
  }

  clearAutoCompact(agentId: string): void {
    this.autoCompacts.delete(agentId);
  }

  /** Clear auto-compact backoff state — called when settings change. */
  clearAutoCompacts(): void {
    this.autoCompacts.clear();
  }

  startActiveCompact(agentId: string, record: ActiveCompaction): void {
    this.activeCompacts.set(agentId, record);
  }

  getActiveCompact(agentId: string): ActiveCompaction | null {
    return this.activeCompacts.get(agentId) ?? null;
  }

  bindActiveCompactTurn(agentId: string, turnId: string | null): void {
    if (!turnId) return;
    const active = this.activeCompacts.get(agentId);
    if (active && active.turnId === null) {
      active.turnId = turnId;
    }
  }

  setActiveCompactInitialWrite(agentId: string, rowId: string, write: Promise<void>): void {
    const active = this.activeCompacts.get(agentId);
    if (active && active.rowId === rowId) {
      active.initialWrite = write;
    }
  }

  takeActiveCompactForTurn(agentId: string, turnId: string | null): ActiveCompaction | null {
    const active = this.activeCompacts.get(agentId);
    if (!active) return null;
    if (active.turnId === null || turnId === null || active.turnId === turnId) {
      this.activeCompacts.delete(agentId);
      return active;
    }
    if (this.now() - active.startedAtMs > COMPACT_ACTIVE_STALE_MS) {
      this.activeCompacts.delete(agentId);
      return null;
    }
    return null;
  }

  clearActiveCompact(agentId: string, rowId?: string): void {
    if (rowId === undefined) {
      this.activeCompacts.delete(agentId);
      return;
    }
    const active = this.activeCompacts.get(agentId);
    if (active && active.rowId === rowId) {
      this.activeCompacts.delete(agentId);
    }
  }

  markTurnCompleted(turnId: string | null): void {
    if (!turnId) return;
    this.completedTurns.delete(turnId);
    if (this.completedTurns.size >= MAX_COMPLETED_TURNS) {
      const oldest = this.completedTurns.values().next().value;
      if (oldest !== undefined) {
        this.completedTurns.delete(oldest);
      }
    }
    this.completedTurns.add(turnId);
  }

  wasTurnCompleted(turnId: string | null): boolean {
    return turnId !== null && this.completedTurns.has(turnId);
  }
}

