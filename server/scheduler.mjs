// 多 Agent 认领调度器：确定性挑活 + 跨项目 best-effort 冲突预检 + 同项目单锁原子认领。
// MCP 与 REST 共用本模块。所有函数遵守 docs/M31_DESIGN.md §0.3 的三条锁硬规则。
import { existsSync, readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { parseFrontMatter, validate } from '../scripts/validate-plan.mjs';
import { compute, fromDay, toDay } from '../web/metrics.js';
import { evaluateClaims, inferActorKind } from '../web/claims.js';
import { ClaimError, readClaims } from './claims.mjs';
import { applyClaimInSnapshot, withClaimsSnapshot } from './claim-service.mjs';
import { readDecisions } from './decisions.mjs';
import { readTeamConfig } from './team.mjs';
import { PlanLockError } from './plan-lock.mjs';

export const SCHEDULER_LIMITS = Object.freeze({
  defaultLimit: 3,
  maxLimit: 10,
  maxSkipped: 20,
  maxActiveClaimSamples: 10,
  maxOverlapConflicts: 5,
  maxCrossProjects: 20,
  crossProjectBudgetMs: 300,
});

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const INPUT_KEYS = new Set([
  'projectId', 'actor', 'owner', 'milestone', 'includeEarly', 'includeStaleClaims',
  'confirmStaleTakeover', 'limit', 'claim', 'allowConflict', 'startImmediately',
  'actorKind', 'ttlMinutes', 'note', 'today',
]);
const EMPTY_TEAM = Object.freeze({ version: 1, members: [] });

const keyOf = (value) => String(value || '').trim().toLowerCase();

function validDate(value) {
  if (typeof value !== 'string' || !DATE_RE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function invalid(message, details = {}) {
  return new ClaimError(400, 'INVALID_INPUT', message, details);
}

// 与 team.mjs 的 keyOf 同口径：大小写不敏感 + trim；命中 team.json 的 ID/别名时返回规范 ID。
// team.json 损坏时由调用方降级为 EMPTY_TEAM，本函数不抛错。
export function resolveCanonicalActor(rawActor, teamConfig) {
  const trimmed = String(rawActor ?? '').trim();
  const key = keyOf(trimmed);
  for (const member of teamConfig?.members || []) {
    if (keyOf(member.id) === key || (member.aliases || []).some((alias) => keyOf(alias) === key)) return member.id;
  }
  return trimmed;
}

const canonicalKey = (rawActor, teamConfig) => keyOf(resolveCanonicalActor(rawActor, teamConfig));

function memberFor(rawActor, teamConfig) {
  const key = canonicalKey(rawActor, teamConfig);
  return (teamConfig?.members || []).find((member) => canonicalKey(member.id, teamConfig) === key) || null;
}

// 锁外只读：严禁对非目标项目调用 getClaimsSnapshot / withClaimsSnapshot / withPlanLock。
// 每个项目独立 try/catch，单个项目损坏仅跳过并记 PROJECT_UNREADABLE。
function readPlanForPrecheck(project) {
  if (!project?.planPath || !existsSync(project.planPath)) return null;
  const raw = readFileSync(project.planPath, 'utf8');
  const data = parseFrontMatter(raw);
  if (!data || validate(data).length) return null;
  return { data };
}

export function readCrossProjectSnapshot({ workspaces, excludeProjectId, teamConfig, now = Date.now() }) {
  const warnings = [];
  const projects = [];
  let registry;
  try { registry = workspaces.read(); }
  catch {
    return { projects, warnings, enforcement: 'best-effort-partial', now };
  }
  const others = (registry.projects || []).filter(({ id }) => id !== excludeProjectId);
  const scoped = others.slice(0, SCHEDULER_LIMITS.maxCrossProjects);
  const deadline = performance.now() + SCHEDULER_LIMITS.crossProjectBudgetMs;
  let partial = others.length > scoped.length;
  for (const entry of scoped) {
    if (performance.now() > deadline) { partial = true; break; }
    try {
      const project = workspaces.get(entry.id, registry);
      const snap = readPlanForPrecheck(project);
      if (!snap) throw new Error('项目计划不可读或无效');
      const claimsConfig = readClaims(project.planPath);
      const { claims } = evaluateClaims(claimsConfig, snap.data, now);
      projects.push({ projectId: project.id, name: project.name, tasks: snap.data.tasks, claims });
    } catch {
      warnings.push({ projectId: entry.id, code: 'PROJECT_UNREADABLE' });
    }
  }
  return {
    projects,
    warnings,
    enforcement: partial ? 'best-effort-partial' : 'best-effort-cross-project',
    now,
  };
}

// 纯函数：入参只有预先读好的快照，不接收 workspaces，结构上杜绝锁内跨项目扫描。
// globalLimitReached 用截断前的完整 active 计数判定；activeClaims 才是样本。
export function precheckActorConflicts({
  actor, candidateTask, projectId, today, now, crossSnapshot, targetClaims, teamConfig, targetTasks = [],
}) {
  const canonicalId = resolveCanonicalActor(actor, teamConfig);
  const key = keyOf(canonicalId);
  const member = memberFor(actor, teamConfig);
  const kind = member?.kind || inferActorKind(actor);
  const dailyLimit = member?.dailyLimit ?? (kind === 'agent' ? 1 : 2);
  const resumeOwnedClaim = candidateTask?.resumeOwnedClaim === true;
  const candidateId = candidateTask?.task?.id || candidateTask?.id;
  const isCandidate = (pid, taskId) => pid === projectId && taskId === candidateId;

  const loadSet = [];
  const consider = (claim, pid) => {
    if (!claim || claim.state !== 'active') return;
    if (isCandidate(pid, claim.taskId)) return;
    if (keyOf(claim.actor) !== key && canonicalKey(claim.actor, teamConfig) !== key) return;
    loadSet.push({
      projectId: pid, taskId: claim.taskId, actor: claim.actor,
      leaseId: claim.leaseId, expiresAt: claim.expiresAt,
    });
  };
  for (const [taskId, claim] of Object.entries(targetClaims || {})) consider({ ...claim, taskId }, projectId);
  for (const project of crossSnapshot?.projects || []) {
    for (const [taskId, claim] of Object.entries(project.claims || {})) consider({ ...claim, taskId }, project.projectId);
  }
  const activeClaimCount = loadSet.length;
  const activeClaims = loadSet.slice(0, SCHEDULER_LIMITS.maxActiveClaimSamples);
  const globalLimitReached = activeClaimCount >= dailyLimit;

  // team.mjs 同口径的 scheduleTasks 叠加：先排除候选自身，再把候选加入，按日统计。
  const scheduleTasks = [];
  const collect = (tasks, claims, pid) => {
    for (const task of tasks || []) {
      if (task.status === 'done' || isCandidate(pid, task.id)) continue;
      const activeClaim = claims?.[task.id];
      const claimedByMe = activeClaim?.state === 'active' && canonicalKey(activeClaim.actor, teamConfig) === key;
      const ownedByMe = canonicalKey(task.owner, teamConfig) === key;
      if (!claimedByMe && !ownedByMe) continue;
      scheduleTasks.push({ projectId: pid, start: toDay(task.start), end: toDay(task.end) });
    }
  };
  collect(targetTasks, targetClaims, projectId);
  for (const project of crossSnapshot?.projects || []) collect(project.tasks, project.claims, project.projectId);

  const overlapConflicts = [];
  let crossProjectParallel = false;
  const task = candidateTask?.task || candidateTask;
  if (task?.start && task?.end) {
    const start = toDay(task.start), end = toDay(task.end);
    if (Number.isFinite(start) && Number.isFinite(end)) {
      for (let day = start; day <= end && day <= start + 3660; day++) {
        const active = scheduleTasks.filter((item) => item.start <= day && item.end >= day);
        const projectCount = new Set([...active.map((item) => item.projectId), projectId]).size;
        if (projectCount >= 2) crossProjectParallel = true;
        const count = active.length + 1;
        if (count > dailyLimit) {
          overlapConflicts.push({ date: fromDay(day), count, projectCount, overloaded: true, dailyLimit });
          if (overlapConflicts.length >= SCHEDULER_LIMITS.maxOverlapConflicts) break;
        }
      }
    }
  }
  const ownerKey = canonicalKey(task?.owner, teamConfig);
  const otherOwner = Boolean(ownerKey) && ownerKey !== 'unassigned' && ownerKey !== key;

  let severity = 'none';
  if (!resumeOwnedClaim) {
    if (globalLimitReached) severity = 'block';
    else if (overlapConflicts.length || crossProjectParallel || otherOwner) severity = 'warn';
  }

  const note = '跨项目并行检查为 best-effort 软限制，不承诺在瞬时竞态下杜绝突破上限。';
  const message = severity === 'block'
    ? `执行人 ${canonicalId} 已达每日并行上限 ${dailyLimit}，请先续做或释放已有任务。${note}`
    : severity === 'warn'
      ? `存在排期重叠、跨项目同日并行或归属他人的软提示，可继续但建议确认。${note}`
      : `未发现冲突。${note}`;

  return {
    actor,
    canonicalId,
    kind,
    dailyLimit,
    resumeOwnedClaim,
    globalLimitReached,
    activeClaimCount,
    activeClaims,
    severity,
    overlapConflicts,
    crossProjectParallel,
    otherOwner,
    enforcement: crossSnapshot?.enforcement || 'best-effort-cross-project',
    warnings: crossSnapshot?.warnings || [],
    message,
  };
}

function naturalIdRank(id) {
  const match = /^T-(\d+)$/.exec(String(id || ''));
  return match ? Number(match[1]) : Number.MAX_SAFE_INTEGER;
}

// 硬过滤 + §3.4(2) 确定性七级排序；对悬空 deps 容错（视为未满足依赖，不抛错）。
export function rankNextTasks({
  plan, claims, decisions, metrics, today, actor, owner, milestone,
  includeEarly = true, includeStaleClaims = false, teamConfig = EMPTY_TEAM,
}) {
  const key = canonicalKey(actor, teamConfig);
  const completed = new Set((plan?.tasks || []).filter((task) => task.status === 'done').map((task) => task.id));
  const milestoneDue = new Map((plan?.milestones || []).map((ms) => [ms.id, ms.due || '9999-12-31']));
  const ownerFilter = typeof owner === 'string' ? owner.trim() : '';
  const milestoneFilter = typeof milestone === 'string' ? milestone.trim() : '';
  const blocking = new Map();
  for (const decision of decisions?.decisions || []) {
    if (decision?.status !== 'pending' || decision.blocking === false || !decision.taskId) continue;
    const ids = blocking.get(decision.taskId) || [];
    ids.push(decision.id);
    blocking.set(decision.taskId, ids);
  }
  const candidates = [];
  const skipped = [];
  const skip = (task, reasonCode, extra = {}) => {
    if (skipped.length < SCHEDULER_LIMITS.maxSkipped) skipped.push({ id: task.id, reasonCode, ...extra });
  };

  for (const task of plan?.tasks || []) {
    if (task.status === 'done') continue;
    if (ownerFilter && task.owner !== ownerFilter) continue;
    if (milestoneFilter && task.milestone !== milestoneFilter) continue;

    const decisionIds = blocking.get(task.id);
    if (decisionIds?.length) { skip(task, 'BLOCKED_BY_HITL', { decisionIds }); continue; }

    const claim = claims?.[task.id] || null;
    const claimKey = claim ? canonicalKey(claim.actor, teamConfig) : '';
    const isMine = Boolean(claim && (claim.state === 'active' || claim.state === 'stale') && claimKey === key);
    if (isMine && task.status !== 'blocked') {
      candidates.push({
        task, claim,
        resumeOwnedClaim: true,
        staleTakeover: false,
        availability: task.start <= today ? 'now' : 'early',
        reasonCodes: ['RESUME_OWNED_CLAIM'],
        reasons: ['续做自己已认领的任务'],
      });
      continue;
    }
    if (claim?.state === 'active') {
      skip(task, 'ACTIVE_CLAIM', { claimedBy: claim.actor, expiresAt: claim.expiresAt });
      continue;
    }
    if (claim?.state === 'stale' && includeStaleClaims !== true) {
      skip(task, 'STALE_CLAIM_EXCLUDED', { claimedBy: claim.actor, expiresAt: claim.expiresAt });
      continue;
    }

    const unmetDeps = (task.deps || []).filter((id) => !completed.has(id));
    if (unmetDeps.length) { skip(task, 'UNMET_DEPS', { unmetDeps }); continue; }
    if (task.status === 'blocked') { skip(task, 'TASK_BLOCKED'); continue; }
    const staleTakeover = Boolean(claim && claim.state === 'stale');
    if (task.status === 'doing' && !staleTakeover) { skip(task, 'ALREADY_IN_PROGRESS'); continue; }
    if (task.start > today && includeEarly === false) { skip(task, 'EARLY_START_EXCLUDED'); continue; }

    candidates.push({
      task, claim,
      resumeOwnedClaim: false,
      staleTakeover,
      availability: task.start <= today ? 'now' : 'early',
      reasonCodes: staleTakeover ? ['STALE_TAKEOVER'] : [],
      reasons: staleTakeover ? ['接管他人超时租约'] : [],
    });
  }

  const downstream = new Map();
  for (const task of plan?.tasks || []) {
    if (task.status === 'done') continue;
    for (const dep of task.deps || []) downstream.set(dep, (downstream.get(dep) || 0) + 1);
  }

  const scored = candidates.map((candidate) => {
    const task = candidate.task;
    const info = metrics?.info?.[task.id] || {};
    const ownerKey = canonicalKey(task.owner, teamConfig);
    const ownerRank = ownerKey === key ? 0 : ownerKey === 'unassigned' ? 1 : 2;
    const level1 = candidate.resumeOwnedClaim ? 0 : candidate.staleTakeover ? 2 : candidate.availability === 'now' ? 0 : 1;
    const level3 = info.overdue ? 0 : info.critical ? 1 : 2;
    return {
      candidate,
      ownerRank,
      level1,
      level3,
      level4: [task.end || '9999-12-31', milestoneDue.get(task.milestone) || '9999-12-31', task.start || ''],
      downstream: downstream.get(task.id) || 0,
      naturalId: naturalIdRank(task.id),
    };
  });

  scored.sort((a, b) =>
    (Number(!a.candidate.resumeOwnedClaim) - Number(!b.candidate.resumeOwnedClaim))
    || (a.level1 - b.level1)
    || (a.ownerRank - b.ownerRank)
    || (a.level3 - b.level3)
    || a.level4[0].localeCompare(b.level4[0])
    || a.level4[1].localeCompare(b.level4[1])
    || a.level4[2].localeCompare(b.level4[2])
    || (b.downstream - a.downstream)
    || (a.naturalId - b.naturalId));

  const ranked = scored.map(({ candidate, ownerRank }) => {
    const reasonCodes = [...candidate.reasonCodes];
    const reasons = [...candidate.reasons];
    if (ownerRank === 2) { reasonCodes.push('OTHER_OWNER'); reasons.push('归属其他成员'); }
    return { ...candidate, reasonCodes, reasons };
  });
  return { candidates: ranked, skipped };
}

function serializeCandidate(candidate) {
  const claim = candidate.claim;
  return {
    task: candidate.task,
    claim: claim ? {
      taskId: claim.taskId, actor: claim.actor, actorKind: claim.actorKind,
      state: claim.state, expiresAt: claim.expiresAt, leaseId: claim.leaseId,
    } : null,
    resumeOwnedClaim: candidate.resumeOwnedClaim,
    staleTakeover: candidate.staleTakeover,
    availability: candidate.availability,
    reasonCodes: candidate.reasonCodes,
    reasons: candidate.reasons,
  };
}

function validateInput(input, defaultToday) {
  const source = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const unknownFields = Object.keys(source).filter((key) => !INPUT_KEYS.has(key));
  if (unknownFields.length) throw invalid('未知输入字段', { unknownFields });
  if (typeof source.actor !== 'string' || !source.actor.trim()) throw invalid('actor 不能为空');
  const limit = source.limit === undefined ? SCHEDULER_LIMITS.defaultLimit : source.limit;
  if (!Number.isInteger(limit) || limit < 1 || limit > SCHEDULER_LIMITS.maxLimit) throw invalid('limit 必须为 1 至 10 的整数');
  if (source.ttlMinutes !== undefined
    && (!Number.isInteger(source.ttlMinutes) || source.ttlMinutes < 5 || source.ttlMinutes > 1440)) {
    throw invalid('ttlMinutes 必须为 5 至 1440 的整数');
  }
  for (const key of ['includeEarly', 'includeStaleClaims', 'confirmStaleTakeover', 'claim', 'allowConflict', 'startImmediately']) {
    if (source[key] !== undefined && typeof source[key] !== 'boolean') throw invalid(`${key} 必须为布尔值`);
  }
  for (const key of ['projectId', 'owner', 'milestone', 'note']) {
    if (source[key] !== undefined && typeof source[key] !== 'string') throw invalid(`${key} 必须为字符串`);
  }
  if (source.actorKind !== undefined && !['human', 'agent'].includes(source.actorKind)) {
    throw invalid('actorKind 须为 human 或 agent');
  }
  const today = source.today === undefined ? defaultToday : source.today;
  if (!validDate(today)) throw invalid('today 必须是有效的 YYYY-MM-DD 日期');
  return {
    actor: source.actor,
    owner: source.owner,
    milestone: source.milestone,
    includeEarly: source.includeEarly === undefined ? true : source.includeEarly,
    includeStaleClaims: source.includeStaleClaims === true,
    confirmStaleTakeover: source.confirmStaleTakeover === true,
    limit,
    claim: source.claim === true,
    allowConflict: source.allowConflict === true,
    startImmediately: source.startImmediately === true,
    actorKind: source.actorKind,
    ttlMinutes: source.ttlMinutes,
    note: source.note,
    today,
  };
}

// MCP 与 REST 共用的入口。锁外完成跨项目无锁预检；目标项目在单次 withClaimsSnapshot 内
// 完成“排序 → 预检 → 选择 → 写入”，临界区内只做有界纯内存计算与目标项目自身文件写入。
export function selectNextTask(project, workspaces, input, { today: defaultToday, configRoot } = {}) {
  const opts = validateInput(input, defaultToday);
  let teamConfig;
  const configWarnings = [];
  try {
    teamConfig = readTeamConfig(configRoot);
  } catch (error) {
    // readTeamConfig 对校验失败抛 TeamConfigError，对 JSON 损坏抛 SyntaxError；
    // 两者都必须降级为空配置，绝不阻断调度。
    teamConfig = EMPTY_TEAM;
    configWarnings.push({ code: 'TEAM_CONFIG_INVALID', message: error.message });
  }
  const now = Date.now();
  const crossSnapshot = readCrossProjectSnapshot({ workspaces, excludeProjectId: project.id, teamConfig, now });
  const warnings = [...configWarnings, ...crossSnapshot.warnings];

  try {
    return withClaimsSnapshot(project, (snap) => {
      // readDecisions 只在侧车缺失时返回空队列，读取失败时保留类型化错误。
      const decisions = readDecisions(snap.planPath);
      const claims = evaluateClaims(snap.config, snap.data, snap.now).claims;
      const metrics = compute(snap.data, opts.today);
      const ranked = rankNextTasks({
        plan: snap.data, claims, decisions, metrics,
        today: opts.today, actor: opts.actor,
        owner: opts.owner, milestone: opts.milestone,
        includeEarly: opts.includeEarly, includeStaleClaims: opts.includeStaleClaims,
        teamConfig,
      });
      const candidates = ranked.candidates.slice(0, opts.limit).map(serializeCandidate);
      const base = {
        ok: true, projectId: project.id, today: opts.today,
        warnings, enforcement: crossSnapshot.enforcement, skipped: ranked.skipped,
      };
      if (!candidates.length) {
        return { ...base, claimed: false, selected: null, candidates: [], conflictPrecheck: null, message: '当前没有可调度的候选任务。' };
      }

      const first = ranked.candidates[0];
      const precheck = precheckActorConflicts({
        actor: opts.actor, candidateTask: first, projectId: project.id,
        today: opts.today, now: snap.now,
        crossSnapshot, targetClaims: claims, teamConfig,
        targetTasks: snap.data.tasks,
      });
      precheck.warnings = warnings;
      precheck.enforcement = crossSnapshot.enforcement;

      if (!opts.claim) {
        return {
          ...base,
          selected: candidates[0].task,
          candidates,
          conflictPrecheck: precheck,
          message: precheck.message,
        };
      }

      const blocksNewClaim = precheck.globalLimitReached && !first.resumeOwnedClaim;
      if (blocksNewClaim && !opts.allowConflict) {
        throw new ClaimError(409, 'SCHEDULER_CONFLICT', '该执行人已达每日并行上限，请先续做或释放已有任务；确认可覆盖时传 allowConflict=true。', {
          candidates, conflictPrecheck: precheck, activeClaims: precheck.activeClaims, retryable: false,
        });
      }
      const overrodeConflict = blocksNewClaim && opts.allowConflict;
      if (first.staleTakeover && opts.confirmStaleTakeover !== true) {
        throw new ClaimError(409, 'CLAIM_STALE_CONFIRM_REQUIRED', '选中的任务为他人超时租约，请显式确认接管。', {
          taskId: first.task.id, claim: serializeCandidate(first).claim, retryable: false,
        });
      }

      // L0 续做必须传已存储的原串 actor 与 expectedLeaseId；新认领写 actor.trim() 原串。
      const claimInput = {
        id: first.task.id,
        actor: first.resumeOwnedClaim ? first.claim.actor : opts.actor.trim(),
        ...(first.resumeOwnedClaim ? { expectedLeaseId: first.claim.leaseId } : {}),
        ...(first.staleTakeover ? { takeoverStale: true } : {}),
        ...(opts.startImmediately ? { startImmediately: true } : {}),
        ...(opts.actorKind !== undefined ? { actorKind: opts.actorKind } : {}),
        ...(opts.ttlMinutes !== undefined ? { ttlMinutes: opts.ttlMinutes } : {}),
        ...(opts.note !== undefined ? { note: opts.note } : {}),
      };
      const { canonicalId, dailyLimit, activeClaimCount } = precheck;
      const applied = applyClaimInSnapshot(snap, claimInput, opts.today, {
        conflictOverride: overrodeConflict ? { canonicalId, dailyLimit, activeClaimCount } : undefined,
      });
      return {
        ...base,
        claimed: true,
        selected: first.task,
        candidates,
        conflictPrecheck: overrodeConflict ? { ...precheck, overrodeConflict: true } : precheck,
        ...(overrodeConflict ? { overrodeConflict: true } : {}),
        claim: applied.claim,
        taskStarted: applied.taskStarted,
        ...(applied.claimed_but_not_started
          ? { claimed_but_not_started: true, warningCode: applied.warningCode, message: applied.message }
          : { message: precheck.message }),
      };
    });
  } catch (error) {
    if (error instanceof PlanLockError && error.code === 'LOCK_BUSY') {
      error.details = { ...(error.details || {}), retryable: true };
    }
    throw error;
  }
}
