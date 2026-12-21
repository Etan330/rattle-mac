export interface IgnoreRule {
  raw: string;
  baseRelDir: string;
  negated: boolean;
  dirOnly: boolean;
  anchored: boolean;
  pattern: string;
  regex: RegExp;
}

/**
 * Immutable default privacy & hygiene ignore list (SPEC Guarantee 4).
 * Cannot be disabled or overridden by `.gitignore` negation (`!.env`).
 */
export const DEFAULT_PRIVACY_IGNORES: readonly string[] = Object.freeze([
  '.env',
  '.env.*',
  '*.env',
  '*.pem',
  '*.key',
  '*.p12',
  '*.pfx',
  'id_rsa',
  'id_rsa*',
  'id_ed25519',
  'id_ed25519*',
  'id_ecdsa*',
  'id_dsa*',
  '.ssh/',
  '.aws/',
  '.gnupg/',
  '.kube/',
  '.netrc',
  '.npmrc',
  '.DS_Store',
  'node_modules/',
  'target/',
  'bazel-*',
  '.git/',
  '.rattlemac/',
]);

function escapeRegexChar(ch: string): string {
  return ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function globToRegexSource(pattern: string): string {
  let out = '';
  let i = 0;
  while (i < pattern.length) {
    const ch = pattern[i]!;
    if (ch === '*') {
      if (pattern[i + 1] === '*') {
        if (pattern[i + 2] === '/') {
          out += '(?:.*/)?';
          i += 3;
        } else {
          out += '.*';
          i += 2;
        }
      } else {
        out += '[^/]*';
        i += 1;
      }
    } else if (ch === '?') {
      out += '[^/]';
      i += 1;
    } else if (ch === '[') {
      const end = pattern.indexOf(']', i + 1);
      if (end > i + 1) {
        let content = pattern.slice(i + 1, end);
        if (content.startsWith('!')) {
          content = `^${content.slice(1)}`;
        }
        out += `[${content}]`;
        i = end + 1;
      } else {
        out += '\\[';
        i += 1;
      }
    } else {
      out += escapeRegexChar(ch);
      i += 1;
    }
  }
  return out;
}

function compileRule(rawLine: string, baseRelDir = '', allowNegation = true): IgnoreRule | null {
  let line = rawLine.replace(/\r$/, '');
  if (line.trim().length === 0 || line.trimStart().startsWith('#')) {
    return null;
  }

  let negated = false;
  if (allowNegation && line.startsWith('!')) {
    negated = true;
    line = line.slice(1);
  } else if (line.startsWith('\\#') || line.startsWith('\\!')) {
    line = line.slice(1);
  }

  line = line.trim();
  if (line.length === 0) {
    return null;
  }

  const dirOnly = line.endsWith('/');
  if (dirOnly) {
    line = line.slice(0, -1);
  }

  const anchored = line.startsWith('/') || line.includes('/');
  if (line.startsWith('/')) {
    line = line.slice(1);
  }
  if (line.length === 0) {
    return null;
  }

  const body = globToRegexSource(line);
  const prefix = baseRelDir ? `${escapeRegexChar(baseRelDir).replace(/\\\//g, '/')}/` : '';
  const source = anchored
    ? `^${prefix}${body}(?:/.*)?$`
    : `^${prefix}(?:.*/)?${body}(?:/.*)?$`;

  return {
    raw: rawLine,
    baseRelDir,
    negated,
    dirOnly,
    anchored,
    pattern: line,
    regex: new RegExp(source),
  };
}

const COMPILED_PRIVACY_RULES: readonly IgnoreRule[] = Object.freeze(
  DEFAULT_PRIVACY_IGNORES.map((entry) => compileRule(entry, '', false)).filter(
    (rule): rule is IgnoreRule => rule !== null,
  ),
);

export function parseGitignoreRules(content: string, baseRelDir = ''): IgnoreRule[] {
  const normalizedBase = baseRelDir.replace(/^\/+|\/+$/g, '');
  const rules: IgnoreRule[] = [];
  for (const line of content.split('\n')) {
    const compiled = compileRule(line, normalizedBase, true);
    if (compiled) {
      rules.push(compiled);
    }
  }
  return rules;
}

export function compileExtraIgnoreRules(entries: readonly string[]): IgnoreRule[] {
  const rules: IgnoreRule[] = [];
  for (const entry of entries) {
    const compiled = compileRule(entry, '', false);
    if (compiled) {
      rules.push(compiled);
    }
  }
  return rules;
}

export interface PathPolicyDecision {
  allowed: boolean;
  reason: 'allowed' | 'privacy' | 'gitignore' | 'extra_ignore';
  matchedRule: string | null;
}

function ruleMatches(rule: IgnoreRule, relPath: string, isDir: boolean): boolean {
  if (rule.dirOnly && !isDir) {
    // Also match descendants inside a directory rule, e.g. `.ssh/config` matches `.ssh/`.
    const parentRegex = new RegExp(rule.regex.source.replace(/\(\?:\/\.\*\)\?\$$/, '/'));
    return parentRegex.test(relPath);
  }
  return rule.regex.test(relPath);
}

/**
 * Evaluates whether a relative POSIX path may be synced.
 * Privacy rules run FIRST and cannot be negated by `.gitignore` (`!.env`).
 */
export function evaluatePathPolicy(
  relPath: string,
  isDir: boolean,
  gitignoreRules: readonly IgnoreRule[],
  extraIgnoreRules: readonly IgnoreRule[] = [],
): PathPolicyDecision {
  const normalized = relPath.replace(/^\/+|\/+$/g, '');
  if (normalized.length === 0) {
    return { allowed: true, reason: 'allowed', matchedRule: null };
  }

  for (const rule of COMPILED_PRIVACY_RULES) {
    if (ruleMatches(rule, normalized, isDir)) {
      return { allowed: false, reason: 'privacy', matchedRule: rule.raw };
    }
  }

  let ignoredByGit = false;
  let gitRule: string | null = null;
  for (const rule of gitignoreRules) {
    if (ruleMatches(rule, normalized, isDir)) {
      if (rule.negated) {
        ignoredByGit = false;
        gitRule = null;
      } else {
        ignoredByGit = true;
        gitRule = rule.raw;
      }
    }
  }
  if (ignoredByGit) {
    return { allowed: false, reason: 'gitignore', matchedRule: gitRule };
  }

  for (const rule of extraIgnoreRules) {
    if (ruleMatches(rule, normalized, isDir)) {
      return { allowed: false, reason: 'extra_ignore', matchedRule: rule.raw };
    }
  }

  return { allowed: true, reason: 'allowed', matchedRule: null };
}
