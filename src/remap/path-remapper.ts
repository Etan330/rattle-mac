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
