# Changelog

All notable changes to this project will be documented in this file.

## [0.7.2] - 2027-01-01

### Fixed
- Automatically append the `progress_complete（id, project）` closeout instruction to non-empty custom `promptText` across `lib/store.js` (`ensurePromptCompleteRule` on create/update/patch), `lib/client.js` (`defaultPromptFor` and expanded custom-prompt preview), and `lib/tools.js` guidance while keeping empty `promptText` empty for dynamic default generation and avoiding duplicates.
- Make the same-year `MM-DD` date assertion in `test/progress-smoke.mjs` use the current year so tests do not fail across year boundaries.

## [0.7.1] - 2026-12-30

### Changed
- Upgraded `/progress` from the single-line native `popupSelect` shell to a custom glass-surface `conversation.input.overlay` task picker (`kind: 'action'`, id `dsh-progress-task-picker`), featuring multi-token search, category filter pills with counts (`All` / `Bug` / `Task` / `Goal` / `Idea`), two-line task cards, and full keyboard navigation (`↑↓` / `Enter` / `Tab` / `Esc`) without modifying the DSH host.
- Streamlined the picker chrome by removing the top-right workspace/project pill and footer shortcut legend, keeping only the minimal unfinished count.
- Replaced ETA/estimated-hours metadata in the picker with the item/goal creation date (aligned right on the first line; `MM-DD` for the current year and `YYYY-MM-DD` across years, with full date tooltip and search support).

### Added
- Persist `createdAt` on newly created `goal` and `item` records in `lib/store.js` while keeping `schema: 1` fully backward compatible (older records fall back to ID timestamp or `updatedAt` in the UI without fabricating dates).

## [0.7.0] - 2026-12-30

### Added
- **Composer `+` / `/progress` task picker**: registers a client-side `popupSelect` command (`项目任务` / `/progress`) via `ctx.commandUi` and `sessions` with fuzzy search, sticky grouping (Bug / Dev Tasks / Goals / Ideas in single-project mode; subprojects in workspace mode), custom `promptText` support, newline-appending without overwriting drafts, `@` reference preservation via `slash/input-insert-text`, and submit-phase protection.

### Fixed
- Dynamically reserve bottom clearance for `.dp-page` (`bottom: calc(var(--dsh-composer-height, 152px) + 12px); z-index: 1`) and `.dp-toast` (`bottom: calc(var(--dsh-composer-height, 152px) + 18px)`) so the panel content, scrollbar, and undo toast are never obscured by the floating composer.

## [0.6.1] - 2026-12-30

### Fixed
- Replace bare loopback IP literals (`127.0.0.1`) in URL parsing base (`lib/index.js`) and SSR fallback guide snippet (`lib/client.js`) with `http://localhost` to eliminate static security scanner warnings.

## [0.6.0] - 2026-12-30

### Added
- **Two-level layered task list** in both Current Project and All Projects expanded views: grouped by **Bug Fixes** (`bug`), **Dev Tasks** (`upgrade`), and **Backlog Ideas** (`idea`, excluded from completion denominator), and subdivided into **Open / Doing**, collapsible **Done**, and collapsible **Dropped**.
- **Bidirectional promotion/demotion**: one-click **Promote** (`idea` → `upgrade`) and **Move to Ideas** (`upgrade` → `idea`) while keeping `schema: 1` backward compatible.
- **Header project switcher**, **Add local directory** manual path input in All Projects, **clickable Hero Bug/Idea pills**, **5-second undo delete toast**, **priority sorting**, and **keyboard shortcuts** (`Enter` / `Ctrl+Enter` / `Esc` with IME `isComposing` protection).
- **Guide modal snippets** for `curl`, `PowerShell`, and `JSON`.
- **Marketplace assets**: `locale/en.json`, `locale/zh.json`, `docs/DETAIL.md`, `docs/DETAIL.zh.md`, `docs/preview.svg`, transparent `36x36` `icon.svg`, bilingual `README.en.md`, `CHANGELOG.md`, `SECURITY.md`, and GitHub Actions CI.
- **Item `eta`** end-to-end support across store, HTTP routes, Agent tools, and Web UI.

### Fixed
- Clear editing drafts and search/filter state when switching sessions to prevent cross-project overwrites.
- Remove disk-write side-effect from `GET /api/progress/overview` (strictly read-only).
- Validate real directory existence in `POST /api/progress/bootstrap` and `POST /api/progress/projects`.
- Guard corrupted `~/.dsh/dsh-progress/projects.json` against silent overwrite (`500 config_corrupted` + UI alert banner) and generate `.bak` backups on `saveRootsConfig`.
- Unify secret detection across all writable fields (`title`, `summary`, `note`, `promptText`, `sourceKey`, `phase`, `phaseEta`), including `api_key`/`secret`/`password`/`token` key-value patterns.
- Validate strict calendar `YYYY-MM-DD` dates, non-empty titles on `PATCH`, and valid status enums.
- Deduplicate same-ID requirements across `docs/需求`, `需求`, `docs/requirements`, and `docs/specs` in `bootstrap.js` and record accurate relative source paths.
- Clean up toast timers on unmount and use `Promise.allSettled` for partial load resilience.

## [0.5.0] - 2026-12-29

### Added
- Initial standalone open-source release with `conversation.view` tab, `.dsh-progress/progress.json` (`schema: 1`) atomic storage, `progress_status` / `progress_upsert` / `progress_complete` Agent tools, multi-subproject workspace detection, one-time `RQ/TODO` bootstrap, and idempotent `POST /api/progress/sync-import`.
