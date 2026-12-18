import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer, request as httpRequest } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import { cp, mkdir, mkdtemp, readdir, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import {
  acquireUpgradeLock,
  compareSemver,
  createUpdateService,
  getDesktopStatus,
  getRuntimePaths,
  installDesktop,
  isValidSemver,
  readCurrentMeta,
  readInstanceMeta,
  releaseUpgradeLock,
  repairDesktop,
  uninstallDesktop,
} from '../server/desktop-updater.mjs';
import { buildStandaloneHtml } from '../server/exporter.mjs';
import { buildLiveDemoHtml } from '../scripts/build-live-demo.mjs';
import { installDesktopUpdate, shouldShowUpdateBadge } from '../web/desktop-update.js';
import { setLocale } from '../web/i18n.js';

async function startMockRegistry(t, handler) {
  const server = createHttpServer(handler);
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address();
  t.after(async () => {
    server.closeAllConnections?.();
    await new Promise((done) => server.close(done));
  });
  return {
    port,
    url: `http://127.0.0.1:${port}/`,
    server,
  };
}

async function getFreePort() {
  const socket = createNetServer();
  await new Promise((done) => socket.listen(0, '127.0.0.1', done));
  const { port } = socket.address();
  await new Promise((done) => socket.close(done));
  return port;
}

async function startTestServer(t, { demoMode = false, registryUrl } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'task-cockpit-upd-srv-'));
  for (const entry of ['server', 'scripts', 'web', 'package.json']) {
    await cp(resolve(entry), join(root, entry), { recursive: true });
  }
  await mkdir(join(root, 'plan'), { recursive: true });
  await writeFile(join(root, 'plan', 'plan.md'), await readFile(resolve('plan/plan.md'), 'utf8'));

  const port = await getFreePort();
  const env = {
    ...process.env,
    PORT: String(port),
    TASK_COCKPIT_HOME: root,
    TASK_COCKPIT_PROJECT_ROOT: root,
    TASK_COCKPIT_DEMO: demoMode ? '1' : '0',
    ...(registryUrl ? { TASK_COCKPIT_REGISTRY: registryUrl } : {}),
  };
  const child = spawn(process.execPath, ['server/server.mjs'], { cwd: root, env });
  t.after(async () => {
    child.kill();
    if (child.exitCode === null && child.signalCode === null) {
      await new Promise((done) => child.once('exit', done));
    }
    await rm(root, { recursive: true, force: true });
  });

  const base = `http://127.0.0.1:${port}`;
  let ready;
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      ready = await fetch(`${base}/api/meta`);
      if (ready.ok) break;
    } catch {
      // 等待服务就绪
    }
    await delay(100);
  }
  assert.ok(ready?.ok, '测试服务应成功启动');
  return { root, port, base };
}

function rawRequest(port, path, headers) {
  return new Promise((resolvePromise, rejectPromise) => {
    const req = httpRequest({ hostname: '127.0.0.1', port, path, method: 'GET', headers }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => resolvePromise({ status: res.statusCode, body }));
    });
    req.on('error', rejectPromise);
    req.end();
  });
}

// 轻量模拟 DOM，支持 translateDomTree、事件派发、dialog/input 交互测试
function createMockDom({ protocol = 'http:' } = {}) {
  const byId = new Map();

  function makeText(val) {
    return { nodeType: 3, nodeValue: String(val), parentNode: null };
  }

  function makeEl(tag) {
    const listeners = new Map();
    const attrs = {};
    const el = {
      nodeType: 1,
      tagName: String(tag).toUpperCase(),
      attrs,
      childNodes: [],
      parentNode: null,
      hidden: false,
      disabled: false,
      open: false,
      focused: false,
      selected: false,
      value: '',
      href: '',
      className: '',
      get id() { return attrs.id || ''; },
      set id(v) { attrs.id = String(v); byId.set(attrs.id, el); },
      get textContent() {
        return this.childNodes.map((c) => (c.nodeType === 3 ? c.nodeValue : c.textContent)).join('');
      },
      set textContent(v) {
        this.childNodes.length = 0;
        if (v !== '' && v != null) {
          const tn = makeText(v);
          tn.parentNode = this;
          this.childNodes.push(tn);
        }
      },
      getAttribute(name) {
        return Object.prototype.hasOwnProperty.call(attrs, name) ? attrs[name] : null;
      },
      setAttribute(name, val) {
        attrs[name] = String(val);
        if (name === 'id') byId.set(attrs.id, el);
        if (name === 'class') this.className = attrs[name];
        if (name === 'value') this.value = attrs[name];
        if (name === 'href') this.href = attrs[name];
      },
      removeAttribute(name) {
        delete attrs[name];
      },
      appendChild(child) {
        child.parentNode = this;
        this.childNodes.push(child);
        if (child.nodeType === 1 && child.attrs?.id) byId.set(child.attrs.id, child);
        return child;
      },
      insertBefore(child, ref) {
        child.parentNode = this;
        const idx = this.childNodes.indexOf(ref);
        if (idx >= 0) this.childNodes.splice(idx, 0, child);
        else this.childNodes.push(child);
        if (child.nodeType === 1 && child.attrs?.id) byId.set(child.attrs.id, child);
        return child;
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        listeners.get(type)?.delete(fn);
      },
      dispatch(type) {
        for (const fn of listeners.get(type) || []) fn({ target: this, currentTarget: this });
      },
      click() { this.dispatch('click'); },
      focus() { this.focused = true; },
      select() { this.selected = true; },
    };
    return el;
  }

  const body = makeEl('body');
  const controlsHost = makeEl('div');
  controlsHost.setAttribute('class', 'ctrl');
  body.appendChild(controlsHost);

  const document = {
    body,
    defaultView: { location: { protocol } },
    createElement: makeEl,
    createTextNode: makeText,
    getElementById: (id) => byId.get(id) || null,
  };

  function collectAllVisibleText(node, acc = []) {
    if (!node) return acc;
    if (node.nodeType === 3) {
      if (node.nodeValue) acc.push(node.nodeValue);
      return acc;
    }
    if (node.nodeType === 1) {
      if (['SCRIPT', 'STYLE', 'CODE', 'PRE'].includes(node.tagName)) return acc;
      for (const attr of ['title', 'aria-label', 'placeholder']) {
        const val = node.getAttribute(attr);
        if (val) acc.push(val);
      }
      for (const child of node.childNodes) collectAllVisibleText(child, acc);
    }
    return acc;
  }

  return { document, body, controlsHost, collectAllVisibleText };
}

test('T-155: isValidSemver and compareSemver handle core versions and prereleases strictly', () => {
  for (const ok of ['0.0.1', '1.11.0', '1.12.0', '10.20.30', '1.12.0-alpha', '1.12.0-rc.1', '2.0.0-0.3.7']) {
    assert.equal(isValidSemver(ok), true, `${ok} 应为合法 semver`);
  }
  for (const bad of ['', null, undefined, 123, 'v1.12.0', '1.12', '1.12.0.1', '1.12.0-', '1.12.0-a..b', '1.12.0+meta', 'latest', '1.0.0;echo']) {
    assert.equal(isValidSemver(bad), false, `${String(bad)} 应被拒绝`);
  }

  assert.equal(compareSemver('1.12.0', '1.12.0'), 0);
  assert.equal(compareSemver('1.12.0', '1.11.9'), 1);
  assert.equal(compareSemver('1.9.0', '1.10.0'), -1);
  assert.equal(compareSemver('2.0.0', '1.99.99'), 1);

  // SemVer 2.0.0 预发布优先级链
  const ordered = [
    '1.12.0-alpha',
    '1.12.0-alpha.1',
    '1.12.0-alpha.beta',
    '1.12.0-beta',
    '1.12.0-beta.2',
    '1.12.0-beta.11',
    '1.12.0-rc.1',
    '1.12.0',
  ];
  for (let i = 0; i < ordered.length - 1; i += 1) {
    assert.equal(compareSemver(ordered[i], ordered[i + 1]), -1, `${ordered[i]} < ${ordered[i + 1]}`);
    assert.equal(compareSemver(ordered[i + 1], ordered[i]), 1, `${ordered[i + 1]} > ${ordered[i]}`);
  }
});

test('T-155: 7-day periodic background check persists update-state.json atomically and skips when not due', async (t) => {
  const managedRoot = await mkdtemp(join(tmpdir(), 'task-cockpit-upd-bg-'));
  t.after(() => rm(managedRoot, { recursive: true, force: true }));

  let hits = 0;
  const registry = await startMockRegistry(t, (req, res) => {
    hits += 1;
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ name: 'task-cockpit', version: '1.15.0' }));
  });

  // 1) 未满 7 天时跳过后台自动检查
  const recentNow = Date.parse('2026-12-25T10:00:00.000Z');
  const twoDaysAgo = new Date(recentNow - 48 * 3600 * 1000).toISOString();
  await writeFile(
    join(managedRoot, 'update-state.json'),
    JSON.stringify({
      policy: 'weekly',
      checkIntervalHours: 168,
      lastCheckedAt: twoDaysAgo,
      latestVersion: '1.12.0',
      releaseUrl: 'https://github.com/guiqingle520/task-orchestration/releases/tag/v1.12.0',
      lastError: null,
      dismissedVersion: null,
      futureExtraField: 'keep-me',
    }, null, 2),
  );
  // 写入损坏的 runtime/current.json 校验容错降级
  await mkdir(join(managedRoot, 'runtime'), { recursive: true });
  await writeFile(join(managedRoot, 'runtime', 'current.json'), '{not-valid-json');

  const svcSkip = createUpdateService({
    currentVersion: '1.11.0',
    managedRoot,
    registryUrl: registry.url,
    now: () => recentNow,
  });
  t.after(() => svcSkip.stop());
  const scheduledWhenFresh = svcSkip.startBackgroundCheck();
  assert.equal(scheduledWhenFresh, false);
  await delay(80);
  assert.equal(hits, 0, '距离上次检查不足 7 天不应发网络请求');
  assert.equal(svcSkip.getStatus().candidateVersion, null);
  assert.equal(svcSkip.getStatus().lastRollback, null);

  // 2) 超过 7 天后启动异步检查并原子持久化 update-state.json
  const eightDaysLater = recentNow + 8 * 24 * 3600 * 1000;
  await writeFile(
    join(managedRoot, 'runtime', 'current.json'),
    JSON.stringify({ candidateVersion: '1.15.0', lastRollback: { from: '1.14.0', reason: 'timeout' } }),
  );
  const svcDue = createUpdateService({
    currentVersion: '1.11.0',
    managedRoot,
    registryUrl: registry.url,
    now: () => eightDaysLater,
  });
  t.after(() => svcDue.stop());
  const scheduledWhenDue = svcDue.startBackgroundCheck();
  assert.equal(scheduledWhenDue, true);

  for (let i = 0; i < 40 && hits === 0; i += 1) await delay(25);
  for (let i = 0; i < 40 && svcDue.getStatus().latestVersion !== '1.15.0'; i += 1) await delay(25);

  assert.equal(hits, 1);
  const status = svcDue.getStatus();
  assert.equal(status.latestVersion, '1.15.0');
  assert.equal(status.updateAvailable, true);
  assert.equal(status.lastError, null);
  assert.equal(status.candidateVersion, '1.15.0');
  assert.deepEqual(status.lastRollback, { from: '1.14.0', reason: 'timeout' });

  const persisted = JSON.parse(await readFile(join(managedRoot, 'update-state.json'), 'utf8'));
  assert.equal(persisted.latestVersion, '1.15.0');
  assert.equal(persisted.lastCheckedAt, new Date(eightDaysLater).toISOString());
  assert.equal(persisted.futureExtraField, 'keep-me', '应兼容保留未知扩展字段');
});

test('T-155: timeout, network errors, invalid semver, and non-HTTPS registry are recorded silently without throwing or blocking', async (t) => {
  const managedRoot = await mkdtemp(join(tmpdir(), 'task-cockpit-upd-err-'));
  t.after(() => rm(managedRoot, { recursive: true, force: true }));

  // 1) 挂起 mock registry 测试超时 + 不阻塞启动
  const hangingRegistry = await startMockRegistry(t, () => {
    // 故意不响应触发超时
  });
  await writeFile(
    join(managedRoot, 'update-state.json'),
    JSON.stringify({
      policy: 'weekly',
      checkIntervalHours: 168,
      lastCheckedAt: null,
      latestVersion: '1.12.0',
      releaseUrl: 'https://github.com/guiqingle520/task-orchestration/releases/tag/v1.12.0',
      lastError: null,
      dismissedVersion: '1.12.0',
    }),
  );

  const svcTimeout = createUpdateService({
    currentVersion: '1.11.0',
    managedRoot,
    registryUrl: hangingRegistry.url,
    fetchTimeoutMs: 120,
    npmFallbackImpl: async () => { throw new Error('fallback skipped'); },
  });
  t.after(() => svcTimeout.stop());

  const startMs = Date.now();
  svcTimeout.startBackgroundCheck();
  assert.ok(Date.now() - startMs < 50, 'startBackgroundCheck 必须零阻塞立即返回');

  for (let i = 0; i < 40 && !svcTimeout.getStatus().lastError; i += 1) await delay(25);
  const timeoutStatus = svcTimeout.getStatus();
  assert.match(timeoutStatus.lastError || '', /超时/);
  assert.equal(timeoutStatus.latestVersion, '1.12.0', '超时后必须保留原有 latestVersion');
  assert.equal(timeoutStatus.dismissedVersion, '1.12.0', '超时后必须保留原有 dismissedVersion');

  // 2) 非 HTTPS 非本机 registry 必须被拒绝且绝不发起网络请求或回退
  let fetchCalled = false;
  let fallbackCalled = false;
  const svcInsecure = createUpdateService({
    currentVersion: '1.11.0',
    managedRoot,
    registryUrl: 'http://registry.example.com/',
    fetchImpl: async () => { fetchCalled = true; throw new Error('should not be called'); },
    npmFallbackImpl: async () => { fallbackCalled = true; return '9.9.9'; },
  });
  t.after(() => svcInsecure.stop());
  const insecureResult = await svcInsecure.checkNow();
  assert.equal(fetchCalled, false, '非 HTTPS 远端地址不得发起 fetch');
  assert.equal(fallbackCalled, false, '拒绝不安全 URL 后不得绕过安全校验调用 fallback');
  assert.match(insecureResult.lastError || '', /HTTPS/);
  assert.equal(insecureResult.latestVersion, '1.12.0', '出错应保留原状态');

  // 3) 非法 semver 与 500 响应静默记录 lastError
  const badRegistry = await startMockRegistry(t, (_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ version: 'not-valid-semver' }));
  });
  const svcBadVer = createUpdateService({
    currentVersion: '1.11.0',
    managedRoot,
    registryUrl: badRegistry.url,
    npmFallbackImpl: async () => { throw new Error('no fallback'); },
  });
  t.after(() => svcBadVer.stop());
  const badRes = await svcBadVer.checkNow();
  assert.match(badRes.lastError || '', /Semver/);
  assert.equal(badRes.latestVersion, '1.12.0');
});

test('T-155: manual check enforces 10s debounce cooldown and falls back to npmFallbackImpl on fetch failure', async (t) => {
  const managedRoot = await mkdtemp(join(tmpdir(), 'task-cockpit-upd-fb-'));
  t.after(() => rm(managedRoot, { recursive: true, force: true }));

  let clock = Date.parse('2026-12-25T12:00:00.000Z');
  let fetchAttempts = 0;
  let fallbackAttempts = 0;

  const svc = createUpdateService({
    currentVersion: '1.11.0',
    managedRoot,
    registryUrl: 'https://registry.npmjs.org/',
    now: () => clock,
    fetchImpl: async () => {
      fetchAttempts += 1;
      throw new Error('ECONNREFUSED corporate proxy required');
    },
    npmFallbackImpl: async ({ packageName, registryUrl }) => {
      fallbackAttempts += 1;
      assert.equal(packageName, 'task-cockpit');
      assert.equal(registryUrl, 'https://registry.npmjs.org/');
      return '1.13.2';
    },
  });
  t.after(() => svc.stop());

  // 第一次手动检查：fetch 失败后走企业代理兜底成功
  const first = await svc.checkNow();
  assert.equal(first.throttled, false);
  assert.equal(fetchAttempts, 1);
  assert.equal(fallbackAttempts, 1);
  assert.equal(first.latestVersion, '1.13.2');
  assert.equal(first.updateAvailable, true);
  assert.equal(first.lastError, null);

  // 5 秒内再次手动检查：命中 10 秒防抖冷却，不重复请求
  clock += 5000;
  const second = await svc.checkNow();
  assert.equal(second.throttled, true);
  assert.equal(fetchAttempts, 1);
  assert.equal(fallbackAttempts, 1);
  assert.equal(second.latestVersion, '1.13.2');

  // 超过 10 秒后允许再次检查
  clock += 5500;
  const third = await svc.checkNow();
  assert.equal(third.throttled, false);
  assert.equal(fetchAttempts, 2);
  assert.equal(fallbackAttempts, 2);
});

test('T-155: HTTP update routes work with same-origin guard, demoMode 403, semver validation, and untouched /api/meta', async (t) => {
  const registry = await startMockRegistry(t, (_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ name: 'task-cockpit', version: '99.1.0' }));
  });

  const { port, base } = await startTestServer(t, { demoMode: false, registryUrl: registry.url });

  // 1) GET /api/update/status：验证字段完整性与 instanceId / configRootFingerprint 稳定
  const st1Res = await fetch(`${base}/api/update/status`);
  assert.equal(st1Res.status, 200);
  const st1 = await st1Res.json();
  assert.equal(st1.ok, true);
  assert.ok(typeof st1.instanceId === 'string' && st1.instanceId.length >= 16);
  assert.ok(typeof st1.configRootFingerprint === 'string' && st1.configRootFingerprint.length === 16);
  assert.equal(st1.upgrading, false);
  assert.equal(st1.canApplyInApp, false);
  assert.equal(st1.installGuide, 'npm install -g task-cockpit@latest');
  for (const key of [
    'ok', 'currentVersion', 'latestVersion', 'updateAvailable', 'managed',
    'instanceId', 'configRootFingerprint', 'policy', 'checkIntervalHours',
    'lastCheckedAt', 'upgrading', 'lastError', 'lastRollback',
    'candidateVersion', 'dismissedVersion', 'canApplyInApp', 'installGuide',
  ]) {
    assert.ok(Object.prototype.hasOwnProperty.call(st1, key), `/api/update/status 缺少字段 ${key}`);
  }

  const st2 = await (await fetch(`${base}/api/update/status`)).json();
  assert.equal(st2.instanceId, st1.instanceId, '同一进程 instanceId 必须稳定');
  assert.equal(st2.configRootFingerprint, st1.configRootFingerprint, 'configRootFingerprint 必须稳定');

  // 2) POST /api/update/check（允许空对象 {}）与防抖
  const chk1Res = await fetch(`${base}/api/update/check`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  });
  assert.equal(chk1Res.status, 200);
  const chk1 = await chk1Res.json();
  assert.equal(chk1.ok, true);
  assert.equal(chk1.throttled, false);
  assert.equal(chk1.latestVersion, '99.1.0');
  assert.equal(chk1.updateAvailable, true);

  const chk2 = await (await fetch(`${base}/api/update/check`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  })).json();
  assert.equal(chk2.throttled, true);

  // 3) POST /api/update/dismiss：非法 semver 返 400 INVALID_VERSION，合法返 200
  const badDismissRes = await fetch(`${base}/api/update/dismiss`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ version: 'v99.1.0-bad..' }),
  });
  assert.equal(badDismissRes.status, 400);
  const badDismiss = await badDismissRes.json();
  assert.equal(badDismiss.code, 'INVALID_VERSION');

  const okDismissRes = await fetch(`${base}/api/update/dismiss`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ version: '99.1.0' }),
  });
  assert.equal(okDismissRes.status, 200);
  const okDismiss = await okDismissRes.json();
  assert.equal(okDismiss.dismissedVersion, '99.1.0');

  // 4) Host / Origin 403 同源保护
  const badHost = await rawRequest(port, '/api/update/status', { host: `evil.example:${port}` });
  assert.equal(badHost.status, 403);
  const badOrigin = await rawRequest(port, '/api/update/status', { host: `127.0.0.1:${port}`, origin: 'http://evil.example' });
  assert.equal(badOrigin.status, 403);

  // 5) 确认 GET /api/meta 精确键集合未受影响
  const meta = await (await fetch(`${base}/api/meta`)).json();
  assert.deepEqual(Object.keys(meta).sort(), ['apiVersion', 'demoMode', 'features', 'mcp', 'name', 'version']);
  assert.deepEqual(
    Object.keys(meta.features).sort(),
    ['archives', 'claims', 'hitl', 'inspectorInlineEdit', 'nextTaskScheduler', 'taskContextPack'],
  );

  // 6) demoMode 下 POST /api/update/check 与 dismiss 返回 403 DEMO_READ_ONLY
  const demoSrv = await startTestServer(t, { demoMode: true, registryUrl: registry.url });
  const demoCheck = await fetch(`${demoSrv.base}/api/update/check`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  });
  assert.equal(demoCheck.status, 403);
  assert.equal((await demoCheck.json()).code, 'DEMO_READ_ONLY');
});

test('T-155: frontend desktop-update badge/dialog DOM behavior, clipboard fallback, static/demo skip, and zh/en round-trip', async (t) => {
  t.after(() => setLocale('zh'));
  setLocale('zh');

  // 1) 静态/Demo/非 http(s) 环境严格跳过，零 /api/update 请求
  let skippedFetches = 0;
  const demoDom = createMockDom({ protocol: 'http:' });
  const skippedDemo = installDesktopUpdate({
    controlsHost: demoDom.controlsHost,
    document: demoDom.document,
    isStaticOrDemo: () => true,
    fetchImpl: async () => { skippedFetches += 1; throw new Error('must not fetch'); },
  });
  await skippedDemo.ready;
  assert.equal(skippedFetches, 0);
  assert.equal(demoDom.document.getElementById('updateBadgeBtn'), null);

  const fileDom = createMockDom({ protocol: 'file:' });
  const skippedFile = installDesktopUpdate({
    controlsHost: fileDom.controlsHost,
    document: fileDom.document,
    isStaticOrDemo: () => false,
    fetchImpl: async () => { skippedFetches += 1; throw new Error('must not fetch'); },
  });
  await skippedFile.ready;
  assert.equal(skippedFetches, 0);

  // 2) 有更新时显示徽章；支持弹窗、复制命令、剪贴板降级、dismiss 隐藏与双语往返
  const dom = createMockDom({ protocol: 'http:' });
  let mockStatus = {
    ok: true,
    currentVersion: '1.11.0',
    latestVersion: '1.12.0',
    updateAvailable: true,
    managed: false,
    canApplyInApp: false,
    dismissedVersion: null,
    lastError: null,
    releaseUrl: 'https://github.com/guiqingle520/task-orchestration/releases/tag/v1.12.0',
    installGuide: 'npm install -g task-cockpit@latest',
  };

  let copied = [];
  let failClipboard = false;
  const controller = installDesktopUpdate({
    controlsHost: dom.controlsHost,
    document: dom.document,
    isStaticOrDemo: () => false,
    clipboard: {
      writeText: async (text) => {
        if (failClipboard) throw new Error('denied');
        copied.push(text);
      },
    },
    fetchImpl: async (url, init) => {
      if (url === '/api/update/status') {
        return { ok: true, status: 200, json: async () => mockStatus };
      }
      if (url === '/api/update/dismiss') {
        const body = JSON.parse(init.body);
        mockStatus = { ...mockStatus, dismissedVersion: body.version };
        return { ok: true, status: 200, json: async () => mockStatus };
      }
      if (url === '/api/update/check') {
        return { ok: true, status: 200, json: async () => ({ ...mockStatus, throttled: true }) };
      }
      throw new Error(`Unexpected URL: ${url}`);
    },
  });
  t.after(() => controller.destroy());

  await controller.ready;
  const badge = dom.document.getElementById('updateBadgeBtn');
  const dialog = dom.document.getElementById('updateDialog');
  assert.ok(badge, '应动态创建 #updateBadgeBtn');
  assert.ok(dialog, '应动态创建 #updateDialog');
  assert.equal(badge.hidden, false, '有新版本且未忽略时应显示徽章');
  assert.equal(badge.textContent, '有新版本 v1.12.0');

  // 点击打开弹窗并复制升级命令
  badge.click();
  assert.equal(dialog.open, true);
  assert.equal(dom.document.getElementById('updateCurrentVersion').textContent, 'v1.11.0');
  assert.equal(dom.document.getElementById('updateLatestVersion').textContent, 'v1.12.0');
  assert.equal(dom.document.getElementById('updateInstallGuideBox').hidden, false);

  await controller.copyUpgradeCommand();
  assert.deepEqual(copied, ['npm install -g task-cockpit@latest']);
  assert.equal(dom.document.getElementById('updateDialogStatus').textContent, '已复制升级命令到剪贴板');

  // 剪贴板失败时应聚焦选中命令输入框并给出提示
  failClipboard = true;
  await controller.copyUpgradeCommand();
  const cmdInput = dom.document.getElementById('updateCommandInput');
  assert.equal(cmdInput.focused, true);
  assert.equal(cmdInput.selected, true);
  assert.match(dom.document.getElementById('updateDialogStatus').textContent, /Ctrl\+C/);

  // 英文模式无中英混排且往返中文一致
  setLocale('en');
  assert.equal(badge.textContent, 'Update available v1.12.0');
  const enTexts = [
    ...dom.collectAllVisibleText(badge),
    ...dom.collectAllVisibleText(dialog),
  ];
  for (const snippet of enTexts) {
    assert.doesNotMatch(snippet, /[\u4e00-\u9fff]/, `英文模式下不应残留中文：${snippet}`);
  }
  setLocale('zh');
  assert.equal(badge.textContent, '有新版本 v1.12.0');
  assert.equal(dom.document.getElementById('copyUpdateCmdBtn').textContent, '复制升级命令');

  // 点击暂不提醒此版本后隐藏徽章并关闭弹窗
  await controller.dismiss();
  assert.equal(badge.hidden, true, 'dismissedVersion 匹配时必须隐藏徽章');
  assert.equal(dialog.open, false);

  // 无更新时隐藏徽章
  assert.equal(shouldShowUpdateBadge({ updateAvailable: false, latestVersion: '1.11.0', dismissedVersion: null }), false);
  assert.equal(shouldShowUpdateBadge({ updateAvailable: true, latestVersion: '1.12.0', dismissedVersion: '1.12.0' }), false);
  assert.equal(shouldShowUpdateBadge({ updateAvailable: true, latestVersion: '1.12.0', dismissedVersion: '1.11.5' }), true);
});

test('T-155: offline HTML export and Live Demo HTML never leak /api/update, /api/import, or create-managed', () => {
  const samplePlan = {
    project: 'Offline Isolation Check',
    milestones: [{ id: 'M1', name: 'Phase 1', due: '2026-12-30' }],
    tasks: [
      {
        id: 'T-1',
        title: 'Verify static export',
        owner: 'alice',
        milestone: 'M1',
        start: '2026-12-20',
        end: '2026-12-25',
        deps: [],
        status: 'doing',
        progress: 50,
        actualStart: '2026-12-20',
        actualEnd: null,
      },
    ],
  };
  const standaloneHtml = buildStandaloneHtml(
    { plan: samplePlan, today: '2026-12-25', exportedOn: '2026-12-25' },
    { locale: 'zh', theme: 'dark' },
  );
  const liveDemoHtml = buildLiveDemoHtml({ today: '2026-12-25', locale: 'en', theme: 'dark' });

  for (const [label, html] of [['buildStandaloneHtml', standaloneHtml], ['buildLiveDemoHtml', liveDemoHtml]]) {
    for (const forbidden of ['/api/update', '/api/import', 'create-managed']) {
      assert.ok(!html.includes(forbidden), `${label} 产物绝不能包含 ${forbidden}`);
    }
  }
});

// ======================== T-157 桌面启动器、两阶段升级与自动回退测试 ========================

function killPidTreeSyncLike(pid) {
  return new Promise((resolvePromise) => {
    if (!Number.isInteger(pid) || pid <= 0) {
      resolvePromise();
      return;
    }
    if (process.platform === 'win32') {
      execFile('taskkill', ['/T', '/F', '/PID', String(pid)], { windowsHide: true, timeout: 5000 }, () => resolvePromise());
      return;
    }
    try { process.kill(-pid, 'SIGKILL'); } catch {
      try { process.kill(pid, 'SIGKILL'); } catch { /* ignore */ }
    }
    resolvePromise();
  });
}

function runCliAsync(args, { env = process.env, cwd = resolve('.') } = {}) {
  return new Promise((resolvePromise) => {
    execFile(process.execPath, [resolve('bin/task-cockpit.mjs'), ...args], { cwd, env, windowsHide: true, timeout: 15_000 }, (err, stdout, stderr) => {
      resolvePromise({
        code: err ? (typeof err.code === 'number' ? err.code : 1) : 0,
        stdout: String(stdout || ''),
        stderr: String(stderr || ''),
      });
    });
  });
}

async function createVersionPackageCopy(destDir, version, { crashAfterMs = 0, fakeMetaVersion = null, startupDelayMs = 0 } = {}) {
  await mkdir(destDir, { recursive: true });
  for (const entry of ['bin', 'server', 'scripts', 'web', 'plan']) {
    if (entry === 'plan') {
      await mkdir(join(destDir, 'plan'), { recursive: true });
      await writeFile(join(destDir, 'plan', 'plan.template.md'), await readFile(resolve('plan/plan.template.md'), 'utf8'));
    } else {
      await cp(resolve(entry), join(destDir, entry), { recursive: true });
    }
  }
  const pkg = JSON.parse(await readFile(resolve('package.json'), 'utf8'));
  pkg.version = version;
  await writeFile(join(destDir, 'package.json'), `${JSON.stringify(pkg, null, 2)}\n`, 'utf8');

  if (crashAfterMs > 0 || fakeMetaVersion || startupDelayMs > 0) {
    const serverPath = join(destDir, 'server', 'server.mjs');
    let serverSrc = await readFile(serverPath, 'utf8');
    if (startupDelayMs > 0) {
      serverSrc = serverSrc.replace(/^(#![^\n]*\n)/, `$1await new Promise((done) => setTimeout(done, ${startupDelayMs}));\n`);
    }
    if (fakeMetaVersion) {
      serverSrc = serverSrc.replace('version: PACKAGE_VERSION,', `version: ${JSON.stringify(fakeMetaVersion)},`);
    }
    if (crashAfterMs > 0) {
      serverSrc += `\nsetTimeout(() => { process.exit(1); }, ${crashAfterMs});\n`;
    }
    await writeFile(serverPath, serverSrc, 'utf8');
  }
  return join(destDir, 'bin', 'task-cockpit.mjs');
}

async function createMockNpmCliScript(scriptPath, versionSourceMap) {
  const mapJson = JSON.stringify(versionSourceMap);
  const code = `
import { cpSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const SOURCES = ${mapJson};
const args = process.argv.slice(2);
if (args[0] !== 'install') {
  console.error('unexpected subcommand: ' + args[0]);
  process.exit(1);
}
const prefixIdx = args.indexOf('--prefix');
const slotDir = prefixIdx >= 0 ? args[prefixIdx + 1] : '';
const spec = args.find((a) => a.startsWith('task-cockpit@')) || '';
const version = spec.slice('task-cockpit@'.length);
const src = SOURCES[version];
if (!slotDir || !src) {
  console.error('unknown version or slotDir: ' + spec);
  process.exit(1);
}
const target = join(slotDir, 'node_modules', 'task-cockpit');
mkdirSync(target, { recursive: true });
cpSync(src, target, { recursive: true });
process.exit(0);
`;
  await writeFile(scriptPath, code, 'utf8');
  return scriptPath;
}

async function waitForHttpStatus(url, predicate, { timeoutMs = 10_000, intervalMs = 100 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let lastVal = null;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) {
        const body = await res.json();
        lastVal = body;
        if (predicate(body)) return body;
      }
    } catch {
      // 等待服务重启或启动
    }
    await delay(intervalMs);
  }
  throw new Error(`waitForHttpStatus timeout for ${url}; last=${JSON.stringify(lastVal)}`);
}

test('T-157: desktop --install / --status / --repair / --uninstall full lifecycle, Windows no-.vbs hardening & fallback, and projects/ preservation', async (t) => {
  const sandbox = await mkdtemp(join(tmpdir(), 'task-cockpit-desktop-cli-'));
  t.after(() => rm(sandbox, { recursive: true, force: true }));

  const managedRoot = join(sandbox, 'managed home 中文');
  const desktopDir = join(sandbox, '桌面 OneDrive');
  const userProjectDir = join(managedRoot, 'projects', 'demo-biz', 'plan');
  await mkdir(userProjectDir, { recursive: true });
  const userPlanPath = join(userProjectDir, 'plan.md');
  await writeFile(userPlanPath, await readFile(resolve('plan/plan.md'), 'utf8'), 'utf8');

  // 1) Windows 模式：不生成 .vbs、环境变量传参创建 .lnk、launch.cmd 写入绝对 execPath
  const capturedCalls = [];
  const winInstall = installDesktop({
    managedRoot,
    desktopDir,
    platform: 'win32',
    port: 5299,
    policy: 'daily',
    shortcutRunner: (ctx) => {
      capturedCalls.push(ctx);
      assert.equal(ctx.command, 'powershell.exe');
      assert.ok(ctx.args.includes('-NoProfile') && ctx.args.includes('-NonInteractive'));
      assert.equal(ctx.env.TC_LNK_PATH, join(desktopDir, '任务驾驶舱.lnk'));
      assert.equal(ctx.env.TC_TARGET_PATH, join(managedRoot, 'runtime', 'launch.cmd'));
      assert.equal(ctx.env.TC_WORK_DIR, managedRoot);
      writeFileSync(ctx.lnkPath, 'FAKE-LNK');
    },
  });
  assert.equal(winInstall.port, 5299);
  assert.equal(winInstall.policy, 'daily');
  assert.equal(winInstall.shortcutMode, 'lnk');
  assert.equal(winInstall.shortcutPath, join(desktopDir, '任务驾驶舱.lnk'));
  assert.equal(capturedCalls.length, 1);

  const launchCmd = await readFile(join(managedRoot, 'runtime', 'launch.cmd'), 'utf8');
  assert.ok(launchCmd.includes(process.execPath), 'launch.cmd 必须写入安装时 process.execPath 绝对路径');
  assert.ok(launchCmd.includes('start "" /min'), '默认模式应使用 start "" /min 静默拉起');
  assert.ok(!launchCmd.toLowerCase().includes('.vbs'), 'Windows 启动脚本绝不能引用 .vbs');

  // 检查桌面目录与 runtime 目录均无 .vbs 文件
  for (const dir of [desktopDir, join(managedRoot, 'runtime')]) {
    const files = await readdir(dir);
    assert.ok(!files.some((f) => f.toLowerCase().endsWith('.vbs')), `${dir} 严禁生成 .vbs 文件`);
  }

  // 2) PowerShell 被组策略禁用时自动降级生成可双击的 桌面/任务驾驶舱.cmd
  const fallbackDesktop = join(sandbox, 'desktop-fallback');
  const fallbackRes = installDesktop({
    managedRoot,
    desktopDir: fallbackDesktop,
    platform: 'win32',
    port: 5299,
    consoleMode: true,
    shortcutRunner: () => { throw new Error('PowerShell disabled by GPO'); },
  });
  assert.equal(fallbackRes.shortcutMode, 'cmd-fallback');
  assert.equal(fallbackRes.shortcutPath, join(fallbackDesktop, '任务驾驶舱.cmd'));
  assert.equal(existsSync(fallbackRes.shortcutPath), true);
  const consoleLaunch = await readFile(join(managedRoot, 'runtime', 'launch.cmd'), 'utf8');
  assert.ok(consoleLaunch.includes('--console'), '--console 模式应保留前台命令行窗口');

  if (process.platform === 'win32') {
    const runtimeDir = join(managedRoot, 'runtime');
    await writeFile(join(runtimeDir, 'supervisor.mjs'), 'console.log(process.env.TASK_COCKPIT_HOME);', 'utf8');
    const launch = () => new Promise((done, fail) => {
      execFile('cmd.exe', ['/d', '/c', 'launch.cmd'], { cwd: runtimeDir, windowsHide: true, timeout: 10_000 },
        (error, stdout, stderr) => error ? fail(new Error(stderr || error.message)) : done(stdout.trim()));
    });
    assert.equal(await launch(), managedRoot);
    await writeFile(join(runtimeDir, 'launch.cmd'), consoleLaunch.replace(process.execPath, join(runtimeDir, 'missing-node.exe')), 'utf8');
    assert.equal(await launch(), managedRoot, 'The launcher must fall back to Node on PATH');
  }

  // 3) macOS 与 Linux 快捷方式生成检查
  const macDesktop = join(sandbox, 'mac-desktop');
  const macRes = installDesktop({
    managedRoot: join(sandbox, 'mac-home'),
    desktopDir: macDesktop,
    platform: 'darwin',
    port: 5199,
  });
  assert.equal(macRes.shortcutMode, 'command');
  const macScript = await readFile(macRes.shortcutPath, 'utf8');
  assert.ok(macScript.includes(process.execPath));
  assert.ok(macScript.includes('/opt/homebrew/bin/node'));
  assert.ok(macScript.includes('osascript'));

  const linuxDesktop = join(sandbox, 'linux-desktop');
  const linuxRes = installDesktop({
    managedRoot: join(sandbox, 'linux-home'),
    desktopDir: linuxDesktop,
    platform: 'linux',
    port: 5199,
  });
  assert.equal(linuxRes.shortcutMode, 'desktop');
  const desktopFile = await readFile(linuxRes.shortcutPath, 'utf8');
  assert.ok(desktopFile.includes('[Desktop Entry]'));

  // 4) --repair：模拟损坏的 supervisor.mjs、卡死的 candidate* 与死进程的僵尸 upgrade.lock
  const paths = getRuntimePaths(managedRoot);
  await writeFile(paths.supervisorPath, '// corrupted supervisor', 'utf8');
  const curBefore = readCurrentMeta(managedRoot);
  await writeFile(
    paths.currentPath,
    JSON.stringify({
      ...curBefore,
      candidateVersion: '9.9.9',
      candidateEntry: '/nonexistent/entry.mjs',
      candidateAttempts: 1,
    }, null, 2),
  );
  await mkdir(paths.upgradeLockDir, { recursive: true });
  await writeFile(
    join(paths.upgradeLockDir, 'owner.json'),
    JSON.stringify({ holderId: '00000000-0000-4000-8000-000000000001', pid: 9999999, acquiredAt: '2020-01-01T00:00:00.000Z' }),
  );

  const repaired = repairDesktop({
    managedRoot,
    desktopDir: fallbackDesktop,
    platform: 'win32',
    shortcutRunner: () => { throw new Error('use fallback'); },
  });
  assert.equal(repaired.ok, true);
  assert.equal(repaired.repaired.supervisorRewritten, true);
  assert.equal(repaired.repaired.candidateCleared, true);
  assert.equal(repaired.repaired.lockCleaned, true);
  assert.equal(existsSync(paths.upgradeLockDir), false, '--repair 必须清理僵尸 upgrade.lock');

  const curAfterRepair = readCurrentMeta(managedRoot);
  assert.equal(curAfterRepair.candidateVersion, null);
  assert.equal(curAfterRepair.candidateEntry, null);
  assert.equal(curAfterRepair.candidateAttempts, 0);
  assert.equal(curAfterRepair.currentVersion, curBefore.currentVersion, '--repair 必须保留 currentVersion');
  const rewrittenSup = await readFile(paths.supervisorPath, 'utf8');
  assert.ok(rewrittenSup.includes('SUPERVISOR_SCHEMA_VERSION'), '--repair 必须重写有效 supervisor.mjs');
  assert.equal(existsSync(userPlanPath), true, '--repair 必须保留 projects/ 数据');

  // 5) 真实 CLI 进程执行 desktop --install / --status / --repair / --uninstall 与 --help
  const cliRoot = join(sandbox, 'cli-managed');
  const cliDesktop = join(sandbox, 'cli-desktop 空格中文');
  const cliProjectPlan = join(cliRoot, 'projects', 'keep-me', 'plan', 'plan.md');
  await mkdir(join(cliRoot, 'projects', 'keep-me', 'plan'), { recursive: true });
  await writeFile(cliProjectPlan, await readFile(resolve('plan/plan.md'), 'utf8'), 'utf8');
  const cliEnv = { ...process.env, TASK_COCKPIT_HOME: cliRoot };

  const helpZh = await runCliAsync(['--help'], { env: cliEnv });
  assert.equal(helpZh.code, 0);
  assert.ok(helpZh.stdout.includes('desktop'));
  assert.ok(helpZh.stdout.includes('--repair'));

  const helpEn = await runCliAsync(['--help', '--lang', 'en'], { env: cliEnv });
  assert.equal(helpEn.code, 0);
  assert.ok(helpEn.stdout.includes('desktop'));
  assert.ok(helpEn.stdout.includes('--repair'));

  const cliInst = await runCliAsync(['desktop', '--install', '--port', '5311', '--policy', 'weekly', '--desktop-dir', cliDesktop, '--json'], { env: cliEnv });
  assert.equal(cliInst.code, 0, cliInst.stderr);
  const cliInstJson = JSON.parse(cliInst.stdout);
  assert.equal(cliInstJson.ok, true);
  assert.equal(cliInstJson.port, 5311);
  assert.equal(existsSync(cliInstJson.shortcutPath), true, '真机应成功创建桌面快捷入口');

  const cliSt = await runCliAsync(['desktop', '--status', '--desktop-dir', cliDesktop, '--json'], { env: cliEnv });
  assert.equal(cliSt.code, 0);
  const cliStJson = JSON.parse(cliSt.stdout);
  assert.equal(cliStJson.installed, true);
  assert.equal(cliStJson.projectCount, 1);

  const cliUninst = await runCliAsync(['desktop', '--uninstall', '--desktop-dir', cliDesktop, '--json'], { env: cliEnv });
  assert.equal(cliUninst.code, 0);
  const cliUninstJson = JSON.parse(cliUninst.stdout);
  assert.equal(cliUninstJson.ok, true);
  assert.equal(cliUninstJson.projectsPreserved, true);
  assert.equal(existsSync(join(cliRoot, 'runtime')), false, '--uninstall 必须删除 runtime/');
  assert.equal(existsSync(join(cliRoot, 'update-state.json')), false, '--uninstall 必须删除 update-state.json');
  assert.equal(existsSync(cliInstJson.shortcutPath), false, '--uninstall 必须移除桌面入口');
  assert.equal(existsSync(cliProjectPlan), true, '--uninstall 严禁删除 projects/ 中用户计划数据');

  // 确认 uninstallDesktop 同样保留 projects/
  const uninst = uninstallDesktop({ managedRoot, desktopDir: fallbackDesktop, platform: 'win32' });
  assert.equal(uninst.projectsPreserved, true);
  assert.equal(existsSync(userPlanPath), true);
});

test('T-157: fixed-port single-instance reuse verifies managed flag, configRootFingerprint, and instanceId strictly', async (t) => {
  const sandbox = await mkdtemp(join(tmpdir(), 'task-cockpit-single-inst-'));
  const managedA = join(sandbox, 'managed-a');
  let supA = null;
  t.after(async () => {
    const inst = readInstanceMeta(managedA);
    if (inst?.pid) await killPidTreeSyncLike(inst.pid);
    if (supA?.pid) await killPidTreeSyncLike(supA.pid);
    if (supA && supA.exitCode === null && supA.signalCode === null) {
      await Promise.race([new Promise((done) => supA.once('exit', done)), delay(2000)]);
    }
    await rm(sandbox, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  const managedB = join(sandbox, 'managed-b');
  const desktopA = join(sandbox, 'desktop-a');
  const desktopB = join(sandbox, 'desktop-b');
  const fixedPort = await getFreePort();

  const v1Entry = await createVersionPackageCopy(join(sandbox, 'pkg-v1'), '1.90.0');
  installDesktop({
    managedRoot: managedA,
    desktopDir: desktopA,
    port: fixedPort,
    currentVersion: '1.90.0',
    currentEntry: v1Entry,
    shortcutRunner: () => { throw new Error('skip lnk'); },
  });
  installDesktop({
    managedRoot: managedB,
    desktopDir: desktopB,
    port: fixedPort,
    currentVersion: '1.90.0',
    currentEntry: v1Entry,
    shortcutRunner: () => { throw new Error('skip lnk'); },
  });

  supA = spawn(process.execPath, [getRuntimePaths(managedA).supervisorPath, '--no-open'], {
    cwd: managedA,
    env: {
      ...process.env,
      TASK_COCKPIT_HOME: managedA,
      TASK_COCKPIT_NO_OPEN: '1',
      TASK_COCKPIT_SUPERVISOR_PROBE_MS: '8000',
      TASK_COCKPIT_SUPERVISOR_STABLE_MS: '500',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const base = `http://127.0.0.1:${fixedPort}`;
  await waitForHttpStatus(`${base}/api/update/status`, (st) => st.managed === true && st.currentVersion === '1.90.0');
  // 等待 instance.json 落盘
  for (let i = 0; i < 30 && !readInstanceMeta(managedA)?.instanceId; i += 1) await delay(50);
  const instA = readInstanceMeta(managedA);
  assert.ok(instA?.instanceId, 'instance.json 必须记录 instanceId');

  // 1) 同一个 managedRoot 再次启动 supervisor：校验通过并复用已有实例，立即退出 0
  const reuseResult = await new Promise((resolvePromise) => {
    execFile(
      process.execPath,
      [getRuntimePaths(managedA).supervisorPath, '--no-open'],
      { cwd: managedA, env: { ...process.env, TASK_COCKPIT_HOME: managedA, TASK_COCKPIT_NO_OPEN: '1' }, windowsHide: true, timeout: 8000 },
      (err, stdout, stderr) => resolvePromise({ code: err ? (err.code ?? 1) : 0, stdout: String(stdout), stderr: String(stderr) }),
    );
  });
  assert.equal(reuseResult.code, 0, `同托管实例应成功复用: ${reuseResult.stderr}`);
  assert.match(reuseResult.stdout, /REUSED_EXISTING_INSTANCE/);

  // 2) 不同 managedRoot（不同 configRootFingerprint）占用同端口：严禁误复用，返回非零退出码
  const diffRootResult = await new Promise((resolvePromise) => {
    execFile(
      process.execPath,
      [getRuntimePaths(managedB).supervisorPath, '--no-open'],
      { cwd: managedB, env: { ...process.env, TASK_COCKPIT_HOME: managedB, TASK_COCKPIT_NO_OPEN: '1' }, windowsHide: true, timeout: 8000 },
      (err, stdout, stderr) => resolvePromise({ code: err ? (err.code ?? 1) : 0, stdout: String(stdout), stderr: String(stderr) }),
    );
  });
  assert.notEqual(diffRootResult.code, 0, '不同 configRootFingerprint 绝不能误复用');
  assert.match(diffRootResult.stderr, /PORT_OCCUPIED_BY_OTHER_INSTANCE/);

  // 3) 端口上运行普通非托管开发服务（TASK_COCKPIT_MANAGED=0）：绝不误复用
  const devSrv = await startTestServer(t, { demoMode: false });
  const managedDevCheck = join(sandbox, 'managed-dev-check');
  installDesktop({
    managedRoot: managedDevCheck,
    desktopDir: join(sandbox, 'desktop-dev-check'),
    port: devSrv.port,
    currentVersion: '1.90.0',
    currentEntry: v1Entry,
    shortcutRunner: () => { throw new Error('skip lnk'); },
  });
  const nonManagedResult = await new Promise((resolvePromise) => {
    execFile(
      process.execPath,
      [getRuntimePaths(managedDevCheck).supervisorPath, '--no-open'],
      { cwd: managedDevCheck, env: { ...process.env, TASK_COCKPIT_HOME: managedDevCheck, TASK_COCKPIT_NO_OPEN: '1' }, windowsHide: true, timeout: 8000 },
      (err, stdout, stderr) => resolvePromise({ code: err ? (err.code ?? 1) : 0, stdout: String(stdout), stderr: String(stderr) }),
    );
  });
  assert.notEqual(nonManagedResult.code, 0, '非托管 npx task-cockpit 实例绝不能被误复用');
  assert.match(nonManagedResult.stderr, /PORT_OCCUPIED_BY_OTHER_INSTANCE/);
});

test('T-157: POST /api/update/apply enforces demoMode 403, non-managed 409, upgrade.lock 409, and zero-interruption on install/self-check failure', async (t) => {
  const registry = await startMockRegistry(t, (_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ name: 'task-cockpit', version: '99.2.0' }));
  });

  // 1) demoMode -> 403 DEMO_READ_ONLY
  const demoSrv = await startTestServer(t, { demoMode: true, registryUrl: registry.url });
  const demoApply = await fetch(`${demoSrv.base}/api/update/apply`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  });
  assert.equal(demoApply.status, 403);
  assert.equal((await demoApply.json()).code, 'DEMO_READ_ONLY');

  // 2) 非托管启动 -> 409 MANUAL_UPGRADE_REQUIRED（含 installGuide），且非 JSON 返回 415
  const normalSrv = await startTestServer(t, { demoMode: false, registryUrl: registry.url });
  const badCt = await fetch(`${normalSrv.base}/api/update/apply`, {
    method: 'POST',
    headers: { 'content-type': 'text/plain' },
    body: '{}',
  });
  assert.equal(badCt.status, 415);

  const nonManagedApply = await fetch(`${normalSrv.base}/api/update/apply`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  });
  assert.equal(nonManagedApply.status, 409);
  const nonManagedBody = await nonManagedApply.json();
  assert.equal(nonManagedBody.code, 'MANUAL_UPGRADE_REQUIRED');
  assert.equal(nonManagedBody.installGuide, 'npm install -g task-cockpit@latest');

  // 3) 托管服务下的并发锁 409、自检失败零中断、以及 deadOwner 僵尸锁自动回收
  const managedRoot = await mkdtemp(join(tmpdir(), 'task-cockpit-apply-unit-'));
  let managedChild = null;
  let srvRoot = null;
  t.after(async () => {
    if (managedChild?.pid) {
      await killPidTreeSyncLike(managedChild.pid);
      if (managedChild.exitCode === null && managedChild.signalCode === null) {
        await Promise.race([new Promise((done) => managedChild.once('exit', done)), delay(2000)]);
      }
    }
    if (srvRoot) await rm(srvRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    await rm(managedRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  await writeFile(
    join(managedRoot, 'update-state.json'),
    JSON.stringify({ policy: 'weekly', checkIntervalHours: 168, latestVersion: '2.0.0' }),
  );
  installDesktop({
    managedRoot,
    desktopDir: join(managedRoot, 'desk'),
    currentVersion: '1.11.0',
    shortcutRunner: () => { throw new Error('skip'); },
  });

  // 3a) 无可用更新返回 409 NO_UPDATE_AVAILABLE
  const svcNoUpd = createUpdateService({ currentVersion: '2.0.0', managed: true, managedRoot });
  t.after(() => svcNoUpd.stop());
  await assert.rejects(
    () => svcNoUpd.applyUpdate(),
    (err) => err.status === 409 && err.code === 'NO_UPDATE_AVAILABLE',
  );

  // 3b) 活跃锁占用返回 409 UPGRADE_IN_PROGRESS
  const heldLock = acquireUpgradeLock(managedRoot);
  const svcLocked = createUpdateService({ currentVersion: '1.11.0', managed: true, managedRoot });
  t.after(() => svcLocked.stop());
  await assert.rejects(
    () => svcLocked.applyUpdate(),
    (err) => err.status === 409 && err.code === 'UPGRADE_IN_PROGRESS',
  );
  releaseUpgradeLock(heldLock);

  // 3c) 自检返回错误版本 -> 抛 502 SELF_CHECK_FAILED，清理本次 slotDir，不修改 current.json
  const svcBadCheck = createUpdateService({
    currentVersion: '1.11.0',
    managed: true,
    managedRoot,
    installRunner: async ({ slotDir }) => {
      const binDir = join(slotDir, 'node_modules', 'task-cockpit', 'bin');
      await mkdir(binDir, { recursive: true });
      await writeFile(join(binDir, 'task-cockpit.mjs'), 'console.log("0.0.1-wrong");\n', 'utf8');
    },
  });
  t.after(() => svcBadCheck.stop());
  await assert.rejects(
    () => svcBadCheck.applyUpdate(),
    (err) => err.status === 502 && err.code === 'SELF_CHECK_FAILED',
  );
  const metaAfterFail = readCurrentMeta(managedRoot);
  assert.equal(metaAfterFail.currentVersion, '1.11.0');
  assert.equal(metaAfterFail.candidateVersion, null);
  const leftoverSlots = await readdir(getRuntimePaths(managedRoot).versionsDir);
  assert.equal(leftoverSlots.length, 0, '自检失败应清理本次隔离槽');

  // 3d) 安装超时的进程树终止（npmTimeoutMs）与死锁回收验证
  const hangScript = join(managedRoot, 'hang-npm.mjs');
  await writeFile(hangScript, 'setInterval(() => {}, 1000);\n', 'utf8');
  const svcTimeout = createUpdateService({
    currentVersion: '1.11.0',
    managed: true,
    managedRoot,
    npmCliPath: hangScript,
    npmTimeoutMs: 250,
    staleLockMs: 500,
  });
  t.after(() => svcTimeout.stop());
  await assert.rejects(
    () => svcTimeout.applyUpdate(),
    (err) => err.status === 502 && err.code === 'INSTALL_TIMEOUT',
  );
  assert.equal(existsSync(getRuntimePaths(managedRoot).upgradeLockDir), false, '超时失败后必须释放 upgrade.lock');

  // 3e) 真实托管 HTTP 服务在安装失败后继续无中断提供服务
  const failNpmCli = join(managedRoot, 'fail-npm.mjs');
  await writeFile(failNpmCli, 'console.error("simulated registry failure"); process.exit(1);\n', 'utf8');
  srvRoot = await mkdtemp(join(tmpdir(), 'task-cockpit-managed-fail-srv-'));
  for (const entry of ['server', 'scripts', 'web', 'package.json']) {
    await cp(resolve(entry), join(srvRoot, entry), { recursive: true });
  }
  await mkdir(join(srvRoot, 'plan'), { recursive: true });
  await writeFile(join(srvRoot, 'plan', 'plan.md'), await readFile(resolve('plan/plan.md'), 'utf8'));
  const failPort = await getFreePort();
  managedChild = spawn(process.execPath, ['server/server.mjs'], {
    cwd: srvRoot,
    env: {
      ...process.env,
      PORT: String(failPort),
      TASK_COCKPIT_HOME: managedRoot,
      TASK_COCKPIT_PROJECT_ROOT: join(managedRoot, 'projects'),
      TASK_COCKPIT_MANAGED: '1',
      TASK_COCKPIT_REGISTRY: registry.url,
      npm_execpath: failNpmCli,
    },
  });
  const mBase = `http://127.0.0.1:${failPort}`;
  const mStatus = await waitForHttpStatus(`${mBase}/api/update/status`, (st) => st.canApplyInApp === true);
  assert.equal(mStatus.managed, true);
  assert.equal(mStatus.canApplyInApp, true);
  await fetch(`${mBase}/api/update/check`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  const failApply = await fetch(`${mBase}/api/update/apply`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  });
  assert.equal(failApply.status, 502);
  assert.equal((await failApply.json()).code, 'INSTALL_FAILED');
  // 旧版服务依然零中断正常响应
  const metaStillAlive = await fetch(`${mBase}/api/meta`);
  assert.equal(metaStillAlive.status, 200);
});

test('T-157: real subprocess supervisor E2E — v1->v2->v3 double upgrade + GC preserves projects/ & workspaces.json, and bad v4/v5 auto-rollback', async (t) => {
  const sandbox = await mkdtemp(join(tmpdir(), 'task-cockpit-sup-e2e-'));
  const managedRoot = join(sandbox, '托管项目 managed home');
  const windows = process.platform === 'win32';
  let supervisorChild = null;
  let slotHolder = null;
  t.after(async () => {
    if (slotHolder && slotHolder.exitCode === null && slotHolder.signalCode === null) {
      const exited = new Promise((done) => slotHolder.once('exit', done));
      slotHolder.kill();
      await exited;
    }
    const inst = readInstanceMeta(managedRoot);
    if (inst?.pid) await killPidTreeSyncLike(inst.pid);
    if (supervisorChild?.pid) await killPidTreeSyncLike(supervisorChild.pid);
    if (supervisorChild && supervisorChild.exitCode === null && supervisorChild.signalCode === null) {
      await Promise.race([new Promise((done) => supervisorChild.once('exit', done)), delay(2000)]);
    }
    await rm(sandbox, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  const desktopDir = join(sandbox, 'desktop');
  const fixedPort = await getFreePort();

  // 准备 5 个真实可运行的隔离版本快照：v1 -> v2 -> v3（健康），v4（稳态窗口崩溃），v5（/api/meta 版本不匹配）
  const v1Dir = join(sandbox, 'pkgs', '1.99.1');
  const v2Dir = join(sandbox, 'pkgs', '1.99.2');
  const v3Dir = join(sandbox, 'pkgs', '1.99.3');
  const v4BadCrashDir = join(sandbox, 'pkgs', '1.99.4');
  const v5BadMetaDir = join(sandbox, 'pkgs', '1.99.5');

  const v1Entry = await createVersionPackageCopy(v1Dir, '1.99.1');
  await createVersionPackageCopy(v2Dir, '1.99.2', { startupDelayMs: windows ? 11_000 : 0 });
  await createVersionPackageCopy(v3Dir, '1.99.3');
  await createVersionPackageCopy(v4BadCrashDir, '1.99.4', { crashAfterMs: 220 });
  await createVersionPackageCopy(v5BadMetaDir, '1.99.5', { fakeMetaVersion: '0.0.0-mismatch' });

  const mockNpmCli = await createMockNpmCliScript(join(sandbox, 'mock-npm-cli.mjs'), {
    '1.99.2': v2Dir,
    '1.99.3': v3Dir,
    '1.99.4': v4BadCrashDir,
    '1.99.5': v5BadMetaDir,
  });

  let advertisedVersion = '1.99.1';
  const registry = await startMockRegistry(t, (_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ name: 'task-cockpit', version: advertisedVersion }));
  });

  installDesktop({
    managedRoot,
    desktopDir,
    port: fixedPort,
    policy: 'manual',
    currentVersion: '1.99.1',
    currentEntry: v1Entry,
    shortcutRunner: () => { throw new Error('skip lnk'); },
  });

  // 预先放 3 个历史空版本槽，验证 GC 保留 current + previous + 最近 2 个非运行槽并清理最老的槽
  const versionsDir = getRuntimePaths(managedRoot).versionsDir;
  const oldSlotA = join(versionsDir, '1.0.0-ancient');
  const oldSlotB = join(versionsDir, '1.0.1-older');
  const oldSlotC = join(versionsDir, '1.0.2-recent');
  await mkdir(oldSlotA, { recursive: true });
  await mkdir(oldSlotB, { recursive: true });
  await mkdir(oldSlotC, { recursive: true });
  await utimes(oldSlotA, new Date('2025-01-01T00:00:00Z'), new Date('2025-01-01T00:00:00Z'));
  await utimes(oldSlotB, new Date('2025-06-01T00:00:00Z'), new Date('2025-06-01T00:00:00Z'));
  await utimes(oldSlotC, new Date('2025-12-01T00:00:00Z'), new Date('2025-12-01T00:00:00Z'));

  if (windows) {
    // Windows keeps a process's working directory open without delete sharing.
    slotHolder = spawn(process.execPath, ['-e', 'process.send("ready"); setInterval(() => {}, 1000)'], {
      cwd: oldSlotA,
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      windowsHide: true,
    });
    await new Promise((done, fail) => {
      slotHolder.once('message', done);
      slotHolder.once('error', fail);
    });
    await assert.rejects(rm(oldSlotA, { recursive: true, force: true }), { code: /^(EBUSY|EPERM|EACCES)$/ });
  }

  supervisorChild = spawn(process.execPath, [getRuntimePaths(managedRoot).supervisorPath, '--no-open'], {
    cwd: managedRoot,
    env: {
      ...process.env,
      TASK_COCKPIT_HOME: managedRoot,
      TASK_COCKPIT_NO_OPEN: '1',
      TASK_COCKPIT_REGISTRY: registry.url,
      TASK_COCKPIT_SUPERVISOR_PROBE_MS: windows ? '30000' : '3500',
      TASK_COCKPIT_SUPERVISOR_STABLE_MS: '800',
      npm_execpath: mockNpmCli,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const base = `http://127.0.0.1:${fixedPort}`;

  // 1) v1.99.1 上线并在 projects/ 创建托管业务计划
  await waitForHttpStatus(`${base}/api/meta`, (m) => m.version === '1.99.1');
  const createProjRes = await fetch(`${base}/api/projects/create-managed`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: '2027 业务发射计划', starter: 'blank', startDate: '2026-12-28' }),
  });
  assert.equal(createProjRes.status, 200);
  const createdProj = await createProjRes.json();
  assert.equal(createdProj.ok, true);
  const slug = createdProj.project.id;
  assert.ok(existsSync(createdProj.planPath), '托管计划应落盘在 managedRoot/projects/');
  assert.ok(createdProj.planPath.includes(join('projects', slug)));

  // 连接 SSE 验证 upgrade apply 会广播 event: update-pending
  const sseChunks = [];
  const sseAbort = new AbortController();
  const sseReq = httpRequest({ hostname: '127.0.0.1', port: fixedPort, path: `/api/events?project=${encodeURIComponent(slug)}`, method: 'GET', signal: sseAbort.signal }, (res) => {
    res.setEncoding('utf8');
    res.on('data', (chunk) => sseChunks.push(chunk));
  });
  sseReq.on('error', () => {});
  sseReq.end();
  await delay(150);

  // 2) 第一次升级：v1.99.1 -> v1.99.2
  advertisedVersion = '1.99.2';
  const chk2 = await (await fetch(`${base}/api/update/check`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).json();
  assert.equal(chk2.latestVersion, '1.99.2');
  const apply2Res = await fetch(`${base}/api/update/apply`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.equal(apply2Res.status, 202);
  const apply2 = await apply2Res.json();
  assert.deepEqual(apply2, { ok: true, state: 'restarting', targetVersion: '1.99.2' });

  await waitForHttpStatus(`${base}/api/meta`, (m) => m.version === '1.99.2', { timeoutMs: windows ? 35_000 : 12_000 });
  sseAbort.abort();
  assert.ok(sseChunks.join('').includes('event: update-pending'), '升级重启前应向 SSE 广播 update-pending');

  // 等待稳定观测期满并提升 currentVersion=1.99.2
  for (let i = 0; i < 40; i += 1) {
    const cur = readCurrentMeta(managedRoot);
    if (cur?.currentVersion === '1.99.2' && cur.candidateVersion === null) break;
    await delay(100);
  }
  const curAfterV2 = readCurrentMeta(managedRoot);
  assert.equal(curAfterV2.currentVersion, '1.99.2');
  assert.equal(curAfterV2.previousVersion, '1.99.1');
  assert.equal(curAfterV2.candidateVersion, null);
  assert.ok(curAfterV2.verifiedAt);
  if (slotHolder) {
    assert.ok(existsSync(oldSlotA), 'GC must leave a busy slot in place while the upgraded service stays online');
    const exited = new Promise((done) => slotHolder.once('exit', done));
    slotHolder.kill();
    await exited;
  }

  // 3) 第二次升级：v1.99.2 -> v1.99.3 并验证 GC 清理最老槽且 projects/ 与 workspaces.json 100% 完整可读（B1 强制验收）
  advertisedVersion = '1.99.3';
  const chk3 = await (await fetch(`${base}/api/update/check`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).json();
  assert.equal(chk3.latestVersion, '1.99.3');
  const apply3Res = await fetch(`${base}/api/update/apply`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.equal(apply3Res.status, 202);

  await waitForHttpStatus(`${base}/api/meta`, (m) => m.version === '1.99.3', { timeoutMs: 12_000 });
  for (let i = 0; i < 40; i += 1) {
    const cur = readCurrentMeta(managedRoot);
    if (cur?.currentVersion === '1.99.3' && cur.candidateVersion === null) break;
    await delay(100);
  }
  const curAfterV3 = readCurrentMeta(managedRoot);
  assert.equal(curAfterV3.currentVersion, '1.99.3');
  assert.equal(curAfterV3.previousVersion, '1.99.2');
  assert.equal(existsSync(oldSlotA), false, 'GC 应清理超出保留数量的最老非运行槽');
  assert.equal(existsSync(oldSlotB), true, 'GC 应保留最近 2 个非运行槽');
  assert.equal(existsSync(oldSlotC), true, 'GC 应保留最近 2 个非运行槽');

  // B1 强制验收：两次升级 + GC 后 workspaces.json 全部 planPath 与托管计划仍 100% 可读无损
  const wsRegistry = JSON.parse(await readFile(join(managedRoot, 'plan', 'workspaces.json'), 'utf8'));
  const managedEntry = wsRegistry.projects.find((p) => p.id === slug);
  assert.ok(managedEntry, 'workspaces.json 中必须完整保留已创建托管项目');
  assert.equal(existsSync(managedEntry.planPath), true, '托管项目 planPath 文件必须存在');
  const planAfterDoubleUpgrade = await (await fetch(`${base}/api/plan?project=${encodeURIComponent(slug)}`)).json();
  assert.equal(planAfterDoubleUpgrade.data.project, '2027 业务发射计划');
  assert.deepEqual(planAfterDoubleUpgrade.errors, []);

  // 4) B2 强制验收 A：升级到稳定观测期内崩溃的坏 v1.99.4 -> 自动回退到 v1.99.3 并记录 lastRollback
  advertisedVersion = '1.99.4';
  await fetch(`${base}/api/update/check`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  const apply4Res = await fetch(`${base}/api/update/apply`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.equal(apply4Res.status, 202);

  const stAfterCrashRollback = await waitForHttpStatus(
    `${base}/api/update/status`,
    (st) => st.currentVersion === '1.99.3' && st.lastRollback?.fromVersion === '1.99.4' && st.candidateVersion === null,
    { timeoutMs: 12_000 },
  );
  assert.equal(stAfterCrashRollback.lastRollback.toVersion, '1.99.3');
  assert.match(stAfterCrashRollback.lastRollback.reason, /stability_window|exited_before_ready/);

  // 5) B2 强制验收 B：升级到 /api/meta 版本不匹配的坏 v1.99.5 -> 探活失败自动回退到 v1.99.3
  advertisedVersion = '1.99.5';
  await fetch(`${base}/api/update/check`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  const apply5Res = await fetch(`${base}/api/update/apply`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.equal(apply5Res.status, 202);

  const stAfterProbeRollback = await waitForHttpStatus(
    `${base}/api/update/status`,
    (st) => st.currentVersion === '1.99.3' && st.lastRollback?.fromVersion === '1.99.5' && st.candidateVersion === null,
    { timeoutMs: windows ? 40_000 : 12_000 },
  );
  assert.equal(stAfterProbeRollback.lastRollback.toVersion, '1.99.3');
  assert.match(stAfterProbeRollback.lastRollback.reason, /health_probe_timeout_or_version_mismatch/);

  // 回退后用户计划依然 100% 正常可读
  const planAfterRollback = await (await fetch(`${base}/api/plan?project=${encodeURIComponent(slug)}`)).json();
  assert.equal(planAfterRollback.data.project, '2027 业务发射计划');
});

test('T-157: frontend desktop-update one-click upgrade, dirty-draft guard, SSE pending hook, restart polling, rollback notice, and zh/en cleanliness', async (t) => {
  t.after(() => setLocale('zh'));
  setLocale('zh');

  const dom = createMockDom({ protocol: 'http:' });
  const storageMap = new Map();
  const mockStorage = {
    getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
    setItem: (k, v) => storageMap.set(k, String(v)),
  };

  let dirty = true;
  let applyCalls = 0;
  let reloadCalls = 0;
  let pendingPayloads = [];
  let rollbackNotices = [];
  let pollStep = 0;
  let scenario = 'upgrade-success';

  let mockStatus = {
    ok: true,
    currentVersion: '1.11.0',
    latestVersion: '1.12.0',
    updateAvailable: true,
    managed: true,
    canApplyInApp: true,
    dismissedVersion: null,
    lastError: null,
    lastRollback: null,
    candidateVersion: null,
    releaseUrl: 'https://github.com/guiqingle520/task-orchestration/releases/tag/v1.12.0',
    installGuide: 'npm install -g task-cockpit@latest',
  };

  const ctrl = installDesktopUpdate({
    controlsHost: dom.controlsHost,
    document: dom.document,
    isStaticOrDemo: () => false,
    isDraftDirty: () => dirty,
    onUpdatePending: (payload) => pendingPayloads.push(payload),
    onRollbackNotice: (rb, msg) => rollbackNotices.push({ rb, msg }),
    storage: mockStorage,
    reloadPage: () => { reloadCalls += 1; },
    pollIntervalMs: 15,
    pollTimeoutMs: 2000,
    fetchImpl: async (url, init) => {
      if (url === '/api/update/apply' && init?.method === 'POST') {
        applyCalls += 1;
        pollStep = 0;
        return {
          ok: true,
          status: 202,
          json: async () => ({ ok: true, state: 'restarting', targetVersion: '1.12.0' }),
        };
      }
      if (url === '/api/update/status') {
        if (applyCalls > 0) {
          pollStep += 1;
          if (pollStep === 1) throw new Error('ECONNREFUSED restarting');
          if (scenario === 'upgrade-success') {
            return {
              ok: true,
              status: 200,
              json: async () => ({ ...mockStatus, currentVersion: '1.12.0', updateAvailable: false }),
            };
          }
          if (scenario === 'rollback') {
            return {
              ok: true,
              status: 200,
              json: async () => ({
                ...mockStatus,
                currentVersion: '1.11.0',
                candidateVersion: null,
                lastRollback: {
                  fromVersion: '1.12.0',
                  toVersion: '1.11.0',
                  reason: 'health_probe_timeout',
                  at: '2026-12-28T10:00:00.000Z',
                },
              }),
            };
          }
        }
        return { ok: true, status: 200, json: async () => mockStatus };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    },
  });
  t.after(() => ctrl.destroy());
  await ctrl.ready;

  // 1) 托管模式下展示「一键升级并重启」并隐藏命令行指导框
  const applyBtn = dom.document.getElementById('applyUpdateNowBtn');
  assert.ok(applyBtn);
  assert.equal(applyBtn.hidden, false);
  assert.equal(applyBtn.textContent, '一键升级并重启');
  assert.equal(dom.document.getElementById('updateInstallGuideBox').hidden, true);
  assert.equal(dom.document.getElementById('updateManagedBox').hidden, false);

  // 2) 脏草稿阻断升级，不调用 /api/update/apply
  ctrl.openDialog();
  const blocked = await ctrl.applyUpdate();
  assert.equal(blocked.blocked, 'dirty-draft');
  assert.equal(applyCalls, 0);
  assert.equal(
    dom.document.getElementById('updateDialogStatus').textContent,
    '检测到未保存排期草稿，请先保存或还原后再升级',
  );

  // 3) SSE update-pending 触发回调
  ctrl.handleUpdatePending({ targetVersion: '1.12.0' });
  assert.deepEqual(pendingPayloads, [{ targetVersion: '1.12.0' }]);

  // 4) 清理草稿后一键升级：202 restarting -> 容错 ECONNREFUSED -> 检测到新版在线并刷新页面
  dirty = false;
  scenario = 'upgrade-success';
  const okUpgrade = await ctrl.applyUpdate();
  assert.equal(okUpgrade.ok, true);
  assert.equal(okUpgrade.state, 'upgraded');
  assert.equal(reloadCalls, 1);
  assert.equal(dom.document.getElementById('updateDialogStatus').textContent, '已成功升级至 v1.12.0，正在刷新页面…');

  // 5) 回退路径：检测到 lastRollback 后不刷新页面，清晰展示回退提示
  scenario = 'rollback';
  const rolledBack = await ctrl.applyUpdate();
  assert.equal(rolledBack.ok, false);
  assert.equal(rolledBack.state, 'rolled-back');
  assert.equal(reloadCalls, 1, '回退时不得刷新页面以免丢失当前视图与草稿');
  assert.equal(
    dom.document.getElementById('updateDialogStatus').textContent,
    '新版本启动异常，已自动回退到原版本，所有计划与草稿不受影响',
  );
  assert.equal(dom.document.getElementById('updateRollbackBanner').hidden, false);

  // 6) EN/ZH 双语洁净度校验（托管升级按钮、提示、回退横幅均无残留中文）
  setLocale('en');
  assert.equal(applyBtn.textContent, 'Upgrade & Restart');
  const enTexts = [
    ...dom.collectAllVisibleText(dom.document.getElementById('updateBadgeBtn')),
    ...dom.collectAllVisibleText(dom.document.getElementById('updateDialog')),
  ];
  for (const snippet of enTexts) {
    assert.doesNotMatch(snippet, /[\u4e00-\u9fff]/, `T-157 英文模式下不应残留中文：${snippet}`);
  }
  setLocale('zh');
  assert.equal(applyBtn.textContent, '一键升级并重启');

  // 7) 启动时存在未读 lastRollback 触发温和提示且去重不重复弹窗
  const domRb = createMockDom({ protocol: 'http:' });
  const storageRb = new Map();
  const unseenNotices = [];
  const ctrlRb = installDesktopUpdate({
    controlsHost: domRb.controlsHost,
    document: domRb.document,
    storage: {
      getItem: (k) => (storageRb.has(k) ? storageRb.get(k) : null),
      setItem: (k, v) => storageRb.set(k, String(v)),
    },
    onRollbackNotice: (rb, msg) => unseenNotices.push({ rb, msg }),
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        ...mockStatus,
        lastRollback: { fromVersion: '1.12.0', toVersion: '1.11.0', reason: 'crash', at: '2026-12-29T00:00:00.000Z' },
      }),
    }),
  });
  t.after(() => ctrlRb.destroy());
  await ctrlRb.ready;
  await ctrlRb.refresh();
  assert.equal(unseenNotices.length, 1, '同一条 lastRollback 仅应提示一次');
});
