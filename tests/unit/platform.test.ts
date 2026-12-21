import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { EXIT_ENV_ERROR } from '../../src/core/exit-codes.js';
import { assertDarwin, recommendEngine } from '../../src/platform/darwin.js';

describe('platform/darwin', () => {
  it('allows darwin platform', () => {
    assert.doesNotThrow(() => assertDarwin('darwin'));
  });

  it('rejects non-darwin platforms with EXIT_ENV_ERROR', () => {
    for (const p of ['linux', 'freebsd'] as const) {
      assert.throws(
        () => assertDarwin(p),
        (err: unknown) => {
          const e = err as { exitCode?: number; code?: string };
          return e.exitCode === EXIT_ENV_ERROR && e.code === 'UNSUPPORTED_PLATFORM';
        },
      );
    }
  });

  it('recommends rosetta-docker for 16 GiB MacBooks with Rosetta 2 and OrbStack', () => {
    const rec = recommendEngine({
      arch: 'arm64',
      memoryGiB: 16,
      hasRosetta2: true,
      hasOrb: true,
      hasDocker: true,
      dockerRunning: true,
    });
    assert.equal(rec.engine, 'rosetta-docker');
    assert.match(rec.reason, /16 GiB RAM/);
    assert.match(rec.reason, /32 GiB/);
  });

  it('recommends ssh with OrbStack tip for 16 GiB MacBooks without Docker', () => {
    const rec = recommendEngine({
      arch: 'arm64',
      memoryGiB: 16,
      hasRosetta2: true,
      hasOrb: false,
      hasDocker: false,
      dockerRunning: false,
    });
    assert.equal(rec.engine, 'ssh');
    assert.ok(rec.warnings.some((w) => w.includes('OrbStack')));
  });

  it('warns on 8 GiB MacBooks', () => {
    const rec = recommendEngine({
      arch: 'arm64',
      memoryGiB: 8,
      hasRosetta2: false,
      hasOrb: false,
      hasDocker: false,
      dockerRunning: false,
    });
    assert.equal(rec.engine, 'ssh');
    assert.ok(rec.warnings.some((w) => w.includes('OOM')));
  });

  it('recommends rosetta-docker for 32+ GiB Mac with Rosetta 2 and OrbStack', () => {
    const rec = recommendEngine({
      arch: 'arm64',
      memoryGiB: 64,
      hasRosetta2: true,
      hasOrb: true,
      hasDocker: true,
      dockerRunning: true,
    });
    assert.equal(rec.engine, 'rosetta-docker');
    assert.equal(rec.warnings.length, 0);
  });

  it('falls back to ssh with Rosetta warning on 16 GiB arm64 without Rosetta 2', () => {
    const rec = recommendEngine({
      arch: 'arm64',
      memoryGiB: 16,
      hasRosetta2: false,
      hasOrb: true,
      hasDocker: true,
      dockerRunning: true,
    });
    assert.equal(rec.engine, 'ssh');
    assert.ok(rec.warnings.some((w) => w.includes('Rosetta 2')));
  });
});
