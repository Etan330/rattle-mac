import path from 'node:path';
import readline from 'node:readline';
import { loadConfig, type EngineChoice } from '../core/config.js';
import { EXIT_ENV_ERROR, isRattleMacError } from '../core/exit-codes.js';
import { defaultCheckCommand, defaultProveCommand } from '../core/project.js';
import { assertDarwin, probeMacEnvironment } from '../platform/darwin.js';
import { parseVerificationOutput } from '../remap/diagnostics.js';
import { planSync } from '../sync/planner.js';
import { createProvider, resolveProject } from '../cli/context.js';

export const MCP_PROTOCOL_VERSION = '2024-11-05';
export const MCP_SERVER_VERSION = '0.1.1';

interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export const MCP_TOOLS: readonly McpToolDefinition[] = Object.freeze([
  {
    name: 'rattle_doctor',
    description:
      'Inspect macOS hardware (RAM, arch, Rosetta 2, docker/ssh/rsync) and return the recommended RattleMac engine.',
    inputSchema: {
      type: 'object',
      properties: {
        projectDir: { type: 'string', description: 'Optional local project directory (defaults to cwd).' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'rattle_status',
    description:
      'Return current engine mode, connection state, elapsed runtime, hourly rate, and auto-sleep countdown.',
    inputSchema: {
      type: 'object',
      properties: {
        projectDir: { type: 'string', description: 'Optional local project directory (defaults to cwd).' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'rattle_sync_preview',
    description:
      'Preview which files would be synced and which were blocked by privacy rules (.env, *.pem, .ssh/, etc.), .gitignore, or symlink boundaries.',
    inputSchema: {
      type: 'object',
      properties: {
        projectDir: { type: 'string', description: 'Optional local project directory (defaults to cwd).' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'rattle_check',
    description:
      'Incrementally sync code safely to the configured x86-64 Linux engine and run fast check mode (allows holes), remapping errors back to Mac local paths.',
    inputSchema: {
      type: 'object',
      properties: {
        projectDir: { type: 'string', description: 'Optional local project directory (defaults to cwd).' },
        target: { type: 'string', description: 'Optional Bazel target or AnTT source directory.' },
        only: { type: 'string', description: 'Optional --only prefix filter for Rattle .dev runs.' },
        dryRun: { type: 'boolean', description: 'Preview sync without running remote check.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'rattle_prove',
    description:
      'Incrementally sync code safely to the configured x86-64 Linux engine and run full verification (no holes allowed), returning structured diagnostics mapped to Mac local paths.',
    inputSchema: {
      type: 'object',
      properties: {
        projectDir: { type: 'string', description: 'Optional local project directory (defaults to cwd).' },
        target: { type: 'string', description: 'Optional Bazel target or AnTT source directory.' },
        runTests: { type: 'boolean', description: 'Use `bazel test` instead of `bazel build`.' },
        recheckCore: { type: 'boolean', description: 'Pass `--no-cache` for AnTT clean recheck.' },
        dryRun: { type: 'boolean', description: 'Preview sync without running remote proof.' },
      },
      additionalProperties: false,
    },
  },
]);

function resolveRoot(args: Record<string, unknown>): string {
  const dir = typeof args['projectDir'] === 'string' && args['projectDir'].trim().length > 0
    ? args['projectDir'].trim()
    : process.cwd();
  return path.resolve(dir);
}

async function callTool(
  name: string,
  args: Record<string, unknown>,
): Promise<{ payload: unknown; isError: boolean }> {
  const rootDir = resolveRoot(args);
  assertDarwin();

  if (name === 'rattle_doctor') {
    const mac = await probeMacEnvironment();
    const cfg = loadConfig(rootDir);
    const project = resolveProject(rootDir, cfg);
    return {
      payload: { mac, project, configuredEngine: cfg?.engine ?? 'auto' },
      isError: false,
    };
  }

  if (name === 'rattle_sync_preview') {
    const cfg = loadConfig(rootDir);
    const plan = planSync(rootDir, { extraIgnores: cfg?.extraIgnores });
    return { payload: plan, isError: false };
  }

  if (name === 'rattle_status') {
    const cfg = loadConfig(rootDir);
    try {
      const provider = await createProvider({ rootDir, config: cfg });
      const status = await provider.status();
      return { payload: status, isError: false };
    } catch (err) {
      if (isRattleMacError(err)) {
        return {
          payload: {
            configured: false,
            error: err.message,
            hint: err.hint,
          },
          isError: false,
        };
      }
      throw err;
    }
  }

  if (name === 'rattle_check' || name === 'rattle_prove') {
    const cfg = loadConfig(rootDir);
    const project = resolveProject(rootDir, cfg);
    const dryRun = args['dryRun'] === true;
    const target =
      typeof args['target'] === 'string' && args['target'].trim().length > 0
        ? args['target'].trim()
        : project.target;
    const plan = planSync(rootDir, { extraIgnores: cfg?.extraIgnores });

    if (dryRun) {
      return {
        payload: {
          mode: name === 'rattle_check' ? 'check' : 'prove',
          dryRun: true,
          projectKind: project.kind,
          plan,
        },
        isError: false,
      };
    }

    const provider = await createProvider({
      rootDir,
      config: cfg,
      engineOverride: typeof args['engine'] === 'string' ? (args['engine'] as EngineChoice) : undefined,
    });
    const syncRes = await provider.sync(plan, { dryRun: false });
    const command =
      name === 'rattle_check'
        ? defaultCheckCommand(project.kind, {
            target,
            only: typeof args['only'] === 'string' ? args['only'] : undefined,
            override: cfg?.commands?.check,
          })
        : defaultProveCommand(project.kind, {
            target,
            runTests: args['runTests'] === true,
            recheckCore: args['recheckCore'] === true,
            override: cfg?.commands?.prove,
          });
    const execRes = await provider.exec(command);
    const verification = parseVerificationOutput({
      stdout: execRes.stdout,
      stderr: execRes.stderr,
      rawExitCode: execRes.exitCode,
      remoteRoot: provider.remoteRoot,
      localRoot: plan.localRoot,
      command,
      projectKind: project.kind,
      durationMs: execRes.durationMs,
      transportError: execRes.spawnError !== undefined || execRes.timedOut,
    });

    return {
      payload: {
        sync: {
          plannedCount: syncRes.plannedCount,
          transferredCount: syncRes.transferredCount,
          skippedByPrivacy: plan.skippedByPrivacy,
          blockedSymlinks: plan.blockedSymlinks,
        },
        verification,
      },
      isError: verification.exitCode !== 0,
    };
  }

  return {
    payload: { error: `Unknown tool: ${name}` },
    isError: true,
  };
}

export async function handleJsonRpcMessage(req: JsonRpcRequest): Promise<JsonRpcResponse | null> {
  // Notifications have no id and expect no response.
  if (req.id === undefined) {
    return null;
  }

  try {
    if (req.method === 'initialize') {
      return {
        jsonrpc: '2.0',
        id: req.id,
        result: {
          protocolVersion: MCP_PROTOCOL_VERSION,
          capabilities: { tools: {} },
          serverInfo: {
            name: 'rattle-mac',
            version: MCP_SERVER_VERSION,
          },
        },
      };
    }

    if (req.method === 'ping') {
      return { jsonrpc: '2.0', id: req.id, result: {} };
    }

    if (req.method === 'tools/list') {
      return {
        jsonrpc: '2.0',
        id: req.id,
        result: { tools: MCP_TOOLS },
      };
    }

    if (req.method === 'tools/call') {
      const params = req.params ?? {};
      const toolName = typeof params['name'] === 'string' ? params['name'] : '';
      const rawArgs =
        params['arguments'] && typeof params['arguments'] === 'object'
          ? (params['arguments'] as Record<string, unknown>)
          : {};
      const { payload, isError } = await callTool(toolName, rawArgs);
      return {
        jsonrpc: '2.0',
        id: req.id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
          isError,
        },
      };
    }

    return {
      jsonrpc: '2.0',
      id: req.id,
      error: { code: -32601, message: `Method not found: ${req.method}` },
    };
  } catch (err) {
    const message = isRattleMacError(err)
      ? `${err.message}${err.hint ? ` (${err.hint})` : ''}`
      : err instanceof Error
        ? err.message
        : String(err);
    return {
      jsonrpc: '2.0',
      id: req.id,
      result: {
        content: [{ type: 'text', text: JSON.stringify({ error: message, exitCode: isRattleMacError(err) ? err.exitCode : EXIT_ENV_ERROR }) }],
        isError: true,
      },
    };
  }
}

export async function runMcpServer(): Promise<number> {
  assertDarwin();
  const rl = readline.createInterface({
    input: process.stdin,
    crlfDelay: Infinity,
  });

  for await (const line of rl) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let parsed: JsonRpcRequest;
    try {
      parsed = JSON.parse(trimmed) as JsonRpcRequest;
    } catch {
      const errResp: JsonRpcResponse = {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32700, message: 'Parse error: invalid JSON.' },
      };
      process.stdout.write(`${JSON.stringify(errResp)}\n`);
      continue;
    }
    const resp = await handleJsonRpcMessage(parsed);
    if (resp) {
      process.stdout.write(`${JSON.stringify(resp)}\n`);
    }
  }

  return 0;
}
