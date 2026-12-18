import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer as createHttpServer, request as httpRequest } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import {
  compareSemver,
  createUpdateService,
  isValidSemver,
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
