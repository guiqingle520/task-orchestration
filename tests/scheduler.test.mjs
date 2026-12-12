import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs, { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { parseFrontMatter, serializePlanMarkdown } from '../scripts/validate-plan.mjs';
import { evaluateClaims } from '../web/claims.js';
import { claimsPath, readClaims } from '../server/claims.mjs';
import { decisionsPath, writeDecisions } from '../server/decisions.mjs';
import { createMcpService } from '../server/mcp.mjs';
import { withPlanLock } from '../server/plan-lock.mjs';
import {
  precheckActorConflicts, rankNextTasks, readCrossProjectSnapshot,
  resolveCanonicalActor, SCHEDULER_LIMITS, selectNextTask,
} from '../server/scheduler.mjs';

const TODAY = '2026-12-11';
const NOW = Date.parse(`${TODAY}T00:00:00Z`);

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'scheduler-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

function task(id, overrides = {}) {
  return {
    id, title: `Task ${id}`, owner: 'unassigned', milestone: 'M1',
    start: TODAY, end: TODAY, deps: [], status: 'todo', progress: 0,
    actualStart: null, actualEnd: null, ...overrides,
  };
}

function makeProject(root, id, tasks, { claims, milestones, dir: explicitDir } = {}) {
  const dir = explicitDir || join(root, id);
  fs.mkdirSync(join(dir, 'plan'), { recursive: true });
  const plan = {
    project: id,
    milestones: milestones || [{ id: 'M1', name: 'Milestone 1', due: '2026-12-31' }],
    tasks,
  };
  const planPath = join(dir, 'plan', 'plan.md');
  writeFileSync(planPath, serializePlanMarkdown(plan, '---\nproject: seed\n---\n'), 'utf8');
  if (claims) {
    writeFileSync(claimsPath(planPath), `${JSON.stringify({ version: 1, roster: [], claims, activityLog: [], auditLog: [] }, null, 2)}\n`, 'utf8');
  }
  return { id, name: id, repoRoot: dir, planPath: fs.realpathSync(planPath) };
}

function claimFor(taskId, actor, overrides = {}) {
  return {
    taskId, actor, leaseId: `lease-${taskId}-${actor}`, actorKind: 'agent',
    ownerSnapshot: 'unassigned', claimedAt: '2026-01-01T00:00:00.000Z',
    heartbeatAt: '2026-01-01T00:00:00.000Z', ttlMinutes: 30,
    expiresAt: '2099-01-01T00:00:00.000Z', note: '', ...overrides,
  };
}

function workspaceFor(projects, { throwFor = [] } = {}) {
  const registry = { default: projects[0].id, projects };
  return {
    read: () => registry,
    get: (id, data = registry) => {
      const target = id || data.default;
      if (throwFor.includes(target)) throw new Error('项目路径已改变，请重新注册');
      const project = data.projects.find((item) => item.id === target);
      if (!project) throw new Error('项目不存在');
      return project;
    },
  };
}

function writeTeam(root, members) {
  fs.mkdirSync(join(root, 'plan'), { recursive: true });
  writeFileSync(join(root, 'plan', 'team.json'), `${JSON.stringify({ version: 1, members }, null, 2)}\n`, 'utf8');
}

function evaluated(project, now = NOW) {
  const data = parseFrontMatter(fs.readFileSync(project.planPath, 'utf8'));
  return evaluateClaims(readClaims(project.planPath), data, now).claims;
}

function failRenameTo(path, run) {
  const rename = fs.renameSync;
  fs.renameSync = (from, to) => {
    if (to === path) throw Object.assign(new Error('Injected disk error'), { code: 'EIO' });
    return rename(from, to);
  };
  syncBuiltinESMExports();
  try { return run(); }
  finally {
    fs.renameSync = rename;
    syncBuiltinESMExports();
  }
}

test('T-139: SCHEDULER_LIMITS are frozen and resolveCanonicalActor is case-insensitive with aliases', () => {
  assert.ok(Object.isFrozen(SCHEDULER_LIMITS));
  assert.deepEqual(SCHEDULER_LIMITS, {
    defaultLimit: 3, maxLimit: 10, maxSkipped: 20, maxActiveClaimSamples: 10,
    maxOverlapConflicts: 5, maxCrossProjects: 20, crossProjectBudgetMs: 300,
  });
  const teamConfig = { version: 1, members: [{ id: 'codex', aliases: ['cx'] }] };
  assert.equal(resolveCanonicalActor('  CODEx ', teamConfig), 'codex');
  assert.equal(resolveCanonicalActor(' CX#1 ', teamConfig), 'CX#1');
  assert.equal(resolveCanonicalActor(' CX ', teamConfig), 'codex');
  assert.equal(resolveCanonicalActor('  alice  ', undefined), 'alice');
});

test('T-139: deterministic seven-level ranking, natural ID tie-break, and skipped reasons', () => {
  const plan = {
    tasks: [
      task('T-1'), task('T-2', { owner: 'codex' }), task('T-3', { owner: 'bob' }),
      task('T-4'), task('T-5'), task('T-6', { start: '2026-12-10', end: '2026-12-10' }),
      task('T-7', { start: '2026-12-12', end: '2026-12-12' }),
      task('T-8'), task('T-9'), task('T-11', { deps: ['T-9'] }),
    ],
    milestones: [{ id: 'M1', name: 'Milestone 1', due: '2026-12-31' }],
  };
  const claims = { 'T-8': { ...claimFor('T-8', 'codex'), state: 'active' } };
  const metrics = { info: { 'T-4': { overdue: true }, 'T-5': { critical: true } } };
  const { candidates, skipped } = rankNextTasks({
    plan, claims, decisions: { decisions: [] }, metrics,
    today: TODAY, actor: 'codex',
  });
  assert.deepEqual(candidates.map(({ task: item }) => item.id),
    ['T-8', 'T-2', 'T-4', 'T-5', 'T-6', 'T-9', 'T-1', 'T-3', 'T-7']);
  assert.equal(candidates[0].resumeOwnedClaim, true);
  assert.ok(candidates[0].reasonCodes.includes('RESUME_OWNED_CLAIM'));
  const byId = new Map(candidates.map((item) => [item.task.id, item]));
  assert.deepEqual(byId.get('T-8').reasonCodes, ['RESUME_OWNED_CLAIM']);
  assert.deepEqual(byId.get('T-2').reasonCodes, []);
  assert.ok(byId.get('T-3').reasonCodes.includes('OTHER_OWNER'));
  assert.equal(byId.get('T-3').reasons.includes('归属其他成员'), true);
  assert.deepEqual(byId.get('T-7').availability, 'early');
  assert.ok(skipped.some((item) => item.id === 'T-11' && item.reasonCode === 'UNMET_DEPS'));
});

test('T-139: L6 natural-number tie-break puts T-2 before T-10', () => {
  const plan = { tasks: [task('T-10'), task('T-2')], milestones: [{ id: 'M1', name: 'M1', due: '2026-12-31' }] };
  const { candidates } = rankNextTasks({ plan, claims: {}, decisions: {}, metrics: {}, today: TODAY, actor: 'codex' });
  assert.deepEqual(candidates.map((item) => item.task.id), ['T-2', 'T-10']);
});

test('T-139: owner/milestone filters and skipped cap at maxSkipped', () => {
  const tasks = Array.from({ length: 30 }, (_, index) => task(`T-${index + 1}`, { status: 'blocked' }));
  const plan = { tasks, milestones: [{ id: 'M1', name: 'M1', due: '2026-12-31' }] };
  const { skipped, candidates } = rankNextTasks({ plan, claims: {}, decisions: {}, metrics: {}, today: TODAY, actor: 'codex' });
  assert.equal(candidates.length, 0);
  assert.equal(skipped.length, SCHEDULER_LIMITS.maxSkipped);
  const filtered = rankNextTasks({ plan, claims: {}, decisions: {}, metrics: {}, today: TODAY, actor: 'codex', owner: 'nobody' });
  assert.equal(filtered.candidates.length, 0);
});

test('T-139: L0 resume uses stored original actor alias and renews the same lease idempotently', (t) => {
  const root = fixture(t);
  writeTeam(root, [{ id: 'codex', aliases: ['cx'], dailyLimit: 5, kind: 'agent' }]);
  const stored = claimFor('T-1', 'CX', { leaseId: 'lease-original' });
  const project = makeProject(root, 'default', [task('T-1')], { claims: { 'T-1': stored } });
  const workspaces = workspaceFor([project]);
  const options = { today: TODAY, configRoot: root };

  const first = selectNextTask(project, workspaces, { actor: 'codex', claim: true, today: TODAY }, options);
  assert.equal(first.claimed, true);
  assert.equal(first.selected.id, 'T-1');
  assert.equal(first.claim.actor, 'CX', 'L0 续做回显已存储的原串 actor');
  assert.equal(first.claim.leaseId, 'lease-original');
  const second = selectNextTask(project, workspaces, { actor: ' cx ', claim: true, today: TODAY }, options);
  assert.equal(second.claimed, true, '别名写法不同也应识别为自持任务');
  assert.equal(second.claim.leaseId, 'lease-original', '幂等续租保留租约代次');
  assert.equal(readClaims(project.planPath).claims['T-1'].actor, 'CX');
});

test('T-139: dangling dependencies are skipped instead of throwing', () => {
  const plan = {
    tasks: [task('T-1', { deps: ['T-999'] }), task('T-2', { deps: ['T-998', 'T-997'] })],
    milestones: [{ id: 'M1', name: 'M1', due: '2026-12-31' }],
  };
  const { candidates, skipped } = rankNextTasks({ plan, claims: {}, decisions: {}, metrics: {}, today: TODAY, actor: 'codex' });
  assert.equal(candidates.length, 0);
  assert.deepEqual(skipped.map((item) => item.reasonCode), ['UNMET_DEPS', 'UNMET_DEPS']);
  assert.deepEqual(skipped[0].unmetDeps, ['T-999']);
});

test('T-139: pending blocking HITL decisions exclude tasks with decisionIds', (t) => {
  const root = fixture(t);
  const project = makeProject(root, 'default', [task('T-1'), task('T-2')]);
  writeDecisions(project.planPath, {
    version: 1, nextSeq: 2, decisions: [
      { id: 'DEC-1', taskId: 'T-1', status: 'pending', blocking: true, kind: 'approval', question: 'q' },
      { id: 'DEC-2', taskId: 'T-2', status: 'pending', blocking: false, kind: 'approval', question: 'q' },
    ],
    auditLog: [],
  });
  const decisions = JSON.parse(fs.readFileSync(decisionsPath(project.planPath), 'utf8'));
  const { candidates, skipped } = rankNextTasks({
    plan: parseFrontMatter(fs.readFileSync(project.planPath, 'utf8')),
    claims: {}, decisions, metrics: {}, today: TODAY, actor: 'codex',
  });
  assert.deepEqual(candidates.map((item) => item.task.id), ['T-2']);
  assert.deepEqual(skipped[0], { id: 'T-1', reasonCode: 'BLOCKED_BY_HITL', decisionIds: ['DEC-1'] });
});

test('T-139: corrupted team.json degrades to empty config with TEAM_CONFIG_INVALID warning', (t) => {
  const root = fixture(t);
  fs.mkdirSync(join(root, 'plan'), { recursive: true });
  writeFileSync(join(root, 'plan', 'team.json'), '{ this is not json', 'utf8');
  const project = makeProject(root, 'default', [task('T-1')]);
  const result = selectNextTask(project, workspaceFor([project]), { actor: 'alice', today: TODAY }, { today: TODAY, configRoot: root });
  assert.equal(result.candidates.length, 1);
  assert.ok(result.warnings.some((warning) => warning.code === 'TEAM_CONFIG_INVALID'));
  assert.equal(result.conflictPrecheck.dailyLimit, 2, '缺省 human 上限为 2');
});

test('T-139: unreadable cross projects are isolated with PROJECT_UNREADABLE warnings', (t) => {
  const root = fixture(t);
  const target = makeProject(root, 'default', [task('T-1')]);
  const good = makeProject(root, 'good', [task('T-2', { owner: 'alice' })]);
  const corrupt = makeProject(root, 'corrupt', [task('T-3')]);
  writeFileSync(join(corrupt.repoRoot, 'plan', 'plan.md'), 'not a plan', 'utf8');
  const missing = { id: 'missing', name: 'missing', repoRoot: join(root, 'missing'), planPath: join(root, 'missing', 'plan', 'plan.md') };
  const workspaces = workspaceFor([target, good, corrupt, missing], { throwFor: ['missing'] });
  const snapshot = readCrossProjectSnapshot({ workspaces, excludeProjectId: 'default', teamConfig: { version: 1, members: [] }, now: NOW });
  assert.equal(snapshot.projects.length, 1);
  assert.equal(snapshot.projects[0].projectId, 'good');
  assert.deepEqual(snapshot.warnings.map((warning) => warning.projectId).sort(), ['corrupt', 'missing']);
  assert.ok(snapshot.warnings.every((warning) => warning.code === 'PROJECT_UNREADABLE'));
  const result = selectNextTask(target, workspaces, { actor: 'alice', today: TODAY }, { today: TODAY, configRoot: root });
  assert.equal(result.conflictPrecheck.enforcement, 'best-effort-cross-project');
  assert.equal(result.warnings.filter((warning) => warning.code === 'PROJECT_UNREADABLE').length, 2);
});

test('T-139: global limit counts full active load, never bypassed by the 10-sample cap', (t) => {
  const root = fixture(t);
  writeTeam(root, [{ id: 'alice', kind: 'human', dailyLimit: 20 }]);
  const crossTasks = Array.from({ length: 21 }, (_, index) => task(`T-${index + 101}`));
  const crossClaims = Object.fromEntries(crossTasks.map((item) => [item.id, claimFor(item.id, 'alice')]));
  const target = makeProject(root, 'default', [task('T-1')]);
  const cross = makeProject(root, 'cross', crossTasks, { claims: crossClaims });
  const workspaces = workspaceFor([target, cross]);
  const crossSnapshot = readCrossProjectSnapshot({ workspaces, excludeProjectId: 'default', teamConfig: { version: 1, members: [] }, now: NOW });
  const precheck = precheckActorConflicts({
    actor: 'alice', candidateTask: { task: task('T-1'), resumeOwnedClaim: false },
    projectId: 'default', today: TODAY, now: NOW, crossSnapshot,
    targetClaims: {}, teamConfig: { version: 1, members: [{ id: 'alice', kind: 'human', dailyLimit: 20 }] },
  });
  assert.equal(precheck.activeClaimCount, 21);
  assert.equal(precheck.activeClaims.length, SCHEDULER_LIMITS.maxActiveClaimSamples);
  assert.equal(precheck.globalLimitReached, true);
  assert.equal(precheck.severity, 'block');

  assert.throws(() => selectNextTask(target, workspaces, { actor: 'alice', claim: true, today: TODAY }, { today: TODAY, configRoot: root }), (error) => {
    assert.equal(error.code, 'SCHEDULER_CONFLICT');
    assert.equal(error.details.activeClaims.length, 10);
    assert.equal(error.details.retryable, false);
    return true;
  });
  const overridden = selectNextTask(target, workspaces, { actor: 'alice', claim: true, allowConflict: true, today: TODAY }, { today: TODAY, configRoot: root });
  assert.equal(overridden.claimed, true);
  assert.equal(overridden.overrodeConflict, true);
  assert.equal(overridden.conflictPrecheck.overrodeConflict, true);
  const stored = readClaims(target.planPath);
  assert.equal(stored.auditLog.length, 1);
  assert.equal(stored.auditLog[0].type, 'scheduler_conflict_override');
  assert.equal(stored.auditLog[0].activeClaimCount, 21);
  assert.equal(stored.auditLog[0].leaseId, stored.claims['T-1'].leaseId);
});

test('T-139: schedule overlap only warns and never hard-blocks claiming', (t) => {
  const root = fixture(t);
  writeTeam(root, [{ id: 'alice', kind: 'human', dailyLimit: 1 }]);
  const target = makeProject(root, 'default', [task('T-1', { owner: 'alice' })]);
  const cross = makeProject(root, 'cross', [
    task('T-2', { owner: 'alice', start: '2026-12-10', end: '2026-12-12' }),
    task('T-3', { owner: 'alice', start: '2026-12-10', end: '2026-12-12' }),
  ]);
  const workspaces = workspaceFor([target, cross]);
  const result = selectNextTask(target, workspaces, { actor: 'alice', claim: true, today: TODAY }, { today: TODAY, configRoot: root });
  assert.equal(result.claimed, true);
  assert.equal(result.conflictPrecheck.globalLimitReached, false);
  assert.equal(result.conflictPrecheck.severity, 'warn');
  assert.ok(result.conflictPrecheck.overlapConflicts.length > 0);
  assert.ok(result.conflictPrecheck.overlapConflicts.length <= SCHEDULER_LIMITS.maxOverlapConflicts);
});

test('T-139: stale takeover requires explicit confirmation and passes takeoverStale through', (t) => {
  const root = fixture(t);
  const stale = claimFor('T-1', 'claude', { expiresAt: '2026-01-01T00:00:00.000Z' });
  const project = makeProject(root, 'default', [task('T-1')], { claims: { 'T-1': stale } });
  const workspaces = workspaceFor([project]);
  const options = { today: TODAY, configRoot: root };
  assert.throws(() => selectNextTask(project, workspaces, { actor: 'codex', claim: true, includeStaleClaims: true, today: TODAY }, options), (error) => {
    assert.equal(error.code, 'CLAIM_STALE_CONFIRM_REQUIRED');
    assert.equal(error.status, 409);
    return true;
  });
  const taken = selectNextTask(project, workspaces, {
    actor: 'codex', claim: true, includeStaleClaims: true, confirmStaleTakeover: true, today: TODAY,
  }, options);
  assert.equal(taken.claimed, true);
  assert.equal(taken.claim.actor, 'codex');
  assert.notEqual(taken.claim.leaseId, stale.leaseId);
  const config = readClaims(project.planPath);
  assert.equal(config.auditLog.at(-1).type, 'takeover');
  assert.equal(config.auditLog.at(-1).previousActor, 'claude');
});

test('T-144: an over-cap stale takeover persists both audits with the replacement lease', (t) => {
  const root = fixture(t);
  const stale = claimFor('T-1', 'claude', { expiresAt: '2026-01-01T00:00:00.000Z' });
  const target = makeProject(root, 'target', [task('T-1')], { claims: { 'T-1': stale } });
  const other = makeProject(root, 'other', [task('T-2')], { claims: { 'T-2': claimFor('T-2', 'codex') } });
  const workspaces = workspaceFor([target, other]);
  assert.equal(parseFrontMatter(fs.readFileSync(target.planPath, 'utf8')).project, target.id);
  const file = claimsPath(target.planPath);
  const before = fs.readFileSync(file, 'utf8');
  const input = { actor: 'codex', claim: true, allowConflict: true, includeStaleClaims: true, today: TODAY };
  const next = (extra) => selectNextTask(target, workspaces, { ...input, ...extra }, { configRoot: root });

  assert.throws(() => next({}), { code: 'CLAIM_STALE_CONFIRM_REQUIRED' });
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  assert.throws(() => failRenameTo(file, () => next({ confirmStaleTakeover: true })), { code: 'ATOMIC_REPLACE_FAILED' });
  assert.equal(fs.readFileSync(file, 'utf8'), before);

  const taken = next({ confirmStaleTakeover: true });
  assert.equal(taken.overrodeConflict, true);
  const stored = readClaims(target.planPath);
  assert.equal(stored.claims['T-1'].leaseId, taken.claim.leaseId);
  assert.notEqual(taken.claim.leaseId, stale.leaseId);
  assert.deepEqual(stored.auditLog.map(({ type, taskId }) => [type, taskId]), [
    ['takeover', 'T-1'], ['scheduler_conflict_override', 'T-1'],
  ]);
  assert.equal(stored.auditLog[0].previousLeaseId, stale.leaseId);
  assert.equal(stored.auditLog[0].newLeaseId, taken.claim.leaseId);
  assert.equal(stored.auditLog[1].leaseId, taken.claim.leaseId);
});

test('T-139: startImmediately partial failure returns ok:true and a retry converges', (t) => {
  const root = fixture(t);
  const project = makeProject(root, 'default', [task('T-1')]);
  const workspaces = workspaceFor([project]);
  const options = { today: TODAY, configRoot: root };
  const raw = fs.readFileSync(project.planPath, 'utf8');
  const partial = failRenameTo(project.planPath, () => selectNextTask(
    project, workspaces, { actor: 'codex', claim: true, startImmediately: true, today: TODAY }, options,
  ));
  assert.equal(partial.ok, true);
  assert.equal(partial.claimed, true);
  assert.equal(partial.claimed_but_not_started, true);
  assert.equal(partial.warningCode, 'CLAIMED_BUT_NOT_STARTED');
  assert.equal(partial.taskStarted, false);
  assert.equal(fs.readFileSync(project.planPath, 'utf8'), raw);
  const leaseId = partial.claim.leaseId;
  assert.equal(readClaims(project.planPath).claims['T-1'].leaseId, leaseId);

  const retried = selectNextTask(project, workspaces, { actor: 'codex', claim: true, startImmediately: true, today: TODAY }, options);
  assert.equal(retried.claimed, true, '同 actor 重试应收敛为 L0 续做，不触发 TASK_ALREADY_CLAIMED');
  assert.equal(retried.claim.leaseId, leaseId);
  assert.equal(retried.taskStarted, true);
  assert.equal(parseFrontMatter(fs.readFileSync(project.planPath, 'utf8')).tasks[0].status, 'doing');
  assert.equal(parseFrontMatter(fs.readFileSync(project.planPath, 'utf8')).tasks[0].progress, 10);
  assert.equal(parseFrontMatter(fs.readFileSync(project.planPath, 'utf8')).tasks[0].actualStart, TODAY);
});

test('T-139: unknown fields return INVALID_INPUT on both scheduler and MCP', (t) => {
  const root = fixture(t);
  const project = makeProject(root, 'default', [task('T-1')]);
  assert.throws(() => selectNextTask(project, workspaceFor([project]), { actor: 'codex', bogus: 1, today: TODAY }, { today: TODAY, configRoot: root }), (error) => {
    assert.equal(error.status, 400);
    assert.equal(error.code, 'INVALID_INPUT');
    assert.deepEqual(error.details.unknownFields, ['bogus']);
    return true;
  });
  assert.throws(() => selectNextTask(project, workspaceFor([project]), { actor: '', today: TODAY }, { today: TODAY, configRoot: root }), { code: 'INVALID_INPUT' });
  assert.throws(() => selectNextTask(project, workspaceFor([project]), { actor: 'codex', limit: 11, today: TODAY }, { today: TODAY, configRoot: root }), { code: 'INVALID_INPUT' });
  assert.throws(() => selectNextTask(project, workspaceFor([project]), { actor: 'codex', ttlMinutes: 4, today: TODAY }, { today: TODAY, configRoot: root }), { code: 'INVALID_INPUT' });

  const service = createMcpService(root);
  const result = service.callTool('plan_next_task', { actor: 'codex', bogus: 1, today: TODAY }).structuredContent;
  assert.equal(result.status, 400);
  assert.equal(result.code, 'INVALID_INPUT');
  assert.deepEqual(result.unknownFields, ['bogus']);
});

async function startCockpit(t, root) {
  const socket = createServer();
  await new Promise((done) => socket.listen(0, '127.0.0.1', done));
  const port = socket.address().port;
  await new Promise((done) => socket.close(done));
  const child = spawn(process.execPath, ['server/server.mjs'], { cwd: resolve('.'), env: { ...process.env, TASK_COCKPIT_HOME: root, PORT: String(port) } });
  t.after(() => {
    child.kill();
    if (child.exitCode === null && child.signalCode === null) return new Promise((done) => child.once('exit', done));
    return undefined;
  });
  const base = `http://127.0.0.1:${port}`;
  let ready;
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try { ready = await fetch(`${base}/api/meta`); if (ready.ok) break; } catch { /* waiting */ }
    await delay(100);
  }
  assert.ok(ready?.ok, 'cockpit server should start');
  return base;
}

async function startSchedulerFixture(t, root, projects) {
  fs.mkdirSync(join(root, 'plan'), { recursive: true });
  writeFileSync(join(root, 'plan', 'workspaces.json'), JSON.stringify({ default: projects[0].id, projects }), { flag: 'wx' });
  const base = await startCockpit(t, root);
  const registry = await fetch(`${base}/api/projects`);
  assert.equal(registry.status, 200);
  const registered = (await registry.json()).projects;
  assert.deepEqual(registered.map(({ id, repoRoot, planPath }) => ({ id, repoRoot, planPath })),
    projects.map(({ id, repoRoot, planPath }) => ({ id, repoRoot, planPath })));
  for (const project of projects) {
    const response = await fetch(`${base}/api/plan?project=${project.id}`);
    assert.equal(response.status, 200);
    const plan = await response.json();
    assert.equal(plan.projectId, project.id);
    assert.equal(plan.data.project, project.name);
    assert.deepEqual(plan.errors, []);
  }
  return base;
}

async function postFixture(base, endpoint, { id }, input) {
  const response = await fetch(`${base}${endpoint}?project=${id}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
  });
  return { status: response.status, body: await response.json() };
}

test('T-144: same-number tasks count across projects and owned continuation still reuses its lease', async (t) => {
  const root = fixture(t);
  const target = makeProject(root, 'target', [task('T-5')]);
  const other = makeProject(root, 'other', [task('T-5')]);
  writeTeam(root, [{ id: 'codex', kind: 'agent', dailyLimit: 1, aliases: ['cx'] }]);
  const base = await startSchedulerFixture(t, root, [target, other]);
  const next = (project, input) => postFixture(base, '/api/claims/next', project, { actor: 'codex', today: TODAY, ...input });

  const ordinary = await next(other, { actor: 'cx', claim: true, allowConflict: true });
  assert.equal(ordinary.status, 200);
  assert.equal(ordinary.body.claimed, true);
  assert.equal(ordinary.body.overrodeConflict, undefined);
  assert.deepEqual(readClaims(other.planPath).auditLog, []);

  const recommendation = await next(target, {});
  assert.equal(recommendation.status, 200);
  assert.equal(recommendation.body.selected.id, 'T-5');
  const precheck = recommendation.body.conflictPrecheck;
  assert.equal(precheck.globalLimitReached, true);
  assert.equal(precheck.activeClaimCount, 1);
  assert.deepEqual(precheck.activeClaims.map(({ projectId, taskId }) => [projectId, taskId]), [['other', 'T-5']]);
  assert.deepEqual(precheck.overlapConflicts, [{ date: TODAY, count: 2, projectCount: 2, overloaded: true, dailyLimit: 1 }]);
  assert.equal(precheck.crossProjectParallel, true);

  const blocked = await next(target, { claim: true });
  assert.equal(blocked.status, 409);
  assert.equal(blocked.body.code, 'SCHEDULER_CONFLICT');
  assert.equal(blocked.body.retryable, false);
  assert.equal(blocked.body.conflictPrecheck.activeClaimCount, 1);
  assert.equal(fs.existsSync(claimsPath(target.planPath)), false);

  const override = await next(target, { actor: 'cx', claim: true, allowConflict: true, startImmediately: true });
  assert.equal(override.status, 200);
  assert.equal(override.body.claimed, true);
  assert.equal(override.body.taskStarted, true);
  assert.equal(override.body.overrodeConflict, true);
  assert.equal(override.body.conflictPrecheck.overrodeConflict, true);
  const saved = await fetch(`${base}/api/claims?project=${target.id}`);
  assert.equal(saved.status, 200);
  const { auditLog } = await saved.json();
  assert.deepEqual(auditLog, readClaims(target.planPath).auditLog);
  assert.equal(auditLog.length, 1);
  assert.deepEqual(auditLog[0], {
    id: auditLog[0].id, at: override.body.claim.claimedAt, type: 'scheduler_conflict_override',
    projectId: 'target', taskId: 'T-5', actor: 'cx', canonicalId: 'codex', leaseId: override.body.claim.leaseId,
    dailyLimit: 1, activeClaimCount: 1, overrodeConflict: true,
  });
  assert.ok(auditLog[0].id);

  const resumed = await next(other, { claim: true });
  assert.equal(resumed.status, 200);
  assert.equal(resumed.body.claimed, true);
  assert.equal(resumed.body.conflictPrecheck.activeClaimCount, 1);
  assert.equal(resumed.body.conflictPrecheck.globalLimitReached, true);
  assert.equal(resumed.body.conflictPrecheck.resumeOwnedClaim, true);
  assert.equal(resumed.body.claim.actor, 'cx');
  assert.equal(resumed.body.claim.leaseId, ordinary.body.claim.leaseId);
  const resumedWithFlag = await next(other, { claim: true, allowConflict: true });
  assert.equal(resumedWithFlag.status, 200);
  assert.equal(resumedWithFlag.body.overrodeConflict, undefined);
  assert.deepEqual(readClaims(other.planPath).auditLog, []);
});

test('T-144: pending decisions block scheduling, unreadable decisions fail closed, and missing decisions allow claims', async (t) => {
  const root = fixture(t);
  const project = makeProject(root, 'gate', [task('T-7')]);
  const base = await startSchedulerFixture(t, root, [project]);
  const next = (input) => postFixture(base, '/api/claims/next', project, { actor: 'codex', today: TODAY, ...input });

  const requested = await postFixture(base, '/api/decisions', project, {
    actor: 'claude', taskId: 'T-7', kind: 'approval', blocking: true, question: 'Proceed with this task?',
  });
  assert.equal(requested.status, 200);
  const pending = await next({ claim: true });
  assert.equal(pending.status, 200);
  assert.equal(pending.body.claimed, false);
  assert.equal(pending.body.selected, null);
  assert.deepEqual(pending.body.skipped, [{ id: 'T-7', reasonCode: 'BLOCKED_BY_HITL', decisionIds: [requested.body.decision.id] }]);

  const file = decisionsPath(project.planPath);
  withPlanLock(project.planPath, () => writeFileSync(file, '{"version":1,', 'utf8'));
  for (const input of [{}, { claim: true, allowConflict: true, startImmediately: true }]) {
    const unreadable = await next(input);
    assert.equal(unreadable.status, 500);
    assert.equal(unreadable.body.ok, false);
    assert.equal(unreadable.body.code, 'DECISIONS_UNREADABLE');
    assert.equal(unreadable.body.selected, undefined);
  }
  const mcp = createMcpService(root, { configRoot: root, defaultRepoRoot: project.repoRoot });
  const viaMcp = mcp.callTool('plan_next_task', { projectId: project.id, actor: 'codex', claim: true, today: TODAY });
  assert.equal(viaMcp.isError, true);
  assert.equal(viaMcp.structuredContent.status, 500);
  assert.equal(viaMcp.structuredContent.code, 'DECISIONS_UNREADABLE');
  assert.equal(fs.existsSync(claimsPath(project.planPath)), false);
  assert.equal(parseFrontMatter(fs.readFileSync(project.planPath, 'utf8')).tasks[0].status, 'todo');

  withPlanLock(project.planPath, () => fs.unlinkSync(file));
  const missing = await next({ claim: true });
  assert.equal(missing.status, 200);
  assert.equal(missing.body.claimed, true);
  assert.equal(missing.body.selected.id, 'T-7');
});

test('T-139: MCP plan_next_task and POST /api/claims/next stay behaviorally aligned', async (t) => {
  const root = fixture(t);
  const project = makeProject(root, 'default', [task('T-1', { owner: 'codex' }), task('T-2')], { dir: root });
  // server.mjs 用模块级 root 作为 defaultRepoRoot，需在 configRoot 显式注册临时项目。
  writeFileSync(join(root, 'plan', 'workspaces.json'), `${JSON.stringify({
    default: 'default',
    projects: [{ id: 'default', name: 'default', repoRoot: root, planPath: project.planPath }],
  }, null, 2)}\n`, 'utf8');
  const service = createMcpService(root);
  const viaMcp = service.callTool('plan_next_task', { actor: 'codex', today: TODAY }).structuredContent;
  assert.equal(viaMcp.ok, true);
  assert.equal(viaMcp.selected.id, 'T-1');

  const base = await startCockpit(t, root);
  const invalid = await fetch(`${base}/api/claims/next?project=default`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ actor: 'codex', bogus: 1, today: TODAY }),
  });
  assert.equal(invalid.status, 400);
  const invalidBody = await invalid.json();
  assert.equal(invalidBody.code, 'INVALID_INPUT');
  assert.deepEqual(invalidBody.unknownFields, ['bogus']);

  const viaHttp = await fetch(`${base}/api/claims/next?project=default`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ actor: 'codex', today: TODAY }),
  });
  assert.equal(viaHttp.status, 200);
  const httpBody = await viaHttp.json();
  assert.equal(httpBody.selected.id, viaMcp.selected.id);
  assert.deepEqual(httpBody.candidates.map((item) => item.task.id), viaMcp.candidates.map((item) => item.task.id));
});

function startMcpProcess(root) {
  const child = spawn(process.execPath, ['server/mcp.mjs', '--root', root], { cwd: resolve('.'), stdio: ['pipe', 'pipe', 'pipe'] });
  let buffer = '';
  let nextId = 0;
  const pending = new Map();
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    buffer += chunk;
    let index;
    while ((index = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, index).trim();
      buffer = buffer.slice(index + 1);
      if (!line) continue;
      let message;
      try { message = JSON.parse(line); } catch { continue; }
      const done = pending.get(message.id);
      if (done) { pending.delete(message.id); done(message); }
    }
  });
  child.stderr.on('data', () => {});
  const call = (method, params) => new Promise((resolvePromise, reject) => {
    const id = ++nextId;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`MCP timeout: ${method}`)); }, 15000);
    pending.set(id, (message) => { clearTimeout(timer); resolvePromise(message); });
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  });
  return { child, call, close: () => child.kill() };
}

let lockBusyRetries = 0;

async function nextTaskWithRetry(session, args) {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const response = await session.call('tools/call', { name: 'plan_next_task', arguments: args });
    const output = response.result?.structuredContent;
    assert.ok(output, `unexpected MCP response: ${JSON.stringify(response)}`);
    if (output.code === 'LOCK_BUSY' && output.retryable === true) {
      lockBusyRetries += 1;
      await delay(20 + attempt * 5);
      continue;
    }
    return output;
  }
  assert.fail('LOCK_BUSY retries exhausted');
}

test('T-139: two spawned processes on one candidate yield exactly one winner', async (t) => {
  const root = fixture(t);
  const project = makeProject(root, 'default', [task('T-1')], { dir: root });
  lockBusyRetries = 0;
  const sessions = [startMcpProcess(root), startMcpProcess(root)];
  t.after(() => sessions.forEach((session) => session.close()));
  for (const session of sessions) await session.call('ping', {});
  const results = await Promise.all(sessions.map((session) => nextTaskWithRetry(session, {
    actor: session === sessions[0] ? 'codex' : 'claude', claim: true, today: TODAY,
  })));
  t.diagnostic(`single-candidate LOCK_BUSY retries: ${lockBusyRetries}`);
  assert.equal(results.filter((result) => result.claimed === true).length, 1);
  assert.equal(results.filter((result) => result.claimed === false).length, 1);
  assert.deepEqual(Object.keys(readClaims(project.planPath).claims), ['T-1']);
});

test('T-139: two spawned processes on multiple candidates never hold the same task', async (t) => {
  const root = fixture(t);
  const project = makeProject(root, 'default', [task('T-1'), task('T-2')], { dir: root });
  lockBusyRetries = 0;
  const sessions = [startMcpProcess(root), startMcpProcess(root)];
  t.after(() => sessions.forEach((session) => session.close()));
  for (const session of sessions) await session.call('ping', {});
  const results = await Promise.all(sessions.map((session) => nextTaskWithRetry(session, {
    actor: session === sessions[0] ? 'codex' : 'claude', claim: true, today: TODAY,
  })));
  t.diagnostic(`multi-candidate LOCK_BUSY retries: ${lockBusyRetries}`);
  assert.deepEqual(results.map((result) => result.claimed), [true, true]);
  const claimedIds = results.map((result) => result.selected.id);
  assert.equal(new Set(claimedIds).size, 2);
  const config = readClaims(project.planPath);
  assert.deepEqual(Object.keys(config.claims).sort(), ['T-1', 'T-2']);
  assert.deepEqual(new Set(Object.values(config.claims).map((claim) => claim.actor)), new Set(['codex', 'claude']));
});

test('T-139: LOCK_BUSY maps to 409 with retryable:true on scheduler, MCP plan_next_task, and POST /api/claims/next', async (t) => {
  const root = fixture(t);
  const project = makeProject(root, 'default', [task('T-1', { owner: 'codex' })], { dir: root });
  writeFileSync(join(root, 'plan', 'workspaces.json'), `${JSON.stringify({
    default: 'default',
    projects: [{ id: 'default', name: 'default', repoRoot: root, planPath: project.planPath }],
  }, null, 2)}\n`, 'utf8');
  const service = createMcpService(root);

  withPlanLock(project.planPath, () => {
    const mcpBusy = service.callTool('plan_next_task', { actor: 'codex', claim: true, today: TODAY });
    assert.equal(mcpBusy.isError, true);
    assert.equal(mcpBusy.structuredContent.ok, false);
    assert.equal(mcpBusy.structuredContent.status, 409);
    assert.equal(mcpBusy.structuredContent.code, 'LOCK_BUSY');
    assert.equal(mcpBusy.structuredContent.retryable, true);
  });

  const base = await startCockpit(t, root);
  const lockDir = `${project.planPath}.lock`;
  const ownerFile = join(lockDir, 'owner.json');
  fs.mkdirSync(lockDir, { mode: 0o700 });
  writeFileSync(ownerFile, JSON.stringify({
    holderId: randomUUID(),
    pid: process.pid,
    acquiredAt: new Date().toISOString(),
  }), { flag: 'wx', mode: 0o600 });
  try {
    const httpBusy = await fetch(`${base}/api/claims/next?project=default`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ actor: 'codex', claim: true, today: TODAY }),
    });
    assert.equal(httpBusy.status, 409);
    const body = await httpBusy.json();
    assert.equal(body.ok, false);
    assert.equal(body.code, 'LOCK_BUSY');
    assert.equal(body.retryable, true);
  } finally {
    rmSync(lockDir, { recursive: true, force: true });
  }
});
