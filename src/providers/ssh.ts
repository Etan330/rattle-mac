import path from 'node:path';
import type { SshConfig } from '../core/config.js';
import { EXIT_ENV_ERROR, RattleMacError } from '../core/exit-codes.js';
import { loadState, saveState, stateDir } from '../core/state.js';
import { runProcess, type ProcessRunner, type RunProcessResult } from '../exec/runner.js';
import {
  buildRemoteCommand,
  shellQuote,
  validateRemoteDir,
  validateSshPort,
  validateSshTarget,
} from '../exec/shell-escape.js';
import { executeSync, type ExecuteSyncResult } from '../sync/rsync.js';
import type { SyncPlan } from '../sync/planner.js';
import { AutoSleepStateMachine } from './auto-sleep.js';
import type {
  EngineDoctorCheck,
  EngineDoctorReport,
  EngineDownResult,
  EngineProvider,
  EngineStatus,
  EngineUpResult,
} from './types.js';

export interface ByoSshProviderOptions {
  rootDir: string;
  sshConfig: SshConfig;
  autoSleepMinutes: number;
  hourlyRateUsd?: number;
  sshBin?: string;
  rsyncBin?: string;
  runner?: ProcessRunner;
}

export function buildSshBaseArgs(
  sshConfig: SshConfig,
  controlPath?: string,
  connectTimeoutSec = 10,
): string[] {
  const host = validateSshTarget(sshConfig.host);
  const args = [
    '-o',
    'BatchMode=yes',
    '-o',
    `ConnectTimeout=${connectTimeoutSec}`,
    '-o',
    'StrictHostKeyChecking=accept-new',
  ];
  if (sshConfig.port !== undefined) {
    args.push('-p', String(validateSshPort(sshConfig.port)));
  }
  if (sshConfig.identityFile) {
    args.push('-i', sshConfig.identityFile);
  }
  if (sshConfig.controlMaster !== false && controlPath) {
    args.push(
      '-o',
      'ControlMaster=auto',
      '-o',
      `ControlPath=${controlPath}`,
      '-o',
      'ControlPersist=120',
    );
  }
  args.push(host);
  return args;
}

export function parseRemoteProbeOutput(output: string): {
  arch: string | null;
  hasAvx2: boolean;
  memoryGiB: number | null;
  hasBazel: boolean;
  hasRattle: boolean;
  hasAntt: boolean;
} {
  const kv = new Map<string, string>();
  for (const rawLine of output.split('\n')) {
    const idx = rawLine.indexOf('=');
    if (idx > 0) {
      kv.set(rawLine.slice(0, idx).trim(), rawLine.slice(idx + 1).trim());
    }
  }
  const arch = kv.get('ARCH') ?? null;
  const hasAvx2 = kv.get('AVX2') === '1';
  const memKiB = Number(kv.get('MEM_KIB') ?? '');
  const memoryGiB = Number.isFinite(memKiB) && memKiB > 0 ? Number((memKiB / 1024 / 1024).toFixed(1)) : null;
  return {
    arch,
    hasAvx2,
    memoryGiB,
    hasBazel: kv.get('BAZEL') === '1',
    hasRattle: kv.get('RATTLE') === '1',
    hasAntt: kv.get('ANTT') === '1',
  };
}

export class ByoSshProvider implements EngineProvider {
  public readonly kind = 'ssh' as const;
  public readonly remoteRoot: string;
  private readonly rootDir: string;
  private readonly sshConfig: SshConfig;
  private readonly autoSleepMinutes: number;
  private readonly hourlyRateUsd: number;
  private readonly sshBin: string;
  private readonly rsyncBin: string;
  private readonly runner: ProcessRunner;
  private readonly controlPath: string;

  constructor(opts: ByoSshProviderOptions) {
    this.rootDir = opts.rootDir;
    this.sshConfig = {
      ...opts.sshConfig,
      host: validateSshTarget(opts.sshConfig.host),
      remoteDir: validateRemoteDir(opts.sshConfig.remoteDir),
    };
    this.remoteRoot = this.sshConfig.remoteDir;
    this.autoSleepMinutes = opts.autoSleepMinutes;
    this.hourlyRateUsd = opts.hourlyRateUsd ?? 0;
    this.sshBin = opts.sshBin ?? '/usr/bin/ssh';
    this.rsyncBin = opts.rsyncBin ?? '/usr/bin/rsync';
    this.runner = opts.runner ?? runProcess;
    this.controlPath = path.join(stateDir(opts.rootDir), 'ssh-cm-%C');
  }

  private sshArgsWithoutHost(): string[] {
    const full = buildSshBaseArgs(this.sshConfig, this.controlPath);
    return full.slice(0, -1);
  }

  private async runRemoteShell(remoteCmd: string, timeoutMs = 15_000): Promise<RunProcessResult> {
    const args = buildSshBaseArgs(this.sshConfig, this.controlPath);
    args.push('--', remoteCmd);
    return this.runner(this.sshBin, args, { timeoutMs });
  }

  async doctor(): Promise<EngineDoctorReport> {
    const probeScript = [
      'echo "ARCH=$(uname -m)"',
      'if grep -qw avx2 /proc/cpuinfo 2>/dev/null; then echo "AVX2=1"; else echo "AVX2=0"; fi',
      'echo "MEM_KIB=$(awk \'/MemTotal:/ {print $2}\' /proc/meminfo 2>/dev/null || echo 0)"',
      'if command -v bazel >/dev/null 2>&1; then echo "BAZEL=1"; else echo "BAZEL=0"; fi',
      'if command -v rattle >/dev/null 2>&1; then echo "RATTLE=1"; else echo "RATTLE=0"; fi',
      'if command -v antt >/dev/null 2>&1; then echo "ANTT=1"; else echo "ANTT=0"; fi',
    ].join('; ');

    const res = await this.runRemoteShell(probeScript, 15_000);
    if (res.exitCode !== 0) {
      return {
        engine: 'ssh',
        ok: false,
        arch: null,
        hasAvx2: null,
        memoryGiB: null,
        checks: [
          {
            name: 'SSH connectivity',
            ok: false,
            detail: res.stderr.trim() || `SSH exited with code ${res.exitCode}`,
            hint: `Check \`ssh ${this.sshConfig.host}\` works non-interactively with your SSH key.`,
          },
        ],
      };
    }

    const parsed = parseRemoteProbeOutput(res.stdout);
    const checks: EngineDoctorCheck[] = [
      {
        name: 'SSH connectivity',
        ok: true,
        detail: `Connected to ${this.sshConfig.host}`,
      },
      {
        name: 'CPU architecture',
        ok: parsed.arch === 'x86_64',
        detail: parsed.arch ?? 'unknown',
        hint:
          parsed.arch === 'x86_64'
            ? undefined
            : 'Rattle requires x86-64 Linux. Choose an amd64/x86-64 host.',
      },
      {
        name: 'AVX2 instruction set',
        ok: parsed.hasAvx2,
        detail: parsed.hasAvx2 ? 'avx2 supported' : 'avx2 NOT found',
        hint: parsed.hasAvx2
          ? undefined
          : 'Rattle requires a CPU exposing AVX2 in /proc/cpuinfo.',
      },
      {
        name: 'Remote RAM',
        ok: parsed.memoryGiB === null || parsed.memoryGiB >= 15,
        detail: parsed.memoryGiB !== null ? `${parsed.memoryGiB} GiB` : 'unknown',
        hint:
          parsed.memoryGiB !== null && parsed.memoryGiB < 15
            ? 'Rattle Bazel builds recommend 16+ GiB RAM (32 GiB to bootstrap from source).'
            : undefined,
      },
      {
        name: 'Remote toolchain (bazel / rattle / antt)',
        ok: parsed.hasAntt || (parsed.hasBazel && parsed.hasRattle),
        detail: `bazel=${parsed.hasBazel ? 'yes' : 'no'}, rattle=${parsed.hasRattle ? 'yes' : 'no'}, antt=${parsed.hasAntt ? 'yes' : 'no'}`,
        hint:
          parsed.hasAntt || (parsed.hasBazel && parsed.hasRattle)
            ? undefined
            : 'Run scripts/setup-remote-linux.sh on the remote Linux host to install Bazelisk, Rattle, and/or AnTT.',
      },
    ];

    const criticalOk = checks.slice(0, 3).every((c) => c.ok);
    return {
      engine: 'ssh',
      ok: criticalOk,
      arch: parsed.arch,
      hasAvx2: parsed.hasAvx2,
      memoryGiB: parsed.memoryGiB,
      checks,
    };
  }

  async up(): Promise<EngineUpResult> {
    const report = await this.doctor();
    if (!report.ok) {
      const firstFail = report.checks.find((c) => !c.ok);
      throw new RattleMacError(
        `Remote SSH host check failed: ${firstFail?.name ?? 'unknown'} (${firstFail?.detail ?? ''})`,
        {
          exitCode: EXIT_ENV_ERROR,
          code: 'REMOTE_DOCTOR_FAILED',
          hint: firstFail?.hint,
        },
      );
    }

    const mkdirRes = await this.runRemoteShell(
      `mkdir -p -- ${shellQuote(this.remoteRoot)}`,
      10_000,
    );
    if (mkdirRes.exitCode !== 0) {
      throw new RattleMacError(
        `Failed to create remote directory "${this.remoteRoot}": ${mkdirRes.stderr.trim()}`,
        {
          exitCode: EXIT_ENV_ERROR,
          code: 'REMOTE_MKDIR_FAILED',
        },
      );
    }

    const prev = loadState(this.rootDir, this.autoSleepMinutes);
    const machine = AutoSleepStateMachine.fromState({
      ...prev,
      autoSleepMinutes: this.autoSleepMinutes,
      hourlyRateUsd: this.hourlyRateUsd,
    });
    machine.markRunning();
    saveState(
      this.rootDir,
      machine.applyToState({
        ...prev,
        engine: 'ssh',
        remoteHost: this.sshConfig.host,
        remoteDir: this.remoteRoot,
        lastError: null,
      }),
    );

    const notes = report.checks.filter((c) => !c.ok && c.hint).map((c) => `${c.name}: ${c.hint}`);
    return {
      engine: 'ssh',
      lifecycle: 'running',
      target: this.sshConfig.host,
      remoteRoot: this.remoteRoot,
      hourlyRateUsd: this.hourlyRateUsd,
      autoSleepMinutes: this.autoSleepMinutes,
      notes,
    };
  }

  async sync(plan: SyncPlan, opts: { dryRun?: boolean } = {}): Promise<ExecuteSyncResult> {
    if (!opts.dryRun) {
      const mkdirRes = await this.runRemoteShell(
        `mkdir -p -- ${shellQuote(this.remoteRoot)}`,
        10_000,
      );
      if (mkdirRes.exitCode !== 0) {
        throw new RattleMacError(
          `Failed to prepare remote directory "${this.remoteRoot}": ${mkdirRes.stderr.trim()}`,
          { exitCode: EXIT_ENV_ERROR, code: 'REMOTE_MKDIR_FAILED' },
        );
      }
      this.touchActivity();
    }

    const destination = `${this.sshConfig.host}:${this.remoteRoot}`;
    return executeSync({
      plan,
      destination,
      sshArgs: this.sshArgsWithoutHost(),
      dryRun: opts.dryRun,
      rsyncBin: this.rsyncBin,
      runner: this.runner,
    });
  }

  async exec(argv: readonly string[], opts: { timeoutMs?: number } = {}): Promise<RunProcessResult> {
    const remoteCmd = buildRemoteCommand(argv, this.remoteRoot);
    const res = await this.runRemoteShell(remoteCmd, opts.timeoutMs ?? 600_000);
    this.touchActivity();
    return res;
  }

  async status(): Promise<EngineStatus> {
    const state = loadState(this.rootDir, this.autoSleepMinutes);
    const machine = AutoSleepStateMachine.fromState({
      ...state,
      autoSleepMinutes: this.autoSleepMinutes,
      hourlyRateUsd: this.hourlyRateUsd,
    });
    const snap = machine.snapshot();
    return {
      engine: 'ssh',
      lifecycle: snap.lifecycle,
      connected: snap.lifecycle === 'running',
      target: this.sshConfig.host,
      remoteRoot: this.remoteRoot,
      autoSleepMinutes: snap.autoSleepMinutes,
      hourlyRateUsd: snap.hourlyRateUsd,
      elapsedMs: snap.elapsedMs,
      remainingMs: snap.remainingMs,
      estimatedCostUsd: snap.estimatedCostUsd,
      detail:
        snap.lifecycle === 'running'
          ? `Connected to ${this.sshConfig.host}`
          : `Configured for ${this.sshConfig.host} (not currently active; run \`rattle-mac up\`)`,
    };
  }

  async down(): Promise<EngineDownResult> {
    const state = loadState(this.rootDir, this.autoSleepMinutes);
    const machine = AutoSleepStateMachine.fromState(state);
    const changed = machine.markStopped();

    // Best-effort ControlMaster exit (idempotent; ignored if no socket is active).
    await this.runner(
      this.sshBin,
      ['-o', `ControlPath=${this.controlPath}`, '-O', 'exit', this.sshConfig.host],
      { timeoutMs: 5000 },
    ).catch(() => undefined);

    saveState(
      this.rootDir,
      machine.applyToState({
        ...state,
        engine: 'ssh',
        remoteHost: this.sshConfig.host,
        remoteDir: this.remoteRoot,
        lastError: null,
      }),
    );

    return {
      engine: 'ssh',
      alreadyStopped: !changed,
      message: changed
        ? `Disconnected SSH session for ${this.sshConfig.host} (BYO remote host itself was left running).`
        : `SSH bridge for ${this.sshConfig.host} is already stopped.`,
    };
  }

  private touchActivity(): void {
    const state = loadState(this.rootDir, this.autoSleepMinutes);
    const machine = AutoSleepStateMachine.fromState({
      ...state,
      autoSleepMinutes: this.autoSleepMinutes,
      hourlyRateUsd: this.hourlyRateUsd,
    });
    if (state.lifecycle !== 'running') {
      machine.markRunning();
    } else {
      machine.touch();
    }
    saveState(
      this.rootDir,
      machine.applyToState({
        ...state,
        engine: 'ssh',
        remoteHost: this.sshConfig.host,
        remoteDir: this.remoteRoot,
      }),
    );
  }
}
