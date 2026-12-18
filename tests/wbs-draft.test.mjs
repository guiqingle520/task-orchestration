import assert from 'node:assert/strict';
import test from 'node:test';
import {
  addWorkingDays, countWorkingDays, createWorkingDayCalendar, isWorkingDay,
  MAX_CALENDAR_SEARCH_DAYS, nextWorkingDay, nextWorkingDayAfter,
} from '../web/analysis.js';
import { findNewDependencyConflicts, fromDay, toDay } from '../web/metrics.js';
import { createPlanDraftStore, rebasePlanDraft } from '../web/plan-draft.js';
import { installWbsTable, renderWbsTable, syncWbsRevision } from '../web/wbs-table.js';
import { getLocale, setLocale, t } from '../web/i18n.js';

const config = {
  holidays: ['2026-12-19', '2026-12-21'],
  workdays: ['2026-12-19', '2026-12-20'],
};
const task = (n, fields = {}) => ({
  id: `T-${n}`, title: `Task ${n}`, owner: 'unassigned', milestone: 'M1',
  start: '2026-12-18', end: '2026-12-18', deps: [],
  status: 'todo', progress: 0, actualStart: null, actualEnd: null,
  ...fields,
});
const plan = (...tasks) => ({ project: 'WBS', milestones: [{ id: 'M1', name: 'First', due: '2026-12-31' }], tasks });
const getTask = (store, id) => store.present.tasks.find((item) => item.id === id);

function controller(store, options = {}) {
  const makeNode = () => ({
    innerHTML: '', handlers: {}, addEventListener(event, handler) { this.handlers[event] = handler; },
  });
  const table = makeNode();
  const bar = makeNode();
  const state = { store, visible: true, projectId: 'ui', mode: 'business', claims: {}, claimsReady: true, ...options };
  const view = installWbsTable({
    table, bar, today: () => '2026-12-18', getState: () => state, onChange: () => store.persist(),
    onSave: (payload) => { state.saved = payload; return true; },
    onRecover: () => { state.recovering = false; store.restore(); },
    onDiscard: () => { state.recovering = false; store.clearPersisted(); },
  });
  const target = (dataset, { id = null, stage = null, ...props } = {}) => ({
    dataset, ...props,
    closest(selector) {
      if (selector === '[data-wbs-task]' && id) return { dataset: { wbsTask: id } };
      if (selector === '[data-wbs-stage]' && stage) return { dataset: { wbsStage: stage } };
      if (selector === '[data-wbs-action]' && dataset.wbsAction) return this;
      return null;
    },
  });
  view.render();
  return { state, table, bar, view, target };
}

test('WBS renders stage groups in order and edits dates, duration, status and progress', () => {
  const initial = plan(task(1, { milestone: 'M2' }), task(2));
  initial.milestones.push({ id: 'M2', name: 'Second', due: '2026-12-28' });
  const store = createPlanDraftStore({ plan: initial, calendarConfig: config });
  const { table, target } = controller(store, { calendarConfig: config });
  assert.match(table.innerHTML, /First[\s\S]*T-2[\s\S]*Second[\s\S]*data-wbs-task="T-1"/);
  for (const [field, value] of [['durationDays', '2'], ['start', '2026-12-20']]) {
    table.handlers.change({ target: target({ wbsField: field }, { id: 'T-1', value }) });
  }
  assert.equal(getTask(store, 'T-1').end, '2026-12-22');
  table.handlers.change({ target: target({ wbsField: 'end' }, { id: 'T-1', value: '2026-12-23' }) });
  table.handlers.change({ target: target({ wbsField: 'progress' }, { id: 'T-1', value: '100' }) });
  assert.equal(getTask(store, 'T-1').end, '2026-12-23');
  assert.deepEqual([getTask(store, 'T-1').status, getTask(store, 'T-1').actualEnd], ['done', '2026-12-18']);
  table.handlers.click({ target: target({ wbsAction: 'toggle' }, { stage: 'M2' }) });
  assert.doesNotMatch(table.innerHTML, /data-wbs-task="T-1"/);
});

test('WBS Enter inserts a task at the end of its stage and requests title focus', () => {
  const store = createPlanDraftStore({ plan: plan(task(1), task(2)) });
  const { table, target } = controller(store);
  const focused = [];
  table.querySelectorAll = (selector) => selector === '[data-wbs-task]' ? [{
    dataset: { wbsTask: 'T-3' },
    querySelector: () => ({ focus: () => focused.push('focus'), select: () => focused.push('select') }),
  }] : [];
  table.handlers.keydown({
    key: 'Enter', target: target({ wbsField: 'title' }, { id: 'T-1', value: 'Edited title' }),
    preventDefault: () => focused.push('preventDefault'),
  });
  assert.deepEqual(store.present.tasks.map(({ id }) => id), ['T-1', 'T-2', 'T-3']);
  assert.equal(getTask(store, 'T-1').title, 'Edited title');
  assert.deepEqual(focused, ['preventDefault', 'focus', 'select']);
});

test('WBS dependency picker toggles dependencies and links the previous stage sibling', () => {
  const store = createPlanDraftStore({ plan: plan(task(1), task(2), task(3)) });
  const { table, target, view, bar } = controller(store);
  assert.match(table.innerHTML, /data-wbs-search/);
  const toggle = (id, value, checked) => table.handlers.change({ target: target({ wbsDep: '' }, { id, value, checked }) });
  toggle('T-3', 'T-1', true);
  table.handlers.click({ target: target({ wbsAction: 'previous' }, { id: 'T-3' }) });
  assert.deepEqual(getTask(store, 'T-3').deps, ['T-1', 'T-2']);
  toggle('T-3', 'T-1', false);
  assert.deepEqual(getTask(store, 'T-3').deps, ['T-2']);
  toggle('T-2', 'T-3', true);
  view.render();
  assert.match(bar.innerHTML, /任务存在循环依赖|Tasks contain a dependency cycle/);
  assert.deepEqual(getTask(store, 'T-2').deps, []);
});

test('WBS disables active rows and rejects synthetic edits and indirect dependency deletion', () => {
  const store = createPlanDraftStore({ plan: plan(task(1), task(2, { deps: ['T-1'] })) });
  const { table, bar, target } = controller(store, { claims: { 'T-2': { claimState: 'active', actor: '<b>Agent</b>' } } });
  const row = table.innerHTML.match(/data-wbs-task="T-2"[\s\S]*?<\/tr>/)[0];
  assert.match(row, /&lt;b&gt;Agent&lt;\/b&gt;/);
  assert.doesNotMatch(row, /data-wbs-dep|<b>Agent/);
  assert.equal((row.match(/ disabled/g) || []).length, 10);
  table.handlers.change({ target: target({ wbsField: 'title' }, { id: 'T-2', value: 'Ignored' }) });
  table.handlers.click({ target: target({ wbsAction: 'delete-task' }, { id: 'T-1' }) });
  assert.equal(getTask(store, 'T-2').title, 'Task 2');
  assert.ok(getTask(store, 'T-1'));
  assert.match(bar.innerHTML, /活跃认领任务仍依赖此任务|An actively claimed task depends on this task/);
});

test('WBS revision handling leaves the same-revision draft untouched and allows both conflict decisions', () => {
  const base = plan(task(1), task(2));
  const store = createPlanDraftStore({ plan: base, revision: 'r1' });
  store.updateTaskFields('T-1', { title: 'Local title', owner: 'Local owner' });
  const present = store.present;
  const latest = plan(task(1, { title: 'Remote title', owner: 'Remote owner' }), task(2, { title: 'Independent edit' }));
  assert.equal(syncWbsRevision(store, latest, 'r1'), null);
  assert.equal(store.present, present);
  assert.equal(syncWbsRevision(store, latest, 'r2').conflicts.length, 2);
  const { bar, target } = controller(store);
  assert.match(bar.innerHTML, /data-wbs-action="ours"/);
  assert.match(bar.innerHTML, /data-wbs-action="theirs"/);
  bar.handlers.click({ target: target({ wbsAction: 'ours', wbsConflict: '0' }) });
  bar.handlers.click({ target: target({ wbsAction: 'theirs', wbsConflict: '0' }) });
  assert.equal(getTask(store, 'T-1').title, 'Local title');
  assert.equal(getTask(store, 'T-1').owner, 'Remote owner');
  assert.equal(getTask(store, 'T-2').title, 'Independent edit');
  assert.equal(store.getConflicts().length, 0);
});

test('WBS restores the matching persisted draft and saves business mode without a manual reason', async () => {
  const cache = new Map();
  const storage = { getItem: (key) => cache.get(key), setItem: (key, value) => cache.set(key, value), removeItem: (key) => cache.delete(key) };
  const makeStore = (revision, projectId = 'blue') => createPlanDraftStore({ plan: plan(task(1)), revision, projectId, storage });
  const first = makeStore('one');
  const { table, target } = controller(first);
  table.handlers.change({ target: target({ wbsField: 'title' }, { id: 'T-1', value: 'Persisted title' }) });
  assert.equal(makeStore('two').hasPersisted(), false);
  assert.equal(makeStore('one', 'red').hasPersisted(), false);
  const reopened = makeStore('one');
  const { bar, state } = controller(reopened, { recovering: reopened.hasPersisted() });
  await bar.handlers.click({ target: target({ wbsAction: 'recover' }) });
  await bar.handlers.click({ target: target({ wbsAction: 'save' }) });
  assert.equal(state.saved.tasks[0].title, 'Persisted title');
  assert.equal(state.saved.expectedRevision, 'one');
  assert.match(state.saved.reason, /规划表批量保存/);
  assert.equal(Object.hasOwn(state.saved, 'forceOverrideClaims'), false);
});

test('WBS controls round-trip between languages while escaped task data stays literal', () => {
  const previous = getLocale();
  const store = createPlanDraftStore({ plan: plan(task(1, { title: '<script>alert(1)</script>', owner: '<img onerror="alert(1)">' }), task(2)) });
  try {
    setLocale('en');
    const { bar } = controller(store);
    const rows = renderWbsTable({ store, owners: ['<img onerror="alert(1)">'] });
    assert.doesNotMatch(bar.innerHTML + rows, /[\u4e00-\u9fff]|<script>|<img /);
    assert.match(rows, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
    assert.match(rows, /&lt;img onerror=&quot;alert\(1\)&quot;&gt;/);
    assert.equal(t('规划表'), 'Planning Table');
    setLocale('zh');
    assert.match(renderWbsTable({ store }), /工期（工作日）/);
    assert.equal(t('规划表'), '规划表');
  } finally {
    setLocale(previous);
  }
});

test('working-day calendar honors holidays, make-up days, and inclusive duration', () => {
  const calendar = createWorkingDayCalendar(config);
  assert.equal(calendar.isWorkingDay('2026-12-19'), false);
  assert.equal(isWorkingDay('2026-12-20', config), true);
  assert.equal(isWorkingDay('2026-12-21', config), false);
  assert.equal(isWorkingDay('2026-12-19', { excludeWeekends: false }), true);
  assert.equal(nextWorkingDay('2026-12-19', config), '2026-12-20');
  assert.equal(nextWorkingDayAfter('2026-12-20', config), '2026-12-22');
  assert.equal(nextWorkingDay('2026-12-19'), '2026-12-21');
  assert.deepEqual(addWorkingDays('2026-12-19', 1, config), {
    start: '2026-12-20', end: '2026-12-20', workingDays: 1,
  });
  const { start, end } = calendar.addWorkingDays('2026-12-18', 4);
  assert.equal(end, '2026-12-23');
  assert.equal(calendar.countWorkingDays(start, end), 4);
  assert.equal(countWorkingDays(start, end, config), 4);
  assert.equal(calendar.countWorkingDays(end, start), 0);
  for (const duration of [0, -1, 1.5, NaN, Infinity, '2']) {
    assert.throws(() => calendar.addWorkingDays(start, duration), /工期/);
  }
  assert.throws(() => calendar.isWorkingDay('2026-02-29'), /日期/);
  assert.throws(() => calendar.nextWorkingDayAfter('9999-12-31'), /日期/);
});

test('calendar search enforces the maximum distance even during duration calculation', () => {
  assert.equal(MAX_CALENDAR_SEARCH_DAYS, 3650);
  const start = '2026-01-01';
  const day = toDay(start);
  const holidays = Array.from({ length: MAX_CALENDAR_SEARCH_DAYS }, (_, i) => fromDay(day + i));
  const boundary = fromDay(day + MAX_CALENDAR_SEARCH_DAYS);
  assert.equal(nextWorkingDay(start, { holidays, excludeWeekends: false }), boundary);
  assert.throws(() => nextWorkingDay(start, { holidays: [...holidays, boundary] }), /3650/);
  const afterStart = [...holidays.slice(1), boundary];
  assert.throws(() => addWorkingDays(start, 2, { holidays: afterStart }), /3650/);
});

test('draft snapshots are immutable and only retain fifty undo and redo steps', () => {
  const initial = plan(task(1));
  const store = createPlanDraftStore({ plan: initial, maxHistory: 55 });
  initial.tasks[0].title = 'Changed outside store';
  for (let i = 1; i <= 55; i++) store.updateTaskFields('T-1', { title: `Edit ${i}` });
  assert.throws(() => store.present.tasks[0].deps.push('T-2'), TypeError);
  for (let i = 0; i < 50; i++) assert.equal(store.undo(), true);
  assert.equal(store.canUndo, false);
  assert.equal(getTask(store, 'T-1').title, 'Edit 5');
  for (let i = 0; i < 50; i++) assert.equal(store.redo(), true);
  assert.equal(store.canRedo, false);
  assert.equal(getTask(store, 'T-1').title, 'Edit 55');
  store.undo();
  store.updateTaskFields('T-1', { title: 'New edit' });
  assert.equal(store.canRedo, false);
  store.reset();
  assert.equal(getTask(store, 'T-1').title, 'Task 1');
  assert.equal(store.canUndo, false);
});

test('task and milestone IDs use archive next IDs as floors and linked tasks align to workdays', () => {
  const store = createPlanDraftStore({
    plan: plan(task(1), task(4)), calendarConfig: config,
    archiveMeta: { nextTaskId: 'T-40', nextMilestoneId: 'M8' },
  });
  const milestone = store.addMilestone({ name: 'Second', due: '2026-12-31' });
  assert.equal(milestone.id, 'M8');
  const linked = store.addTask({ milestone: 'M1', afterTaskId: 'T-1', linkPrev: true, durationDays: 2 });
  assert.deepEqual([linked.id, linked.start, linked.end, linked.deps], ['T-40', '2026-12-20', '2026-12-22', ['T-1']]);
  assert.deepEqual(store.present.tasks.map(({ id }) => id), ['T-1', 'T-40', 'T-4']);
  const moved = store.reorderTask(linked.id, milestone.id, 0);
  assert.equal(moved.milestone, milestone.id);
  const follower = store.addTask({ milestone: milestone.id, linkPrev: true });
  assert.deepEqual([follower.id, follower.start, follower.deps], ['T-41', '2026-12-23', ['T-40']]);
  store.updateMilestone(milestone.id, { name: 'Renamed' });
  assert.throws(() => store.removeMilestone(milestone.id), /迁移/);
  store.reorderTask(follower.id, 'M1', 1);
  store.removeMilestone(milestone.id, { cascadeTasks: true });
  assert.deepEqual(getTask(store, follower.id).deps, []);
  assert.throws(() => store.removeMilestone('M1', { cascadeTasks: true }), /最后/);
  store.removeTask('T-4');
  assert.equal(getTask(store, 'T-4'), undefined);
});

test('duration and start edits preserve workday semantics and explicitly supplied end takes precedence', () => {
  const store = createPlanDraftStore({ plan: plan(task(1)), calendarConfig: config });
  store.updateTaskFields('T-1', { durationDays: 3 });
  assert.equal(getTask(store, 'T-1').end, '2026-12-22');
  store.updateTaskFields('T-1', { start: '2026-12-19' });
  assert.deepEqual([getTask(store, 'T-1').start, getTask(store, 'T-1').end], ['2026-12-20', '2026-12-23']);
  store.updateTaskFields('T-1', { start: '2026-12-19', end: '2026-12-19', durationDays: 5 });
  assert.equal(getTask(store, 'T-1').end, '2026-12-19');
  assert.equal(Object.hasOwn(getTask(store, 'T-1'), 'durationDays'), false);
});

test('invalid dependency edits are atomic and removing a task cleans incoming references', () => {
  const store = createPlanDraftStore({ plan: plan(task(1), task(2, { deps: ['T-1'] })) });
  assert.throws(() => store.updateTaskFields('T-1', { deps: ['T-1'] }), /自身/);
  assert.throws(() => store.updateTaskFields('T-1', { deps: ['T-2'] }), /循环/);
  assert.throws(() => store.updateTaskFields('T-1', { deps: ['T-9'] }), /不存在/);
  assert.equal(store.canUndo, false);
  store.removeTask('T-1');
  assert.deepEqual(getTask(store, 'T-2').deps, []);
  store.undo();
  assert.deepEqual(getTask(store, 'T-2').deps, ['T-1']);
});

test('cascade follows topological order and stops only the branches that reach protected tasks', () => {
  const initial = plan(
    task(9, { deps: ['T-2', 'T-3'] }), task(2, { deps: ['T-1'], status: 'blocked' }),
    task(3, { deps: ['T-1'], status: 'doing' }),
    task(4, { deps: ['T-1'], status: 'done', progress: 100, actualStart: '2026-12-18', actualEnd: '2026-12-18' }),
    task(5, { deps: ['T-1'] }), task(6, { deps: ['T-3', 'T-4', 'T-5'] }), task(1),
  );
  const store = createPlanDraftStore({ plan: initial, calendarConfig: config });
  const result = store.updateTaskFields('T-1', { end: '2026-12-20' }, { activeClaimTaskIds: ['T-5'] });
  assert.deepEqual(result.cascadedTaskIds, ['T-2', 'T-9']);
  assert.deepEqual(result.stopped.map(({ id, stoppedReason }) => [id, stoppedReason]), [
    ['T-3', 'doing'], ['T-4', 'done'], ['T-5', 'activeClaim'],
  ]);
  for (const id of ['T-3', 'T-4', 'T-5', 'T-6']) assert.deepEqual(getTask(store, id), initial.tasks.find((row) => row.id === id));
  assert.equal(getTask(store, 'T-9').start, '2026-12-20');
  assert.equal(store.getConflicts().filter(({ stoppedReason }) => stoppedReason).length, 3);
  store.undo();
  assert.deepEqual(store.getConflicts(), []);
  store.redo();
  assert.equal(store.getConflicts().filter(({ stoppedReason }) => stoppedReason).length, 3);
  store.updateTaskFields('T-1', { end: '2026-12-18' });
  assert.deepEqual(store.getConflicts(), []);
});

test('same-day handoff and unchanged legacy overlaps follow the server metrics', () => {
  const initial = plan(task(1), task(2, { deps: ['T-1'] }),
    task(3, { start: '2026-12-17', deps: ['T-1'] }));
  const store = createPlanDraftStore({ plan: initial });
  store.updateTaskFields('T-2', { title: 'Same day' });
  assert.deepEqual(store.getConflicts(), []);
  const result = store.updateTaskFields('T-1', { end: '2026-12-21' }, { cascade: false });
  assert.deepEqual(result.cascadedTaskIds, []);
  assert.deepEqual(store.getConflicts(), findNewDependencyConflicts(initial, store.present));
  assert.equal(store.getDiffSummary().conflicts.length, 2);
});

test('rebase combines independent edits while retaining local ordering and new rows from both sides', () => {
  const base = plan(task(1), task(2), task(3));
  const latest = structuredClone(base), ours = structuredClone(base);
  latest.tasks[0].status = 'doing';
  latest.tasks[0].progress = 20;
  latest.tasks[1].title = 'Remote title';
  latest.tasks.splice(2, 0, task(4));
  ours.tasks[0].owner = 'local-owner';
  ours.tasks.unshift(ours.tasks.pop(), task(5));
  ours.milestones[0].name = 'Local milestone';
  latest.milestones[0].due = '2027-01-04';
  const { merged, conflicts } = rebasePlanDraft(base, latest, ours);
  assert.deepEqual(conflicts, []);
  assert.deepEqual(merged.tasks.map(({ id }) => id), ['T-3', 'T-5', 'T-1', 'T-2', 'T-4']);
  assert.deepEqual(merged.tasks[2], task(1, { status: 'doing', progress: 20, owner: 'local-owner' }));
  assert.equal(merged.tasks[3].title, 'Remote title');
  assert.deepEqual(merged.milestones[0], { id: 'M1', name: 'Local milestone', due: '2027-01-04' });
});

test('rebase reports exact field and delete/edit conflicts, and conflict resolution can be undone', () => {
  const base = plan(task(1), task(2));
  const store = createPlanDraftStore({ plan: base, revision: 'r1' });
  store.updateTaskFields('T-1', { title: 'Mine' });
  store.removeTask('T-2');
  const latest = plan(task(1, { title: 'Theirs' }), task(2, { owner: 'Remote owner' }));
  const { ok, conflicts, merged } = store.rebase(latest, 'r2');
  assert.equal(ok, false);
  assert.deepEqual(conflicts, [
    { kind: 'task', id: 'T-1', field: 'title', base: 'Task 1', theirs: 'Theirs', ours: 'Mine' },
    { kind: 'task', id: 'T-2', field: '$row', base: base.tasks[1], theirs: latest.tasks[1], ours: undefined },
  ]);
  assert.deepEqual(merged.tasks, [task(1, { title: 'Mine' }), latest.tasks[1]]);
  assert.equal(store.baseRevision, 'r2');
  assert.equal(store.canUndo, false);
  const subsequent = structuredClone(latest);
  subsequent.tasks[0].progress = 20;
  subsequent.tasks[0].status = 'doing';
  const nextRebase = store.rebase(subsequent, 'r3');
  assert.deepEqual(nextRebase.conflicts, conflicts);
  assert.equal(getTask(store, 'T-1').progress, 20);
  store.resolveConflict(conflicts[0], 'theirs');
  store.resolveConflict(conflicts[1], 'ours');
  assert.deepEqual(store.getConflicts(), []);
  assert.deepEqual(store.present.tasks, [subsequent.tasks[0]]);
  store.undo();
  assert.equal(store.getConflicts().length, 1);
});

test('rebase surfaces cycles introduced by combining independently valid edits', () => {
  const base = plan(task(1), task(2));
  const store = createPlanDraftStore({ plan: base });
  store.updateTaskFields('T-2', { deps: ['T-1'] });
  const { ok, conflicts } = store.rebase(plan(task(1, { deps: ['T-2'] }), task(2)), 'r2');
  assert.equal(ok, false);
  assert.match(conflicts[0].message, /循环/);
  store.updateTaskFields('T-2', { deps: [] });
  assert.deepEqual(store.getConflicts(), []);
});

test('revision filtering, save payload, and storage recovery are scoped per project and revision', () => {
  const entries = new Map();
  const storage = {
    setItem: (key, value) => entries.set(key, value),
    getItem: (key) => entries.get(key) ?? null,
    removeItem: (key) => entries.delete(key),
  };
  const opts = { plan: plan(task(1)), revision: 'r1', storage, projectId: 'work' };
  const store = createPlanDraftStore(opts);
  assert.equal(store.shouldIgnoreExternalRevision('r1'), true);
  assert.equal(store.shouldIgnoreExternalRevision('r2'), false);
  assert.equal(store.shouldIgnoreExternalRevision(null), false);
  assert.equal(createPlanDraftStore({ plan: opts.plan }).shouldIgnoreExternalRevision(null), false);
  store.updateTaskFields('T-1', { title: 'Draft' });
  const payload = store.buildSavePayload({ reason: ' \n ', forceOverrideClaims: true });
  assert.match(payload.reason, /^规划表批量保存：新增 0 项、调整 1 项、删除 0 项$/);
  assert.doesNotMatch(payload.reason, /[\r\n]/);
  assert.equal(Object.hasOwn(payload, 'forceOverrideClaims'), false);
  assert.equal(payload.expectedRevision, 'r1');
  const dev = store.buildSavePayload({ mode: 'dev', reason: '  external reason  ', forceOverrideClaims: true });
  assert.equal(dev.reason, '  external reason  ');
  assert.equal(dev.forceOverrideClaims, true);
  dev.tasks[0].title = 'Outside edit';
  assert.equal(getTask(store, 'T-1').title, 'Draft');
  assert.equal(store.persist(), true);
  assert.deepEqual([...entries.keys()], ['task-orchestration.draft.work.r1']);
  for (const overrides of [{ revision: 'r2' }, { projectId: 'other' }]) {
    assert.equal(createPlanDraftStore({ ...opts, ...overrides }).restore(), false);
  }
  const restored = createPlanDraftStore(opts);
  assert.equal(restored.restore(), true);
  assert.deepEqual(restored.present, store.present);
  assert.equal(restored.clearPersisted(), true);
  assert.equal(restored.restore(), false);
  entries.set('task-orchestration.draft.work.r1', '{invalid');
  assert.equal(restored.restore(), false);
  const inaccessible = createPlanDraftStore({ ...opts, storage: { setItem() { throw new Error('unavailable'); } } });
  assert.equal(inaccessible.persist(), false);
});
