import { createWorkingDayCalendar } from './analysis.js';
import { findNewDependencyConflicts, fromDay, toDay } from './metrics.js';

const HISTORY_LIMIT = 50;
const indexById = (rows) => new Map(rows.map((row) => [row.id, row]));
const isDate = (date) => typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)
  && Number.isFinite(toDay(date)) && fromDay(toDay(date)) === date;

function equal(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => Object.hasOwn(b, key) && equal(a[key], b[key]));
}

function freeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}

function mergeValue(base, theirs, ours, conflicts, kind, id, field) {
  if (equal(base, ours)) return theirs;
  if (equal(base, theirs) || equal(theirs, ours)) return ours;
  conflicts.push({ kind, id, field, base, theirs, ours });
  return ours;
}

function mergeRows(baseRows, theirRows, ourRows, conflicts, kind) {
  const base = indexById(baseRows), theirs = indexById(theirRows), ours = indexById(ourRows);
  const merged = new Map();
  for (const id of new Set([...base.keys(), ...theirs.keys(), ...ours.keys()])) {
    const b = base.get(id), t = theirs.get(id), o = ours.get(id);
    if (b && t && o) {
      const fields = new Set([...Object.keys(b), ...Object.keys(t), ...Object.keys(o)]);
      const entries = [...fields].map((field) => [field, mergeValue(b[field], t[field], o[field], conflicts, kind, id, field)]);
      merged.set(id, Object.fromEntries(entries.filter(([, value]) => value !== undefined)));
    } else {
      const row = mergeValue(b, t, o, conflicts, kind, id, '$row');
      // Keep the edited row visible when one side deleted it.
      if (row) merged.set(id, row);
      else if (b && t && !equal(b, t)) merged.set(id, t);
    }
  }

  const common = (ids) => [...ids].filter((id) => base.has(id) && theirs.has(id) && ours.has(id));
  const baseOrder = common(base.keys()), theirOrder = common(theirs.keys()), ourOrder = common(ours.keys());
  const order = mergeValue(baseOrder, theirOrder, ourOrder, conflicts, kind, null, '$order');
  const primary = order === ourOrder ? ours : theirs;
  const secondary = primary === ours ? theirs : ours;
  const groups = new Map([[null, []]]);
  let anchor = null;
  for (const id of primary.keys()) {
    if (!merged.has(id)) continue;
    anchor = id;
    groups.set(id, []);
  }
  // Insert secondary-only rows after their nearest surviving predecessor.
  anchor = null;
  for (const id of secondary.keys()) {
    if (groups.has(id)) anchor = id;
    else if (merged.has(id)) groups.get(anchor).push(id);
  }
  const ids = [...groups].flatMap(([id, additions]) => id === null ? additions : [id, ...additions]);
  return ids.map((id) => merged.get(id));
}

export function rebasePlanDraft(basePlan, latestPlan, presentPlan) {
  const conflicts = [];
  const project = mergeValue(basePlan.project, latestPlan.project, presentPlan.project, conflicts, 'project', null, 'project');
  const milestones = mergeRows(basePlan.milestones, latestPlan.milestones, presentPlan.milestones, conflicts, 'milestone');
  const tasks = mergeRows(basePlan.tasks, latestPlan.tasks, presentPlan.tasks, conflicts, 'task');
  return structuredClone({ merged: { project, milestones, tasks }, conflicts });
}

function conflictValue(plan, { kind, id, field, base }) {
  if (kind === 'project') return plan.project;
  const rows = kind === 'task' ? plan.tasks : plan.milestones;
  if (field === '$order') {
    const ids = new Set(base);
    return rows.map((row) => row.id).filter((rowId) => ids.has(rowId));
  }
  const row = rows.find((item) => item.id === id);
  return field === '$row' ? row : row?.[field];
}

function retainMergeConflicts(pending, incoming, latest, present) {
  for (const conflict of pending) {
    const { kind, id, field } = conflict;
    if (incoming.some((item) => item.kind === kind && item.id === id && (item.field === field || item.field === '$row'))) continue;
    const theirs = conflictValue(latest, conflict);
    const visible = conflictValue(present, conflict);
    const ours = field === '$row' && conflict.ours === undefined && equal(visible, conflict.theirs)
      ? undefined : visible;
    if (!equal(theirs, ours)) incoming.push(structuredClone({ ...conflict, theirs, ours }));
  }
}

function dependencyOrder(tasks) {
  const byId = indexById(tasks);
  const downstream = new Map(tasks.map(({ id }) => [id, []]));
  const pending = new Map();
  const ordered = [];
  for (const task of tasks) {
    for (const id of task.deps) {
      if (id === task.id) throw new Error(`${id} 不能依赖自身`);
      if (!byId.has(id)) throw new Error(`前置任务不存在：${id}`);
      downstream.get(id).push(task.id);
    }
    pending.set(task.id, task.deps.length);
    if (!task.deps.length) ordered.push(task);
  }
  for (const task of ordered) {
    for (const id of downstream.get(task.id)) {
      pending.set(id, pending.get(id) - 1);
      if (pending.get(id) === 0) ordered.push(byId.get(id));
    }
  }
  if (ordered.length !== tasks.length) throw new Error('任务存在循环依赖');
  return { byId, ordered };
}

function nextId(rows, prefix, archivedNext) {
  const pattern = new RegExp(`^${prefix}(\\d+)$`);
  const number = (id) => {
    const match = pattern.exec(id);
    return match ? BigInt(match[1]) : 0n;
  };
  let next = number(archivedNext) || 1n;
  for (const { id } of rows) {
    const candidate = number(id) + 1n;
    if (candidate > next) next = candidate;
  }
  return prefix + next;
}

function removeTasks(plan, ids) {
  plan.tasks = plan.tasks.filter((task) => !ids.has(task.id));
  for (const task of plan.tasks) task.deps = task.deps.filter((id) => !ids.has(id));
}

function requireRow(rows, id, label) {
  const row = rows.find((item) => item.id === id);
  if (!row) throw new Error(`${label}不存在：${id}`);
  return row;
}

function validateRange({ start, end }) {
  if (!isDate(start) || !isDate(end) || start > end) throw new Error('任务日期无效或开始日期晚于结束日期');
}

function summarizeRows(base, present) {
  const before = indexById(base), after = indexById(present);
  const added = present.filter(({ id }) => !before.has(id)).map(({ id }) => id);
  const removed = base.filter(({ id }) => !after.has(id)).map(({ id }) => id);
  const oldOrder = base.filter(({ id }) => after.has(id)).map(({ id }) => id);
  const common = present.filter(({ id }) => before.has(id));
  const updated = common.filter((row, index) => row.id !== oldOrder[index] || !equal(before.get(row.id), row)).map(({ id }) => id);
  return { added, removed, updated };
}

export function createPlanDraftStore({
  plan, revision = null, calendarConfig = {}, archiveMeta = null, storage = null,
  projectId = 'default', maxHistory = HISTORY_LIMIT,
}) {
  let calendar = createWorkingDayCalendar(calendarConfig);
  const limit = Number.isInteger(maxHistory) ? Math.max(0, Math.min(maxHistory, HISTORY_LIMIT)) : HISTORY_LIMIT;
  let basePlan = freeze(structuredClone(plan));
  let baseRevision = revision;
  const frame = (present, stopped = [], mergeConflicts = []) => freeze({ present, stopped, mergeConflicts });
  let current = frame(basePlan);
  const undoStack = [], redoStack = [];

  function push(stack, value) {
    stack.push(value);
    if (stack.length > limit) stack.shift();
  }

  function change(next, stopped = current.stopped, mergeConflicts = current.mergeConflicts) {
    const tasks = indexById(next.tasks);
    const liveStops = stopped.flatMap((item) => {
      const task = tasks.get(item.id);
      const upstreamIds = item.upstreamIds.filter((id) => task?.deps.includes(id) && tasks.get(id)?.end > task.start);
      return upstreamIds.length ? [{ ...item, upstreamIds }] : [];
    });
    const updated = frame(next, liveStops, mergeConflicts);
    if (equal(current, updated)) return;
    push(undoStack, current);
    redoStack.length = 0;
    current = updated;
  }

  function edit(operation) {
    const next = structuredClone(current.present);
    const result = operation(next);
    change(next);
    return result;
  }

  function align(task, start, duration) {
    const dates = calendar.addWorkingDays(start, duration);
    task.start = dates.start;
    task.end = dates.end;
  }

  function cascadeDates(previous, next, rootId, activeClaimTaskIds) {
    const { byId, ordered } = dependencyOrder(next.tasks);
    const before = indexById(previous.tasks);
    const active = new Set(activeClaimTaskIds);
    const changedEnds = new Set([rootId]);
    const cascadedTaskIds = [], stopped = [];
    for (const task of ordered) {
      if (task.id === rootId) continue;
      const upstreamIds = task.deps.filter((id) => changedEnds.has(id) && byId.get(id).end > task.start
        && byId.get(id).end > before.get(id).end);
      if (!upstreamIds.length) continue;
      const stoppedReason = active.has(task.id) ? 'activeClaim' : task.status;
      if (active.has(task.id) || !['todo', 'blocked'].includes(task.status)) {
        stopped.push({ kind: 'cascade', id: task.id, taskId: task.id, upstreamIds, stoppedReason });
        continue;
      }
      const start = task.deps.reduce((latest, id) => byId.get(id).end > latest ? byId.get(id).end : latest, task.start);
      align(task, start, Math.max(1, calendar.countWorkingDays(task.start, task.end)));
      changedEnds.add(task.id);
      cascadedTaskIds.push(task.id);
    }
    return { cascadedTaskIds, stopped };
  }

  function getConflicts() {
    const { present, stopped, mergeConflicts } = current;
    const conflicts = [...mergeConflicts, ...stopped];
    const milestones = indexById(present.milestones);
    const byId = indexById(present.tasks);
    if (!milestones.size || !byId.size) conflicts.push({ kind: 'structure', id: null, message: '计划至少需要一个里程碑和一项任务' });
    for (const task of present.tasks) {
      if (!milestones.has(task.milestone)) conflicts.push({ kind: 'structure', id: task.id, field: 'milestone', message: '里程碑不存在' });
      if (!isDate(task.start) || !isDate(task.end) || task.start > task.end) {
        conflicts.push({ kind: 'structure', id: task.id, field: 'start/end', message: '任务起止日期无效' });
      }
    }
    try {
      dependencyOrder(present.tasks);
      conflicts.push(...findNewDependencyConflicts(basePlan, present));
    } catch (error) {
      conflicts.push({ kind: 'structure', id: null, field: 'deps', message: error.message });
    }
    return conflicts;
  }

  function getDiffSummary() {
    const { present } = current;
    const tasks = summarizeRows(basePlan.tasks, present.tasks);
    const milestones = summarizeRows(basePlan.milestones, present.milestones);
    const projectChanged = basePlan.project !== present.project;
    return {
      tasks, milestones, projectChanged,
      added: tasks.added.length + milestones.added.length,
      updated: tasks.updated.length + milestones.updated.length + Number(projectChanged),
      removed: tasks.removed.length + milestones.removed.length,
      conflicts: getConflicts(),
    };
  }

  function withStorage(operation) {
    try {
      const target = storage ?? globalThis.localStorage;
      return target ? operation(target, `task-orchestration.draft.${projectId}.${baseRevision}`) : false;
    } catch {
      return false;
    }
  }

  function resetHistory() {
    undoStack.length = 0;
    redoStack.length = 0;
  }

  return {
    get basePlan() { return basePlan; },
    get baseRevision() { return baseRevision; },
    get present() { return current.present; },
    get canUndo() { return undoStack.length > 0; },
    get canRedo() { return redoStack.length > 0; },
    configure({ calendarConfig, archiveMeta: archive }) {
      calendar = createWorkingDayCalendar(calendarConfig);
      archiveMeta = archive;
    },
    undo() {
      if (!undoStack.length) return false;
      push(redoStack, current);
      current = undoStack.pop();
      return true;
    },
    redo() {
      if (!redoStack.length) return false;
      push(undoStack, current);
      current = redoStack.pop();
      return true;
    },
    reset() {
      current = frame(basePlan);
      resetHistory();
    },
    addMilestone({ name, due }) {
      if (!isDate(due)) throw new Error('里程碑日期无效');
      return edit((next) => {
        const milestone = { id: nextId([...basePlan.milestones, ...next.milestones], 'M', archiveMeta?.nextMilestoneId), name, due };
        next.milestones.push(milestone);
        return milestone;
      });
    },
    updateMilestone(id, patch) {
      return edit((next) => {
        const milestone = requireRow(next.milestones, id, '里程碑');
        if (Object.hasOwn(patch, 'name')) milestone.name = patch.name;
        if (Object.hasOwn(patch, 'due')) {
          if (!isDate(patch.due)) throw new Error('里程碑日期无效');
          milestone.due = patch.due;
        }
        return milestone;
      });
    },
    removeMilestone(id, { cascadeTasks = false } = {}) {
      return edit((next) => {
        requireRow(next.milestones, id, '里程碑');
        if (next.milestones.length <= 1) throw new Error('不能删除最后一个里程碑');
        const ids = new Set(next.tasks.filter((task) => task.milestone === id).map((task) => task.id));
        if (ids.size && !cascadeTasks) throw new Error('请先迁移里程碑内的任务，或确认级联删除');
        next.milestones = next.milestones.filter((milestone) => milestone.id !== id);
        removeTasks(next, ids);
      });
    },
    addTask({ milestone, afterTaskId = null, title = '', owner = 'unassigned', durationDays = 1, start = null, end = null, linkPrev = false }) {
      return edit((next) => {
        const group = requireRow(next.milestones, milestone, '里程碑');
        const prev = afterTaskId == null ? next.tasks.findLast((task) => task.milestone === milestone)
          : requireRow(next.tasks, afterTaskId, '任务');
        const task = {
          id: nextId([...basePlan.tasks, ...next.tasks], 'T-', archiveMeta?.nextTaskId), title, owner, milestone,
          start: start ?? (linkPrev && prev ? calendar.nextWorkingDayAfter(prev.end) : end ?? group.due),
          end, deps: linkPrev && prev ? [prev.id] : [],
          status: 'todo', progress: 0, actualStart: null, actualEnd: null,
        };
        if (end == null) align(task, task.start, durationDays);
        validateRange(task);
        next.tasks.splice(prev ? next.tasks.indexOf(prev) + 1 : next.tasks.length, 0, task);
        return task;
      });
    },
    updateTaskFields(taskId, patch, { cascade = true, activeClaimTaskIds = [] } = {}) {
      const next = structuredClone(current.present);
      const task = requireRow(next.tasks, taskId, '任务');
      if (new Set(activeClaimTaskIds).has(taskId)) throw new Error(`任务处于活跃认领：${taskId}`);
      const previous = { ...task };
      for (const field of ['title', 'owner', 'milestone', 'start', 'end', 'deps', 'status', 'progress', 'actualStart', 'actualEnd']) {
        if (Object.hasOwn(patch, field)) task[field] = structuredClone(patch[field]);
      }
      if (Object.hasOwn(patch, 'deps')) {
        if (!Array.isArray(task.deps)) throw new Error('任务依赖须为列表');
        dependencyOrder(next.tasks);
      }
      if (task.milestone !== previous.milestone) requireRow(next.milestones, task.milestone, '里程碑');
      if (!Object.hasOwn(patch, 'end')) {
        if (Object.hasOwn(patch, 'durationDays')) align(task, task.start, patch.durationDays);
        else if (task.start !== previous.start) {
          align(task, task.start, Math.max(1, calendar.countWorkingDays(previous.start, previous.end)));
        }
      }
      validateRange(task);
      const result = cascade && task.end > previous.end
        ? cascadeDates(current.present, next, taskId, activeClaimTaskIds)
        : { cascadedTaskIds: [], stopped: [] };
      const stopped = new Map(current.stopped.map((item) => [item.id, item]));
      for (const item of result.stopped) {
        const upstreamIds = new Set([...(stopped.get(item.id)?.upstreamIds ?? []), ...item.upstreamIds]);
        stopped.set(item.id, { ...item, upstreamIds: [...upstreamIds] });
      }
      change(next, [...stopped.values()]);
      return { ...result, task, conflicts: getConflicts() };
    },
    reorderTask(taskId, targetMilestone, targetIndex) {
      if (!Number.isInteger(targetIndex) || targetIndex < 0) throw new Error('任务排序位置无效');
      return edit((next) => {
        requireRow(next.milestones, targetMilestone, '里程碑');
        const task = requireRow(next.tasks, taskId, '任务');
        next.tasks.splice(next.tasks.indexOf(task), 1);
        const siblings = next.tasks.filter((row) => row.milestone === targetMilestone);
        const index = targetIndex < siblings.length ? next.tasks.indexOf(siblings[targetIndex])
          : siblings.length ? next.tasks.indexOf(siblings.at(-1)) + 1 : next.tasks.length;
        task.milestone = targetMilestone;
        next.tasks.splice(index, 0, task);
        return task;
      });
    },
    removeTask(taskId) {
      return edit((next) => {
        requireRow(next.tasks, taskId, '任务');
        removeTasks(next, new Set([taskId]));
      });
    },
    importPlan(nextPlan) {
      if (!nextPlan || !Array.isArray(nextPlan.milestones) || !Array.isArray(nextPlan.tasks)) {
        throw new Error('导入计划格式无效');
      }
      change(structuredClone({
        project: nextPlan.project ?? current.present.project,
        milestones: nextPlan.milestones,
        tasks: nextPlan.tasks,
      }));
      return current.present;
    },
    getConflicts,
    getDiffSummary,
    buildSavePayload({ mode = 'business', reason = '', forceOverrideClaims = false } = {}) {
      if (mode === 'business' && !reason.trim()) {
        const { added, updated, removed } = getDiffSummary();
        reason = `规划表批量保存：新增 ${added} 项、调整 ${updated} 项、删除 ${removed} 项`;
      }
      const { project, milestones, tasks } = structuredClone(current.present);
      return {
        project, milestones, tasks, expectedRevision: baseRevision, reason,
        ...(mode === 'dev' && forceOverrideClaims === true ? { forceOverrideClaims: true } : {}),
      };
    },
    shouldIgnoreExternalRevision: (latestRevision) => latestRevision != null && latestRevision === baseRevision,
    rebase(latestPlan, latestRevision) {
      const { merged, conflicts } = rebasePlanDraft(basePlan, latestPlan, current.present);
      retainMergeConflicts(current.mergeConflicts, conflicts, latestPlan, current.present);
      basePlan = freeze(structuredClone(latestPlan));
      baseRevision = latestRevision;
      current = frame(merged, [], conflicts);
      resetHistory();
      const allConflicts = getConflicts();
      return { ok: allConflicts.length === 0, conflicts: allConflicts, merged };
    },
    resolveConflict({ kind, id, field }, side) {
      const conflict = current.mergeConflicts.find((item) => item.kind === kind && item.id === id && item.field === field);
      if (!conflict || !['ours', 'theirs'].includes(side)) return false;
      const next = structuredClone(current.present);
      const value = structuredClone(conflict[side]);
      if (kind === 'project') next.project = value;
      else {
        const rows = kind === 'task' ? next.tasks : next.milestones;
        const index = rows.findIndex((row) => row.id === id);
        if (field === '$row') {
          if (value === undefined && kind === 'task') removeTasks(next, new Set([id]));
          else if (value === undefined && index >= 0) rows.splice(index, 1);
          else if (index >= 0) rows[index] = value;
          else if (value !== undefined) rows.push(value);
        } else if (field === '$order') {
          const byId = indexById(rows);
          const ordered = value.filter((rowId) => byId.has(rowId)).map((rowId) => byId.get(rowId));
          const positions = new Set(value);
          let cursor = 0;
          for (let i = 0; i < rows.length; i++) {
            if (positions.has(rows[i].id)) rows[i] = ordered[cursor++];
          }
        } else if (index >= 0) {
          if (value === undefined) delete rows[index][field];
          else rows[index][field] = value;
        }
      }
      change(next, current.stopped, current.mergeConflicts.filter((item) => item !== conflict));
      return true;
    },
    persist() {
      return withStorage((target, key) => {
        target.setItem(key, JSON.stringify(current));
        return true;
      });
    },
    hasPersisted() {
      return withStorage((target, key) => target.getItem(key) != null);
    },
    restore() {
      return withStorage((target, key) => {
        const saved = JSON.parse(target.getItem(key));
        if (!Array.isArray(saved?.present?.milestones) || !Array.isArray(saved?.present?.tasks)
          || typeof saved.present.project !== 'string' || !Array.isArray(saved.stopped)
          || !Array.isArray(saved.mergeConflicts)
          || saved.present.tasks.some((task) => typeof task?.id !== 'string' || !Array.isArray(task.deps))
          || saved.present.milestones.some((milestone) => typeof milestone?.id !== 'string')) return false;
        change(saved.present, saved.stopped, saved.mergeConflicts);
        return true;
      });
    },
    clearPersisted() {
      return withStorage((target, key) => {
        target.removeItem(key);
        return true;
      });
    },
  };
}
