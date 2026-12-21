# Contributing to RattleMac

Thank you for helping improve the macOS experience for Anthropic Rattle + AnTT!

## Scope Guardrails

1. **macOS (`darwin`) only**: Please do not submit Windows, PowerShell, WSL, or `.cmd`/`.bat` compatibility layers. On x86-64 Linux with AVX2, users can run `anthropics/rattle` directly.
2. **Zero runtime dependencies**: `package.json` keeps `"dependencies": {}` using Node 20+ built-ins and system `ssh`/`rsync`/`git`.
3. **Never weaken security defaults**:
   - The default privacy ignore list (`.env`, `.env.*`, `*.pem`, `*.key`, `id_rsa*`, `.ssh/`, `.aws/`, etc.) and symlink/root escape checks must stay enabled and non-overridable by `.gitignore`.
   - Cloud `autoSleepMinutes` must default to `15`.
   - All local child processes use `spawn(bin, args, { shell: false })`; remote commands use POSIX single-quote escaping (`shellQuote`).
4. **Honest verification reporting**: State clearly which tests ran on macOS locally vs. which tests ran against a real x86-64 Linux (AVX2) host. Never fabricate Rattle/AnTT verification output.

## Local Development

```bash
npm install
npm run typecheck
npm run build
npm test
npm pack --dry-run
```

For real remote E2E verification against an x86-64 Linux (AVX2) host:

```bash
RATTLE_MAC_E2E_HOST=user@your-x86-linux bash tests/e2e/remote-smoke.sh
```
