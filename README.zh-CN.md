<div align="center">

# RattleMac

**在 macOS 上 60 秒跑起 Anthropic Rattle + AnTT 形式化证明。**

*专为 macOS 打造的极简桥接工具：双引擎智能切换、不可绕过的隐私安全同步、报错本地路径重映射、15 分钟闲置自动停机与零依赖本地 MCP Server。*

[![CI (macOS)](https://github.com/Etan330/rattle-mac/actions/workflows/ci.yml/badge.svg)](https://github.com/Etan330/rattle-mac/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/rattle-mac.svg)](https://www.npmjs.com/package/rattle-mac)
[![Platform: macOS](https://img.shields.io/badge/platform-macOS%20(arm64%20%7C%20x86__64)-black?logo=apple)](https://github.com/Etan330/rattle-mac)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
[![Third-Party Binaries: 0](https://img.shields.io/badge/third--party%20binaries-0%20(source--built)-brightgreen.svg)](docker/Dockerfile)
[![Dependencies: 0](https://img.shields.io/badge/runtime%20deps-0-brightgreen.svg)](package.json)
[![Node: >=20](https://img.shields.io/badge/node-%3E%3D20-339933?logo=node.js&logoColor=white)](package.json)

[English](README.md) · [简体中文](README.zh-CN.md) · [更新日志](CHANGELOG.md) · [产品规格 SPEC](SPEC.md) · [贡献指南](CONTRIBUTING.md)

</div>

---

> **独立社区工具声明**：RattleMac 是独立的 macOS 生态辅助工具，与 Anthropic PBC 无隶属或背书关系。上游 [`anthropics/rattle`](https://github.com/anthropics/rattle)（Apache-2.0）官方明确标注为不维护的研究预览版。

---

## 为什么需要 RattleMac？

Anthropic 开源的 **[Rattle](https://github.com/anthropics/rattle)** 编译器目前仅支持 **x86-64 Linux + AVX2**（运行建议 16 GiB 内存，完整源码自举按官方说明需要 **12 核 + 32 GiB 内存运行 4～6 小时**）。由于证明直接绑定了 `x86-model/`、ELF 和 Linux ABI，短期内难以原生移植到 Apple Silicon ARM64。

**RattleMac** 让你完全留在 Mac 本地开发，把重算力与 AVX2 验证安全卸载到 x86-64 Linux：

| 环节 | 手动折腾 Linux 环境 | **RattleMac（仅支持 macOS）** |
| :--- | :---: | :---: |
| 上手流程 | 手敲 `ssh`/`rsync`/`docker`/Bazel | **`rattle-mac init` → `up` → `prove`** |
| 信任底座（TCB） | 盲信第三方预编译证明器二进制 | **零第三方二进制** — 直接在你本机从官方 `anthropics/rattle` 源码编译 |
| 引擎选择 | 靠猜 MacBook 会不会 OOM | **按内存智能推荐**（16 GiB+ 本地 Rosetta 2 源码构建 AnTT / 8 GiB 或完整自举切换远端 SSH 或云机） |
| 隐私安全 | 手动 `rsync` 极易误传 `.env` / `*.pem` | **不可关闭隐私黑名单**（忽略 `.gitignore` 的 `!.env`）+ 软链接越界拦截 + `--dry-run` |
| 报错跳转 | 满屏服务器远端路径 | **自动重映射为 Mac 本地文件路径** + 结构化 `--json` |
| 防烧钱熔断 | 忘关云机扣一晚上钱 | **默认 15 分钟闲置自动停机** + 幂等 `rattle-mac down` |
| AI Agent 协作 | 手动复制文档、解析报错日志 | **一键拉取官方 `skills/rattle` 与 `skills/antt`** + 内置 **stdio MCP Server** |

---

## 快速上手

### 1. 本机环境体检

```bash
npx rattle-mac doctor

# 或全局安装：
npm install -g rattle-mac
```

> [!IMPORTANT]
> **零第三方二进制（用户端源码自建，可信底座透明）。**
> 证明检查器本身属于形式化证明的信任底座，因此 RattleMac **不发布、不下载、不自动拉取任何第三方预编译的 AnTT 或 Rattle 镜像**。
> 在安装轻量容器引擎 [OrbStack](https://orbstack.dev)（`brew install --cask orbstack && open -a OrbStack`）的 **16 GiB+ Apple Silicon Mac** 上：
> - **AnTT 证明（`.antt`）**：首次运行 `rattle-mac up`（或 `rattle-mac build-image --target antt`）会在**你自己的 Mac 上**直接从锁定的官方 [`anthropics/rattle`](https://github.com/anthropics/rattle) 提交（`3237c1496bb7566637d2bacf51c67d8c984d4e56`）编译 `antt` 与 `antt-core`，缓存为本地镜像 `rattle-mac-antt:local`（`1.83 GB`），后续验证仅需 **`0.81s`**、成本 **$0/hr**。
> - **完整带证明 Rattle Bazel 编译（`.rt` → 已验证 x86-64 ELF）**：通过 `--engine ssh` 连接自有 x86-64 Linux 主机（使用 [`scripts/setup-remote-linux.sh`](scripts/setup-remote-linux.sh) `--with-rattle-bootstrap` 从源码构建），或在 32 GiB+ 机器上显式运行 `rattle-mac build-image --target rattle-full`（官方估算 12 核约 4～6 小时）。
> - 支持通过 `--ref <git-ref>` 或 `rosettaDocker.rattleRef` 覆盖锁定的官方提交/分支/标签。

### 2. 初始化项目与官方 Skills

```bash
mkdir my-proof && cd my-proof

# 独立 AnTT 证明项目：本机 OrbStack 从官方源码自建、零云费直跑
rattle-mac init --engine rosetta-docker --scaffold antt --install-skills
rattle-mac build-image --target antt --ref 3237c1496bb7566637d2bacf51c67d8c984d4e56
rattle-mac up && rattle-mac prove

# 或 Rattle Bazel 项目：连接自有 x86-64 Linux SSH 主机（从官方源码构建）
rattle-mac init --scaffold rattle --host user@your-x86-linux --install-skills
```

### 3. 16 GiB Apple Silicon MacBook 实测输出（本机源码构建 `rattle-mac-antt:local`）

```text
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

### 4. 安全预览、检查、证明与关机

```bash
rattle-mac check --dry-run          # 预览会上传哪些文件、拦截了哪些隐私文件
rattle-mac up                       # 校验 x86_64 / AVX2 / 内存 并准备工作区
rattle-mac check                    # 增量同步 + 快速检查（允许存在未闭合 goal）
rattle-mac prove --json             # 完整证明（退出码 0/1/2/3 + 本地映射诊断）
rattle-mac status                   # 查看引擎状态、运行时长、费用估算与自动停机倒计时
rattle-mac down                     # 幂等断开 SSH / 停止容器 / 销毁云机
```

> 远端 Linux 初始化脚本见 [`scripts/setup-remote-linux.sh`](scripts/setup-remote-linux.sh)，`linux/amd64` 多阶段容器定义见 [`docker/Dockerfile`](docker/Dockerfile)。

---

## 三引擎模式

| 引擎 | 适用场景 | 成本 | 安全隔离 |
| :--- | :--- | :---: | :--- |
| **`ssh`（自有主机）** | 8–16 GiB 轻薄本或已有 x86-64 Linux 服务器 | 已有资源 | `openrsync` 仅传审计后的 `--files-from` 清单 |
| **`rosetta-docker`** | **16 GiB+ Apple Silicon Mac**（OrbStack / Docker Desktop 开 Rosetta 2），直接从官方 `anthropics/rattle` 源码构建 `rattle-mac-antt:local`（绝不自动拉取第三方镜像） | **$0/hr** | 仅把审计后文件同步到 `.rattlemac/staging` 再挂载进容器，绝不直挂原始目录 |
| **`cloud`（Hetzner）** | 8–16 GiB MacBook 按需拉起 x86-64 云机 | 按小时计费 | Token 仅从环境变量读取（`HETZNER_API_TOKEN`），cloud-init 自动部署 15m 闲置关机 watchdog |

---

## 内置零依赖 MCP Server

在 Claude Code / Cursor / Codex 中配置：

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

提供工具：`rattle_doctor`、`rattle_status`、`rattle_sync_preview`、`rattle_check`、`rattle_prove`。

---

## 退出码规范

| 退出码 | 状态 | 含义 |
| :---: | :--- | :--- |
| `0` | `verified` | 证明全部通过且 0 个漏洞 |
| `1` | `failed` | 源码或证明检查失败 |
| `2` | `env_error` | 环境、连接、配置或安全边界错误 |
| `3` | `holes` | 存在未闭合漏洞（`sorry`、`admit`、`open goal`、`unsolved ?` 等） |

---

## 验证状态（如实说明）

| 层级 | 状态 | 运行环境 |
| :--- | :--- | :--- |
| TypeScript 类型检查与构建 | **已通过** | Apple Silicon MacBook（`arm64`，16 GiB，macOS 26.6.2，Node v26.0.0） |
| 单元测试 + 集成测试（43/43：含平台检查、命令转义、Git ref 校验、隐私黑名单、防 `!.env` 绕过、软链接逃逸拦截、路径重映射、真实 AnTT 与 `rattle-check` 输出解析、自动停机状态机、禁止第三方镜像拉取策略、真实 `openrsync` 增量同步、隔离假 SSH 全退出码 `0/1/2/3`、stdio MCP JSON-RPC 2.0、CLI 完整验收流程） | **已通过** | Apple Silicon MacBook（`arm64`）+ GitHub Actions `macos-latest` |
| npm 官方源分发（[`rattle-mac`](https://www.npmjs.com/package/rattle-mac)） | **0.2.1 已上线；0.3.0 就绪** | `rattle-mac@0.2.1` 已发布并通过 `npx -y rattle-mac@0.2.1 doctor`；`0.3.0` 已从 `package.json` `files` 中移出 `README.zh-CN.md`（注：npm 仍会自动打包根目录下的 `README*`） |
| 上游 `anthropics/rattle` Skills 在线拉取冒烟测试 | **已通过** | 完整拉取 5 个官方文件，二次运行不覆盖已有内容 |
| **Mac 本机从官方源码构建 `rattle-mac-antt:local`** | **已通过** | 16 GiB Apple Silicon MacBook（OrbStack Rosetta 2，默认 8 GiB 虚拟机内存）：从锁定提交 `3237c1496bb7566637d2bacf51c67d8c984d4e56` 编译 `antt` + `antt-core`，总耗时 `1155.5s`（`19m16s`，Cargo release `15m 23s`），镜像体积 `1.83GB`，零第三方二进制 |
| **Mac 本机真实 `linux/amd64`（OrbStack Rosetta 2）AnTT E2E 验证（源码自建镜像）** | **已通过** | 16 GiB Apple Silicon MacBook：合法证明 `exit 0`（`0.81s`）、错误证明 `exit 1`（`TypeMismatch` 精确映射 Mac 本地 `src/Lib.antt:13:16`，`0.85s`）、`?todo` 漏洞 `exit 3`（`0.64s`）、容器内实测 `.env`/`test.pem` 不存在、幂等 `down` 两次均 `exit 0` |
| **完整带证明 Rattle Bazel（`.rt` → x86-64 ELF，`--proved`）E2E** | **尚未实测** | 可在 32 GiB+ 机器运行 `rattle-mac build-image --target rattle-full`（官方估算 4～6 小时）或通过自有 x86-64 Linux 主机（`scripts/setup-remote-linux.sh --with-rattle-bootstrap` + `RATTLE_MAC_E2E_HOST=user@host bash tests/e2e/remote-smoke.sh`）验证 |

---

## 开源协议

基于 [Apache License 2.0](LICENSE) 开源；上游归属声明见 [NOTICE](NOTICE)。
