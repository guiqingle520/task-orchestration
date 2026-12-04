import { fromDay, toDay } from './metrics.js';

const DAY_MS = 86_400_000;
const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

export function isValidIsoDate(date) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const day = toDay(date);
  return Number.isFinite(day) && fromDay(day) === date;
}

export function weekdayLabel(date) {
  if (!isValidIsoDate(date)) return '';
  return WEEKDAYS[new Date(toDay(date) * DAY_MS).getUTCDay()];
}

export function expandDateRange(start, end, { maxDays = 62 } = {}) {
  const s = typeof start === 'string' ? start.trim() : '';
  const e = typeof end === 'string' && end.trim() ? end.trim() : s;
  if (!isValidIsoDate(s) || !isValidIsoDate(e)) {
    throw new Error('请输入有效的 YYYY-MM-DD 日期');
  }
  const startDay = toDay(s);
  const endDay = toDay(e);
  if (endDay < startDay) {
    throw new Error('结束日期不能早于起始日期');
  }
  const span = endDay - startDay + 1;
  if (span > maxDays) {
    throw new Error(`单次最多添加 ${maxDays} 天，请缩小日期范围`);
  }
  const result = [];
  for (let day = startDay; day <= endDay; day += 1) {
    result.push(fromDay(day));
  }
  return result;
}

export function normalizeCalendarLists({ holidays = [], workdays = [] } = {}) {
  const holidaySet = new Set(
    (Array.isArray(holidays) ? holidays : []).filter((d) => isValidIsoDate(d))
  );
  const workdaySet = new Set(
    (Array.isArray(workdays) ? workdays : []).filter((d) => isValidIsoDate(d) && !holidaySet.has(d))
  );
  return {
    holidays: [...holidaySet].sort(),
    workdays: [...workdaySet].sort(),
  };
}

export function toggleCalendarDate(state, date, mode) {
  if (!isValidIsoDate(date)) throw new Error('日期格式无效，须为 YYYY-MM-DD');
  const current = normalizeCalendarLists(state);
  const holidaySet = new Set(current.holidays);
  const workdaySet = new Set(current.workdays);
  if (mode === 'workday') {
    if (workdaySet.has(date)) {
      workdaySet.delete(date);
    } else {
      workdaySet.add(date);
      holidaySet.delete(date);
    }
  } else {
    if (holidaySet.has(date)) {
      holidaySet.delete(date);
    } else {
      holidaySet.add(date);
      workdaySet.delete(date);
    }
  }
  return {
    holidays: [...holidaySet].sort(),
    workdays: [...workdaySet].sort(),
  };
}

export function addCalendarRange(state, start, end, kind) {
  const dates = expandDateRange(start, end);
  const current = normalizeCalendarLists(state);
  const holidaySet = new Set(current.holidays);
  const workdaySet = new Set(current.workdays);
  for (const date of dates) {
    if (kind === 'workday') {
      workdaySet.add(date);
      holidaySet.delete(date);
    } else {
      holidaySet.add(date);
      workdaySet.delete(date);
    }
  }
  return {
    holidays: [...holidaySet].sort(),
    workdays: [...workdaySet].sort(),
    count: dates.length,
  };
}

export function removeCalendarDate(state, date, kind) {
  const current = normalizeCalendarLists(state);
  if (kind === 'workday') {
    return {
      holidays: current.holidays,
      workdays: current.workdays.filter((d) => d !== date),
    };
  }
  return {
    holidays: current.holidays.filter((d) => d !== date),
    workdays: current.workdays,
  };
}

function isoDate(year, month, day) {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function addDays(date, delta) {
  return fromDay(toDay(date) + delta);
}

export function computeEasterSunday(year) {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return isoDate(year, month, day);
}

export function nthWeekdayOfMonth(year, month, weekday, nth) {
  if (nth === -1) {
    const nextY = month === 12 ? year + 1 : year;
    const nextM = month === 12 ? 1 : month + 1;
    const lastDay = toDay(isoDate(nextY, nextM, 1)) - 1;
    const lastDow = new Date(lastDay * DAY_MS).getUTCDay();
    const offset = (lastDow - weekday + 7) % 7;
    return fromDay(lastDay - offset);
  }
  const firstDay = toDay(isoDate(year, month, 1));
  const firstDow = new Date(firstDay * DAY_MS).getUTCDay();
  const offset = (weekday - firstDow + 7) % 7;
  return fromDay(firstDay + offset + (nth - 1) * 7);
}

export function observeWeekendShift(date, { saturdayToFriday = true, sundayToMonday = true } = {}) {
  const dow = new Date(toDay(date) * DAY_MS).getUTCDay();
  if (dow === 6 && saturdayToFriday) return addDays(date, -1);
  if (dow === 0 && sundayToMonday) return addDays(date, 1);
  return date;
}

function observeMondaySubstitute(date) {
  const dow = new Date(toDay(date) * DAY_MS).getUTCDay();
  if (dow === 6) return addDays(date, 2);
  if (dow === 0) return addDays(date, 1);
  return date;
}

function buildUsFederalHolidays(year) {
  return [
    observeWeekendShift(isoDate(year, 1, 1)),
    nthWeekdayOfMonth(year, 1, 1, 3),
    nthWeekdayOfMonth(year, 2, 1, 3),
    nthWeekdayOfMonth(year, 5, 1, -1),
    observeWeekendShift(isoDate(year, 6, 19)),
    observeWeekendShift(isoDate(year, 7, 4)),
    nthWeekdayOfMonth(year, 9, 1, 1),
    nthWeekdayOfMonth(year, 10, 1, 2),
    observeWeekendShift(isoDate(year, 11, 11)),
    nthWeekdayOfMonth(year, 11, 4, 4),
    observeWeekendShift(isoDate(year, 12, 25)),
  ].sort();
}

function buildUkBankHolidays(year) {
  const easter = computeEasterSunday(year);
  const xmas = isoDate(year, 12, 25);
  const xmasDow = new Date(toDay(xmas) * DAY_MS).getUTCDay();
  let decHolidays;
  if (xmasDow === 5) decHolidays = [xmas, addDays(xmas, 3)];
  else if (xmasDow === 6) decHolidays = [addDays(xmas, 2), addDays(xmas, 3)];
  else if (xmasDow === 0) decHolidays = [addDays(xmas, 1), addDays(xmas, 2)];
  else decHolidays = [xmas, addDays(xmas, 1)];
  return [
    observeMondaySubstitute(isoDate(year, 1, 1)),
    addDays(easter, -2),
    addDays(easter, 1),
    nthWeekdayOfMonth(year, 5, 1, 1),
    nthWeekdayOfMonth(year, 5, 1, -1),
    nthWeekdayOfMonth(year, 8, 1, -1),
    ...decHolidays,
  ].sort();
}

function buildDeNationalHolidays(year) {
  const easter = computeEasterSunday(year);
  return [
    isoDate(year, 1, 1),
    addDays(easter, -2),
    addDays(easter, 1),
    isoDate(year, 5, 1),
    addDays(easter, 39),
    addDays(easter, 50),
    isoDate(year, 10, 3),
    isoDate(year, 12, 25),
    isoDate(year, 12, 26),
  ].sort();
}

export const CALENDAR_YEARS = [2026, 2027];

export const CALENDAR_REGIONS = [
  { id: 'cn', label: '中国大陆 (CN · 含调休)' },
  { id: 'hk', label: '中国香港 (HK)' },
  { id: 'us', label: '美国联邦 (US)' },
  { id: 'uk', label: '英国 · 英格兰与威尔士 (UK)' },
  { id: 'jp', label: '日本 (JP)' },
  { id: 'sg', label: '新加坡 (SG)' },
  { id: 'de', label: '德国 · 全国统一 (DE)' },
];

export const CN_CALENDAR_PRESETS = {
  'cn-2026': {
    id: 'cn-2026',
    region: 'cn',
    year: 2026,
    label: '2026 年中国大陆法定节假日与调休',
    holidays: [
      ...expandDateRange('2026-01-01', '2026-01-03'),
      ...expandDateRange('2026-02-15', '2026-02-23'),
      ...expandDateRange('2026-04-04', '2026-04-06'),
      ...expandDateRange('2026-05-01', '2026-05-05'),
      ...expandDateRange('2026-06-19', '2026-06-21'),
      ...expandDateRange('2026-09-25', '2026-09-27'),
      ...expandDateRange('2026-10-01', '2026-10-07'),
    ],
    workdays: [
      '2026-01-04',
      '2026-02-14',
      '2026-02-28',
      '2026-05-09',
      '2026-09-20',
      '2026-10-10',
    ],
  },
  'cn-2027': {
    id: 'cn-2027',
    region: 'cn',
    year: 2027,
    label: '2027 年中国大陆法定节假日与调休',
    holidays: [
      ...expandDateRange('2027-01-01', '2027-01-03'),
      ...expandDateRange('2027-02-05', '2027-02-13'),
      ...expandDateRange('2027-04-03', '2027-04-05'),
      ...expandDateRange('2027-05-01', '2027-05-05'),
      '2027-06-09',
      '2027-09-15',
      ...expandDateRange('2027-10-01', '2027-10-07'),
    ],
    workdays: [
      '2027-01-31',
      '2027-02-14',
      '2027-05-08',
      '2027-09-26',
      '2027-10-09',
    ],
  },
};

export const CALENDAR_PRESETS = {
  ...CN_CALENDAR_PRESETS,
  'hk-2026': {
    id: 'hk-2026',
    region: 'hk',
    year: 2026,
    label: '2026 年中国香港公众假期',
    holidays: [
      '2026-01-01', '2026-02-17', '2026-02-18', '2026-02-19',
      '2026-04-03', '2026-04-04', '2026-04-06', '2026-04-07',
      '2026-05-01', '2026-05-25', '2026-06-19', '2026-07-01',
      '2026-09-26', '2026-10-01', '2026-10-19', '2026-12-25', '2026-12-26',
    ],
    workdays: [],
  },
  'hk-2027': {
    id: 'hk-2027',
    region: 'hk',
    year: 2027,
    label: '2027 年中国香港公众假期',
    holidays: [
      '2027-01-01', '2027-02-06', '2027-02-08', '2027-02-09',
      '2027-03-26', '2027-03-27', '2027-03-29', '2027-04-05',
      '2027-05-01', '2027-05-13', '2027-06-09', '2027-07-01',
      '2027-09-16', '2027-10-01', '2027-10-08', '2027-12-25', '2027-12-27',
    ],
    workdays: [],
  },
  'us-2026': {
    id: 'us-2026',
    region: 'us',
    year: 2026,
    label: '2026 年美国联邦法定假日',
    holidays: buildUsFederalHolidays(2026),
    workdays: [],
  },
  'us-2027': {
    id: 'us-2027',
    region: 'us',
    year: 2027,
    label: '2027 年美国联邦法定假日',
    holidays: buildUsFederalHolidays(2027),
    workdays: [],
  },
  'uk-2026': {
    id: 'uk-2026',
    region: 'uk',
    year: 2026,
    label: '2026 年英国（英格兰与威尔士）银行假期',
    holidays: buildUkBankHolidays(2026),
    workdays: [],
  },
  'uk-2027': {
    id: 'uk-2027',
    region: 'uk',
    year: 2027,
    label: '2027 年英国（英格兰与威尔士）银行假期',
    holidays: buildUkBankHolidays(2027),
    workdays: [],
  },
  'jp-2026': {
    id: 'jp-2026',
    region: 'jp',
    year: 2026,
    label: '2026 年日本国民祝日（含振替休日）',
    holidays: [
      '2026-01-01', '2026-01-12', '2026-02-11', '2026-02-23', '2026-03-20',
      '2026-04-29', '2026-05-03', '2026-05-04', '2026-05-05', '2026-05-06',
      '2026-07-20', '2026-08-11', '2026-09-21', '2026-09-22', '2026-09-23',
      '2026-10-12', '2026-11-03', '2026-11-23',
    ],
    workdays: [],
  },
  'jp-2027': {
    id: 'jp-2027',
    region: 'jp',
    year: 2027,
    label: '2027 年日本国民祝日（含振替休日）',
    holidays: [
      '2027-01-01', '2027-01-11', '2027-02-11', '2027-02-23', '2027-03-21',
      '2027-03-22', '2027-04-29', '2027-05-03', '2027-05-04', '2027-05-05',
      '2027-07-19', '2027-08-11', '2027-09-20', '2027-09-23', '2027-10-11',
      '2027-11-03', '2027-11-23',
    ],
    workdays: [],
  },
  'sg-2026': {
    id: 'sg-2026',
    region: 'sg',
    year: 2026,
    label: '2026 年新加坡公共假期',
    holidays: [
      '2026-01-01', '2026-02-17', '2026-02-18', '2026-03-21', '2026-04-03',
      '2026-05-01', '2026-05-27', '2026-05-31', '2026-06-01', '2026-08-09',
      '2026-08-10', '2026-11-08', '2026-11-09', '2026-12-25',
    ],
    workdays: [],
  },
  'sg-2027': {
    id: 'sg-2027',
    region: 'sg',
    year: 2027,
    label: '2027 年新加坡公共假期',
    holidays: [
      '2027-01-01', '2027-02-06', '2027-02-07', '2027-02-08', '2027-03-10',
      '2027-03-26', '2027-05-01', '2027-05-17', '2027-05-20', '2027-08-09',
      '2027-10-28', '2027-12-25',
    ],
    workdays: [],
  },
  'de-2026': {
    id: 'de-2026',
    region: 'de',
    year: 2026,
    label: '2026 年德国全国法定假日',
    holidays: buildDeNationalHolidays(2026),
    workdays: [],
  },
  'de-2027': {
    id: 'de-2027',
    region: 'de',
    year: 2027,
    label: '2027 年德国全国法定假日',
    holidays: buildDeNationalHolidays(2027),
    workdays: [],
  },
};

export function detectDefaultCalendarRegion(lang) {
  const l = typeof lang === 'string' ? lang.toLowerCase() : '';
  if (l.startsWith('zh-hk') || l.startsWith('zh-hant-hk') || l.startsWith('zh-mo')) return 'hk';
  if (l.startsWith('en-us')) return 'us';
  if (l.startsWith('en-gb')) return 'uk';
  if (l.startsWith('ja')) return 'jp';
  if (l.startsWith('en-sg') || l.startsWith('zh-sg')) return 'sg';
  if (l.startsWith('de')) return 'de';
  return 'cn';
}

export function applyCalendarPreset(state, presetIdOrRegion, year) {
  const id = year !== undefined ? `${presetIdOrRegion}-${year}` : presetIdOrRegion;
  const preset = CALENDAR_PRESETS[id];
  if (!preset) throw new Error(`未知日历预设: ${id}`);
  const current = normalizeCalendarLists(state);
  const holidaySet = new Set(current.holidays);
  const workdaySet = new Set(current.workdays);
  for (const date of preset.workdays) {
    workdaySet.add(date);
    holidaySet.delete(date);
  }
  for (const date of preset.holidays) {
    holidaySet.add(date);
    workdaySet.delete(date);
  }
  return {
    holidays: [...holidaySet].sort(),
    workdays: [...workdaySet].sort(),
    preset,
  };
}

export function buildMonthGrid(year, month) {
  const y = Number(year);
  const m = Number(month);
  if (!Number.isInteger(y) || !Number.isInteger(m) || m < 1 || m > 12) {
    throw new Error('年月参数无效');
  }
  const firstStr = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-01`;
  const firstDayNum = toDay(firstStr);
  const firstDow = (new Date(firstDayNum * DAY_MS).getUTCDay() + 6) % 7;
  const nextYear = m === 12 ? y + 1 : y;
  const nextMonth = m === 12 ? 1 : m + 1;
  const nextFirstStr = `${String(nextYear).padStart(4, '0')}-${String(nextMonth).padStart(2, '0')}-01`;
  const daysInMonth = toDay(nextFirstStr) - firstDayNum;
  const cellCount = firstDow + daysInMonth > 35 ? 42 : 35;
  const startDayNum = firstDayNum - firstDow;

  const cells = [];
  for (let i = 0; i < cellCount; i += 1) {
    const dayNum = startDayNum + i;
    const date = fromDay(dayNum);
    const dow = new Date(dayNum * DAY_MS).getUTCDay();
    cells.push({
      date,
      day: Number(date.slice(8, 10)),
      inMonth: dayNum >= firstDayNum && dayNum < firstDayNum + daysInMonth,
      isWeekend: dow === 0 || dow === 6,
    });
  }

  return {
    year: y,
    month: m,
    label: `${y}年${String(m).padStart(2, '0')}月`,
    cells,
  };
}

export function findNearestMarkedMonth(dates, currentYear, currentMonth) {
  const months = new Map();
  for (const date of Array.isArray(dates) ? dates : []) {
    if (!isValidIsoDate(date)) continue;
    const year = Number(date.slice(0, 4));
    const month = Number(date.slice(5, 7));
    const ym = year * 12 + (month - 1);
    if (!months.has(ym)) months.set(ym, { year, month, ym });
  }
  if (months.size === 0) return null;
  const curYm = Number(currentYear) * 12 + (Number(currentMonth) - 1);
  if (months.has(curYm)) return { year: Number(currentYear), month: Number(currentMonth) };
  let best = null;
  for (const entry of months.values()) {
    const dist = Math.abs(entry.ym - curYm);
    if (!best || dist < best.dist || (dist === best.dist && entry.ym > best.ym)) {
      best = { ...entry, dist };
    }
  }
  return { year: best.year, month: best.month };
}

export function compressDateRanges(dates) {
  const sorted = [...new Set((Array.isArray(dates) ? dates : []).filter((d) => isValidIsoDate(d)))].sort();
  const ranges = [];
  for (const date of sorted) {
    const dayNum = toDay(date);
    const prev = ranges.at(-1);
    if (prev && dayNum === prev._lastDay + 1) {
      prev.end = date;
      prev.count += 1;
      prev.dates.push(date);
      prev._lastDay = dayNum;
    } else {
      ranges.push({ start: date, end: date, count: 1, dates: [date], _lastDay: dayNum });
    }
  }
  return ranges.map(({ start, end, count, dates: list }) => ({ start, end, count, dates: list }));
}

export function formatDateRangeLabel(range) {
  if (!range || !range.start) return '';
  if (range.count <= 1 || range.start === range.end) {
    return `${range.start} ${weekdayLabel(range.start)}`;
  }
  const endText = range.start.slice(0, 4) === range.end.slice(0, 4) ? range.end.slice(5) : range.end;
  return `${range.start} ~ ${endText} (${range.count}天)`;
}

export function removeCalendarRange(state, start, end, kind) {
  const current = normalizeCalendarLists(state);
  const s = typeof start === 'string' ? start.trim() : '';
  const e = typeof end === 'string' && end.trim() ? end.trim() : s;
  if (!isValidIsoDate(s) || !isValidIsoDate(e)) return current;
  const startDay = toDay(s);
  const endDay = toDay(e);
  if (endDay < startDay) return current;
  const inRange = (d) => {
    const day = toDay(d);
    return day >= startDay && day <= endDay;
  };
  if (kind === 'workday') {
    return {
      holidays: current.holidays,
      workdays: current.workdays.filter((d) => !inRange(d)),
    };
  }
  return {
    holidays: current.holidays.filter((d) => !inRange(d)),
    workdays: current.workdays,
  };
}
