import { createWorkingDayCalendar } from './analysis.js';
import { t } from './i18n.js';

const esc = (value) => String(value ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const disabled = (value) => value ? ' disabled' : '';
const statuses = { todo: '未开始', doing: '进行中', blocked: '阻塞', done: '已完成' };
const columns = ['编号', '任务名称', '负责人', '工期（工作日）', '开始日', '结束日', '前置依赖', '状态', '进度（%）', '操作'];
const labels = { title: columns[1], owner: columns[2], durationDays: columns[3], start: columns[4], end: columns[5],
  deps: columns[6], status: columns[7], progress: columns[8], name: '阶段名称', due: '目标交付日' };
const button = (action, label, attrs = '') => `<button type="button" data-wbs-action="${action}" ${attrs}>${t(label)}</button>`;
const mergeConflict = (item) => Object.hasOwn(item, 'ours');
export const activeWbsClaim = (claim) => (claim?.claimState ?? claim?.state) === 'active';
export const draftChangeCount = ({ added, updated, removed }) => added + updated + removed;

export function syncWbsRevision(store, data, revision) {
  if (store.shouldIgnoreExternalRevision(revision)) return null;
  const result = store.rebase(data, revision);
  if (draftChangeCount(store.getDiffSummary()) || result.conflicts.some(mergeConflict)) store.persist();
  else store.clearPersisted();
  return result;
}

export function wbsTaskPatch(task, field, value, today) {
  if (field === 'durationDays' || field === 'progress') {
    const number = Number(value);
    if (value === '' || !Number.isInteger(number) || number < (field === 'durationDays' ? 1 : 0)
      || (field === 'progress' && number > 100)) throw new Error('请输入有效整数');
    if (field === 'durationDays') return { durationDays: number };
    const status = number === 100 ? 'done' : task.status === 'blocked' ? 'blocked' : number === 0 ? 'todo' : 'doing';
    return { ...wbsTaskPatch(task, 'status', status, today), progress: number };
  }
  if (field === 'status') {
    const progress = value === 'done' ? 100 : value === 'todo' ? 0 : Math.min(99, task.progress);
    return { status: value, progress, actualStart: value === 'todo' ? null : (task.actualStart || today),
      actualEnd: value === 'done' ? (task.actualEnd || today) : null };
  }
  if (field === 'end' && value < task.start) throw new Error('结束日不能早于开始日');
  if (field === 'owner') return { owner: value.trim() || 'unassigned' };
  if (field === 'title' && !value.trim()) throw new Error('请填写任务名称');
  return { [field]: value };
}

function input(field, value, type = 'text', attrs = '') {
  return `<input type="${type}" data-wbs-field="${field}" aria-label="${t(labels[field])}" value="${esc(value)}" ${attrs}>`;
}

function renderDependencies(task, previous, locked) {
  if (locked) return esc(task.deps.join(', ') || '—');
  return `<details class="wbs-deps"><summary aria-label="${t('选择前置依赖')}">${esc(task.deps.join(', ') || t('选择前置依赖'))}</summary>
    <div class="wbs-deps-pop"><input type="search" data-wbs-search aria-label="${t('搜索前置任务')}" placeholder="${t('搜索前置任务')}">
    <div class="wbs-deps-list"></div></div>
    </details>${button('previous', '接上一项', disabled(!previous || task.deps.includes(previous.id)))}`;
}

function conflictText(item) {
  if (item.kind === 'cascade') return `${item.upstreamIds.join(', ')} → ${item.id} · ${t('级联顺推已停止')} · ${t(statuses[item.stoppedReason] || '活跃认领')}`;
  if (item.downstreamId) return `${item.upstreamId} → ${item.downstreamId} · ${t('依赖日期重叠')} · ${item.upstreamEnd} / ${item.downstreamStart}`;
  if (mergeConflict(item)) {
    const show = (value) => value === undefined ? '—' : typeof value === 'string' ? value : JSON.stringify(value);
    return `${item.id || t('项目')} · ${t(labels[item.field] || ({ $row: '整行', $order: '顺序', project: '项目' })[item.field] || item.field)} · ${t('本地')} ${show(item.ours)} / ${t('最新')} ${show(item.theirs)}`;
  }
  return `[${item.id || t('计划')}] ${t(item.message)}`;
}

export function renderWbsTable({ store, claims = {}, owners = [], calendarConfig, collapsed = new Set(), readOnly = false, claimsReady = true }) {
  const { milestones, tasks } = store.present;
  const calendar = createWorkingDayCalendar(calendarConfig);
  const conflicts = store.getConflicts();
  const taskLocked = (id) => activeWbsClaim(claims[id]);
  const groups = new Map(milestones.map(({ id }) => [id, []]));
  for (const task of tasks) groups.get(task.milestone)?.push(task);
  return `<datalist id="wbsOwnerOptions">${owners.map((owner) => `<option value="${esc(owner)}"></option>`).join('')}</datalist>
    <div class="wbs-table-scroll"><table class="wbs-table"><thead><tr>${columns.map((label) => `<th scope="col">${t(label)}</th>`).join('')}</tr></thead>
    ${milestones.map((stage) => {
    const siblings = groups.get(stage.id);
    const folded = collapsed.has(stage.id);
    const stageDisabled = disabled(readOnly);
    return `<tbody><tr class="wbs-stage" data-wbs-stage="${esc(stage.id)}"><th scope="rowgroup" colspan="10">
      ${button('toggle', folded ? '展开阶段' : '折叠阶段', `aria-expanded="${!folded}"`)} <span>${esc(stage.id)}</span>
      ${input('name', stage.name, 'text', stageDisabled)} ${input('due', stage.due, 'date', stageDisabled)}
      ${button('add-task', '+ 添加任务', stageDisabled)} ${button('delete-stage', '删除阶段', stageDisabled)}</th></tr>
    ${folded ? '' : siblings.map((task, index) => {
    const claimed = taskLocked(task.id);
    const locked = readOnly || !claimsReady || claimed;
    const off = disabled(locked);
    const conflict = conflicts.some((item) => item.id === task.id || item.downstreamId === task.id);
    const stopped = conflicts.some((item) => item.kind === 'cascade' && item.id === task.id);
    return `<tr data-wbs-task="${esc(task.id)}" class="${conflict ? 'wbs-conflicted' : ''}">
      <th scope="row">${esc(task.id)}
      ${claimed ? `<span class="wbs-badge">${t('认领只读')} · ${esc(claims[task.id].actor ?? claims[task.id].holder)}</span>` : ''}
      ${conflict ? `<span class="wbs-badge">${t(stopped ? '级联顺推已停止' : '冲突')}</span>` : ''}</th>
      <td>${input('title', task.title, 'text', off)}</td><td>${input('owner', task.owner, 'text', `list="wbsOwnerOptions"${off}`)}</td>
      <td>${input('durationDays', calendar.countWorkingDays(task.start, task.end), 'number', `min="1" step="1"${off}`)}</td>
      <td>${input('start', task.start, 'date', off)}</td><td>${input('end', task.end, 'date', off)}</td>
      <td>${renderDependencies(task, siblings[index - 1], locked)}</td>
      <td><select data-wbs-field="status" aria-label="${t('状态')}"${off}>${Object.entries(statuses).map(([key, label]) =>
    `<option value="${key}" ${key === task.status ? 'selected' : ''}>${t(label)}</option>`).join('')}</select></td>
      <td>${input('progress', task.progress, 'number', `min="0" max="100" step="1"${off}`)}</td>
      <td class="wbs-operations">${button('up', '上移', disabled(locked || !index || taskLocked(siblings[index - 1]?.id)))}
      ${button('down', '下移', disabled(locked || index === siblings.length - 1 || taskLocked(siblings[index + 1]?.id)))}
      ${button('delete-task', '删除', off)}</td></tr>`;
  }).join('')}</tbody>`;
  }).join('')}</table></div>`;
}

export function installWbsTable({ table, bar, getState, onChange, onSave, onRecover, onDiscard, today }) {
  if (!table || !bar) return null;
  let identity, collapsed = new Set(), cascade = true, reason = '', message = '';
  let barMarkup, tableMarkup, scheduled, focusRequest;
  let pointerDown = false, renderAfterPointer = false;

  function scheduleRender() {
    if (pointerDown) {
      renderAfterPointer = true;
      return;
    }
    clearTimeout(scheduled);
    scheduled = setTimeout(render, 0);
  }

  const doc = table.ownerDocument;
  doc?.addEventListener?.('pointerdown', (event) => {
    pointerDown = Boolean(table.contains(event.target) || bar.contains(event.target));
    if (!pointerDown && renderAfterPointer) scheduleRender();
  }, true);
  for (const type of ['pointerup', 'pointercancel']) doc?.addEventListener?.(type, () => {
    pointerDown = false;
    if (renderAfterPointer) scheduleRender();
  }, true);

  function preserveMarkup(root, markup, previous) {
    if (markup === previous) return previous;
    const active = root.ownerDocument?.activeElement;
    const controls = 'input, button, select, summary';
    const sameControl = (node) => {
      const row = (element) => element.closest?.('[data-wbs-task], [data-wbs-stage]')?.dataset;
      return node.tagName === active?.tagName && (node.type !== 'checkbox' || node.value === active.value)
        && JSON.stringify(node.dataset) === JSON.stringify(active.dataset) && JSON.stringify(row(node)) === JSON.stringify(row(active));
    };
    const open = [...(root.querySelectorAll?.('details[open]') || [])].map((el) => {
      const search = el.querySelector('[data-wbs-search]');
      return [el.closest('[data-wbs-task]')?.dataset.wbsTask, search?.value];
    });
    const focused = root.contains?.(active);
    const selection = focused ? [active.selectionStart, active.selectionEnd] : [];
    const scroll = root.querySelector?.('.wbs-table-scroll')?.scrollLeft;
    root.innerHTML = markup;
    const scroller = root.querySelector?.('.wbs-table-scroll');
    if (scroller && scroll != null) scroller.scrollLeft = scroll;
    for (const [id, query] of open) {
      const row = [...(root.querySelectorAll?.('[data-wbs-task]') || [])].find((el) => el.dataset.wbsTask === id);
      const details = row?.querySelector('details');
      if (!details) continue;
      details.open = true;
      fillDependencies(details);
      const search = details.querySelector('[data-wbs-search]');
      search.value = query;
      filterDependencies(search);
    }
    if (focused) {
      const nodes = [...(root.querySelectorAll?.(controls) || [])];
      const next = nodes.find(sameControl) || nodes.find((node) => node.dataset?.wbsReason !== undefined && active.dataset?.wbsReason !== undefined);
      if (next?.tagName === 'INPUT' && next.dataset?.wbsField && !next.disabled
        && active.defaultValue === next.defaultValue && active.value !== active.defaultValue) {
        next.value = active.value;
      }
      next?.focus?.({ preventScroll: true });
      if (selection[0] != null) next?.setSelectionRange?.(...selection);
    }
    return markup;
  }

  function render() {
    renderAfterPointer = false;
    const state = getState();
    const { store, mode, recovering, visible, claimsReady, readOnly, busy } = state;
    if (identity !== state.projectId) {
      identity = state.projectId;
      collapsed = new Set();
      cascade = true;
      reason = '';
      message = '';
      focusRequest = null;
    }
    const count = store ? draftChangeCount(store.getDiffSummary()) : 0;
    const conflicts = store?.getConflicts() || [];
    const merging = conflicts.filter(mergeConflict);
    table.hidden = !visible || !store;
    bar.hidden = !store || (!visible && !count && !recovering && !merging.length);
    if (!store || bar.hidden) return;
    const off = disabled(readOnly || busy);
    const editOff = disabled(readOnly || busy || recovering);
    const status = message || state.notice;
    barMarkup = preserveMarkup(bar, `
      ${visible ? `<div class="wbs-toolbar">${button('add-stage', '+ 新增阶段', editOff)}
      <label><input type="checkbox" data-wbs-cascade ${cascade ? 'checked' : ''}${off}> ${t('改期自动顺推下游')}</label>
      ${!claimsReady && !readOnly ? `<span role="status">${t('认领状态未知，任务行暂时只读')}</span>` : ''}</div>` : ''}
      ${recovering ? `<div class="wbs-toolbar" role="status">${t('发现此版本的未保存草稿')}
      ${button('recover', '恢复草稿', off)} ${button('discard', '丢弃草稿', off)}</div>` : ''}
      <div class="wbs-toolbar">
      <strong>${t('未保存变更')} (${count})</strong>
      ${button('undo', '撤销', disabled(!store.canUndo) + off)} ${button('redo', '重做', disabled(!store.canRedo) + off)}
      ${button('reset', '还原', disabled(!count && !merging.length) + off)}
      <label>${t(mode === 'dev' ? '变更原因（必填）' : '备注（选填）')} <input data-wbs-reason maxlength="500" value="${esc(reason)}" ${mode === 'dev' ? 'required' : ''}${off}></label>
      ${button('save', busy ? '正在保存…' : '保存计划', `aria-disabled="${!count || conflicts.length > 0 || !claimsReady}"` + disabled(!claimsReady) + off)}</div>
      ${status ? `<p role="status" class="wbs-message">${esc(t(status))}</p>` : ''}
      ${conflicts.length ? `<div class="wbs-conflicts"><strong>${t('草稿冲突')} (${conflicts.length})</strong>
      ${merging.length ? button('reset', '同步最新并放弃草稿', off) : ''}
      <ul>${conflicts.map((item, index) => `<li>${esc(conflictText(item))}
      ${mergeConflict(item) ? ['ours', 'theirs'].map((side) => button(side, side === 'ours' ? '保留本地' : '采用最新',
    `data-wbs-conflict="${index}"${off}`)).join(' ') : ''}</li>`).join('')}</ul></div>` : ''}`, barMarkup);
    if (visible) {
      tableMarkup = preserveMarkup(table, renderWbsTable({ ...state, collapsed, readOnly: readOnly || busy || recovering }), tableMarkup);
      if (focusRequest) {
        const row = [...(table.querySelectorAll?.('[data-wbs-task]') || [])].find((el) => el.dataset.wbsTask === focusRequest);
        const title = row?.querySelector('[data-wbs-field="title"]');
        if (title && !title.disabled) {
          title.focus?.();
          title.select?.();
          focusRequest = null;
        }
      }
    }
  }

  function filterDependencies(search) {
    const query = search.value.trim().toLowerCase();
    for (const option of search.closest?.('.wbs-deps-pop')?.querySelectorAll?.('label') || []) {
      option.hidden = !option.textContent.toLowerCase().includes(query);
    }
  }

  function fillDependencies(details) {
    const { store, task } = context(details);
    const list = details.querySelector?.('.wbs-deps-list');
    if (!task || !list || list.dataset.loaded) return;
    list.dataset.loaded = 'true';
    list.innerHTML = store.present.tasks.filter(({ id }) => id !== task.id).map(({ id, title }) =>
      `<label><input type="checkbox" data-wbs-dep value="${esc(id)}"${task.deps.includes(id) ? ' checked' : ''}> ${esc(id)} ${esc(title)}</label>`).join('');
  }

  function context(target) {
    const state = getState();
    const { store, claims } = state;
    const id = target.closest?.('[data-wbs-task]')?.dataset.wbsTask;
    const task = store?.present.tasks.find((row) => row.id === id);
    const stage = task?.milestone || target.closest?.('[data-wbs-stage]')?.dataset.wbsStage;
    const active = Object.keys(claims || {}).filter((key) => activeWbsClaim(claims[key]));
    const siblings = store?.present.tasks.filter((row) => row.milestone === stage) || [];
    return { ...state, task, stage, active, siblings, index: siblings.indexOf(task) };
  }

  function changed(operation, defer = false) {
    message = '';
    try {
      operation();
      onChange();
    } catch (error) {
      message = error.message;
      tableMarkup = undefined;
    }
    if (defer) scheduleRender();
    else render();
  }

  function updateTask(ctx, patch) {
    ctx.store.updateTaskFields(ctx.task.id, patch, { cascade, activeClaimTaskIds: ctx.active });
  }

  function appendTask({ store, stage }) {
    collapsed.delete(stage);
    focusRequest = store.addTask({ milestone: stage, title: t('新任务') }).id;
  }

  const editable = (ctx) => ctx.store && !ctx.readOnly && !ctx.busy && !ctx.recovering
    && (!ctx.task || (ctx.claimsReady && !ctx.active.includes(ctx.task.id)));
  table.addEventListener('input', ({ target }) => {
    if (target.dataset?.wbsSearch !== undefined) filterDependencies(target);
  });
  table.addEventListener('toggle', ({ target }) => {
    if (target.open && target.matches?.('.wbs-deps')) fillDependencies(target);
  }, true);
  function commitField(target) {
    const ctx = context(target);
    if (!editable(ctx)) return;
    const field = target.dataset?.wbsField;
    if (target.dataset?.wbsDep !== undefined && ctx.task) {
      const deps = ctx.task.deps.filter((id) => id !== target.value);
      if (target.checked) deps.push(target.value);
      changed(() => updateTask(ctx, { deps }), true);
    } else if (field && ctx.task) {
      changed(() => updateTask(ctx, wbsTaskPatch(ctx.task, field, target.value, today())), true);
    } else if (field && ctx.stage) {
      changed(() => {
        if (field === 'name' && !target.value.trim()) throw new Error('请填写阶段名称');
        ctx.store.updateMilestone(ctx.stage, { [field]: target.value });
      }, true);
    }
  }
  table.addEventListener('change', ({ target }) => commitField(target));
  table.addEventListener('keydown', (event) => {
    const { target } = event;
    if (event.key !== 'Enter' || event.isComposing || !['title', 'durationDays'].includes(target.dataset?.wbsField)) return;
    const ctx = context(target);
    if (!ctx.task || !editable(ctx)) return;
    event.preventDefault();
    changed(() => {
      if (target.value !== target.defaultValue) {
        updateTask(ctx, wbsTaskPatch(ctx.task, target.dataset.wbsField, target.value, today()));
      }
      appendTask(ctx);
    });
  });
  table.addEventListener('click', ({ target }) => {
    const action = target.closest?.('[data-wbs-action]');
    if (!action) return;
    const ctx = context(action);
    const { store, stage, task, siblings, index, active } = ctx;
    if (action.dataset.wbsAction === 'toggle') {
      if (collapsed.has(stage)) collapsed.delete(stage);
      else collapsed.add(stage);
      render();
      return;
    }
    if (!editable(ctx)) return;
    changed(() => {
      switch (action.dataset.wbsAction) {
        case 'add-task': appendTask(ctx); break;
        case 'delete-stage': store.removeMilestone(stage); break;
        case 'previous': {
          const previous = siblings[index - 1];
          if (previous && !task.deps.includes(previous.id)) updateTask(ctx, { deps: [...task.deps, previous.id] });
          break;
        }
        case 'up':
        case 'down': {
          const nextIndex = index + (action.dataset.wbsAction === 'up' ? -1 : 1);
          if (siblings[nextIndex] && !active.includes(siblings[nextIndex].id)) store.reorderTask(task.id, stage, nextIndex);
          break;
        }
        case 'delete-task':
          if (store.present.tasks.length <= 1) throw new Error('不能删除最后一项任务');
          if (store.present.tasks.some((row) => active.includes(row.id) && row.deps.includes(task.id))) throw new Error('活跃认领任务仍依赖此任务');
          store.removeTask(task.id);
          break;
      }
    });
  });
  bar.addEventListener('input', ({ target }) => {
    if (target.dataset?.wbsReason !== undefined) reason = target.value;
    if (target.dataset?.wbsCascade !== undefined) cascade = target.checked;
  });
  bar.addEventListener('click', async ({ target }) => {
    const control = target.closest?.('[data-wbs-action]');
    if (!control) return;
    const { store, mode, readOnly, claimsReady, busy, recovering } = getState();
    if (!store || readOnly || busy) return;
    const action = control.dataset.wbsAction;
    if (recovering && !['recover', 'discard'].includes(action)) return;
    message = '';
    if (action === 'save') {
      if (!claimsReady || store.getConflicts().length || !draftChangeCount(store.getDiffSummary())) return;
      if (mode === 'dev' && reason.trim().length < 2) {
        message = '请填写变更原因（至少两个字符）';
        render();
        bar.querySelector?.('[data-wbs-reason]')?.focus?.();
        return;
      }
      try {
        if (await onSave(store.buildSavePayload({ mode, reason: reason.trim() }))) reason = '';
      } catch (error) {
        if (getState().store === store) message = error.message;
      }
      render();
      return;
    }
    changed(() => {
      switch (action) {
        case 'undo': store.undo(); break;
        case 'redo': store.redo(); break;
        case 'reset': store.reset(); onDiscard(); reason = ''; break;
        case 'add-stage': store.addMilestone({ name: t('新阶段'), due: today() }); break;
        case 'recover': onRecover(); break;
        case 'discard': onDiscard(); break;
        case 'ours':
        case 'theirs': {
          const item = store.getConflicts()[Number(control.dataset.wbsConflict)];
          if (item) store.resolveConflict(item, action);
          break;
        }
      }
    });
  });
  return {
    render,
    focusFirst(id) { focusRequest = id; render(); },
    flush() {
      const active = table.ownerDocument?.activeElement;
      if (active?.dataset?.wbsField && table.contains?.(active) && active.value !== active.defaultValue) commitField(active);
    },
  };
}
