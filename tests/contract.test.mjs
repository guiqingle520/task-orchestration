import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import {
  createMcpService, MCP_TOOL_DEFINITIONS, PACKAGE_VERSION, PROTOCOL_VERSION, SERVER_INFO,
} from '../server/mcp.mjs';
import { contextVersionFor, stableStringify } from '../server/task-context.mjs';
import { updatePlanMarkdown } from '../scripts/sync-git-progress.mjs';

const BASELINE_PATH = resolve('tests/__snapshots__/mcp-baseline.json');
const EXEC_FIELDS = ['status', 'progress', 'actualStart', 'actualEnd'];
const META_FEATURE_KEYS = ['claims', 'hitl', 'archives', 'nextTaskScheduler', 'taskContextPack', 'inspectorInlineEdit'];

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stable(value[key])]));
  }
  return value;
}

function typeSet(type) {
  return [...(Array.isArray(type) ? type : [type])].sort();
}

function hasKeys(object, required, label) {
  assert.ok(object && typeof object === 'object', `${label} 必须是对象`);
  for (const key of required) {
    assert.ok(Object.prototype.hasOwnProperty.call(object, key), `${label} 缺少必备顶层键 ${key}`);
  }
}

// 向后兼容比较器：required 不增、properties 不删不改型、enum 仅可扩展。
// 新增工具不进入基线，仅做基本 schema 护栏，避免合规的可选字段扩展逼迫重写基线。
function assertSchemaCompatible(base, current, toolName, path = '') {
  const at = `${toolName}${path}`;
  assert.ok(current && typeof current === 'object', `${at}: 当前 schema 缺失`);
  assert.deepEqual(typeSet(base.type), typeSet(current.type), `${at}: type 不得改变`);
  for (const field of base.required || []) {
    assert.ok((current.required || []).includes(field), `${at}: required 不得删除 ${field}`);
  }
  for (const field of current.required || []) {
    assert.ok((base.required || []).includes(field), `${at}: required 不得新增 ${field}`);
  }
  if (base.additionalProperties === false) {
    assert.equal(current.additionalProperties, false, `${at}: additionalProperties:false 不得放宽`);
  }
  if (base.enum !== undefined) {
    assert.ok(Array.isArray(current.enum), `${at}: enum 不得删除`);
    for (const value of base.enum) {
      assert.ok(current.enum.includes(value), `${at}: enum 值 ${value} 不得删除`);
    }
  }
  for (const [name, baseProperty] of Object.entries(base.properties || {})) {
    assert.ok(current.properties && Object.prototype.hasOwnProperty.call(current.properties, name), `${at}: properties.${name} 不得删除`);
    assertSchemaCompatible(baseProperty, current.properties[name], toolName, `${path}.properties.${name}`);
  }
  if (base.items && typeof base.items === 'object') {
    assert.ok(current.items && typeof current.items === 'object', `${at}: items 不得删除`);
    assertSchemaCompatible(base.items, current.items, toolName, `${path}.items`);
  }
}

function mcpCall(service, name, args = {}) {
  const response = service.handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });
  assert.ok(response.result, `${name} 调用失败: ${JSON.stringify(response.error)}`);
  return response.result;
}

async function startCockpit(t, { preload } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'plan-contract-'));
  for (const entry of ['server', 'scripts', 'web', 'package.json']) {
    await cp(resolve(entry), join(root, entry), { recursive: true });
  }
  await mkdir(join(root, 'plan'));
  await writeFile(join(root, 'plan', 'plan.md'), await readFile(resolve('plan/plan.md'), 'utf8'));

  const socket = createServer();
  await new Promise((done) => socket.listen(0, '127.0.0.1', done));
  const port = socket.address().port;
  await new Promise((done) => socket.close(done));
  const args = ['server/server.mjs'];
  if (preload) {
    await writeFile(join(root, 'preload.cjs'), preload);
    args.unshift('--require', './preload.cjs');
  }
  const child = spawn(process.execPath, args, {
    cwd: root,
    env: { ...process.env, PORT: String(port), TASK_COCKPIT_HOME: root, TASK_COCKPIT_PROJECT_ROOT: root },
  });
  t.after(async () => {
    child.kill();
    if (child.exitCode === null && child.signalCode === null) await new Promise((done) => child.once('exit', done));
    await rm(root, { recursive: true, force: true });
  });

  const base = `http://127.0.0.1:${port}`;
  let ready;
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try { ready = await fetch(`${base}/api/meta`); if (ready.ok) break; } catch { /* 等待启动 */ }
    await delay(100);
  }
  assert.ok(ready?.ok, '契约测试服务应成功启动');
  return { root, port, base };
}

function rawMeta(port, headers) {
  return new Promise((resolvePromise, reject) => {
    const req = httpRequest({ hostname: '127.0.0.1', port, path: '/api/meta', method: 'GET', headers }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => resolvePromise({ status: res.statusCode, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('T-138: MCP version is real, frozen, shared and protocol version echoes or falls back', () => {
  const pkg = JSON.parse(readFileSync(resolve('package.json'), 'utf8'));
  assert.equal(PACKAGE_VERSION, pkg.version);
  assert.notEqual(PACKAGE_VERSION, '0.0.0');
  assert.equal(SERVER_INFO.version, PACKAGE_VERSION);
  assert.equal(SERVER_INFO.name, 'task-orchestration');
  assert.ok(Object.isFrozen(SERVER_INFO), 'SERVER_INFO 必须冻结');
  assert.equal(PROTOCOL_VERSION, '2024-11-05');

  const service = createMcpService();
  const echoed = service.handleMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '1999-01-01' } });
  assert.equal(echoed.result.protocolVersion, '1999-01-01', '客户端传入协议版本必须原样回显');
  assert.equal(echoed.result.serverInfo.version, pkg.version);
  const fallback = service.handleMessage({ jsonrpc: '2.0', id: 2, method: 'initialize', params: {} });
  assert.equal(fallback.result.protocolVersion, PROTOCOL_VERSION, '缺省时回落服务端基线协议版本');

  const listed = service.handleMessage({ jsonrpc: '2.0', id: 3, method: 'tools/list' }).result.tools;
  assert.equal(listed.length, MCP_TOOL_DEFINITIONS.length);
});

test('T-138: v1.10.0 MCP inputSchema baseline stays backward compatible', () => {
  const baseline = JSON.parse(readFileSync(BASELINE_PATH, 'utf8'));
  assert.equal(baseline.baseline, 'v1.10.0');
  const current = new Map(MCP_TOOL_DEFINITIONS.map((tool) => [tool.name, tool.inputSchema]));
  const baseNames = Object.keys(baseline.tools);
  assert.equal(baseNames.length, 15, 'v1.10.0 基线应覆盖 15 个既有工具');

  // 显式 UPDATE_CONTRACT=1 才允许刷新快照，普通测试永不自动改写基线；仅刷新既有基线工具键，避免后续新增工具覆盖 15 个 v1.10.0 基线。
  if (process.env.UPDATE_CONTRACT === '1') {
    const refreshedTools = Object.fromEntries(
      baseNames.map((name) => {
        assert.ok(current.has(name), `基线工具 ${name} 不得删除`);
        return [name, current.get(name)];
      }),
    );
    const refreshed = stable({ baseline: baseline.baseline, tools: refreshedTools });
    writeFileSync(BASELINE_PATH, `${JSON.stringify(refreshed, null, 2)}\n`, 'utf8');
  }
  const activeBaseline = JSON.parse(readFileSync(BASELINE_PATH, 'utf8'));
  for (const name of Object.keys(activeBaseline.tools)) {
    assert.ok(current.has(name), `基线工具 ${name} 不得删除`);
    assertSchemaCompatible(activeBaseline.tools[name], current.get(name), name);
  }
  for (const [name, schema] of current) {
    if (Object.prototype.hasOwnProperty.call(activeBaseline.tools, name)) continue;
    assert.equal(schema.type, 'object', `新增工具 ${name} 必须有 object inputSchema`);
    assert.equal(schema.additionalProperties, false, `新增工具 ${name} 必须 additionalProperties:false`);
  }
});

test('T-139: plan_next_task inputSchema matches the V2.1 contract without touching the v1.10.0 baseline', () => {
  const tool = MCP_TOOL_DEFINITIONS.find(({ name }) => name === 'plan_next_task');
  assert.ok(tool, 'plan_next_task 必须注册到 MCP_TOOL_DEFINITIONS');
  const schema = tool.inputSchema;
  assert.equal(schema.type, 'object');
  assert.equal(schema.additionalProperties, false);
  assert.deepEqual(schema.required, ['actor']);
  assert.deepEqual(Object.keys(schema.properties).sort(), [
    'actor', 'actorKind', 'allowConflict', 'claim', 'confirmStaleTakeover', 'includeEarly',
    'includeStaleClaims', 'limit', 'milestone', 'note', 'owner', 'projectId', 'startImmediately',
    'today', 'ttlMinutes',
  ]);
  assert.equal(schema.properties.actor.type, 'string');
  assert.deepEqual(schema.properties.limit, {
    type: 'integer', minimum: 1, maximum: 10, description: '返回推荐候选上限，默认 3。',
  });
  assert.deepEqual(schema.properties.ttlMinutes, {
    type: 'integer', minimum: 5, maximum: 1440, description: '仅 claim=true 生效，租约时长。',
  });
  assert.deepEqual(schema.properties.actorKind.enum, ['human', 'agent']);
  for (const key of ['includeEarly', 'includeStaleClaims', 'confirmStaleTakeover', 'claim', 'allowConflict', 'startImmediately']) {
    assert.equal(schema.properties[key].type, 'boolean', `${key} 必须为 boolean`);
  }
  const baseline = JSON.parse(readFileSync(BASELINE_PATH, 'utf8'));
  assert.equal(Object.keys(baseline.tools).length, 15, 'v1.10.0 基线仍为 15 个既有工具，新增工具不改写基线');
  assert.ok(!Object.prototype.hasOwnProperty.call(baseline.tools, 'plan_next_task'));
  assert.ok(!Object.prototype.hasOwnProperty.call(baseline.tools, 'plan_get_task_context'));
});

test('T-140: task context schema and server-side input errors match the MCP contract', () => {
  const service = createMcpService();
  const name = 'plan_get_task_context';
  const tools = service.handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/list' }).result.tools;
  assert.deepEqual(tools.find((tool) => tool.name === name)?.inputSchema, {
    type: 'object',
    required: ['id'],
    properties: {
      projectId: { type: 'string', description: '项目 ID，默认使用工作区默认项目。' },
      id: { type: 'string', description: '任务编号，如 T-138。' },
      includeGit: { type: 'boolean', description: '是否附带当前分支、HEAD 短哈希及关联最近提交（最多 5 条），默认 true；对极低延迟循环可传 false 跳过 Git。' },
      includeActivity: { type: 'boolean', description: '是否附带该任务最近的认领/审计事件（最多 10 条），默认 true。' },
      includeSpecSummary: { type: 'boolean', description: '是否附带精简执行者权限规则摘要，默认 true。' },
    },
    additionalProperties: false,
  });
  for (const input of [{}, { id: '  ' }, { id: 1 }, { id: 'T-1', projectId: 1 }, { id: 'T-1', includeGit: 'false' }]) {
    const result = mcpCall(service, name, input);
    assert.equal(result.isError, true);
    assert.equal(result.structuredContent.status, 400);
    assert.equal(result.structuredContent.code, 'INVALID_INPUT');
    assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
  }
  const result = mcpCall(service, name, JSON.parse('{"id":"T-1","today":"2026-12-11","__proto__":{},"constructor":null}'));
  assert.equal(result.isError, true);
  assert.equal(result.structuredContent.status, 400);
  assert.equal(result.structuredContent.code, 'INVALID_INPUT');
  assert.deepEqual(result.structuredContent.unknownFields, ['today', '__proto__', 'constructor']);
  const missingProject = mcpCall(service, name, { id: 'T-1', projectId: 'missing-context-project' });
  assert.equal(missingProject.structuredContent.code, 'PROJECT_NOT_FOUND');
});

test('T-140: context fingerprints serialize recursively in UTF-16 key order and ignore key insertion order', () => {
  const task = { id: 'T-1', deps: ['T-2', 'T-3'], extra: { '2': 'two', '10': 'ten', 'é': true, a: false } };
  const otherTask = { extra: { a: false, 'é': true, '10': 'ten', '2': 'two' }, deps: ['T-2', 'T-3'], id: 'T-1' };
  const canonicalTask = '{"deps":["T-2","T-3"],"extra":{"10":"ten","2":"two","a":false,"é":true},"id":"T-1"}';
  assert.equal(stableStringify(task), canonicalTask);
  assert.equal(stableStringify(otherTask), canonicalTask);
  const context = { revision: 'plan-revision', task, milestone: null, acceptance: 'Check', upstream: [], downstream: [], claim: null, decisions: { items: [] } };
  const canonical = '{"acceptance":"Check","claim":null,"decisions":[],"downstream":[],"milestone":null,'
    + `"revision":"plan-revision","task":${canonicalTask},"upstream":[]}`;
  const expected = createHash('sha256').update(canonical).digest('hex').slice(0, 16);
  assert.equal(contextVersionFor(context), expected);
  assert.equal(contextVersionFor({ ...context, task: otherTask }), expected);
  assert.notEqual(contextVersionFor({ ...context, task: { ...task, deps: [...task.deps].reverse() } }), expected);
});

test('T-138: /api/meta is same-origin, dynamic, and core endpoints keep required top-level keys', async (t) => {
  const { root, port, base } = await startCockpit(t);
  const pkg = JSON.parse(readFileSync(resolve('package.json'), 'utf8'));

  const response = await fetch(`${base}/api/meta`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('cache-control') || '', /no-store/);
  const meta = await response.json();
  assert.deepEqual(Object.keys(meta).sort(), ['apiVersion', 'demoMode', 'features', 'mcp', 'name', 'version']);
  assert.equal(meta.name, 'task-cockpit');
  assert.equal(meta.version, pkg.version);
  assert.equal(meta.apiVersion, '1');
  assert.equal(meta.mcp.serverName, SERVER_INFO.name);
  assert.equal(meta.mcp.protocolVersion, PROTOCOL_VERSION);
  assert.equal(meta.mcp.toolCount, MCP_TOOL_DEFINITIONS.length);
  assert.equal(meta.mcp.toolCount, 17, '合入 T-139 与 T-140 后 MCP 工具总数应为 17');
  assert.deepEqual(meta.mcp.tools, MCP_TOOL_DEFINITIONS.map((tool) => tool.name));
  assert.deepEqual(Object.keys(meta.features).sort(), [...META_FEATURE_KEYS].sort());
  for (const key of META_FEATURE_KEYS) {
    assert.equal(typeof meta.features[key], 'boolean', `meta.features.${key} 必须是 boolean`);
    assert.equal(meta.features[key], true, `meta.features.${key} 在 M31 合入后必须为 true`);
  }
  assert.equal(
    meta.features.nextTaskScheduler,
    MCP_TOOL_DEFINITIONS.some((tool) => tool.name === 'plan_next_task'),
    'meta.features.nextTaskScheduler 必须与已注册工具一致',
  );
  assert.equal(
    meta.features.taskContextPack,
    MCP_TOOL_DEFINITIONS.some((tool) => tool.name === 'plan_get_task_context'),
    'meta.features.taskContextPack 必须与已注册工具一致',
  );

  // fetch 无法覆写 Host，必须用 http.request 实测两种 403 分支。
  const badHost = await rawMeta(port, { host: `evil.example:${port}` });
  assert.equal(badHost.status, 403, '非法 Host 必须返回 403');
  const badOrigin = await rawMeta(port, { host: `127.0.0.1:${port}`, origin: 'http://evil.example' });
  assert.equal(badOrigin.status, 403, '跨源 Origin 必须返回 403');
  const noOrigin = await rawMeta(port, { host: `127.0.0.1:${port}` });
  assert.equal(noOrigin.status, 200, '无 Origin 的非浏览器请求应放行');

  for (const [path, required] of [
    ['/api/plan', ['data', 'projectId', 'demoMode', 'errors']],
    ['/api/claims', ['projectId', 'today', 'claims', 'summary', 'roster', 'activityLog', 'auditLog']],
    ['/api/decisions', ['projectId', 'decisions', 'summary']],
    ['/api/archives', ['projectId', 'archiveDir', 'archives', 'milestones', 'meta']],
  ]) {
    const res = await fetch(`${base}${path}`);
    assert.equal(res.status, 200, `${path} 应返回 200`);
    hasKeys(await res.json(), required, path);
  }
  const nextHttpRes = await fetch(`${base}/api/claims/next`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ actor: 'codex', today: '2026-12-11' }),
  });
  assert.equal(nextHttpRes.status, 200, 'POST /api/claims/next 应返回 200');
  const nextHttp = await nextHttpRes.json();
  const NEXT_TASK_KEYS = ['ok', 'projectId', 'today', 'warnings', 'enforcement', 'skipped', 'selected', 'candidates', 'conflictPrecheck', 'message'];
  hasKeys(nextHttp, NEXT_TASK_KEYS, 'POST /api/claims/next');

  // 核心 MCP 工具顶层键快照（在隔离临时计划上运行，避免触碰真实工作区）。
  const service = createMcpService(root);
  const nextMcp = mcpCall(service, 'plan_next_task', { actor: 'codex', today: '2026-12-11' }).structuredContent;
  hasKeys(nextMcp, NEXT_TASK_KEYS, 'plan_next_task');
  const projects = mcpCall(service, 'plan_list_projects', { today: '2026-12-11' }).structuredContent;
  hasKeys(projects, ['ok', 'today', 'default', 'projects'], 'plan_list_projects');
  const overview = mcpCall(service, 'plan_get_overview', { today: '2026-12-11' }).structuredContent;
  hasKeys(overview, ['ok', 'projectId', 'project', 'today', 'revision', 'summary', 'followUp', 'ready', 'tasks'], 'plan_get_overview');
  const taskId = overview.tasks[0].id;
  const detail = mcpCall(service, 'plan_get_task', { id: taskId }).structuredContent;
  hasKeys(detail, ['ok', 'projectId', 'revision', 'task', 'expected', 'acceptance', 'handoff'], 'plan_get_task');
  hasKeys(detail.expected, EXEC_FIELDS, 'plan_get_task.expected');
  const context = mcpCall(service, 'plan_get_task_context', { id: taskId }).structuredContent;
  hasKeys(context, ['ok', 'projectId', 'task', 'milestone', 'acceptance', 'upstream', 'downstream', 'claim',
    'decisions', 'activity', 'specSummary', 'generatedAt', 'revision', 'contextVersion', 'git'], 'plan_get_task_context');
  assert.deepEqual(context.task, detail.task);
  assert.equal(context.revision, detail.revision);
  assert.equal(context.acceptance, detail.acceptance);
  hasKeys(context.decisions, ['items', 'pendingBlocking', 'nextAction'], 'plan_get_task_context.decisions');
  hasKeys(context.git, ['available', 'branch', 'head', 'relatedCommits'], 'plan_get_task_context.git');
  const updatedResult = mcpCall(service, 'plan_update_task', {
    id: taskId,
    expected: detail.expected,
    status: detail.task.status,
    progress: detail.task.progress,
  });
  assert.notEqual(updatedResult.isError, true, '隔离计划上的 plan_update_task 应成功执行');
  const updated = updatedResult.structuredContent;
  hasKeys(updated, ['ok', 'projectId', 'revision', 'task', 'expected'], 'plan_update_task');
  hasKeys(updated.expected, EXEC_FIELDS, 'plan_update_task.expected');
  const validation = mcpCall(service, 'plan_validate').structuredContent;
  hasKeys(validation, ['ok', 'projectId', 'valid', 'errors', 'revision', 'milestoneCount', 'taskCount'], 'plan_validate');
});

test('T-138: MCP toolErr and HTTP /api/task keep their distinct error contracts', async (t) => {
  const { base } = await startCockpit(t);
  const service = createMcpService(resolve('.'));

  const missing = mcpCall(service, 'plan_get_task', { id: 'T-999999' });
  assert.equal(missing.isError, true);
  assert.equal(missing.content[0].type, 'text');
  assert.equal(missing.structuredContent.status, 404);
  assert.equal(missing.structuredContent.code, 'TASK_NOT_FOUND');

  const forbidden = mcpCall(service, 'plan_update_task', { id: 'T-999999', owner: 'x' });
  assert.equal(forbidden.structuredContent.status, 403);
  assert.equal(forbidden.structuredContent.code, 'FORBIDDEN_FIELDS');

  const conflict = mcpCall(service, 'plan_update_task', {
    id: 'T-999999',
    expected: { status: '__conflict__', progress: 99, actualStart: '2000-01-01', actualEnd: '2000-01-02' },
    status: 'doing',
    progress: 10,
  });
  assert.equal(conflict.structuredContent.status, 404, '任务不存在先于乐观锁冲突');
  assert.equal(conflict.structuredContent.code, 'TASK_NOT_FOUND');

  const plan = await (await fetch(`${base}/api/plan`)).json();
  const task = plan.data.tasks[0];
  const httpConflict = await fetch(`${base}/api/task`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      id: task.id,
      expected: { status: '__conflict__', progress: 99, actualStart: '2000-01-01', actualEnd: '2000-01-02' },
      status: 'doing',
      progress: 10,
    }),
  });
  assert.equal(httpConflict.status, 409);
  const conflictBody = await httpConflict.json();
  assert.equal(conflictBody.conflict, true);
  assert.match(conflictBody.message, /刷新/);
  hasKeys(conflictBody.current, EXEC_FIELDS, 'POST /api/task 409 current');
  assert.ok(typeof conflictBody.revision === 'string' && conflictBody.revision.length > 0);

  const httpMissing = await fetch(`${base}/api/task`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id: 'T-999999', expected: {}, status: 'doing', progress: 10 }),
  });
  assert.equal(httpMissing.status, 400, 'HTTP 侧任务不存在沿用 400 + message，不套用 MCP 404 码表');
  assert.match((await httpMissing.json()).message, /任务不存在/);
});

test('T-142: HTTP task conflict reports the edit that wins during atomic replacement', async (t) => {
  // Reproduce an editor that writes directly to plan.md between the temp-file
  // write and the revision check, without depending on process scheduling.
  const { base, root } = await startCockpit(t, { preload: `
    const fs = require('node:fs');
    const path = require('node:path');
    const plan = fs.realpathSync(path.resolve('plan', 'plan.md'));
    const write = fs.writeFileSync;
    let pending = true;
    fs.writeFileSync = (file, ...args) => {
      write(file, ...args);
      if (pending && typeof file === 'string' && file.startsWith(plan + '.') && file.endsWith('.tmp')) {
        pending = false;
        write(plan, fs.readFileSync('external-edit.md'));
      }
    };
    require('node:module').syncBuiltinESMExports();
  ` });
  const read = async (route) => (await fetch(`${base}${route}?project=default`)).json();
  const { projects } = await read('/api/projects');
  const initial = await read('/api/plan');
  const planPath = join(root, 'plan', 'plan.md');
  assert.equal(initial.projectId, 'default');
  assert.equal(projects.find(({ id }) => id === initial.projectId)?.planPath, planPath);

  const task = initial.data.tasks[0];
  const fields = (item) => Object.fromEntries(EXEC_FIELDS.map((key) => [key, item[key]]));
  const external = { ...task, status: 'doing', progress: 43, actualStart: task.actualStart || task.start, actualEnd: null };
  const raw = await readFile(planPath, 'utf8');
  await writeFile(join(root, 'external-edit.md'), updatePlanMarkdown(raw, [external]));

  const response = await fetch(`${base}/api/task?project=default`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id: task.id, expected: fields(task), status: 'doing', progress: 57 }),
  });
  assert.equal(response.status, 409);
  const result = await response.json();
  const latest = await read('/api/plan');
  assert.equal(result.conflict, true);
  assert.deepEqual(result.current, fields(external));
  assert.equal(result.revision, latest.revision);
  assert.notEqual(result.revision, initial.revision);
  assert.deepEqual(fields(latest.data.tasks[0]), fields(external));
});

test('T-138: MCP CONFLICT carries current/revision and offline exporters never touch /api/meta', () => {
  const service = createMcpService();
  const list = mcpCall(service, 'plan_get_overview').structuredContent;
  const taskId = list.tasks[0].id;
  const conflict = mcpCall(service, 'plan_update_task', {
    id: taskId,
    expected: { status: '__conflict__', progress: 99, actualStart: '2000-01-01', actualEnd: '2000-01-02' },
    status: 'doing',
    progress: 10,
  });
  assert.equal(conflict.structuredContent.status, 409);
  assert.equal(conflict.structuredContent.code, 'CONFLICT');
  hasKeys(conflict.structuredContent.current, EXEC_FIELDS, 'MCP CONFLICT current');
  assert.ok(typeof conflict.structuredContent.revision === 'string');

  for (const file of ['server/exporter.mjs', 'scripts/build-live-demo.mjs']) {
    assert.ok(!readFileSync(resolve(file), 'utf8').includes('/api/meta'), `${file} 不得暴露或请求 /api/meta`);
  }
});
