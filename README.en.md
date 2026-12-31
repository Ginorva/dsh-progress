# dsh-progress-panel (v0.7.1)

Local-first cross-project progress and task tracker plugin for DeepSeek Harness (DSH). Zero private dependencies, standalone open-source. [中文说明](./README.md)

Mounts as a **项目进度** tab in the `conversation.view` bar. Each project keeps its own `<project>/.dsh-progress/progress.json` (`schema: 1`, atomic write + `.bak` backup). The registered project list is stored at `~/.dsh/dsh-progress/projects.json` (override with `DSH_PROGRESS_CONFIG`).

## Preview

![Current project layered task view](assets/screenshot-current.png)

![All projects catalog and inline expanded view](assets/screenshot-catalog.png)

![Composer + menu quick task picker overlay](assets/screenshot-picker.png)

## Features

- **Composer `+` menu / `/progress` quick task picker**: Click **`+` → 项目任务** in the composer (or type **`/progress`**) to open a glass-surface `conversation.input.overlay` picker listing only **unfinished** items and active goals for the current project (or grouped by subproject in multi-subproject workspaces). Supports multi-token search, category filter pills with counts, creation dates (`MM-DD` for the current year, `YYYY-MM-DD` across years), keyboard navigation, draft-safe insertion (never auto-sends, appends to existing text, preserves `@` references, blocks while submitting), and automatic `progress_complete` instructions in generated prompts.
- **Current project view**: Clear `done / total` percentage progress bar. Uncommitted `idea` items are excluded from the completion denominator so brainstorming never dilutes committed progress. The task list uses a **two-level hierarchy**—Bug Fixes (`bug`), Dev Tasks (`upgrade`, committed features/improvements), and Backlog Ideas (`idea`, uncommitted, excluded from completion)—and under each type: Open/Doing, collapsible Done, and Dropped. Includes orthogonal type & status filters, a header project switcher, clickable `Bug` / `Idea` hero pills, smart priority sorting, bidirectional one-click promotion/demotion between Dev Tasks and Ideas (preserving `schema: 1` compatibility), 5-second undo delete toast, `eta` dates on both goals and items, keyboard shortcuts (`Enter` / `Ctrl+Enter` / `Esc` with IME awareness), and automatic draft reset on session switch.
- **All projects view**: Lists registered projects and discovered DSH workspaces, supports manually adding any local directory path, expands inline goal/task controls, detects multi-subproject parent directories, and safely previews unregistered child `progress.json` files read-only.
- **Collect once, edit freely**: On startup or initial registration, scans `package.json`, `docs/需求/RQ-*.md` (`需求/`, `docs/requirements/`, `docs/specs/`), and `TODO.md` / `ROADMAP.md` only when `.dsh-progress/progress.json` does not exist yet. `GET /api/progress/overview` is strictly read-only.
- **Agent tools & external sync**: Registers `progress_status`, `progress_upsert`, and `progress_complete` with `dsh-progress.rules`, plus idempotent `POST /api/progress/sync-import` (with `curl`, `PowerShell`, and `JSON` examples inside the built-in Guide modal).

## Installation

Once enabled, a **项目进度** tab appears in the `conversation.view` bar and a **项目任务** (`/progress`) entry appears in the composer **`+` menu**.

- **DSH Desktop**: Open **Plugins → Add plugin**, enter `dsh-progress-panel` (or a local directory), install, and enable.
- **CLI (`dsh web`)**:

```bash
# Install from npm (recommended)
dsh plugin --profile web add dsh-progress-panel

# Or install from GitHub
dsh plugin --profile web add github:Ginorva/dsh-progress

# Or install from a prebuilt Release tarball (no build-script approval needed)
dsh plugin --profile web add https://github.com/Ginorva/dsh-progress/releases/download/v0.7.1/dsh-progress-panel-0.7.1.tgz
```

**Compatibility**: `Node.js >= 20`, DeepSeek Harness `^0.3.0-rc.5 || >=0.4.0-alpha.1 <0.5.0-0` (verified on `0.4.0-rc.2`).

## Privacy, safety, and disabling

- **Permissions & scope**: Reads/writes `~/.dsh/dsh-progress/projects.json` and `<project>/.dsh-progress/progress.json`, plus read-only workspace discovery. Runs 100% locally with **zero outbound network requests or telemetry**.
- **HTTP auth**: All `/api/progress/*` endpoints are registered via DSH `webServer`, inheriting the host's configured authentication and origin admission policy.
- Rejects common plaintext secrets and private keys (`sk-`, `gh*_`, `glpat-`, `xox*-`, `AKIA`, PEM private keys, and `api_key/secret/password/token[:=]...`) across title, summary, note, promptText, sourceKey, phase, and phaseEta.
- Refuses to overwrite a corrupted `projects.json` and surfaces a warning banner.
- Disabling the plugin removes only the UI tab and tools; all local JSON files remain untouched.

See [SECURITY.md](./SECURITY.md) and [CHANGELOG.md](./CHANGELOG.md) for details.

## External idempotent sync

Send `POST http://localhost:<DSH-port>/api/progress/sync-import` targeting either `project` (name) or `path` (directory). Items are deduplicated by `sourceKey`, never overwrite `userEdited: true`, and never resurrect `done`, `dropped`, or `deleted` entries.

```bash
curl -X POST "http://localhost:<DSH-port>/api/progress/sync-import" \
  -H "Content-Type: application/json" \
  -d '{
    "project": "MyProject",
    "items": [
      {
        "kind": "bug",
        "priority": "high",
        "title": "Fix login timeout",
        "summary": "From CI check",
        "sourceKey": "ci:login-timeout-001"
      }
    ]
  }'
```

## Development

```bash
npm run check
npm test
```

## License

MIT
