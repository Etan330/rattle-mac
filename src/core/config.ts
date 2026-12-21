import fs from 'node:fs';
import path from 'node:path';
import { EXIT_ENV_ERROR, RattleMacError } from './exit-codes.js';
import type { ProjectKind } from './project.js';
import {
  validateDockerRef,
  validateGitRef,
  validateRemoteDir,
  validateSshPort,
  validateSshTarget,
} from '../exec/shell-escape.js';

export const CONFIG_FILENAME = '.rattlemac.json';
export const DEFAULT_AUTO_SLEEP_MINUTES = 15;
export const MAX_UNCONFIRMED_AUTO_SLEEP_MINUTES = 60;
export const OFFICIAL_RATTLE_REPO = 'https://github.com/anthropics/rattle.git';
export const DEFAULT_RATTLE_REF = '3237c1496bb7566637d2bacf51c67d8c984d4e56';
export const DEFAULT_LOCAL_ANTT_IMAGE = 'rattle-mac-antt:local';
export const DEFAULT_LOCAL_RATTLE_IMAGE = 'rattle-mac-rattle:local';

export type DockerBuildTarget = 'antt' | 'rattle-full';

export type EngineChoice = 'auto' | 'ssh' | 'rosetta-docker' | 'cloud';

export interface SshConfig {
  host: string;
  port?: number;
  identityFile?: string;
  remoteDir: string;
  controlMaster?: boolean;
}

export interface RosettaDockerConfig {
  image: string;
  containerName: string;
  workdir: string;
  buildTarget?: DockerBuildTarget;
  rattleRef?: string;
  buildJobs?: number;
  allowLowRam?: boolean;
}

export interface CloudConfig {
  provider: 'hetzner' | 'custom';
  serverType: string;
  location: string;
  image: string;
  apiTokenEnv: string;
  remoteDir: string;
  hourlyRateUsd?: number;
  sshKeyName?: string;
}

export interface CostGuardConfig {
  autoSleepMinutes: number;
  confirmAutoSleepOverride?: boolean;
}

export interface RattleMacConfig {
  schemaVersion: 1;
  engine: EngineChoice;
  projectKind?: ProjectKind;
  target?: string;
  ssh?: SshConfig;
  rosettaDocker?: RosettaDockerConfig;
  cloud?: CloudConfig;
  costGuard: CostGuardConfig;
  commands?: {
    check?: string[];
    prove?: string[];
  };
  extraIgnores?: string[];
}

const SECRET_VALUE_PATTERNS: ReadonlyArray<{ label: string; pattern: RegExp }> = [
  { label: 'PEM private key block', pattern: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/ },
  { label: 'OpenSSH private key block', pattern: /-----BEGIN OPENSSH PRIVATE KEY-----/ },
  { label: 'AWS access key id', pattern: /\bAKIA[0-9A-Z]{16}\b/ },
  { label: 'GitHub token', pattern: /\bgh[pousr]_[A-Za-z0-9_]{20,}\b/ },
  { label: 'API secret key prefix', pattern: /\bsk-[A-Za-z0-9_-]{20,}\b/ },
];

const SECRET_KEY_NAMES = new Set([
  'apikey',
  'api_key',
  'apitoken',
  'api_token',
  'secret',
  'privatekey',
  'private_key',
  'password',
  'accesstoken',
  'access_token',
]);

export function validateAutoSleep(
  minutes: number,
  confirmOverride = false,
): number {
  if (typeof minutes !== 'number' || !Number.isFinite(minutes) || minutes < 0) {
    throw new RattleMacError(
      `Invalid autoSleepMinutes (${String(minutes)}). Must be a non-negative number.`,
      {
        exitCode: EXIT_ENV_ERROR,
        code: 'INVALID_AUTO_SLEEP',
        hint: `Keep costGuard.autoSleepMinutes at ${DEFAULT_AUTO_SLEEP_MINUTES} (default).`,
      },
    );
  }
  if (minutes === 0 && !confirmOverride) {
    throw new RattleMacError(
      'Refusing to disable auto-sleep without explicit confirmation.',
      {
        exitCode: EXIT_ENV_ERROR,
        code: 'AUTO_SLEEP_CONFIRM_REQUIRED',
        hint: 'Pass --confirm-disable-auto-sleep (or set costGuard.confirmAutoSleepOverride: true) only if you accept uncapped cloud billing.',
      },
    );
  }
  if (minutes > MAX_UNCONFIRMED_AUTO_SLEEP_MINUTES && !confirmOverride) {
    throw new RattleMacError(
      `autoSleepMinutes (${minutes}) exceeds the ${MAX_UNCONFIRMED_AUTO_SLEEP_MINUTES}m safety ceiling without explicit confirmation.`,
      {
        exitCode: EXIT_ENV_ERROR,
        code: 'AUTO_SLEEP_CONFIRM_REQUIRED',
        hint: `Use <= ${MAX_UNCONFIRMED_AUTO_SLEEP_MINUTES} minutes, or pass --confirm-disable-auto-sleep / confirmAutoSleepOverride: true.`,
      },
    );
  }
  return minutes;
}

export function rejectInlineSecrets(obj: unknown, keyPath = ''): void {
  if (typeof obj === 'string') {
    for (const rule of SECRET_VALUE_PATTERNS) {
      if (rule.pattern.test(obj)) {
        throw new RattleMacError(
          `Refusing config containing inline secret (${rule.label}) at "${keyPath || 'root'}".`,
          {
            exitCode: EXIT_ENV_ERROR,
            code: 'INLINE_SECRET_DETECTED',
            hint: 'Store API tokens in environment variables (referenced by cloud.apiTokenEnv) and SSH keys in ~/.ssh/.',
          },
        );
      }
    }
    return;
  }
  if (Array.isArray(obj)) {
    obj.forEach((item, idx) => rejectInlineSecrets(item, `${keyPath}[${idx}]`));
    return;
  }
  if (obj !== null && typeof obj === 'object') {
    for (const [key, value] of Object.entries(obj)) {
      if (SECRET_KEY_NAMES.has(key.toLowerCase()) && typeof value === 'string' && value.length > 0) {
        throw new RattleMacError(
          `Refusing inline credential field "${keyPath ? `${keyPath}.` : ''}${key}" in ${CONFIG_FILENAME}.`,
          {
            exitCode: EXIT_ENV_ERROR,
            code: 'INLINE_SECRET_DETECTED',
            hint: 'Use cloud.apiTokenEnv to name an environment variable (e.g. "HETZNER_API_TOKEN") instead of pasting secrets.',
          },
        );
      }
      rejectInlineSecrets(value, keyPath ? `${keyPath}.${key}` : key);
    }
  }
}

export function validateConfig(raw: unknown): RattleMacConfig {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new RattleMacError(`${CONFIG_FILENAME} must contain a JSON object.`, {
      exitCode: EXIT_ENV_ERROR,
      code: 'INVALID_CONFIG',
    });
  }

  rejectInlineSecrets(raw);

  const cfg = raw as Record<string, unknown>;
  const schemaVersion = cfg['schemaVersion'] ?? 1;
  if (schemaVersion !== 1) {
    throw new RattleMacError(`Unsupported config schemaVersion: ${String(schemaVersion)}.`, {
      exitCode: EXIT_ENV_ERROR,
      code: 'INVALID_CONFIG',
    });
  }

  const engine = (cfg['engine'] ?? 'auto') as string;
  if (!['auto', 'ssh', 'rosetta-docker', 'cloud'].includes(engine)) {
    throw new RattleMacError(
      `Invalid engine "${engine}". Must be one of: auto, ssh, rosetta-docker, cloud.`,
      { exitCode: EXIT_ENV_ERROR, code: 'INVALID_CONFIG' },
    );
  }

  const costGuardRaw = (cfg['costGuard'] ?? {}) as Record<string, unknown>;
  const autoSleepMinutes =
    typeof costGuardRaw['autoSleepMinutes'] === 'number'
      ? costGuardRaw['autoSleepMinutes']
      : DEFAULT_AUTO_SLEEP_MINUTES;
  const confirmAutoSleepOverride = costGuardRaw['confirmAutoSleepOverride'] === true;
  validateAutoSleep(autoSleepMinutes, confirmAutoSleepOverride);

  const validated: RattleMacConfig = {
    schemaVersion: 1,
    engine: engine as EngineChoice,
    costGuard: {
      autoSleepMinutes,
      ...(confirmAutoSleepOverride ? { confirmAutoSleepOverride: true } : {}),
    },
  };

  if (typeof cfg['projectKind'] === 'string') {
    if (!['rattle-bazel', 'antt', 'custom'].includes(cfg['projectKind'])) {
      throw new RattleMacError(`Invalid projectKind "${cfg['projectKind']}".`, {
        exitCode: EXIT_ENV_ERROR,
        code: 'INVALID_CONFIG',
      });
    }
    validated.projectKind = cfg['projectKind'] as ProjectKind;
  }

  if (typeof cfg['target'] === 'string' && cfg['target'].trim().length > 0) {
    validated.target = cfg['target'].trim();
  }

  if (cfg['ssh'] && typeof cfg['ssh'] === 'object') {
    const ssh = cfg['ssh'] as Record<string, unknown>;
    if (typeof ssh['host'] !== 'string' || typeof ssh['remoteDir'] !== 'string') {
      throw new RattleMacError('`ssh.host` and `ssh.remoteDir` must be strings.', {
        exitCode: EXIT_ENV_ERROR,
        code: 'INVALID_CONFIG',
      });
    }
    const sshCfg: SshConfig = {
      host: validateSshTarget(ssh['host']),
      remoteDir: validateRemoteDir(ssh['remoteDir']),
      controlMaster: ssh['controlMaster'] !== false,
    };
    if (ssh['port'] !== undefined) {
      sshCfg.port = validateSshPort(Number(ssh['port']));
    }
    if (typeof ssh['identityFile'] === 'string' && ssh['identityFile'].trim().length > 0) {
      sshCfg.identityFile = ssh['identityFile'].trim();
    }
    validated.ssh = sshCfg;
  }

  if (cfg['rosettaDocker'] && typeof cfg['rosettaDocker'] === 'object') {
    const rd = cfg['rosettaDocker'] as Record<string, unknown>;
    if (
      typeof rd['image'] !== 'string' ||
      typeof rd['containerName'] !== 'string' ||
      typeof rd['workdir'] !== 'string'
    ) {
      throw new RattleMacError(
        '`rosettaDocker.image`, `rosettaDocker.containerName`, and `rosettaDocker.workdir` must be strings.',
        { exitCode: EXIT_ENV_ERROR, code: 'INVALID_CONFIG' },
      );
    }
    const rdConfig: RosettaDockerConfig = {
      image: validateDockerRef(rd['image']),
      containerName: validateDockerRef(rd['containerName']),
      workdir: validateRemoteDir(rd['workdir']),
      ...(rd['allowLowRam'] === true ? { allowLowRam: true } : {}),
    };
    if (rd['buildTarget'] !== undefined) {
      if (rd['buildTarget'] !== 'antt' && rd['buildTarget'] !== 'rattle-full') {
        throw new RattleMacError(
          `Invalid rosettaDocker.buildTarget "${String(rd['buildTarget'])}". Expected "antt" or "rattle-full".`,
          { exitCode: EXIT_ENV_ERROR, code: 'INVALID_CONFIG' },
        );
      }
      rdConfig.buildTarget = rd['buildTarget'];
    }
    if (rd['rattleRef'] !== undefined) {
      if (typeof rd['rattleRef'] !== 'string') {
        throw new RattleMacError('`rosettaDocker.rattleRef` must be a string.', {
          exitCode: EXIT_ENV_ERROR,
          code: 'INVALID_CONFIG',
        });
      }
      rdConfig.rattleRef = validateGitRef(rd['rattleRef']);
    }
    if (rd['buildJobs'] !== undefined) {
      const jobs = rd['buildJobs'];
      if (typeof jobs !== 'number' || !Number.isInteger(jobs) || jobs < 1 || jobs > 32) {
        throw new RattleMacError(
          `Invalid rosettaDocker.buildJobs (${String(jobs)}). Must be an integer between 1 and 32.`,
          { exitCode: EXIT_ENV_ERROR, code: 'INVALID_CONFIG' },
        );
      }
      rdConfig.buildJobs = jobs;
    }
    validated.rosettaDocker = rdConfig;
  }

  if (cfg['cloud'] && typeof cfg['cloud'] === 'object') {
    const cloud = cfg['cloud'] as Record<string, unknown>;
    const provider = (cloud['provider'] ?? 'hetzner') as string;
    if (!['hetzner', 'custom'].includes(provider)) {
      throw new RattleMacError(`Unsupported cloud.provider "${provider}".`, {
        exitCode: EXIT_ENV_ERROR,
        code: 'INVALID_CONFIG',
      });
    }
    if (typeof cloud['apiTokenEnv'] !== 'string' || !/^[A-Z_][A-Z0-9_]*$/.test(cloud['apiTokenEnv'])) {
      throw new RattleMacError(
        '`cloud.apiTokenEnv` must be a valid uppercase environment variable name (e.g. "HETZNER_API_TOKEN").',
        { exitCode: EXIT_ENV_ERROR, code: 'INVALID_CONFIG' },
      );
    }
    validated.cloud = {
      provider: provider as 'hetzner' | 'custom',
      serverType: typeof cloud['serverType'] === 'string' ? cloud['serverType'] : 'cpx51',
      location: typeof cloud['location'] === 'string' ? cloud['location'] : 'nbg1',
      image: typeof cloud['image'] === 'string' ? cloud['image'] : 'ubuntu-24.04',
      apiTokenEnv: cloud['apiTokenEnv'],
      remoteDir:
        typeof cloud['remoteDir'] === 'string'
          ? validateRemoteDir(cloud['remoteDir'])
          : '/workspace/rattle-mac-project',
      ...(typeof cloud['hourlyRateUsd'] === 'number' && cloud['hourlyRateUsd'] >= 0
        ? { hourlyRateUsd: cloud['hourlyRateUsd'] }
        : {}),
      ...(typeof cloud['sshKeyName'] === 'string' && cloud['sshKeyName'].trim().length > 0
        ? { sshKeyName: cloud['sshKeyName'].trim() }
        : {}),
    };
  }

  if (cfg['commands'] && typeof cfg['commands'] === 'object') {
    const cmds = cfg['commands'] as Record<string, unknown>;
    validated.commands = {};
    if (Array.isArray(cmds['check']) && cmds['check'].every((x) => typeof x === 'string')) {
      validated.commands.check = cmds['check'] as string[];
    }
    if (Array.isArray(cmds['prove']) && cmds['prove'].every((x) => typeof x === 'string')) {
      validated.commands.prove = cmds['prove'] as string[];
    }
  }

  if (Array.isArray(cfg['extraIgnores']) && cfg['extraIgnores'].every((x) => typeof x === 'string')) {
    validated.extraIgnores = cfg['extraIgnores'] as string[];
  }

  return validated;
}

export function createDefaultConfig(opts: {
  engine?: EngineChoice;
  projectKind?: ProjectKind;
  target?: string | null;
  projectName?: string;
}): RattleMacConfig {
  const safeName = (opts.projectName ?? 'project')
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'project';
  const projectKind = opts.projectKind ?? 'rattle-bazel';
  const defaultImage =
    projectKind === 'antt' ? DEFAULT_LOCAL_ANTT_IMAGE : DEFAULT_LOCAL_RATTLE_IMAGE;
  const buildTarget: DockerBuildTarget = projectKind === 'antt' ? 'antt' : 'rattle-full';
  return {
    schemaVersion: 1,
    engine: opts.engine ?? 'auto',
    projectKind,
    ...(opts.target ? { target: opts.target } : {}),
    rosettaDocker: {
      image: defaultImage,
      containerName: `rattle-mac-${safeName}`,
      workdir: `/workspace/${safeName}`,
      buildTarget,
      rattleRef: DEFAULT_RATTLE_REF,
    },
    cloud: {
      provider: 'hetzner',
      serverType: 'cpx51',
      location: 'nbg1',
      image: 'ubuntu-24.04',
      apiTokenEnv: 'HETZNER_API_TOKEN',
      remoteDir: `/workspace/${safeName}`,
      hourlyRateUsd: 0.095,
    },
    costGuard: {
      autoSleepMinutes: DEFAULT_AUTO_SLEEP_MINUTES,
    },
    extraIgnores: [],
  };
}

export function configPath(rootDir: string): string {
  return path.join(rootDir, CONFIG_FILENAME);
}

export function loadConfig(rootDir: string): RattleMacConfig | null {
  const filePath = configPath(rootDir);
  if (!fs.existsSync(filePath)) {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (err) {
    throw new RattleMacError(`Failed to parse ${CONFIG_FILENAME}: ${(err as Error).message}`, {
      exitCode: EXIT_ENV_ERROR,
      code: 'INVALID_CONFIG',
      hint: `Fix JSON syntax in ${filePath} or run \`rattle-mac init --force\`.`,
      cause: err,
    });
  }
  return validateConfig(parsed);
}

export function saveConfig(rootDir: string, cfg: RattleMacConfig): string {
  const validated = validateConfig(cfg);
  const filePath = configPath(rootDir);
  fs.writeFileSync(filePath, `${JSON.stringify(validated, null, 2)}\n`, 'utf8');
  return filePath;
}
