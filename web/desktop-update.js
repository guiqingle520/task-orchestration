import { getLocale, onLocaleChange, translateDomTree } from './i18n.js';

const DEFAULT_RELEASES_URL = 'https://github.com/guiqingle520/task-orchestration/releases';
const DEFAULT_INSTALL_GUIDE = 'npm install -g task-cockpit@latest';

export function shouldShowUpdateBadge(status) {
  return Boolean(
    status
    && status.updateAvailable === true
    && typeof status.latestVersion === 'string'
    && status.latestVersion.length > 0
    && status.latestVersion !== status.dismissedVersion,
  );
}

function safeReleaseUrl(rawUrl) {
  if (typeof rawUrl === 'string' && /^https:\/\/[^\s]+$/i.test(rawUrl.trim())) {
    return rawUrl.trim();
  }
  return DEFAULT_RELEASES_URL;
}

function setLocalizedText(el, zhText, doc) {
  if (!el) return;
  if (Array.isArray(el.childNodes)) {
    el.childNodes.length = 0;
  } else if ('textContent' in el) {
    el.textContent = '';
  }
  if (typeof doc?.createTextNode === 'function' && typeof el.appendChild === 'function') {
    el.appendChild(doc.createTextNode(zhText));
  } else {
    el.textContent = zhText;
  }
  if (getLocale() === 'en') {
    translateDomTree(el, 'en');
  }
}

function setLocalizedAttr(el, name, zhValue) {
  if (!el || typeof el.setAttribute !== 'function') return;
  el.setAttribute(name, zhValue);
  if (getLocale() === 'en') {
    translateDomTree(el, 'en');
  }
}

function makeEl(doc, tag, attrs = {}, text = '') {
  const el = doc.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null) continue;
    if (key === 'hidden') {
      el.hidden = Boolean(value);
      continue;
    }
    if (key === 'className') {
      el.className = value;
      el.setAttribute?.('class', value);
      continue;
    }
    if (key === 'value') {
      el.value = value;
    }
    if (key === 'readOnly' && value) {
      el.readOnly = true;
      el.setAttribute?.('readonly', '');
      continue;
    }
    el.setAttribute?.(key, String(value));
  }
  if (text) {
    if (typeof doc.createTextNode === 'function' && typeof el.appendChild === 'function') {
      el.appendChild(doc.createTextNode(text));
    } else {
      el.textContent = text;
    }
  }
  return el;
}

function isUnsupportedProtocol(doc) {
  const loc = doc?.defaultView?.location ?? (doc === globalThis.document ? globalThis.location : null);
  const protocol = typeof loc?.protocol === 'string' ? loc.protocol.toLowerCase() : '';
  if (!protocol) return false;
  return protocol !== 'http:' && protocol !== 'https:';
}

export function installDesktopUpdate({
  controlsHost,
  document: doc = globalThis.document,
  isStaticOrDemo = () => false,
  fetchImpl = globalThis.fetch,
  clipboard = globalThis.navigator?.clipboard,
  onStatusChange = null,
} = {}) {
  const shouldSkip = () => {
    try {
      if (isStaticOrDemo()) return true;
    } catch {
      return true;
    }
    if (isUnsupportedProtocol(doc)) return true;
    if (typeof fetchImpl !== 'function') return true;
    return false;
  };

  if (!doc || shouldSkip()) {
    return {
      ready: Promise.resolve(null),
      refresh: async () => null,
      checkNow: async () => null,
      dismiss: async () => null,
      openDialog: () => {},
      closeDialog: () => {},
      getStatus: () => null,
      destroy: () => {},
    };
  }

  let currentStatus = null;
  let busy = false;
  let destroyed = false;
  let lastNoticeZh = '';

  // 1. Create or reuse top-bar badge button inside controlsHost
  let badgeBtn = doc.getElementById?.('updateBadgeBtn') || null;
  if (!badgeBtn) {
    badgeBtn = makeEl(doc, 'button', {
      type: 'button',
      id: 'updateBadgeBtn',
      className: 'update-badge-btn',
      'aria-haspopup': 'dialog',
      'aria-controls': 'updateDialog',
      title: '查看新版本详情与升级方式',
      hidden: true,
    });
    if (controlsHost && typeof controlsHost.appendChild === 'function') {
      const themeToggle = doc.getElementById?.('themeToggle') || null;
      if (themeToggle && themeToggle.parentNode === controlsHost && typeof controlsHost.insertBefore === 'function') {
        controlsHost.insertBefore(badgeBtn, themeToggle);
      } else {
        controlsHost.appendChild(badgeBtn);
      }
    }
  }
  badgeBtn.hidden = true;

  // 2. Create or reuse lightweight update dialog in doc.body
  let dialog = doc.getElementById?.('updateDialog') || null;
  let currentVerEl;
  let latestVerEl;
  let releaseLinkEl;
  let installGuideBox;
  let commandInputEl;
  let copyCmdBtn;
  let statusEl;
  let checkBtn;
  let dismissBtn;
  let closeBtn;
  let closeTopBtn;

  if (!dialog) {
    dialog = makeEl(doc, 'dialog', {
      id: 'updateDialog',
      className: 'task-dialog update-dialog',
      'aria-labelledby': 'updateDialogTitle',
      hidden: true,
    });

    const head = makeEl(doc, 'div', { className: 'update-dialog-head' });
    const title = makeEl(doc, 'h2', { id: 'updateDialogTitle' }, '版本更新');
    closeTopBtn = makeEl(doc, 'button', {
      type: 'button',
      id: 'closeUpdateDialogTop',
      className: 'btn-sm inspector-close',
      'aria-label': '关闭版本更新弹窗',
      title: '关闭 (Esc)',
    }, '✕');
    head.appendChild(title);
    head.appendChild(closeTopBtn);

    const body = makeEl(doc, 'div', { className: 'update-dialog-body' });

    const versionGrid = makeEl(doc, 'div', { className: 'update-version-grid' });
    const curRow = makeEl(doc, 'div', { className: 'update-version-item' });
    curRow.appendChild(makeEl(doc, 'span', { className: 'update-version-label' }, '当前版本'));
    currentVerEl = makeEl(doc, 'span', { id: 'updateCurrentVersion', className: 'update-version-code' }, '—');
    curRow.appendChild(currentVerEl);

    const latRow = makeEl(doc, 'div', { className: 'update-version-item' });
    latRow.appendChild(makeEl(doc, 'span', { className: 'update-version-label' }, '最新版本'));
    latestVerEl = makeEl(doc, 'span', { id: 'updateLatestVersion', className: 'update-version-code' }, '—');
    latRow.appendChild(latestVerEl);

    versionGrid.appendChild(curRow);
    versionGrid.appendChild(latRow);
    body.appendChild(versionGrid);

    const releaseRow = makeEl(doc, 'div', { className: 'update-release-row' });
    releaseLinkEl = makeEl(doc, 'a', {
      id: 'updateReleaseLink',
      className: 'update-release-link',
      href: DEFAULT_RELEASES_URL,
      target: '_blank',
      rel: 'noopener noreferrer',
    }, '查看发布说明 ↗');
    releaseRow.appendChild(releaseLinkEl);
    body.appendChild(releaseRow);

    installGuideBox = makeEl(doc, 'div', { id: 'updateInstallGuideBox', className: 'update-install-box' });
    installGuideBox.appendChild(makeEl(
      doc,
      'p',
      { id: 'updateInstallHint', className: 'update-install-hint' },
      '当前为命令行启动模式，请在终端运行以下命令完成升级：',
    ));
    const cmdRow = makeEl(doc, 'div', { className: 'update-cmd-row' });
    commandInputEl = makeEl(doc, 'input', {
      type: 'text',
      id: 'updateCommandInput',
      className: 'update-cmd-input',
      readOnly: true,
      value: DEFAULT_INSTALL_GUIDE,
      'aria-label': '升级命令',
    });
    copyCmdBtn = makeEl(doc, 'button', {
      type: 'button',
      id: 'copyUpdateCmdBtn',
      className: 'btn-sm update-copy-btn',
    }, '复制升级命令');
    cmdRow.appendChild(commandInputEl);
    cmdRow.appendChild(copyCmdBtn);
    installGuideBox.appendChild(cmdRow);
    body.appendChild(installGuideBox);

    statusEl = makeEl(doc, 'p', {
      id: 'updateDialogStatus',
      className: 'update-dialog-status',
      role: 'status',
    });
    body.appendChild(statusEl);

    const actions = makeEl(doc, 'div', { className: 'dialog-actions update-dialog-actions' });
    checkBtn = makeEl(doc, 'button', { type: 'button', id: 'checkUpdateNowBtn' }, '立即检查更新');
    dismissBtn = makeEl(doc, 'button', { type: 'button', id: 'dismissUpdateBtn' }, '暂不提醒此版本');
    closeBtn = makeEl(doc, 'button', { type: 'button', id: 'closeUpdateDialogBtn' }, '关闭');
    actions.appendChild(checkBtn);
    actions.appendChild(dismissBtn);
    actions.appendChild(closeBtn);

    dialog.appendChild(head);
    dialog.appendChild(body);
    dialog.appendChild(actions);

    doc.body?.appendChild?.(dialog);
  } else {
    currentVerEl = doc.getElementById?.('updateCurrentVersion');
    latestVerEl = doc.getElementById?.('updateLatestVersion');
    releaseLinkEl = doc.getElementById?.('updateReleaseLink');
    installGuideBox = doc.getElementById?.('updateInstallGuideBox');
    commandInputEl = doc.getElementById?.('updateCommandInput');
    copyCmdBtn = doc.getElementById?.('copyUpdateCmdBtn');
    statusEl = doc.getElementById?.('updateDialogStatus');
    checkBtn = doc.getElementById?.('checkUpdateNowBtn');
    dismissBtn = doc.getElementById?.('dismissUpdateBtn');
    closeBtn = doc.getElementById?.('closeUpdateDialogBtn');
    closeTopBtn = doc.getElementById?.('closeUpdateDialogTop');
  }

  function renderNotice(zhText) {
    lastNoticeZh = zhText || '';
    if (!statusEl) return;
    setLocalizedText(statusEl, lastNoticeZh, doc);
  }

  function render() {
    const showBadge = shouldShowUpdateBadge(currentStatus);
    badgeBtn.hidden = !showBadge;
    if (showBadge) {
      setLocalizedText(badgeBtn, `有新版本 v${currentStatus.latestVersion}`, doc);
      setLocalizedAttr(badgeBtn, 'title', '查看新版本详情与升级方式');
    }

    if (currentVerEl) {
      const curText = currentStatus?.currentVersion ? `v${currentStatus.currentVersion}` : '—';
      setLocalizedText(currentVerEl, curText, doc);
    }
    if (latestVerEl) {
      if (currentStatus?.latestVersion) {
        setLocalizedText(latestVerEl, `v${currentStatus.latestVersion}`, doc);
      } else {
        setLocalizedText(latestVerEl, '未检测', doc);
      }
    }
    if (releaseLinkEl) {
      const href = safeReleaseUrl(currentStatus?.releaseUrl);
      releaseLinkEl.href = href;
      releaseLinkEl.setAttribute?.('href', href);
    }
    if (installGuideBox) {
      installGuideBox.hidden = Boolean(currentStatus?.canApplyInApp);
    }
    if (commandInputEl) {
      const cmd = currentStatus?.installGuide || DEFAULT_INSTALL_GUIDE;
      commandInputEl.value = cmd;
      commandInputEl.setAttribute?.('value', cmd);
    }
    if (dismissBtn) {
      const canDismiss = Boolean(currentStatus?.updateAvailable && currentStatus?.latestVersion);
      dismissBtn.hidden = !canDismiss;
      dismissBtn.disabled = busy || !canDismiss;
    }
    if (checkBtn) {
      checkBtn.disabled = busy;
    }

    if (getLocale() === 'en') {
      translateDomTree(badgeBtn, 'en');
      translateDomTree(dialog, 'en');
    }
  }

  function openDialog() {
    if (destroyed) return;
    render();
    if (!lastNoticeZh && currentStatus?.lastError) {
      renderNotice(`上次检查失败：${currentStatus.lastError}`);
    }
    dialog.hidden = false;
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.open = true;
      dialog.setAttribute?.('open', '');
    }
  }

  function closeDialog() {
    if (typeof dialog.close === 'function') {
      if (dialog.open) dialog.close();
    } else {
      dialog.open = false;
      dialog.removeAttribute?.('open');
    }
    dialog.hidden = true;
  }

  async function refresh() {
    if (destroyed || shouldSkip()) return null;
    try {
      const res = await fetchImpl('/api/update/status');
      if (!res?.ok) return null;
      const data = await res.json();
      if (destroyed || !data || typeof data !== 'object') return null;
      currentStatus = data;
      render();
      if (typeof onStatusChange === 'function') onStatusChange(currentStatus);
      return currentStatus;
    } catch {
      return null;
    }
  }

  async function checkNow() {
    if (destroyed || busy || shouldSkip()) return null;
    busy = true;
    render();
    renderNotice('正在检查更新…');
    try {
      const res = await fetchImpl('/api/update/check', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      });
      const data = await res.json().catch(() => ({}));
      if (!res?.ok) {
        renderNotice(`检查更新失败：${data?.message || res?.status || '请求失败'}`);
        return null;
      }
      currentStatus = data;
      if (data.throttled) {
        renderNotice('操作过于频繁，请 10 秒后再试');
      } else if (data.lastError) {
        renderNotice(`检查更新失败：${data.lastError}`);
      } else if (data.updateAvailable && data.latestVersion) {
        renderNotice(`发现新版本 v${data.latestVersion}`);
      } else {
        renderNotice('当前已是最新版本');
      }
      if (typeof onStatusChange === 'function') onStatusChange(currentStatus);
      return currentStatus;
    } catch (err) {
      renderNotice(`检查更新失败：${err?.message || '网络异常'}`);
      return null;
    } finally {
      busy = false;
      render();
    }
  }

  async function dismiss() {
    const version = currentStatus?.latestVersion;
    if (destroyed || busy || !version || shouldSkip()) return null;
    busy = true;
    render();
    renderNotice('正在保存设置…');
    try {
      const res = await fetchImpl('/api/update/dismiss', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ version }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res?.ok) {
        renderNotice(data?.message || '忽略此版本失败');
        return null;
      }
      currentStatus = data;
      renderNotice(`已暂不提醒 v${version}`);
      if (typeof onStatusChange === 'function') onStatusChange(currentStatus);
      closeDialog();
      return currentStatus;
    } catch (err) {
      renderNotice(err?.message || '忽略此版本失败');
      return null;
    } finally {
      busy = false;
      render();
    }
  }

  async function copyUpgradeCommand() {
    const cmd = currentStatus?.installGuide || DEFAULT_INSTALL_GUIDE;
    try {
      if (typeof clipboard?.writeText !== 'function') {
        throw new Error('Clipboard API unavailable');
      }
      await clipboard.writeText(cmd);
      renderNotice('已复制升级命令到剪贴板');
      return true;
    } catch {
      commandInputEl?.focus?.();
      commandInputEl?.select?.();
      renderNotice('无法自动访问剪贴板，已选中升级命令，请按 Ctrl+C 手动复制');
      return false;
    }
  }

  const onBadgeClick = () => openDialog();
  const onCloseClick = () => closeDialog();
  const onCheckClick = () => { void checkNow(); };
  const onDismissClick = () => { void dismiss(); };
  const onCopyClick = () => { void copyUpgradeCommand(); };

  badgeBtn.addEventListener?.('click', onBadgeClick);
  closeBtn?.addEventListener?.('click', onCloseClick);
  closeTopBtn?.addEventListener?.('click', onCloseClick);
  checkBtn?.addEventListener?.('click', onCheckClick);
  dismissBtn?.addEventListener?.('click', onDismissClick);
  copyCmdBtn?.addEventListener?.('click', onCopyClick);

  const offLocale = onLocaleChange((nextLocale) => {
    if (destroyed) return;
    translateDomTree(badgeBtn, nextLocale);
    translateDomTree(dialog, nextLocale);
  });

  if (getLocale() === 'en') {
    translateDomTree(badgeBtn, 'en');
    translateDomTree(dialog, 'en');
  }

  const ready = refresh();

  function destroy() {
    destroyed = true;
    offLocale?.();
    badgeBtn.removeEventListener?.('click', onBadgeClick);
    closeBtn?.removeEventListener?.('click', onCloseClick);
    closeTopBtn?.removeEventListener?.('click', onCloseClick);
    checkBtn?.removeEventListener?.('click', onCheckClick);
    dismissBtn?.removeEventListener?.('click', onDismissClick);
    copyCmdBtn?.removeEventListener?.('click', onCopyClick);
  }

  return {
    ready,
    refresh,
    checkNow,
    dismiss,
    copyUpgradeCommand,
    openDialog,
    closeDialog,
    getStatus: () => currentStatus,
    destroy,
  };
}
