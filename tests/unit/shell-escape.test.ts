import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildRemoteCommand,
  shellQuote,
  validateDockerRef,
  validateGitRef,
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
    assert.equal(validateDockerRef('rattle-mac-antt:local'), 'rattle-mac-antt:local');
    assert.equal(validateDockerRef('localhost:5000/my-antt:local'), 'localhost:5000/my-antt:local');
    assert.throws(() => validateDockerRef('--privileged'));
    assert.throws(() => validateDockerRef('img;sh'));

    assert.equal(validateRemoteDir('/workspace/demo/'), '/workspace/demo');
    assert.throws(() => validateRemoteDir('relative/path'));
    assert.throws(() => validateRemoteDir('/workspace/../etc'));
    assert.throws(() => validateRemoteDir('/'));
  });

  it('validates Git refs and rejects traversal or shell characters', () => {
    assert.equal(
      validateGitRef('3237c1496bb7566637d2bacf51c67d8c984d4e56'),
      '3237c1496bb7566637d2bacf51c67d8c984d4e56',
    );
    assert.equal(validateGitRef('main'), 'main');
    assert.equal(validateGitRef('release/v1.0.0'), 'release/v1.0.0');
    assert.throws(() => validateGitRef('--upload-pack=evil'));
    assert.throws(() => validateGitRef('main..HEAD'));
    assert.throws(() => validateGitRef('refs//heads/main'));
    assert.throws(() => validateGitRef('main.lock'));
    assert.throws(() => validateGitRef('main;id'));
    assert.throws(() => validateGitRef('bad ref'));
    assert.throws(() => validateGitRef(''));
  });
});
