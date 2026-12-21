import path from 'node:path';
import {
  CONFIG_FILENAME,
  DEFAULT_AUTO_SLEEP_MINUTES,
  createDefaultConfig,
  loadConfig,
  saveConfig,
  validateAutoSleep,
  type DockerBuildTarget,
  type EngineChoice,
} from '../core/config.js';
import {
  EXIT_ENV_ERROR,
  EXIT_VERIFIED,
  RattleMacError,
  isRattleMacError,
} from '../core/exit-codes.js';
import { defaultCheckCommand, defaultProveCommand } from '../core/project.js';
import { assertDarwin, probeMacEnvironment } from '../platform/darwin.js';
import { formatDurationCompact } from '../providers/auto-sleep.js';
import { RosettaDockerProvider } from '../providers/rosetta-docker.js';
import { runMcpServer } from '../mcp/server.js';
import { parseVerificationOutput } from '../remap/diagnostics.js';
import { installUpstreamSkills } from '../skills/installer.js';
import { validateDockerRef, validateGitRef } from '../exec/shell-escape.js';
import { planSync } from '../sync/planner.js';
import { createProvider, ensureGitignoreHasStateDir, resolveProject } from './context.js';
import { scaffoldProject } from './scaffold.js';

export const CLI_VERSION = '0.3.0';

interface ParsedFlags {
  positionals: string[];
  json: boolean;
  dryRun: boolean;
  force: boolean;
  global: boolean;
  installSkills: boolean;
  help: boolean;
  version: boolean;
  test: boolean;
  recheckCore: boolean;
  unproved: boolean;
  noCache: boolean;
  confirmDisableAutoSleep: boolean;
  engine?: EngineChoice;
  host?: string;
  remoteDir?: string;
  image?: string;
  ref?: string;
  jobs?: number;
  target?: string;
  only?: string;
  scaffold?: 'rattle' | 'antt';
  autoSleepMinutes?: number;
  cwd: string;
}

function parseCliArgs(argv: readonly string[]): ParsedFlags {
  const flags: ParsedFlags = {
    positionals: [],
    json: false,
    dryRun: false,
    force: false,
    global: false,
    installSkills: false,
    help: false,
    version: false,
    test: false,
    recheckCore: false,
    unproved: false,
    noCache: false,
    confirmDisableAutoSleep: false,
    cwd: process.cwd(),
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    const takeValue = (): string => {
      const next = argv[i + 1];
      if (next === undefined) {
        throw new RattleMacError(`Flag "${arg}" requires a value.`, {
          exitCode: EXIT_ENV_ERROR,
          code: 'INVALID_FLAG',
        });
      }
      i += 1;
      return next;
    };

    switch (arg) {
      case '--json':
        flags.json = true;
        break;
      case '--dry-run':
        flags.dryRun = true;
        break;
      case '--force':
        flags.force = true;
        break;
      case '--global':
        flags.global = true;
        break;
      case '--install-skills':
        flags.installSkills = true;
        break;
      case '--help':
      case '-h':
        flags.help = true;
        break;
      case '--version':
      case '-v':
        flags.version = true;
        break;
      case '--test':
        flags.test = true;
        break;
      case '--recheck-core':
        flags.recheckCore = true;
        break;
      case '--unproved':
        flags.unproved = true;
        break;
      case '--no-cache':
        flags.noCache = true;
        break;
      case '--confirm-disable-auto-sleep':
        flags.confirmDisableAutoSleep = true;
        break;
      case '--engine': {
        const val = takeValue();
        if (!['auto', 'ssh', 'rosetta-docker', 'cloud'].includes(val)) {
          throw new RattleMacError(
            `Invalid --engine value "${val}". Expected auto, ssh, rosetta-docker, or cloud.`,
            { exitCode: EXIT_ENV_ERROR, code: 'INVALID_FLAG' },
          );
        }
        flags.engine = val as EngineChoice;
        break;
      }
      case '--host':
        flags.host = takeValue();
        break;
      case '--remote-dir':
        flags.remoteDir = takeValue();
        break;
      case '--image':
        flags.image = validateDockerRef(takeValue());
        break;
      case '--ref':
        flags.ref = validateGitRef(takeValue());
        break;
      case '--jobs': {
        const raw = takeValue();
        const parsed = Number(raw);
        if (!Number.isInteger(parsed) || parsed < 1 || parsed > 32) {
          throw new RattleMacError(`Invalid --jobs value "${raw}". Expected an integer between 1 and 32.`, {
            exitCode: EXIT_ENV_ERROR,
            code: 'INVALID_FLAG',
          });
        }
        flags.jobs = parsed;
        break;
      }
      case '--target':
        flags.target = takeValue();
        break;
      case '--only':
        flags.only = takeValue();
        break;
      case '--cwd':
        flags.cwd = path.resolve(takeValue());
        break;
      case '--scaffold': {
        const val = takeValue();
        if (val !== 'rattle' && val !== 'antt') {
          throw new RattleMacError(`Invalid --scaffold value "${val}". Expected rattle or antt.`, {
            exitCode: EXIT_ENV_ERROR,
            code: 'INVALID_FLAG',
          });
        }
        flags.scaffold = val;
        break;
      }
      case '--auto-sleep': {
        const raw = takeValue();
        const parsed = Number(raw);
        flags.autoSleepMinutes = parsed;
        break;
      }
      default:
        if (arg.startsWith('-')) {
          throw new RattleMacError(`Unknown option "${arg}". Run \`rattle-mac --help\`.`, {
            exitCode: EXIT_ENV_ERROR,
            code: 'UNKNOWN_FLAG',
          });
        }
        flags.positionals.push(arg);
        break;
    }
  }

  return flags;
}

function writeOut(text: string): void {
  process.stdout.write(`${text}\n`);
}

function writeErr(text: string): void {
  process.stderr.write(`${text}\n`);
}

function printHelp(): void {
  writeOut(`RattleMac v${CLI_VERSION} — Run Anthropic Rattle + AnTT proofs from macOS

Usage:
  rattle-mac <command> [options]

Commands:
  doctor            Inspect macOS RAM, Rosetta 2, docker/ssh/rsync & remote engine readiness
  init              Create .rattlemac.json (optional: --scaffold rattle|antt, --install-skills)
  build-image       Build local linux/amd64 image from official anthropics/rattle source (zero third-party binaries)
  up                Start or verify the active engine (builds rattle-mac-antt:local on first use if missing)
  check             Sync safely + fast check (allows holes; remaps errors to local Mac paths)
  prove             Sync safely + full verification (exit 3 on sorry/admit/open goals)
  status            Show active engine, connection status, runtime, and auto-sleep countdown
  down              Idempotently disconnect/stop container or delete cloud VM
  skills install    Install official anthropics/rattle skills/rattle & skills/antt locally
  mcp               Run zero-dependency local MCP server (stdio JSON-RPC 2.0)

Common options:
  --engine <mode>                auto | ssh | rosetta-docker | cloud
  --host <user@host>             SSH target host (BYO-SSH mode)
  --remote-dir <path>            Remote absolute POSIX workspace path
  --image <docker-image>         Local container image tag for rosetta-docker mode
  --ref <git-ref>                Official anthropics/rattle commit SHA/branch/tag for build-image
  --jobs <n>                     Cargo parallel build jobs for build-image (1-32, default: 2)
  --no-cache                     Disable Docker build layer cache for build-image
  --target <target>              Bazel target (//:main), AnTT dir (src), or build target (antt|rattle-full)
  --only <prefix>                Filter Rattle .dev check output by function prefix
  --unproved                     Fast syntax/type check via rattle-check --unproved (no proofs)
  --dry-run                      Preview safe sync plan without syncing or executing
  --json                         Emit structured machine-readable JSON output
  --auto-sleep <minutes>         Idle auto-sleep timeout (default: 15)
  --confirm-disable-auto-sleep   Required to set --auto-sleep 0 or > 60
  --cwd <dir>                    Operate on another local project directory
  --force                        Overwrite existing config/scaffold/skill files
  --global                       Install upstream skills into ~/.claude & ~/.agents

Exit codes:
  0  Verified (all checks/proofs passed, 0 holes)
  1  Source or proof failure
  2  Environment, connection, or configuration error
  3  Incomplete proof (unclosed hole / sorry / admit / open goal)`);
}

async function handleDoctor(flags: ParsedFlags): Promise<number> {
  const mac = await probeMacEnvironment();
  const cfg = loadConfig(flags.cwd);
  const project = resolveProject(flags.cwd, cfg);

  let engineReport = null;
  if (cfg?.ssh?.host || flags.host || cfg?.engine === 'rosetta-docker' || cfg?.engine === 'cloud' || flags.engine) {
    try {
      const provider = await createProvider({
        rootDir: flags.cwd,
        config: cfg,
        engineOverride: flags.engine,
        hostOverride: flags.host,
        remoteDirOverride: flags.remoteDir,
      });
      engineReport = await provider.doctor();
    } catch (err) {
      if (isRattleMacError(err)) {
        engineReport = {
          engine: flags.engine ?? cfg?.engine ?? 'auto',
          ok: false,
          arch: null,
          hasAvx2: null,
          memoryGiB: null,
          checks: [{ name: 'Engine setup', ok: false, detail: err.message, hint: err.hint }],
        };
      } else {
        throw err;
      }
    }
  }

  if (flags.json) {
    writeOut(JSON.stringify({ mac, project, engine: engineReport }, null, 2));
    return EXIT_VERIFIED;
  }

  writeOut(`RattleMac doctor — macOS ${mac.macOSVersion} (${mac.arch})`);
  writeOut(`  RAM:        ${mac.memoryGiB} GiB | CPUs: ${mac.cpuCount}`);
  writeOut(`  Rosetta 2:  ${mac.arch === 'arm64' ? (mac.hasRosetta2 ? 'yes' : 'no') : 'n/a (Intel)'}`);
  writeOut(
    `  Tools:      ssh=${mac.tools.ssh ? 'ok' : 'MISSING'} rsync=${mac.tools.rsync ? 'ok' : 'MISSING'} git=${mac.tools.git ? 'ok' : 'MISSING'} docker=${mac.tools.docker ? (mac.dockerRunning ? 'running' : 'stopped') : 'not installed'} orb=${mac.tools.orb ? 'yes' : 'no'}`,
  );
  writeOut(`  Project:    ${project.kind}${project.target ? ` (${project.target})` : ''}`);
  writeOut(`  Recommend:  ${mac.recommendedEngine} — ${mac.recommendationReason}`);

  for (const w of mac.warnings) {
    writeOut(`  [warn]      ${w}`);
  }

  if (engineReport) {
    writeOut('');
    writeOut(`Engine check (${engineReport.engine}): ${engineReport.ok ? 'READY' : 'NEEDS SETUP'}`);
    for (const check of engineReport.checks) {
      writeOut(`  [${check.ok ? 'ok' : 'fail'}] ${check.name}: ${check.detail}`);
      if (!check.ok && check.hint) {
        writeOut(`         hint: ${check.hint}`);
      }
    }
  }

  return EXIT_VERIFIED;
}

async function handleInit(flags: ParsedFlags): Promise<number> {
  const existing = loadConfig(flags.cwd);
  if (existing && !flags.force) {
    throw new RattleMacError(
      `${CONFIG_FILENAME} already exists in ${flags.cwd}.`,
      {
        exitCode: EXIT_ENV_ERROR,
        code: 'CONFIG_EXISTS',
        hint: 'Pass --force to overwrite it, or edit .rattlemac.json directly.',
      },
    );
  }

  const autoSleep = flags.autoSleepMinutes ?? DEFAULT_AUTO_SLEEP_MINUTES;
  validateAutoSleep(autoSleep, flags.confirmDisableAutoSleep);

  let scaffoldReport = null;
  if (flags.scaffold) {
    scaffoldReport = scaffoldProject(flags.cwd, flags.scaffold, flags.force);
  }

  const project = resolveProject(flags.cwd, null);
  const projectName = path.basename(flags.cwd);
  const cfg = createDefaultConfig({
    engine: flags.engine ?? (flags.host ? 'ssh' : 'auto'),
    projectKind: project.kind,
    target: flags.target ?? project.target,
    projectName,
  });
  cfg.costGuard = {
    autoSleepMinutes: autoSleep,
    ...(flags.confirmDisableAutoSleep ? { confirmAutoSleepOverride: true } : {}),
  };
  if (flags.image && cfg.rosettaDocker) {
    cfg.rosettaDocker.image = flags.image;
  }
  if (flags.host) {
    cfg.ssh = {
      host: flags.host,
      remoteDir: flags.remoteDir ?? `/workspace/${projectName.toLowerCase().replace(/[^a-z0-9._-]+/g, '-') || 'project'}`,
      controlMaster: true,
    };
  }

  const writtenPath = saveConfig(flags.cwd, cfg);
  const gitignoreUpdated = ensureGitignoreHasStateDir(flags.cwd);

  let skillsReport = null;
  if (flags.installSkills) {
    skillsReport = await installUpstreamSkills({
      targetRootDir: flags.cwd,
      global: flags.global,
      force: flags.force,
    });
  }

  if (flags.json) {
    writeOut(
      JSON.stringify(
        {
          configPath: writtenPath,
          config: cfg,
          gitignoreUpdated,
          scaffold: scaffoldReport,
          skills: skillsReport,
        },
        null,
        2,
      ),
    );
    return EXIT_VERIFIED;
  }

  writeOut(`[init] Created ${writtenPath}`);
  writeOut(`[init] Engine: ${cfg.engine} | Project: ${project.kind} | Auto-sleep: ${cfg.costGuard.autoSleepMinutes}m`);
  if (gitignoreUpdated) {
    writeOut('[init] Added .rattlemac/ to .gitignore');
  }
  if (scaffoldReport) {
    writeOut(`[init] Scaffolded ${scaffoldReport.kind}: created ${scaffoldReport.created.length}, skipped ${scaffoldReport.skipped.length}`);
  }
  if (skillsReport) {
    writeOut(`[init] Installed upstream skills (${skillsReport.written.length} files written, ${skillsReport.skippedExisting.length} preserved)`);
  } else {
    writeOut('[init] Tip: run `rattle-mac skills install` to install official anthropics/rattle skills/rattle & skills/antt.');
  }
  return EXIT_VERIFIED;
}

async function handleBuildImage(flags: ParsedFlags): Promise<number> {
  const cfg = loadConfig(flags.cwd);
  const project = resolveProject(flags.cwd, cfg);

  let target: DockerBuildTarget;
  if (flags.target === undefined) {
    target = cfg?.rosettaDocker?.buildTarget ?? (project.kind === 'rattle-bazel' ? 'rattle-full' : 'antt');
  } else if (flags.target === 'antt' || flags.target === 'rattle-full') {
    target = flags.target;
  } else {
    throw new RattleMacError(
      `Invalid --target value "${flags.target}" for build-image. Expected "antt" or "rattle-full".`,
      { exitCode: EXIT_ENV_ERROR, code: 'INVALID_FLAG' },
    );
  }

  const provider = await createProvider({
    rootDir: flags.cwd,
    config: cfg,
    engineOverride: 'rosetta-docker',
    imageOverride: flags.image,
    rattleRefOverride: flags.ref,
    buildJobsOverride: flags.jobs,
    streamBuildOutput: !flags.json,
  });
  if (!(provider instanceof RosettaDockerProvider)) {
    throw new RattleMacError('build-image requires the rosetta-docker engine.', {
      exitCode: EXIT_ENV_ERROR,
      code: 'INVALID_ENGINE',
    });
  }

  const res = await provider.buildLocalImage({
    target,
    rattleRef: flags.ref,
    image: flags.image,
    jobs: flags.jobs,
    noCache: flags.noCache,
    forceLowRam: flags.force,
    streamOutput: !flags.json,
  });

  if (flags.json) {
    writeOut(JSON.stringify(res, null, 2));
    return EXIT_VERIFIED;
  }

  writeOut(
    `[build] Built ${res.image} (target=${res.target}) from ${res.rattleRepo}@${res.rattleRef.slice(0, 12)} in ${(res.durationMs / 1000).toFixed(1)}s`,
  );
  return EXIT_VERIFIED;
}

async function handleUp(flags: ParsedFlags): Promise<number> {
  const cfg = loadConfig(flags.cwd);
  if (flags.autoSleepMinutes !== undefined) {
    validateAutoSleep(
      flags.autoSleepMinutes,
      flags.confirmDisableAutoSleep || cfg?.costGuard.confirmAutoSleepOverride === true,
    );
  }
  const provider = await createProvider({
    rootDir: flags.cwd,
    config: cfg,
    engineOverride: flags.engine,
    hostOverride: flags.host,
    remoteDirOverride: flags.remoteDir,
    imageOverride: flags.image,
    rattleRefOverride: flags.ref,
    buildJobsOverride: flags.jobs,
    streamBuildOutput: !flags.json,
    autoSleepMinutesOverride: flags.autoSleepMinutes,
  });
  const res = await provider.up();

  if (flags.json) {
    writeOut(JSON.stringify(res, null, 2));
    return EXIT_VERIFIED;
  }

  writeOut(`[up]   Engine: ${res.engine} | State: ${res.lifecycle} | Target: ${res.target}`);
  writeOut(
    `[cost] Rate: $${res.hourlyRateUsd.toFixed(3)}/hr | Auto-sleep: ${res.autoSleepMinutes > 0 ? `${res.autoSleepMinutes}m idle` : 'DISABLED'}`,
  );
  for (const note of res.notes) {
    writeOut(`[note] ${note}`);
  }
  return EXIT_VERIFIED;
}

async function handleVerify(mode: 'check' | 'prove', flags: ParsedFlags): Promise<number> {
  const cfg = loadConfig(flags.cwd);
  if (flags.autoSleepMinutes !== undefined) {
    validateAutoSleep(
      flags.autoSleepMinutes,
      flags.confirmDisableAutoSleep || cfg?.costGuard.confirmAutoSleepOverride === true,
    );
  }
  const project = resolveProject(flags.cwd, cfg);
  const plan = planSync(flags.cwd, { extraIgnores: cfg?.extraIgnores });
  const target = flags.target ?? project.target;

  if (flags.dryRun) {
    const drySummary = {
      mode,
      dryRun: true,
      projectKind: project.kind,
      plannedCount: plan.filesToSync.length,
      totalBytes: plan.totalBytes,
      filesToSync: plan.filesToSync,
      skippedByPrivacy: plan.skippedByPrivacy,
      skippedByGitignore: plan.skippedByGitignore,
      skippedByExtraIgnore: plan.skippedByExtraIgnore,
      blockedSymlinks: plan.blockedSymlinks,
    };
    if (flags.json) {
      writeOut(JSON.stringify(drySummary, null, 2));
    } else {
      writeOut(`[dry-run] Would sync ${plan.filesToSync.length} file(s) (${plan.totalBytes} bytes) from ${plan.localRoot}`);
      for (const f of plan.filesToSync) {
        writeOut(`  + ${f}`);
      }
      if (plan.skippedByPrivacy.length > 0) {
        writeOut(`[safety]  Blocked ${plan.skippedByPrivacy.length} privacy-sensitive path(s): ${plan.skippedByPrivacy.join(', ')}`);
      }
      if (plan.blockedSymlinks.length > 0) {
        writeOut(`[safety]  Blocked ${plan.blockedSymlinks.length} unsafe symlink(s): ${plan.blockedSymlinks.map((s) => `${s.path} (${s.reason})`).join(', ')}`);
      }
    }
    return EXIT_VERIFIED;
  }

  const provider = await createProvider({
    rootDir: flags.cwd,
    config: cfg,
    engineOverride: flags.engine,
    hostOverride: flags.host,
    remoteDirOverride: flags.remoteDir,
    imageOverride: flags.image,
    autoSleepMinutesOverride: flags.autoSleepMinutes,
  });

  const syncRes = await provider.sync(plan, { dryRun: false });
  const command =
    mode === 'check'
      ? defaultCheckCommand(project.kind, {
          target,
          only: flags.only,
          runTests: flags.test,
          unproved: flags.unproved,
          override: cfg?.commands?.check,
        })
      : defaultProveCommand(project.kind, {
          target,
          runTests: flags.test,
          recheckCore: flags.recheckCore,
          override: cfg?.commands?.prove,
        });

  const execRes = await provider.exec(command);
  const result = parseVerificationOutput({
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

  if (flags.json) {
    writeOut(
      JSON.stringify(
        {
          mode,
          engine: provider.kind,
          sync: {
            plannedCount: syncRes.plannedCount,
            transferredCount: syncRes.transferredCount,
            skippedByPrivacy: plan.skippedByPrivacy,
            blockedSymlinks: plan.blockedSymlinks,
          },
          ...result,
        },
        null,
        2,
      ),
    );
    return result.exitCode;
  }

  const privacyNote =
    plan.skippedByPrivacy.length > 0
      ? ` (${plan.skippedByPrivacy.length} privacy file(s) skipped)`
      : '';
  writeOut(
    `[sync]   ${syncRes.transferredCount} changed / ${syncRes.plannedCount} tracked → ${provider.kind}${privacyNote}`,
  );
  if (plan.blockedSymlinks.length > 0) {
    writeOut(
      `[safety] Blocked ${plan.blockedSymlinks.length} unsafe symlink(s): ${plan.blockedSymlinks.map((s) => s.path).join(', ')}`,
    );
  }
  writeOut(`[remote] Running: ${command.join(' ')}`);
  if (result.stdout.trim()) writeOut(result.stdout.trimEnd());
  if (result.stderr.trim()) writeErr(result.stderr.trimEnd());

  const sec = (result.durationMs / 1000).toFixed(2);
  if (result.status === 'verified') {
    if (flags.unproved && mode === 'check') {
      writeOut(`[ok]     Syntax & types OK (UNPROVED — no proofs checked) | ${sec}s`);
    } else {
      const theoremsLabel =
        result.theoremsProved > 0 ? `${result.theoremsProved} verified | ` : '';
      writeOut(`[ok]     Verified | ${theoremsLabel}Holes (sorry): ${result.holes} | ${sec}s`);
    }
  } else if (result.status === 'holes') {
    writeOut(`[holes]  Incomplete proof | Holes (sorry/goals): ${result.holes} | ${sec}s`);
  } else if (result.status === 'env_error') {
    writeOut(`[env]    Environment/connection error | ${sec}s`);
  } else {
    writeOut(`[fail]   Verification failed | Diagnostics: ${result.diagnostics.length} | ${sec}s`);
  }

  return result.exitCode;
}

async function handleStatus(flags: ParsedFlags): Promise<number> {
  const cfg = loadConfig(flags.cwd);
  const project = resolveProject(flags.cwd, cfg);
  let status;
  try {
    const provider = await createProvider({
      rootDir: flags.cwd,
      config: cfg,
      engineOverride: flags.engine,
      hostOverride: flags.host,
      remoteDirOverride: flags.remoteDir,
    });
    status = await provider.status();
  } catch (err) {
    if (!isRattleMacError(err)) throw err;
    const autoSleep = cfg?.costGuard.autoSleepMinutes ?? DEFAULT_AUTO_SLEEP_MINUTES;
    status = {
      engine: cfg?.engine ?? 'auto',
      lifecycle: 'stopped' as const,
      connected: false,
      target: 'not configured',
      remoteRoot: 'not configured',
      autoSleepMinutes: autoSleep,
      hourlyRateUsd: 0,
      elapsedMs: 0,
      remainingMs: null,
      estimatedCostUsd: 0,
      detail: err.message,
      hint: err.hint,
    };
  }

  if (flags.json) {
    writeOut(JSON.stringify({ project, status }, null, 2));
    return EXIT_VERIFIED;
  }

  writeOut(`RattleMac status`);
  writeOut(`  Project:    ${project.kind}${project.target ? ` (${project.target})` : ''}`);
  writeOut(`  Engine:     ${status.engine}`);
  writeOut(`  State:      ${status.lifecycle} (${status.connected ? 'connected' : 'disconnected'})`);
  writeOut(`  Target:     ${status.target}`);
  if (status.elapsedMs > 0) {
    writeOut(`  Uptime:     ${formatDurationCompact(status.elapsedMs)}`);
  }
  writeOut(
    `  Auto-sleep: ${status.autoSleepMinutes > 0 ? `${status.autoSleepMinutes}m idle` : 'DISABLED'}${status.remainingMs !== null ? ` (${formatDurationCompact(status.remainingMs)} remaining)` : ''}`,
  );
  if (status.hourlyRateUsd > 0) {
    writeOut(
      `  Est. cost:  $${status.estimatedCostUsd.toFixed(4)} ($${status.hourlyRateUsd.toFixed(3)}/hr)`,
    );
  }
  writeOut(`  Detail:     ${status.detail}`);
  return EXIT_VERIFIED;
}

async function handleDown(flags: ParsedFlags): Promise<number> {
  const cfg = loadConfig(flags.cwd);
  let res;
  try {
    const provider = await createProvider({
      rootDir: flags.cwd,
      config: cfg,
      engineOverride: flags.engine,
      hostOverride: flags.host,
      remoteDirOverride: flags.remoteDir,
    });
    res = await provider.down();
  } catch (err) {
    // `down` must be idempotent even when no SSH host or cloud VM was configured yet.
    if (isRattleMacError(err) && err.code === 'MISSING_SSH_HOST') {
      res = {
        engine: 'ssh' as const,
        alreadyStopped: true,
        message: 'No SSH host configured; nothing to stop.',
      };
    } else {
      throw err;
    }
  }

  if (flags.json) {
    writeOut(JSON.stringify(res, null, 2));
    return EXIT_VERIFIED;
  }
  writeOut(`[down] ${res.message}`);
  return EXIT_VERIFIED;
}

async function handleSkills(flags: ParsedFlags): Promise<number> {
  const sub = flags.positionals[1] ?? 'install';
  if (sub !== 'install') {
    throw new RattleMacError(`Unknown skills subcommand "${sub}". Use \`rattle-mac skills install\`.`, {
      exitCode: EXIT_ENV_ERROR,
      code: 'UNKNOWN_COMMAND',
    });
  }
  const report = await installUpstreamSkills({
    targetRootDir: flags.cwd,
    global: flags.global,
    force: flags.force,
  });

  if (flags.json) {
    writeOut(JSON.stringify(report, null, 2));
    return EXIT_VERIFIED;
  }

  writeOut(`[skills] Source: ${report.upstreamRepo}@${report.ref} (${report.license})`);
  writeOut(`[skills] Dirs:   ${report.installedDirs.join(', ')}`);
  writeOut(`[skills] Wrote:  ${report.written.length} file(s) | Skipped existing: ${report.skippedExisting.length} file(s)`);
  return EXIT_VERIFIED;
}

export async function main(argv: readonly string[]): Promise<number> {
  try {
    const flags = parseCliArgs(argv);

    if (flags.version) {
      writeOut(CLI_VERSION);
      return EXIT_VERIFIED;
    }
    if (flags.help || flags.positionals.length === 0) {
      printHelp();
      return EXIT_VERIFIED;
    }

    assertDarwin();

    const cmd = flags.positionals[0]!;
    switch (cmd) {
      case 'doctor':
        return await handleDoctor(flags);
      case 'init':
        return await handleInit(flags);
      case 'build-image':
        return await handleBuildImage(flags);
      case 'up':
        return await handleUp(flags);
      case 'check':
        return await handleVerify('check', flags);
      case 'prove':
        return await handleVerify('prove', flags);
      case 'status':
        return await handleStatus(flags);
      case 'down':
        return await handleDown(flags);
      case 'skills':
        return await handleSkills(flags);
      case 'mcp':
        return await runMcpServer();
      default:
        throw new RattleMacError(`Unknown command "${cmd}". Run \`rattle-mac --help\`.`, {
          exitCode: EXIT_ENV_ERROR,
          code: 'UNKNOWN_COMMAND',
        });
    }
  } catch (err) {
    if (isRattleMacError(err)) {
      writeErr(`[error] ${err.message}`);
      if (err.hint) {
        writeErr(`[hint]  ${err.hint}`);
      }
      return err.exitCode;
    }
    writeErr(`[error] ${err instanceof Error ? err.message : String(err)}`);
    return EXIT_ENV_ERROR;
  }
}
