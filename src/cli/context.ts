import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_AUTO_SLEEP_MINUTES,
  DEFAULT_LOCAL_ANTT_IMAGE,
  DEFAULT_LOCAL_RATTLE_IMAGE,
  DEFAULT_RATTLE_REF,
  loadConfig,
  type EngineChoice,
  type RattleMacConfig,
} from '../core/config.js';
import { EXIT_ENV_ERROR, RattleMacError } from '../core/exit-codes.js';
import { detectProjectKind } from '../core/project.js';
import { loadState } from '../core/state.js';
import { probeMacEnvironment } from '../platform/darwin.js';
import { CloudProvider } from '../providers/cloud.js';
import { RosettaDockerProvider } from '../providers/rosetta-docker.js';
import { ByoSshProvider } from '../providers/ssh.js';
import type { EngineProvider, ResolvedEngineKind } from '../providers/types.js';
import {
  validateDockerRef,
  validateGitRef,
  validateRemoteDir,
  validateSshTarget,
} from '../exec/shell-escape.js';

export interface ResolveProviderOptions {
  rootDir: string;
  config: RattleMacConfig | null;
  engineOverride?: EngineChoice;
  hostOverride?: string;
  remoteDirOverride?: string;
  imageOverride?: string;
  rattleRefOverride?: string;
  buildJobsOverride?: number;
  streamBuildOutput?: boolean;
  autoSleepMinutesOverride?: number;
}

export async function resolveEngineKind(
  requested: EngineChoice,
  config: RattleMacConfig | null,
  hostOverride?: string,
): Promise<ResolvedEngineKind> {
  if (hostOverride) {
    return 'ssh';
  }
  if (requested === 'ssh' || requested === 'rosetta-docker' || requested === 'cloud') {
    return requested;
  }
  if (config?.ssh?.host) {
    return 'ssh';
  }
  const env = await probeMacEnvironment();
  return env.recommendedEngine;
}

export async function createProvider(opts: ResolveProviderOptions): Promise<EngineProvider> {
  const cfg = opts.config ?? loadConfig(opts.rootDir);
  const requestedEngine = opts.engineOverride ?? cfg?.engine ?? 'auto';
  const kind = await resolveEngineKind(requestedEngine, cfg, opts.hostOverride);
  const autoSleepMinutes =
    opts.autoSleepMinutesOverride ?? cfg?.costGuard.autoSleepMinutes ?? DEFAULT_AUTO_SLEEP_MINUTES;
  const projectName = path
    .basename(opts.rootDir)
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-') || 'project';

  if (kind === 'ssh') {
    const state = loadState(opts.rootDir, autoSleepMinutes);
    const host = opts.hostOverride ?? cfg?.ssh?.host ?? state.remoteHost;
    if (!host) {
      throw new RattleMacError(
        'No SSH host configured for engine "ssh".',
        {
          exitCode: EXIT_ENV_ERROR,
          code: 'MISSING_SSH_HOST',
          hint: 'Pass --host user@x86-linux or add `ssh.host` in `.rattlemac.json` (run `rattle-mac init --host user@host`).',
        },
      );
    }
    const remoteDir =
      opts.remoteDirOverride ??
      cfg?.ssh?.remoteDir ??
      state.remoteDir ??
      `/workspace/${projectName}`;
    return new ByoSshProvider({
      rootDir: opts.rootDir,
      sshConfig: {
        host: validateSshTarget(host),
        port: cfg?.ssh?.port,
        identityFile: cfg?.ssh?.identityFile,
        remoteDir: validateRemoteDir(remoteDir),
        controlMaster: cfg?.ssh?.controlMaster,
      },
      autoSleepMinutes,
    });
  }

  if (kind === 'rosetta-docker') {
    const detected = detectProjectKind(opts.rootDir);
    const projectKind = cfg?.projectKind ?? detected.kind;
    const isRattleBazel = projectKind === 'rattle-bazel';
    const baseDocker = cfg?.rosettaDocker ?? {
      image: isRattleBazel ? DEFAULT_LOCAL_RATTLE_IMAGE : DEFAULT_LOCAL_ANTT_IMAGE,
      containerName: `rattle-mac-${projectName}`,
      workdir: `/workspace/${projectName}`,
      buildTarget: isRattleBazel ? ('rattle-full' as const) : ('antt' as const),
      rattleRef: DEFAULT_RATTLE_REF,
    };
    return new RosettaDockerProvider({
      rootDir: opts.rootDir,
      dockerConfig: {
        ...baseDocker,
        ...(opts.imageOverride ? { image: validateDockerRef(opts.imageOverride) } : {}),
        ...(opts.rattleRefOverride ? { rattleRef: validateGitRef(opts.rattleRefOverride) } : {}),
        ...(opts.buildJobsOverride !== undefined ? { buildJobs: opts.buildJobsOverride } : {}),
      },
      autoSleepMinutes,
      streamBuildOutput: opts.streamBuildOutput,
    });
  }

  return new CloudProvider({
    rootDir: opts.rootDir,
    cloudConfig: cfg?.cloud ?? {
      provider: 'hetzner',
      serverType: 'cpx51',
      location: 'nbg1',
      image: 'ubuntu-24.04',
      apiTokenEnv: 'HETZNER_API_TOKEN',
      remoteDir: `/workspace/${projectName}`,
      hourlyRateUsd: 0.095,
    },
    autoSleepMinutes,
  });
}

export function ensureGitignoreHasStateDir(rootDir: string): boolean {
  const gitignorePath = path.join(rootDir, '.gitignore');
  const entry = '.rattlemac/';
  if (!fs.existsSync(gitignorePath)) {
    fs.writeFileSync(gitignorePath, `${entry}\n`, 'utf8');
    return true;
  }
  const existing = fs.readFileSync(gitignorePath, 'utf8');
  const lines = existing.split('\n').map((l) => l.trim());
  if (lines.includes(entry) || lines.includes('.rattlemac')) {
    return false;
  }
  const sep = existing.endsWith('\n') || existing.length === 0 ? '' : '\n';
  fs.writeFileSync(gitignorePath, `${existing}${sep}${entry}\n`, 'utf8');
  return true;
}

export function resolveProject(rootDir: string, cfg: RattleMacConfig | null) {
  const detected = detectProjectKind(rootDir);
  return {
    kind: cfg?.projectKind ?? detected.kind,
    target: cfg?.target ?? detected.defaultTarget,
    reason: detected.reason,
  };
}
