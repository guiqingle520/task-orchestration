import { randomUUID } from 'node:crypto';
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { parseFrontMatter } from '../scripts/validate-plan.mjs';
import { atomicReplaceFile, PlanLockError, withPlanLock } from './plan-lock.mjs';

const TASK_ID_RE = /^T-\d+$/;
const DECISION_ID_RE = /^DEC-\d+$/;
const VALID_KINDS = new Set(['choice', 'approval', 'input']);
const VALID_RISKS = new Set(['normal', 'high']);
const VALID_RESOLUTIONS = new Set(['approved', 'rejected', 'answered']);
const LOG_LIMIT = 100;

export class DecisionError extends PlanLockError {
  constructor(status, code, message, details = {}, options) {
    super(status, code, message, options);
    this.details = details;
  }
}

function inputError(message, details = {}) {
  return new DecisionError(400, 'INVALID_DECISION_INPUT', message, details);
}

function text(value, label, limit, minimum = 0, singleLine = false) {
  if (typeof value !== 'string') throw inputError(`${label} 必须是字符串`);
  const trimmed = value.trim();
  if (trimmed.length < minimum || trimmed.length > limit || (singleLine && /[\r\n]/.test(value))) {
    throw inputError(`${label} 格式无效`);
  }
  return trimmed;
}

export function decisionsPath(planPath) {
  const name = basename(planPath);
  return join(dirname(planPath), name.toLowerCase() === 'plan.md' ? 'decisions.json' : `${name}.decisions.json`);
}

function emptyConfig() {
  return { version: 1, nextSeq: 1, decisions: [], auditLog: [] };
}

export function readDecisions(planPath) {
  const file = decisionsPath(planPath);
  try {
    let info;
    try {
      info = lstatSync(file);
    } catch (error) {
      if (error.code === 'ENOENT') return emptyConfig();
      throw error;
    }
    if (!info.isFile()) throw new Error('Expected a regular decisions file');
    const config = JSON.parse(readFileSync(file, 'utf8'));
    if (
      config?.version !== 1
      || !Number.isInteger(config.nextSeq)
      || config.nextSeq < 1
      || !Array.isArray(config.decisions)
      || !Array.isArray(config.auditLog)
      || config.decisions.some((d) => !d || typeof d.id !== 'string' || !DECISION_ID_RE.test(d.id) || typeof d.question !== 'string')
    ) {
      throw new Error('Invalid decisions format');
    }
    return config;
  } catch (error) {
    if (error instanceof DecisionError) throw error;
    throw new DecisionError(500, 'DECISIONS_UNREADABLE', '无法读取人类决策队列文件，请检查文件格式和权限', {}, { cause: error });
  }
}

// All callers must hold the corresponding plan lock while mutating the sidecar.
export function writeDecisions(planPath, config) {
  atomicReplaceFile(decisionsPath(planPath), JSON.stringify(config, null, 2) + '\n', null, { mode: 0o600 });
}

export function nextActionFor(decision) {
  if (!decision || (decision.status === 'pending' && decision.blocking !== false)) return 'WAIT_FOR_HUMAN';
  if (decision.status === 'rejected') return 'STOP_AND_REVISE';
  return 'RESUME_TASK';
}

export function summarizeDecisions(decisions = []) {
  let pending = 0;
  let resolved = 0;
  for (const item of decisions) {
    if (item?.status === 'pending') pending++;
    else resolved++;
  }
  return { pending, resolved, total: pending + resolved };
}

function normalizeOptions(raw) {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) throw inputError('options 必须是数组');
  if (raw.length > 12) throw inputError('options 最多支持 12 个候选项');
  const seen = new Set();
  return raw.map((opt, idx) => {
    if (!opt || typeof opt !== 'object') throw inputError(`第 ${idx + 1} 个选项格式无效`);
    const id = text(opt.id, '选项 ID', 80, 1, true);
    if (seen.has(id)) throw inputError(`选项 ID 重复：${id}`);
    seen.add(id);
    const label = text(opt.label, '选项标题', 200, 1, true);
    const desc = opt.desc === undefined || opt.desc === null ? '' : text(opt.desc, '选项说明', 500);
    return desc ? { id, label, desc } : { id, label };
  });
}

function normalizeFilesTouched(raw) {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) throw inputError('filesTouched 必须是字符串数组');
  if (raw.length > 50) throw inputError('filesTouched 最多包含 50 个路径');
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    const file = text(item, '关联文件', 300, 1, true);
    if (!seen.has(file)) {
      seen.add(file);
      out.push(file);
    }
  }
  return out;
}

function appendAudit(config, now, type, details) {
  config.auditLog = [
    ...config.auditLog,
    { id: randomUUID(), at: new Date(now).toISOString(), type, ...details },
  ].slice(-LOG_LIMIT);
}

function sortDecisions(list) {
  return [...list].sort((a, b) => {
    const ap = a.status === 'pending' ? 0 : 1;
    const bp = b.status === 'pending' ? 0 : 1;
    if (ap !== bp) return ap - bp;
    const ar = a.risk === 'high' ? 0 : 1;
    const br = b.risk === 'high' ? 0 : 1;
    if (ap === 0 && ar !== br) return ar - br;
    return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
  });
}

export function listDecisionsSnapshot(project, { status = 'all', taskId = '' } = {}) {
  const filterStatus = typeof status === 'string' && status.trim() ? status.trim() : 'all';
  if (!['all', 'pending', 'resolved'].includes(filterStatus)) {
    throw inputError('status 须为 all、pending 或 resolved');
  }
  const filterTaskId = typeof taskId === 'string' ? taskId.trim() : '';
  if (filterTaskId && !TASK_ID_RE.test(filterTaskId)) {
    throw inputError('taskId 格式无效，须为 T-数字');
  }
  const config = readDecisions(project.planPath);
  const summary = summarizeDecisions(config.decisions);
  const filtered = config.decisions.filter((item) => {
    if (filterStatus === 'pending' && item.status !== 'pending') return false;
    if (filterStatus === 'resolved' && item.status === 'pending') return false;
    if (filterTaskId && item.taskId !== filterTaskId) return false;
    return true;
  });
  return {
    projectId: project.id,
    decisions: sortDecisions(filtered),
    summary,
  };
}

export function requestDecision(project, input = {}, now = Date.now()) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw inputError('决策请求内容必须是 JSON 对象');
  }
  const actor = text(input.actor, '发起人标识 (actor)', 120, 1, true);
  const question = text(input.question, '决策问题 (question)', 500, 1);
  const context = input.context === undefined || input.context === null ? '' : text(input.context, '上下文 (context)', 4000);
  const options = normalizeOptions(input.options);
  const filesTouched = normalizeFilesTouched(input.filesTouched);
  const kind = input.kind === undefined ? (options.length ? 'choice' : 'approval') : input.kind;
  if (!VALID_KINDS.has(kind)) throw inputError('kind 须为 choice、approval 或 input');
  if (kind === 'choice' && options.length === 0) throw inputError('choice 类型决策至少需要提供 1 个选项');
  const risk = input.risk === undefined ? 'normal' : input.risk;
  if (!VALID_RISKS.has(risk)) throw inputError('risk 须为 normal 或 high');
  if (input.blocking !== undefined && typeof input.blocking !== 'boolean') {
    throw inputError('blocking 必须是布尔值');
  }
  const blocking = input.blocking !== false;

  let taskId = null;
  if (input.taskId !== undefined && input.taskId !== null && String(input.taskId).trim() !== '') {
    taskId = text(String(input.taskId), '任务编号 (taskId)', 40, 1, true);
    if (!TASK_ID_RE.test(taskId)) throw inputError('taskId 格式无效，须为 T-数字');
  }

  return withPlanLock(project.planPath, (planPath) => {
    if (taskId && existsSync(planPath)) {
      const plan = parseFrontMatter(readFileSync(planPath, 'utf8'));
      if (plan && Array.isArray(plan.tasks) && !plan.tasks.some((item) => item.id === taskId)) {
        throw new DecisionError(404, 'TASK_NOT_FOUND', `找不到任务 ${taskId}`);
      }
    }
    const config = readDecisions(planPath);
    const iso = new Date(now).toISOString();
    const decision = {
      id: `DEC-${config.nextSeq++}`,
      taskId,
      actor,
      kind,
      risk,
      question,
      context,
      options,
      filesTouched,
      blocking,
      status: 'pending',
      selectedOption: null,
      humanNote: '',
      resolvedBy: null,
      createdAt: iso,
      resolvedAt: null,
    };
    config.decisions.push(decision);
    appendAudit(config, now, 'requested', { decisionId: decision.id, taskId, actor, risk });
    writeDecisions(planPath, config);
    return {
      ok: true,
      projectId: project.id,
      decision,
      nextAction: nextActionFor(decision),
      summary: summarizeDecisions(config.decisions),
    };
  });
}

export function resolveDecision(project, input = {}, now = Date.now()) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw inputError('裁决请求内容必须是 JSON 对象');
  }
  const id = text(input.id, '决策编号 (id)', 40, 1, true);
  if (!DECISION_ID_RE.test(id)) throw inputError('决策编号格式无效，须为 DEC-数字');
  const resolution = input.resolution;
  if (!VALID_RESOLUTIONS.has(resolution)) throw inputError('resolution 须为 approved、rejected 或 answered');
  const humanNote = input.humanNote === undefined || input.humanNote === null ? '' : text(input.humanNote, '补充指令 (humanNote)', 4000);
  const resolvedBy = input.resolvedBy === undefined || input.resolvedBy === null || String(input.resolvedBy).trim() === ''
    ? 'human'
    : text(String(input.resolvedBy), '裁决人 (resolvedBy)', 120, 1, true);
  const selectedRaw = input.selectedOption === undefined || input.selectedOption === null || String(input.selectedOption).trim() === ''
    ? null
    : text(String(input.selectedOption), '选定方案 (selectedOption)', 80, 1, true);

  return withPlanLock(project.planPath, (planPath) => {
    const config = readDecisions(planPath);
    const decision = config.decisions.find((item) => item.id === id);
    if (!decision) throw new DecisionError(404, 'DECISION_NOT_FOUND', `找不到决策项 ${id}`);
    if (decision.status !== 'pending') {
      throw new DecisionError(409, 'DECISION_ALREADY_RESOLVED', `决策项 ${id} 已完成裁决 (${decision.status})`, { decision });
    }
    if (selectedRaw !== null) {
      if (!decision.options.length) throw inputError(`决策项 ${id} 没有可选项，不能传 selectedOption`);
      if (!decision.options.some((opt) => opt.id === selectedRaw)) {
        throw inputError(`selectedOption "${selectedRaw}" 不在候选项列表中`);
      }
    }
    if ((resolution === 'approved' || resolution === 'answered') && decision.kind === 'choice' && decision.options.length > 0 && selectedRaw === null) {
      throw inputError('选择型决策确认裁决时必须选定一个方案 (selectedOption)');
    }
    if (decision.kind === 'input' && resolution !== 'rejected' && (resolution !== 'answered' || !humanNote)) {
      throw inputError('输入型决策须以 answered 提交文字答复并填写 humanNote');
    }

    const iso = new Date(now).toISOString();
    decision.status = resolution;
    decision.selectedOption = selectedRaw;
    decision.humanNote = humanNote;
    decision.resolvedBy = resolvedBy;
    decision.resolvedAt = iso;

    appendAudit(config, now, 'resolved', {
      decisionId: decision.id,
      taskId: decision.taskId,
      resolution,
      selectedOption: selectedRaw,
      resolvedBy,
    });
    writeDecisions(planPath, config);
    return {
      ok: true,
      projectId: project.id,
      decision,
      nextAction: nextActionFor(decision),
      summary: summarizeDecisions(config.decisions),
    };
  });
}

export function getDecisionSnapshot(project, { decisionId = '', taskId = '' } = {}) {
  const decId = typeof decisionId === 'string' ? decisionId.trim() : '';
  const tId = typeof taskId === 'string' ? taskId.trim() : '';
  if (!decId && !tId) throw inputError('必须提供 decisionId 或 taskId');
  if (decId && !DECISION_ID_RE.test(decId)) throw inputError('decisionId 格式无效，须为 DEC-数字');
  if (tId && !TASK_ID_RE.test(tId)) throw inputError('taskId 格式无效，须为 T-数字');

  const config = readDecisions(project.planPath);
  let decision = null;
  if (decId) {
    decision = config.decisions.find((item) => item.id === decId) || null;
  } else {
    const matches = config.decisions.filter((item) => item.taskId === tId);
    if (matches.length) {
      const pendingMatches = matches.filter((item) => item.status === 'pending');
      const blockingMatches = pendingMatches.filter((item) => item.blocking !== false);
      const pool = blockingMatches.length ? blockingMatches : pendingMatches.length ? pendingMatches : matches;
      decision = [...pool].sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))[0];
    }
  }
  if (!decision) {
    throw new DecisionError(404, 'DECISION_NOT_FOUND', decId ? `找不到决策项 ${decId}` : `找不到任务 ${tId} 的决策请求`);
  }
  return {
    ok: true,
    projectId: project.id,
    decision,
    status: decision.status,
    selectedOption: decision.selectedOption,
    humanNote: decision.humanNote,
    resolvedBy: decision.resolvedBy,
    resolvedAt: decision.resolvedAt,
    nextAction: nextActionFor(decision),
  };
}
