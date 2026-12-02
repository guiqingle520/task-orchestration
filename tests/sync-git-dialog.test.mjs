import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { execFileSync, spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { claimsPath } from '../server/claims.mjs';

const SAMPLE_PLAN = `---
project: sync-git-demo
milestones:
  - id: M1
    name: Core
    due: 2026-12-10
tasks:
  - id: T-1
    title: Build API Layer
    owner: alice
    milestone: M1
    start: 2026-12-01
    end: 2026-12-03
    deps: []
    status: todo
    progress: 0
    actualStart: null
    actualEnd: null
  - id: T-2
    title: Add Frontend Dialog
    owner: bob
    milestone: M1
    start: 2026-12-02
    end: 2026-12-04
    deps: [T-1]
    status: doing
    progress: 40
    actualStart: 2026-12-02
    actualEnd: null
  - id: T-3
    title: Locked Task
    owner: codex
    milestone: M1
    start: 2026-12-02
    end: 2026-12-05
    deps: []
    status: todo
    progress: 0
    actualStart: null
    actualEnd: null
---
`;

test('POST /api/sync-git?dryRun=1 previews task diffs and commits without modifying disk files', { timeout: 25000 }, async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'sync-git-dryrun-'));
  for (const path of ['server', 'scripts', 'web', 'package.json']) {
    await cp(resolve(path), join(root, path), { recursive: true });
  }
  await mkdir(join(root, 'plan'), { recursive: true });
  const planFile = join(root, 'plan', 'plan.md');
  await writeFile(planFile, SAMPLE_PLAN, 'utf8');

  const git = (args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: 'pipe' });
  git(['init']);
  git(['config', 'user.name', 'Tester']);
  git(['config', 'user.email', 'tester@example.com']);
  git(['add', 'plan/plan.md']);
  git(['commit', '-m', 'chore: init plan', '--date', '2026-12-01T10:00:00+08:00']);
  await writeFile(join(root, 'work.txt'), 'step 1\n', 'utf8');
  git(['add', 'work.txt']);
  git(['commit', '-m', 'T-1 60% 实现核心', '--date', '2026-12-02T10:00:00+08:00']);
  await writeFile(join(root, 'work.txt'), 'step 2\n', 'utf8');
  git(['add', 'work.txt']);
  git(['commit', '-m', 'done T-2', '--date', '2026-12-02T11:00:00+08:00']);
  await writeFile(join(root, 'work.txt'), 'step 3\n', 'utf8');
  git(['add', 'work.txt']);
  git(['commit', '-m', 'T-3 80%', '--date', '2026-12-02T12:00:00+08:00']);

  const socket = createServer();
  await new Promise((resolveListen) => socket.listen(0, '127.0.0.1', resolveListen));
  const port = socket.address().port;
  await new Promise((resolveClose) => socket.close(resolveClose));
  const child = spawn(process.execPath, ['server/server.mjs'], {
    cwd: root,
    env: { ...process.env, PORT: String(port), TASK_COCKPIT_HOME: join(root, '.home') },
  });
  t.after(async () => {
    child.kill();
    if (child.exitCode === null && child.signalCode === null) await new Promise((r) => child.once('exit', r));
    await rm(root, { recursive: true, force: true });
  });

  const base = `http://127.0.0.1:${port}`;
  let ready = false;
  for (let i = 0; i < 50; i++) {
    try {
      const res = await fetch(`${base}/api/plan`);
      if (res.ok) { ready = true; break; }
    } catch { /* wait */ }
    await delay(100);
  }
  assert.ok(ready, 'server started');

  // Claim T-3 so sync-git must skip it
  const claimRes = await (await fetch(`${base}/api/claims`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'claim', id: 'T-3', actor: 'codex', actorKind: 'agent', ttlMinutes: 30 }),
  })).json();
  assert.equal(claimRes.ok, true);
  const leaseId = claimRes.claim.leaseId;

  const claimsBefore = await readFile(claimsPath(planFile), 'utf8');
  const planBefore = await readFile(planFile, 'utf8');

  const preview = await (await fetch(`${base}/api/sync-git?dryRun=1`, { method: 'POST' })).json();
  assert.equal(preview.ok, true);
  assert.equal(preview.dryRun, true);
  assert.equal(preview.matchedCommits, 3);
  assert.deepEqual(preview.skippedLockedTasks, [{ id: 'T-3', actor: 'codex', leaseId }]);
  assert.equal(preview.changes.length, 2);

  const c1 = preview.changes.find((c) => c.id === 'T-1');
  assert.equal(c1.before.status, 'todo');
  assert.equal(c1.before.progress, 0);
  assert.equal(c1.after.status, 'doing');
  assert.equal(c1.after.progress, 60);
  assert.equal(c1.commits.length, 1);
  assert.match(c1.commits[0].subject, /T-1 60% 实现核心/);

  const c2 = preview.changes.find((c) => c.id === 'T-2');
  assert.equal(c2.before.status, 'doing');
  assert.equal(c2.after.status, 'done');
  assert.equal(c2.after.progress, 100);

  // Disk files untouched during dryRun
  assert.equal(await readFile(planFile, 'utf8'), planBefore);
  assert.equal(await readFile(claimsPath(planFile), 'utf8'), claimsBefore);

  // Confirm execution actually writes T-1 and T-2, skipping T-3
  const applied = await (await fetch(`${base}/api/sync-git`, { method: 'POST' })).json();
  assert.equal(applied.ok, true);
  assert.equal(applied.dryRun, false);
  assert.equal(applied.changes.length, 2);
  assert.deepEqual(applied.skippedLockedTasks, [{ id: 'T-3', actor: 'codex', leaseId }]);

  const planAfter = await readFile(planFile, 'utf8');
  assert.notEqual(planAfter, planBefore);
  assert.match(planAfter, /progress:\s*60/);
  assert.match(planAfter, /status:\s*done/);

  // Re-running dryRun now reports zero pending changes while still listing locked skip
  const previewAfter = await (await fetch(`${base}/api/sync-git?dryRun=1`, { method: 'POST' })).json();
  assert.equal(previewAfter.ok, true);
  assert.deepEqual(previewAfter.changes, []);
  assert.deepEqual(previewAfter.skippedLockedTasks, [{ id: 'T-3', actor: 'codex', leaseId }]);
});

test('Frontend #syncGit opens preview dialog, confirms sync with Toast, and handles empty preview', async (t) => {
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
      dataset: {},
      classList: {
        toggle(c, force) { if (force === undefined) { classes.has(c) ? classes.delete(c) : classes.add(c); } else if (force) classes.add(c); else classes.delete(c); },
        add(c) { classes.add(c); },
        remove(c) { classes.delete(c); },
        contains(c) { return classes.has(c); },
      },
      setAttribute() {},
      removeAttribute() {},
      focus() {},
      listeners,
      addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
      dispatch(type, ev = {}) {
        const event = { preventDefault() {}, target: this, ...ev };
        if (event.target && !event.target.closest) event.target.closest = () => null;
        return Promise.all((listeners[type] || []).map((fn) => fn(event)));
      },
      querySelector() { return null; },
      querySelectorAll() { return []; },
      showModal() { this.open = true; },
      close() { this.open = false; },
    };
  };

  globalThis.document = {
    body: { dataset: {}, classList: { add() {}, remove() {}, contains: () => false } },
    documentElement: {},
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, makeEl(id));
      return elements.get(id);
    },
    addEventListener() {},
    querySelector() { return null; },
    querySelectorAll() { return []; },
  };
  globalThis.localStorage = { getItem: () => null, setItem() {} };
  globalThis.setInterval = () => 0;
  globalThis.EventSource = class { addEventListener() {} close() {} };

  let syncMode = 'has-changes';
  const calls = [];
  globalThis.fetch = async (url, opts = {}) => {
    calls.push({ url, method: opts.method || 'GET' });
    if (url.startsWith('/api/sync-git') && opts.method === 'POST') {
      const isDryRun = url.includes('dryRun=1');
      if (syncMode === 'empty') {
        return {
          ok: true,
          json: async () => ({
            ok: true,
            dryRun: isDryRun,
            matchedCommits: 1,
            changes: [],
            touched: [],
            skippedLockedTasks: [],
          }),
        };
      }
      return {
        ok: true,
        json: async () => ({
          ok: true,
          dryRun: isDryRun,
          matchedCommits: 2,
          changes: [
            {
              id: 'T-1',
              title: 'Build API Layer',
              before: { status: 'todo', progress: 0, actualStart: null, actualEnd: null },
              after: { status: 'doing', progress: 60, actualStart: '2026-12-02', actualEnd: null },
              commits: [{ hash: 'abc1234', date: '2026-12-02', subject: 'feat(T-1): 60% 实现核心' }],
            },
          ],
          touched: ['T-1@abc1234'],
          skippedLockedTasks: [{ id: 'T-3', actor: 'codex', leaseId: 'lease-1' }],
        }),
      };
    }
    if (url.startsWith('/api/decisions')) {
      return { ok: true, json: async () => ({ projectId: 'default', decisions: [], summary: { pending: 0, resolved: 0, total: 0 } }) };
    }
    if (url.startsWith('/api/plan')) {
      return {
        ok: true,
        json: async () => ({
          projectId: 'default',
          revision: 'rev-1',
          data: {
            project: 'sync-git-demo',
            milestones: [{ id: 'M1', name: 'Core', due: '2026-12-10' }],
            tasks: [
              { id: 'T-1', title: 'Build API Layer', owner: 'alice', milestone: 'M1', start: '2026-12-01', end: '2026-12-03', deps: [], status: 'todo', progress: 0, actualStart: null, actualEnd: null },
              { id: 'T-3', title: 'Locked Task', owner: 'codex', milestone: 'M1', start: '2026-12-02', end: '2026-12-05', deps: [], status: 'todo', progress: 0, actualStart: null, actualEnd: null },
            ],
          },
          errors: [],
        }),
      };
    }
    if (url === '/api/projects') {
      return { ok: true, json: async () => ({ default: 'default', projects: [{ id: 'default', name: 'sync-git-demo', health: 'green', overall: 0, taskCount: 2 }] }) };
    }
    return { ok: true, json: async () => ({}) };
  };

  await import(`../web/app.js?syncgit=${Date.now()}`);
  await delay(60);

  // 1. Click #syncGit -> opens dialog with dryRun preview
  await elements.get('syncGit').dispatch('click');
  await delay(20);

  assert.equal(elements.get('syncGitDialog').open, true);
  assert.ok(calls.some((c) => c.method === 'POST' && c.url.includes('/api/sync-git?dryRun=1')));
  assert.match(elements.get('syncGitSummary').textContent, /预计更新 1 项任务/);
  assert.match(elements.get('syncGitSummary').textContent, /跳过 1 项活跃认领任务/);
  assert.match(elements.get('syncGitBody').innerHTML, /Build API Layer/);
  assert.match(elements.get('syncGitBody').innerHTML, /进行中 60%/);
  assert.match(elements.get('syncGitBody').innerHTML, /abc1234/);
  assert.match(elements.get('syncGitBody').innerHTML, /codex/);
  assert.equal(elements.get('confirmSyncGit').disabled, false);
  assert.match(elements.get('confirmSyncGit').textContent, /确认同步（更新 1 项）/);

  // 2. Confirm sync -> calls POST /api/sync-git (no dryRun), pushes Toast, closes dialog
  await elements.get('confirmSyncGit').dispatch('click');
  await delay(30);

  assert.ok(calls.some((c) => c.method === 'POST' && !c.url.includes('dryRun=')));
  assert.equal(elements.get('syncGitDialog').open, false);
  assert.match(elements.get('updated').textContent, /已同步: T-1@abc1234/);
  assert.match(elements.get('toastStack').innerHTML, /Git 同步完成（更新 1 项）/);

  // 3. Empty preview -> confirmSyncGit stays disabled with commit syntax hint
  syncMode = 'empty';
  await elements.get('syncGit').dispatch('click');
  await delay(20);

  assert.equal(elements.get('syncGitDialog').open, true);
  assert.equal(elements.get('confirmSyncGit').disabled, true);
  assert.equal(elements.get('confirmSyncGit').textContent, '无待同步变更');
  assert.match(elements.get('syncGitBody').innerHTML, /Commit 写法示例/);
});
