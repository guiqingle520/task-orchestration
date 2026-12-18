import { createWorkingDayCalendar } from './analysis.js';
import { fromDay, toDay } from './metrics.js';
import { onLocaleChange, t } from './i18n.js';

export const CSV_EXPORT_HEADERS = Object.freeze([
  '里程碑ID',
  '里程碑名称',
  '里程碑目标日',
  '任务ID',
  '任务名称',
  '负责人',
  '计划开始',
  '计划结束',
  '有效工作日',
  '前置依赖',
  '状态',
  '进度(%)',
]);

export const CLEAN_DEFAULT_CALENDAR = Object.freeze({
  hoursPerDay: 8,
  excludeWeekends: true,
  holidays: [],
  workdays: [],
  tasks: {},
});

const FORMULA_TRIGGER_RE = /^[=+\-\u2212@\t\r]/;
const LEADING_FORMULA_QUOTE_RE = /^'(?=[=+\-\u2212@\t\r])/;
const DEFAULT_MILESTONE_NAME = '核心交付';
const DEFAULT_DURATION_DAYS = 2;

const esc = (value) => String(value ?? '').replace(/[&<>"]/g, (ch) => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
}[ch]));

export function replaceAsciiQuotes(text) {
  let open = true;
  return String(text ?? '').replace(/"/g, () => {
    const ch = open ? '“' : '”';
    open = !open;
    return ch;
  });
}

export function stripFormulaPrefix(value) {
  const str = String(value ?? '');
  return LEADING_FORMULA_QUOTE_RE.test(str) ? str.slice(1) : str;
}

export function sanitizeImportText(value, warnings = null, label = '') {
  const raw = stripFormulaPrefix(value);
  const hadQuote = raw.includes('"');
  const hadBreak = /[\r\n]/.test(raw);
  let out = raw;
  if (hadBreak) out = out.replace(/[\r\n]+/g, ' ');
  if (hadQuote) out = replaceAsciiQuotes(out);
  out = out.trim();
  if ((hadQuote || hadBreak) && Array.isArray(warnings) && label) {
    warnings.push(`${label} 中的换行或英文双引号已规范化处理`);
  }
  return out;
}

// ---------------------------------------------------------------------------
// 1. RFC 4180 CSV / TSV 解析器与智能列头映射
// ---------------------------------------------------------------------------

function detectDelimiter(text) {
  let inQuotes = false;
  let tabs = 0;
  let commas = 0;
  let linesChecked = 0;
  for (let i = 0; i < text.length && linesChecked < 5; i += 1) {
    const ch = text[i];
    if (ch === '"') {
      if (inQuotes && text[i + 1] === '"') {
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }
    if (inQuotes) continue;
    if (ch === '\t') tabs += 1;
    else if (ch === ',') commas += 1;
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      if (tabs > 0 || commas > 0) linesChecked += 1;
    }
  }
  return tabs > 0 && tabs >= commas ? '\t' : ',';
}

export function parseDelimitedTable(text, delimiter = '') {
  const raw = String(text ?? '').replace(/^\uFEFF/, '');
  if (!raw.trim()) {
    return { delimiter: delimiter || ',', rows: [] };
  }
  const sep = delimiter === '\t' || delimiter === ',' ? delimiter : detectDelimiter(raw);
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;
  let fieldStart = true;

  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (inQuotes) {
      if (ch === '"') {
        if (raw[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }
    if (fieldStart && ch === '"') {
      inQuotes = true;
      fieldStart = false;
      continue;
    }
    if (ch === sep) {
      row.push(stripFormulaPrefix(cell));
      cell = '';
      fieldStart = true;
      continue;
    }
    if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && raw[i + 1] === '\n') i += 1;
      row.push(stripFormulaPrefix(cell));
      if (row.some((item) => item.trim() !== '')) rows.push(row);
      row = [];
      cell = '';
      fieldStart = true;
      continue;
    }
    cell += ch;
    fieldStart = false;
  }
  row.push(stripFormulaPrefix(cell));
  if (row.some((item) => item.trim() !== '')) rows.push(row);

  return { delimiter: sep, rows };
}

export function applySheetMerges(sheetOrRows, mergesOrOptions = {}, maybeOptions = {}) {
  let rawRows;
  let merges;
  let options;
  if (Array.isArray(sheetOrRows)) {
    rawRows = sheetOrRows;
    merges = Array.isArray(mergesOrOptions) ? mergesOrOptions : [];
    options = maybeOptions || {};
  } else {
    rawRows = Array.isArray(sheetOrRows?.rows) ? sheetOrRows.rows : [];
    merges = Array.isArray(sheetOrRows?.merges) ? sheetOrRows.merges : [];
    options = mergesOrOptions || {};
  }
  const inheritVertical = options.inheritVertical !== false;
  const inheritHorizontal = options.inheritHorizontal === true;

  let maxCols = rawRows.reduce((max, r) => Math.max(max, Array.isArray(r) ? r.length : 0), 0);
  let maxRows = rawRows.length;
  for (const m of merges) {
    if (!m?.s || !m?.e) continue;
    maxRows = Math.max(maxRows, (m.e.r ?? 0) + 1);
    maxCols = Math.max(maxCols, (m.e.c ?? 0) + 1);
  }
  const grid = Array.from({ length: maxRows }, (_, r) => {
    const src = Array.isArray(rawRows[r]) ? rawRows[r] : [];
    return Array.from({ length: maxCols }, (_, c) => stripFormulaPrefix(src[c] ?? ''));
  });

  for (const m of merges) {
    if (!m?.s || !m?.e) continue;
    const sr = Number(m.s.r);
    const sc = Number(m.s.c);
    const er = Number(m.e.r);
    const ec = Number(m.e.c);
    if (!Number.isInteger(sr) || !Number.isInteger(sc) || !Number.isInteger(er) || !Number.isInteger(ec)) continue;
    if (sr < 0 || sc < 0 || sr >= grid.length || sc >= maxCols) continue;
    const val = grid[sr][sc];
    if (!val || !String(val).trim()) continue;
    const rEnd = inheritVertical ? Math.min(er, grid.length - 1) : sr;
    const cEnd = inheritHorizontal ? Math.min(ec, maxCols - 1) : sc;
    for (let r = sr; r <= rEnd; r += 1) {
      for (let c = sc; c <= cEnd; c += 1) {
        if (r === sr && c === sc) continue;
        if (!String(grid[r][c] ?? '').trim()) {
          grid[r][c] = val;
        }
      }
    }
  }
  return grid.filter((r) => r.some((cell) => String(cell ?? '').trim() !== ''));
}

export const IMPORT_FIELD_DEFS = Object.freeze([
  { key: 'milestoneId', label: '里程碑ID' },
  { key: 'milestoneName', label: '阶段 / 里程碑' },
  { key: 'milestoneDue', label: '里程碑目标日' },
  { key: 'taskId', label: '任务ID' },
  { key: 'title', label: '任务名称' },
  { key: 'owner', label: '负责人' },
  { key: 'start', label: '计划开始' },
  { key: 'end', label: '计划结束' },
  { key: 'duration', label: '工期 / 有效工作日' },
  { key: 'deps', label: '前置依赖' },
  { key: 'status', label: '状态' },
  { key: 'progress', label: '进度(%)' },
]);

const HEADER_SYNONYMS = {
  milestoneId: ['里程碑id', '阶段id', 'milestoneid', 'stageid', 'msid', '里程碑编号', '阶段编号'],
  milestoneName: ['阶段', '里程碑', '里程碑名称', '阶段名称', '模块', '分组', '分类', 'milestone', 'milestonename', 'stage', 'stagename', 'phase', 'epic', 'group'],
  milestoneDue: ['里程碑目标日', '里程碑目标日期', '里程碑截止日', '里程碑交付日', '目标日', '目标日期', '交付日', 'milestonedue', 'due', 'duedate', 'targetdate'],
  taskId: ['任务id', '任务编号', '编号', '序号', 'taskid', 'id', 'no', 'no.', '#'],
  title: ['任务', '任务名称', '任务标题', '工作项', '事项', '工作内容', '名称', '标题', '交付物', 'title', 'task', 'taskname', 'tasktitle', 'workitem', 'item', 'name', 'summary', 'deliverable'],
  owner: ['负责人', '责任人', '执行人', '经办人', '归属人', '成员', '担当', 'owner', 'assignee', 'lead', 'pic', 'who'],
  duration: ['有效工作日', '工期', '人天', '天数', '工作日', '预计工期', '耗时', '周期', '工期工作日', 'duration', 'durationworkdays', 'days', 'workdays', 'workingdays', 'effort', 'mandays'],
  start: ['计划开始', '计划开始日', '计划开始日期', '开始', '开始日期', '开始日', '起始日期', '起始日', 'start', 'startdate', 'plannedstart', 'begin', 'from'],
  end: ['计划结束', '计划结束日', '计划结束日期', '结束', '结束日期', '结束日', '截止日期', '截止日', '完成日期', 'end', 'enddate', 'plannedend', 'finish', 'to'],
  deps: ['前置依赖', '前置', '依赖', '前置任务', '依赖项', '依赖任务', 'deps', 'dep', 'dependencies', 'dependency', 'predecessors', 'predecessor', 'prerequisites', 'dependson'],
  status: ['状态', '任务状态', '当前状态', 'status', 'state'],
  progress: ['进度%', '进度', '完成度', '完成进度', 'progress%', 'progress', '%', 'percent', 'completion'],
};

function normalizeHeaderKey(raw) {
  return String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s_（）()：:\-/]+/g, '');
}

const SYNONYM_LOOKUP = new Map();
for (const [field, names] of Object.entries(HEADER_SYNONYMS)) {
  names.forEach((syn, priority) => {
    const norm = normalizeHeaderKey(syn);
    if (!SYNONYM_LOOKUP.has(norm)) {
      SYNONYM_LOOKUP.set(norm, { field, priority });
    }
  });
}

function matchHeaderRow(row) {
  const matched = {};
  const priorityMap = {};
  let score = 0;
  for (let col = 0; col < row.length; col += 1) {
    const key = normalizeHeaderKey(row[col]);
    if (!key) continue;
    const hit = SYNONYM_LOOKUP.get(key);
    if (!hit) continue;
    if (matched[hit.field] === undefined || hit.priority < priorityMap[hit.field]) {
      if (matched[hit.field] === undefined) score += 1;
      matched[hit.field] = col;
      priorityMap[hit.field] = hit.priority;
    }
  }
  return { matched, score };
}

function guessHeaderlessMapping(rows) {
  const colCount = rows.reduce((max, r) => Math.max(max, r.length), 0);
  const mapping = {};
  if (colCount === 0) return mapping;
  if (colCount === 1) {
    mapping.title = 0;
    return mapping;
  }
  const dateCols = [];
  const durCols = [];
  const textCols = [];
  for (let c = 0; c < colCount; c += 1) {
    let dates = 0;
    let durs = 0;
    let nonEmpty = 0;
    for (const row of rows.slice(0, 10)) {
      const v = String(row[c] ?? '').trim();
      if (!v) continue;
      nonEmpty += 1;
      if (normalizeImportDate(v, 2026)) dates += 1;
      else if (parseDurationDays(v) != null) durs += 1;
    }
    if (nonEmpty > 0 && dates >= Math.ceil(nonEmpty * 0.6)) dateCols.push(c);
    else if (nonEmpty > 0 && durs >= Math.ceil(nonEmpty * 0.6)) durCols.push(c);
    else textCols.push(c);
  }
  if (textCols.length >= 1) mapping.title = textCols[0];
  if (textCols.length >= 2) mapping.owner = textCols[1];
  if (dateCols.length >= 1) mapping.start = dateCols[0];
  if (dateCols.length >= 2) mapping.end = dateCols[1];
  if (durCols.length >= 1) mapping.duration = durCols[0];
  if (mapping.title === undefined) mapping.title = 0;
  return mapping;
}

export function detectColumnMapping(rows, overrideMapping = null) {
  const safeRows = Array.isArray(rows) ? rows : [];
  let bestRowIdx = -1;
  let bestScore = 0;
  let bestMatched = {};
  const scanLimit = Math.min(5, safeRows.length);
  for (let r = 0; r < scanLimit; r += 1) {
    const { matched, score } = matchHeaderRow(safeRows[r] || []);
    if (score > bestScore) {
      bestScore = score;
      bestRowIdx = r;
      bestMatched = matched;
    }
  }
  const hasHeader = bestScore >= 1 && (safeRows.length > bestRowIdx + 1 || bestScore >= 2);
  const colCount = safeRows.reduce((max, r) => Math.max(max, Array.isArray(r) ? r.length : 0), 0);
  const headers = hasHeader
    ? Array.from({ length: colCount }, (_, i) => String(safeRows[bestRowIdx]?.[i] ?? '').trim() || `Col ${i + 1}`)
    : Array.from({ length: colCount }, (_, i) => `Col ${i + 1}`);

  const mapping = hasHeader ? { ...bestMatched } : guessHeaderlessMapping(safeRows);
  if (overrideMapping && typeof overrideMapping === 'object') {
    for (const { key } of IMPORT_FIELD_DEFS) {
      if (!Object.hasOwn(overrideMapping, key)) continue;
      const val = overrideMapping[key];
      if (val === null || val === undefined || val === '' || Number(val) < 0) {
        delete mapping[key];
      } else if (Number.isInteger(Number(val))) {
        mapping[key] = Number(val);
      }
    }
  }
  return {
    hasHeader,
    headerRowIndex: hasHeader ? bestRowIdx : -1,
    dataStartIndex: hasHeader ? bestRowIdx + 1 : 0,
    headers,
    mapping,
  };
}

// ---------------------------------------------------------------------------
// 2. 宽容日期归一化、工期解析与状态解析
// ---------------------------------------------------------------------------

function makeValidIsoDate(year, month, day) {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
  if (year < 1900 || year > 9999 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() !== month - 1 || dt.getUTCDate() !== day) return null;
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function normalizeImportDate(raw, baseYear = new Date().getFullYear()) {
  if (raw == null) return null;
  const text = stripFormulaPrefix(raw).trim();
  if (!text) return null;

  // ISO datetime prefix
  const isoPrefix = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s].*)?$/.exec(text);
  if (isoPrefix) return makeValidIsoDate(Number(isoPrefix[1]), Number(isoPrefix[2]), Number(isoPrefix[3]));

  // YYYY/M/D or YYYY.M.D
  const ymdSlash = /^(\d{4})[/.](\d{1,2})[/.](\d{1,2})$/.exec(text);
  if (ymdSlash) return makeValidIsoDate(Number(ymdSlash[1]), Number(ymdSlash[2]), Number(ymdSlash[3]));

  // YYYY年M月D日
  const ymdZh = /^(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]?$/.exec(text);
  if (ymdZh) return makeValidIsoDate(Number(ymdZh[1]), Number(ymdZh[2]), Number(ymdZh[3]));

  // M/D, M-D, M.D (fill baseYear)
  const mdSep = /^(\d{1,2})[/.\-](\d{1,2})$/.exec(text);
  if (mdSep) return makeValidIsoDate(Number(baseYear), Number(mdSep[1]), Number(mdSep[2]));

  // M月D日 (fill baseYear)
  const mdZh = /^(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]?$/.exec(text);
  if (mdZh) return makeValidIsoDate(Number(baseYear), Number(mdZh[1]), Number(mdZh[2]));

  return null;
}

export function parseDurationDays(raw) {
  if (raw == null) return null;
  if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 1) return raw;
  const text = stripFormulaPrefix(raw).trim();
  if (!text) return null;
  const m = /^(\d+(?:\.\d+)?)\s*(?:个?工作日|人天|天|d|days?|wd)?$/i.exec(text);
  if (!m) return null;
  const num = Number(m[1]);
  if (!Number.isFinite(num) || num <= 0) return null;
  return Math.max(1, Math.round(num));
}

function normalizeStatus(raw) {
  const s = stripFormulaPrefix(raw).trim().toLowerCase();
  if (!s) return '';
  if (['done', '已完成', '完成', '已结束', '已交付', 'completed', 'finished', 'closed'].includes(s)) return 'done';
  if (['doing', '进行中', '开发中', '执行中', '处理中', 'in progress', 'wip', 'active', 'working'].includes(s)) return 'doing';
  if (['blocked', '阻塞', '已阻塞', '卡住', '暂停', '延期阻塞', 'on hold'].includes(s)) return 'blocked';
  if (['todo', '未开始', '待开始', '待办', '计划中', '未启动', 'new', 'open', 'not started'].includes(s)) return 'todo';
  return '';
}

function normalizeProgress(raw) {
  if (raw == null) return null;
  const text = stripFormulaPrefix(raw).trim();
  if (!text) return null;
  if (text.endsWith('%')) {
    const n = Number(text.slice(0, -1).trim());
    return Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : null;
  }
  const n = Number(text);
  if (!Number.isFinite(n)) return null;
  if (n > 0 && n < 1 && text.includes('.')) {
    return Math.max(0, Math.min(100, Math.round(n * 100)));
  }
  return Math.max(0, Math.min(100, Math.round(n)));
}

// ---------------------------------------------------------------------------
// 3. 会议纪要 / 大纲文本解析器 parseOutlineText(text)
// ---------------------------------------------------------------------------

const STAGE_PREFIX_RE = /^(?:#{1,4}\s+|\[阶段\]\s*|【阶段】\s*|里程碑\s*[:：]\s*|milestone\s+\S*[:：]?\s*|phase\s+\S*[:：]?\s*|阶段[一二三四五六七八九十\d]+\s*[:：]?\s*|第[一二三四五六七八九十\d]+阶段\s*[:：]?\s*)/i;
const TRAILING_DATE_PAREN_RE = /\s*[（(]\s*(\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{4}\s*年\s*\d{1,2}\s*月\s*\d{1,2}\s*[日号]?|\d{1,2}[-/.]\d{1,2}|\d{1,2}\s*月\s*\d{1,2}\s*[日号]?)\s*[）)]\s*$/;
const BULLET_LINE_RE = /^(\s*)(?:[-*+•]\s+|\d+[.)、]\s+)(.*)$/;
const CHECKBOX_RE = /^\[([ xX])\]\s+(.*)$/;
const PREV_DEP_TOKEN_RE = /^(?:(?:接|依赖|前置\s*[:：]?)\s*)?(?:上一项|前一项|上一步|上一条|上个任务|prev(?:ious)?)$/i;
const DATE_RANGE_RE = /^(\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{4}\s*年\s*\d{1,2}\s*月\s*\d{1,2}\s*[日号]?|\d{1,2}[-/.]\d{1,2}|\d{1,2}\s*月\s*\d{1,2}\s*[日号]?)\s*(?:~|～|至|到|\s+-\s+|\s+to\s+)\s*(\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{4}\s*年\s*\d{1,2}\s*月\s*\d{1,2}\s*[日号]?|\d{1,2}[-/.]\d{1,2}|\d{1,2}\s*月\s*\d{1,2}\s*[日号]?)$/i;

function extractInlineMetadata(text, baseYear) {
  let work = String(text ?? '').trim();
  let owner = '';
  let durationDays = null;
  let start = null;
  let end = null;
  let depPrev = false;
  const deps = [];
  let statusRaw = '';
  let progressRaw = null;

  const parseDepFragment = (frag) => {
    const trimmed = frag.trim();
    if (!trimmed) return;
    if (PREV_DEP_TOKEN_RE.test(trimmed)) {
      depPrev = true;
      return;
    }
    const stripped = trimmed.replace(/^(?:接|依赖|前置(?:依赖|任务)?\s*[:：]?|deps?\s*[:：]?)\s*/i, '');
    for (const tok of stripped.split(/[,，、;\s]+/).map((s) => s.trim()).filter(Boolean)) {
      if (PREV_DEP_TOKEN_RE.test(tok)) depPrev = true;
      else deps.push(tok);
    }
  };

  const parts = work.includes('|') ? work.split('|').map((p) => p.trim()) : [work];
  work = parts[0] || '';

  for (let i = 1; i < parts.length; i += 1) {
    const seg = parts[i];
    if (!seg) continue;
    if (seg.startsWith('@')) {
      owner = seg.slice(1).trim();
      continue;
    }
    const rangeMatch = DATE_RANGE_RE.exec(seg);
    if (rangeMatch) {
      const s = normalizeImportDate(rangeMatch[1], baseYear);
      const e = normalizeImportDate(rangeMatch[2], baseYear);
      if (s && e) {
        start = s;
        end = e;
        continue;
      }
    }
    const singleDate = normalizeImportDate(seg, baseYear);
    if (singleDate) {
      if (!start) start = singleDate;
      else if (!end) end = singleDate;
      continue;
    }
    const dur = parseDurationDays(seg);
    if (dur != null && /(?:天|日|d|days?|wd)$/i.test(seg)) {
      durationDays = dur;
      continue;
    }
    if (PREV_DEP_TOKEN_RE.test(seg) || /^(?:接|依赖|前置|deps?\s*[:：])/i.test(seg) || /^T-\d+(?:[,，、\s]+T-\d+)*$/i.test(seg)) {
      parseDepFragment(seg);
      continue;
    }
    const st = normalizeStatus(seg);
    if (st) {
      statusRaw = st;
      continue;
    }
    if (/^\d{1,3}%$/.test(seg)) {
      progressRaw = normalizeProgress(seg);
      continue;
    }
    if (!owner) {
      owner = seg;
    } else if (dur != null && durationDays == null) {
      durationDays = dur;
    }
  }

  // Inline extraction from title segment
  // 1) @owner
  work = work.replace(/(?:^|\s)@([^\s,，;；()（）[\]]+)/g, (full, name) => {
    if (!owner) owner = name.trim();
    return ' ';
  });

  // 2) Inline prev-dependency phrase: 接上一项 / 依赖上一项 / 接T-1 / 依赖T-1, T-2
  work = work.replace(/[（(\[]?\s*(?:接|依赖|前置\s*[:：]?)\s*(?:上一项|前一项|上一步|上一条|上个任务|prev(?:ious)?)\s*[）)\]]?/gi, () => {
    depPrev = true;
    return ' ';
  });
  work = work.replace(/[（(\[]?\s*(?:接|依赖|前置\s*[:：]?)\s*((?:T-\d+|#\d+)(?:\s*[,，、]\s*(?:T-\d+|#\d+))*)\s*[）)\]]?/gi, (_, ids) => {
    parseDepFragment(ids);
    return ' ';
  });

  // 3) Inline date range
  work = work.replace(/[（(\[]?\s*(\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2})\s*(?:~|～|至)\s*(\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2})\s*[）)\]]?/g, (full, a, b) => {
    const s = normalizeImportDate(a, baseYear);
    const e = normalizeImportDate(b, baseYear);
    if (s && e && !start && !end) {
      start = s;
      end = e;
      return ' ';
    }
    return full;
  });

  // 4) Inline duration: 3天 / 3d / 2个工作日 / 3人天
  work = work.replace(/[（(\[]?\s*(\d+)\s*(?:个?工作日|人天|天|days?|wd|d)(?![a-zA-Z\d])\s*[）)\]]?/gi, (full, num) => {
    if (durationDays == null) {
      durationDays = Math.max(1, Number(num));
      return ' ';
    }
    return full;
  });

  // Clean leftover empty brackets and redundant separators
  const title = work
    .replace(/[（(]\s*[）)]/g, ' ')
    .replace(/\[\s*\]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[,，;；·\-/]+|[,，;；·\-/]+$/g, '')
    .trim();

  return {
    title,
    owner,
    durationDays,
    start,
    end,
    depPrev,
    depsRaw: deps.join(', '),
    statusRaw,
    progressRaw,
  };
}

export function parseOutlineText(text, { baseYear = new Date().getFullYear() } = {}) {
  const lines = String(text ?? '').replace(/^\uFEFF/, '').split(/\r?\n/);
  const rows = [];
  const warnings = [];
  let currentStageName = '';
  let currentStageDue = null;

  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    const bulletMatch = BULLET_LINE_RE.exec(rawLine);
    const isIndented = /^\s+/.test(rawLine);
    const hasHeadingPrefix = /^#{1,4}\s+/.test(trimmed) || /^(?:\[阶段\]|【阶段】|里程碑\s*[:：]|milestone\b|phase\b)/i.test(trimmed);
    const hasStageColon = /^(?:阶段[一二三四五六七八九十\d]+|第[一二三四五六七八九十\d]+阶段)\s*[:：]/i.test(trimmed);
    const trailingDateMatch = !bulletMatch && !isIndented && !trimmed.includes('|')
      ? TRAILING_DATE_PAREN_RE.exec(trimmed)
      : null;
    const trailingDate = trailingDateMatch ? normalizeImportDate(trailingDateMatch[1], baseYear) : null;

    if (!bulletMatch && !isIndented && (hasHeadingPrefix || hasStageColon || trailingDate)) {
      let stageText = trimmed;
      if (trailingDate && trailingDateMatch) {
        stageText = stageText.slice(0, trailingDateMatch.index).trim();
      }
      stageText = stageText.replace(/^#{1,4}\s+/, '').replace(/^(?:\[阶段\]|【阶段】)\s*/, '').trim();
      if (!stageText && STAGE_PREFIX_RE.test(trimmed)) {
        stageText = trimmed.replace(TRAILING_DATE_PAREN_RE, '').trim();
      }
      currentStageName = stageText || DEFAULT_MILESTONE_NAME;
      currentStageDue = trailingDate;
      continue;
    }

    let taskText = bulletMatch ? bulletMatch[2].trim() : trimmed;
    let checkboxStatus = '';
    let checkboxProgress = null;
    const cbMatch = CHECKBOX_RE.exec(taskText);
    if (cbMatch) {
      taskText = cbMatch[2].trim();
      if (cbMatch[1].toLowerCase() === 'x') {
        checkboxStatus = 'done';
        checkboxProgress = 100;
      }
    }

    const meta = extractInlineMetadata(taskText, baseYear);
    if (!meta.title) continue;

    rows.push({
      sourceRowIndex: i,
      sourceTaskId: '',
      milestoneId: '',
      milestoneName: currentStageName,
      milestoneDue: currentStageDue,
      title: meta.title,
      owner: meta.owner,
      durationDays: meta.durationDays,
      start: meta.start,
      end: meta.end,
      depsRaw: meta.depsRaw,
      depPrev: meta.depPrev,
      statusRaw: meta.statusRaw || checkboxStatus,
      progressRaw: meta.progressRaw != null ? meta.progressRaw : checkboxProgress,
    });
  }

  return { rows, warnings };
}

// ---------------------------------------------------------------------------
// 4. 统一归范化、工作日历排期与依赖重映射引擎
// ---------------------------------------------------------------------------

function extractNumericSuffix(id, prefix) {
  const m = new RegExp(`^${prefix}(\\d+)$`).exec(String(id ?? '').trim());
  return m ? Number(m[1]) : 0;
}

function parseDepsTokens(raw) {
  if (Array.isArray(raw)) {
    return raw.flatMap((item) => parseDepsTokens(item));
  }
  const str = stripFormulaPrefix(raw).trim();
  if (!str || str === '[]' || str === '无' || str === '-' || str === '—' || str.toLowerCase() === 'none') {
    return [];
  }
  const cleaned = str.startsWith('[') && str.endsWith(']') ? str.slice(1, -1) : str;
  return cleaned
    .split(/[,，、;；]+/)
    .flatMap((part) => {
      const p = part.trim();
      if (!p) return [];
      if (PREV_DEP_TOKEN_RE.test(p)) return [p];
      return p.split(/\s+/).filter(Boolean);
    });
}

function subtractWorkingDays(calendar, endStr, durationDays) {
  let cur = toDay(endStr);
  let remaining = Math.max(1, durationDays) - 1;
  let guard = 0;
  while (!calendar.isWorkingDay(fromDay(cur)) && guard < 3650) {
    cur -= 1;
    guard += 1;
  }
  while (remaining > 0 && guard < 3650) {
    cur -= 1;
    guard += 1;
    if (calendar.isWorkingDay(fromDay(cur))) remaining -= 1;
  }
  return fromDay(cur);
}

function topoSortImportedTasks(tasks) {
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const inDegree = new Map(tasks.map((task) => [task.id, 0]));
  const downstream = new Map(tasks.map((task) => [task.id, []]));

  for (const task of tasks) {
    for (const dep of task.deps) {
      if (!byId.has(dep)) continue;
      downstream.get(dep).push(task.id);
      inDegree.set(task.id, inDegree.get(task.id) + 1);
    }
  }
  const queue = tasks.filter((task) => inDegree.get(task.id) === 0);
  const ordered = [];
  for (let i = 0; i < queue.length; i += 1) {
    const task = queue[i];
    ordered.push(task);
    for (const nextId of downstream.get(task.id)) {
      const deg = inDegree.get(nextId) - 1;
      inDegree.set(nextId, deg);
      if (deg === 0) queue.push(byId.get(nextId));
    }
  }
  const hasCycle = ordered.length !== tasks.length;
  if (hasCycle) {
    const placed = new Set(ordered.map((t) => t.id));
    for (const task of tasks) {
      if (!placed.has(task.id)) ordered.push(task);
    }
  }
  return { ordered, hasCycle };
}

function defaultTodayIso() {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

export function buildPlanFromRows(inputRows, options = {}) {
  const mode = options.mode === 'append' ? 'append' : 'new';
  const existingPlan = mode === 'append' && options.existingPlan ? options.existingPlan : null;
  const archiveMeta = options.archiveMeta || null;
  const startDate = normalizeImportDate(options.startDate) || defaultTodayIso();
  const baseYear = Number(startDate.slice(0, 4));
  const calendarConfig = options.calendarConfig
    ? options.calendarConfig
    : (mode === 'new' ? CLEAN_DEFAULT_CALENDAR : CLEAN_DEFAULT_CALENDAR);
  const calendar = createWorkingDayCalendar(calendarConfig);
  const hasHeader = Boolean(options.hasHeader);

  const warnings = [...(options.warnings || [])];
  const errors = [];

  const rows = (Array.isArray(inputRows) ? inputRows : []).filter((r) => r && String(r.title ?? '').trim() !== '');
  if (!rows.length) {
    return {
      plan: null,
      importedMilestones: [],
      importedTasks: [],
      idMap: {},
      warnings,
      errors: ['未识别到任何可导入的任务行'],
    };
  }

  const projectName = mode === 'append' && existingPlan?.project
    ? existingPlan.project
    : (sanitizeImportText(options.projectName || '导入项目', warnings, '项目名称') || '导入项目');

  // Compute global ID watermarks
  const existingTaskIds = new Set((existingPlan?.tasks || []).map((t) => t.id));
  const existingMilestones = Array.isArray(existingPlan?.milestones)
    ? existingPlan.milestones.map((ms) => ({ ...ms }))
    : [];
  const existingMsById = new Map(existingMilestones.map((ms) => [ms.id, ms]));
  const existingMsByName = new Map(existingMilestones.map((ms) => [ms.name.trim().toLowerCase(), ms]));

  let maxTaskNum = 0;
  for (const t of existingPlan?.tasks || []) maxTaskNum = Math.max(maxTaskNum, extractNumericSuffix(t.id, 'T-'));
  maxTaskNum = Math.max(
    maxTaskNum,
    Number(archiveMeta?.archivedMaxTaskIdNum || 0),
    Math.max(0, extractNumericSuffix(archiveMeta?.nextTaskId, 'T-') - 1),
  );
  let nextTaskNum = maxTaskNum + 1;

  let maxMsNum = 0;
  for (const ms of existingMilestones) maxMsNum = Math.max(maxMsNum, extractNumericSuffix(ms.id, 'M'));
  maxMsNum = Math.max(
    maxMsNum,
    Number(archiveMeta?.archivedMaxMilestoneIdNum || 0),
    Math.max(0, extractNumericSuffix(archiveMeta?.nextMilestoneId, 'M') - 1),
  );
  let nextMsNum = maxMsNum + 1;

  const usedMsIds = new Set(existingMilestones.map((ms) => ms.id));
  const usedTaskIds = new Set(existingTaskIds);

  const allocMsId = () => {
    while (usedMsIds.has(`M${nextMsNum}`)) nextMsNum += 1;
    const id = `M${nextMsNum}`;
    nextMsNum += 1;
    usedMsIds.add(id);
    return id;
  };
  const allocTaskId = () => {
    while (usedTaskIds.has(`T-${nextTaskNum}`)) nextTaskNum += 1;
    const id = `T-${nextTaskNum}`;
    nextTaskNum += 1;
    usedTaskIds.add(id);
    return id;
  };

  // Pass 1: Stage downward inheritance & milestone allocation
  const anyStageProvided = rows.some((r) => String(r.milestoneName ?? '').trim() || String(r.milestoneId ?? '').trim());
  let lastStageName = '';
  let lastStageId = '';
  let lastStageDue = null;

  const stageKeyToMs = new Map();
  const importedMilestones = [];
  const stagedRows = [];

  for (let idx = 0; idx < rows.length; idx += 1) {
    const r = rows[idx];
    const rawMsId = stripFormulaPrefix(r.milestoneId ?? '').trim();
    const rawMsName = sanitizeImportText(r.milestoneName ?? '', warnings, `第 ${idx + 1} 行阶段名称`);
    const rawMsDue = normalizeImportDate(r.milestoneDue, baseYear);

    if (rawMsName || rawMsId) {
      if (rawMsName) lastStageName = rawMsName;
      else if (rawMsId !== lastStageId) lastStageName = rawMsId;
      lastStageId = rawMsId;
      if (rawMsDue) lastStageDue = rawMsDue;
      else if (rawMsName || rawMsId) lastStageDue = null;
    }

    const effectiveName = anyStageProvided
      ? (lastStageName || lastStageId || DEFAULT_MILESTONE_NAME)
      : DEFAULT_MILESTONE_NAME;
    const effectiveRawId = anyStageProvided ? lastStageId : '';
    const effectiveDue = anyStageProvided ? lastStageDue : null;
    const stageKey = effectiveRawId
      ? `id:${effectiveRawId.toLowerCase()}|name:${effectiveName.toLowerCase()}`
      : `name:${effectiveName.toLowerCase()}`;

    let msObj = stageKeyToMs.get(stageKey);
    if (!msObj) {
      if (mode === 'append') {
        const matchedExisting = existingMsByName.get(effectiveName.toLowerCase())
          || (effectiveRawId && !rawMsName ? existingMsById.get(effectiveRawId) : null);
        if (matchedExisting) {
          msObj = matchedExisting;
        } else {
          const newId = allocMsId();
          msObj = { id: newId, name: effectiveName, due: effectiveDue || null, _isNew: true };
          importedMilestones.push(msObj);
        }
      } else {
        let chosenId = '';
        if (effectiveRawId && /^[A-Za-z0-9_-]+$/.test(effectiveRawId) && !usedMsIds.has(effectiveRawId)) {
          chosenId = effectiveRawId;
          usedMsIds.add(chosenId);
        } else {
          chosenId = allocMsId();
        }
        msObj = { id: chosenId, name: effectiveName, due: effectiveDue || null, _isNew: true };
        importedMilestones.push(msObj);
      }
      stageKeyToMs.set(stageKey, msObj);
    } else if (effectiveDue && !msObj.due) {
      msObj.due = effectiveDue;
    }

    stagedRows.push({ ...r, _index: idx, _milestone: msObj });
  }

  // Pass 2: Task ID allocation & building oldId -> newId lookup maps
  const explicitOldIdMap = new Map();
  const excelRowMap = new Map();
  const dataIndexMap = new Map();
  const syntheticTaskIdMap = new Map();
  const idMap = {};
  const records = [];

  for (let idx = 0; idx < stagedRows.length; idx += 1) {
    const r = stagedRows[idx];
    const sourceTaskId = stripFormulaPrefix(r.sourceTaskId ?? '').trim();
    let newId = '';

    if (mode === 'new' && /^T-\d+$/.test(sourceTaskId) && !usedTaskIds.has(sourceTaskId)) {
      newId = sourceTaskId;
      usedTaskIds.add(newId);
    } else {
      newId = allocTaskId();
    }

    if (sourceTaskId) {
      explicitOldIdMap.set(sourceTaskId, newId);
      explicitOldIdMap.set(sourceTaskId.toUpperCase(), newId);
      idMap[sourceTaskId] = newId;
    }
    const dataNum = String(idx + 1);
    dataIndexMap.set(dataNum, newId);
    dataIndexMap.set(`#${dataNum}`, newId);
    dataIndexMap.set(`行${dataNum}`, newId);
    syntheticTaskIdMap.set(`T-${dataNum}`, newId);
    syntheticTaskIdMap.set(newId.toUpperCase(), newId);

    if (Number.isInteger(r.sourceRowIndex)) {
      const sheetRowNum = String(r.sourceRowIndex + 1);
      excelRowMap.set(sheetRowNum, newId);
      excelRowMap.set(`#${sheetRowNum}`, newId);
      excelRowMap.set(`行${sheetRowNum}`, newId);
      if (!sourceTaskId && hasHeader) {
        idMap[`#${sheetRowNum}`] = newId;
      }
    }

    const title = sanitizeImportText(r.title, warnings, `任务 ${newId} 名称`) || `任务 ${newId}`;
    const owner = sanitizeImportText(r.owner || '', warnings, `任务 ${newId} 负责人`) || 'unassigned';

    records.push({
      id: newId,
      title,
      owner,
      milestone: r._milestone.id,
      _milestoneObj: r._milestone,
      start: normalizeImportDate(r.start, baseYear),
      end: normalizeImportDate(r.end, baseYear),
      durationDays: parseDurationDays(r.durationDays),
      depsTokens: parseDepsTokens(r.depsRaw),
      depPrev: Boolean(r.depPrev),
      statusRaw: r.statusRaw,
      progressRaw: r.progressRaw,
      deps: [],
    });
  }

  // Pass 3: Dependency remapping
  for (let idx = 0; idx < records.length; idx += 1) {
    const rec = records[idx];
    const resolved = [];
    const pushDep = (depId, rawToken) => {
      if (!depId) return;
      if (depId === rec.id) {
        warnings.push(`任务 ${rec.id}（${rec.title}）忽略了指向自身的前置依赖「${rawToken}」`);
        return;
      }
      if (!resolved.includes(depId)) resolved.push(depId);
    };

    if (rec.depPrev) {
      if (idx > 0) {
        pushDep(records[idx - 1].id, '上一项');
      } else {
        warnings.push(`任务 ${rec.id}（${rec.title}）标记了「接上一项」，但它是首项任务，已忽略该依赖`);
      }
    }

    for (const token of rec.depsTokens) {
      if (PREV_DEP_TOKEN_RE.test(token)) {
        if (idx > 0) pushDep(records[idx - 1].id, token);
        else warnings.push(`任务 ${rec.id}（${rec.title}）标记了「${token}」，但它是首项任务，已忽略该依赖`);
        continue;
      }
      const upper = token.toUpperCase();
      let mapped = explicitOldIdMap.get(token) || explicitOldIdMap.get(upper) || null;
      if (!mapped && hasHeader) {
        const fromSheet = excelRowMap.get(token) || excelRowMap.get(upper) || null;
        if (fromSheet && fromSheet !== rec.id) {
          mapped = fromSheet;
        } else {
          const fromData = dataIndexMap.get(token) || dataIndexMap.get(upper) || null;
          mapped = fromData || fromSheet;
        }
      }
      if (!mapped) {
        mapped = dataIndexMap.get(token) || dataIndexMap.get(upper) || null;
      }
      if (!mapped && existingTaskIds.has(token)) {
        mapped = token;
      }
      if (!mapped && existingTaskIds.has(upper)) {
        mapped = upper;
      }
      if (!mapped) {
        mapped = syntheticTaskIdMap.get(token) || syntheticTaskIdMap.get(upper) || null;
      }

      if (mapped) {
        pushDep(mapped, token);
      } else {
        warnings.push(`任务 ${rec.id}（${rec.title}）的前置依赖「${token}」无法解析，请核对后补充`);
      }
    }
    rec.deps = resolved;
  }

  // Pass 4: Working-day date calculation in topological order
  const { ordered, hasCycle } = topoSortImportedTasks(records);
  if (hasCycle) {
    warnings.push('检测到导入任务间存在循环依赖，请在预览或规划表中修正依赖关系');
  }

  const endById = new Map((existingPlan?.tasks || []).map((t) => [t.id, t.end]));
  const normalizedStartBase = calendar.nextWorkingDay(startDate);

  for (const rec of ordered) {
    let s = rec.start;
    let e = rec.end;
    const dur = rec.durationDays;

    if (s && e) {
      if (e < s) {
        warnings.push(`任务 ${rec.id}（${rec.title}）的结束日 ${e} 早于开始日 ${s}，已调整为 ${s}`);
        e = s;
      }
    } else if (s && !e) {
      const days = dur != null ? dur : DEFAULT_DURATION_DAYS;
      if (dur == null) {
        warnings.push(`任务 ${rec.id}（${rec.title}）缺少结束日与工期，已按默认 ${DEFAULT_DURATION_DAYS} 个工作日推算`);
      }
      const calc = calendar.addWorkingDays(s, days);
      s = calc.start;
      e = calc.end;
    } else if (!s && e) {
      const days = dur != null ? dur : DEFAULT_DURATION_DAYS;
      if (dur == null) {
        warnings.push(`任务 ${rec.id}（${rec.title}）缺少开始日与工期，已按默认 ${DEFAULT_DURATION_DAYS} 个工作日反推`);
      }
      s = subtractWorkingDays(calendar, e, days);
      if (e < s) e = s;
    } else {
      let latestUp = null;
      for (const dep of rec.deps) {
        const upEnd = endById.get(dep);
        if (upEnd && (!latestUp || upEnd > latestUp)) latestUp = upEnd;
      }
      const anchor = latestUp ? calendar.nextWorkingDayAfter(latestUp) : normalizedStartBase;
      const days = dur != null ? dur : DEFAULT_DURATION_DAYS;
      if (dur == null) {
        warnings.push(`任务 ${rec.id}（${rec.title}）未提供起止日期与工期，已按默认 ${DEFAULT_DURATION_DAYS} 个工作日自动排期`);
      }
      const calc = calendar.addWorkingDays(anchor, days);
      s = calc.start;
      e = calc.end;
    }

    rec.start = s;
    rec.end = e;
    endById.set(rec.id, e);
  }

  // Pass 5: Finalize task execution fields & milestone due dates
  const importedTasks = records.map((rec) => {
    let status = normalizeStatus(rec.statusRaw);
    let progress = normalizeProgress(rec.progressRaw);

    if (!status) {
      if (progress === 100) status = 'done';
      else if (progress != null && progress > 0) status = 'doing';
      else status = 'todo';
    }
    if (progress == null) {
      progress = status === 'done' ? 100 : 0;
    }
    if (status === 'done') {
      progress = 100;
    } else if (status === 'todo' && progress === 100) {
      status = 'done';
    } else if (status === 'todo' && progress > 0) {
      status = 'doing';
    }

    const actualStart = (status === 'doing' || status === 'done' || (status === 'blocked' && progress > 0))
      ? rec.start
      : null;
    const actualEnd = status === 'done' ? rec.end : null;

    return {
      id: rec.id,
      title: rec.title,
      owner: rec.owner,
      milestone: rec.milestone,
      start: rec.start,
      end: rec.end,
      deps: [...rec.deps],
      status,
      progress,
      actualStart,
      actualEnd,
    };
  });

  for (const ms of importedMilestones) {
    if (!ms.due) {
      const msTasks = importedTasks.filter((task) => task.milestone === ms.id);
      ms.due = msTasks.reduce((max, task) => (task.end > max ? task.end : max), normalizedStartBase);
    }
    delete ms._isNew;
  }

  const finalMilestones = mode === 'append'
    ? [...existingMilestones, ...importedMilestones]
    : importedMilestones;
  const finalTasks = mode === 'append'
    ? [...(existingPlan?.tasks || []), ...importedTasks]
    : importedTasks;

  return {
    plan: {
      project: projectName,
      milestones: finalMilestones,
      tasks: finalTasks,
    },
    importedMilestones,
    importedTasks,
    idMap,
    warnings,
    errors,
  };
}

export function buildPlanFromTable(tableInput, options = {}) {
  const rows = Array.isArray(tableInput) ? tableInput : (tableInput?.rows || []);
  const detected = detectColumnMapping(rows, options.mapping);
  const { mapping, dataStartIndex, hasHeader, headers, headerRowIndex } = detected;

  if (mapping.title === undefined) {
    return {
      plan: null,
      importedMilestones: [],
      importedTasks: [],
      idMap: {},
      headers,
      mapping,
      hasHeader,
      headerRowIndex,
      warnings: [],
      errors: ['未能识别「任务名称」列，请在列映射中手动指定'],
    };
  }

  const cellAt = (row, field) => {
    const col = mapping[field];
    return col !== undefined && col >= 0 && col < row.length ? String(row[col] ?? '') : '';
  };

  const intermediate = [];
  for (let r = dataStartIndex; r < rows.length; r += 1) {
    const row = rows[r] || [];
    const title = cellAt(row, 'title').trim();
    if (!title) continue;
    intermediate.push({
      sourceRowIndex: r,
      sourceTaskId: cellAt(row, 'taskId'),
      milestoneId: cellAt(row, 'milestoneId'),
      milestoneName: cellAt(row, 'milestoneName'),
      milestoneDue: cellAt(row, 'milestoneDue'),
      title,
      owner: cellAt(row, 'owner'),
      durationDays: cellAt(row, 'duration'),
      start: cellAt(row, 'start'),
      end: cellAt(row, 'end'),
      depsRaw: cellAt(row, 'deps'),
      depPrev: false,
      statusRaw: cellAt(row, 'status'),
      progressRaw: cellAt(row, 'progress'),
    });
  }

  const result = buildPlanFromRows(intermediate, { ...options, hasHeader });
  return {
    ...result,
    headers,
    mapping,
    hasHeader,
    headerRowIndex,
  };
}

export function buildPlanFromOutline(text, options = {}) {
  const startDate = normalizeImportDate(options.startDate) || defaultTodayIso();
  const baseYear = Number(startDate.slice(0, 4));
  const parsed = parseOutlineText(text, { baseYear });
  return buildPlanFromRows(parsed.rows, {
    ...options,
    startDate,
    hasHeader: false,
    warnings: parsed.warnings,
  });
}

// ---------------------------------------------------------------------------
// 5. Excel CSV 导出与标准模板下载（含 UTF-8 BOM 与公式注入防护）
// ---------------------------------------------------------------------------

export function escapeCsvCell(value) {
  let str = String(value ?? '');
  if (FORMULA_TRIGGER_RE.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function exportPlanCsv(plan, calendarConfig = {}) {
  const calendar = createWorkingDayCalendar(calendarConfig);
  const msMap = new Map((plan?.milestones || []).map((ms) => [ms.id, ms]));
  const lines = [CSV_EXPORT_HEADERS.map(escapeCsvCell).join(',')];

  for (const task of plan?.tasks || []) {
    const ms = msMap.get(task.milestone) || { id: task.milestone || '', name: '', due: '' };
    let workdays = '';
    try {
      workdays = calendar.countWorkingDays(task.start, task.end);
    } catch {
      workdays = '';
    }
    const cols = [
      ms.id,
      ms.name,
      ms.due,
      task.id,
      task.title,
      task.owner,
      task.start,
      task.end,
      workdays,
      Array.isArray(task.deps) ? task.deps.join(', ') : '',
      task.status,
      task.progress,
    ];
    lines.push(cols.map(escapeCsvCell).join(','));
  }

  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

export function buildCsvTemplate(startDate = '2026-12-21') {
  const base = normalizeImportDate(startDate) || '2026-12-21';
  const cal = createWorkingDayCalendar(CLEAN_DEFAULT_CALENDAR);
  const first = cal.addWorkingDays(base, 2);
  const second = cal.addWorkingDays(cal.nextWorkingDayAfter(first.end), 3);
  const samplePlan = {
    project: '示例项目',
    milestones: [
      { id: 'M1', name: '需求与方案设计', due: second.end },
    ],
    tasks: [
      {
        id: 'T-1',
        title: '需求调研与目标对齐',
        owner: 'alice',
        milestone: 'M1',
        start: first.start,
        end: first.end,
        deps: [],
        status: 'todo',
        progress: 0,
      },
      {
        id: 'T-2',
        title: '核心方案评审与排期确认',
        owner: 'bob',
        milestone: 'M1',
        start: second.start,
        end: second.end,
        deps: ['T-1'],
        status: 'todo',
        progress: 0,
      },
    ],
  };
  return exportPlanCsv(samplePlan, CLEAN_DEFAULT_CALENDAR);
}

// ---------------------------------------------------------------------------
// 6. 服务端错误码双语翻译
// ---------------------------------------------------------------------------

const IMPORT_ERROR_MESSAGES = {
  LEGACY_XLS_UNSUPPORTED: '暂不支持老版 .xls 二进制格式，请先在 Excel/WPS 中另存为 .xlsx 或 .csv 后重新导入。',
  ENCRYPTED_XLSX_UNSUPPORTED: '检测到受密码保护的加密工作簿，请先取消密码保护后再导入。',
  XLSX_LIMIT_EXCEEDED: '工作簿体积或行列数超出安全上限（最大 5 MB / 每表 2000 行），请拆分后导入。',
  UNSAFE_XML: '检测到不安全的 XML 实体声明，已拒绝解析该工作簿。',
  XLSX_PARSER_BUSY: '当前已有工作簿正在解析中，请稍候片刻再重试。',
  INVALID_XLSX: '无法解析该工作簿，请确认文件为未损坏的标准 .xlsx 格式。',
  UNSUPPORTED_MEDIA_TYPE: '上传格式不被服务端接受，请重新选择 .xlsx 文件。',
  DEMO_READ_ONLY: '演示沙盒模式为只读，不支持新建本机托管项目；你仍可预览解析结果或追加到当前计划草稿演练。',
  XLSX_INTERNAL_ERROR: '工作簿解析失败，请检查文件后重试。',
};

export function formatImportError(code, fallbackMessage = '') {
  const key = String(code ?? '').trim();
  if (key && Object.hasOwn(IMPORT_ERROR_MESSAGES, key)) {
    return t(IMPORT_ERROR_MESSAGES[key]);
  }
  return t(fallbackMessage || '导入请求失败，请检查输入后重试。');
}

// ---------------------------------------------------------------------------
// 7. 三合一快速导入向导 UI 控制器 installPlanImport(...)
// ---------------------------------------------------------------------------

export function installPlanImport({
  $,
  getLive = () => null,
  getCalendar = () => null,
  isDemoMode = () => false,
  today = defaultTodayIso,
  downloadFile = () => {},
  onCreatedProject = async () => {},
  onAppendToDraft = () => {},
  fetchImpl = (...args) => globalThis.fetch(...args),
}) {
  const dialog = $('importPlanDialog');
  if (!dialog) return null;

  const tabsEl = $('importTabs');
  const paneFile = $('importPaneFile');
  const panePaste = $('importPanePaste');
  const paneOutline = $('importPaneOutline');
  const dropZone = $('importDropZone');
  const fileInput = $('importFileInput');
  const fileMeta = $('importFileMeta');
  const sheetControls = $('importSheetControls');
  const sheetSelect = $('importSheetSelect');
  const mergeInheritBox = $('importMergeInherit');
  const downloadTemplateBtn = $('importDownloadTemplateBtn');
  const pasteInput = $('importPasteInput');
  const outlineInput = $('importOutlineInput');
  const targetModeSelect = $('importTargetMode');
  const projectNameRow = $('importProjectNameRow');
  const projectNameInput = $('importProjectName');
  const startDateInput = $('importStartDate');
  const calendarModeRow = $('importCalendarModeRow');
  const calendarModeSelect = $('importCalendarMode');
  const demoNoticeEl = $('importDemoNotice');
  const mappingBar = $('importMappingBar');
  const validationStatusEl = $('importValidationStatus');
  const warningsBox = $('importWarningsBox');
  const previewTable = $('importPreviewTable');
  const statusEl = $('importDialogStatus');
  const validateBtn = $('importValidateBtn');
  const confirmBtn = $('importConfirmBtn');
  const closeBtn = $('closeImportDialog');
  const closeTopBtn = $('closeImportDialogTop');

  let activeTab = 'file';
  let fileSource = null; // { kind: 'xlsx' | 'csv', filename, sheets?, rows?, sheetIndex }
  let customMapping = {};
  let latestPreview = null;
  let serverValidation = null; // { state: 'idle'|'loading'|'valid'|'invalid'|'error', errors, warnings, normalizedPlan }
  let validateSeq = 0;
  let validateTimer = null;
  let busy = false;

  const setStatus = (msg) => {
    if (statusEl) statusEl.textContent = msg ? t(msg) : '';
  };

  function currentTargetMode() {
    const raw = targetModeSelect?.value || 'new';
    const live = getLive();
    if (raw === 'append' && !live) return 'new';
    return raw === 'append' ? 'append' : 'new';
  }

  function syncTargetControls() {
    const live = getLive();
    const demo = Boolean(isDemoMode());
    if (targetModeSelect?.options) {
      for (const opt of targetModeSelect.options) {
        if (opt.value === 'append') opt.disabled = !live;
        if (opt.value === 'new') opt.disabled = false;
      }
      if (targetModeSelect.value === 'append' && !live) {
        targetModeSelect.value = 'new';
      }
    }
    const mode = currentTargetMode();
    if (projectNameRow) projectNameRow.hidden = mode !== 'new';
    if (calendarModeRow) calendarModeRow.hidden = mode !== 'new';
    if (calendarModeSelect?.options) {
      const hasCal = Boolean(getCalendar());
      for (const opt of calendarModeSelect.options) {
        if (opt.value === 'current') opt.disabled = !hasCal;
      }
      if (!hasCal && calendarModeSelect.value === 'current') {
        calendarModeSelect.value = 'clean';
      }
    }
    if (demoNoticeEl) {
      demoNoticeEl.hidden = !(demo && mode === 'new');
      demoNoticeEl.textContent = demo && mode === 'new' ? formatImportError('DEMO_READ_ONLY') : '';
    }
    if (confirmBtn) {
      confirmBtn.textContent = mode === 'append' ? t('合入当前草稿') : t('创建托管项目');
      const blockedByDemo = demo && mode === 'new';
      const canSubmit = !busy
        && !blockedByDemo
        && Boolean(latestPreview?.plan)
        && !(latestPreview?.errors?.length)
        && serverValidation?.state !== 'invalid';
      confirmBtn.disabled = !canSubmit;
    }
  }

  function switchTab(tab) {
    activeTab = ['file', 'paste', 'outline'].includes(tab) ? tab : 'file';
    tabsEl?.querySelectorAll?.('[data-import-tab]')?.forEach?.((btn) => {
      const on = btn.dataset?.importTab === activeTab;
      btn.classList?.toggle?.('on', on);
      btn.setAttribute?.('aria-pressed', String(on));
      btn.setAttribute?.('aria-selected', String(on));
    });
    if (paneFile) paneFile.hidden = activeTab !== 'file';
    if (panePaste) panePaste.hidden = activeTab !== 'paste';
    if (paneOutline) paneOutline.hidden = activeTab !== 'outline';
    customMapping = {};
    recomputePreview();
  }

  function resolveCalendarForImport(mode) {
    if (mode === 'append') {
      return getCalendar() || CLEAN_DEFAULT_CALENDAR;
    }
    if (calendarModeSelect?.value === 'current') {
      return getCalendar() || CLEAN_DEFAULT_CALENDAR;
    }
    return CLEAN_DEFAULT_CALENDAR;
  }

  function getActiveTableRows() {
    if (activeTab === 'file') {
      if (!fileSource) return null;
      if (fileSource.kind === 'xlsx') {
        const sheet = fileSource.sheets?.[fileSource.sheetIndex] || fileSource.sheets?.[0];
        if (!sheet) return null;
        return applySheetMerges(sheet, { inheritVertical: mergeInheritBox ? Boolean(mergeInheritBox.checked) : true });
      }
      return fileSource.rows || null;
    }
    if (activeTab === 'paste') {
      const text = pasteInput?.value || '';
      if (!text.trim()) return null;
      return parseDelimitedTable(text).rows;
    }
    return null;
  }

  function renderMappingControls(headers, mapping) {
    if (!mappingBar) return;
    if (activeTab === 'outline' || !Array.isArray(headers) || !headers.length) {
      mappingBar.hidden = true;
      mappingBar.innerHTML = '';
      return;
    }
    mappingBar.hidden = false;
    const optionsHtml = (selectedIdx) => [
      `<option value="-1"${selectedIdx === undefined ? ' selected' : ''}>${esc(t('（自动/忽略）'))}</option>`,
      ...headers.map((h, idx) => `<option value="${idx}"${selectedIdx === idx ? ' selected' : ''}>${esc(h)}</option>`),
    ].join('');
    mappingBar.innerHTML = `<div class="import-mapping-title">${esc(t('列头映射（可手动调整）'))}</div>
      <div class="import-mapping-grid">${IMPORT_FIELD_DEFS.map(({ key, label }) => `
        <label class="import-map-item">
          <span>${esc(t(label))}</span>
          <select data-import-map="${esc(key)}" aria-label="${esc(t(label))}">${optionsHtml(mapping?.[key])}</select>
        </label>`).join('')}</div>`;
  }

  function renderValidationAndWarnings() {
    if (validationStatusEl) {
      const st = serverValidation?.state || 'idle';
      let badge = '';
      if (!latestPreview?.plan) {
        badge = `<span class="empty">${esc(t('请上传文件、粘贴表格或输入会议纪要大纲以实时预览'))}</span>`;
      } else if (st === 'loading') {
        badge = `<span class="import-val-badge pending">${esc(t('正在执行服务端往返校验…'))}</span>`;
      } else if (st === 'valid') {
        badge = `<span class="import-val-badge ok">✓ ${esc(t('服务端往返校验通过'))}</span>`;
      } else if (st === 'invalid') {
        badge = `<span class="import-val-badge err">✕ ${esc(t('服务端校验未通过，请修正下方问题'))}</span>`;
      } else if (st === 'error') {
        badge = `<span class="import-val-badge warn">${esc(t('服务端预检暂不可用，已展示本地解析结果'))}</span>`;
      }
      const counts = latestPreview?.importedTasks?.length
        ? `<span class="import-counts">${esc(t(`${latestPreview.importedMilestones.length} 阶段 · ${latestPreview.importedTasks.length} 任务`))}</span>`
        : '';
      validationStatusEl.innerHTML = `${counts}${badge}`;
    }

    if (warningsBox) {
      const allErrors = [
        ...(latestPreview?.errors || []),
        ...(serverValidation?.errors || []),
      ];
      const allWarnings = [
        ...(latestPreview?.warnings || []),
        ...(serverValidation?.warnings || []),
      ];
      if (!allErrors.length && !allWarnings.length) {
        warningsBox.hidden = true;
        warningsBox.innerHTML = '';
      } else {
        warningsBox.hidden = false;
        const errHtml = allErrors.length
          ? `<div class="import-alert import-alert-error"><strong>${esc(t('校验错误'))} (${allErrors.length})</strong><ul>${allErrors.map((e) => `<li>${esc(t(e))}</li>`).join('')}</ul></div>`
          : '';
        const warnHtml = allWarnings.length
          ? `<div class="import-alert import-alert-warn"><strong>${esc(t('解析提示与告警'))} (${allWarnings.length})</strong><ul>${allWarnings.map((w) => `<li>${esc(t(w))}</li>`).join('')}</ul></div>`
          : '';
        warningsBox.innerHTML = errHtml + warnHtml;
      }
    }
  }

  function renderPreviewTable() {
    if (!previewTable) return;
    if (!latestPreview?.importedTasks?.length) {
      previewTable.innerHTML = `<p class="empty">${esc(t('暂无可预览的任务数据'))}</p>`;
      return;
    }
    const mode = currentTargetMode();
    const cal = createWorkingDayCalendar(resolveCalendarForImport(mode));
    const msMap = new Map((latestPreview.plan?.milestones || []).map((ms) => [ms.id, ms]));
    const rowsHtml = latestPreview.importedTasks.map((task) => {
      const ms = msMap.get(task.milestone);
      const msLabel = ms ? `${ms.id} ${ms.name}` : task.milestone;
      let wd = '';
      try { wd = `${cal.countWorkingDays(task.start, task.end)}d`; } catch { wd = '—'; }
      return `<tr>
        <td><code>${esc(task.id)}</code></td>
        <td>${esc(msLabel)}</td>
        <td>${esc(task.title)}</td>
        <td>${esc(task.owner)}</td>
        <td>${esc(task.start)} ~ ${esc(task.end)}</td>
        <td>${esc(wd)}</td>
        <td>${esc((task.deps || []).join(', ') || '—')}</td>
        <td>${esc(task.status)} (${esc(task.progress)}%)</td>
      </tr>`;
    }).join('');
    previewTable.innerHTML = `<div class="import-preview-scroll"><table class="import-preview-table">
      <thead><tr>
        <th>${esc(t('编号'))}</th>
        <th>${esc(t('阶段'))}</th>
        <th>${esc(t('任务名称'))}</th>
        <th>${esc(t('负责人'))}</th>
        <th>${esc(t('计划周期'))}</th>
        <th>${esc(t('有效工作日'))}</th>
        <th>${esc(t('前置依赖'))}</th>
        <th>${esc(t('状态'))}</th>
      </tr></thead>
      <tbody>${rowsHtml}</tbody>
    </table></div>`;
  }

  async function runServerValidation() {
    const seq = ++validateSeq;
    if (!latestPreview?.plan || latestPreview.errors?.length) {
      serverValidation = { state: 'idle', errors: [], warnings: [], normalizedPlan: null };
      renderValidationAndWarnings();
      syncTargetControls();
      return;
    }
    serverValidation = { state: 'loading', errors: [], warnings: [], normalizedPlan: null };
    renderValidationAndWarnings();
    syncTargetControls();

    const mode = currentTargetMode();
    const cal = resolveCalendarForImport(mode);
    try {
      let response;
      if (mode === 'new') {
        const name = (projectNameInput?.value || '').trim() || latestPreview.plan.project || '导入项目';
        response = await fetchImpl('/api/projects/create-managed', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            name,
            starter: 'import',
            initialPlan: { ...latestPreview.plan, project: name },
            calendar: cal,
            dryRun: true,
          }),
        });
      } else {
        response = await fetchImpl('/api/plan/validate', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            plan: latestPreview.plan,
            calendar: cal,
          }),
        });
      }
      if (seq !== validateSeq) return;
      const body = await response.json().catch(() => ({}));
      if (seq !== validateSeq) return;
      if (!response.ok && body?.code) {
        serverValidation = {
          state: 'invalid',
          errors: [formatImportError(body.code, body.message)],
          warnings: body.warnings || [],
          normalizedPlan: null,
        };
      } else if (body.valid === true) {
        serverValidation = {
          state: 'valid',
          errors: [],
          warnings: Array.isArray(body.warnings) ? body.warnings : [],
          normalizedPlan: body.normalizedPlan || latestPreview.plan,
        };
      } else {
        const errs = Array.isArray(body.errors) && body.errors.length
          ? body.errors
          : [body.message || '服务端计划校验失败'];
        serverValidation = {
          state: 'invalid',
          errors: errs,
          warnings: Array.isArray(body.warnings) ? body.warnings : [],
          normalizedPlan: body.normalizedPlan || null,
        };
      }
    } catch {
      if (seq !== validateSeq) return;
      serverValidation = { state: 'error', errors: [], warnings: [], normalizedPlan: null };
    }
    renderValidationAndWarnings();
    syncTargetControls();
  }

  function scheduleValidation(immediate = false) {
    clearTimeout(validateTimer);
    if (immediate) {
      void runServerValidation();
    } else {
      validateTimer = setTimeout(() => { void runServerValidation(); }, 180);
    }
  }

  function recomputePreview({ immediateValidate = false } = {}) {
    const mode = currentTargetMode();
    const live = getLive();
    const startDate = normalizeImportDate(startDateInput?.value) || today();
    const projectName = (projectNameInput?.value || '').trim()
      || (fileSource?.filename ? fileSource.filename.replace(/\.[^.]+$/, '') : '')
      || '导入项目';
    const calendarConfig = resolveCalendarForImport(mode);
    const commonOpts = {
      projectName,
      mode,
      startDate,
      calendarConfig,
      existingPlan: mode === 'append' ? live?.data : null,
      archiveMeta: live?.archiveMeta || null,
    };

    if (activeTab === 'outline') {
      const text = outlineInput?.value || '';
      if (!text.trim()) {
        latestPreview = null;
        renderMappingControls([], {});
      } else {
        latestPreview = buildPlanFromOutline(text, commonOpts);
        renderMappingControls([], {});
      }
    } else {
      const rows = getActiveTableRows();
      if (!rows || !rows.length) {
        latestPreview = null;
        renderMappingControls([], {});
      } else {
        latestPreview = buildPlanFromTable(rows, { ...commonOpts, mapping: customMapping });
        renderMappingControls(latestPreview.headers, latestPreview.mapping);
      }
    }

    serverValidation = { state: 'idle', errors: [], warnings: [], normalizedPlan: null };
    renderValidationAndWarnings();
    renderPreviewTable();
    syncTargetControls();
    if (latestPreview?.plan && !(latestPreview.errors?.length)) {
      scheduleValidation(immediateValidate);
    }
  }

  async function handleFileSelected(file) {
    if (!file) return;
    const filename = file.name || 'upload.xlsx';
    const lower = filename.toLowerCase();
    setStatus('');
    customMapping = {};

    if (projectNameInput && !projectNameInput.value.trim()) {
      projectNameInput.value = filename.replace(/\.[^.]+$/, '');
    }

    if (lower.endsWith('.csv') || lower.endsWith('.tsv') || lower.endsWith('.txt')) {
      try {
        const text = typeof file.text === 'function' ? await file.text() : '';
        const parsed = parseDelimitedTable(text);
        fileSource = { kind: 'csv', filename, rows: parsed.rows, sheetIndex: 0 };
        if (sheetControls) sheetControls.hidden = true;
        if (fileMeta) fileMeta.textContent = `${filename} (${parsed.rows.length})`;
        recomputePreview({ immediateValidate: true });
      } catch (err) {
        fileSource = null;
        setStatus(err?.message || '读取 CSV 文件失败');
      }
      return;
    }

    // Binary .xlsx / .xls upload via POST /api/import/xlsx
    busy = true;
    syncTargetControls();
    setStatus('正在解析工作簿…');
    try {
      const buf = typeof file.arrayBuffer === 'function' ? await file.arrayBuffer() : file;
      const response = await fetchImpl(`/api/import/xlsx?filename=${encodeURIComponent(filename)}`, {
        method: 'POST',
        headers: { 'content-type': 'application/octet-stream' },
        body: buf,
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || !body?.ok) {
        fileSource = null;
        if (sheetControls) sheetControls.hidden = true;
        latestPreview = null;
        serverValidation = { state: 'invalid', errors: [formatImportError(body?.code, body?.message)], warnings: [] };
        setStatus(formatImportError(body?.code, body?.message));
        renderMappingControls([], {});
        renderValidationAndWarnings();
        renderPreviewTable();
        return;
      }
      const sheets = Array.isArray(body.sheets) ? body.sheets : [];
      fileSource = { kind: 'xlsx', filename: body.filename || filename, sheets, sheetIndex: 0 };
      if (sheetSelect) {
        sheetSelect.innerHTML = sheets.map((s, idx) => `<option value="${idx}">${esc(s.name || `Sheet ${idx + 1}`)}</option>`).join('');
        sheetSelect.value = '0';
      }
      if (sheetControls) sheetControls.hidden = sheets.length === 0;
      if (fileMeta) fileMeta.textContent = `${fileSource.filename} · ${sheets.length} Sheet`;
      setStatus('');
      recomputePreview({ immediateValidate: true });
    } catch (err) {
      fileSource = null;
      setStatus(err?.message || '上传或解析工作簿失败');
    } finally {
      busy = false;
      syncTargetControls();
    }
  }

  async function handleConfirm() {
    if (busy || !latestPreview?.plan) return;
    const mode = currentTargetMode();
    if (mode === 'new' && isDemoMode()) {
      setStatus(formatImportError('DEMO_READ_ONLY'));
      return;
    }
    const planToUse = serverValidation?.normalizedPlan || latestPreview.plan;
    if (mode === 'append') {
      onAppendToDraft(planToUse, {
        importedCount: latestPreview.importedTasks.length,
        milestoneCount: latestPreview.importedMilestones.length,
      });
      dialog.close?.();
      return;
    }

    const name = (projectNameInput?.value || '').trim() || planToUse.project || '导入项目';
    busy = true;
    syncTargetControls();
    setStatus('正在创建本机托管项目…');
    try {
      const response = await fetchImpl('/api/projects/create-managed', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name,
          starter: 'import',
          initialPlan: { ...planToUse, project: name },
          calendar: resolveCalendarForImport('new'),
          dryRun: false,
        }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || !body?.ok || !body?.project) {
        const msg = body?.code
          ? formatImportError(body.code, body.message)
          : ((Array.isArray(body?.errors) && body.errors.join('；')) || body?.message || '创建托管项目失败');
        setStatus(msg);
        return;
      }
      dialog.close?.();
      await onCreatedProject(body.project);
    } catch (err) {
      setStatus(err?.message || '无法连接服务，请重试');
    } finally {
      busy = false;
      syncTargetControls();
    }
  }

  function open({ tab = 'file', targetMode = null } = {}) {
    busy = false;
    customMapping = {};
    fileSource = null;
    latestPreview = null;
    serverValidation = { state: 'idle', errors: [], warnings: [], normalizedPlan: null };
    if (fileInput) fileInput.value = '';
    if (fileMeta) fileMeta.textContent = '';
    if (sheetControls) sheetControls.hidden = true;
    if (pasteInput) pasteInput.value = '';
    if (outlineInput) outlineInput.value = '';
    if (projectNameInput) projectNameInput.value = '';
    if (startDateInput) startDateInput.value = today();
    if (mergeInheritBox) mergeInheritBox.checked = true;
    if (calendarModeSelect) calendarModeSelect.value = 'clean';
    if (targetModeSelect) {
      const live = getLive();
      if (targetMode === 'append' && live) targetModeSelect.value = 'append';
      else if (targetMode === 'new') targetModeSelect.value = 'new';
      else targetModeSelect.value = isDemoMode() && live ? 'append' : 'new';
    }
    setStatus('');
    switchTab(tab);
    syncTargetControls();
    dialog.showModal?.();
  }

  tabsEl?.addEventListener?.('click', (event) => {
    const btn = event.target?.closest?.('[data-import-tab]');
    if (!btn) return;
    switchTab(btn.dataset.importTab);
  });

  fileInput?.addEventListener?.('change', () => {
    const file = fileInput.files?.[0];
    if (file) return handleFileSelected(file);
  });

  dropZone?.addEventListener?.('dragover', (event) => {
    event.preventDefault?.();
    dropZone.classList?.add?.('drag-over');
  });
  dropZone?.addEventListener?.('dragleave', () => {
    dropZone.classList?.remove?.('drag-over');
  });
  dropZone?.addEventListener?.('drop', (event) => {
    event.preventDefault?.();
    dropZone.classList?.remove?.('drag-over');
    const file = event.dataTransfer?.files?.[0];
    if (file) return handleFileSelected(file);
  });

  sheetSelect?.addEventListener?.('change', () => {
    if (!fileSource || fileSource.kind !== 'xlsx') return;
    fileSource.sheetIndex = Math.max(0, Number(sheetSelect.value) || 0);
    customMapping = {};
    recomputePreview({ immediateValidate: true });
  });

  mergeInheritBox?.addEventListener?.('change', () => {
    recomputePreview({ immediateValidate: true });
  });

  downloadTemplateBtn?.addEventListener?.('click', () => {
    const csv = buildCsvTemplate(startDateInput?.value || today());
    downloadFile(csv, 'text/csv;charset=utf-8', 'task-cockpit-import-template.csv');
    setStatus('已下载标准 CSV 模板');
  });

  pasteInput?.addEventListener?.('input', () => {
    customMapping = {};
    recomputePreview();
  });

  outlineInput?.addEventListener?.('input', () => {
    recomputePreview();
  });

  mappingBar?.addEventListener?.('change', (event) => {
    const sel = event.target?.closest?.('[data-import-map]');
    if (!sel) return;
    const key = sel.dataset.importMap;
    const val = Number(sel.value);
    customMapping[key] = Number.isInteger(val) && val >= 0 ? val : -1;
    recomputePreview({ immediateValidate: true });
  });

  targetModeSelect?.addEventListener?.('change', () => {
    syncTargetControls();
    recomputePreview({ immediateValidate: true });
  });

  projectNameInput?.addEventListener?.('input', () => {
    recomputePreview();
  });

  startDateInput?.addEventListener?.('change', () => {
    recomputePreview({ immediateValidate: true });
  });

  calendarModeSelect?.addEventListener?.('change', () => {
    recomputePreview({ immediateValidate: true });
  });

  validateBtn?.addEventListener?.('click', () => runServerValidation());

  confirmBtn?.addEventListener?.('click', () => handleConfirm());

  closeBtn?.addEventListener?.('click', () => dialog.close?.());
  closeTopBtn?.addEventListener?.('click', () => dialog.close?.());

  const onOpenImportEvent = (ev) => {
    ev?.preventDefault?.();
    open({ tab: ev?.detail?.tab || 'file', targetMode: ev?.detail?.targetMode || null });
  };
  globalThis.addEventListener?.('cockpit:open-import', onOpenImportEvent);

  const unsubscribeLocale = onLocaleChange(() => {
    if (dialog.open) {
      if (latestPreview?.headers) renderMappingControls(latestPreview.headers, latestPreview.mapping);
      renderValidationAndWarnings();
      renderPreviewTable();
      syncTargetControls();
    }
  });

  return {
    open,
    handleFileSelected,
    recomputePreview,
    runServerValidation,
    getPreview: () => latestPreview,
    destroy() {
      clearTimeout(validateTimer);
      globalThis.removeEventListener?.('cockpit:open-import', onOpenImportEvent);
      unsubscribeLocale?.();
    },
  };
}
