import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { UPSTREAM_SKILL_FILES, installUpstreamSkills } from '../../src/skills/installer.js';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rattle-mac-skills-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('skills/installer', () => {
  it('installs all 5 upstream files into .claude/skills and .agents/skills without overwriting existing files', async () => {
    const dir = makeTempDir();
    const fetcher = async (url: string) => ({
      ok: true,
      status: 200,
      text: `# Fetched from ${url}\n`,
    });

    const first = await installUpstreamSkills({ targetRootDir: dir, fetcher });
    assert.equal(first.written.length, UPSTREAM_SKILL_FILES.length * 2);
    assert.equal(first.skippedExisting.length, 0);

    const rattleSkillPath = path.join(dir, '.claude', 'skills', 'rattle', 'SKILL.md');
    fs.writeFileSync(rattleSkillPath, '# User customized\n', 'utf8');

    const second = await installUpstreamSkills({ targetRootDir: dir, fetcher });
    assert.equal(second.written.length, 0);
    assert.equal(second.skippedExisting.length, UPSTREAM_SKILL_FILES.length * 2);
    assert.equal(fs.readFileSync(rattleSkillPath, 'utf8'), '# User customized\n');

    const forced = await installUpstreamSkills({ targetRootDir: dir, fetcher, force: true });
    assert.equal(forced.written.length, UPSTREAM_SKILL_FILES.length * 2);
    assert.match(fs.readFileSync(rattleSkillPath, 'utf8'), /^# Fetched from/);
  });

  it('aborts cleanly before writing anything if any upstream file fails to fetch', async () => {
    const dir = makeTempDir();
    const fetcher = async (url: string) =>
      url.includes('lemmas.md')
        ? { ok: false, status: 404, text: 'Not Found' }
        : { ok: true, status: 200, text: '# ok\n' };

    await assert.rejects(() => installUpstreamSkills({ targetRootDir: dir, fetcher }));
    assert.equal(fs.existsSync(path.join(dir, '.claude')), false);
  });
});
