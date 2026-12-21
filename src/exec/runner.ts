import { spawn } from 'node:child_process';

export interface RunProcessOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
  stdin?: string;
  onStdout?: (chunk: string) => void;
  onStderr?: (chunk: string) => void;
}

export interface RunProcessResult {
  exitCode: number;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
  durationMs: number;
  timedOut: boolean;
  spawnError?: string;
}

export type ProcessRunner = (
  bin: string,
  args: readonly string[],
  opts?: RunProcessOptions,
) => Promise<RunProcessResult>;

/**
 * Spawns a local executable safely with `shell: false`.
 */
export function runProcess(
  bin: string,
  args: readonly string[],
  opts: RunProcessOptions = {},
): Promise<RunProcessResult> {
  const started = Date.now();
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let settled = false;
    let timer: NodeJS.Timeout | undefined;

    const finish = (result: RunProcessResult): void => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve(result);
    };

    const child = spawn(bin, [...args], {
      cwd: opts.cwd,
      env: opts.env,
      shell: false,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    if (opts.timeoutMs && opts.timeoutMs > 0) {
      timer = setTimeout(() => {
        timedOut = true;
        child.kill('SIGTERM');
        setTimeout(() => {
          if (!settled) {
            child.kill('SIGKILL');
          }
        }, 1500).unref();
      }, opts.timeoutMs);
      timer.unref();
    }

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');

    child.stdout.on('data', (chunk: string) => {
      stdout += chunk;
      opts.onStdout?.(chunk);
    });

    child.stderr.on('data', (chunk: string) => {
      stderr += chunk;
      opts.onStderr?.(chunk);
    });

    child.on('error', (err) => {
      finish({
        exitCode: 127,
        signal: null,
        stdout,
        stderr: stderr ? `${stderr}\n${err.message}` : err.message,
        durationMs: Date.now() - started,
        timedOut,
        spawnError: err.message,
      });
    });

    child.on('close', (code, signal) => {
      finish({
        exitCode: timedOut ? 124 : (code ?? 1),
        signal,
        stdout,
        stderr,
        durationMs: Date.now() - started,
        timedOut,
      });
    });

    if (opts.stdin !== undefined) {
      child.stdin.write(opts.stdin);
    }
    child.stdin.end();
  });
}
