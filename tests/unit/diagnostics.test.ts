import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  EXIT_ENV_ERROR,
  EXIT_FAILED,
  EXIT_HOLES,
  EXIT_VERIFIED,
} from '../../src/core/exit-codes.js';
import { parseVerificationOutput } from '../../src/remap/diagnostics.js';

describe('remap/diagnostics', () => {
  it('returns EXIT_VERIFIED (0) when clean and ignores benign zero-hole summary', () => {
    const res = parseVerificationOutput({
      stdout: 'Verified 12/12 theorems | Holes (sorry): 0 | 2.4s\n',
      stderr: '',
      rawExitCode: 0,
      remoteRoot: '/workspace/app',
      localRoot: '/Users/dev/app',
      command: ['bazel', 'build', '//:main'],
      projectKind: 'rattle-bazel',
      durationMs: 2400,
    });
    assert.equal(res.exitCode, EXIT_VERIFIED);
    assert.equal(res.status, 'verified');
    assert.equal(res.theoremsProved, 12);
    assert.equal(res.holes, 0);
  });

  it('returns EXIT_FAILED (1) and maps diagnostic paths to Mac local paths', () => {
    const res = parseVerificationOutput({
      stdout: '',
      stderr:
        'error: type mismatch\n  --> /workspace/app/src/main.rt:17:5\n',
      rawExitCode: 1,
      remoteRoot: '/workspace/app',
      localRoot: '/Users/dev/app',
      command: ['bazel', 'build', '//:main'],
      projectKind: 'rattle-bazel',
      durationMs: 900,
    });
    assert.equal(res.exitCode, EXIT_FAILED);
    assert.equal(res.status, 'failed');
    assert.equal(res.diagnostics.length, 1);
    assert.equal(res.diagnostics[0]?.file, '/Users/dev/app/src/main.rt');
    assert.equal(res.diagnostics[0]?.line, 17);
    assert.equal(res.diagnostics[0]?.column, 5);
  });

  it('returns EXIT_ENV_ERROR (2) on SSH or missing tool failures', () => {
    const res = parseVerificationOutput({
      stdout: '',
      stderr: 'ssh: Permission denied (publickey).',
      rawExitCode: 255,
      remoteRoot: '/workspace/app',
      localRoot: '/Users/dev/app',
      command: ['antt', 'check', 'src'],
      projectKind: 'antt',
      durationMs: 120,
    });
    assert.equal(res.exitCode, EXIT_ENV_ERROR);
    assert.equal(res.status, 'env_error');
  });

  it('returns EXIT_HOLES (3) on open goals / sorry / admit', () => {
    const res = parseVerificationOutput({
      stdout:
        '/workspace/app/src/Lib.antt:12:7: open goal\n    goal main-post\n',
      stderr: '',
      rawExitCode: 0,
      remoteRoot: '/workspace/app',
      localRoot: '/Users/dev/app',
      command: ['antt', 'check', '--allow-holes', 'src'],
      projectKind: 'antt',
      durationMs: 400,
    });
    assert.equal(res.exitCode, EXIT_HOLES);
    assert.equal(res.status, 'holes');
    assert.ok(res.holes >= 1);
    assert.equal(res.diagnostics[0]?.file, '/Users/dev/app/src/Lib.antt');
  });
});
