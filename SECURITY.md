# Security Policy

## Local-First & Privacy Guarantees

- **Zero external network calls**: `dsh-progress` runs 100% locally. It never uploads project names, paths, tasks, or telemetry to any external server.
- **Local storage locations**:
  - Project progress documents: `<project-dir>/.dsh-progress/progress.json` (`schema: 1`, atomic write via temporary file + `.bak` backup + `rename`).
  - Registered project list: `~/.dsh/dsh-progress/projects.json` (or `DSH_PROGRESS_CONFIG` if set).
- **Corrupted config protection**: If `projects.json` fails JSON parsing or structure validation, write routes refuse to overwrite it (`config_corrupted`) to prevent accidental data loss.

## Built-in Secret Guard

Write operations in `lib/store.js`, `lib/bootstrap.js`, `lib/tools.js`, and HTTP routes reject common plaintext secrets and private keys (including PEM private keys, `sk-*`, `ghp_/gho_/ghu_/ghs_/ghr_*`, `glpat-*`, `xox*-*`, `AKIA*`, and `api_key/secret/password/token[:=]...` patterns) across `title`, `summary`, `note`, `promptText`, `sourceKey`, `phase`, and `phaseEta`.

## HTTP Endpoints & Host Auth

All `/api/progress/*` routes are registered through DSH's `@deepseek-ai/dsh-host-webserver` service, which enforces the running DSH host's configured authentication and origin admission policy before invoking any plugin route handler.

## Reporting a Vulnerability

Please report security issues via [GitHub Issues](https://github.com/Ginorva/dsh-progress/issues) without posting real secrets or sensitive workspace paths.
