import { DEFAULT_AUTO_SLEEP_MINUTES } from '../core/config.js';
import type { EngineLifecycleState, PersistedState } from '../core/state.js';

export interface AutoSleepSnapshot {
  lifecycle: EngineLifecycleState;
  startedAt: string | null;
  lastActivityAt: string | null;
  autoSleepMinutes: number;
  hourlyRateUsd: number;
  elapsedMs: number;
  idleMs: number;
  remainingMs: number | null;
  shouldSleep: boolean;
  estimatedCostUsd: number;
}

/**
 * Pure, deterministic state machine governing idle auto-sleep and cost protection.
 * `autoSleepMinutes` defaults to 15; `0` means explicitly disabled by the user.
 */
export class AutoSleepStateMachine {
  private lifecycle: EngineLifecycleState;
  private startedAtMs: number | null;
  private lastActivityAtMs: number | null;
  private autoSleepMinutes: number;
  private hourlyRateUsd: number;

  constructor(opts: {
    lifecycle?: EngineLifecycleState;
    startedAt?: string | number | null;
    lastActivityAt?: string | number | null;
    autoSleepMinutes?: number;
    hourlyRateUsd?: number;
  } = {}) {
    this.lifecycle = opts.lifecycle ?? 'stopped';
    this.startedAtMs = toEpochMs(opts.startedAt ?? null);
    this.lastActivityAtMs = toEpochMs(opts.lastActivityAt ?? null);
    this.autoSleepMinutes = opts.autoSleepMinutes ?? DEFAULT_AUTO_SLEEP_MINUTES;
    this.hourlyRateUsd = Math.max(0, opts.hourlyRateUsd ?? 0);
  }

  static fromState(state: PersistedState): AutoSleepStateMachine {
    return new AutoSleepStateMachine({
      lifecycle: state.lifecycle,
      startedAt: state.startedAt,
      lastActivityAt: state.lastActivityAt,
      autoSleepMinutes: state.autoSleepMinutes,
      hourlyRateUsd: state.hourlyRateUsd,
    });
  }

  markStarting(nowMs = Date.now()): void {
    this.lifecycle = 'starting';
    this.startedAtMs = nowMs;
    this.lastActivityAtMs = nowMs;
  }

  markRunning(nowMs = Date.now()): void {
    if (this.lifecycle !== 'running' || this.startedAtMs === null) {
      this.startedAtMs = nowMs;
    }
    this.lifecycle = 'running';
    this.lastActivityAtMs = nowMs;
  }

  touch(nowMs = Date.now()): void {
    if (this.lifecycle === 'running') {
      this.lastActivityAtMs = nowMs;
    }
  }

  markSleeping(nowMs = Date.now()): boolean {
    if (this.lifecycle === 'sleeping' || this.lifecycle === 'stopped') {
      return false;
    }
    this.lifecycle = 'sleeping';
    this.lastActivityAtMs = nowMs;
    return true;
  }

  /**
   * Idempotent stop transition. Calling multiple times never throws and leaves clean stopped timestamps.
   */
  markStopped(): boolean {
    const changed = this.lifecycle !== 'stopped';
    this.lifecycle = 'stopped';
    this.startedAtMs = null;
    this.lastActivityAtMs = null;
    return changed;
  }

  markError(): void {
    this.lifecycle = 'error';
  }

  elapsedMs(nowMs = Date.now()): number {
    if (this.lifecycle !== 'running' || this.startedAtMs === null) {
      return 0;
    }
    return Math.max(0, nowMs - this.startedAtMs);
  }

  idleMs(nowMs = Date.now()): number {
    if (this.lifecycle !== 'running' || this.lastActivityAtMs === null) {
      return 0;
    }
    return Math.max(0, nowMs - this.lastActivityAtMs);
  }

  remainingMs(nowMs = Date.now()): number | null {
    if (this.lifecycle !== 'running' || this.autoSleepMinutes === 0) {
      return null;
    }
    const budgetMs = this.autoSleepMinutes * 60_000;
    return Math.max(0, budgetMs - this.idleMs(nowMs));
  }

  shouldSleep(nowMs = Date.now()): boolean {
    if (this.lifecycle !== 'running' || this.autoSleepMinutes <= 0) {
      return false;
    }
    const rem = this.remainingMs(nowMs);
    return rem !== null && rem <= 0;
  }

  estimatedCostUsd(nowMs = Date.now()): number {
    if (this.hourlyRateUsd <= 0 || this.lifecycle !== 'running') {
      return 0;
    }
    const hours = this.elapsedMs(nowMs) / 3_600_000;
    return Number((hours * this.hourlyRateUsd).toFixed(4));
  }

  snapshot(nowMs = Date.now()): AutoSleepSnapshot {
    return {
      lifecycle: this.lifecycle,
      startedAt: this.startedAtMs !== null ? new Date(this.startedAtMs).toISOString() : null,
      lastActivityAt:
        this.lastActivityAtMs !== null ? new Date(this.lastActivityAtMs).toISOString() : null,
      autoSleepMinutes: this.autoSleepMinutes,
      hourlyRateUsd: this.hourlyRateUsd,
      elapsedMs: this.elapsedMs(nowMs),
      idleMs: this.idleMs(nowMs),
      remainingMs: this.remainingMs(nowMs),
      shouldSleep: this.shouldSleep(nowMs),
      estimatedCostUsd: this.estimatedCostUsd(nowMs),
    };
  }

  applyToState(state: PersistedState): PersistedState {
    return {
      ...state,
      lifecycle: this.lifecycle,
      startedAt: this.startedAtMs !== null ? new Date(this.startedAtMs).toISOString() : null,
      lastActivityAt:
        this.lastActivityAtMs !== null ? new Date(this.lastActivityAtMs).toISOString() : null,
      autoSleepMinutes: this.autoSleepMinutes,
      hourlyRateUsd: this.hourlyRateUsd,
    };
  }
}

function toEpochMs(value: string | number | null): number | null {
  if (value === null) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : parsed;
}

export function formatDurationCompact(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${seconds}s`;
  return `${seconds}s`;
}
