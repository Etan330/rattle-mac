import fs from 'node:fs';
import path from 'node:path';

export type ProjectKind = 'rattle-bazel' | 'antt' | 'custom';

export interface ProjectInfo {
  kind: ProjectKind;
  defaultTarget: string | null;
  reason: string;
}

function listFilesSafe(dir: string): string[] {
  try {
    return fs.readdirSync(dir);
  } catch {
    return [];
  }
}

function extractFirstBazelTarget(buildBazelPath: string): string | null {
  try {
    const content = fs.readFileSync(buildBazelPath, 'utf8');
    const ruleMatch = content.match(
      /rattle_(?:binary|library|test)\s*\([\s\S]*?name\s*=\s*"([^"]+)"/,
    );
    if (ruleMatch?.[1]) {
      return `//:${ruleMatch[1]}`;
    }
    const genericMatch = content.match(/name\s*=\s*"([^"]+)"/);
    if (genericMatch?.[1]) {
      return `//:${genericMatch[1]}`;
    }
    return null;
  } catch {
    return null;
  }
}

export function detectProjectKind(rootDir: string): ProjectInfo {
  const hasModuleBazel = fs.existsSync(path.join(rootDir, 'MODULE.bazel'));
  const buildBazelPath = path.join(rootDir, 'BUILD.bazel');
  const hasBuildBazel = fs.existsSync(buildBazelPath);
  const srcFiles = listFilesSafe(path.join(rootDir, 'src'));
  const hasRtSource = srcFiles.some((f) => f.endsWith('.rt'));
  const hasAnttProject = fs.existsSync(path.join(rootDir, 'antt-project.json'));
  const hasAnttSource = srcFiles.some((f) => f.endsWith('.antt'));

  if (hasModuleBazel || hasBuildBazel || hasRtSource) {
    const parsedTarget = hasBuildBazel ? extractFirstBazelTarget(buildBazelPath) : null;
    const defaultTarget = parsedTarget ?? '//...:all';
    const evidence = [
      hasModuleBazel ? 'MODULE.bazel' : null,
      hasBuildBazel ? 'BUILD.bazel' : null,
      hasRtSource ? 'src/*.rt' : null,
    ]
      .filter((x): x is string => x !== null)
      .join(', ');
    return {
      kind: 'rattle-bazel',
      defaultTarget,
      reason: `Detected Rattle Bazel project (${evidence}).`,
    };
  }

  if (hasAnttProject || hasAnttSource) {
    const evidence = [
      hasAnttProject ? 'antt-project.json' : null,
      hasAnttSource ? 'src/*.antt' : null,
    ]
      .filter((x): x is string => x !== null)
      .join(', ');
    return {
      kind: 'antt',
      defaultTarget: 'src',
      reason: `Detected standalone AnTT project (${evidence}).`,
    };
  }

  return {
    kind: 'custom',
    defaultTarget: null,
    reason: 'No MODULE.bazel, BUILD.bazel, src/*.rt, or antt-project.json found.',
  };
}

export interface DefaultCommandOptions {
  target?: string | null;
  only?: string;
  runTests?: boolean;
  recheckCore?: boolean;
  unproved?: boolean;
  override?: readonly string[];
}

export function defaultCheckCommand(
  kind: ProjectKind,
  opts: DefaultCommandOptions = {},
): string[] {
  if (opts.override && opts.override.length > 0) {
    return [...opts.override];
  }
  if (kind === 'rattle-bazel') {
    if (opts.unproved) {
      return ['rattle-check', '--unproved', '.'];
    }
    const target = opts.target ?? '//:main';
    const devTarget =
      target === '//...:all'
        ? target
        : opts.runTests
          ? `${target}.tests.dev`
          : `${target}.dev`;
    const cmd = ['bazel', 'run', devTarget];
    if (opts.only && opts.only.trim().length > 0) {
      cmd.push('--', '--only', opts.only.trim());
    }
    return cmd;
  }
  if (kind === 'antt') {
    return ['antt', 'check', '--allow-holes', '--goals', opts.target ?? 'src'];
  }
  return ['antt', 'check', '--allow-holes', 'src'];
}

export function defaultProveCommand(
  kind: ProjectKind,
  opts: DefaultCommandOptions = {},
): string[] {
  if (opts.override && opts.override.length > 0) {
    return [...opts.override];
  }
  if (kind === 'rattle-bazel') {
    const target = opts.target ?? '//...:all';
    return [opts.runTests ? 'bazel' : 'bazel', opts.runTests ? 'test' : 'build', target];
  }
  if (kind === 'antt') {
    const cmd = ['antt', 'check'];
    if (opts.recheckCore) {
      cmd.push('--no-cache');
    }
    cmd.push(opts.target ?? 'src');
    return cmd;
  }
  return ['antt', 'check', 'src'];
}
