# RattleMac 核心规格与产品保证（SPEC）

> **阅读指南**：这个项目最大的好处是——**你自己手头这台 Apple Silicon Mac 就是最好的第一号验收台！** 不需要懂编译器原理，只要下面 **5 条保证** 你在自己电脑上亲自试通了，产品就真正合格。

---

## 一、明确边界

- **支持平台**：仅限 **macOS**（Apple Silicon `arm64` 优先，兼容 Intel `x86_64`）。
- **明确不做**：Windows 适配、Linux 本机端简化脚本（因为 Linux x86-64 用户本来就能直接跑 Rattle）、以及原生移植 Rattle 编译器到 ARM64。

---

## 二、5 条核心产品保证

### 保证 1：60 秒跑通首次验证闭环（双引擎智能选择）
- **大白话**：CLI 自动检测本机内存并推荐最优引擎——**大内存 Mac（32GB+）**优先走本地 Rosetta 2 `linux/amd64` AVX2 预构建容器（离线零云费）；**8GB/16GB 轻薄本或重度自举**无缝切换远端 x86-64 Linux（v0.1 支持自有 SSH；v0.2 支持预构建镜像云机）。在 Mac 终端敲一行 `rattle-mac prove`，即可完成“代码同步 → 编译与 AnTT 验证 → Mac 终端回显结果”的完整闭环，全程不需要手敲一长串 `ssh`/`rsync`/`docker`/Bazel 命令。
- **验收标准**：
  - 本地 Rosetta 2 容器或远端环境就绪后，新建示例 `.rt` 文件到拿到首个 `Verified` 或清晰错误报告总耗时 ≤ 60 秒（增量检查目标秒级反馈）；
  - 若环境缺少 Rosetta 2、AVX2、内存不足或未完成基线构建，CLI 必须在开跑前给出**明确的大白话体检提示与切换建议**，不吐晦涩堆栈。

### 保证 2：本地无感体验（增量同步 + 报错路径重映射）
- **大白话**：改了 1 行代码，只同步变动的小文件，不要每次把整个项目重新上传；远端报错里的服务器路径，必须自动翻译成你 Mac 上真实的本地路径，方便直接点击跳到出错行。
- **验收标准**：
  - 使用增量同步机制（如 macOS 原生可用的 `rsync` over SSH 或等效方案），二次同步只传变更；
  - 输出重写测试 100% 准确：将 `<remote_project_root>/path/to/file.rt:line:col` 准确替换回 `<local_project_root>/path/to/file.rt:line:col`，且不破坏无关日志文本。

### 保证 3：防烧钱硬熔断（Auto-Sleep & Cost Guard）
- **大白话**：使用本地 Rosetta 2 引擎时零云费；连按时计费云主机时最怕忘关机白扣一晚上钱。因此凡是涉及按时计费云主机的模式（v0.2），**默认必须打开闲置自动停机**（默认 15 分钟无编译/同步活动自动休眠关机），并提供醒目的状态提示与一键销毁命令 `rattle-mac down`。
- **验收标准**：
  - 配置文件与 CLI 默认值 `autoSleepMinutes: 15`（需显式加确认参数才能延长或关闭）；
  - `rattle-mac status` 清晰显示当前所选引擎模式（本地 Rosetta 2 / 自有 SSH / 云主机）、连接状态、已运行时长及距自动停机剩余时间；
  - `rattle-mac down` 保证幂等执行（重复运行不报错、不遗留孤立计费状态）。

### 保证 4：凭证与隐私零泄露（Safe Sync Boundaries）
- **大白话**：往远端服务器同步项目代码时，**绝不允许**把你的 SSH 私钥、`.env` 密钥、Cloud 凭证、`.git` 敏感对象或项目外的父级目录悄悄传上服务器。
- **验收标准**：
  - 内置不可随意关闭的默认安全忽略表（至少包含 `.env`、`.env.*`、`*.pem`、`*.key`、`id_rsa*`、`.ssh/`、`.aws/`、`.DS_Store`、`node_modules/`、`target/`）；
  - 严格叠加项目自身的 `.gitignore`；
  - 支持 `--dry-run` 预览本次到底要上传哪些文件；
  - 绝不越界同步项目根目录以外的任何路径（拒绝 `..` 路径逃逸）。

### 保证 5：Mac AI Agent 原生友好（Agent-Ready）
- **大白话**：大部分人在 Mac 上是用 Claude Code、Codex、Antigravity 等 AI 来写 Rattle 代码的。`rattle-mac init` 应当一键把官方 `skills/rattle/SKILL.md` 和 `skills/antt/SKILL.md` 配好，并且 `check` / `prove` 必须有稳定的退出码与可选结构化输出（如 `--json`），让 AI 能自动读懂报错、自己改证明、再重跑。
- **验收标准**：
  - `rattle-mac init` 在不覆盖用户现有配置的前提下，安装/链接上游 `skills/rattle` 与 `skills/antt`（或生成清晰的指引）；
  - 区分清晰退出码：`0` = 证明通过、`1` = 源码/证明失败、`2` = 环境/连接/配置错误、`3` = 含未闭合漏洞（`sorry`/`admit`）；
  - 提供 `--json` 输出模式（含 `status`、`theoremsProved`、`holes`、`diagnostics[]` 本地映射路径）。

---

## 三、人类验收清单

1. **在自己的 Apple Silicon Mac 上实操**：新建空目录跑 `rattle-mac init` → `rattle-mac status` → `rattle-mac check --dry-run` → `rattle-mac prove`，全程流畅无卡壳。
2. **故意放一个假 `.env` 和 `test.pem`**：验证 `--dry-run` 和实际同步都不会把它们传到远端。
3. **故意制造一个报错与一个超时场景**：验证报错行号精准指回 Mac 本地路径，且状态与退出码符合预期。
