import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Script } from 'node:vm';
import {
  applyServerLocaleHint,
  getLocale,
  initLocale,
  normalizeLocale,
  setLocale,
  translateDomTree,
  translatePhrase,
} from '../web/i18n.js';
import { buildStandaloneHtml, normalizeExportOptions } from '../server/exporter.mjs';

test('i18n translates exact labels, dynamic patterns, and preserves English/code strings', () => {
  assert.equal(normalizeLocale('en-US'), 'en');
  assert.equal(normalizeLocale('zh-CN'), 'zh');
  assert.equal(normalizeLocale('fr-FR'), '');

  assert.equal(translatePhrase('任务时间线驾驶舱'), 'Task Cockpit');
  assert.equal(translatePhrase('待人类决策（HITL）'), 'Awaiting Human Decision (HITL)');
  assert.equal(translatePhrase('⚠ 2 待决策'), '⚠ 2 Pending');
  assert.equal(translatePhrase('预计延期 3 天 (2026-12-15)'), 'Est. +3d slip (2026-12-15)');
  assert.equal(translatePhrase('完成 4/13 项'), '4/13 done');
  assert.equal(translatePhrase('应达 68%'), 'Target 68%');
  assert.equal(translatePhrase('剩余 12.5 天当量 · 7 日速率 1.4 · 预计 2026-12-18'), '12.5d remaining · 7d velocity 1.4 · Est. 2026-12-18');
  assert.equal(translatePhrase('Auth migration 被阻塞'), 'Auth migration is blocked');
  assert.equal(translatePhrase('Already English 100%'), 'Already English 100%');
  assert.equal(translatePhrase('延期完成'), 'Completed Late');
  assert.equal(translatePhrase('已延期'), 'Overdue');
  assert.equal(translatePhrase('负责人：alice · ⚠️ 租约已超时 12m · 可接管'),
    'Owner: alice · ⚠️ Lease expired 12m ago · Takeover available');
  assert.equal(translatePhrase('任务正在执行，请提供当前认领信息或等待释放'),
    'This task has an active claim. Supply the lease or wait for release.');
  assert.equal(translatePhrase('租约已失效或被接管，请重新读取任务'), 'The lease expired or was taken over. Reload the task.');
  assert.equal(translatePhrase('已延期 11 天'), '11d overdue');
  assert.equal(translatePhrase('延期完成 4 天'), 'Completed 4d late');
  assert.equal(translatePhrase('M1 · 预计延期 30 天(预计 2026-12-31)'), 'M1 · Est. +30d late (2026-12-31)');
  assert.equal(translatePhrase('决策项 DEC-1 已完成裁决 (approved)'), 'Decision DEC-1 is already resolved (approved)');
});

test('translateDomTree round-trips zh -> en -> zh without mutating code blocks', () => {
  const makeText = (val) => ({ nodeType: 3, nodeValue: val });
  const makeEl = (tag, attrs = {}, children = []) => ({
    nodeType: 1,
    tagName: tag.toUpperCase(),
    attrs: { ...attrs },
    childNodes: children,
    getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null; },
    setAttribute(k, v) { this.attrs[k] = String(v); },
  });

  const titleText = makeText('项目总览');
  const codeText = makeText('保持中文代码');
  const btn = makeEl('button', { title: '同步 Git', 'aria-label': '历史归档' }, [makeText('同步 Git')]);
  const codeEl = makeEl('code', {}, [codeText]);
  const root = makeEl('div', {}, [titleText, btn, codeEl]);

  translateDomTree(root, 'en');
  assert.equal(titleText.nodeValue, 'Overview');
  assert.equal(btn.childNodes[0].nodeValue, 'Sync Git');
  assert.equal(btn.getAttribute('title'), 'Sync Git');
  assert.equal(btn.getAttribute('aria-label'), 'Archives');
  assert.equal(codeText.nodeValue, '保持中文代码');

  translateDomTree(root, 'zh');
  assert.equal(titleText.nodeValue, '项目总览');
  assert.equal(btn.childNodes[0].nodeValue, '同步 Git');
  assert.equal(btn.getAttribute('title'), '同步 Git');
  assert.equal(btn.getAttribute('aria-label'), '历史归档');
});

test('locale resolution defaults to zh in Node and respects ?lang and server hint precedence', () => {
  assert.equal(initLocale({ search: '', navLang: '' }), 'zh');
  assert.equal(applyServerLocaleHint('en'), 'en');
  assert.equal(getLocale(), 'en');

  assert.equal(initLocale({ search: '?lang=zh', navLang: 'en-US' }), 'zh');
  // Explicit ?lang pins locale so server hint does not override it.
  assert.equal(applyServerLocaleHint('en'), 'zh');

  setLocale('zh');
  assert.equal(getLocale(), 'zh');
});

test('T-150: EN-mode regression gaps stay fully English (Today / Follow-Up / Risks / pagination / archive / handoff / HITL)', () => {
  const cases = [
    ['当前没有正在开发的任务。', 'No tasks in progress.'],
    ['当前没有阻塞、逾期或 7 天内到期的任务。', 'No blocked, overdue, or due-within-7-days tasks.'],
    ['当前没有前置已完成的待开始任务。', 'No ready-to-start tasks with completed prerequisites.'],
    ['当前条件下没有需要跟进的任务。', 'No tasks need follow-up under the current filters.'],
    ['暂无需要关注的风险', 'No risks need attention'],
    ['上一页', 'Prev'],
    ['下一页', 'Next'],
    ['编号', 'ID'],
    ['完成日', 'Completed'],
    ['现在可开工', 'Ready Now'],
    ['已认领·待更新进度', 'Claimed · pending update'],
    ['最大任务号', 'Max Task ID'],
    ['预估/实际工时', 'Est. / Actual Hours'],
    ['归档里程碑', 'Archived Milestones'],
    ['该任务已完成，无需认领，可直接复制说明。', 'This task is done; no claim needed. Copy the brief directly.'],
    ['已复制开工说明到剪贴板，任务状态与认领锁均未改动。', 'Handoff brief copied to clipboard; task status and claim lock unchanged.'],
    ['当前项目暂无 AI 决策请求。', 'No AI decision requests in this project.'],
    ['今日行动负责人：全部负责人', 'Today Actions Owner: All Owners'],
    ['今日行动负责人：codex', 'Today Actions Owner: codex'],
    ['共 6 项 · 第 1 / 2 页', 'Total 6 · Page 1 / 2'],
    ['只读快照 · 2026-12_M1-M25.md', 'Read-only snapshot · 2026-12_M1-M25.md'],
    ['2026-12-03 · 25 阶段 · 119 任务 · 85.1 KB', '2026-12-03 · 25 stages · 119 tasks · 85.1 KB'],
    ['当前活跃体积 16.6 KB · 已归档 1 批（共 119 项任务）· 全局下一编号 T-150', 'Active 16.6 KB · Archived 1 batch(es) (119 tasks) · Next global ID T-150'],
    ['codex · 今天到期 · 进度 10%', 'codex · Due today · Progress 10%'],
    ['codex · 已逾期 3 天 · 当前 10%', 'codex · Overdue 3d · Now 10%'],
  ];
  for (const [zh, en] of cases) {
    const out = translatePhrase(zh);
    assert.equal(out, en, `translation of ${zh}`);
    assert.doesNotMatch(out, /[一-鿿]/, `no Chinese left in ${out}`);
  }
  assert.equal(
    translatePhrase('支持「仅复制说明（不改状态）」或「认领并复制说明（防多人/多智能体抢单）」。'),
    'Choose "Copy brief only (no state change)" or "Claim & copy brief (prevents multi-agent contention)".',
  );
  assert.equal(
    translatePhrase('选择左侧决策项以查看上下文，或等待 Agent 通过 MCP `plan_request_decision` 发起提问。'),
    'Select a decision on the left to view context, or wait for an agent to ask via MCP `plan_request_decision`.',
  );
});

test('T-150: translateDomTree localizes owner-filter aria-label and pagination text, then round-trips to zh', () => {
  const makeText = (val) => ({ nodeType: 3, nodeValue: val });
  const makeEl = (tag, attrs = {}, children = []) => ({
    nodeType: 1,
    tagName: tag.toUpperCase(),
    attrs: { ...attrs },
    childNodes: children,
    getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null; },
    setAttribute(k, v) { this.attrs[k] = String(v); },
  });
  const ownerBtn = makeEl('button', { 'aria-label': '今日行动负责人：全部负责人' }, [makeText('全部负责人')]);
  const pageText = makeText('共 6 项 · 第 1 / 2 页');
  const root = makeEl('div', {}, [ownerBtn, pageText]);

  translateDomTree(root, 'en');
  assert.equal(ownerBtn.getAttribute('aria-label'), 'Today Actions Owner: All Owners');
  assert.equal(ownerBtn.childNodes[0].nodeValue, 'All Owners');
  assert.equal(pageText.nodeValue, 'Total 6 · Page 1 / 2');

  translateDomTree(root, 'zh');
  assert.equal(ownerBtn.getAttribute('aria-label'), '今日行动负责人：全部负责人');
  assert.equal(pageText.nodeValue, '共 6 项 · 第 1 / 2 页');
});

test('exporter supports English locale, dark theme, and live demo CTA with valid CSP script', () => {
  const opts = normalizeExportOptions({ locale: 'en', theme: 'dark', demoCta: true }, '2026-12-05');
  assert.equal(opts.locale, 'en');
  assert.equal(opts.theme, 'dark');
  assert.equal(opts.demoCta, true);
  assert.throws(() => normalizeExportOptions({ locale: 'jp' }, '2026-12-05'), /语言/);
  assert.throws(() => normalizeExportOptions({ theme: 'neon' }, '2026-12-05'), /主题/);

  const plan = {
    project: 'AI SaaS 2.0 Launch',
    milestones: [{ id: 'M1', name: 'Core Platform', due: '2026-12-10' }],
    tasks: [
      { id: 'T-1', title: 'RBAC Auth', owner: 'alice', milestone: 'M1', start: '2026-12-01', end: '2026-12-04', deps: [], status: 'done', progress: 100, actualStart: '2026-12-01', actualEnd: '2026-12-04' },
      { id: 'T-2', title: 'Webhook Cutover', owner: 'codex', milestone: 'M1', start: '2026-12-04', end: '2026-12-08', deps: ['T-1'], status: 'blocked', progress: 30, actualStart: '2026-12-04', actualEnd: null },
    ],
  };
  const html = buildStandaloneHtml({ plan, today: '2026-12-05', exportedOn: '2026-12-05' }, opts);
  const [, script] = html.match(/<script>([\s\S]+)<\/script>/);
  assert.doesNotThrow(() => new Script(script));
  assert.match(html, /<html lang="en">/);
  assert.match(html, /data-theme="dark"/);
  assert.match(html, /Task Cockpit Live Preview/);
  assert.match(html, /Webhook Cutover is blocked/);
  assert.doesNotMatch(html, /离线只读快照|风险预警|人员负载/);
});

test('T-158: M32 UI labels, import warnings, project wizard and updater errors stay clean in EN and round-trip to ZH', () => {
  const i18nSrc = readFileSync(new URL('../web/i18n.js', import.meta.url), 'utf8');
  const exactStart = i18nSrc.indexOf('const ZH_EXACT = new Map([');
  const exactEnd = i18nSrc.indexOf('const ZH_PATTERNS');
  const exactBlock = i18nSrc.slice(exactStart, exactEnd);
  const seenKeys = new Set();
  const keyRegex = /^\s*\['((?:\\.|[^'\\])*)'/gm;
  let match;
  while ((match = keyRegex.exec(exactBlock))) {
    assert.equal(seenKeys.has(match[1]), false, `Duplicate ZH_EXACT key found: ${match[1]}`);
    seenKeys.add(match[1]);
  }

  const samples = [
    '工作区项目：M32 Browser Acceptance · 0%，有风险',
    '项目',
    '请求失败',
    '当前服务不支持此操作，请重启驾驶舱服务',
    '请求失败，请重试',
    '正在检查 plan/plan.md…',
    '确认创建并注册',
    '未找到计划。确认后将把以下模板写入所选目录的 plan/plan.md。',
    '未能确认计划状态，请重新检查',
    '正在注册项目…',
    '未找到本机 npm-cli.js，无法执行代理兜底检查',
    'npm 代理兜底失败',
    '当前运行时缺少 fetch 支持',
    '更新源地址无效',
    '第 2 行阶段名称 中的换行或英文双引号已规范化处理',
    '任务 T-12 名称 中的换行或英文双引号已规范化处理',
    '任务 T-12 负责人 中的换行或英文双引号已规范化处理',
    '任务 T-12（需求评审）忽略了指向自身的前置依赖「T-12」',
    '任务 T-1（立项）标记了「接上一项」，但它是首项任务，已忽略该依赖',
    '任务 T-1（立项）标记了「prev」，但它是首项任务，已忽略该依赖',
    '任务 T-15（联调）的前置依赖「T-99」无法解析，请核对后补充',
    '任务 T-18（发布）的结束日 2026-12-20 早于开始日 2026-12-22，已调整为 2026-12-22',
    '任务 T-19（设计）缺少结束日与工期，已按默认 3 个工作日推算',
    '任务 T-20（评审）缺少开始日与工期，已按默认 2 个工作日反推',
    '任务 T-21（验证）未提供起止日期与工期，已按默认 2 个工作日自动排期',
    '启动安装进程失败：权限不足',
    'npm 兜底返回了无效版本号：invalid-ver',
    'npm 返回了无效的版本号：empty',
  ];
  const userContent = /需求评审|立项|联调|发布|设计|评审|验证|权限不足/g;
  for (const zh of samples) {
    const en = translatePhrase(zh);
    assert.notEqual(en, zh, `Missing EN translation for: ${zh}`);
    assert.deepEqual(en.match(userContent), zh.match(userContent), `User content changed: ${en}`);
    assert.doesNotMatch(en.replace(userContent, ''), /[\u4e00-\u9fff]/, `EN interface text contains Chinese characters: ${en}`);
  }
});
