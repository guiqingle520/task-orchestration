import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, lstatSync, symlinkSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  buildMcpCommandSpec,
  formatDoctorReport,
  formatInitClientResult,
  formatTomlString,
  MCP_CLIENT_SPECS,
  parseJsonOrJsonc,
  runDoctor,
  runInitClient,
  scanTomlForMcpServer,
  SCHEMA_LAST_VERIFIED,
  SUPPORTED_CLIENTS,
} from '../server/cli-doctor.mjs';
import { MCP_TOOL_DEFINITIONS, PACKAGE_VERSION } from '../server/mcp.mjs';

const CLI_PATH = resolve('bin/task-cockpit.mjs');
const PACKAGE_ROOT = resolve('.');

const VALID_PLAN = [
  '---',
  'project: doctor-fixture',
  'milestones:',
  '  - id: M1',
  '    name: MVP',
  '    due: 2026-12-31',
  'tasks:',
  '  - id: T-1',
  '    title: Fixture Task',
  '    owner: alice',
  '    milestone: M1',
  '    start: 2026-12-10',
  '    end: 2026-12-15',
  '    deps: []',
  '    status: todo',
  '    progress: 0',
  '    actualStart: null',
  '    actualEnd: null',
  '---',
  '',
  '# Fixture Plan',
  '',
].join('\n');

const INVALID_PLAN = [
  '---',
  'project: broken-plan',
  'milestones:',
  '  - id: M1',
  '    name: MVP',
  '    due: 2026-12-31',
  'tasks:',
  '  - id: T-1',
  '    title: Broken status progress',
  '    owner: alice',
  '    milestone: M1',
  '    start: 2026-12-10',
  '    end: 2026-12-15',
  '    deps: []',
  '    status: done',
  '    progress: 10',
  '    actualStart: 2026-12-10',
  '    actualEnd: null',
  '---',
  '',
].join('\n');

async function getFreePort() {
  const srv = createServer();
  await new Promise((done) => srv.listen(0, '127.0.0.1', done));
  const { port } = srv.address();
  await new Promise((done) => srv.close(done));
  return port;
}

async function listTree(dir) {
  if (!existsSync(dir)) return [];
  const entries = await readdir(dir, { withFileTypes: true });
  const out = [];
  for (const entry of entries) {
    const full = join(dir, entry.name);
    out.push(full);
    if (entry.isDirectory()) {
      out.push(...await listTree(full));
    }
  }
  return out.sort();
}

function runCli(args, { cwd, env = {} } = {}) {
  return spawnSync(process.execPath, [CLI_PATH, ...args], {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      ...env,
    },
  });
}

test('T-141: MCP_CLIENT_SPECS freezes all 5 clients with expected scopes, keys, and schemaLastVerified', () => {
  assert.equal(SCHEMA_LAST_VERIFIED, '2026-12');
  assert.deepEqual([...SUPPORTED_CLIENTS].sort(), ['claude', 'codex', 'cursor', 'vscode', 'windsurf']);
  assert.ok(Object.isFrozen(MCP_CLIENT_SPECS));

  for (const id of SUPPORTED_CLIENTS) {
    const spec = MCP_CLIENT_SPECS[id];
    assert.ok(Object.isFrozen(spec));
    assert.equal(spec.schemaLastVerified, '2026-12');
    assert.equal(spec.serverName, 'task-orchestration');
  }

  assert.equal(MCP_CLIENT_SPECS.claude.defaultScope, 'project');
  assert.deepEqual(MCP_CLIENT_SPECS.claude.manualCommandOnlyScopes, ['user']);
  assert.equal(MCP_CLIENT_SPECS.cursor.defaultScope, 'project');
  assert.equal(MCP_CLIENT_SPECS.vscode.defaultScope, 'project');
  assert.deepEqual(MCP_CLIENT_SPECS.vscode.supportedScopes, ['project']);
  assert.equal(MCP_CLIENT_SPECS.vscode.rootKey, 'servers');
  assert.deepEqual(MCP_CLIENT_SPECS.vscode.extraEntryFields, { type: 'stdio' });
  assert.equal(MCP_CLIENT_SPECS.codex.defaultScope, 'user');
  assert.equal(MCP_CLIENT_SPECS.codex.format, 'toml');
  assert.equal(MCP_CLIENT_SPECS.windsurf.defaultScope, 'user');
  assert.deepEqual(MCP_CLIENT_SPECS.windsurf.supportedScopes, ['user']);
});

test('T-141: doctor executes all 7 checks with strict zero disk writes, dynamic tool count, --strict and --json', async (t) => {
  const base = await mkdtemp(join(tmpdir(), 'cockpit-doctor-ro-'));
  const repo = join(base, 'repo');
  const homeDir = join(base, 'home');
  const cockpitHome = join(base, 'nonexistent-cockpit-home');
  t.after(() => rm(base, { recursive: true, force: true }));

  await mkdir(join(repo, 'plan'), { recursive: true });
  await mkdir(homeDir, { recursive: true });
  await writeFile(join(repo, 'plan', 'plan.md'), VALID_PLAN, 'utf8');

  const repoBefore = await listTree(repo);
  const homeBefore = await listTree(homeDir);
  const freePort = await getFreePort();

  const report = await runDoctor({
    cwd: repo,
    homeDir,
    configRoot: cockpitHome,
    port: freePort,
    lang: 'en',
  });

  // Strict zero-write redline: nothing created in repo, homeDir, or cockpitHome
  assert.equal(existsSync(cockpitHome), false, 'doctor must never create TASK_COCKPIT_HOME');
  assert.deepEqual(await listTree(repo), repoBefore, 'doctor must not write any files or .lock dirs in repo');
  assert.deepEqual(await listTree(homeDir), homeBefore, 'doctor must not write any files in homeDir');

  assert.deepEqual(
    report.checks.map((c) => c.id),
    ['node', 'git', 'plan', 'sidecars', 'mcp', 'workspace', 'clients'],
  );
  assert.equal(report.exitCode, 0, 'warns without fails should exit 0 by default');
  assert.equal(report.ok, true);

  const byId = Object.fromEntries(report.checks.map((c) => [c.id, c]));
  assert.equal(byId.node.status, 'pass');
  assert.equal(byId.plan.status, 'pass');
  assert.equal(byId.sidecars.status, 'pass');
  assert.equal(byId.mcp.status, 'pass');
  assert.equal(byId.mcp.details.version, PACKAGE_VERSION);
  assert.equal(byId.mcp.details.toolCount, MCP_TOOL_DEFINITIONS.length);
  assert.equal(byId.mcp.details.expectedToolCount, MCP_TOOL_DEFINITIONS.length);
  assert.equal(byId.mcp.details.mode, 'isolated');
  assert.equal(byId.workspace.status, 'warn', 'unregistered workspace should warn');
  assert.equal(byId.clients.status, 'warn', 'no clients configured should warn');
  assert.equal(byId.clients.details.schemaLastVerified, '2026-12');

  // --strict exits 1 on warn
  const strictReport = await runDoctor({
    cwd: repo,
    homeDir,
    configRoot: cockpitHome,
    port: freePort,
    strict: true,
    lang: 'zh',
  });
  assert.equal(strictReport.exitCode, 1);
  assert.equal(strictReport.ok, false);
  assert.equal(existsSync(cockpitHome), false);

  // Bilingual formatting
  const zhText = formatDoctorReport(strictReport, 'zh');
  const enText = formatDoctorReport(report, 'en');
  assert.match(zhText, /严格只读体检/);
  assert.match(zhText, /2026-12/);
  assert.match(enText, /read-only/);
  assert.match(enText, /PASSED/);

  // CLI subprocess --json check + zero-write check
  const cliRes = runCli(['doctor', '--json', '--port', String(freePort), '--root', repo], {
    cwd: base,
    env: { TASK_COCKPIT_HOME: cockpitHome, HOME: homeDir, USERPROFILE: homeDir },
  });
  assert.equal(cliRes.status, 0, cliRes.stderr);
  const parsed = JSON.parse(cliRes.stdout);
  assert.equal(parsed.checks.length, 7);
  assert.equal(parsed.checks.find((c) => c.id === 'mcp').details.toolCount, MCP_TOOL_DEFINITIONS.length);
  assert.equal(existsSync(cockpitHome), false);
});

test('T-141: doctor grades TeamConfigError at teamPath(configRoot) and corrupt sidecars as fail, stale/orphaned/pending as warn', async (t) => {
  const base = await mkdtemp(join(tmpdir(), 'cockpit-doctor-sidecars-'));
  const repo = join(base, 'repo');
  const homeDir = join(base, 'home');
  const cockpitHome = join(base, 'cockpit-home');
  t.after(() => rm(base, { recursive: true, force: true }));

  await mkdir(join(repo, 'plan'), { recursive: true });
  await mkdir(join(cockpitHome, 'plan'), { recursive: true });
  await mkdir(homeDir, { recursive: true });
  await writeFile(join(repo, 'plan', 'plan.md'), VALID_PLAN, 'utf8');
  const freePort = await getFreePort();

  // 1. Alias collision in <configRoot>/plan/team.json -> TeamConfigError -> fail
  await writeFile(join(cockpitHome, 'plan', 'team.json'), JSON.stringify({
    version: 1,
    members: [
      { id: 'alice', kind: 'human', aliases: ['shared-alias'] },
      { id: 'bob', kind: 'human', aliases: ['shared-alias'] },
    ],
  }, null, 2), 'utf8');

  let report = await runDoctor({ cwd: repo, homeDir, configRoot: cockpitHome, port: freePort });
  let sidecars = report.checks.find((c) => c.id === 'sidecars');
  assert.equal(sidecars.status, 'fail', 'TeamConfigError alias collision must grade as fail');
  assert.equal(sidecars.details.team.ok, false);
  assert.equal(report.exitCode, 1);

  // 2. dailyLimit out of bounds -> TeamConfigError -> fail
  await writeFile(join(cockpitHome, 'plan', 'team.json'), JSON.stringify({
    version: 1,
    members: [{ id: 'alice', kind: 'human', dailyLimit: 99 }],
  }), 'utf8');
  report = await runDoctor({ cwd: repo, homeDir, configRoot: cockpitHome, port: freePort });
  assert.equal(report.checks.find((c) => c.id === 'sidecars').status, 'fail');

  // 3. Reserved member name unassigned -> TeamConfigError -> fail
  await writeFile(join(cockpitHome, 'plan', 'team.json'), JSON.stringify({
    version: 1,
    members: [{ id: 'unassigned', kind: 'human' }],
  }), 'utf8');
  report = await runDoctor({ cwd: repo, homeDir, configRoot: cockpitHome, port: freePort });
  assert.equal(report.checks.find((c) => c.id === 'sidecars').status, 'fail');

  // 4. Fix team.json, corrupt claims.json -> fail
  await writeFile(join(cockpitHome, 'plan', 'team.json'), JSON.stringify({
    version: 1,
    members: [{ id: 'alice', kind: 'human', dailyLimit: 2 }],
  }), 'utf8');
  await writeFile(join(repo, 'plan', 'claims.json'), '{not-valid-json', 'utf8');
  report = await runDoctor({ cwd: repo, homeDir, configRoot: cockpitHome, port: freePort });
  sidecars = report.checks.find((c) => c.id === 'sidecars');
  assert.equal(sidecars.status, 'fail');
  assert.equal(sidecars.details.claims.ok, false);

  // 5. Valid claims.json with stale + orphaned claims & pending HITL decision -> warn
  await writeFile(join(repo, 'plan', 'claims.json'), JSON.stringify({
    version: 1,
    roster: [],
    claims: {
      'T-1': {
        taskId: 'T-1',
        actor: 'codex',
        actorKind: 'agent',
        leaseId: 'lease-1',
        claimedAt: '2026-12-01T00:00:00.000Z',
        heartbeatAt: '2026-12-01T00:00:00.000Z',
        expiresAt: '2026-12-01T00:30:00.000Z',
        note: '',
      },
      'T-999': {
        taskId: 'T-999',
        actor: 'codex',
        actorKind: 'agent',
        leaseId: 'lease-2',
        claimedAt: '2026-12-01T00:00:00.000Z',
        heartbeatAt: '2026-12-01T00:00:00.000Z',
        expiresAt: '2026-12-20T00:00:00.000Z',
        note: '',
      },
    },
    activityLog: [],
    auditLog: [],
  }), 'utf8');
  await writeFile(join(repo, 'plan', 'decisions.json'), JSON.stringify({
    version: 1,
    nextSeq: 2,
    decisions: [{
      id: 'DEC-1',
      taskId: 'T-1',
      actor: 'codex',
      kind: 'approval',
      risk: 'normal',
      question: 'Proceed?',
      status: 'pending',
      blocking: true,
    }],
    auditLog: [],
  }), 'utf8');

  report = await runDoctor({
    cwd: repo,
    homeDir,
    configRoot: cockpitHome,
    port: freePort,
    now: Date.parse('2026-12-12T00:00:00.000Z'),
  });
  sidecars = report.checks.find((c) => c.id === 'sidecars');
  assert.equal(sidecars.status, 'warn');
  assert.equal(sidecars.details.claims.summary.stale, 1);
  assert.equal(sidecars.details.claims.summary.orphaned, 1);
  assert.equal(sidecars.details.decisions.summary.pending, 1);
  assert.equal(report.exitCode, 0);
});

test('T-141: doctor unregistered --root uses isolated diskless MCP probe and avoids workspaces.json default-project trap (A9)', async (t) => {
  const base = await mkdtemp(join(tmpdir(), 'cockpit-doctor-a9-'));
  const repoDefaultBroken = join(base, 'repo-default-broken');
  const repoUnregisteredValid = join(base, 'repo-unregistered-valid');
  const repoRegisteredValid = join(base, 'repo-registered-valid');
  const cockpitHome = join(base, 'cockpit-home');
  const homeDir = join(base, 'home');
  t.after(() => rm(base, { recursive: true, force: true }));

  await mkdir(join(repoDefaultBroken, 'plan'), { recursive: true });
  await mkdir(join(repoUnregisteredValid, 'plan'), { recursive: true });
  await mkdir(join(repoRegisteredValid, 'plan'), { recursive: true });
  await mkdir(join(cockpitHome, 'plan'), { recursive: true });
  await mkdir(homeDir, { recursive: true });

  await writeFile(join(repoDefaultBroken, 'plan', 'plan.md'), INVALID_PLAN, 'utf8');
  await writeFile(join(repoUnregisteredValid, 'plan', 'plan.md'), VALID_PLAN, 'utf8');
  await writeFile(join(repoRegisteredValid, 'plan', 'plan.md'), VALID_PLAN, 'utf8');

  await writeFile(join(cockpitHome, 'plan', 'workspaces.json'), JSON.stringify({
    default: 'broken-default',
    projects: [
      {
        id: 'broken-default',
        name: 'Broken Default',
        repoRoot: repoDefaultBroken,
        planPath: join(repoDefaultBroken, 'plan', 'plan.md'),
      },
      {
        id: 'reg-valid',
        name: 'Registered Valid',
        repoRoot: repoRegisteredValid,
        planPath: join(repoRegisteredValid, 'plan', 'plan.md'),
      },
    ],
  }, null, 2), 'utf8');

  const freePort = await getFreePort();

  // Unregistered valid repo must NOT fall into broken-default!
  const unregReport = await runDoctor({
    root: repoUnregisteredValid,
    configRoot: cockpitHome,
    homeDir,
    port: freePort,
  });
  const unregMcp = unregReport.checks.find((c) => c.id === 'mcp');
  assert.equal(unregMcp.status, 'pass');
  assert.equal(unregMcp.details.mode, 'isolated');
  assert.equal(unregMcp.details.planValid, true);
  assert.equal(unregMcp.details.toolCount, MCP_TOOL_DEFINITIONS.length);

  // Registered non-default repo probes using its matched projectId!
  const regReport = await runDoctor({
    root: repoRegisteredValid,
    configRoot: cockpitHome,
    homeDir,
    port: freePort,
  });
  const regMcp = regReport.checks.find((c) => c.id === 'mcp');
  assert.equal(regMcp.status, 'pass');
  assert.equal(regMcp.details.mode, 'registered');
  assert.equal(regMcp.details.projectId, 'reg-valid');
  assert.equal(regMcp.details.planValid, true);
  assert.equal(regReport.checks.find((c) => c.id === 'workspace').status, 'pass');
});

test('T-141: doctor detects occupied port warn, node < 18 fail, missing plan fail, invalid --client, and configured clients', async (t) => {
  const base = await mkdtemp(join(tmpdir(), 'cockpit-doctor-port-'));
  const repo = join(base, 'repo');
  const homeDir = join(base, 'home');
  const cockpitHome = join(base, 'cockpit-home');
  t.after(() => rm(base, { recursive: true, force: true }));

  await mkdir(join(repo, 'plan'), { recursive: true });
  await mkdir(homeDir, { recursive: true });
  await writeFile(join(repo, 'plan', 'plan.md'), VALID_PLAN, 'utf8');
  await writeFile(join(repo, '.mcp.json'), JSON.stringify({
    mcpServers: { 'task-orchestration': { command: 'npx', args: ['-y', 'task-cockpit', 'mcp'] } },
  }), 'utf8');

  // Occupy an ephemeral port
  const occupiedServer = createServer();
  await new Promise((done) => occupiedServer.listen(0, '127.0.0.1', done));
  const occupiedPort = occupiedServer.address().port;
  t.after(() => new Promise((done) => occupiedServer.close(done)));

  const report = await runDoctor({
    cwd: repo,
    homeDir,
    configRoot: cockpitHome,
    port: occupiedPort,
    client: 'claude',
  });
  const ws = report.checks.find((c) => c.id === 'workspace');
  assert.equal(ws.status, 'warn');
  assert.equal(ws.details.portAvailable, false);
  const clients = report.checks.find((c) => c.id === 'clients');
  assert.equal(clients.status, 'pass');
  assert.equal(clients.details.configuredCount, 1);

  // Node < 18 fails
  const oldNode = await runDoctor({
    cwd: repo,
    homeDir,
    configRoot: cockpitHome,
    port: occupiedPort,
    nodeVersion: '16.20.2',
  });
  assert.equal(oldNode.checks.find((c) => c.id === 'node').status, 'fail');
  assert.equal(oldNode.exitCode, 1);

  // Missing plan fails
  const emptyRepo = join(base, 'empty-repo');
  await mkdir(emptyRepo, { recursive: true });
  const missingPlan = await runDoctor({ cwd: emptyRepo, homeDir, configRoot: cockpitHome, port: occupiedPort });
  assert.equal(missingPlan.checks.find((c) => c.id === 'plan').status, 'fail');
  assert.equal(missingPlan.exitCode, 1);

  // Invalid --client fails cleanly
  const badClient = await runDoctor({ cwd: repo, homeDir, configRoot: cockpitHome, client: 'unknown-ide' });
  assert.equal(badClient.exitCode, 1);
  assert.equal(badClient.errorCode, 'INVALID_CLIENT');
});

test('T-141: init --client orthogonal CLI routing never creates plan/plan.md and dry-run performs zero writes', async (t) => {
  const base = await mkdtemp(join(tmpdir(), 'cockpit-init-ortho-'));
  const emptyDir = join(base, 'empty-project');
  const homeDir = join(base, 'home');
  t.after(() => rm(base, { recursive: true, force: true }));

  await mkdir(emptyDir, { recursive: true });
  await mkdir(homeDir, { recursive: true });

  const res1 = runCli(['init', '--client', 'cursor', '--lang', 'en'], {
    cwd: emptyDir,
    env: { HOME: homeDir, USERPROFILE: homeDir },
  });
  assert.equal(res1.status, 0, res1.stderr);
  assert.equal(existsSync(join(emptyDir, 'plan', 'plan.md')), false, 'init --client must never create plan/plan.md');
  assert.deepEqual(await listTree(emptyDir), [], 'dry-run must perform zero disk writes in project dir');
  assert.deepEqual(await listTree(homeDir), [], 'dry-run must perform zero disk writes in home dir');
  assert.match(res1.stdout, /npx task-cockpit init/);
  assert.match(res1.stdout, /--apply/);

  // Also test --client=codex --scope=user syntax
  const res2 = runCli(['init', '--client=codex', '--scope=user'], {
    cwd: emptyDir,
    env: { HOME: homeDir, USERPROFILE: homeDir },
  });
  assert.equal(res2.status, 0, res2.stderr);
  assert.equal(existsSync(join(emptyDir, 'plan', 'plan.md')), false);
  assert.deepEqual(await listTree(emptyDir), []);
  assert.deepEqual(await listTree(homeDir), []);
  assert.match(res2.stdout, /\[mcp_servers\.task-orchestration\]/);
});

test('T-141: claude --scope user --apply NEVER touches ~/.claude.json and outputs official CLI command', async (t) => {
  const base = await mkdtemp(join(tmpdir(), 'cockpit-claude-user-'));
  const repo = join(base, 'repo');
  const homeDir = join(base, 'home');
  t.after(() => rm(base, { recursive: true, force: true }));

  await mkdir(repo, { recursive: true });
  await mkdir(homeDir, { recursive: true });

  const sentinelPath = join(homeDir, '.claude.json');
  const sentinelContent = '{"oauthAccount":{"email":"keep@me.test"},"sessions":42}\n';
  await writeFile(sentinelPath, sentinelContent, 'utf8');

  const res = runInitClient({
    client: 'claude',
    scope: 'user',
    apply: true,
    cwd: repo,
    homeDir,
    platform: 'linux',
    lang: 'en',
  });

  assert.equal(res.ok, true);
  assert.equal(res.exitCode, 0);
  assert.equal(res.applied, false);
  assert.equal(res.manualCommandOnly, true);
  assert.match(res.cliCommand, /^claude mcp add --scope user task-orchestration -- npx -y task-cockpit mcp --root /);
  assert.equal(await readFile(sentinelPath, 'utf8'), sentinelContent, '~/.claude.json must remain byte-for-byte untouched');
  assert.deepEqual(await readdir(homeDir), ['.claude.json'], 'must not create any backup or temp files in homeDir');

  const formatted = formatInitClientResult(res, 'en');
  assert.match(formatted, /claude mcp add --scope user task-orchestration --/);
});

test('T-141: unsupported scopes and clients return INVALID_SCOPE / INVALID_CLIENT with exit code 1', async (t) => {
  const base = await mkdtemp(join(tmpdir(), 'cockpit-invalid-scope-'));
  t.after(() => rm(base, { recursive: true, force: true }));

  const vscodeUser = runInitClient({ client: 'vscode', scope: 'user', apply: true, cwd: base, homeDir: base, lang: 'en' });
  assert.equal(vscodeUser.ok, false);
  assert.equal(vscodeUser.exitCode, 1);
  assert.equal(vscodeUser.errorCode, 'INVALID_SCOPE');
  assert.deepEqual(vscodeUser.supportedScopes, ['project']);
  assert.match(vscodeUser.message, /project/);

  const windsurfProject = runInitClient({ client: 'windsurf', scope: 'project', apply: true, cwd: base, homeDir: base, lang: 'zh' });
  assert.equal(windsurfProject.ok, false);
  assert.equal(windsurfProject.exitCode, 1);
  assert.equal(windsurfProject.errorCode, 'INVALID_SCOPE');
  assert.deepEqual(windsurfProject.supportedScopes, ['user']);
  assert.match(windsurfProject.message, /user/);

  const badClient = runInitClient({ client: 'notepad', cwd: base, homeDir: base });
  assert.equal(badClient.ok, false);
  assert.equal(badClient.exitCode, 1);
  assert.equal(badClient.errorCode, 'INVALID_CLIENT');

  // Verify CLI exit code 1 for unsupported scope
  const cliErr = runCli(['init', '--client', 'vscode', '--scope', 'user'], { cwd: base });
  assert.equal(cliErr.status, 1);
  assert.match(cliErr.stderr, /project/);
});

test('T-141: portable paths omit --root on project scope, cross-platform Windows cmd /c npx vs POSIX npx vs --local', async (t) => {
  const base = await mkdtemp(join(tmpdir(), 'cockpit-portable-'));
  t.after(() => rm(base, { recursive: true, force: true }));

  // Project scope without explicit --root: omit --root completely
  const posixProj = buildMcpCommandSpec({ scope: 'project', repoRoot: base, platform: 'linux' });
  assert.equal(posixProj.command, 'npx');
  assert.deepEqual(posixProj.args, ['-y', 'task-cockpit', 'mcp']);
  assert.equal(posixProj.args.includes('--root'), false);
  assert.equal(posixProj.args.includes('.'), false);

  // Windows platform generates cmd /c npx
  const winProj = buildMcpCommandSpec({ scope: 'project', repoRoot: base, platform: 'win32' });
  assert.equal(winProj.command, 'cmd');
  assert.deepEqual(winProj.args, ['/c', 'npx', '-y', 'task-cockpit', 'mcp']);

  // User scope includes resolved --root
  const winUser = buildMcpCommandSpec({ scope: 'user', repoRoot: base, platform: 'win32' });
  assert.equal(winUser.command, 'cmd');
  assert.deepEqual(winUser.args, ['/c', 'npx', '-y', 'task-cockpit', 'mcp', '--root', resolve(base)]);

  // --local points to node + server/mcp.mjs
  const localSpec = buildMcpCommandSpec({
    scope: 'project',
    repoRoot: base,
    local: true,
    execPath: '/usr/local/bin/node',
    packageRoot: PACKAGE_ROOT,
  });
  assert.equal(localSpec.command, '/usr/local/bin/node');
  assert.deepEqual(localSpec.args, [resolve(PACKAGE_ROOT, 'server', 'mcp.mjs')]);

  // Explicit absolute --root with --scope project emits .gitignore reminder
  const explicitAbs = runInitClient({
    client: 'claude',
    scope: 'project',
    root: base,
    cwd: base,
    homeDir: base,
    platform: 'linux',
    lang: 'en',
  });
  assert.equal(explicitAbs.exitCode, 0);
  assert.ok(explicitAbs.args.includes('--root'));
  assert.ok(explicitAbs.warnings.some((w) => w.includes('.gitignore')));

  // VS Code includes type: "stdio" under servers["task-orchestration"]
  const vscodeApply = runInitClient({
    client: 'vscode',
    scope: 'project',
    apply: true,
    cwd: base,
    homeDir: base,
    platform: 'linux',
  });
  assert.equal(vscodeApply.applied, true);
  const vscodeJson = JSON.parse(await readFile(join(base, '.vscode', 'mcp.json'), 'utf8'));
  assert.deepEqual(vscodeJson, {
    servers: {
      'task-orchestration': {
        type: 'stdio',
        command: 'npx',
        args: ['-y', 'task-cockpit', 'mcp'],
      },
    },
  });
});

test('T-141: JSON --apply preserves BOM, creates .bak-* backup, supports --no-backup, idempotency, and --force', async (t) => {
  const base = await mkdtemp(join(tmpdir(), 'cockpit-json-apply-'));
  const repo = join(base, 'repo');
  const homeDir = join(base, 'home');
  t.after(() => rm(base, { recursive: true, force: true }));

  await mkdir(repo, { recursive: true });
  await mkdir(homeDir, { recursive: true });

  // 1. Pre-existing .mcp.json WITH UTF-8 BOM and another MCP server
  const mcpPath = join(repo, '.mcp.json');
  const originalWithBom = '\uFEFF{\n  "mcpServers": {\n    "other-tool": {\n      "command": "echo",\n      "args": ["hi"]\n    }\n  }\n}\n';
  await writeFile(mcpPath, originalWithBom, 'utf8');

  const first = runInitClient({
    client: 'claude',
    scope: 'project',
    apply: true,
    cwd: repo,
    homeDir,
    platform: 'linux',
    now: Date.parse('2026-12-12T08:09:10Z'),
  });
  assert.equal(first.applied, true);
  assert.equal(first.exitCode, 0);
  assert.ok(first.backupPath && /\.mcp\.json\.bak-\d{8}-\d{6}$/.test(first.backupPath));
  assert.equal(await readFile(first.backupPath, 'utf8'), originalWithBom);

  const afterFirst = await readFile(mcpPath, 'utf8');
  assert.ok(afterFirst.startsWith('\uFEFF'), 'existing UTF-8 BOM must be preserved');
  const parsedFirst = JSON.parse(afterFirst.slice(1));
  assert.ok(parsedFirst.mcpServers['other-tool'], 'existing sibling server must be preserved');
  assert.deepEqual(parsedFirst.mcpServers['task-orchestration'], {
    command: 'npx',
    args: ['-y', 'task-cockpit', 'mcp'],
  });

  // 2. Idempotent re-run without --force preserves config and creates no new backup
  const filesBeforeRepeat = await readdir(repo);
  const repeat = runInitClient({
    client: 'claude',
    scope: 'project',
    apply: true,
    cwd: repo,
    homeDir,
    platform: 'win32',
  });
  assert.equal(repeat.ok, true);
  assert.equal(repeat.exitCode, 0);
  assert.equal(repeat.applied, false);
  assert.equal(repeat.alreadyConfigured, true);
  assert.match(repeat.message, /already configured/i);
  assert.equal(await readFile(mcpPath, 'utf8'), afterFirst);
  assert.deepEqual(await readdir(repo), filesBeforeRepeat);

  // 3. Re-run WITH --force and --no-backup overwrites entry without adding a new backup
  const forced = runInitClient({
    client: 'claude',
    scope: 'project',
    apply: true,
    force: true,
    noBackup: true,
    cwd: repo,
    homeDir,
    platform: 'win32',
  });
  assert.equal(forced.applied, true);
  assert.equal(forced.overwritten, true);
  assert.equal(forced.backupPath, null);
  assert.deepEqual(await readdir(repo), filesBeforeRepeat);
  const afterForce = await readFile(mcpPath, 'utf8');
  assert.ok(afterForce.startsWith('\uFEFF'));
  assert.deepEqual(JSON.parse(afterForce.slice(1)).mcpServers['task-orchestration'], {
    command: 'cmd',
    args: ['/c', 'npx', '-y', 'task-cockpit', 'mcp'],
  });

  // 4. Windsurf user scope creates nested parent dirs ~/.codeium/windsurf/mcp_config.json
  const windsurf = runInitClient({
    client: 'windsurf',
    apply: true,
    cwd: repo,
    homeDir,
    platform: 'linux',
  });
  assert.equal(windsurf.applied, true);
  const wsPath = join(homeDir, '.codeium', 'windsurf', 'mcp_config.json');
  assert.equal(existsSync(wsPath), true);
  const wsJson = JSON.parse(await readFile(wsPath, 'utf8'));
  assert.deepEqual(wsJson.mcpServers['task-orchestration'].args, ['-y', 'task-cockpit', 'mcp', '--root', resolve(repo)]);
});

test('T-141: symlink protection degrades to dry-run without replacing symlink', async (t) => {
  const base = await mkdtemp(join(tmpdir(), 'cockpit-symlink-'));
  const repo = join(base, 'repo');
  const dotfiles = join(base, 'dotfiles');
  t.after(() => rm(base, { recursive: true, force: true }));

  await mkdir(repo, { recursive: true });
  await mkdir(dotfiles, { recursive: true });

  const realTarget = join(dotfiles, 'mcp.json');
  const originalContent = '{"mcpServers":{}}\n';
  await writeFile(realTarget, originalContent, 'utf8');
  const linkPath = join(repo, '.mcp.json');

  let realSymlinkCreated = false;
  try {
    symlinkSync(realTarget, linkPath, 'file');
    realSymlinkCreated = true;
  } catch (err) {
    if (err.code !== 'EPERM' && err.code !== 'EACCES') throw err;
  }

  if (realSymlinkCreated) {
    const res = runInitClient({
      client: 'claude',
      scope: 'project',
      apply: true,
      cwd: repo,
      homeDir: base,
      platform: 'linux',
    });
    assert.equal(res.ok, true);
    assert.equal(res.exitCode, 0);
    assert.equal(res.applied, false);
    assert.equal(res.degradedReason, 'symlink');
    assert.equal(lstatSync(linkPath).isSymbolicLink(), true, 'symlink must remain a symlink');
    assert.equal(await readFile(realTarget, 'utf8'), originalContent);
  } else {
    // Windows without Developer Mode / admin privilege: verify the exact lstatSync symlink branch deterministically
    await writeFile(linkPath, originalContent, 'utf8');
    const res = runInitClient({
      client: 'claude',
      scope: 'project',
      apply: true,
      cwd: repo,
      homeDir: base,
      platform: 'linux',
      lstatSync: () => ({ isSymbolicLink: () => true, isDirectory: () => false }),
      readlinkSync: () => realTarget,
    });
    assert.equal(res.ok, true);
    assert.equal(res.exitCode, 0);
    assert.equal(res.applied, false);
    assert.equal(res.degradedReason, 'symlink');
    assert.equal(res.symlinkTarget, realTarget);
    assert.equal(await readFile(linkPath, 'utf8'), originalContent, 'target file must remain untouched');
  }
});

test('T-141: string-aware JSON vs JSONC scanner rejects corrupt JSON with URLs (exit 1) and degrades valid JSONC (exit 0)', async (t) => {
  const base = await mkdtemp(join(tmpdir(), 'cockpit-jsonc-'));
  const repo = join(base, 'repo');
  t.after(() => rm(base, { recursive: true, force: true }));

  await mkdir(join(repo, '.cursor'), { recursive: true });
  const cursorPath = join(repo, '.cursor', 'mcp.json');

  // 1. Corrupt JSON containing "https://example.com" MUST NOT be misclassified as JSONC!
  const corruptWithUrl = '{\n  "url": "https://example.com/api",\n  "mcpServers": {\n';
  await writeFile(cursorPath, corruptWithUrl, 'utf8');
  assert.equal(parseJsonOrJsonc(corruptWithUrl).kind, 'corrupt');

  const corruptRes = runInitClient({
    client: 'cursor',
    scope: 'project',
    apply: true,
    cwd: repo,
    homeDir: base,
    platform: 'linux',
  });
  assert.equal(corruptRes.ok, false);
  assert.equal(corruptRes.exitCode, 1);
  assert.equal(corruptRes.errorCode, 'CORRUPT_JSON');
  assert.equal(corruptRes.applied, false);
  assert.equal(await readFile(cursorPath, 'utf8'), corruptWithUrl, 'corrupt JSON file must remain untouched');

  // 2. Valid JSONC with // comment, /* block comment */, URL inside string, and trailing commas -> degrade to dry-run (exit 0)
  const validJsonc = [
    '{',
    '  // Cursor MCP configuration',
    '  "homepage": "https://example.com/docs",',
    '  /* existing servers */',
    '  "mcpServers": {',
    '    "demo": {',
    '      "command": "node",',
    '      "args": ["demo.js",],',
    '    },',
    '  },',
    '}',
    '',
  ].join('\n');
  await writeFile(cursorPath, validJsonc, 'utf8');
  const parsedJsonc = parseJsonOrJsonc(validJsonc);
  assert.equal(parsedJsonc.kind, 'jsonc');
  assert.equal(parsedJsonc.data.homepage, 'https://example.com/docs');

  const jsoncRes = runInitClient({
    client: 'cursor',
    scope: 'project',
    apply: true,
    cwd: repo,
    homeDir: base,
    platform: 'linux',
  });
  assert.equal(jsoncRes.ok, true);
  assert.equal(jsoncRes.exitCode, 0);
  assert.equal(jsoncRes.applied, false);
  assert.equal(jsoncRes.degradedReason, 'jsonc');
  assert.equal(await readFile(cursorPath, 'utf8'), validJsonc, 'JSONC file must remain untouched');

  // 3. Valid strict JSON containing comment-like sequences and comma-brackets inside strings -> merges cleanly!
  const trickyValidJson = JSON.stringify({
    note: 'https://example.com // not a comment /* nope */ [a, ] {b, }',
    mcpServers: {},
  }, null, 2) + '\n';
  await writeFile(cursorPath, trickyValidJson, 'utf8');
  assert.equal(parseJsonOrJsonc(trickyValidJson).kind, 'json');

  const okRes = runInitClient({
    client: 'cursor',
    scope: 'project',
    apply: true,
    noBackup: true,
    cwd: repo,
    homeDir: base,
    platform: 'linux',
  });
  assert.equal(okRes.applied, true);
  const merged = JSON.parse(await readFile(cursorPath, 'utf8'));
  assert.equal(merged.note, 'https://example.com // not a comment /* nope */ [a, ] {b, }');
  assert.ok(merged.mcpServers['task-orchestration']);
});

test('T-141: 4-form TOML scanner ignores strings/comments, detects all definition forms, handles missing newline, and refuses --force overwrite', async (t) => {
  // 1. Immunity to comments and all 4 TOML string literal types
  const decoyToml = [
    '# [mcp_servers.task-orchestration]',
    'basic = "[mcp_servers.task-orchestration] \\"quoted\\""',
    "literal = '[mcp_servers.task-orchestration]'",
    'multi_basic = """',
    '[mcp_servers.task-orchestration]',
    'command = "fake"',
    '"""',
    "multi_literal = '''",
    '[mcp_servers."task-orchestration"]',
    "task-orchestration = { command = 'fake' }",
    "'''",
    '[profiles.dev]',
    'task-orchestration = "not under mcp_servers"',
  ].join('\n'); // Intentionally NO trailing newline!

  assert.equal(scanTomlForMcpServer(decoyToml).found, false);

  // 2. Positive detection across all TOML definition forms
  const positiveCases = [
    ['standard table', '[mcp_servers.task-orchestration]\ncommand = "npx"\n'],
    ['double-quoted table', '[mcp_servers."task-orchestration"]\ncommand = "npx"\n'],
    ['single-quoted table', "[mcp_servers.'task-orchestration']\ncommand = \"npx\"\n"],
    ['array of tables', '[[mcp_servers.task-orchestration]]\ncommand = "npx"\n'],
    ['key under [mcp_servers]', '[mcp_servers]\ntask-orchestration = { command = "npx" }\n'],
    ['quoted key under [mcp_servers]', '[mcp_servers]\n"task-orchestration" = { command = "npx" }\n'],
    ['dotted key at root', 'mcp_servers.task-orchestration.command = "npx"\n'],
    ['quoted dotted key', 'mcp_servers."task-orchestration".args = ["-y"]\n'],
    ['inline table under mcp_servers', 'mcp_servers = { "task-orchestration" = { command = "npx" } }\n'],
  ];
  for (const [label, content] of positiveCases) {
    const scan = scanTomlForMcpServer(content);
    assert.equal(scan.found, true, `expected TOML scanner to detect: ${label}`);
    assert.ok(scan.matches.length >= 1, `expected match line for: ${label}`);
  }

  // 3. Windows path TOML string formatting
  assert.equal(formatTomlString('D:\\work\\my-repo'), "'D:\\work\\my-repo'");
  assert.equal(formatTomlString("D:\\O'Brien\\repo"), '"D:\\\\O\'Brien\\\\repo"');

  // 4. End-to-end Codex --apply append (missing trailing newline) + --force refusal to clobber
  const base = await mkdtemp(join(tmpdir(), 'cockpit-codex-toml-'));
  const repo = join(base, 'repo');
  const homeDir = join(base, 'home');
  t.after(() => rm(base, { recursive: true, force: true }));

  await mkdir(repo, { recursive: true });
  await mkdir(join(homeDir, '.codex'), { recursive: true });
  const tomlPath = join(homeDir, '.codex', 'config.toml');
  await writeFile(tomlPath, decoyToml, 'utf8'); // no trailing newline

  const appendRes = runInitClient({
    client: 'codex',
    scope: 'user',
    apply: true,
    cwd: repo,
    homeDir,
    platform: 'win32',
  });
  assert.equal(appendRes.ok, true);
  assert.equal(appendRes.exitCode, 0);
  assert.equal(appendRes.applied, true);
  assert.ok(appendRes.backupPath && existsSync(appendRes.backupPath));

  const appendedText = await readFile(tomlPath, 'utf8');
  assert.ok(appendedText.startsWith(`${decoyToml}\n\n[mcp_servers.task-orchestration]\n`), 'must insert newline separator before appending');
  assert.match(appendedText, /command = "cmd"/);
  assert.equal(scanTomlForMcpServer(appendedText).found, true);

  // Re-run with --force MUST refuse to overwrite existing TOML
  const forceRes = runInitClient({
    client: 'codex',
    scope: 'user',
    apply: true,
    force: true,
    cwd: repo,
    homeDir,
    platform: 'linux',
  });
  assert.equal(forceRes.ok, true);
  assert.equal(forceRes.exitCode, 0);
  assert.equal(forceRes.applied, false);
  assert.equal(forceRes.alreadyConfigured, true);
  assert.equal(forceRes.refusedOverwrite, true);
  assert.ok(forceRes.conflictLines.length >= 1);
  assert.equal(await readFile(tomlPath, 'utf8'), appendedText, 'Codex TOML must not be clobbered even with --force');
});

test('T-141: CLI --help documents doctor and init --client in both zh and en', () => {
  const zhHelp = execFileSync(process.execPath, [CLI_PATH, '--help'], { encoding: 'utf8' });
  const enHelp = execFileSync(process.execPath, [CLI_PATH, '--help', '--lang', 'en'], { encoding: 'utf8' });

  assert.match(zhHelp, /doctor/);
  assert.match(zhHelp, /init --client/);
  assert.match(enHelp, /doctor/);
  assert.match(enHelp, /init --client/);
});
