# Changelog

All notable changes to **RattleMac** are documented in this file.

## [0.2.1] — 2026-12-21

### Added
- **Published live to npm** as [`rattle-mac@0.2.1`](https://www.npmjs.com/package/rattle-mac) (verified via `npx -y rattle-mac@0.2.1 --version` and `npx -y rattle-mac@0.2.1 doctor`) and normalized `package.json` `bin` path (`bin/rattle-mac.js`) for zero-warning publishing.
- **`--image <docker-image>`** CLI flag to select or override the container image used by `rosetta-docker` (defaults to `ghcr.io/rattle-tools/rattle:slim` for Rattle projects and `ghcr.io/etan330/rattle-mac-antt:latest` for standalone AnTT projects).
- **`--unproved`** flag for `rattle-mac check`, invoking `rattle-check --unproved .` for fast syntax & type checking (~0.26s on Apple Silicon via OrbStack Rosetta 2) with explicit `UNPROVED — no proofs checked` reporting.
- Root-safe `--user 0` container launch in `RosettaDockerProvider.up()` for non-root upstream images mounted against `.rattlemac/staging`.
- `path.normalize()` on mapped diagnostic file paths so `/./` segments from `rattle-check --unproved .` resolve cleanly to Mac local paths.

### Verified
- Live E2E on a 16 GiB Apple Silicon MacBook (`arm64`, macOS 26.6.2, OrbStack Rosetta 2) with community prebuilt `ghcr.io/rattle-tools/rattle:slim`:
  - `rattle-mac check --unproved`: exit `0` (`0.26s`)
  - Container privacy check: `src/main.rt` present; `.env` and `test.pem` absent
  - Broken `.rt` type error: exit `1`, remapped cleanly to Mac local `src/main.rt:1:26`
  - Idempotent `rattle-mac down` twice: exit `0`
- Unit + integration tests: **37/37 passed** across 12 suites.
- Honest boundary: `--proved` full Rattle Bazel verification (`ghcr.io/rattle-tools/rattle:full` or bootstrapped remote x86-64 Linux) has not yet been executed end-to-end.

## [0.2.0] — 2026-12-21

### Added
- Enabled `rosetta-docker` on **16 GiB+ Apple Silicon Macs** (previously gated at 32 GiB) with automatic OrbStack/Docker binary discovery outside `PATH`.
- Added explicit `docker pull --platform linux/amd64` and Rosetta 2 entrypoint override (`--entrypoint /bin/sleep`) so the public `ghcr.io/etan330/rattle-mac-antt:latest` image runs cleanly despite Rosetta 2 omitting the `avx2` flag in `/proc/cpuinfo`.
- Updated `diagnostics.ts` and `path-remapper.ts` to parse real upstream `antt` outputs (`declaration(s) admitted`, `1 with holes (1 hole; ...)`, relative `src/Lib.antt:9:14` diagnostics).
- Added `--goals` to default `antt check` runs and removed unused imports from the `antt` scaffold.

### Verified
- Live E2E on a 16 GiB Apple Silicon MacBook (`arm64`, OrbStack Rosetta 2, public `ghcr.io/etan330/rattle-mac-antt:latest`, real `antt 0.0.0`): exit `0` (`0.76s` / `0.61s` `--recheck-core`), exit `1` remapped `TypeMismatch`, exit `3` `?todo` hole detection, `.env`/`test.pem` absent inside container, idempotent `down`.

## [0.1.1] — 2026-12-21

### Fixed
- Added `"prepare": "npm run build"` so GitHub installs (`npx -y github:Etan330/rattle-mac`) compile `dist/` automatically.
- Lowercased GHCR image owner/tag in `.github/workflows/docker.yml` and switched `docker/Dockerfile` to sparse checkout (skipping multi-GB `antt/mathlib`).

## [0.1.0] — 2026-12-21

### Added
- Initial release: macOS-only CLI (`doctor`, `init`, `up`, `check`, `prove`, `status`, `down`, `skills install`, `mcp`), zero runtime dependencies, immutable privacy sync deny-list, root/symlink escape checks, `openrsync` delta sync, path remapping, `0/1/2/3` exit codes, 15m auto-sleep guard, Hetzner Cloud adapter, upstream `skills/rattle` & `skills/antt` installer, zero-dependency stdio MCP server, Dockerfile, CI workflows, and Homebrew formula template.
