import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { compute, toDay, fromDay } from '../web/metrics.js';
import { computeBurndown, sanitizePlanForShare } from '../web/analysis.js';
import { startOfflineDashboard } from '../web/offline.js';

const asset = (name) => readFileSync(new URL('../web/' + name, import.meta.url), 'utf8');
const escapeText = (value) => String(value).replace(/[&<>"']/g,
  (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const jsonForScript = (data) => JSON.stringify(data).replace(/[<\u2028\u2029]/g,
  (char) => '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'));

export class ExportInputError extends Error {}

function localizeRiskText(text) {
  return String(text || '')
    .replace(/^(.+?)\s+被阻塞$/, '$1 is blocked')
    .replace(/^(.+?)\s+已逾期\s*(\d+)\s*天\(进度\s*(\d+)%\)$/, '$1 is $2d overdue ($3%)')
    .replace(/^(.+?)\s+落后计划\s*(\d+)\s*个百分点$/, '$1 is $2% behind schedule')
    .replace(/^(.+?)\s+受上游延期影响,预计晚\s*(\d+)\s*天$/, '$1 impacted by upstream delay (+$2d)')
    .replace(/^里程碑\s+(.+?)\s+预计延期\s*(\d+)\s*天\(预计\s*([^)]+)\)$/, 'Milestone $1 est. +$2d late ($3)');
}

const OFFLINE_DARK_CSS = `
body.offline[data-theme="dark"] {
  --bg: #09090b; --panel: #111114; --panel-2: #18181c; --c: #111114;
  --line: #27272a; --b: #27272a; --t: #f4f4f5; --m: #a1a1aa; --acc: #6366f1;
  background: #09090b; color: #f4f4f5;
}
body.offline[data-theme="dark"] .top { background: #111114; border-bottom-color: #27272a; }
body.offline[data-theme="dark"] .card,
body.offline[data-theme="dark"] .kpi,
body.offline[data-theme="dark"] .detail { background: #111114; border-color: #27272a; color: #f4f4f5; }
body.offline[data-theme="dark"] .offline-row { border-bottom-color: #27272a; }
body.offline[data-theme="dark"] .offline-row.offline-axis { background: #18181c; color: #a1a1aa; }
body.offline[data-theme="dark"] .offline-timeline details summary { background: #16161b; color: #f4f4f5; border-bottom-color: #27272a; }
body.offline[data-theme="dark"] .offline-task-name { background: #111114; color: #e4e4e7; border-right-color: #27272a; }
body.offline[data-theme="dark"] .offline-task-name:hover { background: #18181c; color: #fff; }
body.offline[data-theme="dark"] .offline-task-name[aria-pressed="true"] { background: rgba(99,102,241,0.22); color: #fff; }
body.offline[data-theme="dark"] .offline-plan-bar { background: rgba(99,102,241,0.28); border-color: rgba(99,102,241,0.55); }
body.offline[data-theme="dark"] .offline-actual { background: rgba(56,189,248,0.22); }
body.offline[data-theme="dark"] .offline-actual i { background: linear-gradient(90deg, #6366f1, #38bdf8); }
body.offline[data-theme="dark"] .burndown-chart svg { background: #18181c; border-color: #27272a; color: #a1a1aa; }
body.offline[data-theme="dark"] .offline-milestone progress { accent-color: #6366f1; }
body.offline[data-theme="dark"] .risks li { background: #18181c; border-color: #27272a; color: #e4e4e7; }
body.offline[data-theme="dark"] .risks li.red { border-left-color: #f43f5e; background: rgba(244,63,94,0.12); }
body.offline[data-theme="dark"] .risks li.yellow { border-left-color: #f59e0b; background: rgba(245,158,11,0.12); }
body.offline[data-theme="dark"] .gctrl button,
body.offline[data-theme="dark"] .scope-select { background: #18181c; color: #e4e4e7; border-color: #27272a; }
body.offline[data-theme="dark"] .gctrl button.on { background: #6366f1; color: #fff; border-color: #6366f1; }
body.offline[data-theme="dark"] table.load th,
body.offline[data-theme="dark"] table.load td { border-color: #27272a; }
body.offline[data-theme="dark"] table.load td.yellow { background: rgba(245,158,11,0.18); color: #fcd34d; }
body.offline[data-theme="dark"] table.load td.red { background: rgba(244,63,94,0.22); color: #fda4af; }
body.offline[data-theme="dark"] .offline-demo-bar { background: linear-gradient(90deg, rgba(99,102,241,0.18), rgba(56,189,248,0.12)); border: 1px solid rgba(99,102,241,0.35); border-radius: 10px; padding: 10px 14px; margin: 12px 16px 0; font-size: 13px; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; }
body.offline[data-theme="dark"] .offline-demo-bar code { background: rgba(255,255,255,0.08); padding: 2px 6px; border-radius: 5px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
body.offline[data-theme="dark"] .offline-demo-bar a { color: #818cf8; text-decoration: none; font-weight: 600; }
body.offline[data-theme="dark"] .offline-demo-bar a:hover { text-decoration: underline; }
`;

export function normalizeExportOptions(input, today) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) throw new ExportInputError('导出选项格式无效');
  const {
    maskOwners = false,
    stripInternalNotes = false,
    customTitle = '',
    today: reportDate = today,
    locale = 'zh',
    theme = 'light',
    demoCta = false,
  } = input;
  if (typeof maskOwners !== 'boolean' || typeof stripInternalNotes !== 'boolean' || typeof demoCta !== 'boolean') {
    throw new ExportInputError('脱敏选项须为布尔值');
  }
  if (typeof customTitle !== 'string' || customTitle.length > 160 || /[\r\n]/.test(customTitle)) {
    throw new ExportInputError('导出标题须为不超过 160 字的单行文本');
  }
  if (typeof reportDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(reportDate)
    || !Number.isFinite(toDay(reportDate)) || fromDay(toDay(reportDate)) !== reportDate) {
    throw new ExportInputError('统计日期须为有效的 YYYY-MM-DD 日期');
  }
  if (locale !== 'zh' && locale !== 'en') throw new ExportInputError('导出语言须为 zh 或 en');
  if (theme !== 'light' && theme !== 'dark') throw new ExportInputError('导出主题须为 light 或 dark');
  return { maskOwners, stripInternalNotes, customTitle, today: reportDate, locale, theme, demoCta };
}

export function buildStandaloneHtml(payload, options = {}) {
  const locale = options.locale === 'en' ? 'en' : 'zh';
  const theme = options.theme === 'dark' ? 'dark' : 'light';
  const demoCta = Boolean(options.demoCta);
  const en = locale === 'en';
  const { plan } = sanitizePlanForShare(payload.plan, options);
  const { today, exportedOn = today } = payload;
  let min = toDay(today), max = min;
  for (const date of [
    ...plan.milestones.map(({ due }) => due),
    ...plan.tasks.flatMap(({ start, end, actualStart, actualEnd }) => [start, end, actualStart, actualEnd]).filter(Boolean),
  ]) {
    min = Math.min(min, toDay(date));
    max = Math.max(max, toDay(date));
  }
  if (max - min > 3660) throw new ExportInputError('离线时间线日期跨度不能超过 3660 天');
  // 不复制传入 payload。只嵌入项目快照、由该快照计算的指标和明确允许的提交。
  const { summary, info, milestones, risks, load, weeks } = compute(plan, today);
  const localizedRisks = en ? risks.map((r) => ({ ...r, text: localizeRiskText(r.text) })) : risks;
  const snapshot = { plan, today, locale, metrics: { summary, info, milestones, risks: localizedRisks, load, weeks } };
  if (!options.maskOwners && !options.stripInternalNotes && payload.commits) {
    snapshot.commits = Object.fromEntries(plan.tasks.filter(({ id }) => Array.isArray(payload.commits[id])).map(({ id }) =>
      [id, payload.commits[id].map(({ hash, date, subject }) => ({ hash, date, subject }))]));
  }
  const script = [
    "'use strict';", 'const DAY = 86400000;',
    'const toDay = ' + toDay.toString() + ';', 'const fromDay = ' + fromDay.toString() + ';',
    computeBurndown.toString(), startOfflineDashboard.toString(),
    'window.__OFFLINE_PLAN__ = ' + jsonForScript(snapshot) + ';',
    'startOfflineDashboard(window.__OFFLINE_PLAN__);',
  ].join('\n').replace(/\r\n?/g, '\n');
  const scriptHash = createHash('sha256').update(script).digest('base64');
  const S = en ? {
    htmlLang: 'en',
    subtitle: `Interactive Read-Only Snapshot · Exported ${escapeText(exportedOn)} · As of ${escapeText(today)}`,
    kpiAria: 'Progress overview',
    timeline: 'Timeline',
    timelineSub: 'Planned / Actual',
    zoomAria: 'Timeline zoom',
    fit: 'Fit', day: 'Day', week: 'Week', month: 'Month',
    expand: 'Expand All', collapse: 'Collapse All',
    detailPrompt: 'Click any task bar or title to inspect details.',
    burndown: 'Burndown',
    burnAria: 'Filter burndown milestone',
    milestones: 'Milestones',
    risks: 'Risk Alerts',
    load: 'Team Workload',
    loadSub: 'Weekly open tasks',
  } : {
    htmlLang: 'zh-CN',
    subtitle: `离线只读快照 · 导出于 ${escapeText(exportedOn)} · 统计日 ${escapeText(today)}`,
    kpiAria: '进度概况',
    timeline: '时间线',
    timelineSub: '计划 / 实际',
    zoomAria: '时间线缩放',
    fit: '适应', day: '日', week: '周', month: '月',
    expand: '全部展开', collapse: '全部折叠',
    detailPrompt: '点击任务查看详情。',
    burndown: '燃尽图',
    burnAria: '筛选燃尽图里程碑',
    milestones: '里程碑',
    risks: '风险预警',
    load: '人员负载',
    loadSub: '每周未完成任务数',
  };
  const demoBarHtml = demoCta
    ? `<div class="offline-demo-bar"><span><strong>Task Cockpit Live Preview</strong> — Zero-dependency local mission control &amp; MCP server. Try the full interactive sandbox (HITL Queue, Kanban, Agent Leases, Time Machine): <code>npx task-cockpit --demo --lang en</code></span><span><a href="https://github.com/guiqingle520/task-orchestration" rel="noopener">GitHub Repo →</a> · <a href="https://www.npmjs.com/package/task-cockpit" rel="noopener">npm →</a></span></div>`
    : '';
  const extraCss = theme === 'dark' ? OFFLINE_DARK_CSS : '';
  return `<!doctype html>
<html lang="${S.htmlLang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${scriptHash}'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>${escapeText(plan.project)}</title><style>${asset('style.css')}${extraCss}</style></head>
<body class="offline"${theme === 'dark' ? ' data-theme="dark"' : ''}>
<header class="top"><h1>${escapeText(plan.project)}</h1><div class="proj">${S.subtitle}</div></header>${demoBarHtml}
<section id="offlineKpis" class="kpis" aria-label="${S.kpiAria}"></section>
<main>
<section class="card"><h2>${S.timeline} <small>${S.timelineSub}</small></h2>
<div class="gctrl" id="offlineControls"><div class="seg" aria-label="${S.zoomAria}">
<button type="button" data-scale="fit">${S.fit}</button><button type="button" data-scale="day">${S.day}</button>
<button type="button" data-scale="week">${S.week}</button><button type="button" data-scale="month">${S.month}</button></div>
<button type="button" data-groups="expand">${S.expand}</button><button type="button" data-groups="collapse">${S.collapse}</button></div>
<div id="offlineGantt" class="offline-scroll"></div><div id="offlineDetail" class="detail" aria-live="polite">${S.detailPrompt}</div>
</section>
<aside>
<section class="card"><div class="card-head"><h2>${S.burndown}</h2><select id="offlineScope" class="scope-select" aria-label="${S.burnAria}"></select></div>
<div id="offlineBurnSummary" class="burndown-summary"></div><div id="offlineBurn" class="burndown-chart"></div></section>
<section class="card"><h2>${S.milestones}</h2><div id="offlineMilestones"></div></section>
<section class="card"><h2>${S.risks}</h2><ul id="offlineRisks" class="risks"></ul></section>
<section class="card"><h2>${S.load} <small>${S.loadSub}</small></h2><div id="offlineLoad" class="loadw"></div></section>
</aside></main>
<script>${script}</script></body></html>`;
}
