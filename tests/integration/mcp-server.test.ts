import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { afterEach, describe, it } from 'node:test';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rattle-mac-mcp-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('integration/mcp-server (stdio JSON-RPC 2.0)', () => {
  it('handles initialize, tools/list, and rattle_sync_preview over real stdio', async () => {
    const projectDir = makeTempDir();
    fs.mkdirSync(path.join(projectDir, 'src'), { recursive: true });
    fs.writeFileSync(path.join(projectDir, 'src/Lib.antt'), 'a : Type 0\n', 'utf8');
    fs.writeFileSync(path.join(projectDir, '.env'), 'SECRET=nope\n', 'utf8');

    const cliPath = path.resolve(process.cwd(), 'bin/rattle-mac.js');
    const child = spawn(process.execPath, [cliPath, 'mcp'], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const closed = new Promise<number | null>((resolve) => {
      child.once('close', (code) => resolve(code));
    });

    const rl = readline.createInterface({ input: child.stdout });
    const responses: Array<Record<string, unknown>> = [];
    const waitForCount = (count: number) =>
      new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`Timed out waiting for ${count} MCP responses`)), 5000);
        const check = () => {
          if (responses.length >= count) {
            clearTimeout(timer);
            resolve();
          } else {
            setTimeout(check, 20);
          }
        };
        check();
      });

    rl.on('line', (line) => {
      responses.push(JSON.parse(line) as Record<string, unknown>);
    });

    child.stdin.write(
      `${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })}\n`,
    );
    child.stdin.write(
      `${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`,
    );
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' })}\n`);
    child.stdin.write(
      `${JSON.stringify({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'rattle_sync_preview', arguments: { projectDir } },
      })}\n`,
    );
    child.stdin.end();

    await waitForCount(3);
    rl.close();
    const exitCode = await closed;
    assert.equal(exitCode, 0);

    const init = responses[0]?.['result'] as { serverInfo?: { name?: string } };
    assert.equal(init.serverInfo?.name, 'rattle-mac');

    const list = responses[1]?.['result'] as { tools?: Array<{ name: string }> };
    const toolNames = (list.tools ?? []).map((t) => t.name);
    assert.deepEqual(toolNames, [
      'rattle_doctor',
      'rattle_status',
      'rattle_sync_preview',
      'rattle_check',
      'rattle_prove',
    ]);

    const callRes = responses[2]?.['result'] as {
      isError?: boolean;
      content?: Array<{ text: string }>;
    };
    assert.equal(callRes.isError, false);
    const preview = JSON.parse(callRes.content?.[0]?.text ?? '{}') as {
      filesToSync: string[];
      skippedByPrivacy: string[];
    };
    assert.ok(preview.filesToSync.includes('src/Lib.antt'));
    assert.ok(preview.skippedByPrivacy.includes('.env'));
  });
});
