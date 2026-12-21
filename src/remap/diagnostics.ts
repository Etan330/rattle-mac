import {
  EXIT_ENV_ERROR,
  EXIT_FAILED,
  EXIT_HOLES,
  EXIT_VERIFIED,
  type ExitCode,
} from '../core/exit-codes.js';
import type { ProjectKind } from '../core/project.js';
import { remapRemotePaths } from './path-remapper.js';

export type VerificationStatus = 'verified' | 'failed' | 'env_error' | 'holes';

export type DiagnosticSeverity = 'error' | 'warning' | 'goal' | 'info';

export interface Diagnostic {
  file: string;
  line: number;
  column: number | null;
  severity: DiagnosticSeverity;
  message: string;
}

export interface VerificationResult {
  status: VerificationStatus;
  exitCode: ExitCode;
  command: string[];
  projectKind: ProjectKind;
  theoremsProved: number;
  holes: number;
  durationMs: number;
  diagnostics: Diagnostic[];
  stdout: string;
  stderr: string;
}

const HOLE_PATTERNS: readonly RegExp[] = [
  /^\s*goal\s+\S+/gm,
  /\bopen\s+goal\b/gi,
  /\bunsolved\s+\?\w*/gi,
  /\bDependsOnUnadmitted\b/g,
  /\bproved\s*=\s*False\b/g,
  /\b(?:sorry|admit)\b/gi,
  /\bhole(?:s)?\s+(?:remaining|left|found)\b/gi,
];

// Matches e.g. `/path/to/file.rt:42:12: error: ...` or `src/Lib.antt:12:7: ...`
const FILE_DIAG_RE =
  /^\s*(?:error|warning|info)?\s*(?:\[[^\]]+\])?:?\s*([^\s:"']+\.(?:rt|antt|bazel|bzl|rs)):(\d+)(?::(\d+))?(?::\s*(.*))?$/i;

// Matches Rust/Rattle arrow line `  --> /path/to/file.rt:42:12`
const ARROW_LOC_RE = /^\s*-->\s*([^\s:]+\.(?:rt|antt|bazel|bzl|rs)):(\d+)(?::(\d+))?/;

const ENV_FAILURE_RE =
  /(?:command not found|bazel: not found|antt: not found|Permission denied \(publickey\)|Could not resolve hostname|Connection refused|Connection timed out|No route to host|avx2.*missing|Cannot connect to the Docker daemon)/i;

function classifySeverity(line: string, prevLine: string): DiagnosticSeverity {
  const combined = `${prevLine} ${line}`.toLowerCase();
  if (combined.includes('goal') || combined.includes('unsolved ?') || combined.includes('sorry') || combined.includes('admit')) {
    return 'goal';
  }
  if (combined.includes('warning')) {
    return 'warning';
  }
  if (combined.includes('error') || combined.includes('refused') || combined.includes('mismatch')) {
    return 'error';
  }
  return 'info';
}

export function extractDiagnostics(text: string): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  const seen = new Set<string>();
  const lines = text.split('\n');

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    const prevLine = i > 0 ? lines[i - 1]! : '';

    const arrow = line.match(ARROW_LOC_RE);
    if (arrow && arrow[1] && arrow[2]) {
      const file = arrow[1];
      const lineNum = Number(arrow[2]);
      const col = arrow[3] ? Number(arrow[3]) : null;
      const msg = prevLine.trim() || line.trim();
      const key = `${file}:${lineNum}:${col ?? ''}:${msg}`;
      if (!seen.has(key)) {
        seen.add(key);
        diagnostics.push({
          file,
          line: lineNum,
          column: col,
          severity: classifySeverity(line, prevLine),
          message: msg,
        });
      }
      continue;
    }

    const match = line.match(FILE_DIAG_RE);
    if (match && match[1] && match[2]) {
      const file = match[1];
      const lineNum = Number(match[2]);
      const col = match[3] ? Number(match[3]) : null;
      const trailingMsg = match[4]?.trim() ?? '';
      const message = trailingMsg || (lines[i + 1]?.trim() ?? line.trim());
      const key = `${file}:${lineNum}:${col ?? ''}:${message}`;
      if (!seen.has(key)) {
        seen.add(key);
        diagnostics.push({
          file,
          line: lineNum,
          column: col,
          severity: classifySeverity(line, prevLine),
          message,
        });
      }
    }
  }

  return diagnostics;
}

export function countHoles(text: string): number {
  let count = 0;
  // Deduplicate obvious double-reporting: check explicit numeric summaries first.
  const explicit = text.match(/holes?\s*(?:\(sorry\))?\s*[:=]\s*(\d+)/i);
  if (explicit?.[1]) {
    count = Math.max(count, Number(explicit[1]));
  }

  const lines = text.split('\n');
  for (const line of lines) {
    // Ignore benign summary lines stating zero holes, e.g. `Holes (sorry): 0` or `0 holes`.
    if (/holes?\s*(?:\(sorry\))?\s*[:=]\s*0\b/i.test(line) || /\b0\s+holes?\b/i.test(line)) {
      continue;
    }
    if (/\bno\s+holes?\b/i.test(line) || /\bno\s+hole\s+and\s+no\s+error\b/i.test(line)) {
      continue;
    }
    // Ignore flag echo `--allow-holes` in logs.
    if (/--allow-holes\b/.test(line) && !/\bopen\s+goal\b/i.test(line)) {
      continue;
    }
    if (HOLE_PATTERNS.some((re) => {
      re.lastIndex = 0;
      return re.test(line);
    })) {
      count += 1;
    }
  }

  return count;
}

export function extractTheoremsProved(text: string): number {
  const verifiedRatio = text.match(/Verified\s+(\d+)\s*\/\s*\d+\s+theorems?/i);
  if (verifiedRatio?.[1]) {
    return Number(verifiedRatio[1]);
  }
  const checkedMatch = text.match(/(\d+)\s+(?:theorems?|proofs?)\s+(?:verified|checked|proved)/i);
  if (checkedMatch?.[1]) {
    return Number(checkedMatch[1]);
  }
  const bazelPassed = text.match(/(\d+)\s+test(?:s)?\s+passed/i);
  if (bazelPassed?.[1]) {
    return Number(bazelPassed[1]);
  }
  return 0;
}

export function parseVerificationOutput(input: {
  stdout: string;
  stderr: string;
  rawExitCode: number;
  remoteRoot: string;
  localRoot: string;
  command: string[];
  projectKind: ProjectKind;
  durationMs: number;
  transportError?: boolean;
}): VerificationResult {
  const stdout = remapRemotePaths(input.stdout, input.remoteRoot, input.localRoot);
  const stderr = remapRemotePaths(input.stderr, input.remoteRoot, input.localRoot);
  const combined = [stdout, stderr].filter(Boolean).join('\n');

  const diagnostics = extractDiagnostics(combined);
  const holes = countHoles(combined);
  const theoremsProved = extractTheoremsProved(combined);

  let status: VerificationStatus;
  let exitCode: ExitCode;

  if (
    input.transportError ||
    input.rawExitCode === 127 ||
    input.rawExitCode === 255 ||
    (input.rawExitCode !== 0 && ENV_FAILURE_RE.test(combined))
  ) {
    status = 'env_error';
    exitCode = EXIT_ENV_ERROR;
  } else if (holes > 0) {
    status = 'holes';
    exitCode = EXIT_HOLES;
  } else if (input.rawExitCode === 0) {
    status = 'verified';
    exitCode = EXIT_VERIFIED;
  } else {
    status = 'failed';
    exitCode = EXIT_FAILED;
  }

  return {
    status,
    exitCode,
    command: input.command,
    projectKind: input.projectKind,
    theoremsProved,
    holes,
    durationMs: input.durationMs,
    diagnostics,
    stdout,
    stderr,
  };
}
