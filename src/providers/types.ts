import type { ExecuteSyncResult } from '../sync/rsync.js';
import type { SyncPlan } from '../sync/planner.js';
import type { RunProcessResult } from '../exec/runner.js';
import type { EngineLifecycleState } from '../core/state.js';

export type ResolvedEngineKind = 'ssh' | 'rosetta-docker' | 'cloud';

export interface EngineDoctorCheck {
  name: string;
  ok: boolean;
  detail: string;
  hint?: string;
}

export interface EngineDoctorReport {
  engine: ResolvedEngineKind;
  ok: boolean;
  arch: string | null;
  hasAvx2: boolean | null;
  memoryGiB: number | null;
  checks: EngineDoctorCheck[];
}

export interface EngineStatus {
  engine: ResolvedEngineKind;
  lifecycle: EngineLifecycleState;
  connected: boolean;
  target: string;
  remoteRoot: string;
  autoSleepMinutes: number;
  hourlyRateUsd: number;
  elapsedMs: number;
  remainingMs: number | null;
  estimatedCostUsd: number;
  detail: string;
}

export interface EngineUpResult {
  engine: ResolvedEngineKind;
  lifecycle: EngineLifecycleState;
  target: string;
  remoteRoot: string;
  hourlyRateUsd: number;
  autoSleepMinutes: number;
  notes: string[];
}

export interface EngineDownResult {
  engine: ResolvedEngineKind;
  alreadyStopped: boolean;
  message: string;
}

export interface EngineProvider {
  readonly kind: ResolvedEngineKind;
  readonly remoteRoot: string;
  doctor(): Promise<EngineDoctorReport>;
  up(): Promise<EngineUpResult>;
  sync(plan: SyncPlan, opts?: { dryRun?: boolean }): Promise<ExecuteSyncResult>;
  exec(argv: readonly string[], opts?: { timeoutMs?: number }): Promise<RunProcessResult>;
  status(): Promise<EngineStatus>;
  down(): Promise<EngineDownResult>;
}
