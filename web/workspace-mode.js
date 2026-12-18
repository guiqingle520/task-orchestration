export const WORKSPACE_MODE_STORAGE_PREFIX = 'task-orchestration.workspaceMode.';

export function normalizeWorkspaceMode(value) {
  if (value === 'business' || value === 'dev') return value;
  return null;
}

export function workspaceModeStorageKey(projectId) {
  return `${WORKSPACE_MODE_STORAGE_PREFIX}${projectId || 'default'}`;
}

export function readSavedWorkspaceMode(projectId, storage = globalThis.localStorage) {
  if (!projectId || !storage || typeof storage.getItem !== 'function') return null;
  try {
    return normalizeWorkspaceMode(storage.getItem(workspaceModeStorageKey(projectId)));
  } catch {
    return null;
  }
}

export function saveWorkspaceMode(projectId, mode, storage = globalThis.localStorage) {
  const normalized = normalizeWorkspaceMode(mode);
  if (!projectId || !normalized || !storage || typeof storage.setItem !== 'function') return normalized;
  try {
    storage.setItem(workspaceModeStorageKey(projectId), normalized);
  } catch {
    // 忽略受限环境存储异常
  }
  return normalized;
}

export function detectWorkspaceMode({
  hasGit = false,
  activeClaimCount = 0,
  pendingDecisionCount = 0,
  savedMode = null,
} = {}) {
  const saved = normalizeWorkspaceMode(savedMode);
  if (saved) return saved;
  if (hasGit !== true && !(activeClaimCount > 0) && !(pendingDecisionCount > 0)) {
    return 'business';
  }
  return 'dev';
}

export function canForceOverrideClaims(workspaceMode, requested = false) {
  return normalizeWorkspaceMode(workspaceMode) !== 'business' && Boolean(requested);
}

export function shouldShowDecisionHud({
  hasPlan = false,
  isTimeMachine = false,
  workspaceViewActive = false,
  workspaceMode = 'dev',
  pendingCount = 0,
} = {}) {
  if (!hasPlan || isTimeMachine || workspaceViewActive) return false;
  if (pendingCount > 0) return true;
  return normalizeWorkspaceMode(workspaceMode) !== 'business';
}
