import assert from 'node:assert/strict';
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
