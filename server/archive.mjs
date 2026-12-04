import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { readCapacityConfig, writeCapacityConfig } from './capacity.mjs';
import { readClaims, recordClaimEvent, removeClaim, writeClaims } from './claims.mjs';
import { readDecisions } from './decisions.mjs';
import { atomicReplaceFile, PlanLockError, revisionOf, withPlanLock } from './plan-lock.mjs';
import {
  parseFrontMatter,
  serializePlanMarkdown,
  validate,
} from '../scripts/validate-plan.mjs';
import { claimState } from '../web/claims.js';

const ARCHIVE_FILE_RE = /^[a-zA-Z0-9._-]+\.md$/;
const ARCHIVE_BASE_RE = /^[a-zA-Z0-9._-]+$/;
const TASK_NUM_RE = /^T-(\d+)$/;
const MS_NUM_RE = /^M(\d+)$/;
const LARGE_PLAN_BYTES = 150 * 1024;
const MILESTONE_FIELDS = ['id', 'name', 'due'];
const TASK_FIELDS = ['id', 'title', 'owner', 'milestone', 'start', 'end', 'deps', 'status', 'progress', 'actualStart', 'actualEnd'];

export class ArchiveError extends PlanLockError {
  constructor(status, code, message, details = {}, options) {
    super(status, code, message, options);
    this.details = details;
  }
}

export function archiveDirForPlan(planPath) {
  const full = resolve(planPath);
  const name = basename(full);
  if (name.toLowerCase() === 'plan.md') return join(dirname(full), 'archive');
  const stem = name.replace(/\.md$/i, '') || name;
  return join(dirname(full), `${stem}.archive`);
}

export function isValidArchiveFilename(name) {
  return typeof name === 'string'
    && ARCHIVE_FILE_RE.test(name)
    && !name.includes('..')
    && !name.includes('/')
    && !name.includes('\\');
}

function localTimestamp(now = Date.now()) {
  const date = new Date(now);
  const offsetMin = -date.getTimezoneOffset();
  const sign = offsetMin >= 0 ? '+' : '-';
  const abs = Math.abs(offsetMin);
  const hh = String(Math.floor(abs / 60)).padStart(2, '0');
  const mm = String(abs % 60).padStart(2, '0');
  const local = new Date(date.getTime() + offsetMin * 60_000).toISOString().slice(0, 19);
  return `${local}${sign}${hh}:${mm}`;
}

function localMonth(now = Date.now()) {
  const date = new Date(now);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 7);
}

function extractNum(id, pattern) {
  const match = pattern.exec(String(id || ''));
  return match ? Number(match[1]) : 0;
}

function maxIdNumber(items, pattern) {
  let max = 0;
  for (const item of items || []) {
    const num = extractNum(item?.id ?? item, pattern);
    if (num > max) max = num;
  }
  return max;
}

function yamlScalar(value) {
  if (value == null) return 'null';
  if (Array.isArray(value)) return `[${value.map(yamlScalar).join(', ')}]`;
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '0';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  const text = String(value).replace(/[\r\n]+/g, ' ');
  if (!text || /[\[\],:#'"{}]/.test(text) || /^\s|\s$/.test(text) || /^(?:null|~|true|false|-?\d+(?:\.\d+)?)$/.test(text)) {
    if (!text.includes('"')) return `"${text}"`;
    if (!text.includes("'")) return `'${text}'`;
    return `"${text.replace(/"/g, "'")}"`;
  }
  return text;
}

function roundNum(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function splitFrontMatterAndBody(raw) {
  const match = String(raw || '').match(/^(\uFEFF?---\r?\n[\s\S]*?\r?\n---)(?=\r?\n|$)([\s\S]*)$/);
  if (!match) return { head: '', body: String(raw || '') };
  return { head: match[1], body: match[2] };
}

function parseArchiveContent(raw, name, bytes) {
  const parsed = parseFrontMatter(raw, { normalize: false });
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.milestones) || !Array.isArray(parsed.tasks)) {
    return null;
  }
  const { body } = splitFrontMatterAndBody(raw);
  const milestoneCount = Number.isFinite(parsed.milestoneCount) ? parsed.milestoneCount : parsed.milestones.length;
  const taskCount = Number.isFinite(parsed.taskCount) ? parsed.taskCount : parsed.tasks.length;
  const maxTaskIdNum = Number.isFinite(parsed.maxTaskIdNum)
    ? parsed.maxTaskIdNum
    : maxIdNumber(parsed.tasks, TASK_NUM_RE);
  const maxMilestoneIdNum = Number.isFinite(parsed.maxMilestoneIdNum)
    ? parsed.maxMilestoneIdNum
    : maxIdNumber(parsed.milestones, MS_NUM_RE);
  const capacitySnapshot = {
    totalStoryPoints: roundNum(parsed.totalStoryPoints),
    totalEstimateHours: roundNum(parsed.totalEstimateHours),
    totalActualHours: roundNum(parsed.totalActualHours),
  };
  return {
    name,
    archiveVersion: parsed.archiveVersion ?? 1,
    archiveId: String(parsed.archiveId || name.replace(/\.md$/i, '')),
    archivedAt: String(parsed.archivedAt || ''),
    sourcePlan: String(parsed.sourcePlan || 'plan/plan.md'),
    project: String(parsed.project || ''),
    milestoneCount,
    taskCount,
    maxTaskIdNum,
    maxMilestoneIdNum,
    capacitySnapshot,
    summary: {
      milestoneCount,
      taskCount,
      maxTaskIdNum,
      maxMilestoneIdNum,
      capacitySnapshot,
    },
    milestones: parsed.milestones,
    tasks: parsed.tasks,
    prunedDeps: Array.isArray(parsed.prunedDeps) ? parsed.prunedDeps : [],
    body: body.replace(/^\r?\n+/, ''),
    bytes,
  };
}

export function listArchives(planPath) {
  const archiveDir = archiveDirForPlan(planPath);
  if (!existsSync(archiveDir)) return { archiveDir, archives: [] };
  let entries;
  try {
    entries = readdirSync(archiveDir, { withFileTypes: true });
  } catch (err) {
    throw new ArchiveError(500, 'ARCHIVE_DIR_UNREADABLE', '无法读取归档目录，请检查权限', {}, { cause: err });
  }

  const archives = [];
  for (const entry of entries) {
    if (!entry.isFile() || !isValidArchiveFilename(entry.name)) continue;
    const filePath = join(archiveDir, entry.name);
    try {
      const info = lstatSync(filePath);
      if (!info.isFile()) continue;
      const raw = readFileSync(filePath, 'utf8');
      const parsed = parseArchiveContent(raw, entry.name, Buffer.byteLength(raw, 'utf8'));
      if (!parsed) continue;
      archives.push(parsed);
    } catch {
      // 忽略损坏的非规范归档文件，避免阻塞列表读取
    }
  }

  archives.sort((a, b) => {
    const cmp = String(b.archivedAt || '').localeCompare(String(a.archivedAt || ''));
    return cmp !== 0 ? cmp : b.name.localeCompare(a.name);
  });

  return { archiveDir, archives };
}

export function readArchive(planPath, name) {
  if (!isValidArchiveFilename(name)) {
    throw new ArchiveError(400, 'INVALID_ARCHIVE_NAME', '归档文件名无效');
  }
  const archiveDir = resolve(archiveDirForPlan(planPath));
  const target = resolve(archiveDir, name);
  const rel = relative(archiveDir, target);
  if (!rel || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    throw new ArchiveError(400, 'INVALID_ARCHIVE_NAME', '归档文件路径越界');
  }

  let info;
  try {
    info = lstatSync(target);
  } catch (err) {
    if (err.code === 'ENOENT') throw new ArchiveError(404, 'ARCHIVE_NOT_FOUND', `找不到归档文件：${name}`);
    throw new ArchiveError(500, 'ARCHIVE_UNREADABLE', '无法读取归档文件', {}, { cause: err });
  }
  if (!info.isFile()) throw new ArchiveError(404, 'ARCHIVE_NOT_FOUND', `找不到归档文件：${name}`);

  const raw = readFileSync(target, 'utf8');
  const parsed = parseArchiveContent(raw, name, Buffer.byteLength(raw, 'utf8'));
  if (!parsed) throw new ArchiveError(500, 'ARCHIVE_INVALID_FORMAT', `归档文件 ${name} 格式无效`);
  return parsed;
}

export function getIdWatermark(planPath, activeData = null) {
  const activeMaxTaskIdNum = maxIdNumber(activeData?.tasks, TASK_NUM_RE);
  const activeMaxMilestoneIdNum = maxIdNumber(activeData?.milestones, MS_NUM_RE);
  const { archives } = listArchives(planPath);

  let archivedMaxTaskIdNum = 0;
  let archivedMaxMilestoneIdNum = 0;
  for (const arc of archives) {
    if (arc.maxTaskIdNum > archivedMaxTaskIdNum) archivedMaxTaskIdNum = arc.maxTaskIdNum;
    if (arc.maxMilestoneIdNum > archivedMaxMilestoneIdNum) archivedMaxMilestoneIdNum = arc.maxMilestoneIdNum;
  }

  const maxTaskIdNum = Math.max(activeMaxTaskIdNum, archivedMaxTaskIdNum);
  const maxMilestoneIdNum = Math.max(activeMaxMilestoneIdNum, archivedMaxMilestoneIdNum);
  return {
    activeMaxTaskIdNum,
    archivedMaxTaskIdNum,
    maxTaskIdNum,
    nextTaskId: `T-${maxTaskIdNum + 1}`,
    activeMaxMilestoneIdNum,
    archivedMaxMilestoneIdNum,
    maxMilestoneIdNum,
    nextMilestoneId: `M${maxMilestoneIdNum + 1}`,
  };
}

export function evaluateArchivableMilestones(planPath, activeData, options = {}) {
  const milestones = Array.isArray(activeData?.milestones) ? activeData.milestones : [];
  const tasks = Array.isArray(activeData?.tasks) ? activeData.tasks : [];
  const now = options.now ?? Date.now();
  const claimsConfig = options.claimsConfig ?? readClaims(planPath);
  const decisionsConfig = options.decisionsConfig ?? readDecisions(planPath);

  const pendingDecisionsByTask = new Map();
  for (const dec of decisionsConfig?.decisions || []) {
    if (dec?.status === 'pending' && dec.taskId) {
      pendingDecisionsByTask.set(dec.taskId, (pendingDecisionsByTask.get(dec.taskId) || 0) + 1);
    }
  }

  const initial = milestones.map((ms, index) => {
    const msTasks = tasks.filter((t) => t.milestone === ms.id);
    const msTaskSet = new Set(msTasks.map((t) => t.id));
    const doneCount = msTasks.filter((t) => t.status === 'done').length;
    const unfinishedTaskIds = msTasks.filter((t) => t.status !== 'done').map((t) => t.id);

    const activeClaimTaskIds = [];
    const pendingDecisionTaskIds = [];
    for (const t of msTasks) {
      const claim = claimsConfig?.claims?.[t.id];
      if (claim) {
        const st = claimState(claim, t, now);
        if (st === 'active' || st === 'stale') activeClaimTaskIds.push(t.id);
      }
      if (pendingDecisionsByTask.has(t.id)) pendingDecisionTaskIds.push(t.id);
    }

    const activeDownstreamDeps = [];
    const completedCrossDeps = [];
    for (const other of tasks) {
      if (msTaskSet.has(other.id)) continue;
      const crossParents = (other.deps || []).filter((d) => msTaskSet.has(d));
      if (!crossParents.length) continue;
      if (other.status !== 'done') activeDownstreamDeps.push({ taskId: other.id, deps: crossParents });
      else completedCrossDeps.push({ taskId: other.id, deps: crossParents });
    }

    const outsideById = new Map(tasks.filter((t) => !msTaskSet.has(t.id)).map((t) => [t.id, t]));
    const reverseDeps = [];
    const reverseActiveDeps = [];
    const upstreamMilestones = new Set();
    for (const t of msTasks) {
      const ext = (t.deps || []).filter((d) => outsideById.has(d));
      if (!ext.length) continue;
      reverseDeps.push({ taskId: t.id, deps: ext });
      const activeExt = ext.filter((d) => outsideById.get(d)?.status !== 'done');
      if (activeExt.length) reverseActiveDeps.push({ taskId: t.id, deps: activeExt });
      for (const d of ext) {
        const upMs = outsideById.get(d)?.milestone;
        if (upMs && upMs !== ms.id) upstreamMilestones.add(upMs);
      }
    }

    const reasons = [];
    if (unfinishedTaskIds.length) {
      reasons.push(`存在 ${unfinishedTaskIds.length} 个未完成任务（${unfinishedTaskIds.slice(0, 3).join(', ')}${unfinishedTaskIds.length > 3 ? '…' : ''}）`);
    }
    if (activeClaimTaskIds.length) {
      reasons.push(`存在活跃/待交接认领锁（${activeClaimTaskIds.join(', ')}）`);
    }
    if (pendingDecisionTaskIds.length) {
      reasons.push(`存在待人类裁决问题（${pendingDecisionTaskIds.join(', ')}）`);
    }
    if (activeDownstreamDeps.length) {
      reasons.push(`仍有未完成下游任务依赖（${activeDownstreamDeps.map((d) => d.taskId).slice(0, 3).join(', ')}）`);
    }
    if (reverseActiveDeps.length) {
      reasons.push(`依赖尚未完成的跨阶段前置任务（${reverseActiveDeps.map((d) => d.taskId).slice(0, 3).join(', ')}）`);
    }

    return {
      id: ms.id,
      name: ms.name,
      due: ms.due,
      taskCount: msTasks.length,
      doneCount,
      reasons,
      unfinishedTaskIds,
      activeClaimTaskIds,
      pendingDecisionTaskIds,
      activeDownstreamDeps,
      completedCrossDeps,
      reverseDeps,
      upstreamMilestones: [...upstreamMilestones],
      index,
    };
  });

  // 传播前置里程碑阻塞：若所依赖的前置里程碑无法归档，则当前里程碑也不可独立/连带归档
  const byMsId = new Map(initial.map((item) => [item.id, item]));
  const eligibleSet = new Set(initial.filter((item) => item.reasons.length === 0).map((item) => item.id));
  let changed = true;
  while (changed) {
    changed = false;
    for (const item of initial) {
      if (!eligibleSet.has(item.id)) continue;
      const blockedUp = item.upstreamMilestones.filter((upId) => byMsId.has(upId) && !eligibleSet.has(upId));
      if (blockedUp.length) {
        eligibleSet.delete(item.id);
        item.reasons.push(`依赖尚未可归档的前置里程碑（${blockedUp.join(', ')}）`);
        changed = true;
      }
    }
  }

  return initial.map(({ index, ...item }) => {
    const eligible = eligibleSet.has(item.id);
    const isLastMilestone = milestones.length <= 1 || index === milestones.length - 1;
    return {
      ...item,
      eligible,
      recommended: eligible && !isLastMilestone,
    };
  });
}

export function getArchiveMeta(planPath, activeData, rawText = '') {
  const { archives } = listArchives(planPath);
  const watermark = getIdWatermark(planPath, activeData);
  const evaluated = activeData ? evaluateArchivableMilestones(planPath, activeData) : [];
  const archivableMilestoneIds = evaluated.filter((m) => m.eligible).map((m) => m.id);
  const recommendedMilestoneIds = evaluated.filter((m) => m.recommended).map((m) => m.id);
  const planBytes = Buffer.byteLength(rawText || '', 'utf8');
  return {
    archiveCount: archives.length,
    archivedTaskCount: archives.reduce((sum, a) => sum + (a.taskCount || 0), 0),
    archivedMilestoneCount: archives.reduce((sum, a) => sum + (a.milestoneCount || 0), 0),
    planBytes,
    largePlanWarning: planBytes > LARGE_PLAN_BYTES,
    archivableMilestoneIds,
    recommendedMilestoneIds,
    archivableCount: archivableMilestoneIds.length,
    ...watermark,
  };
}

export function extractArchivedBody(
  activeBody,
  archivedMilestoneIds,
  archivedTaskIds,
  remainingMilestoneIds,
  remainingTaskIds,
) {
  const archivedMs = new Set(archivedMilestoneIds);
  const archivedTasks = new Set(archivedTaskIds);
  const remainingMs = new Set(remainingMilestoneIds);
  const remainingTasks = new Set(remainingTaskIds);
  const eol = String(activeBody || '').includes('\r\n') ? '\r\n' : '\n';
  const lines = String(activeBody || '').split(/\r?\n/);

  const keptLines = [];
  const movedSections = [];
  const movedChangelogs = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const headingMatch = line.match(/^\s*(#{2,3})\s+(M\d+)\b/);
    if (headingMatch && archivedMs.has(headingMatch[2])) {
      const sectionLines = [line];
      let j = i + 1;
      while (j < lines.length) {
        const nextLine = lines[j];
        if (/^\s*#{1,3}\s+/.test(nextLine) || /^\s*(?:-\s*)?变更记录:/.test(nextLine)) break;
        sectionLines.push(nextLine);
        j++;
      }
      while (sectionLines.length > 1 && sectionLines[sectionLines.length - 1].trim() === '') {
        sectionLines.pop();
      }
      movedSections.push(sectionLines.join(eol));
      i = j - 1;
      continue;
    }

    if (/^\s*(?:-\s*)?变更记录:/.test(line)) {
      const taskTokens = line.match(/\bT-\d+\b/g) || [];
      const msTokens = line.match(/\bM\d+\b/g) || [];
      const refsArchived = taskTokens.some((id) => archivedTasks.has(id))
        || msTokens.some((id) => archivedMs.has(id));
      const refsRemaining = taskTokens.some((id) => remainingTasks.has(id))
        || msTokens.some((id) => remainingMs.has(id));
      if (refsArchived && !refsRemaining) {
        movedChangelogs.push(line.trim());
        continue;
      }
    }

    keptLines.push(line);
  }

  let prunedBody = keptLines.join(eol);
  prunedBody = prunedBody.replace(/(?:\r?\n){3,}/g, `${eol}${eol}`).trimEnd();
  if (prunedBody && !prunedBody.startsWith('\n') && !prunedBody.startsWith('\r')) {
    prunedBody = `${eol}${prunedBody}`;
  }
  prunedBody = `${prunedBody}${eol}`;

  return {
    prunedBody,
    movedSections,
    movedChangelogs,
    movedSectionCount: movedSections.length,
    movedChangelogCount: movedChangelogs.length,
  };
}

function buildRangeTag(milestoneIds) {
  if (milestoneIds.length === 1) return milestoneIds[0];
  const nums = milestoneIds.map((id) => extractNum(id, MS_NUM_RE));
  const sorted = [...nums].sort((a, b) => a - b);
  const allValid = sorted.every((n) => n > 0);
  const contiguous = allValid && sorted.every((n, i) => i === 0 || n === sorted[i - 1] + 1);
  if (contiguous) return `M${sorted[0]}-M${sorted[sorted.length - 1]}`;
  if (milestoneIds.length <= 3) return milestoneIds.join('_');
  return `${milestoneIds[0]}-${milestoneIds[milestoneIds.length - 1]}_${milestoneIds.length}ms`;
}

function resolveArchiveTarget(archiveDir, requestedName, milestoneIds, now) {
  let baseName;
  if (requestedName && String(requestedName).trim()) {
    const trimmed = String(requestedName).trim().replace(/\.md$/i, '');
    if (!ARCHIVE_BASE_RE.test(trimmed) || trimmed.includes('..')) {
      throw new ArchiveError(400, 'INVALID_ARCHIVE_NAME', '归档文件名仅支持字母、数字、点、下划线和连字符');
    }
    baseName = trimmed;
  } else {
    baseName = `${localMonth(now)}_${buildRangeTag(milestoneIds)}`;
  }

  let archiveFileName = `${baseName}.md`;
  let suffix = 2;
  while (existsSync(join(archiveDir, archiveFileName))) {
    archiveFileName = `${baseName}-${String(suffix).padStart(2, '0')}.md`;
    suffix++;
  }
  return {
    archiveId: archiveFileName.replace(/\.md$/i, ''),
    archiveFileName,
    archivePath: join(archiveDir, archiveFileName),
  };
}

function buildArchiveMarkdown({
  archiveId,
  archivedAt,
  sourcePlan,
  project,
  milestones,
  tasks,
  prunedDeps,
  capacitySnapshot,
  movedSections,
  movedChangelogs,
  eol,
}) {
  const maxTaskIdNum = maxIdNumber(tasks, TASK_NUM_RE);
  const maxMilestoneIdNum = maxIdNumber(milestones, MS_NUM_RE);
  const lines = [
    '---',
    'archiveVersion: 1',
    `archiveId: ${yamlScalar(archiveId)}`,
    `archivedAt: ${yamlScalar(archivedAt)}`,
    `sourcePlan: ${yamlScalar(sourcePlan)}`,
    `project: ${yamlScalar(project)}`,
    `milestoneCount: ${milestones.length}`,
    `taskCount: ${tasks.length}`,
    `maxTaskIdNum: ${maxTaskIdNum}`,
    `maxMilestoneIdNum: ${maxMilestoneIdNum}`,
    `totalStoryPoints: ${roundNum(capacitySnapshot.totalStoryPoints)}`,
    `totalEstimateHours: ${roundNum(capacitySnapshot.totalEstimateHours)}`,
    `totalActualHours: ${roundNum(capacitySnapshot.totalActualHours)}`,
    'milestones:',
  ];

  for (const ms of milestones) {
    MILESTONE_FIELDS.forEach((field, idx) => {
      lines.push(`${idx === 0 ? '  - ' : '    '}${field}: ${yamlScalar(ms[field] ?? null)}`);
    });
  }

  lines.push(tasks.length ? 'tasks:' : 'tasks: []');
  for (const task of tasks) {
    TASK_FIELDS.forEach((field, idx) => {
      lines.push(`${idx === 0 ? '  - ' : '    '}${field}: ${yamlScalar(task[field] ?? null)}`);
    });
  }

  if (prunedDeps.length === 0) {
    lines.push('prunedDeps: []');
  } else {
    lines.push('prunedDeps:');
    for (const entry of prunedDeps) {
      lines.push(`  - taskId: ${yamlScalar(entry.taskId)}`);
      lines.push(`    removedDeps: ${yamlScalar(entry.removedDeps)}`);
    }
  }
  lines.push('---');

  const bodyLines = [
    '',
    `# 归档记录：${project} (${archiveId})`,
    '',
    `- 归档时间：${archivedAt}`,
    `- 来源计划：${sourcePlan}`,
    `- 归档里程碑：${milestones.map((m) => m.id).join(', ')}（共 ${milestones.length} 个里程碑，${tasks.length} 个任务）`,
    `- 工时与故事点快照：故事点 ${roundNum(capacitySnapshot.totalStoryPoints)} · 预估工时 ${roundNum(capacitySnapshot.totalEstimateHours)}h · 实际工时 ${roundNum(capacitySnapshot.totalActualHours)}h`,
  ];

  if (prunedDeps.length) {
    bodyLines.push(`- 已在活跃计划裁剪的历史依赖边：${prunedDeps.map((p) => `${p.taskId} <- [${p.removedDeps.join(', ')}]`).join('；')}`);
  }

  bodyLines.push('', '## 归档正文与变更摘要', '');
  if (movedSections.length) {
    bodyLines.push(...movedSections.map((section) => `${section}${eol}`));
  }
  if (movedChangelogs.length) {
    bodyLines.push('### 关联变更记录', '', ...movedChangelogs);
  }
  if (!movedSections.length && !movedChangelogs.length) {
    bodyLines.push('（对应里程碑在原计划中无额外正文小节或独占变更记录。）');
  }

  return [...lines, ...bodyLines, ''].join(eol);
}

export function archivePlanMilestones(planPath, options = {}) {
  const dryRun = options.dryRun === true;
  const moveBodySections = options.moveBodySections !== false;
  const pruneCompletedCrossDeps = options.pruneCompletedCrossDeps !== false;
  const expectedRevision = options.expectedRevision ?? null;
  const now = options.now ?? Date.now();
  const rawIds = Array.isArray(options.milestoneIds) ? options.milestoneIds : [];
  const requestedIds = [...new Set(rawIds.map((id) => String(id || '').trim()).filter(Boolean))];
  if (!requestedIds.length) {
    throw new ArchiveError(400, 'ARCHIVE_NO_MILESTONES', '请至少选择一个要归档的里程碑');
  }

  const execute = (canonicalPath) => {
    if (!existsSync(canonicalPath)) {
      throw new ArchiveError(404, 'PLAN_NOT_FOUND', `找不到计划文件：${canonicalPath}`);
    }
    const raw = readFileSync(canonicalPath, 'utf8');
    const revision = revisionOf(raw);
    if (expectedRevision !== null && revision !== expectedRevision) {
      throw new ArchiveError(409, 'CONFLICT', '计划已被其他操作修改，请刷新后再试', { revision });
    }

    const beforeData = parseFrontMatter(raw);
    if (!beforeData || !Array.isArray(beforeData.milestones) || !Array.isArray(beforeData.tasks)) {
      throw new ArchiveError(400, 'PLAN_INVALID', '计划格式无效，无法归档');
    }

    const milestoneMap = new Map(beforeData.milestones.map((m) => [m.id, m]));
    const missingMilestones = requestedIds.filter((id) => !milestoneMap.has(id));
    if (missingMilestones.length) {
      throw new ArchiveError(400, 'ARCHIVE_MILESTONE_NOT_FOUND', `找不到里程碑：${missingMilestones.join(', ')}`, {
        missingMilestones,
      });
    }

    const targetMsSet = new Set(requestedIds);
    const archivedMilestones = beforeData.milestones.filter((m) => targetMsSet.has(m.id));
    const remainingMilestones = beforeData.milestones.filter((m) => !targetMsSet.has(m.id));
    const archivedTasks = beforeData.tasks.filter((t) => targetMsSet.has(t.milestone));
    const remainingTasks = beforeData.tasks.filter((t) => !targetMsSet.has(t.milestone));

    if (remainingMilestones.length === 0 || remainingTasks.length === 0) {
      throw new ArchiveError(
        400,
        'ARCHIVE_WOULD_EMPTY_PLAN',
        '归档后活跃计划中至少需保留 1 个里程碑和 1 个任务，请保留当前或最新里程碑',
      );
    }

    const unfinishedTaskIds = archivedTasks.filter((t) => t.status !== 'done').map((t) => t.id);
    if (unfinishedTaskIds.length) {
      throw new ArchiveError(
        409,
        'ARCHIVE_UNFINISHED_TASKS',
        `所选里程碑仍包含未完成任务：${unfinishedTaskIds.join(', ')}`,
        { taskIds: unfinishedTaskIds },
      );
    }

    const archivedTaskSet = new Set(archivedTasks.map((t) => t.id));
    const remainingTaskSet = new Set(remainingTasks.map((t) => t.id));

    // 反向依赖检查：归档任务不能依赖仍留在活跃计划里的任务
    const reverseDeps = [];
    for (const t of archivedTasks) {
      const refs = (t.deps || []).filter((d) => remainingTaskSet.has(d));
      if (refs.length) reverseDeps.push({ taskId: t.id, deps: refs });
    }
    if (reverseDeps.length) {
      throw new ArchiveError(
        409,
        'ARCHIVE_REVERSE_DEP',
        `待归档任务存在指向活跃任务的前置依赖：${reverseDeps.map((r) => `${r.taskId}->[${r.deps.join(',')}]`).join('；')}`,
        { reverseDeps },
      );
    }

    // 下游依赖检查：未完成保留任务禁止依赖归档任务；已完成保留任务可裁剪边
    const activeDownstreamDeps = [];
    const prunedDeps = [];
    const nextTasks = remainingTasks.map((t) => {
      const removed = (t.deps || []).filter((d) => archivedTaskSet.has(d));
      if (!removed.length) return { ...t, deps: [...(t.deps || [])] };
      if (t.status !== 'done') {
        activeDownstreamDeps.push({ taskId: t.id, removedDeps: removed });
        return { ...t, deps: [...(t.deps || [])] };
      }
      prunedDeps.push({ taskId: t.id, removedDeps: removed });
      return { ...t, deps: (t.deps || []).filter((d) => !archivedTaskSet.has(d)) };
    });

    if (activeDownstreamDeps.length) {
      throw new ArchiveError(
        409,
        'ARCHIVE_ACTIVE_DEP',
        `仍有未完成任务依赖待归档任务：${activeDownstreamDeps.map((d) => `${d.taskId} 依赖 ${d.removedDeps.join(', ')}`).join('；')}`,
        { activeDownstreamDeps },
      );
    }

    if (prunedDeps.length && !pruneCompletedCrossDeps) {
      throw new ArchiveError(
        409,
        'ARCHIVE_CROSS_DEPS',
        `存在已完成任务跨越归档边界的依赖，开启自动裁剪后方可执行`,
        { prunedDeps },
      );
    }

    const claimsConfig = readClaims(canonicalPath);
    const activeClaimTaskIds = [];
    const reconciledClaims = [];
    for (const t of archivedTasks) {
      const claim = claimsConfig.claims?.[t.id];
      if (!claim) continue;
      const st = claimState(claim, t, now);
      if (st === 'active' || st === 'stale') activeClaimTaskIds.push(t.id);
      else reconciledClaims.push(claim);
    }
    if (activeClaimTaskIds.length) {
      throw new ArchiveError(
        409,
        'ARCHIVE_ACTIVE_CLAIMS',
        `待归档任务仍持有认领锁：${activeClaimTaskIds.join(', ')}`,
        { taskIds: activeClaimTaskIds },
      );
    }

    const decisionsConfig = readDecisions(canonicalPath);
    const pendingDecisionTaskIds = decisionsConfig.decisions
      .filter((d) => d?.status === 'pending' && d.taskId && archivedTaskSet.has(d.taskId))
      .map((d) => d.taskId);
    if (pendingDecisionTaskIds.length) {
      throw new ArchiveError(
        409,
        'ARCHIVE_PENDING_DECISIONS',
        `待归档任务存在尚未裁决的 HITL 决策：${pendingDecisionTaskIds.join(', ')}`,
        { taskIds: pendingDecisionTaskIds },
      );
    }

    const capacityConfig = readCapacityConfig({ planPath: canonicalPath });
    const capacitySnapshot = { totalStoryPoints: 0, totalEstimateHours: 0, totalActualHours: 0 };
    const prunedCapacityTasks = { ...capacityConfig.tasks };
    let capacityChanged = false;
    for (const taskId of archivedTaskSet) {
      const row = capacityConfig.tasks?.[taskId];
      if (!row) continue;
      capacitySnapshot.totalStoryPoints += Number(row.storyPoints) || 0;
      capacitySnapshot.totalEstimateHours += Number(row.estimateHours) || 0;
      capacitySnapshot.totalActualHours += Number(row.actualHours) || 0;
      delete prunedCapacityTasks[taskId];
      capacityChanged = true;
    }

    const eol = raw.includes('\r\n') ? '\r\n' : '\n';
    const { head, body } = splitFrontMatterAndBody(raw);
    const bodyResult = moveBodySections
      ? extractArchivedBody(body, requestedIds, archivedTaskSet, remainingMilestones.map((m) => m.id), remainingTaskSet)
      : { prunedBody: body, movedSections: [], movedChangelogs: [], movedSectionCount: 0, movedChangelogCount: 0 };

    const nextData = {
      project: beforeData.project,
      milestones: remainingMilestones,
      tasks: nextTasks,
    };
    const nextErrors = validate(nextData);
    if (nextErrors.length) {
      throw new ArchiveError(400, 'PLAN_INVALID_AFTER_ARCHIVE', nextErrors.join('; '), { errors: nextErrors });
    }

    const archiveDir = archiveDirForPlan(canonicalPath);
    const orderedIds = archivedMilestones.map((m) => m.id);
    const { archiveId, archiveFileName, archivePath } = resolveArchiveTarget(
      archiveDir,
      options.archiveName,
      orderedIds,
      now,
    );
    const archivedAt = localTimestamp(now);
    const sourcePlan = options.sourcePlanLabel || basename(dirname(canonicalPath)) + '/' + basename(canonicalPath);
    const archiveMarkdown = buildArchiveMarkdown({
      archiveId,
      archivedAt,
      sourcePlan,
      project: beforeData.project,
      milestones: archivedMilestones,
      tasks: archivedTasks,
      prunedDeps,
      capacitySnapshot,
      movedSections: bodyResult.movedSections,
      movedChangelogs: bodyResult.movedChangelogs,
      eol,
    });

    if (!parseArchiveContent(archiveMarkdown, archiveFileName, Buffer.byteLength(archiveMarkdown, 'utf8'))) {
      throw new ArchiveError(500, 'ARCHIVE_SERIALIZE_FAILED', '归档文件往返校验失败');
    }

    const changelogNote = `归档里程碑 ${orderedIds.join(', ')}（共 ${archivedTasks.length} 项任务）至 ${archiveFileName}`;
    const rawForSerialize = `${head}${bodyResult.prunedBody}`;
    const nextPlanMarkdown = serializePlanMarkdown(nextData, rawForSerialize, changelogNote, {
      allowStripComments: true,
    });

    const beforeBytes = Buffer.byteLength(raw, 'utf8');
    const afterBytes = Buffer.byteLength(nextPlanMarkdown, 'utf8');
    const stats = {
      beforeBytes,
      afterBytes,
      savedBytes: Math.max(0, beforeBytes - afterBytes),
      beforeLines: raw.split(/\r?\n/).length,
      afterLines: nextPlanMarkdown.split(/\r?\n/).length,
      archivedMilestoneCount: archivedMilestones.length,
      archivedTaskCount: archivedTasks.length,
      remainingMilestoneCount: remainingMilestones.length,
      remainingTaskCount: remainingTasks.length,
    };

    const summaryPayload = {
      ok: true,
      dryRun,
      archiveId,
      archiveFileName,
      archiveDir,
      archivePath,
      milestoneIds: orderedIds,
      archivedTaskIds: archivedTasks.map((t) => t.id),
      prunedDeps,
      movedSectionCount: bodyResult.movedSectionCount,
      movedChangelogCount: bodyResult.movedChangelogCount,
      capacitySnapshot: {
        totalStoryPoints: roundNum(capacitySnapshot.totalStoryPoints),
        totalEstimateHours: roundNum(capacitySnapshot.totalEstimateHours),
        totalActualHours: roundNum(capacitySnapshot.totalActualHours),
      },
      stats,
      revision,
    };

    if (dryRun) return summaryPayload;

    mkdirSync(archiveDir, { recursive: true });
    writeFileSync(archivePath, archiveMarkdown, { encoding: 'utf8', flag: 'wx', mode: 0o644 });

    let replaced = false;
    try {
      replaced = atomicReplaceFile(canonicalPath, nextPlanMarkdown, revision);
      if (!replaced) {
        throw new ArchiveError(409, 'CONFLICT', '归档写入瞬间计划已变化，已回滚归档文件，请重试');
      }
    } catch (err) {
      try { unlinkSync(archivePath); } catch { /* 尽力清理回滚 */ }
      throw err;
    }

    if (reconciledClaims.length) {
      for (const claim of reconciledClaims) {
        removeClaim(claimsConfig, claim, now, 'archive_reconcile_done');
      }
      recordClaimEvent(claimsConfig, 'activityLog', now, 'archive_cleanup', {
        archiveId,
        milestoneIds: orderedIds,
        cleanedClaims: reconciledClaims.length,
      });
      writeClaims(canonicalPath, claimsConfig);
    }

    if (capacityChanged) {
      writeCapacityConfig({ planPath: canonicalPath }, { ...capacityConfig, tasks: prunedCapacityTasks });
    }

    return {
      ...summaryPayload,
      revision: revisionOf(nextPlanMarkdown),
      data: nextData,
    };
  };

  if (dryRun) return execute(resolve(planPath));
  return withPlanLock(planPath, execute);
}
