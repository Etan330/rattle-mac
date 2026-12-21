import fs from 'node:fs';
import os from 'node:os';
import { EXIT_ENV_ERROR, RattleMacError } from '../core/exit-codes.js';
import { runProcess, type RunProcessResult } from '../exec/runner.js';

export type RecommendedEngine = 'rosetta-docker' | 'ssh';

export interface MacEnvironmentReport {
  platform: NodeJS.Platform;
  arch: string;
  macOSVersion: string;
  memoryGiB: number;
  cpuCount: number;
  hasRosetta2: boolean;
  tools: {
    ssh: string | null;
    rsync: string | null;
    git: string | null;
    docker: string | null;
    orb: string | null;
    colima: string | null;
  };
  dockerRunning: boolean;
  recommendedEngine: RecommendedEngine;
  recommendationReason: string;
  warnings: string[];
}

export interface ProbeDeps {
  platform?: NodeJS.Platform;
  arch?: string;
  totalMemBytes?: number;
  cpuCount?: number;
  fileExists?: (filePath: string) => boolean;
  exec?: (bin: string, args: string[], timeoutMs?: number) => Promise<RunProcessResult>;
}

const ROSETTA_RUNTIME_PATH = '/Library/Apple/usr/libexec/oah/libRosettaRuntime';

export function assertDarwin(platform: NodeJS.Platform = process.platform): void {
  if (platform !== 'darwin') {
    throw new RattleMacError(
      `RattleMac currently supports macOS only (detected platform: ${platform}).`,
      {
        exitCode: EXIT_ENV_ERROR,
        code: 'UNSUPPORTED_PLATFORM',
        hint:
          platform === 'linux'
            ? 'On x86-64 Linux with AVX2, run upstream anthropics/rattle directly without RattleMac.'
            : 'RattleMac is intentionally macOS-only (darwin). Please run it from macOS.',
      },
    );
  }
}

async function defaultExec(bin: string, args: string[], timeoutMs = 4000): Promise<RunProcessResult> {
  return runProcess(bin, args, { timeoutMs });
}

async function locateBinary(
  name: string,
  exec: (bin: string, args: string[], timeoutMs?: number) => Promise<RunProcessResult>,
): Promise<string | null> {
  const res = await exec('/usr/bin/which', [name], 3000);
  if (res.exitCode !== 0) {
    return null;
  }
  const found = res.stdout.trim().split('\n')[0]?.trim();
  return found && found.length > 0 ? found : null;
}

export function recommendEngine(input: {
  arch: string;
  memoryGiB: number;
  hasRosetta2: boolean;
  hasOrb: boolean;
  hasDocker: boolean;
  dockerRunning: boolean;
}): { engine: RecommendedEngine; reason: string; warnings: string[] } {
  const warnings: string[] = [];

  if (input.memoryGiB < 32) {
    if (input.memoryGiB < 16) {
      warnings.push(
        `Only ${input.memoryGiB.toFixed(1)} GiB RAM detected. Local Linux VM builds are very likely to OOM; use a remote x86-64 Linux host.`,
      );
    }
    return {
      engine: 'ssh',
      reason: `${input.memoryGiB.toFixed(0)} GiB RAM detected; full Rattle Bazel builds need 16+ GiB inside Linux (32 GiB to bootstrap from source), so remote x86-64 Linux (SSH/cloud) is recommended.`,
      warnings,
    };
  }

  if (input.arch === 'arm64' && !input.hasRosetta2) {
    warnings.push(
      'Rosetta 2 is not detected. Install it with `softwareupdate --install-rosetta --agree-to-license` to enable local linux/amd64 AVX2 containers.',
    );
    return {
      engine: 'ssh',
      reason: '32+ GiB RAM available, but Rosetta 2 is missing; defaulting to remote x86-64 Linux until Rosetta 2 is installed.',
      warnings,
    };
  }

  if (input.hasOrb || input.hasDocker) {
    if (!input.dockerRunning) {
      warnings.push(
        input.hasOrb
          ? 'OrbStack is installed but Docker engine is not currently responding. Launch OrbStack before running `rattle-mac up`.'
          : 'Docker is installed but the daemon is not currently running. Start Docker Desktop/OrbStack before running `rattle-mac up`.',
      );
    }
    return {
      engine: 'rosetta-docker',
      reason: `${input.memoryGiB.toFixed(0)} GiB RAM with ${input.hasOrb ? 'OrbStack' : 'Docker'} detected${input.arch === 'arm64' ? ' and Rosetta 2 ready' : ''}; local linux/amd64 AVX2 container mode is recommended (zero cloud cost).`,
      warnings,
    };
  }

  warnings.push(
    '32+ GiB RAM detected, but neither OrbStack nor Docker is installed. Install OrbStack (recommended) or Docker Desktop to run local Rosetta 2 containers with zero cloud fees.',
  );
  return {
    engine: 'ssh',
    reason: 'No local container runtime (OrbStack/Docker) detected; defaulting to remote x86-64 Linux.',
    warnings,
  };
}

export async function probeMacEnvironment(deps: ProbeDeps = {}): Promise<MacEnvironmentReport> {
  const platform = deps.platform ?? process.platform;
  assertDarwin(platform);

  const arch = deps.arch ?? os.arch();
  const totalMemBytes = deps.totalMemBytes ?? os.totalmem();
  const memoryGiB = totalMemBytes / 1024 ** 3;
  const cpuCount = deps.cpuCount ?? os.cpus().length;
  const fileExists = deps.fileExists ?? fs.existsSync;
  const exec = deps.exec ?? defaultExec;

  const swVers = await exec('/usr/bin/sw_vers', ['-productVersion'], 3000);
  const macOSVersion = swVers.exitCode === 0 ? swVers.stdout.trim() : 'unknown';

  let hasRosetta2 = true;
  if (arch === 'arm64') {
    hasRosetta2 = fileExists(ROSETTA_RUNTIME_PATH);
    if (!hasRosetta2) {
      const archCheck = await exec('/usr/bin/arch', ['-x86_64', '/usr/bin/true'], 3000);
      hasRosetta2 = archCheck.exitCode === 0;
    }
  }

  const [ssh, rsync, git, docker, orb, colima] = await Promise.all([
    locateBinary('ssh', exec),
    locateBinary('rsync', exec),
    locateBinary('git', exec),
    locateBinary('docker', exec),
    locateBinary('orb', exec),
    locateBinary('colima', exec),
  ]);

  let dockerRunning = false;
  if (docker) {
    const info = await exec(docker, ['info', '--format', '{{.ServerVersion}}'], 4000);
    dockerRunning = info.exitCode === 0 && info.stdout.trim().length > 0;
  }

  const rec = recommendEngine({
    arch,
    memoryGiB,
    hasRosetta2,
    hasOrb: orb !== null,
    hasDocker: docker !== null,
    dockerRunning,
  });

  if (!ssh) {
    rec.warnings.push('System `ssh` binary not found in PATH.');
  }
  if (!rsync) {
    rec.warnings.push('System `rsync` binary not found in PATH.');
  }
  if (!git) {
    rec.warnings.push('`git` binary not found in PATH.');
  }

  return {
    platform,
    arch,
    macOSVersion,
    memoryGiB: Number(memoryGiB.toFixed(1)),
    cpuCount,
    hasRosetta2,
    tools: { ssh, rsync, git, docker, orb, colima },
    dockerRunning,
    recommendedEngine: rec.engine,
    recommendationReason: rec.reason,
    warnings: rec.warnings,
  };
}
