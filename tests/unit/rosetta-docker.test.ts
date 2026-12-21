import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import {
  DEFAULT_LOCAL_ANTT_IMAGE,
  DEFAULT_LOCAL_RATTLE_IMAGE,
  DEFAULT_RATTLE_REF,
  OFFICIAL_RATTLE_REPO,
} from '../../src/core/config.js';
import { EXIT_ENV_ERROR, RattleMacError } from '../../src/core/exit-codes.js';
import type { ProcessRunner, RunProcessResult } from '../../src/exec/runner.js';
import {
  RosettaDockerProvider,
  resolveBundledDockerDir,
} from '../../src/providers/rosetta-docker.js';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rattle-mac-docker-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function ok(stdout = ''): RunProcessResult {
  return { exitCode: 0, signal: null, stdout, stderr: '', durationMs: 5, timedOut: false };
}

function fail(stderr = '', exitCode = 1): RunProcessResult {
  return { exitCode, signal: null, stdout: '', stderr, durationMs: 5, timedOut: false };
}

function makeMockRunner(opts: {
  imageExists: boolean;
  onCall?: (bin: string, args: readonly string[]) => void;
}): { runner: ProcessRunner; calls: Array<{ bin: string; args: readonly string[] }> } {
  const calls: Array<{ bin: string; args: readonly string[] }> = [];
  let containerCreated = false;
  const runner: ProcessRunner = async (bin, args) => {
    calls.push({ bin, args });
    opts.onCall?.(bin, args);

    if (bin === '/usr/bin/sw_vers') return ok('26.6.2\n');
    if (bin === '/usr/bin/arch') return ok('');
    if (bin === '/usr/bin/which') {
      const name = args[0];
      if (name === 'docker') return ok('/opt/homebrew/bin/docker\n');
      if (name === 'orb') return ok('/opt/homebrew/bin/orb\n');
      return ok(`/usr/bin/${name}\n`);
    }
    if (args[0] === 'info') return ok('27.0.0\n');
    if (args[0] === 'inspect') return containerCreated ? ok('true\n') : fail('No such object');
    if (args[0] === 'image' && args[1] === 'inspect') {
      return opts.imageExists ? ok('[]\n') : fail('No such image');
    }
    if (args[0] === 'build') {
      containerCreated = true;
      return ok('Successfully built\n');
    }
    if (args[0] === 'run') {
      containerCreated = true;
      return ok('container-id\n');
    }
    if (args[0] === 'exec' && args[2] === 'uname') return ok('x86_64\n');
    if (args[0] === 'exec' && args[2] === 'grep') return fail('', 1);
    if (args[0] === 'exec' && args[2] === 'sh') return ok('antt 0.0.0\n');
    return ok('');
  };
  return { runner, calls };
}

describe('providers/rosetta-docker (zero third-party binaries)', () => {
  it('resolves the bundled docker/Dockerfile directory', () => {
    const dockerDir = resolveBundledDockerDir();
    assert.equal(fs.existsSync(path.join(dockerDir, 'Dockerfile')), true);
  });

  it('builds rattle-mac-antt:local from official anthropics/rattle source on up() and never calls docker pull', async () => {
    const dir = makeTempDir();
    const { runner, calls } = makeMockRunner({ imageExists: false });
    const provider = new RosettaDockerProvider({
      rootDir: dir,
      dockerConfig: {
        image: DEFAULT_LOCAL_ANTT_IMAGE,
        containerName: 'rattle-mac-test-antt',
        workdir: '/workspace/test',
        allowLowRam: true,
      },
      autoSleepMinutes: 15,
      dockerBin: '/opt/homebrew/bin/docker',
      runner,
      streamBuildOutput: false,
    });

    const res = await provider.up();
    assert.equal(res.lifecycle, 'running');
    assert.ok(!calls.some((c) => c.args[0] === 'pull'), 'must never invoke docker pull');

    const buildCall = calls.find((c) => c.args[0] === 'build');
    assert.ok(buildCall, 'expected docker build invocation');
    assert.deepEqual(buildCall.args.slice(0, 4), ['build', '--platform', 'linux/amd64', '--target']);
    assert.equal(buildCall.args[4], 'antt');
    assert.ok(buildCall.args.includes(`RATTLE_REPO=${OFFICIAL_RATTLE_REPO}`));
    assert.ok(buildCall.args.includes(`RATTLE_REF=${DEFAULT_RATTLE_REF}`));
    assert.ok(res.notes.some((n) => n.includes('zero third-party binaries')));
  });

  it('refuses missing rattle-mac-rattle:local without pulling or silently starting a 4-6h bootstrap', async () => {
    const dir = makeTempDir();
    const { runner, calls } = makeMockRunner({ imageExists: false });
    const provider = new RosettaDockerProvider({
      rootDir: dir,
      dockerConfig: {
        image: DEFAULT_LOCAL_RATTLE_IMAGE,
        containerName: 'rattle-mac-test-rattle',
        workdir: '/workspace/test',
        buildTarget: 'rattle-full',
        allowLowRam: true,
      },
      autoSleepMinutes: 15,
      dockerBin: '/opt/homebrew/bin/docker',
      runner,
      streamBuildOutput: false,
    });

    await assert.rejects(
      () => provider.up(),
      (err: unknown) =>
        err instanceof RattleMacError &&
        err.exitCode === EXIT_ENV_ERROR &&
        err.code === 'LOCAL_IMAGE_NOT_BUILT',
    );
    assert.ok(!calls.some((c) => c.args[0] === 'pull'));
    assert.ok(!calls.some((c) => c.args[0] === 'build'));
  });

  it('refuses missing custom image without calling docker pull', async () => {
    const dir = makeTempDir();
    const { runner, calls } = makeMockRunner({ imageExists: false });
    const provider = new RosettaDockerProvider({
      rootDir: dir,
      dockerConfig: {
        image: 'example.com/custom/checker:1.0',
        containerName: 'rattle-mac-test-custom',
        workdir: '/workspace/test',
        allowLowRam: true,
      },
      autoSleepMinutes: 15,
      dockerBin: '/opt/homebrew/bin/docker',
      runner,
      streamBuildOutput: false,
    });

    await assert.rejects(
      () => provider.up(),
      (err: unknown) =>
        err instanceof RattleMacError &&
        err.exitCode === EXIT_ENV_ERROR &&
        err.code === 'LOCAL_IMAGE_MISSING',
    );
    assert.ok(!calls.some((c) => c.args[0] === 'pull'));
  });

  it('gates rattle-full local bootstrap behind 32 GiB RAM unless forceLowRam is set', async () => {
    const dir = makeTempDir();
    const { runner, calls } = makeMockRunner({ imageExists: false });
    const provider = new RosettaDockerProvider({
      rootDir: dir,
      dockerConfig: {
        image: DEFAULT_LOCAL_RATTLE_IMAGE,
        containerName: 'rattle-mac-test-bootstrap',
        workdir: '/workspace/test',
        buildTarget: 'rattle-full',
      },
      autoSleepMinutes: 15,
      dockerBin: '/opt/homebrew/bin/docker',
      runner,
      streamBuildOutput: false,
    });

    // Stub doctor() to simulate a 16 GiB Mac deterministically on any CI runner (e.g. 7 GiB macos-latest).
    provider.doctor = async () => ({
      engine: 'rosetta-docker',
      ok: true,
      arch: 'x86_64 (emulated via Rosetta 2)',
      hasAvx2: null,
      memoryGiB: 16,
      checks: [],
    });

    await assert.rejects(
      () => provider.buildLocalImage({ target: 'rattle-full', streamOutput: false }),
      (err: unknown) =>
        err instanceof RattleMacError &&
        err.exitCode === EXIT_ENV_ERROR &&
        err.code === 'INSUFFICIENT_RAM_FOR_BOOTSTRAP',
    );
    assert.ok(!calls.some((c) => c.args[0] === 'build'));

    const res = await provider.buildLocalImage({
      target: 'rattle-full',
      forceLowRam: true,
      streamOutput: false,
    });
    assert.equal(res.target, 'rattle-full');
    assert.equal(res.image, DEFAULT_LOCAL_RATTLE_IMAGE);
    assert.ok(calls.some((c) => c.args[0] === 'build' && c.args.includes('rattle-full')));
  });
});
