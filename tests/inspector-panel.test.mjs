import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildDependencyGraph, canInlineEditTask, createInspectorPanel, deriveInlineTaskPatch,
  humanDecisionActor, selectTaskDecisions,
} from '../web/inspector-panel.js';
import { getLocale, setLocale, t } from '../web/i18n.js';
import { installM5Panels } from '../web/m5-panels.js';

const tick = () => new Promise(setImmediate);
const task = (id = 'T-1', deps = []) => ({
  id, deps, title: `Task ${id}`, owner: 'alice', milestone: 'M1',
  start: '2026-12-11', end: '2026-12-15', status: 'doing', progress: 33,
  actualStart: '2026-12-11', actualEnd: null,
});
const decision = (kind, id = 'DEC-1', extra = {}) => ({
  id, kind, taskId: 'T-1', actor: 'codex', status: 'pending', question: 'Continue?',
  options: kind === 'choice' ? [{ id: 'a', label: 'Option A', desc: 'Description' }] : [], ...extra,
});
const claim = (state, actorKind) => ({
  state, actorKind, actor: actorKind === 'agent' ? 'codex' : 'alice', leaseId: 'lease-123',
  claimedAt: '2026-12-11T02:00:00Z', ttlMinutes: 30,
});
const expected = (progress = 33) => ({
  status: 'doing', progress, actualStart: '2026-12-11', actualEnd: null,
});

function element(id) {
  const listeners = new Map();
  return {
    id, innerHTML: '', textContent: '', value: '', className: '', clientWidth: 600,
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    setAttribute() {},
    removeAttribute() {},
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) { listeners.get(type)?.delete(fn); },
    emit(type, event = {}) {
      return Promise.all(Array.from(listeners.get(type) || [], (fn) => fn({ target: this, ...event })));
    },
    showModal() { this.open = true; },
    close() { this.open = false; },
  };
}

function clickEvent(selector, dataset = {}, extra = []) {
  const control = { dataset };
  return { target: { closest: (key) => [selector, ...extra].includes(key) ? control : null } };
}

function fixture(overrides = {}, customActions = {}) {
  const { allTasks = [task()], selected = allTasks[0].id } = overrides;
  const state = { allTasks, selected, projectId: 'default', revision: 'rev1', decisions: [], ...overrides };
  const container = element('detail');
  const stages = new Set();
  const stageEl = { classList: {
    add: (value) => stages.add(value),
    toggle: (value, enabled) => enabled ? stages.add(value) : stages.delete(value),
  } };
  const updates = [], resolutions = [], jumps = [], claimOps = [];
  let claimsReads = 0, planReads = 0, decisionReads = 0;
  const panel = createInspectorPanel({
    container, stageEl,
    getSnapshot: () => ({ ...state, task: state.allTasks.find(({ id }) => id === state.selected) }),
    i18n: { t, getLang: getLocale },
    actions: {
      onClose() { state.selected = null; panel.render(); },
      onJumpTask(id) { jumps.push(id); state.selected = id; panel.render(); },
      onClaimOp(op, id) { claimOps.push([op, id]); },
      onUpdateTask(payload) { updates.push(payload); return { ok: true }; },
      onResolveDecision(payload) { resolutions.push(payload); return { ok: true }; },
      onRefreshClaims() { claimsReads++; },
      onRefreshPlan() { planReads++; return true; },
      onRefreshDecisions() { decisionReads++; },
      ...customActions,
    },
  });
  panel.render();
  return {
    panel, state, container, stages, updates, resolutions, claimOps, jumps, html: () => container.innerHTML,
    reads: () => [claimsReads, planReads, decisionReads],
    replaceTask(values) {
      state.allTasks = state.allTasks.map((item) => item.id === state.selected ? { ...item, ...values } : item);
      panel.render();
    },
    click(selector, dataset, extra) { return panel.handleDocumentClick(clickEvent(selector, dataset, extra)); },
    preset(value) { this.click('[data-inline-preset]', { inlinePreset: String(value) }); },
    progress(action) { this.click('[data-inline-action]', { inlineAction: action }); return tick(); },
    resolve(which, id = 'DEC-1') {
      this.click('[data-inspector-decision]', { inspectorDecision: id, inspectorResolve: which });
      return tick();
    },
    choose(option, id = 'DEC-1') { this.click('[data-inspector-decision]', { inspectorDecision: id, inspectorOption: option }); },
    note(value, id = 'DEC-1') { return container.emit('input', { target: { value, dataset: { inspectorNote: id } } }); },
  };
}

test('Inspector pure functions preserve integer progress, filter decisions and walk only one dependency hop', () => {
  assert.deepEqual(deriveInlineTaskPatch(task(), { status: 'todo' }), { status: 'todo', progress: 0 });
  assert.deepEqual(deriveInlineTaskPatch(task(), { status: 'done' }), { status: 'done', progress: 100 });
  assert.deepEqual(deriveInlineTaskPatch(task(), { status: 'blocked' }), { status: 'blocked', progress: 33 });
  assert.deepEqual(deriveInlineTaskPatch({ status: 'todo', progress: 0 }, { progress: 1 }), { status: 'doing', progress: 1 });
  assert.deepEqual(deriveInlineTaskPatch({ status: 'done', progress: 100 }, { progress: 99 }), { status: 'doing', progress: 99 });
  assert.deepEqual(deriveInlineTaskPatch({ status: 'blocked', progress: 49 }, { progress: 100 }), { status: 'done', progress: 100 });
  assert.deepEqual(selectTaskDecisions([decision('input'), decision('choice', 'DEC-2', { taskId: 'T-2' })], 'T-1'), [decision('input')]);
  const tasks = [task('T-1', ['T-2', 'T-404', 'T-2']), task('T-2', ['T-1']), task('T-3', ['T-2'])];
  assert.deepEqual(buildDependencyGraph(tasks, 'T-1'), {
    upstream: [{ id: 'T-2', task: tasks[1] }, { id: 'T-404', task: null }],
    downstream: [{ id: 'T-2', task: tasks[1] }],
  });
  assert.equal(humanDecisionActor(''), 'human');
  assert.equal(humanDecisionActor('CODEX', [{ id: 'CODEX', kind: 'human' }]), 'human');
  assert.equal(humanDecisionActor('build-bot', [{ id: 'build-bot', kind: 'agent' }]), 'human');
  assert.equal(humanDecisionActor('auto', [{ id: 'build-bot', kind: 'agent', aliases: ['Auto'] }]), 'human');
  assert.equal(humanDecisionActor(' alice ', [{ id: 'alice', kind: 'human' }]), 'alice');
});

test('Inspector uses the current lease at submission and fails closed when claims are unreadable', async () => {
  const editor = fixture({ claimsFetchFailed: true });
  assert.match(editor.html(), /step="1" value="33"[^>]*disabled/);
  assert.match(editor.html(), /data-refresh-claims/);
  editor.preset(50);
  await editor.progress('save');
  assert.equal(editor.updates.length, 0);
  editor.click('[data-refresh-claims]');
  assert.equal(editor.reads()[0], 1);
  editor.state.claimsFetchFailed = false;
  editor.preset(50);

  editor.state.claim = claim('active', 'agent');
  editor.panel.render();
  await editor.progress('save');
  assert.equal(editor.updates.length, 0, 'a new active agent lease blocks a pre-existing draft');
  assert.equal(editor.panel.hasDirtyDraft(), true);
  assert.match(editor.html(), /data-claim-op="force_release"[^>]*>强制解锁后编辑/);
  assert.match(editor.html(), /<time datetime="2026-12-11T02:00:00.000Z">/);
  editor.click('[data-claim-op]', { claimOp: 'force_release', claimTask: 'T-1' });
  assert.deepEqual(editor.claimOps, [['force_release', 'T-1']]);

  for (const [lease, fields] of [
    [claim('active', 'human'), { actor: 'alice', leaseId: 'lease-123' }],
    [claim('stale', 'agent'), {}],
    [claim('stale', 'human'), {}],
    [null, {}],
  ]) {
    editor.state.claim = lease;
    editor.panel.render();
    assert.equal(canInlineEditTask({ task: task(), claim: lease }), true);
    if (lease?.state === 'active') assert.match(editor.html(), /以 alice 身份更新/);
    if (lease?.state === 'stale' && lease.actorKind === 'agent') assert.match(editor.html(), /保存可能覆盖其未提交的进度/);
    editor.preset(50);
    await editor.progress('save');
    assert.deepEqual(editor.updates.at(-1), { id: 'T-1', expected: expected(), status: 'doing', progress: 50, ...fields });
    assert.match(editor.html(), /role="status"[^>]*>进度已保存。/);
  }
  assert.equal(canInlineEditTask({ task: task(), claim: { ...claim('active', 'human'), leaseId: '' } }), false);
  assert.equal(canInlineEditTask({ task: task(), claim: claim('active', 'agent') }), false);
  assert.equal(canInlineEditTask({ task: task(), isTimeMachine: true }), false);
  assert.equal(editor.panel.hasDirtyDraft(), false);
});

test('Inspector retains both draft types across background updates and scopes Ctrl+Enter to progress', async () => {
  const editor = fixture({ allTasks: [task(), task('T-2')], decisions: [decision('input')] });
  await editor.note('keep this <note>');
  await editor.container.emit('input', {
    target: { ...clickEvent('[data-inline-progress]').target, value: '46' },
  });
  editor.state.revision = 'rev2';
  editor.replaceTask({ progress: 48 });
  assert.match(editor.html(), /后台数据已更新（最新：进行中 48%）/);
  assert.match(editor.html(), /step="1" value="46"/);
  assert.match(editor.html(), /keep this &lt;note&gt;/);
  assert.equal(editor.panel.hasDirtyDraft(), true);

  editor.state.selected = 'T-2';
  editor.panel.render();
  assert.doesNotMatch(editor.html(), /keep this|value="46"/);
  editor.state.selected = 'T-1';
  editor.panel.render();
  await editor.container.emit('keydown', { ctrlKey: true, key: 'Enter', ...clickEvent('[data-inspector-note]') });
  assert.equal(editor.updates.length, 0);
  await editor.container.emit('keydown', { ctrlKey: true, key: 'Enter', ...clickEvent('[data-inline-editor]') });
  assert.deepEqual(editor.updates, [{ id: 'T-1', expected: expected(), status: 'doing', progress: 46 }]);
  editor.state.decisions = [decision('input', 'DEC-1', { status: 'answered', humanNote: 'Other response' })];
  editor.panel.render();
  assert.match(editor.html(), /你的答复草稿 · keep this &lt;note&gt;/);
  assert.match(editor.html(), /Other response/);
  assert.doesNotMatch(editor.html(), /data-inspector-resolve/);
  await editor.progress('sync');
  assert.equal(editor.panel.hasDirtyDraft(), false);
  assert.doesNotMatch(editor.html(), /keep this/);
});

test('Inspector keeps drafts visible as unavailable and offers a plan retry entry', async () => {
  let reads = 0;
  const editor = fixture({ allTasks: [task()], decisions: [decision('input')] }, {
    onRefreshPlan() { reads++; return true; },
  });
  await editor.note('keep this <note>');
  editor.preset(75);
  editor.state.selected = null;
  editor.state.planUnavailable = true;
  editor.panel.render();
  assert.match(editor.html(), /计划暂时不可用，草稿已保留。/);
  assert.match(editor.html(), /data-refresh-plan/);
  editor.click('[data-refresh-plan]');
  assert.equal(reads, 1);
  editor.state.selected = 'T-1';
  editor.state.planUnavailable = false;
  editor.panel.render();
  assert.match(editor.html(), /value="75"/);
  assert.match(editor.html(), /keep this &lt;note&gt;/);
  assert.equal(editor.panel.hasDirtyDraft(), true);
});

test('Inspector returns keyboard focus to the editor after its trigger is disabled', () => {
  const editor = fixture({ allTasks: [task()] });
  const container = editor.container;
  const focused = [];
  const slider = { dataset: { inspectorFocus: 'progress' }, disabled: false, focus: () => focused.push('progress') };
  const title = { focus: () => focused.push('title') };
  container.ownerDocument = { activeElement: { tagName: 'BUTTON', dataset: { inspectorFocus: 'save' } } };
  container.contains = (el) => Boolean(el?.dataset?.inspectorFocus);
  container.querySelectorAll = () => [{ dataset: { inspectorFocus: 'save' }, disabled: true, focus: () => focused.push('save') }, slider];
  container.querySelector = (selector) => selector.includes('data-inline-progress') ? slider : title;
  container.innerHTML = '';
  editor.panel.render();
  assert.deepEqual(focused, ['progress']);
  focused.length = 0;
  container.ownerDocument = { activeElement: { tagName: 'H3', dataset: { inspectorFocus: 'title' } } };
  container.querySelectorAll = () => [{ dataset: { inspectorFocus: 'title' }, disabled: false, focus: () => focused.push('title') }];
  container.innerHTML = '';
  editor.panel.render();
  assert.deepEqual(focused, ['title']);
});

test('Inspector clears the saved confirmation when the selection changes', async () => {
  const editor = fixture({ allTasks: [task(), task('T-2')] });
  editor.preset(50);
  await editor.progress('save');
  assert.match(editor.html(), /进度已保存。/);
  editor.state.selected = 'T-2';
  editor.panel.render();
  editor.state.selected = 'T-1';
  editor.panel.render();
  assert.doesNotMatch(editor.html(), /进度已保存。/);
});

test('Inspector differentiates optimistic and lease conflicts and retries the latest authoritative plan', async () => {
  const payloads = [];
  let nextResult = { ok: false, conflict: true, current: expected(80), revision: 'rev2' };
  let refreshOK = true, reads = 0;
  const editor = fixture({}, {
    onUpdateTask(payload) { payloads.push(payload); return nextResult; },
    onRefreshPlan() {
      reads++;
      if (!refreshOK) return;
      editor.replaceTask({ progress: 84 });
      return true;
    },
  });
  editor.preset(75);
  await editor.progress('save');
  assert.match(editor.html(), /你的草稿 · 进行中 75%/);
  assert.match(editor.html(), /服务端最新 · 进行中 80%/);
  nextResult = { ok: true };
  await editor.progress('retry');
  assert.deepEqual(payloads.at(-1).expected, expected(80));
  assert.equal(reads, 1, 'current can be reused directly; successful save then refreshes');

  editor.preset(50);
  nextResult = { ok: false, conflict: true };
  await editor.progress('save');
  assert.match(editor.html(), /刷新后可读取最新进度/);
  assert.doesNotMatch(editor.html(), /服务端最新 ·/);
  refreshOK = false;
  await editor.progress('retry');
  assert.equal(payloads.length, 3);
  assert.match(editor.html(), /无法读取最新计划/);
  refreshOK = true;
  await editor.progress('retry');
  assert.equal(payloads.length, 3, 'legacy recovery reads before asking for confirmation');
  assert.match(editor.html(), /服务端最新 · 进行中 84%/);
  assert.match(editor.html(), /你的草稿 · 进行中 50%/);
  editor.state.revision = 'rev3';
  editor.replaceTask({ progress: 95 });
  assert.match(editor.html(), /服务端最新 · 进行中 84%/);
  nextResult = { ok: false, conflict: true, current: expected(95), revision: 'rev3' };
  await editor.progress('retry');
  assert.deepEqual(payloads.at(-1).expected, expected(84));
  assert.match(editor.html(), /服务端最新 · 进行中 95%/);
  nextResult = { ok: true };
  await editor.progress('retry');
  assert.deepEqual(payloads.at(-1).expected, expected(95));

  for (const code of ['TASK_LOCKED_BY_CLAIM', 'LEASE_SUPERSEDED', 'CLAIM_CONFLICT']) {
    editor.preset(50);
    nextResult = { ok: false, code, conflict: true, current: expected(82) };
    await editor.progress('save');
    assert.match(editor.html(), /认领锁已变化/);
    assert.doesNotMatch(editor.html(), /服务端最新 ·/);
    assert.match(editor.html(), /value="50"/);
    assert.equal(editor.panel.hasDirtyDraft(), true);
    await editor.progress('reset');
  }
  assert.equal(editor.reads()[0], 3);
  nextResult = { ok: false, conflict: true, current: expected(90) };
  editor.preset(100);
  await editor.progress('save');
  await editor.progress('discard');
  assert.match(editor.html(), /value="84"/);
  assert.equal(editor.panel.hasDirtyDraft(), false);
});

test('Inspector retry uses the displayed conflict snapshot after a newer background update', async () => {
  const payloads = [];
  const editor = fixture({}, {
    onUpdateTask(payload) {
      payloads.push(payload);
      return payloads.length === 1
        ? { ok: false, conflict: true, current: expected(80), revision: 'rev2' }
        : { ok: false, conflict: true, current: expected(95), revision: 'rev3' };
    },
  });
  editor.preset(75);
  await editor.progress('save');
  editor.state.revision = 'rev3';
  editor.replaceTask({ progress: 95 });
  assert.match(editor.html(), /服务端最新 · 进行中 80%/);

  await editor.progress('retry');
  assert.deepEqual(payloads[1], { id: 'T-1', expected: expected(80), status: 'doing', progress: 75 });
  assert.match(editor.html(), /服务端最新 · 进行中 95%/);
  assert.match(editor.html(), /你的草稿 · 进行中 75%/);
});

test('Inspector ignores a legacy retry after navigation and isolates in-flight updates between projects', async () => {
  let finishRead, finishSave;
  const payloads = [];
  const editor = fixture({ allTasks: [task(), task('T-2')] }, {
    onUpdateTask(payload) {
      payloads.push(payload);
      if (payloads.length === 1) return { ok: false, conflict: true };
      return new Promise((resolve) => { finishSave = resolve; });
    },
    onRefreshPlan() { return new Promise((resolve) => { finishRead = resolve; }); },
  });
  editor.preset(50);
  await editor.progress('save');
  await editor.progress('retry');
  editor.state.selected = 'T-2';
  editor.panel.render();
  editor.state.selected = 'T-1';
  editor.panel.render();
  finishRead(true);
  await tick();
  assert.equal(payloads.length, 1);
  assert.match(editor.html(), /value="50"/);

  await editor.progress('reset');
  editor.preset(25);
  await editor.progress('save');
  editor.state.projectId = 'other';
  editor.state.epoch = 2;
  editor.panel.render();
  editor.preset(75);
  finishSave({ ok: false, conflict: true, current: expected(90) });
  await tick();
  assert.match(editor.html(), /value="75"/);
  assert.doesNotMatch(editor.html(), /你的草稿|90%/);
  editor.panel.destroy();
  assert.equal(editor.container.innerHTML, '');
  assert.equal(editor.stages.has('has-detail'), false);
});

test('Inspector validates all HITL resolution kinds, sanitizes identity, and reports concurrent decisions', async () => {
  for (const [kind, which, choose, note, resolution, selectedOption] of [
    ['choice', 'primary', true, ' ship ', 'approved', 'a'],
    ['choice', 'reject', false, '', 'rejected', null],
    ['choice', 'reject', true, '', 'rejected', 'a'],
    ['approval', 'primary', false, '', 'approved', null],
    ['approval', 'reject', false, 'redo', 'rejected', null],
    ['input', 'primary', false, ' details ', 'answered', null],
    ['input', 'reject', false, '', 'rejected', null],
  ]) {
    const editor = fixture({ decisions: [decision(kind)], currentHumanActor: 'codex' });
    if (choose) editor.choose('a');
    await editor.note(note);
    await editor.resolve(which);
    assert.deepEqual(editor.resolutions, [{ id: 'DEC-1', resolution, selectedOption, humanNote: note.trim(), resolvedBy: 'human' }]);
    assert.equal(editor.reads()[2], 1);
  }
  const invalid = fixture({ decisions: [decision('choice'), decision('input', 'DEC-2')] });
  invalid.choose('outside-menu');
  await invalid.resolve('primary');
  assert.match(invalid.html(), /请选择一个方案/);
  await invalid.note('   ', 'DEC-2');
  await invalid.resolve('primary', 'DEC-2');
  assert.match(invalid.html(), /请填写答复/);
  assert.equal(invalid.resolutions.length, 0);

  const requests = [];
  const resolved = { ...decision('approval'), status: 'rejected' };
  const editor = fixture({ decisions: [decision('approval'), decision('approval', 'DEC-2')], currentHumanActor: 'alice' }, {
    onResolveDecision(payload) {
      requests.push(payload);
      return payload.id === 'DEC-1' ? { ok: true, nextAction: 'STOP_AND_REVISE', decision: resolved }
        : { ok: false, status: 409, code: 'DECISION_ALREADY_RESOLVED' };
    },
  });
  await editor.resolve('reject');
  assert.match(editor.html(), /STOP_AND_REVISE/);
  assert.equal(requests[0].resolvedBy, 'alice');
  await editor.resolve('primary', 'DEC-2');
  assert.match(editor.html(), /该决策已被他人裁决/);
  assert.equal(editor.reads()[2], 2);
  await editor.resolve('primary', 'DEC-2');
  assert.equal(requests.length, 2, 'a stale pending card cannot submit twice');
});

test('Inspector validates dependency targets, bounds the back stack, and isolates historical frames', async () => {
  const tasks = Array.from({ length: 11 }, (_, offset) => {
    const id = offset + 1;
    return task(`T-${id}`, id === 1 ? ['T-404', '<bad>', 'T-11'] : [`T-${id - 1}`]);
  });
  const editor = fixture({ allTasks: tasks, decisions: [decision('approval')], claim: claim('active', 'agent') });
  assert.match(editor.html(), /data-jump-task="T-2"/);
  assert.match(editor.html(), /data-jump-task="T-11"/);
  assert.doesNotMatch(editor.html(), /data-jump-task="T-404"|data-jump-task="&lt;bad/);
  editor.click('[data-jump-task]', { jumpTask: 'T-10' });
  editor.click('[data-jump-task]', { jumpTask: 'T-404' });
  editor.click('[data-jump-task]', { jumpTask: 'T-2" onclick="alert(1)' });
  assert.deepEqual(editor.jumps, []);
  for (let id = 2; id <= 11; id++) editor.click('[data-jump-task]', { jumpTask: `T-${id}` });
  editor.click('[data-jump-task]', { jumpTask: 'T-1' });
  assert.match(editor.html(), /← 返回 T-11/);
  for (let back = 0; back < 9; back++) editor.click('[data-inspector-back]');
  assert.equal(editor.jumps.length, 19, '10 forward, one cycle, eight back');
  assert.equal(editor.state.selected, 'T-4');
  editor.click('[data-jump-task]', { jumpTask: 'T-3' });
  editor.click('[data-close-detail]');
  assert.equal(editor.stages.has('has-detail'), false);
  editor.state.selected = 'T-1';
  editor.panel.render();
  assert.doesNotMatch(editor.html(), /data-inspector-back/);

  editor.click('[data-jump-task]', { jumpTask: 'T-2' });
  editor.state.allTasks = [task('T-2', ['T-1'])];
  editor.state.isTimeMachine = true;
  editor.state.historyFrame = 'old-frame';
  editor.panel.render();
  assert.match(editor.html(), /历史回放快照/);
  assert.match(editor.html(), /该任务在当前历史快照中不存在/);
  assert.doesNotMatch(editor.html(), /data-jump-task|data-inline-editor|data-edit-task|data-inspector-back|data-claim-op|data-inspector-decision/);
  editor.state.allTasks = tasks;
  editor.state.isTimeMachine = false;
  editor.panel.render();
  assert.doesNotMatch(editor.html(), /data-inspector-back/);
});

test('Inspector escapes task and decision text, exposes only safe Issue URLs, and translates controls', async (context) => {
  const previousLang = getLocale();
  context.after(() => setLocale(previousLang));
  const external = '<img src=x onerror="alert(1)">';
  setLocale('en');
  const editor = fixture({
    allTasks: [{ ...task('T-1', ['T-2']), title: external }, { ...task('T-2'), title: external }],
    decisions: [decision('choice', 'DEC-1', {
      question: external, context: external, options: [{ id: 'a', label: external, desc: external }],
    })],
    issueState: { enabled: true, issue: { url: 'https://example.test/path?a=1&b=2', number: external, state: external } },
  });
  await editor.note('</textarea><script>alert(1)</script>');
  editor.panel.render();
  assert.doesNotMatch(editor.html(), /<img|<script/);
  assert.match(editor.html(), /&lt;\/textarea&gt;&lt;script&gt;/);
  assert.match(editor.html(), /data-jump-task="T-2" title="&lt;img/);
  assert.match(editor.html(), /href="https:\/\/example.test\/path\?a=1&amp;b=2"/);
  assert.match(editor.html(), /Update Task Progress/);
  assert.match(editor.html(), /Linked Human Decisions/);
  for (const url of [null, 'http://example.test', 'javascript:alert(1)', 'https://user:password@example.test']) {
    editor.state.issueState.issue.url = url;
    editor.panel.render();
    assert.doesNotMatch(editor.html(), /class="issue-badge"/);
    assert.match(editor.html(), /<button type="button" class="btn-sm" data-issue-task="T-1">Sync Task Issue/);
  }
  editor.state.issueState.issue = null;
  editor.panel.render();
  assert.match(editor.html(), /data-issue-task="T-1"/);
});

test('M5 Issue data normalizes HTTPS links, retains invalid entries for sync, and follows project availability', async (context) => {
  const saved = { document: globalThis.document, fetch: globalThis.fetch };
  context.after(() => Object.assign(globalThis, saved));
  globalThis.document = { getElementById: () => null, addEventListener() {} };
  globalThis.fetch = async (path) => Response.json(path.startsWith('/api/integrations') ? {
    enabled: true, provider: 'github', issueMap: {
      'T-1': { url: 'https://example.test/issues/1', number: 1, state: 'open' },
      'T-2': { url: 'https://user@example.test/issues/2', number: '2', state: 'closed' },
    },
  } : {});
  const live = { projectId: 'default', epoch: 0 };
  let current = live;
  const panels = installM5Panels({
    getLive: () => current, apiUrl: (path) => path, rerenderDetail() {}, esc: String,
  });
  panels.setAvailable(live);
  await tick();
  assert.deepEqual(panels.issueState('T-1'), { enabled: true, issue: { url: 'https://example.test/issues/1', number: 1, state: 'open' } });
  assert.deepEqual(panels.issueState('T-2'), { enabled: true, issue: { url: null, number: '2', state: 'closed' } });
  assert.deepEqual(panels.issueState('T-3'), { enabled: true, issue: null });
  assert.match(panels.issueMarkup('T-2'), /data-issue-task="T-2"/);
  assert.doesNotMatch(panels.issueMarkup('T-2'), /href=/);
  current = null;
  assert.deepEqual(panels.issueState('T-1'), { enabled: false, issue: null });
});

test('App document delegation posts project-scoped Inspector writes and suppresses local SSE toasts', async (context) => {
  const saved = Object.fromEntries(['document', 'fetch', 'EventSource', 'setInterval', 'localStorage']
    .map((key) => [key, globalThis[key]]));
  context.after(() => Object.assign(globalThis, saved));
  const elements = new Map();
  function el(id) {
    if (!elements.has(id)) elements.set(id, element(id));
    return elements.get(id);
  }
  const docListeners = new Map();
  globalThis.document = {
    getElementById: el, querySelector: () => null, querySelectorAll: () => [],
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
  };
  let sse;
  globalThis.EventSource = class {
    addEventListener(type, callback) { if (type === 'plan-change') sse = callback; }
    close() {}
  };
  globalThis.setInterval = () => 0;
  globalThis.localStorage = { getItem: (key) => key.endsWith('preferredActor') ? 'build-bot' : null, setItem() {} };
  const plan = { project: 'Inspector', milestones: [{ id: 'M1', name: 'Stage', due: '2026-12-16' }], tasks: [task()] };
  const decisions = [decision('input')];
  let unreadable = true;
  let revision = 0;
  const posts = [];
  globalThis.fetch = async (url, opts = {}) => {
    const { pathname, search } = new URL(url, 'http://localhost');
    if (opts.method === 'POST') {
      const payload = JSON.parse(opts.body);
      posts.push({ pathname, search, payload });
      if (pathname === '/api/task') {
        Object.assign(plan.tasks[0], { status: payload.status, progress: payload.progress, actualEnd: '2026-12-11' });
        revision++;
        sse({ data: 'changed' });
        await tick();
        return Response.json({ ok: true, task: plan.tasks[0] });
      }
      if (pathname === '/api/decisions/resolve') {
        decisions[0].status = payload.resolution;
        decisions.push(decision('approval', 'DEC-2'));
        sse({ data: 'changed' });
        await tick();
        return Response.json({ ok: true, decision: decisions[0] });
      }
    }
    if (pathname === '/api/claims') return unreadable
      ? Response.json({ message: 'unavailable' }, { status: 503 })
      : Response.json({ claims: { 'T-1': claim('active', 'human') } });
    if (pathname === '/api/decisions') return Response.json({ decisions, summary: { pending: 1 } });
    if (pathname === '/api/team') return Response.json({ members: [{ id: 'build-bot', kind: 'agent' }] });
    if (pathname === '/api/plan') return Response.json({ projectId: 'default', data: plan, revision: String(revision) });
    return Response.json({});
  };

  await import('../web/app.js?inspector-integration');
  await tick();
  const click = (selector, dataset) => docListeners.get('click')[0](clickEvent(selector, dataset));
  click('[data-id]', { id: 'T-1' });
  assert.match(el('detail').innerHTML, /认领状态未知/);
  click('[data-inline-preset]', { inlinePreset: '100' });
  click('[data-inline-action]', { inlineAction: 'save' });
  assert.deepEqual(posts, []);
  unreadable = false;
  click('[data-refresh-claims]');
  await tick();
  assert.match(el('detail').innerHTML, /以 alice 身份更新/);
  click('[data-inline-preset]', { inlinePreset: '100' });
  click('[data-inline-action]', { inlineAction: 'save' });
  await tick();
  assert.deepEqual(posts[0], {
    pathname: '/api/task', search: '?project=default',
    payload: { id: 'T-1', expected: expected(), status: 'done', progress: 100, actor: 'alice', leaseId: 'lease-123' },
  });
  assert.doesNotMatch(el('toastStack').innerHTML, /已完成/);
  await el('detail').emit('input', { target: { value: 'ship it', dataset: { inspectorNote: 'DEC-1' } } });
  click('[data-inspector-decision]', { inspectorDecision: 'DEC-1', inspectorResolve: 'primary' });
  await tick();
  assert.deepEqual(posts[1], {
    pathname: '/api/decisions/resolve', search: '?project=default',
    payload: { id: 'DEC-1', resolution: 'answered', selectedOption: null, humanNote: 'ship it', resolvedBy: 'human' },
  });
  assert.doesNotMatch(el('toastStack').innerHTML, /请求人类决策/);
});

test('App keeps both Inspector drafts when a background plan read fails and recovers', async (context) => {
  const saved = Object.fromEntries(['document', 'fetch', 'EventSource', 'setInterval', 'localStorage']
    .map((key) => [key, globalThis[key]]));
  context.after(() => Object.assign(globalThis, saved));
  const elements = new Map();
  const el = (id) => {
    if (!elements.has(id)) elements.set(id, element(id));
    return elements.get(id);
  };
  const docListeners = new Map();
  globalThis.document = {
    getElementById: el, querySelector: () => null, querySelectorAll: () => [],
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
  };
  let sse;
  globalThis.EventSource = class {
    addEventListener(type, callback) { if (type === 'plan-change') sse = callback; }
    close() {}
  };
  globalThis.setInterval = () => 0;
  globalThis.localStorage = { getItem: () => null, setItem() {} };
  const plan = { project: 'Inspector', milestones: [{ id: 'M1', name: 'Stage', due: '2026-12-16' }], tasks: [task()] };
  const decisions = [decision('input')];
  let planErrors = false;
  globalThis.fetch = async (url) => {
    const { pathname } = new URL(url, 'http://localhost');
    if (pathname === '/api/plan') return planErrors
      ? Response.json({ errors: ['invalid plan'] })
      : Response.json({ projectId: 'default', data: plan, revision: 'rev1' });
    if (pathname === '/api/claims') return Response.json({ claims: {} });
    if (pathname === '/api/decisions') return Response.json({ decisions, summary: { pending: 1 } });
    if (pathname === '/api/team') return Response.json({ members: [] });
    return Response.json({});
  };

  await import('../web/app.js?inspector-read-failure');
  await tick();
  await tick();
  const click = (selector, dataset) => docListeners.get('click')[0](clickEvent(selector, dataset));
  click('[data-id]', { id: 'T-1' });
  assert.match(el('detail').innerHTML, /DEC-1/);
  await el('detail').emit('input', { target: { value: 'keep this', dataset: { inspectorNote: 'DEC-1' } } });
  click('[data-inline-preset]', { inlinePreset: '75' });
  assert.match(el('detail').innerHTML, /value="75"/);
  assert.match(el('detail').innerHTML, /keep this/);

  planErrors = true;
  sse({ data: 'changed' });
  await tick();
  await tick();
  assert.match(el('detail').innerHTML, /计划暂时不可用，草稿已保留。/);
  assert.match(el('detail').innerHTML, /data-refresh-plan/);

  planErrors = false;
  click('[data-refresh-plan]');
  await tick();
  await tick();
  assert.match(el('detail').innerHTML, /value="75"/, 'the progress draft survives the read failure');
  assert.match(el('detail').innerHTML, /keep this/, 'the decision draft survives the read failure');
});
