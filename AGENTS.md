# AGENTS.md — RattleMac AI 代理工作铁律

任何进入本目录工作的 AI 代理（Claude Code、Codex、Antigravity 等）在编写或修改任何代码、脚本、Dockerfile 或测试之前，**必须严格遵守以下规则**。

## 1. 开工前必读清单

1. [SPEC.md](./SPEC.md)（5 条核心产品保证与“仅限 macOS”范围）
2. [DEVELOPMENT.md](./DEVELOPMENT.md)（TypeScript/Node 技术栈与 TDD + E2E 分层验证）
3. 若涉及拉取/配置上游 `skills/rattle` 或 `skills/antt`，先核实 `anthropics/rattle` 当前真实路径与 Apache 2.0 声明。

## 2. 绝对红线（违反即回滚）

1. **只做 macOS，严禁加 Windows 分支**：禁止编写 Windows 路径兼容、PowerShell、WSL 或 `.bat`/`.cmd` 适配代码；遇到范围外需求应礼貌提醒项目明确聚焦 macOS。
2. **严禁削弱安全同步默认项**：默认隐私忽略表（`.env`、`.env.*`、`*.pem`、`*.key`、`id_rsa*`、`.ssh/`、`.aws/` 等）和根目录逃逸检查（拒绝 `..` 或越界软链接）绝对不可删除或默认关闭。
3. **严禁把云主机自动停机改成默认关闭**：任何按时计费云机适配器的 `autoSleepMinutes` 必须默认开启（建议 `15` 分钟），且禁止硬编码或上传任何真实 API Key / SSH 私钥。
4. **严禁拼接未经转义的 SSH / Shell 命令**：所有传给远端或本地子进程的用户路径与参数必须严格转义或使用参数数组调用，防止本地/远端命令注入。
5. **严禁虚报端到端验证结果**：仅跑通 Mac 本地单元测试时，必须如实写明“尚未连接真实 x86-64 Linux AVX2 主机完成 E2E 验证”，绝不伪造 Rattle/AnTT 编译输出。

## 3. 交付与验收硬标准

每次功能改动必须附上：
- 对应 `SPEC.md` 中的哪一条保证；
- 单元测试运行命令与真实结果（同步过滤、路径重映射、防逃逸、命令转义、停机状态机）；
- 若涉及远端联调，明确标注是否已在真实 x86-64 Linux (AVX2) 主机实测通过及具体现象。
