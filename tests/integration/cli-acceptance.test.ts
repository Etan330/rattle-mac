import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { runProcess } from '../../src/exec/runner.js';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rattle-mac-cli-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('integration/cli-acceptance (real CLI binary on macOS)', () => {
  it('runs doctor, init --scaffold rattle, status, check --dry-run, and idempotent down', async () => {
    const cli = path.resolve(process.cwd(), 'bin/rattle-mac.js');
    const dir = makeTempDir();

    const doctor = await runProcess(process.execPath, [cli, 'doctor', '--cwd', dir, '--json']);
    assert.equal(doctor.exitCode, 0);
    const docJson = JSON.parse(doctor.stdout) as { mac: { platform: string; recommendedEngine: string } };
    assert.equal(docJson.mac.platform, 'darwin');
    assert.ok(['ssh', 'rosetta-docker'].includes(docJson.mac.recommendedEngine));

    const init = await runProcess(process.execPath, [
      cli,
      'init',
      '--cwd',
      dir,
      '--scaffold',
      'rattle',
      '--json',
    ]);
    assert.equal(init.exitCode, 0);
    assert.equal(fs.existsSync(path.join(dir, '.rattlemac.json')), true);
    assert.equal(fs.existsSync(path.join(dir, 'MODULE.bazel')), true);
    assert.equal(fs.existsSync(path.join(dir, 'BUILD.bazel')), true);
    assert.equal(fs.existsSync(path.join(dir, 'src/main.rt')), true);

    // Plant fake secrets and confirm dry-run blocks them.
    fs.writeFileSync(path.join(dir, '.env'), 'FAKE=1\n', 'utf8');
    fs.writeFileSync(path.join(dir, 'test.pem'), 'FAKE_PEM\n', 'utf8');

    const status = await runProcess(process.execPath, [cli, 'status', '--cwd', dir, '--json']);
    assert.equal(status.exitCode, 0);
    const statusJson = JSON.parse(status.stdout) as {
      project: { kind: string };
      status: { autoSleepMinutes: number };
    };
    assert.equal(statusJson.project.kind, 'rattle-bazel');
    assert.equal(statusJson.status.autoSleepMinutes, 15);

    const dry = await runProcess(process.execPath, [
      cli,
      'check',
      '--cwd',
      dir,
      '--dry-run',
      '--json',
    ]);
    assert.equal(dry.exitCode, 0);
    const dryJson = JSON.parse(dry.stdout) as {
      filesToSync: string[];
      skippedByPrivacy: string[];
    };
    assert.ok(dryJson.filesToSync.includes('src/main.rt'));
    assert.ok(!dryJson.filesToSync.includes('.env'));
    assert.ok(!dryJson.filesToSync.includes('test.pem'));
    assert.ok(dryJson.skippedByPrivacy.includes('.env'));
    assert.ok(dryJson.skippedByPrivacy.includes('test.pem'));

    // Auto-sleep disabling without confirmation must fail with exit 2.
    const badSleep = await runProcess(process.execPath, [
      cli,
      'init',
      '--cwd',
      dir,
      '--force',
      '--auto-sleep',
      '0',
    ]);
    assert.equal(badSleep.exitCode, 2);

    // Idempotent down twice must always exit 0.
    const down1 = await runProcess(process.execPath, [cli, 'down', '--cwd', dir]);
    assert.equal(down1.exitCode, 0);
    const down2 = await runProcess(process.execPath, [cli, 'down', '--cwd', dir]);
    assert.equal(down2.exitCode, 0);
  });
});
