# Contributing to Task Cockpit

Thank you for your interest in contributing to **Task Cockpit**!

## Core Engineering Principles

1. **Strictly Zero Runtime Dependencies**
   - Use only Node.js `>= 18` built-in modules (`node:http`, `node:fs`, `node:path`, `node:test`, etc.) and native browser ES modules + HTML/CSS/SVG.
   - Do **not** add `dependencies` or `devDependencies` to `package.json`, and do not load external CDN scripts or fonts.
2. **Plan-First Workflow (`plan/plan.md`)**
   - This repository uses its own `plan/plan.md` as the single source of truth (see [`AGENTS.md`](AGENTS.md) and [`docs/PLAN_SPEC.md`](docs/PLAN_SPEC.md)).
   - Always run `npm run plan:check` after modifying `plan/plan.md`.
3. **Cross-Platform & Security Safety**
   - All features and tests must pass on both Linux/macOS and Windows.
   - Maintain path-traversal protection, cross-process file locking (`server/plan-lock.mjs`), atomic writes, and strict CSP on offline exports.

## Local Development

```sh
# 1. Clone the repository (no npm install required!)
git clone https://github.com/guiqingle520/task-orchestration.git
cd task-orchestration

# 2. Launch the cockpit locally on http://localhost:5173
npm start

# 3. Or launch the isolated demo sandbox
node bin/task-cockpit.mjs --demo --lang en
```

## Verification Before Opening a Pull Request

Run all checks and make sure every test passes:

```sh
npm run plan:check
npm test
npm pack --dry-run
```

## Pull Request Guidelines

- Keep PRs focused on a single feature, fix, or documentation update.
- Include unit or integration tests in `tests/*.test.mjs` for new server, CLI, MCP, or UI behavior.
- If you add or change user-facing CLI flags, MCP tools, or UI workflows, update `README.md` (and `README.zh-CN.md` if applicable).
- For bug reports or feature ideas, please open a [GitHub Issue](https://github.com/guiqingle520/task-orchestration/issues) first so we can align on the design.

## Automated npm Publishing

Publishing to npm is automated via [`.github/workflows/publish.yml`](.github/workflows/publish.yml) on every published GitHub Release (`release: published`) or manual `workflow_dispatch`:

1. **Recommended (OIDC Trusted Publishing — stage-only, zero stored secrets)**:
   - On npmjs.com → Package `task-cockpit` → **Settings → Trusted Publisher → GitHub Actions**, link `guiqingle520` / `task-orchestration` with workflow filename `publish.yml` (leave Environment blank and leave `Allow npm publish` unchecked for stage-only security).
   - GitHub Actions runs `npm stage publish --access public` automatically with Sigstore provenance; a maintainer then clicks **Approve** (2FA) under **Staged Packages** on npmjs.com to push the version live.
2. **Alternative (`NPM_TOKEN` secret)**:
   - Create a Granular Access Token with publish permission on npmjs.com and add it as repository secret `NPM_TOKEN` in GitHub Settings → Secrets and variables → Actions.

