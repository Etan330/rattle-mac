import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EXIT_ENV_ERROR, RattleMacError } from '../core/exit-codes.js';

export const UPSTREAM_REPO = 'anthropics/rattle';
export const UPSTREAM_REF = 'main';
export const UPSTREAM_LICENSE = 'Apache-2.0';

/**
 * Verified upstream skill paths in `anthropics/rattle` (including references/).
 */
export const UPSTREAM_SKILL_FILES: readonly string[] = Object.freeze([
  'skills/rattle/SKILL.md',
  'skills/rattle/references/errors.md',
  'skills/rattle/references/large.md',
  'skills/rattle/references/lemmas.md',
  'skills/antt/SKILL.md',
]);

export type SkillFetcher = (url: string) => Promise<{ ok: boolean; status: number; text: string }>;

export interface InstallSkillsOptions {
  targetRootDir: string;
  global?: boolean;
  force?: boolean;
  targets?: readonly ('claude' | 'agents')[];
  fetcher?: SkillFetcher;
  ref?: string;
}

export interface InstallSkillsReport {
  upstreamRepo: string;
  ref: string;
  license: string;
  installedDirs: string[];
  written: string[];
  skippedExisting: string[];
}

async function defaultSkillFetcher(url: string): Promise<{ ok: boolean; status: number; text: string }> {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'rattle-mac/0.1.1' },
  });
  const text = await res.text();
  return { ok: res.ok, status: res.status, text };
}

export async function installUpstreamSkills(
  opts: InstallSkillsOptions,
): Promise<InstallSkillsReport> {
  const ref = opts.ref ?? UPSTREAM_REF;
  const fetcher = opts.fetcher ?? defaultSkillFetcher;
  const baseDir = opts.global ? os.homedir() : opts.targetRootDir;
  const targetKinds = opts.targets ?? ['claude', 'agents'];
  const installedDirs = targetKinds.map((kind) =>
    path.join(baseDir, kind === 'claude' ? '.claude' : '.agents', 'skills'),
  );

  // Fetch all files before writing so partial network failures don't corrupt target directories.
  const fetched = new Map<string, string>();
  for (const relPath of UPSTREAM_SKILL_FILES) {
    const url = `https://raw.githubusercontent.com/${UPSTREAM_REPO}/${encodeURIComponent(ref)}/${relPath}`;
    let res: { ok: boolean; status: number; text: string };
    try {
      res = await fetcher(url);
    } catch (err) {
      throw new RattleMacError(
        `Failed to fetch upstream skill "${relPath}": ${(err as Error).message}`,
        {
          exitCode: EXIT_ENV_ERROR,
          code: 'SKILLS_FETCH_FAILED',
          hint: 'Check internet access or retry later with `rattle-mac skills install`.',
          cause: err,
        },
      );
    }
    if (!res.ok || res.text.trim().length === 0) {
      throw new RattleMacError(
        `Upstream skill "${relPath}" returned HTTP ${res.status} or empty content.`,
        {
          exitCode: EXIT_ENV_ERROR,
          code: 'SKILLS_FETCH_FAILED',
          hint: `Verify ${UPSTREAM_REPO}@${ref} contains ${relPath}.`,
        },
      );
    }
    fetched.set(relPath, res.text);
  }

  const written: string[] = [];
  const skippedExisting: string[] = [];

  for (const skillsRoot of installedDirs) {
    for (const relPath of UPSTREAM_SKILL_FILES) {
      // Strip leading `skills/` prefix so files land at `.claude/skills/rattle/SKILL.md`.
      const subPath = relPath.replace(/^skills\//, '');
      const destPath = path.join(skillsRoot, subPath);
      if (fs.existsSync(destPath) && !opts.force) {
        skippedExisting.push(destPath);
        continue;
      }
      fs.mkdirSync(path.dirname(destPath), { recursive: true });
      fs.writeFileSync(destPath, fetched.get(relPath)!, 'utf8');
      written.push(destPath);
    }

    const provenancePath = path.join(skillsRoot, '.rattlemac-upstream.json');
    if (!fs.existsSync(provenancePath) || opts.force) {
      fs.writeFileSync(
        provenancePath,
        `${JSON.stringify(
          {
            source: `https://github.com/${UPSTREAM_REPO}`,
            ref,
            license: UPSTREAM_LICENSE,
            files: [...UPSTREAM_SKILL_FILES],
            installedBy: 'rattle-mac',
          },
          null,
          2,
        )}\n`,
        'utf8',
      );
    }
  }

  return {
    upstreamRepo: UPSTREAM_REPO,
    ref,
    license: UPSTREAM_LICENSE,
    installedDirs,
    written,
    skippedExisting,
  };
}
