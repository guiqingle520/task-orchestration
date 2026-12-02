import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import {
  decisionsPath, getDecisionSnapshot, listDecisionsSnapshot,
  nextActionFor, requestDecision, resolveDecision,
} from '../server/decisions.mjs';
import { createMcpService } from '../server/mcp.mjs';
import { diffExternalDecisionUpdates, installToastHost } from '../web/toast.js';

const BASE_PLAN = `---
project: hitl-demo
milestones:
  - id: M1
    name: Core
    due: 2026-12-10
tasks:
  - id: T-1
    title: Build Auth Layer
    owner: claude-code
    milestone: M1
    start: 2026-12-01
    end: 2026-12-03
    deps: []
    status: doing
    progress: 50
    actualStart: 2026-12-01
    actualEnd: null
  - id: T-2
    title: Drop Legacy Table
    owner: codex
    milestone: M1
    start: 2026-12-03
    end: 2026-12-05
    deps: [T-1]
    status: blocked
    progress: 20
    actualStart: 2026-12-03
    actualEnd: null
---
`;

test('decisions sidecar lifecycle, validation, conflict guard, and project isolation', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'hitl-unit-'));
  t.after(() => rm(root, { recursive: true, force: true }));

  const projA = { id: 'proj-a', repoRoot: join(root, 'a'), planPath: join(root, 'a', 'plan', 'plan.md') };
  const projB = { id: 'proj-b', repoRoot: join(root, 'b'), planPath: join(root, 'b', 'plan', 'plan.md') };
  await mkdir(join(projA.repoRoot, 'plan'), { recursive: true });
  await mkdir(join(projB.repoRoot, 'plan'), { recursive: true });
  await writeFile(projA.planPath, BASE_PLAN, 'utf8');
  await writeFile(projB.planPath, BASE_PLAN.replace('hitl-demo', 'other-proj'), 'utf8');

  assert.equal(decisionsPath(projA.planPath).endsWith('decisions.json'), true);
  assert.deepEqual(listDecisionsSnapshot(projA).summary, { pending: 0, resolved: 0, total: 0 });

  assert.throws(() => requestDecision(projA, { actor: 'claude-code', question: 'Missing options', kind: 'choice' }), { status: 400 });
  assert.throws(() => requestDecision(projA, { actor: 'claude-code', question: 'Missing task', taskId: 'T-999', kind: 'approval' }), { status: 404 });

  const req1 = requestDecision(projA, {
    actor: 'claude-code',
    taskId: 'T-1',
    kind: 'choice',
    risk: 'normal',
    question: 'Choose OAuth session backend',
    context: 'Need multi-region logout support.',
    options: [
      { id: 'opt-jwt', label: 'Stateless JWT', desc: 'Zero Redis dependency' },
      { id: 'opt-redis', label: 'Redis Session Store', desc: 'Instant revocation' },
    ],
    filesTouched: ['server/auth.mjs', 'docs/AUTH.md'],
  }, Date.parse('2026-12-01T10:00:00Z'));

  assert.equal(req1.decision.id, 'DEC-1');
  assert.equal(req1.nextAction, 'WAIT_FOR_HUMAN');
  assert.equal(nextActionFor(req1.decision), 'WAIT_FOR_HUMAN');
  assert.deepEqual(req1.summary, { pending: 1, resolved: 0, total: 1 });

  // Project B remains isolated
  assert.equal(listDecisionsSnapshot(projB).decisions.length, 0);

  // Choice approval requires valid selectedOption
  assert.throws(() => resolveDecision(projA, { id: 'DEC-1', resolution: 'approved' }), { status: 400 });
  assert.throws(() => resolveDecision(projA, { id: 'DEC-1', resolution: 'approved', selectedOption: 'invalid' }), { status: 400 });

  const resolved1 = resolveDecision(projA, {
    id: 'DEC-1',
    resolution: 'approved',
    selectedOption: 'opt-redis',
    humanNote: 'Use Redis with 15m TTL',
    resolvedBy: 'alice',
  }, Date.parse('2026-12-01T10:05:00Z'));

  assert.equal(resolved1.nextAction, 'RESUME_TASK');
  assert.equal(resolved1.decision.selectedOption, 'opt-redis');
  assert.equal(resolved1.decision.resolvedBy, 'alice');
  assert.deepEqual(resolved1.summary, { pending: 0, resolved: 1, total: 1 });

  // Double resolution is rejected with 409
  assert.throws(() => resolveDecision(projA, { id: 'DEC-1', resolution: 'rejected' }), { status: 409, code: 'DECISION_ALREADY_RESOLVED' });

  // Rejection yields STOP_AND_REVISE
  const req2 = requestDecision(projA, {
    actor: 'codex',
    taskId: 'T-2',
    kind: 'approval',
    risk: 'high',
    question: 'Approve dropping v1_tokens?',
  }, Date.parse('2026-12-01T10:10:00Z'));
  const rejected2 = resolveDecision(projA, {
    id: req2.decision.id,
    resolution: 'rejected',
    humanNote: 'Keep shadow table for 14 days first.',
  });
  assert.equal(rejected2.nextAction, 'STOP_AND_REVISE');
  const byTask = getDecisionSnapshot(projA, { taskId: 'T-2' });
  assert.equal(byTask.decision.id, 'DEC-2');
  assert.equal(byTask.nextAction, 'STOP_AND_REVISE');

  const input = { kind: 'input', taskId: 'T-2', actor: 'agent', question: 'Which date?' };
  const required = requestDecision(projA, input);
  const optional = requestDecision(projA, { ...input, blocking: false });
  assert.equal(optional.nextAction, 'RESUME_TASK');
  assert.equal(getDecisionSnapshot(projA, { decisionId: optional.decision.id }).nextAction, 'RESUME_TASK');
  assert.equal(getDecisionSnapshot(projA, { taskId: 'T-2' }).decision.id, required.decision.id);
  for (const [resolution, humanNote] of [['approved', ''], ['approved', 'Friday'], ['answered', '  ']]) {
    assert.throws(() => resolveDecision(projA, { id: required.decision.id, resolution, humanNote }), { status: 400 });
  }
  assert.equal(getDecisionSnapshot(projA, { decisionId: required.decision.id }).status, 'pending');
  assert.equal(resolveDecision(projA, { id: required.decision.id, resolution: 'rejected' }).nextAction, 'STOP_AND_REVISE');
});

test('MCP decision tools create, list, and fetch resolved decisions', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'hitl-mcp-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'plan'), { recursive: true });
  await writeFile(join(root, 'plan', 'plan.md'), BASE_PLAN, 'utf8');

  const mcp = createMcpService(root, { configRoot: root, defaultRepoRoot: root });
  const created = mcp.callTool('plan_request_decision', {
    actor: 'antigravity',
    taskId: 'T-1',
    kind: 'input',
    question: 'Provide webhook header name',
    filesTouched: ['server/webhooks.mjs'],
  });
  assert.equal(created.isError, undefined);
  assert.equal(created.structuredContent.decision.id, 'DEC-1');
  assert.equal(created.structuredContent.nextAction, 'WAIT_FOR_HUMAN');

  const pendingList = mcp.callTool('plan_list_decisions', { status: 'pending' });
  assert.equal(pendingList.structuredContent.decisions.length, 1);
  assert.equal(pendingList.structuredContent.summary.pending, 1);

  const beforeGet = mcp.callTool('plan_get_decision', { taskId: 'T-1' });
  assert.equal(beforeGet.structuredContent.nextAction, 'WAIT_FOR_HUMAN');

  resolveDecision({ id: 'default', planPath: join(root, 'plan', 'plan.md') }, {
    id: 'DEC-1',
    resolution: 'answered',
    humanNote: 'X-Cockpit-Signature-256',
  });

  const afterGet = mcp.callTool('plan_get_decision', { decisionId: 'DEC-1' });
  assert.equal(afterGet.structuredContent.status, 'answered');
  assert.equal(afterGet.structuredContent.humanNote, 'X-Cockpit-Signature-256');
  assert.equal(afterGet.structuredContent.nextAction, 'RESUME_TASK');
});

test('HTTP /api/decisions endpoints broadcast SSE events on create and resolve', { timeout: 20000 }, async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'hitl-http-'));
  for (const path of ['server', 'scripts', 'web', 'package.json']) {
    await cp(resolve(path), join(root, path), { recursive: true });
  }
  await mkdir(join(root, 'plan'), { recursive: true });
  await writeFile(join(root, 'plan', 'plan.md'), BASE_PLAN, 'utf8');

  const sock = createServer();
  await new Promise((res) => sock.listen(0, '127.0.0.1', res));
  const port = sock.address().port;
  await new Promise((res) => sock.close(res));

  const child = spawn(process.execPath, ['server/server.mjs'], {
    cwd: root,
    env: { ...process.env, PORT: String(port), TASK_COCKPIT_HOME: root },
  });
  const controller = new AbortController();
  t.after(async () => {
    controller.abort();
    child.kill();
    if (child.exitCode === null && child.signalCode === null) await new Promise((res) => child.once('exit', res));
    await rm(root, { recursive: true, force: true });
  });

  const base = `http://127.0.0.1:${port}`;
  let ready;
  for (let i = 0; i < 50; i++) {
    try { ready = await fetch(`${base}/api/decisions`); break; } catch { await delay(100); }
  }
  assert.equal(ready.status, 200);
  assert.deepEqual((await ready.json()).summary, { pending: 0, resolved: 0, total: 0 });

  const stream = await fetch(`${base}/api/events`, { signal: controller.signal });
  const reader = stream.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = '';
  async function nextEvent() {
    while (!buf.includes('\n\n')) {
      const { value, done } = await reader.read();
      assert.equal(done, false);
      buf += value;
    }
    const idx = buf.indexOf('\n\n');
    const frame = buf.slice(0, idx);
    buf = buf.slice(idx + 2);
    return frame;
  }
  assert.match(await nextEvent(), /connected/);

  const postRes = await fetch(`${base}/api/decisions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      actor: 'claude-code',
      taskId: 'T-1',
      kind: 'choice',
      question: 'Pick cache strategy',
      options: [{ id: 'a', label: 'Option A' }, { id: 'b', label: 'Option B' }],
    }),
  });
  assert.equal(postRes.status, 200);
  assert.match(await nextEvent(), /plan-change/);

  const list = await (await fetch(`${base}/api/decisions?status=pending`)).json();
  assert.equal(list.decisions.length, 1);

  const resolveRes = await fetch(`${base}/api/decisions/resolve`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id: 'DEC-1', resolution: 'approved', selectedOption: 'b', humanNote: 'Go with B' }),
  });
  assert.equal(resolveRes.status, 200);
  assert.equal((await resolveRes.json()).nextAction, 'RESUME_TASK');
  assert.match(await nextEvent(), /plan-change/);
});

test('Toast diffExternalDecisionUpdates and onOpenDecision callback work cleanly', () => {
  const updates = diffExternalDecisionUpdates(
    [],
    [
      { id: 'DEC-1', actor: 'claude-code', taskId: 'T-6', risk: 'high', status: 'pending', question: 'Drop table?' },
      { id: 'DEC-2', actor: 'codex', taskId: 'T-2', risk: 'normal', status: 'approved', question: 'Old' },
    ],
  );
  assert.equal(updates.length, 1);
  assert.equal(updates[0].decisionId, 'DEC-1');
  assert.equal(updates[0].tone, 'blocked');
  assert.equal(updates[0].actionLabel, '去裁决');

  let openedId = '';
  let listener;
  const container = {
    innerHTML: '',
    addEventListener(type, fn) { if (type === 'click') listener = fn; },
  };
  const host = installToastHost(container, { onOpenDecision: (id) => { openedId = id; }, autoHideMs: 0 });
  host.push(updates[0]);
  assert.match(container.innerHTML, /data-toast-decision="DEC-1"/);
  listener({
    target: {
      closest(sel) {
        if (sel === '[data-toast-decision]') return { dataset: { toastDecision: 'DEC-1', toastDismiss: 'toast-1' } };
        return null;
      },
    },
  });
  assert.equal(openedId, 'DEC-1');
});

test('Frontend HITL HUD, Today Actions group, Decision Dialog, and Time Machine isolation', async (t) => {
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

  const decisions = [
    {
      id: 'DEC-1',
      taskId: 'T-1',
      actor: 'claude-code',
      kind: 'choice',
      risk: 'high',
      question: 'Choose OAuth store',
      context: 'Multi-region requirement',
      options: [{ id: 'opt-redis', label: 'Redis', desc: 'Fast revoke' }],
      filesTouched: ['server/auth.mjs'],
      blocking: true,
      status: 'pending',
      selectedOption: null,
      humanNote: '',
      resolvedBy: null,
      createdAt: new Date(Date.now() - 120_000).toISOString(),
      resolvedAt: null,
    },
  ];
  const resolvePayloads = [];
  globalThis.fetch = async (url, opts = {}) => {
    if (url.startsWith('/api/decisions/resolve') && opts.method === 'POST') {
      const body = JSON.parse(opts.body);
      resolvePayloads.push(body);
      decisions[0].status = body.resolution;
      decisions[0].selectedOption = body.selectedOption;
      decisions[0].humanNote = body.humanNote;
      decisions[0].resolvedBy = body.resolvedBy;
      decisions[0].resolvedAt = new Date().toISOString();
      return { ok: true, json: async () => ({ ok: true, decision: decisions[0], nextAction: 'RESUME_TASK' }) };
    }
    if (url.startsWith('/api/decisions')) {
      const pending = decisions.filter((d) => d.status === 'pending').length;
      return { ok: true, json: async () => ({ projectId: 'default', decisions, summary: { pending, resolved: decisions.length - pending, total: decisions.length } }) };
    }
    if (url.startsWith('/api/plan')) {
      return {
        ok: true,
        json: async () => ({
          projectId: 'default',
          demoMode: true,
          revision: 'rev-1',
          data: {
            project: 'hitl-demo',
            milestones: [{ id: 'M1', name: 'Core', due: '2026-12-10' }],
            tasks: [{ id: 'T-1', title: 'Auth', owner: 'claude-code', milestone: 'M1', start: '2026-12-01', end: '2026-12-03', deps: [], status: 'doing', progress: 50, actualStart: '2026-12-01', actualEnd: null }],
          },
          errors: [],
        }),
      };
    }
    if (url.startsWith('/api/history')) {
      return { ok: true, json: async () => ({ projectId: 'default', commits: [{ hash: 'h1', shortHash: 'h1', date: '2026-12-01', author: 'alice', subject: 'init' }], frames: { h1: { data: { project: 'hitl-demo', milestones: [{ id: 'M1', name: 'Core', due: '2026-12-10' }], tasks: [{ id: 'T-1', title: 'Auth', owner: 'claude-code', milestone: 'M1', start: '2026-12-01', end: '2026-12-03', deps: [], status: 'todo', progress: 0, actualStart: null, actualEnd: null }] } } } }) };
    }
    if (url === '/api/projects') {
      return { ok: true, json: async () => ({ default: 'default', demoMode: true, projects: [{ id: 'default', name: 'hitl-demo', health: 'green', overall: 50, taskCount: 1 }] }) };
    }
    return { ok: true, json: async () => ({}) };
  };

  await import(`../web/app.js?hitl=${Date.now()}`);
  await delay(60);

  assert.equal(elements.get('demoBanner').hidden, false);
  assert.equal(elements.get('decisionHudBtn').hidden, false);
  assert.equal(elements.get('decisionHudBtn').classList.contains('has-pending'), true);
  assert.match(elements.get('decisionHudLabel').textContent, /1 待决策/);
  assert.equal(elements.get('todayHitlGroup').hidden, false);
  assert.match(elements.get('todayHitlList').innerHTML, /DEC-1/);

  // Open dialog and resolve decision
  await elements.get('decisionHudBtn').dispatch('click');
  assert.equal(elements.get('decisionDialog').open, true);
  assert.match(elements.get('decisionMcpPreview').textContent, /"nextAction": "RESUME_TASK"/);

  await elements.get('decisionDetail').dispatch('click', {
    target: { closest: (sel) => (sel === '#decisionApproveBtn' ? {} : null) },
  });
  await delay(30);
  assert.equal(resolvePayloads.length, 1);
  assert.equal(resolvePayloads[0].selectedOption, 'opt-redis');
  assert.equal(elements.get('decisionHudBtn').classList.contains('has-pending'), false);
  assert.equal(elements.get('todayHitlGroup').hidden, true);
});

