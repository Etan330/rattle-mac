import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_AUTO_SLEEP_MINUTES } from './config.js';

export type EngineLifecycleState = 'stopped' | 'starting' | 'running' | 'sleeping' | 'error';

export interface PersistedState {
  schemaVersion: 1;
  engine: 'ssh' | 'rosetta-docker' | 'cloud' | null;
  lifecycle: EngineLifecycleState;
  startedAt: string | null;
  lastActivityAt: string | null;
  autoSleepMinutes: number;
  hourlyRateUsd: number;
  remoteHost: string | null;
  remoteDir: string | null;
  containerName: string | null;
  cloudServerId: string | null;
  cloudServerIp: string | null;
  lastError: string | null;
}

export function stateDir(rootDir: string): string {
  return path.join(rootDir, '.rattlemac');
}

export function stateFilePath(rootDir: string): string {
  return path.join(stateDir(rootDir), 'state.json');
}

export function emptyState(autoSleepMinutes = DEFAULT_AUTO_SLEEP_MINUTES): PersistedState {
  return {
    schemaVersion: 1,
    engine: null,
    lifecycle: 'stopped',
    startedAt: null,
    lastActivityAt: null,
    autoSleepMinutes,
    hourlyRateUsd: 0,
    remoteHost: null,
    remoteDir: null,
    containerName: null,
    cloudServerId: null,
    cloudServerIp: null,
    lastError: null,
  };
}

export function loadState(rootDir: string, defaultAutoSleepMinutes = DEFAULT_AUTO_SLEEP_MINUTES): PersistedState {
  const filePath = stateFilePath(rootDir);
  if (!fs.existsSync(filePath)) {
    return emptyState(defaultAutoSleepMinutes);
  }
  try {
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<PersistedState>;
    return {
      ...emptyState(defaultAutoSleepMinutes),
      ...raw,
      schemaVersion: 1,
    };
  } catch {
    return emptyState(defaultAutoSleepMinutes);
  }
}

export function saveState(rootDir: string, state: PersistedState): string {
  const dir = stateDir(rootDir);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const filePath = stateFilePath(rootDir);
  const tmpPath = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(state, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpPath, filePath);
  return filePath;
}
