# Changelog

All notable changes to **Task Cockpit** (`task-cockpit`) are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.11.0] - 2026-12-12

### Added
- **Multi-Agent Collaboration Loop, Zero-Friction CLI Onboarding & Inspector Inline Closure (M31)**:
  - **API/MCP versioning & contract tests (T-138)**: real package/API version source, same-origin `GET /api/meta` (package version, API version, demo state, MCP protocol, 17-tool catalog and six startup capability flags), and full contract snapshot tests.
  - **Multi-agent claim scheduler (T-139)**: `plan_next_task` shares the scheduler with `POST /api/claims/next` — deterministic next-task recommendation (self-continuation, dependency readiness, owner affinity, critical path, due date), best-effort cross-project conflict precheck, and same-lock atomic claiming with stale-takeover confirmation.
  - **Task context handoff pack (T-140)**: `plan_get_task_context` returns a stable `contextVersion` fingerprint plus task, prerequisite, acceptance and plan-source context for agent handoff.
  - **Zero-friction CLI (T-141)**: read-only `npx task-cockpit doctor [--json] [--strict]` diagnostics and non-destructive `npx task-cockpit init --client <name>` MCP client setup (preview by default, `--apply` for safe writes).
  - **Inspector inline closure (T-142)**: extracted `web/inspector-panel.js` for in-place status/progress editing, dependency jump-and-back, and inline HITL approval, with draft preservation and bilingual docs.

### Fixed
- MCP project binding and Codex TOML safe writes, including local-launcher registry parity (T-143).
- Cross-project claim lease counting, human-approval read-failure protection, and over-limit override audit (T-144).
- Inspector retry baseline and display consistency (T-145).
- Inspector draft loss on read failure, save/restore focus, selection state, and milestone/lease/error-code bilingual gaps (T-147, T-149).
- **EN-mode i18n gaps (T-150)**: fully localized Today Actions / Follow-Up empty states and active-item date strings, owner-filter button, milestone risk empty state and pagination, archive dialog header/detail/batch/table labels, handoff dialog subtitle/status/toast, and HITL decision empty states — eliminating mixed Chinese/English output from the word-level fallback.

### Changed
- MCP tool catalog grows to **17 tools**; independent regression suite grows to **207 tests**.

## [1.10.0] - 2026-12-05

### Added
- **Global Command Palette (`Ctrl+K` / `Cmd+K` & `/`) & Keyboard-First Workflow (M29)**:
  - Zero-dependency `web/command-palette.js` with fuzzy search ranking (exact ID > title prefix > substring > fuzzy subsequence), prefix filters (`>` commands, `#` tasks, `@` owners, `p:` projects), persistent recent history (`localStorage`, max 5), backdrop-click dismiss, and safe text-node match highlighting.
  - Linear-style two-key view navigation (`g o` Overview, `g t` Timeline, `g d` Delivery, `g c` Capacity, `g r` Reports, `g p` Portfolio, `g m` Team) and bilingual `?` Keyboard Shortcuts cheat sheet modal.
  - Full Dark/Light theme styling, `zh-CN` / `en` live localization, Time Machine read-only write-command isolation, and IME/input-focus conflict guards.

### Fixed
- Synced enhanced `search-picker` empty labels (`All Owners` / `All Milestones`) when switching UI language between English and Chinese.
- Stabilized cross-platform CI (`node --test` on Windows Node 18/20 and Windows 8.3 temp path normalization in MCP claim race tests).

## [1.9.0] - 2026-12-05

### Added
- Open-source community kit: MIT `LICENSE`, `CONTRIBUTING.md`, `CHANGELOG.md`, GitHub Issue/PR templates, and cross-platform GitHub Actions CI (`ubuntu-latest` + `windows-latest`, Node 18/20/22).
- Zero-dependency bilingual Web Cockpit (`zh-CN` / `en`) with header language toggle, URL `?lang=` override, and bilingual offline HTML export.
- Bilingual `npx task-cockpit --demo --lang en|zh` sandbox and static English GitHub Pages Live Demo workflow.
- Multi-client MCP onboarding guides (Claude Code, Codex CLI, Cursor, Windsurf, VS Code / Copilot, Antigravity) and English hero screenshots.

## [1.8.0] - 2026-12-04

### Added
- **Atomic Milestone Archiving & MCP Archive Lookup (M26)**:
  - New archiving engine (`server/archive.mjs`) and CLI (`npx task-cockpit archive` / `npm run plan:archive`) with dry-run by default and `--apply` to write `plan/archive/*.md`.
  - Global task/milestone ID watermark scanning (`nextTaskId` / `nextMilestoneId`), safe cross-milestone dependency pruning, sidecar validation/cleanup, and rollback on lock conflict.
  - HTTP endpoints (`GET /api/archives`, `GET /api/archives/:name`, `POST /api/plan/archive`, `/api/plan` `archiveMeta`) and 2 read-only MCP tools (`plan_list_archives`, `plan_get_archive`; 15 MCP tools total).
  - In-app **Archive Wizard & Read-Only Archive Browser**, timeline **Fold Completed Stages** toggle, and draft-preserving workload filters.
- **Visual Multi-Region Working Calendar Editor**:
  - One-click holiday & makeup-workday presets across 7 regions × 2026/2027 (`CN`, `HK`, `US`, `UK`, `JP`, `SG`, `DE`), interactive month grid toggles, and date-range batch selection.
- **Dry-Run Git Sync Preview Dialog**:
  - Preview matched commits and per-task status/progress diffs before writing back to `plan/plan.md`.
- **Docs & Dark-Theme Screenshots (M27)**:
  - Updated bilingual READMEs and `docs/USER_MANUAL.md` with 5 refreshed dark-theme modal screenshots.

## [1.7.1] - 2026-12-02

### Fixed
- Isolated Issue integration configs for newly registered workspaces even when reusing a project ID.
- Scoped Git commit hooks (`commit-msg`) to stage only task progress updates while preserving unstaged plan edits.
- Allowed non-blocking HITL requests (`blocking: false`) to let agents continue while awaiting human input, and enforced written answers for `input` requests unless rejected.
- Preserved `#` issue references inside quoted YAML front-matter values (e.g. `"Fix #42 regression"`).

## [1.7.0] - 2026-12-01

### Added
- **Human-in-the-Loop (HITL) Decision Queue (M22)**: `plan_request_decision`, `plan_get_decision`, `plan_list_decisions` MCP tools, pulsing HUD status pill, pinned Today Actions card, structured decision modal, and SSE real-time toast alerts.
- **Zero-Side-Effect Demo Sandbox**: `npx task-cockpit --demo` launches an isolated temporary sandbox with linked projects, dynamic dates, active/stale agent leases, cross-project collisions, Git history frames, and pending HITL decisions.
- **Bilingual README Split**: English-first `README.md` alongside `README.zh-CN.md`.

## [1.6.1] - 2026-12-01

### Changed
- Unified all 28 user manual screenshots to the dark cockpit theme (plus 1 light-theme comparison) and fixed dark-mode contrast issues in modals and dropdowns.
- Reduced Git subprocess overhead and stabilized `tests/history.test.mjs` timeout on Windows.

## [1.6.0] - 2026-12-01

### Added
- Precision Dark & Light dual-theme cockpit (`web/theme-cockpit.css`), structured right-side Inspector drawer, compact timeline toolbar, and drag-and-drop Kanban board.
- Multi-agent claim leases (`plan_claim_task`, `plan_heartbeat_task`, `plan_release_task`) with cross-process directory locks and atomic file replacement.
- Cross-project portfolio overview, team collision matrix, Git Time Machine, What-If delay simulation, sanitized offline HTML export, webhooks, and GitHub/GitLab issue sync.
