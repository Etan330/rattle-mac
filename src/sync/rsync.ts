import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EXIT_ENV_ERROR, RattleMacError } from '../core/exit-codes.js';
import { runProcess, type ProcessRunner } from '../exec/runner.js';
import { shellQuote } from '../exec/shell-escape.js';
import type { SyncPlan } from './planner.js';

export interface BuildRsyncArgsOptions {
  filesFromPath: string;
  localRoot: string;
  destination: string;
  sshArgs?: readonly string[];
  dryRun?: boolean;
}

/**
 * Builds arguments compatible with macOS built-in `openrsync` (protocol 29 / rsync 2.6.9).
 * Deliberately avoids GNU-only flags (`--mkpath`, `--info=progress2`, `--from0`).
 */
export function buildRsyncArgs(opts: BuildRsyncArgsOptions): string[] {
  const args = [
    '-rtpz',
    `--files-from=${opts.filesFromPath}`,
    '--itemize-changes',
    '--safe-links',
  ];
  if (opts.dryRun) {
    args.push('--dry-run');
  }
  if (opts.sshArgs && opts.sshArgs.length > 0) {
    const rsh = ['ssh', ...opts.sshArgs].map((part) => shellQuote(part)).join(' ');
    args.push('-e', rsh);
  }
  const normalizedSrc = opts.localRoot.endsWith('/') ? opts.localRoot : `${opts.localRoot}/`;
  const normalizedDst = opts.destination.endsWith('/') ? opts.destination : `${opts.destination}/`;
  args.push(normalizedSrc, normalizedDst);
  return args;
}

/**
 * Counts files actually transferred from rsync `--itemize-changes` output.
 * Lines starting with `<f`, `>f`, `cL`, or `*deleting` denote actual changes.
 */
export function countTransferredItems(itemizeOutput: string): number {
  let count = 0;
  for (const rawLine of itemizeOutput.split('\n')) {
    const line = rawLine.trim();
    if (line.length === 0) continue;
    // Standard rsync/openrsync itemize markers for regular file updates:
    // `>f+++++++++ path`, `<f.st...... path`, `>f..t...... path`
    if (/^[><ch]f/.test(line) && !/^[><ch]f\.{9}/.test(line)) {
      count += 1;
    } else if (/^cL/.test(line)) {
      count += 1;
    }
  }
  return count;
}

export interface ExecuteSyncOptions {
  plan: SyncPlan;
  destination: string;
  sshArgs?: readonly string[];
  dryRun?: boolean;
  rsyncBin?: string;
  runner?: ProcessRunner;
}

export interface ExecuteSyncResult {
  dryRun: boolean;
  plannedCount: number;
  transferredCount: number;
  totalBytes: number;
  durationMs: number;
  stdout: string;
  stderr: string;
}

export async function executeSync(opts: ExecuteSyncOptions): Promise<ExecuteSyncResult> {
  const started = Date.now();
  if (opts.dryRun) {
    return {
      dryRun: true,
      plannedCount: opts.plan.filesToSync.length,
      transferredCount: 0,
      totalBytes: opts.plan.totalBytes,
      durationMs: Date.now() - started,
      stdout: '',
      stderr: '',
    };
  }

  if (opts.plan.filesToSync.length === 0) {
    return {
      dryRun: false,
      plannedCount: 0,
      transferredCount: 0,
      totalBytes: 0,
      durationMs: Date.now() - started,
      stdout: '',
      stderr: '',
    };
  }

  for (const relPath of opts.plan.filesToSync) {
    if (relPath.includes('\n') || relPath.includes('\r') || relPath.includes('\0')) {
      throw new RattleMacError(`Refusing to sync path containing control characters: ${relPath}`, {
        exitCode: EXIT_ENV_ERROR,
        code: 'INVALID_SYNC_PATH',
      });
    }
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rattle-mac-sync-'));
  const filesFromPath = path.join(tmpDir, 'files.txt');
  try {
    fs.writeFileSync(filesFromPath, `${opts.plan.filesToSync.join('\n')}\n`, {
      encoding: 'utf8',
      mode: 0o600,
    });
    const args = buildRsyncArgs({
      filesFromPath,
      localRoot: opts.plan.localRoot,
      destination: opts.destination,
      sshArgs: opts.sshArgs,
    });
    const runner = opts.runner ?? runProcess;
    const rsyncBin = opts.rsyncBin ?? '/usr/bin/rsync';
    const res = await runner(rsyncBin, args, { timeoutMs: 120_000 });
    if (res.exitCode !== 0) {
      throw new RattleMacError(
        `Sync failed (rsync exit ${res.exitCode}): ${res.stderr.trim() || res.stdout.trim() || 'unknown error'}`,
        {
          exitCode: EXIT_ENV_ERROR,
          code: 'SYNC_FAILED',
          hint: 'Verify SSH connectivity (`rattle-mac status` / `rattle-mac doctor`) and that remote directory is writable.',
        },
      );
    }

    return {
      dryRun: false,
      plannedCount: opts.plan.filesToSync.length,
      transferredCount: countTransferredItems(res.stdout),
      totalBytes: opts.plan.totalBytes,
      durationMs: Date.now() - started,
      stdout: res.stdout,
      stderr: res.stderr,
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}
