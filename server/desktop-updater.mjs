import { execFile, execFileSync, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmdirSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PACKAGE_VERSION } from './mcp.mjs';
import { resolveManagedRoot } from './workspaces.mjs';

export const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
export const DEFAULT_REGISTRY_URL = 'https://registry.npmjs.org/';
export const DEFAULT_RELEASES_URL = 'https://github.com/guiqingle520/task-orchestration/releases';
export const DEFAULT_INSTALL_GUIDE = 'npm install -g task-cockpit@latest';
export const DEFAULT_DESKTOP_PORT = 5199;
export const SUPERVISOR_SCHEMA_VERSION = 1;
export const CURRENT_SCHEMA_VERSION = 2;
export const UPGRADE_EXIT_CODE = 75;
export const DEFAULT_NPM_INSTALL_TIMEOUT_MS = 90_000;
export const DEFAULT_UPGRADE_STALE_LOCK_MS = 120_000;
export const DEFAULT_SUPERVISOR_PROBE_MS = 30_000;
export const DEFAULT_SUPERVISOR_STABLE_MS = 20_000;
export const DEFAULT_GC_KEEP_EXTRA_SLOTS = 2;

const PACKAGE_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const DEFAULT_FETCH_TIMEOUT_MS = 3000;
const DEFAULT_NPM_FALLBACK_TIMEOUT_MS = 6000;
const DEFAULT_SELF_CHECK_TIMEOUT_MS = 10_000;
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

export function getRuntimePaths(managedRoot = resolveManagedRoot()) {
  const rootDir = resolve(managedRoot);
  const runtimeDir = join(rootDir, 'runtime');
  return {
    managedRoot: rootDir,
    projectsDir: join(rootDir, 'projects'),
    runtimeDir,
    versionsDir: join(runtimeDir, 'versions'),
    currentPath: join(runtimeDir, 'current.json'),
    instancePath: join(runtimeDir, 'instance.json'),
    supervisorPath: join(runtimeDir, 'supervisor.mjs'),
    upgradeLockDir: join(runtimeDir, 'upgrade.lock'),
    launchCmdPath: join(runtimeDir, 'launch.cmd'),
    launchShPath: join(runtimeDir, 'launch.sh'),
    statePath: join(rootDir, 'update-state.json'),
  };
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

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

function execNodeScript(execPath, args, timeoutMs, { cwd } = {}) {
  return new Promise((resolvePromise, rejectPromise) => {
    execFile(
      execPath,
      args,
      { timeout: timeoutMs, windowsHide: true, maxBuffer: 512 * 1024, ...(cwd ? { cwd } : {}) },
      (err, stdout, stderr) => {
        if (err) {
          rejectPromise(new Error(stderr?.trim() || err.message || '执行命令失败'));
          return;
        }
        resolvePromise(String(stdout || '').trim());
      },
    );
  });
}

function killProcessTree(pid, { platform = process.platform } = {}) {
  return new Promise((resolvePromise) => {
    if (!Number.isInteger(pid) || pid <= 0) {
      resolvePromise();
      return;
    }
    if (platform === 'win32') {
      try {
        execFile('taskkill', ['/T', '/F', '/PID', String(pid)], { windowsHide: true, timeout: 5000 }, () => {
          resolvePromise();
        });
      } catch {
        resolvePromise();
      }
      return;
    }
    try {
      process.kill(-pid, 'SIGKILL');
    } catch {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        // 进程已退出
      }
    }
    resolvePromise();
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

function atomicWriteText(filePath, content, { mode = 0o600 } = {}) {
  mkdirSync(dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.${randomUUID()}.tmp`;
  try {
    writeFileSync(tempPath, content, { encoding: 'utf8', flag: 'wx', mode });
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

function atomicWriteJson(filePath, data, { mode = 0o600 } = {}) {
  atomicWriteText(filePath, `${JSON.stringify(data, null, 2)}\n`, { mode });
}

function normalizePort(rawPort, fallback = DEFAULT_DESKTOP_PORT) {
  if (rawPort === undefined || rawPort === null || rawPort === '') return fallback;
  const num = Number(rawPort);
  if (!Number.isInteger(num) || num < 1 || num > 65535) {
    throw new UpdateServiceError(400, 'INVALID_PORT', `端口号无效：${String(rawPort)}（需为 1-65535 的整数）`);
  }
  return num;
}

function normalizePolicy(rawPolicy, fallback = 'weekly') {
  if (rawPolicy === undefined || rawPolicy === null || rawPolicy === '') return fallback;
  const val = String(rawPolicy).trim().toLowerCase();
  if (!VALID_POLICIES.has(val)) {
    throw new UpdateServiceError(400, 'INVALID_POLICY', `更新策略无效：${val}（仅支持 weekly | daily | manual）`);
  }
  return val;
}

function defaultCurrentMeta({
  currentVersion = PACKAGE_VERSION,
  currentEntry = join(PACKAGE_ROOT, 'bin', 'task-cockpit.mjs'),
  desktopPort = DEFAULT_DESKTOP_PORT,
} = {}) {
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    supervisorSchemaVersion: SUPERVISOR_SCHEMA_VERSION,
    desktopPort,
    currentVersion,
    currentEntry,
    previousVersion: null,
    previousEntry: null,
    candidateVersion: null,
    candidateEntry: null,
    candidateAttempts: 0,
    verifiedAt: null,
    lastRollback: null,
  };
}

export function readCurrentMeta(managedRoot = resolveManagedRoot()) {
  const { currentPath } = getRuntimePaths(managedRoot);
  if (!existsSync(currentPath)) return null;
  try {
    const parsed = JSON.parse(readFileSync(currentPath, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function readRuntimeMeta(managedRoot) {
  const data = readCurrentMeta(managedRoot);
  if (!data) {
    return { candidateVersion: null, lastRollback: null };
  }
  const candidateVersion = typeof data.candidateVersion === 'string' && data.candidateVersion.trim()
    ? data.candidateVersion.trim()
    : null;
  const lastRollback = data.lastRollback === undefined ? null : data.lastRollback;
  return { candidateVersion, lastRollback };
}

export function readInstanceMeta(managedRoot = resolveManagedRoot()) {
  const { instancePath } = getRuntimePaths(managedRoot);
  if (!existsSync(instancePath)) return null;
  try {
    const parsed = JSON.parse(readFileSync(instancePath, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed;
  } catch {
    return null;
  }
}

// 复用 plan-lock.mjs 的 deadOwner / recoverDeadLock 跨进程互斥目录锁策略
function deadUpgradeLockOwner(directory, staleLockMs) {
  try {
    const ownerFile = join(directory, 'owner.json');
    const owner = JSON.parse(readFileSync(ownerFile, 'utf8'));
    if (!Number.isInteger(owner.pid) || owner.pid <= 0 || !/^[a-f0-9-]{36}$/.test(owner.holderId)) return null;
    const age = Date.now() - Math.max(Date.parse(owner.acquiredAt), statSync(ownerFile).mtimeMs);
    if (!(age >= staleLockMs)) return null;
    try {
      process.kill(owner.pid, 0);
    } catch (error) {
      if (error.code === 'ESRCH') return owner;
    }
  } catch {
    // 不可读或不完整的 owner.json 无法证明持有进程已死亡
  }
  return null;
}

function recoverDeadUpgradeLock(directory, staleLockMs) {
  const owner = deadUpgradeLockOwner(directory, staleLockMs);
  if (!owner) return false;
  const marker = `${directory}.${owner.holderId}.recovery.lock`;
  const abandoned = `${directory}.${randomUUID()}.lock`;
  try {
    mkdirSync(marker);
  } catch (error) {
    if (['EEXIST', 'ENOENT', 'EPERM', 'EACCES'].includes(error.code)) return false;
    throw error;
  }
  let moved = false;
  try {
    if (deadUpgradeLockOwner(directory, staleLockMs)?.holderId !== owner.holderId) return false;
    renameSync(directory, abandoned);
    moved = true;
    return true;
  } catch (error) {
    if (!['ENOENT', 'EPERM', 'EACCES'].includes(error.code)) throw error;
    return false;
  } finally {
    try { rmdirSync(marker); } catch { /* ignore */ }
    if (moved) {
      try { unlinkSync(join(abandoned, 'owner.json')); } catch { /* ignore */ }
      try { rmdirSync(abandoned); } catch { /* ignore */ }
    }
  }
}

export function acquireUpgradeLock(managedRoot, { staleLockMs = DEFAULT_UPGRADE_STALE_LOCK_MS } = {}) {
  const { runtimeDir, upgradeLockDir } = getRuntimePaths(managedRoot);
  mkdirSync(runtimeDir, { recursive: true });
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      mkdirSync(upgradeLockDir, { mode: 0o700 });
      const ownerPath = join(upgradeLockDir, 'owner.json');
      const owner = { holderId: randomUUID(), pid: process.pid, acquiredAt: new Date().toISOString() };
      writeFileSync(ownerPath, JSON.stringify(owner), { flag: 'wx', mode: 0o600 });
      return { directory: upgradeLockDir, ownerPath, owner };
    } catch (error) {
      if (!['EEXIST', 'EPERM', 'EACCES'].includes(error?.code)) throw error;
      if (attempt === 0 && recoverDeadUpgradeLock(upgradeLockDir, staleLockMs)) {
        continue;
      }
      throw new UpdateServiceError(409, 'UPGRADE_IN_PROGRESS', '已有升级任务正在进行中，请稍候');
    }
  }
  throw new UpdateServiceError(409, 'UPGRADE_IN_PROGRESS', '已有升级任务正在进行中，请稍候');
}

export function releaseUpgradeLock(lock) {
  if (!lock?.directory) return;
  try {
    unlinkSync(lock.ownerPath);
  } catch (err) {
    if (err?.code !== 'ENOENT') {
      // 忽略清理异常
    }
  }
  try {
    rmdirSync(lock.directory);
  } catch (err) {
    if (err?.code !== 'ENOENT') {
      // 忽略清理异常
    }
  }
}

export function cleanStaleUpgradeLock(managedRoot = resolveManagedRoot()) {
  const { upgradeLockDir } = getRuntimePaths(managedRoot);
  if (!existsSync(upgradeLockDir)) {
    return { existed: false, cleaned: false, activePid: null };
  }
  const ownerFile = join(upgradeLockDir, 'owner.json');
  let owner = null;
  try {
    owner = JSON.parse(readFileSync(ownerFile, 'utf8'));
  } catch {
    owner = null;
  }
  if (owner && Number.isInteger(owner.pid) && owner.pid > 0 && isPidAlive(owner.pid)) {
    return { existed: true, cleaned: false, activePid: owner.pid };
  }
  try {
    rmSync(upgradeLockDir, { recursive: true, force: true });
    return { existed: true, cleaned: true, activePid: null };
  } catch {
    return { existed: true, cleaned: false, activePid: null };
  }
}

function slotNameForEntry(versionsDir, entryPath) {
  if (typeof entryPath !== 'string' || !entryPath.trim()) return null;
  const base = canonicalPath(versionsDir);
  const target = canonicalPath(entryPath);
  const cmpBase = process.platform === 'win32' ? base.toLowerCase() : base;
  const cmpTarget = process.platform === 'win32' ? target.toLowerCase() : target;
  const rel = relative(cmpBase, cmpTarget);
  if (!rel || rel === '..' || rel.startsWith(`..${sep}`)) return null;
  const first = rel.split(/[\\/]/)[0];
  return first || null;
}

export function gcVersionSlots(managedRoot, currentMeta, { keepExtra = DEFAULT_GC_KEEP_EXTRA_SLOTS } = {}) {
  const { versionsDir } = getRuntimePaths(managedRoot);
  if (!existsSync(versionsDir)) return { removed: [], skipped: [], kept: [] };
  const protectedSlots = new Set();
  for (const entry of [currentMeta?.currentEntry, currentMeta?.previousEntry, currentMeta?.candidateEntry]) {
    const slot = slotNameForEntry(versionsDir, entry);
    if (slot) protectedSlots.add(process.platform === 'win32' ? slot.toLowerCase() : slot);
  }
  let dirs = [];
  try {
    dirs = readdirSync(versionsDir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => {
        const fullPath = join(versionsDir, d.name);
        let mtimeMs = 0;
        try { mtimeMs = statSync(fullPath).mtimeMs; } catch { /* ignore */ }
        return { name: d.name, key: process.platform === 'win32' ? d.name.toLowerCase() : d.name, fullPath, mtimeMs };
      });
  } catch {
    return { removed: [], skipped: [], kept: [] };
  }

  const kept = [];
  const candidates = [];
  for (const item of dirs) {
    if (protectedSlots.has(item.key)) kept.push(item.name);
    else candidates.push(item);
  }
  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
  const safeKeepExtra = Number.isInteger(keepExtra) && keepExtra >= 0 ? keepExtra : DEFAULT_GC_KEEP_EXTRA_SLOTS;
  const toKeep = candidates.slice(0, safeKeepExtra);
  const toRemove = candidates.slice(safeKeepExtra);
  for (const item of toKeep) kept.push(item.name);

  const removed = [];
  const skipped = [];
  for (const item of toRemove) {
    try {
      rmSync(item.fullPath, { recursive: true, force: true });
      removed.push(item.name);
    } catch {
      // Windows 杀软/索引器句柄占用时静默跳过，待下次 GC 清理
      skipped.push(item.name);
    }
  }
  return { removed, skipped, kept };
}

export function buildSupervisorScript() {
  return `#!/usr/bin/env node
// task-cockpit 桌面托管监督器（自动生成，请勿手工修改；损坏可运行 npx task-cockpit desktop --repair）
// SUPERVISOR_SCHEMA_VERSION=${SUPERVISOR_SCHEMA_VERSION}
import { execFile, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { createServer as createNetServer } from 'node:net';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const SUPERVISOR_SCHEMA_VERSION = ${SUPERVISOR_SCHEMA_VERSION};
const UPGRADE_EXIT_CODE = ${UPGRADE_EXIT_CODE};
const DEFAULT_PORT = ${DEFAULT_DESKTOP_PORT};
const DEFAULT_PROBE_MS = ${DEFAULT_SUPERVISOR_PROBE_MS};
const DEFAULT_STABLE_MS = ${DEFAULT_SUPERVISOR_STABLE_MS};
const DEFAULT_GC_KEEP_EXTRA = ${DEFAULT_GC_KEEP_EXTRA_SLOTS};

const scriptDir = dirname(fileURLToPath(import.meta.url));
const managedRoot = resolve(process.env.TASK_COCKPIT_HOME || join(scriptDir, '..'));
const runtimeDir = join(managedRoot, 'runtime');
const versionsDir = join(runtimeDir, 'versions');
const projectsDir = join(managedRoot, 'projects');
const currentPath = join(runtimeDir, 'current.json');
const instancePath = join(runtimeDir, 'instance.json');
const supervisorPath = join(runtimeDir, 'supervisor.mjs');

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

function computeFingerprint(rootDir) {
  const canon = canonicalPath(rootDir);
  const normalized = process.platform === 'win32' ? canon.toLowerCase() : canon;
  return createHash('sha256').update(normalized).digest('hex').slice(0, 16);
}

function readJsonSafe(filePath) {
  if (!existsSync(filePath)) return null;
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function atomicWriteText(filePath, text) {
  mkdirSync(dirname(filePath), { recursive: true });
  const tmp = filePath + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(tmp, text, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
    for (let attempt = 0; ; attempt += 1) {
      try {
        renameSync(tmp, filePath);
        return;
      } catch (err) {
        if (process.platform !== 'win32' || !['EPERM', 'EACCES'].includes(err?.code) || attempt >= 4) {
          throw err;
        }
      }
    }
  } finally {
    try { unlinkSync(tmp); } catch { /* ignore */ }
  }
}

function atomicWriteJson(filePath, data) {
  atomicWriteText(filePath, JSON.stringify(data, null, 2) + '\\n');
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

function killProcessTree(pid) {
  return new Promise((resolvePromise) => {
    if (!Number.isInteger(pid) || pid <= 0) {
      resolvePromise();
      return;
    }
    if (process.platform === 'win32') {
      try {
        execFile('taskkill', ['/T', '/F', '/PID', String(pid)], { windowsHide: true, timeout: 5000 }, () => resolvePromise());
      } catch {
        resolvePromise();
      }
      return;
    }
    try { process.kill(-pid, 'SIGKILL'); } catch {
      try { process.kill(pid, 'SIGKILL'); } catch { /* ignore */ }
    }
    resolvePromise();
  });
}

function isPortOccupied(port) {
  return new Promise((resolvePromise) => {
    const srv = createNetServer();
    srv.once('error', (err) => {
      resolvePromise(err?.code === 'EADDRINUSE' || err?.code === 'EACCES');
    });
    srv.listen(port, '127.0.0.1', () => {
      srv.close(() => resolvePromise(false));
    });
  });
}

async function fetchJson(url, timeoutMs = 2500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  timer.unref?.();
  try {
    const res = await fetch(url, { method: 'GET', signal: controller.signal });
    const body = await res.json().catch(() => null);
    return { status: res.status, ok: res.ok, body };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function openBrowser(url) {
  if (process.env.TASK_COCKPIT_NO_OPEN === '1' || process.env.CI === 'true' || process.env.NODE_ENV === 'test') {
    return;
  }
  try {
    if (process.platform === 'darwin') {
      spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
    } else if (process.platform === 'win32') {
      spawn('cmd', ['/c', 'start', '', url], { detached: true, windowsHide: true, stdio: 'ignore' }).unref();
    } else {
      spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
    }
  } catch { /* 无图形界面时静默忽略 */ }
}

function resolveLaunchScript(entryPath) {
  const absEntry = resolve(entryPath);
  const parentName = basename(dirname(absEntry)).toLowerCase();
  if (parentName === 'bin') {
    const candidateServer = join(dirname(absEntry), '..', 'server', 'server.mjs');
    if (existsSync(candidateServer)) return candidateServer;
  }
  return absEntry;
}

function slotNameForEntry(entryPath) {
  if (typeof entryPath !== 'string' || !entryPath.trim()) return null;
  const base = canonicalPath(versionsDir);
  const target = canonicalPath(entryPath);
  const cmpBase = process.platform === 'win32' ? base.toLowerCase() : base;
  const cmpTarget = process.platform === 'win32' ? target.toLowerCase() : target;
  const rel = relative(cmpBase, cmpTarget);
  if (!rel || rel === '..' || rel.startsWith('..' + sep)) return null;
  return rel.split(/[\\\\/]/)[0] || null;
}

function gcOldSlots(currentMeta) {
  if (!existsSync(versionsDir)) return;
  const keepExtraRaw = Number(process.env.TASK_COCKPIT_GC_KEEP_EXTRA);
  const keepExtra = Number.isInteger(keepExtraRaw) && keepExtraRaw >= 0 ? keepExtraRaw : DEFAULT_GC_KEEP_EXTRA;
  const protectedSlots = new Set();
  for (const entry of [currentMeta?.currentEntry, currentMeta?.previousEntry, currentMeta?.candidateEntry]) {
    const slot = slotNameForEntry(entry);
    if (slot) protectedSlots.add(process.platform === 'win32' ? slot.toLowerCase() : slot);
  }
  let dirs = [];
  try {
    dirs = readdirSync(versionsDir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => {
        const fullPath = join(versionsDir, d.name);
        let mtimeMs = 0;
        try { mtimeMs = statSync(fullPath).mtimeMs; } catch { /* ignore */ }
        return { name: d.name, key: process.platform === 'win32' ? d.name.toLowerCase() : d.name, fullPath, mtimeMs };
      });
  } catch {
    return;
  }
  const removable = dirs.filter((d) => !protectedSlots.has(d.key)).sort((a, b) => b.mtimeMs - a.mtimeMs).slice(keepExtra);
  for (const item of removable) {
    try {
      rmSync(item.fullPath, { recursive: true, force: true });
    } catch {
      // Windows 句柄占用时静默跳过，待下次清理
    }
  }
}

async function maybeUpgradeSupervisor(entryPath, currentMeta) {
  try {
    const updaterFile = join(dirname(resolve(entryPath)), '..', 'server', 'desktop-updater.mjs');
    if (!existsSync(updaterFile)) return currentMeta;
    const mod = await import(pathToFileURL(updaterFile).href + '?v=' + Date.now());
    if (
      typeof mod.SUPERVISOR_SCHEMA_VERSION === 'number'
      && mod.SUPERVISOR_SCHEMA_VERSION > SUPERVISOR_SCHEMA_VERSION
      && typeof mod.buildSupervisorScript === 'function'
    ) {
      atomicWriteText(supervisorPath, mod.buildSupervisorScript());
      return { ...currentMeta, supervisorSchemaVersion: mod.SUPERVISOR_SCHEMA_VERSION };
    }
  } catch {
    // 忽略测试桩或无新版监督器模板时的异常
  }
  return currentMeta;
}

function parseArg(args, flag) {
  const prefix = flag + '=';
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === flag && args[i + 1] && !args[i + 1].startsWith('-')) return args[i + 1];
    if (args[i].startsWith(prefix)) return args[i].slice(prefix.length) || null;
  }
  return null;
}

async function main() {
  const args = process.argv.slice(2);
  const consoleMode = args.includes('--console');
  const noOpen = args.includes('--no-open') || process.env.TASK_COCKPIT_NO_OPEN === '1';

  const initialMeta = readJsonSafe(currentPath);
  if (!initialMeta || typeof initialMeta.currentEntry !== 'string' || !initialMeta.currentEntry) {
    console.error('task-cockpit supervisor: 缺少有效的 runtime/current.json，请运行 npx task-cockpit desktop --repair');
    process.exit(1);
  }

  const portArg = parseArg(args, '--port');
  const port = Number(portArg || process.env.TASK_COCKPIT_DESKTOP_PORT || initialMeta.desktopPort || DEFAULT_PORT);
  const probeTimeoutMs = Math.max(300, Number(process.env.TASK_COCKPIT_SUPERVISOR_PROBE_MS || DEFAULT_PROBE_MS));
  const stableWaitMs = Math.max(100, Number(process.env.TASK_COCKPIT_SUPERVISOR_STABLE_MS || DEFAULT_STABLE_MS));
  const expectedFingerprint = computeFingerprint(managedRoot);
  const baseUrl = 'http://127.0.0.1:' + port;

  // M19：固定端口单实例锁与指纹防误连校验
  const occupied = await isPortOccupied(port);
  const existingInstance = readJsonSafe(instancePath);
  const existingPidAlive = Boolean(existingInstance && isPidAlive(existingInstance.pid));
  if (occupied || (existingPidAlive && Number(existingInstance?.port) === port)) {
    const probed = await fetchJson(baseUrl + '/api/update/status', 2500);
    const status = probed?.ok ? probed.body : null;
    const sameInstance = Boolean(
      status
      && status.managed === true
      && status.configRootFingerprint === expectedFingerprint
      && existingInstance
      && typeof existingInstance.instanceId === 'string'
      && existingInstance.instanceId.length > 0
      && status.instanceId === existingInstance.instanceId,
    );
    if (sameInstance) {
      if (!noOpen) openBrowser(baseUrl);
      console.log('REUSED_EXISTING_INSTANCE ' + baseUrl);
      process.exit(0);
    }
    if (occupied) {
      console.error('PORT_OCCUPIED_BY_OTHER_INSTANCE: 端口 ' + port + ' 已被其他进程占用且指纹校验不匹配，拒绝误复用。');
      process.exit(1);
    }
    try { unlinkSync(instancePath); } catch { /* ignore */ }
  }

  let shuttingDown = false;
  let activeChild = null;
  let firstBoot = true;

  const handleShutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    if (activeChild?.pid) {
      await killProcessTree(activeChild.pid);
    }
    const inst = readJsonSafe(instancePath);
    if (inst && (inst.supervisorPid === process.pid || inst.pid === activeChild?.pid)) {
      try { unlinkSync(instancePath); } catch { /* ignore */ }
    }
    process.exit(0);
  };
  process.on('SIGINT', () => { void handleShutdown(); });
  process.on('SIGTERM', () => { void handleShutdown(); });

  while (!shuttingDown) {
    const current = readJsonSafe(currentPath);
    if (!current || typeof current.currentEntry !== 'string' || !current.currentEntry) {
      console.error('task-cockpit supervisor: current.json 损坏或缺少 currentEntry');
      process.exit(1);
    }

    const tryCandidate = Boolean(
      typeof current.candidateVersion === 'string'
      && current.candidateVersion.trim()
      && typeof current.candidateEntry === 'string'
      && current.candidateEntry.trim()
      && Number(current.candidateAttempts || 0) < 1,
    );

    let launchVersion = current.currentVersion;
    let launchEntry = current.currentEntry;
    if (tryCandidate) {
      launchVersion = current.candidateVersion.trim();
      launchEntry = current.candidateEntry.trim();
      // 先落盘 candidateAttempts=1，防止启动期间崩溃无限重试
      atomicWriteJson(currentPath, { ...current, candidateAttempts: 1 });
    }

    mkdirSync(projectsDir, { recursive: true });
    const scriptToRun = resolveLaunchScript(launchEntry);
    const child = spawn(process.execPath, [scriptToRun], {
      cwd: managedRoot,
      detached: true,
      windowsHide: true,
      stdio: consoleMode ? 'inherit' : 'ignore',
      env: {
        ...process.env,
        TASK_COCKPIT_HOME: managedRoot,
        TASK_COCKPIT_PROJECT_ROOT: projectsDir,
        PORT: String(port),
        TASK_COCKPIT_MANAGED: '1',
      },
    });
    activeChild = child;

    let exited = false;
    let exitCode = null;
    let exitSignal = null;
    let resolveExit;
    const exitPromise = new Promise((res) => { resolveExit = res; });
    child.once('exit', (code, signal) => {
      exited = true;
      exitCode = code;
      exitSignal = signal;
      resolveExit({ code, signal });
    });
    child.once('error', () => {
      if (!exited) {
        exited = true;
        exitCode = 1;
        resolveExit({ code: 1, signal: null });
      }
    });

    // 探活窗口（默认 30s）：校验 /api/meta 版本匹配 且 /api/plan?project=default 返回 HTTP 200
    const probeDeadline = Date.now() + probeTimeoutMs;
    let probeOk = false;
    let probedMeta = null;
    let probedStatus = null;
    while (!exited && !shuttingDown && Date.now() < probeDeadline) {
      const metaRes = await fetchJson(baseUrl + '/api/meta', 1500);
      if (metaRes?.status === 200 && metaRes.body && typeof metaRes.body === 'object') {
        const versionOk = !tryCandidate || metaRes.body.version === launchVersion;
        if (versionOk) {
          const planRes = await fetchJson(baseUrl + '/api/plan?project=default', 1500);
          if (planRes?.status === 200) {
            probeOk = true;
            probedMeta = metaRes.body;
            const stRes = await fetchJson(baseUrl + '/api/update/status', 1500);
            probedStatus = stRes?.status === 200 ? stRes.body : null;
            break;
          }
        }
      }
      await sleep(120);
    }

    if (shuttingDown) break;

    if (probeOk) {
      atomicWriteJson(instancePath, {
        pid: child.pid,
        supervisorPid: process.pid,
        port,
        url: baseUrl,
        version: probedMeta?.version || launchVersion,
        instanceId: probedStatus?.instanceId || null,
        configRootFingerprint: probedStatus?.configRootFingerprint || expectedFingerprint,
        managed: true,
        startedAt: new Date().toISOString(),
      });
      if (firstBoot) {
        firstBoot = false;
        if (!noOpen) openBrowser(baseUrl);
      }
    }

    if (tryCandidate) {
      const rollbackCandidate = async (reason) => {
        if (!exited && child.pid) {
          await killProcessTree(child.pid);
          await Promise.race([exitPromise, sleep(2000)]);
        }
        const latest = readJsonSafe(currentPath) || current;
        atomicWriteJson(currentPath, {
          ...latest,
          candidateVersion: null,
          candidateEntry: null,
          candidateAttempts: 0,
          lastRollback: {
            fromVersion: launchVersion,
            toVersion: latest.currentVersion,
            reason,
            at: new Date().toISOString(),
          },
        });
      };

      if (!probeOk) {
        const reason = exited
          ? 'candidate_exited_before_ready (code=' + String(exitCode) + ')'
          : 'health_probe_timeout_or_version_mismatch';
        await rollbackCandidate(reason);
        continue;
      }

      // 稳定存活观测窗口（默认 20s）
      await Promise.race([exitPromise, sleep(stableWaitMs)]);
      if (shuttingDown) break;
      if (exited && exitCode !== UPGRADE_EXIT_CODE) {
        await rollbackCandidate('candidate_crashed_during_stability_window (code=' + String(exitCode) + ')');
        continue;
      }

      if (!exited) {
        const latest = readJsonSafe(currentPath) || current;
        let promoted = {
          ...latest,
          schemaVersion: ${CURRENT_SCHEMA_VERSION},
          previousVersion: latest.currentVersion,
          previousEntry: latest.currentEntry,
          currentVersion: launchVersion,
          currentEntry: launchEntry,
          candidateVersion: null,
          candidateEntry: null,
          candidateAttempts: 0,
          verifiedAt: new Date().toISOString(),
        };
        promoted = await maybeUpgradeSupervisor(launchEntry, promoted);
        atomicWriteJson(currentPath, promoted);
        gcOldSlots(promoted);
      }
    }

    const exitResult = await exitPromise;
    if (shuttingDown) break;
    if (exitResult.code === UPGRADE_EXIT_CODE) {
      continue;
    }

    const inst = readJsonSafe(instancePath);
    if (inst && inst.pid === child.pid) {
      try { unlinkSync(instancePath); } catch { /* ignore */ }
    }
    process.exit(exitResult.code ?? 0);
  }
}

void main().catch((err) => {
  console.error('task-cockpit supervisor fatal:', err?.message || err);
  process.exit(1);
});
`;
}

function escapeCmdValue(str) {
  return String(str).replace(/%/g, '%%');
}

function escapeShSingleQuote(str) {
  return String(str).replace(/'/g, `'\\''`);
}

function buildWindowsLaunchCmd({ execPath, managedRoot, port, consoleMode = false, lang = 'zh' }) {
  const isEn = String(lang || '').toLowerCase().startsWith('en');
  const nodeNotFoundMsg = isEn
    ? 'Node.js (>=18) was not found. Please install Node.js LTS from https://nodejs.org/ and retry.'
    : '未检测到 Node.js (>=18)，请先前往 https://nodejs.org/ 安装 Node.js LTS 后重试。';
  const lines = [
    '@echo off',
    'setlocal',
    'chcp 65001 >nul 2>&1',
    `set "TC_NODE=${escapeCmdValue(execPath)}"`,
    'if not exist "%TC_NODE%" (',
    '  set "TC_FOUND="',
    '  for /f "delims=" %%i in (\'where node 2^>nul\') do if not defined TC_FOUND set "TC_FOUND=%%i"',
    '  if defined TC_FOUND (',
    '    set "TC_NODE=%TC_FOUND%"',
    '  ) else (',
    `    echo ${nodeNotFoundMsg}`,
    '    pause',
    '    exit /b 1',
    '  )',
    ')',
    `set "TASK_COCKPIT_HOME=${escapeCmdValue(managedRoot)}"`,
    `set "TASK_COCKPIT_DESKTOP_PORT=${port}"`,
    ...(consoleMode
      ? ['"%TC_NODE%" "%~dp0supervisor.mjs" --console']
      : [
          'start "" /min "%TC_NODE%" "%~dp0supervisor.mjs"',
          'exit /b 0',
        ]),
    '',
  ];
  return lines.join('\r\n');
}

function buildWindowsDesktopFallbackCmd({ launchCmdPath }) {
  const lines = [
    '@echo off',
    'setlocal',
    'chcp 65001 >nul 2>&1',
    `call "${escapeCmdValue(launchCmdPath)}"`,
    'exit /b %ERRORLEVEL%',
    '',
  ];
  return lines.join('\r\n');
}

function buildMacOsCommandScript({ execPath, managedRoot, supervisorPath, port, lang = 'zh' }) {
  const isEn = String(lang || '').toLowerCase().startsWith('en');
  const dialogMsg = isEn
    ? 'Node.js (>=18) was not found. Please install Node.js LTS from https://nodejs.org/ and try again.'
    : '未找到 Node.js (>=18)，请前往 https://nodejs.org/ 安装 Node.js LTS 后重试。';
  const lines = [
    '#!/bin/sh',
    `TC_NODE='${escapeShSingleQuote(execPath)}'`,
    'if [ ! -x "$TC_NODE" ]; then',
    '  for candidate in /opt/homebrew/bin/node /usr/local/bin/node; do',
    '    if [ -x "$candidate" ]; then TC_NODE="$candidate"; break; fi',
    '  done',
    'fi',
    'if [ ! -x "$TC_NODE" ] && [ -d "$HOME/.nvm/versions/node" ]; then',
    '  for candidate in "$HOME/.nvm/versions/node"/*/bin/node; do',
    '    if [ -x "$candidate" ]; then TC_NODE="$candidate"; fi',
    '  done',
    'fi',
    'if [ ! -x "$TC_NODE" ]; then',
    '  FOUND="$(command -v node 2>/dev/null || which node 2>/dev/null)"',
    '  if [ -n "$FOUND" ] && [ -x "$FOUND" ]; then TC_NODE="$FOUND"; fi',
    'fi',
    'if [ ! -x "$TC_NODE" ]; then',
    `  osascript -e 'display dialog "${dialogMsg}" buttons {"OK"} default button "OK" with title "Task Cockpit"' >/dev/null 2>&1 || true`,
    '  exit 1',
    'fi',
    `export TASK_COCKPIT_HOME='${escapeShSingleQuote(managedRoot)}'`,
    `export TASK_COCKPIT_DESKTOP_PORT='${port}'`,
    `exec "$TC_NODE" '${escapeShSingleQuote(supervisorPath)}'`,
    '',
  ];
  return lines.join('\n');
}

function buildLinuxLaunchScript({ execPath, managedRoot, supervisorPath, port }) {
  const lines = [
    '#!/bin/sh',
    `TC_NODE='${escapeShSingleQuote(execPath)}'`,
    'if [ ! -x "$TC_NODE" ]; then',
    '  FOUND="$(command -v node 2>/dev/null || which node 2>/dev/null)"',
    '  if [ -n "$FOUND" ] && [ -x "$FOUND" ]; then TC_NODE="$FOUND"; fi',
    'fi',
    'if [ ! -x "$TC_NODE" ]; then',
    '  echo "Node.js (>=18) not found. Please install Node.js LTS from https://nodejs.org/." >&2',
    '  exit 1',
    'fi',
    `export TASK_COCKPIT_HOME='${escapeShSingleQuote(managedRoot)}'`,
    `export TASK_COCKPIT_DESKTOP_PORT='${port}'`,
    `exec "$TC_NODE" '${escapeShSingleQuote(supervisorPath)}'`,
    '',
  ];
  return lines.join('\n');
}

function buildLinuxDesktopEntry({ launchShPath, managedRoot }) {
  return [
    '[Desktop Entry]',
    'Type=Application',
    'Name=Task Cockpit',
    'Name[zh_CN]=任务驾驶舱',
    'Comment=Local Task Timeline Cockpit',
    `Exec=${launchShPath}`,
    `Path=${managedRoot}`,
    'Terminal=false',
    'Categories=Development;Office;',
    '',
  ].join('\n');
}

export function resolveDesktopDir({
  platform = process.platform,
  desktopDir,
  env = process.env,
  execFileSyncImpl = execFileSync,
} = {}) {
  if (typeof desktopDir === 'string' && desktopDir.trim()) {
    return resolve(desktopDir.trim());
  }
  if (platform === 'win32') {
    try {
      const out = execFileSyncImpl(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', "[Environment]::GetFolderPath('Desktop')"],
        { encoding: 'utf8', windowsHide: true, timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] },
      );
      const trimmed = String(out || '').trim();
      if (trimmed) return resolve(trimmed);
    } catch {
      // PowerShell 不可用时回退 USERPROFILE/Desktop
    }
    return resolve(join(env?.USERPROFILE || homedir(), 'Desktop'));
  }
  return resolve(join(env?.HOME || homedir(), 'Desktop'));
}

function createWindowsShortcut({
  desktopDir,
  launchCmdPath,
  managedRoot,
  shortcutRunner,
  execFileSyncImpl = execFileSync,
  env = process.env,
}) {
  const lnkPath = join(desktopDir, '任务驾驶舱.lnk');
  const fallbackCmdPath = join(desktopDir, '任务驾驶舱.cmd');
  const psScript = [
    '$ws = New-Object -ComObject WScript.Shell',
    '$sc = $ws.CreateShortcut($env:TC_LNK_PATH)',
    '$sc.TargetPath = $env:TC_TARGET_PATH',
    '$sc.WorkingDirectory = $env:TC_WORK_DIR',
    '$sc.WindowStyle = 7',
    '$sc.Description = $env:TC_DESC',
    '$sc.Save()',
  ].join('; ');
  const shortcutEnv = {
    ...env,
    TC_LNK_PATH: lnkPath,
    TC_TARGET_PATH: launchCmdPath,
    TC_WORK_DIR: managedRoot,
    TC_DESC: 'Task Cockpit Desktop Launcher',
  };

  try {
    if (typeof shortcutRunner === 'function') {
      shortcutRunner({
        command: 'powershell.exe',
        args: ['-NoProfile', '-NonInteractive', '-Command', psScript],
        env: shortcutEnv,
        lnkPath,
        targetPath: launchCmdPath,
        workingDirectory: managedRoot,
      });
    } else {
      execFileSyncImpl(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', psScript],
        { env: shortcutEnv, windowsHide: true, timeout: 8000, stdio: ['ignore', 'pipe', 'pipe'] },
      );
    }
    if (existsSync(lnkPath)) {
      return { shortcutPath: lnkPath, shortcutMode: 'lnk' };
    }
  } catch {
    // PowerShell 创建失败或被组策略禁用时自动降级到桌面 .cmd
  }

  atomicWriteText(fallbackCmdPath, buildWindowsDesktopFallbackCmd({ launchCmdPath }), { mode: 0o755 });
  return { shortcutPath: fallbackCmdPath, shortcutMode: 'cmd-fallback' };
}

function writePlatformDesktopShortcut({
  platform = process.platform,
  desktopDir,
  managedRoot,
  port,
  execPath = process.execPath,
  consoleMode = false,
  lang = 'zh',
  shortcutRunner,
  execFileSyncImpl = execFileSync,
  env = process.env,
}) {
  const paths = getRuntimePaths(managedRoot);
  mkdirSync(desktopDir, { recursive: true });
  mkdirSync(paths.runtimeDir, { recursive: true });

  if (platform === 'win32') {
    atomicWriteText(
      paths.launchCmdPath,
      buildWindowsLaunchCmd({ execPath, managedRoot: paths.managedRoot, port, consoleMode, lang }),
      { mode: 0o755 },
    );
    const created = createWindowsShortcut({
      desktopDir,
      launchCmdPath: paths.launchCmdPath,
      managedRoot: paths.managedRoot,
      shortcutRunner,
      execFileSyncImpl,
      env,
    });
    return { ...created, launchScriptPath: paths.launchCmdPath };
  }

  if (platform === 'darwin') {
    const commandPath = join(desktopDir, '任务驾驶舱.command');
    atomicWriteText(
      commandPath,
      buildMacOsCommandScript({
        execPath,
        managedRoot: paths.managedRoot,
        supervisorPath: paths.supervisorPath,
        port,
        lang,
      }),
      { mode: 0o755 },
    );
    try { chmodSync(commandPath, 0o755); } catch { /* ignore */ }
    return { shortcutPath: commandPath, shortcutMode: 'command', launchScriptPath: commandPath };
  }

  atomicWriteText(
    paths.launchShPath,
    buildLinuxLaunchScript({
      execPath,
      managedRoot: paths.managedRoot,
      supervisorPath: paths.supervisorPath,
      port,
    }),
    { mode: 0o755 },
  );
  try { chmodSync(paths.launchShPath, 0o755); } catch { /* ignore */ }
  const desktopEntryPath = join(desktopDir, 'task-cockpit.desktop');
  atomicWriteText(
    desktopEntryPath,
    buildLinuxDesktopEntry({ launchShPath: paths.launchShPath, managedRoot: paths.managedRoot }),
    { mode: 0o755 },
  );
  try { chmodSync(desktopEntryPath, 0o755); } catch { /* ignore */ }
  return { shortcutPath: desktopEntryPath, shortcutMode: 'desktop', launchScriptPath: paths.launchShPath };
}

function knownShortcutPaths(desktopDir, platform = process.platform) {
  if (platform === 'win32') {
    return [join(desktopDir, '任务驾驶舱.lnk'), join(desktopDir, '任务驾驶舱.cmd')];
  }
  if (platform === 'darwin') {
    return [join(desktopDir, '任务驾驶舱.command')];
  }
  return [join(desktopDir, 'task-cockpit.desktop')];
}

export function installDesktop({
  managedRoot = resolveManagedRoot(),
  desktopDir,
  platform = process.platform,
  port = DEFAULT_DESKTOP_PORT,
  policy = 'weekly',
  consoleMode = false,
  lang = 'zh',
  currentVersion = PACKAGE_VERSION,
  currentEntry = join(PACKAGE_ROOT, 'bin', 'task-cockpit.mjs'),
  execPath = process.execPath,
  env = process.env,
  shortcutRunner,
  execFileSyncImpl = execFileSync,
} = {}) {
  const validPort = normalizePort(port, DEFAULT_DESKTOP_PORT);
  const validPolicy = normalizePolicy(policy, 'weekly');
  const paths = getRuntimePaths(managedRoot);
  const resolvedDesktopDir = resolveDesktopDir({ platform, desktopDir, env, execFileSyncImpl });

  mkdirSync(paths.managedRoot, { recursive: true });
  mkdirSync(paths.projectsDir, { recursive: true });
  mkdirSync(paths.runtimeDir, { recursive: true });
  mkdirSync(paths.versionsDir, { recursive: true });

  atomicWriteText(paths.supervisorPath, buildSupervisorScript(), { mode: 0o755 });

  const existingCurrent = readCurrentMeta(paths.managedRoot);
  const nextCurrent = {
    ...(existingCurrent && typeof existingCurrent === 'object' ? existingCurrent : {}),
    ...defaultCurrentMeta({ currentVersion, currentEntry: resolve(currentEntry), desktopPort: validPort }),
    previousVersion: existingCurrent?.previousVersion ?? null,
    previousEntry: existingCurrent?.previousEntry ?? null,
    verifiedAt: existingCurrent?.verifiedAt ?? new Date().toISOString(),
    lastRollback: existingCurrent?.lastRollback ?? null,
    consoleMode: Boolean(consoleMode),
  };
  atomicWriteJson(paths.currentPath, nextCurrent);

  const existingState = readStateFile(paths.statePath);
  const nextState = {
    ...existingState,
    policy: validPolicy,
    checkIntervalHours: defaultIntervalHours(validPolicy),
  };
  atomicWriteJson(paths.statePath, nextState);

  const shortcut = writePlatformDesktopShortcut({
    platform,
    desktopDir: resolvedDesktopDir,
    managedRoot: paths.managedRoot,
    port: validPort,
    execPath,
    consoleMode,
    lang,
    shortcutRunner,
    execFileSyncImpl,
    env,
  });

  return {
    ok: true,
    action: 'install',
    platform,
    managedRoot: paths.managedRoot,
    desktopDir: resolvedDesktopDir,
    port: validPort,
    policy: validPolicy,
    consoleMode: Boolean(consoleMode),
    currentVersion,
    currentEntry: resolve(currentEntry),
    supervisorPath: paths.supervisorPath,
    currentPath: paths.currentPath,
    launchScriptPath: shortcut.launchScriptPath,
    shortcutPath: shortcut.shortcutPath,
    shortcutMode: shortcut.shortcutMode,
  };
}

export function getDesktopStatus({
  managedRoot = resolveManagedRoot(),
  desktopDir,
  platform = process.platform,
  env = process.env,
  execFileSyncImpl = execFileSync,
} = {}) {
  const paths = getRuntimePaths(managedRoot);
  const resolvedDesktopDir = resolveDesktopDir({ platform, desktopDir, env, execFileSyncImpl });
  const current = readCurrentMeta(paths.managedRoot);
  const instance = readInstanceMeta(paths.managedRoot);
  const state = readStateFile(paths.statePath);
  const shortcuts = knownShortcutPaths(resolvedDesktopDir, platform).filter((p) => existsSync(p));
  const running = Boolean(instance && isPidAlive(instance.pid));
  let projectCount = 0;
  if (existsSync(paths.projectsDir)) {
    try {
      projectCount = readdirSync(paths.projectsDir, { withFileTypes: true }).filter((d) => d.isDirectory()).length;
    } catch {
      projectCount = 0;
    }
  }
  return {
    ok: true,
    action: 'status',
    platform,
    managedRoot: paths.managedRoot,
    desktopDir: resolvedDesktopDir,
    installed: Boolean(current && existsSync(paths.supervisorPath)),
    supervisorExists: existsSync(paths.supervisorPath),
    upgradeLockExists: existsSync(paths.upgradeLockDir),
    shortcuts,
    port: current?.desktopPort ?? DEFAULT_DESKTOP_PORT,
    policy: state.policy,
    currentVersion: current?.currentVersion ?? null,
    currentEntry: current?.currentEntry ?? null,
    previousVersion: current?.previousVersion ?? null,
    candidateVersion: current?.candidateVersion ?? null,
    candidateAttempts: current?.candidateAttempts ?? 0,
    verifiedAt: current?.verifiedAt ?? null,
    lastRollback: current?.lastRollback ?? null,
    running,
    instance: running ? instance : null,
    projectCount,
    configRootFingerprint: computeConfigRootFingerprint(paths.managedRoot),
  };
}

export function repairDesktop({
  managedRoot = resolveManagedRoot(),
  desktopDir,
  platform = process.platform,
  port,
  policy,
  consoleMode,
  lang = 'zh',
  fallbackVersion = PACKAGE_VERSION,
  fallbackEntry = join(PACKAGE_ROOT, 'bin', 'task-cockpit.mjs'),
  execPath = process.execPath,
  env = process.env,
  shortcutRunner,
  execFileSyncImpl = execFileSync,
} = {}) {
  const paths = getRuntimePaths(managedRoot);
  const resolvedDesktopDir = resolveDesktopDir({ platform, desktopDir, env, execFileSyncImpl });
  mkdirSync(paths.managedRoot, { recursive: true });
  mkdirSync(paths.projectsDir, { recursive: true });
  mkdirSync(paths.runtimeDir, { recursive: true });
  mkdirSync(paths.versionsDir, { recursive: true });

  const existing = readCurrentMeta(paths.managedRoot);
  const validPort = normalizePort(port, existing?.desktopPort ?? DEFAULT_DESKTOP_PORT);
  const existingState = readStateFile(paths.statePath);
  const validPolicy = normalizePolicy(policy, existingState.policy || 'weekly');
  const resolvedConsole = consoleMode !== undefined ? Boolean(consoleMode) : Boolean(existing?.consoleMode);

  const keepCurrent = Boolean(
    existing
    && typeof existing.currentVersion === 'string'
    && existing.currentVersion
    && typeof existing.currentEntry === 'string'
    && existing.currentEntry
    && existsSync(existing.currentEntry),
  );
  const candidateCleared = Boolean(existing?.candidateVersion || existing?.candidateEntry || existing?.candidateAttempts);

  const repairedCurrent = {
    ...(existing && typeof existing === 'object' ? existing : {}),
    schemaVersion: CURRENT_SCHEMA_VERSION,
    supervisorSchemaVersion: SUPERVISOR_SCHEMA_VERSION,
    desktopPort: validPort,
    currentVersion: keepCurrent ? existing.currentVersion : fallbackVersion,
    currentEntry: keepCurrent ? existing.currentEntry : resolve(fallbackEntry),
    previousVersion: existing?.previousVersion ?? null,
    previousEntry: existing?.previousEntry ?? null,
    candidateVersion: null,
    candidateEntry: null,
    candidateAttempts: 0,
    verifiedAt: existing?.verifiedAt ?? null,
    lastRollback: existing?.lastRollback ?? null,
    consoleMode: resolvedConsole,
  };

  atomicWriteText(paths.supervisorPath, buildSupervisorScript(), { mode: 0o755 });
  atomicWriteJson(paths.currentPath, repairedCurrent);

  const lockResult = cleanStaleUpgradeLock(paths.managedRoot);

  atomicWriteJson(paths.statePath, {
    ...existingState,
    policy: validPolicy,
    checkIntervalHours: defaultIntervalHours(validPolicy),
  });

  const shortcut = writePlatformDesktopShortcut({
    platform,
    desktopDir: resolvedDesktopDir,
    managedRoot: paths.managedRoot,
    port: validPort,
    execPath,
    consoleMode: resolvedConsole,
    lang,
    shortcutRunner,
    execFileSyncImpl,
    env,
  });

  return {
    ok: true,
    action: 'repair',
    platform,
    managedRoot: paths.managedRoot,
    desktopDir: resolvedDesktopDir,
    port: validPort,
    policy: validPolicy,
    currentVersion: repairedCurrent.currentVersion,
    currentEntry: repairedCurrent.currentEntry,
    shortcutPath: shortcut.shortcutPath,
    shortcutMode: shortcut.shortcutMode,
    launchScriptPath: shortcut.launchScriptPath,
    supervisorPath: paths.supervisorPath,
    projectsPreserved: true,
    repaired: {
      supervisorRewritten: true,
      shortcutRewritten: true,
      candidateCleared,
      lockCleaned: lockResult.cleaned,
      lockActivePid: lockResult.activePid,
    },
  };
}

export function uninstallDesktop({
  managedRoot = resolveManagedRoot(),
  desktopDir,
  platform = process.platform,
  env = process.env,
  execFileSyncImpl = execFileSync,
} = {}) {
  const paths = getRuntimePaths(managedRoot);
  const resolvedDesktopDir = resolveDesktopDir({ platform, desktopDir, env, execFileSyncImpl });
  const warnings = [];

  const instance = readInstanceMeta(paths.managedRoot);
  const runningInstance = instance && isPidAlive(instance.pid)
    ? { pid: instance.pid, port: instance.port, url: instance.url }
    : null;
  if (runningInstance) {
    warnings.push(`检测到托管服务仍在运行（PID ${runningInstance.pid}，端口 ${runningInstance.port}），部分运行态文件可能需关闭服务后自动释放`);
  }

  const removedShortcuts = [];
  for (const shortcutPath of knownShortcutPaths(resolvedDesktopDir, platform)) {
    if (!existsSync(shortcutPath)) continue;
    try {
      unlinkSync(shortcutPath);
      removedShortcuts.push(shortcutPath);
    } catch (err) {
      warnings.push(`移除桌面快捷方式失败 (${shortcutPath}): ${err?.message || err}`);
    }
  }

  let runtimeRemoved = false;
  if (existsSync(paths.runtimeDir)) {
    try {
      rmSync(paths.runtimeDir, { recursive: true, force: true });
      runtimeRemoved = true;
    } catch (err) {
      warnings.push(`清理 runtime 目录不完整：${err?.message || err}`);
    }
  }

  let stateRemoved = false;
  if (existsSync(paths.statePath)) {
    try {
      unlinkSync(paths.statePath);
      stateRemoved = true;
    } catch (err) {
      warnings.push(`移除 update-state.json 失败：${err?.message || err}`);
    }
  }

  return {
    ok: true,
    action: 'uninstall',
    platform,
    managedRoot: paths.managedRoot,
    desktopDir: resolvedDesktopDir,
    removedShortcuts,
    runtimeRemoved,
    stateRemoved,
    projectsPreserved: true,
    runningInstance,
    warnings,
  };
}

export function formatDesktopResult(result, lang = 'zh') {
  const isEn = String(lang || '').toLowerCase().startsWith('en');
  if (result.action === 'install') {
    if (isEn) {
      return [
        `✓ Desktop launcher installed (v${result.currentVersion})`,
        `  Managed root: ${result.managedRoot}`,
        `  Fixed port:   ${result.port} (policy: ${result.policy})`,
        `  Shortcut:     ${result.shortcutPath} (${result.shortcutMode})`,
        `  Supervisor:   ${result.supervisorPath}`,
      ].join('\n');
    }
    return [
      `✓ 已安装桌面启动器 (v${result.currentVersion})`,
      `  托管根目录: ${result.managedRoot}`,
      `  固定端口:   ${result.port}（更新策略: ${result.policy}）`,
      `  桌面入口:   ${result.shortcutPath} (${result.shortcutMode})`,
      `  监督脚本:   ${result.supervisorPath}`,
    ].join('\n');
  }
  if (result.action === 'repair') {
    if (isEn) {
      return [
        `✓ Desktop launcher repaired (v${result.currentVersion})`,
        `  Managed root: ${result.managedRoot} (projects preserved)`,
        `  Shortcut:     ${result.shortcutPath} (${result.shortcutMode})`,
        `  Cleared stuck candidate: ${result.repaired.candidateCleared ? 'yes' : 'no'}`,
        `  Cleaned zombie lock:     ${result.repaired.lockCleaned ? 'yes' : 'no'}`,
      ].join('\n');
    }
    return [
      `✓ 已完成桌面启动器自修复 (v${result.currentVersion})`,
      `  托管根目录: ${result.managedRoot}（已完整保留 projects/ 计划数据）`,
      `  桌面入口:   ${result.shortcutPath} (${result.shortcutMode})`,
      `  清理卡死候选版本: ${result.repaired.candidateCleared ? '是' : '否'}`,
      `  清理僵尸升级锁:   ${result.repaired.lockCleaned ? '是' : '否'}`,
    ].join('\n');
  }
  if (result.action === 'uninstall') {
    if (isEn) {
      return [
        '✓ Desktop launcher uninstalled (projects/ user data preserved)',
        `  Managed root: ${result.managedRoot}`,
        `  Removed shortcuts: ${result.removedShortcuts.length ? result.removedShortcuts.join(', ') : 'none'}`,
        ...(result.warnings?.length ? result.warnings.map((w) => `  ! ${w}`) : []),
      ].join('\n');
    }
    return [
      '✓ 已卸载桌面启动器与运行态文件（projects/ 用户计划已完整保留）',
      `  托管根目录: ${result.managedRoot}`,
      `  已移除入口: ${result.removedShortcuts.length ? result.removedShortcuts.join(', ') : '无'}`,
      ...(result.warnings?.length ? result.warnings.map((w) => `  ! ${w}`) : []),
    ].join('\n');
  }
  if (isEn) {
    return [
      `Desktop Launcher Status (${result.installed ? 'installed' : 'not installed'})`,
      `  Managed root: ${result.managedRoot}`,
      `  Current:      ${result.currentVersion ? 'v' + result.currentVersion : 'none'} (port ${result.port}, policy ${result.policy})`,
      `  Running:      ${result.running ? `yes (PID ${result.instance.pid}, ${result.instance.url})` : 'no'}`,
      `  Candidate:    ${result.candidateVersion ? `v${result.candidateVersion} (attempts: ${result.candidateAttempts})` : 'none'}`,
      `  Shortcuts:    ${result.shortcuts.length ? result.shortcuts.join(', ') : 'none'}`,
      `  Projects:     ${result.projectCount}`,
    ].join('\n');
  }
  return [
    `桌面启动器状态（${result.installed ? '已安装' : '未安装'}）`,
    `  托管根目录: ${result.managedRoot}`,
    `  当前版本:   ${result.currentVersion ? 'v' + result.currentVersion : '无'}（固定端口 ${result.port}，策略 ${result.policy}）`,
    `  运行状态:   ${result.running ? `运行中 (PID ${result.instance.pid}, ${result.instance.url})` : '未运行'}`,
    `  候选版本:   ${result.candidateVersion ? `v${result.candidateVersion} (已尝试 ${result.candidateAttempts} 次)` : '无'}`,
    `  桌面入口:   ${result.shortcuts.length ? result.shortcuts.join(', ') : '无'}`,
    `  托管项目数: ${result.projectCount}`,
  ].join('\n');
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

function runNpmInstallToSlot({
  execPath,
  npmCliPath,
  slotDir,
  packageName,
  targetVersion,
  registryUrl,
  cwd,
  env,
  timeoutMs,
}) {
  return new Promise((resolvePromise, rejectPromise) => {
    const args = [
      npmCliPath,
      'install',
      '--prefix',
      slotDir,
      '--omit=dev',
      '--ignore-scripts',
      '--no-audit',
      '--no-fund',
      `${packageName}@${targetVersion}`,
    ];
    if (registryUrl) {
      args.push('--registry', registryUrl);
    }

    const child = spawn(execPath, args, {
      cwd,
      env,
      windowsHide: true,
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stderrText = '';
    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (chunk) => {
      if (stderrText.length < 4096) stderrText += chunk;
    });

    let settled = false;
    let timedOut = false;

    const timer = setTimeout(() => {
      if (settled) return;
      timedOut = true;
      void killProcessTree(child.pid).finally(() => {
        if (settled) return;
        settled = true;
        rejectPromise(new UpdateServiceError(502, 'INSTALL_TIMEOUT', '新版本安装超时，已保留当前版本继续运行'));
      });
    }, timeoutMs);
    timer.unref?.();

    child.once('error', (err) => {
      clearTimeout(timer);
      if (settled) return;
      settled = true;
      rejectPromise(new UpdateServiceError(500, 'INSTALL_SPAWN_FAILED', `启动安装进程失败：${err?.message || err}`));
    });

    child.once('exit', (code) => {
      clearTimeout(timer);
      if (settled || timedOut) return;
      settled = true;
      if (code !== 0) {
        const detail = stderrText.trim().split(/\r?\n/).slice(-2).join(' ').trim();
        rejectPromise(new UpdateServiceError(
          502,
          'INSTALL_FAILED',
          detail ? `新版本安装失败：${detail}` : `新版本安装失败（退出码 ${code}）`,
        ));
        return;
      }
      resolvePromise();
    });
  });
}

function locateSlotEntry(slotDir, packageName) {
  const candidates = [
    join(slotDir, 'node_modules', packageName, 'bin', 'task-cockpit.mjs'),
    join(slotDir, 'bin', 'task-cockpit.mjs'),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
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
  installRunner,
  npmCliPath,
  execPath = process.execPath,
  env = process.env,
  now = () => Date.now(),
  fetchTimeoutMs = DEFAULT_FETCH_TIMEOUT_MS,
  npmTimeoutMs = DEFAULT_NPM_INSTALL_TIMEOUT_MS,
  staleLockMs = DEFAULT_UPGRADE_STALE_LOCK_MS,
  selfCheckTimeoutMs = DEFAULT_SELF_CHECK_TIMEOUT_MS,
  cooldownMs = DEFAULT_MANUAL_COOLDOWN_MS,
  startupDelayMs = 0,
} = {}) {
  const paths = getRuntimePaths(managedRoot);
  const rootDir = paths.managedRoot;
  const statePath = paths.statePath;
  const instanceId = randomUUID();
  const configRootFingerprint = computeConfigRootFingerprint(rootDir);

  let state = readStateFile(statePath);
  let lastManualCheckMs = null;
  let inFlightCheck = null;
  let inFlightManual = false;
  let upgrading = false;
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
      : await defaultNpmConfigRegistry({ env, execPath });
    if (typeof npmReg === 'string' && npmReg.trim()) {
      return validateRegistryUrl(npmReg);
    }
    return validateRegistryUrl(DEFAULT_REGISTRY_URL);
  }

  function resolveExplicitRegistry() {
    if (typeof registryUrl === 'string' && registryUrl.trim()) {
      return validateRegistryUrl(registryUrl);
    }
    if (typeof env?.TASK_COCKPIT_REGISTRY === 'string' && env.TASK_COCKPIT_REGISTRY.trim()) {
      return validateRegistryUrl(env.TASK_COCKPIT_REGISTRY);
    }
    return null;
  }

  function writeInstanceFile({ pid = process.pid, port } = {}) {
    if (!managed) return null;
    const validPort = normalizePort(port, DEFAULT_DESKTOP_PORT);
    const existing = readInstanceMeta(rootDir);
    const next = {
      ...(existing && typeof existing === 'object' ? existing : {}),
      pid,
      port: validPort,
      url: `http://127.0.0.1:${validPort}`,
      version: currentVersion,
      instanceId,
      configRootFingerprint,
      managed: true,
      startedAt: new Date(now()).toISOString(),
    };
    try {
      atomicWriteJson(paths.instancePath, next);
    } catch {
      // 写盘失败不阻断服务启动
    }
    return next;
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
      upgrading,
      lastError: state.lastError,
      lastRollback: runtime.lastRollback,
      candidateVersion: runtime.candidateVersion,
      dismissedVersion: state.dismissedVersion,
      canApplyInApp: Boolean(managed && !demoMode),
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
          execPath,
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

  async function applyUpdate() {
    if (demoMode) {
      throw new UpdateServiceError(403, 'DEMO_READ_ONLY', '演示沙盒模式不支持检查或执行更新');
    }
    if (!managed) {
      throw new UpdateServiceError(409, 'MANUAL_UPGRADE_REQUIRED', '当前为非桌面托管启动，请在终端手动执行升级命令');
    }

    // 仅安装服务端最近一次有效检查缓存的 latestVersion，拒绝外部注入任意目标版本
    const persisted = readStateFile(statePath);
    const targetVersion = isValidSemver(state.latestVersion)
      ? state.latestVersion
      : isValidSemver(persisted.latestVersion)
        ? persisted.latestVersion
        : null;
    if (!targetVersion || !isValidSemver(currentVersion) || compareSemver(targetVersion, currentVersion) <= 0) {
      throw new UpdateServiceError(409, 'NO_UPDATE_AVAILABLE', '当前没有可用的新版本');
    }

    const effectiveStaleLockMs = staleLockMs > npmTimeoutMs ? staleLockMs : npmTimeoutMs + 30_000;
    const lock = acquireUpgradeLock(rootDir, { staleLockMs: effectiveStaleLockMs });
    upgrading = true;

    const slotDir = join(paths.versionsDir, `${targetVersion}-${randomUUID()}`);
    let slotCreated = false;
    let committed = false;

    try {
      mkdirSync(paths.versionsDir, { recursive: true });
      mkdirSync(slotDir, { recursive: true });
      slotCreated = true;

      const explicitRegistry = resolveExplicitRegistry();

      if (typeof installRunner === 'function') {
        await Promise.resolve(installRunner({
          slotDir,
          targetVersion,
          packageName,
          registryUrl: explicitRegistry,
          timeoutMs: npmTimeoutMs,
          execPath,
        }));
      } else {
        const resolvedNpmCli = npmCliPath || findNpmCliPath({ env, execPath });
        if (!resolvedNpmCli) {
          throw new UpdateServiceError(500, 'NPM_CLI_NOT_FOUND', '未找到本机 npm-cli.js，无法执行自动升级');
        }
        await runNpmInstallToSlot({
          execPath,
          npmCliPath: resolvedNpmCli,
          slotDir,
          packageName,
          targetVersion,
          registryUrl: explicitRegistry,
          cwd: rootDir,
          env,
          timeoutMs: npmTimeoutMs,
        });
      }

      const slotEntry = locateSlotEntry(slotDir, packageName);
      if (!slotEntry) {
        throw new UpdateServiceError(502, 'SELF_CHECK_FAILED', '新版本安装包缺少启动入口，已中止升级');
      }

      let reportedVersion = '';
      try {
        reportedVersion = await execNodeScript(execPath, [slotEntry, '--version'], selfCheckTimeoutMs, { cwd: rootDir });
      } catch (err) {
        throw new UpdateServiceError(502, 'SELF_CHECK_FAILED', `新版本自检未通过，已保留当前版本继续运行：${err?.message || err}`);
      }
      if (reportedVersion !== targetVersion) {
        throw new UpdateServiceError(
          502,
          'SELF_CHECK_FAILED',
          `新版本自检未通过（期望 ${targetVersion}，实际 ${reportedVersion || '空'}），已保留当前版本继续运行`,
        );
      }

      // 两阶段提交第 1 阶段：仅写入 candidate* 字段，绝不修改 currentVersion / currentEntry
      const existingCurrent = readCurrentMeta(rootDir) || defaultCurrentMeta({ currentVersion });
      const nextCurrent = {
        ...existingCurrent,
        schemaVersion: CURRENT_SCHEMA_VERSION,
        supervisorSchemaVersion: existingCurrent.supervisorSchemaVersion ?? SUPERVISOR_SCHEMA_VERSION,
        candidateVersion: targetVersion,
        candidateEntry: slotEntry,
        candidateAttempts: 0,
      };
      atomicWriteJson(paths.currentPath, nextCurrent);
      committed = true;

      state = { ...state, lastError: null };
      saveStateSafe();

      return {
        ok: true,
        state: 'restarting',
        targetVersion,
        candidateEntry: slotEntry,
      };
    } catch (err) {
      if (slotCreated && !committed) {
        try {
          rmSync(slotDir, { recursive: true, force: true });
        } catch {
          // Windows 杀软占用残留目录时静默忽略，交由下次 GC 清理
        }
      }
      state = {
        ...state,
        lastError: err?.message || '升级失败，当前版本不受影响',
      };
      saveStateSafe();
      if (err instanceof UpdateServiceError) throw err;
      throw new UpdateServiceError(500, 'UPGRADE_FAILED', err?.message || '升级失败，当前版本不受影响');
    } finally {
      upgrading = false;
      releaseUpgradeLock(lock);
    }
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
    applyUpdate,
    writeInstanceFile,
    stop,
  };
}
