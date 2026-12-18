import { bindProjectWizard } from './project-wizard.js';
import { installDesktopUpdate } from './desktop-update.js';
import { createPlanDraftStore } from './plan-draft.js';
import { exportPlanCsv, installPlanImport } from './plan-import.js';
import { activeWbsClaim, draftChangeCount, installWbsTable, syncWbsRevision } from './wbs-table.js';
import {
  canForceOverrideClaims,
  detectWorkspaceMode,
  normalizeWorkspaceMode,
  readSavedWorkspaceMode,
  saveWorkspaceMode,
  shouldShowDecisionHud,
} from './workspace-mode.js';
import { compute, previewPlanEdit, simulateDelays, toDay, fromDay } from './metrics.js';
import { analyzeLoad, buildReport, buildReportSvg, comparePlans, computeBurndown, computeTimelineDiff } from './analysis.js';
import { installM5Panels } from './m5-panels.js';
import { createInspectorPanel, humanDecisionActor } from './inspector-panel.js';
import { installArchivePanel } from './archive-panel.js';
import { installCommandPalette } from './command-palette.js';
import { filterTasks, followUpTasks, milestoneDelay, normalizeQuery, readTaskLink, taskLinkUrl } from './m6.js';
import { closeSearchPicker, enhanceSearchPicker, syncSearchPicker } from './search-picker.js';
import { installPortfolio } from './portfolio-panel.js';
import { installTeamPanel } from './team-panel.js';
import { PROJECT_HEALTH_LABELS } from './portfolio.js';
import { installTimelineView } from './timeline-view.js';
import { computeFitTickDays, layoutMilestoneLabels } from './gantt-layout.js';
import { buildTaskHandoff, readyTasks } from './task-handoff.js';
import { installOwnerPanel, ownerLabel, UNASSIGNED } from './owner-panel.js';
import { defaultClaimTtl, inferActorKind } from './claims.js';
import { groupKanbanTasks, kanbanStatusTransition } from './kanban.js';
import { diffExternalClaimUpdates, diffExternalDecisionUpdates, diffExternalTaskUpdates, installToastHost } from './toast.js';
import {
  applyServerLocaleHint,
  getLocale,
  initLocale,
  installI18nObserver,
  setLocale,
  translateDomTree,
  t,
} from './i18n.js';
import {
  computeMemberWorkload,
  computeStatusBreakdown,
  computeThroughput,
  renderMemberLoadSvg,
  renderMilestoneCompareSvg,
  renderStatusDonutSvg,
  renderThroughputSvg,
} from './charts.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const todayLocal = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const RH = 52;
const STATUS = { todo: '未开始', doing: '进行中', done: '已完成', blocked: '阻塞' };
const renderedMarkup = new WeakMap();
function renderMarkup(el, markup) {
  const locale = getLocale();
  const key = `${locale}\0${markup}`;
  if (renderedMarkup.get(el) === key) return;
  el.innerHTML = markup;
  if (locale === 'en') translateDomTree(el, 'en');
  renderedMarkup.set(el, key);
}

let last = null;      // 最近一次 { data, revision, commits, m }
let wbsDraft = null;
let wbsProject = null;
let wbsRecovering = false;
let wbsBusy = false;
let wbsNotice = '';
let wbsCalendar;
let selected = null;  // 选中的任务或里程碑 id
let refreshSequence = 0;
let projectsSequence = 0;
let workspaceEpoch = 0;
let editingTask = null;
let taskEditBase = null;
let milestoneEditBase = null;
let planGesture = null;
let planConfirmation = null;
let isCreatingTask = false;
let plannerMode = false;
const pageSearch = new URLSearchParams(globalThis.location?.search);
let pendingTaskLink = readTaskLink(pageSearch);
let currentProjectId = pageSearch.get('project') || '';
let scrollToDeliveries = !pendingTaskLink && globalThis.location?.hash === '#deliveries';
let portfolioActive = false;
let teamActive = false;
let defaultProjectId = 'default';
let registeredProjects = [];
let commandPalette;
let eventSource = null;
let webhookChannelsDraft = [];
let webhookProjects = [];
let timelineMode = 'gantt';
let kanbanStackStatus = null;
let kanbanDragTaskId = null;
const expandedLoadMembers = new Set();
let loadMemberInitialized = false;
let milestonePage = 1;
const MS_PAGE_SIZE = 5;
let overviewChartMode = 'burndown';
let milestoneViewMode = 'list';
let loadViewMode = 'table';
let kanbanBusy = false;
let lastNotifiedProjectId = null;
let prevTaskSnapshot = null;
let prevClaimsSnapshot = null;
let decisionsSnapshot = { decisions: [], summary: { pending: 0, resolved: 0, total: 0 } };
let prevDecisionsSnapshot = null;
let decisionsSequence = 0;
let activeDecisionId = null;
let decisionDraftOption = null;
let decisionDraftNote = '';
let decisionBusy = false;
let demoModeActive = false;
let desktopUpdate = null;
let recentExternalDoneIds = new Set();
let suppressToastUntil = 0;
let syncGitPending = null;
let syncGitBusy = false;
let workspaceMode = 'dev';
let lastPlanHasGit = null;
let orphanProjects = [];
let orphanRecoverBusy = false;
const markLocalWrite = (ms = 2500) => { suppressToastUntil = Date.now() + ms; };
const toastHost = installToastHost($('toastStack'), {
  esc,
  onLocate: (taskId) => revealTimelineItem(taskId),
  onOpenDecision: (decisionId) => openDecisionDialog(decisionId),
});
const taskFilterFields = { query: 'taskQuery', status: 'filterStatus', owner: 'filterOwner', milestone: 'filterMilestone' };
const FILTER_STORAGE_PREFIX = 'task-orchestration.filters.';
const OPEN_STATUSES = ['todo', 'doing', 'blocked'];
let loadedFiltersProjectId = null;
let taskFilters = {};
let todayActionOwners = [];

function normalizeSelection(value) {
  if (Array.isArray(value)) return [...new Set(value.filter(Boolean))];
  if (typeof value === 'string' && value) return [value];
  return [];
}

function readSavedFilters(projectId) {
  if (!projectId) return {};
  try {
    const raw = JSON.parse(localStorage.getItem(`${FILTER_STORAGE_PREFIX}${projectId}`) || 'null');
    if (!raw || typeof raw !== 'object') return {};
    return {
      ...(typeof raw.query === 'string' && raw.query ? { query: raw.query } : {}),
      ...(Array.isArray(raw.status) && raw.status.length ? { status: normalizeSelection(raw.status) } : {}),
      ...(Array.isArray(raw.owner) && raw.owner.length ? { owner: normalizeSelection(raw.owner) } : {}),
      ...(Array.isArray(raw.milestone) && raw.milestone.length ? { milestone: normalizeSelection(raw.milestone) } : {}),
      ...(raw.riskOnly ? { riskOnly: true } : {}),
    };
  } catch {
    return {};
  }
}

function saveProjectFilters(projectId = last?.projectId || currentProjectId) {
  if (!projectId) return;
  const clean = {
    ...(normalizeQuery(taskFilters.query) ? { query: String(taskFilters.query) } : {}),
    ...(normalizeSelection(taskFilters.status).length ? { status: normalizeSelection(taskFilters.status) } : {}),
    ...(normalizeSelection(taskFilters.owner).length ? { owner: normalizeSelection(taskFilters.owner) } : {}),
    ...(normalizeSelection(taskFilters.milestone).length ? { milestone: normalizeSelection(taskFilters.milestone) } : {}),
    ...(taskFilters.riskOnly ? { riskOnly: true } : {}),
  };
  try {
    if (Object.keys(clean).length) localStorage.setItem(`${FILTER_STORAGE_PREFIX}${projectId}`, JSON.stringify(clean));
    else localStorage.removeItem(`${FILTER_STORAGE_PREFIX}${projectId}`);
  } catch { /* 忽略 */ }
}

function activeFilterPreset() {
  if (taskFilters.riskOnly) return 'risk';
  const statuses = normalizeSelection(taskFilters.status);
  if (statuses.length === 1 && statuses[0] === 'doing') return 'doing';
  if (statuses.length === OPEN_STATUSES.length && OPEN_STATUSES.every((s) => statuses.includes(s))) return 'open';
  if (!statuses.length) return 'all';
  return '';
}

function syncFilterPresetButtons() {
  const active = activeFilterPreset();
  document.querySelectorAll('#taskFilterPresets [data-filter-preset]')?.forEach?.((btn) => {
    const isOn = Boolean(active) && btn.dataset?.filterPreset === active;
    btn.classList?.toggle?.('on', isOn);
    btn.setAttribute?.('aria-pressed', String(isOn));
  });
}

function readSelectValues(el) {
  if (!el) return [];
  if (el.multiple && el.options) {
    return [...el.options].filter((opt) => opt.selected && opt.value).map((opt) => opt.value);
  }
  return normalizeSelection(el.value);
}

function writeSelectValues(el, values) {
  if (!el) return;
  const list = normalizeSelection(values);
  if (el.multiple && el.options) {
    const set = new Set(list);
    for (const opt of el.options) opt.selected = set.has(opt.value);
  } else {
    el.value = list[0] ?? '';
  }
}

// M9: 多负责人名录与认领租约状态 (T-70 & T-71)
let claimsSnapshot = null;
let claimsSequence = 0;
let claimsFetchFailed = false;
let handoffTaskId = null;
let handoffPending = false;
let claimActionState = null;
let liveEventTab = 'activity';
const PREFERRED_ACTOR_KEY = 'task-orchestration.preferredActor';
function getPreferredActor() {
  try { return localStorage.getItem(PREFERRED_ACTOR_KEY) || ''; } catch { return ''; }
}
function setPreferredActor(actor) {
  if (!actor) return;
  try { localStorage.setItem(PREFERRED_ACTOR_KEY, actor); } catch { /* 忽略 */ }
}

// T-29: 时间机器与基线幽灵条状态
let isTimeMachine = false;
let showBaselineGhost = false;
let historyCommits = [];
const historyCache = new Map();
let historyFetch = null;
let historySliderFrame = null;
let historySeekTimer = null;
let baselinePlanData = null;
let currentFrameIndex = 0;
let historyRequest = 0;
let isPlaying = false;
let playTimer = null;
let liveBackup = null;

const selectedProjectId = () => currentProjectId || defaultProjectId;
const apiUrl = (path, projectId = currentProjectId) => projectId
  ? `${path}${path.includes('?') ? '&' : '?'}project=${encodeURIComponent(projectId)}`
  : path;

function downloadFile(content, type, filename) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url; link.download = filename; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function downloadReport(content, type, extension) {
  downloadFile(content, type, `progress-${last.m.today}.${extension}`);
}
$('exportMarkdown').addEventListener('click', () => {
  if (last) downloadReport(buildReport(last.data, last.m, last.m.today).markdown, 'text/markdown;charset=utf-8', 'md');
});
$('exportCsvBtn')?.addEventListener('click', () => {
  if (!last) return;
  downloadFile(exportPlanCsv(last.data, wbsCalendar || {}), 'text/csv;charset=utf-8', `plan-${last.projectId || 'export'}-${last.m.today}.csv`);
  if ($('reportMessage')) $('reportMessage').textContent = t('Excel (.csv) 已导出');
});
$('exportSvg').addEventListener('click', () => {
  if (last) downloadReport(buildReportSvg(last.data, last.m, last.m.today), 'image/svg+xml;charset=utf-8', 'svg');
});
$('copySummary').addEventListener('click', async () => {
  if (!last) return;
  try { await navigator.clipboard.writeText(buildReport(last.data, last.m, last.m.today).summary); $('reportMessage').textContent = '摘要已复制'; }
  catch { $('reportMessage').textContent = '无法访问剪贴板，请检查浏览器权限'; }
});

const snapshotKey = () => `task-orchestration.snapshots.by-project.${last.projectId}`;
function readSnapshots() {
  try {
    const saved = JSON.parse(localStorage.getItem(snapshotKey())
      ?? (last.projectId === 'default' ? localStorage.getItem(`task-orchestration.snapshots.${last.data.project}`) : null)
      ?? '[]');
    return Array.isArray(saved) ? saved : [];
  } catch { return []; }
}
function updateSnapshots() {
  const selectedSnapshot = $('snapshots').value;
  const snapshots = readSnapshots();
  $('snapshots').innerHTML = snapshots.map((entry) => `<option value="${esc(entry.id)}">${esc(entry.label)}</option>`).join('');
  if (snapshots.some((entry) => entry.id === selectedSnapshot)) $('snapshots').value = selectedSnapshot;
}
$('saveSnapshot').addEventListener('click', () => {
  if (!last) return;
  try {
    const entries = readSnapshots();
    entries.push({ id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, label: new Date().toLocaleString(), plan: structuredClone(last.data) });
    localStorage.setItem(snapshotKey(), JSON.stringify(entries));
    updateSnapshots(); $('snapshots').value = entries.at(-1).id;
    syncSearchPicker($('snapshots'));
    $('snapshotResult').textContent = '快照已保存';
  } catch { $('snapshotResult').textContent = '无法保存快照，请检查浏览器存储空间和权限'; }
});
$('compareSnapshot').addEventListener('click', () => {
  if (!last) return;
  const snapshot = readSnapshots().find((entry) => entry.id === $('snapshots').value);
  if (!snapshot) { $('snapshotResult').textContent = '请先保存或选择快照'; return; }
  const changes = comparePlans(snapshot.plan, last.data);
  $('snapshotResult').innerHTML = changes.length ? `<b>${changes.length} 个任务有变化</b><ul>${changes.map((change) => `<li>${esc(change.id)} ${esc(change.title)}：${change.type === 'added' ? '新增' : change.type === 'removed' ? '移除' : change.differences.map((item) => `${esc(item.field)} ${esc(item.before ?? '—')} → ${esc(item.after ?? '—')}`).join('；')}</li>`).join('')}</ul>` : '与当前计划无差异';
});

let simulation = false, delays = {}, simulationResult = null;
$('simEnabled').addEventListener('change', () => {
  simulation = $('simEnabled').checked;
  if (simulation && $('timelineExtraTools')) $('timelineExtraTools').open = true;
  renderAll(false);
});
$('simApply').addEventListener('click', () => {
  const days = Number($('simDays').value), id = $('simTask').value;
  if (!id || !Number.isInteger(days) || days < 0 || days > 3650) { $('simResult').textContent = '请输入 0 至 3650 的整数天数'; return; }
  simulation = $('simEnabled').checked = true;
  if ($('timelineExtraTools')) $('timelineExtraTools').open = true;
  if (days) delays[id] = days; else delete delays[id];
  renderAll(false);
});
$('simReset').addEventListener('click', () => { delays = {}; $('simDays').value = 0; renderAll(false); });
$('simTask').addEventListener('change', () => { $('simDays').value = delays[$('simTask').value] || 0; });

$('plannerMode').addEventListener('change', () => {
  plannerMode = Boolean($('plannerMode').checked);
  if (plannerMode && $('timelineExtraTools')) $('timelineExtraTools').open = true;
  $('timelineFocusPlanner').setAttribute?.('aria-pressed', String(plannerMode));
  if (!plannerMode) resetPlanGesture();
  renderAll(false);
});
$('timelineFocusPlanner').addEventListener('click', () => $('plannerMode').click());

$('burndownScope').addEventListener('change', () => {
  if (last) renderBurndown(last.data, last.m);
});

const THEME_STORAGE_KEY = 'task-orchestration.theme';
function applyDashboardTheme(theme, persist = false) {
  const next = theme === 'light' ? 'light' : 'dark';
  if (document?.body?.dataset) document.body.dataset.theme = next;
  const btn = $('themeToggle');
  if (btn) {
    const isDark = next === 'dark';
    const isEn = getLocale() === 'en';
    btn.textContent = isDark ? (isEn ? '☀ Light' : '☀ 浅色') : (isEn ? '☾ Dark' : '☾ 暗黑');
    btn.setAttribute?.('aria-pressed', String(isDark));
    btn.title = isDark
      ? (isEn ? 'Switch to light mode' : '切换到浅色模式')
      : (isEn ? 'Switch to dark cockpit mode' : '切换到暗黑驾驶舱模式');
  }
  if (persist && typeof localStorage !== 'undefined') {
    try { localStorage.setItem(THEME_STORAGE_KEY, next); } catch {}
  }
}

initLocale();
installI18nObserver();

(() => {
  let saved = '';
  if (typeof localStorage !== 'undefined') {
    try { saved = localStorage.getItem(THEME_STORAGE_KEY) || ''; } catch {}
  }
  const initial = saved === 'light' || saved === 'dark'
    ? saved
    : (document?.body?.dataset?.theme === 'light' ? 'light' : 'dark');
  applyDashboardTheme(initial, false);
})();

$('themeToggle')?.addEventListener('click', () => {
  const current = document?.body?.dataset?.theme === 'light' ? 'light' : 'dark';
  applyDashboardTheme(current === 'dark' ? 'light' : 'dark', true);
});

$('langToggle')?.addEventListener('click', () => {
  const next = getLocale() === 'en' ? 'zh' : 'en';
  setLocale(next, { persist: true });
  applyDashboardTheme(document?.body?.dataset?.theme === 'light' ? 'light' : 'dark', false);
  if (last) renderAll(false);
  renderDecisionHud();
  if ($('decisionDialog')?.open) renderDecisionDialog();
  if (portfolioActive) void portfolio.refresh($('today')?.value || todayLocal());
  if (teamActive) void teamPanel.refresh($('today')?.value || todayLocal());
});

function syncChartTabGroup(container, attr, activeVal) {
  container?.querySelectorAll?.(`[${attr}]`)?.forEach?.((btn) => {
    const on = btn.getAttribute(attr) === activeVal;
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-pressed', String(on));
  });
}

$('overviewChartTabs')?.addEventListener('click', (e) => {
  const btn = e.target?.closest?.('[data-chart-tab]');
  if (!btn) return;
  overviewChartMode = btn.dataset.chartTab || 'burndown';
  syncChartTabGroup($('overviewChartTabs'), 'data-chart-tab', overviewChartMode);
  if (last) renderBurndown(last.data, last.m);
});

$('burndownChart')?.addEventListener('click', (e) => {
  const btn = e.target?.closest?.('[data-chart-status]');
  if (!btn || !$('filterStatus')) return;
  $('filterStatus').value = btn.dataset.chartStatus || 'all';
  syncSearchPicker($('filterStatus'));
  ensureTimelineView();
  if (last) renderAll(false);
});

$('milestoneViewTabs')?.addEventListener('click', (e) => {
  const btn = e.target?.closest?.('[data-ms-view]');
  if (!btn) return;
  milestoneViewMode = btn.dataset.msView || 'list';
  syncChartTabGroup($('milestoneViewTabs'), 'data-ms-view', milestoneViewMode);
  if (last) renderMilestones(last.m);
});

$('loadViewTabs')?.addEventListener('click', (e) => {
  const btn = e.target?.closest?.('[data-load-view]');
  if (!btn) return;
  loadViewMode = btn.dataset.loadView || 'table';
  syncChartTabGroup($('loadViewTabs'), 'data-load-view', loadViewMode);
  if (last) renderLoad(last.m);
});

function nextTaskId(tasks, archiveMeta = last?.archiveMeta) {
  const activeMax = tasks.reduce((max, t) => {
    const m = /^T-(\d+)$/.exec(t.id);
    return m ? Math.max(max, Number(m[1])) : max;
  }, 0);
  const archivedMax = Number(archiveMeta?.archivedMaxTaskIdNum || 0);
  return `T-${Math.max(activeMax, archivedMax) + 1}`;
}

function openTaskModal(task, isNew = false, prefillReason = '', base = last) {
  if (isTimeMachine || !base || base.epoch !== workspaceEpoch) return;
  taskEditBase = { ...base };
  isCreatingTask = isNew;
  editingTask = isNew
    ? {
        id: nextTaskId(base.data.tasks, base.archiveMeta),
        title: '',
        owner: UNASSIGNED,
        milestone: base.data.milestones.at(-1)?.id || 'M1',
        start: base.m.today,
        end: base.m.today,
        deps: [],
        status: 'todo',
        progress: 0,
        actualStart: null,
        actualEnd: null,
      }
    : { ...task, deps: [...(task.deps || [])] };

  $('taskTitle').textContent = isNew ? `新建任务 (${editingTask.id})` : `${editingTask.id} ${editingTask.title}`;
  if ($('taskIssue')) {
    $('taskIssue').innerHTML = isNew || workspaceMode === 'business' ? '' : m5Panels.issueMarkup(editingTask.id);
    $('taskIssue').hidden = workspaceMode === 'business';
  }
  $('taskMeta').textContent = isNew
    ? '规划模式：填写新任务排期与变更原因后保存'
    : `负责人 ${ownerLabel(editingTask.owner)} · 计划 ${editingTask.start} ~ ${editingTask.end} · 依赖 ${editingTask.deps.join('、') || '无'}`;
  $('plannerFields').hidden = !plannerMode && !isNew;
  $('splitTaskBtn').hidden = !(plannerMode && !isNew);
  $('planTaskMilestone').innerHTML = base.data.milestones.map((ms) => `<option value="${esc(ms.id)}">${esc(ms.id)} · ${esc(ms.name)}</option>`).join('');
  $('planTaskId').value = editingTask.id;
  $('planTaskTitle').value = editingTask.title;
  $('planTaskOwner').value = editingTask.owner;
  $('planTaskMilestone').value = editingTask.milestone;
  $('planTaskStart').value = editingTask.start;
  $('planTaskEnd').value = editingTask.end;
  $('planTaskDeps').value = (editingTask.deps || []).join(', ');
  const defaultReason = isNew ? `新增任务 ${editingTask.id}` : (plannerMode ? `调整任务 ${editingTask.id} 排期与属性` : '');
  $('planChangeReason').value = prefillReason || defaultReason;
  const activeClaim = !isNew ? getTaskClaim(editingTask.id) : null;
  const isBusiness = workspaceMode === 'business';
  if ($('planForceOverrideClaimsRow')) {
    $('planForceOverrideClaimsRow').hidden = isBusiness || !(plannerMode && !isNew && activeClaim?.state === 'active');
  }
  if ($('planForceOverrideClaims')) $('planForceOverrideClaims').checked = false;
  $('taskStatus').value = editingTask.status;
  $('taskProgress').value = editingTask.progress;
  syncProgressPresets();
  if ($('taskExecActor')) {
    $('taskExecActor').value = activeClaim?.state === 'active'
      ? activeClaim.actor
      : (getPreferredActor() || editingTask.owner || '');
  }
  if ($('taskActorRow')) $('taskActorRow').hidden = isNew || isBusiness;
  $('taskMessage').textContent = '';
  $('taskDialog').showModal?.();
}

document.addEventListener('pointerdown', (event) => {
  if (isTimeMachine) return;
  const simBar = event.target.closest('[data-sim-drag]');
  if (last && simBar && event.button === 0) {
    event.preventDefault();
    const id = simBar.dataset.simDrag, startX = event.clientX;
    const pxPerDay = simBar.closest('.tl').getBoundingClientRect().width / Number(simBar.dataset.days);
    const original = delays[id] || 0;
    const epoch = workspaceEpoch;
    const finish = (up) => {
      document.removeEventListener('pointerup', finish);
      if (!last || epoch !== workspaceEpoch) return;
      const days = Math.max(0, Math.min(3650, original + Math.round((up.clientX - startX) / pxPerDay)));
      if (days) delays[id] = days; else delete delays[id];
      $('simTask').value = id; $('simDays').value = days;
      syncSearchPicker($('simTask'));
      renderAll(false);
    };
    document.addEventListener('pointerup', finish, { once: true });
    return;
  }
  if (!last || !plannerMode || event.button !== 0 || planGesture) return;
  const bar = event.target.closest('[data-plan-drag]');
  if (!bar) return;
  const edge = event.target.closest('[data-plan-resize]')?.dataset.planResize;
  const anchor = event.target.closest('[data-dep-from]');
  if (!anchor && event.target.closest('[data-dep-to]')) return;
  const timeline = bar.closest('.tl');
  const task = last.data.tasks.find((item) => item.id === bar.dataset.planDrag);
  const pxPerDay = timeline.getBoundingClientRect().width / Number(bar.dataset.days);
  if (!task || !(pxPerDay > 0)) return;
  event.preventDefault();
  planGesture = { base: last, task, timeline, pxPerDay, edge, anchor, pointerId: event.pointerId, startX: event.clientX };
});

function resetPlanGesture() {
  const gesture = planGesture, timeline = gesture?.timeline;
  timeline?.querySelectorAll('.conflict-highlight,.dep-target').forEach((bar) => bar.classList.remove('conflict-highlight', 'dep-target'));
  timeline?.querySelector('.dep-draft')?.removeAttribute('d');
  $('planDragTip').hidden = true;
  planGesture = null;
  if (gesture && last && last !== gesture.base) renderAll(false);
}

function describeConflict({ upstreamId, downstreamId, upstreamEnd, downstreamStart }) {
  return `${downstreamId} 从 ${downstreamStart} 开始，早于前置任务 ${upstreamId} 的结束日 ${upstreamEnd}`;
}

function gestureOperation(gesture, event) {
  const { task, timeline, anchor, edge, startX, pxPerDay } = gesture;
  if (anchor) {
    const row = document.elementsFromPoint(event.clientX, event.clientY)
      .map((element) => element.closest('[data-dep-to],[data-gantt-task]')).find((element) => element && timeline.contains(element));
    const toId = row?.dataset.depTo || row?.dataset.ganttTask;
    return toId ? { type: 'link', fromId: task.id, toId } : null;
  }
  const deltaDays = Math.round((event.clientX - startX) / pxPerDay);
  if (!deltaDays) return null;
  if (!edge) return { type: 'move', taskId: task.id, deltaDays };
  const date = new Date((toDay(task[edge]) + deltaDays) * 86400000);
  return { type: 'resize', taskId: task.id, edge, targetDate: Number.isNaN(date.getTime()) ? '' : date.toISOString().split('T')[0] };
}

document.addEventListener('pointermove', (event) => {
  const gesture = planGesture;
  if (!gesture || event.pointerId !== gesture.pointerId) return;
  const { timeline, anchor, task, base } = gesture;
  const operation = gestureOperation(gesture, event);
  // 指针在同一天或同一个目标任务内移动时复用试算结果。
  const key = JSON.stringify(operation);
  if (key !== gesture.key) {
    gesture.key = key;
    gesture.preview = operation ? previewPlanEdit(base.data, operation) : null;
    const affected = new Set(gesture.preview?.conflicts.map(({ downstreamId }) => downstreamId));
    timeline.querySelectorAll('[data-plan-drag]').forEach((bar) => {
      bar.classList.toggle('conflict-highlight', affected.has(bar.dataset.planDrag));
      bar.classList.toggle('dep-target', Boolean(gesture.preview?.valid && operation?.toId === bar.dataset.planDrag));
    });
  }
  const result = gesture.preview;
  const tip = $('planDragTip');
  tip.hidden = !operation && !anchor;
  if (tip.hidden) return;
  const updated = result?.nextPlan?.tasks.find((item) => item.id === task.id);
  const dates = updated ? `${updated.start} ～ ${updated.end}（${toDay(updated.end) - toDay(updated.start) + 1} 天）` : '';
  const summary = anchor ? (operation ? `${task.id} → ${operation.toId}` : '拖到下游任务所在行以建立依赖') : dates;
  tip.textContent = [summary, result?.conflicts.length ? describeConflict(result.conflicts[0]) : result?.message].filter(Boolean).join(' · ');
  tip.style.left = Math.max(0, Math.min(event.clientX + 12, window.innerWidth - tip.offsetWidth - 8)) + 'px';
  tip.style.top = Math.max(0, Math.min(event.clientY + 14, window.innerHeight - tip.offsetHeight - 8)) + 'px';
  if (anchor) {
    const rect = timeline.getBoundingClientRect(), start = anchor.getBoundingClientRect();
    const line = timeline.querySelector('.dep-draft');
    const x1 = (start.left + start.width / 2 - rect.left) / rect.width * 100;
    const x2 = (event.clientX - rect.left) / rect.width * 100;
    line?.setAttribute('d', `M${x1} ${start.top + start.height / 2 - rect.top} L${x2} ${event.clientY - rect.top}`);
    line?.classList.toggle('invalid', Boolean(result && !result.valid));
  }
});

document.addEventListener('pointerup', (event) => {
  const gesture = planGesture;
  if (!gesture || event.pointerId !== gesture.pointerId) return;
  const operation = gestureOperation(gesture, event);
  resetPlanGesture();
  if (!operation) return;
  const result = previewPlanEdit(gesture.base.data, operation);
  if (operation.type === 'link' && !result.nextPlan) {
    $('planGestureMessage').textContent = result.message;
    return;
  }
  openPlanConfirmation(gesture.base, operation);
});
document.addEventListener('pointercancel', (event) => {
  if (event.pointerId === planGesture?.pointerId) resetPlanGesture();
});
document.addEventListener('keydown', (event) => {
  if (event.defaultPrevented || event.isComposing || document.querySelector?.('dialog[open]')) return;
  if (event.key === 'Escape' && planGesture) {
    event.preventDefault();
    resetPlanGesture();
  }
  if (plannerMode && last && ['Enter', ' '].includes(event.key)) {
    const line = event.target.closest?.('[data-unlink-from]');
    if (line) {
      event.preventDefault();
      openPlanConfirmation(last, { type: 'unlink', fromId: line.dataset.unlinkFrom, toId: line.dataset.unlinkTo });
    }
  }
});

function syncProgressPresets() {
  const val = String(Number($('taskProgress')?.value ?? 0));
  document.querySelectorAll('#taskProgressPresets [data-progress-preset]')?.forEach?.((btn) => {
    const on = btn.dataset?.progressPreset === val;
    btn.classList?.toggle?.('on', on);
    btn.setAttribute?.('aria-pressed', String(on));
  });
}

$('closeTask').addEventListener('click', () => $('taskDialog').close?.());
$('taskDialog').addEventListener('close', () => { if (!$('taskDialog').open) taskEditBase = null; });
$('taskStatus').addEventListener('change', () => {
  if ($('taskStatus').value === 'done') $('taskProgress').value = 100;
  if ($('taskStatus').value === 'todo') $('taskProgress').value = 0;
  syncProgressPresets();
});
$('taskProgress')?.addEventListener('input', syncProgressPresets);
$('taskProgressPresets')?.addEventListener('click', (e) => {
  const btn = e.target?.closest?.('[data-progress-preset]');
  if (!btn) return;
  const val = Number(btn.dataset?.progressPreset);
  if (!Number.isFinite(val)) return;
  $('taskProgress').value = val;
  if (val === 100) $('taskStatus').value = 'done';
  else if (val === 0) {
    if ($('taskStatus').value !== 'blocked') $('taskStatus').value = 'todo';
  } else if ($('taskStatus').value !== 'blocked') {
    $('taskStatus').value = 'doing';
  }
  syncProgressPresets();
});
$('validatePlan').addEventListener('click', async () => {
  const base = taskEditBase;
  if (!base || !last || base.epoch !== workspaceEpoch) return;
  try {
    const result = await (await fetch(apiUrl('/api/plan', base.projectId))).json();
    if (taskEditBase !== base) return;
    $('taskMessage').textContent = result.message || (result.errors?.length ? result.errors.join('；') : '计划校验通过');
  } catch { if (taskEditBase === base) $('taskMessage').textContent = '无法连接服务'; }
});

async function saveFullPlan(base, nextData, reason, statusEl, isCurrent, forceOverrideClaims = false) {
  markLocalWrite();
  // 业务规划模式铁律：永不发送 forceOverrideClaims: true，防止误踢活跃 AI 认领租约。
  const allowForceOverride = canForceOverrideClaims(workspaceMode, forceOverrideClaims);
  const response = await fetch(apiUrl('/api/plan/save', base.projectId), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      project: nextData.project,
      expectedRevision: base.revision,
      milestones: nextData.milestones,
      tasks: nextData.tasks,
      reason,
      ...(allowForceOverride ? { forceOverrideClaims: true } : {}),
    }),
  });
  const result = await response.json();
  if (!isCurrent()) return false;
  if (!response.ok) {
    if (response.status === 409) void refresh();
    if (result.code === 'ACTIVE_CLAIM_CONFLICT') {
      const holders = (result.conflicts || []).map((c) => `${c.id}（${c.actor}）`).join('、');
      if (workspaceMode === 'business') {
        statusEl.textContent = `${result.message}${holders ? '：' + holders : ''}。业务规划模式不允许强制覆盖活跃认领，请等待释放或切换到研发协同模式处理。`;
        return false;
      }
      if (statusEl === $('taskMessage') && $('planForceOverrideClaimsRow')) $('planForceOverrideClaimsRow').hidden = false;
      if (statusEl === $('planEditMessage') && $('planEditForceClaimsRow')) $('planEditForceClaimsRow').hidden = false;
      statusEl.textContent = `${result.message}${holders ? '：' + holders : ''}。请先释放认领锁或勾选「强制覆盖活跃认领锁」后再保存。`;
      return false;
    }
    statusEl.textContent = response.status === 409 ? '计划已变化，请关闭弹窗后重新打开，再应用你的更改。' : result.message || '保存失败';
    return false;
  }
  return result;
}

function updatePlanConfirmation() {
  const edit = planConfirmation;
  if (!edit) return;
  const previousReason = edit.preview?.suggestedReason || '';
  const operation = { ...edit.operation, cascade: $('planCascade').checked };
  const chosenDate = $('planGestureDate').value;
  if (operation.type === 'move') operation.deltaDays = toDay(chosenDate) - toDay(edit.task.start);
  if (operation.type === 'resize') operation.targetDate = chosenDate;
  const result = edit.preview = previewPlanEdit(edit.base.data, operation);
  const manualConflict = edit.task && result.conflicts.some(({ downstreamId }) => downstreamId === edit.task.id);
  $('planCascadeRow').hidden = operation.type === 'unlink' || Boolean(manualConflict)
    || !result.conflicts.length && !result.cascadedTaskIds.length && !$('planCascade').checked;
  const changes = (result.nextPlan?.tasks || []).flatMap((next, index) => {
    const original = edit.base.data.tasks[index];
    if (next.start === original.start && next.end === original.end) return [];
    return [`<li><b>${esc(next.id)}</b>：${esc(next.start)} ～ ${esc(next.end)}${result.cascadedTaskIds.includes(next.id) ? '（顺延）' : ''}</li>`];
  });
  $('planEditChanges').innerHTML = changes.join('');
  $('planEditConflicts').innerHTML = result.conflicts.map((conflict) => `<li>${esc(describeConflict(conflict))}</li>`).join('');
  $('planEditMessage').textContent = result.message;
  const reason = $('planEditReason');
  if (!reason.value || reason.value === previousReason) reason.value = result.suggestedReason;
  edit.noChange = !changes.length && edit.task !== undefined;
  $('savePlanEdit').disabled = edit.pending || !result.valid || edit.noChange;
}

function openPlanConfirmation(base, operation) {
  if (!last || isTimeMachine || !plannerMode || base.epoch !== workspaceEpoch || $('planEditDialog').open) return;
  $('planGestureMessage').textContent = '';
  const task = base.data.tasks.find(({ id }) => id === operation.taskId);
  planConfirmation = { base, operation, task, pending: false };
  $('planEditTitle').textContent = task ? `调整 ${task.id} 的计划日期`
    : `${operation.type === 'link' ? '建立' : '解除'}依赖：${operation.fromId} → ${operation.toId}`;
  $('planEditDateRow').hidden = !task;
  $('planEditDateLabel').textContent = operation.edge === 'end' ? '结束日期' : '开始日期';
  const day = task && operation.type === 'move' ? new Date((toDay(task.start) + operation.deltaDays) * 86400000) : null;
  $('planGestureDate').value = day && !Number.isNaN(day.getTime()) ? day.toISOString().split('T')[0] : operation.targetDate || '';
  $('planCascade').checked = false;
  if ($('planEditForceClaimsRow')) $('planEditForceClaimsRow').hidden = true;
  if ($('planEditForceClaims')) $('planEditForceClaims').checked = false;
  $('planEditReason').value = '';
  $('planGestureDate').disabled = $('planCascade').disabled = $('planEditReason').disabled = false;
  updatePlanConfirmation();
  $('planEditDialog').showModal();
}

$('planCascade').addEventListener('change', updatePlanConfirmation);
$('planGestureDate').addEventListener('input', updatePlanConfirmation);
$('closePlanEdit').addEventListener('click', () => { planConfirmation = null; $('planEditDialog').close(); });
$('planEditDialog').addEventListener('close', () => { if (!$('planEditDialog').open) planConfirmation = null; });
$('planEditForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const edit = planConfirmation;
  if (!edit || !last || edit.base.epoch !== workspaceEpoch || edit.pending || edit.noChange || !edit.preview.valid) return;
  const isCurrent = () => planConfirmation === edit;
  edit.pending = true;
  $('savePlanEdit').disabled = $('planGestureDate').disabled = $('planCascade').disabled = $('planEditReason').disabled = true;
  try {
    const saved = await saveFullPlan(edit.base, edit.preview.nextPlan, $('planEditReason').value.trim(), $('planEditMessage'), isCurrent, Boolean($('planEditForceClaims')?.checked));
    if (saved && isCurrent()) {
      selected = edit.operation.taskId || edit.operation.toId;
      if (last.revision === edit.base.revision && saved.data && saved.revision) {
        last = { ...last, data: saved.data, revision: saved.revision, m: compute(saved.data, last.m.today) };
        renderAll(false);
      }
      planConfirmation = null;
      $('planEditDialog').close();
      await refresh();
    }
  } catch { if (isCurrent()) $('planEditMessage').textContent = '保存失败，无法连接服务'; }
  finally {
    if (isCurrent()) {
      edit.pending = false;
      $('savePlanEdit').disabled = $('planGestureDate').disabled = $('planCascade').disabled = $('planEditReason').disabled = false;
    }
  }
});

$('taskForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const base = taskEditBase;
  const isCurrent = () => taskEditBase === base;
  if (!editingTask || !last || !base || base.epoch !== workspaceEpoch) return;
  if (plannerMode || isCreatingTask) {
    const title = $('planTaskTitle').value.trim();
    const owner = $('planTaskOwner').value.trim();
    if ((isCreatingTask || owner !== editingTask.owner) && isInactivePlanOwner(owner)) {
      $('taskMessage').textContent = '该负责人已停用，请选择可分配的负责人。';
      return;
    }
    const milestone = $('planTaskMilestone').value;
    const start = $('planTaskStart').value;
    const end = $('planTaskEnd').value;
    const deps = $('planTaskDeps').value.split(/[,\s，、]+/).map((s) => s.trim()).filter(Boolean);
    const status = $('taskStatus').value;
    const progress = Number($('taskProgress').value);
    const reason = $('planChangeReason').value.trim();
    const today = base.m.today;
    const updatedTask = {
      id: editingTask.id,
      title,
      owner,
      milestone,
      start,
      end,
      deps,
      status,
      progress,
      actualStart: status === 'todo' ? null : (editingTask.actualStart || today),
      actualEnd: status === 'done' ? (editingTask.actualEnd || today) : null,
    };
    const nextTasks = isCreatingTask
      ? [...base.data.tasks, updatedTask]
      : base.data.tasks.map((t) => (t.id === editingTask.id ? updatedTask : t));
    try {
      const ok = await saveFullPlan(base, { ...base.data, tasks: nextTasks }, reason, $('taskMessage'), isCurrent, Boolean($('planForceOverrideClaims')?.checked));
      if (!ok) return;
      $('taskDialog').close?.();
      selected = updatedTask.id;
      await refresh();
    } catch { if (isCurrent()) $('taskMessage').textContent = '保存失败，无法连接服务'; }
    return;
  }
  const expected = Object.fromEntries(['status', 'progress', 'actualStart', 'actualEnd'].map((key) => [key, editingTask[key]]));
  const execActor = $('taskExecActor')?.value.trim() || '';
  const activeClaim = getTaskClaim(editingTask.id);
  const payload = {
    id: editingTask.id,
    expected,
    status: $('taskStatus').value,
    progress: Number($('taskProgress').value),
    ...(execActor ? { actor: execActor } : {}),
    ...(activeClaim?.state === 'active' && activeClaim.actor === execActor ? { leaseId: activeClaim.leaseId } : {}),
  };
  try {
    markLocalWrite();
    const response = await fetch(apiUrl('/api/task', base.projectId), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
    const result = await response.json();
    if (!isCurrent()) return;
    if (!response.ok) {
      if (execActor) setPreferredActor(execActor);
      const holder = result.claim?.actor ? `（当前持锁人：${result.claim.actor}）` : '';
      $('taskMessage').textContent = (result.message || '保存失败') + holder;
      if (response.status === 409) void refresh();
      return;
    }
    if (execActor) setPreferredActor(execActor);
    $('taskDialog').close?.();
    await refresh();
  } catch { if (isCurrent()) $('taskMessage').textContent = '保存失败，无法连接服务'; }
});

$('splitTaskBtn').addEventListener('click', async () => {
  const base = taskEditBase;
  const isCurrent = () => taskEditBase === base;
  if (!editingTask || isCreatingTask || !last || !base || base.epoch !== workspaceEpoch) return;
  const reason = $('planChangeReason').value.trim() || `将 ${editingTask.id} 拆分为两个子任务`;
  const s = toDay($('planTaskStart').value || editingTask.start);
  const e = toDay($('planTaskEnd').value || editingTask.end);
  const mid = s + Math.floor((e - s) / 2);
  const secondStart = Math.min(e, mid + 1);
  const newId = nextTaskId(base.data.tasks, base.archiveMeta);
  const baseTitle = ($('planTaskTitle').value || editingTask.title).trim();
  const firstTask = {
    ...editingTask,
    title: `${baseTitle}(上)`,
    owner: $('planTaskOwner').value.trim() || editingTask.owner,
    milestone: $('planTaskMilestone').value || editingTask.milestone,
    start: fromDay(s),
    end: fromDay(mid),
    deps: $('planTaskDeps').value.split(/[,\s，、]+/).map((x) => x.trim()).filter(Boolean),
  };
  if (isInactivePlanOwner(firstTask.owner)) {
    $('taskMessage').textContent = '拆分会创建新任务，请选择可分配的负责人。';
    return;
  }
  const secondTask = {
    id: newId,
    title: `${baseTitle}(下)`,
    owner: firstTask.owner,
    milestone: firstTask.milestone,
    start: fromDay(secondStart),
    end: fromDay(e),
    deps: [firstTask.id],
    status: 'todo',
    progress: 0,
    actualStart: null,
    actualEnd: null,
  };
  const nextTasks = [];
  for (const t of base.data.tasks) {
    if (t.id === firstTask.id) {
      nextTasks.push(firstTask, secondTask);
    } else {
      const nextDeps = (t.deps || []).map((d) => (d === firstTask.id ? secondTask.id : d));
      nextTasks.push({ ...t, deps: nextDeps });
    }
  }
  try {
    const ok = await saveFullPlan(base, { ...base.data, tasks: nextTasks }, reason, $('taskMessage'), isCurrent, Boolean($('planForceOverrideClaims')?.checked));
    if (!ok) return;
    $('taskDialog').close?.();
    selected = secondTask.id;
    await refresh();
  } catch { if (isCurrent()) $('taskMessage').textContent = '拆分失败，无法连接服务'; }
});

$('closeMilestone').addEventListener('click', () => $('milestoneDialog').close?.());
$('milestoneDialog').addEventListener('close', () => { if (!$('milestoneDialog').open) milestoneEditBase = null; });
$('milestoneForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const base = milestoneEditBase;
  const isCurrent = () => milestoneEditBase === base;
  if (!last || !base || base.epoch !== workspaceEpoch) return;
  const id = $('msIdInput').value.trim();
  const name = $('msNameInput').value.trim();
  const due = $('msDueInput').value;
  const reason = $('msReasonInput').value.trim();
  const nextMilestones = [...base.data.milestones, { id, name, due }];
  try {
    const ok = await saveFullPlan(base, { ...base.data, milestones: nextMilestones }, reason, $('milestoneMessage'), isCurrent);
    if (!ok) return;
    $('milestoneDialog').close?.();
    await refresh();
  } catch { if (isCurrent()) $('milestoneMessage').textContent = '保存失败，无法连接服务'; }
});

// 多项目工作区切换与注册 (T-22)
function syncProjectOptions(registry) {
  defaultProjectId = registry.default || 'default';
  registeredProjects = registry.projects;
  const select = $('projectSelect');
  const options = registry.projects.map(p => {
    const progress = typeof p.overall === 'number' ? `${Math.round(p.overall)}%` : '';
    const state = Object.hasOwn(PROJECT_HEALTH_LABELS, p.health) ? p.health : 'unavailable';
    const label = progress ? `${p.name} · ${progress}` : p.name;
    return `<option value="${esc(p.id)}" data-health="${state}" data-label="${esc(label)}" data-search-label="${esc(p.name)}">${esc(label)} · ${PROJECT_HEALTH_LABELS[state]}</option>`;
  }).join('');
  if (select.innerHTML !== options) select.innerHTML = options;
  select.value = selectedProjectId();
  syncSearchPicker(select);
  const current = selectedProjectId();
  if ($('setDefaultProjectBtn')) $('setDefaultProjectBtn').disabled = !registry.projects.length || current === defaultProjectId;
  if ($('removeProjectBtn')) $('removeProjectBtn').disabled = registry.projects.length <= 1;
  commandPalette?.refresh();
}

async function refreshProjects() {
  const sequence = ++projectsSequence;
  try {
    const res = await (await fetch('/api/projects')).json();
    if (sequence !== projectsSequence || !Array.isArray(res.projects)) return;
    syncDemoBanner(res.demoMode, res.demoLang);
    syncProjectOptions(res);
    void refreshOrphanProjects();
  } catch { /* 单项目回退 */ }
}

function renderOrphanProjectsBanner() {
  const banner = $('orphanProjectsBanner');
  if (!banner) return;
  if (!orphanProjects.length) {
    banner.hidden = true;
    banner.innerHTML = '';
    return;
  }
  banner.hidden = false;
  const items = orphanProjects.map((item) => `
    <span class="orphan-project-item">
      <strong>${esc(item.name)}</strong>
      <small class="empty">${item.milestoneCount} 阶段 · ${item.taskCount} 任务</small>
      <button type="button" class="btn-sm" data-recover-orphan="${esc(item.slug)}"${orphanRecoverBusy ? ' disabled' : ''}>一键恢复</button>
    </span>
  `).join('');
  renderMarkup(banner, `
    <div class="orphan-projects-head">
      <span>发现 ${orphanProjects.length} 个未注册的本机托管计划</span>
      <div class="orphan-projects-list">${items}</div>
    </div>
  `);
}

async function refreshOrphanProjects() {
  try {
    const response = await fetch('/api/projects/orphans');
    if (!response?.ok) return;
    const data = await response.json();
    orphanProjects = Array.isArray(data?.orphans) ? data.orphans : [];
    renderOrphanProjectsBanner();
  } catch { /* 旧服务端或离线环境静默跳过 */ }
}

async function recoverOrphanManagedProject(slug) {
  if (!slug || orphanRecoverBusy) return;
  orphanRecoverBusy = true;
  renderOrphanProjectsBanner();
  try {
    const response = await fetch('/api/projects/recover-managed', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ slug }),
    });
    const result = await response.json();
    if (!response.ok || !result?.project) {
      throw new Error(result?.message || '恢复托管项目失败');
    }
    const select = $('projectSelect');
    if (select && ![...select.options].some(({ value }) => value === result.project.id)) {
      select.add(new Option(result.project.name, result.project.id));
    }
    if (select) select.value = result.project.id;
    orphanProjects = orphanProjects.filter((item) => item.slug !== slug);
    renderOrphanProjectsBanner();
    void refreshProjects();
    await switchProject(result.project.id);
  } catch (err) {
    showErrors([err?.message || '恢复托管项目失败']);
  } finally {
    orphanRecoverBusy = false;
    renderOrphanProjectsBanner();
  }
}

$('orphanProjectsBanner')?.addEventListener('click', (event) => {
  const btn = event.target?.closest?.('[data-recover-orphan]');
  if (!btn) return;
  void recoverOrphanManagedProject(btn.dataset.recoverOrphan);
});

function bindEventsStream() {
  if (typeof EventSource === 'undefined') return;
  try { eventSource?.close?.(); } catch { /* 忽略 */ }
  eventSource = new EventSource(apiUrl('/api/events'));
  let connected = false;
  eventSource.addEventListener('plan-change', (ev) => {
    if (ev?.data === 'connected') return;
    void refresh({ fromSse: true });
  });
  if ('onopen' in eventSource) {
    eventSource.onopen = () => {
      if (connected) void refresh({ fromSse: true });
      connected = true;
    };
    eventSource.addEventListener('update-pending', (ev) => {
      let payload = {};
      try { payload = ev?.data ? JSON.parse(ev.data) : {}; } catch { /* 忽略 */ }
      wbsTable?.flush();
      if (wbsDirty()) {
        wbsDraft.persist();
        wbsNotice = '更新待安装，请先保存草稿';
        wbsTable?.render();
        toastHost.push({ kind: 'update-pending', tone: 'warn', title: t('更新待安装，请先保存草稿') });
      }
      desktopUpdate?.handleUpdatePending?.(payload);
    });
  }
}

function setPlanAvailable(available) {
  const isWritable = available && !isTimeMachine;
  for (const id of ['plannerMode', 'timelineFocusPlanner', 'syncGit', 'simEnabled', 'simTask', 'simDays', 'simApply', 'simReset',
    'exportCsvBtn', 'exportMarkdown', 'exportSvg', 'copySummary', 'pushReportBtn', 'saveSnapshot', 'snapshots', 'compareSnapshot', 'pushRisksBtn',
    'manageOwnersBtn', 'refreshClaimsBtn']) {
    if ($(id)) $(id).disabled = !isWritable;
  }
  if ($('burndownScope')) $('burndownScope').disabled = !available;
  m5Panels.setAvailable(isWritable ? last : null);
  archivePanel.setAvailable(isWritable ? last : null);
  commandPalette?.refresh();
}

function clearPlan() {
  ownerPanel.close();
  if (isTimeMachine) exitTimeMachine(false);
  historyRequest++;
  historyCommits = [];
  historyCache.clear();
  baselinePlanData = null;
  claimsSnapshot = null;
  claimsFetchFailed = false;
  claimsSequence++;
  decisionsSnapshot = { decisions: [], summary: { pending: 0, resolved: 0, total: 0 } };
  prevDecisionsSnapshot = null;
  decisionsSequence++;
  activeDecisionId = null;
  if ($('decisionDialog')?.open) $('decisionDialog').close?.();
  renderDecisionHud();
  lastNotifiedProjectId = null;
  prevTaskSnapshot = null;
  prevClaimsSnapshot = null;
  recentExternalDoneIds = new Set();
  toastHost.clear();
  kanbanStackStatus = null;
  loadMemberInitialized = false;
  expandedLoadMembers.clear();
  milestonePage = 1;
  if ($('milestoneSearch')) $('milestoneSearch').value = '';
  if ($('kanbanStackDialog')?.open) $('kanbanStackDialog').close();
  showKanbanNotice('');
  last = null;
  wbsTable?.render();
  resetPlanGesture();
  planConfirmation = null;
  syncGitPending = null;
  selected = null;
  inspectorPanel.resetHistory();
  inspectorPanel.render();
  editingTask = taskEditBase = milestoneEditBase = null;
  todayActionOwners = [];
  if ($('claimsLiveEvents')) {
    $('claimsLiveEvents').hidden = true;
    $('claimsLiveEvents').open = false;
  }
  for (const id of ['taskDialog', 'milestoneDialog', 'planEditDialog', 'handoffDialog', 'claimActionDialog', 'syncGitDialog', 'archiveDialog']) if ($(id)?.open) $(id).close();
  for (const id of ['kpis', 'gctrl', 'timelineActions', 'timelineOptions', 'timelineRange', 'gantt', 'milestones', 'risks', 'load', 'burndownSummary',
    'burndownChart', 'snapshots', 'simTask', 'simResult', 'snapshotResult', 'reportMessage', 'webhookStatus', 'planGestureMessage', 'followUpTasks', 'todayFollowList', 'todayReadyList',
    'claimsLiveBody', 'claimsLiveEventList', 'ownerRosterList', 'planOwnerList']) {
    if ($(id)) {
      $(id).innerHTML = '';
      renderedMarkup.delete($(id));
    }
  }
  for (const id of ['project', 'overviewProject', 'pill', 'riskCount', 'todayFollowCount', 'todayReadyCount', 'claimsLiveNotice']) if ($(id)) $(id).textContent = '';
  if ($('pill')) $('pill').className = 'pill';
  $('taskFilters').hidden = $('follow-up').hidden = true;
  setPlanAvailable(false);
}

async function ensureBaselinePlan() {
  if (baselinePlanData) return baselinePlanData;
  const base = last;
  if (!base) return null;
  const sameWorkspace = () => last && base.epoch === workspaceEpoch && last.projectId === base.projectId;
  try {
    const res = await (await fetch(apiUrl('/api/history', base.projectId))).json();
    if (!sameWorkspace()) return null;
    if (res.commits && res.commits.length) {
      const firstCommit = res.commits[0];
      let cached = historyCache.get(firstCommit.hash);
      if (!cached) {
        cached = await (await fetch(apiUrl(`/api/history?rev=${encodeURIComponent(firstCommit.hash)}`, base.projectId))).json();
        if (!sameWorkspace()) return null;
        if (cached?.data) historyCache.set(firstCommit.hash, cached);
      }
      if (cached?.data) {
        baselinePlanData = cached.data;
        return baselinePlanData;
      }
    }
  } catch { /* 忽略 */ }
  return null;
}

async function enterTimeMachine() {
  if (isTimeMachine || !last) return;
  const base = last;
  const sequence = ++historyRequest;
  try {
    const res = await (await fetch(apiUrl('/api/history?frames=1', base.projectId))).json();
    if (!last || sequence !== historyRequest || base.epoch !== workspaceEpoch || last.projectId !== base.projectId) return;
    if (!res.commits || !res.commits.length) {
      if ($('planGestureMessage')) $('planGestureMessage').textContent = '当前项目暂无有效的 Git 历史计划快照';
      return;
    }
    isTimeMachine = true;
    inspectorPanel.resetHistory();
    inspectorPanel.render();
    ownerPanel.close();
    if ($('decisionDialog')?.open) $('decisionDialog').close?.();
    renderDecisionHud();
    resetPlanGesture();
    syncGitPending = null;
    for (const id of ['taskDialog', 'milestoneDialog', 'planEditDialog', 'webhookDialog', 'syncGitDialog', 'archiveDialog']) if ($(id)?.open) $(id).close();
    editingTask = taskEditBase = milestoneEditBase = planConfirmation = null;
    historyCommits = res.commits;
    for (const [hash, frame] of Object.entries(res.frames || {})) historyCache.set(hash, frame);
    liveBackup = { ...last, data: structuredClone(last.data) };
    if ($('timeMachineBar')) $('timeMachineBar').hidden = false;
    if ($('tmBanner')) $('tmBanner').hidden = false;
    const slider = $('tmSlider');
    if (slider) {
      slider.min = 0;
      slider.max = historyCommits.length - 1;
      currentFrameIndex = 0;
      slider.value = currentFrameIndex;
    }
    setPlanAvailable(false);
    await loadHistoryFrame(currentFrameIndex);
  } catch (err) {
    if (sequence === historyRequest && $('planGestureMessage')) $('planGestureMessage').textContent = '加载 Git 历史失败：' + (err.message || err);
  }
}

function exitTimeMachine(restore = true) {
  if (!isTimeMachine) return;
  stopPlay();
  isTimeMachine = false;
  inspectorPanel.resetHistory();
  historyRequest++;
  historyFetch?.abort();
  historyFetch = null;
  if (historySliderFrame !== null) cancelAnimationFrame(historySliderFrame);
  historySliderFrame = null;
  clearTimeout(historySeekTimer);
  historySeekTimer = null;
  if ($('timeMachineBar')) $('timeMachineBar').hidden = true;
  if ($('tmBanner')) $('tmBanner').hidden = true;
  if (liveBackup) {
    last = liveBackup;
    liveBackup = null;
  }
  if (restore) {
    setPlanAvailable(true);
    renderDecisionHud();
    renderAll(false);
    void refreshClaims();
    void refreshDecisions();
  }
}

async function loadHistoryFrame(index) {
  if (!isTimeMachine || !historyCommits[index] || !liveBackup) return;
  const base = liveBackup;
  const sequence = ++historyRequest;
  currentFrameIndex = index;
  const commit = historyCommits[index];
  if ($('tmSlider')) $('tmSlider').value = index;
  historyFetch?.abort();
  historyFetch = null;

  let cached = historyCache.get(commit.hash);
  if (!cached) {
    const controller = new AbortController();
    historyFetch = controller;
    try {
      const res = await (await fetch(apiUrl(`/api/history?rev=${encodeURIComponent(commit.hash)}`, base.projectId), { signal: controller.signal })).json();
      if (!controller.signal.aborted && isTimeMachine && base.epoch === workspaceEpoch && res.data) {
        cached = res;
        historyCache.set(commit.hash, cached);
      }
    } catch { /* A later slider position can cancel the read. */ }
    finally { if (historyFetch === controller) historyFetch = null; }
  }
  if (!isTimeMachine || sequence !== historyRequest || base.epoch !== workspaceEpoch) return;
  if (!cached?.data) {
    $('tmFrameInfo').textContent = `无法加载快照 ${commit.shortHash}，请重试`;
    return;
  }
  if ($('tmBannerCommit')) $('tmBannerCommit').textContent = `${commit.shortHash} (${commit.date}) - ${commit.subject}`;
  if ($('tmFrameInfo')) {
    const sizeWarn = liveBackup?.archiveMeta?.largePlanWarning
      ? ' · <span class="tm-archive-tip">计划体积较大，建议归档早期已完成阶段以恢复全量预加载</span>'
      : '';
    $('tmFrameInfo').innerHTML = `<span class="tm-badge">${esc(commit.shortHash)}</span>
      <b>${esc(commit.date)}</b> · ${esc(commit.author)} · ${esc(commit.subject)} ·
      当时进度: <b>${Math.round(commit.overall)}%</b> (${commit.doneCount}/${commit.taskCount} 项完成)${sizeWarn}`;
  }

  const frameDate = commit.date;
  const m = compute(cached.data, frameDate);
  last = {
    projectId: base.projectId,
    epoch: workspaceEpoch,
    data: cached.data,
    acceptanceByTask: cached.acceptanceByTask || {},
    revision: commit.hash,
    commits: {},
    m,
    isHistory: true,
  };
  commandPalette?.refresh();
  renderAll(false);
}

function togglePlay() {
  if (isPlaying) stopPlay();
  else startPlay();
}

function startPlay() {
  if (isPlaying || !historyCommits.length) return;
  isPlaying = true;
  if ($('tmPlayPause')) $('tmPlayPause').textContent = '⏸ 暂停';
  if (currentFrameIndex >= historyCommits.length - 1) {
    currentFrameIndex = -1;
  }
  stepPlay();
}

function stepPlay() {
  if (!isPlaying) return;
  const speed = Number($('tmSpeed')?.value || 1);
  const interval = speed === 2 ? 750 : 1500;
  playTimer = setTimeout(async () => {
    if (!isPlaying) return;
    if (currentFrameIndex < historyCommits.length - 1) {
      await loadHistoryFrame(currentFrameIndex + 1);
      stepPlay();
    } else {
      stopPlay();
    }
  }, interval);
}

function stopPlay() {
  isPlaying = false;
  if (playTimer) { clearTimeout(playTimer); playTimer = null; }
  if ($('tmPlayPause')) $('tmPlayPause').textContent = '▶ 播放';
}

async function switchProject(projectId) {
  wbsTable?.flush();
  if (projectId !== wbsProject && (wbsBusy || (wbsDirty() && globalThis.confirm?.(t('有未保存的规划表变更，仍要切换项目吗？')) === false))) {
    if ($('projectSelect')) $('projectSelect').value = last?.projectId || selectedProjectId();
    return false;
  }
  closeSearchPicker();
  pendingTaskLink = null;
  scrollToDeliveries = false;
  showTaskLinkNotice('');
  if (globalThis.location) {
    const url = new URL(location.href);
    url.searchParams.set('project', projectId);
    url.searchParams.delete('task');
    if (portfolioActive || teamActive) {
      url.hash = '#overview';
      history.pushState(null, '', url);
      updateWorkspaceNav();
      $('overview').scrollIntoView?.({ block: 'start' });
    } else history.replaceState(null, '', url);
  }
  currentProjectId = projectId;
  lastPlanHasGit = null;
  if ($('emptyOnboarding')) $('emptyOnboarding').hidden = true;
  $('singleProjectView')?.classList?.remove?.('is-empty-plan');
  workspaceEpoch++;
  wbsDraft = null;
  wbsProject = null;
  wbsCalendar = undefined;
  wbsRecovering = false;
  wbsNotice = '';
  wbsTable?.render();
  loadedFiltersProjectId = null;
  setTaskFilters(readSavedFilters(projectId), { persist: false });
  clearPlan();
  delays = {};
  $('simDays').value = 0;
  $('burndownScope').value = 'all';
  $('updated').textContent = '正在加载项目计划…';
  showErrors([]);
  bindEventsStream();
  await refresh();
  return true;
}

$('projectSelect').addEventListener('change', () => switchProject($('projectSelect').value));

async function handleSetDefaultProject(projectId = selectedProjectId()) {
  if (!projectId) return;
  const res = await fetch('/api/projects/default', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: projectId }),
  });
  const body = await res.json();
  if (!res.ok) throw new Error(body.message || body.error || '设置默认项目失败');
  syncProjectOptions(body);
  void portfolio.refresh?.();
}

async function handleRemoveProject(projectId = selectedProjectId(), name = '') {
  if (!projectId) return;
  const label = name || projectId;
  const ok = typeof globalThis.confirm === 'function'
    ? globalThis.confirm(`确认从工作区移除项目「${label}」吗？\n\n仅取消驾驶舱注册，不会删除磁盘上的任何项目文件。`)
    : true;
  if (!ok) return;
  const res = await fetch('/api/projects/remove', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: projectId }),
  });
  const body = await res.json();
  if (!res.ok) throw new Error(body.message || body.error || '移除项目失败');
  syncProjectOptions(body);
  void portfolio.refresh?.();
  if (currentProjectId === projectId || selectedProjectId() !== currentProjectId) {
    await switchProject(body.default || body.projects[0]?.id || 'default');
  }
}

$('setDefaultProjectBtn')?.addEventListener('click', () => {
  handleSetDefaultProject(selectedProjectId()).catch((err) => showErrors([err.message || '设置默认项目失败']));
});
$('removeProjectBtn')?.addEventListener('click', () => {
  const select = $('projectSelect');
  const opt = [...(select?.options || [])].find((o) => o.value === selectedProjectId());
  const label = opt?.dataset?.searchLabel || opt?.textContent || selectedProjectId();
  handleRemoveProject(selectedProjectId(), label).catch((err) => showErrors([err.message || '移除项目失败']));
});

const projectWizard = bindProjectWizard($, async (project, { blank = false } = {}) => {
  const select = $('projectSelect');
  if (![...select.options].some(({ value }) => value === project.id)) select.add(new Option(project.name, project.id));
  select.value = project.id;
  void refreshProjects();
  if (await switchProject(project.id) && blank) {
    setTimelineMode('wbs');
    $('timeline')?.scrollIntoView?.({ block: 'start' });
  }
});

const planImport = installPlanImport({
  $,
  getLive: () => (!isTimeMachine && last?.epoch === workspaceEpoch ? last : null),
  getCalendar: () => wbsCalendar || null,
  isDemoMode: () => demoModeActive,
  today: todayLocal,
  downloadFile,
  async onCreatedProject(project) {
    const select = $('projectSelect');
    if (select && ![...(select.options || [])].some(({ value }) => value === project.id)) {
      select.add?.(new Option(project.name, project.id));
    }
    if (select) select.value = project.id;
    void refreshProjects();
    if (await switchProject(project.id)) {
      setTimelineMode('wbs');
      $('timeline')?.scrollIntoView?.({ block: 'start' });
    }
  },
  onAppendToDraft(mergedPlan, { importedCount = 0 } = {}) {
    if (!last || isTimeMachine) return;
    if (!wbsDraft || wbsProject !== last.projectId) syncWbsDraft(last);
    if (!wbsDraft) return;
    wbsRecovering = false;
    wbsDraft.importPlan(mergedPlan);
    wbsNotice = importedCount ? `已导入 ${importedCount} 项任务到规划表草稿，确认后点击保存计划` : '已合入规划表草稿，确认后点击保存计划';
    onWbsChange();
    ensureTimelineView();
    setTimelineMode('wbs');
    wbsTable?.render();
    $('timeline')?.scrollIntoView?.({ block: 'start' });
  },
});

$('openImportBtn')?.addEventListener('click', () => {
  planImport?.open({ tab: 'file' });
});

function showOnboardingNotice(text) {
  const el = $('onboardingActionNotice');
  if (!el) return;
  el.textContent = text ? t(text) : '';
  el.hidden = !text;
}

function triggerImportEntry(tab) {
  let handled = false;
  if (typeof CustomEvent === 'function' && typeof globalThis.dispatchEvent === 'function') {
    const ev = new CustomEvent('cockpit:open-import', { detail: { tab }, cancelable: true });
    handled = !globalThis.dispatchEvent(ev);
  }
  if (!handled) {
    showOnboardingNotice(tab === 'outline'
      ? '会议纪要大纲导入入口已就绪，可先点击「从空白规划表开始」或「关联已有本地目录」起盘。'
      : 'Excel / CSV 导入入口已就绪，可先点击「从空白规划表开始」或「关联已有本地目录」起盘。');
  }
}

$('onboardBlankBtn')?.addEventListener('click', () => {
  showOnboardingNotice('');
  projectWizard.openManaged();
});
$('onboardImportBtn')?.addEventListener('click', () => triggerImportEntry('file'));
$('onboardOutlineBtn')?.addEventListener('click', () => triggerImportEntry('outline'));
$('onboardLinkBtn')?.addEventListener('click', () => {
  showOnboardingNotice('');
  projectWizard.openLinkFolder();
});

function activeClaimsCount() {
  return Number(claimsSnapshot?.summary?.active || 0);
}

function applyWorkspaceMode(nextMode, { persist = false, projectId = last?.projectId || selectedProjectId() } = {}) {
  const normalized = normalizeWorkspaceMode(nextMode) || 'dev';
  workspaceMode = normalized;
  if (persist && projectId) {
    saveWorkspaceMode(projectId, normalized);
  }
  const isBusiness = workspaceMode === 'business';
  if (document?.body?.dataset) document.body.dataset.workspaceMode = workspaceMode;
  const businessBtn = $('modeBusinessBtn');
  const devBtn = $('modeDevBtn');
  if (businessBtn) {
    businessBtn.classList?.toggle?.('on', isBusiness);
    businessBtn.setAttribute?.('aria-pressed', String(isBusiness));
  }
  if (devBtn) {
    devBtn.classList?.toggle?.('on', !isBusiness);
    devBtn.setAttribute?.('aria-pressed', String(!isBusiness));
  }
  const workspaceViewActive = portfolioActive || teamActive;
  if ($('workspaceModeSwitch')) $('workspaceModeSwitch').hidden = workspaceViewActive;
  if ($('syncGit')) $('syncGit').hidden = workspaceViewActive || isBusiness;
  if ($('integrations')) $('integrations').hidden = isBusiness;
  if ($('claimsLiveCard')) $('claimsLiveCard').hidden = isBusiness && activeClaimsCount() === 0;
  if ($('capacityStoryPointsTh')) $('capacityStoryPointsTh').hidden = isBusiness;
  if ($('taskActorRow')) $('taskActorRow').hidden = isCreatingTask || isBusiness;
  if ($('planForceOverrideClaimsRow') && isBusiness) $('planForceOverrideClaimsRow').hidden = true;
  if ($('planForceOverrideClaims') && isBusiness) $('planForceOverrideClaims').checked = false;
  if ($('planEditForceClaimsRow') && isBusiness) $('planEditForceClaimsRow').hidden = true;
  if ($('planEditForceClaims') && isBusiness) $('planEditForceClaims').checked = false;
  if ($('taskIssue') && isBusiness) $('taskIssue').hidden = true;
  const agentPresetBtn = document?.querySelector?.('#teamPresetFilters [data-team-preset="agent"]');
  if (agentPresetBtn) agentPresetBtn.hidden = isBusiness;
  if ($('manageOwnersBtn')) $('manageOwnersBtn').textContent = isBusiness ? '管理成员' : '管理团队与智能体';
  if ($('capacityCardTitle')) $('capacityCardTitle').textContent = isBusiness ? '工作日历与工时' : '工时与预估核算';
  renderDecisionHud();
  wbsTable?.render();
  if (getLocale() === 'en' && document?.body) translateDomTree(document.body, 'en');
}

function syncWorkspaceModeForProject(projectId = last?.projectId || selectedProjectId()) {
  const savedMode = readSavedWorkspaceMode(projectId);
  const resolved = detectWorkspaceMode({
    hasGit: lastPlanHasGit === true,
    activeClaimCount: activeClaimsCount(),
    pendingDecisionCount: Number(decisionsSnapshot?.summary?.pending || 0),
    savedMode,
  });
  applyWorkspaceMode(resolved, { persist: false, projectId });
}

$('workspaceModeSwitch')?.addEventListener('click', (event) => {
  const btn = event.target?.closest?.('[data-workspace-mode]');
  if (!btn) return;
  const mode = normalizeWorkspaceMode(btn.dataset?.workspaceMode);
  if (!mode) return;
  applyWorkspaceMode(mode, { persist: true, projectId: last?.projectId || selectedProjectId() });
});

// Webhook 预警渠道配置与一键推送 (T-24)
function renderWebhookDraft() {
  if (!webhookChannelsDraft.length) {
    $('webhookList').innerHTML = '<div class="empty">暂未配置渠道，点击下方「+ 添加渠道」新增。</div>';
    return;
  }
  $('webhookList').innerHTML = webhookChannelsDraft.map((ch, idx) => `
    <div class="webhook-item" data-wh-idx="${idx}">
      <div class="webhook-row">
        <input type="text" data-wh-field="name" value="${esc(ch.name)}" placeholder="渠道名称，如 研发群机器人" required>
        <select data-wh-field="type">
          <option value="feishu" ${ch.type === 'feishu' ? 'selected' : ''}>飞书</option>
          <option value="dingtalk" ${ch.type === 'dingtalk' ? 'selected' : ''}>钉钉</option>
          <option value="wecom" ${ch.type === 'wecom' ? 'selected' : ''}>企业微信</option>
          <option value="generic" ${ch.type === 'generic' ? 'selected' : ''}>通用 JSON</option>
        </select>
        <button type="button" data-wh-remove="${idx}">删除</button>
      </div>
      <div class="webhook-row">
        <input type="url" data-wh-field="url" value="${esc(ch.url || '')}" placeholder="${ch.configured ? '已配置密钥 URL（留空保持不变）' : 'https:// 公网 Webhook 地址'}">
      </div>
      <div class="webhook-row">
        <label><input type="checkbox" data-wh-field="enabled" ${ch.enabled ? 'checked' : ''}> 启用渠道</label>
        <label><input type="checkbox" data-wh-field="autoAlert" ${ch.autoAlert ? 'checked' : ''}> 新增红色高危风险时自动推送</label>
      </div>
      <fieldset class="webhook-row">
        <legend>允许发送的项目（未选择时不发送）</legend>
        ${webhookProjects.map(({ id, name }) => `<label><input type="checkbox" data-wh-project value="${esc(id)}" ${ch.projects?.includes(id) ? 'checked' : ''}> ${esc(name)}（${esc(id)}）</label>`).join('')}
      </fieldset>
    </div>`).join('');
}

function syncWebhookDraftFromDom() {
  document.querySelectorAll('#webhookList .webhook-item').forEach((row) => {
    const idx = Number(row.dataset.whIdx);
    const item = webhookChannelsDraft[idx];
    if (!item) return;
    item.name = row.querySelector('[data-wh-field="name"]').value.trim();
    item.type = row.querySelector('[data-wh-field="type"]').value;
    item.url = row.querySelector('[data-wh-field="url"]').value.trim();
    item.enabled = row.querySelector('[data-wh-field="enabled"]').checked;
    item.autoAlert = row.querySelector('[data-wh-field="autoAlert"]').checked;
    item.projects = [...row.querySelectorAll('[data-wh-project]:checked')].map((input) => input.value);
  });
}

$('configWebhookBtn').addEventListener('click', async () => {
  if (isTimeMachine) return;
  $('webhookDialogMsg').textContent = '';
  try {
    const [config, registry] = await Promise.all([fetch('/api/webhooks'), fetch('/api/projects')]);
    if (isTimeMachine) return;
    if (!config.ok || !registry.ok) throw new Error();
    const [{ channels }, { projects }] = await Promise.all([config.json(), registry.json()]);
    if (!Array.isArray(channels) || !Array.isArray(projects)) throw new Error();
    webhookProjects = projects;
    webhookChannelsDraft = channels.map((channel) => ({ ...channel }));
    renderWebhookDraft();
    if (!$('webhookDialog').open) $('webhookDialog').showModal?.();
  } catch { $('webhookStatus').textContent = '无法读取渠道或项目列表，请重试'; }
});

$('addWebhookChannelBtn').addEventListener('click', () => {
  syncWebhookDraftFromDom();
  webhookChannelsDraft.push({
    id: `ch-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
    name: `通知渠道 ${webhookChannelsDraft.length + 1}`,
    type: 'feishu',
    url: '',
    configured: false,
    enabled: true,
    autoAlert: true,
    projects: [],
  });
  renderWebhookDraft();
});

$('webhookList').addEventListener('click', (e) => {
  const rm = e.target.closest('[data-wh-remove]');
  if (!rm) return;
  syncWebhookDraftFromDom();
  webhookChannelsDraft.splice(Number(rm.dataset.whRemove), 1);
  renderWebhookDraft();
});

$('closeWebhook').addEventListener('click', () => $('webhookDialog').close?.());
$('webhookForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  syncWebhookDraftFromDom();
  try {
    const response = await fetch('/api/webhooks', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ channels: webhookChannelsDraft }),
    });
    const result = await response.json();
    if (!response.ok) { $('webhookDialogMsg').textContent = result.message || '保存失败'; return; }
    $('webhookDialog').close?.();
    $('webhookStatus').textContent = `已保存 ${result.channels.length} 个通知渠道`;
  } catch { $('webhookDialogMsg').textContent = '无法连接服务'; }
});

async function triggerNotify(mode, statusEl) {
  if (!last || isTimeMachine) return;
  const { epoch, projectId } = last;
  statusEl.textContent = '正在推送…';
  try {
    const response = await fetch(apiUrl('/api/notify', projectId), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ channelId: 'all', mode }),
    });
    const result = await response.json();
    if (!last || epoch !== workspaceEpoch) return;
    if (!response.ok) { statusEl.textContent = result.message || '推送失败'; return; }
    if (!result.results?.length) { statusEl.textContent = '当前项目没有可用渠道，请在「配置渠道」中授权该项目'; return; }
    const sent = result.results.filter((r) => r.status === 'sent').length;
    statusEl.textContent = `推送完成：成功 ${sent}/${result.results.length} 个渠道`;
  } catch { if (last && epoch === workspaceEpoch) statusEl.textContent = '推送请求失败'; }
}

$('pushRisksBtn').addEventListener('click', () => triggerNotify('risks', $('webhookStatus')));
$('pushReportBtn').addEventListener('click', () => triggerNotify('report', $('reportMessage')));

$('today').value = (!pendingTaskLink && pageSearch.get('today')) || todayLocal();
if (!$('today').value) $('today').value = todayLocal();
$('today').addEventListener('change', refresh);
$('reset').addEventListener('click', () => { $('today').value = todayLocal(); refresh(); });
function renderSyncGitPreview(result) {
  const changes = Array.isArray(result?.changes) ? result.changes : [];
  const skipped = Array.isArray(result?.skippedLockedTasks) ? result.skippedLockedTasks : [];
  const matched = Number(result?.matchedCommits ?? 0);
  const titleById = new Map((last?.data?.tasks || []).map((t) => [t.id, t.title || '']));

  if ($('syncGitSummary')) {
    $('syncGitSummary').textContent = `扫描最近 200 条提交，命中 ${matched} 条任务提交，预计更新 ${changes.length} 项任务`
      + (skipped.length ? `，跳过 ${skipped.length} 项活跃认领任务` : '');
  }

  const bodyEl = $('syncGitBody');
  if (!bodyEl) return;

  const sections = [];
  if (changes.length > 0) {
    sections.push(`<div class="sync-git-list">${changes.map((item) => {
      const beforeStatus = STATUS[item.before?.status] || item.before?.status || '';
      const afterStatus = STATUS[item.after?.status] || item.after?.status || '';
      const dateChanges = [];
      if ((item.before?.actualStart ?? null) !== (item.after?.actualStart ?? null)) {
        dateChanges.push(`实际开始：${item.before?.actualStart || '—'} → ${item.after?.actualStart || '—'}`);
      }
      if ((item.before?.actualEnd ?? null) !== (item.after?.actualEnd ?? null)) {
        dateChanges.push(`实际结束：${item.before?.actualEnd || '—'} → ${item.after?.actualEnd || '—'}`);
      }
      const commits = Array.isArray(item.commits) ? item.commits : [];
      const shownCommits = commits.slice(-3);
      const extraCount = commits.length - shownCommits.length;
      const commitHtml = shownCommits.length
        ? `<ul class="sync-git-commits">${shownCommits.map((c) => `<li><code>${esc(c.hash)}</code> ${esc(c.date)} ${esc(c.subject)}</li>`).join('')}${extraCount > 0 ? `<li class="sync-git-commits-more">另有 ${extraCount} 条相关提交</li>` : ''}</ul>`
        : '';
      return `
        <div class="sync-git-item">
          <div class="sync-git-item-head">
            <span class="sync-git-task"><code>${esc(item.id)}</code> <strong>${esc(item.title || titleById.get(item.id) || '')}</strong></span>
            <span class="sync-git-diff">
              <span class="sync-git-before">${esc(beforeStatus)} ${item.before?.progress ?? 0}%</span>
              <span class="sync-git-arrow">→</span>
              <span class="sync-git-after">${esc(afterStatus)} ${item.after?.progress ?? 0}%</span>
            </span>
          </div>
          ${dateChanges.length ? `<div class="sync-git-dates">${dateChanges.map(esc).join(' · ')}</div>` : ''}
          ${commitHtml}
        </div>
      `;
    }).join('')}</div>`);
  } else {
    let emptyMsg = '最近 200 条 Git 提交中未识别到当前计划的任务编号（如 T-1）。';
    if (skipped.length > 0) {
      emptyMsg = '命中的提交对应任务当前均持有活跃认领，已自动跳过，无待写入变更。';
    } else if (matched > 0) {
      emptyMsg = '已扫描最近 200 条提交，当前 plan/plan.md 进度已是最新，无需更新。';
    }
    sections.push(`
      <div class="sync-git-empty">
        <p>${esc(emptyMsg)}</p>
        <p class="sync-git-hint">Commit 写法示例：<code>T-3 60%</code> · <code>done T-3</code> · <code>blocked T-3</code> · <code>feat(T-3): ...</code></p>
      </div>
    `);
  }

  if (skipped.length > 0) {
    sections.push(`
      <div class="sync-git-skipped">
        <strong>已跳过 ${skipped.length} 项活跃认领任务</strong>
        <ul>${skipped.map((item) => {
          const title = titleById.get(item.id);
          return `<li><code>${esc(item.id)}</code>${title ? ` ${esc(title)}` : ''}：由 ${esc(item.actor)} 持有活跃认领，将自动跳过以防覆盖</li>`;
        }).join('')}</ul>
      </div>
    `);
  }

  bodyEl.innerHTML = sections.join('');
}

function closeSyncGitDialog() {
  syncGitPending = null;
  if ($('syncGitDialog')?.open) $('syncGitDialog').close();
}

$('closeSyncGit')?.addEventListener('click', closeSyncGitDialog);
$('closeSyncGitTop')?.addEventListener('click', closeSyncGitDialog);
$('syncGitDialog')?.addEventListener('close', () => { syncGitPending = null; });

$('syncGit')?.addEventListener('click', async () => {
  if (!last || isTimeMachine) return;
  const { epoch, projectId } = last;
  syncGitPending = null;
  if ($('syncGitSummary')) $('syncGitSummary').textContent = '正在扫描最近 200 条 Git 提交…';
  if ($('syncGitBody')) $('syncGitBody').innerHTML = '<p class="empty">正在分析提交记录与当前计划差异，请稍候…</p>';
  if ($('syncGitStatus')) $('syncGitStatus').textContent = '';
  if ($('confirmSyncGit')) {
    $('confirmSyncGit').disabled = true;
    $('confirmSyncGit').textContent = '确认同步';
  }
  $('syncGitDialog')?.showModal?.();

  try {
    const r = await (await fetch(apiUrl('/api/sync-git?dryRun=1', projectId), { method: 'POST' })).json();
    if (!last || epoch !== workspaceEpoch) return;
    if (!r.ok) {
      if ($('syncGitSummary')) $('syncGitSummary').textContent = '扫描失败';
      if ($('syncGitBody')) $('syncGitBody').innerHTML = '';
      if ($('syncGitStatus')) $('syncGitStatus').textContent = `预览失败：${r.message || '未知错误'}`;
      return;
    }
    renderSyncGitPreview(r);
    const changeCount = Array.isArray(r.changes) ? r.changes.length : 0;
    if (changeCount > 0) {
      syncGitPending = { epoch, projectId, changeCount };
      if ($('confirmSyncGit')) {
        $('confirmSyncGit').disabled = false;
        $('confirmSyncGit').textContent = `确认同步（更新 ${changeCount} 项）`;
      }
    } else if ($('confirmSyncGit')) {
      $('confirmSyncGit').disabled = true;
      $('confirmSyncGit').textContent = '无待同步变更';
    }
  } catch {
    if (!last || epoch !== workspaceEpoch) return;
    if ($('syncGitSummary')) $('syncGitSummary').textContent = '扫描失败';
    if ($('syncGitBody')) $('syncGitBody').innerHTML = '';
    if ($('syncGitStatus')) $('syncGitStatus').textContent = '预览请求失败';
  }
});

$('confirmSyncGit')?.addEventListener('click', async () => {
  if (!last || isTimeMachine || !syncGitPending || syncGitBusy) return;
  if (syncGitPending.epoch !== workspaceEpoch || syncGitPending.projectId !== last.projectId) return;
  const { epoch, projectId, changeCount } = syncGitPending;
  const confirmBtn = $('confirmSyncGit');
  syncGitBusy = true;
  if (confirmBtn) {
    confirmBtn.disabled = true;
    confirmBtn.textContent = '同步中…';
  }
  if ($('syncGitStatus')) $('syncGitStatus').textContent = '';
  try {
    markLocalWrite();
    const r = await (await fetch(apiUrl('/api/sync-git', projectId), { method: 'POST' })).json();
    if (!last || epoch !== workspaceEpoch) return;
    if (!r.ok) {
      if ($('syncGitStatus')) $('syncGitStatus').textContent = `同步失败：${r.message || '未知错误'}`;
      if (confirmBtn) {
        confirmBtn.disabled = false;
        confirmBtn.textContent = `确认同步（更新 ${changeCount} 项）`;
      }
      return;
    }
    const changes = Array.isArray(r.changes) ? r.changes : [];
    const syncLabel = r.touched?.length ? `已同步: ${r.touched.join(', ')}` : 'Git 无新变更';
    toastHost.push({
      kind: 'git-sync',
      tone: 'done',
      title: changes.length ? `Git 同步完成（更新 ${changes.length} 项）` : 'Git 同步完成（无变更）',
      detail: changes.length
        ? changes.map((c) => `${c.id} ${STATUS[c.after?.status] || c.after?.status || ''} ${c.after?.progress ?? 0}%`).join(' · ')
        : '',
    });
    closeSyncGitDialog();
    await refresh();
    if (last && epoch === workspaceEpoch && $('updated')) $('updated').textContent = syncLabel;
  } catch {
    if (last && epoch === workspaceEpoch) {
      if ($('syncGitStatus')) $('syncGitStatus').textContent = '同步请求失败';
      if (confirmBtn) {
        confirmBtn.disabled = false;
        confirmBtn.textContent = `确认同步（更新 ${changeCount} 项）`;
      }
    }
  } finally {
    syncGitBusy = false;
  }
});

// 点击联动:风险项 / 甘特行 / 条带 / 里程碑 都带 data-id,再次点击取消选中
document.addEventListener('click', (e) => {
  if (inspectorPanel.handleDocumentClick(e)) return;
  const followUp = e.target.closest('[data-follow-task]');
  if (followUp && last) {
    revealTimelineItem(followUp.dataset.followTask);
    return;
  }
  const quickEdit = e.target.closest('[data-quick-edit]');
  if (quickEdit && last && !isTimeMachine) {
    const task = last.data.tasks.find((item) => item.id === quickEdit.dataset.quickEdit);
    if (task) openTaskModal(task, false);
    return;
  }
  if (e.target.closest('[data-cleanup-orphans]') && last && !isTimeMachine) {
    void (async () => {
      try {
        await callClaimsApi({ action: 'roster', cleanupOrphans: true });
        await refreshClaims();
      } catch (err) {
        if ($('claimsLiveNotice')) $('claimsLiveNotice').textContent = err.message || '清理孤儿租约失败';
      }
    })();
    return;
  }
  const evTab = e.target.closest('[data-event-tab]');
  if (evTab && last && claimsSnapshot && !isTimeMachine && !claimsFetchFailed) {
    liveEventTab = evTab.dataset.eventTab;
    renderClaimEvents(claimsSnapshot);
    return;
  }
  const link = e.target.closest('[data-unlink-from]');
  if (link && plannerMode && last) {
    openPlanConfirmation(last, { type: 'unlink', fromId: link.dataset.unlinkFrom, toId: link.dataset.unlinkTo });
    return;
  }
  const sc = e.target.closest('[data-scale]');
  if (sc) { scale = sc.dataset.scale; store.set('gantt.scale', scale); scrollToTodayNext = true; return renderAll(false); }
  const ac = e.target.closest('[data-act]');
  if (ac && last) {
    const act = ac.dataset.act;
    if (act === 'new-task') { openTaskModal(null, true); return; }
    if (act === 'new-milestone') {
      milestoneEditBase = { ...last };
      const activeMaxMs = last.data.milestones.reduce((max, ms) => {
        const match = /^M(\d+)$/.exec(ms.id);
        return match ? Math.max(max, Number(match[1])) : max;
      }, 0);
      const archivedMaxMs = Number(last.archiveMeta?.archivedMaxMilestoneIdNum || 0);
      const nextIdx = Math.max(activeMaxMs, archivedMaxMs) + 1;
      $('msIdInput').value = `M${nextIdx}`;
      $('msNameInput').value = '';
      $('msDueInput').value = last.m.today;
      $('msReasonInput').value = `新增里程碑 M${nextIdx}`;
      $('milestoneMessage').textContent = '';
      $('milestoneDialog').showModal?.();
      return;
    }
    const ids = last.data.milestones.map((x) => x.id);
    if (act === 'today') scrollToTodayNext = true;
    if (act === 'expand') collapsed.clear();
    if (act === 'collapse') collapsed = new Set(ids);
    if (act === 'collapse-done') return setCompletedMilestonesCollapsed(true);
    if (act === 'toggle-time-machine') {
      if (isTimeMachine) exitTimeMachine();
      else void enterTimeMachine();
      return;
    }
    saveCollapsed();
    return renderAll(false);
  }
  const tg = e.target.closest('[data-toggle]');
  if (tg) {
    const id = tg.dataset.toggle;
    collapsed.has(id) ? collapsed.delete(id) : collapsed.add(id);
    saveCollapsed();
    return renderAll(false);
  }
  // 第一次点击会重绘并替换行元素，浏览器可能不再派发 dblclick，因此在第二次点击时直接打开编辑弹窗。
  if (e.detail >= 2 && last && !isTimeMachine) {
    const row = e.target.closest('.lrow[data-id], .band[data-id], .kanban-card[data-id]');
    const task = row && last.data.tasks.find((item) => item.id === row.dataset?.id);
    if (task) { openTaskModal(task); return; }
  }
  const el = e.target.closest('[data-id]');
  if (!el) return;
  const fromSideList = Boolean(e.target.closest('#risks, #milestones, #capacityMetrics'));
  selected = selected === el.dataset.id ? null : el.dataset.id;
  // 选中的任务所在里程碑被折叠时自动展开
  const t = last?.data.tasks.find((x) => x.id === selected);
  if (t && !filterTasks([t], { ...taskFilters, today: last?.m?.today }).length) setTaskFilters();
  if (t && collapsed.has(t.milestone)) { collapsed.delete(t.milestone); saveCollapsed(); }
  if (fromSideList && selected) ensureTimelineView();
  const focusList = e.target.closest('#milestones, #risks');
  renderAll(true);
  if (!fromSideList) {
    [...(focusList?.querySelectorAll('button[data-id]') || [])].find((button) => button.dataset.id === el.dataset.id)?.focus({ preventScroll: true });
  }
});

document.addEventListener('dblclick', (e) => {
  if (!last || isTimeMachine) return;
  const row = e.target?.closest?.('.lrow[data-id], .band[data-id]') || e.target?.closest?.('.kanban-card[data-id]');
  if (!row) return;
  const task = last.data.tasks.find((item) => item.id === row.dataset?.id);
  if (task) openTaskModal(task);
});

const VIEW_META = {
  portfolio: { view: 'portfolio', title: '跨项目总览', desc: '' },
  team: { view: 'team', title: '团队与负载', desc: '' },
  overview: { view: 'overview', title: '项目总览', desc: '' },
  timeline: { view: 'timeline', title: '计划时间线', desc: '' },
  delivery: { view: 'delivery', title: '里程碑与风险', desc: '追踪阶段交付进度、延期风险与 Webhook 预警推送。' },
  capacity: { view: 'capacity', title: '负载与工时', desc: '查看成员每周并行峰值、工作日历配置与预估准确率。' },
  tools: { view: 'tools', title: '报告与集成', desc: '导出周报与脱敏离线驾驶舱、管理快照并同步平台 Issue。' },
};

function resolveWorkspaceView(hash) {
  switch (hash) {
    case '#portfolio': return VIEW_META.portfolio;
    case '#team': return VIEW_META.team;
    case '#timeline':
    case '#follow-up': return VIEW_META.timeline;
    case '#deliveries':
    case '#risk-panel': return VIEW_META.delivery;
    case '#capacityCard':
    case '#loadCard':
    case '#claimsLiveCard': return VIEW_META.capacity;
    case '#reports':
    case '#snapshots-panel':
    case '#integrations': return VIEW_META.tools;
    default: return VIEW_META.overview;
  }
}

function ensureTimelineView() {
  if (typeof location === 'undefined') return;
  if (resolveWorkspaceView(location.hash).view === 'timeline') return;
  const url = new URL(location.href);
  url.hash = '#timeline';
  history.pushState(null, '', url);
  updateWorkspaceNav();
}

function updateWorkspaceNav() {
  if (typeof location === 'undefined') return;
  const active = location.hash || (pendingTaskLink ? '#timeline' : '#overview');
  const meta = resolveWorkspaceView(active);
  const wasPortfolio = portfolioActive;
  const wasTeam = teamActive;
  portfolioActive = meta.view === 'portfolio';
  teamActive = meta.view === 'team';
  const workspaceViewActive = portfolioActive || teamActive;
  if (meta.view !== 'timeline') void timelineView.close({ restore: false });
  if (wasPortfolio && !portfolioActive) portfolio.cancel();
  if (wasTeam && !teamActive) teamPanel.cancel();
  if (document.body?.dataset) document.body.dataset.view = meta.view;
  $('portfolio').hidden = $('portfolioCrumb').hidden = !portfolioActive;
  if ($('team')) $('team').hidden = !teamActive;
  if ($('teamCrumb')) $('teamCrumb').hidden = !teamActive;
  $('singleProjectView').hidden = $('project').hidden = $('plannerToggle').hidden = workspaceViewActive;
  if ($('workspaceModeSwitch')) $('workspaceModeSwitch').hidden = workspaceViewActive;
  if ($('syncGit')) $('syncGit').hidden = workspaceViewActive || workspaceMode === 'business';
  if ($('archiveBtn')) $('archiveBtn').hidden = workspaceViewActive;
  if ($('viewCrumbSep')) $('viewCrumbSep').hidden = workspaceViewActive;
  if ($('viewCrumb')) {
    $('viewCrumb').hidden = workspaceViewActive;
    $('viewCrumb').textContent = meta.title;
  }
  const sectionHead = $('sectionViewHead');
  if (sectionHead) {
    const showSectionHead = !workspaceViewActive && meta.view !== 'overview' && meta.view !== 'timeline';
    sectionHead.hidden = !showSectionHead;
    if (showSectionHead) {
      $('sectionViewTitle').textContent = meta.title;
      $('sectionViewDesc').textContent = meta.desc;
    }
  }
  $('updated').hidden = workspaceViewActive;
  $('workspaceSkip').href = portfolioActive ? '#portfolio' : teamActive ? '#team' : meta.view === 'timeline' ? '#timeline' : '#overview';
  $('workspaceSkip').textContent = portfolioActive ? '跳到跨项目总览' : teamActive ? '跳到团队与负载' : `跳到${meta.title}`;
  document.querySelectorAll('.workspace-nav a').forEach((link) => {
    if (link.dataset?.view === meta.view || link.hash === active) link.setAttribute('aria-current', 'location');
    else link.removeAttribute('aria-current');
  });
  if (meta.view === 'timeline' && last && !planGesture) {
    globalThis.requestAnimationFrame?.(() => {
      if (last && !planGesture) renderGantt(last.data, last.m);
    });
  }
  renderDecisionHud();
  return wasPortfolio !== portfolioActive || wasTeam !== teamActive;
}

async function refresh(opts) {
  const fromSse = Boolean(opts?.fromSse);
  const forPalette = Boolean(opts?.forPalette || opts?.forInspector);
  const sequence = ++refreshSequence;
  if (!forPalette && portfolioActive && !(fromSse && wbsDirty())) return portfolio.refresh($('today').value || todayLocal());
  if (!forPalette && teamActive && !(fromSse && wbsDirty())) return teamPanel.refresh($('today').value || todayLocal());
  const projectId = selectedProjectId();
  let res;
  try { res = await (await fetch(apiUrl('/api/plan'))).json(); }
  catch {
    if (sequence === refreshSequence) {
      $('updated').textContent = '无法连接服务';
      showErrors(['无法连接服务']);
      if (pendingTaskLink) showTaskLinkNotice('暂时无法连接服务，任务链接将在连接恢复后重试。');
    }
    return;
  }
  if (sequence !== refreshSequence) return;
  syncDemoBanner(res.demoMode, res.demoLang);
  lastPlanHasGit = typeof res.hasGit === 'boolean' ? res.hasGit : null;
  const isPlanMissing = res.code === 'PLAN_MISSING';
  if ($('emptyOnboarding')) $('emptyOnboarding').hidden = !isPlanMissing;
  $('singleProjectView')?.classList?.toggle?.('is-empty-plan', isPlanMissing);
  showErrors(isPlanMissing ? [] : (res.errors?.length ? res.errors : res.message ? [res.message] : []));
  if (!res.data || !Array.isArray(res.data.tasks) || res.errors?.length) {
    if (!isTimeMachine) {
      // 同项目读取失败属瞬时故障：保留选中项与 Inspector 草稿，提供重试入口。
      const keepSelection = selected;
      clearPlan();
      selected = keepSelection;
      inspectorPanel.render();
      $('updated').textContent = isPlanMissing ? '尚未创建计划' : '项目计划不可用';
      if (isPlanMissing) {
        showOnboardingNotice('');
        void refreshOrphanProjects();
      }
      if (pendingTaskLink) showTaskLinkNotice('无法打开任务链接：项目不存在或计划不可用。');
      refreshProjects();
    }
    return;
  }
  const refreshed = { projectId: res.projectId || projectId, epoch: workspaceEpoch, data: res.data, revision: res.revision || '',
    hasGit: Boolean(res.hasGit),
    acceptanceByTask: res.acceptanceByTask || {}, commits: res.commits || {}, archiveMeta: res.archiveMeta || null,
    m: compute(res.data, $('today').value || todayLocal()) };
  if (isTimeMachine) {
    liveBackup = refreshed;
    return refreshed;
  }
  const prevTasksForToast = (fromSse && lastNotifiedProjectId === refreshed.projectId) ? prevTaskSnapshot : null;
  const firstWbsLoad = wbsProject !== refreshed.projectId;
  const silentDraftRefresh = fromSse && wbsDirty() && wbsDraft.shouldIgnoreExternalRevision(refreshed.revision);
  if (!firstWbsLoad && wbsDraft?.baseRevision !== refreshed.revision) wbsTable?.flush();
  syncWbsDraft(refreshed);
  last = refreshed;
  syncWorkspaceModeForProject(last.projectId);
  if (firstWbsLoad && timelineMode === 'wbs') focusBlankWbs();
  if (loadedFiltersProjectId !== last.projectId) {
    loadedFiltersProjectId = last.projectId;
    setTaskFilters(readSavedFilters(last.projectId), { persist: false });
  }
  setPlanAvailable(true);
  m5Panels.syncLive(last);
  if (fromSse && !silentDraftRefresh && !(portfolioActive || teamActive) && prevTasksForToast && Date.now() > suppressToastUntil) {
    const taskUpdates = diffExternalTaskUpdates(prevTasksForToast, last.data.tasks);
    if (taskUpdates.length) {
      recentExternalDoneIds = new Set(taskUpdates.filter((u) => u.status === 'done').map((u) => u.taskId));
      for (const notice of taskUpdates) toastHost.push(notice);
    }
  }
  lastNotifiedProjectId = last.projectId;
  prevTaskSnapshot = last.data.tasks;
  void refreshClaims({ fromSse: fromSse && !silentDraftRefresh, forPalette });
  void refreshDecisions({ fromSse: fromSse && !silentDraftRefresh });
  $('updated').textContent = '更新于 ' + new Date().toLocaleTimeString();
  const linked = pendingTaskLink;
  pendingTaskLink = null;
  let revealed = false;
  if (linked) {
    if (!linked.project || linked.project !== last.projectId) showTaskLinkNotice('无法打开任务链接：项目不存在或未指定。');
    else if (!last.data.tasks.some(({ id }) => id === linked.task)) showTaskLinkNotice(`无法打开任务链接：当前项目找不到任务 ${linked.task || '（未指定）'}。`);
    else { showTaskLinkNotice(''); revealTimelineItem(linked.task); revealed = true; }
  }
  if (!planGesture && !revealed) renderAll(false);
  if (scrollToDeliveries) {
    scrollToDeliveries = false;
    if (location.hash === '#deliveries') $('deliveries').scrollIntoView?.({ block: 'start' });
  }
  refreshProjects();
  return refreshed;
}

function renderAll(scroll) {
  if (!last) return;
  const { data, m } = last;
  updateSnapshots();
  const previousTask = $('simTask').value;
  $('simTask').innerHTML = data.tasks.map((t) => `<option value="${esc(t.id)}">${esc(t.id)} ${esc(t.title)}</option>`).join('');
  if (data.tasks.some((t) => t.id === previousTask)) $('simTask').value = previousTask;
  for (const id of Object.keys(delays)) if (!data.tasks.some((task) => task.id === id)) delete delays[id];
  simulationResult = simulation ? simulateDelays(data, delays) : null;
  if (simulationResult) {
    const affected = Object.entries(simulationResult.tasks).filter(([, task]) => task.delayDays > 0);
    const milestones = simulationResult.milestones.filter((item) => item.delayDays > 0);
    $('simResult').textContent = `推演影响 ${affected.length} 个任务${affected.length ? '：' + affected.map(([id, item]) => `${id} +${item.delayDays} 天`).join('、') : ''}；${milestones.length ? '里程碑：' + milestones.map((item) => `${item.id} +${item.delayDays} 天`).join('、') : '里程碑无变化'}。关键任务：${simulationResult.criticalTaskIds.join('、') || '无'}。不写入计划。`;
  } else $('simResult').textContent = '';
  if (selected && !data.tasks.some((t) => t.id === selected) && !m.milestones.some((x) => x.id === selected)) selected = null;
  $('project').textContent = data.project;
  $('overviewProject').textContent = data.project;
  updateTaskFilters(data);
  renderKpis(data, m);
  renderTodayActions(data, m);
  renderGantt(data, m);
  renderFollowUp(data, m);
  inspectorPanel.render();
  renderBurndown(data, m);
  renderRisks(data, m);
  renderMilestones(m);
  renderLoad(m);
  renderClaimsLiveCard(data, m);
  for (const id of ['snapshots', 'simTask', 'burndownScope', 'filterStatus', 'filterOwner', 'filterMilestone', 'todayActionOwner']) syncSearchPicker($(id));
  if (scroll && selected) document.querySelector('.lrow.sel, .lgroup.sel')?.scrollIntoView({ block: 'nearest' });
}

function setTaskFilters(filters = {}, { persist = true } = {}) {
  taskFilters = filters && typeof filters === 'object' ? { ...filters } : {};
  for (const [key, id] of Object.entries(taskFilterFields)) {
    const el = $(id);
    if (!el) continue;
    if (key === 'query') el.value = taskFilters[key] ?? '';
    else writeSelectValues(el, taskFilters[key]);
    syncSearchPicker(el);
  }
  syncFilterPresetButtons();
  if (persist) saveProjectFilters();
}

function getMergedOwners(data, { includePlanOwners = false } = {}) {
  const map = new Map();
  for (const task of data?.tasks || []) {
    if (task.owner && !map.has(task.owner)) {
      const kind = inferActorKind(task.owner);
      map.set(task.owner, { id: task.owner, label: task.owner, kind, defaultTtlMinutes: defaultClaimTtl(kind) });
    }
  }
  if (includePlanOwners) {
    const existing = new Set([...map.keys(), ...(claimsSnapshot?.roster || []).map(entry => entry.id)]
      .map(id => id.toLowerCase()));
    for (const { name, active } of claimsSnapshot?.planOwners || []) {
      if (active && !existing.has(name.toLowerCase())) map.set(name, { id: name, label: name });
    }
  }
  for (const entry of claimsSnapshot?.roster || []) {
    if (entry?.id) map.set(entry.id, entry);
  }
  return [...map.values()].sort((a, b) => a.id.localeCompare(b.id, 'zh-CN'));
}

function isInactivePlanOwner(name) {
  return claimsSnapshot?.planOwners?.some((owner) => owner.active === false && owner.name.toLowerCase() === name.toLowerCase());
}

function getTaskClaim(taskId) {
  if (isTimeMachine || !claimsSnapshot?.claims) return null;
  const claim = claimsSnapshot.claims[taskId];
  if (!claim || claim.state === 'done_pending_reconcile') return null;
  return claim;
}

function formatOwnerAndActor(task, claim) {
  if (isTimeMachine) return `负责人：${task.owner}`;
  if (!claim || (claim.state !== 'active' && claim.state !== 'stale')) return `负责人：${task.owner}`;
  const timeTxt = claim.state === 'active'
    ? `剩余 ${claim.remainingMinutes ?? claim.ttlMinutes}m`
    : `已超时 ${claim.overdueMinutes ?? 0}m · 可接管`;
  if (claim.actor === task.owner) {
    return claim.state === 'active'
      ? `${task.owner} 执行中（${timeTxt}）`
      : `负责人：${task.owner} · ⚠️ 租约${timeTxt}`;
  }
  return `负责人：${task.owner} · ${claim.state === 'active' ? '执行中' : '⚠️ 租约超时'}：${claim.actor}（${timeTxt}）`;
}

function renderClaimChip(task) {
  if (isTimeMachine) return `<span class="claim-chip history">历史回放，不显示实时认领</span>`;
  if (claimsFetchFailed) return `<span class="claim-chip unknown">认领状态未知</span>`;
  const claim = getTaskClaim(task.id);
  const preferred = getPreferredActor();
  if (!claim) return `<span class="claim-chip unclaimed">待认领</span>`;
  if (claim.state === 'active') {
    const mine = preferred && claim.actor === preferred;
    const label = mine ? `我认领 (${claim.actor})` : `由 ${claim.actor} 认领`;
    return `<span class="claim-chip ${mine ? 'mine' : 'active'}" title="${esc(claim.note || `到期时间 ${claim.expiresAt}`)}">🔒 ${esc(label)} · 剩余 ${claim.remainingMinutes ?? claim.ttlMinutes}m</span>`;
  }
  if (claim.state === 'stale') {
    return `<span class="claim-chip stale" title="原执行者 ${esc(claim.actor)} 租约已过期，可能仍在工作">⚠️ ${esc(claim.actor)} 已超时 ${claim.overdueMinutes ?? 0}m · 可接管</span>`;
  }
  return '';
}

function updateOwnerDatalist(data) {
  const listEl = $('ownerRosterList');
  if (!listEl) return;
  const owners = getMergedOwners(data);
  const markup = owners.map((o) => {
    const typeLabel = o.kind === 'human' ? '人类负责人' : 'AI 智能体';
    const text = o.label && o.label !== o.id ? `${o.label} (${typeLabel})` : typeLabel;
    return `<option value="${esc(o.id)}" label="${esc(text)}"></option>`;
  }).join('');
  if (listEl.innerHTML !== markup) listEl.innerHTML = markup;
  const planList = $('planOwnerList');
  if (planList) {
    const names = new Set([UNASSIGNED, ...owners.map(({ id }) => id), ...(claimsSnapshot?.planOwners ?? []).map(({ name }) => name)]);
    const planMarkup = [...names].filter((name) => !isInactivePlanOwner(name))
      .map((name) => `<option value="${esc(name)}" label="${esc(ownerLabel(name))}"></option>`).join('');
    if (planList.innerHTML !== planMarkup) planList.innerHTML = planMarkup;
  }
}

function updateTaskFilters(data) {
  $('taskFilters').hidden = $('follow-up').hidden = false;
  updateOwnerDatalist(data);
  const optionList = (key, entries) => {
    const el = $(taskFilterFields[key]);
    const chosen = normalizeSelection(taskFilters[key]);
    const options = [...entries];
    for (const val of chosen) {
      if (!entries.some(([id]) => id === val)) options.push([val, `${val}（当前版本无此选项）`]);
    }
    const markup = options.map(([value, label]) => `<option value="${esc(value)}">${esc(label)}</option>`).join('');
    if (el.innerHTML !== markup) el.innerHTML = markup;
    writeSelectValues(el, chosen);
  };
  const owners = getMergedOwners(data, { includePlanOwners: true });
  optionList('owner', owners.map(({ id, label }) => [id, label && label !== id ? `${id} · ${label}` : id]));
  optionList('milestone', data.milestones.map(({ id, name }) => [id, `${id} · ${name}`]));
  writeSelectValues($('filterStatus'), taskFilters.status);
}

function applyTaskFilters() {
  if (!last || planGesture) return;
  const { data, m } = last;
  const task = data.tasks.find(item => item.id === selected);
  if (task && !filterTasks([task], { ...taskFilters, today: m.today }).length) {
    selected = null;
    inspectorPanel.render();
  }
  renderGantt(data, m);
  renderFollowUp(data, m);
}

for (const [key, id] of Object.entries(taskFilterFields)) {
  $(id).addEventListener(key === 'query' ? 'input' : 'change', (event) => {
    if (event.isComposing) return;
    taskFilters[key] = key === 'query' ? $(id).value : readSelectValues($(id));
    if (key === 'status') delete taskFilters.riskOnly;
    syncFilterPresetButtons();
    saveProjectFilters();
    applyTaskFilters();
  });
}
$('taskFilterPresets')?.addEventListener('click', (event) => {
  const btn = event.target?.closest?.('[data-filter-preset]');
  if (!btn) return;
  const preset = btn.dataset?.filterPreset;
  const next = { ...taskFilters };
  delete next.riskOnly;
  if (preset === 'all') next.status = [];
  else if (preset === 'open') next.status = [...OPEN_STATUSES];
  else if (preset === 'doing') next.status = ['doing'];
  else if (preset === 'risk') {
    next.status = [];
    next.riskOnly = true;
  }
  setTaskFilters(next);
  applyTaskFilters();
});
$('taskQuery').addEventListener('compositionend', () => {
  taskFilters.query = $('taskQuery').value;
  saveProjectFilters();
  applyTaskFilters();
});
$('clearTaskFilters').addEventListener('click', () => {
  setTaskFilters();
  applyTaskFilters();
  $('taskQuery').focus?.();
});

function revealTimelineItem(id) {
  if (!last) return;
  ensureTimelineView();
  const task = last.data.tasks.find(task => task.id === id);
  if (task && !filterTasks([task], { ...taskFilters, today: last.m?.today }).length) setTaskFilters();
  const milestone = task?.milestone ?? id;
  collapsed.delete(milestone);
  saveCollapsed();
  selected = id;
  renderAll(false);
  const row = document.querySelector('.lrow.sel, .lgroup.sel, .kanban-card.sel');
  row?.focus?.({ preventScroll: true });
  row?.scrollIntoView?.({ block: 'center', inline: 'nearest' });
}

function showTaskLinkNotice(message) {
  const notice = $('taskLinkNotice');
  notice.textContent = message;
  notice.hidden = !message;
}

async function copyTaskLink(taskId) {
  if (!globalThis.location || !last) return null;
  const url = taskLinkUrl(location.href, last.projectId, taskId);
  try {
    await navigator.clipboard.writeText(url);
    return { url, copied: true };
  } catch {
    return { url, copied: false };
  }
}

async function refreshClaims(opts) {
  if (!last || isTimeMachine || (!opts?.forPalette && (portfolioActive || teamActive))) return;
  const fromSse = Boolean(opts?.fromSse);
  const { projectId, epoch } = last;
  const seq = ++claimsSequence;
  try {
    const response = await fetch(apiUrl('/api/claims', projectId));
    const data = await response.json();
    if (!last || isTimeMachine || seq !== claimsSequence || epoch !== workspaceEpoch || last.projectId !== projectId) return;
    if (!response.ok || !data?.claims || typeof data.claims !== 'object' || Array.isArray(data.claims)) throw new Error(data?.message || '无法读取认领状态');
    const prevClaimsForToast = (fromSse && lastNotifiedProjectId === projectId) ? prevClaimsSnapshot : null;
    claimsSnapshot = data;
    syncWorkspaceModeForProject(projectId);
    commandPalette?.refresh();
    prevClaimsSnapshot = data.claims;
    claimsFetchFailed = false;
    if (fromSse && !(portfolioActive || teamActive) && prevClaimsForToast && Date.now() > suppressToastUntil) {
      const titleById = Object.fromEntries(last.data.tasks.map((task) => [task.id, task.title]));
      const updates = diffExternalClaimUpdates(prevClaimsForToast, data.claims, titleById)
        .filter((u) => !(u.title.includes('释放了') && recentExternalDoneIds.has(u.taskId)));
      recentExternalDoneIds.clear();
      for (const notice of updates) toastHost.push(notice);
    } else if (fromSse) {
      recentExternalDoneIds.clear();
    }
    updateOwnerDatalist(last.data);
    updateTaskFilters(last.data);
    renderTodayActions(last.data, last.m);
    if (!planGesture) renderGantt(last.data, last.m);
    inspectorPanel.render();
    renderLoad(last.m);
    renderClaimsLiveCard(last.data, last.m);
    for (const id of ['filterOwner', 'todayActionOwner']) syncSearchPicker($(id));
    if ($('handoffDialog')?.open && handoffTaskId) syncHandoffDialogState(handoffTaskId, false);
  } catch {
    if (!last || isTimeMachine || seq !== claimsSequence || epoch !== workspaceEpoch) return;
    claimsFetchFailed = true;
    wbsTable?.render();
    renderTodayActions(last.data, last.m);
    inspectorPanel.render();
    renderLoad(last.m);
    renderClaimsLiveCard(last.data, last.m);
  }
}

async function callClaimsApi(payload) {
  if (!last || isTimeMachine) throw new Error('历史回放模式下不支持修改认领状态');
  markLocalWrite();
  const { projectId, epoch } = last;
  const response = await fetch(apiUrl('/api/claims', projectId), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  let data;
  try { data = await response.json(); } catch { data = null; }
  if (!response.ok || !data || data.ok === false) {
    if (response.status === 409 && last?.projectId === projectId && epoch === workspaceEpoch) void refresh();
    const err = new Error(data?.message || (response.status === 404 ? '当前运行的服务不支持认领接口，请重启服务' : '认领操作未成功'));
    err.status = response.status;
    err.code = data?.code;
    err.claim = data?.claim;
    throw err;
  }
  return data;
}

function resolveMemberKindAndTtl(actor) {
  const trimmed = (actor || '').trim();
  const member = getMergedOwners(last?.data).find((item) => item.id === trimmed);
  const kind = member?.kind || inferActorKind(trimmed || 'codex');
  const ttl = member?.defaultTtlMinutes || defaultClaimTtl(kind);
  return { kind, ttl };
}

function buildHandoffTextForTask(taskId, overrideClaim = undefined) {
  if (!last) return '';
  const claim = overrideClaim !== undefined ? overrideClaim : getTaskClaim(taskId);
  const claimContext = isTimeMachine ? undefined : { projectId: last.projectId, claim };
  return buildTaskHandoff(last.data, taskId, last.acceptanceByTask || {}, claimContext) || '';
}

function syncHandoffDialogState(taskId, resetInputs = true) {
  if (!last) return;
  const task = last.data.tasks.find((item) => item.id === taskId);
  if (!task) return;
  const claim = getTaskClaim(taskId);
  const text = buildHandoffTextForTask(taskId, claim);
  if ($('handoffText')) $('handoffText').value = text;
  const banner = $('handoffCurrentClaim');
  const box = $('handoffClaimBox');
  const claimBtn = $('claimAndCopyHandoffBtn');
  if (isTimeMachine) {
    if (banner) {
      banner.textContent = '历史回放，不显示实时认领；仅支持只读复制当时版本的开工说明。';
      banner.className = 'claim-banner history';
    }
    if (box) box.hidden = true;
    if (claimBtn) claimBtn.hidden = true;
    return;
  }
  if (box) box.hidden = task.status === 'done';
  if (claimBtn) {
    claimBtn.hidden = task.status === 'done';
    claimBtn.disabled = handoffPending || task.status === 'done';
  }
  if (banner) {
    if (task.status === 'done') {
      banner.textContent = '该任务已完成，无需认领，可直接复制说明。';
      banner.className = 'claim-banner';
    } else if (claimsFetchFailed) {
      banner.textContent = '暂时无法读取实时认领状态，仍可复制说明或尝试认领。';
      banner.className = 'claim-banner stale';
    } else if (!claim) {
      banner.textContent = `当前状态：待认领 · 计划负责人：${task.owner}`;
      banner.className = 'claim-banner unclaimed';
    } else if (claim.state === 'active') {
      banner.textContent = `🔒 当前由 ${claim.actor} 认领执行中（剩余 ${claim.remainingMinutes ?? claim.ttlMinutes} 分钟，到期 ${new Date(claim.expiresAt).toLocaleTimeString()}）${claim.note ? ' · 备注：' + claim.note : ''}`;
      banner.className = 'claim-banner active';
    } else if (claim.state === 'stale') {
      banner.textContent = `⚠️ ${claim.actor} 的租约已过期（超时 ${claim.overdueMinutes ?? 0} 分钟），原执行者可能仍在工作。若要换人接管请勾选下方「确认接管」。`;
      banner.className = 'claim-banner stale';
    }
  }
  if (resetInputs && $('handoffActor')) {
    const defaultActor = claim?.state === 'active'
      ? claim.actor
      : (getPreferredActor() || task.owner || 'codex');
    $('handoffActor').value = defaultActor;
    const { kind, ttl } = resolveMemberKindAndTtl(defaultActor);
    if ($('handoffActorKind')) $('handoffActorKind').value = claim?.actorKind || kind;
    if ($('handoffTtl')) $('handoffTtl').value = claim?.ttlMinutes || ttl;
    if ($('handoffNote')) $('handoffNote').value = claim?.note || '';
    if ($('handoffStartImmediately')) $('handoffStartImmediately').checked = false;
  }
  const staleLeaseId = claim?.state === 'stale' ? claim.leaseId : '';
  if ($('handoffTakeoverRow')) $('handoffTakeoverRow').hidden = !staleLeaseId;
  const confirmation = $('handoffTakeoverStale');
  if (confirmation) {
    if (resetInputs || confirmation.dataset.leaseId !== staleLeaseId) confirmation.checked = false;
    confirmation.dataset.leaseId = staleLeaseId;
  }
}

function openHandoffModal(taskId) {
  if (!last) return;
  const task = last.data.tasks.find((item) => item.id === taskId);
  if (!task) return;
  handoffTaskId = taskId;
  handoffPending = false;
  syncHandoffDialogState(taskId, true);
  if ($('handoffCopyStatus')) $('handoffCopyStatus').textContent = '';
  $('handoffDialog')?.showModal?.();
}

function renderTodayActions(data, m) {
  const hitlItems = isTimeMachine ? [] : (decisionsSnapshot?.decisions || []).filter((item) => item.status === 'pending');
  if ($('todayHitlGroup')) $('todayHitlGroup').hidden = hitlItems.length === 0;
  if ($('todayHitlCount')) $('todayHitlCount').textContent = `${hitlItems.length} 项`;
  if ($('todayHitlList')) {
    renderMarkup($('todayHitlList'), hitlItems.map((d) => {
      const wait = formatDecisionWait(d.createdAt);
      const riskChip = d.risk === 'high'
        ? '<span class="status-chip red">高危审批</span>'
        : '<span class="status-chip yellow">待决策</span>';
      const taskChip = d.taskId ? `<code class="inspector-dep">${esc(d.taskId)}</code> ` : '';
      return `<li class="action-item action-item-hitl">
        <div class="action-item-main">
          ${riskChip}
          <div class="action-item-info">
            <button type="button" class="action-task-title" data-open-decision="${esc(d.id)}">${taskChip}${esc(d.question)}</button>
            <span class="action-item-reason">🤖 ${esc(d.actor)} · ${esc(d.id)} · 已等待 ${esc(wait)}</span>
          </div>
        </div>
        <div class="action-item-buttons"><button type="button" class="decision-resolve-cta" data-open-decision="${esc(d.id)}">立即裁决</button></div>
      </li>`;
    }).join(''));
  }
  const ownerSelect = $('todayActionOwner');
  if (ownerSelect) {
    const owners = getMergedOwners(data);
    const validIds = new Set(owners.map((o) => o.id));
    todayActionOwners = todayActionOwners.filter((id) => validIds.has(id));
    const markup = owners.map(({ id, label }) => [id, label && label !== id ? `${id} · ${label}` : id])
      .map(([value, label]) => `<option value="${esc(value)}">${esc(label)}</option>`).join('');
    if (ownerSelect.innerHTML !== markup) ownerSelect.innerHTML = markup;
    writeSelectValues(ownerSelect, todayActionOwners);
  }
  const byOwner = ({ task }) => !todayActionOwners.length || todayActionOwners.includes(task.owner);
  const doingItems = data.tasks
    .filter((task) => {
      if (todayActionOwners.length && !todayActionOwners.includes(task.owner)) return false;
      if (task.status === 'doing') return true;
      return task.status === 'todo' && getTaskClaim(task.id)?.state === 'active';
    })
    .sort((a, b) => (a.status === 'doing' ? 0 : 1) - (b.status === 'doing' ? 0 : 1) || a.end.localeCompare(b.end) || a.id.localeCompare(b.id, 'en', { numeric: true }));
  const followItems = followUpTasks(data.tasks, m.today).filter(byOwner);
  const readyItems = readyTasks(data.tasks, m.today).filter(byOwner);
  const actionButtons = (task) => {
    const claim = getTaskClaim(task.id);
    const edit = isTimeMachine ? '' : `<button type="button" data-quick-edit="${esc(task.id)}">更新进度</button>`;
    const claimBtn = isTimeMachine ? ''
      : claim?.state === 'stale'
        ? `<button type="button" data-claim-op="takeover" data-claim-task="${esc(task.id)}">确认接管</button>`
        : !claim
          ? `<button type="button" data-claim-op="claim" data-claim-task="${esc(task.id)}">认领任务</button>`
          : `<button type="button" data-claim-op="heartbeat" data-claim-task="${esc(task.id)}">续租/备注</button>`;
    return `<div class="action-item-buttons">${edit}${claimBtn}<button type="button" data-handoff-task="${esc(task.id)}">复制开工说明</button></div>`;
  };
  if ($('todayDoingCount')) $('todayDoingCount').textContent = `${doingItems.length} 项`;
  if ($('todayDoingList')) {
    renderMarkup($('todayDoingList'), doingItems.map((task) => {
      const days = toDay(task.end) - toDay(m.today);
      const deadline = days < 0 ? `已逾期 ${-days} 天` : days === 0 ? '今天到期' : `距截止 ${days} 天`;
      const claim = getTaskClaim(task.id);
      const ownerLine = formatOwnerAndActor(task, claim);
      const chip = task.status === 'doing'
        ? '<span class="status-chip doing"><i class="status-dot" aria-hidden="true"></i>进行中</span>'
        : '<span class="status-chip claimed-pending"><i class="status-dot" aria-hidden="true"></i>已认领·待更新进度</span>';
      return `<li class="action-item action-item-doing">
        <div class="action-item-main">
          ${chip}
          <div class="action-item-info">
            <button type="button" class="action-task-title" data-follow-task="${esc(task.id)}">${esc(task.id)} · ${esc(task.title)}</button>
            <span class="action-item-reason">${esc(ownerLine)} · ${esc(deadline)} · 进度 ${task.progress}% ${renderClaimChip(task)}</span>
            <span class="action-progress-bar" aria-hidden="true"><i style="width:${task.progress}%"></i></span>
          </div>
        </div>
        ${actionButtons(task)}
      </li>`;
    }).join('') || '<li class="empty">当前没有正在开发的任务。</li>');
  }
  if ($('todayFollowCount')) $('todayFollowCount').textContent = `${followItems.length} 项`;
  if ($('todayFollowList')) {
    renderMarkup($('todayFollowList'), followItems.map(({ task, priority, days }) => {
      const date = days < 0 ? `已逾期 ${-days} 天` : days === 0 ? '今天到期' : `${days} 天后到期`;
      const reason = priority === 0 && days > 7 ? `阻塞中 · 计划截止 ${task.end}` : date;
      const claim = getTaskClaim(task.id);
      const ownerLine = formatOwnerAndActor(task, claim);
      return `<li class="action-item">
        <div class="action-item-main">
          <span class="status-chip ${priority === 0 ? 'red' : 'yellow'}">${['阻塞', '逾期', '即将到期'][priority]}</span>
          <div class="action-item-info">
            <button type="button" class="action-task-title" data-follow-task="${esc(task.id)}">${esc(task.id)} · ${esc(task.title)}</button>
            <span class="action-item-reason">${esc(ownerLine)} · ${esc(reason)} · 当前 ${task.progress}% ${renderClaimChip(task)}</span>
          </div>
        </div>
        ${actionButtons(task)}
      </li>`;
    }).join('') || '<li class="empty">当前没有阻塞、逾期或 7 天内到期的任务。</li>');
  }
  if ($('todayReadyCount')) $('todayReadyCount').textContent = `${readyItems.length} 项`;
  if ($('todayReadyList')) {
    renderMarkup($('todayReadyList'), readyItems.map(({ task, availability, reason }) => {
      const [label, tone] = availability === 'now' ? ['现在可开工', 'green'] : ['可提前开始', 'blue'];
      const claim = getTaskClaim(task.id);
      const ownerLine = formatOwnerAndActor(task, claim);
      return `<li class="action-item">
        <div class="action-item-main">
          <span class="status-chip ${tone}">${label}</span>
          <div class="action-item-info">
            <button type="button" class="action-task-title" data-follow-task="${esc(task.id)}">${esc(task.id)} · ${esc(task.title)}</button>
            <span class="action-item-reason">${esc(ownerLine)} · ${esc(reason)} · 计划 ${task.start} 开始 ${renderClaimChip(task)}</span>
          </div>
        </div>
        ${actionButtons(task)}
      </li>`;
    }).join('') || '<li class="empty">当前没有前置已完成的待开始任务。</li>');
  }
}

function renderFollowUp(data, m) {
  const items = followUpTasks(filterTasks(data.tasks, { ...taskFilters, today: m.today }), m.today);
  renderMarkup($('followUpTasks'), items.map(({ task, priority, days }) => {
    const date = days < 0 ? `逾期 ${-days} 天` : days === 0 ? '今天到期' : `${days} 天后到期`;
    const deadline = priority === 0 && days > 7 ? `计划截止 ${task.end}` : date;
    return `<li><button type="button" class="follow-up-task" data-follow-task="${esc(task.id)}">
      <span class="status-chip ${priority === 0 ? 'red' : 'yellow'}">${['阻塞', '逾期', '即将到期'][priority]}</span>
      <span><strong>${esc(task.id)} · ${esc(task.title)}</strong><small>${esc(task.owner)} · ${esc(deadline)}</small></span>
      <span aria-hidden="true">›</span></button></li>`;
  }).join('') || '<li class="empty">当前条件下没有需要跟进的任务。</li>');
}

function showErrors(errs) {
  const el = $('errors');
  el.hidden = !errs || errs.length === 0;
  const heading = workspaceMode === 'business' ? '计划文件校验问题:' : 'plan.md 校验问题(请让智能体修复):';
  el.innerHTML = el.hidden ? '' : `<b>${heading}</b><ul>${errs.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>`;
}

function renderKpis(data, m) {
  const s = m.summary, nm = s.nextMilestone;
  $('pill').className = 'pill ' + s.health;
  $('pill').textContent = { green: '正常', yellow: '有风险', red: '告急' }[s.health];
  const diff = Math.round(s.overall - s.expectedAll);
  const dcls = diff < -20 ? 'red' : diff < -5 ? 'yellow' : '';
  const done = data.tasks.filter((t) => t.status === 'done').length;
  const doing = data.tasks.filter((t) => t.status === 'doing').length;
  const todo = data.tasks.filter((t) => t.status === 'todo').length;
  const doingBadge = doing
    ? `<span class="kpi-doing-pill"><i class="status-dot" aria-hidden="true"></i>进行中 ${doing}</span>`
    : '进行中 0';
  $('kpis').innerHTML = `
    <div class="kpi main"><div class="l">总体进度</div>
      <div class="kpi-progress"><div class="v">${Math.round(s.overall)}%</div><span class="dev ${dcls}">较计划 ${diff > 0 ? '+' : ''}${diff} 个百分点</span></div>
      <div class="track" role="img" aria-label="总体进度 ${Math.round(s.overall)}%，计划应达 ${Math.round(s.expectedAll)}%"><i style="width:${s.overall}%"></i><b style="--expected:${s.expectedAll}%" title="计划应达 ${Math.round(s.expectedAll)}%"></b></div></div>
    <div class="kpi"><div class="l">已完成任务</div><div class="v">${done} / ${data.tasks.length}</div><div class="l kpi-status-mix">${doingBadge} · 未开始 ${todo}</div></div>
    <div class="kpi"><div class="l">逾期 / 阻塞</div><div class="v"><span class="${s.overdueCount ? 'yellow' : ''}">${s.overdueCount}</span> / <span class="${s.blockedCount ? 'red' : ''}">${s.blockedCount}</span></div><div class="l">${s.overdueCount || s.blockedCount ? '有任务需要跟进' : '暂无逾期或阻塞'}</div></div>
    <div class="kpi"><div class="l">距下个里程碑</div><div class="v">${!nm ? '—' : nm.daysLeft < 0 ? `<span class="red">逾期 ${-nm.daysLeft} 天</span>` : `${nm.daysLeft} 天`}</div><div class="l">${nm ? esc(nm.id + ' · ' + nm.name) : '无待交付里程碑'}</div></div>`;
}

// T-18: SVG 燃尽图与七日速率预测卡片
function renderBurndown(data, m) {
  const scopeEl = $('burndownScope');
  const prevScope = scopeEl.value || 'all';
  scopeEl.innerHTML = `<option value="all">全部里程碑</option>` +
    data.milestones.map((ms) => `<option value="${esc(ms.id)}">${esc(ms.id)} · ${esc(ms.name)}</option>`).join('');
  scopeEl.value = data.milestones.some((ms) => ms.id === prevScope) ? prevScope : 'all';
  if ($('burndownLegend')) $('burndownLegend').hidden = overviewChartMode !== 'burndown';

  if (overviewChartMode === 'status') {
    const bdStatus = computeStatusBreakdown(data.tasks, scopeEl.value);
    $('burndownSummary').innerHTML =
      `<div class="burndown-value"><strong>${bdStatus.donePct}%</strong> 完成率</div><div>共 ${bdStatus.total} 项 · 完成 ${bdStatus.counts.done} · 进行 ${bdStatus.counts.doing} · 阻塞 ${bdStatus.counts.blocked} · 待办 ${bdStatus.counts.todo}</div>`;
    $('burndownChart').innerHTML = renderStatusDonutSvg(bdStatus, esc);
    return;
  }

  if (overviewChartMode === 'throughput') {
    const tp = computeThroughput(data.tasks, m.today, 14, scopeEl.value);
    $('burndownSummary').innerHTML =
      `<div class="burndown-value"><strong>${tp.totalDone}</strong> 项交付</div><div>近 14 天完成 · 日均 ${tp.avgPerDay} 项/天 · 含 7 日均值线</div>`;
    $('burndownChart').innerHTML = renderThroughputSvg(tp, esc);
    return;
  }

  let bd;
  try { bd = computeBurndown(data, m.today, scopeEl.value); }
  catch (err) {
    $('burndownSummary').textContent = err.message;
    $('burndownChart').innerHTML = '';
    return;
  }
  if (!bd.series.length) {
    $('burndownSummary').textContent = '当前范围内暂无任务';
    $('burndownChart').innerHTML = '';
    return;
  }
  const rem = Math.round(bd.remainingScope * 10) / 10;
  const slipTxt = bd.slipDays === null
    ? '速率待形成'
    : bd.slipDays > 0
      ? `<span class="yellow">预计晚 ${bd.slipDays} 天 (${bd.forecastEnd})</span>`
      : bd.slipDays < 0
        ? `<span class="green">预计早 ${-bd.slipDays} 天 (${bd.forecastEnd})</span>`
        : `<span class="green">预计按期 (${bd.forecastEnd})</span>`;
  $('burndownSummary').innerHTML =
    `<div class="burndown-value"><strong>${rem}</strong> 人日剩余</div><div>共 ${bd.totalScope} 人日 · 7 日速率 ${bd.velocity} 人日/天 · ${slipTxt}</div>`;

  const W = 320, H = 148, padL = 28, padR = 12, padT = 12, padB = 22;
  const plotW = W - padL - padR, plotH = H - padT - padB;
  const startDay = toDay(bd.startDate);
  const endDay = toDay(bd.endDate);
  const forecastDay = bd.forecastEnd ? toDay(bd.forecastEnd) : endDay;
  const maxDay = Math.max(endDay, toDay(m.today), Math.min(endDay + 30, forecastDay));
  const spanDays = Math.max(1, maxDay - startDay);
  const maxScope = Math.max(1, bd.totalScope);
  const xOf = (day) => padL + ((day - startDay) / spanDays) * plotW;
  const yOf = (val) => padT + (1 - val / maxScope) * plotH;

  const idealPts = bd.series.map((pt) => `${xOf(toDay(pt.date)).toFixed(1)},${yOf(pt.ideal).toFixed(1)}`).join(' ');
  const actualSeries = bd.series.filter((pt) => pt.actual !== null);
  const actualPts = actualSeries.map((pt) => `${xOf(toDay(pt.date)).toFixed(1)},${yOf(pt.actual).toFixed(1)}`).join(' ');
  let forecastLine = '';
  if (bd.forecastEnd && bd.remainingScope > 0 && actualSeries.length) {
    const lastPt = actualSeries.at(-1);
    const fx1 = xOf(toDay(lastPt.date)), fy1 = yOf(lastPt.actual);
    const fx2 = xOf(Math.min(maxDay, forecastDay)), fy2 = yOf(0);
    const fColor = bd.slipDays > 0 ? 'var(--y)' : 'var(--acc)';
    forecastLine = `<line x1="${fx1.toFixed(1)}" y1="${fy1.toFixed(1)}" x2="${fx2.toFixed(1)}" y2="${fy2.toFixed(1)}" stroke="${fColor}" stroke-width="1.5" stroke-dasharray="3 3"/>`;
  }

  const dueX = xOf(endDay);
  const todayX = xOf(toDay(m.today));
  $('burndownChart').innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="燃尽图">
    <line x1="${padL}" y1="${padT}" x2="${padL}" y2="${padT + plotH}" stroke="var(--b)"/>
    <line x1="${padL}" y1="${padT + plotH}" x2="${padL + plotW}" y2="${padT + plotH}" stroke="var(--b)"/>
    <line x1="${padL}" y1="${yOf(maxScope / 2).toFixed(1)}" x2="${padL + plotW}" y2="${yOf(maxScope / 2).toFixed(1)}" stroke="var(--b)"/>
    <text x="4" y="${padT + 8}" font-size="9" fill="var(--m)">${maxScope}</text>
    <text x="4" y="${padT + plotH}" font-size="9" fill="var(--m)">0</text>
    <text x="${padL}" y="${H - 5}" font-size="9" fill="var(--m)">${bd.startDate.slice(5)}</text>
    <text x="${Math.min(W - 34, Math.max(padL + 36, dueX - 14)).toFixed(1)}" y="${H - 5}" font-size="9" fill="var(--ms)">${bd.endDate.slice(5)}</text>
    <line x1="${dueX.toFixed(1)}" y1="${padT}" x2="${dueX.toFixed(1)}" y2="${padT + plotH}" stroke="var(--ms)" stroke-dasharray="3 2"/>
    ${ todayX >= padL && todayX <= padL + plotW ? `<line x1="${todayX.toFixed(1)}" y1="${padT}" x2="${todayX.toFixed(1)}" y2="${padT + plotH}" stroke="var(--acc)" stroke-opacity="0.4"/>` : '' }
    <polyline fill="none" stroke="var(--ms)" stroke-width="1.5" stroke-dasharray="4 3" points="${idealPts}"/>
    ${ actualPts ? `<polyline fill="none" stroke="var(--acc)" stroke-width="2" points="${actualPts}"/>` : '' }
    ${ forecastLine }
  </svg>`;
}

const GH = 34; // 里程碑分组行高
const SCALES = { fit: '适应', day: '日', week: '周', month: '月' };
const PX = { day: 36, week: 14, month: 4 }; // 各缩放档位每天的像素宽度
const store = {
  get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* 忽略 */ } },
};
let scale = store.get('gantt.scale', 'fit');
if (!SCALES[scale]) scale = 'fit';
timelineMode = store.get('timeline.mode', 'gantt');
if (!['wbs', 'gantt', 'kanban'].includes(timelineMode)) timelineMode = 'gantt';

function wbsDirty() {
  return Boolean(wbsDraft && (draftChangeCount(wbsDraft.getDiffSummary())
    || wbsDraft.getConflicts().some((item) => Object.hasOwn(item, 'ours'))));
}

function syncWbsDraft(base) {
  if (!wbsTable || wbsBusy) return;
  if (wbsProject !== base.projectId) wbsCalendar = undefined;
  const previousRevision = wbsDraft?.baseRevision;
  const options = { projectId: base.projectId, archiveMeta: base.archiveMeta, calendarConfig: wbsCalendar };
  if (wbsProject !== base.projectId || !wbsDraft || (!wbsDirty() && previousRevision !== base.revision)) {
    wbsProject = base.projectId;
    wbsDraft = createPlanDraftStore({ ...options, plan: base.data, revision: base.revision });
    wbsRecovering = wbsDraft.hasPersisted();
    return;
  }
  wbsDraft.configure(options);
  if (previousRevision === base.revision) {
    if (!wbsDirty()) wbsRecovering = wbsDraft.hasPersisted();
    return;
  }
  const priorStorage = createPlanDraftStore({ ...options, plan: wbsDraft.basePlan, revision: previousRevision });
  const result = syncWbsRevision(wbsDraft, base.data, base.revision);
  if (result && (!wbsDirty() || wbsDraft.hasPersisted())) priorStorage.clearPersisted();
  if (result?.ok) {
    toastHost.push({ kind: 'wbs-rebase', tone: 'done', title: t('草稿已合并最新计划') });
  }
}

function onWbsChange() {
  if (wbsDirty()) {
    if (!wbsDraft.persist()) wbsNotice = '无法在此浏览器保留草稿';
  } else if (!wbsRecovering) wbsDraft?.clearPersisted();
  if (last && timelineMode !== 'wbs') renderGantt(last.data, last.m);
}

async function saveWbs(payload) {
  if (!last || wbsBusy) return false;
  const draft = wbsDraft;
  const { projectId, epoch } = last;
  const pending = new Map(payload.tasks.map((task) => [task.id, task]));
  const locked = draft.basePlan.tasks.filter((task) => activeWbsClaim(claimsSnapshot?.claims[task.id])
    && Object.keys(task).some((key) => JSON.stringify(task[key]) !== JSON.stringify(pending.get(task.id)?.[key])));
  if (locked.length) throw new Error(`${t('认领只读')} · ${locked.map(({ id }) => id).join(', ')}`);
  wbsBusy = true;
  wbsNotice = '';
  wbsTable.render();
  let saved = false;
  try {
    markLocalWrite();
    const response = await fetch(apiUrl('/api/plan/save', projectId), {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload),
    });
    const result = await response.json();
    if (epoch !== workspaceEpoch) return false;
    if (response.ok) {
      saved = true;
      draft.clearPersisted();
      draft.reset();
      wbsDraft = null;
      wbsNotice = '规划表已保存';
    } else if (result.code === 'ACTIVE_CLAIM_CONFLICT') {
      throw new Error(`${t('认领只读')} · ${(result.conflicts || []).map(({ id, actor }) => `${id} (${actor})`).join(', ')}`);
    } else if (response.status !== 409) throw new Error((result.errors || []).join(' · ') || result.message || '规划表保存失败');
  } finally {
    wbsBusy = false;
    if (epoch === workspaceEpoch) await refresh({ forPalette: true });
  }
  return saved;
}

const wbsTable = installWbsTable({
  table: $('wbsTable'), bar: $('wbsDraftBar'), today: todayLocal,
  getState: () => ({
    store: last ? wbsDraft : null, projectId: wbsProject, mode: workspaceMode, recovering: wbsRecovering,
    busy: wbsBusy, notice: wbsNotice, visible: timelineMode === 'wbs', readOnly: isTimeMachine || !last,
    claims: claimsSnapshot?.claims, claimsReady: Boolean(claimsSnapshot && !claimsFetchFailed),
    calendarConfig: wbsCalendar,
    owners: last ? [...getMergedOwners(last.data, { includePlanOwners: true }).map(({ id }) => id)].sort() : [],
  }),
  onChange: onWbsChange, onSave: saveWbs,
  onRecover() {
    wbsRecovering = false;
    if (!wbsDraft.restore()) wbsNotice = '无法恢复此草稿';
  },
  onDiscard() {
    wbsRecovering = false;
    wbsDraft.clearPersisted();
    wbsNotice = '';
  },
});

globalThis.addEventListener?.('beforeunload', (event) => {
  wbsTable?.flush();
  if (!wbsDirty()) return;
  wbsDraft.persist();
  event.preventDefault();
  event.returnValue = '';
});
let collapsed = new Set(store.get('gantt.collapsed', []));
let scrollToTodayNext = false;
const saveCollapsed = () => store.set('gantt.collapsed', [...collapsed]);

function setCompletedMilestonesCollapsed(collapse) {
  if (!last) return;
  for (const { id, taskCount, doneCount } of last.m.milestones) {
    if (!taskCount || doneCount !== taskCount) continue;
    if (collapse) collapsed.add(id);
    else collapsed.delete(id);
  }
  saveCollapsed();
  renderAll(false);
}

function showKanbanNotice(message = '', isError = false) {
  const el = $('kanbanNotice');
  if (!el) return;
  el.textContent = message;
  el.hidden = !message;
  el.classList?.toggle?.('error', Boolean(message && isError));
}

function renderCtrl() {
  const plannerBtns = (plannerMode && !isTimeMachine)
    ? `<button type="button" data-act="new-task">+ 新建任务</button><button type="button" data-act="new-milestone">+ 新建里程碑</button>
      <span class="planner-legend">拖两端改期，拖右侧锚点到下游任务，点击连线解除依赖。规划允许同日交接；模拟按次日开工。</span>`
    : '';
  $('timeline')?.classList?.toggle?.('kanban-active', timelineMode === 'kanban');
  $('timeline')?.classList?.toggle?.('wbs-active', timelineMode === 'wbs');
  document.querySelectorAll('#timelineModeSwitch [data-timeline-mode]')?.forEach?.((btn) => {
    const on = btn.dataset?.timelineMode === timelineMode;
    btn.classList?.toggle?.('on', on);
    btn.setAttribute?.('aria-pressed', String(on));
  });
  $('gctrl').innerHTML =
    `<div class="seg" role="group" aria-label="时间线缩放">${Object.entries(SCALES).map(([k, v]) => `<button data-scale="${k}" class="${scale === k ? 'on' : ''}" aria-pressed="${scale === k}">${v}</button>`).join('')}</div>`;
  $('timelineActions').innerHTML =
    `<button data-act="today">回到今天</button><button type="button" data-act="toggle-time-machine" class="${isTimeMachine ? 'on' : ''}" aria-pressed="${isTimeMachine}" title="基于 Git 历史切片回放计划演进">时间机器</button>`;
  $('timelineOptions').innerHTML =
    `<button data-act="expand">全部展开</button><button data-act="collapse">全部折叠</button><button type="button" data-act="collapse-done">折叠已完结阶段</button>` +
    `<label class="ghost-toggle" title="在甘特图上叠加历史基线幽灵条对比排期演变"><input type="checkbox" id="showBaselineGhost" ${showBaselineGhost ? 'checked' : ''}> 叠加基线幽灵条</label>` +
    plannerBtns;
}

function renderKanbanCard(t, m, { draggable = !isTimeMachine, seq = null } = {}) {
  const claim = getTaskClaim(t.id);
  const ownerLine = formatOwnerAndActor(t, claim);
  const days = toDay(t.end) - toDay(m.today);
  const dueText = t.status === 'done'
    ? `完成于 ${t.actualEnd || t.end}`
    : days < 0 ? `已逾期 ${-days} 天` : days === 0 ? '今天到期' : `截止 ${t.end}`;
  const editBtn = isTimeMachine ? '' : `<button type="button" class="btn-sm" data-quick-edit="${esc(t.id)}">改状态</button>`;
  const seqTag = seq ? `<span class="kanban-card-seq">${seq}</span>` : '';
  return `<article class="kanban-card st-${esc(t.status)} ${selected === t.id ? 'sel' : ''}" tabindex="-1" data-id="${esc(t.id)}" data-kanban-card="${esc(t.id)}" draggable="${draggable ? 'true' : 'false'}">
    <div class="kanban-card-head">
      <span class="kanban-card-id">${seqTag}${esc(t.id)} · ${esc(t.milestone)}</span>
      <span>${t.progress}%</span>
    </div>
    <div class="kanban-card-title">${esc(t.title)}</div>
    <div class="kanban-card-meta"><span>${esc(ownerLine)}</span><span>${esc(dueText)}</span>${renderClaimChip(t)}</div>
    <div class="kanban-card-foot">
      <span class="kanban-card-progress" aria-hidden="true"><i style="width:${t.progress}%"></i></span>
      ${editBtn}
    </div>
  </article>`;
}

function renderKanbanStackModal() {
  if (!last || !kanbanStackStatus || !$('kanbanStackGrid')) return;
  const { data, m } = last;
  const visibleTasks = filterTasks(data.tasks, { ...taskFilters, today: m.today });
  const col = groupKanbanTasks(visibleTasks, { doneLimit: 0, openLimit: 0 }).find((c) => c.status === kanbanStackStatus);
  if (!col) return;
  if ($('kanbanStackTitle')) $('kanbanStackTitle').textContent = `${col.label}（共 ${col.total} 项）`;
  const q = normalizeQuery($('kanbanStackSearch')?.value || '');
  const seqMap = new Map(col.allTasks.map((t, idx) => [t.id, idx + 1]));
  const matched = q
    ? col.allTasks.filter((t) => `${t.id} ${t.title} ${t.owner} ${t.milestone}`.toLowerCase().includes(q))
    : col.allTasks;
  renderMarkup(
    $('kanbanStackGrid'),
    matched.map((t) => renderKanbanCard(t, m, { draggable: false, seq: seqMap.get(t.id) })).join('') || '<p class="kanban-empty">没有匹配的任务。</p>',
  );
  const detailEl = $('kanbanStackDetail');
  if (detailEl) {
    const selTask = matched.find((t) => t.id === selected) || data.tasks.find((t) => t.id === selected && t.status === kanbanStackStatus);
    if (selTask) {
      const claim = getTaskClaim(selTask.id);
      const editBtn = isTimeMachine ? '' : ` <button type="button" class="btn-sm" data-kanban-stack-edit="${esc(selTask.id)}">编辑任务</button>`;
      detailEl.innerHTML = `<b>${esc(selTask.id)} · ${esc(selTask.title)}</b> · ${STATUS[selTask.status]} (${selTask.progress}%) · ${esc(formatOwnerAndActor(selTask, claim))} · 计划 ${esc(selTask.start)} ~ ${esc(selTask.end)}${selTask.actualEnd ? ` · 实际完成 ${esc(selTask.actualEnd)}` : ''} · 依赖 ${esc((selTask.deps || []).join('、') || '无')}${editBtn}`;
    } else {
      detailEl.innerHTML = '';
    }
  }
}

function openKanbanStackModal(status) {
  if (!last || !status) return;
  kanbanStackStatus = status;
  if ($('kanbanStackSearch')) $('kanbanStackSearch').value = '';
  renderKanbanStackModal();
  $('kanbanStackDialog')?.showModal?.();
}

function renderKanban(data, m, visibleTasks) {
  const kanbanEl = $('kanban');
  $('gantt').hidden = true;
  if (!kanbanEl) return;
  kanbanEl.hidden = false;
  $('timelineRange').textContent = isTimeMachine ? '看板视图 · 历史回放（只读）' : '看板视图 · 拖拽卡片跨列更新状态';
  const columns = groupKanbanTasks(visibleTasks, { doneLimit: 2, openLimit: 4 });
  renderMarkup(kanbanEl, columns.map((col) => {
    let bodyHtml;
    if (col.stacked && col.allTasks.length) {
      const top = col.allTasks[0];
      const selectedIndex = col.allTasks.findIndex(task => task.id === selected);
      const selectedCard = selectedIndex < 0 ? '' : renderKanbanCard(col.allTasks[selectedIndex], m, { seq: selectedIndex + 1 });
      const previewIds = col.allTasks.slice(0, 4).map((t) => t.id).join('、');
      bodyHtml = `<div class="kanban-cards">${selectedCard}<div class="kanban-deck-wrap">
        <button type="button" class="kanban-deck st-${esc(col.status)}" data-kanban-deck="${esc(col.status)}">
          <span class="kanban-deck-front">
            <span class="kanban-deck-top">
              <span class="kanban-deck-badge">共 ${col.total} 项${esc(col.label)}</span>
              <span class="kanban-deck-action">点击展开全部 ›</span>
            </span>
            <span class="kanban-deck-title">${esc(top.id)} · ${esc(top.title)}</span>
            <span class="kanban-deck-sub">包含 ${esc(previewIds)}${col.total > 4 ? ' 等' : ''}</span>
          </span>
        </button>
      </div></div>`;
    } else {
      bodyHtml = `<div class="kanban-cards">${col.allTasks.map((t, idx) => renderKanbanCard(t, m, { seq: idx + 1 })).join('') || '<p class="kanban-empty">暂无任务</p>'}</div>`;
    }
    return `<section class="kanban-col" data-kanban-col="${esc(col.status)}" aria-label="${esc(col.label)}列">
      <header class="kanban-col-head"><span>${esc(col.label)}</span><span class="kanban-col-count">${col.total}</span></header>
      ${bodyHtml}
    </section>`;
  }).join(''));
  if (kanbanStackStatus && $('kanbanStackDialog')?.open) renderKanbanStackModal();
}

async function moveKanbanTask(taskId, targetStatus) {
  if (isTimeMachine || !last || kanbanBusy || !taskId || !targetStatus) return;
  const base = last;
  const task = base.data.tasks.find((item) => item.id === taskId);
  const next = kanbanStatusTransition(task, targetStatus);
  if (!task || !next) return;
  const expected = Object.fromEntries(['status', 'progress', 'actualStart', 'actualEnd'].map((k) => [k, task[k]]));
  const execActor = getPreferredActor();
  const activeClaim = getTaskClaim(task.id);
  const matchingLease = activeClaim?.state === 'active' && execActor && activeClaim.actor === execActor ? activeClaim.leaseId : '';
  const payload = {
    id: task.id,
    expected,
    status: next.status,
    progress: next.progress,
    ...(execActor ? { actor: execActor } : {}),
    ...(matchingLease ? { leaseId: matchingLease } : {}),
  };
  kanbanBusy = true;
  showKanbanNotice(`正在将 ${task.id} 移至「${STATUS[next.status]}」…`);
  markLocalWrite();
  try {
    const response = await fetch(apiUrl('/api/task', base.projectId), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const result = await response.json();
    if (!last || last.epoch !== base.epoch || last.projectId !== base.projectId) return;
    if (!response.ok) {
      const holder = result.claim?.actor ? `（当前持锁人：${result.claim.actor}）` : '';
      showKanbanNotice((result.message || '状态更新失败') + holder, true);
      if (response.status === 409) void refresh();
      return;
    }
    showKanbanNotice(`${task.id} 已移至「${STATUS[next.status]}」`);
    await refresh();
  } catch {
    showKanbanNotice('保存失败，无法连接服务', true);
  } finally {
    kanbanBusy = false;
  }
}

function setTimelineMode(mode) {
  if (!['wbs', 'gantt', 'kanban'].includes(mode)) return;
  const changed = timelineMode !== mode;
  timelineMode = mode;
  store.set('timeline.mode', mode);
  showKanbanNotice('');
  if (last) renderGantt(last.data, last.m);
  else renderCtrl();
  if (changed && mode === 'wbs') focusBlankWbs();
}

function focusBlankWbs() {
  const tasks = wbsDraft?.present.tasks;
  if (tasks?.length === 1 && tasks[0].title === '初始任务') wbsTable?.focusFirst(tasks[0].id);
}
$('timelineModeSwitch')?.addEventListener('click', (e) => {
  setTimelineMode(e.target?.closest?.('[data-timeline-mode]')?.dataset.timelineMode);
});

$('kanban')?.addEventListener('click', (e) => {
  const deck = e.target?.closest?.('[data-kanban-deck]');
  if (deck && last) openKanbanStackModal(deck.dataset.kanbanDeck);
});
$('closeKanbanStack')?.addEventListener('click', () => {
  kanbanStackStatus = null;
  $('kanbanStackDialog')?.close?.();
});
$('kanbanStackDialog')?.addEventListener('close', () => {
  if (!$('kanbanStackDialog').open) kanbanStackStatus = null;
});
$('kanbanStackSearch')?.addEventListener('input', () => renderKanbanStackModal());
$('kanbanStackGrid')?.addEventListener('click', (e) => {
  const card = e.target?.closest?.('[data-kanban-card]');
  if (!card || !last) return;
  e.stopPropagation?.();
  selected = card.dataset.kanbanCard;
  inspectorPanel.render();
  renderKanbanStackModal();
});
$('kanbanStackDetail')?.addEventListener('click', (e) => {
  const editBtn = e.target?.closest?.('[data-kanban-stack-edit]');
  if (!editBtn || !last || isTimeMachine) return;
  const task = last.data.tasks.find((item) => item.id === editBtn.dataset.kanbanStackEdit);
  if (task) openTaskModal(task);
});

$('kanban')?.addEventListener('dragstart', (e) => {
  if (isTimeMachine || !last) {
    e.preventDefault?.();
    return;
  }
  const card = e.target?.closest?.('[data-kanban-card]');
  if (!card) return;
  kanbanDragTaskId = card.dataset?.kanbanCard || null;
  if (kanbanDragTaskId) {
    e.dataTransfer?.setData?.('text/plain', kanbanDragTaskId);
    card.classList?.add?.('dragging');
  }
});

$('kanban')?.addEventListener('dragend', () => {
  kanbanDragTaskId = null;
  document.querySelectorAll('.kanban-card.dragging, .kanban-col.drag-over')?.forEach?.((el) => {
    el.classList?.remove?.('dragging', 'drag-over');
  });
});

$('kanban')?.addEventListener('dragover', (e) => {
  if (isTimeMachine || !kanbanDragTaskId) return;
  const col = e.target?.closest?.('[data-kanban-col]');
  if (!col) return;
  e.preventDefault?.();
  col.classList?.add?.('drag-over');
});

$('kanban')?.addEventListener('dragleave', (e) => {
  const col = e.target?.closest?.('[data-kanban-col]');
  if (!col) return;
  if (!e.relatedTarget || !col.contains?.(e.relatedTarget)) col.classList?.remove?.('drag-over');
});

$('kanban')?.addEventListener('drop', (e) => {
  const col = e.target?.closest?.('[data-kanban-col]');
  if (!col) return;
  e.preventDefault?.();
  col.classList?.remove?.('drag-over');
  if (isTimeMachine) return;
  const taskId = kanbanDragTaskId || e.dataTransfer?.getData?.('text/plain');
  kanbanDragTaskId = null;
  const targetStatus = col.dataset?.kanbanCol;
  if (taskId && targetStatus) void moveKanbanTask(taskId, targetStatus);
});

function renderGantt(data, m) {
  renderCtrl();
  wbsTable?.render();
  if (timelineMode === 'wbs' && wbsTable) {
    $('gantt').hidden = true;
    if ($('kanban')) $('kanban').hidden = true;
    $('timelineRange').textContent = '';
    return;
  }
  const draftPreview = timelineMode === 'gantt' && !isTimeMachine && wbsDirty();
  const canEditGantt = plannerMode && !isTimeMachine && !draftPreview;
  if (draftPreview) {
    data = wbsDraft.present;
    m = compute(data, m.today);
  }
  const timelineSimulation = draftPreview && simulation ? simulateDelays(data, delays) : simulationResult;
  const filtering = Boolean(
    normalizeQuery(taskFilters.query)
    || normalizeSelection(taskFilters.status).length
    || normalizeSelection(taskFilters.owner).length
    || normalizeSelection(taskFilters.milestone).length
    || taskFilters.riskOnly
  );
  const visibleTasks = filterTasks(data.tasks, { ...taskFilters, today: m.today });
  $('filterCount').textContent = `${visibleTasks.length} / ${data.tasks.length} 项任务`;
  if (timelineMode === 'kanban') {
    if (filtering && !visibleTasks.length) {
      $('gantt').hidden = true;
      $('kanban').hidden = false;
      $('timelineRange').textContent = '看板视图 · 无匹配任务';
      renderMarkup($('kanban'), '<p class="gantt-empty">没有匹配的任务。请调整条件或点击「清空筛选」。</p>');
      return;
    }
    renderKanban(data, m, visibleTasks);
    return;
  }
  $('gantt').hidden = false;
  if ($('kanban')) $('kanban').hidden = true;
  if (filtering && !visibleTasks.length) {
    $('timelineRange').textContent = '';
    renderMarkup($('gantt'), '<p class="gantt-empty">没有匹配的任务。请调整条件或点击「清空筛选」。</p>');
    return;
  }
  let timelineDiff = null;
  if (showBaselineGhost) {
    const basePlan = isTimeMachine ? (baselinePlanData || liveBackup?.data) : baselinePlanData;
    if (basePlan && basePlan.tasks) {
      try { timelineDiff = computeTimelineDiff(basePlan, data); } catch { /* 忽略 */ }
    }
  }
  const I = m.info;
  const ghostDays = [];
  if (showBaselineGhost && timelineDiff) {
    for (const item of Object.values(timelineDiff.tasks)) {
      if (item.baselineStart) ghostDays.push(toDay(item.baselineStart));
      if (item.baselineEnd) ghostDays.push(toDay(item.baselineEnd) + 1);
    }
  }
  const days = [...data.tasks.flatMap((t) => [I[t.id].s, I[t.id].e + 1, I[t.id].forecastEnd + 1, ...(timelineSimulation ? [toDay(timelineSimulation.tasks[t.id].end) + 1] : [])]), toDay(m.today), ...m.milestones.map((x) => toDay(x.due) + 1), ...ghostDays];
  const min = Math.min(...days) - 1, max = Math.max(...days) + 1, n = max - min;
  const pct = (d) => ((d - min) / n) * 100;
  $('timelineRange').textContent = `${fromDay(min + 1)} 至 ${fromDay(max - 1)}`;
  const fit = scale === 'fit';
  const innerW = fit ? null : n * PX[scale];
  const chart = $('gantt');
  const labelWidth = chart.querySelector?.('.lhead')?.offsetWidth ?? 220;
  const trackW = Math.max(1, (chart.clientWidth || 820) - labelWidth);
  const totalW = fit ? trackW : Math.max(trackW, innerW);

  // 行布局:里程碑分组行 + (未折叠时)任务行
  const groups = m.milestones.map((ms) => ({ ms, tasks: visibleTasks.filter((t) => t.milestone === ms.id) }))
    .filter(group => !filtering || group.tasks.length);
  const rows = [];
  let y = 0;
  for (const g of groups) {
    const isC = collapsed.has(g.ms.id);
    rows.push({ type: 'g', g, y, h: GH, isC });
    y += GH;
    if (!isC) for (const t of g.tasks) { rows.push({ type: 't', t, y, h: RH }); y += RH; }
  }
  const H = y;
  const trow = new Map(rows.filter((r) => r.type === 't').map((r) => [r.t.id, r]));

  // 刻度与网格
  let ticks = '', grid = '';
  const tick = (d, label) => { ticks += `<span style="left:${pct(d)}%">${label}</span>`; grid += `<div class="gl" style="left:${pct(d)}%"></div>`; };
  const dow = (d) => new Date(d * 86400000).getUTCDay();
  if (scale === 'day') {
    for (let d = min; d <= max; d++) {
      const dd = fromDay(d);
      tick(d, d === min || dd.endsWith('-01') ? dd.slice(5) : dd.slice(8));
      if (dow(d) === 0 || dow(d) === 6) grid += `<div class="we" style="left:${pct(d)}%;width:${100 / n}%"></div>`;
    }
  } else if (scale === 'week') {
    for (let d = min; d <= max; d++) {
      if (dow(d) === 1) tick(d, fromDay(d).slice(5));
      if (dow(d) === 0 || dow(d) === 6) grid += `<div class="we" style="left:${pct(d)}%;width:${100 / n}%"></div>`;
    }
  } else if (scale === 'month') {
    for (let d = min; d <= max; d++) {
      const dd = fromDay(d);
      if (dd.endsWith('-01')) tick(d, dd.slice(0, 7));
      else if (dow(d) === 1) grid += `<div class="gl weak" style="left:${pct(d)}%"></div>`;
    }
  } else {
    for (const d of computeFitTickDays(min, max, trackW, toDay(m.today))) tick(d, fromDay(d).slice(5));
  }

  // 左侧列表
  const left = rows.map((r) => {
    if (r.type === 'g') {
      const ms = r.g.ms;
      return `<div class="lgroup ${selected === ms.id ? 'sel' : ''}" tabindex="-1" data-toggle="${esc(ms.id)}" title="点击${r.isC ? '展开' : '折叠'}">
        <span class="car">${r.isC ? '▸' : '▾'}</span><b>${esc(ms.name)}</b>
        <span class="gmeta">${filtering ? `${r.g.tasks.length}/${ms.taskCount}` : ms.taskCount} 个任务 · ${Math.round(ms.progress)}%</span>${delayBadge(ms)}</div>`;
    }
    const t = r.t, i = I[t.id];
    const claim = getTaskClaim(t.id);
    const claimBadge = !isTimeMachine && claim?.state === 'active'
      ? `<span class="gantt-claim-badge active" aria-label="已由 ${esc(claim.actor)} 认领，剩余 ${claim.remainingMinutes ?? claim.ttlMinutes} 分钟" title="已由 ${esc(claim.actor)} 认领 · 剩余 ${claim.remainingMinutes ?? claim.ttlMinutes}m${claim.note ? ' · ' + esc(claim.note) : ''}">🔒 ${esc(claim.actor)}</span>`
      : !isTimeMachine && claim?.state === 'stale'
        ? `<span class="gantt-claim-badge stale" aria-label="${esc(claim.actor)} 租约已超时 ${claim.overdueMinutes ?? 0} 分钟，可接管" title="${esc(claim.actor)} 租约已超时 ${claim.overdueMinutes ?? 0}m · 可接管">⚠️ 超时</span>`
        : '';
    const statusCls = t.status === 'blocked' ? 'st-blocked red'
      : t.status === 'done' ? 'st-done'
        : t.status === 'doing' ? (i.overdue ? 'st-doing yellow' : 'st-doing')
          : (i.overdue ? 'st-todo yellow' : 'st-todo');
    const statusLabel = t.status !== 'blocked' && i.overdue
      ? (t.status === 'doing' ? '进行中·逾期' : '逾期')
      : STATUS[t.status];
    return `<div class="lrow st-row-${esc(t.status)} ${selected === t.id ? 'sel' : ''}" tabindex="-1" data-id="${esc(t.id)}" title="${esc(t.title)}">
      <div class="t"><span class="title">${esc(t.title)}</span></div>
      <div class="s"><span class="id ${i.critical ? 'crit' : ''}" title="${i.critical ? '关键路径' : ''}">${i.critical ? '★ ' : ''}${esc(t.id)}</span><span class="task-owner" title="计划负责人 ${esc(t.owner)}">${esc(t.owner)}</span>${claimBadge}<span class="task-status ${statusCls}">${t.status === 'doing' ? '<i class="status-dot" aria-hidden="true"></i>' : ''}${statusLabel} · ${t.progress}%</span></div></div>`;
  }).join('');

  // 时间线:条带与柱
  let bands = '', bars = '';
  for (const r of rows) {
    if (r.type === 'g') {
      const g = r.g, ms = g.ms;
      bands += `<div class="gband" data-toggle="${esc(ms.id)}" style="top:${r.y}px;height:${GH}px"></div>`;
      if (g.tasks.length) {
        const s = Math.min(...g.tasks.map((t) => I[t.id].s));
        const e = Math.max(...g.tasks.map((t) => I[t.id].e)) + 1;
        const fe = Math.max(...g.tasks.map((t) => I[t.id].forecastEnd)) + 1;
        const cls = milestoneDelay(ms) ? 'red' : 'green';
        bars += `<div class="bar gsum ${cls}" style="left:${pct(s)}%;width:${((e - s) / n) * 100}%;top:${r.y + 12}px" title="${esc(ms.name)} ${fromDay(s)} ~ ${fromDay(e - 1)},进度 ${Math.round(ms.progress)}%"><i style="width:${Math.round(ms.progress)}%"></i></div>`;
        if (fe > e) bars += `<div class="bar slip" style="left:${pct(e)}%;width:${((fe - e) / n) * 100}%;top:${r.y + 12}px" title="预计延期 ${fe - e} 天"></div>`;
      }
      continue;
    }
    const t = r.t, i = I[t.id], sel = selected === t.id ? 'sel' : '';
    const dragAttr = canEditGantt ? `data-plan-drag="${esc(t.id)}" data-days="${n}"` : '';
    const dragCls = canEditGantt ? 'draggable' : '';
    bands += `<div class="band ${sel}" data-id="${esc(t.id)}" data-gantt-task="${esc(t.id)}" style="top:${r.y}px;height:${RH}px"></div>`;
    const handles = canEditGantt ? `<span class="resize-handle start" data-plan-resize="start" title="拉伸开始日期"></span>
      <span class="resize-handle end" data-plan-resize="end" title="拉伸结束日期"></span>
      <i class="dep-anchor in" data-dep-to="${esc(t.id)}" title="接收前置依赖"></i>
      <i class="dep-anchor out" data-dep-from="${esc(t.id)}" title="拖到下游任务以建立依赖"></i>` : '';
    if (showBaselineGhost && timelineDiff && timelineDiff.tasks[t.id]) {
      const btask = timelineDiff.tasks[t.id];
      if (btask.baselineStart && btask.baselineEnd) {
        const bs = toDay(btask.baselineStart), be = toDay(btask.baselineEnd);
        const shift = btask.endShiftDays;
        const shiftBadge = shift > 0
          ? `<span class="ghost-badge red">+${shift}天</span>`
          : shift < 0
            ? `<span class="ghost-badge green">${shift}天</span>`
            : '';
        bars += `<div class="bar ghost" style="left:${pct(bs)}%;width:${((be - bs + 1) / n) * 100}%;top:${r.y + 10}px" title="基线排期: ${btask.baselineStart} ~ ${btask.baselineEnd}${shift ? ` (排期偏移 ${shift > 0 ? '+' : ''}${shift} 天)` : ''}">${shiftBadge}</div>`;
      }
    }
    bars += `<div class="bar plan st-bar-${esc(t.status)} ${dragCls} ${sel}" ${dragAttr} data-gantt-task="${esc(t.id)}" style="left:${pct(i.s)}%;width:${(i.dur / n) * 100}%;top:${r.y + 10}px" title="${canEditGantt ? '拖拽平移计划排期：' : '计划 '}${t.start} ~ ${t.end}">${handles}</div>`;
    if (t.actualStart) {
      const as = toDay(t.actualStart), ae = t.actualEnd ? toDay(t.actualEnd) : Math.max(as, toDay(m.today));
      bars += `<div class="bar act st-act-${esc(t.status)} ${i.health}" style="left:${pct(as)}%;width:${((ae - as + 1) / n) * 100}%;top:${r.y + 26}px" title="实际 ${t.actualStart} ~ ${t.actualEnd || '进行中'},进度 ${t.progress}%"><i style="width:${t.progress}%"></i></div>`;
    }
    if (i.slip > 0 && t.status !== 'done')
      bars += `<div class="bar slip" style="left:${pct(i.e + 1)}%;width:${(i.slip / n) * 100}%;top:${r.y + 10}px" title="预计延期 ${i.slip} 天"></div>`;
    if (timelineSimulation) {
      const sim = timelineSimulation.tasks[t.id], ss = toDay(sim.start), se = toDay(sim.end);
      bars += `<div class="bar simulation ${sim.critical ? 'critical' : ''}" data-sim-drag="${esc(t.id)}" data-days="${n}" style="left:${pct(ss)}%;width:${((se - ss + 1) / n) * 100}%;top:${r.y + 39}px" title="拖动模拟延期：${sim.start} ~ ${sim.end}，延期 ${sim.delayDays} 天"></div>`;
    }
  }

  // 依赖线(两端任务都可见时才画)
  let paths = '';
  for (const t of data.tasks) for (const d of t.deps) {
    const ra = trow.get(d), rb = trow.get(t.id);
    if (!ra || !rb) continue;
    const a = I[d], b = I[t.id];
    const anchorY = canEditGantt ? 31 : 15;
    const x1 = pct(a.e + 1), y1 = ra.y + anchorY, x2 = pct(b.s), y2 = rb.y + anchorY;
    const cls = [a.critical && b.critical ? 'crit' : '', selected === t.id || selected === d ? 'hl' : ''].join(' ');
    const curve = `M${x1} ${y1} C${x1 + 1.5} ${y1},${x2 - 1.5} ${y2},${x2} ${y2}`;
    paths += `<path class="${cls}" d="${curve}" marker-end="url(#${a.critical && b.critical ? 'depArrowCritical' : 'depArrow'})"/>`;
    if (canEditGantt) paths += `<path class="dep-hit" d="${curve}" data-unlink-from="${esc(d)}" data-unlink-to="${esc(t.id)}" tabindex="0" role="button" aria-label="解除 ${esc(d)} 到 ${esc(t.id)} 的依赖"><title>解除 ${esc(d)} → ${esc(t.id)} 的依赖</title></path>`;
  }

  const msLabels = layoutMilestoneLabels(groups.map(({ ms: x }) => ({ id: x.id, name: x.name, leftPct: pct(toDay(x.due) + 1) })), totalW, selected);
  const msl = groups.map(({ ms: x }) => {
    const pos = msLabels.get(x.id);
    const label = pos?.visible ? `<em class="${pos.align === 'right' ? 'flip' : ''}" style="bottom:${2 + pos.lane * 18}px">◆ ${esc(x.name)}</em>` : '';
    return `<div class="msline ${selected === x.id ? 'sel' : ''}" style="left:${pct(toDay(x.due) + 1)}%" title="${esc(x.name)}（${esc(x.due)}）">${label}</div>`;
  }).join('');
  const todayX = pct(toDay(m.today));
  const today = `<div class="todayline" style="left:${todayX}%"></div>`;
  const todayLabel = `<b class="today-label" style="left:clamp(20px, ${todayX}%, 100% - 20px)">今天</b>`;

  const tailPad = groups.length ? 26 : 0;
  const totalH = H + tailPad;
  renderMarkup(chart, `<div class="gwrap" style="--track-min:${innerW || 0}px">
    <div class="lhead">任务与状态</div><div class="thead">${ticks}${todayLabel}</div>
    <div class="task-column" style="padding-bottom:${tailPad}px">${left}</div><div class="tl" style="height:${totalH}px">${grid}${bands}${bars}
    <svg class="deps" viewBox="0 0 100 ${totalH}" preserveAspectRatio="none">
      <defs>${['depArrow', 'depArrowCritical'].map((id) => `<marker id="${id}" markerUnits="userSpaceOnUse" markerWidth=".8" markerHeight="7" viewBox="0 0 8 8" preserveAspectRatio="none" refX="8" refY="4" orient="auto"><polygon points="0,0 8,4 0,8"/></marker>`).join('')}</defs>
      ${paths}<path class="dep-draft" aria-hidden="true"/></svg>${msl}${today}</div></div>`);

  if (scrollToTodayNext && !fit) {
    chart.scrollLeft = Math.max(0, (pct(toDay(m.today)) / 100) * totalW - trackW / 2);
  }
  scrollToTodayNext = false;
}

document.addEventListener?.('keydown', (e) => {
  if (e.key !== 'Escape' || !selected || e.defaultPrevented || e.isComposing) return;
  if (document.querySelector?.('dialog[open]')) return;
  if (planGesture) return;
  closeInspector();
});

function renderRisks(data, m) {
  const tasks = new Map(data.tasks.map((task) => [task.id, task]));
  $('riskCount').textContent = `${m.risks.length} 项`;
  renderMarkup($('risks'), m.risks.length
    ? m.risks.map((r) => {
      const task = tasks.get(r.id);
      const [label, tone] = task?.status === 'blocked' ? ['阻塞', 'red'] : m.info[r.id]?.overdue ? ['逾期', 'yellow'] : ['延期风险', 'yellow'];
      const title = task?.title || m.milestones.find((ms) => ms.id === r.id)?.name || r.id;
      const prefix = task ? title : `里程碑 ${title}`;
      const reason = r.text.startsWith(prefix) ? r.text.slice(prefix.length).trim() : r.text;
      return `<li><button type="button" class="risk-item ${selected === r.id ? 'sel' : ''}" data-id="${esc(r.id)}" aria-pressed="${selected === r.id}">
        <span class="status-chip ${tone}">${label}</span><span><strong>${esc(title)}</strong><small>${esc(r.id)} · ${esc(reason)}</small></span><span aria-hidden="true">›</span></button></li>`;
    }).join('')
    : '<li class="empty">暂无需要关注的风险</li>');
}

function delayBadge(ms) {
  const delay = milestoneDelay(ms);
  return delay ? `<span class="status-chip red milestone-delay">${t(`${delay.label} ${delay.days} 天`)}</span>` : '';
}

function renderMilestones(m) {
  if (!m.milestones.length) {
    renderMarkup($('milestones'), '<p class="empty">暂无里程碑</p>');
    return;
  }
  const q = normalizeQuery($('milestoneSearch')?.value || '');
  const filtered = q
    ? m.milestones.filter((ms) => `${ms.id} ${ms.name}`.toLowerCase().includes(q))
    : m.milestones;
  if (!filtered.length) {
    renderMarkup($('milestones'), '<div class="team-table-wrap ms-table-wrap"><p class="gantt-empty">没有匹配的里程碑。</p></div>');
    return;
  }
  if (milestoneViewMode === 'chart') {
    renderMarkup($('milestones'), renderMilestoneCompareSvg(filtered, milestoneDelay, esc));
    return;
  }
  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / MS_PAGE_SIZE));
  if (milestonePage > totalPages) milestonePage = totalPages;
  if (milestonePage < 1) milestonePage = 1;
  const startIdx = (milestonePage - 1) * MS_PAGE_SIZE;
  const pageItems = filtered.slice(startIdx, startIdx + MS_PAGE_SIZE);

  const rows = pageItems.map((ms) => {
    const progress = Math.round(ms.progress);
    const delay = milestoneDelay(ms);
    const countText = ms.taskCount ? `${ms.doneCount} / ${ms.taskCount}` : '0 / 0';
    const progressHtml = ms.taskCount
      ? `<div class="ms-progress-cell"><progress value="${ms.progress}" max="100" aria-label="${esc(ms.name)}完成进度"></progress><span>${progress}%</span></div>`
      : '<span class="empty">暂无任务</span>';
    const dueHtml = `<time datetime="${ms.due}">${ms.due}</time>${delay?.label === '预计延期' ? `<small class="ms-forecast">预计 <time datetime="${ms.forecast}">${ms.forecast}</time></small>` : ''}`;
    const actionHtml = ms.taskCount
      ? `<button type="button" class="btn-sm stage-jump" data-show-stage="${esc(ms.id)}" aria-label="查看${esc(ms.name)}的甘特任务">查看阶段任务</button>`
      : '<span class="empty">—</span>';
    return `<tr>
      <td><div class="ms-stage-cell"><span class="ms-id">${esc(ms.id)}</span><strong>${esc(ms.name)}</strong>${delayBadge(ms)}</div></td>
      <td>${countText}</td>
      <td>${progressHtml}</td>
      <td>${dueHtml}</td>
      <td class="ms-action-cell">${actionHtml}</td>
    </tr>`;
  }).join('');

  const pageBtns = totalPages > 1
    ? `<div class="ms-pagination" role="navigation" aria-label="里程碑分页">
        <span class="empty">共 ${total} 项 · 第 ${milestonePage} / ${totalPages} 页</span>
        <div class="ms-page-btns">
          <button type="button" class="btn-sm" data-ms-page="${milestonePage - 1}" ${milestonePage <= 1 ? 'disabled' : ''}>上一页</button>
          ${Array.from({ length: totalPages }, (_, i) => i + 1).map((p) => `<button type="button" class="btn-sm ${p === milestonePage ? 'on' : ''}" data-ms-page="${p}" aria-current="${p === milestonePage ? 'page' : 'false'}">${p}</button>`).join('')}
          <button type="button" class="btn-sm" data-ms-page="${milestonePage + 1}" ${milestonePage >= totalPages ? 'disabled' : ''}>下一页</button>
        </div>
      </div>`
    : '';

  renderMarkup($('milestones'), `<div class="team-table-wrap ms-table-wrap"><table class="team-load-table ms-table">
    <thead><tr><th>阶段</th><th>已完成/总计</th><th>进度</th><th>计划交付</th><th>操作</th></tr></thead>
    <tbody>${rows}</tbody>
  </table></div>${pageBtns}`);
}

$('milestones')?.addEventListener('click', (e) => {
  const pageBtn = e.target?.closest?.('[data-ms-page]');
  if (!pageBtn || !last) return;
  const next = Number(pageBtn.dataset.msPage);
  if (!Number.isFinite(next)) return;
  milestonePage = next;
  renderMilestones(last.m);
});
$('milestoneSearch')?.addEventListener('input', () => {
  milestonePage = 1;
  if (last) renderMilestones(last.m);
});

function renderLoad(m) {
  const loadEl = $('load');
  if (!loadEl || !last?.data) return;
  const analysis = analyzeLoad(last.data);
  const unfinished = last.data.tasks.filter((t) => t.status !== 'done');
  if (!unfinished.length) {
    loadEl.innerHTML = '<span class="empty">没有未完成任务</span>';
    return;
  }

  const mergedOwners = new Map(getMergedOwners(last.data).map((o) => [o.id, o]));
  const memberSet = new Set(Object.keys(analysis.load));
  for (const t of unfinished) {
    const claim = getTaskClaim(t.id);
    if (claim?.state === 'active') memberSet.add(claim.actor);
  }

  const members = [...memberSet].map((id) => {
    const profile = mergedOwners.get(id);
    const kind = profile?.kind || inferActorKind(id);
    const role = profile?.role || '';
    const ownedTasks = unfinished.filter((t) => t.owner === id);
    const claimedTasks = unfinished.filter((t) => {
      const c = getTaskClaim(t.id);
      return c?.state === 'active' && c.actor === id;
    });
    const taskMap = new Map([...ownedTasks, ...claimedTasks].map((t) => [t.id, t]));
    const tasks = [...taskMap.values()];
    const doingCount = tasks.filter((t) => t.status === 'doing').length;
    const blockedCount = tasks.filter((t) => t.status === 'blocked').length;
    const todoCount = tasks.filter((t) => t.status === 'todo').length;
    const weekPeaks = analysis.weeks.map((w) => analysis.load[id]?.[w] || 0);
    const maxPeak = Math.max(0, ...weekPeaks);
    return {
      id,
      label: role ? `${id} (${role})` : id,
      kind,
      tasks,
      doingCount,
      blockedCount,
      todoCount,
      activeClaims: claimedTasks.length,
      weekPeaks,
      maxPeak,
    };
  }).sort((a, b) => b.maxPeak - a.maxPeak || b.blockedCount - a.blockedCount || b.doingCount - a.doingCount || a.id.localeCompare(b.id, 'zh-CN'));

  if (!loadMemberInitialized && members.length) {
    loadMemberInitialized = true;
    expandedLoadMembers.clear();
    expandedLoadMembers.add(members[0].id);
  }

  const conflictCount = members.filter((item) => item.maxPeak >= 3).length;
  const totalBlocked = unfinished.filter((t) => t.status === 'blocked').length;
  const totalDoing = unfinished.filter((t) => t.status === 'doing').length;
  const activeAgentCount = new Set(
    unfinished
      .map((t) => getTaskClaim(t.id))
      .filter((c) => c?.state === 'active' && c.actorKind === 'agent')
      .map((c) => c.actor),
  ).size;

  const summaryHtml = `<div class="project-load-summary">
    <span class="team-count-pill">成员 ${members.length}</span>
    <span class="team-count-pill doing">进行中 ${totalDoing}</span>
    ${totalBlocked ? `<span class="team-count-pill blocked">阻塞 ${totalBlocked}</span>` : ''}
    ${activeAgentCount ? `<span class="team-count-pill ready">在岗 AI ${activeAgentCount}</span>` : ''}
    ${conflictCount ? `<span class="team-count-pill blocked">并行冲突 ${conflictCount} 人</span>` : '<span class="team-count-pill done">无 ≥3 并发冲突</span>'}
  </div>`;

  if (loadViewMode === 'chart') {
    loadEl.innerHTML = `${summaryHtml}${renderMemberLoadSvg(computeMemberWorkload(last.data.tasks), esc)}`;
    return;
  }

  const head = analysis.weeks.map((w) => `<th>${fromDay(w).slice(5)}</th>`).join('');
  const rows = members.map((item) => {
    const kindBadge = `<span class="roster-kind ${item.kind}">${item.kind === 'agent' ? 'AI' : '人类'}</span>`;
    const isOpen = expandedLoadMembers.has(item.id);
    const weekCells = item.weekPeaks.map((c) => {
      const cls = c >= 3 ? 'collision' : c === 2 ? 'multi' : c ? 'normal' : 'idle';
      return `<td><span class="team-heat-cell ${cls}">${c || '—'}</span></td>`;
    }).join('');
    const taskCards = isOpen
      ? `<tr class="team-collision-row"><td colspan="${4 + analysis.weeks.length}">
          <div class="project-load-cards">
            ${item.tasks.map((t, idx) => {
              const claim = getTaskClaim(t.id);
              const claimTag = claim ? `<span class="claim-chip ${claim.state === 'stale' ? 'stale' : 'active'}">${esc(claim.actor)}</span>` : '';
              return `<article class="kanban-card st-${esc(t.status)}">
                <div class="kanban-card-head">
                  <span class="kanban-card-id"><span class="kanban-card-seq">${idx + 1}</span>${esc(t.id)} · ${esc(t.milestone)}</span>
                  <span>${t.progress}%</span>
                </div>
                <button type="button" class="action-task-title" data-follow-task="${esc(t.id)}">${esc(t.title)}</button>
                <div class="kanban-card-meta"><span>${STATUS[t.status]}</span><span>${esc(t.start.slice(5))} ~ ${esc(t.end.slice(5))}</span>${claimTag}</div>
              </article>`;
            }).join('')}
          </div>
        </td></tr>`
      : '';
    return `<tr>
      <td><div class="team-member-cell"><strong>${esc(item.label)}</strong>${kindBadge}</div></td>
      <td>${item.doingCount} 进行 · ${item.blockedCount} 阻塞 · ${item.todoCount} 待办</td>
      <td>${item.activeClaims ? `<span class="claim-chip active">${item.activeClaims} 项持锁</span>` : '<span class="empty">—</span>'}</td>
      ${weekCells}
      <td><button type="button" class="btn-sm" data-load-member="${esc(item.id)}" aria-expanded="${isOpen}">${isOpen ? '收起' : `明细 (${item.tasks.length})`}</button></td>
    </tr>${taskCards}`;
  }).join('');

  const suggestions = analysis.suggestions.map((s) => `<li>${esc(s.owner)}：${s.conflictDay} 出现冲突，可试将 ${esc(s.id)} 顺延至 ${s.start} ~ ${s.end}；需复核下游依赖和交付日期。</li>`).join('');
  loadEl.innerHTML = `${summaryHtml}<div class="team-table-wrap"><table class="team-load-table">
    <thead><tr><th>成员</th><th>未完成分布</th><th>当前持锁</th>${head}<th>任务明细</th></tr></thead>
    <tbody>${rows}</tbody>
  </table></div><div class="empty" style="font-size:12px;margin-top:6px">每周展示每日并行任务峰值；≥3 标红。</div>${suggestions ? `<ul class="load-suggestions">${suggestions}</ul>` : '<div class="empty">暂无资源冲突建议</div>'}`;
}

$('load')?.addEventListener('click', (e) => {
  const btn = e.target?.closest?.('[data-load-member]');
  if (!btn || !last) return;
  const id = btn.dataset.loadMember;
  if (expandedLoadMembers.has(id)) expandedLoadMembers.delete(id);
  else expandedLoadMembers.add(id);
  renderLoad(last.m);
});

const EVENT_TYPE_LABELS = {
  claim: '认领任务',
  release: '主动释放',
  complete_release: '完工自动释放',
  auto_reconcile_done: '完工自愈清理',
  cleanup_orphan: '清理孤儿租约',
  takeover: '超时确认接管',
  force_takeover: '强制接管',
  force_release: '强制解锁',
  force_plan_override: '规划强制覆盖',
  plan_task_removed: '规划移除持锁任务',
};

function renderClaimsLiveCard(data, m) {
  const bodyEl = $('claimsLiveBody');
  const noticeEl = $('claimsLiveNotice');
  if (!bodyEl) return;
  const events = $('claimsLiveEvents');
  if (events) events.hidden = isTimeMachine || claimsFetchFailed || !claimsSnapshot;
  if ($('claimsProjectTag') && data?.project) $('claimsProjectTag').textContent = `当前项目：${data.project}`;
  if (isTimeMachine) {
    if (noticeEl) noticeEl.textContent = '历史回放，不显示实时认领。退出时间机器后可查看和管理当前在岗动态与负责人名录。';
    renderMarkup(bodyEl, '');
    return;
  }
  if (claimsFetchFailed) {
    if (noticeEl) noticeEl.textContent = '暂时无法读取实时认领动态，请点击右上角「刷新动态」重试。';
    renderMarkup(bodyEl, '<p class="empty">认领状态未知（离线或接口错误）</p>');
    return;
  }
  if (!claimsSnapshot) {
    if (noticeEl) noticeEl.textContent = '正在读取在岗执行动态…';
    return;
  }
  const summary = claimsSnapshot.summary || { active: 0, stale: 0, orphaned: 0 };
  const readyMap = new Set(readyTasks(data.tasks, m.today).map(({ task }) => task.id));
  const taskMap = new Map(data.tasks.map((t) => [t.id, t]));
  const allClaims = Object.values(claimsSnapshot.claims || {});
  const activeOrStale = allClaims.filter((c) => c.state === 'active' || c.state === 'stale');
  const orphanedClaims = allClaims.filter((c) => c.state === 'orphaned');

  if (noticeEl) {
    const parts = [
      `在岗活跃认领 ${summary.active || 0} 项`,
      `超时可接管 ${summary.stale || 0} 项`,
      ...(summary.orphaned ? [`孤儿租约 ${summary.orphaned} 项`] : []),
    ];
    noticeEl.textContent = parts.join(' · ') + '（倒计时为近似提示，写操作以服务端代次校验为准）';
  }

  // 1) 在岗与超时认领列表
  const claimsListMarkup = activeOrStale.length
    ? `<ul class="live-claims-list">${activeOrStale.map((c) => {
      const task = taskMap.get(c.taskId);
      const isStale = c.state === 'stale';
      const chip = isStale
        ? `<span class="claim-chip stale">⚠️ 超时 ${c.overdueMinutes ?? 0}m · 可接管</span>`
        : `<span class="claim-chip active">🔒 持锁中 · 剩余 ${c.remainingMinutes ?? c.ttlMinutes}m</span>`;
      const ownerDiff = task && task.owner !== c.actor
        ? `计划负责人：${esc(task.owner)} · 执行人：<b>${esc(c.actor)}</b>`
        : `执行人：<b>${esc(c.actor)}</b>（${c.actorKind === 'human' ? '人类负责人' : 'AI 智能体'}）`;
      const actions = isStale
        ? `<button type="button" class="btn-sm" data-claim-op="takeover" data-claim-task="${esc(c.taskId)}">确认接管</button>
           <button type="button" class="btn-sm" data-claim-op="heartbeat" data-claim-task="${esc(c.taskId)}">原持有人续租</button>
           <button type="button" class="btn-sm" data-claim-op="force_release" data-claim-task="${esc(c.taskId)}">强制解锁</button>`
        : `<button type="button" class="btn-sm" data-claim-op="heartbeat" data-claim-task="${esc(c.taskId)}">续租/备注</button>
           <button type="button" class="btn-sm" data-claim-op="release" data-claim-task="${esc(c.taskId)}">释放</button>
           <button type="button" class="btn-sm" data-claim-op="force_takeover" data-claim-task="${esc(c.taskId)}">强制接管</button>
           <button type="button" class="btn-sm" data-claim-op="force_release" data-claim-task="${esc(c.taskId)}">强制解锁</button>`;
      return `<li class="live-claim-item ${isStale ? 'stale' : 'active'}">
        <div class="live-claim-head">
          <button type="button" class="action-task-title" data-follow-task="${esc(c.taskId)}">${esc(c.taskId)} · ${esc(task?.title || '未知任务')}</button>
          ${chip}
        </div>
        <div class="live-claim-meta">${ownerDiff} · 到期 ${esc(new Date(c.expiresAt).toLocaleTimeString())} · 代次 <code>${esc(c.leaseId.slice(0, 8))}</code></div>
        ${c.note ? `<div class="live-claim-note">最新进展：${esc(c.note)}</div>` : ''}
        <div class="action-item-buttons">${actions}</div>
      </li>`;
    }).join('')}</ul>`
    : `<p class="empty">当前没有正在持锁或超时待接管的任务。可在「今日行动」或任务详情中认领任务。</p>`;

  const orphanMarkup = orphanedClaims.length
    ? `<div class="orphan-notice">
        <span>发现 ${orphanedClaims.length} 项任务已不存在的孤儿租约：${orphanedClaims.map((c) => `${esc(c.taskId)}（${esc(c.actor)}）`).join('、')}</span>
        <button type="button" class="btn-sm" data-cleanup-orphans>一键清理孤儿租约</button>
      </div>`
    : '';

  // 2) 多负责人分类概览 (计划负责人 vs 当前在岗执行 actor)
  const owners = getMergedOwners(data);
  const rosterRows = owners.map((member) => {
    const plannedTasks = data.tasks.filter((t) => t.owner === member.id && t.status !== 'done');
    const activeExec = activeOrStale.filter((c) => c.actor === member.id && c.state === 'active');
    const staleExec = activeOrStale.filter((c) => c.actor === member.id && c.state === 'stale');
    const unclaimedReady = plannedTasks.filter((t) => readyMap.has(t.id) && !getTaskClaim(t.id));
    const kindBadge = member.kind === 'human'
      ? '<span class="roster-kind human">人类成员</span>'
      : '<span class="roster-kind agent">AI 智能体</span>';
    return `<tr>
      <td><b>${esc(member.label || member.id)}</b>${member.label && member.label !== member.id ? ` <small class="empty">(${esc(member.id)})</small>` : ''}</td>
      <td>${kindBadge}</td>
      <td>${plannedTasks.length} 项</td>
      <td>${activeExec.length ? `<b>${activeExec.length} 项</b>` : '0'}${staleExec.length ? ` <span class="yellow">(超时 ${staleExec.length})</span>` : ''}</td>
      <td>${unclaimedReady.length} 项</td>
      <td>${member.defaultTtlMinutes ?? defaultClaimTtl(member.kind)}m</td>
    </tr>`;
  }).join('');

  renderMarkup(bodyEl, `
    <div class="m9-live-section">
      <h3>在岗认领与超时预警</h3>
      ${orphanMarkup}
      ${claimsListMarkup}
    </div>
    <div class="m9-live-section">
      <h3>多负责人与智能体协同概览<small class="empty">计划归属按 owner 统计，在岗持锁按 actor 另计</small></h3>
      <div class="loadw">
        <table class="load m9-roster-table">
          <thead><tr><th>负责人 / 智能体</th><th>分类</th><th>未完计划归属</th><th>当前持锁执行</th><th>待认领可开工</th><th>默认租约</th></tr></thead>
          <tbody>${rosterRows || '<tr><td colspan="6" class="empty">暂无负责人</td></tr>'}</tbody>
        </table>
      </div>
    </div>
  `);
  renderClaimEvents(claimsSnapshot);
}

function renderClaimEvents({ activityLog = [], auditLog = [] }) {
  const list = $('claimsLiveEventList');
  if (!list) return;
  const isAudit = liveEventTab === 'audit';
  $('claimsLiveEventsSummary').textContent = `近期协同事件与审计流（常规 ${activityLog.length} 条 · 审计 ${auditLog.length} 条）`;
  const activity = $('claimsActivityTab');
  const audit = $('claimsAuditTab');
  activity.textContent = `常规协同 (${activityLog.length})`;
  audit.textContent = `接管与强制解锁审计 (${auditLog.length})`;
  activity.classList.toggle('on', !isAudit);
  audit.classList.toggle('on', isAudit);
  activity.setAttribute('aria-pressed', String(!isAudit));
  audit.setAttribute('aria-pressed', String(isAudit));
  const events = (isAudit ? auditLog : activityLog).slice(-12).reverse();
  const markup = events.length
    ? `<ul class="live-events-list">${events.map((ev) => {
      const label = EVENT_TYPE_LABELS[ev.type] || ev.type;
      const timeStr = ev.at ? new Date(ev.at).toLocaleTimeString() : '';
      const extra = [
        ev.actor ? `操作人 ${ev.actor}` : '',
        ev.previousActor ? `原持有人 ${ev.previousActor}` : '',
        ev.reason ? `原因：${ev.reason}` : '',
        ev.note ? `备注：${ev.note}` : '',
      ].filter(Boolean).join(' · ');
      return `<li><span class="ev-time">${esc(timeStr)}</span> <b>${esc(ev.taskId || '')}</b> <span class="ev-type">${esc(label)}</span> <span class="ev-meta">${esc(extra)}</span></li>`;
    }).join('')}</ul>`
    : `<p class="empty">${isAudit ? '暂无强制接管或强制解锁审计记录。' : '暂无近期协同动态记录。'}</p>`;
  renderMarkup(list, markup);
}

function openClaimActionDialog(op, taskId) {
  if (!last || isTimeMachine) return;
  const task = last.data.tasks.find((item) => item.id === taskId);
  if (!task) return;
  const claim = getTaskClaim(taskId);
  claimActionState = { op, taskId, claim, busy: false };

  const titles = {
    claim: `认领任务 ${task.id}`,
    heartbeat: `续租与更新心跳备注 (${task.id})`,
    release: `释放任务认领锁 (${task.id})`,
    takeover: `确认接管超时租约 (${task.id})`,
    force_takeover: `强制接管任务锁 (${task.id})`,
    force_release: `强制解锁任务 (${task.id})`,
  };
  $('claimActionTitle').textContent = titles[op] || `任务锁操作 (${task.id})`;
  $('claimActionSummary').textContent = claim
    ? `当前持锁人：${claim.actor}（${claim.state === 'active' ? `剩余 ${claim.remainingMinutes ?? claim.ttlMinutes}m` : `已超时 ${claim.overdueMinutes ?? 0}m`}，代次 ${claim.leaseId.slice(0, 8)}）`
    : `任务：${task.id} ${task.title} · 计划负责人：${task.owner}`;

  const defaultActor = (op === 'heartbeat' || op === 'release') && claim
    ? claim.actor
    : (getPreferredActor() || task.owner || 'codex');
  $('claimActionActor').value = defaultActor;
  $('claimActionActor').readOnly = op === 'heartbeat' || op === 'release';
  $('claimActionActorFields').hidden = op === 'force_release';
  $('claimActionTypeRow').hidden = op === 'release' || op === 'force_release';

  const { kind, ttl } = resolveMemberKindAndTtl(defaultActor);
  $('claimActionKind').value = claim?.actorKind && op === 'heartbeat' ? claim.actorKind : kind;
  $('claimActionTtl').value = claim?.ttlMinutes && op === 'heartbeat' ? claim.ttlMinutes : ttl;

  $('claimActionNoteRow').hidden = op === 'release' || op === 'force_release';
  $('claimActionNote').value = claim?.note && op === 'heartbeat' ? claim.note : '';
  $('claimActionStartRow').hidden = !(op === 'claim' || op === 'takeover' || op === 'force_takeover') || task.status !== 'todo';
  $('claimActionStartImmediately').checked = false;

  $('claimActionTakeoverRow').hidden = op !== 'takeover';
  $('claimActionTakeoverConfirm').checked = false;

  const isForce = op === 'force_takeover' || op === 'force_release';
  $('claimActionReasonRow').hidden = !isForce;
  $('claimActionReason').required = isForce;
  $('claimActionReason').value = '';

  $('claimActionStatus').textContent = '';
  $('submitClaimAction').disabled = false;
  $('claimActionDialog')?.showModal?.();
}

$('tmExit')?.addEventListener('click', () => exitTimeMachine(true));
$('tmBannerExit')?.addEventListener('click', () => exitTimeMachine(true));
$('tmPlayPause')?.addEventListener('click', togglePlay);
$('tmSlider')?.addEventListener('input', (e) => {
  stopPlay();
  historyRequest++;
  historyFetch?.abort();
  clearTimeout(historySeekTimer);
  historySeekTimer = null;
  if (historySliderFrame !== null) cancelAnimationFrame(historySliderFrame);
  historySliderFrame = null;
  const index = Number(e.target.value);
  if (!historyCache.has(historyCommits[index]?.hash)) {
    historySeekTimer = setTimeout(() => {
      historySeekTimer = null;
      void loadHistoryFrame(index);
    }, 100);
    return;
  }
  historySliderFrame = requestAnimationFrame(() => {
    historySliderFrame = null;
    void loadHistoryFrame(index);
  });
});
document.addEventListener('change', async (e) => {
  if (e.target?.id === 'showBaselineGhost') {
    showBaselineGhost = Boolean(e.target.checked);
    if (showBaselineGhost && !baselinePlanData) {
      await ensureBaselinePlan();
    }
    renderAll(false);
  }
});

const m5Panels = installM5Panels({
  getLive: () => !isTimeMachine && last?.epoch === workspaceEpoch ? last : null,
  apiUrl, refresh, downloadFile, esc,
  onCapacityConfig(projectId, config) {
    if (wbsProject !== projectId || !wbsDraft) return;
    wbsCalendar = config;
    wbsDraft.configure({ calendarConfig: config, archiveMeta: last?.archiveMeta });
    wbsTable?.render();
  },
  rerenderDetail() {
    if (!last) return;
    inspectorPanel.render();
    if ($('taskDialog')?.open && $('taskIssue') && editingTask && !isCreatingTask) $('taskIssue').innerHTML = m5Panels.issueMarkup(editingTask.id);
  },
});
function closeInspector() {
  inspectorPanel.resetHistory();
  selected = null;
  if (last) renderAll(false);
}

let inspectorTeam = [];
async function refreshInspectorTeam() {
  try {
    const response = await fetch('/api/team');
    const { members } = await response.json();
    if (response.ok && Array.isArray(members)) inspectorTeam = members;
  } catch { /* The project roster and inferred actor kind are still available. */ }
}

async function postInspector(path, payload) {
  if (!last || isTimeMachine || last.epoch !== workspaceEpoch) return { ok: false };
  markLocalWrite();
  const response = await fetch(apiUrl(path, last.projectId), {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload),
  });
  const result = await response.json().catch(() => ({}));
  return { ...result, ok: response.ok && result.ok === true };
}

const inspectorPanel = createInspectorPanel({
  container: $('detail'),
  stageEl: $('timelineStage'),
  getSnapshot() {
    const visible = last && (!isTimeMachine || last.isHistory);
    const task = visible ? last.data.tasks.find(({ id }) => id === selected) : null;
    const claim = task && !claimsFetchFailed ? getTaskClaim(task.id) : null;
    const roster = [...(claimsSnapshot?.roster || []), ...inspectorTeam];
    return {
      projectId: last?.projectId || selectedProjectId(), epoch: workspaceEpoch, revision: last?.revision,
      planUnavailable: !last,
      selected, task, milestone: visible ? last.m.milestones.find(({ id }) => id === selected) : null,
      taskInfo: last?.m.info[selected], allTasks: visible ? last.data.tasks : [], commits: last?.commits?.[selected],
      claim, claimsFetchFailed: claimsFetchFailed || !claimsSnapshot, decisions: decisionsSnapshot.decisions,
      isTimeMachine, historyFrame: isTimeMachine ? last?.revision : null, plannerMode,
      issueState: task && !isTimeMachine ? m5Panels.issueState(task.id) : null,
      ownerLabel: task ? formatOwnerAndActor(task, claim) : '',
      currentHumanActor: humanDecisionActor(getPreferredActor(), roster),
    };
  },
  actions: {
    onClose: closeInspector,
    onJumpTask: revealTimelineItem,
    onOpenTaskModal: (task) => openTaskModal(task, false),
    onClaimOp: openClaimActionDialog,
    onRefreshClaims: () => refreshClaims(),
    onCopyHandoff: openHandoffModal,
    onCopyTaskLink: copyTaskLink,
    onShowStage(id) {
      if (!last) return;
      setTaskFilters({ milestone: id });
      revealTimelineItem(id);
    },
    onOpenDecision: openDecisionDialog,
    onUpdateTask: (payload) => postInspector('/api/task', payload),
    onResolveDecision: (payload) => postInspector('/api/decisions/resolve', payload),
    onRefreshPlan: () => refresh({ forInspector: true }),
    onRefreshDecisions: () => refreshDecisions(),
  },
  i18n: { t, getLang: getLocale },
});

const archivePanel = installArchivePanel({
  getLive: () => !isTimeMachine && last?.epoch === workspaceEpoch ? last : null,
  apiUrl,
  refresh,
  esc,
  showToast: (notice) => toastHost.push(notice),
});
const portfolio = installPortfolio({
  esc,
  syncProjects: syncProjectOptions,
  onProjectsChanged: async (registry) => {
    syncProjectOptions(registry);
    if (currentProjectId && !registry.projects.some((p) => p.id === currentProjectId)) {
      await switchProject(registry.default || registry.projects[0]?.id || 'default');
    }
  },
});
const teamPanel = installTeamPanel({ esc, onTeamSaved: () => {
  void refreshProjects();
  void refreshInspectorTeam();
} });
void refreshInspectorTeam();
const timelineView = installTimelineView({ beforeOpen: closeSearchPicker });
let railCollapsed = store.get('workspace.railCollapsed', false);
function syncRailCollapsed() {
  document.body?.classList?.toggle?.('rail-collapsed', Boolean(railCollapsed));
  $('railToggle')?.setAttribute?.('aria-expanded', String(!railCollapsed));
  $('railToggle')?.setAttribute?.('title', railCollapsed ? '展开左侧栏' : '收起左侧栏');
}
syncRailCollapsed();
$('railToggle')?.addEventListener('click', () => {
  railCollapsed = !railCollapsed;
  store.set('workspace.railCollapsed', railCollapsed);
  syncRailCollapsed();
  if (last && scale === 'fit' && !planGesture) renderGantt(last.data, last.m);
});
globalThis.addEventListener?.('hashchange', () => {
  const modeChanged = updateWorkspaceNav();
  if (location.hash === '#follow-up') {
    $('follow-up')?.scrollIntoView?.({ block: 'start' });
  } else {
    globalThis.scrollTo?.(0, 0);
  }
  if (portfolioActive) $('portfolio')?.focus?.({ preventScroll: true });
  else if (teamActive) $('team')?.focus?.({ preventScroll: true });
  if (modeChanged) void refresh();
});
let resizeTimer = null;
globalThis.addEventListener?.('resize', () => {
  if (!last || scale !== 'fit' || planGesture) return;
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => { if (last && scale === 'fit' && !planGesture) renderGantt(last.data, last.m); }, 120);
});
updateWorkspaceNav();
$('todayActionOwner')?.addEventListener('change', () => {
  todayActionOwners = readSelectValues($('todayActionOwner'));
  if (last) renderTodayActions(last.data, last.m);
});
$('closeHandoff')?.addEventListener('click', () => $('handoffDialog')?.close?.());
$('handoffDialog')?.addEventListener('close', () => { if (!$('handoffDialog').open) handoffTaskId = null; });
$('handoffActor')?.addEventListener('input', () => {
  const confirmation = $('handoffTakeoverStale');
  if (confirmation) confirmation.checked = false;
  const actor = ($('handoffActor')?.value || '').trim();
  if (!actor) return;
  const { kind, ttl } = resolveMemberKindAndTtl(actor);
  if ($('handoffActorKind')) $('handoffActorKind').value = kind;
  if ($('handoffTtl')) $('handoffTtl').value = ttl;
});
$('handoffActorKind')?.addEventListener('change', () => {
  const kind = $('handoffActorKind').value;
  if ($('handoffTtl')) $('handoffTtl').value = defaultClaimTtl(kind);
});
$('copyHandoffBtn')?.addEventListener('click', async () => {
  const text = $('handoffText')?.value || '';
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    if ($('handoffCopyStatus')) $('handoffCopyStatus').textContent = '已复制开工说明到剪贴板，任务状态与认领锁均未改动。';
  } catch {
    $('handoffText')?.focus?.();
    $('handoffText')?.select?.();
    if ($('handoffCopyStatus')) $('handoffCopyStatus').textContent = '无法自动访问剪贴板，已选中文本，请按 Ctrl+C 复制（任务状态与认领锁未改动）。';
  }
});
$('claimAndCopyHandoffBtn')?.addEventListener('click', async () => {
  if (!last || isTimeMachine || !handoffTaskId || handoffPending) return;
  const taskId = handoffTaskId;
  const actor = ($('handoffActor')?.value || '').trim();
  if (!actor) {
    if ($('handoffCopyStatus')) $('handoffCopyStatus').textContent = '请先填写认领执行人 (actor) 标识。';
    $('handoffActor')?.focus?.();
    return;
  }
  const actorKind = $('handoffActorKind')?.value || inferActorKind(actor);
  const ttlMinutes = Number($('handoffTtl')?.value) || defaultClaimTtl(actorKind);
  const note = ($('handoffNote')?.value || '').trim();
  const startImmediately = Boolean($('handoffStartImmediately')?.checked);
  const currentClaim = getTaskClaim(taskId);
  const confirmation = $('handoffTakeoverStale');
  const takeoverStale = Boolean(confirmation?.checked && confirmation.dataset.leaseId === currentClaim?.leaseId);
  if (currentClaim?.state === 'stale' && currentClaim.actor !== actor && !takeoverStale) {
    if ($('handoffTakeoverRow')) $('handoffTakeoverRow').hidden = false;
    if ($('handoffCopyStatus')) $('handoffCopyStatus').textContent = `原执行人 ${currentClaim.actor} 的租约已过期（可能仍在工作），请勾选「确认接管已超时的租约」后再认领。`;
    return;
  }
  handoffPending = true;
  if ($('claimAndCopyHandoffBtn')) $('claimAndCopyHandoffBtn').disabled = true;
  if ($('handoffCopyStatus')) $('handoffCopyStatus').textContent = '正在认领任务…';
  try {
    const res = await callClaimsApi({
      action: 'claim',
      id: taskId,
      actor,
      actorKind,
      ttlMinutes,
      ...(note ? { note } : {}),
      startImmediately,
      ...(currentClaim?.state === 'stale' ? { takeoverStale, expectedLeaseId: currentClaim.leaseId } : {}),
    });
    setPreferredActor(actor);
    if (res.task && last) {
      const idx = last.data.tasks.findIndex((t) => t.id === taskId);
      if (idx >= 0) last.data.tasks[idx] = res.task;
    }
    await refreshClaims();
    if (res.taskStarted) await refresh();
    const activeClaim = { ...(res.claim || {}), state: 'active' };
    const updatedText = buildHandoffTextForTask(taskId, activeClaim);
    if ($('handoffText')) $('handoffText').value = updatedText;
    const startNote = res.claimed_but_not_started
      ? `（注意：${res.message || '已认领成功，但任务未自动转为进行中'}）`
      : res.taskStarted
        ? '（任务已同步设为进行中 10%）'
        : '（任务保持原状态）';
    try {
      await navigator.clipboard.writeText(updatedText);
      if ($('handoffCopyStatus')) $('handoffCopyStatus').textContent = `✓ 已由 ${actor} 认领成功并复制开工说明到剪贴板${startNote}。`;
    } catch {
      $('handoffText')?.focus?.();
      $('handoffText')?.select?.();
      if ($('handoffCopyStatus')) $('handoffCopyStatus').textContent = `✓ 已由 ${actor} 认领成功${startNote}，但复制失败（无法访问剪贴板）；已选中最新说明文本，请按 Ctrl+C 手动复制。`;
    }
  } catch (err) {
    if ($('handoffCopyStatus')) $('handoffCopyStatus').textContent = `认领未成功：${err.message}`;
    if (err.status !== 409) await refreshClaims();
  } finally {
    handoffPending = false;
    if ($('claimAndCopyHandoffBtn')) $('claimAndCopyHandoffBtn').disabled = false;
  }
});

// T-71: 协同面板刷新与认领/续租/接管/释放操作弹窗
$('refreshClaimsBtn')?.addEventListener('click', () => { void refreshClaims(); });

$('closeClaimAction')?.addEventListener('click', () => $('claimActionDialog')?.close?.());
$('claimActionDialog')?.addEventListener('close', () => { if (!$('claimActionDialog').open) claimActionState = null; });
$('claimActionActor')?.addEventListener('input', () => {
  const actor = ($('claimActionActor')?.value || '').trim();
  if (!actor) return;
  const { kind, ttl } = resolveMemberKindAndTtl(actor);
  if ($('claimActionKind')) $('claimActionKind').value = kind;
  if ($('claimActionTtl')) $('claimActionTtl').value = ttl;
});
$('claimActionKind')?.addEventListener('change', () => {
  if ($('claimActionTtl')) $('claimActionTtl').value = defaultClaimTtl($('claimActionKind').value);
});
$('claimActionForm')?.addEventListener('submit', async (event) => {
  event.preventDefault();
  const state = claimActionState;
  if (!state || !last || isTimeMachine || state.busy) return;
  const { op, taskId, claim } = state;
  const actor = ($('claimActionActor')?.value || '').trim();
  const actorKind = $('claimActionKind')?.value || inferActorKind(actor || 'codex');
  const ttlMinutes = Number($('claimActionTtl')?.value) || defaultClaimTtl(actorKind);
  const note = ($('claimActionNote')?.value || '').trim();
  const reason = ($('claimActionReason')?.value || '').trim();
  const startImmediately = Boolean($('claimActionStartImmediately')?.checked);

  if (op === 'takeover' && !$('claimActionTakeoverConfirm')?.checked) {
    $('claimActionStatus').textContent = '请先勾选确认接管已超时的租约。';
    return;
  }
  if ((op === 'force_takeover' || op === 'force_release') && reason.length < 2) {
    $('claimActionStatus').textContent = '强制操作必须填写至少 2 个字的原因（将记入审计日志）。';
    $('claimActionReason')?.focus?.();
    return;
  }

  let payload;
  if (op === 'claim' || op === 'takeover' || op === 'force_takeover') {
    payload = {
      action: 'claim',
      id: taskId,
      actor,
      actorKind,
      ttlMinutes,
      ...(note ? { note } : {}),
      startImmediately,
      ...(op === 'takeover' ? { takeoverStale: true, ...(claim?.leaseId ? { expectedLeaseId: claim.leaseId } : {}) } : {}),
      ...(op === 'force_takeover' ? { force: true, reason, ...(claim?.leaseId ? { expectedLeaseId: claim.leaseId } : {}) } : {}),
    };
  } else if (op === 'heartbeat') {
    if (!claim?.leaseId) {
      $('claimActionStatus').textContent = '当前任务无有效租约代次，请刷新后重新认领。';
      return;
    }
    payload = {
      action: 'heartbeat',
      id: taskId,
      actor: actor || claim.actor,
      leaseId: claim.leaseId,
      ttlMinutes,
      note,
    };
  } else if (op === 'release' || op === 'force_release') {
    payload = {
      action: 'release',
      id: taskId,
      ...(actor ? { actor } : {}),
      ...(claim?.leaseId ? { leaseId: claim.leaseId } : {}),
      ...(op === 'force_release' ? { force: true, reason } : {}),
    };
  }

  state.busy = true;
  $('submitClaimAction').disabled = true;
  $('claimActionStatus').textContent = '正在提交…';
  try {
    const res = await callClaimsApi(payload);
    if (actor && op !== 'force_release') setPreferredActor(actor);
    if (res.claimed_but_not_started) {
      $('claimActionStatus').textContent = res.message || '已认领，但未能同步更新为进行中。';
      await refreshClaims();
      return;
    }
    $('claimActionDialog')?.close?.();
    await refreshClaims();
    if (res.taskStarted) await refresh();
  } catch (err) {
    $('claimActionStatus').textContent = err.message || '操作失败';
    if (err.status !== 409) await refreshClaims();
  } finally {
    if (claimActionState === state) {
      state.busy = false;
      $('submitClaimAction').disabled = false;
    }
  }
});
for (const [id, label] of Object.entries({
  projectSelect: '工作区项目', simTask: '模拟任务', burndownScope: '燃尽图里程碑', snapshots: '历史快照',
  planTaskMilestone: '所属里程碑', integrationTasks: 'Issue 同步任务范围', filterStatus: '状态', filterOwner: '负责人', filterMilestone: '里程碑', todayActionOwner: '今日行动负责人',
})) enhanceSearchPicker($(id), label);
const ownerPanel = installOwnerPanel($, {
  apiUrl,
  getProject: () => isTimeMachine || portfolioActive || teamActive ? null : last,
  onRename: async (from, to) => {
    const owners = normalizeSelection(taskFilters.owner);
    if (owners.includes(from)) setTaskFilters({ ...taskFilters, owner: owners.map((o) => (o === from ? to : o)) });
    if (todayActionOwners.includes(from)) todayActionOwners = [...new Set(todayActionOwners.map((o) => (o === from ? to : o)))];
    await refresh();
  },
  onChanged: async () => {
    await refreshClaims();
  },
});
const applyPaletteFilters = (filters) => {
  ensureTimelineView();
  setTaskFilters(filters);
  applyTaskFilters();
};
const useTimeline = action => () => {
  ensureTimelineView();
  action();
};
commandPalette = installCommandPalette({
  getContext: () => ({
    projectId: last?.projectId,
    tasks: last?.data.tasks || [],
    milestones: last?.data.milestones || [],
    owners: last ? getMergedOwners(last.data, { includePlanOwners: true }) : [],
    projects: registeredProjects,
    readOnly: isTimeMachine,
    hasPlan: Boolean(last),
  }),
  actions: {
    beforeOpen: isPalette => {
      closeSearchPicker(true);
      if (isPalette && !last && (portfolioActive || teamActive)) void refresh({ forPalette: true });
    },
    navigate: view => document.querySelector(`.workspace-nav a[data-view="${view}"]`)?.click(),
    revealTask: revealTimelineItem,
    filterOwner: owner => applyPaletteFilters({ ...taskFilters, owner: owner ? [owner] : [] }),
    filterMilestone: milestone => applyPaletteFilters({ ...taskFilters, milestone: [milestone] }),
    switchProject: id => void switchProject(id),
    gantt: useTimeline(() => setTimelineMode('gantt')),
    kanban: useTimeline(() => setTimelineMode('kanban')),
    collapseDone: useTimeline(() => setCompletedMilestonesCollapsed(true)),
    expandDone: useTimeline(() => setCompletedMilestonesCollapsed(false)),
    focus: useTimeline(() => $('timelineFocusToggle').click()),
    theme: () => $('themeToggle').click(),
    language: () => $('langToggle').click(),
    decisions: () => openDecisionDialog(),
    syncGit: () => $('syncGit').click(),
    archive: () => $('archiveBtn').click(),
    calendar: () => $('configCapacityBtn').click(),
    planner: useTimeline(() => $('plannerMode').click()),
    newTask: useTimeline(() => openTaskModal(null, true)),
    clearFilters: () => applyPaletteFilters({}),
    risks: () => applyPaletteFilters({ ...taskFilters, status: [], riskOnly: true }),
  },
});
setPlanAvailable(false);
renderDecisionHud();
refresh();
refreshProjects();
bindEventsStream();
// 监听不可用时仍可恢复更新。
setInterval(refresh, 5000);

function syncDemoBanner(isDemo, demoLang) {
  if (typeof isDemo === 'boolean') demoModeActive = isDemo;
  if ($('demoBanner')) $('demoBanner').hidden = !demoModeActive;
  if (isDemo === false && !desktopUpdate) {
    desktopUpdate = installDesktopUpdate({
      controlsHost: document.querySelector('.workspace-top .ctrl'),
      isStaticOrDemo: () => demoModeActive,
      isDraftDirty: () => {
        wbsTable?.flush();
        return wbsDirty();
      },
      onUpdatePending: () => {
        wbsTable?.flush();
        if (wbsDirty()) wbsDraft.persist();
      },
      onRollbackNotice: (_rollback, noticeZh) => {
        toastHost.push({ kind: 'update-rollback', tone: 'warn', title: t(noticeZh) });
      },
    });
  }
  if (demoLang) {
    const prev = getLocale();
    const next = applyServerLocaleHint(demoLang);
    if (next !== prev) {
      applyDashboardTheme(document?.body?.dataset?.theme === 'light' ? 'light' : 'dark', false);
      if (last) renderAll(false);
      renderDecisionHud();
    }
  }
}

function formatDecisionWait(iso) {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '刚刚';
  const mins = Math.max(0, Math.floor((Date.now() - ts) / 60_000));
  if (mins < 1) return '刚刚';
  if (mins < 60) return `${mins} 分钟`;
  if (mins < 1440) return `${Math.floor(mins / 60)} 小时`;
  return `${Math.floor(mins / 1440)} 天`;
}

function renderDecisionHud() {
  const btn = $('decisionHudBtn');
  if (!btn) return;
  const pending = decisionsSnapshot?.summary?.pending || 0;
  const visible = shouldShowDecisionHud({
    hasPlan: Boolean(last),
    isTimeMachine,
    workspaceViewActive: portfolioActive || teamActive,
    workspaceMode,
    pendingCount: pending,
  });
  btn.hidden = !visible;
  btn.classList?.toggle?.('has-pending', pending > 0);
  if ($('decisionHudLabel')) {
    $('decisionHudLabel').textContent = pending > 0 ? `⚠ ${pending} 待决策` : '决策 0';
  }
}

function decisionMcpPayload(d, optId, note) {
  if (!d) return {};
  const resolved = d.status !== 'pending';
  const previewStatus = resolved ? d.status : (d.kind === 'input' ? 'answered' : 'approved');
  const nextAction = resolved
    ? (d.status === 'rejected' ? 'STOP_AND_REVISE' : 'RESUME_TASK')
    : 'RESUME_TASK';
  return {
    ok: true,
    decisionId: d.id,
    taskId: d.taskId,
    status: previewStatus,
    selectedOption: resolved ? d.selectedOption : (d.options?.length ? (optId || null) : null),
    humanNote: resolved ? (d.humanNote || '') : (note || ''),
    nextAction,
  };
}

function updateDecisionPreview(d) {
  const pre = $('decisionMcpPreview');
  if (!pre || !d) return;
  pre.textContent = JSON.stringify(decisionMcpPayload(d, decisionDraftOption, decisionDraftNote), null, 2);
}

function selectActiveDecision(id) {
  const list = decisionsSnapshot?.decisions || [];
  const next = list.find((item) => item.id === id)
    || list.find((item) => item.status === 'pending')
    || list[0]
    || null;
  activeDecisionId = next?.id || null;
  decisionDraftOption = next?.selectedOption || next?.options?.[0]?.id || null;
  decisionDraftNote = next?.humanNote || '';
  return next;
}

function renderDecisionDialog() {
  const listEl = $('decisionList');
  const detailEl = $('decisionDetail');
  const summaryEl = $('decisionDialogSummary');
  if (!listEl || !detailEl) return;
  const decisions = decisionsSnapshot?.decisions || [];
  const summary = decisionsSnapshot?.summary || { pending: 0, resolved: 0, total: decisions.length };
  if (summaryEl) {
    summaryEl.textContent = `待裁决 ${summary.pending} 项 · 已处理 ${summary.resolved} 项`;
  }
  const active = decisions.find((item) => item.id === activeDecisionId) || selectActiveDecision(null);
  const statusLabel = { pending: '待裁决', approved: '已批准', rejected: '已驳回', answered: '已答复' };

  renderMarkup(listEl, decisions.map((d) => {
    const isSel = active?.id === d.id;
    const wait = d.status === 'pending' ? formatDecisionWait(d.createdAt) : '已结束';
    return `<button type="button" class="decision-item ${isSel ? 'sel' : ''} st-${esc(d.status)}" data-select-decision="${esc(d.id)}" role="option" aria-selected="${isSel}">
      <div class="decision-item-top">
        <span class="decision-actor">🤖 ${esc(d.actor)}</span>
        <span class="status-chip ${d.status === 'pending' ? (d.risk === 'high' ? 'red' : 'yellow') : (d.status === 'rejected' ? 'red' : 'green')}">${statusLabel[d.status] || esc(d.status)}</span>
      </div>
      <div class="decision-item-question">${esc(d.question)}</div>
      <div class="decision-item-meta">${esc(d.id)}${d.taskId ? ` · ${esc(d.taskId)}` : ''}${d.risk === 'high' ? ' · 高危' : ''} · ${esc(wait)}</div>
    </button>`;
  }).join('') || '<div class="decision-empty">当前项目暂无 AI 决策请求。</div>');

  if (!active) {
    renderMarkup(detailEl, '<div class="decision-empty">选择左侧决策项以查看上下文，或等待 Agent 通过 MCP `plan_request_decision` 发起提问。</div>');
    return;
  }

  const isPending = active.status === 'pending';
  const filesHtml = active.filesTouched?.length
    ? `<div class="decision-files">${active.filesTouched.map((file) => `<code class="decision-file-chip">${esc(file)}</code>`).join('')}</div>`
    : '';
  const optionsHtml = active.options?.length
    ? `<div class="decision-options">${active.options.map((opt) => {
      const checked = isPending ? decisionDraftOption === opt.id : active.selectedOption === opt.id;
      return `<button type="button" class="decision-option-card ${checked ? 'sel' : ''}" data-decision-option="${esc(opt.id)}" ${isPending ? '' : 'disabled'}>
        <div class="decision-option-head"><strong>${esc(opt.label)}</strong><code>${esc(opt.id)}</code></div>
        ${opt.desc ? `<p>${esc(opt.desc)}</p>` : ''}
      </button>`;
    }).join('')}</div>`
    : '';

  const approveLabel = active.kind === 'input' ? '✓ 发送答复并唤醒 Agent' : '✓ 确认裁决并唤醒 Agent';
  const actionHtml = isPending
    ? `<div class="decision-actions">
        <button type="button" class="decision-reject-btn" id="decisionRejectBtn" ${decisionBusy ? 'disabled' : ''}>✕ 驳回并要求重做</button>
        <button type="button" class="decision-approve-btn" id="decisionApproveBtn" ${decisionBusy ? 'disabled' : ''}>${approveLabel}</button>
      </div>`
    : `<p class="decision-resolved-banner">已由 <strong>${esc(active.resolvedBy || 'human')}</strong> 于 ${esc((active.resolvedAt || '').slice(0, 19).replace('T', ' '))} 裁决为「${statusLabel[active.status] || esc(active.status)}」</p>`;

  renderMarkup(detailEl, `<div class="decision-detail-card">
    <div class="decision-detail-head">
      <div class="inspector-id-row">
        <span class="detail-label">${esc(active.id)}</span>
        ${active.taskId ? `<button type="button" class="btn-sm" data-decision-jump="${esc(active.taskId)}">定位 ${esc(active.taskId)}</button>` : ''}
        <span class="status-chip">${esc(active.actor)}</span>
        ${active.risk === 'high' ? '<span class="status-chip red">高危变更审批</span>' : ''}
        ${active.blocking ? '<span class="status-chip yellow">阻塞等待中</span>' : ''}
      </div>
    </div>
    <h3 class="decision-question">${esc(active.question)}</h3>
    ${active.context ? `<p class="decision-context">${esc(active.context)}</p>` : ''}
    ${filesHtml}
    ${optionsHtml}
    <label class="decision-note-label">人类补充指令 / 裁决备注
      <textarea id="decisionHumanNote" rows="2" placeholder="向 Agent 补充架构约束、验收条件或返工说明…" ${isPending ? '' : 'readonly'}>${esc(isPending ? decisionDraftNote : (active.humanNote || ''))}</textarea>
    </label>
    <p id="decisionActionStatus" class="empty" role="status"></p>
    ${actionHtml}
    <div class="decision-mcp-box">
      <div class="decision-mcp-head"><span>MCP 实时回传载荷预览（<code>plan_get_decision</code>）</span></div>
      <pre id="decisionMcpPreview"></pre>
    </div>
  </div>`);
  updateDecisionPreview(active);
}

function openDecisionDialog(decisionId = null) {
  if (!last || isTimeMachine) return;
  selectActiveDecision(decisionId);
  renderDecisionDialog();
  $('decisionDialog')?.showModal?.();
  if (portfolioActive || teamActive) void refreshDecisions();
}

async function refreshDecisions(opts) {
  if (!last || isTimeMachine || ((portfolioActive || teamActive) && !$('decisionDialog')?.open)) {
    renderDecisionHud();
    return;
  }
  const fromSse = Boolean(opts?.fromSse);
  const { projectId, epoch } = last;
  const seq = ++decisionsSequence;
  try {
    const response = await fetch(apiUrl('/api/decisions', projectId));
    const data = await response.json();
    if (!last || isTimeMachine || seq !== decisionsSequence || epoch !== workspaceEpoch || last.projectId !== projectId) return;
    if (!response.ok || !Array.isArray(data?.decisions)) {
      decisionsSnapshot = { decisions: [], summary: { pending: 0, resolved: 0, total: 0 } };
      renderDecisionHud();
      renderTodayActions(last.data, last.m);
      inspectorPanel.render();
      return;
    }
    const prevForToast = (fromSse && lastNotifiedProjectId === projectId) ? prevDecisionsSnapshot : null;
    decisionsSnapshot = data;
    prevDecisionsSnapshot = data.decisions;
    syncWorkspaceModeForProject(projectId);
    if (fromSse && !(portfolioActive || teamActive) && prevForToast && Date.now() > suppressToastUntil) {
      for (const notice of diffExternalDecisionUpdates(prevForToast, data.decisions)) {
        toastHost.push(notice);
      }
    }
    renderDecisionHud();
    renderTodayActions(last.data, last.m);
    inspectorPanel.render();
    if ($('decisionDialog')?.open) renderDecisionDialog();
  } catch {
    if (!last || isTimeMachine || seq !== decisionsSequence || epoch !== workspaceEpoch) return;
    decisionsSnapshot = { decisions: [], summary: { pending: 0, resolved: 0, total: 0 } };
    renderDecisionHud();
    inspectorPanel.render();
  }
}

async function resolveActiveDecision(resolution) {
  if (!last || isTimeMachine || decisionBusy) return;
  const active = decisionsSnapshot?.decisions?.find((item) => item.id === activeDecisionId);
  if (!active || active.status !== 'pending') return;
  const statusEl = $('decisionActionStatus');
  decisionBusy = true;
  if ($('decisionApproveBtn')) $('decisionApproveBtn').disabled = true;
  if ($('decisionRejectBtn')) $('decisionRejectBtn').disabled = true;
  if (statusEl) statusEl.textContent = '正在写回裁决结果…';
  try {
    markLocalWrite();
    const res = await fetch(apiUrl('/api/decisions/resolve', last.projectId), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        id: active.id,
        resolution,
        selectedOption: active.options?.length ? decisionDraftOption : null,
        humanNote: decisionDraftNote,
        resolvedBy: 'human',
      }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body?.message || '裁决提交失败');
    decisionBusy = false;
    await refreshDecisions({ fromSse: false });
    activeDecisionId = active.id;
    renderDecisionDialog();
  } catch (err) {
    decisionBusy = false;
    if ($('decisionApproveBtn')) $('decisionApproveBtn').disabled = false;
    if ($('decisionRejectBtn')) $('decisionRejectBtn').disabled = false;
    if (statusEl) statusEl.textContent = err.message || '裁决提交失败';
  }
}

$('decisionHudBtn')?.addEventListener('click', () => openDecisionDialog());
$('closeDecisionDialog')?.addEventListener('click', () => $('decisionDialog')?.close?.());
$('decisionList')?.addEventListener('click', (e) => {
  const btn = e.target?.closest?.('[data-select-decision]');
  if (!btn) return;
  selectActiveDecision(btn.dataset.selectDecision);
  renderDecisionDialog();
});
$('decisionDetail')?.addEventListener('click', (e) => {
  const optBtn = e.target?.closest?.('[data-decision-option]');
  if (optBtn) {
    decisionDraftOption = optBtn.dataset.decisionOption;
    $('decisionDetail')?.querySelectorAll?.('[data-decision-option]')?.forEach?.((el) => {
      el.classList?.toggle?.('sel', el.dataset.decisionOption === decisionDraftOption);
    });
    const active = decisionsSnapshot?.decisions?.find((item) => item.id === activeDecisionId);
    updateDecisionPreview(active);
    return;
  }
  const jumpBtn = e.target?.closest?.('[data-decision-jump]');
  if (jumpBtn) {
    const taskId = jumpBtn.dataset.decisionJump;
    $('decisionDialog')?.close?.();
    revealTimelineItem(taskId);
    return;
  }
  if (e.target?.closest?.('#decisionApproveBtn')) {
    const active = decisionsSnapshot?.decisions?.find((item) => item.id === activeDecisionId);
    void resolveActiveDecision(active?.kind === 'input' ? 'answered' : 'approved');
    return;
  }
  if (e.target?.closest?.('#decisionRejectBtn')) {
    void resolveActiveDecision('rejected');
  }
});
$('decisionDetail')?.addEventListener('input', (e) => {
  if (e.target?.id !== 'decisionHumanNote') return;
  decisionDraftNote = e.target.value;
  const active = decisionsSnapshot?.decisions?.find((item) => item.id === activeDecisionId);
  updateDecisionPreview(active);
});
