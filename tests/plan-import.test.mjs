import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import {
  applySheetMerges,
  buildCsvTemplate,
  buildPlanFromOutline,
  buildPlanFromTable,
  CLEAN_DEFAULT_CALENDAR,
  CSV_EXPORT_HEADERS,
  detectColumnMapping,
  escapeCsvCell,
  exportPlanCsv,
  formatImportError,
  installPlanImport,
  normalizeImportDate,
  parseDelimitedTable,
  parseOutlineText,
  replaceAsciiQuotes,
  stripFormulaPrefix,
} from '../web/plan-import.js';
import { createPlanDraftStore } from '../web/plan-draft.js';
import { setLocale, translatePhrase } from '../web/i18n.js';
import { validatePlanRoundTrip } from '../server/routes-m32.mjs';
import { buildStandaloneHtml } from '../server/exporter.mjs';

const ROOT = resolve('.');

function createMockDialogDom() {
  const elements = new Map();
  const makeEl = (id, tagName = 'DIV') => {
    const listeners = {};
    const attrs = {};
    const classes = new Set();
    const el = {
      id,
      tagName,
      value: '',
      checked: false,
      disabled: false,
      hidden: false,
      open: false,
      innerHTML: '',
      textContent: '',
      files: [],
      options: [],
      dataset: {},
      classList: {
        add(c) { classes.add(c); },
        remove(c) { classes.delete(c); },
        toggle(c, force) {
          if (force === undefined) {
            if (classes.has(c)) classes.delete(c);
            else classes.add(c);
          } else if (force) classes.add(c);
          else classes.delete(c);
        },
        contains: (c) => classes.has(c),
      },
      setAttribute(k, v) { attrs[k] = String(v); },
      getAttribute(k) { return Object.hasOwn(attrs, k) ? attrs[k] : null; },
      addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
      removeEventListener(type, fn) {
        if (!listeners[type]) return;
        listeners[type] = listeners[type].filter((item) => item !== fn);
      },
      async dispatch(type, ev = {}) {
        const event = {
          preventDefault() { this.defaultPrevented = true; },
          defaultPrevented: false,
          target: el,
          ...ev,
        };
        for (const fn of [...(listeners[type] || [])]) {
          await fn(event);
        }
        return event;
      },
      showModal() { this.open = true; },
      close() { this.open = false; },
      querySelectorAll() { return []; },
    };
    return el;
  };

  const tabButtons = ['file', 'paste', 'outline'].map((tab) => {
    const btn = makeEl(`tab-${tab}`, 'BUTTON');
    btn.dataset = { importTab: tab };
    return btn;
  });

  const ids = [
    'importPlanDialog', 'importTabs', 'importPaneFile', 'importPanePaste', 'importPaneOutline',
    'importDropZone', 'importFileInput', 'importFileMeta', 'importSheetControls', 'importSheetSelect',
    'importMergeInherit', 'importDownloadTemplateBtn', 'importPasteInput', 'importOutlineInput',
    'importTargetMode', 'importProjectNameRow', 'importProjectName', 'importStartDate',
    'importCalendarModeRow', 'importCalendarMode', 'importDemoNotice', 'importMappingBar',
    'importValidationStatus', 'importWarningsBox', 'importPreviewTable', 'importDialogStatus',
    'importValidateBtn', 'importConfirmBtn', 'closeImportDialog', 'closeImportDialogTop',
  ];
  for (const id of ids) elements.set(id, makeEl(id));
  elements.get('importTabs').querySelectorAll = () => tabButtons;
  elements.get('importTargetMode').options = [
    { value: 'new', disabled: false },
    { value: 'append', disabled: false },
  ];
  elements.get('importTargetMode').value = 'new';
  elements.get('importCalendarMode').options = [
    { value: 'clean', disabled: false },
    { value: 'current', disabled: false },
  ];
  elements.get('importCalendarMode').value = 'clean';
  elements.get('importMergeInherit').checked = true;

  return { $: (id) => elements.get(id) || null, elements, tabButtons };
}

test('T-156: RFC 4180 CSV with BOM/quotes/newlines, TSV paste, stage downward inheritance, and XLSX vertical merges', () => {
  const csv = '\uFEFF阶段,任务名称,负责人,开始日期,结束日期,前置依赖\r\n'
    + '需求阶段,"撰写 ""核心, 需求""\n含换行说明",alice,2026-12-21,2026-12-22,\r\n'
    + ',"接口评审",bob,2026/12/23,2026.12.24,2\r\n';
  const parsedCsv = parseDelimitedTable(csv);
  assert.equal(parsedCsv.delimiter, ',');
  assert.equal(parsedCsv.rows.length, 3);
  assert.equal(parsedCsv.rows[1][1], '撰写 "核心, 需求"\n含换行说明');

  const csvResult = buildPlanFromTable(parsedCsv, { projectName: 'CSV "测试" 项目', startDate: '2026-12-21' });
  assert.equal(csvResult.errors.length, 0);
  assert.equal(csvResult.plan.project, 'CSV “测试” 项目');
  assert.equal(csvResult.plan.milestones.length, 1);
  assert.equal(csvResult.plan.milestones[0].name, '需求阶段');
  assert.equal(csvResult.plan.tasks.length, 2);
  assert.equal(csvResult.plan.tasks[0].title, '撰写 “核心, 需求” 含换行说明');
  assert.equal(csvResult.plan.tasks[1].milestone, csvResult.plan.milestones[0].id);
  assert.deepEqual(csvResult.plan.tasks[1].deps, ['T-1']);

  const checkedCsv = validatePlanRoundTrip(csvResult.plan, { root: ROOT });
  assert.equal(checkedCsv.valid, true, checkedCsv.errors.join('; '));

  // Excel / WPS / Feishu TSV paste with stage inheritance
  const tsv = '阶段\t任务\t负责人\t工期\t前置\n'
    + '研发阶段\t数据建模\talice\t2天\t\n'
    + '\t服务开发\tbob\t3d\t#2\n';
  const parsedTsv = parseDelimitedTable(tsv);
  assert.equal(parsedTsv.delimiter, '\t');
  const tsvResult = buildPlanFromTable(parsedTsv, { projectName: 'TSV 粘贴', startDate: '2026-12-21' });
  assert.equal(tsvResult.errors.length, 0);
  assert.equal(tsvResult.plan.milestones.length, 1);
  assert.equal(tsvResult.plan.milestones[0].name, '研发阶段');
  assert.equal(tsvResult.plan.tasks[1].milestone, 'M1');
  assert.deepEqual(tsvResult.plan.tasks[1].deps, ['T-1']);
  assert.equal(tsvResult.plan.tasks[0].start, '2026-12-21');
  assert.equal(tsvResult.plan.tasks[0].end, '2026-12-22');
  assert.equal(tsvResult.plan.tasks[1].start, '2026-12-23');
  assert.equal(tsvResult.plan.tasks[1].end, '2026-12-25');

  // XLSX vertical merge cell propagation
  const sheet = {
    name: '排期表',
    rows: [
      ['阶段', '任务名称', '负责人', '工期'],
      ['上线准备', '压测演练', 'alice', '2'],
      ['', '灰度发布', 'bob', '2'],
      ['', '全量切流', 'carol', '1'],
    ],
    merges: [{ s: { r: 1, c: 0 }, e: { r: 3, c: 0 } }],
  };
  const expanded = applySheetMerges(sheet, { inheritVertical: true });
  assert.equal(expanded[2][0], '上线准备');
  assert.equal(expanded[3][0], '上线准备');
  const notExpanded = applySheetMerges(sheet, { inheritVertical: false });
  assert.equal(notExpanded[2][0], '');
  assert.equal(notExpanded[3][0], '');

  // Manual column mapping override
  const customTable = parseDelimitedTable('ColA,ColB,ColC\n设计文档,alice,2026-12-21');
  const mapped = detectColumnMapping(customTable.rows, { title: 0, owner: 1, start: 2 });
  assert.equal(mapped.mapping.title, 0);
  assert.equal(mapped.mapping.owner, 1);
  assert.equal(mapped.mapping.start, 2);
});

test('T-156: outline / meeting notes parser handles stages, metadata, prev deps, and plain-line fallback', () => {
  const outline = [
    '# 阶段一：需求调研 (2026-12-25)',
    '- 竞品分析 @alice 2天',
    '- 方案评审 | bob | 3d | 接上一项',
    '[阶段] 阶段二：开发联调 (12-31)',
    '1. 核心接口实现 @carol 2个工作日 接T-2',
    '- [x] 联调环境搭建 | dave | 1天',
  ].join('\n');

  const parsed = parseOutlineText(outline, { baseYear: 2026 });
  assert.equal(parsed.rows.length, 4);
  assert.equal(parsed.rows[0].milestoneName, '阶段一：需求调研');
  assert.equal(parsed.rows[0].milestoneDue, '2026-12-25');
  assert.equal(parsed.rows[0].title, '竞品分析');
  assert.equal(parsed.rows[0].owner, 'alice');
  assert.equal(parsed.rows[0].durationDays, 2);
  assert.equal(parsed.rows[1].owner, 'bob');
  assert.equal(parsed.rows[1].durationDays, 3);
  assert.equal(parsed.rows[1].depPrev, true);
  assert.equal(parsed.rows[2].milestoneDue, '2026-12-31');
  assert.equal(parsed.rows[2].durationDays, 2);
  assert.equal(parsed.rows[3].statusRaw, 'done');
  assert.equal(parsed.rows[3].progressRaw, 100);

  const built = buildPlanFromOutline(outline, { projectName: '会议纪要项目', startDate: '2026-12-21' });
  assert.equal(built.errors.length, 0);
  assert.equal(built.plan.milestones.length, 2);
  assert.equal(built.plan.milestones[0].due, '2026-12-25');
  assert.equal(built.plan.milestones[1].due, '2026-12-31');
  assert.deepEqual(built.plan.tasks[1].deps, ['T-1']);
  assert.deepEqual(built.plan.tasks[2].deps, ['T-2']);
  assert.equal(built.plan.tasks[3].status, 'done');
  assert.equal(built.plan.tasks[3].progress, 100);
  assert.ok(built.plan.tasks[3].actualEnd);

  const checked = validatePlanRoundTrip(built.plan, { root: ROOT });
  assert.equal(checked.valid, true, checked.errors.join('; '));

  // Pure plain-line checklist fallback -> default M1 核心交付 & default 2 working days with warning
  const plain = '梳理客户名单\n确认试点方案\n启动内部培训';
  const fallback = buildPlanFromOutline(plain, { projectName: '纯清单项目', startDate: '2026-12-21' });
  assert.equal(fallback.plan.milestones.length, 1);
  assert.equal(fallback.plan.milestones[0].id, 'M1');
  assert.equal(fallback.plan.milestones[0].name, '核心交付');
  assert.equal(fallback.plan.tasks.length, 3);
  assert.equal(fallback.plan.tasks[0].start, '2026-12-21');
  assert.equal(fallback.plan.tasks[0].end, '2026-12-22');
  assert.ok(fallback.warnings.some((w) => w.includes('默认 2 个工作日')));
});

test('T-156: lenient date normalization, working calendar scheduling, and quote/newline sanitization', () => {
  assert.equal(normalizeImportDate('2026-12-21', 2026), '2026-12-21');
  assert.equal(normalizeImportDate('2026/1/5', 2026), '2026-01-05');
  assert.equal(normalizeImportDate('2026.2.9', 2026), '2026-02-09');
  assert.equal(normalizeImportDate('2026年12月25日', 2026), '2026-12-25');
  assert.equal(normalizeImportDate('12/28', 2026), '2026-12-28');
  assert.equal(normalizeImportDate('1月4日', 2027), '2027-01-04');
  assert.equal(normalizeImportDate('2026-02-30', 2026), null);
  assert.equal(replaceAsciiQuotes('say "hi" to "team"'), 'say “hi” to “team”');
  assert.equal(stripFormulaPrefix("'=SUM(A1:A2)"), '=SUM(A1:A2)');
  assert.equal(stripFormulaPrefix("'+1天"), '+1天');
  assert.equal(stripFormulaPrefix("normal"), 'normal');

  // Working calendar skips weekend (2026-12-26/27) and holiday (2026-12-25)
  const tsv = '任务\t工期\t前置\n任务A\t2天\t\n任务B\t2天\t#2';
  const res = buildPlanFromTable(parseDelimitedTable(tsv), {
    projectName: '日历测试',
    startDate: '2026-12-24',
    calendarConfig: {
      excludeWeekends: true,
      holidays: ['2026-12-25'],
      workdays: [],
    },
  });
  // Task A: Thu Dec 24 + skip Fri Dec 25 holiday + skip Sat/Sun -> Mon Dec 28
  assert.equal(res.plan.tasks[0].start, '2026-12-24');
  assert.equal(res.plan.tasks[0].end, '2026-12-28');
  // Task B: nextWorkingDayAfter Dec 28 -> Tue Dec 29, 2 working days -> Wed Dec 30
  assert.equal(res.plan.tasks[1].start, '2026-12-29');
  assert.equal(res.plan.tasks[1].end, '2026-12-30');
});

test('T-156: append mode respects archiveMeta watermark, remaps oldId/row deps, and surfaces dangling deps as warnings', () => {
  const existingPlan = {
    project: '现有项目',
    milestones: [{ id: 'M1', name: '既有阶段', due: '2026-12-25' }],
    tasks: [
      {
        id: 'T-5',
        title: '已有任务',
        owner: 'alice',
        milestone: 'M1',
        start: '2026-12-21',
        end: '2026-12-22',
        deps: [],
        status: 'done',
        progress: 100,
        actualStart: '2026-12-21',
        actualEnd: '2026-12-22',
      },
    ],
  };

  const csv = [
    '阶段,任务ID,任务名称,负责人,工期,前置依赖',
    '新增阶段,T-1,导入任务甲,bob,2天,T-5',
    ',T-2,导入任务乙,carol,2天,"T-1, T-999"',
    ',,导入任务丙,dave,1天,#3',
  ].join('\n');

  const result = buildPlanFromTable(parseDelimitedTable(csv), {
    mode: 'append',
    existingPlan,
    archiveMeta: { nextTaskId: 'T-160', nextMilestoneId: 'M10' },
    startDate: '2026-12-21',
  });

  assert.equal(result.errors.length, 0);
  assert.equal(result.importedMilestones.length, 1);
  assert.equal(result.importedMilestones[0].id, 'M10');
  assert.deepEqual(result.importedTasks.map((t) => t.id), ['T-160', 'T-161', 'T-162']);
  assert.equal(result.idMap['T-1'], 'T-160');
  assert.equal(result.idMap['T-2'], 'T-161');

  // T-160 depends on pre-existing T-5
  assert.deepEqual(result.importedTasks[0].deps, ['T-5']);
  // T-161 remaps old T-1 -> T-160, and warns about dangling T-999
  assert.deepEqual(result.importedTasks[1].deps, ['T-160']);
  assert.ok(result.warnings.some((w) => w.includes('T-999')));
  // T-162 references spreadsheet row #3 (which is T-2 -> T-161)
  assert.deepEqual(result.importedTasks[2].deps, ['T-161']);

  const checked = validatePlanRoundTrip(result.plan, { root: ROOT });
  assert.equal(checked.valid, true, checked.errors.join('; '));

  // Verify atomic import into createPlanDraftStore with single-step undo
  const draft = createPlanDraftStore({ plan: existingPlan, revision: 'rev-1' });
  draft.importPlan(result.plan);
  assert.equal(draft.present.tasks.length, 4);
  assert.equal(draft.canUndo, true);
  assert.equal(draft.undo(), true);
  assert.equal(draft.present.tasks.length, 1);
});

test('T-156: CSV export formula-injection defense, template generation, and lossless export -> re-import round-trip', () => {
  assert.equal(escapeCsvCell('=SUM(A1:A2)'), "'=SUM(A1:A2)");
  assert.equal(escapeCsvCell('+1天'), "'+1天");
  assert.equal(escapeCsvCell('-减项'), "'-减项");
  assert.equal(escapeCsvCell('−全角减'), "'−全角减");
  assert.equal(escapeCsvCell('@alice'), "'@alice");
  assert.equal(escapeCsvCell('\tleading'), "'\tleading");
  assert.equal(escapeCsvCell('a, b'), '"a, b"');

  const originalPlan = {
    project: '往返验证项目',
    milestones: [
      { id: 'M1', name: '启动阶段', due: '2026-12-25' },
      { id: 'M2', name: '交付阶段', due: '2026-12-30' },
    ],
    tasks: [
      {
        id: 'T-1',
        title: '=汇总指标, 含逗号',
        owner: '@alice',
        milestone: 'M1',
        start: '2026-12-21',
        end: '2026-12-22',
        deps: [],
        status: 'done',
        progress: 100,
        actualStart: '2026-12-21',
        actualEnd: '2026-12-22',
      },
      {
        id: 'T-2',
        title: '+1天缓冲与“核对”',
        owner: '-bob',
        milestone: 'M2',
        start: '2026-12-23',
        end: '2026-12-25',
        deps: ['T-1'],
        status: 'doing',
        progress: 60,
        actualStart: '2026-12-23',
        actualEnd: null,
      },
    ],
  };

  const csv = exportPlanCsv(originalPlan, CLEAN_DEFAULT_CALENDAR);
  assert.equal(csv.charCodeAt(0), 0xfeff, 'CSV export starts with UTF-8 BOM');
  assert.ok(csv.includes(CSV_EXPORT_HEADERS.join(',')));
  assert.ok(csv.includes(`"'=汇总指标, 含逗号"`));
  assert.ok(csv.includes("'@alice"));
  assert.ok(csv.includes("'+1天缓冲与“核对”"));
  assert.ok(csv.includes("'-bob"));

  // Re-import exported CSV and assert exact lossless round-trip
  const reimported = buildPlanFromTable(parseDelimitedTable(csv), {
    projectName: originalPlan.project,
    startDate: '2026-12-21',
  });
  assert.equal(reimported.errors.length, 0);
  assert.deepEqual(reimported.plan, originalPlan);

  const checked = validatePlanRoundTrip(reimported.plan, { root: ROOT });
  assert.equal(checked.valid, true, checked.errors.join('; '));

  // Template download produces valid importable CSV
  const templateCsv = buildCsvTemplate('2026-12-21');
  assert.equal(templateCsv.charCodeAt(0), 0xfeff);
  const templatePlan = buildPlanFromTable(parseDelimitedTable(templateCsv), { projectName: '模板项目' });
  assert.equal(templatePlan.errors.length, 0);
  assert.equal(templatePlan.plan.tasks.length, 2);
  assert.deepEqual(templatePlan.plan.tasks[1].deps, ['T-1']);
});

test('T-156: wizard UI handles demoMode guard, cockpit:open-import takeover, error translation, XSS escaping, and dryRun validation', async (t) => {
  const prevAdd = globalThis.addEventListener;
  const prevRemove = globalThis.removeEventListener;
  const prevDispatch = globalThis.dispatchEvent;
  const listeners = {};
  globalThis.addEventListener = (type, fn) => { (listeners[type] ||= []).push(fn); };
  globalThis.removeEventListener = (type, fn) => {
    if (listeners[type]) listeners[type] = listeners[type].filter((item) => item !== fn);
  };
  globalThis.dispatchEvent = (ev) => {
    for (const fn of [...(listeners[ev.type] || [])]) fn(ev);
    return !ev.defaultPrevented;
  };
  t.after(() => {
    globalThis.addEventListener = prevAdd;
    globalThis.removeEventListener = prevRemove;
    globalThis.dispatchEvent = prevDispatch;
    setLocale('zh');
  });

  const { $, elements } = createMockDialogDom();
  let demoMode = true;
  const fetchCalls = [];
  let createdProject = null;
  let appendedPlan = null;

  const wizard = installPlanImport({
    $,
    getLive: () => ({
      projectId: 'default',
      data: {
        project: '当前项目',
        milestones: [{ id: 'M1', name: '现有阶段', due: '2026-12-25' }],
        tasks: [{
          id: 'T-1', title: '既有任务', owner: 'alice', milestone: 'M1',
          start: '2026-12-21', end: '2026-12-22', deps: [], status: 'todo', progress: 0,
          actualStart: null, actualEnd: null,
        }],
      },
      archiveMeta: { nextTaskId: 'T-10', nextMilestoneId: 'M3' },
    }),
    getCalendar: () => ({ excludeWeekends: true, holidays: ['2026-12-25'], workdays: [] }),
    isDemoMode: () => demoMode,
    today: () => '2026-12-21',
    onCreatedProject: async (proj) => { createdProject = proj; },
    onAppendToDraft: (plan) => { appendedPlan = plan; },
    fetchImpl: async (url, opts = {}) => {
      fetchCalls.push({ url, method: opts.method || 'GET', body: opts.body });
      if (url.startsWith('/api/import/xlsx')) {
        return {
          ok: false,
          status: 400,
          json: async () => ({ ok: false, code: 'LEGACY_XLS_UNSUPPORTED', message: 'raw' }),
        };
      }
      if (url === '/api/projects/create-managed') {
        const body = JSON.parse(opts.body);
        if (body.dryRun) {
          return { ok: true, json: async () => ({ ok: true, valid: true, normalizedPlan: body.initialPlan, errors: [], warnings: [] }) };
        }
        return { ok: true, json: async () => ({ ok: true, project: { id: 'p-new', name: body.name } }) };
      }
      if (url === '/api/plan/validate') {
        const body = JSON.parse(opts.body);
        return { ok: true, json: async () => ({ ok: true, valid: true, normalizedPlan: body.plan, errors: [], warnings: [] }) };
      }
      return { ok: true, json: async () => ({}) };
    },
  });
  t.after(() => wizard.destroy());

  // 1) cockpit:open-import takeover opens the requested tab and prevents default fallback
  const openEv = { type: 'cockpit:open-import', detail: { tab: 'outline' }, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
  const notCancelled = globalThis.dispatchEvent(openEv);
  assert.equal(notCancelled, false, 'cockpit:open-import should be handled via preventDefault()');
  assert.equal(elements.get('importPlanDialog').open, true);
  assert.equal(elements.get('importPaneOutline').hidden, false);

  // 2) demoMode blocks creating new managed project
  elements.get('importTargetMode').value = 'new';
  await elements.get('importTargetMode').dispatch('change');
  assert.equal(elements.get('importDemoNotice').hidden, false);
  assert.match(elements.get('importDemoNotice').textContent, /只读/);

  // 3) XSS payload in outline is escaped in preview & warnings
  elements.get('importOutlineInput').value = '# <script>alert(1)</script>\n- <img src=x onerror=alert(2)> @<b>eve</b> 2天 接T-999';
  await elements.get('importOutlineInput').dispatch('input');
  await wizard.runServerValidation();
  assert.doesNotMatch(elements.get('importPreviewTable').innerHTML, /<script>|<img|<b>/);
  assert.match(elements.get('importPreviewTable').innerHTML, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(elements.get('importWarningsBox').innerHTML, /&lt;img src=x onerror=alert\(2\)&gt;/);
  // Confirm button remains disabled in demoMode for 'new' target
  assert.equal(elements.get('importConfirmBtn').disabled, true);

  // 4) dryRun used CLEAN_DEFAULT_CALENDAR (M10: never borrows current project's Dec 25 holiday)
  const dryRunCall = fetchCalls.find((c) => c.url === '/api/projects/create-managed');
  assert.ok(dryRunCall);
  assert.equal(JSON.parse(dryRunCall.body).dryRun, true);
  assert.deepEqual(JSON.parse(dryRunCall.body).calendar.holidays, CLEAN_DEFAULT_CALENDAR.holidays);

  // 5) Append mode works even in demoMode (calls /api/plan/validate and appends to draft)
  elements.get('importTargetMode').value = 'append';
  await elements.get('importTargetMode').dispatch('change');
  await wizard.runServerValidation();
  assert.ok(fetchCalls.some((c) => c.url === '/api/plan/validate'));
  assert.equal(elements.get('importConfirmBtn').disabled, false);
  await elements.get('importConfirmBtn').dispatch('click');
  assert.ok(appendedPlan);
  assert.equal(appendedPlan.tasks.length, 2);
  assert.equal(appendedPlan.tasks[1].id, 'T-10');

  // 6) Non-demo mode allows creating managed project
  demoMode = false;
  wizard.open({ tab: 'paste', targetMode: 'new' });
  elements.get('importProjectName').value = '新建导入项目';
  elements.get('importPasteInput').value = '阶段\t任务名称\t负责人\t工期\nM1\t首批任务\talice\t2天';
  await elements.get('importPasteInput').dispatch('input');
  await wizard.runServerValidation();
  assert.equal(elements.get('importConfirmBtn').disabled, false);
  await elements.get('importConfirmBtn').dispatch('click');
  assert.deepEqual(createdProject, { id: 'p-new', name: '新建导入项目' });

  // 7) Server error code translation for .xls upload
  wizard.open({ tab: 'file', targetMode: 'new' });
  await wizard.handleFileSelected({
    name: 'legacy.xls',
    async arrayBuffer() { return new Uint8Array([0xd0, 0xcf, 0x11, 0xe0]).buffer; },
  });
  assert.match(elements.get('importDialogStatus').textContent, /\.xls/);
});

test('T-156: wizard UI supports multi-sheet xlsx switching, merge inheritance toggle, and manual column mapping', async (t) => {
  const { $, elements } = createMockDialogDom();
  const sheets = [
    {
      name: '阶段排期',
      rows: [
        ['阶段', '任务名称', '负责人', '工期'],
        ['M1阶段', '任务甲', 'alice', '2'],
        ['', '任务乙', 'bob', '2'],
      ],
      merges: [{ s: { r: 1, c: 0 }, e: { r: 2, c: 0 } }],
    },
    {
      name: '备选清单',
      rows: [
        ['任务名称', '自定义归属'],
        ['备选任务', 'carol'],
      ],
      merges: [],
    },
  ];
  const wizard = installPlanImport({
    $,
    today: () => '2026-12-21',
    fetchImpl: async (url, opts = {}) => {
      if (url.startsWith('/api/import/xlsx')) {
        return { ok: true, json: async () => ({ ok: true, filename: 'plan.xlsx', sheetCount: 2, sheets }) };
      }
      if (url === '/api/projects/create-managed') {
        const body = JSON.parse(opts.body);
        return { ok: true, json: async () => ({ ok: true, valid: true, normalizedPlan: body.initialPlan, errors: [], warnings: [] }) };
      }
      return { ok: true, json: async () => ({}) };
    },
  });
  t.after(() => wizard.destroy());

  wizard.open({ tab: 'file', targetMode: 'new' });
  await wizard.handleFileSelected({
    name: 'plan.xlsx',
    async arrayBuffer() { return new Uint8Array([0x50, 0x4b, 0x03, 0x04]).buffer; },
  });
  assert.equal(elements.get('importSheetControls').hidden, false);
  assert.match(elements.get('importSheetSelect').innerHTML, /阶段排期/);
  assert.match(elements.get('importSheetSelect').innerHTML, /备选清单/);
  assert.equal(wizard.getPreview().plan.tasks.length, 2);
  assert.equal(wizard.getPreview().plan.milestones[0].name, 'M1阶段');

  // Switch to Sheet 2 and manually map 自定义归属 (col 1) -> owner
  elements.get('importSheetSelect').value = '1';
  await elements.get('importSheetSelect').dispatch('change');
  assert.equal(wizard.getPreview().plan.tasks.length, 1);
  assert.equal(wizard.getPreview().plan.tasks[0].title, '备选任务');
  assert.equal(wizard.getPreview().plan.tasks[0].owner, 'unassigned');

  await elements.get('importMappingBar').dispatch('change', {
    target: { closest: () => ({ dataset: { importMap: 'owner' }, value: '1' }) },
  });
  assert.equal(wizard.getPreview().plan.tasks[0].owner, 'carol');
});

test('T-156: bilingual purity for all import error codes, UI chrome, and index.html import dialog', () => {
  const errorCodes = [
    'LEGACY_XLS_UNSUPPORTED',
    'ENCRYPTED_XLSX_UNSUPPORTED',
    'XLSX_LIMIT_EXCEEDED',
    'UNSAFE_XML',
    'XLSX_PARSER_BUSY',
    'INVALID_XLSX',
    'UNSUPPORTED_MEDIA_TYPE',
    'DEMO_READ_ONLY',
  ];

  setLocale('zh');
  for (const code of errorCodes) {
    const zh = formatImportError(code);
    assert.ok(zh.length > 5, `${code} zh message non-empty`);
  }

  setLocale('en');
  for (const code of errorCodes) {
    const en = formatImportError(code);
    assert.ok(en.length > 5, `${code} en message non-empty`);
    assert.doesNotMatch(en, /[\u4e00-\u9fff]/, `${code} EN translation must have zero Chinese: ${en}`);
  }

  const uiPhrases = [
    '快速导入',
    '导出 Excel (.csv)',
    '三合一快速导入计划',
    'Excel / CSV 文件',
    '粘贴表格 (TSV)',
    '会议纪要 / 大纲',
    '下载标准 CSV 模板',
    '纵向合并单元格自动向下继承',
    '新建为本机托管项目',
    '追加到当前计划草稿',
    '使用干净默认日历（排除周末）',
    '复制当前项目工作日历',
    '列头映射（可手动调整）',
    '服务端往返校验通过',
    '服务端校验未通过，请修正下方问题',
    '创建托管项目',
    '合入当前草稿',
    '已导入 5 项任务到规划表草稿，确认后点击保存计划',
  ];
  for (const phrase of uiPhrases) {
    const en = translatePhrase(phrase);
    assert.notEqual(en, phrase, `missing EN translation for ${phrase}`);
    assert.doesNotMatch(en, /[\u4e00-\u9fff]/, `Chinese leaked in EN translation for ${phrase}: ${en}`);
  }

  // Audit all Chinese text & translatable attributes inside <dialog id="importPlanDialog"> in web/index.html
  const indexHtml = readFileSync(resolve('web/index.html'), 'utf8');
  const dialogMatch = /<dialog id="importPlanDialog"[\s\S]*?<\/dialog>/.exec(indexHtml);
  assert.ok(dialogMatch, 'importPlanDialog should exist in web/index.html');
  const dialogHtml = dialogMatch[0];
  const textMatches = [...dialogHtml.matchAll(/>([^<]+)</g)].map((m) => m[1].trim()).filter((s) => /[\u4e00-\u9fff]/.test(s));
  for (const text of textMatches) {
    const translated = translatePhrase(text);
    assert.doesNotMatch(translated, /[\u4e00-\u9fff]/, `untranslated dialog text in EN mode: "${text}" -> "${translated}"`);
  }
  const attrMatches = [...dialogHtml.matchAll(/\b(?:aria-label|title|placeholder)="([^"]+)"/g)]
    .map((m) => m[1].replaceAll('&#9;', '\t').replaceAll('&#10;', '\n'))
    .filter((s) => /[\u4e00-\u9fff]/.test(s));
  for (const attrVal of attrMatches) {
    const translated = translatePhrase(attrVal);
    assert.doesNotMatch(translated, /[\u4e00-\u9fff]/, `untranslated dialog attr in EN mode: "${attrVal}" -> "${translated}"`);
  }
  setLocale('zh');
});

test('T-156: offline standalone HTML export remains strictly isolated from M32 import/update endpoints', () => {
  const plan = {
    project: '离线隔离验收项目',
    milestones: [{ id: 'M1', name: '核心交付', due: '2026-12-25' }],
    tasks: [
      {
        id: 'T-1',
        title: '核心任务',
        owner: 'alice',
        milestone: 'M1',
        start: '2026-12-21',
        end: '2026-12-24',
        deps: [],
        status: 'doing',
        progress: 50,
        actualStart: '2026-12-21',
        actualEnd: null,
      },
    ],
  };

  for (const locale of ['zh', 'en']) {
    const html = buildStandaloneHtml(
      { plan, today: '2026-12-22', exportedOn: '2026-12-22' },
      { locale, theme: 'dark', demoCta: true },
    );
    assert.doesNotMatch(html, /\/api\/import/, 'offline HTML must not reference /api/import');
    assert.doesNotMatch(html, /\/api\/update/, 'offline HTML must not reference /api/update');
    assert.doesNotMatch(html, /create-managed/, 'offline HTML must not reference create-managed');
  }

  // Also verify index.html includes importPlanDialog & buttons without altering existing report button IDs
  const indexHtml = readFileSync(resolve('web/index.html'), 'utf8');
  for (const id of ['importPlanDialog', 'openImportBtn', 'exportCsvBtn', 'exportMarkdown', 'exportSvg', 'exportHtmlBtn', 'copySummary', 'pushReportBtn']) {
    assert.ok(indexHtml.includes(`id="${id}"`), `web/index.html must contain id="${id}"`);
  }
});
