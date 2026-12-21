import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { rejectInlineSecrets, validateAutoSleep } from '../../src/core/config.js';
import { AutoSleepStateMachine } from '../../src/providers/auto-sleep.js';

describe('providers/auto-sleep & config cost guard', () => {
  it('defaults to 15 minutes and triggers sleep only after idle budget elapses', () => {
    const machine = new AutoSleepStateMachine({ hourlyRateUsd: 0.1 });
    const t0 = 1_000_000;
    machine.markRunning(t0);

    assert.equal(machine.shouldSleep(t0 + 14 * 60_000), false);
    assert.equal(machine.remainingMs(t0 + 14 * 60_000), 60_000);
    assert.equal(machine.shouldSleep(t0 + 15 * 60_000), true);

    machine.touch(t0 + 14 * 60_000);
    assert.equal(machine.shouldSleep(t0 + 15 * 60_000), false);
    assert.equal(machine.shouldSleep(t0 + 29 * 60_000), true);

    assert.equal(machine.markSleeping(t0 + 29 * 60_000), true);
    assert.equal(machine.markSleeping(t0 + 30 * 60_000), false);

    // Idempotent down / stop.
    assert.equal(machine.markStopped(), true);
    assert.equal(machine.markStopped(), false);
    assert.equal(machine.elapsedMs(t0 + 40 * 60_000), 0);
  });

  it('refuses disabling auto-sleep or exceeding 60m without explicit confirmation', () => {
    assert.equal(validateAutoSleep(15), 15);
    assert.equal(validateAutoSleep(60), 60);
    assert.throws(() => validateAutoSleep(0, false));
    assert.throws(() => validateAutoSleep(120, false));
    assert.equal(validateAutoSleep(0, true), 0);
    assert.equal(validateAutoSleep(120, true), 120);
    assert.throws(() => validateAutoSleep(-5, true));
  });

  it('rejects inline secrets and private keys inside config objects', () => {
    assert.doesNotThrow(() =>
      rejectInlineSecrets({ cloud: { apiTokenEnv: 'HETZNER_API_TOKEN' } }),
    );
    assert.throws(() =>
      rejectInlineSecrets({ cloud: { apiToken: 'plain-secret-value' } }),
    );
    assert.throws(() =>
      rejectInlineSecrets({ note: '-----BEGIN OPENSSH PRIVATE KEY-----\nabc' }),
    );
  });
});
