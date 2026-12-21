import fs from 'node:fs';
import path from 'node:path';
import type { RosettaDockerConfig } from '../core/config.js';
import { EXIT_ENV_ERROR, RattleMacError } from '../core/exit-codes.js';
import { loadState, saveState, stateDir } from '../core/state.js';
import { runProcess, type ProcessRunner, type RunProcessResult } from '../exec/runner.js';
import { validateDockerRef, validateRemoteDir } from '../exec/shell-escape.js';
import { probeMacEnvironment } from '../platform/darwin.js';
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

export interface RosettaDockerProviderOptions {
  rootDir: string;
  dockerConfig: RosettaDockerConfig;
  autoSleepMinutes: number;
  dockerBin?: string;
  rsyncBin?: string;
  runner?: ProcessRunner;
}

/**
 * Local Rosetta 2 `linux/amd64` container engine (OrbStack / Docker Desktop).
 * Privacy Guarantee: NEVER bind-mounts the raw host project directory into the container.
 * Instead syncs only the privacy-audited file list into `.rattlemac/staging` and mounts THAT.
 */
export class RosettaDockerProvider implements EngineProvider {
  public readonly kind = 'rosetta-docker' as const;
  public readonly remoteRoot: string;
  private readonly rootDir: string;
  private readonly cfg: RosettaDockerConfig;
  private readonly autoSleepMinutes: number;
  private dockerBin: string;
  private readonly rsyncBin: string;
  private readonly runner: ProcessRunner;
  private readonly stagingDir: string;
  private readonly explicitDockerBin: boolean;

  constructor(opts: RosettaDockerProviderOptions) {
    this.rootDir = opts.rootDir;
    this.cfg = {
      ...opts.dockerConfig,
      image: validateDockerRef(opts.dockerConfig.image),
      containerName: validateDockerRef(opts.dockerConfig.containerName),
      workdir: validateRemoteDir(opts.dockerConfig.workdir),
    };
    this.remoteRoot = this.cfg.workdir;
    this.autoSleepMinutes = opts.autoSleepMinutes;
    this.explicitDockerBin = opts.dockerBin !== undefined;
    this.dockerBin = opts.dockerBin ?? 'docker';
    this.rsyncBin = opts.rsyncBin ?? '/usr/bin/rsync';
    this.runner = opts.runner ?? runProcess;
    this.stagingDir = path.join(stateDir(opts.rootDir), 'staging');
  }

  private async resolveDockerBin(): Promise<string> {
    if (this.explicitDockerBin) {
      return this.dockerBin;
    }
    const env = await probeMacEnvironment({
      exec: (bin, args, timeoutMs) => this.runner(bin, args, { timeoutMs }),
    });
    if (env.tools.docker) {
      this.dockerBin = env.tools.docker;
    }
    return this.dockerBin;
  }

  async doctor(): Promise<EngineDoctorReport> {
    const env = await probeMacEnvironment({
      exec: (bin, args, timeoutMs) => this.runner(bin, args, { timeoutMs }),
    });
    if (!this.explicitDockerBin && env.tools.docker) {
      this.dockerBin = env.tools.docker;
    }
    const checks: EngineDoctorCheck[] = [
      {
        name: 'Rosetta 2',
        ok: env.hasRosetta2,
        detail: env.hasRosetta2 ? 'Available' : 'Missing',
        hint: env.hasRosetta2
          ? undefined
          : 'Run `softwareupdate --install-rosetta --agree-to-license`.',
      },
      {
        name: 'Container runtime (OrbStack / Docker)',
        ok: env.tools.docker !== null && env.dockerRunning,
        detail:
          env.tools.docker === null
            ? 'Not installed'
            : env.dockerRunning
              ? `${env.tools.orb ? 'OrbStack' : 'Docker'} running (${env.tools.docker})`
              : 'Installed but daemon stopped',
        hint:
          env.tools.docker === null
            ? 'Install OrbStack (`brew install --cask orbstack && open -a OrbStack`) or Docker Desktop, or switch to `--engine ssh`.'
            : !env.dockerRunning
              ? 'Start OrbStack (`open -a OrbStack`) or Docker Desktop before running `rattle-mac up`.'
              : undefined,
      },
      {
        name: 'Host RAM for local linux/amd64 builds',
        ok: env.memoryGiB >= 16 || this.cfg.allowLowRam === true,
        detail: `${env.memoryGiB} GiB`,
        hint:
          env.memoryGiB < 16
            ? '16+ GiB RAM is required for local Rosetta 2 containers (32 GiB for full Rattle bootstrap from source). Use remote SSH/cloud engine, or set `rosettaDocker.allowLowRam: true`.'
            : undefined,
      },
    ];

    return {
      engine: 'rosetta-docker',
      ok: checks.every((c) => c.ok),
      arch: 'x86_64 (emulated via Rosetta 2)',
      hasAvx2: env.hasRosetta2 ? null : false,
      memoryGiB: env.memoryGiB,
      checks,
    };
  }

  async up(): Promise<EngineUpResult> {
    const report = await this.doctor();
    if (!report.ok) {
      const firstFail = report.checks.find((c) => !c.ok);
      throw new RattleMacError(
        `Local Rosetta 2 Docker check failed: ${firstFail?.name ?? 'unknown'} (${firstFail?.detail ?? ''})`,
        {
          exitCode: EXIT_ENV_ERROR,
          code: 'DOCKER_DOCTOR_FAILED',
          hint: firstFail?.hint,
        },
      );
    }

    const dockerBin = await this.resolveDockerBin();
    fs.mkdirSync(this.stagingDir, { recursive: true, mode: 0o700 });

    const inspect = await this.runner(
      dockerBin,
      ['inspect', '--format', '{{.State.Running}}', this.cfg.containerName],
      { timeoutMs: 10_000 },
    );

    if (inspect.exitCode === 0 && inspect.stdout.trim() === 'true') {
      // Container already running.
    } else if (inspect.exitCode === 0) {
      const start = await this.runner(dockerBin, ['start', this.cfg.containerName], {
        timeoutMs: 30_000,
      });
      if (start.exitCode !== 0) {
        throw new RattleMacError(`Failed to start container ${this.cfg.containerName}: ${start.stderr.trim()}`, {
          exitCode: EXIT_ENV_ERROR,
          code: 'DOCKER_START_FAILED',
        });
      }
    } else {
      const imgInspect = await this.runner(dockerBin, ['image', 'inspect', this.cfg.image], {
        timeoutMs: 10_000,
      });
      if (imgInspect.exitCode !== 0) {
        const pullRes = await this.runner(
          dockerBin,
          ['pull', '--platform', 'linux/amd64', this.cfg.image],
          { timeoutMs: 300_000 },
        );
        if (pullRes.exitCode !== 0) {
          throw new RattleMacError(
            `Failed to pull image "${this.cfg.image}": ${pullRes.stderr.trim() || pullRes.stdout.trim()}`,
            {
              exitCode: EXIT_ENV_ERROR,
              code: 'DOCKER_PULL_FAILED',
              hint: 'Check network access, confirm the GHCR package visibility is Public (or run `docker login ghcr.io`), or build locally from docker/Dockerfile.',
            },
          );
        }
      }

      const cacheVolume = `${this.cfg.containerName}-cache`;
      const runArgs = [
        'run',
        '-d',
        '--platform',
        'linux/amd64',
        '--user',
        '0',
        '--entrypoint',
        '/bin/sleep',
        '--name',
        this.cfg.containerName,
        '-v',
        `${this.stagingDir}:${this.remoteRoot}:rw`,
        '-v',
        `${cacheVolume}:/root/.cache`,
        '-w',
        this.remoteRoot,
        this.cfg.image,
        'infinity',
      ];
      const runRes = await this.runner(dockerBin, runArgs, { timeoutMs: 120_000 });
      if (runRes.exitCode !== 0) {
        throw new RattleMacError(
          `Failed to start Rosetta 2 container "${this.cfg.image}": ${runRes.stderr.trim()}`,
          {
            exitCode: EXIT_ENV_ERROR,
            code: 'DOCKER_RUN_FAILED',
            hint: 'Ensure OrbStack/Docker Rosetta x86_64 emulation is enabled and the image is reachable.',
          },
        );
      }
    }

    // Verify container architecture is x86_64 and probe toolchain execution.
    // Note: Apple's Rosetta 2 Linux translator omits `avx2` from /proc/cpuinfo flags while still running x86_64 binaries.
    const archCheck = await this.runner(
      dockerBin,
      ['exec', this.cfg.containerName, 'uname', '-m'],
      { timeoutMs: 10_000 },
    );
    const containerArch = archCheck.stdout.trim();
    if (archCheck.exitCode !== 0 || containerArch !== 'x86_64') {
      throw new RattleMacError(
        `Container architecture check failed: expected x86_64, got "${containerArch || 'unknown'}".`,
        {
          exitCode: EXIT_ENV_ERROR,
          code: 'CONTAINER_ARCH_MISMATCH',
          hint: 'Enable Rosetta for x86_64/amd64 emulation in OrbStack or Docker Desktop settings.',
        },
      );
    }

    const notes: string[] = [];
    const avxCheck = await this.runner(
      dockerBin,
      ['exec', this.cfg.containerName, 'grep', '-qw', 'avx2', '/proc/cpuinfo'],
      { timeoutMs: 10_000 },
    );
    if (avxCheck.exitCode !== 0) {
      notes.push(
        'Running x86_64 via Rosetta 2 (Rosetta omits the avx2 flag in /proc/cpuinfo; verified x86_64 execution).',
      );
    }
    const toolProbe = await this.runner(
      dockerBin,
      [
        'exec',
        this.cfg.containerName,
        'sh',
        '-c',
        'antt --version 2>/dev/null || rattle-build --version 2>/dev/null || rattle --version 2>/dev/null || true',
      ],
      { timeoutMs: 10_000 },
    );
    const toolVersion = toolProbe.stdout.trim().split('\n')[0]?.trim();
    if (toolVersion) {
      notes.push(`Container toolchain: ${toolVersion}`);
    }

    const prev = loadState(this.rootDir, this.autoSleepMinutes);
    const machine = AutoSleepStateMachine.fromState({
      ...prev,
      autoSleepMinutes: this.autoSleepMinutes,
      hourlyRateUsd: 0,
    });
    machine.markRunning();
    saveState(
      this.rootDir,
      machine.applyToState({
        ...prev,
        engine: 'rosetta-docker',
        containerName: this.cfg.containerName,
        remoteDir: this.remoteRoot,
        lastError: null,
      }),
    );

    return {
      engine: 'rosetta-docker',
      lifecycle: 'running',
      target: this.cfg.containerName,
      remoteRoot: this.remoteRoot,
      hourlyRateUsd: 0,
      autoSleepMinutes: this.autoSleepMinutes,
      notes,
    };
  }

  async sync(plan: SyncPlan, opts: { dryRun?: boolean } = {}): Promise<ExecuteSyncResult> {
    if (!opts.dryRun) {
      fs.mkdirSync(this.stagingDir, { recursive: true, mode: 0o700 });
    }
    return executeSync({
      plan,
      destination: this.stagingDir,
      dryRun: opts.dryRun,
      rsyncBin: this.rsyncBin,
      runner: this.runner,
    });
  }

  async exec(argv: readonly string[], opts: { timeoutMs?: number } = {}): Promise<RunProcessResult> {
    const dockerBin = await this.resolveDockerBin();
    const res = await this.runner(
      dockerBin,
      ['exec', '-w', this.remoteRoot, this.cfg.containerName, ...argv],
      { timeoutMs: opts.timeoutMs ?? 600_000 },
    );
    const state = loadState(this.rootDir, this.autoSleepMinutes);
    const machine = AutoSleepStateMachine.fromState({
      ...state,
      autoSleepMinutes: this.autoSleepMinutes,
      hourlyRateUsd: 0,
    });
    machine.touch();
    saveState(
      this.rootDir,
      machine.applyToState({
        ...state,
        engine: 'rosetta-docker',
        containerName: this.cfg.containerName,
        remoteDir: this.remoteRoot,
      }),
    );
    return res;
  }

  async status(): Promise<EngineStatus> {
    const state = loadState(this.rootDir, this.autoSleepMinutes);
    const machine = AutoSleepStateMachine.fromState({
      ...state,
      autoSleepMinutes: this.autoSleepMinutes,
      hourlyRateUsd: 0,
    });
    const snap = machine.snapshot();
    return {
      engine: 'rosetta-docker',
      lifecycle: snap.lifecycle,
      connected: snap.lifecycle === 'running',
      target: this.cfg.containerName,
      remoteRoot: this.remoteRoot,
      autoSleepMinutes: snap.autoSleepMinutes,
      hourlyRateUsd: 0,
      elapsedMs: snap.elapsedMs,
      remainingMs: snap.remainingMs,
      estimatedCostUsd: 0,
      detail:
        snap.lifecycle === 'running'
          ? `Local Rosetta 2 container ${this.cfg.containerName} running ($0/hr)`
          : `Local Rosetta 2 container ${this.cfg.containerName} stopped ($0/hr)`,
    };
  }

  async down(): Promise<EngineDownResult> {
    const state = loadState(this.rootDir, this.autoSleepMinutes);
    const machine = AutoSleepStateMachine.fromState(state);
    const changed = machine.markStopped();

    const dockerBin = await this.resolveDockerBin();
    await this.runner(dockerBin, ['rm', '-f', this.cfg.containerName], {
      timeoutMs: 15_000,
    }).catch(() => undefined);

    saveState(
      this.rootDir,
      machine.applyToState({
        ...state,
        engine: 'rosetta-docker',
        containerName: this.cfg.containerName,
        remoteDir: this.remoteRoot,
        lastError: null,
      }),
    );

    return {
      engine: 'rosetta-docker',
      alreadyStopped: !changed,
      message: changed
        ? `Stopped and removed local Rosetta 2 container ${this.cfg.containerName} (cache volume preserved).`
        : `Local Rosetta 2 container ${this.cfg.containerName} is already stopped.`,
    };
  }
}
