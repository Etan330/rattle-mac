<div align="center">

# RattleMac

**Run Anthropic's Rattle + AnTT proofs from your Mac in 60 seconds.**

*macOS-only developer bridge, dual-engine runner, safe incremental sync, and zero-dependency local MCP server for x86-64 Linux (AVX2).*

[![CI (macOS)](https://github.com/Etan330/rattle-mac/actions/workflows/ci.yml/badge.svg)](https://github.com/Etan330/rattle-mac/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/rattle-mac.svg)](https://www.npmjs.com/package/rattle-mac)
[![Platform: macOS](https://img.shields.io/badge/platform-macOS%20(arm64%20%7C%20x86__64)-black?logo=apple)](https://github.com/Etan330/rattle-mac)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
[![Third-Party Binaries: 0](https://img.shields.io/badge/third--party%20binaries-0%20(source--built)-brightgreen.svg)](docker/Dockerfile)
[![Dependencies: 0](https://img.shields.io/badge/runtime%20deps-0-brightgreen.svg)](package.json)
[![Node: >=20](https://img.shields.io/badge/node-%3E%3D20-339933?logo=node.js&logoColor=white)](package.json)

[English](README.md) · [简体中文](README.zh-CN.md) · [Changelog](CHANGELOG.md) · [SPEC](SPEC.md) · [Contributing](CONTRIBUTING.md)

</div>

---

> **Independent Community Tool**: RattleMac is an independent macOS ecosystem tool and is not affiliated with, endorsed by, or sponsored by Anthropic PBC. Upstream [`anthropics/rattle`](https://github.com/anthropics/rattle) (Apache-2.0) is explicitly an unmaintained research preview.

---

## Why RattleMac?

Anthropic's **[Rattle](https://github.com/anthropics/rattle)** compiler requires **x86-64 Linux with AVX2** (and upstream recommends **16 GiB RAM** to run, **32 GiB RAM / 12 cores / 4–6 hours** to bootstrap from source). Native ARM64 porting is a multi-year formal-verification effort because Rattle's proofs bind directly to its formal `x86-model/`, ELF output, and Linux ABI.

**RattleMac** keeps your workflow 100% on macOS while borrowing full, uncompromised x86-64 Linux (AVX2) verification:

| Step | Manual Linux Setup | **RattleMac (macOS-only)** |
| :--- | :---: | :---: |
| First-run setup | Hours of SSH, rsync, Docker, Bazel plumbing | **`rattle-mac init` → `up` → `prove`** |
| Trusted computing base | Blindly trust third-party proof-checker binaries | **Zero third-party binaries** — builds strictly from official `anthropics/rattle` source on *your* machine |
| Engine selection | Guess whether your MacBook will OOM | **RAM-aware auto-selection** (Rosetta 2 local build for 16 GiB+ AnTT / Remote SSH or Cloud for 8 GiB or full Rattle bootstrap) |
| Sync safety | Hand-rolled `rsync` risks leaking `.env` / `*.pem` | **Non-overridable privacy deny-list** + `.gitignore` + symlink escape blocking + `--dry-run` |
| Error navigation | Unclickable `/workspace/.../lib.rt:42:5` | **Remapped to your Mac local path** + structured `--json` diagnostics |
| Cloud bill safety | Easy to forget a running VM overnight | **15-minute idle auto-sleep guard ON by default** + idempotent `rattle-mac down` |
| AI agent workflow | Manually copy skills & parse raw logs | **Installs upstream `skills/rattle` + `skills/antt`** + built-in **stdio MCP server** |

---

## Architecture

```mermaid
flowchart LR
    Mac["Apple Silicon / Intel Mac\n(Edit .rt / .antt + Claude/Codex/MCP)"]
    Guard["Safe Sync Guard\n(.env/*.pem/id_rsa/.ssh blocked,\nno symlink escape, openrsync delta)"]
    E1["Local Rosetta 2 Container\n(Source-built from anthropics/rattle,\nlinux/amd64, 16 GiB+ RAM, $0/hr)"]
    E2["BYO-SSH x86-64 Linux\n(Your existing server/workstation)"]
    E3["On-Demand Cloud VM\n(Hetzner adapter + 15m idle watchdog)"]
    Remap["Path Remapper & Exit Code Parser\n0=Verified · 1=Failed · 2=Env · 3=Holes"]

    Mac --> Guard
    Guard --> E1
    Guard --> E2
    Guard --> E3
    E1 --> Remap
    E2 --> Remap
    E3 --> Remap
    Remap --> Mac
```

---

## 60-Second Quickstart

### 1. Run `doctor` (check your Mac)

```bash
npx rattle-mac doctor

# Or install globally:
npm install -g rattle-mac
```

> [!IMPORTANT]
> **Zero Third-Party Binaries (Source-Built TCB).**
> Because a proof checker is part of what every proof trusts, RattleMac **never publishes, downloads, or auto-pulls third-party AnTT or Rattle binaries**.
> Instead, on a **16 GiB+ Apple Silicon Mac** with [OrbStack](https://orbstack.dev) (`brew install --cask orbstack && open -a OrbStack`):
> - **AnTT proofs (`.antt`)**: `rattle-mac up` (or `rattle-mac build-image --target antt`) compiles `antt` and `antt-core` **locally on your own Mac** directly from the pinned official [`anthropics/rattle`](https://github.com/anthropics/rattle) commit (`3237c1496bb7566637d2bacf51c67d8c984d4e56`), caches the result locally as `rattle-mac-antt:local` (`1.83 GB`), and verifies proofs in **`0.81s`** at **$0/hr**.
> - **Full proved Rattle Bazel builds (`.rt` → verified x86-64 ELF)**: Connect via `--engine ssh` to your own x86-64 Linux host (bootstrap with [`scripts/setup-remote-linux.sh`](scripts/setup-remote-linux.sh) `--with-rattle-bootstrap`), or explicitly run `rattle-mac build-image --target rattle-full` on a 32 GiB+ machine (upstream estimates 4–6h on 12 cores).
> - You can override the pinned commit/branch/tag with `--ref <git-ref>` or `rosettaDocker.rattleRef`.

Real captured run from a **16 GiB Apple Silicon MacBook** (macOS 26.6.2, `arm64`, OrbStack Rosetta 2, **locally source-built `rattle-mac-antt:local` from `anthropics/rattle@3237c1496bb7`**):

```text
$ rattle-mac doctor
RattleMac doctor — macOS 26.6.2 (arm64)
  RAM:        16 GiB | CPUs: 10
  Rosetta 2:  yes
  Tools:      ssh=ok rsync=ok git=ok docker=running orb=yes
  Project:    antt (src)
  Recommend:  rosetta-docker — 16 GiB RAM with OrbStack detected and Rosetta 2 ready; local linux/amd64 AVX2 container mode is recommended ($0/hr; builds AnTT locally from official anthropics/rattle source — zero third-party binaries). Full 4–6h Rattle compiler bootstrap from source still needs a 32 GiB x86-64 Linux host.

$ rattle-mac build-image --target antt
[build] Built rattle-mac-antt:local (target=antt) from https://github.com/anthropics/rattle.git@3237c1496bb7 in 1155.5s

$ rattle-mac up
[up]   Engine: rosetta-docker | State: running | Target: rattle-mac-rattle-mac-v030-e2e-kitajg
[cost] Rate: $0.000/hr | Auto-sleep: 15m idle
[note] Running x86_64 via Rosetta 2 (Rosetta omits the avx2 flag in /proc/cpuinfo; verified x86_64 execution).
[note] Container toolchain: antt 0.0.0 (build src-84206f3683e9863fa6b36ad2603925dcde76001f6a97e32112480b8f396e57ec.bid-3feafd4cfbc1281c2f367205f193aa90949d866d)

$ rattle-mac prove
[sync]   4 changed / 4 tracked → rosetta-docker (3 privacy file(s) skipped)
[remote] Running: antt check src
src/Lib.antt: 2 declaration(s) admitted, 0 rejected, 0 with holes
antt-project.json: library `demo`: 1 module(s), 2 declaration(s) admitted, 0 not, with 1 module(s) of its dependencies (1 elaborated); native code enabled (nat: "native-extensions" in the project file): it answered in the checks of 2 kernel item(s) of this library or of what it reaches
antt-project.json: 1 library checked together: 1 module(s), 2 declaration(s) admitted, 0 not, in 0.74 s
[ok]     Verified | 2 verified | Holes (sorry): 0 | 0.81s
```

### 2. Initialize a Rattle or AnTT project

```bash
mkdir my-proof && cd my-proof

# Option A: Standalone AnTT proof project on THIS Mac ($0/hr, builds locally from official source on first `up`)
rattle-mac init --engine rosetta-docker --scaffold antt --install-skills
rattle-mac build-image --target antt --ref 3237c1496bb7566637d2bacf51c67d8c984d4e56
rattle-mac up && rattle-mac prove

# Option B: Rattle Bazel project on your x86-64 Linux SSH host (built from official source)
rattle-mac init --scaffold rattle --host user@your-x86-linux --install-skills
```

RattleMac automatically detects both upstream workflows:
- **Rattle Bazel** (`MODULE.bazel` / `BUILD.bazel` / `src/*.rt`): `check` runs `bazel run //:target.dev`, `prove` runs `bazel build //:target` (or `bazel test` with `--test`).
- **Standalone AnTT** (`antt-project.json` / `src/*.antt`): `check` runs `antt check --allow-holes --goals src`, `prove` runs `antt check src` (with `--recheck-core` for `--no-cache`).

### 3. Preview sync safety, verify, and tear down

```bash
rattle-mac check --dry-run          # Inspect exactly which files sync & which secrets are blocked
rattle-mac up                       # Verify arch=x86_64, AVX2, RAM & prepare workspace
rattle-mac check                    # Fast incremental check (allows open goals / holes)
rattle-mac prove --json             # Full proof verdict with local-mapped diagnostics
rattle-mac status                   # Engine state, uptime, hourly rate & auto-sleep countdown
rattle-mac down                     # Idempotently disconnect / stop container / delete cloud VM
```

> **Note**: Remote x86-64 Linux setup helper is included at [`scripts/setup-remote-linux.sh`](scripts/setup-remote-linux.sh), and a multi-stage `linux/amd64` container definition is at [`docker/Dockerfile`](docker/Dockerfile).

---

## Dual-Engine Matrix

| Engine | Best For | Cost | How Privacy Boundary Works |
| :--- | :--- | :---: | :--- |
| **`ssh` (BYO-SSH)** | 8–16 GiB MacBooks or teams with an existing x86-64 Linux box | Existing infra | `openrsync` syncs only the audited `--files-from` list |
| **`rosetta-docker`** | **16 GiB+ Apple Silicon Macs** with OrbStack or Docker Desktop (Rosetta 2 enabled); builds `rattle-mac-antt:local` directly from official `anthropics/rattle` source (never auto-pulls third-party images) | **$0/hr** | Syncs audited files into `.rattlemac/staging` and mounts *only* staging — never your raw project dir |
| **`cloud` (Hetzner)** | 8–16 GiB MacBooks needing on-demand x86-64 VMs | Hourly (`~$0.095/hr` ref.) | API token read strictly from env var (`HETZNER_API_TOKEN`); cloud-init installs 15m idle poweroff watchdog |

---

## AI Agent & MCP Integration

### Official Upstream Skills (`anthropics/rattle`)

`rattle-mac skills install` fetches the complete upstream skill bundle (Apache-2.0) into `.claude/skills/` and `.agents/skills/` (or `~/.claude/skills/` & `~/.agents/skills/` with `--global`) without overwriting your existing edits:

- `skills/rattle/SKILL.md`
- `skills/rattle/references/errors.md`
- `skills/rattle/references/large.md`
- `skills/rattle/references/lemmas.md`
- `skills/antt/SKILL.md`

### Built-in Local MCP Server (Zero Dependencies)

Run `rattle-mac mcp` over stdio JSON-RPC 2.0. Example Claude Code / Cursor / MCP client config:

```json
{
  "mcpServers": {
    "rattle-mac": {
      "command": "npx",
      "args": ["-y", "rattle-mac", "mcp"]
    }
  }
}
```

Exposed tools:
- `rattle_doctor` — Hardware probe & engine recommendation
- `rattle_status` — Engine state, uptime, cost & auto-sleep countdown
- `rattle_sync_preview` — Dry-run safe sync list & blocked secrets/symlinks
- `rattle_check` — Fast incremental check with local-mapped diagnostics
- `rattle_prove` — Full proof check with deterministic exit codes (`0/1/2/3`)

---

## Security & Cost Guarantees

1. **Non-overridable privacy deny-list**: `.env`, `.env.*`, `*.env`, `*.pem`, `*.key`, `*.p12`, `*.pfx`, `id_rsa*`, `id_ed25519*`, `id_ecdsa*`, `id_dsa*`, `.ssh/`, `.aws/`, `.gnupg/`, `.kube/`, `.netrc`, `.npmrc`, `.DS_Store`, `node_modules/`, `target/`, `bazel-*`, `.git/`, and `.rattlemac/` are **always blocked** — even if `.gitignore` contains `!.env`.
2. **Root boundary & symlink guard**: Rejects `..` path traversal and any symlink whose resolved target escapes the project root.
3. **Zero shell injection**: All local subprocesses use `spawn(bin, args, { shell: false })`. Remote SSH commands use strict POSIX single-quote escaping (`shellQuote`) and reject invalid hosts/ports/control bytes.
4. **Auto-sleep default ON (`15m`)**: Setting `autoSleepMinutes` to `0` or `> 60` is refused unless you explicitly pass `--confirm-disable-auto-sleep` (or `costGuard.confirmAutoSleepOverride: true`).
5. **No inline secrets**: `.rattlemac.json` validation rejects embedded API keys, GitHub tokens, AWS keys, and PEM/OpenSSH private key blocks.

### Exit Codes

| Code | Status | Meaning |
| :---: | :--- | :--- |
| `0` | `verified` | All checks/proofs passed with 0 holes |
| `1` | `failed` | Source or proof verification failed |
| `2` | `env_error` | Environment, SSH, Docker, config, or safety boundary error |
| `3` | `holes` | Incomplete proof (`sorry`, `admit`, `open goal`, `unsolved ?`, `DependsOnUnadmitted`) |

---

## Verification Status (Honest Reporting)

| Layer | Status | Environment |
| :--- | :--- | :--- |
| TypeScript typecheck & build | **Verified** | Apple Silicon MacBook (`arm64`, 16 GiB, macOS 26.6.2, Node v26.0.0) |
| Unit & integration tests (43/43: platform, shell escaping, git-ref validation, privacy deny-list, `!.env` resistance, symlink escape, path remapper, real AnTT & `rattle-check` output parsing, auto-sleep state machine, source-build-only RosettaDocker policy, real `/usr/bin/rsync` openrsync delta sync, isolated fake-SSH E2E, stdio MCP JSON-RPC 2.0, CLI acceptance lifecycle) | **Verified** | Apple Silicon MacBook (`arm64`) + GitHub Actions `macos-latest` |
| Live npm distribution ([`rattle-mac`](https://www.npmjs.com/package/rattle-mac)) | **Verified (0.2.1 live; 0.3.0 ready)** | `rattle-mac@0.2.1` published & tested via `npx -y rattle-mac@0.2.1 doctor`; `0.3.0` drops `README.zh-CN.md` from `package.json` `files` (npm still auto-packs root `README*` files) |
| Online upstream skills fetch (`anthropics/rattle`) | **Verified** | Downloads all 5 files cleanly & preserves existing files on rerun |
| **Local source build from official `anthropics/rattle` (`rattle-mac-antt:local`)** | **Verified** | 16 GiB Apple Silicon MacBook (OrbStack Rosetta 2, default 8 GiB VM RAM): built `antt` + `antt-core` from pinned commit `3237c1496bb7566637d2bacf51c67d8c984d4e56` in `1155.5s` (`19m16s`, Cargo release `15m 23s`), final image `1.83GB`, zero third-party binaries |
| **Real `linux/amd64` (OrbStack Rosetta 2) AnTT E2E on Mac (source-built `rattle-mac-antt:local`)** | **Verified** | 16 GiB Apple Silicon MacBook: exit `0` verified (`0.81s`), exit `1` Mac-remapped `TypeMismatch` (`src/Lib.antt:13:16`, `0.85s`), exit `3` `?todo` hole detection (`0.64s`), `.env`/`test.pem` absent inside container, idempotent `down` twice |
| **Full proved Rattle Bazel (`.rt` → verified x86-64 ELF, `--proved`)** | **Not yet executed** | Bootstrap locally with `rattle-mac build-image --target rattle-full` (32+ GiB RAM, 4–6h upstream estimate) or on a remote x86-64 Linux host (`scripts/setup-remote-linux.sh --with-rattle-bootstrap` + `RATTLE_MAC_E2E_HOST=user@host bash tests/e2e/remote-smoke.sh`). |

---

## Roadmap

- [x] **v0.1** — Dual-engine CLI (`doctor`, `init`, `up`, `check`, `prove`, `status`, `down`), safe `openrsync` sync, path remapper, exit codes `0/1/2/3`, `--json`, upstream `skills/rattle` & `skills/antt` installer, Hetzner cloud adapter + 15m idle watchdog, zero-dependency stdio MCP server, `docker/Dockerfile`, GitHub Actions CI, Homebrew formula template
- [x] **v0.2 / v0.2.1** — 16 GiB+ Apple Silicon OrbStack Rosetta 2 auto-discovery, live AnTT & `--unproved` Rattle E2E, npm publish (`npx rattle-mac`), `--image` & `--unproved` flags
- [x] **v0.3.0** — **Zero third-party binaries (source-built TCB)**: removed GHCR publishing & `docker pull`, added `rattle-mac build-image` pinned to official `anthropics/rattle` commit `3237c1496bb7566637d2bacf51c67d8c984d4e56`, and live-verified local build (`19m16s`) + full AnTT E2E (`exit 0/1/3` + privacy isolation)
- [ ] **Real `--proved` Rattle Bazel E2E** (via `rattle-mac build-image --target rattle-full` on 32+ GiB RAM or remote x86-64 Linux) + recorded 10-second real terminal GIF
- [ ] **Official Homebrew tap**

---

## FAQ

**Q: Why macOS-only? Why not Windows?**  
RattleMac focuses exclusively on making the macOS developer experience fast and airtight — no PowerShell, WSL, or `.cmd` layers. Linux x86-64 users already run `anthropics/rattle` directly.

**Q: Why not port Rattle natively to Apple Silicon ARM64?**  
Rattle's verified backend proves machine-byte equivalence against a formal `x86-model/`, ELF binary layout, and Linux syscalls. Rebuilding that model and proof stack for ARM64/Mach-O is a multi-year verification research project.

**Q: Why build AnTT locally instead of downloading a prebuilt Docker image?**  
Because the proof checker itself is part of what a proof trusts. Shipping a third-party prebuilt `antt` or `rattle` binary forces you to trust that publisher. RattleMac builds `antt` directly on your own machine from a pinned official [`anthropics/rattle`](https://github.com/anthropics/rattle) commit (`docker/Dockerfile`), caches the resulting local image (`rattle-mac-antt:local`), and never auto-pulls third-party proof-checker binaries.

**Q: Can't I just run OrbStack / Docker Desktop manually?**  
You can — and RattleMac's `rosetta-docker` engine wraps it so 16 GiB+ Apple Silicon MacBooks build `rattle-mac-antt:local` cleanly from official source on first run, handle Rosetta 2's omitted `/proc/cpuinfo` `avx2` flag, keep `.env`/`*.pem` strictly outside the container via staging mounts, remap diagnostics to clickable Mac paths, install official skills, expose MCP tools, and return deterministic `0/1/2/3` exit codes.

---

## License

Licensed under the [Apache License 2.0](LICENSE). See [NOTICE](NOTICE) for upstream attribution to `anthropics/rattle`.
