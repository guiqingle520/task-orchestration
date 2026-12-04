<p align="center">
  <img src="assets/logo.svg" width="72" alt="Task Cockpit Logo">
</p>

<h1 align="center">Task Cockpit</h1>

<p align="center">
  <strong>Zero-dependency local mission control &amp; MCP server for AI coding agents and developers</strong><br>
  Reads plain-text <code>plan/plan.md</code> as the single source of truth — complete with Gantt, Kanban, Agent Claim Leases, Human-in-the-Loop (HITL) Decision Queue, and a one-command <code>--demo</code> sandbox.
</p>

<p align="center">
  <img src="https://img.shields.io/npm/v/task-cockpit?color=6366f1&label=npm" alt="npm version">
  <img src="https://img.shields.io/badge/dependencies-0-10b981" alt="0 dependencies">
  <img src="https://img.shields.io/badge/MCP-Ready-38bdf8" alt="MCP Ready">
  <img src="https://img.shields.io/badge/node-%3E%3D18-339933" alt="Node >= 18">
  <a href="README.zh-CN.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-f59e0b" alt="简体中文"></a>
</p>

<p align="center">
  <strong>English</strong> | <a href="README.zh-CN.md">简体中文</a> ·
  <a href="docs/USER_MANUAL.md">User Manual (ZH)</a> ·
  <a href="docs/PLAN_SPEC.md">Plan Spec</a>
</p>

---

## Visual Showcase

![Task Cockpit Dark Mode Timeline & Inspector Drawer](docs/images/cockpit-dark-timeline.png)

<details>
<summary>More screenshots: HITL Human Decision Modal &amp; Precision Light Theme</summary>

![HITL Human Decision Queue Modal with MCP Live Payload Preview](docs/images/cockpit-dark-hitl.png)

![Precision Light Theme Overview with KPIs, Trends, and Pinned HITL Queue](docs/images/cockpit-light-overview.png)

</details>

---

## 30-Second Quick Start

Requires **Node.js >= 18** only. **Zero runtime dependencies** — no `npm install` needed.

### 1. Try the Instant Demo Sandbox (Zero Side Effects)

```sh
npx task-cockpit --demo
```

Spins up an isolated temporary sandbox in `os.tmpdir()` preloaded with two linked projects, dynamic relative dates, active/stale AI agent leases, cross-project team collisions, Git history frames, and two pending Human-in-the-Loop decisions. Nothing is written to your working directory and everything is cleaned up on exit.

### 2. Use in Your Own Repository

```sh
npx task-cockpit init
npx task-cockpit
```

If your repo already has `plan/plan.md`, run `npx task-cockpit` directly.

### 3. Connect AI Agents via MCP

Use [mcp_config.json](mcp_config.json) or register via CLI (Codex CLI / Claude Code / Antigravity):

```sh
codex mcp add task-orchestration -- npx -y task-cockpit mcp --root "/abs/path/to/your-repo"
```

---

## Why Task Cockpit & Key Features

- **Markdown Single Source of Truth (`plan/plan.md`)**: Human-readable YAML front matter + acceptance tables live right inside Git alongside your code, validated via schema & cycle-free dependency checks.
- **Human-in-the-Loop (HITL) Decision Queue**: When an AI coding agent hits an architectural choice, high-risk migration, or spec ambiguity, it calls `plan_request_decision` and pauses (`WAIT_FOR_HUMAN`). A pulsing top-bar HUD pill, pinned Today Actions card, and SSE toast alert the developer to resolve it in a structured modal — returning `RESUME_TASK` or `STOP_AND_REVISE` straight to the agent via `plan_get_decision`.
- **Multi-Agent Claim Leases**: Agents claim tasks with TTL leases (`plan_claim_task` / `plan_heartbeat_task` / `plan_release_task`) backed by cross-process directory locks and atomic file replacement, preventing two agents from overwriting each other's work.
- **Precision Dark & Light Cockpit**: Toggle seamlessly between Geek Dark (default) and Linear-inspired Light mode; includes a compact timeline toolbar, right-side structured Inspector drawer, drag-and-drop 3D-stacked Kanban board, and what-if delay simulation.
- **Git Time Machine**: Scrub through `plan/plan.md` commit history in read-only playback with baseline ghost bars and timeline diffs.
- **Cross-Project Team Collision Matrix**: Detect daily parallel overload across multiple registered repos and review daily standups grouped by human or AI actor.
- **Sanitized Offline HTML Export**: Generate a self-contained, CSP-locked static HTML report with optional owner anonymization and internal note/commit stripping.

---

## MCP Tools Reference (13 Tools)

| Tool | Description |
| --- | --- |
| `plan_list_projects` | List all registered workspace projects with health, progress, blocked, and overdue counts |
| `plan_get_overview` | Query project summary, follow-ups, ready-to-start tasks, and filtered tasks |
| `plan_get_task` | Read full task details, optimistic concurrency `expected` snapshot, acceptance criteria, and handoff brief |
| `plan_validate` | Validate `plan/plan.md` schema, dates, and acyclic dependency graph |
| `plan_update_task` | Atomically update execution fields (`status`, `progress`, `actualStart`, `actualEnd`) with conflict detection |
| `plan_claim_task` | Claim a task lease (`leaseId`) with TTL and optional `startImmediately` |
| `plan_heartbeat_task` | Renew an active lease and attach progress notes |
| `plan_release_task` | Release or force-unlock a task lease |
| `plan_request_decision` | Submit a decision. Blocking requests return `WAIT_FOR_HUMAN`. Set `blocking: false` to continue working while a reply is pending. |
| `plan_get_decision` | Poll human resolution (`status`, `selectedOption`, `humanNote`, `nextAction`) by `decisionId` or `taskId` |
| `plan_list_decisions` | List `pending`, `resolved`, or all HITL decisions in the current project |
| `plan_spec` | Read `PLAN_SPEC.md`, template, and minimal 4-field task example |
| `plan_init` | Initialize a valid `plan/plan.md` in an empty repository and register it |

---

## CLI & Development Commands

| Command | Purpose |
| --- | --- |
| `npx task-cockpit --demo` | Launch ephemeral demo sandbox (`--port`, `--no-open`) |
| `npx task-cockpit` | Start local cockpit and auto-register current directory |
| `npx task-cockpit init [--all]` | Initialize `plan/plan.md` (optionally install `.githooks` & `AGENTS.md`) |
| `npx task-cockpit check [--fix]` | Validate or normalize `plan/plan.md` |
| `npx task-cockpit sync` | Sync task status/progress from Git commit messages (`T-3 60%`, `done T-3`) |
| `npx task-cockpit mcp --root <dir>` | Start stdio MCP server |
| `npm start` | Start cockpit from source repository |
| `npm run plan:check` | Validate repository `plan/plan.md` |
| `npm test` | Run full Node built-in test suite |

See [AGENTS.md](AGENTS.md) for contributor rules, [docs/PLAN_SPEC.md](docs/PLAN_SPEC.md) for plan schema, [docs/M9_DESIGN.md](docs/M9_DESIGN.md) for multi-agent leasing design, and [docs/USER_MANUAL.md](docs/USER_MANUAL.md) for the full Chinese user manual.

## License

MIT License
