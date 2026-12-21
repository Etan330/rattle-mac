import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { planSync } from '../../src/sync/planner.js';
import { executeSync } from '../../src/sync/rsync.js';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('integration/rsync-local (real macOS openrsync)', () => {
  it('syncs only safe files and reports 0 delta on unchanged second sync', async () => {
    const src = makeTempDir('rattle-mac-rsync-src-');
    const dst = makeTempDir('rattle-mac-rsync-dst-');
    const outside = makeTempDir('rattle-mac-rsync-outside-');

    fs.mkdirSync(path.join(src, 'src'), { recursive: true });
    fs.writeFileSync(path.join(src, 'src/main.rt'), 'fn main() {}\n', 'utf8');
    fs.writeFileSync(path.join(src, 'BUILD.bazel'), 'load("@rattle//bazel:rules.bzl", "rattle_binary")\n', 'utf8');
    fs.writeFileSync(path.join(src, '.env'), 'SECRET=nope\n', 'utf8');
    fs.writeFileSync(path.join(src, 'test.pem'), 'PRIVATE KEY\n', 'utf8');
    fs.writeFileSync(path.join(src, '.gitignore'), '!.env\n*.tmp\n', 'utf8');
    fs.writeFileSync(path.join(src, 'scratch.tmp'), 'ignored\n', 'utf8');

    const outsideFile = path.join(outside, 'secret.txt');
    fs.writeFileSync(outsideFile, 'outside\n', 'utf8');
    fs.symlinkSync(outsideFile, path.join(src, 'escape.rt'));

    const plan = planSync(src);

    // Dry run makes no filesystem changes at destination.
    const dry = await executeSync({ plan, destination: dst, dryRun: true });
    assert.equal(dry.dryRun, true);
    assert.equal(fs.existsSync(path.join(dst, 'src/main.rt')), false);

    // First real sync transfers safe files and blocks secrets/symlinks.
    const first = await executeSync({ plan, destination: dst });
    assert.ok(first.transferredCount >= 2);
    assert.equal(fs.existsSync(path.join(dst, 'src/main.rt')), true);
    assert.equal(fs.existsSync(path.join(dst, 'BUILD.bazel')), true);
    assert.equal(fs.existsSync(path.join(dst, '.env')), false);
    assert.equal(fs.existsSync(path.join(dst, 'test.pem')), false);
    assert.equal(fs.existsSync(path.join(dst, 'scratch.tmp')), false);
    assert.equal(fs.existsSync(path.join(dst, 'escape.rt')), false);

    // Second unchanged sync transfers 0 files (incremental).
    const second = await executeSync({ plan, destination: dst });
    assert.equal(second.transferredCount, 0);

    // Modify one file → only 1 file transferred.
    await new Promise((r) => setTimeout(r, 1100));
    fs.writeFileSync(path.join(src, 'src/main.rt'), 'fn main() { /* changed */ }\n', 'utf8');
    const updatedPlan = planSync(src);
    const third = await executeSync({ plan: updatedPlan, destination: dst });
    assert.equal(third.transferredCount, 1);
    assert.match(fs.readFileSync(path.join(dst, 'src/main.rt'), 'utf8'), /changed/);
  });
});
