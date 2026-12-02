import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeCapacityConfig } from '../server/capacity.mjs';
import {
  CALENDAR_PRESETS,
  CALENDAR_REGIONS,
  CALENDAR_YEARS,
  CN_CALENDAR_PRESETS,
  addCalendarRange,
  applyCalendarPreset,
  buildMonthGrid,
  compressDateRanges,
  detectDefaultCalendarRegion,
  expandDateRange,
  findNearestMarkedMonth,
  formatDateRangeLabel,
  removeCalendarDate,
  removeCalendarRange,
  toggleCalendarDate,
  weekdayLabel,
} from '../web/calendar-editor.js';
import { installM5Panels } from '../web/m5-panels.js';

test('All 14 regional presets (7 regions x 2026/2027) pass normalizeCapacityConfig with zero overlaps', () => {
  assert.equal(CALENDAR_REGIONS.length, 7);
  assert.deepEqual(CALENDAR_YEARS, [2026, 2027]);
  assert.equal(Object.keys(CALENDAR_PRESETS).length, 14);
  assert.equal(Object.keys(CN_CALENDAR_PRESETS).length, 2);

  for (const preset of Object.values(CALENDAR_PRESETS)) {
    assert.ok(preset.holidays.length > 0, `${preset.id} should have holidays`);
    const normalized = normalizeCapacityConfig({
      hoursPerDay: 8,
      excludeWeekends: true,
      holidays: preset.holidays,
      workdays: preset.workdays,
      tasks: {},
    });
    assert.equal(normalized.holidays.length, preset.holidays.length, `${preset.id} has duplicate holidays`);
    assert.equal(normalized.workdays.length, preset.workdays.length, `${preset.id} has duplicate workdays`);
    const holidaySet = new Set(normalized.holidays);
    for (const wd of normalized.workdays) {
      assert.equal(holidaySet.has(wd), false, `${preset.id} has overlap on ${wd}`);
    }
  }

  // Spot-check key observed/substitute holidays per region
  assert.equal(CALENDAR_PRESETS['cn-2026'].holidays.includes('2026-10-01'), true);
  assert.equal(CALENDAR_PRESETS['cn-2026'].workdays.includes('2026-10-10'), true);
  assert.equal(CALENDAR_PRESETS['us-2026'].holidays.includes('2026-07-03'), true);
  assert.equal(CALENDAR_PRESETS['us-2026'].holidays.includes('2026-11-26'), true);
  assert.equal(CALENDAR_PRESETS['us-2027'].holidays.includes('2027-07-05'), true);
  assert.equal(CALENDAR_PRESETS['us-2027'].holidays.includes('2027-12-24'), true);
  assert.equal(CALENDAR_PRESETS['uk-2026'].holidays.includes('2026-04-03'), true);
  assert.equal(CALENDAR_PRESETS['uk-2026'].holidays.includes('2026-12-28'), true);
  assert.equal(CALENDAR_PRESETS['uk-2027'].holidays.includes('2027-12-27'), true);
  assert.equal(CALENDAR_PRESETS['uk-2027'].holidays.includes('2027-12-28'), true);
  assert.equal(CALENDAR_PRESETS['jp-2026'].holidays.includes('2026-05-06'), true);
  assert.equal(CALENDAR_PRESETS['jp-2026'].holidays.includes('2026-09-22'), true);
  assert.equal(CALENDAR_PRESETS['sg-2026'].holidays.includes('2026-08-10'), true);
  assert.equal(CALENDAR_PRESETS['hk-2026'].holidays.includes('2026-04-07'), true);
  assert.equal(CALENDAR_PRESETS['de-2026'].holidays.includes('2026-05-14'), true);
  assert.equal(CALENDAR_PRESETS['de-2026'].holidays.includes('2026-10-03'), true);
  assert.equal(weekdayLabel('2026-10-01'), '周四');

  assert.equal(detectDefaultCalendarRegion('zh-CN'), 'cn');
  assert.equal(detectDefaultCalendarRegion('zh-HK'), 'hk');
  assert.equal(detectDefaultCalendarRegion('en-US'), 'us');
  assert.equal(detectDefaultCalendarRegion('en-GB'), 'uk');
  assert.equal(detectDefaultCalendarRegion('ja-JP'), 'jp');
  assert.equal(detectDefaultCalendarRegion('en-SG'), 'sg');
  assert.equal(detectDefaultCalendarRegion('de-DE'), 'de');
});

test('toggleCalendarDate, addCalendarRange, and buildMonthGrid handle mutual exclusion and validation', () => {
  let cal = { holidays: [], workdays: [] };
  cal = toggleCalendarDate(cal, '2026-12-05', 'holiday');
  assert.deepEqual(cal.holidays, ['2026-12-05']);
  assert.deepEqual(cal.workdays, []);

  // Toggling same date as workday moves it out of holidays
  cal = toggleCalendarDate(cal, '2026-12-05', 'workday');
  assert.deepEqual(cal.holidays, []);
  assert.deepEqual(cal.workdays, ['2026-12-05']);

  // Toggling again removes it
  cal = toggleCalendarDate(cal, '2026-12-05', 'workday');
  assert.deepEqual(cal.workdays, []);

  // Range add expands inclusive days and overrides opposite list
  const added = addCalendarRange(
    { holidays: [], workdays: ['2026-10-03'] },
    '2026-10-01',
    '2026-10-03',
    'holiday',
  );
  assert.equal(added.count, 3);
  assert.deepEqual(added.holidays, ['2026-10-01', '2026-10-02', '2026-10-03']);
  assert.deepEqual(added.workdays, []);

  assert.throws(() => expandDateRange('2026-02-29', '2026-03-01'), /有效/);
  assert.throws(() => expandDateRange('2026-10-05', '2026-10-01'), /早于/);
  assert.throws(() => expandDateRange('2026-01-01', '2026-06-01'), /最多添加/);

  const removed = removeCalendarDate(added, '2026-10-02', 'holiday');
  assert.deepEqual(removed.holidays, ['2026-10-01', '2026-10-03']);

  const merged = applyCalendarPreset({ holidays: ['2026-10-10'], workdays: [] }, 'cn-2026');
  assert.equal(merged.workdays.includes('2026-10-10'), true);
  assert.equal(merged.holidays.includes('2026-10-10'), false);

  const mergedUs = applyCalendarPreset({ holidays: [], workdays: [] }, 'us', 2026);
  assert.equal(mergedUs.holidays.includes('2026-07-03'), true);
  assert.equal(mergedUs.workdays.length, 0);

  // 2026-12 starts on Tuesday -> 1 leading outside day (2026-11-30 Monday)
  const grid = buildMonthGrid(2026, 12);
  assert.equal(grid.label, '2026年12月');
  assert.equal(grid.cells[0].date, '2026-11-30');
  assert.equal(grid.cells[0].inMonth, false);
  const dec5 = grid.cells.find((c) => c.date === '2026-12-05');
  assert.equal(dec5.inMonth, true);
  assert.equal(dec5.isWeekend, true);

  // findNearestMarkedMonth jumps from empty Dec 2026 to Oct 2026 for cn-2026, Jan 2027 for cn-2027, stays Dec for us-2026
  assert.deepEqual(
    findNearestMarkedMonth([...CALENDAR_PRESETS['cn-2026'].holidays, ...CALENDAR_PRESETS['cn-2026'].workdays], 2026, 12),
    { year: 2026, month: 10 },
  );
  assert.deepEqual(
    findNearestMarkedMonth([...CALENDAR_PRESETS['cn-2027'].holidays, ...CALENDAR_PRESETS['cn-2027'].workdays], 2026, 12),
    { year: 2027, month: 1 },
  );
  assert.deepEqual(
    findNearestMarkedMonth(CALENDAR_PRESETS['us-2026'].holidays, 2026, 12),
    { year: 2026, month: 12 },
  );

  // compressDateRanges compresses China 2026's 33 holidays into exactly 7 ranges
  const cnRanges = compressDateRanges(CALENDAR_PRESETS['cn-2026'].holidays);
  assert.equal(cnRanges.length, 7);
  assert.equal(formatDateRangeLabel(cnRanges[6]), '2026-10-01 ~ 10-07 (7天)');

  // Cross-year range keeps full YYYY-MM-DD end date; single isolated date shows weekday
  const crossYear = compressDateRanges(['2026-12-31', '2027-01-01', '2027-01-10']);
  assert.equal(crossYear.length, 2);
  assert.equal(formatDateRangeLabel(crossYear[0]), '2026-12-31 ~ 2027-01-01 (2天)');
  assert.equal(formatDateRangeLabel(crossYear[1]), '2027-01-10 周日');

  const afterRemoveRange = removeCalendarRange(
    { holidays: ['2026-10-01', '2026-10-02', '2026-10-03', '2026-12-25'], workdays: [] },
    '2026-10-01',
    '2026-10-03',
    'holiday',
  );
  assert.deepEqual(afterRemoveRange.holidays, ['2026-12-25']);
});

test('installM5Panels #capacityDialog supports multi-region preset import, day toggle, range add, chip removal, and submit', async (t) => {
  const saved = { document: globalThis.document, fetch: globalThis.fetch };
  t.after(() => Object.assign(globalThis, saved));

  const elements = new Map();
  const makeEl = (id) => {
    const events = new Map();
    const classes = new Set();
    return {
      id,
      open: false,
      disabled: false,
      checked: false,
      value: '',
      textContent: '',
      innerHTML: '',
      dataset: {},
      classList: {
        toggle(c, force) { if (force === undefined) { classes.has(c) ? classes.delete(c) : classes.add(c); } else if (force) classes.add(c); else classes.delete(c); },
        contains(c) { return classes.has(c); },
      },
      setAttribute() {},
      addEventListener: (type, handler) => events.set(type, handler),
      showModal() { this.open = true; },
      close() { this.open = false; events.get('close')?.(); },
      querySelectorAll() { return []; },
      fire: (name, ev = {}) => events.get(name)?.({ preventDefault() {}, ...ev }),
    };
  };
  const el = (id) => {
    if (!elements.has(id)) elements.set(id, makeEl(id));
    return elements.get(id);
  };
  globalThis.document = { getElementById: el, addEventListener() {} };

  let savedPayload = null;
  globalThis.fetch = async (url, opts = {}) => {
    if (url.startsWith('/api/capacity') && opts.method === 'POST') {
      savedPayload = JSON.parse(opts.body);
      return Response.json({
        config: savedPayload,
        tasks: {},
        totalStoryPoints: 0,
        completedStoryPoints: 0,
        totalEstimateHours: 0,
        reportedActualHours: 0,
        inferredActualHours: 0,
        sampledDoneCount: 0,
        overallAccuracyPct: null,
        overallInflationRatio: null,
        calendarWarnings: [],
        byOwner: [],
      });
    }
    if (url.startsWith('/api/capacity')) {
      return Response.json({
        config: {
          hoursPerDay: 8,
          excludeWeekends: true,
          holidays: ['2026-12-25'],
          workdays: ['2026-12-26'],
          tasks: {},
        },
      });
    }
    return Response.json({});
  };

  const base = {
    projectId: 'default',
    epoch: 0,
    m: { today: '2026-12-02' },
    data: { project: 'Demo', milestones: [], tasks: [] },
  };
  const panels = installM5Panels({
    getLive: () => base,
    apiUrl: (path, id) => `${path}?project=${id}`,
    downloadFile() {},
    refresh() {},
    rerenderDetail() {},
    esc: String,
  });
  panels.setAvailable(base);

  // 1. Open dialog -> loads existing holiday/workday into chips & month grid
  await el('configCapacityBtn').fire('click');
  assert.equal(el('capacityDialog').open, true);
  assert.equal(el('capacityHolidayCount').textContent, '1');
  assert.equal(el('capacityWorkdayCount').textContent, '1');
  assert.match(el('capacityHolidayChips').innerHTML, /2026-12-25/);
  assert.match(el('calMonthLabel').textContent, /2026年12月/);

  // 2a. Import CN 2026 while on 2026-12 -> jumps automatically to 2026-10 and marks 休 & 班
  el('capacityPresetRegion').value = 'cn';
  el('capacityPresetYear').value = '2026';
  el('capacityImportPreset').fire('click');
  assert.equal(el('calMonthLabel').textContent, '2026年10月');
  assert.match(el('calMonthGrid').innerHTML, /is-holiday[^>]*data-cal-date="2026-10-01"[\s\S]*?>休<\/span>/);
  assert.match(el('calMonthGrid').innerHTML, /is-workday[^>]*data-cal-date="2026-10-10"[\s\S]*?>班<\/span>/);
  assert.match(el('calMonthSummary').textContent, /休 7 天 · 班 1 天/);

  // 2a-range. Default range mode compresses National Day into a single range chip & removes all 7 days on click
  assert.match(el('capacityHolidayChips').innerHTML, /2026-10-01 ~ 10-07 <em>7天<\/em>/);
  assert.doesNotMatch(el('capacityHolidayChips').innerHTML, /2026-02-16/);

  // 2b. Clicking chip jump button for 2026-02-15 moves month grid to 2026-02
  el('capacityHolidayChips').fire('click', {
    target: {
      closest: (sel) => (sel === '[data-cal-jump]' ? { dataset: { calJump: '2026-02-15' } } : null),
    },
  });
  assert.equal(el('calMonthLabel').textContent, '2026年02月');

  // 2b-daily & current-month filter. Switch to daily mode -> individual dates visible; enable onlyCurrentMonth -> filters to 2026-02
  el('calListModeDaily').fire('click');
  assert.match(el('capacityHolidayChips').innerHTML, /2026-02-15/);
  assert.match(el('capacityHolidayChips').innerHTML, /2026-02-16/);
  assert.match(el('capacityHolidayChips').innerHTML, /2026-10-01/);
  el('calOnlyCurrentMonth').checked = true;
  el('calOnlyCurrentMonth').fire('change');
  assert.equal(el('capacityHolidayCount').textContent, '9/34');
  assert.match(el('capacityHolidayChips').innerHTML, /2026-02-15/);
  assert.doesNotMatch(el('capacityHolidayChips').innerHTML, /2026-10-01/);
  el('calOnlyCurrentMonth').checked = false;
  el('calOnlyCurrentMonth').fire('change');
  el('calListModeRange').fire('click');

  // Removing National Day range chip removes all 7 days cleanly
  el('capacityHolidayChips').fire('click', {
    target: {
      closest: (sel) => (sel === '[data-cal-remove]' ? { dataset: { calRemove: 'holiday', calStart: '2026-10-01', calEnd: '2026-10-07' } } : null),
    },
  });
  assert.equal(el('capacityHolidayCount').textContent, '27');

  // 2c. Clear and import US 2026 preset via dual-selector -> stays on 2026-12 (no CN Dec conflict)
  el('capacityClearCalendar').fire('click');
  el('capacityPresetRegion').value = 'us';
  el('capacityPresetYear').value = '2026';
  el('capacityImportPreset').fire('click');
  assert.equal(el('capacityHolidayCount').textContent, '11');
  assert.match(el('capacityHolidayChips').innerHTML, /2026-07-03/);
  assert.match(el('capacityCalendarHint').textContent, /2026 年美国联邦法定假日/);

  // 3. Click month grid cell 2026-12-10 in holiday mode -> adds 2026-12-10
  el('calMonthGrid').fire('click', {
    target: { closest: (sel) => (sel === '[data-cal-date]' ? { dataset: { calDate: '2026-12-10' } } : null) },
  });
  assert.match(el('capacityHolidayChips').innerHTML, /2026-12-10/);

  // 4. Add a 2-day workday range -> shows compact range chip in range mode and individual chips in daily mode
  el('calRangeStart').value = '2026-12-12';
  el('calRangeEnd').value = '2026-12-13';
  el('calAddWorkdayRange').fire('click');
  assert.match(el('capacityWorkdayChips').innerHTML, /2026-12-12 ~ 12-13 <em>2天<\/em>/);
  el('calListModeDaily').fire('click');
  assert.match(el('capacityWorkdayChips').innerHTML, /2026-12-12/);
  assert.match(el('capacityWorkdayChips').innerHTML, /2026-12-13/);
  el('calListModeRange').fire('click');

  // 5. Remove 2026-12-25 chip
  el('capacityHolidayChips').fire('click', {
    target: {
      closest: (sel) => (sel === '[data-cal-remove]' ? { dataset: { calRemove: 'holiday', calDate: '2026-12-25' } } : null),
    },
  });
  assert.doesNotMatch(el('capacityHolidayChips').innerHTML, /2026-12-25/);

  // 6. Submit form -> sends structured holidays & workdays arrays to /api/capacity
  await el('capacityForm').fire('submit');
  assert.ok(savedPayload);
  assert.equal(savedPayload.holidays.includes('2026-07-03'), true);
  assert.equal(savedPayload.holidays.includes('2026-12-10'), true);
  assert.equal(savedPayload.holidays.includes('2026-12-25'), false);
  assert.equal(savedPayload.workdays.includes('2026-12-12'), true);
  assert.equal(savedPayload.workdays.includes('2026-12-13'), true);
  assert.equal(el('capacityDialog').open, false);
});
