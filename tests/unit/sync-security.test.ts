import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { assertWithinRoot } from '../../src/sync/boundary.js';
import { evaluatePathPolicy, parseGitignoreRules } from '../../src/sync/ignore.js';
import { planSync } from '../../src/sync/planner.js';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('sync/security', () => {
  it('blocks default privacy files even when .gitignore tries to negate them', () => {
    const gitignore = parseGitignoreRules(
      `
!.env
!.env.local
!test.pem
!id_rsa
!.ssh/config
*.log
!important.log
`,
      '',
    );

    const mustBlock = [
      ['.env', false],
      ['.env.local', false],
      ['nested/.env.production', false],
      ['app.env', false],
      ['secrets/test.pem', false],
      ['server.key', false],
      ['cert.p12', false],
      ['id_rsa', false],
      ['id_rsa.pub', false],
      ['id_ed25519', false],
      ['.ssh', true],
      ['.ssh/config', false],
      ['.aws', true],
      ['.aws/credentials', false],
      ['.gnupg/trustdb.gpg', false],
      ['.kube/config', false],
      ['.netrc', false],
      ['.npmrc', false],
      ['.DS_Store', false],
      ['node_modules', true],
      ['target', true],
      ['bazel-bin', true],
      ['.git', true],
      ['.rattlemac', true],
    ] as const;

    for (const [relPath, isDir] of mustBlock) {
      const decision = evaluatePathPolicy(relPath, isDir, gitignore);
      assert.equal(decision.allowed, false, `expected blocked: ${relPath}`);
      assert.equal(decision.reason, 'privacy', `expected privacy reason for: ${relPath}`);
    }

    assert.equal(evaluatePathPolicy('debug.log', false, gitignore).allowed, false);
    assert.equal(evaluatePathPolicy('important.log', false, gitignore).allowed, true);
    assert.equal(evaluatePathPolicy('src/main.rt', false, gitignore).allowed, true);
  });

  it('rejects parent directory traversal outside root', () => {
    const root = makeTempDir('rattle-mac-bound-');
    const resolvedRoot = fs.realpathSync(root);
    assert.throws(() => assertWithinRoot(resolvedRoot, '../outside.txt'));
    assert.throws(() => assertWithinRoot(resolvedRoot, '/etc/passwd'));
    assert.throws(() => assertWithinRoot(resolvedRoot, 'src/ok\0bad'));
    assert.doesNotThrow(() => assertWithinRoot(resolvedRoot, 'src/main.rt'));
  });

  it('blocks escaping symlinks and privacy files during planSync', () => {
    const root = makeTempDir('rattle-mac-plan-');
    const outside = makeTempDir('rattle-mac-outside-');
    const outsideSecret = path.join(outside, 'secret.txt');
    fs.writeFileSync(outsideSecret, 'top-secret', 'utf8');

    fs.mkdirSync(path.join(root, 'src'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src/main.rt'), 'fn main() {}', 'utf8');
    fs.writeFileSync(path.join(root, '.env'), 'KEY=1', 'utf8');
    fs.writeFileSync(path.join(root, 'test.pem'), 'PEM', 'utf8');
    fs.writeFileSync(path.join(root, '.gitignore'), '!.env\n*.tmp\n', 'utf8');
    fs.writeFileSync(path.join(root, 'scratch.tmp'), 'temp', 'utf8');
    fs.symlinkSync(outsideSecret, path.join(root, 'escape.rt'));
    fs.symlinkSync(path.join(root, 'missing-target.rt'), path.join(root, 'broken.rt'));
    fs.symlinkSync(path.join(root, 'src/main.rt'), path.join(root, 'safe-link.rt'));

    const plan = planSync(root);
    assert.ok(plan.filesToSync.includes('src/main.rt'));
    assert.ok(plan.filesToSync.includes('safe-link.rt'));
    assert.ok(!plan.filesToSync.includes('.env'));
    assert.ok(!plan.filesToSync.includes('test.pem'));
    assert.ok(!plan.filesToSync.includes('scratch.tmp'));
    assert.ok(!plan.filesToSync.includes('escape.rt'));
    assert.ok(!plan.filesToSync.includes('broken.rt'));

    assert.ok(plan.skippedByPrivacy.includes('.env'));
    assert.ok(plan.skippedByPrivacy.includes('test.pem'));
    assert.ok(plan.skippedByGitignore.includes('scratch.tmp'));
    assert.ok(
      plan.blockedSymlinks.some((s) => s.path === 'escape.rt' && s.reason === 'symlink_escape'),
    );
    assert.ok(
      plan.blockedSymlinks.some((s) => s.path === 'broken.rt' && s.reason === 'broken_symlink'),
    );
  });
});
