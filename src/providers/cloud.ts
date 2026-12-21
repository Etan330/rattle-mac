import type { CloudConfig } from '../core/config.js';
import { DEFAULT_AUTO_SLEEP_MINUTES } from '../core/config.js';
import { EXIT_ENV_ERROR, RattleMacError } from '../core/exit-codes.js';
import { loadState, saveState } from '../core/state.js';
import type { ProcessRunner, RunProcessResult } from '../exec/runner.js';
import { validateRemoteDir } from '../exec/shell-escape.js';
import type { ExecuteSyncResult } from '../sync/rsync.js';
import type { SyncPlan } from '../sync/planner.js';
import { AutoSleepStateMachine } from './auto-sleep.js';
import { ByoSshProvider } from './ssh.js';
import type {
  EngineDoctorReport,
  EngineDownResult,
  EngineProvider,
  EngineStatus,
  EngineUpResult,
} from './types.js';

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export interface CloudProviderOptions {
  rootDir: string;
  cloudConfig: CloudConfig;
  autoSleepMinutes?: number;
  fetchFn?: FetchLike;
  runner?: ProcessRunner;
}

const HETZNER_API_BASE = 'https://api.hetzner.cloud/v1';

export function buildCloudInitUserData(autoSleepMinutes: number): string {
  const effectiveMinutes = Math.max(0, Math.floor(autoSleepMinutes));
  const watchdogBlock =
    effectiveMinutes > 0
      ? [
          '  - path: /etc/cron.d/rattlemac-idle-watchdog',
          '    permissions: "0644"',
          '    content: |',
          `      * * * * * root IDLE_MINUTES=${effectiveMinutes} /usr/local/bin/rattlemac-idle-watchdog.sh`,
        ].join('\n')
      : '  # Auto-sleep explicitly disabled by user confirmation.';

  return [
    '#cloud-config',
    'package_update: true',
    'packages:',
    '  - curl',
    '  - git',
    '  - rsync',
    '  - gcc',
    'write_files:',
    watchdogBlock,
    '  - path: /usr/local/bin/rattlemac-idle-watchdog.sh',
    '    permissions: "0755"',
    '    content: |',
    '      #!/usr/bin/env bash',
    '      set -euo pipefail',
    `      IDLE_LIMIT="\${IDLE_MINUTES:-${effectiveMinutes > 0 ? effectiveMinutes : DEFAULT_AUTO_SLEEP_MINUTES}}"`,
    '      STATE_FILE=/var/run/rattlemac-last-active',
    '      NOW=$(date +%s)',
    '      if pgrep -x bazel >/dev/null || pgrep -x antt >/dev/null || pgrep -x rattle >/dev/null || who | grep -q .; then',
    '        echo "$NOW" > "$STATE_FILE"',
    '        exit 0',
    '      fi',
    '      LAST=$(cat "$STATE_FILE" 2>/dev/null || echo "$NOW")',
    '      if [ $((NOW - LAST)) -ge $((IDLE_LIMIT * 60)) ]; then',
    '        /sbin/poweroff',
    '      fi',
  ].join('\n');
}

/**
 * Ephemeral on-demand x86-64 Linux cloud engine with mandatory auto-sleep cost guard.
 * Reads API tokens strictly from environment variables; never persists credentials to disk.
 */
export class CloudProvider implements EngineProvider {
  public readonly kind = 'cloud' as const;
  public readonly remoteRoot: string;
  private readonly rootDir: string;
  private readonly cfg: CloudConfig;
  private readonly autoSleepMinutes: number;
  private readonly fetchFn: FetchLike;
  private readonly runner?: ProcessRunner;

  constructor(opts: CloudProviderOptions) {
    this.rootDir = opts.rootDir;
    this.cfg = {
      ...opts.cloudConfig,
      remoteDir: validateRemoteDir(opts.cloudConfig.remoteDir),
    };
    this.remoteRoot = this.cfg.remoteDir;
    this.autoSleepMinutes = opts.autoSleepMinutes ?? DEFAULT_AUTO_SLEEP_MINUTES;
    this.fetchFn = opts.fetchFn ?? fetch;
    this.runner = opts.runner;
  }

  private getApiToken(): string {
    const token = process.env[this.cfg.apiTokenEnv]?.trim();
    if (!token) {
      throw new RattleMacError(
        `Missing cloud API token in environment variable "${this.cfg.apiTokenEnv}".`,
        {
          exitCode: EXIT_ENV_ERROR,
          code: 'MISSING_CLOUD_TOKEN',
          hint: `Export ${this.cfg.apiTokenEnv} in your shell (never commit tokens to .rattlemac.json), or use \`--engine ssh\`.`,
        },
      );
    }
    return token;
  }

  private sshDelegate(): ByoSshProvider {
    const state = loadState(this.rootDir, this.autoSleepMinutes);
    if (!state.cloudServerIp) {
      throw new RattleMacError(
        'No active cloud server recorded. Run `rattle-mac up --engine cloud` first.',
        {
          exitCode: EXIT_ENV_ERROR,
          code: 'CLOUD_NOT_RUNNING',
        },
      );
    }
    return new ByoSshProvider({
      rootDir: this.rootDir,
      sshConfig: {
        host: `root@${state.cloudServerIp}`,
        remoteDir: this.remoteRoot,
      },
      autoSleepMinutes: this.autoSleepMinutes,
      hourlyRateUsd: this.cfg.hourlyRateUsd ?? 0.095,
      runner: this.runner,
    });
  }

  async doctor(): Promise<EngineDoctorReport> {
    const hasToken = Boolean(process.env[this.cfg.apiTokenEnv]?.trim());
    return {
      engine: 'cloud',
      ok: hasToken && this.cfg.provider === 'hetzner',
      arch: 'x86_64 (cloud)',
      hasAvx2: true,
      memoryGiB: null,
      checks: [
        {
          name: 'Cloud provider',
          ok: this.cfg.provider === 'hetzner',
          detail: `${this.cfg.provider} (${this.cfg.serverType} @ ${this.cfg.location})`,
          hint:
            this.cfg.provider === 'hetzner'
              ? undefined
              : 'Built-in cloud lifecycle adapter currently supports `hetzner`.',
        },
        {
          name: `API token env (${this.cfg.apiTokenEnv})`,
          ok: hasToken,
          detail: hasToken ? 'Present in environment (not stored on disk)' : 'Not set',
          hint: hasToken
            ? undefined
            : `Set \`export ${this.cfg.apiTokenEnv}=...\` in your shell before running \`rattle-mac up\`.`,
        },
        {
          name: 'Auto-sleep cost guard',
          ok: this.autoSleepMinutes > 0,
          detail:
            this.autoSleepMinutes > 0
              ? `Armed: ${this.autoSleepMinutes}m idle shutdown`
              : 'Disabled by explicit user override',
          hint:
            this.autoSleepMinutes > 0
              ? undefined
              : 'Re-enable `costGuard.autoSleepMinutes: 15` to prevent idle cloud billing.',
        },
      ],
    };
  }

  async up(): Promise<EngineUpResult> {
    if (this.cfg.provider !== 'hetzner') {
      throw new RattleMacError(
        `Cloud provider "${this.cfg.provider}" requires a custom SSH host. Configure \`ssh.host\` or use provider "hetzner".`,
        { exitCode: EXIT_ENV_ERROR, code: 'UNSUPPORTED_CLOUD_PROVIDER' },
      );
    }

    const token = this.getApiToken();
    const state = loadState(this.rootDir, this.autoSleepMinutes);
    if (state.cloudServerId && state.cloudServerIp && state.lifecycle === 'running') {
      return {
        engine: 'cloud',
        lifecycle: 'running',
        target: `${state.cloudServerId} (${state.cloudServerIp})`,
        remoteRoot: this.remoteRoot,
        hourlyRateUsd: this.cfg.hourlyRateUsd ?? 0.095,
        autoSleepMinutes: this.autoSleepMinutes,
        notes: ['Reusing existing active cloud server from local state.'],
      };
    }

    const body: Record<string, unknown> = {
      name: `rattle-mac-${Date.now().toString(36)}`,
      server_type: this.cfg.serverType,
      location: this.cfg.location,
      image: this.cfg.image,
      user_data: buildCloudInitUserData(this.autoSleepMinutes),
      labels: {
        managed_by: 'rattle-mac',
        auto_sleep_minutes: String(this.autoSleepMinutes),
      },
    };
    if (this.cfg.sshKeyName) {
      body['ssh_keys'] = [this.cfg.sshKeyName];
    }

    const res = await this.fetchFn(`${HETZNER_API_BASE}/servers`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new RattleMacError(
        `Hetzner Cloud create server failed (HTTP ${res.status}): ${errText.slice(0, 300)}`,
        { exitCode: EXIT_ENV_ERROR, code: 'CLOUD_CREATE_FAILED' },
      );
    }

    const payload = (await res.json()) as {
      server?: { id?: number; public_net?: { ipv4?: { ip?: string } } };
    };
    const serverId = payload.server?.id !== undefined ? String(payload.server.id) : null;
    const serverIp = payload.server?.public_net?.ipv4?.ip ?? null;
    if (!serverId || !serverIp) {
      throw new RattleMacError('Cloud API response missing server id or public IPv4.', {
        exitCode: EXIT_ENV_ERROR,
        code: 'CLOUD_RESPONSE_INVALID',
      });
    }

    const hourlyRate = this.cfg.hourlyRateUsd ?? 0.095;
    const machine = new AutoSleepStateMachine({
      autoSleepMinutes: this.autoSleepMinutes,
      hourlyRateUsd: hourlyRate,
    });
    machine.markRunning();
    saveState(
      this.rootDir,
      machine.applyToState({
        ...state,
        engine: 'cloud',
        cloudServerId: serverId,
        cloudServerIp: serverIp,
        remoteHost: `root@${serverIp}`,
        remoteDir: this.remoteRoot,
        lastError: null,
      }),
    );

    return {
      engine: 'cloud',
      lifecycle: 'running',
      target: `${serverId} (${serverIp})`,
      remoteRoot: this.remoteRoot,
      hourlyRateUsd: hourlyRate,
      autoSleepMinutes: this.autoSleepMinutes,
      notes: [
        `Provisioned Hetzner ${this.cfg.serverType} in ${this.cfg.location} (~$${hourlyRate.toFixed(3)}/hr).`,
        this.autoSleepMinutes > 0
          ? `Idle auto-sleep watchdog armed for ${this.autoSleepMinutes}m.`
          : 'WARNING: auto-sleep is disabled by explicit override.',
        'Wait ~30s for cloud-init, then run scripts/setup-remote-linux.sh or `rattle-mac check`.',
      ],
    };
  }

  async sync(plan: SyncPlan, opts: { dryRun?: boolean } = {}): Promise<ExecuteSyncResult> {
    if (opts.dryRun) {
      return {
        dryRun: true,
        plannedCount: plan.filesToSync.length,
        transferredCount: 0,
        totalBytes: plan.totalBytes,
        durationMs: 0,
        stdout: '',
        stderr: '',
      };
    }
    return this.sshDelegate().sync(plan, opts);
  }

  async exec(argv: readonly string[], opts: { timeoutMs?: number } = {}): Promise<RunProcessResult> {
    return this.sshDelegate().exec(argv, opts);
  }

  async status(): Promise<EngineStatus> {
    const state = loadState(this.rootDir, this.autoSleepMinutes);
    const machine = AutoSleepStateMachine.fromState({
      ...state,
      autoSleepMinutes: this.autoSleepMinutes,
      hourlyRateUsd: this.cfg.hourlyRateUsd ?? state.hourlyRateUsd,
    });
    const snap = machine.snapshot();
    return {
      engine: 'cloud',
      lifecycle: snap.lifecycle,
      connected: snap.lifecycle === 'running' && state.cloudServerId !== null,
      target: state.cloudServerId
        ? `${state.cloudServerId} (${state.cloudServerIp ?? 'pending IP'})`
        : `${this.cfg.provider}:${this.cfg.serverType}`,
      remoteRoot: this.remoteRoot,
      autoSleepMinutes: snap.autoSleepMinutes,
      hourlyRateUsd: snap.hourlyRateUsd,
      elapsedMs: snap.elapsedMs,
      remainingMs: snap.remainingMs,
      estimatedCostUsd: snap.estimatedCostUsd,
      detail:
        state.cloudServerId && snap.lifecycle === 'running'
          ? `Active cloud VM ${state.cloudServerId} (${state.cloudServerIp})`
          : `No active cloud VM (idle guard default: ${snap.autoSleepMinutes}m)`,
    };
  }

  async down(): Promise<EngineDownResult> {
    const state = loadState(this.rootDir, this.autoSleepMinutes);
    const machine = AutoSleepStateMachine.fromState(state);

    if (!state.cloudServerId) {
      machine.markStopped();
      saveState(
        this.rootDir,
        machine.applyToState({
          ...state,
          engine: 'cloud',
          remoteHost: null,
          cloudServerId: null,
          cloudServerIp: null,
          lastError: null,
        }),
      );
      return {
        engine: 'cloud',
        alreadyStopped: true,
        message: 'No active cloud server to shut down (already stopped).',
      };
    }

    if (this.cfg.provider === 'hetzner') {
      const token = this.getApiToken();
      const res = await this.fetchFn(`${HETZNER_API_BASE}/servers/${encodeURIComponent(state.cloudServerId)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      // 404 means the server was already deleted — treat as idempotent success.
      if (!res.ok && res.status !== 404) {
        const errText = await res.text().catch(() => '');
        throw new RattleMacError(
          `Failed to delete Hetzner server ${state.cloudServerId} (HTTP ${res.status}): ${errText.slice(0, 300)}`,
          { exitCode: EXIT_ENV_ERROR, code: 'CLOUD_DELETE_FAILED' },
        );
      }
    }

    const oldId = state.cloudServerId;
    machine.markStopped();
    saveState(
      this.rootDir,
      machine.applyToState({
        ...state,
        engine: 'cloud',
        remoteHost: null,
        cloudServerId: null,
        cloudServerIp: null,
        lastError: null,
      }),
    );

    return {
      engine: 'cloud',
      alreadyStopped: false,
      message: `Deleted cloud server ${oldId}; billing stopped.`,
    };
  }
}
