import { t } from './i18n.js';

export function bindProjectWizard($, onRegistered) {
  const dialog = $('projectDialog');
  const path = $('projRootInput');
  const submit = $('registerProject');
  const preview = $('projectPreview');
  const message = $('projectMessage');
  const pick = $('pickProjectDirBtn');
  const id = $('projIdInput');
  const name = $('projNameInput');
  const advancedDetails = $('projectLinkFolderDetails');
  const managedForm = $('managedProjectForm');
  const managedName = $('managedProjectName');
  const managedStart = $('managedProjectStart');
  const managedSubmit = $('createManagedBtn');
  const managedMessage = $('managedProjectMessage');
  let request = 0, pendingPreview = null, saving = false;
  let suggestedId = '', suggestedName = '';

  function todayIso() {
    const now = new Date();
    return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  }

  function clearPreview() {
    pendingPreview = null;
    if (preview) preview.hidden = true;
    if ($('projectTemplate')) $('projectTemplate').value = '';
    if (submit) submit.textContent = t('检查并注册');
    if (message) message.textContent = '';
  }
  function lock(busy) {
    for (const field of [path, id, name, submit, pick, managedName, managedStart, managedSubmit]) {
      if (field) field.disabled = busy;
    }
  }
  async function post(url, body) {
    const response = await fetch(url, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    if (response.status === 404) throw new Error(t('当前服务不支持此操作，请重启驾驶舱服务'));
    const result = await response.json();
    if (!response.ok) throw new Error(t(result.message || '请求失败，请重试'));
    return result;
  }
  async function createManagedProject() {
    const current = ++request;
    const projectName = managedName?.value.trim() || '';
    if (!projectName) {
      if (managedMessage) managedMessage.textContent = t('请填写项目名称');
      managedName?.focus?.();
      return;
    }
    lock(true);
    saving = true;
    if ($('closeProject')) $('closeProject').disabled = true;
    if (managedMessage) managedMessage.textContent = t('正在创建本机托管计划…');
    try {
      const startDate = managedStart?.value.trim() || undefined;
      const result = await post('/api/projects/create-managed', {
        name: projectName,
        starter: 'blank',
        ...(startDate ? { startDate } : {}),
      });
      if (request !== current) return;
      dialog?.close?.();
      await onRegistered(result.project, { blank: true });
    } catch (err) {
      if (request === current && managedMessage) {
        managedMessage.textContent = t(err.message || '创建失败，请重试');
      }
    } finally {
      if (request === current) {
        saving = false;
        if ($('closeProject')) $('closeProject').disabled = false;
        lock(false);
      }
    }
  }
  async function checkAndRegister(usePicker) {
    const current = ++request;
    lock(true);
    if (message) message.textContent = '';
    try {
      if (usePicker) {
        const choice = await post('/api/projects/pick-directory', { initialPath: path.value.trim() });
        if (request !== current || !dialog.open || choice.cancelled || !choice.path) return;
        path.value = choice.path;
        clearPreview();
      }
      const repoRoot = path.value.trim();
      if (!pendingPreview) {
        if (message) message.textContent = t('正在检查 plan/plan.md…');
        const info = await post('/api/projects/preflight', { repoRoot });
        if (request !== current || !dialog.open) return;
        if (info.state === 'invalid') throw new Error(info.message);
        if (!id.value.trim() || id.value === suggestedId) id.value = info.id;
        if (!name.value.trim() || name.value === suggestedName) name.value = info.name;
        suggestedId = info.id;
        suggestedName = info.name;
        if (info.state === 'missing') {
          pendingPreview = info.previewId;
          $('projectTemplate').value = info.preview;
          preview.hidden = false;
          submit.textContent = t('确认创建并注册');
          message.textContent = t('未找到计划。确认后将把以下模板写入所选目录的 plan/plan.md。');
          return;
        }
        if (info.state !== 'valid') throw new Error(t('未能确认计划状态，请重新检查'));
      }
      saving = true;
      $('closeProject').disabled = true;
      message.textContent = t('正在注册项目…');
      const result = await post('/api/projects', {
        repoRoot, id: id.value.trim(), name: name.value.trim(), previewId: pendingPreview || undefined,
      });
      dialog.close();
      await onRegistered(result.project);
    } catch (err) {
      if (request === current) {
        clearPreview();
        if (message) message.textContent = t(err.message || '无法连接服务，请重试');
      }
    } finally {
      if (request === current) {
        saving = false;
        if ($('closeProject')) $('closeProject').disabled = false;
        lock(false);
      }
    }
  }
  function openDialog({ linkFolder = false } = {}) {
    request++;
    saving = false;
    suggestedId = suggestedName = '';
    if (id) id.value = '';
    if (name) name.value = '';
    if (path) path.value = '';
    if (managedName) managedName.value = '';
    if (managedStart) managedStart.value = todayIso();
    if (managedMessage) managedMessage.textContent = '';
    clearPreview();
    lock(false);
    if ($('closeProject')) $('closeProject').disabled = false;
    if (advancedDetails) advancedDetails.open = Boolean(linkFolder);
    dialog?.showModal?.();
    if (linkFolder) {
      path?.focus?.();
      void post('/api/projects/pick-directory', { warmup: true }).catch(() => {});
    } else {
      managedName?.focus?.();
    }
  }

  $('addProjectBtn')?.addEventListener('click', () => openDialog({ linkFolder: false }));
  advancedDetails?.addEventListener('toggle', () => {
    if (advancedDetails.open) {
      void post('/api/projects/pick-directory', { warmup: true }).catch(() => {});
    }
  });
  managedForm?.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!managedSubmit?.disabled) return createManagedProject();
  });
  path?.addEventListener('input', clearPreview);
  pick?.addEventListener('click', () => checkAndRegister(true));
  $('projectForm')?.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!submit?.disabled) return checkAndRegister(false);
  });
  $('closeProject')?.addEventListener('click', () => dialog?.close?.());
  dialog?.addEventListener('cancel', (event) => { if (saving) event.preventDefault(); });

  return {
    openManaged: () => openDialog({ linkFolder: false }),
    openLinkFolder: () => openDialog({ linkFolder: true }),
  };
}
