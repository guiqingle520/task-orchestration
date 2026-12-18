<p align="center">
  <img src="assets/logo.svg" width="72" alt="Task Cockpit Logo">
</p>

<h1 align="center">Task Cockpit</h1>

<p align="center">
  <strong>Zero-dependency local mission control &amp; MCP server for AI coding agents and developers</strong><br>
  Reads plain-text <code>plan/plan.md</code> as the single source of truth — complete with Gantt, Kanban, Agent Claim Leases, Human-in-the-Loop (HITL) Decision Queue, bilingual UI (EN/中文), and a one-command <code>--demo</code> sandbox.
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/task-cockpit"><img src="https://img.shields.io/npm/v/task-cockpit?color=6366f1&label=npm" alt="npm version"></a>
  <a href="https://github.com/guiqingle520/task-orchestration/actions/workflows/ci.yml"><img src="https://github.com/guiqingle520/task-orchestration/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <img src="https://img.shields.io/badge/dependencies-0-10b981" alt="0 dependencies">
  <img src="https://img.shields.io/badge/MCP-17%20Tools-38bdf8" alt="MCP 17 Tools">
  <img src="https://img.shields.io/badge/node-%3E%3D18-339933" alt="Node >= 18">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-8b5cf6" alt="MIT License"></a>
  <a href="README.zh-CN.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-f59e0b" alt="简体中文"></a>
</p>

<p align="center">
  <a href="https://guiqingle520.github.io/task-orchestration/"><strong>▶ Try Live Demo</strong></a> ·
  <strong>English</strong> | <a href="README.zh-CN.md">简体中文</a> ·
  <a href="docs/USER_MANUAL.md">User Manual (ZH)</a> ·
  <a href="docs/PLAN_SPEC.md">Plan Spec</a> ·
  <a href="CHANGELOG.md">Changelog</a>
</p>

---

## Visual Showcase

![Task Cockpit Dark Mode Timeline & Inspector Drawer](docs/images/en/cockpit-dark-timeline.png)

<details>
<summary>More screenshots: HITL Human Decision Modal &amp; Precision Light Theme</summary>

![HITL Human Decision Queue Modal with MCP Live Payload Preview](docs/images/en/cockpit-dark-hitl.png)

![Precision Light Theme Overview with KPIs, Trends, and Pinned HITL Queue](docs/images/en/cockpit-light-overview.png)

</details>

---

## 30-Second Quick Start

Requires **Node.js >= 18** only. **Zero runtime dependencies** — no `npm install` needed.

### 1. Try the Instant Demo Sandbox (Zero Side Effects)

```sh
npx task-cockpit --demo --lang en
```

Spins up an isolated temporary sandbox in `os.tmpdir()` preloaded with two linked projects, dynamic relative dates, active/stale AI agent leases, cross-project team collisions, Git history frames, and two pending Human-in-the-Loop decisions. Nothing is written to your working directory and everything is cleaned up on exit.

Prefer a zero-install browser preview first? Open the **[Live Interactive Demo](https://guiqingle520.github.io/task-orchestration/)**.

### 2. Use in Your Own Repository

```sh
npx task-cockpit init
npx task-cockpit --lang en
```

If your repo already has `plan/plan.md`, run `npx task-cockpit` directly. You can switch between **EN / 中文** and **Dark / Light** mode at any time in the top bar.

#### Keyboard shortcuts

- Press `Ctrl+K` (`Cmd+K` on macOS) or `/` to open the command palette. Search for a task or milestone, or use `>` for commands, `#` for tasks, `@` for owners and `p:` for projects. Use the arrow keys and `Enter` to select and run a result.
- Press `g` then `o` for Overview, `t` for Timeline, `d` for Delivery, `c` for Capacity, `r` for Reports, `p` for Portfolio or `m` for Team. Press `?` for the shortcut guide.

### 3. Plan a project from scratch or import a schedule

Create a managed project from the project selector or the onboarding screen. Managed projects live under `~/.task-cockpit/projects/` by default. Switch to **Business Planning** to simplify the workspace, then open **Timeline → Planning Table** to edit a draft, validate it, and save the changes together.

Use **Quick Import** for `.xlsx`, CSV or TSV files, pasted spreadsheet rows, or a meeting outline. Review the column mapping and validation before creating a project or adding rows to the current draft. **Export Excel (.csv)** downloads the current project's schedule.

On Windows or macOS, `npx task-cockpit desktop --install` creates a desktop launcher (default port `5199`). Use `desktop --status` to inspect it, `desktop --repair` to rebuild the launcher and runtime while preserving project data, and `desktop --uninstall` to remove the launcher and runtime while keeping projects.

### 4. Connect AI Agents via MCP

Task Cockpit ships a built-in stdio MCP server with **17 tools** for task selection, claim leases, task handoffs, human decisions, and archive lookup.

#### Claude Code
```sh
claude mcp add task-orchestration -- npx -y task-cockpit mcp --root "/abs/path/to/your-repo"
```

#### OpenAI Codex CLI
```sh
codex mcp add task-orchestration -- npx -y task-cockpit mcp --root "/abs/path/to/your-repo"
```

#### Preview client configuration

Run these commands from your project directory. The first previews the configuration and the second requests a safe write.

```sh
npx task-cockpit init --client vscode --scope project
npx task-cockpit init --client vscode --scope project --apply
npx task-cockpit doctor --client vscode --json
```

Project scope is available for Claude Code, Codex CLI, Cursor, and VS Code. User scope is available for Codex CLI, Cursor, and Windsurf. For Claude Code user scope, the CLI prints the command to run manually. Client setup is separate from plan initialization. It previews by default, backs up existing config on update by default, and prints manual instructions for JSONC files and symlink targets.

Project-scoped setup uses `--project-cwd` to select the project from the MCP process's working directory. If your client starts MCP from a different directory, specify `--root <dir>`. For an existing entry, preview the new command and merge its launch arguments into your client configuration.

#### Antigravity
Run `npm run plugin:install` in the source repo or point your MCP config to [mcp_config.json](mcp_config.json).

---

## Why Task Cockpit & Key Features

- **Markdown Single Source of Truth (`plan/plan.md`)**: Human-readable YAML front matter + acceptance tables live right inside Git alongside your code, validated via schema & cycle-free dependency checks.
- **Human-in-the-Loop (HITL) Decision Queue**: When an AI coding agent hits an architectural choice, high-risk migration, or spec ambiguity, it calls `plan_request_decision` and pauses (`WAIT_FOR_HUMAN`). A pulsing top-bar HUD pill, pinned Today Actions card, and SSE toast alert the developer to resolve it in a structured modal — returning `RESUME_TASK` or `STOP_AND_REVISE` straight to the agent via `plan_get_decision`.
- **Multi-Agent Claim Leases**: Agents claim tasks with TTL leases (`plan_claim_task` / `plan_heartbeat_task` / `plan_release_task`) backed by cross-process directory locks and atomic file replacement, preventing two agents from overwriting each other's work.
- **Precision Dark & Light Bilingual Cockpit (`EN / 中文`)**: Toggle seamlessly between Geek Dark (default) and Linear-inspired Light mode, or switch between English and Chinese (`?lang=en|zh` or top-bar toggle). Includes a compact timeline toolbar (with a **Fold Completed Stages** toggle), right-side structured Inspector drawer, drag-and-drop 3D-stacked Kanban board, and what-if delay simulation.
- **Task Inspector**. Select a task to edit its status and progress, jump to a prerequisite or dependent task and go back, or resolve a linked human decision. The drawer keeps your draft on conflicts and offers a refresh or retry for plan edits. An active AI lease or unavailable claim data disables inline editing. Historical playback hides live claims and decisions.
- **Visual Multi-Region Working Calendar & Workload Filters**: Interactive month-grid calendar editor with one-click regional holiday/makeup-workday presets (`CN`, `HK`, `US`, `UK`, `JP`, `SG`, `DE` for 2026/2027), date-range batch selection, and multi-dimensional workload table filtering.
- **Atomic Milestone Archiving & MCP Archive Lookup**: Safely archive completed earlier milestones into `plan/archive/*.md` (`npx task-cockpit archive` or the in-app Archive Wizard) while keeping active `plan/plan.md` lean, preserving global task/milestone ID watermarks (`nextTaskId` / `nextMilestoneId`), and exposing read-only `plan_list_archives` / `plan_get_archive` lookup for AI agents.
- **Git Time Machine & Safe Sync Preview**: Scrub through `plan/plan.md` commit history in read-only playback with baseline ghost bars, or inspect matched commits and task diffs in a **dry-run Sync Git preview dialog** before writing back.
- **Cross-Project Team Collision Matrix**: Detect daily parallel overload across multiple registered repos and review daily standups grouped by human or AI actor.
- **Sanitized Offline HTML Export**: Generate a self-contained, CSP-locked static HTML report (English or Chinese, Light or Dark) with optional owner anonymization and internal note/commit stripping.

---

## MCP Tools Reference (17 Tools)

| Tool | Description |
| --- | --- |
| `plan_list_projects` | List all registered workspace projects with health, progress, blocked, and overdue counts |
| `plan_get_overview` | Query project summary, follow-ups, ready-to-start tasks, and filtered tasks |
| `plan_get_task` | Read full task details, optimistic concurrency `expected` snapshot, acceptance criteria, and handoff brief |
| `plan_get_task_context` | Get the task, acceptance criteria, dependencies, claim, decisions, and a `contextVersion` fingerprint. Optional details include recent activity, Git context, and a plan-spec summary. |
| `plan_validate` | Validate `plan/plan.md` schema, dates, and acyclic dependency graph |
| `plan_update_task` | Atomically update execution fields (`status`, `progress`, `actualStart`, `actualEnd`) with conflict detection |
| `plan_claim_task` | Claim a task lease (`leaseId`) with TTL and optional `startImmediately` |
| `plan_heartbeat_task` | Renew an active lease and attach progress notes |
| `plan_release_task` | Release or force-unlock a task lease |
| `plan_next_task` | Rank candidates and run a best-effort cross-project conflict check. Use `claim: true` to request selection and claiming under the target project's plan lock. HTTP callers can use `POST /api/claims/next?project=<id>`. |
| `plan_request_decision` | Submit a decision. Blocking requests return `WAIT_FOR_HUMAN`. Set `blocking: false` to continue working while a reply is pending. |
| `plan_get_decision` | Poll human resolution (`status`, `selectedOption`, `humanNote`, `nextAction`) by `decisionId` or `taskId` |
| `plan_list_decisions` | List `pending`, `resolved`, or all HITL decisions in the current project |
| `plan_spec` | Read `PLAN_SPEC.md`, template, and minimal 4-field task example |
| `plan_init` | Initialize a valid `plan/plan.md` in an empty repository and register it |
| `plan_list_archives` | List historical archive batches, global ID watermarks (`nextTaskId` / `nextMilestoneId`), and archivable milestones (read-only) |
| `plan_get_archive` | Read archived milestone/task snapshots by archive `name`, `archiveId`, or `milestoneId` (read-only) |

The local server's `GET /api/meta` reports the package `version`, `apiVersion`, `demoMode`, and the MCP server name, default protocol version, tool count, and tool names. The startup capability flags are `claims`, `hitl`, `archives`, `nextTaskScheduler`, `taskContextPack`, and `inspectorInlineEdit`. The endpoint enforces local Host and same-origin checks. Static demos and offline exports work independently of it.

---

## CLI & Development Commands

| Command | Purpose |
| --- | --- |
| `npx task-cockpit --demo [--lang en\|zh]` | Launch ephemeral demo sandbox (`--port`, `--lang`, `--no-open`) |
| `npx task-cockpit [--lang en\|zh]` | Start local cockpit and auto-register current directory |
| `npx task-cockpit init [--all]` | Initialize `plan/plan.md` (optionally install `.githooks` & `AGENTS.md`) |
| `npx task-cockpit init --client <name> [--scope <scope>] [--local] [--apply]` | Preview MCP client setup or request a safe write |
| `npx task-cockpit doctor [--json] [--strict]` | Check Node, Git/hooks, the plan, sidecars, workspace/port, MCP, and client config without writing. `--strict` returns exit code 1 on warnings or failures. |
| `npx task-cockpit check [--fix]` | Validate or normalize `plan/plan.md` |
| `npx task-cockpit sync` | Sync task status/progress from Git commit messages (`T-3 60%`, `done T-3`) |
| `npx task-cockpit archive [--milestones M1,M2] [--apply]` | Dry-run or atomically archive completed earlier milestones into `plan/archive/` |
| `npx task-cockpit mcp --root <dir>` | Start stdio MCP server |
| `npm start` | Start cockpit from source repository |
| `npm run plan:check` | Validate repository `plan/plan.md` |
| `npm run plan:archive` | Dry-run archive preview from source repository (pass `-- --apply` to write) |
| `npm run demo:build` | Build standalone English dark-theme Live Demo HTML (`dist/index.html`) |
| `npm test` | Run full Node built-in test suite |

See [CONTRIBUTING.md](CONTRIBUTING.md) to contribute, [AGENTS.md](AGENTS.md) for agent workflow rules, [docs/PLAN_SPEC.md](docs/PLAN_SPEC.md) for plan schema, [docs/M9_DESIGN.md](docs/M9_DESIGN.md) for multi-agent leasing design, and [docs/USER_MANUAL.md](docs/USER_MANUAL.md) for the full Chinese user manual.

## License

[MIT License](LICENSE)
