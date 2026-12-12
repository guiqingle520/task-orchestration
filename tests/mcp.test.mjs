import { test } from 'node:test';
import assert from 'node:assert/strict';
import childProcess, { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import { mkdtemp, mkdir, opendir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { claimsPath, readClaims, writeClaims } from '../server/claims.mjs';
import { withPlanLock } from '../server/plan-lock.mjs';
import { serializePlanMarkdown } from '../scripts/validate-plan.mjs';
import { archivePlanMilestones } from '../server/archive.mjs';
import { decisionsPath, requestDecision, resolveDecision } from '../server/decisions.mjs';
import { createMcpService, MCP_TOOL_DEFINITIONS } from '../server/mcp.mjs';
import { contextVersionFor } from '../server/task-context.mjs';

async function taskContextFixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'plan-task-context-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const planPath = join(root, 'plan', 'plan.md');
  await mkdir(join(root, 'plan'));
  const makeTask = (id, deps, status = 'todo', progress = 0) => ({
    id, title: `Task ${id}`, owner: 'codex', milestone: 'M1', start: '2026-12-01', end: '2026-12-01', deps,
    status, progress, actualStart: status === 'todo' ? null : '2026-12-01', actualEnd: status === 'done' ? '2026-12-01' : null,
  });
  const plan = serializePlanMarkdown({
    project: 'Task context demo',
    milestones: [{ id: 'M1', name: 'Delivery', due: '2026-12-01' }],
    tasks: [makeTask('T-1', ['T-4', 'T-3']), makeTask('T-10', ['T-1']), makeTask('T-2', ['T-1']),
      makeTask('T-3', [], 'done', 100), makeTask('T-4', [], 'doing', 20)],
  }, '---\nproject: Fixture\n---\n\n| 任务 | 验收标准 |\n|---|---|\n| T-1 | Verify the handoff. |\n');
  await writeFile(planPath, plan, 'utf8');
  const service = createMcpService(root, { configRoot: root, defaultRepoRoot: root });
  const context = (input = {}) => {
    const response = service.callTool('plan_get_task_context', { id: 'T-1', ...input });
    assert.equal(response.isError, undefined, response.structuredContent.message);
    return response.structuredContent;
  };
  return { root, planPath, plan, service, context };
}

test('T-140: task context aggregates a single task, dependencies, milestone progress, claims, decisions and recent activity', async (t) => {
  const { planPath, service, context } = await taskContextFixture(t);
  const claimed = service.callTool('plan_claim_task', { id: 'T-1', actor: 'codex', note: 'handoff' }).structuredContent;
  assert.ok(claimed.ok);
  const decision = service.callTool('plan_request_decision', { taskId: 'T-1', actor: 'codex', question: 'Proceed?' }).structuredContent;
  assert.ok(decision.ok);

  const claims = readClaims(planPath);
  for (let index = 0; index < 12; index++) {
    const event = { id: `event-${index}`, taskId: 'T-1', type: 'claim', at: new Date(index * 1000).toISOString() };
    claims[index % 2 ? 'auditLog' : 'activityLog'].push(event);
  }
  claims.auditLog.push({ id: 'other-task', taskId: 'T-10', at: new Date(Date.now() + 1000).toISOString() });
  writeClaims(planPath, claims);

  const full = context({ id: ' T-1 ', projectId: 'default' });
  assert.equal(full.ok, true);
  assert.equal(full.projectId, 'default');
  assert.match(full.generatedAt, /^\d{4}-\d{2}-\d{2}T/);
  assert.match(full.revision, /^[a-f0-9]{64}$/);
  assert.match(full.contextVersion, /^[a-f0-9]{16}$/);
  assert.deepEqual(full.task, service.callTool('plan_get_task', { id: 'T-1' }).structuredContent.task);
  assert.deepEqual(full.milestone, { id: 'M1', name: 'Delivery', due: '2026-12-01', progress: 24, taskCount: 5, doneCount: 1 });
  assert.equal(full.acceptance, 'Verify the handoff.');
  assert.deepEqual(full.upstream, [
    { id: 'T-4', title: 'Task T-4', status: 'doing', progress: 20, actualEnd: null, missing: false },
    { id: 'T-3', title: 'Task T-3', status: 'done', progress: 100, actualEnd: '2026-12-01', missing: false },
  ]);
  assert.deepEqual(full.downstream, [
    { id: 'T-2', title: 'Task T-2', status: 'todo', progress: 0 },
    { id: 'T-10', title: 'Task T-10', status: 'todo', progress: 0 },
  ]);
  assert.equal(full.claim.leaseId, claimed.claim.leaseId);
  assert.equal(full.claim.actor, 'codex');
  assert.equal(full.claim.state, 'active');
  assert.deepEqual(full.decisions, { items: [decision.decision], pendingBlocking: [decision.decision], nextAction: 'WAIT_FOR_HUMAN' });
  assert.equal(full.activity.length, 10);
  assert.ok(full.activity.some((event) => event.type === 'requested' && event.decisionId === decision.decision.id));
  assert.ok(full.activity.some((event) => event.type === 'claim' && event.leaseId === claimed.claim.leaseId));
  assert.ok(full.activity.every((event) => event.taskId === 'T-1'));
  assert.deepEqual(full.activity.slice(2).map((event) => event.id), ['event-11', 'event-10', 'event-9', 'event-8', 'event-7', 'event-6', 'event-5', 'event-4']);
  assert.match(full.specSummary, /status.*progress.*actualStart.*actualEnd/);

  const compact = context({ includeGit: false, includeActivity: false, includeSpecSummary: false });
  assert.equal(compact.contextVersion, full.contextVersion);
  for (const field of ['git', 'activity', 'specSummary']) assert.equal(Object.hasOwn(compact, field), false);
  assert.equal(context({ id: 'T-2', includeGit: false }).claim, null);
  assert.equal(context({ id: 'T-2', includeGit: false }).acceptance, '未填写');
});

test('T-140: fingerprint ignores activity, time and renewal but detects changes to execution context', async (t) => {
  const { planPath, plan, service, context } = await taskContextFixture(t);
  const project = { id: 'default', planPath };
  const clock = t.mock.method(Date, 'now', () => Date.parse('2026-12-11T12:00:00Z'));
  const readContext = () => context({ includeGit: false });
  const claim = service.callTool('plan_claim_task', { id: 'T-1', actor: 'codex', ttlMinutes: 20 }).structuredContent.claim;
  const decision = requestDecision(project, { taskId: 'T-1', actor: 'codex', question: 'Proceed?' });
  const original = readContext();

  clock.mock.mockImplementation(() => Date.parse('2026-12-11T12:02:00Z'));
  const elapsed = readContext();
  assert.notEqual(elapsed.generatedAt, original.generatedAt);
  assert.notEqual(elapsed.claim.remainingMinutes, original.claim.remainingMinutes);
  assert.equal(elapsed.contextVersion, original.contextVersion);

  const renewed = service.callTool('plan_heartbeat_task', { id: 'T-1', actor: claim.actor, leaseId: claim.leaseId, ttlMinutes: 30 });
  assert.equal(renewed.isError, undefined);
  const afterRenewal = readContext();
  assert.notEqual(afterRenewal.claim.heartbeatAt, original.claim.heartbeatAt);
  assert.notEqual(afterRenewal.claim.expiresAt, original.claim.expiresAt);
  assert.equal(afterRenewal.contextVersion, original.contextVersion);

  const config = readClaims(planPath);
  config.claims['T-1'].actor = 'agent-b';
  config.activityLog = [];
  writeClaims(planPath, config);
  const afterActor = readContext();
  assert.equal(afterActor.revision, afterRenewal.revision);
  assert.equal(afterActor.claim.leaseId, afterRenewal.claim.leaseId);
  assert.notEqual(afterActor.contextVersion, afterRenewal.contextVersion);
  assert.equal(contextVersionFor({ ...afterActor, claim: afterRenewal.claim }), afterRenewal.contextVersion);

  resolveDecision(project, { id: decision.decision.id, resolution: 'approved', humanNote: 'Go ahead.' });
  const afterDecision = readContext();
  assert.equal(afterDecision.revision, afterActor.revision);
  assert.notEqual(afterDecision.contextVersion, afterActor.contextVersion);
  assert.equal(afterDecision.decisions.nextAction, 'RESUME_TASK');

  await writeFile(planPath, plan.replace('progress: 20', 'progress: 60'), 'utf8');
  const afterDependency = readContext();
  assert.equal(afterDependency.upstream[0].progress, 60);
  assert.notEqual(afterDependency.contextVersion, afterDecision.contextVersion);
  assert.notEqual(contextVersionFor({ ...afterDependency, revision: afterDecision.revision }), afterDecision.contextVersion);

  await writeFile(planPath, plan.replace('Verify the handoff.', 'Verify the API contract.'), 'utf8');
  const afterAcceptance = readContext();
  assert.equal(afterAcceptance.acceptance, 'Verify the API contract.');
  assert.notEqual(afterAcceptance.contextVersion, afterDecision.contextVersion);
  assert.notEqual(contextVersionFor({ ...afterAcceptance, revision: afterDecision.revision }), afterDecision.contextVersion);
});

test('T-140: blocking decisions take precedence and the latest resolution breaks timestamp ties by numeric ID', async (t) => {
  const { planPath, context } = await taskContextFixture(t);
  const readContext = () => context({ includeGit: false });
  const saveDecisions = (decisions) => writeFile(decisionsPath(planPath), JSON.stringify({
    version: 1, nextSeq: 13, decisions, auditLog: [],
  }), 'utf8');
  const time = '2026-12-11T12:00:00.000Z';
  const decision = (id, status, overrides) => ({
    id, taskId: 'T-1', kind: 'approval', question: 'Proceed?', status, resolvedAt: time, ...overrides,
  });
  const approved = decision('DEC-2', 'approved');
  const rejected = decision('DEC-10', 'rejected');
  const optional = decision('DEC-11', 'pending', { blocking: false, resolvedAt: null });
  const unrelated = decision('DEC-12', 'pending', { taskId: 'T-10' });
  const blocking = decision('DEC-1', 'pending', { resolvedAt: null });

  assert.equal(readContext().decisions.nextAction, 'RESUME_TASK');
  await saveDecisions([rejected, approved, optional, unrelated, blocking]);
  assert.equal(readContext().decisions.nextAction, 'WAIT_FOR_HUMAN');
  await saveDecisions([rejected, approved, optional, unrelated]);
  const stopped = readContext();
  assert.equal(stopped.decisions.nextAction, 'STOP_AND_REVISE');
  assert.deepEqual(stopped.decisions.items.map(({ id }) => id), ['DEC-2', 'DEC-10', 'DEC-11']);
  assert.deepEqual(stopped.decisions.pendingBlocking, []);
  await saveDecisions([optional, approved, unrelated, rejected]);
  assert.equal(readContext().contextVersion, stopped.contextVersion);
  await saveDecisions([rejected, { ...approved, resolvedAt: '2026-12-11T12:00:00.001Z' }, optional]);
  assert.equal(readContext().decisions.nextAction, 'RESUME_TASK');
});

test('T-140: Git context reads branch, head and exact task references, and degrades for detached, empty and non-Git projects', async (t) => {
  const { root, context } = await taskContextFixture(t);
  const git = (...args) => execFileSync('git', [
    '-c', 'user.name=Task context test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false',
    '-c', `core.hooksPath=${join(root, 'no-hooks')}`, ...args,
  ], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const noGit = context();
  assert.deepEqual(noGit.git, { available: false, branch: null, head: null, relatedCommits: [] });

  git('init', '--initial-branch=task-context-main');
  assert.deepEqual(context().git, { available: true, branch: 'task-context-main', head: null, relatedCommits: [] });
  git('commit', '--allow-empty', '-m', 'Subject references T-1');
  git('commit', '--allow-empty', '-m', 'Reference in body', '-m', 'Details\tinclude T-1 here.');
  git('commit', '--allow-empty', '-m', 'Only T-10');
  const normal = context();
  assert.equal(normal.git.available, true);
  assert.equal(normal.git.branch, 'task-context-main');
  assert.equal(normal.git.head, git('rev-parse', '--short', 'HEAD'));
  assert.deepEqual(normal.git.relatedCommits, [
    { hash: git('rev-parse', '--short', 'HEAD~1'), date: git('show', '-s', '--format=%cs', 'HEAD~1'), subject: 'Reference in body' },
    { hash: git('rev-parse', '--short', 'HEAD~2'), date: git('show', '-s', '--format=%cs', 'HEAD~2'), subject: 'Subject references T-1' },
  ]);
  assert.equal(normal.contextVersion, noGit.contextVersion);

  for (let index = 1; index <= 6; index++) git('commit', '--allow-empty', '-m', `T-1 follow-up ${index}`);
  git('checkout', '--detach', 'HEAD');
  const detached = context();
  assert.equal(detached.git.available, true);
  assert.equal(detached.git.branch, null);
  assert.equal(detached.git.head, git('rev-parse', '--short', 'HEAD'));
  assert.deepEqual(detached.git.relatedCommits.map(({ subject }) => subject), [6, 5, 4, 3, 2].map((n) => `T-1 follow-up ${n}`));
  assert.equal(detached.contextVersion, noGit.contextVersion);
  assert.equal(Object.hasOwn(context({ includeGit: false }), 'git'), false);
});

test('T-140: missing tasks return an exact bounded archive hint without following archive directory links', async (t) => {
  const { root, service } = await taskContextFixture(t);
  const archiveDir = join(root, 'plan', 'archive');
  const lookup = (id) => service.callTool('plan_get_task_context', { id }).structuredContent;
  const archive = (aid, id, body = '') => `---\narchiveId: ${aid}\nmilestones:\n  - id: M3\ntasks:\n  - id: "${id}" # archived\n---\n${body}`;

  const absent = lookup('T-99');
  assert.equal(absent.status, 404);
  assert.equal(absent.code, 'TASK_NOT_FOUND');
  assert.match(absent.hint, /plan_list_archives.*plan_get_archive/);
  assert.equal(Object.hasOwn(absent, 'archivedIn'), false);

  const linked = join(root, 'outside-archive');
  await mkdir(linked);
  await writeFile(join(linked, 'linked.md'), archive('linked', 'T-99'));
  await symlink(linked, archiveDir, process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal(Object.hasOwn(lookup('T-99'), 'archivedIn'), false);
  await rm(archiveDir);
  await mkdir(archiveDir);

  await Promise.all([
    writeFile(join(archiveDir, 'matched.md'), archive('history-99', 'T-99')),
    writeFile(join(archiveDir, 'prefix.md'), archive('prefix', 'T-999')),
    writeFile(join(archiveDir, 'body.md'), archive('body', 'T-999', '  - id: T-99\n')),
    writeFile(join(archiveDir, 'invalid name.md'), archive('bad-name', 'T-99')),
    writeFile(join(archiveDir, 'invalid-data.md'), '---\ntasks:\n  - id: T-99\n---\n'),
    writeFile(join(archiveDir, 'oversized.md'), archive('oversized', 'T-99', 'x'.repeat(2 * 1024 * 1024))),
  ]);
  const found = lookup('T-99');
  assert.equal(found.status, 404);
  assert.equal(found.code, 'TASK_NOT_FOUND');
  assert.deepEqual(found.archivedIn, [{ name: 'matched.md', archiveId: 'history-99' }]);
  assert.match(found.hint, /plan_list_archives.*plan_get_archive/);

  await Promise.all(Array.from({ length: 32 }, (_, index) => {
    const name = `batch-${index}`;
    return writeFile(join(archiveDir, `${name}.md`), archive(name, 'T-98'));
  }));
  assert.equal(lookup('T-98').archivedIn.length, 5);

  // Directory order varies by filesystem. Choose the last existing candidate
  // without changing its directory entry, so it is beyond the scan limit.
  let last;
  for await (const entry of await opendir(archiveDir)) last = entry.name;
  await writeFile(join(archiveDir, last), archive('beyond-limit', 'T-97'));
  assert.equal(Object.hasOwn(lookup('T-97'), 'archivedIn'), false);
});

test('T-140: Git and archive I/O start after the snapshot lock is released, and the Git opt-out skips execution', async (t) => {
  const { root, planPath, context, service } = await taskContextFixture(t);
  const lockPath = `${await realpath(planPath)}.lock`;
  await mkdir(join(root, 'plan', 'archive'));
  const openDir = fs.opendirSync;
  const io = [];
  const git = t.mock.method(childProcess, 'spawnSync', (command, args, options) => {
    io.push({ operation: args[0], locked: fs.existsSync(lockPath) });
    assert.equal(command, 'git');
    assert.equal(options.cwd, fs.realpathSync(root));
    assert.equal(options.timeout, 800);
    assert.equal(options.maxBuffer, 1024 * 1024);
    assert.deepEqual(options.stdio, ['ignore', 'pipe', 'ignore']);
    return args[0] === 'symbolic-ref' ? { status: 0, stdout: 'test-branch\n' }
      : { status: 0, stdout: '123abcd\t2026-12-11\tT-1 progress\t\x1e\n' };
  });
  const archive = t.mock.method(fs, 'opendirSync', (...args) => {
    io.push({ operation: 'archive', locked: fs.existsSync(lockPath) });
    return openDir(...args);
  });
  syncBuiltinESMExports();
  try {
    context({ includeGit: false });
    assert.deepEqual(io, []);
    assert.equal(context().git.head, '123abcd');
    assert.equal(service.callTool('plan_get_task_context', { id: 'T-99' }).structuredContent.code, 'TASK_NOT_FOUND');
    assert.deepEqual(io, ['symbolic-ref', 'log', 'archive'].map((operation) => ({ operation, locked: false })));
  } finally {
    git.mock.restore();
    archive.mock.restore();
    syncBuiltinESMExports();
  }
});

function createNdjsonClient(child) {
  let buf = '';
  const waiters = new Map();
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    buf += chunk;
    let idx;
    while ((idx = buf.indexOf('\n')) !== -1) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (!line) continue;
      const msg = JSON.parse(line);
      const resolveWaiter = waiters.get(msg.id);
      if (resolveWaiter) {
        waiters.delete(msg.id);
        resolveWaiter(msg);
      }
    }
  });
  let nextId = 1;
  return {
    request(method, params = {}) {
      const id = nextId++;
      return new Promise((resolvePromise) => {
        waiters.set(id, resolvePromise);
        child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
      });
    },
    notify(method, params = {}) {
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n');
    },
  };
}

test('T-60: stdio MCP server supports query, validate, role guard, and dual-agent 409 conflict detection', { timeout: 15000 }, async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'plan-mcp-'));
  await mkdir(join(root, 'plan'));
  const samplePlan = [
    '---',
    'project: mcp-demo',
    'milestones:',
    '  - id: M1',
    '    name: 核心交付',
    '    due: 2026-11-30',
    'tasks:',
    '  - id: T-1',
    '    title: 实现 MCP 查询工具',
    '    owner: antigravity',
    '    milestone: M1',
    '    start: 2026-11-18',
    '    end: 2026-11-20',
    '    deps: []',
    '    status: doing',
    '    progress: 20',
    '    actualStart: 2026-11-18',
    '    actualEnd: null',
    '  - id: T-2',
    '    title: 联调下游任务',
    '    owner: codex',
    '    milestone: M1',
    '    start: 2026-11-21',
    '    end: 2026-11-22',
    '    deps: [T-1]',
    '    status: todo',
    '    progress: 0',
    '    actualStart: null',
    '    actualEnd: null',
    '---',
    '',
    '# 计划说明',
    '',
    '| 任务 | 验收标准 |',
    '|---|---|',
    '| T-1 | 查询与校验通过后再允许带冲突锁写回。 |',
    '',
  ].join('\n');
  const planPath = join(root, 'plan', 'plan.md');
  await writeFile(planPath, samplePlan, 'utf8');

  const child = spawn(process.execPath, [resolve('server/mcp.mjs'), '--root', root], {
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  t.after(async () => {
    child.kill();
    if (child.exitCode === null && child.signalCode === null) await new Promise((r) => child.once('exit', r));
    await rm(root, { recursive: true, force: true });
  });

  const client = createNdjsonClient(child);

  // 1. MCP 协议握手与工具列表
  const init = await client.request('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'qa', version: '1.0' } });
  assert.equal(init.result.serverInfo.name, 'task-orchestration');
  client.notify('notifications/initialized');

  const list = await client.request('tools/list');
  const names = list.result.tools.map((tool) => tool.name);
  assert.equal(names.length, 17);
  assert.deepEqual(names, ['plan_list_projects', 'plan_get_overview', 'plan_get_task', 'plan_validate', 'plan_update_task',
    'plan_claim_task', 'plan_heartbeat_task', 'plan_release_task', 'plan_next_task', 'plan_request_decision', 'plan_get_decision', 'plan_list_decisions',
    'plan_spec', 'plan_init', 'plan_list_archives', 'plan_get_archive', 'plan_get_task_context']);
  assert.deepEqual(names, MCP_TOOL_DEFINITIONS.map((tool) => tool.name));

  // 2. 查询与校验
  const projects = (await client.request('tools/call', { name: 'plan_list_projects', arguments: { today: '2026-11-19' } })).result;
  assert.equal(projects.structuredContent.projects[0].name, 'mcp-demo');

  const validated = (await client.request('tools/call', { name: 'plan_validate', arguments: {} })).result;
  assert.equal(validated.structuredContent.valid, true);
  assert.equal(validated.structuredContent.taskCount, 2);

  const overview = (await client.request('tools/call', { name: 'plan_get_overview', arguments: { today: '2026-11-19' } })).result;
  assert.equal(overview.structuredContent.project, 'mcp-demo');
  assert.equal(overview.structuredContent.followUp[0].id, 'T-1');

  // 3. 权限边界：禁止普通执行工具修改标题/依赖等规划字段
  const agentAView = (await client.request('tools/call', { name: 'plan_get_task', arguments: { id: 'T-1' } })).result.structuredContent;
  const agentBView = (await client.request('tools/call', { name: 'plan_get_task', arguments: { id: 'T-1' } })).result.structuredContent;
  assert.equal(agentAView.acceptance, '查询与校验通过后再允许带冲突锁写回。');
  const context = (await client.request('tools/call', {
    name: 'plan_get_task_context', arguments: { id: 'T-1', includeGit: false },
  })).result;
  assert.equal(context.isError, undefined);
  assert.deepEqual(context.structuredContent.task, agentAView.task);
  assert.deepEqual(JSON.parse(context.content[0].text), context.structuredContent);

  const forbidden = (await client.request('tools/call', {
    name: 'plan_update_task',
    arguments: { id: 'T-1', expected: agentAView.expected, status: 'doing', progress: 30, title: '试图篡改标题' },
  })).result;
  assert.equal(forbidden.isError, true);
  assert.equal(forbidden.structuredContent.status, 403);
  assert.equal(forbidden.structuredContent.code, 'FORBIDDEN_FIELDS');

  // 4. 双 Agent 并发写入冲突检查：A 先提交成功，B 用旧 expected 提交收到 409 CONFLICT 且不覆盖 A
  const writeA = (await client.request('tools/call', {
    name: 'plan_update_task',
    arguments: { id: 'T-1', expected: agentAView.expected, status: 'doing', progress: 50, today: '2026-11-19' },
  })).result;
  assert.equal(writeA.isError, undefined);
  assert.equal(writeA.structuredContent.task.progress, 50);

  const writeB = (await client.request('tools/call', {
    name: 'plan_update_task',
    arguments: { id: 'T-1', expected: agentBView.expected, status: 'doing', progress: 80, today: '2026-11-19' },
  })).result;
  assert.equal(writeB.isError, true);
  assert.equal(writeB.structuredContent.status, 409);
  assert.equal(writeB.structuredContent.code, 'CONFLICT');
  assert.equal(writeB.structuredContent.current.progress, 50);

  const afterDisk = await readFile(planPath, 'utf8');
  assert.match(afterDisk, /progress: 50/);
  assert.doesNotMatch(afterDisk, /progress: 80/);
});

test('T-60: plugin bundle manifest and install script produce valid Antigravity plugin directory', async (t) => {
  const target = await mkdtemp(join(tmpdir(), 'plan-plugin-'));
  t.after(() => rm(target, { recursive: true, force: true }));

  execFileSync(process.execPath, [resolve('scripts/install-plugin.mjs'), '--target', target], { encoding: 'utf8' });

  const manifest = JSON.parse(await readFile(join(target, 'plugin.json'), 'utf8'));
  assert.equal(manifest.name, 'task-orchestration');
  assert.equal(manifest.logo, 'assets/logo.svg');
  assert.equal(manifest.suggestedPrompts.length, 3);

  const mcpCfg = JSON.parse(await readFile(join(target, 'mcp_config.json'), 'utf8'));
  assert.equal(mcpCfg.mcpServers['task-orchestration'].command, 'node');
  assert.equal(mcpCfg.mcpServers['task-orchestration'].args[0], resolve('server/mcp.mjs'));

  const ruleText = await readFile(join(target, 'rules', 'AGENTS.md'), 'utf8');
  assert.match(ruleText, /plan_update_task/);
  const skillText = await readFile(join(target, 'skills', 'generate-plan', 'SKILL.md'), 'utf8');
  assert.match(skillText, /generate-plan/);
});

test('M9 stdio claim race and stale generation protection across two MCP processes', { timeout: 12000 }, async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'plan-mcp-claims-'));
  const children = [];
  t.after(async () => {
    await Promise.all(children.map((child) => {
      const exited = new Promise((resolveExit) => child.once('exit', resolveExit));
      if (child.exitCode !== null || child.signalCode !== null) return;
      child.kill();
      return exited;
    }));
    await rm(root, { recursive: true, force: true });
  });
  await mkdir(join(root, 'plan'));
  const planPath = join(root, 'plan', 'plan.md');
  const task = { id: 'T-1', title: 'Claim race', owner: 'codex', milestone: 'M1', start: '2026-11-22', end: '2026-11-23',
    deps: [], status: 'todo', progress: 0, actualStart: null, actualEnd: null };
  await writeFile(planPath, serializePlanMarkdown({
    project: 'M9 test', milestones: [{ id: 'M1', name: 'M9 test', due: '2026-11-23' }], tasks: [task],
  }, '---\nproject: seed\n---\n'));

  // The two processes wait at their first attempt to acquire the same filesystem lock.
  const preload = join(root, 'barrier.cjs');
  const barrier = join(root, 'go');
  await writeFile(preload, [
    "const fs = require('node:fs');",
    "const { syncBuiltinESMExports } = require('node:module');",
    "const original = fs.mkdirSync;",
    "const [planPath, ready, barrier] = JSON.parse(process.env.M9_CLAIM_BARRIER);",
    "const signal = new Int32Array(new SharedArrayBuffer(4));",
    "let waited = false;",
    "fs.mkdirSync = (path, ...options) => {",
    "  const norm = (p) => String(p).replace(/\\\\/g, '/').toLowerCase();",
    "  if (!waited && norm(path) === norm(planPath + '.lock')) {",
    "    waited = true;",
    "    fs.writeFileSync(ready, 'ready');",
    "    const deadline = Date.now() + 5000;",
    "    while (!fs.existsSync(barrier) && Date.now() < deadline) Atomics.wait(signal, 0, 0, 5);",
    "    if (!fs.existsSync(barrier)) throw new Error('claim barrier timed out');",
    "  }",
    "  return original(path, ...options);",
    "};",
    "syncBuiltinESMExports();",
  ].join('\n'));
  const canonicalRoot = await realpath(root);
  const canonicalPlan = await realpath(planPath);
  const ready = [join(canonicalRoot, 'ready-a'), join(canonicalRoot, 'ready-b')];
  const clients = ready.map((readyPath) => {
    const child = spawn(process.execPath, ['--require', preload, resolve('server/mcp.mjs'), '--root', canonicalRoot], {
      stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, M9_CLAIM_BARRIER: JSON.stringify([canonicalPlan, readyPath, barrier]) },
    });
    children.push(child);
    return createNdjsonClient(child);
  });
  await Promise.all(clients.map((client) => client.request('initialize')));
  const call = async (client, name, args = {}) => (await client.request('tools/call', { name, arguments: args })).result.structuredContent;
  const actors = ['codex#1', 'codex#2'];
  const attempt = Promise.all(clients.map((client, index) => call(client, 'plan_claim_task', { id: task.id, actor: actors[index] })));
  const until = Date.now() + 4000;
  while (Date.now() < until) {
    const signals = await Promise.allSettled(ready.map((path) => readFile(path, 'utf8')));
    if (signals.every(({ status }) => status === 'fulfilled')) break;
    await delay(10);
  }
  assert.deepEqual(await Promise.all(ready.map((path) => readFile(path, 'utf8'))), ['ready', 'ready']);
  await writeFile(barrier, 'go');
  const results = await attempt;
  assert.deepEqual(results.map((result) => result.status ?? 200).sort(), [200, 409]);
  const winner = results.findIndex(({ ok }) => ok);
  const first = results[winner].claim;
  const originalClient = clients[winner], secondClient = clients[1 - winner];
  const original = await call(originalClient, 'plan_get_task', { id: task.id });
  assert.equal(original.task.status, 'todo');
  assert.equal(original.claim.leaseId, first.leaseId);
  assert.match(original.handoff, new RegExp(first.leaseId));
  const unclaimed = await call(secondClient, 'plan_get_overview', { unclaimedOnly: true });
  assert.deepEqual(unclaimed.tasks, []);
  assert.deepEqual(unclaimed.ready, []);
  const update = { id: task.id, expected: original.expected, status: 'doing', progress: 40 };
  assert.equal((await call(secondClient, 'plan_update_task', update)).code, 'TASK_LOCKED_BY_CLAIM');

  withPlanLock(planPath, () => {
    const config = readClaims(planPath);
    config.claims[task.id].expiresAt = '2000-01-01T00:00:00.000Z';
    writeClaims(planPath, config);
  });
  const confirmation = await call(secondClient, 'plan_claim_task', { id: task.id, actor: first.actor });
  assert.equal(confirmation.code, 'CLAIM_STALE_CONFIRM_REQUIRED');
  const takeover = await call(secondClient, 'plan_claim_task', { id: task.id, actor: first.actor, takeoverStale: true, expectedLeaseId: first.leaseId });
  assert.equal(takeover.ok, true);
  assert.notEqual(takeover.claim.leaseId, first.leaseId);
  const oldLease = { id: task.id, actor: first.actor, leaseId: first.leaseId };
  for (const [name, args] of [
    ['plan_heartbeat_task', oldLease], ['plan_update_task', { ...update, ...oldLease }], ['plan_release_task', oldLease],
  ]) {
    const rejected = await call(originalClient, name, args);
    assert.equal(rejected.status, 409);
    assert.equal(rejected.code, 'LEASE_SUPERSEDED');
  }
  const stored = JSON.parse(await readFile(claimsPath(planPath), 'utf8'));
  assert.equal(stored.claims[task.id].leaseId, takeover.claim.leaseId);
  assert.equal(stored.auditLog.at(-1).type, 'takeover');
  const finished = await call(secondClient, 'plan_update_task', {
    ...update, status: 'done', progress: 100, actor: first.actor, leaseId: takeover.claim.leaseId,
  });
  assert.equal(finished.claimReleased, true);
  assert.equal((await call(secondClient, 'plan_claim_task', { id: task.id, actor: first.actor })).code, 'TASK_ALREADY_DONE');
});

test('MCP plan_list_archives and plan_get_archive read historical archives and watermark safely', { timeout: 15000 }, async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'plan-mcp-archive-'));
  await mkdir(join(root, 'plan'));
  const planPath = join(root, 'plan', 'plan.md');
  await writeFile(planPath, [
    '---',
    'project: mcp-archive-demo',
    'milestones:',
    '  - id: M1',
    '    name: Phase One',
    '    due: 2026-11-20',
    '  - id: M2',
    '    name: Phase Two',
    '    due: 2026-12-05',
    'tasks:',
    '  - id: T-1',
    '    title: Done Task One',
    '    owner: antigravity',
    '    milestone: M1',
    '    start: 2026-11-18',
    '    end: 2026-11-19',
    '    deps: []',
    '    status: done',
    '    progress: 100',
    '    actualStart: 2026-11-18',
    '    actualEnd: 2026-11-19',
    '  - id: T-2',
    '    title: Active Task Two',
    '    owner: codex',
    '    milestone: M2',
    '    start: 2026-12-01',
    '    end: 2026-12-04',
    '    deps: [T-1]',
    '    status: todo',
    '    progress: 0',
    '    actualStart: null',
    '    actualEnd: null',
    '---',
    '',
    '# 计划说明',
    '',
    '### M1 · Phase One',
    '',
    '验收通过。',
    '',
  ].join('\n'), 'utf8');

  const child = spawn(process.execPath, [resolve('server/mcp.mjs'), '--root', root], {
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  t.after(async () => {
    child.kill();
    if (child.exitCode === null && child.signalCode === null) await new Promise((r) => child.once('exit', r));
    await rm(root, { recursive: true, force: true });
  });

  const client = createNdjsonClient(child);
  await client.request('initialize');
  const call = async (name, args = {}) => (await client.request('tools/call', { name, arguments: args })).result.structuredContent;

  const before = await call('plan_list_archives');
  assert.equal(before.ok, true);
  assert.deepEqual(before.archives, []);
  assert.equal(before.watermark.nextTaskId, 'T-3');
  assert.deepEqual(before.archivableMilestoneIds, []);

  // 把 T-2 改为 done 后，M1 才可安全归档（无未完成下游依赖）
  const raw = await readFile(planPath, 'utf8');
  await writeFile(planPath, raw.replace('status: todo\n    progress: 0\n    actualStart: null\n    actualEnd: null', 'status: done\n    progress: 100\n    actualStart: 2026-12-01\n    actualEnd: 2026-12-02'), 'utf8');
  const archived = archivePlanMilestones(planPath, { milestoneIds: ['M1'], dryRun: false });

  const after = await call('plan_list_archives');
  assert.equal(after.archives.length, 1);
  assert.equal(after.archives[0].archiveId, archived.archiveId);
  assert.equal(after.watermark.archivedMaxTaskIdNum, 1);
  assert.equal(after.watermark.nextTaskId, 'T-3');

  const byName = await call('plan_get_archive', { name: archived.archiveFileName });
  assert.equal(byName.archive.tasks[0].id, 'T-1');
  const byMs = await call('plan_get_archive', { milestoneId: 'M1' });
  assert.equal(byMs.archive.archiveId, archived.archiveId);
  const byId = await call('plan_get_archive', { archiveId: archived.archiveId });
  assert.match(byId.archive.body, /Phase One/);

  const traversal = await call('plan_get_archive', { name: '../plan.md' });
  assert.equal(traversal.status, 400);
  assert.equal(traversal.code, 'INVALID_ARCHIVE_NAME');

  const missing = await call('plan_get_archive', { milestoneId: 'M999' });
  assert.equal(missing.status, 404);
  assert.equal(missing.code, 'ARCHIVE_NOT_FOUND');
});
