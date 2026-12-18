import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { PACKAGE_VERSION } from './mcp.mjs';
import { resolveManagedRoot } from './workspaces.mjs';

export const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
export const DEFAULT_REGISTRY_URL = 'https://registry.npmjs.org/';
export const DEFAULT_RELEASES_URL = 'https://github.com/guiqingle520/task-orchestration/releases';
export const DEFAULT_INSTALL_GUIDE = 'npm install -g task-cockpit@latest';

const DEFAULT_FETCH_TIMEOUT_MS = 3000;
const DEFAULT_NPM_FALLBACK_TIMEOUT_MS = 6000;
const DEFAULT_MANUAL_COOLDOWN_MS = 10_000;
const MAX_TIMER_MS = 2_147_483_647;
const VALID_POLICIES = new Set(['weekly', 'daily', 'manual']);

export class UpdateServiceError extends Error {
  constructor(status, code, message, options) {
    super(message, options);
    this.status = status;
    this.code = code;
  }
}

export function isValidSemver(value) {
  if (typeof value !== 'string' || !SEMVER_RE.test(value)) return false;
  const dashIndex = value.indexOf('-');
  if (dashIndex === -1) return true;
  const prerelease = value.slice(dashIndex + 1);
  return !prerelease.split('.').some((part) => part.length === 0);
}

function parseSemverParts(version) {
  if (!isValidSemver(version)) {
    throw new TypeError(`Invalid semver: ${String(version)}`);
  }
  const dashIndex = version.indexOf('-');
  const core = dashIndex === -1 ? version : version.slice(0, dashIndex);
  const prerelease = dashIndex === -1 ? [] : version.slice(dashIndex + 1).split('.');
  const [major, minor, patch] = core.split('.').map((n) => Number.parseInt(n, 10));
  return { major, minor, patch, prerelease };
}

export function compareSemver(a, b) {
  const pa = parseSemverParts(a);
  const pb = parseSemverParts(b);
  if (pa.major !== pb.major) return pa.major > pb.major ? 1 : -1;
  if (pa.minor !== pb.minor) return pa.minor > pb.minor ? 1 : -1;
  if (pa.patch !== pb.patch) return pa.patch > pb.patch ? 1 : -1;

  const aHasPre = pa.prerelease.length > 0;
  const bHasPre = pb.prerelease.length > 0;
  if (!aHasPre && !bHasPre) return 0;
  if (aHasPre && !bHasPre) return -1;
  if (!aHasPre && bHasPre) return 1;

  const maxLen = Math.max(pa.prerelease.length, pb.prerelease.length);
  for (let i = 0; i < maxLen; i += 1) {
    const ia = pa.prerelease[i];
    const ib = pb.prerelease[i];
    if (ia === undefined) return -1;
    if (ib === undefined) return 1;
    if (ia === ib) continue;
    const aNum = /^\d+$/.test(ia);
    const bNum = /^\d+$/.test(ib);
    if (aNum && bNum) {
      const na = Number.parseInt(ia, 10);
      const nb = Number.parseInt(ib, 10);
      if (na !== nb) return na > nb ? 1 : -1;
      continue;
    }
    if (aNum && !bNum) return -1;
    if (!aNum && bNum) return 1;
    return ia > ib ? 1 : -1;
  }
  return 0;
}

function canonicalPath(targetPath) {
  const abs = resolve(targetPath);
  try {
    return realpathSync(abs);
  } catch (err) {
    if (err?.code !== 'ENOENT') return abs;
    const parent = dirname(abs);
    if (parent === abs) return abs;
    return join(canonicalPath(parent), basename(abs));
  }
}

export function computeConfigRootFingerprint(managedRoot) {
  const canon = canonicalPath(managedRoot);
  const normalized = process.platform === 'win32' ? canon.toLowerCase() : canon;
  return createHash('sha256').update(normalized).digest('hex').slice(0, 16);
}

export function validateRegistryUrl(rawUrl) {
  const input = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (!input) {
    throw new UpdateServiceError(400, 'INVALID_REGISTRY_URL', '更新源地址为空');
  }
  let parsed;
  try {
    parsed = new URL(input);
  } catch {
    throw new UpdateServiceError(400, 'INVALID_REGISTRY_URL', `无效的更新源地址：${input}`);
  }
  const isHttps = parsed.protocol === 'https:';
  const isLocalHttp = parsed.protocol === 'http:' && (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost');
  if (!isHttps && !isLocalHttp) {
    throw new UpdateServiceError(400, 'INSECURE_REGISTRY_URL', `拒绝非 HTTPS 的更新源地址：${parsed.origin || input}`);
  }
  const href = parsed.href.endsWith('/') ? parsed.href : `${parsed.href}/`;
  return href;
}

export function findNpmCliPath({ env = process.env, execPath = process.execPath } = {}) {
  const candidates = [];
  if (typeof env?.npm_execpath === 'string' && env.npm_execpath.trim()) {
    const fromEnv = env.npm_execpath.trim();
    if (/\.(?:c|m)?js$/i.test(fromEnv)) {
      candidates.push(fromEnv);
    }
  }
  const binDir = dirname(execPath);
  candidates.push(
    join(binDir, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    join(binDir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
  );
  for (const candidate of candidates) {
    try {
      if (existsSync(candidate)) return candidate;
    } catch {
      // 忽略探测异常
    }
  }
  return null;
}

function execNodeScript(execPath, args, timeoutMs) {
  return new Promise((resolvePromise, rejectPromise) => {
    execFile(
      execPath,
      args,
      { timeout: timeoutMs, windowsHide: true, maxBuffer: 256 * 1024 },
      (err, stdout, stderr) => {
        if (err) {
          rejectPromise(new Error(stderr?.trim() || err.message || '执行 npm 命令失败'));
          return;
        }
        resolvePromise(String(stdout || '').trim());
      },
    );
  });
}

async function defaultNpmConfigRegistry({ env = process.env, execPath = process.execPath } = {}) {
  if (typeof env?.npm_config_registry === 'string' && env.npm_config_registry.trim()) {
    return env.npm_config_registry.trim();
  }
  const npmCli = findNpmCliPath({ env, execPath });
  if (!npmCli) return '';
  try {
    const out = await execNodeScript(execPath, [npmCli, 'config', 'get', 'registry'], 2500);
    if (!out || out === 'undefined' || out === 'null') return '';
    return out.split(/\r?\n/)[0].trim();
  } catch {
    return '';
  }
}

async function defaultNpmFallback({ packageName = 'task-cockpit', registryUrl, env = process.env, execPath = process.execPath } = {}) {
  const npmCli = findNpmCliPath({ env, execPath });
  if (!npmCli) {
    throw new Error('未找到本机 npm-cli.js，无法执行代理兜底检查');
  }
  const args = [npmCli, 'view', packageName, 'version'];
  if (registryUrl) args.push('--registry', registryUrl);
  const out = await execNodeScript(execPath, args, DEFAULT_NPM_FALLBACK_TIMEOUT_MS);
  const firstLine = out.split(/\r?\n/).map((line) => line.trim()).find(Boolean) || '';
  if (!isValidSemver(firstLine)) {
    throw new Error(`npm 返回了无效的版本号：${firstLine || '(空)'}`);
  }
  return firstLine;
}

function defaultIntervalHours(policy) {
  if (policy === 'daily') return 24;
  if (policy === 'manual') return 0;
  return 168;
}

function defaultState() {
  return {
    policy: 'weekly',
    checkIntervalHours: 168,
    lastCheckedAt: null,
    latestVersion: null,
    releaseUrl: null,
    lastError: null,
    dismissedVersion: null,
  };
}

function normalizeState(raw) {
  const base = defaultState();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base;
  const merged = { ...raw };
  const policy = VALID_POLICIES.has(raw.policy) ? raw.policy : base.policy;
  const checkIntervalHours = typeof raw.checkIntervalHours === 'number' && Number.isFinite(raw.checkIntervalHours) && raw.checkIntervalHours >= 0
    ? raw.checkIntervalHours
    : defaultIntervalHours(policy);
  const lastCheckedAt = typeof raw.lastCheckedAt === 'string' && Number.isFinite(Date.parse(raw.lastCheckedAt))
    ? raw.lastCheckedAt
    : null;
  const latestVersion = isValidSemver(raw.latestVersion) ? raw.latestVersion : null;
  const releaseUrl = typeof raw.releaseUrl === 'string' && raw.releaseUrl.trim() ? raw.releaseUrl.trim() : null;
  const lastError = typeof raw.lastError === 'string' && raw.lastError.trim() ? raw.lastError.trim() : null;
  const dismissedVersion = isValidSemver(raw.dismissedVersion) ? raw.dismissedVersion : null;

  return {
    ...merged,
    policy,
    checkIntervalHours,
    lastCheckedAt,
    latestVersion,
    releaseUrl,
    lastError,
    dismissedVersion,
  };
}

function readStateFile(statePath) {
  if (!existsSync(statePath)) return defaultState();
  try {
    const parsed = JSON.parse(readFileSync(statePath, 'utf8'));
    return normalizeState(parsed);
  } catch {
    return defaultState();
  }
}

function atomicWriteJson(filePath, data) {
  mkdirSync(dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.${randomUUID()}.tmp`;
  const payload = `${JSON.stringify(data, null, 2)}\n`;
  try {
    writeFileSync(tempPath, payload, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
    for (let attempt = 0; ; attempt += 1) {
      try {
        renameSync(tempPath, filePath);
        return;
      } catch (err) {
        if (process.platform !== 'win32' || !['EPERM', 'EACCES'].includes(err?.code) || attempt >= 4) {
          throw err;
        }
      }
    }
  } finally {
    try {
      unlinkSync(tempPath);
    } catch (err) {
      if (err?.code !== 'ENOENT') {
        // 保留主错误或忽略清理失败
      }
    }
  }
}

function readRuntimeMeta(managedRoot) {
  const currentPath = join(managedRoot, 'runtime', 'current.json');
  if (!existsSync(currentPath)) {
    return { candidateVersion: null, lastRollback: null };
  }
  try {
    const data = JSON.parse(readFileSync(currentPath, 'utf8'));
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      return { candidateVersion: null, lastRollback: null };
    }
    const candidateVersion = typeof data.candidateVersion === 'string' && data.candidateVersion.trim()
      ? data.candidateVersion.trim()
      : null;
    const lastRollback = data.lastRollback === undefined ? null : data.lastRollback;
    return { candidateVersion, lastRollback };
  } catch {
    return { candidateVersion: null, lastRollback: null };
  }
}

function buildReleaseUrl(version) {
  if (!isValidSemver(version)) return DEFAULT_RELEASES_URL;
  return `${DEFAULT_RELEASES_URL}/tag/v${version}`;
}

async function fetchVersionWithTimeout(fetchImpl, targetUrl, timeoutMs) {
  if (typeof fetchImpl !== 'function') {
    throw new Error('当前运行时缺少 fetch 支持');
  }
  const controller = new AbortController();
  let timer = null;
  let timedOut = false;

  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      const err = new Error(`更新检查超时（超过 ${timeoutMs}ms）`);
      err.code = 'TIMEOUT';
      controller.abort(err);
      reject(err);
    }, timeoutMs);
    timer.unref?.();
  });

  try {
    const response = await Promise.race([
      Promise.resolve().then(() => fetchImpl(targetUrl, {
        method: 'GET',
        headers: { accept: 'application/json' },
        signal: controller.signal,
      })),
      timeoutPromise,
    ]);
    if (!response || !response.ok) {
      const status = response?.status ?? 'unknown';
      throw new Error(`更新源返回异常状态码 (${status})`);
    }
    let body;
    try {
      body = await Promise.race([response.json(), timeoutPromise]);
    } catch (err) {
      if (timedOut) throw err;
      throw new Error('更新源返回的 JSON 无法解析');
    }
    const candidate = typeof body?.version === 'string'
      ? body.version.trim()
      : typeof body?.['dist-tags']?.latest === 'string'
        ? body['dist-tags'].latest.trim()
        : '';
    if (!isValidSemver(candidate)) {
      throw new Error(`更新源返回的版本号不符合 Semver 规范：${candidate || '(空)'}`);
    }
    return candidate;
  } catch (err) {
    if (timedOut) {
      throw new Error(`更新检查超时（超过 ${timeoutMs}ms）`);
    }
    throw err instanceof Error ? err : new Error(String(err || '网络请求失败'));
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function createUpdateService({
  currentVersion = PACKAGE_VERSION,
  demoMode = false,
  managed = process.env.TASK_COCKPIT_MANAGED === '1',
  managedRoot = resolveManagedRoot(),
  packageName = 'task-cockpit',
  registryUrl,
  fetchImpl = globalThis.fetch,
  npmFallbackImpl,
  npmConfigRegistryImpl,
  env = process.env,
  now = () => Date.now(),
  fetchTimeoutMs = DEFAULT_FETCH_TIMEOUT_MS,
  cooldownMs = DEFAULT_MANUAL_COOLDOWN_MS,
  startupDelayMs = 0,
} = {}) {
  const rootDir = resolve(managedRoot);
  const statePath = join(rootDir, 'update-state.json');
  const instanceId = randomUUID();
  const configRootFingerprint = computeConfigRootFingerprint(rootDir);

  let state = readStateFile(statePath);
  let lastManualCheckMs = null;
  let inFlightCheck = null;
  let inFlightManual = false;
  let startupTimer = null;
  let periodicTimer = null;
  let stopped = false;

  const saveStateSafe = () => {
    if (stopped) return;
    try {
      atomicWriteJson(statePath, state);
    } catch {
      // 状态落盘失败不阻断服务主流程
    }
  };

  async function resolveRegistry() {
    if (typeof registryUrl === 'string' && registryUrl.trim()) {
      return validateRegistryUrl(registryUrl);
    }
    if (typeof env?.TASK_COCKPIT_REGISTRY === 'string' && env.TASK_COCKPIT_REGISTRY.trim()) {
      return validateRegistryUrl(env.TASK_COCKPIT_REGISTRY);
    }
    const npmReg = typeof npmConfigRegistryImpl === 'function'
      ? await Promise.resolve().then(() => npmConfigRegistryImpl()).catch(() => '')
      : await defaultNpmConfigRegistry({ env });
    if (typeof npmReg === 'string' && npmReg.trim()) {
      return validateRegistryUrl(npmReg);
    }
    return validateRegistryUrl(DEFAULT_REGISTRY_URL);
  }

  function getStatus() {
    const runtime = readRuntimeMeta(rootDir);
    const latestVersion = isValidSemver(state.latestVersion) ? state.latestVersion : null;
    const updateAvailable = Boolean(
      latestVersion
      && isValidSemver(currentVersion)
      && compareSemver(latestVersion, currentVersion) > 0,
    );
    return {
      ok: true,
      currentVersion,
      latestVersion,
      updateAvailable,
      managed: Boolean(managed),
      instanceId,
      configRootFingerprint,
      policy: state.policy,
      checkIntervalHours: state.checkIntervalHours,
      lastCheckedAt: state.lastCheckedAt,
      releaseUrl: state.releaseUrl || (latestVersion ? buildReleaseUrl(latestVersion) : DEFAULT_RELEASES_URL),
      upgrading: false,
      lastError: state.lastError,
      lastRollback: runtime.lastRollback,
      candidateVersion: runtime.candidateVersion,
      dismissedVersion: state.dismissedVersion,
      canApplyInApp: false,
      installGuide: DEFAULT_INSTALL_GUIDE,
    };
  }

  async function executeCheck({ manual = false } = {}) {
    if (stopped) return getStatus();
    let validatedRegistry;
    try {
      validatedRegistry = await resolveRegistry();
    } catch (err) {
      state = {
        ...state,
        lastError: err?.message || '更新源地址无效',
      };
      saveStateSafe();
      return getStatus();
    }

    const targetUrl = new URL(`${encodeURIComponent(packageName)}/latest`, validatedRegistry).href;
    let resolvedVersion = null;
    let primaryError = null;

    try {
      resolvedVersion = await fetchVersionWithTimeout(fetchImpl, targetUrl, fetchTimeoutMs);
    } catch (err) {
      primaryError = err?.message || '网络请求失败';
    }

    if (!resolvedVersion && manual) {
      const fallbackFn = typeof npmFallbackImpl === 'function'
        ? npmFallbackImpl
        : defaultNpmFallback;
      try {
        const fallbackVersion = await Promise.resolve(fallbackFn({
          packageName,
          registryUrl: validatedRegistry,
          env,
        }));
        const trimmed = typeof fallbackVersion === 'string' ? fallbackVersion.trim() : '';
        if (!isValidSemver(trimmed)) {
          throw new Error(`npm 兜底返回了无效版本号：${trimmed || '(空)'}`);
        }
        resolvedVersion = trimmed;
      } catch (fallbackErr) {
        const fallbackMsg = fallbackErr?.message || 'npm 代理兜底失败';
        primaryError = primaryError ? `${primaryError}；代理兜底失败：${fallbackMsg}` : fallbackMsg;
      }
    }

    if (stopped) return getStatus();

    if (resolvedVersion) {
      state = {
        ...state,
        latestVersion: resolvedVersion,
        releaseUrl: buildReleaseUrl(resolvedVersion),
        lastCheckedAt: new Date(now()).toISOString(),
        lastError: null,
      };
    } else {
      state = {
        ...state,
        lastError: primaryError || '检查更新失败',
      };
    }
    saveStateSafe();
    return getStatus();
  }

  async function runCheck({ manual = false } = {}) {
    if (inFlightCheck) {
      if (!manual || inFlightManual) return inFlightCheck;
      await inFlightCheck;
      if (!state.lastError) return getStatus();
    }
    inFlightManual = manual;
    const promise = executeCheck({ manual }).finally(() => {
      if (inFlightCheck === promise) {
        inFlightCheck = null;
        inFlightManual = false;
      }
    });
    inFlightCheck = promise;
    return promise;
  }

  function isCheckDue() {
    if (demoMode || state.policy === 'manual') return false;
    const hours = state.checkIntervalHours > 0 ? state.checkIntervalHours : defaultIntervalHours(state.policy);
    if (!hours) return false;
    if (!state.lastCheckedAt) return true;
    const lastMs = Date.parse(state.lastCheckedAt);
    if (!Number.isFinite(lastMs)) return true;
    return (now() - lastMs) >= hours * 3600 * 1000;
  }

  function startBackgroundCheck() {
    if (stopped || demoMode || state.policy === 'manual') return false;
    const hours = state.checkIntervalHours > 0 ? state.checkIntervalHours : defaultIntervalHours(state.policy);
    if (!hours) return false;
    const intervalMs = Math.min(hours * 3600 * 1000, MAX_TIMER_MS);

    let scheduledNow = false;
    if (isCheckDue() && !startupTimer) {
      scheduledNow = true;
      const delayMs = Number.isFinite(startupDelayMs) && startupDelayMs > 0 ? Math.min(startupDelayMs, MAX_TIMER_MS) : 0;
      startupTimer = setTimeout(() => {
        startupTimer = null;
        if (!stopped && isCheckDue()) {
          void runCheck({ manual: false });
        }
      }, delayMs);
      startupTimer.unref?.();
    }

    if (!periodicTimer) {
      periodicTimer = setInterval(() => {
        if (!stopped && isCheckDue()) {
          void runCheck({ manual: false });
        }
      }, intervalMs);
      periodicTimer.unref?.();
    }

    return scheduledNow;
  }

  async function checkNow() {
    const currentMs = now();
    if (lastManualCheckMs !== null && (currentMs - lastManualCheckMs) < cooldownMs) {
      return { ...getStatus(), throttled: true };
    }
    lastManualCheckMs = currentMs;
    const status = await runCheck({ manual: true });
    return { ...status, throttled: false };
  }

  function dismissVersion(version) {
    if (!isValidSemver(version)) {
      throw new UpdateServiceError(400, 'INVALID_VERSION', '版本号格式无效，须符合 Semver 规范');
    }
    state = {
      ...state,
      dismissedVersion: version,
    };
    saveStateSafe();
    return getStatus();
  }

  function stop() {
    stopped = true;
    if (startupTimer) {
      clearTimeout(startupTimer);
      startupTimer = null;
    }
    if (periodicTimer) {
      clearInterval(periodicTimer);
      periodicTimer = null;
    }
  }

  return {
    getStatus,
    startBackgroundCheck,
    checkNow,
    dismissVersion,
    stop,
  };
}
