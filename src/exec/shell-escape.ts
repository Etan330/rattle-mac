import { EXIT_ENV_ERROR, RattleMacError } from '../core/exit-codes.js';

const SSH_TARGET_RE = /^(?:[A-Za-z0-9._-]+@)?(?:\[[0-9A-Fa-f:]+\]|[A-Za-z0-9._-]+)$/;
const DOCKER_REF_RE = /^[A-Za-z0-9][A-Za-z0-9._:/@-]*$/;
const GIT_REF_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;
const REMOTE_PATH_SAFE_UNSAFE_RE = /[\0\r\n]/;

/**
 * POSIX single-quote escaping for remote shell arguments.
 * Rejects NUL bytes so strings can never truncate in C-backed exec/ssh layers.
 */
export function shellQuote(arg: string): string {
  if (arg.includes('\0')) {
    throw new RattleMacError('Refusing to shell-quote an argument containing a NUL byte.', {
      exitCode: EXIT_ENV_ERROR,
      code: 'INVALID_ARGUMENT',
    });
  }
  if (arg.length === 0) {
    return "''";
  }
  return `'${arg.replace(/'/g, "'\\''")}'`;
}

/**
 * Builds a safe single-line POSIX remote command string from an argv array.
 * Optional `cwd` runs inside `cd -- <quoted> && <argv...>`.
 */
export function buildRemoteCommand(argv: readonly string[], cwd?: string): string {
  if (argv.length === 0) {
    throw new RattleMacError('Remote command argv cannot be empty.', {
      exitCode: EXIT_ENV_ERROR,
      code: 'EMPTY_COMMAND',
    });
  }
  const quotedCmd = argv.map((arg) => shellQuote(arg)).join(' ');
  if (cwd !== undefined && cwd.length > 0) {
    if (REMOTE_PATH_SAFE_UNSAFE_RE.test(cwd)) {
      throw new RattleMacError('Remote working directory contains forbidden control characters.', {
        exitCode: EXIT_ENV_ERROR,
        code: 'INVALID_REMOTE_PATH',
      });
    }
    return `cd -- ${shellQuote(cwd)} && ${quotedCmd}`;
  }
  return quotedCmd;
}

/**
 * Validates an SSH destination (`user@host`, `host`, IPv4, `[IPv6]`, or SSH config alias).
 * Rejects leading `-` (option injection), whitespace, and shell metacharacters.
 */
export function validateSshTarget(target: string): string {
  const trimmed = target.trim();
  if (trimmed.length === 0 || trimmed.startsWith('-') || !SSH_TARGET_RE.test(trimmed)) {
    throw new RattleMacError(
      `Invalid SSH host target "${target}". Expected [user@]hostname or SSH config alias.`,
      {
        exitCode: EXIT_ENV_ERROR,
        code: 'INVALID_SSH_TARGET',
        hint: 'Use a plain hostname, IP, user@host, or alias from ~/.ssh/config without spaces or shell characters.',
      },
    );
  }
  return trimmed;
}

/**
 * Validates an SSH port number (1..65535).
 */
export function validateSshPort(port: number): number {
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new RattleMacError(`Invalid SSH port: ${String(port)}. Must be an integer between 1 and 65535.`, {
      exitCode: EXIT_ENV_ERROR,
      code: 'INVALID_SSH_PORT',
    });
  }
  return port;
}

/**
 * Validates a Docker image reference or container name.
 * Rejects leading `-` (option injection), whitespace, and shell metacharacters.
 */
export function validateDockerRef(ref: string): string {
  const trimmed = ref.trim();
  if (trimmed.length === 0 || trimmed.startsWith('-') || !DOCKER_REF_RE.test(trimmed)) {
    throw new RattleMacError(
      `Invalid Docker reference "${ref}". Only alphanumeric characters and . _ : / @ - are allowed.`,
      {
        exitCode: EXIT_ENV_ERROR,
        code: 'INVALID_DOCKER_REF',
      },
    );
  }
  return trimmed;
}

/**
 * Validates a Git ref (commit SHA, branch, or tag).
 * Rejects leading `-`, empty strings, `..`, `//`, `@{`, trailing `.lock`, and unsafe characters.
 */
export function validateGitRef(ref: string): string {
  const trimmed = ref.trim();
  if (
    trimmed.length === 0 ||
    trimmed.startsWith('-') ||
    !GIT_REF_RE.test(trimmed) ||
    trimmed.includes('..') ||
    trimmed.includes('//') ||
    trimmed.includes('@{') ||
    trimmed.endsWith('.lock')
  ) {
    throw new RattleMacError(
      `Invalid Git ref "${ref}". Expected a commit SHA, branch, or tag without traversal or shell characters.`,
      {
        exitCode: EXIT_ENV_ERROR,
        code: 'INVALID_GIT_REF',
      },
    );
  }
  return trimmed;
}

/**
 * Validates a remote Linux workspace path (must be non-empty, no control bytes, no `..` segments).
 */
export function validateRemoteDir(remoteDir: string): string {
  const trimmed = remoteDir.trim();
  if (trimmed.length === 0 || REMOTE_PATH_SAFE_UNSAFE_RE.test(trimmed)) {
    throw new RattleMacError(`Invalid remote directory "${remoteDir}".`, {
      exitCode: EXIT_ENV_ERROR,
      code: 'INVALID_REMOTE_DIR',
    });
  }
  if (!trimmed.startsWith('/')) {
    throw new RattleMacError(
      `Remote directory "${remoteDir}" must be an absolute POSIX path (starting with '/').`,
      {
        exitCode: EXIT_ENV_ERROR,
        code: 'INVALID_REMOTE_DIR',
      },
    );
  }
  const segments = trimmed.split('/');
  if (segments.includes('..')) {
    throw new RattleMacError(`Remote directory "${remoteDir}" cannot contain '..' segments.`, {
      exitCode: EXIT_ENV_ERROR,
      code: 'INVALID_REMOTE_DIR',
    });
  }
  if (trimmed === '/') {
    throw new RattleMacError('Refusing to use "/" as remote sync directory.', {
      exitCode: EXIT_ENV_ERROR,
      code: 'INVALID_REMOTE_DIR',
    });
  }
  return trimmed.replace(/\/+$/, '');
}
