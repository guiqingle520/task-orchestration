import { inferActorKind } from './claims.js';
import { milestoneDelay } from './m6.js';
import { issueHttpsUrl } from './m5-panels.js';
import { fromDay } from './metrics.js';

const TASK_ID = /^T-\d+$/;
const STATUS = { todo: '未开始', doing: '进行中', blocked: '阻塞', done: '已完成' };
const DECISION_STATUS = { pending: '待裁决', approved: '已批准', answered: '已答复', rejected: '已驳回' };
const PRESETS = [0, 25, 50, 75, 100];
const EXECUTION_FIELDS = ['status', 'progress', 'actualStart', 'actualEnd'];
const CLAIM_CONFLICTS = new Set(['TASK_LOCKED_BY_CLAIM', 'LEASE_SUPERSEDED', 'CLAIM_CONFLICT']);
const MAX_HISTORY = 8;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const percent = (value) => Math.max(0, Math.min(100, Math.round(Number(value) || 0)));
const execution = ({ status, progress, actualStart = null, actualEnd = null }) => ({ status, progress, actualStart, actualEnd });
const sameExecution = (a, b) => EXECUTION_FIELDS.every((key) => a[key] === b[key]);
const validExecution = (value) => value && Object.hasOwn(STATUS, value.status) &&
  Number.isInteger(value.progress) && value.progress >= 0 && value.progress <= 100 &&
  ['actualStart', 'actualEnd'].every((key) => value[key] === null || typeof value[key] === 'string');
const disabled = (value) => value ? ' disabled' : '';

export function deriveInlineTaskPatch(task, patch) {
  let status = Object.hasOwn(STATUS, patch.status) ? patch.status : task.status;
  let progress = percent(patch.progress ?? task.progress);
  if (patch.progress != null && !Object.hasOwn(STATUS, patch.status)) {
    if (progress === 100) status = 'done';
    else if (status === 'done' || (status === 'todo' && progress > 0)) status = 'doing';
  }
  if (status === 'todo') progress = 0;
  if (status === 'done') progress = 100;
  return { status, progress };
}

export function canInlineEditTask({ task, claim, isTimeMachine, claimsFetchFailed }) {
  if (!task || isTimeMachine || claimsFetchFailed) return false;
  if (claim?.state !== 'active') return true;
  return claim.actorKind === 'human' && typeof claim.actor === 'string' && Boolean(claim.actor.trim()) &&
    typeof claim.leaseId === 'string' && Boolean(claim.leaseId.trim());
}

export function selectTaskDecisions(decisions, taskId) {
  return taskId ? (decisions || []).filter((item) => item.taskId === taskId) : [];
}

export function buildDependencyGraph(tasks, taskId) {
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const entry = (id) => ({ id, task: byId.get(id) ?? null });
  return {
    upstream: [...new Set(byId.get(taskId)?.deps || [])].map(entry),
    downstream: tasks.filter((task) => task.deps?.includes(taskId)).map(({ id }) => entry(id)),
  };
}

// Explicit agent classifications and recognized agent names take precedence over a cached preference.
export function humanDecisionActor(candidate, members = []) {
  const actor = typeof candidate === 'string' ? candidate.trim() : '';
  const key = actor.toLowerCase();
  if (!actor || actor.length > 120 || /[\r\n]/.test(actor) || inferActorKind(actor) === 'agent' || members.some((member) =>
    member?.kind === 'agent' && [member.id, ...(member.aliases || [])].some((id) => id?.toLowerCase() === key))) return 'human';
  return actor;
}

export function createInspectorPanel({ container, stageEl, getSnapshot, actions, i18n }) {
  const { t, getLang } = i18n;
  const label = (key, fields = {}) => esc(t(key).replace(/\{(\w+)\}/g, (_, name) => fields[name] ?? ''));
  const drafts = new Map();
  const saved = new Map();
  const decisionEdits = new Map();
  const syncing = new Set();
  const history = [];
  let scope;
  let view;
  let timeline;
  let lastSelected;
  let viewVersion = 0;
  let lastMarkup;
  let destroyed = false;

  function resetHistory() {
    history.length = 0;
    viewVersion++;
  }

  function snapshot() {
    const state = getSnapshot();
    const nextScope = JSON.stringify([state.projectId, state.epoch]);
    if (scope !== nextScope) {
      scope = nextScope;
      drafts.clear();
      saved.clear();
      decisionEdits.clear();
      syncing.clear();
      resetHistory();
    }
    const nextView = JSON.stringify([state.isTimeMachine, state.historyFrame, state.selected]);
    if (lastSelected !== state.selected) {
      lastSelected = state.selected;
      saved.clear();
    }
    const nextTimeline = JSON.stringify([state.isTimeMachine, state.historyFrame]);
    if (nextTimeline !== timeline) {
      timeline = nextTimeline;
      resetHistory();
    }
    if (nextView !== view) {
      viewVersion++;
      view = nextView;
    }
    if (!state.selected) history.length = 0;
    return state;
  }

  function decisionDrafts(taskId) {
    if (!decisionEdits.has(taskId)) decisionEdits.set(taskId, new Map());
    return decisionEdits.get(taskId);
  }

  function hasDirtyDraft() {
    snapshot();
    return drafts.size > 0 || [...decisionEdits.values()].some((items) =>
      [...items.values()].some((edit) => !edit.settled && (edit.note || edit.option != null)));
  }

  function renderClaimTimes({ claimedAt, heartbeatAt, expiresAt }) {
    return [['首次认领时间', claimedAt], ['最后心跳时间', heartbeatAt], ['到期时间', expiresAt]].map(([key, value]) => {
      const time = new Date(value ?? '');
      const text = Number.isFinite(time.getTime())
        ? `<time datetime="${time.toISOString()}">${esc(time.toLocaleString())}</time>`
        : '—';
      return `<span>${label(key)} ${text}</span>`;
    }).join('');
  }

  const claimButton = (op, id, text) =>
    `<button type="button" class="btn-sm" data-claim-op="${op}" data-claim-task="${esc(id)}">${label(text)}</button>`;

  function renderClaim({ task, claim, claimsFetchFailed }) {
    if (claimsFetchFailed) {
      return `<div class="detail-claim-box"><span class="claim-chip unknown">${label('认领状态未知')}</span>
        <button type="button" class="btn-sm" data-refresh-claims>${label('重试读取')}</button></div>`;
    }
    if (task.status === 'done') return `<div class="detail-claim-box"><span class="empty">${label('认领状态：任务已完成（无需认领锁）')}</span></div>`;
    if (!claim) {
      return `<div class="detail-claim-box"><span class="claim-chip unclaimed">${label('待认领')}</span>
        <span>${label('当前无活跃执行锁')}</span> ${claimButton('claim', task.id, '认领任务')}</div>`;
    }
    const active = claim.state === 'active';
    const lease = esc(String(claim.leaseId ?? '').slice(0, 8));
    return `<div class="detail-claim-box">
      <span class="claim-chip ${active ? 'active' : 'stale'}">${active
        ? label('🔒 {actor} 执行中', { actor: claim.actor })
        : label('⚠️ {actor} 租约已超时 {minutes} 分钟', { actor: claim.actor, minutes: claim.overdueMinutes ?? 0 })}</span>
      <span>${active
        ? label('{kind} · 剩余 {minutes} 分钟', {
          kind: t(claim.actorKind === 'human' ? '人类负责人' : 'AI 智能体'), minutes: claim.remainingMinutes ?? claim.ttlMinutes,
        })
        : label('原执行者可能仍在本地工作')} · ${label('代次')} <code>${lease}</code></span>
      ${renderClaimTimes(claim)}
      ${claim.note ? `<span class="detail-claim-note">${label(active ? '最新心跳备注' : '最后心跳备注')} · ${esc(claim.note)}</span>` : ''}
      <div class="detail-claim-actions">
        ${active ? `${claimButton('heartbeat', task.id, '发送心跳/备注')}
          ${claimButton('release', task.id, '释放认领锁')}
          ${claimButton('force_takeover', task.id, '强制接管')}`
        : `${claimButton('takeover', task.id, '确认接管任务')}
          ${claimButton('heartbeat', task.id, '原持有人续租')}`}
        ${claimButton('force_release', task.id, '强制解锁')}
      </div></div>`;
  }

  function renderDependencies(state) {
    const graph = buildDependencyGraph(state.allTasks, state.task.id);
    const dependencies = (items) => items.length ? items.map(({ id, task }) => {
      if (TASK_ID.test(id) && task && id !== state.task.id) {
        return `<button type="button" class="btn-sm inspector-dep" data-jump-task="${esc(id)}" title="${esc(task.title)}">${esc(id)}</button>`;
      }
      const hint = state.isTimeMachine && !task ? '该任务在当前历史快照中不存在' : '依赖任务不可用';
      return `<button type="button" class="btn-sm inspector-dep" title="${label(hint)}" aria-label="${esc(id)} · ${label(hint)}" disabled>${esc(id)}</button>`;
    }).join('') : `<span class="empty">${label('无')}</span>`;
    return `<div class="inspector-kv"><span>${label('前置依赖')}</span><div class="inspector-deps">${dependencies(graph.upstream)}</div></div>
      <div class="inspector-kv"><span>${label('后置依赖')}</span><div class="inspector-deps">${dependencies(graph.downstream)}</div></div>`;
  }

  function renderIssue(task, state) {
    if (!state?.enabled) return '';
    const { issue } = state;
    const url = issueHttpsUrl(issue?.url);
    return `<span class="m5-task-issue">${url
      ? `<a class="issue-badge" href="${esc(url)}" target="_blank" rel="noopener noreferrer">#${esc(issue.number)} (${esc(issue.state)})</a>` : ''}
      <button type="button" class="btn-sm" data-issue-task="${esc(task.id)}">${label('同步此任务 Issue')}</button></span>`;
  }

  const actionButton = (action, key, off = false) =>
    `<button type="button" class="btn-sm" data-inline-action="${action}" data-inspector-focus="${action}"${disabled(off)}>${label(key)}</button>`;
  const notice = (tone, html) => `<div class="inspector-notice ${tone}" role="status">${html}</div>`;
  const describe = (task) => `${t(STATUS[task.status])} ${task.progress}%`;

  function renderEditor(state) {
    const { task, claim } = state;
    const draft = drafts.get(task.id);
    const values = draft?.values || task;
    const canEdit = canInlineEditTask(state);
    const busy = Boolean(draft?.busy || syncing.has(task.id));
    const conflict = draft?.conflict;
    const decisionChanged = [...(decisionEdits.get(task.id)?.values() || [])].some((edit) =>
      !edit.settled && (edit.note || edit.option != null) &&
      (edit.revision !== state.revision || edit.original !== JSON.stringify(state.decisions?.find(({ id }) => id === edit.id))));
    const changed = (draft && !sameExecution(draft.expected, execution(task))) || decisionChanged;
    let hint = '';
    if (state.claimsFetchFailed) hint = notice('warning', label('认领状态未知，请先重试读取。'));
    else if (claim?.state === 'active' && claim.actorKind === 'agent') {
      hint = notice('warning', `${label('AI 智能体 {actor} 执行中，已锁定就地编辑。', { actor: claim.actor })}
        ${claimButton('force_release', task.id, '强制解锁后编辑')}`);
    } else if (claim?.state === 'active' && canEdit) hint = notice('info', label('以 {actor} 身份更新', { actor: claim.actor }));
    else if (claim?.state === 'active') hint = notice('warning', label('认领状态未知，请先重试读取。'));
    else if (claim?.state === 'stale' && claim.actorKind === 'agent') {
      hint = notice('warning', label('AI 智能体 {actor} 的租约已超时，保存可能覆盖其未提交的进度。', { actor: claim.actor }));
    }

    let feedback = '';
    if (conflict?.type === 'plan') {
      const latest = conflict.current
        ? label('服务端最新 · {value}', { value: describe(conflict.current) })
        : label('服务端数据已变化，刷新后可读取最新进度。');
      feedback = notice('warning', `<div>${label('你的草稿 · {value}', { value: describe(values) })}</div><div>${latest}</div>
        <div class="inspector-control-row">${actionButton('discard', '刷新并放弃草稿', busy)}
        ${actionButton('retry', conflict.current ? '基于最新快照重试提交' : '刷新', busy || !canEdit)}</div>`);
    } else if (conflict?.type === 'claim') {
      feedback = notice('warning', label('认领锁已变化，已保留你的进度草稿。'));
    }
    if (changed && conflict?.type !== 'plan') {
      feedback += notice('info', `${label('后台数据已更新（最新：{value}）', { value: describe(task) })}
        ${actionButton('sync', '同步最新并放弃草稿', busy)}`);
    }
    const lock = !canEdit || busy;
    return `<section class="inspector-editor" data-inline-editor aria-label="${label('就地编辑执行进度')}">
      <h4>${label('就地编辑执行进度')}</h4>
      ${hint}${feedback}${saved.get(task.id) ? notice('info', label('进度已保存。')) : ''}${draft?.message ? notice('warning', esc(draft.message)) : ''}
      <div class="inspector-control-row" role="group" aria-label="${label('任务状态')}">
        ${Object.entries(STATUS).map(([status, name]) => `<button type="button" class="btn-sm" data-inline-status="${status}"
          data-inspector-focus="status-${status}" aria-pressed="${values.status === status}"${disabled(lock)}>${label(name)}</button>`).join('')}
      </div>
      <label class="inspector-range">${label('进度')} <strong data-inline-value>${percent(values.progress)}%</strong>
        <input type="range" min="0" max="100" step="1" value="${percent(values.progress)}" data-inline-progress data-inspector-focus="progress"${disabled(lock)}>
      </label>
      <div class="inspector-control-row" role="group" aria-label="${label('快捷进度')}">
        ${PRESETS.map((value) => `<button type="button" class="btn-sm" data-inline-preset="${value}" data-inspector-focus="preset-${value}"
          aria-pressed="${values.progress === value}"${disabled(lock)}>${value}%</button>`).join('')}
      </div>
      <div class="inspector-control-row">
        ${actionButton('save', busy ? '正在保存…' : '保存进度', !draft || lock || conflict?.type === 'plan')}
        ${actionButton('reset', '还原', !draft || busy)}
      </div>
    </section>`;
  }

  function renderDecisions(state) {
    const edits = decisionEdits.get(state.task.id);
    const syncingTask = syncing.has(state.task.id);
    const decisions = selectTaskDecisions(state.decisions, state.task.id);
    const available = new Set(decisions.map(({ id }) => id));
    for (const edit of edits?.values() || []) {
      const index = decisions.findIndex(({ id }) => id === edit.id);
      if (index < 0) decisions.push(edit.decision);
      else if (edit.settled && decisions[index].status === 'pending') decisions[index] = edit.decision;
    }
    if (!decisions.length) return '';
    return `<section class="inspector-decisions" aria-label="${label('关联人工决策')}">
      <h4>${label('关联人工决策')}</h4>
      ${decisions.map((decision) => {
        const edit = edits?.get(decision.id);
        const pending = decision.status === 'pending' && !edit?.settled;
        const unavailable = !available.has(decision.id);
        const locked = edit?.busy || unavailable || syncingTask;
        const options = decision.kind === 'choice' ? decision.options || [] : [];
        const selected = pending ? edit?.option : decision.selectedOption;
        const note = pending ? edit?.note : decision.humanNote;
        const id = esc(decision.id);
        return `<article class="inspector-decision decision-detail-card">
          <div class="inspector-id-row"><code>${id}</code>
            <span class="status-chip">${label(edit?.settled && decision.status === 'pending' ? '已裁决' : DECISION_STATUS[decision.status] || '决策')}</span>
            <span class="empty">${esc(decision.actor ?? '')}</span>
          </div>
          <h5 class="decision-question">${esc(decision.question)}</h5>
          ${decision.context ? `<p class="decision-context">${esc(decision.context)}</p>` : ''}
          ${options.length ? `<div class="decision-options" role="group" aria-label="${label('备选方案')}">${options.map((option) =>
            `<button type="button" class="decision-option-card" data-inspector-option="${esc(option.id)}" data-inspector-decision="${id}"
              data-inspector-focus="option-${id}-${esc(option.id)}" aria-pressed="${option.id === selected}"${disabled(!pending || locked)}>
              <strong>${esc(option.label)}</strong>${option.desc ? `<span>${esc(option.desc)}</span>` : ''}</button>`).join('')}</div>` : ''}
          ${pending ? `<label class="decision-note-label">${label(decision.kind === 'input' ? '答复' : '裁决备注')}
            <textarea rows="2" maxlength="4000" data-inspector-note="${id}" data-inspector-focus="note-${id}"${disabled(locked)}>
${esc(note ?? '')}</textarea></label>
            <div class="inspector-control-row">
              <button type="button" class="btn-sm" data-inspector-resolve="primary" data-inspector-decision="${id}" data-inspector-focus="approve-${id}"${disabled(locked)}>${label(decision.kind === 'input' ? '发送答复' : '批准')}</button>
              <button type="button" class="btn-sm" data-inspector-resolve="reject" data-inspector-decision="${id}" data-inspector-focus="reject-${id}"${disabled(locked)}>${label('驳回重做')}</button>
            </div>` : note ? `<p class="decision-context">${esc(note)}</p>` : ''}
          ${!pending && edit?.note && (!edit.settled || edit.warning)
            ? `<p class="decision-context">${label('你的答复草稿')} · ${esc(edit.note)}</p>` : ''}
          ${pending && unavailable ? notice('warning', label('暂时无法读取决策，草稿已保留。')) : ''}
          ${edit?.message ? notice(edit.warning ? 'warning' : 'info', esc(edit.message)) : ''}
        </article>`;
      }).join('')}
    </section>`;
  }

  const closeButton = (key) =>
    `<button type="button" class="btn-sm inspector-close" data-close-detail aria-label="${label(key)}" title="${label('关闭 (Esc)')}">✕</button>`;

  function renderTask(state) {
    const { task, taskInfo: info = {}, commits = [], isTimeMachine } = state;
    const previous = history.at(-1);
    const back = previous && state.allTasks.some(({ id }) => id === previous)
      ? `<button type="button" class="btn-sm" data-inspector-back>${label('← 返回 {id}', { id: previous })}</button>` : '';
    const handoff = `<button type="button" data-handoff-task="${esc(task.id)}">${label('复制开工说明')}</button>`;
    return `<div class="inspector-card" data-i18n-skip="true">
      <div class="inspector-head">
        <div class="inspector-id-row">
          ${back}<span class="detail-label inspector-id">${esc(task.id)}</span>
          <span class="task-status st-${esc(task.status)}">${label(STATUS[task.status])}</span>
          ${info.critical ? `<span class="status-chip red">${label('关键路径')}</span>` : ''}
          ${info.slip > 0 && task.status !== 'done' ? `<span class="status-chip yellow">${label('预计延期 {days} 天 ({date})', { days: info.slip, date: fromDay(info.forecastEnd) })}</span>` : ''}
        </div>
        ${closeButton('关闭任务详情')}
      </div>
      <h3 class="inspector-title" tabindex="-1" data-inspector-focus="title">${esc(task.title)}</h3>
      ${isTimeMachine ? `<span class="claim-chip history">${label('历史回放快照（不显示实时认领与实时决策）')}</span>` : ''}
      <div class="inspector-progress-box">
        <div class="inspector-progress-head"><span>${label('完成进度')} <strong>${percent(task.progress)}%</strong></span>
          <span class="empty">${label('应达 {progress}%', { progress: percent(info.expected) })}</span></div>
        <div class="inspector-progress-bar st-${esc(task.status)}"><i style="width:${percent(task.progress)}%"></i></div>
      </div>
      <div class="inspector-grid">
        <div class="inspector-kv"><span>${label('计划周期')}</span><strong>${esc(task.start)} ~ ${esc(task.end)}</strong></div>
        <div class="inspector-kv"><span>${label('实际周期')}</span><strong>${esc(task.actualStart || '—')} ~ ${esc(task.actualEnd || '—')}</strong></div>
        <div class="inspector-kv"><span>${label('负责人 / 执行')}</span><strong>${esc(t(state.ownerLabel ?? task.owner ?? '—'))}</strong></div>
        ${renderDependencies(state)}
      </div>
      ${isTimeMachine ? '' : `${renderEditor(state)}${renderClaim(state)}${renderDecisions(state)}`}
      ${commits.length ? `<div class="inspector-section"><div class="inspector-label">${label('关联提交')}</div>
        <ul class="inspector-commits">${commits.slice(-3).map((commit) =>
          `<li><code>${esc(commit.hash)}</code> <span>${esc(commit.subject)}</span> <small>${esc(commit.date)}</small></li>`).join('')}</ul></div>` : ''}
      <div class="inspector-actions">${isTimeMachine ? handoff : `
        <button type="button" data-edit-task>${label(state.plannerMode ? '规划/拆分任务' : '编辑任务')}</button>
        ${handoff}${renderIssue(task, state.issueState)}
        <button type="button" data-copy-task-link>${label('复制任务链接')}</button>
        <span id="taskCopyMessage" role="status"></span>
        <input type="url" id="taskLinkFallback" class="task-link-fallback" aria-label="${label('任务链接')}" readonly hidden>`}</div>
    </div>`;
  }

  function renderMilestone(ms) {
    const delay = milestoneDelay(ms);
    const progress = percent(ms.progress);
    return `<div class="inspector-card" data-i18n-skip="true">
      <div class="inspector-head">
        <div class="inspector-id-row">
          <span class="detail-label inspector-id">${esc(ms.id)}</span>
          <span class="status-chip">${label('里程碑')}</span>
          ${delay ? `<span class="status-chip red milestone-delay">${label(delay.label)} ${label('{days} 天', { days: delay.days })}</span>` : ''}
        </div>${closeButton('关闭里程碑详情')}
      </div>
      <h3 class="inspector-title" tabindex="-1" data-inspector-focus="title">${esc(ms.name)}</h3>
      <div class="inspector-progress-box">
        <div class="inspector-progress-head"><span>${label('完成 {done}/{total} 项', { done: ms.doneCount, total: ms.taskCount })}</span><strong>${progress}%</strong></div>
        <div class="inspector-progress-bar"><i style="width:${progress}%"></i></div>
      </div>
      <div class="inspector-grid">
        <div class="inspector-kv"><span>${label('计划交付')}</span><strong>${esc(ms.due)}</strong></div>
        <div class="inspector-kv"><span>${label('预计完工')}</span><strong>${esc(ms.forecast || ms.due)}</strong></div>
      </div>
      ${ms.taskCount ? `<div class="inspector-actions"><button type="button" class="btn-sm stage-jump" data-show-stage="${esc(ms.id)}">${label('筛选该阶段任务')}</button></div>` : ''}
    </div>`;
  }

  function render() {
    if (destroyed || !container) return;
    const oldView = view;
    const state = snapshot();
    const task = state.task;
    if (task) {
      stageEl?.classList?.add?.('has-detail');
      while (history.length && !state.allTasks.some(({ id }) => id === history.at(-1))) history.pop();
    } else stageEl?.classList?.toggle?.('has-detail', Boolean(state.milestone));
    const markup = task ? renderTask(state) : state.milestone ? renderMilestone(state.milestone)
      : state.planUnavailable && hasDirtyDraft()
        ? `<div class="inspector-card">${notice('warning', label('计划暂时不可用，草稿已保留。'))}
          <div class="inspector-actions"><button type="button" class="btn-sm" data-refresh-plan>${label('重试读取计划')}</button></div></div>`
        : `<span>${label('选择任务、里程碑或风险，即可在此查看详情。')}</span>`;
    const key = `${getLang()}\0${markup}`;
    if (lastMarkup === key && container.innerHTML) return;
    const focused = container.ownerDocument?.activeElement;
    const focusKey = oldView === view && container.contains?.(focused) ? focused.dataset?.inspectorFocus : undefined;
    const selection = focusKey && focused.tagName === 'TEXTAREA' ? [focused.selectionStart, focused.selectionEnd] : null;
    container.innerHTML = markup;
    lastMarkup = key;
    if (focusKey) {
      const next = [...(container.querySelectorAll?.('[data-inspector-focus]') ?? [])]
        .find((el) => el.dataset.inspectorFocus === focusKey && !el.disabled);
      // 保存/还原后同名按钮会被禁用，焦点需留在 Inspector 内避免掉回页面。
      const target = next || container.querySelector?.('[data-inline-progress]:not(:disabled)')
        || container.querySelector?.('.inspector-title');
      target?.focus?.({ preventScroll: true });
      if (selection) next?.setSelectionRange?.(...selection);
    }
  }

  function editProgress(state, patch) {
    if (!canInlineEditTask(state)) return;
    const { task } = state;
    saved.delete(task.id);
    const draft = drafts.get(task.id) || { expected: execution(task) };
    if (draft.busy || syncing.has(task.id)) return;
    draft.values = deriveInlineTaskPatch(draft.values || task, patch);
    draft.message = '';
    if (draft.values.status === draft.expected.status && draft.values.progress === draft.expected.progress && !draft.conflict) drafts.delete(task.id);
    else drafts.set(task.id, draft);
  }

  function onInput(event) {
    const state = snapshot();
    if (!state.task || state.isTimeMachine || syncing.has(state.task.id)) return;
    const target = event.target;
    if (target?.closest?.('[data-inline-progress]')) {
      editProgress(state, { progress: Number(target.value) });
      lastMarkup = undefined;
      // Keep the native range element in place throughout the drag.
      const draft = drafts.get(state.task.id);
      const value = draft?.values || state.task;
      const editor = target.closest('[data-inline-editor]');
      const output = editor?.querySelector?.('[data-inline-value]');
      if (output) output.textContent = `${value.progress}%`;
      for (const button of editor?.querySelectorAll?.('[data-inline-status], [data-inline-preset]') || []) {
        const pressed = button.dataset.inlineStatus === value.status || Number(button.dataset.inlinePreset) === value.progress;
        button.setAttribute('aria-pressed', String(pressed));
      }
      const save = editor?.querySelector?.('[data-inline-action="save"]');
      const reset = editor?.querySelector?.('[data-inline-action="reset"]');
      const busy = draft?.busy || syncing.has(state.task.id);
      if (save) save.disabled = !draft || busy || !canInlineEditTask(state) || draft.conflict?.type === 'plan';
      if (reset) reset.disabled = !draft || busy;
    } else if (target?.dataset?.inspectorNote) {
      const decision = selectTaskDecisions(state.decisions, state.task.id).find(({ id }) => id === target.dataset.inspectorNote);
      if (!decision || decision.status !== 'pending') return;
      const edit = getDecisionEdit(state, decision);
      if (!edit.busy && !edit.settled) {
        edit.note = target.value;
        lastMarkup = undefined;
      }
    }
  }

  function onChange(event) {
    if (event.target?.closest?.('[data-inline-progress]')) render();
  }

  function onKeyDown(event) {
    if (event.ctrlKey && event.key === 'Enter' && !event.isComposing && event.target?.closest?.('[data-inline-editor]')) {
      event.preventDefault?.();
      return progressAction('save');
    }
  }

  async function progressAction(type) {
    if (!['save', 'reset', 'discard', 'sync', 'retry'].includes(type)) return;
    let state = snapshot();
    const id = state.task?.id;
    const draft = drafts.get(id);
    const discard = type === 'discard' || type === 'sync';
    const rebase = type === 'retry';
    if (!id || state.isTimeMachine || draft?.busy || syncing.has(id) || (!draft && type !== 'sync')) return;
    if (type === 'reset') {
      drafts.delete(id);
      saved.delete(id);
      render();
      return;
    }
    if (rebase && draft.conflict?.type !== 'plan') return;
    if (!discard && (!canInlineEditTask(state) || (draft.conflict?.type === 'plan' && !rebase))) return;
    const requestScope = scope;
    const requestView = viewVersion;
    const sameScope = () => !destroyed && scope === requestScope;
    if (draft) {
      draft.busy = true;
      draft.message = '';
    }
    if (type === 'sync') syncing.add(id);
    let reading = false;
    render();
    try {
      if (discard || (rebase && !draft.conflict?.current)) {
        reading = true;
        const previousExecution = execution(state.task);
        const previousRevision = state.revision;
        const refreshed = await actions.onRefreshPlan();
        state = snapshot();
        if (!sameScope() || requestView !== viewVersion) return;
        if (!state.task || (!refreshed && state.revision === previousRevision && sameExecution(previousExecution, execution(state.task)))) {
          if (draft) draft.message = t('无法读取最新计划，草稿已保留。');
          return;
        }
        if (discard) {
          drafts.delete(id);
          if (type === 'sync') {
            const edits = decisionEdits.get(id);
            for (const [decisionId, edit] of edits || []) if (!edit.busy && !edit.settled) edits.delete(decisionId);
          }
        } else if (validExecution(state.task)) {
          // A legacy response needs a comparison before the user can retry the write.
          draft.conflict.current = execution(state.task);
        }
        return;
      }
      if (rebase) {
        // Keep the write tied to the comparison even if a background refresh has arrived.
        draft.expected = draft.conflict.current;
        draft.conflict = null;
      }
      const { claim } = state;
      const payload = {
        id,
        expected: draft.expected,
        ...draft.values,
        ...(claim?.state === 'active' ? { actor: claim.actor, leaseId: claim.leaseId } : {}),
      };
      const result = await actions.onUpdateTask(payload);
      snapshot();
      if (!sameScope()) return;
      if (CLAIM_CONFLICTS.has(result.code)) {
        saved.delete(id);
        draft.conflict = { type: 'claim' };
        render();
        await actions.onRefreshClaims();
      } else if (result.conflict) {
        saved.delete(id);
        draft.conflict = {
          type: 'plan', current: validExecution(result.current) ? execution(result.current) : null,
        };
      } else if (result.ok) {
        saved.set(id, true);
        try { await actions.onRefreshPlan(); }
        finally { if (sameScope()) drafts.delete(id); }
      } else {
        saved.delete(id);
        draft.message = t(result.message || '进度保存失败。');
      }
    } catch {
      if (draft) draft.message = t(reading ? '无法读取最新计划，草稿已保留。' : '进度保存失败。');
    } finally {
      if (draft) draft.busy = false;
      if (sameScope()) {
        syncing.delete(id);
        render();
      }
    }
  }

  function getDecisionEdit(state, decision) {
    const edits = decisionDrafts(state.task.id);
    if (!edits.has(decision.id)) edits.set(decision.id, {
      id: decision.id, decision, original: JSON.stringify(decision), revision: state.revision, note: '', option: null,
    });
    return edits.get(decision.id);
  }

  async function resolveDecision(state, decision, reject) {
    const edit = getDecisionEdit(state, decision);
    if (edit.busy || edit.settled) return;
    const selectedOption = decision.kind === 'choice' && decision.options?.some(({ id }) => id === edit.option)
      ? edit.option : null;
    const humanNote = edit.note.trim();
    if (!reject && ((decision.kind === 'choice' && !selectedOption) || (decision.kind === 'input' && !humanNote))) {
      edit.message = t(decision.kind === 'choice' ? '请选择一个方案。' : '请填写答复。');
      edit.warning = true;
      render();
      return;
    }
    const resolution = reject ? 'rejected' : decision.kind === 'input' ? 'answered' : 'approved';
    const requestScope = scope;
    edit.busy = true;
    edit.message = '';
    render();
    try {
      const result = await actions.onResolveDecision({
        id: decision.id, resolution, selectedOption, humanNote, resolvedBy: humanDecisionActor(state.currentHumanActor),
      });
      snapshot();
      if (destroyed || scope !== requestScope) return;
      if (result.ok || result.code === 'DECISION_ALREADY_RESOLVED') {
        edit.settled = true;
        edit.decision = result.decision || (result.ok
          ? { ...decision, status: resolution, selectedOption, humanNote }
          : decision);
        edit.warning = !result.ok;
        edit.message = t(!result.ok ? '该决策已被他人裁决。'
          : result.nextAction === 'STOP_AND_REVISE' && reject
            ? '已驳回。AI 下次轮询时将停止当前工作并修订（STOP_AND_REVISE）。'
            : '裁决已提交。');
        render();
        await (actions.onRefreshDecisions || actions.onRefreshPlan)();
      } else {
        edit.message = t(result.message || '裁决提交失败。');
        edit.warning = true;
      }
    } catch {
      if (!edit.settled) {
        edit.message = t('裁决提交失败。');
        edit.warning = true;
      }
    } finally {
      edit.busy = false;
      if (!destroyed && scope === requestScope) render();
    }
  }

  function jump(state, id, back) {
    if (!TASK_ID.test(id) || id === state.task.id || !state.allTasks.some((task) => task.id === id)) return;
    if (back) history.pop();
    else {
      history.push(state.task.id);
      if (history.length > MAX_HISTORY) history.shift();
    }
    actions.onJumpTask(id);
    container?.querySelector?.('.inspector-title')?.focus?.({ preventScroll: true });
  }

  function close() {
    resetHistory();
    actions.onClose();
  }

  async function copyLink(id) {
    const requestView = viewVersion;
    const result = await actions.onCopyTaskLink(id);
    snapshot();
    if (destroyed || requestView !== viewVersion || !result) return;
    const message = container?.querySelector?.('#taskCopyMessage');
    if (message) message.textContent = t(result.copied ? '任务链接已复制。' : '无法访问剪贴板，请手动复制链接。');
    const field = container?.querySelector?.('#taskLinkFallback');
    if (!result.copied && field) {
      field.value = result.url;
      field.hidden = false;
      field.focus?.();
      field.select?.();
    }
  }

  function handleDocumentClick(event) {
    if (destroyed) return false;
    const closest = (selector) => event.target?.closest?.(selector);
    // These actions are also used by timeline and overview cards.
    const handoff = closest('[data-handoff-task]');
    const stage = closest('[data-show-stage]');
    const claim = closest('[data-claim-op]');
    const openDecision = closest('[data-open-decision]');
    const refreshClaims = closest('[data-refresh-claims]');
    if (handoff || stage || claim || openDecision || refreshClaims) {
      if (handoff) actions.onCopyHandoff(handoff.dataset.handoffTask);
      else if (stage) actions.onShowStage(stage.dataset.showStage);
      else if (!snapshot().isTimeMachine) {
        if (claim) actions.onClaimOp(claim.dataset.claimOp, claim.dataset.claimTask);
        else if (openDecision) actions.onOpenDecision(openDecision.dataset.openDecision);
        else void actions.onRefreshClaims();
      }
      return true;
    }
    if (container?.contains && !container.contains(event.target)) return false;
    if (closest('[data-close-detail]')) {
      close();
      return true;
    }
    if (closest('[data-refresh-plan]')) {
      void actions.onRefreshPlan();
      return true;
    }
    const state = snapshot();
    if (!state.task) return false;
    const back = closest('[data-inspector-back]');
    const target = closest('[data-jump-task]');
    if (back || target) {
      const id = back ? history.at(-1) : target.dataset.jumpTask;
      const graph = buildDependencyGraph(state.allTasks, state.task.id);
      if (back || [...graph.upstream, ...graph.downstream].some((entry) => entry.id === id)) jump(state, id, Boolean(back));
      return true;
    }
    if (state.isTimeMachine) return false;
    if (closest('[data-edit-task]')) actions.onOpenTaskModal(state.task);
    else if (closest('[data-copy-task-link]')) void copyLink(state.task.id);
    else {
      const status = closest('[data-inline-status]');
      const preset = closest('[data-inline-preset]');
      const action = closest('[data-inline-action]');
      const decisionControl = closest('[data-inspector-decision]');
      if (action) void progressAction(action.dataset.inlineAction);
      else if (status || preset) {
        editProgress(state, status ? { status: status.dataset.inlineStatus } : { progress: Number(preset.dataset.inlinePreset) });
        render();
      } else if (decisionControl) {
        const { inspectorDecision, inspectorOption, inspectorResolve } = decisionControl.dataset;
        const decision = selectTaskDecisions(state.decisions, state.task.id).find(({ id }) => id === inspectorDecision);
        if (decision?.status === 'pending' && !syncing.has(state.task.id)) {
          if (inspectorResolve) void resolveDecision(state, decision, inspectorResolve === 'reject');
          else if (decision.kind === 'choice' && decision.options?.some(({ id }) => id === inspectorOption)) {
            const edit = getDecisionEdit(state, decision);
            if (!edit.busy && !edit.settled) {
              edit.option = inspectorOption;
              edit.message = '';
              render();
            }
          }
        }
      } else return false;
    }
    return true;
  }

  container?.addEventListener?.('input', onInput);
  container?.addEventListener?.('change', onChange);
  container?.addEventListener?.('keydown', onKeyDown);

  return {
    render, resetHistory, hasDirtyDraft, handleDocumentClick,
    destroy() {
      destroyed = true;
      resetHistory();
      drafts.clear();
      decisionEdits.clear();
      syncing.clear();
      container?.removeEventListener?.('input', onInput);
      container?.removeEventListener?.('change', onChange);
      container?.removeEventListener?.('keydown', onKeyDown);
      if (container) container.innerHTML = '';
      stageEl?.classList?.toggle?.('has-detail', false);
    },
  };
}
