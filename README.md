<div align="center">

# RattleMac

**Run Anthropic's Rattle + AnTT proofs from your Mac in 60 seconds.**

*macOS-only developer bridge, dual-engine runner, safe incremental sync, and zero-dependency local MCP server for x86-64 Linux (AVX2).*

[![CI (macOS)](https://github.com/Etan330/rattle-mac/actions/workflows/ci.yml/badge.svg)](https://github.com/Etan330/rattle-mac/actions/workflows/ci.yml)
[![Platform: macOS](https://img.shields.io/badge/platform-macOS%20(arm64%20%7C%20x86__64)-black?logo=apple)](https://github.com/Etan330/rattle-mac)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
[![Dependencies: 0](https://img.shields.io/badge/runtime%20deps-0-brightgreen.svg)](package.json)
[![Node: >=20](https://img.shields.io/badge/node-%3E%3D20-339933?logo=node.js&logoColor=white)](package.json)

[English](README.md) · [简体中文](README.zh-CN.md) · [SPEC](SPEC.md) · [Contributing](CONTRIBUTING.md)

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
| Engine selection | Guess whether your MacBook will OOM | **RAM-aware auto-selection** (Rosetta 2 Docker for 32 GiB+ / Remote SSH or Cloud for 8–16 GiB) |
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
    E1["Local Rosetta 2 Container\n(linux/amd64 AVX2, 32 GiB+ RAM, $0/hr)"]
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
# Run immediately from GitHub (no npm login/wait required):
npx -y github:Etan330/rattle-mac doctor

# Or install globally so `rattle-mac` works everywhere:
npm install -g github:Etan330/rattle-mac
```

*(Note: `npx rattle-mac` will also work once published to the npm registry.)*

> [!IMPORTANT]
> **AnTT vs. Full Rattle Compiler**
> - **AnTT proofs (`.antt`)**: Run via the prebuilt `linux/amd64` container (`ghcr.io/etan330/rattle-mac-antt:latest`) on 32 GiB+ Macs with Rosetta 2, or on any x86-64 Linux host.
> - **Full Rattle Bazel compiler (`.rt` → verified x86-64 ELF)**: Requires a bootstrapped x86-64 Linux (AVX2) host (run `scripts/setup-remote-linux.sh --with-rattle-bootstrap` once, or point `--engine ssh` at an already-bootstrapped machine). Upstream notes full self-host bootstrap takes 4–6 hours on 12 cores / 32 GiB RAM.

Real output from an **Apple Silicon 16 GiB MacBook** (macOS 26.6.2, `arm64`):

```text
RattleMac doctor — macOS 26.6.2 (arm64)
  RAM:        16 GiB | CPUs: 10
  Rosetta 2:  yes
  Tools:      ssh=ok rsync=ok git=ok docker=not installed orb=no
  Project:    custom
  Recommend:  ssh — 16 GiB RAM detected; full Rattle Bazel builds need 16+ GiB inside Linux (32 GiB to bootstrap from source), so remote x86-64 Linux (SSH/cloud) is recommended.
```

### 2. Initialize a Rattle or AnTT project

```bash
mkdir my-proof && cd my-proof

# Option A: Rattle Bazel project + official upstream skills
rattle-mac init --scaffold rattle --host user@your-x86-linux --install-skills

# Option B: Standalone AnTT proof project + official upstream skills
rattle-mac init --scaffold antt --host user@your-x86-linux --install-skills
```

RattleMac automatically detects both upstream workflows:
- **Rattle Bazel** (`MODULE.bazel` / `BUILD.bazel` / `src/*.rt`): `check` runs `bazel run //:target.dev`, `prove` runs `bazel build //:target` (or `bazel test` with `--test`).
- **Standalone AnTT** (`antt-project.json` / `src/*.antt`): `check` runs `antt check --allow-holes src`, `prove` runs `antt check src` (with `--recheck-core` for `--no-cache`).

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
| **`rosetta-docker`** | 32 GiB+ Apple Silicon Macs with OrbStack or Docker Desktop (Rosetta 2 enabled) | **$0/hr** | Syncs audited files into `.rattlemac/staging` and mounts *only* staging — never your raw project dir |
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
      "args": ["-y", "github:Etan330/rattle-mac", "mcp"]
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
| Unit tests (platform, shell escaping, privacy deny-list, `!.env` resistance, symlink escape, path remapper, diagnostics, auto-sleep state machine, project detection, skills installer) | **Verified** | Apple Silicon MacBook (`arm64`) |
| Local macOS integration tests (real `/usr/bin/rsync` openrsync delta sync, isolated fake-SSH E2E for exit codes `0/1/2/3`, stdio MCP JSON-RPC 2.0, CLI acceptance lifecycle) | **Verified** | Apple Silicon MacBook (`arm64`) |
| Online upstream skills fetch (`anthropics/rattle`) | **Verified** | Downloads all 5 files cleanly & preserves existing files on rerun |
| **Real x86-64 Linux (AVX2) Rattle/AnTT compile E2E** | **Not yet executed** | Pending real x86-64 Linux (AVX2) host. Run `RATTLE_MAC_E2E_HOST=user@host bash tests/e2e/remote-smoke.sh` to validate end-to-end. |

---

## Roadmap

- [x] **v0.1** — Dual-engine CLI (`doctor`, `init`, `up`, `check`, `prove`, `status`, `down`), safe `openrsync` sync, path remapper, exit codes `0/1/2/3`, `--json`, upstream `skills/rattle` & `skills/antt` installer, Hetzner cloud adapter + 15m idle watchdog, zero-dependency stdio MCP server, `docker/Dockerfile`, GitHub Actions CI, Homebrew formula template
- [ ] **Real x86-64 Linux (AVX2) E2E run** + recorded 10-second real terminal GIF
- [ ] **Prebuilt GHCR images** (`rattle-mac-antt` & `rattle-mac-rattle-full`) published from CI
- [ ] **Official Homebrew tap & npm publication**

---

## FAQ

**Q: Why macOS-only? Why not Windows?**  
RattleMac focuses exclusively on making the macOS developer experience fast and airtight — no PowerShell, WSL, or `.cmd` layers. Linux x86-64 users already run `anthropics/rattle` directly.

**Q: Why not port Rattle natively to Apple Silicon ARM64?**  
Rattle's verified backend proves machine-byte equivalence against a formal `x86-model/`, ELF binary layout, and Linux syscalls. Rebuilding that model and proof stack for ARM64/Mach-O is a multi-year verification research project.

**Q: Can't I just run OrbStack / Docker Desktop manually?**  
If you have 32 GiB+ RAM, you can — and RattleMac's `rosetta-docker` engine wraps it so you still get privacy-isolated staging mounts, path remapping, official skills, MCP integration, and deterministic `0/1/2/3` exit codes. If you have an 8–16 GiB MacBook, RattleMac seamlessly routes you to remote x86-64 Linux.

---

## License

Licensed under the [Apache License 2.0](LICENSE). See [NOTICE](NOTICE) for upstream attribution to `anthropics/rattle`.
