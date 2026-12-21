import fs from 'node:fs';
import path from 'node:path';
import { assertWithinRoot, inspectSymlink, resolveSafeRoot } from './boundary.js';
import {
  compileExtraIgnoreRules,
  evaluatePathPolicy,
  parseGitignoreRules,
  type IgnoreRule,
} from './ignore.js';

export interface BlockedSymlink {
  path: string;
  reason: 'symlink_escape' | 'broken_symlink';
}

export interface SyncPlan {
  localRoot: string;
  filesToSync: string[];
  skippedByPrivacy: string[];
  skippedByGitignore: string[];
  skippedByExtraIgnore: string[];
  blockedSymlinks: BlockedSymlink[];
  totalBytes: number;
}

export interface PlanSyncOptions {
  extraIgnores?: readonly string[];
}

function loadIgnoreFileRules(dirPath: string, baseRelDir: string, filename: string): IgnoreRule[] {
  const fullPath = path.join(dirPath, filename);
  try {
    const stat = fs.lstatSync(fullPath);
    if (!stat.isFile() || stat.isSymbolicLink()) {
      return [];
    }
    return parseGitignoreRules(fs.readFileSync(fullPath, 'utf8'), baseRelDir);
  } catch {
    return [];
  }
}

export function planSync(rootDir: string, opts: PlanSyncOptions = {}): SyncPlan {
  const resolvedRoot = resolveSafeRoot(rootDir);
  const extraRules = compileExtraIgnoreRules(opts.extraIgnores ?? []);

  const filesToSync: string[] = [];
  const skippedByPrivacy: string[] = [];
  const skippedByGitignore: string[] = [];
  const skippedByExtraIgnore: string[] = [];
  const blockedSymlinks: BlockedSymlink[] = [];
  let totalBytes = 0;

  const walk = (absDir: string, relDir: string, inheritedRules: readonly IgnoreRule[]): void => {
    const localGitignore = loadIgnoreFileRules(absDir, relDir, '.gitignore');
    const localRattleignore = loadIgnoreFileRules(absDir, relDir, '.rattlemacignore');
    const rules = [...inheritedRules, ...localGitignore, ...localRattleignore];

    const entries = fs
      .readdirSync(absDir, { withFileTypes: true })
      .sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      const relPath = relDir ? `${relDir}/${entry.name}` : entry.name;
      const fullPath = path.join(absDir, entry.name);

      if (entry.name.includes('\n') || entry.name.includes('\r') || entry.name.includes('\0')) {
        blockedSymlinks.push({ path: relPath, reason: 'symlink_escape' });
        continue;
      }

      if (entry.isSymbolicLink()) {
        const policy = evaluatePathPolicy(relPath, false, rules, extraRules);
        if (!policy.allowed) {
          if (policy.reason === 'privacy') skippedByPrivacy.push(relPath);
          else if (policy.reason === 'gitignore') skippedByGitignore.push(relPath);
          else skippedByExtraIgnore.push(relPath);
          continue;
        }
        const check = inspectSymlink(resolvedRoot, fullPath);
        if (!check.safe) {
          blockedSymlinks.push({ path: relPath, reason: check.reason ?? 'broken_symlink' });
          continue;
        }
        const targetStat = fs.statSync(check.target!);
        if (targetStat.isFile()) {
          filesToSync.push(relPath);
          totalBytes += targetStat.size;
        }
        continue;
      }

      const isDir = entry.isDirectory();
      const policy = evaluatePathPolicy(relPath, isDir, rules, extraRules);
      if (!policy.allowed) {
        const recorded = isDir ? `${relPath}/` : relPath;
        if (policy.reason === 'privacy') skippedByPrivacy.push(recorded);
        else if (policy.reason === 'gitignore') skippedByGitignore.push(recorded);
        else skippedByExtraIgnore.push(recorded);
        continue;
      }

      assertWithinRoot(resolvedRoot, relPath);

      if (isDir) {
        walk(fullPath, relPath, rules);
      } else if (entry.isFile()) {
        const stat = fs.statSync(fullPath);
        filesToSync.push(relPath);
        totalBytes += stat.size;
      }
    }
  };

  walk(resolvedRoot, '', []);

  return {
    localRoot: resolvedRoot,
    filesToSync,
    skippedByPrivacy,
    skippedByGitignore,
    skippedByExtraIgnore,
    blockedSymlinks,
    totalBytes,
  };
}
