#!/usr/bin/env node
// 驾驶舱服务: node server/server.mjs  → http://localhost:5173
import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync, watch } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, normalize, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseFrontMatter, serializePlanMarkdown, validate } from '../scripts/validate-plan.mjs';
import { getTaskCommitsMap, isOwnGitRepo, parseCommitMessage, readGitCommits, syncPlanFromCommits, updatePlanMarkdown, verifyTaskUpdates } from '../scripts/sync-git-progress.mjs';
import { createWorkspaces } from './workspaces.mjs';
import { handleM32 } from './routes-m32.mjs';
import { createUpdateService, UPGRADE_EXIT_CODE } from './desktop-updater.mjs';
import { extractAcceptanceByTask } from './plan-acceptance.mjs';
import { aggregatePortfolioActions, summarizePortfolioDetails, summarizeProject, validPortfolioDate } from './portfolio.mjs';
import { buildTeamOverview, readTeamConfig, TeamConfigError, writeTeamConfig } from './team.mjs';
import { createWebhookService } from './webhooks.mjs';
import { getPlanAtCommit, HistoryError, listPlanHistory, readPlanHistory, summarizePlanFrame } from './history.mjs';
import { buildStandaloneHtml, ExportInputError, normalizeExportOptions } from './exporter.mjs';
import { CapacityConfigError, normalizeCapacityConfig, readCapacityConfig, writeCapacityConfig } from './capacity.mjs';
import { createIntegrationService, IntegrationError } from './integrations.mjs';
import { createFolderPicker, FolderPickerError } from './folder-picker.mjs';
import { getClaimsSnapshot, mutateClaims, withClaimsSnapshot } from './claim-service.mjs';
import { selectNextTask } from './scheduler.mjs';
import { ClaimError, checkTaskWrite, claimsPath, completeClaim, readClaims, recordClaimEvent, writeClaims } from './claims.mjs';
import { decisionsPath, listDecisionsSnapshot, requestDecision, resolveDecision } from './decisions.mjs';
import { atomicReplaceFile, PlanLockError, revisionOf, withPlanLock } from './plan-lock.mjs';
import {
  archivePlanMilestones,
  evaluateArchivableMilestones,
  getArchiveMeta,
  listArchives,
  readArchive,
} from './archive.mjs';
import {
  applyOwnerRenameToRoster, mergeOwnersWithPlan, normalizeOwnerName, normalizeOwnersConfig,
  OwnersConfigError, ownersPath, readOwnersConfig, writeOwnersConfig,
} from './owners.mjs';
import { claimState } from '../web/claims.js';
import { compute, findNewDependencyConflicts } from '../web/metrics.js';
import { buildReport, computeCapacityMetrics, computeTimelineDiff } from '../web/analysis.js';
import { MCP_TOOL_DEFINITIONS, PACKAGE_VERSION, PROTOCOL_VERSION, SERVER_INFO } from './mcp.mjs';

const root = join(fileURLToPath(new URL('..', import.meta.url)));
const configRoot = process.env.TASK_COCKPIT_HOME || root;
const demoMode = process.env.TASK_COCKPIT_DEMO === '1';
const demoLang = demoMode ? (process.env.TASK_COCKPIT_DEMO_LANG === 'en' ? 'en' : 'zh') : '';
const webDir = join(root, 'web');
// 模块级能力表：启动时求值一次并冻结，请求路径 O(1) 返回、零 fs 探测。
const META_TOOL_NAMES = new Set(MCP_TOOL_DEFINITIONS.map((t) => t.name));
const META_FEATURES = Object.freeze({
  claims: true,
  hitl: true,
  archives: true,
  nextTaskScheduler: META_TOOL_NAMES.has('plan_next_task'),
  taskContextPack: META_TOOL_NAMES.has('plan_get_task_context'),
  inspectorInlineEdit: existsSync(join(webDir, 'inspector-panel.js')),
});
const port = Number(process.env.PORT || 5173);
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
const clients = new Map();
const workspaces = createWorkspaces(root);
const pickFolder = createFolderPicker();
const webhooks = createWebhookService(configRoot);
const integrations = createIntegrationService(configRoot, {
  today: dashboardToday,
  readPlan(project) {
    let current;
    try { current = workspaces.get(project.id); } catch { return null; }
    if (current.registrationId !== project.registrationId || current.planPath !== project.planPath || current.repoRoot !== project.repoRoot) return null;
    return readPlanSnapshot(current, { includeRaw: true });
  },
});
const watchers = new Map();

function broadcastProjectChange(projectId) {
  for (const [client, id] of clients) {
    if (id === projectId) client.write('event: plan-change\ndata: changed\n\n');
  }
}

function broadcastUpdatePending(payload = {}) {
  const serialized = JSON.stringify(payload);
  for (const client of clients.keys()) {
    try {
      client.write(`event: update-pending\ndata: ${serialized}\n\n`);
    } catch { /* 忽略已断开的 SSE 连接 */ }
  }
}

// 监听目录以兼容编辑器通过重命名替换 plan.md 的保存方式。
function watchProject(project) {
  if (watchers.has(project.id)) return;
  let timer;
  let planChanged = false;
  const planName = basename(project.planPath);
  const claimsName = basename(claimsPath(project.planPath));
  const ownersName = basename(ownersPath(project));
  const decisionsName = basename(decisionsPath(project.planPath));
  try {
    const watcher = watch(dirname(project.planPath), (_event, filename) => {
      const name = filename && String(filename);
      if (name && name !== planName && name !== claimsName && name !== ownersName && name !== decisionsName) return;
      planChanged ||= !name || name === planName;
      clearTimeout(timer);
      timer = setTimeout(() => {
        broadcastProjectChange(project.id);
        if (!planChanged) return;
        planChanged = false;
        try {
          const hasAutoAlert = webhooks.list().some((ch) => ch.enabled && ch.autoAlert && ch.projects.includes(project.id));
          if (!hasAutoAlert) return;
          const event = notificationEvent(project, 'risks');
          void webhooks.notify(project.id, event, 'all', true).catch((err) => console.error(`自动预警失败 [${project.id}]:`, err?.message || err));
        } catch (err) { console.error(`无法生成自动预警 [${project.id}]:`, err?.message || err); }
      }, 150);
    });
    watcher.on('error', (err) => console.error('计划文件监听失败:', err.message));
    watchers.set(project.id, watcher);
  } catch (err) { console.error('计划文件监听失败:', err.message); }
}
function unwatchProject(projectId) {
  const watcher = watchers.get(projectId);
  if (!watcher) return;
  try { watcher.close(); } catch { /* 忽略关闭失败 */ }
  watchers.delete(projectId);
}
for (const project of workspaces.read().projects) watchProject(project);

function readPlanSnapshot(project, { includeRaw = false } = {}) {
  const planFile = project.planPath;
  if (!existsSync(planFile)) return { code: 'PLAN_MISSING', error: ['找不到 plan/plan.md'] };
  try {
    const raw = readFileSync(planFile, 'utf8');
    const data = parseFrontMatter(raw);
    if (!data) return { code: 'PLAN_PARSE_ERROR', error: ['plan.md 缺少 YAML front matter'] };
    return { data, revision: revisionOf(raw), ...(includeRaw ? { raw } : {}) };
  } catch (e) {
    return { code: 'PLAN_PARSE_ERROR', error: [e.message] };
  }
}

function loadPlan(project) {
  const { raw, ...snapshot } = readPlanSnapshot(project, { includeRaw: true });
  if (!snapshot.data) return snapshot;
  return {
    ...snapshot,
    acceptanceByTask: extractAcceptanceByTask(raw),
    commits: getTaskCommitsMap(project.repoRoot),
    archiveMeta: getArchiveMeta(project.planPath, snapshot.data, raw),
  };
}

function syncFromGit(project, { dryRun = false } = {}) {
  if (!existsSync(project.planPath)) return { ok: false, message: '找不到 plan/plan.md' };
  return syncPlanFromCommits(project.planPath, readGitCommits(project.repoRoot), { dryRun });
}

function json(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

function planErrorResponse(res, error, fallbackStatus = 400) {
  if (error instanceof PlanLockError) return json(res, error.status, { ok: false, code: error.code, message: error.message, ...error.details });
  return json(res, fallbackStatus, { message: fallbackStatus === 500 ? '无法完成计划操作' : error.message });
}

function dashboardToday() {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

function withJsonBody(req, res, limit, handle) {
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) return json(res, 415, { message: '请求格式错误' });
  let size = 0;
  const chunks = [];
  req.on('data', (chunk) => {
    if (size > limit) return;
    size += chunk.length;
    if (size > limit) { chunks.length = 0; json(res, 413, { message: '请求内容过大' }); }
    else chunks.push(chunk);
  });
  req.on('end', () => {
    if (size > limit) return;
    let input;
    try { input = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
    catch { return json(res, 400, { message: 'JSON 请求内容无效' }); }
    handle(input);
  });
}

async function exportPlanHtml(res, project, input) {
  try {
    const exportedOn = dashboardToday();
    const options = normalizeExportOptions(input, exportedOn);
    const { data } = readPlanSnapshot(project);
    if (!data || validate(data).length) return json(res, 400, { message: '当前计划无效，无法导出' });
    let commits;
    if (!options.maskOwners && !options.stripInternalNotes) {
      const history = await listPlanHistory(project).catch(() => []);
      commits = {};
      for (const { shortHash: hash, date, subject } of history) {
        for (const id of parseCommitMessage(subject).keys()) (commits[id] ??= []).push({ hash, date, subject });
      }
    }
    const html = buildStandaloneHtml({ plan: data, today: options.today, exportedOn, commits }, options);
    return json(res, 200, { ok: true, filename: 'task-orchestration-' + options.today + '.html', html });
  } catch (err) {
    return err instanceof ExportInputError ? json(res, 400, { message: err.message })
      : json(res, 500, { message: '无法生成离线驾驶舱' });
  }
}

function serveCapacity(res, project, input) {
  const saving = input !== undefined;
  try {
    const { data } = readPlanSnapshot(project);
    if (!data || validate(data).length) return json(res, 400, { message: '当前计划无效，无法核算工时' });
    const config = saving ? normalizeCapacityConfig(input) : readCapacityConfig(project);
    const metrics = computeCapacityMetrics(data, config, dashboardToday());
    if (saving) writeCapacityConfig(project, config);
    return json(res, 200, { ...(saving ? { ok: true } : {}), projectId: project.id, config, metrics });
  } catch (err) {
    if (saving && err instanceof CapacityConfigError) return json(res, 400, { message: err.message });
    return json(res, 500, { message: saving ? '无法保存工时配置' : '无法读取工时配置' });
  }
}

async function serveIntegrations(res, project, action, input) {
  try {
    const result = action === 'sync' ? await integrations.synchronize(project, input)
      : action === 'save' ? integrations.save(project, input) : integrations.get(project);
    return json(res, 200, action === 'save' ? { ok: true, ...result } : result);
  } catch (err) {
    if (err instanceof IntegrationError) return json(res, err.status, { message: err.message, code: err.code });
    if (err instanceof PlanLockError) return planErrorResponse(res, err);
    return json(res, 500, { message: '无法读取或保存平台集成配置' });
  }
}

async function serveHistory(res, project, params) {
  try {
    const rev = params.get('rev');
    const limit = params.get('limit');
    const includeFrames = params.get('frames') === '1';
    const historical = rev === null ? null : await getPlanAtCommit(project, rev);
    const history = historical ? null : await readPlanHistory(project, limit === null ? undefined : /^\d+$/.test(limit) ? Number(limit) : NaN, includeFrames);
    // Git 读取期间工作树可能更新。版本与 diff 始终使用同一次当前计划读取。
    let currentProject;
    try { currentProject = workspaces.get(project.id); }
    catch { return json(res, 409, { message: '项目路径已变化，请重新加载历史' }); }
    if (currentProject.repoRoot !== project.repoRoot || currentProject.planPath !== project.planPath) {
      return json(res, 409, { message: '项目路径已变化，请重新加载历史' });
    }
    const snapshot = readPlanSnapshot(currentProject);
    const current = snapshot.data && !validate(snapshot.data).length ? snapshot : null;
    if (historical) return json(res, 200, {
      projectId: project.id, ...historical, currentRevision: current?.revision ?? null,
      diff: current ? computeTimelineDiff(historical.data, current.data) : null,
    });
    const today = dashboardToday();
    return json(res, 200, {
      projectId: project.id, commits: history.commits,
      ...(includeFrames ? { frames: history.frames } : {}),
      current: current ? { revision: current.revision, ...summarizePlanFrame(current.data, today) } : null,
    });
  } catch (err) {
    return err instanceof HistoryError ? json(res, err.status, { message: err.message })
      : json(res, 500, { message: '无法读取 Git 历史计划' });
  }
}

function notificationEvent(project, mode) {
  const loaded = loadPlan(project);
  if (!loaded.data || validate(loaded.data).length) throw new Error('项目计划无效');
  const now = new Date();
  const today = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const metrics = compute(loaded.data, today);
  const report = buildReport(loaded.data, metrics, today);
  const risks = metrics.risks.filter((risk) => risk.level === 'red');
  const markdown = mode === 'report' ? report.markdown : [`# ${loaded.data.project} 风险预警`, '', ...(risks.length ? risks.map((risk) => `- ${risk.id}：${risk.text}`) : ['暂无红色风险'])].join('\n');
  return { project: loaded.data.project, today, summary: report.summary, risks, markdown, timestamp: now.toISOString() };
}

function updateTask(body, { planPath, raw, data, revision, config, now }) {
  const task = data.tasks.find((item) => item.id === body.id);
  if (!task) throw new Error('任务不存在');
  const claim = checkTaskWrite(config, task, body, now);
  const fields = ['status', 'progress', 'actualStart', 'actualEnd'];
  const execution = (item) => Object.fromEntries(fields.map((key) => [key, item[key]]));
  const conflict = { conflict: true, message: '任务已被其他操作修改，请刷新后重试' };
  // 409 加法式携带当前执行字段快照与计划版本，对齐 MCP CONFLICT 形态，供 Inspector 做差异展示。
  if (!body.expected || fields.some((key) => task[key] !== body.expected[key])) return { ...conflict, current: execution(task), revision };
  if (!['todo', 'doing', 'blocked', 'done'].includes(body.status) || !Number.isInteger(body.progress) || body.progress < 0 || body.progress > 100) throw new Error('状态或进度无效');
  if ((body.status === 'todo' && body.progress !== 0) || (body.status === 'done' && body.progress !== 100)) throw new Error('未开始任务进度必须为 0，已完成任务必须为 100');
  const today = dashboardToday();
  task.status = body.status;
  task.progress = body.progress;
  if (task.status === 'todo') { task.actualStart = null; task.actualEnd = null; }
  else { task.actualStart ||= today; task.actualEnd = task.status === 'done' ? (task.actualEnd || today) : null; }
  const errors = validate(data);
  if (errors.length) throw new Error(errors.join('; '));
  const output = updatePlanMarkdown(raw, [task]);
  if (!verifyTaskUpdates(output, [task])) throw new Error('无法安全写回任务进度，计划未修改');
  if (output !== raw && !atomicReplaceFile(planPath, output, revision)) {
    const latest = readPlanSnapshot({ planPath });
    const current = latest.data?.tasks.find((item) => item.id === body.id);
    if (!current || validate(latest.data).length) return conflict;
    return { ...conflict, current: execution(current), revision: latest.revision };
  }
  const completion = task.status === 'done' ? completeClaim(planPath, config, claim, now) : {};
  return { ok: true, task, ...completion };
}

const taskFields = ['id', 'title', 'owner', 'milestone', 'start', 'end', 'deps', 'status', 'progress', 'actualStart', 'actualEnd'];

function savePlan(body, { planPath, raw, data: before, revision, config, now }) {
  if (typeof body.expectedRevision !== 'string' || body.expectedRevision !== revision) return { conflict: true, message: '计划已变化或缺少版本，请刷新后重试' };
  if (Object.keys(before).some((key) => !['project', 'milestones', 'tasks'].includes(key))) throw new Error('现有计划含不支持的字段，无法安全重写');
  const next = { project: body.project, milestones: body.milestones, tasks: body.tasks };
  const errors = validate(next);
  if (errors.length) return { errors, message: errors.join('; ') };
  const byId = new Map(next.tasks.map((task) => [task.id, task]));
  const changedClaims = [];
  const clearedClaims = [];
  for (const task of before.tasks) {
    const claim = config.claims[task.id];
    if (!claim) continue;
    const updated = byId.get(task.id);
    const active = claimState(claim, task, now) === 'active';
    if (active && (!updated || taskFields.some((key) => JSON.stringify(task[key]) !== JSON.stringify(updated[key])))) changedClaims.push(claim);
    else if (!updated) clearedClaims.push(claim);
  }
  if (changedClaims.length && body.forceOverrideClaims !== true) {
    throw new ClaimError(409, 'ACTIVE_CLAIM_CONFLICT', '部分任务正处于活跃认领，保存前请释放或确认强制覆盖', {
      conflicts: changedClaims.map(({ taskId, actor, leaseId }) => ({ id: taskId, actor, leaseId })),
    });
  }
  const conflicts = findNewDependencyConflicts(before, next);
  if (conflicts.length) {
    const { upstreamId, downstreamId, upstreamEnd, downstreamStart } = conflicts[0];
    return { code: 'DEPENDENCY_CONFLICT', message: `${downstreamId} 开始于 ${downstreamStart}，早于前置任务 ${upstreamId} 的结束日 ${upstreamEnd}`, conflicts };
  }
  const structure = (data) => ({ project: data.project, milestones: data.milestones, tasks: data.tasks.map(({ id, title, owner, milestone, start, end, deps }) => ({ id, title, owner, milestone, start, end, deps })) });
  const changed = JSON.stringify(structure(before)) !== JSON.stringify(structure(next));
  const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  if (changed && (reason.length < 2 || /[\r\n]/.test(reason))) throw new Error('修改排期或任务结构必须填写单行变更原因');
  const output = serializePlanMarkdown(next, raw, changed ? reason : null);
  if (!atomicReplaceFile(planPath, output, body.expectedRevision)) return { conflict: true, message: '计划已变化，请刷新后重试' };
  const result = { ok: true, data: next, revision: revisionOf(output) };
  for (const claim of [...changedClaims, ...clearedClaims]) {
    delete config.claims[claim.taskId];
    recordClaimEvent(config, 'auditLog', now, byId.has(claim.taskId) ? 'force_plan_override' : 'plan_task_removed', {
      taskId: claim.taskId, previousActor: claim.actor, previousLeaseId: claim.leaseId, reason: reason || '规划模式已确认覆盖认领',
    });
  }
  if (changedClaims.length || clearedClaims.length) {
    try { writeClaims(planPath, config); }
    catch {
      result.warningCode = 'PLAN_SAVED_CLAIM_CLEANUP_PENDING';
      result.claimCleanupPending = [...changedClaims, ...clearedClaims].map(({ taskId, actor, leaseId }) => ({ id: taskId, actor, leaseId }));
      result.message = '计划已保存，认领清理尚未完成。请刷新后按当前租约代次释放。';
    }
  }
  return result;
}

function serveOwners(res, project, input) {
  try {
    const saving = input !== undefined;
    const config = saving
      ? withPlanLock(project.planPath, () => {
        const next = normalizeOwnersConfig(input);
        writeOwnersConfig(project, next);
        return next;
      })
      : readOwnersConfig(project);
    const snapshot = readPlanSnapshot(project);
    return json(res, 200, {
      ...(saving ? { ok: true } : {}),
      projectId: project.id,
      revision: snapshot.revision || null,
      roster: config.owners,
      owners: mergeOwnersWithPlan(config.owners, snapshot.data),
    });
  } catch (err) {
    return planErrorResponse(res, err, err instanceof OwnersConfigError ? 400 : 500);
  }
}

function serveOwnerRename(res, project, input) {
  try {
    const from = normalizeOwnerName(input?.from);
    const to = normalizeOwnerName(input?.to);
    if (from === to || from.toLowerCase() === 'unassigned') throw new OwnersConfigError('新旧名称须不同，且不能更名系统保留的 unassigned');
    return withClaimsSnapshot(project, (snapshot) => {
      const { data, revision } = snapshot;
      const affected = data.tasks.filter((task) => task.owner === from);
      const { owners } = readOwnersConfig(project);
      const merging = owners.some((entry) => entry.name.toLowerCase() === to.toLowerCase()) || data.tasks.some((task) => task.owner === to);
      const result = { ok: true, projectId: project.id, from, to, merging, affectedCount: affected.length, revision };
      if (input.dryRun === true) return json(res, 200, {
        ...result, dryRun: true,
        openAffectedCount: affected.filter((task) => task.status !== 'done').length,
        affectedTaskIds: affected.map((task) => task.id),
      });

      const roster = applyOwnerRenameToRoster(owners, from, to);
      const tasks = data.tasks.map((task) => task.owner === from ? { ...task, owner: to } : task);
      if (affected.length) {
        const reason = (typeof input.reason === 'string' && input.reason.trim())
          || `负责人更名：${from} -> ${to}（更新 ${affected.length} 项任务）`;
        const saved = savePlan({ ...data, tasks, reason, expectedRevision: input.expectedRevision }, snapshot);
        if (saved.conflict) return json(res, 409, { ...saved, revision });
        if (!saved.ok) return json(res, 400, saved);
        result.revision = saved.revision;
      }
      try { writeOwnersConfig(project, { owners: roster }); }
      catch (err) {
        if (!affected.length) throw err;
        return json(res, 500, { ...result, ok: false, message: '计划已更新，负责人名单未保存。请重新预览并确认更名以完成。' });
      }
      return json(res, 200, { ...result, roster, owners: mergeOwnersWithPlan(roster, { tasks }) });
    });
  } catch (err) {
    return planErrorResponse(res, err);
  }
}

const updater = createUpdateService({ currentVersion: PACKAGE_VERSION, demoMode, startupDelayMs: 2000 });
let restartingForUpdate = false;
function requestRestartForUpdate() {
  if (restartingForUpdate) return;
  restartingForUpdate = true;
  const forceExit = setTimeout(() => {
    process.exit(UPGRADE_EXIT_CODE);
  }, 1500);
  forceExit.unref?.();
  setTimeout(() => {
    updater.stop();
    for (const watcher of watchers.values()) {
      try { watcher.close(); } catch { /* 忽略关闭失败 */ }
    }
    watchers.clear();
    for (const client of clients.keys()) {
      try { client.end(); } catch { /* 忽略关闭失败 */ }
    }
    clients.clear();
    try { httpServer.closeAllConnections?.(); } catch { /* 忽略关闭失败 */ }
    httpServer.close(() => {
      clearTimeout(forceExit);
      process.exit(UPGRADE_EXIT_CODE);
    });
  }, 80);
}
const m32Context = {
  root,
  configRoot,
  demoMode,
  workspaces,
  watchProject,
  updater,
  broadcastUpdatePending,
  requestRestartForUpdate,
  json,
  withJsonBody,
  planErrorResponse,
  dashboardToday,
};

const httpServer = createServer((req, res) => {
  const host = req.headers.host || '';
  if (!new RegExp(`^(?:localhost|127\\.0\\.0\\.1):${port}$`, 'i').test(host) || (req.headers.origin && req.headers.origin !== `http://${host}`)) return json(res, 403, { message: '仅允许本机同源访问' });
  const url = new URL(req.url, 'http://x');
  if (handleM32(req, res, url, m32Context)) return;
  // 元信息端点位于同源校验之后、?project= 解析之前，不依赖任何项目参数。
  if (url.pathname === '/api/meta' && req.method === 'GET') {
    return json(res, 200, {
      name: 'task-cockpit',
      version: PACKAGE_VERSION,
      apiVersion: '1',
      mcp: {
        serverName: SERVER_INFO.name,
        protocolVersion: PROTOCOL_VERSION,
        toolCount: MCP_TOOL_DEFINITIONS.length,
        tools: MCP_TOOL_DEFINITIONS.map(({ name }) => name),
      },
      demoMode,
      features: META_FEATURES,
    });
  }
  if (url.pathname === '/api/portfolio' && req.method === 'GET') {
    const today = url.searchParams.get('today') ?? dashboardToday();
    if (!validPortfolioDate(today)) return json(res, 400, { message: '统计日必须是有效的 YYYY-MM-DD 日期' });
    try {
      const registry = workspaces.read();
      const readRegisteredPlan = ({ id }) => readPlanSnapshot(workspaces.get(id, registry));
      const readRegisteredClaims = ({ id }) => readClaims(workspaces.get(id, registry).planPath);
      const actionBuckets = [];
      const projects = registry.projects.map((project) => {
        const summary = summarizeProject(project, today, readRegisteredPlan);
        if (summary.health === 'unavailable') return summary;
        const details = summarizePortfolioDetails(project, today, readRegisteredPlan, readRegisteredClaims);
        if (!details) return summary;
        actionBuckets.push(details.actions);
        return { ...summary, doingCount: details.doingCount, activeAgentCount: details.activeAgentCount };
      });
      return json(res, 200, { today, default: registry.default, demoMode, projects, todayActions: aggregatePortfolioActions(actionBuckets) });
    } catch { return json(res, 500, { message: '无法读取工作区项目列表' }); }
  }
  if (url.pathname === '/api/team' && req.method === 'GET') {
    try { return json(res, 200, readTeamConfig(configRoot)); }
    catch (err) { return json(res, 500, { message: err.message || '无法读取团队配置' }); }
  }
  if (url.pathname === '/api/team' && req.method === 'POST') {
    return withJsonBody(req, res, 128 * 1024, (input) => {
      try { return json(res, 200, { ok: true, ...writeTeamConfig(configRoot, input) }); }
      catch (err) { return json(res, err instanceof TeamConfigError ? err.status : 400, { message: err.message }); }
    });
  }
  if (url.pathname === '/api/team/overview' && req.method === 'GET') {
    const today = url.searchParams.get('today') ?? dashboardToday();
    if (!validPortfolioDate(today)) return json(res, 400, { message: '统计日必须是有效的 YYYY-MM-DD 日期' });
    try {
      const registry = workspaces.read();
      const teamConfig = readTeamConfig(configRoot);
      const overview = buildTeamOverview({
        today,
        projects: registry.projects,
        readSnapshot: ({ id }) => readPlanSnapshot(workspaces.get(id, registry)),
        readClaimsFn: ({ id }) => readClaims(workspaces.get(id, registry).planPath),
        readOwnersFn: ({ id }) => readOwnersConfig(workspaces.get(id, registry)),
        teamConfig,
      });
      return json(res, 200, { ...overview, demoMode });
    } catch (err) {
      return json(res, 500, { message: err.message || '无法生成团队负载与站会视图' });
    }
  }
  if (url.pathname === '/api/projects' && req.method === 'GET') {
    try {
      const registry = workspaces.read();
      const today = dashboardToday();
      const projects = registry.projects.map((project) => {
        const loaded = readPlanSnapshot(project);
        if (!loaded.data || validate(loaded.data).length) return { ...project, health: 'unavailable', overall: null, taskCount: 0 };
        const metrics = compute(loaded.data, today);
        return { ...project, health: metrics.summary.health, overall: metrics.summary.overall, taskCount: loaded.data.tasks.length };
      });
      return json(res, 200, { default: registry.default, demoMode, ...(demoLang ? { demoLang } : {}), projects });
    } catch (err) { return json(res, 500, { message: err.message }); }
  }
  if (url.pathname === '/api/projects/preflight' && req.method === 'POST') {
    return withJsonBody(req, res, 16 * 1024, (input) => {
      try { json(res, 200, workspaces.preflight(input)); }
      catch (err) { json(res, 400, { message: err.message }); }
    });
  }
  if (url.pathname === '/api/projects' && req.method === 'POST') {
    return withJsonBody(req, res, 16 * 1024, (input) => {
      try { const added = workspaces.add(input); watchProject(added); json(res, 200, { ok: true, project: added }); }
      catch (err) { json(res, 400, { message: err.message }); }
    });
  }
  if ((url.pathname === '/api/projects/remove' && req.method === 'POST') || (url.pathname === '/api/projects' && req.method === 'DELETE')) {
    const queryId = url.searchParams.get('project') || url.searchParams.get('id') || '';
    const removeById = (id) => {
      try {
        const result = workspaces.remove(id);
        unwatchProject(result.removed.id);
        json(res, 200, { ok: true, ...result });
      } catch (err) { json(res, 400, { message: err.message }); }
    };
    if (req.method === 'DELETE' && (!req.headers['content-type'] || req.headers['content-length'] === '0')) {
      return removeById(queryId);
    }
    return withJsonBody(req, res, 4 * 1024, (input) => removeById(input?.id || queryId));
  }
  if (url.pathname === '/api/projects/default' && req.method === 'POST') {
    return withJsonBody(req, res, 4 * 1024, (input) => {
      try { json(res, 200, { ok: true, ...workspaces.setDefault(input?.id) }); }
      catch (err) { json(res, 400, { message: err.message }); }
    });
  }
  if (url.pathname === '/api/projects/pick-directory' && req.method === 'POST') {
    return withJsonBody(req, res, 4 * 1024, (input) => {
      if (input?.warmup === true) {
        pickFolder.warmup?.();
        return json(res, 200, { ok: true, warmed: true });
      }
      void (async () => {
        try {
          const initialPath = typeof input?.initialPath === 'string' ? input.initialPath : '';
          const picked = await pickFolder({ initialPath });
          json(res, 200, { ok: true, ...picked });
        } catch (err) {
          json(res, err instanceof FolderPickerError ? err.status : 500, { message: err.message || '无法打开文件夹选择器' });
        }
      })();
    });
  }
  let project;
  if (url.pathname.startsWith('/api/') && url.pathname !== '/api/webhooks') {
    try { project = workspaces.get(url.searchParams.get('project')); }
    catch (err) { return json(res, 404, { message: err.message }); }
  }
  if (url.pathname === '/api/history' && req.method === 'GET') {
    return void serveHistory(res, project, url.searchParams);
  }
  if (url.pathname === '/api/export/html' && req.method === 'POST') {
    return withJsonBody(req, res, 16 * 1024, (input) => { void exportPlanHtml(res, project, input); });
  }
  if (url.pathname === '/api/claims') {
    if (req.method === 'GET') {
      try { return json(res, 200, getClaimsSnapshot(project, dashboardToday())); }
      catch (err) { return planErrorResponse(res, err, 500); }
    }
    if (req.method === 'POST') return withJsonBody(req, res, 256 * 1024, (input) => {
      try { json(res, 200, mutateClaims(project, input, dashboardToday())); }
      catch (err) { planErrorResponse(res, err, 500); }
    });
  }
  if (url.pathname === '/api/claims/next' && req.method === 'POST') {
    return withJsonBody(req, res, 64 * 1024, (input) => {
      try {
        json(res, 200, selectNextTask(project, workspaces, input, { today: dashboardToday(), configRoot }));
      } catch (err) { planErrorResponse(res, err, 500); }
    });
  }
  if (url.pathname === '/api/decisions' && req.method === 'GET') {
    try {
      return json(res, 200, listDecisionsSnapshot(project, {
        status: url.searchParams.get('status') || 'all',
        taskId: url.searchParams.get('taskId') || '',
      }));
    } catch (err) { return planErrorResponse(res, err, 500); }
  }
  if (url.pathname === '/api/decisions' && req.method === 'POST') {
    return withJsonBody(req, res, 64 * 1024, (input) => {
      try {
        const result = requestDecision(project, input);
        broadcastProjectChange(project.id);
        json(res, 200, result);
      } catch (err) { planErrorResponse(res, err, 500); }
    });
  }
  if (url.pathname === '/api/decisions/resolve' && req.method === 'POST') {
    return withJsonBody(req, res, 64 * 1024, (input) => {
      try {
        const result = resolveDecision(project, input);
        broadcastProjectChange(project.id);
        json(res, 200, result);
      } catch (err) { planErrorResponse(res, err, 500); }
    });
  }
  if (url.pathname === '/api/capacity') {
    if (req.method === 'GET') return serveCapacity(res, project);
    if (req.method === 'POST') return withJsonBody(req, res, 256 * 1024, (input) => serveCapacity(res, project, input));
  }
  if (url.pathname === '/api/owners') {
    if (req.method === 'GET') return serveOwners(res, project);
    if (req.method === 'POST') return withJsonBody(req, res, 64 * 1024, (input) => serveOwners(res, project, input));
  }
  if (url.pathname === '/api/owners/rename' && req.method === 'POST') {
    return withJsonBody(req, res, 16 * 1024, (input) => serveOwnerRename(res, project, input));
  }
  if (url.pathname === '/api/integrations') {
    if (req.method === 'GET') return void serveIntegrations(res, project, 'get');
    if (req.method === 'POST') return withJsonBody(req, res, 16 * 1024, (input) => { void serveIntegrations(res, project, 'save', input); });
  }
  if (url.pathname === '/api/integrations/sync' && req.method === 'POST') {
    return withJsonBody(req, res, 64 * 1024, (input) => { void serveIntegrations(res, project, 'sync', input); });
  }
  if (url.pathname === '/api/webhooks' && req.method === 'GET') {
    try { return json(res, 200, { channels: webhooks.list() }); }
    catch { return json(res, 500, { message: '无法读取渠道配置' }); }
  }
  if (url.pathname === '/api/webhooks' && req.method === 'POST') {
    return withJsonBody(req, res, 256 * 1024, (parsed) => {
      try {
        const projectIds = workspaces.read().projects.map(({ id }) => id);
        json(res, 200, { ok: true, channels: webhooks.save(Array.isArray(parsed) ? parsed : parsed.channels, projectIds) });
      } catch { json(res, 400, { message: '渠道配置无效或无法保存' }); }
    });
  }
  if (url.pathname === '/api/notify' && req.method === 'POST') {
    return withJsonBody(req, res, 16 * 1024, (payload) => {
      void (async () => {
        try {
          if (!payload || !['risks', 'report'].includes(payload.mode) || typeof payload.channelId !== 'string') throw new Error('请求无效');
          const event = notificationEvent(project, payload.mode);
          json(res, 200, await webhooks.notify(project.id, event, payload.channelId));
        } catch { json(res, 400, { message: '推送请求无效或项目不可用' }); }
      })();
    });
  }
  if (url.pathname === '/api/events' && req.method === 'GET') {
    watchProject(project);
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });
    res.write('event: plan-change\ndata: connected\n\n');
    clients.set(res, project.id);
    const heartbeat = setInterval(() => res.write(': heartbeat\n\n'), 25000);
    req.on('close', () => { clearInterval(heartbeat); clients.delete(res); });
    return;
  }
  if (url.pathname === '/api/plan' && req.method === 'GET') {
    if (existsSync(project.planPath)) watchProject(project);
    const r = loadPlan(project);
    const errors = r.data ? validate(r.data) : r.error;
    const code = r.code || (errors?.length ? 'PLAN_PARSE_ERROR' : null);
    const hasGit = isOwnGitRepo(project.repoRoot);
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    return res.end(JSON.stringify({ ...r, ...(code ? { code } : {}), hasGit, projectId: project.id, demoMode, ...(demoLang ? { demoLang } : {}), errors }));
  }
  if (url.pathname === '/api/task' && req.method === 'POST') {
    return withJsonBody(req, res, 16 * 1024, (input) => {
      try {
        const result = withClaimsSnapshot(project, (snapshot) => updateTask(input, snapshot));
        json(res, result.conflict ? 409 : 200, result);
      } catch (err) { planErrorResponse(res, err); }
    });
  }
  if (url.pathname === '/api/plan/save' && req.method === 'POST') {
    return withJsonBody(req, res, 1024 * 1024, (input) => {
      try {
        const result = withClaimsSnapshot(project, (snapshot) => savePlan(input, snapshot));
        json(res, result.conflict ? 409 : result.errors || result.code === 'DEPENDENCY_CONFLICT' ? 400 : 200, result);
      } catch (err) { planErrorResponse(res, err); }
    });
  }
  if (url.pathname === '/api/archives' && req.method === 'GET') {
    try {
      const snap = readPlanSnapshot(project, { includeRaw: true });
      const { archiveDir, archives } = listArchives(project.planPath);
      const milestones = snap.data ? evaluateArchivableMilestones(project.planPath, snap.data) : [];
      const meta = getArchiveMeta(project.planPath, snap.data || null, snap.raw || '');
      return json(res, 200, { projectId: project.id, archiveDir, archives, milestones, meta, revision: snap.revision || null });
    } catch (err) {
      return planErrorResponse(res, err, 500);
    }
  }
  if (url.pathname.startsWith('/api/archives/') && req.method === 'GET') {
    try {
      const name = decodeURIComponent(url.pathname.slice('/api/archives/'.length));
      const archive = readArchive(project.planPath, name);
      return json(res, 200, { projectId: project.id, archive });
    } catch (err) {
      if (err instanceof URIError) return json(res, 400, { message: '归档路径编码无效' });
      return planErrorResponse(res, err, 400);
    }
  }
  if (url.pathname === '/api/plan/archive' && req.method === 'POST') {
    return withJsonBody(req, res, 64 * 1024, (input) => {
      try {
        const result = archivePlanMilestones(project.planPath, {
          milestoneIds: input?.milestoneIds,
          dryRun: input?.dryRun === true,
          archiveName: input?.archiveName || '',
          pruneCompletedCrossDeps: input?.pruneCompletedCrossDeps !== false,
          moveBodySections: input?.moveBodySections !== false,
          expectedRevision: input?.expectedRevision ?? null,
          sourcePlanLabel: relative(project.repoRoot, project.planPath).replace(/\\/g, '/'),
        });
        if (!result.dryRun) broadcastProjectChange(project.id);
        json(res, 200, result);
      } catch (err) {
        planErrorResponse(res, err, 400);
      }
    });
  }
  if (url.pathname === '/api/sync-git' && req.method === 'POST') {
    const dryRun = url.searchParams.get('dryRun') === '1' || url.searchParams.get('dryRun') === 'true';
    try { return json(res, 200, syncFromGit(project, { dryRun })); }
    catch (err) { return planErrorResponse(res, err, 500); }
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(404); return res.end('Not found'); }
  let decodedPath;
  try { decodedPath = decodeURIComponent(url.pathname); }
  catch { res.writeHead(400); return res.end('Bad request'); }
  const rel = normalize(decodedPath === '/' ? '/index.html' : decodedPath).replace(/^([/\\])+/, '');
  const file = join(webDir, rel);
  const inside = relative(webDir, file);
  if (!inside || inside === '..' || inside.startsWith(`..${sep}`) || isAbsolute(inside)) { res.writeHead(404); return res.end('Not found'); }
  let stat;
  try { stat = statSync(file); } catch { stat = null; }
  if (!stat || !stat.isFile()) { res.writeHead(404); return res.end('Not found'); }
  res.writeHead(200, { 'content-type': MIME[extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
  res.end(req.method === 'HEAD' ? undefined : readFileSync(file));
}).listen(port, '127.0.0.1', () => {
  if (process.env.TASK_COCKPIT_MANAGED === '1') {
    updater.writeInstanceFile?.({ pid: process.pid, port });
  }
  updater.startBackgroundCheck();
  console.log(`驾驶舱运行于 http://localhost:${port}`);
});
