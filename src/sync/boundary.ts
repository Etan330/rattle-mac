import fs from 'node:fs';
import path from 'node:path';
import { EXIT_ENV_ERROR, RattleMacError } from '../core/exit-codes.js';

export function resolveSafeRoot(rootDir: string): string {
  if (rootDir.includes('\0') || rootDir.includes('\n') || rootDir.includes('\r')) {
    throw new RattleMacError('Local project root contains forbidden control characters.', {
      exitCode: EXIT_ENV_ERROR,
      code: 'INVALID_LOCAL_ROOT',
    });
  }
  return fs.realpathSync(rootDir);
}

export function isPathInsideRoot(resolvedRoot: string, resolvedTarget: string): boolean {
  const rel = path.relative(resolvedRoot, resolvedTarget);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/**
 * Ensures a candidate path stays strictly inside `resolvedRoot`.
 * Rejects NUL/newline bytes, `..` traversal, and resolved paths escaping the root.
 */
export function assertWithinRoot(resolvedRoot: string, candidatePath: string): string {
  if (candidatePath.includes('\0') || candidatePath.includes('\n') || candidatePath.includes('\r')) {
    throw new RattleMacError(`Refusing path with forbidden control characters: ${candidatePath}`, {
      exitCode: EXIT_ENV_ERROR,
      code: 'PATH_ESCAPE',
    });
  }

  const resolvedCandidate = path.resolve(resolvedRoot, candidatePath);
  if (!isPathInsideRoot(resolvedRoot, resolvedCandidate)) {
    throw new RattleMacError(
      `Refusing path outside project root ("${candidatePath}" escapes "${resolvedRoot}").`,
      {
        exitCode: EXIT_ENV_ERROR,
        code: 'PATH_ESCAPE',
        hint: 'RattleMac never syncs parent directories (..) or paths outside the project root.',
      },
    );
  }

  if (fs.existsSync(resolvedCandidate)) {
    const realCandidate = fs.realpathSync(resolvedCandidate);
    if (!isPathInsideRoot(resolvedRoot, realCandidate)) {
      throw new RattleMacError(
        `Refusing path whose real location escapes project root: "${candidatePath}" -> "${realCandidate}".`,
        {
          exitCode: EXIT_ENV_ERROR,
          code: 'SYMLINK_ESCAPE',
          hint: 'Remove or replace symlinks that point outside the project directory.',
        },
      );
    }
  }

  return resolvedCandidate;
}

export interface SymlinkCheckResult {
  safe: boolean;
  reason?: 'symlink_escape' | 'broken_symlink';
  target?: string;
}

export function inspectSymlink(resolvedRoot: string, fullPath: string): SymlinkCheckResult {
  try {
    const realTarget = fs.realpathSync(fullPath);
    if (!isPathInsideRoot(resolvedRoot, realTarget)) {
      return { safe: false, reason: 'symlink_escape', target: realTarget };
    }
    return { safe: true, target: realTarget };
  } catch {
    return { safe: false, reason: 'broken_symlink' };
  }
}
