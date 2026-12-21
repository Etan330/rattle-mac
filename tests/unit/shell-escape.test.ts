import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildRemoteCommand,
  shellQuote,
  validateDockerRef,
  validateRemoteDir,
  validateSshPort,
  validateSshTarget,
} from '../../src/exec/shell-escape.js';

describe('exec/shell-escape', () => {
  it('single-quotes strings safely against injection', () => {
    assert.equal(shellQuote(''), "''");
    assert.equal(shellQuote('simple'), "'simple'");
    assert.equal(shellQuote("it's $(rm -rf /)"), "'it'\\''s $(rm -rf /)'");
    assert.equal(shellQuote('a; id && whoami'), "'a; id && whoami'");
    assert.throws(() => shellQuote('bad\0byte'));
  });

  it('builds remote commands with safe cd prefix', () => {
    assert.equal(
      buildRemoteCommand(['bazel', 'build', '//:main'], "/workspace/my's project"),
      "cd -- '/workspace/my'\\''s project' && 'bazel' 'build' '//:main'",
    );
    assert.throws(() => buildRemoteCommand([]));
    assert.throws(() => buildRemoteCommand(['ls'], '/tmp/bad\npath'));
  });

  it('validates SSH targets and rejects option/command injection', () => {
    assert.equal(validateSshTarget('ubuntu@example.com'), 'ubuntu@example.com');
    assert.equal(validateSshTarget('my-linux-box'), 'my-linux-box');
    assert.equal(validateSshTarget('user@[::1]'), 'user@[::1]');
    assert.throws(() => validateSshTarget('-oProxyCommand=evil'));
    assert.throws(() => validateSshTarget('host;id'));
    assert.throws(() => validateSshTarget('user@host name'));
    assert.throws(() => validateSshTarget(''));
  });

  it('validates SSH ports', () => {
    assert.equal(validateSshPort(22), 22);
    assert.equal(validateSshPort(2222), 2222);
    assert.throws(() => validateSshPort(0));
    assert.throws(() => validateSshPort(70000));
    assert.throws(() => validateSshPort(22.5));
  });

  it('validates Docker refs and remote dirs', () => {
    assert.equal(validateDockerRef('ghcr.io/etan330/rattle-mac-antt:latest'), 'ghcr.io/etan330/rattle-mac-antt:latest');
    assert.throws(() => validateDockerRef('--privileged'));
    assert.throws(() => validateDockerRef('img;sh'));

    assert.equal(validateRemoteDir('/workspace/demo/'), '/workspace/demo');
    assert.throws(() => validateRemoteDir('relative/path'));
    assert.throws(() => validateRemoteDir('/workspace/../etc'));
    assert.throws(() => validateRemoteDir('/'));
  });
});
