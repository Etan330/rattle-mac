import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { remapRelativeSourceLocations, remapRemotePaths } from '../../src/remap/path-remapper.js';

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

  it('remaps line-leading relative source locations while preserving summary lines', () => {
    const input = [
      'src/Lib.antt:9:14: TypeMismatch: bad',
      '  --> src/main.rt:4:1',
      'src/Lib.antt: 2 declaration(s) admitted, 0 rejected, 0 with holes',
      '/already/abs/src/Lib.antt:1:1: keep',
    ].join('\n');

    const out = remapRelativeSourceLocations(input, '/Users/dev/demo/');
    assert.ok(out.includes('/Users/dev/demo/src/Lib.antt:9:14: TypeMismatch: bad'));
    assert.ok(out.includes('--> /Users/dev/demo/src/main.rt:4:1'));
    assert.ok(out.includes('src/Lib.antt: 2 declaration(s) admitted'));
    assert.ok(out.includes('/already/abs/src/Lib.antt:1:1: keep'));
  });
});
