import { spawnSync } from 'node:child_process';
import { closeSync, constants, fstatSync, lstatSync, openSync, opendirSync, readSync } from 'node:fs';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { parseCommitMessage } from '../scripts/sync-git-progress.mjs';
import { parseFrontMatter } from '../scripts/validate-plan.mjs';
import { evaluateClaims } from '../web/claims.js';
import { toDay } from '../web/metrics.js';
import { archiveDirForPlan, isValidArchiveFilename } from './archive.mjs';
import { withClaimsSnapshot } from './claim-service.mjs';
import { nextActionFor, readDecisions } from './decisions.mjs';
import { extractAcceptanceByTask } from './plan-acceptance.mjs';
import { PlanLockError, revisionOf } from './plan-lock.mjs';

const ARCHIVE_MAX_FILES = 30;
const ARCHIVE_MAX_BYTES = 2 * 1024 * 1024;
const ARCHIVE_BUDGET_MS = 150;
const ARCHIVE_MAX_MATCHES = 5;
const ARCHIVE_HINT = '可用 plan_list_archives 查询历史归档，并用 plan_get_archive 读取指定批次。';
const SPEC_SUMMARY = '执行者只可更新 status、progress、actualStart、actualEnd。任务结构、依赖和计划日期由规划者维护。写回须使用 expected 执行字段快照。有活跃认领时须提供当前执行人，并携带认领返回的 leaseId 防止旧实例写回。';

const naturalIdAsc = (a, b) => a.id.localeCompare(b.id, 'en', { numeric: true });
const dependencySummary = ({ id, title, status, progress }) => ({ id, title, status, progress });

export function stableStringify(value) {
  if (Array.isArray(value)) {
    return `[${Array.from(value, (item) => stableStringify(item) ?? 'null').join(',')}]`;
  }
  if (value && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)) {
    const entries = [];
    // Emit keys directly so JSON.stringify cannot reorder integer-like keys.
    for (const key of Object.keys(value).sort()) {
      const encoded = stableStringify(value[key]);
      if (encoded !== undefined) entries.push(`${JSON.stringify(key)}:${encoded}`);
    }
    return `{${entries.join(',')}}`;
  }
  return JSON.stringify(value);
}

export function contextVersionFor({ revision, task, milestone, acceptance, upstream, downstream, claim, decisions }) {
  const fingerprintInput = {
    revision,
    task,
    milestone: milestone ? { id: milestone.id, name: milestone.name, due: milestone.due } : null,
    acceptance,
    upstream: upstream.map(({ id, title, status, progress, actualEnd, missing }) => ({
      id, title: title ?? null, status: status ?? null, progress: progress ?? null,
      actualEnd: actualEnd ?? null, missing: Boolean(missing),
    })),
    downstream: [...downstream].sort(naturalIdAsc).map(dependencySummary),
    claim: claim ? { state: claim.state, actor: claim.actor, leaseId: claim.leaseId, note: claim.note } : null,
    decisions: [...decisions.items].sort(naturalIdAsc).map((decision) => ({
      id: decision.id,
      kind: decision.kind,
      status: decision.status,
      blocking: decision.blocking !== false,
      selectedOption: decision.selectedOption ?? null,
      humanNote: decision.humanNote ?? '',
      resolvedBy: decision.resolvedBy ?? null,
      resolvedAt: decision.resolvedAt ?? null,
    })),
  };
  return revisionOf(stableStringify(fingerprintInput)).slice(0, 16);
}

function summarizeMilestone(milestone, tasks) {
  if (!milestone) return null;
  let taskCount = 0, doneCount = 0, days = 0, weightedProgress = 0;
  for (const task of tasks) {
    if (task.milestone !== milestone.id) continue;
    // Match the dashboard's duration weighting without computing the full timeline.
    const duration = toDay(task.end) - toDay(task.start) + 1;
    taskCount++;
    if (task.status === 'done') doneCount++;
    days += duration;
    weightedProgress += (task.progress * duration) / 100;
  }
  return { ...milestone, progress: days ? (weightedProgress / days) * 100 : 0, taskCount, doneCount };
}

function decisionsFor(items) {
  const pendingBlocking = items.filter((decision) => decision.status === 'pending' && decision.blocking !== false);
  if (pendingBlocking.length) return { items, pendingBlocking, nextAction: nextActionFor(pendingBlocking[0]) };
  const latest = items.filter((decision) => decision.status !== 'pending').sort((a, b) => {
    const aTime = Date.parse(a.resolvedAt ?? '');
    const bTime = Date.parse(b.resolvedAt ?? '');
    const timeOrder = Number.isFinite(aTime) && Number.isFinite(bTime)
      ? bTime - aTime : String(b.resolvedAt ?? '').localeCompare(String(a.resolvedAt ?? ''));
    return timeOrder || naturalIdAsc(b, a);
  })[0];
  return { items, pendingBlocking, nextAction: latest ? nextActionFor(latest) : 'RESUME_TASK' };
}

function buildSnapshot(snap, input, projectId) {
  const { data, raw, revision, config, now, planPath } = snap;
  const task = data.tasks.find(({ id }) => id === input.id);
  if (!task) return { notFound: true };

  // withClaimsSnapshot already holds the non-reentrant plan lock.
  const decisionConfig = readDecisions(planPath);
  const tasksById = new Map(data.tasks.map((item) => [item.id, item]));
  const upstream = task.deps.map((id) => {
    const dep = tasksById.get(id);
    return dep ? { ...dependencySummary(dep), actualEnd: dep.actualEnd, missing: false }
      : { id, title: null, status: null, progress: null, actualEnd: null, missing: true };
  });
  const context = {
    ok: true,
    projectId,
    task,
    milestone: summarizeMilestone(data.milestones.find(({ id }) => id === task.milestone), data.tasks),
    acceptance: extractAcceptanceByTask(raw)[task.id] || '未填写',
    upstream,
    downstream: data.tasks.filter((item) => item.deps.includes(task.id)).sort(naturalIdAsc).map(dependencySummary),
    claim: evaluateClaims(config, data, now).claims[task.id] ?? null,
    decisions: decisionsFor(decisionConfig.decisions.filter((item) => item.taskId === task.id).sort(naturalIdAsc)),
    generatedAt: new Date(now).toISOString(),
    revision,
  };
  if (input.includeActivity !== false) {
    context.activity = [...config.activityLog, ...config.auditLog, ...decisionConfig.auditLog]
      .reverse().filter((event) => event?.taskId === task.id)
      .sort((a, b) => String(b.at ?? '').localeCompare(String(a.at ?? ''))).slice(0, 10);
  }
  if (input.includeSpecSummary !== false) context.specSummary = SPEC_SUMMARY;
  context.contextVersion = contextVersionFor(context);
  return context;
}

function readGitContext(repoRoot, id) {
  const unavailable = { available: false, branch: null, head: null, relatedCommits: [] };
  const options = { cwd: repoRoot, encoding: 'utf8', timeout: 800, maxBuffer: 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] };
  try {
    const ref = spawnSync('git', ['symbolic-ref', '--quiet', '--short', 'HEAD'], options);
    if (ref.error || (ref.status !== 0 && ref.status !== 1)) return unavailable;
    const branch = ref.status === 0 ? ref.stdout.trim() : null;
    const log = spawnSync('git', ['log', '-n', '50', '--format=%h%x09%cs%x09%s%x09%b%x1e'], options);
    if (log.error) return unavailable;
    if (log.status === 128 && ref.status === 0) return { available: true, branch, head: null, relatedCommits: [] };
    if (log.status !== 0) return unavailable;

    let head = null;
    const relatedCommits = [];
    for (const entry of log.stdout.split('\x1e')) {
      const record = /^([a-f0-9]+)\t(\d{4}-\d{2}-\d{2})\t([^\t]*)\t([\s\S]*)$/.exec(entry.trimStart());
      if (!record) continue;
      const [, hash, date, subject, body] = record;
      head ??= hash;
      if (parseCommitMessage(`${subject}\n${body}`).has(id)) relatedCommits.push({ hash, date, subject: subject.trim() });
      if (relatedCommits.length === 5) break;
    }
    return { available: true, branch, head, relatedCommits };
  } catch {
    return unavailable;
  }
}

function readArchiveCandidate(dir, name, directoryInfo, deadline) {
  const path = join(dir, name);
  const info = lstatSync(path);
  if (!info.isFile() || info.size > ARCHIVE_MAX_BYTES || performance.now() >= deadline) return '';
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const opened = fstatSync(fd);
    if (!opened.isFile() || opened.dev !== info.dev || opened.ino !== info.ino || opened.size > ARCHIVE_MAX_BYTES) return '';
    const currentDir = lstatSync(dir);
    if (!currentDir.isDirectory() || currentDir.dev !== directoryInfo.dev || currentDir.ino !== directoryInfo.ino) return '';
    // Bound the read even if a file grows after the size check.
    const buffer = Buffer.alloc(opened.size + 1);
    let offset = 0;
    while (offset < buffer.length && performance.now() < deadline) {
      const count = readSync(fd, buffer, offset, buffer.length - offset, null);
      if (!count) return buffer.toString('utf8', 0, offset);
      offset += count;
    }
    return '';
  } finally {
    closeSync(fd);
  }
}

function findArchivedTask(planPath, id) {
  const deadline = performance.now() + ARCHIVE_BUDGET_MS;
  const archiveDir = archiveDirForPlan(planPath);
  // The task ID syntax allows direct interpolation without regex metacharacters.
  if (!/^T-\d+$/.test(id)) return [];
  const idLine = new RegExp(`^[ \\t]*-[ \\t]+id:[ \\t]*["']?${id}["']?[ \\t]*(?:#[^\\r\\n]*)?\\r?$`, 'm');
  const matches = [];
  try {
    // Neither the archive directory nor its entries may be symbolic links.
    const directoryInfo = lstatSync(archiveDir);
    if (!directoryInfo.isDirectory()) return matches;
    const dir = opendirSync(archiveDir);
    try {
      let scanned = 0;
      while (scanned < ARCHIVE_MAX_FILES && matches.length < ARCHIVE_MAX_MATCHES && performance.now() < deadline) {
        const entry = dir.readSync();
        if (!entry) break;
        if (!entry.isFile() || !isValidArchiveFilename(entry.name)) continue;
        scanned++;
        try {
          const raw = readArchiveCandidate(archiveDir, entry.name, directoryInfo, deadline);
          if (!idLine.test(raw) || performance.now() >= deadline) continue;
          const archive = parseFrontMatter(raw, { normalize: false });
          if (performance.now() < deadline && Array.isArray(archive?.milestones) && Array.isArray(archive.tasks)
            && archive.tasks.some((task) => task.id === id)) {
            matches.push({ name: entry.name, archiveId: String(archive.archiveId || entry.name.slice(0, -3)) });
          }
        } catch {
          // A malformed or unreadable candidate does not hide other archives.
        }
      }
    } finally {
      dir.closeSync();
    }
  } catch {
    // Archive lookup is optional; preserve the standard not-found response.
  }
  return matches;
}

export function getTaskContext(project, input) {
  const context = withClaimsSnapshot(project, (snap) => buildSnapshot(snap, input, project.id));
  // The plan lock has been released before any slow or best-effort I/O.
  if (context.notFound) {
    const archivedIn = findArchivedTask(project.planPath, input.id);
    const error = new PlanLockError(404, 'TASK_NOT_FOUND', `找不到任务 ${input.id}`);
    error.details = archivedIn.length ? { archivedIn, hint: ARCHIVE_HINT } : { hint: ARCHIVE_HINT };
    throw error;
  }
  if (input.includeGit !== false) context.git = readGitContext(project.repoRoot, input.id);
  return context;
}
