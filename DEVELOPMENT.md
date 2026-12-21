# RattleMac 开发方法论与工程指南（DEVELOPMENT）

## 一、技术栈选型（针对 macOS 本机环境）

与需要跑在 x86-64 Linux 的 Rattle 项目本身不同，**`RattleMac` 是一个运行在用户 Mac 上的轻量化宿主 CLI 工具**。

- **本机已有环境（截至 2026-12-21）**：Apple Silicon Mac（`arm64`）、已安装 `node`、`python3`（3.13）、`git`、`gh`；未安装 `rustc`/`cargo`。
- **推荐技术栈**：**TypeScript（Node.js）**
  - **理由**：本机已有 `node` 可直接开发；开发效率高、与 macOS 上 AI Coding Agent 生态契合；完成后可通过 `npx rattle-mac` 一行体验，并方便后续封装 Homebrew Formula。
- **底层系统依赖**：优先复用 macOS 系统自带的 `ssh`、`rsync`、`git`（不引入沉重第三方二进制依赖）。

> **平台铁律**：只针对 `darwin`（macOS）设计与测试，**不添加任何 Windows 路径转义、PowerShell、WSL 或 `.cmd` 兼容层**。启动时若检测到 `process.platform !== 'darwin'`，给出清晰的“目前仅支持 macOS”友好提示并退出。

---

## 二、开发方法论：SDD + TDD + 真实端到端验收

| 层次 | 采用方法 | 具体测什么 |
| :--- | :--- | :--- |
| **规格层** | **SDD（规格先行）** | 以 [SPEC.md](./SPEC.md) 的 5 条保证为唯一验收基准 |
| **逻辑层（纯本地可秒测）** | **TDD（测试驱动开发）** | 安全忽略表过滤（绝不传 `.env`/`*.pem`）、远端报错路径重映射、防 `..` 路径逃逸、自动停机状态机、退出码映射、`--json` 输出格式、SSH 命令安全转义（防注入） |
| **联调层（端到端实测）** | **真实 Mac → x86-64 Linux E2E 验收** | 拿你的 Mac 真实连上一台带 AVX2 的 x86-64 Linux 主机跑通 `rattle-mac prove`，并用 `rattle-guard` / `rattle-foundation` 的首个 `.rt` 样例做“吃自己狗粮”验证 |

*注：在没有连接真实远端 Linux 主机前，本地单元测试通过只能代表逻辑层绿灯，**严禁冒充“已完成远端 Rattle 端到端实测”**。*

---

## 三、开发步骤（v0.1 最小可用版）

1. **脚手架与体检（`doctor` / `init`）**：校验 `darwin` 平台、检测本地 `ssh`/`rsync`/`git`、生成 `.rattlemac.json` 模板、拉取或指引官方 `skills/rattle` 与 `skills/antt`。
2. **安全增量同步引擎**：实现默认隐私黑名单 + `.gitignore` 合并 + `--dry-run` 预览 + 根目录边界校验（拒绝符号链接逃逸）。
3. **远端执行与路径重映射**：通过 SSH 执行远端检查/证明命令（严格参数转义，无 shell 拼接注入），把 stdout/stderr 里的远端路径实时映射回 Mac 本地路径，并解析退出码与 `--json`。
4. **真实远端冒烟测试**：连入一台真实 x86-64 Linux (AVX2) 云机跑通首个 `anthropics/rattle` 官方示例，录制 10 秒真实演示 GIF。
5. **再进入 v0.2（预构建容器镜像 + 自动停机云机适配器）与 v0.3（MCP + Homebrew）**。

---

## 四、建议仓库目录结构（后续开工时使用）

目前本目录仅包含规划文档，正式写代码时建议如下组织：

```text
rattle-mac/
├── README.md
├── SPEC.md
├── DEVELOPMENT.md
├── GROWTH_AND_STAR_PLAYBOOK.md
├── AGENTS.md
├── package.json
├── tsconfig.json
├── src/
│   ├── cli/               # init / up / check / prove / status / down / doctor 命令入口
│   ├── sync/              # 安全忽略表、.gitignore 合并、rsync 封装、--dry-run 预览
│   ├── remap/             # 远端报错路径 → Mac 本地路径重映射与 --json 诊断解析
│   ├── providers/         # v0.1 BYO-SSH 适配器；v0.2 按秒计费云机 + 自动停机状态机
│   ├── skills/            # 官方 skills/rattle & skills/antt 拉取与本地 Agent 挂载
│   └── mcp/               # v0.3 本地 MCP Server 包装层
├── docker/                # v0.2 预构建 x86-64 Linux (AVX2) Rattle/AnTT 环境镜像定义
└── tests/
    ├── unit/              # 忽略过滤、路径重映射、命令转义、停机熔断单元测试
    └── e2e/               # Mac → 真实 x86-64 Linux 端到端冒烟脚本（显式触发）
```

---

## 五、人类与 AI 的分工

- **人类（负责人）**：在自己的 Mac 上体验每条命令的顺手程度、确认默认安全忽略表与自动停机时长是否合理、提供/管理自己的云主机账号密钥（**绝不把密钥写进代码或发给公开仓库**）。
- **AI 代理**：按 TDD 编写核心 TS 模块、单元测试、Dockerfile 模板与报错诊断解析；协助配置上游 Skills；清晰汇报“哪些仅过了本地单测、哪些已过真实远端 E2E”。
