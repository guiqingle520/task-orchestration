// 里程碑归档管理向导与只读历史归档浏览器
export function installArchivePanel({ getLive, apiUrl, refresh, esc, showToast }) {
  const $ = (id) => document.getElementById(id);
  const bind = (id, type, listener) => $(id)?.addEventListener(type, listener);
  const show = (id) => { if ($(id) && !$(id).open) $(id).showModal?.(); };
  const close = (id) => { if ($(id)?.open) $(id).close?.(); };
  const message = (id, text) => { if ($(id)) $(id).textContent = text; };
  const keyFor = (base) => (base ? `${base.epoch}:${base.projectId}` : '');

  let view = null;
  let dialogState = null;

  const active = (state) => Boolean(state && state === view && state.key === keyFor(getLive()));
  const formatKb = (bytes) => `${(Number(bytes || 0) / 1024).toFixed(1)} KB`;

  async function apiJson(path, state, payload) {
    const response = await fetch(
      apiUrl(path, state.projectId),
      payload === undefined
        ? undefined
        : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) },
    );
    let data = null;
    try { data = await response.json(); } catch { /* ignore */ }
    if (!data || typeof data !== 'object') {
      throw new Error(response.status === 404 ? '当前服务不支持归档接口，请重启 npm start 后重试' : '服务响应无效');
    }
    if (!response.ok || data.ok === false) {
      throw Object.assign(new Error(data.message || '归档请求失败'), { code: data.code, details: data });
    }
    return data;
  }

  function renderTabs() {
    const tab = dialogState?.tab || 'manage';
    document.querySelectorAll('#archiveTabs [data-archive-tab]')?.forEach?.((btn) => {
      const on = btn.dataset?.archiveTab === tab;
      btn.classList?.toggle?.('on', on);
      btn.setAttribute?.('aria-pressed', String(on));
    });
    if ($('archiveManagePane')) $('archiveManagePane').hidden = tab !== 'manage';
    if ($('archiveHistoryPane')) $('archiveHistoryPane').hidden = tab !== 'history';
  }

  function renderMilestoneChecklist() {
    const d = dialogState;
    const container = $('archiveMilestoneList');
    if (!d || !container) return;
    const milestones = d.milestones || [];
    if (!milestones.length) {
      container.innerHTML = '<p class="empty">当前计划暂无里程碑。</p>';
      return;
    }
    const maxSelectedAllowed = Math.max(0, milestones.length - 1);
    const currentSelectedCount = d.selectedIds.size;

    container.innerHTML = milestones.map((ms) => {
      const checked = d.selectedIds.has(ms.id);
      const cannotAddMore = !checked && currentSelectedCount >= maxSelectedAllowed;
      const disabled = !ms.eligible || cannotAddMore || d.busy;
      const statusText = ms.eligible
        ? (ms.recommended ? '可归档（推荐）' : '可归档（保留最新阶段建议留存）')
        : ms.reasons.join('；');
      const statusClass = ms.eligible ? 'is-eligible' : 'is-blocked';
      return `<label class="archive-ms-item ${statusClass} ${checked ? 'is-selected' : ''}">
        <input type="checkbox" data-archive-ms="${esc(ms.id)}" ${checked ? 'checked' : ''} ${disabled ? 'disabled' : ''}>
        <div class="archive-ms-body">
          <div class="archive-ms-head">
            <strong>${esc(ms.id)} · ${esc(ms.name)}</strong>
            <span class="archive-ms-count">${ms.doneCount}/${ms.taskCount} 已完成</span>
          </div>
          <div class="archive-ms-reason">${esc(statusText)}</div>
        </div>
      </label>`;
    }).join('');
  }

  function renderPreviewBox() {
    const d = dialogState;
    const box = $('archivePreviewBox');
    if (!d || !box) return;
    if (!d.selectedIds.size) {
      box.innerHTML = '<p class="empty">请在左侧勾选需要归档的已完成里程碑，系统将自动进行依赖与体积预演（至少保留 1 个活跃里程碑）。</p>';
      if ($('archiveConfirmBtn')) $('archiveConfirmBtn').disabled = true;
      if ($('archiveRunDryRun')) $('archiveRunDryRun').disabled = true;
      return;
    }
    if ($('archiveRunDryRun')) $('archiveRunDryRun').disabled = d.busy;
    if (d.previewError) {
      box.innerHTML = `<div class="archive-preview-error"><b>校验未通过：</b>${esc(d.previewError)}</div>`;
      if ($('archiveConfirmBtn')) $('archiveConfirmBtn').disabled = true;
      return;
    }
    if (!d.preview) {
      box.innerHTML = '<p class="empty">正在预演校验…</p>';
      if ($('archiveConfirmBtn')) $('archiveConfirmBtn').disabled = true;
      return;
    }
    const p = d.preview;
    const prunedHtml = p.prunedDeps?.length
      ? `<div class="archive-pruned-list"><b>将裁剪已完成跨阶段依赖 (${p.prunedDeps.length})：</b>${p.prunedDeps.map((item) => `<code>${esc(item.taskId)}</code> ← ${esc(item.removedDeps.join(', '))}`).join('；')}</div>`
      : '';
    box.innerHTML = `<div class="archive-preview-grid">
      <div><span>目标归档文件</span><strong>${esc(p.archiveFileName)}</strong></div>
      <div><span>归档范围</span><strong>${p.stats.archivedMilestoneCount} 阶段 / ${p.stats.archivedTaskCount} 任务</strong></div>
      <div><span>活跃文件体积</span><strong>${formatKb(p.stats.beforeBytes)} → ${formatKb(p.stats.afterBytes)}</strong></div>
      <div><span>节省行数 / 字节</span><strong>-${p.stats.beforeLines - p.stats.afterLines} 行（-${formatKb(p.stats.savedBytes)}）</strong></div>
      <div><span>迁移正文 / 变更</span><strong>${p.movedSectionCount} 节 / ${p.movedChangelogCount} 条记录</strong></div>
      <div><span>工时快照</span><strong>${p.capacitySnapshot.totalStoryPoints} pt · ${p.capacitySnapshot.totalActualHours}h</strong></div>
    </div>${prunedHtml}`;
    if ($('archiveConfirmBtn')) $('archiveConfirmBtn').disabled = d.busy;
  }

  function renderHistoryList() {
    const d = dialogState;
    const listEl = $('archiveFileList');
    if (!d || !listEl) return;
    if (!d.archives.length) {
      listEl.innerHTML = '<p class="empty">暂无历史归档记录。</p>';
      if ($('archiveFileDetail')) $('archiveFileDetail').innerHTML = '<p class="empty">归档已完成里程碑后，可在此只读查看历史任务、工时快照与验收说明。</p>';
      return;
    }
    listEl.innerHTML = d.archives.map((arc) => {
      const selected = d.selectedArchiveName === arc.name;
      return `<button type="button" class="archive-file-btn ${selected ? 'on' : ''}" data-archive-file="${esc(arc.name)}">
        <strong>${esc(arc.archiveId)}</strong>
        <small>${esc((arc.archivedAt || '').slice(0, 10))} · ${arc.milestoneCount} 阶段 · ${arc.taskCount} 任务 · ${formatKb(arc.bytes)}</small>
      </button>`;
    }).join('');
  }

  function renderArchiveDetail(archive) {
    const detailEl = $('archiveFileDetail');
    if (!detailEl) return;
    if (!archive) {
      detailEl.innerHTML = '<p class="empty">请选择左侧归档批次查看只读明细。</p>';
      return;
    }
    const snap = archive.capacitySnapshot || archive.summary?.capacitySnapshot || {};
    const msRows = (archive.milestones || []).map((ms) => `<li><code>${esc(ms.id)}</code> ${esc(ms.name)} <small>(交付 ${esc(ms.due)})</small></li>`).join('');
    const taskRows = (archive.tasks || []).map((t) => `<tr>
      <td><code>${esc(t.id)}</code></td>
      <td>${esc(t.title)}</td>
      <td>${esc(t.milestone)}</td>
      <td>${esc(t.owner)}</td>
      <td>${esc(t.actualEnd || t.end)}</td>
    </tr>`).join('');
    detailEl.innerHTML = `<div class="archive-detail-head">
      <h3>${esc(archive.archiveId)}</h3>
      <span class="empty">只读快照 · ${esc(archive.name)}</span>
    </div>
    <div class="archive-detail-metrics">
      <span>里程碑 <b>${archive.milestoneCount}</b></span>
      <span>任务 <b>${archive.taskCount}</b></span>
      <span>最大任务号 <b>T-${archive.maxTaskIdNum}</b></span>
      <span>故事点 <b>${snap.totalStoryPoints ?? 0}</b></span>
      <span>预估/实际工时 <b>${snap.totalEstimateHours ?? 0}h / ${snap.totalActualHours ?? 0}h</b></span>
    </div>
    <div class="archive-detail-section"><h4>归档里程碑</h4><ul>${msRows}</ul></div>
    <div class="archive-detail-section">
      <h4>任务明细 (${archive.tasks.length})</h4>
      <div class="m5-table-scroll"><table class="load"><thead><tr><th>编号</th><th>任务</th><th>里程碑</th><th>负责人</th><th>完成日</th></tr></thead><tbody>${taskRows}</tbody></table></div>
    </div>
    ${archive.body ? `<div class="archive-detail-section"><h4>正文摘要</h4><pre class="archive-body-pre">${esc(archive.body)}</pre></div>` : ''}`;
  }

  async function runPreview() {
    const d = dialogState;
    if (!d || !active(d.state)) return;
    if (!d.selectedIds.size) {
      d.preview = null;
      d.previewError = '';
      renderPreviewBox();
      return;
    }
    const seq = ++d.previewSeq;
    d.preview = null;
    d.previewError = '';
    renderPreviewBox();
    try {
      const result = await apiJson('/api/plan/archive', d.state, {
        milestoneIds: [...d.selectedIds],
        dryRun: true,
        moveBodySections: $('archiveMoveBody')?.checked !== false,
        pruneCompletedCrossDeps: $('archivePruneCrossDeps')?.checked !== false,
        expectedRevision: d.revision,
      });
      if (dialogState !== d || !active(d.state) || seq !== d.previewSeq) return;
      d.preview = result;
      d.previewError = '';
      renderPreviewBox();
    } catch (err) {
      if (dialogState !== d || !active(d.state) || seq !== d.previewSeq) return;
      d.preview = null;
      d.previewError = err.message;
      renderPreviewBox();
    }
  }

  async function selectArchiveFile(name) {
    const d = dialogState;
    if (!d || !active(d.state) || !name) return;
    d.selectedArchiveName = name;
    renderHistoryList();
    if (d.archiveCache.has(name)) {
      renderArchiveDetail(d.archiveCache.get(name));
      return;
    }
    if ($('archiveFileDetail')) $('archiveFileDetail').innerHTML = '<p class="empty">正在读取归档明细…</p>';
    const seq = ++d.detailSeq;
    try {
      const res = await apiJson(`/api/archives/${encodeURIComponent(name)}`, d.state);
      if (dialogState !== d || !active(d.state) || seq !== d.detailSeq) return;
      d.archiveCache.set(name, res.archive);
      renderArchiveDetail(res.archive);
    } catch (err) {
      if (dialogState !== d || !active(d.state) || seq !== d.detailSeq) return;
      if ($('archiveFileDetail')) $('archiveFileDetail').innerHTML = `<p class="empty">${esc(err.message)}</p>`;
    }
  }

  async function loadDialogData(preferredTab = 'manage') {
    const base = getLive();
    const state = view;
    if (!base || !active(state)) return;
    const d = dialogState = {
      state,
      tab: preferredTab,
      milestones: [],
      archives: [],
      selectedIds: new Set(),
      revision: base.revision || null,
      preview: null,
      previewError: '',
      previewSeq: 0,
      detailSeq: 0,
      selectedArchiveName: '',
      archiveCache: new Map(),
      busy: false,
    };
    if ($('archiveMoveBody')) $('archiveMoveBody').checked = true;
    if ($('archivePruneCrossDeps')) $('archivePruneCrossDeps').checked = true;
    message('archiveDialogSubtitle', '正在检查里程碑依赖、认领状态与归档记录…');
    message('archiveStatus', '');
    renderTabs();
    renderMilestoneChecklist();
    renderPreviewBox();
    renderHistoryList();
    show('archiveDialog');

    try {
      const data = await apiJson('/api/archives', state);
      if (dialogState !== d || !active(state) || !$('archiveDialog')?.open) return;
      d.milestones = data.milestones || [];
      d.archives = data.archives || [];
      d.revision = data.revision || base.revision || null;
      const meta = data.meta || {};
      const recommended = Array.isArray(meta.recommendedMilestoneIds) ? meta.recommendedMilestoneIds : [];
      d.selectedIds = new Set(recommended);
      const maxRecommendedAllowed = Math.max(0, d.milestones.length - 1);
      while (d.selectedIds.size > maxRecommendedAllowed) {
        const lastId = [...d.selectedIds].pop();
        d.selectedIds.delete(lastId);
      }
      message(
        'archiveDialogSubtitle',
        `当前活跃体积 ${formatKb(meta.planBytes)} · 已归档 ${meta.archiveCount || 0} 批（共 ${meta.archivedTaskCount || 0} 项任务）· 全局下一编号 ${meta.nextTaskId || 'T-1'}`,
      );
      renderMilestoneChecklist();
      renderHistoryList();
      if (d.archives.length) void selectArchiveFile(d.archives[0].name);
      void runPreview();
    } catch (err) {
      if (dialogState === d && active(state)) {
        message('archiveStatus', err.message);
      }
    }
  }

  bind('archiveBtn', 'click', () => {
    void loadDialogData('manage');
  });
  bind('closeArchiveDialogTop', 'click', () => close('archiveDialog'));
  bind('closeArchiveDialog', 'click', () => close('archiveDialog'));

  $('archiveTabs')?.addEventListener?.('click', (event) => {
    const btn = event.target?.closest?.('[data-archive-tab]');
    if (!btn || !dialogState) return;
    dialogState.tab = btn.dataset.archiveTab || 'manage';
    renderTabs();
  });

  $('archiveMilestoneList')?.addEventListener?.('change', (event) => {
    const box = event.target?.closest?.('[data-archive-ms]');
    if (!box || !dialogState) return;
    const id = box.dataset.archiveMs;
    if (box.checked) dialogState.selectedIds.add(id);
    else dialogState.selectedIds.delete(id);
    renderMilestoneChecklist();
    void runPreview();
  });

  bind('archiveSelectEligible', 'click', () => {
    const d = dialogState;
    if (!d || d.busy) return;
    const maxAllowed = Math.max(0, d.milestones.length - 1);
    d.selectedIds = new Set(d.milestones.filter((m) => m.eligible).slice(0, maxAllowed).map((m) => m.id));
    renderMilestoneChecklist();
    void runPreview();
  });

  bind('archiveClearSelect', 'click', () => {
    const d = dialogState;
    if (!d || d.busy) return;
    d.selectedIds.clear();
    renderMilestoneChecklist();
    void runPreview();
  });

  bind('archiveMoveBody', 'change', () => { void runPreview(); });
  bind('archivePruneCrossDeps', 'change', () => { void runPreview(); });
  bind('archiveRunDryRun', 'click', () => { void runPreview(); });

  bind('archiveConfirmBtn', 'click', async () => {
    const d = dialogState;
    if (!d || !active(d.state) || d.busy || !d.selectedIds.size) return;
    d.busy = true;
    renderMilestoneChecklist();
    renderPreviewBox();
    message('archiveStatus', '正在锁定计划并执行原子归档…');
    try {
      const result = await apiJson('/api/plan/archive', d.state, {
        milestoneIds: [...d.selectedIds],
        dryRun: false,
        moveBodySections: $('archiveMoveBody')?.checked !== false,
        pruneCompletedCrossDeps: $('archivePruneCrossDeps')?.checked !== false,
        expectedRevision: d.revision,
      });
      if (dialogState !== d || !active(d.state)) return;
      d.busy = false;
      close('archiveDialog');
      showToast?.({
        kind: 'plan',
        title: `已归档 ${result.milestoneIds.join(', ')}`,
        body: `迁出 ${result.stats.archivedTaskCount} 项任务至 ${result.archiveFileName}（体积减少 ${formatKb(result.stats.savedBytes)}）`,
      });
      await refresh();
    } catch (err) {
      if (dialogState === d && active(d.state)) {
        d.busy = false;
        message('archiveStatus', err.message);
        renderMilestoneChecklist();
        renderPreviewBox();
      }
    }
  });

  $('archiveFileList')?.addEventListener?.('click', (event) => {
    const btn = event.target?.closest?.('[data-archive-file]');
    if (!btn) return;
    void selectArchiveFile(btn.dataset.archiveFile);
  });

  function updateButtonBadge(base) {
    const badge = $('archiveBtnBadge');
    const btn = $('archiveBtn');
    const meta = base?.archiveMeta;
    const count = meta?.recommendedMilestoneIds?.length || 0;
    if (btn) {
      btn.disabled = !base;
      btn.title = meta?.largePlanWarning
        ? `当前计划 ${formatKb(meta.planBytes)}，建议归档早期已完成里程碑以保持性能`
        : '归档早期已完成里程碑或浏览历史归档';
    }
    if (badge) {
      badge.hidden = !base || count <= 0;
      badge.textContent = count > 0 ? String(count) : '';
    }
  }

  function setAvailable(base) {
    const key = keyFor(base);
    updateButtonBadge(base);
    if (view?.key === key && (!view || !key)) return;
    if (view?.key !== key) {
      dialogState = null;
      close('archiveDialog');
      view = key ? { key, projectId: base.projectId, revision: base.revision } : null;
    } else if (view && base) {
      view.revision = base.revision;
    }
  }

  return { setAvailable, open: loadDialogData };
}
