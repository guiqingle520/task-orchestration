import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { parseFrontMatter, validate } from '../scripts/validate-plan.mjs';
import {
  archiveDirForPlan,
  archivePlanMilestones,
  evaluateArchivableMilestones,
  getArchiveMeta,
  getIdWatermark,
  listArchives,
  readArchive,
} from '../server/archive.mjs';
import { readCapacityConfig, writeCapacityConfig } from '../server/capacity.mjs';
import { readClaims, writeClaims } from '../server/claims.mjs';
import { requestDecision, resolveDecision } from '../server/decisions.mjs';

function makePlan({ project = 'archive-demo', milestones, tasks, body = '' }) {
  const lines = ['---', `project: ${project}`, 'milestones:'];
  for (const m of milestones) {
    lines.push(`  - id: ${m.id}`, `    name: "${m.name}"`, `    due: ${m.due}`);
  }
  lines.push('tasks:');
  for (const t of tasks) {
    lines.push(
      `  - id: ${t.id}`,
      `    title: "${t.title}"`,
      `    owner: ${t.owner || 'antigravity'}`,
      `    milestone: ${t.milestone}`,
      `    start: ${t.start}`,
      `    end: ${t.end}`,
      `    deps: [${(t.deps || []).join(', ')}]`,
      `    status: ${t.status}`,
      `    progress: ${t.progress}`,
      `    actualStart: ${t.actualStart ?? 'null'}`,
      `    actualEnd: ${t.actualEnd ?? 'null'}`,
    );
  }
  lines.push('---', '');
  if (body) lines.push(body);
  else lines.push('# 计划说明', '');
  return lines.join('\n');
}

function getFreePort() {
  return new Promise((resolvePort, reject) => {
    const srv = createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      srv.close(() => resolvePort(addr.port));
    });
  });
}

async function waitForServer(url, timeoutMs = 6000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch { /* retry */ }
    await delay(50);
  }
  throw new Error(`Server did not respond in time: ${url}`);
}

test('archivePlanMilestones archives completed milestones, prunes done cross-deps, migrates body, and advances ID watermark', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'plan-archive-core-'));
  await mkdir(join(root, 'plan'), { recursive: true });
  t.after(() => rm(root, { recursive: true, force: true }));

  const planPath = join(root, 'plan', 'plan.md');
  const raw = makePlan({
    milestones: [
      { id: 'M1', name: '基础骨架', due: '2026-11-10' },
      { id: 'M2', name: '核心看板', due: '2026-11-20' },
      { id: 'M3', name: '当前迭代', due: '2026-12-10' },
    ],
    tasks: [
      { id: 'T-1', title: '初始化仓库', milestone: 'M1', start: '2026-11-01', end: '2026-11-03', deps: [], status: 'done', progress: 100, actualStart: '2026-11-01', actualEnd: '2026-11-03' },
      { id: 'T-2', title: '数据校验器', milestone: 'M1', start: '2026-11-04', end: '2026-11-06', deps: ['T-1'], status: 'done', progress: 100, actualStart: '2026-11-04', actualEnd: '2026-11-06' },
      { id: 'T-10', title: '历史大号任务', milestone: 'M1', start: '2026-11-07', end: '2026-11-09', deps: ['T-2'], status: 'done', progress: 100, actualStart: '2026-11-07', actualEnd: '2026-11-09' },
      { id: 'T-11', title: '看板完成项', milestone: 'M2', start: '2026-11-11', end: '2026-11-15', deps: ['T-2'], status: 'done', progress: 100, actualStart: '2026-11-11', actualEnd: '2026-11-15' },
      { id: 'T-12', title: '当前未完成', milestone: 'M3', start: '2026-12-01', end: '2026-12-05', deps: ['T-11'], status: 'doing', progress: 30, actualStart: '2026-12-01', actualEnd: null },
    ],
    body: [
      '# 计划说明',
      '',
      '### M1 · 基础骨架',
      '',
      '| 任务 | 验收标准 |',
      '|---|---|',
      '| T-1 | 仓库初始化完毕 |',
      '',
      '变更记录:2026-11-03 antigravity 完成 T-1（M1）。',
      '变更记录:2026-11-12 planner 调整 M1 与 M3 全局策略（涉及 T-2 与 T-12）。',
      '变更记录:2026-11-15 codex 完成 M2 关键项 T-11。',
      '',
      '### M3 · 当前迭代',
      '',
      '| 任务 | 验收标准 |',
      '|---|---|',
      '| T-12 | 进行中任务保留 |',
      '',
    ].join('\n'),
  });
  await writeFile(planPath, raw, 'utf8');

  // 写入 capacity.json 验证快照与清理
  writeCapacityConfig({ planPath }, {
    hoursPerDay: 8,
    excludeWeekends: true,
    holidays: ['2026-11-02'],
    workdays: [],
    tasks: {
      'T-1': { storyPoints: 2, estimateHours: 8, actualHours: 6 },
      'T-10': { storyPoints: 5, estimateHours: 16, actualHours: 18 },
      'T-12': { storyPoints: 3, estimateHours: 12 },
    },
  });

  // dryRun 不修改任何磁盘文件，且若禁用 pruneCompletedCrossDeps 会拦截 T-11 -> T-2
  assert.throws(
    () => archivePlanMilestones(planPath, { milestoneIds: ['M1'], dryRun: true, pruneCompletedCrossDeps: false }),
    (err) => err.code === 'ARCHIVE_CROSS_DEPS',
  );
  assert.equal(existsSync(archiveDirForPlan(planPath)), false);

  const preview = archivePlanMilestones(planPath, { milestoneIds: ['M1'], dryRun: true });
  assert.equal(preview.dryRun, true);
  assert.deepEqual(preview.prunedDeps, [{ taskId: 'T-11', removedDeps: ['T-2'] }]);
  assert.equal(preview.capacitySnapshot.totalStoryPoints, 7);
  assert.equal(preview.capacitySnapshot.totalActualHours, 24);
  assert.equal(existsSync(archiveDirForPlan(planPath)), false);

  // 正式执行归档 M1
  const applied = archivePlanMilestones(planPath, { milestoneIds: ['M1'], dryRun: false });
  assert.equal(applied.dryRun, false);
  assert.equal(applied.stats.archivedTaskCount, 3);
  assert.equal(applied.stats.remainingTaskCount, 2);

  // 活跃 plan.md 校验通过且裁剪了 T-11 对 T-2 的已完成跨边界依赖
  const afterRaw = await readFile(planPath, 'utf8');
  const afterData = parseFrontMatter(afterRaw);
  assert.deepEqual(validate(afterData), []);
  assert.deepEqual(afterData.milestones.map((m) => m.id), ['M2', 'M3']);
  assert.deepEqual(afterData.tasks.find((task) => task.id === 'T-11').deps, []);
  // 正文 ### M1 和独占变更记录被迁走，跨阶段变更记录与 ### M3 保留
  assert.doesNotMatch(afterRaw, /### M1/);
  assert.doesNotMatch(afterRaw, /完成 T-1（M1）/);
  assert.match(afterRaw, /涉及 T-2 与 T-12/);
  assert.match(afterRaw, /### M3 · 当前迭代/);

  // 归档文件保持完整原始任务与 deps，并且 parseFrontMatter 可解析
  const arc = readArchive(planPath, applied.archiveFileName);
  assert.equal(arc.tasks.length, 3);
  assert.deepEqual(arc.tasks.find((task) => task.id === 'T-10').deps, ['T-2']);
  assert.deepEqual(arc.prunedDeps, [{ taskId: 'T-11', removedDeps: ['T-2'] }]);
  assert.match(arc.body, /仓库初始化完毕/);
  assert.match(arc.body, /完成 T-1（M1）/);

  // capacity.json 已清理归档任务键，保留工作日历与活跃任务 T-12
  const capAfter = readCapacityConfig({ planPath });
  assert.equal(capAfter.tasks['T-1'], undefined);
  assert.equal(capAfter.tasks['T-10'], undefined);
  assert.deepEqual(capAfter.tasks['T-12'], { storyPoints: 3, estimateHours: 12 });
  assert.deepEqual(capAfter.holidays, ['2026-11-02']);

  // 全局 ID 水位感知识别 archivedMaxTaskIdNum=10，若删掉 M2 也不会回退
  const wm = getIdWatermark(planPath, afterData);
  assert.equal(wm.archivedMaxTaskIdNum, 10);
  assert.equal(wm.nextTaskId, 'T-13');
  assert.equal(wm.nextMilestoneId, 'M4');
  // 即使活跃计划只剩下一个小编号任务，水位依然高于已归档最大编号 10
  const shrunkWm = getIdWatermark(planPath, { milestones: [{ id: 'M3' }], tasks: [{ id: 'T-5' }] });
  assert.equal(shrunkWm.nextTaskId, 'T-11');
  assert.equal(shrunkWm.nextMilestoneId, 'M4');
});

test('archivePlanMilestones enforces empty, unfinished, reverse-dep, active-dep, claim, decision and rollback invariants', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'plan-archive-guards-'));
  await mkdir(join(root, 'plan'), { recursive: true });
  t.after(() => rm(root, { recursive: true, force: true }));

  const planPath = join(root, 'plan', 'plan.md');
  await writeFile(planPath, makePlan({
    milestones: [
      { id: 'M1', name: 'One', due: '2026-11-10' },
      { id: 'M2', name: 'Two', due: '2026-11-20' },
      { id: 'M3', name: 'Three', due: '2026-11-30' },
    ],
    tasks: [
      { id: 'T-1', title: 'Done 1', milestone: 'M1', start: '2026-11-01', end: '2026-11-02', deps: [], status: 'done', progress: 100, actualStart: '2026-11-01', actualEnd: '2026-11-02' },
      { id: 'T-2', title: 'Done 2 depends M1', milestone: 'M2', start: '2026-11-03', end: '2026-11-04', deps: ['T-1'], status: 'done', progress: 100, actualStart: '2026-11-03', actualEnd: '2026-11-04' },
      { id: 'T-3', title: 'Todo 3 depends T-2', milestone: 'M3', start: '2026-11-05', end: '2026-11-06', deps: ['T-2'], status: 'todo', progress: 0 },
    ],
  }), 'utf8');

  // 1. 禁止清空整个计划
  assert.throws(
    () => archivePlanMilestones(planPath, { milestoneIds: ['M1', 'M2', 'M3'] }),
    (err) => err.code === 'ARCHIVE_WOULD_EMPTY_PLAN',
  );

  // 2. 禁止归档未完成里程碑
  assert.throws(
    () => archivePlanMilestones(planPath, { milestoneIds: ['M3'] }),
    (err) => err.code === 'ARCHIVE_UNFINISHED_TASKS',
  );

  // 3. 禁止归档仍在被未完成任务直接依赖的里程碑 M2（M3/T-3 doing/todo 依赖 T-2）
  assert.throws(
    () => archivePlanMilestones(planPath, { milestoneIds: ['M2'] }),
    (err) => err.code === 'ARCHIVE_REVERSE_DEP' || err.code === 'ARCHIVE_ACTIVE_DEP',
  );
  assert.throws(
    () => archivePlanMilestones(planPath, { milestoneIds: ['M1', 'M2'] }),
    (err) => err.code === 'ARCHIVE_ACTIVE_DEP',
  );

  // 4. 禁止单独归档依赖尚未归档任务（T-2 依赖 M1/T-1）
  assert.throws(
    () => archivePlanMilestones(planPath, { milestoneIds: ['M2'] }),
    (err) => err.code === 'ARCHIVE_REVERSE_DEP',
  );

  // 把 T-3 标记为 done 后，M1 可进入可归档状态；再验证 HITL pending 决策和 claim 校验与清理
  await writeFile(planPath, makePlan({
    milestones: [
      { id: 'M1', name: 'One', due: '2026-11-10' },
      { id: 'M2', name: 'Two', due: '2026-11-20' },
    ],
    tasks: [
      { id: 'T-1', title: 'Done 1', milestone: 'M1', start: '2026-11-01', end: '2026-11-02', deps: [], status: 'done', progress: 100, actualStart: '2026-11-01', actualEnd: '2026-11-02' },
      { id: 'T-2', title: 'Done 2', milestone: 'M2', start: '2026-11-03', end: '2026-11-04', deps: [], status: 'done', progress: 100, actualStart: '2026-11-03', actualEnd: '2026-11-04' },
    ],
  }), 'utf8');

  // Pending HITL 决策阻塞 M1
  const project = { id: 'demo', planPath };
  const dec = requestDecision(project, { taskId: 'T-1', actor: 'codex', question: 'Confirm?' });
  const evaluatedWithDec = evaluateArchivableMilestones(planPath, parseFrontMatter(await readFile(planPath, 'utf8')));
  assert.equal(evaluatedWithDec[0].eligible, false);
  assert.throws(
    () => archivePlanMilestones(planPath, { milestoneIds: ['M1'] }),
    (err) => err.code === 'ARCHIVE_PENDING_DECISIONS',
  );
  resolveDecision(project, { id: dec.decision.id, resolution: 'approved' });

  // done_pending_reconcile 认领会在归档时自动清理
  writeClaims(planPath, {
    version: 1,
    roster: [],
    claims: {
      'T-1': { taskId: 'T-1', actor: 'codex', actorKind: 'agent', leaseId: '11111111-1111-4111-8111-111111111111', expiresAt: '2026-11-02T00:00:00.000Z' },
    },
    activityLog: [],
    auditLog: [],
  });

  // expectedRevision 冲突回滚且不残余归档文件
  assert.throws(
    () => archivePlanMilestones(planPath, { milestoneIds: ['M1'], expectedRevision: 'bad-rev' }),
    (err) => err.code === 'CONFLICT',
  );
  assert.equal(existsSync(archiveDirForPlan(planPath)), false);

  const okRes = archivePlanMilestones(planPath, { milestoneIds: ['M1'] });
  assert.equal(okRes.ok, true);
  assert.equal(readClaims(planPath).claims['T-1'], undefined);

  // 自定义文件名计划落在 <stem>.archive/
  const customPlan = join(root, 'plan', 'roadmap.md');
  await writeFile(customPlan, makePlan({
    project: 'custom-name',
    milestones: [
      { id: 'M1', name: 'Alpha', due: '2026-11-10' },
      { id: 'M2', name: 'Beta', due: '2026-11-20' },
    ],
    tasks: [
      { id: 'T-1', title: 'Alpha Task', milestone: 'M1', start: '2026-11-01', end: '2026-11-02', deps: [], status: 'done', progress: 100, actualStart: '2026-11-01', actualEnd: '2026-11-02' },
      { id: 'T-2', title: 'Beta Task', milestone: 'M2', start: '2026-11-03', end: '2026-11-04', deps: [], status: 'todo', progress: 0 },
    ],
  }), 'utf8');
  const customRes = archivePlanMilestones(customPlan, { milestoneIds: ['M1'] });
  assert.match(customRes.archiveDir, /roadmap\.archive$/);
  assert.equal(listArchives(customPlan).archives.length, 1);
});

test('archive-plan CLI and HTTP endpoints support dry-run, apply, archiveMeta and path traversal protection', { timeout: 20000 }, async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'plan-archive-http-'));
  const homeDir = await mkdtemp(join(tmpdir(), 'plan-archive-home-'));
  await mkdir(join(root, 'plan'), { recursive: true });
  const planPath = join(root, 'plan', 'plan.md');
  await writeFile(planPath, makePlan({
    project: 'http-archive-demo',
    milestones: [
      { id: 'M1', name: 'Early', due: '2026-11-10' },
      { id: 'M2', name: 'Middle', due: '2026-11-20' },
      { id: 'M3', name: 'Current', due: '2026-12-10' },
    ],
    tasks: [
      { id: 'T-1', title: 'Done 1', milestone: 'M1', start: '2026-11-01', end: '2026-11-02', deps: [], status: 'done', progress: 100, actualStart: '2026-11-01', actualEnd: '2026-11-02' },
      { id: 'T-2', title: 'Done 2', milestone: 'M2', start: '2026-11-11', end: '2026-11-12', deps: [], status: 'done', progress: 100, actualStart: '2026-11-11', actualEnd: '2026-11-12' },
      { id: 'T-3', title: 'Doing 3', milestone: 'M3', start: '2026-12-01', end: '2026-12-05', deps: [], status: 'doing', progress: 40, actualStart: '2026-12-01', actualEnd: null },
    ],
  }), 'utf8');

  // 1. CLI --dry-run 不写入，只预演 M1,M2
  const dryOut = JSON.parse(execFileSync(process.execPath, [resolve('scripts/archive-plan.mjs'), '--plan', planPath, '--dry-run', '--json'], { encoding: 'utf8' }));
  assert.equal(dryOut.dryRun, true);
  assert.deepEqual(dryOut.milestoneIds, ['M1', 'M2']);
  assert.equal(existsSync(archiveDirForPlan(planPath)), false);

  // 2. 启动 HTTP 服务测试 /api/plan、/api/archives、/api/plan/archive 与 --apply
  const port = await getFreePort();
  const child = spawn(process.execPath, [resolve('server/server.mjs')], {
    env: {
      ...process.env,
      PORT: String(port),
      TASK_COCKPIT_HOME: homeDir,
      TASK_COCKPIT_PROJECT_ROOT: root,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(async () => {
    child.kill();
    if (child.exitCode === null && child.signalCode === null) await new Promise((r) => child.once('exit', r));
    await rm(root, { recursive: true, force: true });
    await rm(homeDir, { recursive: true, force: true });
  });

  const base = `http://127.0.0.1:${port}`;
  await waitForServer(`${base}/api/plan`);

  const planRes = await (await fetch(`${base}/api/plan`)).json();
  assert.deepEqual(planRes.archiveMeta.archivableMilestoneIds, ['M1', 'M2']);
  assert.equal(planRes.archiveMeta.nextTaskId, 'T-4');

  const dryRes = await (await fetch(`${base}/api/plan/archive`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ milestoneIds: ['M1'], dryRun: true, expectedRevision: planRes.revision }),
  })).json();
  assert.equal(dryRes.ok, true);
  assert.equal(dryRes.dryRun, true);
  assert.equal((await (await fetch(`${base}/api/archives`)).json()).archives.length, 0);

  const applyRes = await (await fetch(`${base}/api/plan/archive`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ milestoneIds: ['M1'], dryRun: false, expectedRevision: planRes.revision }),
  })).json();
  assert.equal(applyRes.ok, true);
  assert.equal(applyRes.dryRun, false);

  const listRes = await (await fetch(`${base}/api/archives`)).json();
  assert.equal(listRes.archives.length, 1);
  assert.equal(listRes.meta.archivedMaxTaskIdNum, 1);
  assert.deepEqual(listRes.meta.archivableMilestoneIds, ['M2']);

  const detailRes = await (await fetch(`${base}/api/archives/${encodeURIComponent(applyRes.archiveFileName)}`)).json();
  assert.equal(detailRes.archive.tasks[0].id, 'T-1');

  const traversalRes = await fetch(`${base}/api/archives/..%2Fplan.md`);
  assert.equal(traversalRes.status, 400);

  // 3. CLI --apply 归档剩余可归档的 M2
  const cliApply = JSON.parse(execFileSync(process.execPath, [resolve('scripts/archive-plan.mjs'), '--plan', planPath, '--apply', '--json'], { encoding: 'utf8' }));
  assert.equal(cliApply.dryRun, false);
  assert.deepEqual(cliApply.milestoneIds, ['M2']);
  assert.equal((await readdir(archiveDirForPlan(planPath))).length, 2);
});
