import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import {
  assertInside,
  buildManagedSlug,
  createWorkspaces,
  resolveManagedRoot,
  sanitizeProjectName,
  scanOrphanManagedProjects,
} from '../server/workspaces.mjs';
import { isOwnGitRepo, readGitCommits } from '../scripts/sync-git-progress.mjs';
import {
  canForceOverrideClaims,
  detectWorkspaceMode,
  shouldShowDecisionHud,
  WORKSPACE_MODE_STORAGE_PREFIX,
} from '../web/workspace-mode.js';
import { translateDomTree, translatePhrase } from '../web/i18n.js';

async function freePort() {
  const socket = createServer();
  await new Promise((done) => socket.listen(0, '127.0.0.1', done));
  const port = socket.address().port;
  await new Promise((done) => socket.close(done));
  return port;
}

async function startCockpitServer(t, { demoMode = false, withDefaultPlan = true, customEnv = {}, homeDir = null, projectRoot = null } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'm32-t151-'));
  for (const entry of ['server', 'scripts', 'web', 'package.json']) {
    await cp(resolve(entry), join(root, entry), { recursive: true });
  }
  await mkdir(join(root, 'plan'), { recursive: true });
  await writeFile(join(root, 'plan', 'plan.template.md'), await readFile(resolve('plan/plan.template.md'), 'utf8'));
  if (withDefaultPlan) {
    await writeFile(join(root, 'plan', 'plan.md'), `---
project: 默认基准项目
milestones:
  - id: M1
    name: 阶段一
    due: 2026-12-30
tasks:
  - id: T-1
    title: 基准任务
    owner: alice
    milestone: M1
    start: 2026-12-20
    end: 2026-12-22
    deps: []
    status: todo
    progress: 0
    actualStart: null
    actualEnd: null
---
`, 'utf8');
    // 给当前默认项目写入带节假日的 capacity.json，用于验证新建托管项目绝不误借该日历
    await writeFile(join(root, 'plan', 'capacity.json'), JSON.stringify({
      hoursPerDay: 6,
      excludeWeekends: false,
      holidays: ['2026-12-25'],
      workdays: ['2026-12-26'],
      tasks: { 'T-1': { storyPoints: 3 } },
    }, null, 2), 'utf8');
  }

  const managedHome = homeDir || join(root, '.managed-home');
  const projRoot = projectRoot || root;
  const port = await freePort();
  const child = spawn(process.execPath, ['server/server.mjs'], {
    cwd: root,
    env: {
      ...process.env,
      PORT: String(port),
      TASK_COCKPIT_HOME: managedHome,
      TASK_COCKPIT_PROJECT_ROOT: projRoot,
      ...(demoMode ? { TASK_COCKPIT_DEMO: '1' } : {}),
      ...customEnv,
    },
  });
  let stderr = '';
  child.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8'); });
  t.after(async () => {
    child.kill();
    if (child.exitCode === null && child.signalCode === null) await new Promise((done) => child.once('exit', done));
    await rm(root, { recursive: true, force: true });
  });

  const base = `http://127.0.0.1:${port}`;
  let ready = null;
  for (let i = 0; i < 60; i += 1) {
    try {
      ready = await fetch(`${base}/api/meta`);
      if (ready.ok) break;
    } catch { /* wait */ }
    await delay(100);
  }
  assert.ok(ready?.ok, `服务启动失败: ${stderr}`);
  return { root, managedHome, port, base };
}

test('T-151: resolveManagedRoot never falls back to package root and enforces safe slug/path boundaries', async (t) => {
  const envHome = join(tmpdir(), 'custom-cockpit-home-check');
  assert.equal(resolveManagedRoot({ TASK_COCKPIT_HOME: envHome }), resolve(envHome));
  assert.equal(resolveManagedRoot({}), resolve(join(homedir(), '.task-cockpit')));
  assert.notEqual(resolveManagedRoot({}), resolve('.'), 'resolveManagedRoot 不得回退到包根目录');

  // 名称清洗：去换行，ASCII " 转全角 “”
  assert.equal(sanitizeProjectName('  Q4 "Launch"\nPlan  '), 'Q4 “Launch” Plan');
  assert.throws(() => sanitizeProjectName('   '), /1 至 100/);
  assert.throws(() => sanitizeProjectName('a'.repeat(101)), /1 至 100/);

  // 安全 slug
  const zhSlug = buildManagedSlug('年度营销总排期');
  assert.match(zhSlug, /^proj-[a-f0-9]{8}$/);
  const asciiSlug = buildManagedSlug('Q4 "Launch" Plan');
  assert.match(asciiSlug, /^q4-launch-plan-[a-f0-9]{8}$/);
  assert.throws(() => buildManagedSlug('ok', '../escape'), /目录名/);

  // assertInside 路径穿越、符号链接与 Windows 大小写安全校验
  const base = await mkdtemp(join(tmpdir(), 'm32-inside-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const insideDir = join(base, 'SubDir');
  const outsideDir = join(tmpdir(), `m32-outside-${Date.now()}`);
  await mkdir(insideDir, { recursive: true });
  await mkdir(outsideDir, { recursive: true });
  t.after(() => rm(outsideDir, { recursive: true, force: true }));

  const insideFile = join(insideDir, 'plan.md');
  await writeFile(insideFile, 'ok');
  assert.ok(assertInside(base, insideFile));
  if (process.platform === 'win32') {
    assert.ok(assertInside(base.toLowerCase(), insideFile.toUpperCase()), 'Windows 应忽略路径大小写');
  }
  assert.throws(() => assertInside(base, join(base, '..', 'sibling')), /位于项目目录内/);
  const linkDir = join(base, 'escape-link');
  symlinkSync(outsideDir, linkDir, process.platform === 'win32' ? 'junction' : 'dir');
  assert.throws(() => assertInside(base, join(linkDir, 'plan.md')), /位于项目目录内/);
});

test('T-151: workspaces.json concurrent multi-process writes preserve every registration under withPlanLock', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'm32-lock-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const managedHome = join(dir, 'home');
  const workerScript = join(dir, 'worker.mjs');
  const workspacesModuleUrl = new URL('../server/workspaces.mjs', import.meta.url).href;
  await writeFile(workerScript, `
    import { createWorkspaces } from ${JSON.stringify(workspacesModuleUrl)};
    const idx = process.argv[2];
    const ws = createWorkspaces(${JSON.stringify(resolve('.'))}, {
      configRoot: ${JSON.stringify(managedHome)},
      managedRoot: ${JSON.stringify(managedHome)},
    });
    const md = \`---
project: 并发项目-\${idx}
milestones:
  - id: M1
    name: 阶段一
    due: 2026-12-30
tasks:
  - id: T-1
    title: 并发任务-\${idx}
    owner: alice
    milestone: M1
    start: 2026-12-20
    end: 2026-12-22
    deps: []
    status: todo
    progress: 0
    actualStart: null
    actualEnd: null
---
\`;
    ws.createManaged({ name: '并发项目-' + idx, markdown: md });
  `, 'utf8');

  const count = 6;
  await Promise.all(Array.from({ length: count }, (_, i) => new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, [workerScript, String(i + 1)], { stdio: 'pipe' });
    let err = '';
    child.stderr.on('data', (d) => { err += d.toString(); });
    child.on('exit', (code) => (code === 0 ? resolvePromise() : reject(new Error(`worker ${i + 1} failed (${code}): ${err}`))));
  })));

  const ws = createWorkspaces(resolve('.'), { configRoot: managedHome, managedRoot: managedHome });
  const registry = ws.read();
  for (let i = 1; i <= count; i += 1) {
    assert.ok(registry.projects.some((p) => p.name === `并发项目-${i}`), `并发项目-${i} 必须成功保留在 workspaces.json 中`);
  }
});

test('T-151: create-managed (blank/import/dryRun/409/calendar), /api/plan/validate, and orphan scan/recover', async (t) => {
  const { base, managedHome } = await startCockpitServer(t);

  // 1. dryRun: true 执行往返校验且零磁盘写入
  const dryRes = await fetch(`${base}/api/projects/create-managed`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      name: '试运行 "预览" 项目',
      starter: 'blank',
      startDate: '2026-12-21',
      dryRun: true,
    }),
  });
  assert.equal(dryRes.status, 200);
  const dryBody = await dryRes.json();
  assert.equal(dryBody.ok, true);
  assert.equal(dryBody.valid, true);
  assert.equal(dryBody.normalizedPlan.project, '试运行 “预览” 项目');
  assert.equal(existsSync(join(managedHome, 'projects')), false, 'dryRun 必须零磁盘写入');

  // 2. 正式创建 blank 托管项目，使用干净默认日历（绝不误借默认项目的 6h/节假日日历）
  const createBlank = await fetch(`${base}/api/projects/create-managed`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      name: '2027 渠道增长计划',
      starter: 'blank',
      startDate: '2026-12-21',
    }),
  });
  assert.equal(createBlank.status, 200);
  const blankBody = await createBlank.json();
  assert.equal(blankBody.ok, true);
  assert.ok(blankBody.project.repoRoot.startsWith(realpathSync(join(managedHome, 'projects'))));
  assert.equal(existsSync(blankBody.planPath), true);
  const blankCap = JSON.parse(readFileSync(join(blankBody.project.repoRoot, 'plan', 'capacity.json'), 'utf8'));
  assert.equal(blankCap.hoursPerDay, 8);
  assert.equal(blankCap.excludeWeekends, true);
  assert.deepEqual(blankCap.holidays, []);
  assert.deepEqual(blankCap.workdays, []);

  // 3. 同名再次创建 -> 原子 mkdirSync 抢占冲突返回 409，原文件完好
  const dupRes = await fetch(`${base}/api/projects/create-managed`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: '2027 渠道增长计划', starter: 'blank', startDate: '2026-12-21' }),
  });
  assert.equal(dupRes.status, 409);
  assert.equal((await dupRes.json()).code, 'PROJECT_EXISTS');
  assert.equal(existsSync(blankBody.planPath), true);

  // 4. import 模式带独立自定义 calendar 与双引号清洗
  const importRes = await fetch(`${base}/api/projects/create-managed`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      name: '导入 "重点" 项目',
      starter: 'import',
      initialPlan: {
        milestones: [{ id: 'M1', name: '启动 "一期"', due: '2027-01-15' }],
        tasks: [{
          id: 'T-1',
          title: '客户 "访谈"\n纪要',
          owner: '林琳',
          milestone: 'M1',
          start: '2027-01-04',
          end: '2027-01-08',
          deps: [],
        }],
      },
      calendar: {
        hoursPerDay: 7.5,
        excludeWeekends: true,
        holidays: ['2027-01-01'],
        workdays: [],
      },
    }),
  });
  assert.equal(importRes.status, 200);
  const importBody = await importRes.json();
  assert.equal(importBody.ok, true);
  const importCap = JSON.parse(readFileSync(join(importBody.project.repoRoot, 'plan', 'capacity.json'), 'utf8'));
  assert.equal(importCap.hoursPerDay, 7.5);
  assert.deepEqual(importCap.holidays, ['2027-01-01']);
  const importMd = readFileSync(importBody.planPath, 'utf8');
  assert.match(importMd, /客户 “访谈” 纪要/);

  // 5. POST /api/plan/validate 位于 ?project= 解析之前，即使携带不存在 project 也能校验
  const valOk = await fetch(`${base}/api/plan/validate?project=nonexistent-id`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      project: '校验草稿',
      milestones: [{ id: 'M1', name: '阶段一', due: '2027-01-10' }],
      tasks: [{ id: 'T-1', title: '任务一', start: '2027-01-02', end: '2027-01-05' }],
    }),
  });
  assert.equal(valOk.status, 200);
  const valOkBody = await valOk.json();
  assert.equal(valOkBody.valid, true);
  assert.equal(valOkBody.normalizedPlan.tasks[0].owner, 'unassigned');

  const valBad = await fetch(`${base}/api/plan/validate`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      project: '坏草稿',
      milestones: [{ id: 'M1', name: '阶段一', due: '2027-01-10' }],
      tasks: [{ id: 'BAD-1', title: '非法编号', start: '2027-01-08', end: '2027-01-02' }],
    }),
  });
  assert.equal(valBad.status, 200);
  const valBadBody = await valBad.json();
  assert.equal(valBadBody.valid, false);
  assert.ok(valBadBody.errors.length >= 2);

  // 6. 孤儿托管项目扫描与一键恢复
  const orphanDir = join(managedHome, 'projects', 'orphan-plan-2027', 'plan');
  mkdirSync(orphanDir, { recursive: true });
  writeFileSync(join(orphanDir, 'plan.md'), `---
project: 遗失待恢复项目
milestones:
  - id: M1
    name: 阶段一
    due: 2027-02-01
tasks:
  - id: T-1
    title: 恢复验证任务
    owner: alice
    milestone: M1
    start: 2027-01-10
    end: 2027-01-12
    deps: []
    status: todo
    progress: 0
    actualStart: null
    actualEnd: null
---
`, 'utf8');
  // 放入一个损坏孤儿目录，验证扫描自动忽略它
  const brokenOrphan = join(managedHome, 'projects', 'broken-orphan', 'plan');
  mkdirSync(brokenOrphan, { recursive: true });
  writeFileSync(join(brokenOrphan, 'plan.md'), 'not valid yaml', 'utf8');

  const orphansRes = await (await fetch(`${base}/api/projects/orphans`)).json();
  assert.equal(orphansRes.ok, true);
  assert.equal(orphansRes.orphans.length, 1);
  assert.equal(orphansRes.orphans[0].slug, 'orphan-plan-2027');
  assert.equal(orphansRes.orphans[0].name, '遗失待恢复项目');

  const standaloneScan = scanOrphanManagedProjects({ managedRoot: managedHome, registeredProjects: [] });
  assert.ok(standaloneScan.some((item) => item.slug === 'orphan-plan-2027'));

  const recoverRes = await fetch(`${base}/api/projects/recover-managed`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ slug: 'orphan-plan-2027' }),
  });
  assert.equal(recoverRes.status, 200);
  const recoverBody = await recoverRes.json();
  assert.equal(recoverBody.ok, true);
  assert.equal(recoverBody.project.name, '遗失待恢复项目');

  const orphansAfter = await (await fetch(`${base}/api/projects/orphans`)).json();
  assert.equal(orphansAfter.orphans.length, 0);
});

test('T-151: demoMode returns 403 DEMO_READ_ONLY on managed creation/recovery without writing to disk', async (t) => {
  const { base, managedHome } = await startCockpitServer(t, { demoMode: true });
  const res = await fetch(`${base}/api/projects/create-managed`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: '演示不可落盘项目', starter: 'blank' }),
  });
  assert.equal(res.status, 403);
  const body = await res.json();
  assert.equal(body.code, 'DEMO_READ_ONLY');
  assert.equal(existsSync(join(managedHome, 'projects')), false);

  const recRes = await fetch(`${base}/api/projects/recover-managed`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ slug: 'any-slug' }),
  });
  assert.equal(recRes.status, 403);
  assert.equal((await recRes.json()).code, 'DEMO_READ_ONLY');
});

test('T-151: GET /api/plan distinguishes PLAN_MISSING vs PLAN_PARSE_ERROR and prevents parent dotfiles Git false positive', async (t) => {
  // 1. PLAN_MISSING
  const missingSrv = await startCockpitServer(t, { withDefaultPlan: false });
  const missingPlan = await (await fetch(`${missingSrv.base}/api/plan`)).json();
  assert.equal(missingPlan.code, 'PLAN_MISSING');
  assert.ok(missingPlan.errors.length > 0);
  assert.equal(missingPlan.hasGit, false);

  // 2. PLAN_PARSE_ERROR (corrupt YAML and invalid task)
  await writeFile(join(missingSrv.root, 'plan', 'plan.md'), '---\ninvalid: [broken\n---\n', 'utf8');
  const parseErrPlan = await (await fetch(`${missingSrv.base}/api/plan`)).json();
  assert.equal(parseErrPlan.code, 'PLAN_PARSE_ERROR');
  assert.ok(parseErrPlan.errors.length > 0);

  await writeFile(join(missingSrv.root, 'plan', 'plan.md'), `---
project: 校验异常计划
milestones:
  - id: M1
    name: M1
    due: 2026-12-30
tasks:
  - id: T-1
    title: 坏进度
    owner: alice
    milestone: M1
    start: 2026-12-20
    end: 2026-12-22
    deps: []
    status: todo
    progress: 80
    actualStart: null
    actualEnd: null
---
`, 'utf8');
  const valErrPlan = await (await fetch(`${missingSrv.base}/api/plan`)).json();
  assert.equal(valErrPlan.code, 'PLAN_PARSE_ERROR');
  assert.ok(valErrPlan.errors.length > 0);

  // 3. 父目录存在 .git dotfiles 仓时，子托管目录不得被误判为 hasGit: true
  const dotfilesRoot = await mkdtemp(join(tmpdir(), 'm32-dotfiles-'));
  t.after(() => rm(dotfilesRoot, { recursive: true, force: true }));
  execFileSync('git', ['init'], { cwd: dotfilesRoot, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dotfilesRoot, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: dotfilesRoot, stdio: 'ignore' });
  await writeFile(join(dotfilesRoot, '.bashrc'), 'export PATH=$PATH\n');
  execFileSync('git', ['add', '.bashrc'], { cwd: dotfilesRoot, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'chore: dotfiles T-1 50%'], { cwd: dotfilesRoot, stdio: 'ignore' });

  const nestedHome = join(dotfilesRoot, '.task-cockpit');
  const childSrv = await startCockpitServer(t, { homeDir: nestedHome });
  const created = await (await fetch(`${childSrv.base}/api/projects/create-managed`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: '嵌套于dotfiles下的纯业务计划', starter: 'blank', startDate: '2026-12-21' }),
  })).json();
  assert.equal(created.ok, true);

  assert.equal(isOwnGitRepo(dotfilesRoot), true, '父级 dotfiles 仓本身应识别为 Git 仓库');
  assert.equal(isOwnGitRepo(created.project.repoRoot), false, '子托管目录绝不应向上追溯到父级 dotfiles Git 仓');
  assert.deepEqual(readGitCommits(created.project.repoRoot), []);

  const childPlan = await (await fetch(`${childSrv.base}/api/plan?project=${encodeURIComponent(created.project.id)}`)).json();
  assert.equal(childPlan.hasGit, false);
  assert.deepEqual(childPlan.commits, {});
});

test('T-151: business mode helpers, UI noise reduction, forced HITL visibility, claim lock guard, onboarding & i18n', async (t) => {
  // 1. 纯函数判定验证
  assert.equal(detectWorkspaceMode({ hasGit: false, activeClaimCount: 0, pendingDecisionCount: 0 }), 'business');
  assert.equal(detectWorkspaceMode({ hasGit: true, activeClaimCount: 0, pendingDecisionCount: 0 }), 'dev');
  assert.equal(detectWorkspaceMode({ hasGit: false, activeClaimCount: 1, pendingDecisionCount: 0 }), 'dev');
  assert.equal(detectWorkspaceMode({ hasGit: false, activeClaimCount: 0, pendingDecisionCount: 1 }), 'dev');
  assert.equal(detectWorkspaceMode({ hasGit: true, savedMode: 'business' }), 'business');
  assert.equal(canForceOverrideClaims('business', true), false, 'business 模式永不允许 forceOverrideClaims');
  assert.equal(canForceOverrideClaims('dev', true), true);
  assert.equal(shouldShowDecisionHud({ hasPlan: true, workspaceMode: 'business', pendingCount: 0 }), false);
  assert.equal(shouldShowDecisionHud({ hasPlan: true, workspaceMode: 'business', pendingCount: 1 }), true, '有待办 HITL 决策时业务模式必须强制显示');

  // 2. 前端 DOM 端到端行为验证（空态引导 / 损坏报错保留 / 业务模式降噪 / 永不发送 forceOverrideClaims / HITL 强制可见）
  const saved = {
    document: globalThis.document,
    fetch: globalThis.fetch,
    EventSource: globalThis.EventSource,
    setInterval: globalThis.setInterval,
    localStorage: globalThis.localStorage,
  };
  t.after(() => Object.assign(globalThis, saved));

  const elements = new Map();
  const makeEl = (id) => {
    const listeners = {};
    const classes = new Set();
    return {
      id,
      value: '',
      checked: false,
      hidden: false,
      disabled: false,
      open: false,
      innerHTML: '',
      textContent: '',
      className: '',
      options: [],
      add(opt) { this.options.push(opt); },
      dataset: {},
      classList: {
        toggle(cls, force) {
          const next = force === undefined ? !classes.has(cls) : Boolean(force);
          if (next) classes.add(cls); else classes.delete(cls);
          return next;
        },
        add(cls) { classes.add(cls); },
        remove(cls) { classes.delete(cls); },
        contains: (cls) => classes.has(cls),
      },
      setAttribute(k, v) { this[`attr:${k}`] = String(v); },
      removeAttribute(k) { delete this[`attr:${k}`]; },
      focus() {},
      listeners,
      addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
      dispatch(type, ev = {}) {
        const event = { preventDefault() {}, target: this, ...ev };
        if (event.target && !event.target.closest) event.target.closest = () => null;
        return Promise.all((listeners[type] || []).map((fn) => fn(event)));
      },
      showModal() { this.open = true; },
      close() { this.open = false; },
    };
  };
  const docListeners = {};
  const agentPresetBtn = makeEl('agentPresetMock');
  const bodyClasses = new Set();
  globalThis.document = {
    body: {
      dataset: {},
      classList: {
        add(c) { bodyClasses.add(c); },
        remove(c) { bodyClasses.delete(c); },
        contains: (c) => bodyClasses.has(c),
      },
    },
    documentElement: {},
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, makeEl(id));
      return elements.get(id);
    },
    addEventListener(type, fn) { (docListeners[type] ||= []).push(fn); },
    querySelector(sel) {
      if (sel === '#teamPresetFilters [data-team-preset="agent"]') return agentPresetBtn;
      return null;
    },
    querySelectorAll() { return []; },
  };
  const storage = new Map();
  globalThis.localStorage = {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v)),
  };
  globalThis.setInterval = () => 0;
  globalThis.EventSource = class {
    addEventListener() {}
    close() {}
  };

  let planResponse = {
    code: 'PLAN_MISSING',
    hasGit: false,
    projectId: 'biz-proj',
    errors: ['找不到 plan/plan.md'],
  };
  let decisionsResponse = { decisions: [], summary: { pending: 0, resolved: 0, total: 0 } };
  let claimsResponse = { claims: {}, summary: { active: 0, stale: 0, orphaned: 0 }, roster: [], activityLog: [], auditLog: [] };
  const savePayloads = [];

  globalThis.fetch = async (url, opts = {}) => {
    if (url.startsWith('/api/plan/save') && opts.method === 'POST') {
      savePayloads.push(JSON.parse(opts.body));
      return {
        ok: false,
        status: 409,
        json: async () => ({
          code: 'ACTIVE_CLAIM_CONFLICT',
          message: '部分任务正处于活跃认领',
          conflicts: [{ id: 'T-1', actor: 'codex', leaseId: 'lease-1' }],
        }),
      };
    }
    if (url.startsWith('/api/plan')) {
      return { ok: true, status: 200, json: async () => planResponse };
    }
    if (url.startsWith('/api/projects/orphans')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          orphans: [{ slug: 'lost-plan', name: '待恢复计划', milestoneCount: 1, taskCount: 2 }],
        }),
      };
    }
    if (url === '/api/projects') {
      return {
        ok: true,
        status: 200,
        json: async () => ({ default: 'biz-proj', projects: [{ id: 'biz-proj', name: '业务项目', health: 'green', overall: 0, taskCount: 1 }] }),
      };
    }
    if (url.startsWith('/api/claims')) {
      return { ok: true, status: 200, json: async () => claimsResponse };
    }
    if (url.startsWith('/api/decisions')) {
      return { ok: true, status: 200, json: async () => decisionsResponse };
    }
    return { ok: true, status: 200, json: async () => ({}) };
  };

  await import(`../web/app.js?m32t151=${Date.now()}`);
  await delay(60);

  // 空态 PLAN_MISSING 展示 4 入口引导与孤儿提示，不显示红框校验报错
  assert.equal(elements.get('emptyOnboarding').hidden, false);
  assert.equal(elements.get('errors').hidden, true);
  assert.equal(elements.get('orphanProjectsBanner').hidden, false);
  assert.match(elements.get('orphanProjectsBanner').innerHTML, /待恢复计划/);

  // 切换到 PLAN_PARSE_ERROR：必须隐藏空态引导、保留报错视图
  planResponse = {
    code: 'PLAN_PARSE_ERROR',
    hasGit: false,
    projectId: 'biz-proj',
    errors: ['无法解析的行: broken'],
  };
  await elements.get('reset').dispatch('click');
  await delay(60);
  assert.equal(elements.get('emptyOnboarding').hidden, true);
  assert.equal(elements.get('errors').hidden, false);
  assert.match(elements.get('errors').innerHTML, /无法解析的行/);

  // 切换到合法无 Git 计划：自动进入 business 模式并隐藏技术控件
  planResponse = {
    projectId: 'biz-proj',
    hasGit: false,
    revision: 'rev-biz-1',
    data: {
      project: '业务项目',
      milestones: [{ id: 'M1', name: '第一阶段', due: '2027-01-10' }],
      tasks: [{
        id: 'T-1', title: '渠道启动', owner: 'alice', milestone: 'M1',
        start: '2027-01-02', end: '2027-01-05', deps: [], status: 'todo', progress: 0, actualStart: null, actualEnd: null,
      }],
    },
    errors: [],
  };
  await elements.get('reset').dispatch('click');
  await delay(60);
  assert.equal(globalThis.document.body.dataset.workspaceMode, 'business');
  assert.equal(elements.get('emptyOnboarding').hidden, true);
  assert.equal(elements.get('syncGit').hidden, true);
  assert.equal(elements.get('decisionHudBtn').hidden, true);
  assert.equal(elements.get('integrations').hidden, true);
  assert.equal(elements.get('capacityStoryPointsTh').hidden, true);
  assert.equal(agentPresetBtn.hidden, true);
  assert.equal(elements.get('manageOwnersBtn').textContent, '管理成员');

  // 手动锁死 business 模式后出现待办 HITL 决策：决策徽章必须强制可见
  storage.set(`${WORKSPACE_MODE_STORAGE_PREFIX}biz-proj`, 'business');
  decisionsResponse = {
    decisions: [{ id: 'DEC-1', taskId: 'T-1', status: 'pending', question: '确认方案' }],
    summary: { pending: 1, resolved: 0, total: 1 },
  };
  await elements.get('reset').dispatch('click');
  await delay(60);
  assert.equal(globalThis.document.body.dataset.workspaceMode, 'business');
  assert.equal(elements.get('decisionHudBtn').hidden, false, '存在待办 HITL 决策时即使在业务模式也必须强制可见');

  // 在业务模式下尝试强制覆盖认领锁保存：打开任务编辑弹窗并提交，请求体绝不可包含 forceOverrideClaims: true
  elements.get('plannerMode').checked = true;
  await elements.get('plannerMode').dispatch('change');
  await Promise.all((docListeners.click || []).map((fn) => fn({
    target: { closest: (sel) => (sel === '[data-quick-edit]' ? { dataset: { quickEdit: 'T-1' } } : null) },
  })));
  assert.equal(elements.get('taskDialog').open, true);
  assert.equal(elements.get('taskActorRow').hidden, true);
  assert.equal(elements.get('planForceOverrideClaimsRow').hidden, true);
  elements.get('planTaskTitle').value = '渠道启动(修改)';
  elements.get('planChangeReason').value = '调整标题';
  // 即使恶意强行勾选复选框，business 模式也绝不发送 forceOverrideClaims
  elements.get('planForceOverrideClaims').checked = true;
  await elements.get('taskForm').dispatch('submit');
  await delay(40);
  assert.equal(savePayloads.length, 1);
  assert.equal(Object.hasOwn(savePayloads[0], 'forceOverrideClaims'), false, 'business 模式绝不能发送 forceOverrideClaims');
  assert.equal(elements.get('planForceOverrideClaimsRow').hidden, true, '409 ACTIVE_CLAIM_CONFLICT 后 business 模式不得展示强制覆盖复选框');
  assert.match(elements.get('taskMessage').textContent, /业务规划模式不允许强制覆盖活跃认领/);

  // 切换到 dev 模式持久化与恢复控件，再切回 business
  await elements.get('workspaceModeSwitch').dispatch('click', {
    target: { closest: () => ({ dataset: { workspaceMode: 'dev' } }) },
  });
  assert.equal(storage.get(`${WORKSPACE_MODE_STORAGE_PREFIX}biz-proj`), 'dev');
  assert.equal(elements.get('syncGit').hidden, false);

  await elements.get('workspaceModeSwitch').dispatch('click', {
    target: { closest: () => ({ dataset: { workspaceMode: 'business' } }) },
  });
  assert.equal(storage.get(`${WORKSPACE_MODE_STORAGE_PREFIX}biz-proj`), 'business');
  assert.equal(elements.get('syncGit').hidden, true);
  assert.equal(elements.get('planForceOverrideClaims').checked, false);

  // 3. 双语映射覆盖验证（英文模式无中英混排，支持中英往返）
  const i18nCases = [
    ['切换工作模式', 'Switch workspace mode'],
    ['业务规划', 'Business'],
    ['研发协同', 'Dev'],
    ['新建或添加项目', 'New or Add Project'],
    ['立即创建托管计划', 'Create Managed Plan'],
    ['高级：关联本地已有文件夹', 'Advanced: Link Existing Local Folder'],
    ['开始你的项目计划', 'Start Your Project Plan'],
    ['从空白规划表开始', 'Start from Blank Plan'],
    ['导入 Excel / CSV 排期', 'Import Excel / CSV Schedule'],
    ['粘贴会议纪要 / 大纲', 'Paste Meeting Notes / Outline'],
    ['关联已有本地目录', 'Link Existing Folder'],
    ['发现 2 个未注册的本机托管计划', 'Found 2 unregistered local managed plan(s)'],
    ['1 阶段 · 3 任务', '1 stages · 3 tasks'],
    ['一键恢复', 'Restore'],
    ['管理成员', 'Manage Members'],
    ['演示沙盒模式不支持创建托管项目', 'Demo sandbox mode is read-only and cannot create managed projects.'],
  ];
  for (const [zh, en] of i18nCases) {
    const out = translatePhrase(zh);
    assert.equal(out, en, `i18n translation mismatch for "${zh}"`);
    assert.doesNotMatch(out, /[\u4e00-\u9fff]/, `EN translation must not contain Chinese: ${out}`);
  }
  const makeText = (val) => ({ nodeType: 3, nodeValue: val });
  const makeDomEl = (tag, attrs = {}, children = []) => ({
    nodeType: 1,
    tagName: tag.toUpperCase(),
    attrs: { ...attrs },
    childNodes: children,
    getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null; },
    setAttribute(k, v) { this.attrs[k] = String(v); },
  });
  const modeBtn = makeDomEl('button', { title: '精简研发技术控件，专注业务排期与里程碑管理' }, [makeText('业务规划')]);
  const rootEl = makeDomEl('div', {}, [modeBtn]);
  translateDomTree(rootEl, 'en');
  assert.equal(modeBtn.childNodes[0].nodeValue, 'Business');
  assert.doesNotMatch(modeBtn.getAttribute('title'), /[\u4e00-\u9fff]/);
  translateDomTree(rootEl, 'zh');
  assert.equal(modeBtn.childNodes[0].nodeValue, '业务规划');
  assert.equal(modeBtn.getAttribute('title'), '精简研发技术控件，专注业务排期与里程碑管理');

  // 4. 离线导出与 Live Demo 隔离红线
  for (const file of ['server/exporter.mjs', 'scripts/build-live-demo.mjs']) {
    const src = readFileSync(resolve(file), 'utf8');
    assert.ok(!src.includes('create-managed'), `${file} 不得包含 create-managed`);
    assert.ok(!src.includes('/api/import'), `${file} 不得包含 /api/import`);
    assert.ok(!src.includes('/api/update'), `${file} 不得包含 /api/update`);
  }
});
