import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import {
  defaultCheckCommand,
  defaultProveCommand,
  detectProjectKind,
} from '../../src/core/project.js';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rattle-mac-proj-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('core/project', () => {
  it('detects Rattle Bazel projects and extracts target name', () => {
    const dir = makeTempDir();
    fs.writeFileSync(path.join(dir, 'MODULE.bazel'), 'bazel_dep(name = "rattle")\n');
    fs.writeFileSync(
      path.join(dir, 'BUILD.bazel'),
      'rattle_library(name = "sift", deps = ["@rattle//library/std"])\n',
    );
    const info = detectProjectKind(dir);
    assert.equal(info.kind, 'rattle-bazel');
    assert.equal(info.defaultTarget, '//:sift');
    assert.deepEqual(defaultCheckCommand(info.kind, { target: info.defaultTarget, only: 'find' }), [
      'bazel',
      'run',
      '//:sift.dev',
      '--',
      '--only',
      'find',
    ]);
    assert.deepEqual(defaultProveCommand(info.kind, { target: info.defaultTarget }), [
      'bazel',
      'build',
      '//:sift',
    ]);
    assert.deepEqual(defaultCheckCommand(info.kind, { target: info.defaultTarget, unproved: true }), [
      'rattle-check',
      '--unproved',
      '.',
    ]);
  });

  it('detects standalone AnTT projects', () => {
    const dir = makeTempDir();
    fs.writeFileSync(path.join(dir, 'antt-project.json'), '{"name":"demo"}\n');
    const info = detectProjectKind(dir);
    assert.equal(info.kind, 'antt');
    assert.equal(info.defaultTarget, 'src');
    assert.deepEqual(defaultCheckCommand(info.kind, { target: info.defaultTarget }), [
      'antt',
      'check',
      '--allow-holes',
      '--goals',
      'src',
    ]);
    assert.deepEqual(defaultProveCommand(info.kind, { target: info.defaultTarget, recheckCore: true }), [
      'antt',
      'check',
      '--no-cache',
      'src',
    ]);
  });

  it('falls back to custom when no known markers exist', () => {
    const dir = makeTempDir();
    assert.equal(detectProjectKind(dir).kind, 'custom');
  });
});
