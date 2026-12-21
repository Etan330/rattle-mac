function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function stripTrailingSlashes(p: string): string {
  return p.length > 1 ? p.replace(/\/+$/, '') : p;
}

/**
 * Rewrites occurrences of `remoteRoot` inside compiler/proof output back to `localRoot`
 * without altering unrelated paths (such as `/usr/...`, URLs, or other directories).
 *
 * Boundary checks guarantee `/remote/app` does NOT corrupt `/remote/app2/file.rt`.
 */
export function remapRemotePaths(
  text: string,
  remoteRoot: string,
  localRoot: string,
): string {
  const normRemote = stripTrailingSlashes(remoteRoot.trim());
  const normLocal = stripTrailingSlashes(localRoot.trim());
  if (!normRemote || !normLocal || normRemote === normLocal) {
    return text;
  }

  // Match remoteRoot when preceded by start-of-string, whitespace, punctuation, quote, arrow, or `=`,
  // and followed by `/`, `:`, whitespace, quote, closing paren/bracket, comma, or end-of-string.
  // Excludes alphanumeric/`_`/`-` immediately before or after so sibling dirs never collide.
  const pattern = new RegExp(
    `(^|[\\s"'\\(\\[\\{<=:,;])(${escapeRegExp(normRemote)})(?=[/:\\s"'\\)\\]\\}>,;]|$)`,
    'gm',
  );

  return text.replace(pattern, (_match, prefix: string) => `${prefix}${normLocal}`);
}

/**
 * Rewrites line-leading relative source diagnostics emitted by real `antt` / `rattle`
 * (e.g. `src/Lib.antt:9:14: TypeMismatch: ...` or `  --> src/main.rt:4:1`) into absolute Mac paths
 * while leaving module summary lines (`src/Lib.antt: 2 declaration(s)...`) untouched.
 */
export function remapRelativeSourceLocations(text: string, localRoot: string): string {
  const normLocal = stripTrailingSlashes(localRoot.trim());
  if (!normLocal) {
    return text;
  }
  const relLocRe =
    /^(\s*(?:-->\s*)?)((?!\/)(?:[A-Za-z0-9._-]+\/)*[A-Za-z0-9._-]+\.(?:rt|antt|bazel|bzl|rs))(?=:(\d+))/gm;
  return text.replace(relLocRe, (_match, prefix: string, relFile: string) => {
    return `${prefix}${normLocal}/${relFile}`;
  });
}
