import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import {
  EXIT_ENV_ERROR,
  EXIT_FAILED,
  EXIT_HOLES,
  EXIT_VERIFIED,
} from '../../src/core/exit-codes.js';
import type { ProcessRunner, RunProcessResult } from '../../src/exec/runner.js';
import { ByoSshProvider } from '../../src/providers/ssh.js';
import { parseVerificationOutput } from '../../src/remap/diagnostics.js';
import { planSync } from '../../src/sync/planner.js';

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

function okRes(stdout = '', stderr = '', exitCode = 0): RunProcessResult {
  return { exitCode, signal: null, stdout, stderr, durationMs: 25, timedOut: false };
}

describe('integration/mock-ssh-e2e', () => {
  it('verifies SSH doctor, sync, exec, exit codes 0/1/2/3, path remapping, and idempotent down', async () => {
    const projectDir = makeTempDir('rattle-mac-mock-ssh-');
    fs.mkdirSync(path.join(projectDir, 'src'), { recursive: true });
    fs.writeFileSync(path.join(projectDir, 'src/main.rt'), 'fn main() {}\n', 'utf8');
    fs.writeFileSync(path.join(projectDir, '.env'), 'SECRET=1\n', 'utf8');

    const remoteRoot = '/workspace/demo';
    let scenario: 'verified' | 'failed' | 'env_error' | 'holes' = 'verified';
    const recordedCalls: Array<{ bin: string; args: readonly string[] }> = [];

    const mockRunner: ProcessRunner = async (bin, args) => {
      recordedCalls.push({ bin, args });
      if (bin === '/usr/bin/rsync') {
        return okRes('>f+++++++++ src/main.rt\n');
      }
      const joined = args.join(' ');
      if (joined.includes('ARCH=$(uname -m)')) {
        return okRes(
          'ARCH=x86_64\nAVX2=1\nMEM_KIB=33554432\nBAZEL=1\nRATTLE=1\nANTT=1\n',
        );
      }
      if (joined.includes('mkdir -p --')) {
        return okRes('');
      }
      if (joined.includes('-O exit')) {
        return okRes('');
      }
      if (scenario === 'verified') {
        return okRes('Verified 4/4 theorems | Holes (sorry): 0\n', '', 0);
      }
      if (scenario === 'failed') {
        return okRes('', `error: mismatch\n  --> ${remoteRoot}/src/main.rt:9:3\n`, 1);
      }
      if (scenario === 'holes') {
        return okRes(`${remoteRoot}/src/main.rt:4:1: open goal\n    goal add-post\n`, '', 0);
      }
      return okRes('', 'ssh: Permission denied (publickey).', 255);
    };

    const provider = new ByoSshProvider({
      rootDir: projectDir,
      sshConfig: { host: 'dev@x86-box', remoteDir: remoteRoot },
      autoSleepMinutes: 15,
      runner: mockRunner,
    });

    const doc = await provider.doctor();
    assert.equal(doc.ok, true);
    assert.equal(doc.arch, 'x86_64');
    assert.equal(doc.hasAvx2, true);

    const up = await provider.up();
    assert.equal(up.lifecycle, 'running');

    const plan = planSync(projectDir);
    assert.ok(!plan.filesToSync.includes('.env'));
    const syncRes = await provider.sync(plan);
    assert.equal(syncRes.transferredCount, 1);

    const runScenario = async (next: typeof scenario) => {
      scenario = next;
      const raw = await provider.exec(['bazel', 'build', '//:main']);
      return parseVerificationOutput({
        stdout: raw.stdout,
        stderr: raw.stderr,
        rawExitCode: raw.exitCode,
        remoteRoot,
        localRoot: plan.localRoot,
        command: ['bazel', 'build', '//:main'],
        projectKind: 'rattle-bazel',
        durationMs: raw.durationMs,
      });
    };

    const v0 = await runScenario('verified');
    assert.equal(v0.exitCode, EXIT_VERIFIED);
    assert.equal(v0.theoremsProved, 4);

    const v1 = await runScenario('failed');
    assert.equal(v1.exitCode, EXIT_FAILED);
    assert.equal(v1.diagnostics[0]?.file, path.join(plan.localRoot, 'src/main.rt'));

    const v2 = await runScenario('env_error');
    assert.equal(v2.exitCode, EXIT_ENV_ERROR);

    const v3 = await runScenario('holes');
    assert.equal(v3.exitCode, EXIT_HOLES);
    assert.equal(v3.diagnostics[0]?.file, path.join(plan.localRoot, 'src/main.rt'));

    // Ensure idempotent down.
    const d1 = await provider.down();
    assert.equal(d1.alreadyStopped, false);
    const d2 = await provider.down();
    assert.equal(d2.alreadyStopped, true);

    // Ensure remote command passed POSIX-quoted argv.
    assert.ok(
      recordedCalls.some((c) => c.args.some((a) => a.includes("cd -- '/workspace/demo' && 'bazel' 'build' '//:main'"))),
    );
  });
});
