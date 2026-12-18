#!/usr/bin/env node
// task-cockpit 统一命令行入口：start (默认) | demo (--demo) | desktop | init | doctor | check | sync | archive | spec | mcp | help
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { checkAndFixPlanFile } from '../scripts/validate-plan.mjs';
import { initPlanFile, minimalPlanExample } from '../server/init-plan.mjs';
import { cleanupDemoSandbox, createDemoSandbox } from '../server/demo.mjs';
import { createWorkspaces, registerWorkspace } from '../server/workspaces.mjs';
import { MCP_TOOL_DEFINITIONS, PACKAGE_VERSION, startMcpCommand } from '../server/mcp.mjs';
import { formatDoctorReport, formatInitClientResult, runDoctor, runInitClient } from '../server/cli-doctor.mjs';
import {
  DEFAULT_DESKTOP_PORT,
  formatDesktopResult,
  getDesktopStatus,
  installDesktop,
  repairDesktop,
  uninstallDesktop,
} from '../server/desktop-updater.mjs';

const PACKAGE_ROOT = join(fileURLToPath(new URL('..', import.meta.url)));
const DEFAULT_HOME = process.env.TASK_COCKPIT_HOME || join(homedir(), '.task-cockpit');

function getArg(args, flag) {
  const prefix = `${flag}=`;
  for (let i = 0; i < args.length; i++) {
    const cur = args[i];
    if (cur === flag) {
      return args[i + 1] && !args[i + 1].startsWith('-') ? args[i + 1] : null;
    }
    if (cur.startsWith(prefix)) {
      return cur.slice(prefix.length) || null;
    }
  }
  return null;
}

function hasFlag(args, flag) {
  const prefix = `${flag}=`;
  return args.some((a) => a === flag || a.startsWith(prefix));
}

function printHelp(lang = 'zh') {
  if (String(lang || '').toLowerCase().startsWith('en')) {
    console.log(`task-cockpit v${PACKAGE_VERSION} — Zero-dependency local mission control & MCP server

Usage:
  npx task-cockpit [start] [--port 5173] [--lang en|zh] [--no-open]   Start cockpit & register current directory
  npx task-cockpit --demo [--lang en|zh] [--port 5173] [--no-open]    Launch isolated demo sandbox (auto-cleaned on exit)
  npx task-cockpit desktop [desktop options]                          Install, inspect, repair, or uninstall desktop launcher
  npx task-cockpit init [options]                                     Initialize plan/plan.md in current directory
  npx task-cockpit init --client <name> [client options]              Preview or apply non-destructive MCP client config
  npx task-cockpit doctor [doctor options]                            Read-only environment, plan, sidecar & MCP diagnostics
  npx task-cockpit check [plan/plan.md] [--fix]                       Validate plan (--fix normalizes fields on disk)
  npx task-cockpit sync [--plan plan/plan.md]                         Sync task progress from Git commit history
  npx task-cockpit archive [--milestones M1,M2] [--apply]             Dry-run or archive completed milestones
  npx task-cockpit spec [--template|--minimal]                        Print PLAN_SPEC.md, template, or minimal example
  npx task-cockpit mcp [--root <dir> | --project-cwd]                 Start stdio MCP server (${MCP_TOOL_DEFINITIONS.length} tools)

init options:
  --project <name>     Project name (defaults to folder name)
  --milestone <name>   First milestone name
  --due <YYYY-MM-DD>   First milestone due date (defaults to +7 days)
  --owner <name>       Default task owner (defaults to unassigned)
  --hooks              Install .githooks (pre-commit validation + commit-msg sync)
  --agents             Write AGENTS.md rules & .agents/skills/generate-plan skill
  --all                Enable both --hooks and --agents

init --client options (never initializes plan/plan.md):
  --client <name>      Target client: claude | codex | cursor | vscode | windsurf
  --scope <scope>      Config scope: project | user (client-dependent default)
  --apply              Write config safely (default is dry-run with zero disk writes)
  --root <dir>         Explicit repository root path
  --local              Run the local task-cockpit.mjs mcp command with Node instead of npx
  --no-backup          Skip timestamped .bak backup when updating an existing file
  --force              Overwrite existing JSON entry (TOML still refuses blind overwrite)
  --lang <en|zh>       Output language

doctor options (strictly read-only):
  --json               Output structured JSON report
  --strict             Exit with code 1 on any warn or fail
  --lang <en|zh>       Output language
  --client <name>      Filter client probe: claude | codex | cursor | vscode | windsurf | all
  --port <port>        Port to probe for availability (default: 5173)
  --root <dir>         Target project root directory to inspect

desktop options (no-CLI desktop launcher & A/B self-healing updater):
  --install            Install desktop launcher and managed runtime (default)
  --status             Inspect desktop launcher, runtime, and active instance status
  --repair             Rewrite supervisor & shortcut, clear stuck candidate and zombie lock (keeps projects/)
  --uninstall          Remove desktop shortcut, runtime/, and update-state.json (keeps projects/)
  --policy <mode>      Update check policy: weekly (default) | daily | manual
  --port <port>        Fixed desktop port (default: ${DEFAULT_DESKTOP_PORT})
  --console            Keep console window visible on Windows (default launches minimized/hidden)
  --lang <en|zh>       Output language
  --json               Output structured JSON result
`);
    return;
  }
  console.log(`task-cockpit v${PACKAGE_VERSION} — AI 智能体与开发者的任务时间线驾驶舱

用法:
  npx task-cockpit [start] [--port 5173] [--lang zh|en] [--no-open]   启动驾驶舱并自动接入当前目录
  npx task-cockpit --demo [--lang zh|en] [--port 5173] [--no-open]    启动零门槛临时演示沙盒（退出自动清理）
  npx task-cockpit desktop [桌面选项]                  安装、查看、自修复或卸载免命令行桌面启动器
  npx task-cockpit init [选项]                         在当前项目初始化 plan/plan.md
  npx task-cockpit init --client <名称> [客户端选项]   预览或非破坏性写入 MCP 客户端配置
  npx task-cockpit doctor [体检选项]                   只读环境、计划、侧车、MCP 与客户端诊断
  npx task-cockpit check [plan/plan.md] [--fix]        校验计划（--fix 自动补齐并规范化字段）
  npx task-cockpit sync [--plan plan/plan.md]          根据 Git 提交历史同步任务进度
  npx task-cockpit archive [--milestones M1,M2] [--apply] 归档已完成里程碑并瘦身 plan.md
  npx task-cockpit spec [--template|--minimal]         输出 plan.md 规范、模板或最小示例（供 AI 读取）
  npx task-cockpit mcp [--root <dir> | --project-cwd]  启动标准 stdio MCP 服务（${MCP_TOOL_DEFINITIONS.length} 个工具）

init 选项:
  --project <name>     项目名称（默认取当前文件夹名）
  --milestone <name>   首个里程碑名称（默认“核心交付”）
  --due <YYYY-MM-DD>   首个里程碑交付日（默认 7 天后）
  --owner <name>       默认任务负责人（默认 unassigned）
  --hooks              同时安装 .githooks（提交前校验 + 提交消息自动推进进度）
  --agents             同时写入 AGENTS.md 协作规则与 .agents/skills/generate-plan 技能
  --all                等价于同时开启 --hooks 与 --agents

init --client 选项（独占路由，不自动创建 plan/plan.md）:
  --client <name>      目标客户端：claude | codex | cursor | vscode | windsurf
  --scope <scope>      配置作用域：project | user（各客户端有默认值）
  --apply              正式写入配置（默认 Dry-Run，零磁盘写入）
  --root <dir>         显式指定项目根目录
  --local              使用本机 Node 直接运行 task-cockpit.mjs mcp
  --no-backup          覆盖既有文件时跳过时间戳 .bak 备份
  --force              允许覆盖已有 JSON 条目（TOML 仍拒绝盲目覆盖）
  --lang <zh|en>       输出语言

doctor 选项（严格只读，零磁盘写入）:
  --json               输出结构化 JSON 诊断报告
  --strict             存在任意 warn 或 fail 时退出码为 1
  --lang <zh|en>       输出语言
  --client <name>      客户端探测过滤：claude | codex | cursor | vscode | windsurf | all
  --port <port>        探测端口可用性（默认 5173）
  --root <dir>         指定待体检的项目根目录

desktop 选项（桌面免命令行启动器与两阶段安全升级）:
  --install            安装桌面快捷入口与托管运行态（默认动作）
  --status             查看桌面启动器、版本槽、候选版本与运行状态
  --repair             重写最新监督脚本与桌面入口、清理卡死 candidate 与僵尸锁（保留 projects/）
  --uninstall          卸载桌面快捷入口、runtime/ 与 update-state.json（严禁删除 projects/）
  --policy <模式>      自动检查策略：weekly（默认）| daily | manual
  --port <端口>        固定桌面服务端口（默认 ${DEFAULT_DESKTOP_PORT}）
  --console            Windows 保留命令行窗口（默认后台静默运行）
  --lang <zh|en>       输出语言
  --json               输出结构化 JSON 结果
`);
}

export function initProject(cwd = process.cwd(), options = {}) {
  const repoRoot = resolve(cwd);
  const { planCreated, planPath } = initPlanFile(repoRoot, options);
  const created = { planCreated, planPath, hooksInstalled: false, agentsInstalled: false };

  if (options.hooks || options.all) {
    const hooksDir = join(repoRoot, '.githooks');
    mkdirSync(hooksDir, { recursive: true });
    const preCommit = [
      '#!/bin/sh',
      '# 提交前校验 plan/plan.md，不通过则阻止提交',
      'if [ -f scripts/validate-plan.mjs ]; then',
      '  node scripts/validate-plan.mjs || exit 1',
      'else',
      '  npx --no-install task-cockpit check || npx -y task-cockpit check || exit 1',
      'fi',
      '',
    ].join('\n');
    const commitMsg = [
      '#!/bin/sh',
      '# 根据 commit message 中的任务 ID（如 "T-3 60%"、"done T-3"）自动更新 plan/plan.md',
      'if [ -f scripts/sync-git-progress.mjs ]; then',
      '  node scripts/sync-git-progress.mjs --msg-file "$1" --stage-progress || exit 1',
      'else',
      '  npx --no-install task-cockpit sync --msg-file "$1" --stage-progress || npx -y task-cockpit sync --msg-file "$1" --stage-progress || exit 1',
      'fi',
      '',
    ].join('\n');
    writeFileSync(join(hooksDir, 'pre-commit'), preCommit, 'utf8');
    writeFileSync(join(hooksDir, 'commit-msg'), commitMsg, 'utf8');
    try {
      chmodSync(join(hooksDir, 'pre-commit'), 0o755);
      chmodSync(join(hooksDir, 'commit-msg'), 0o755);
    } catch { /* Windows 下忽略 chmod */ }
    if (existsSync(join(repoRoot, '.git'))) {
      try {
        execFileSync('git', ['config', 'core.hooksPath', '.githooks'], { cwd: repoRoot, stdio: 'ignore' });
      } catch { /* git 未安装或受限时忽略 */ }
    }
    created.hooksInstalled = true;
  }

  if (options.agents || options.all) {
    const markerStart = '<!-- task-cockpit:start -->';
    const markerEnd = '<!-- task-cockpit:end -->';
    const block = [
      markerStart,
      '## 任务计划与进度规范（task-cockpit）',
      '- 任何编码任务开始前，先在 `plan/plan.md` 创建或更新任务排期（可执行 `npx task-cockpit spec` 查看最小格式，或按 `.agents/skills/generate-plan/SKILL.md` 执行）。',
      '- 每个任务最少只需填写 `id`（如 `T-1`）、`title`、`start`、`end`（`YYYY-MM-DD`），其余字段自动补默认值；修改后运行 `npx task-cockpit check`（或 `--fix`）确保校验通过。',
      '- 任务开始时将 `status` 设为 `doing`，完成时设为 `done`（`progress: 100`）；提交 Git 时在消息中携带任务 ID（如 `feat(T-1): ...` 或 `done T-1`）。',
      markerEnd,
    ].join('\n');

    const agentsFile = join(repoRoot, 'AGENTS.md');
    if (existsSync(agentsFile)) {
      const current = readFileSync(agentsFile, 'utf8');
      if (current.includes(markerStart) && current.includes(markerEnd)) {
        const updated = current.replace(new RegExp(`${markerStart}[\\s\\S]*?${markerEnd}`), block);
        writeFileSync(agentsFile, updated, 'utf8');
      } else {
        writeFileSync(agentsFile, current.replace(/\s*$/, '') + '\n\n' + block + '\n', 'utf8');
      }
    } else {
      writeFileSync(agentsFile, `# 智能体协作规则\n\n${block}\n`, 'utf8');
    }

    const skillDir = join(repoRoot, '.agents', 'skills', 'generate-plan');
    const skillTarget = join(skillDir, 'SKILL.md');
    if (!existsSync(skillTarget)) {
      mkdirSync(skillDir, { recursive: true });
      copyFileSync(join(PACKAGE_ROOT, '.agents', 'skills', 'generate-plan', 'SKILL.md'), skillTarget);
    }
    created.agentsInstalled = true;
  }

  return created;
}

async function findAvailablePort(startPort, maxTries = 20) {
  for (let offset = 0; offset < maxTries; offset++) {
    const candidate = startPort + offset;
    const free = await new Promise((resolvePromise) => {
      const srv = createServer();
      srv.once('error', () => resolvePromise(false));
      srv.listen(candidate, '127.0.0.1', () => srv.close(() => resolvePromise(true)));
    });
    if (free) return candidate;
  }
  return startPort;
}

function openBrowser(url) {
  try {
    if (process.platform === 'darwin') {
      spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
    } else if (process.platform === 'win32') {
      spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
    } else {
      spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
    }
  } catch { /* 无图形界面时静默忽略 */ }
}

export function ensureWorkspaceForCwd(cwd = process.cwd(), configRoot = DEFAULT_HOME) {
  const repoRoot = realpathSync(resolve(cwd));
  const workspaces = createWorkspaces(PACKAGE_ROOT, { configRoot, defaultRepoRoot: PACKAGE_ROOT });
  try {
    return registerWorkspace(workspaces, repoRoot);
  } catch (err) {
    console.error(`无法自动注册当前项目：${err.message}`);
    return { projectId: null, registered: false };
  }
}

async function runCli() {
  const args = process.argv.slice(2);
  const first = args[0] || 'start';

  if (first === '-v' || first === '--version' || first === 'version') {
    console.log(PACKAGE_VERSION);
    return;
  }
  if (first === '-h' || first === '--help' || first === 'help') {
    printHelp(getArg(args, '--lang') || 'zh');
    return;
  }

  if (first === 'spec') {
    const showTemplate = args.includes('--template');
    const showMinimal = args.includes('--minimal');
    if (showMinimal) {
      console.log(minimalPlanExample);
      return;
    }
    if (showTemplate) {
      console.log(readFileSync(join(PACKAGE_ROOT, 'plan', 'plan.template.md'), 'utf8'));
      return;
    }
    console.log(readFileSync(join(PACKAGE_ROOT, 'docs', 'PLAN_SPEC.md'), 'utf8'));
    return;
  }

  if (first === 'check' || first === 'validate') {
    const rest = args.slice(1);
    const fix = rest.includes('--fix');
    const target = rest.find((a) => !a.startsWith('-')) || 'plan/plan.md';
    const res = checkAndFixPlanFile(target, { fix });
    if (!res.ok) {
      console.error(`✗ ${target} 校验失败 (${res.errors.length} 个问题):`);
      res.errors.forEach((e) => console.error('  - ' + e));
      process.exit(1);
    }
    console.log(`✓ ${target} 校验通过${res.fixed ? '（已规范化写回完整字段）' : ''}`);
    return;
  }

  if (first === 'sync') {
    const syncScript = join(PACKAGE_ROOT, 'scripts', 'sync-git-progress.mjs');
    const child = spawn(process.execPath, [syncScript, ...args.slice(1)], { stdio: 'inherit' });
    child.on('exit', (code) => process.exit(code ?? 0));
    return;
  }

  if (first === 'archive') {
    const archiveScript = join(PACKAGE_ROOT, 'scripts', 'archive-plan.mjs');
    const child = spawn(process.execPath, [archiveScript, ...args.slice(1)], { stdio: 'inherit' });
    child.on('exit', (code) => process.exit(code ?? 0));
    return;
  }

  if (first === 'desktop') {
    const rest = args.slice(1);
    const lang = getArg(rest, '--lang') || 'zh';
    const jsonOutput = rest.includes('--json');
    const actionFlags = [
      rest.includes('--install') ? 'install' : null,
      rest.includes('--uninstall') ? 'uninstall' : null,
      rest.includes('--status') ? 'status' : null,
      rest.includes('--repair') ? 'repair' : null,
    ].filter(Boolean);
    if (actionFlags.length > 1) {
      const msg = String(lang).toLowerCase().startsWith('en')
        ? `✗ Conflicting desktop action flags: ${actionFlags.map((f) => `--${f}`).join(', ')}`
        : `✗ 冲突的 desktop 动作参数：${actionFlags.map((f) => `--${f}`).join(', ')}`;
      console.error(msg);
      process.exit(1);
    }
    const action = actionFlags[0] || 'install';
    const portArg = hasFlag(rest, '--port') ? getArg(rest, '--port') : undefined;
    const policyArg = hasFlag(rest, '--policy') ? getArg(rest, '--policy') : undefined;
    const consoleMode = rest.includes('--console');
    const desktopDirArg = hasFlag(rest, '--desktop-dir') ? getArg(rest, '--desktop-dir') : undefined;
    try {
      let result;
      if (action === 'status') {
        result = getDesktopStatus({ managedRoot: DEFAULT_HOME, desktopDir: desktopDirArg || undefined });
      } else if (action === 'uninstall') {
        result = uninstallDesktop({ managedRoot: DEFAULT_HOME, desktopDir: desktopDirArg || undefined });
      } else if (action === 'repair') {
        result = repairDesktop({
          managedRoot: DEFAULT_HOME,
          desktopDir: desktopDirArg || undefined,
          port: portArg,
          policy: policyArg,
          consoleMode: rest.includes('--console') ? true : undefined,
          lang,
          fallbackVersion: PACKAGE_VERSION,
          fallbackEntry: join(PACKAGE_ROOT, 'bin', 'task-cockpit.mjs'),
        });
      } else {
        result = installDesktop({
          managedRoot: DEFAULT_HOME,
          desktopDir: desktopDirArg || undefined,
          port: portArg ?? DEFAULT_DESKTOP_PORT,
          policy: policyArg ?? 'weekly',
          consoleMode,
          lang,
          currentVersion: PACKAGE_VERSION,
          currentEntry: join(PACKAGE_ROOT, 'bin', 'task-cockpit.mjs'),
        });
      }
      if (jsonOutput) {
        console.log(JSON.stringify(result, null, 2));
      } else {
        console.log(formatDesktopResult(result, lang));
      }
    } catch (err) {
      console.error(String(lang).toLowerCase().startsWith('en')
        ? `✗ desktop ${action} failed: ${err?.message || err}`
        : `✗ desktop ${action} 失败: ${err?.message || err}`);
      process.exit(1);
    }
    return;
  }

  if (first === 'doctor') {
    const rest = args.slice(1);
    const lang = getArg(rest, '--lang') || 'zh';
    const json = rest.includes('--json');
    const strict = rest.includes('--strict');
    const client = hasFlag(rest, '--client') ? (getArg(rest, '--client') || '') : 'all';
    const rootArg = getArg(rest, '--root');
    const port = hasFlag(rest, '--port')
      ? Number(getArg(rest, '--port'))
      : Number(process.env.PORT || 5173);
    const report = await runDoctor({
      cwd: process.cwd(),
      root: rootArg || undefined,
      port,
      client,
      strict,
      json,
      lang,
      packageRoot: PACKAGE_ROOT,
    });
    if (json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(formatDoctorReport(report, lang));
    }
    if (report.exitCode !== 0) process.exit(report.exitCode);
    return;
  }

  if (first === 'init') {
    const rest = args.slice(1);
    if (hasFlag(rest, '--client')) {
      const lang = getArg(rest, '--lang') || 'zh';
      const result = runInitClient({
        client: getArg(rest, '--client') || '',
        scope: hasFlag(rest, '--scope') ? (getArg(rest, '--scope') || '') : undefined,
        apply: rest.includes('--apply'),
        root: hasFlag(rest, '--root') ? (getArg(rest, '--root') || '') : undefined,
        local: rest.includes('--local'),
        noBackup: rest.includes('--no-backup'),
        force: rest.includes('--force'),
        lang,
        cwd: process.cwd(),
        packageRoot: PACKAGE_ROOT,
      });
      const text = formatInitClientResult(result, lang);
      if (result.exitCode !== 0) {
        console.error(text);
        process.exit(result.exitCode);
      }
      console.log(text);
      return;
    }
    try {
      const result = initProject(process.cwd(), {
        project: getArg(args, '--project'),
        milestone: getArg(args, '--milestone'),
        due: getArg(args, '--due'),
        owner: getArg(args, '--owner'),
        hooks: args.includes('--hooks'),
        agents: args.includes('--agents'),
        all: args.includes('--all'),
      });
      if (result.planCreated) console.log(`✓ 已生成初始计划: ${result.planPath}`);
      else console.log(`• 已保留现有计划（未覆盖）: ${result.planPath}`);
      if (result.hooksInstalled) console.log('✓ 已安装 Git 钩子 (.githooks/pre-commit, .githooks/commit-msg)');
      if (result.agentsInstalled) console.log('✓ 已写入 AGENTS.md 规则与 .agents/skills/generate-plan 技能');
      console.log('下一步: 运行 npx task-cockpit 启动驾驶舱，或运行 npx task-cockpit check 校验计划。');
    } catch (err) {
      console.error(`✗ 初始化失败: ${err.message}`);
      process.exit(1);
    }
    return;
  }

  if (first === 'mcp') {
    const cwd = process.cwd();
    startMcpCommand(args.slice(1), {
      fallbackRoot: cwd,
      configRootFor: (root) => root === resolve(PACKAGE_ROOT) ? PACKAGE_ROOT : DEFAULT_HOME,
      defaultRepoRoot: cwd,
    });
    return;
  }

  if (first === 'start' || first === 'demo' || first.startsWith('-')) {
    const isDemo = first === 'demo' || args.includes('--demo');
    const rawLang = getArg(args, '--lang') || '';
    const cliLang = rawLang.toLowerCase().startsWith('en') ? 'en' : rawLang.toLowerCase().startsWith('zh') ? 'zh' : '';
    const demoLang = cliLang || 'zh';
    const cwd = process.cwd();
    const isInsidePkg = resolve(cwd) === resolve(PACKAGE_ROOT);
    const isManaged = process.env.TASK_COCKPIT_MANAGED === '1';
    const desiredPort = Number(getArg(args, '--port') || process.env.PORT || (isManaged ? DEFAULT_DESKTOP_PORT : 5173));
    const port = isManaged ? desiredPort : await findAvailablePort(desiredPort);
    const noOpen = args.includes('--no-open') || process.env.CI === 'true' || process.env.NODE_ENV === 'test';

    let configRoot = process.env.TASK_COCKPIT_HOME || (isInsidePkg ? PACKAGE_ROOT : DEFAULT_HOME);
    let projectRoot = process.env.TASK_COCKPIT_PROJECT_ROOT || resolve(cwd);
    let demoSandbox = null;
    let url = `http://localhost:${port}`;

    if (isDemo) {
      demoSandbox = createDemoSandbox({ lang: demoLang });
      configRoot = demoSandbox.homeDir;
      projectRoot = demoSandbox.primaryRepoRoot;
      url = `http://localhost:${port}/?project=${encodeURIComponent('saas-launch')}${cliLang ? `&lang=${cliLang}` : ''}`;
      console.log(demoLang === 'en'
        ? '★ Demo Sandbox started (isolated temp workspace, cleaned up automatically on exit)'
        : '★ 演示沙盒模式已启动（不写入当前目录，退出服务后自动清理临时数据）');
    } else if (!isManaged) {
      const { projectId, registered } = ensureWorkspaceForCwd(cwd, configRoot);
      if (registered) console.log(`✓ 已自动注册当前项目 (${projectId})`);
      const params = new URLSearchParams();
      if (projectId && projectId !== 'default') params.set('project', projectId);
      if (cliLang) params.set('lang', cliLang);
      const qs = params.toString();
      if (qs) url = `http://localhost:${port}/?${qs}`;
    }

    const serverScript = join(PACKAGE_ROOT, 'server', 'server.mjs');
    const child = spawn(process.execPath, [serverScript], {
      cwd: isManaged ? configRoot : PACKAGE_ROOT,
      stdio: 'inherit',
      env: {
        ...process.env,
        PORT: String(port),
        TASK_COCKPIT_HOME: configRoot,
        TASK_COCKPIT_PROJECT_ROOT: projectRoot,
        ...(isDemo ? { TASK_COCKPIT_DEMO: '1', TASK_COCKPIT_DEMO_LANG: demoLang } : {}),
      },
    });
    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      if (demoSandbox) cleanupDemoSandbox(demoSandbox.rootDir);
    };
    if (!noOpen) {
      setTimeout(() => openBrowser(url), 350).unref();
    }
    if (port !== desiredPort) {
      console.log(`• 端口 ${desiredPort} 已被占用，已自动切换至 ${port}`);
    }
    console.log(`→ 打开地址: ${url}`);
    const forward = (sig) => { if (!child.killed) child.kill(sig); };
    process.on('SIGINT', () => forward('SIGINT'));
    process.on('SIGTERM', () => forward('SIGTERM'));
    process.on('exit', cleanup);
    child.on('exit', (code) => {
      cleanup();
      process.exit(code ?? 0);
    });
    return;
  }

  console.error(`✗ 未知子命令: ${first}`);
  printHelp();
  process.exit(1);
}

const isMain = process.argv[1] && (
  process.platform === 'win32'
    ? realpathSync(resolve(process.argv[1])).toLowerCase() === realpathSync(fileURLToPath(import.meta.url)).toLowerCase()
    : realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))
);
if (isMain) {
  void runCli();
}
