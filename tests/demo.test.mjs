import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { parseFrontMatter, validate } from '../scripts/validate-plan.mjs';
import { cleanupDemoSandbox, createDemoSandbox } from '../server/demo.mjs';
import { readDecisions, summarizeDecisions } from '../server/decisions.mjs';
import { readClaims } from '../server/claims.mjs';
import { evaluateClaims } from '../web/claims.js';
import { buildLiveDemoHtml } from '../scripts/build-live-demo.mjs';
import { readFileSync } from 'node:fs';

test('createDemoSandbox generates valid dynamic-date projects, claims, HITL decisions, and cleans up', async () => {
  const fixedToday = '2030-05-15';
  const fixedNow = Date.parse('2030-05-15T10:00:00Z');
  const sandbox = createDemoSandbox({ today: fixedToday, now: fixedNow, initGit: false });

  try {
    assert.equal(existsSync(sandbox.rootDir), true);
    assert.equal(sandbox.projects.length, 2);

    for (const proj of sandbox.projects) {
      const raw = readFileSync(proj.planPath, 'utf8');
      const parsed = parseFrontMatter(raw);
      assert.ok(parsed, `front matter exists for ${proj.id}`);
      assert.deepEqual(validate(parsed), [], `plan validates cleanly for ${proj.id}`);
      assert.ok(parsed.tasks.some((task) => task.start.startsWith('2030-05-')), `dates shift relative to ${fixedToday}`);
    }

    const primaryPlan = parseFrontMatter(readFileSync(sandbox.projects[0].planPath, 'utf8'));
    const claimsCfg = readClaims(sandbox.projects[0].planPath);
    const evaluated = evaluateClaims(claimsCfg, primaryPlan, fixedNow);
    assert.equal(evaluated.summary.active, 2);
    assert.equal(evaluated.summary.stale, 1);

    const decCfg = readDecisions(sandbox.projects[0].planPath);
    assert.deepEqual(summarizeDecisions(decCfg.decisions), { pending: 2, resolved: 1, total: 3 });
  } finally {
    cleanupDemoSandbox(sandbox.rootDir);
  }
  assert.equal(existsSync(sandbox.rootDir), false);
});

test('CLI --demo launches isolated sandbox without touching cwd and serves all cockpit APIs', { timeout: 25000 }, async (t) => {
  const emptyCwd = await mkdtemp(join(tmpdir(), 'demo-empty-cwd-'));
  const sock = createServer();
  await new Promise((res) => sock.listen(0, '127.0.0.1', res));
  const port = sock.address().port;
  await new Promise((res) => sock.close(res));

  const cliPath = resolve('bin/task-cockpit.mjs');
  const child = spawn(process.execPath, [cliPath, '--demo', '--no-open', '--port', String(port)], {
    cwd: emptyCwd,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, NODE_ENV: 'test' },
  });

  let stdout = '';
  child.stdout.on('data', (chunk) => { stdout += chunk.toString('utf8'); });

  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      if (process.platform === 'win32') {
        try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch {}
      } else {
        child.kill('SIGTERM');
      }
      await new Promise((res) => child.once('exit', res));
    }
    await rm(emptyCwd, { recursive: true, force: true });
  });

  const base = `http://127.0.0.1:${port}`;
  let planRes;
  for (let i = 0; i < 150; i++) {
    try { planRes = await fetch(`${base}/api/plan`); break; } catch { await delay(100); }
  }
  assert.ok(planRes, 'demo server became reachable');
  assert.equal(planRes.status, 200);
  const planBody = await planRes.json();
  assert.equal(planBody.demoMode, true);
  assert.equal(planBody.projectId, 'saas-launch');
  assert.equal(planBody.data.project, 'AI SaaS 2.0 Launch');
  assert.deepEqual(planBody.errors, []);

  // Empty cwd must remain untouched
  assert.deepEqual(await readdir(emptyCwd), []);

  const projectsBody = await (await fetch(`${base}/api/projects`)).json();
  assert.equal(projectsBody.demoMode, true);
  assert.equal(projectsBody.projects.length, 2);

  const claimsBody = await (await fetch(`${base}/api/claims?project=saas-launch`)).json();
  assert.equal(claimsBody.summary.active, 2);
  assert.equal(claimsBody.summary.stale, 1);

  const decisionsBody = await (await fetch(`${base}/api/decisions?project=saas-launch`)).json();
  assert.equal(decisionsBody.summary.pending, 2);
  assert.equal(decisionsBody.summary.resolved, 1);

  const teamBody = await (await fetch(`${base}/api/team/overview`)).json();
  assert.equal(teamBody.demoMode, true);
  assert.ok(teamBody.summary.collisionCount >= 1, 'demo team overview exposes cross-project collision');

  assert.match(stdout, /演示沙盒模式/);
});

test('English --demo sandbox and buildLiveDemoHtml generate clean English plans, HITL decisions, and static demo HTML', () => {
  const fixedToday = '2030-05-15';
  const fixedNow = Date.parse('2030-05-15T10:00:00Z');
  const sandbox = createDemoSandbox({ today: fixedToday, now: fixedNow, initGit: false, lang: 'en' });
  try {
    assert.equal(sandbox.lang, 'en');
    const primaryRaw = readFileSync(sandbox.projects[0].planPath, 'utf8');
    const parsed = parseFrontMatter(primaryRaw);
    assert.deepEqual(validate(parsed), []);
    assert.equal(parsed.milestones[0].name, 'Core Platform & Auth');
    assert.doesNotMatch(primaryRaw, /[\u4e00-\u9fff]/);

    const decCfg = readDecisions(sandbox.projects[0].planPath);
    assert.match(decCfg.decisions[0].question, /multi-region OAuth session storage/i);
    assert.doesNotMatch(JSON.stringify(decCfg.decisions), /[\u4e00-\u9fff]/);
  } finally {
    cleanupDemoSandbox(sandbox.rootDir);
  }

  const html = buildLiveDemoHtml({ today: fixedToday, locale: 'en', theme: 'dark' });
  assert.match(html, /<html lang="en">/);
  assert.match(html, /data-theme="dark"/);
  assert.match(html, /AI SaaS 2\.0 Launch/);
  assert.match(html, /Task Cockpit Live Preview/);
  assert.doesNotMatch(html, /离线只读快照|风险预警|人员负载/);
});
