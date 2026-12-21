import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { remapRemotePaths } from '../../src/remap/path-remapper.js';

describe('remap/path-remapper', () => {
  it('remaps exact remote paths back to Mac local paths without corrupting siblings or system logs', () => {
    const input = [
      'error: mismatch',
      '  --> /workspace/app/src/main.rt:42:12',
      '/workspace/app/proofs/Lib.antt:10:3: open goal',
      'unrelated sibling: /workspace/app2/src/other.rt:9:1',
      'system lib: /usr/include/stdio.h:1:1',
      'url: https://example.com/workspace/app/info',
    ].join('\n');

    const out = remapRemotePaths(input, '/workspace/app/', '/Users/dev/my-rattle');
    assert.ok(out.includes('--> /Users/dev/my-rattle/src/main.rt:42:12'));
    assert.ok(out.includes('/Users/dev/my-rattle/proofs/Lib.antt:10:3: open goal'));
    assert.ok(out.includes('/workspace/app2/src/other.rt:9:1'));
    assert.ok(out.includes('/usr/include/stdio.h:1:1'));
    assert.ok(out.includes('https://example.com/workspace/app/info'));
  });
});
