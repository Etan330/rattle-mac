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

  it('parses real upstream antt valid summary (0 warnings/holes)', () => {
    const res = parseVerificationOutput({
      stdout: [
        'src/Lib.antt: 2 declaration(s) admitted, 0 rejected, 0 with holes',
        'antt-project.json: 1 library checked together: 1 module(s), 2 declaration(s) admitted, 0 not, in 1.07 s',
      ].join('\n'),
      stderr: '',
      rawExitCode: 0,
      remoteRoot: '/workspace/demo',
      localRoot: '/Users/dev/demo',
      command: ['antt', 'check', 'src'],
      projectKind: 'antt',
      durationMs: 1070,
    });
    assert.equal(res.exitCode, EXIT_VERIFIED);
    assert.equal(res.status, 'verified');
    assert.equal(res.theoremsProved, 2);
    assert.equal(res.holes, 0);
  });

  it('parses real upstream antt TypeMismatch and resolves relative path to Mac localRoot', () => {
    const res = parseVerificationOutput({
      stdout: [
        'src/Lib.antt:9:14: TypeMismatch: in `double-bad`: expected type `double 0 ≡ 1`, but this has type `double 0 ≡ double 0`',
        'src/Lib.antt: 1 declaration(s) admitted, 1 rejected, 0 with holes',
      ].join('\n'),
      stderr: '',
      rawExitCode: 1,
      remoteRoot: '/workspace/demo',
      localRoot: '/Users/dev/demo',
      command: ['antt', 'check', 'src'],
      projectKind: 'antt',
      durationMs: 710,
    });
    assert.equal(res.exitCode, EXIT_FAILED);
    assert.equal(res.status, 'failed');
    assert.equal(res.diagnostics.length, 1);
    assert.equal(res.diagnostics[0]?.file, '/Users/dev/demo/src/Lib.antt');
    assert.equal(res.diagnostics[0]?.line, 9);
    assert.equal(res.diagnostics[0]?.column, 14);
    assert.ok(res.stdout.includes('/Users/dev/demo/src/Lib.antt:9:14:'));
    assert.ok(res.stdout.includes('src/Lib.antt: 1 declaration(s) admitted'));
  });

  it('parses real upstream antt hole summaries and returns EXIT_HOLES (3)', () => {
    const res = parseVerificationOutput({
      stdout: [
        'src/Lib.antt: 1 declaration(s) admitted, 0 rejected, 1 with holes (1 hole; admitted by their signatures: --allow-holes)',
        'antt-project.json: library `demo`: 1 module(s) (1 with holes), 1 declaration(s) admitted, 1 with holes admitted by their signatures (--allow-holes), 0 not',
      ].join('\n'),
      stderr: '',
      rawExitCode: 0,
      remoteRoot: '/workspace/demo',
      localRoot: '/Users/dev/demo',
      command: ['antt', 'check', '--allow-holes', '--goals', 'src'],
      projectKind: 'antt',
      durationMs: 680,
    });
    assert.equal(res.exitCode, EXIT_HOLES);
    assert.equal(res.status, 'holes');
    assert.equal(res.holes, 1);
  });

  it('parses real rattle-check --unproved error and remaps path to Mac localRoot', () => {
    const res = parseVerificationOutput({
      stdout:
        'rattle-check: mode: UNPROVED. The compiler checks syntax and types but no proof, so no theorem covers the result.\n',
      stderr: [
        'error: expected `u32`, found `&str`',
        ' --> /workspace/demo/./src/main.rt:1:26',
        '  |',
        '1 | fn main() { let x: u32 = "bad"; }',
        '  |                          ^^^^^',
        'found 1 error',
        'rattle-check: REJECTED (exit 1): see the messages above.',
      ].join('\n'),
      rawExitCode: 1,
      remoteRoot: '/workspace/demo',
      localRoot: '/Users/dev/demo',
      command: ['rattle-check', '--unproved', '.'],
      projectKind: 'rattle-bazel',
      durationMs: 210,
    });
    assert.equal(res.exitCode, EXIT_FAILED);
    assert.equal(res.status, 'failed');
    assert.equal(res.holes, 0);
    assert.equal(res.diagnostics.length, 1);
    assert.equal(res.diagnostics[0]?.file, '/Users/dev/demo/src/main.rt');
    assert.equal(res.diagnostics[0]?.line, 1);
    assert.equal(res.diagnostics[0]?.column, 26);
  });
});
