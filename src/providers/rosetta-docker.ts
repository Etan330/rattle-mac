import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_LOCAL_ANTT_IMAGE,
  DEFAULT_LOCAL_RATTLE_IMAGE,
  DEFAULT_RATTLE_REF,
  OFFICIAL_RATTLE_REPO,
  type DockerBuildTarget,
  type RosettaDockerConfig,
} from '../core/config.js';
import { EXIT_ENV_ERROR, RattleMacError } from '../core/exit-codes.js';
import { loadState, saveState, stateDir } from '../core/state.js';
import { runProcess, type ProcessRunner, type RunProcessResult } from '../exec/runner.js';
import { validateDockerRef, validateGitRef, validateRemoteDir } from '../exec/shell-escape.js';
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
  streamBuildOutput?: boolean;
}

export interface BuildLocalImageResult {
  image: string;
  target: DockerBuildTarget;
  rattleRepo: string;
  rattleRef: string;
  jobs: number;
  durationMs: number;
  dockerDir: string;
}

/**
 * Resolves the bundled `docker/` directory containing `Dockerfile`.
 * Works both from compiled `dist/providers/` and test `.test-dist/src/providers/`.
 */
export function resolveBundledDockerDir(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(here, '../../docker'),
    path.resolve(here, '../../../docker'),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'Dockerfile'))) {
      return dir;
    }
  }
  throw new RattleMacError(
    `Bundled Dockerfile not found (checked: ${candidates.join(', ')}).`,
    {
      exitCode: EXIT_ENV_ERROR,
      code: 'DOCKERFILE_NOT_FOUND',
      hint: 'Reinstall rattle-mac so the bundled docker/Dockerfile directory is present.',
    },
  );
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
  private readonly streamBuildOutput: boolean;

  constructor(opts: RosettaDockerProviderOptions) {
    this.rootDir = opts.rootDir;
    this.cfg = {
      ...opts.dockerConfig,
      image: validateDockerRef(opts.dockerConfig.image),
      containerName: validateDockerRef(opts.dockerConfig.containerName),
      workdir: validateRemoteDir(opts.dockerConfig.workdir),
      ...(opts.dockerConfig.rattleRef !== undefined
        ? { rattleRef: validateGitRef(opts.dockerConfig.rattleRef) }
        : {}),
    };
    this.remoteRoot = this.cfg.workdir;
    this.autoSleepMinutes = opts.autoSleepMinutes;
    this.explicitDockerBin = opts.dockerBin !== undefined;
    this.dockerBin = opts.dockerBin ?? 'docker';
    this.rsyncBin = opts.rsyncBin ?? '/usr/bin/rsync';
    this.runner = opts.runner ?? runProcess;
    this.stagingDir = path.join(stateDir(opts.rootDir), 'staging');
    this.streamBuildOutput = opts.streamBuildOutput ?? true;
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

  async buildLocalImage(opts: {
    target?: DockerBuildTarget;
    rattleRef?: string;
    image?: string;
    jobs?: number;
    noCache?: boolean;
    forceLowRam?: boolean;
    streamOutput?: boolean;
  } = {}): Promise<BuildLocalImageResult> {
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

    const target: DockerBuildTarget = opts.target ?? this.cfg.buildTarget ?? 'antt';
    const rattleRef = validateGitRef(opts.rattleRef ?? this.cfg.rattleRef ?? DEFAULT_RATTLE_REF);
    const imageTag = validateDockerRef(
      opts.image ?? (target === 'rattle-full' ? DEFAULT_LOCAL_RATTLE_IMAGE : DEFAULT_LOCAL_ANTT_IMAGE),
    );
    const jobs = opts.jobs ?? this.cfg.buildJobs ?? 2;
    if (!Number.isInteger(jobs) || jobs < 1 || jobs > 32) {
      throw new RattleMacError(
        `Invalid build jobs count (${String(jobs)}). Must be an integer between 1 and 32.`,
        { exitCode: EXIT_ENV_ERROR, code: 'INVALID_BUILD_JOBS' },
      );
    }

    if (
      target === 'rattle-full' &&
      report.memoryGiB !== null &&
      report.memoryGiB < 32 &&
      !this.cfg.allowLowRam &&
      !opts.forceLowRam
    ) {
      throw new RattleMacError(
        `Refusing local full Rattle bootstrap on ${report.memoryGiB} GiB RAM (upstream requires >= 32 GiB RAM and 4–6h).`,
        {
          exitCode: EXIT_ENV_ERROR,
          code: 'INSUFFICIENT_RAM_FOR_BOOTSTRAP',
          hint: 'Use a remote x86-64 Linux host (`--engine ssh` + scripts/setup-remote-linux.sh --with-rattle-bootstrap), build AnTT locally with `--target antt`, or pass `--force` to override.',
        },
      );
    }

    const dockerDir = resolveBundledDockerDir();
    const dockerBin = await this.resolveDockerBin();
    const timeoutMs = target === 'rattle-full' ? 28_800_000 : 2_400_000;
    const streamOutput = opts.streamOutput ?? this.streamBuildOutput;

    const buildArgs = [
      'build',
      '--platform',
      'linux/amd64',
      '--target',
      target,
      '--build-arg',
      `RATTLE_REPO=${OFFICIAL_RATTLE_REPO}`,
      '--build-arg',
      `RATTLE_REF=${rattleRef}`,
      '--build-arg',
      `CARGO_BUILD_JOBS=${String(jobs)}`,
      ...(opts.noCache ? ['--no-cache'] : []),
      '-t',
      imageTag,
      '-f',
      path.join(dockerDir, 'Dockerfile'),
      dockerDir,
    ];

    const res = await this.runner(dockerBin, buildArgs, {
      timeoutMs,
      ...(streamOutput
        ? {
            onStdout: (chunk: string) => process.stderr.write(chunk),
            onStderr: (chunk: string) => process.stderr.write(chunk),
          }
        : {}),
    });

    if (res.exitCode !== 0) {
      const tail = (res.stderr || res.stdout).trim().split('\n').slice(-20).join('\n');
      throw new RattleMacError(
        `Failed to build local image "${imageTag}" (target=${target}) from ${OFFICIAL_RATTLE_REPO}@${rattleRef.slice(0, 12)}${tail ? `:\n${tail}` : ''}`,
        {
          exitCode: EXIT_ENV_ERROR,
          code: 'DOCKER_BUILD_FAILED',
          hint: 'Ensure OrbStack/Docker has sufficient RAM (8+ GiB allocated inside OrbStack for AnTT) and network access to GitHub/crates.io.',
        },
      );
    }

    return {
      image: imageTag,
      target,
      rattleRepo: OFFICIAL_RATTLE_REPO,
      rattleRef,
      jobs,
      durationMs: res.durationMs,
      dockerDir,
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

    const notes: string[] = [];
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
        if (this.cfg.image === DEFAULT_LOCAL_ANTT_IMAGE) {
          const rattleRef = validateGitRef(this.cfg.rattleRef ?? DEFAULT_RATTLE_REF);
          if (this.streamBuildOutput) {
            process.stderr.write(
              `[build] Building ${this.cfg.image} locally from official ${OFFICIAL_RATTLE_REPO}@${rattleRef.slice(0, 12)} (zero third-party binaries; cached for future runs)...\n`,
            );
          }
          await this.buildLocalImage({
            target: 'antt',
            image: this.cfg.image,
            rattleRef,
            jobs: this.cfg.buildJobs,
            streamOutput: this.streamBuildOutput,
          });
          notes.push(
            `Built ${this.cfg.image} locally from official ${OFFICIAL_RATTLE_REPO}@${rattleRef.slice(0, 12)} (zero third-party binaries).`,
          );
        } else if (
          this.cfg.image === DEFAULT_LOCAL_RATTLE_IMAGE ||
          this.cfg.buildTarget === 'rattle-full'
        ) {
          throw new RattleMacError(
            `Local image "${this.cfg.image}" is not built yet. RattleMac never pulls third-party proof-checker binaries and will not silently start a 4–6h full Rattle bootstrap.`,
            {
              exitCode: EXIT_ENV_ERROR,
              code: 'LOCAL_IMAGE_NOT_BUILT',
              hint: 'Run `rattle-mac build-image --target rattle-full` (32+ GiB RAM, 4–6h), switch to `--engine ssh` with scripts/setup-remote-linux.sh, or start with standalone AnTT (`--scaffold antt`).',
            },
          );
        } else {
          throw new RattleMacError(
            `Local image "${this.cfg.image}" was not found locally. RattleMac never auto-pulls third-party proof-checker images.`,
            {
              exitCode: EXIT_ENV_ERROR,
              code: 'LOCAL_IMAGE_MISSING',
              hint: 'Run `rattle-mac build-image` to build from official anthropics/rattle source, or build/load your own audited image locally before running `rattle-mac up`.',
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
