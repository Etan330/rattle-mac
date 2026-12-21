# Changelog

All notable changes to **RattleMac** are documented in this file.

## [0.3.0] — 2026-12-21

### Changed (Zero Third-Party Binaries — Source-Built TCB)
- **Removed GHCR image publishing** (deleted `.github/workflows/docker.yml`) and **removed all `docker pull` / third-party prebuilt image defaults** (`ghcr.io/...`, `rattle-tools/...`) from code and active documentation, responding directly to trust-boundary feedback from `lahavi/awesome-rattle`.
- **User-side source builds from pinned official `anthropics/rattle` commit** (`3237c1496bb7566637d2bacf51c67d8c984d4e56`):
  - Updated `docker/Dockerfile` to use commit-SHA-compatible sparse checkout (skipping `antt/mathlib`) and moved Bazelisk out of `base` into `rattle-full` for a minimal `antt` TCB.
  - Added `rattle-mac build-image` (`--target antt|rattle-full`, `--ref <git-ref>`, `--jobs <n>`, `--no-cache`, `--force`) and `validateGitRef()`.
  - `RosettaDockerProvider.up()` builds `rattle-mac-antt:local` locally from official source on first use (never calls `docker pull`), refuses missing `rattle-mac-rattle:local` without silently starting a 4–6h bootstrap (`LOCAL_IMAGE_NOT_BUILT`), and refuses missing custom images (`LOCAL_IMAGE_MISSING`).
  - Gated `rattle-full` local bootstrap behind 32 GiB RAM unless explicitly overridden with `--force` / `allowLowRam: true`.
- Removed `README.zh-CN.md` from `package.json` `"files"` (kept in git; note npm still auto-packs root `README*` files).
- Bumped CLI, MCP server, and package version to `0.3.0`.

### Verified
- Unit + integration tests: **43/43 passed** across 13 suites (including new `tests/unit/rosetta-docker.test.ts` and `validateGitRef` tests).
- Real local source build on a 16 GiB Apple Silicon MacBook (`arm64`, macOS 26.6.2, OrbStack Rosetta 2, default 8 GiB VM RAM):
  - `rattle-mac build-image --target antt`: built `rattle-mac-antt:local` (`1.83GB`) from `https://github.com/anthropics/rattle.git@3237c1496bb7566637d2bacf51c67d8c984d4e56` in `1155.5s` (`19m16s`, Cargo release `15m 23s`).
  - Valid AnTT `prove`: exit `0` (`0.81s`, 2 verified, 0 holes).
  - Container privacy isolation: `src/Lib.antt` present; `.env` and `test.pem` absent.
  - Broken AnTT proof (`double-bad` `TypeMismatch`): exit `1`, remapped cleanly to Mac local `src/Lib.antt:13:16` (`0.85s`).
  - Open AnTT hole (`?todo`): exit `3` (`0.64s`).
  - Idempotent `rattle-mac down` twice: exit `0`.
- Honest boundary: full proved Rattle Bazel bootstrap (`rattle-full` or remote x86-64 Linux) has not yet been executed end-to-end.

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
