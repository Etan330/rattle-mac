export const EXIT_VERIFIED = 0;
export const EXIT_FAILED = 1;
export const EXIT_ENV_ERROR = 2;
export const EXIT_HOLES = 3;

export type ExitCode =
  | typeof EXIT_VERIFIED
  | typeof EXIT_FAILED
  | typeof EXIT_ENV_ERROR
  | typeof EXIT_HOLES;

export interface RattleMacErrorOptions {
  exitCode?: ExitCode;
  code?: string;
  hint?: string;
  cause?: unknown;
}

export class RattleMacError extends Error {
  public readonly exitCode: ExitCode;
  public readonly code: string;
  public readonly hint?: string;

  constructor(message: string, options: RattleMacErrorOptions = {}) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'RattleMacError';
    this.exitCode = options.exitCode ?? EXIT_ENV_ERROR;
    this.code = options.code ?? 'RATTLE_MAC_ERROR';
    this.hint = options.hint;
  }
}

export function isRattleMacError(err: unknown): err is RattleMacError {
  return err instanceof RattleMacError;
}
