import { parentPort } from 'node:worker_threads';

const BUILTIN_DATE_FMT_IDS = new Set([
  // 14-22
  14, 15, 16, 17, 18, 19, 20, 21, 22,
  // 27-36 (包含 zh-CN 31 = yyyy"年"m"月"d"日" 等东亚内置日期格式)
  27, 28, 29, 30, 31, 32, 33, 34, 35, 36,
  // 45-47
  45, 46, 47,
  // 50-58
  50, 51, 52, 53, 54, 55, 56, 57, 58,
]);

const MAX_EXCEL_SERIAL_DAYS = 2958465; // 9999-12-31

function makeError(message, status = 400, code = 'INVALID_XLSX') {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
}

function toUtf8String(input) {
  let str;
  if (typeof input === 'string') {
    str = input;
  } else if (input instanceof Uint8Array) {
    str = Buffer.from(input.buffer, input.byteOffset, input.byteLength).toString('utf8');
  } else {
    str = '';
  }
  return str.charCodeAt(0) === 0xfeff ? str.slice(1) : str;
}

function assertSafeXml(xml) {
  let pos = 0;
  while (true) {
    const idx = xml.indexOf('<!', pos);
    if (idx === -1) return;
    const head = xml.slice(idx + 2, idx + 9).toUpperCase();
    if (head.startsWith('DOCTYPE') || head.startsWith('ENTITY')) {
      throw makeError('检测到不安全的 XML 实体声明（<!DOCTYPE / <!ENTITY），已拒绝解析', 400, 'UNSAFE_XML');
    }
    pos = idx + 2;
  }
}

function isHexDigit(code) {
  return (code >= 48 && code <= 57) || (code >= 65 && code <= 70) || (code >= 97 && code <= 102);
}

function isDecDigit(code) {
  return code >= 48 && code <= 57;
}

function decodeXmlEntities(str) {
  if (!str || str.indexOf('&') === -1) return str;
  let out = '';
  let pos = 0;
  const len = str.length;
  while (pos < len) {
    const amp = str.indexOf('&', pos);
    if (amp === -1) {
      out += str.slice(pos);
      break;
    }
    out += str.slice(pos, amp);
    const semi = str.indexOf(';', amp + 1);
    if (semi === -1 || semi - amp > 12) {
      out += '&';
      pos = amp + 1;
      continue;
    }
    const entity = str.slice(amp + 1, semi);
    let decoded = null;
    if (entity === 'amp') decoded = '&';
    else if (entity === 'lt') decoded = '<';
    else if (entity === 'gt') decoded = '>';
    else if (entity === 'quot') decoded = '"';
    else if (entity === 'apos') decoded = "'";
    else if (entity.length >= 2 && entity.charCodeAt(0) === 35 /* # */) {
      let cp = -1;
      if (entity.charCodeAt(1) === 120 /* x */ || entity.charCodeAt(1) === 88 /* X */) {
        let valid = entity.length > 2;
        for (let i = 2; i < entity.length; i += 1) {
          if (!isHexDigit(entity.charCodeAt(i))) { valid = false; break; }
        }
        if (valid) cp = parseInt(entity.slice(2), 16);
      } else {
        let valid = true;
        for (let i = 1; i < entity.length; i += 1) {
          if (!isDecDigit(entity.charCodeAt(i))) { valid = false; break; }
        }
        if (valid) cp = parseInt(entity.slice(1), 10);
      }
      if (cp >= 0 && cp <= 0x10ffff) {
        decoded = String.fromCodePoint(cp);
      }
    }
    if (decoded !== null) {
      out += decoded;
      pos = semi + 1;
    } else {
      out += '&';
      pos = amp + 1;
    }
  }
  return out;
}

function decodeOoxmlEscapes(str) {
  if (!str || str.indexOf('_x') === -1) return str;
  let out = '';
  let pos = 0;
  const len = str.length;
  while (pos < len) {
    const idx = str.indexOf('_x', pos);
    if (idx === -1) {
      out += str.slice(pos);
      break;
    }
    if (
      idx + 6 < len
      && str.charCodeAt(idx + 6) === 95 /* _ */
      && isHexDigit(str.charCodeAt(idx + 2))
      && isHexDigit(str.charCodeAt(idx + 3))
      && isHexDigit(str.charCodeAt(idx + 4))
      && isHexDigit(str.charCodeAt(idx + 5))
    ) {
      out += str.slice(pos, idx);
      out += String.fromCharCode(parseInt(str.slice(idx + 2, idx + 6), 16));
      pos = idx + 7;
    } else {
      out += str.slice(pos, idx + 2);
      pos = idx + 2;
    }
  }
  return out;
}

function findTagEnd(xml, start) {
  const len = xml.length;
  let i = start;
  while (i < len) {
    const ch = xml.charCodeAt(i);
    if (ch === 62 /* > */) return i;
    if (ch === 34 /* " */ || ch === 39 /* ' */) {
      const close = xml.indexOf(ch === 34 ? '"' : "'", i + 1);
      if (close === -1) return -1;
      i = close + 1;
      continue;
    }
    i += 1;
  }
  return -1;
}

function localTagName(fullName) {
  const colon = fullName.indexOf(':');
  return colon === -1 ? fullName : fullName.slice(colon + 1);
}

function parseAttrs(str) {
  const attrs = Object.create(null);
  const len = str.length;
  let i = 0;
  while (i < len) {
    while (i < len && str.charCodeAt(i) <= 32) i += 1;
    if (i >= len) break;
    const nameStart = i;
    while (i < len) {
      const c = str.charCodeAt(i);
      if (c <= 32 || c === 61 /* = */ || c === 47 /* / */) break;
      i += 1;
    }
    if (i === nameStart) {
      i += 1;
      continue;
    }
    const rawName = str.slice(nameStart, i);
    while (i < len && str.charCodeAt(i) <= 32) i += 1;
    if (i >= len || str.charCodeAt(i) !== 61 /* = */) continue;
    i += 1;
    while (i < len && str.charCodeAt(i) <= 32) i += 1;
    if (i >= len) break;
    const quote = str.charCodeAt(i);
    let val = '';
    if (quote === 34 /* " */ || quote === 39 /* ' */) {
      const close = str.indexOf(quote === 34 ? '"' : "'", i + 1);
      if (close === -1) break;
      val = decodeXmlEntities(str.slice(i + 1, close));
      i = close + 1;
    } else {
      const valStart = i;
      while (i < len && str.charCodeAt(i) > 32) i += 1;
      val = decodeXmlEntities(str.slice(valStart, i));
    }
    if (rawName) {
      attrs[rawName] = val;
      const colon = rawName.indexOf(':');
      if (colon !== -1) {
        const local = rawName.slice(colon + 1);
        if (!(local in attrs)) attrs[local] = val;
      }
    }
  }
  return attrs;
}

/**
 * 基于 indexOf 的线性扫描 XML 分词器（零回溯正则，防 ReDoS）。
 */
function scanXml(xml, handlers) {
  const len = xml.length;
  let pos = 0;
  const onOpenTag = handlers.onOpenTag;
  const onCloseTag = handlers.onCloseTag;
  const onText = handlers.onText;

  while (pos < len) {
    const lt = xml.indexOf('<', pos);
    if (lt === -1) {
      if (onText && pos < len) onText(xml.slice(pos), false);
      break;
    }
    if (onText && lt > pos) {
      onText(xml.slice(pos, lt), false);
    }
    if (lt + 1 >= len) {
      throw makeError('XML 结构不完整', 400, 'INVALID_XLSX');
    }
    const next = xml.charCodeAt(lt + 1);
    if (next === 33 /* ! */) {
      if (xml.startsWith('<!--', lt)) {
        const end = xml.indexOf('-->', lt + 4);
        if (end === -1) throw makeError('XML 注释未闭合', 400, 'INVALID_XLSX');
        pos = end + 3;
        continue;
      }
      if (xml.startsWith('<![CDATA[', lt)) {
        const end = xml.indexOf(']]>', lt + 9);
        if (end === -1) throw makeError('XML CDATA 未闭合', 400, 'INVALID_XLSX');
        if (onText && end > lt + 9) onText(xml.slice(lt + 9, end), true);
        pos = end + 3;
        continue;
      }
      const end = xml.indexOf('>', lt + 2);
      if (end === -1) throw makeError('XML 声明未闭合', 400, 'INVALID_XLSX');
      pos = end + 1;
      continue;
    }
    if (next === 63 /* ? */) {
      const end = xml.indexOf('?>', lt + 2);
      if (end === -1) throw makeError('XML 处理指令未闭合', 400, 'INVALID_XLSX');
      pos = end + 2;
      continue;
    }
    if (next === 47 /* / */) {
      const end = xml.indexOf('>', lt + 2);
      if (end === -1) throw makeError('XML 闭合标签未闭合', 400, 'INVALID_XLSX');
      if (onCloseTag) {
        const raw = xml.slice(lt + 2, end).trim();
        onCloseTag(localTagName(raw));
      }
      pos = end + 1;
      continue;
    }

    const gt = findTagEnd(xml, lt + 1);
    if (gt === -1) throw makeError('XML 标签未闭合', 400, 'INVALID_XLSX');

    let nameEnd = lt + 1;
    while (nameEnd < gt) {
      const c = xml.charCodeAt(nameEnd);
      if (c <= 32 || c === 47 /* / */) break;
      nameEnd += 1;
    }
    const localName = localTagName(xml.slice(lt + 1, nameEnd));
    let attrEnd = gt;
    let selfClosing = false;
    let checkSlash = gt - 1;
    while (checkSlash > nameEnd && xml.charCodeAt(checkSlash) <= 32) checkSlash -= 1;
    if (checkSlash >= nameEnd && xml.charCodeAt(checkSlash) === 47 /* / */) {
      selfClosing = true;
      attrEnd = checkSlash;
    }
    const attrStr = attrEnd > nameEnd ? xml.slice(nameEnd, attrEnd) : '';
    if (onOpenTag) onOpenTag(localName, attrStr, selfClosing);
    if (selfClosing && onCloseTag) onCloseTag(localName);
    pos = gt + 1;
  }
}

function hasUriScheme(str) {
  const colon = str.indexOf(':');
  if (colon <= 0) return false;
  for (let i = 0; i < colon; i += 1) {
    const c = str.charCodeAt(i);
    const ok = (c >= 65 && c <= 90) || (c >= 97 && c <= 122)
      || (i > 0 && ((c >= 48 && c <= 57) || c === 43 || c === 45 || c === 46));
    if (!ok) return false;
  }
  return true;
}

function normalizeZipTarget(rawTarget) {
  if (typeof rawTarget !== 'string' || !rawTarget.trim()) {
    throw makeError('工作表关系路径无效', 400, 'INVALID_XLSX');
  }
  const replaced = rawTarget.trim().replaceAll('\\', '/');
  if (replaced.indexOf('\0') !== -1 || hasUriScheme(replaced)) {
    throw makeError('工作表关系路径非法', 400, 'INVALID_XLSX');
  }
  const combined = replaced.startsWith('/') ? replaced.slice(1) : `xl/${replaced}`;
  const parts = combined.split('/');
  const stack = [];
  for (const seg of parts) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (stack.length === 0) {
        throw makeError('工作表关系路径存在越界引用（..）', 400, 'INVALID_XLSX');
      }
      stack.pop();
    } else {
      stack.push(seg);
    }
  }
  if (stack.length === 0) {
    throw makeError('工作表关系路径无效', 400, 'INVALID_XLSX');
  }
  return stack.join('/');
}

function parseWorkbookAndRels(workbookXmlRaw, relsXmlRaw) {
  const workbookXml = toUtf8String(workbookXmlRaw);
  const relsXml = toUtf8String(relsXmlRaw);
  assertSafeXml(workbookXml);
  assertSafeXml(relsXml);

  let date1904 = false;
  const rawSheets = [];
  scanXml(workbookXml, {
    onOpenTag(name, attrStr) {
      if (name === 'workbookPr') {
        const attrs = parseAttrs(attrStr);
        const flag = (attrs.date1904 || '').trim().toLowerCase();
        if (flag === '1' || flag === 'true') date1904 = true;
      } else if (name === 'sheet') {
        const attrs = parseAttrs(attrStr);
        const rId = attrs['r:id'] || attrs.id || '';
        const sheetName = attrs.name || `Sheet${rawSheets.length + 1}`;
        rawSheets.push({ name: sheetName, rId });
      }
    },
  });

  if (rawSheets.length === 0) {
    throw makeError('工作簿不包含任何工作表', 400, 'INVALID_XLSX');
  }

  const relsMap = new Map();
  scanXml(relsXml, {
    onOpenTag(name, attrStr) {
      if (name === 'Relationship') {
        const attrs = parseAttrs(attrStr);
        if (attrs.Id) {
          relsMap.set(attrs.Id, {
            target: attrs.Target || '',
            type: attrs.Type || '',
            targetMode: attrs.TargetMode || '',
          });
        }
      }
    },
  });

  const sheets = rawSheets.map((sheet) => {
    const rel = relsMap.get(sheet.rId);
    if (!rel) {
      throw makeError(`找不到工作表「${sheet.name}」对应的关系条目（${sheet.rId || 'missing'}）`, 400, 'INVALID_XLSX');
    }
    if (rel.targetMode && rel.targetMode.toLowerCase() === 'external') {
      throw makeError('不支持引用外部工作表路径', 400, 'INVALID_XLSX');
    }
    return {
      name: sheet.name,
      targetPath: normalizeZipTarget(rel.target),
    };
  });

  return { date1904, sheets };
}

function parseSharedStrings(xmlRaw) {
  if (!xmlRaw) return [];
  const xml = toUtf8String(xmlRaw);
  assertSafeXml(xml);
  const strings = [];
  let inSi = false;
  let inRPh = false;
  let inT = false;
  let siBuf = '';
  let tBuf = '';

  scanXml(xml, {
    onOpenTag(name) {
      if (name === 'si') {
        inSi = true;
        inRPh = false;
        inT = false;
        siBuf = '';
      } else if (inSi && name === 'rPh') {
        inRPh = true;
      } else if (inSi && !inRPh && name === 't') {
        inT = true;
        tBuf = '';
      }
    },
    onText(text, isCdata) {
      if (inT) {
        tBuf += isCdata ? text : decodeXmlEntities(text);
      }
    },
    onCloseTag(name) {
      if (name === 't' && inT) {
        siBuf += decodeOoxmlEscapes(tBuf);
        tBuf = '';
        inT = false;
      } else if (name === 'rPh' && inRPh) {
        inRPh = false;
      } else if (name === 'si' && inSi) {
        strings.push(siBuf);
        siBuf = '';
        inSi = false;
        inRPh = false;
        inT = false;
      }
    },
  });

  return strings;
}

function isPureChar(str, targetCode) {
  if (!str) return false;
  for (let i = 0; i < str.length; i += 1) {
    if (str.charCodeAt(i) !== targetCode) return false;
  }
  return true;
}

/**
 * 判断自定义 Excel formatCode 是否为日期格式：
 * 1. 先剥离双引号字面量、反斜杠转义、填充/占位指令（_x / *x）及 [Color]/[$-...] 区域标记；
 *    对 [h]/[hh]/[s]/[ss] 保留 h/s 以识别时长，对 [m]/[mm] 视为累计分钟予以剥离；
 * 2. 剥离 General、AM/PM、A/P 保留词；
 * 3. 提取同字母连续 token：含 d 或 y；或含 m 且前后紧邻字符 token 非 h/s。
 */
export function isDateFormatCode(formatCode) {
  if (typeof formatCode !== 'string' || !formatCode) return false;

  // 第一步：线性清洗字面量、转义与方括号标记
  let cleaned = '';
  const len = formatCode.length;
  let i = 0;
  while (i < len) {
    const ch = formatCode.charCodeAt(i);
    if (ch === 34 /* " */) {
      const close = formatCode.indexOf('"', i + 1);
      if (close === -1) break;
      cleaned += ' ';
      i = close + 1;
      continue;
    }
    if (ch === 92 /* \ */ || ch === 95 /* _ */ || ch === 42 /* * */) {
      cleaned += ' ';
      i += 2;
      continue;
    }
    if (ch === 91 /* [ */) {
      const close = formatCode.indexOf(']', i + 1);
      if (close === -1) break;
      const inner = formatCode.slice(i + 1, close).trim().toLowerCase();
      if (isPureChar(inner, 104 /* h */)) {
        cleaned += inner;
      } else if (isPureChar(inner, 115 /* s */)) {
        cleaned += inner;
      } else {
        // [Color], [$-...], [>0], [m]/[mm] 等均不构成日历日期标记
        cleaned += ' ';
      }
      i = close + 1;
      continue;
    }
    cleaned += formatCode[i].toLowerCase();
    i += 1;
  }

  // 按分号分段检查（各段独立判断，避免跨段误邻接）
  const sections = cleaned.split(';');
  for (const section of sections) {
    // 跳过纯文本段（仅含 @）
    if (!section.trim()) continue;
    // 提取 ASCII 字母连续词，剔除 general / am/pm / a/p，再拆分为同字母连续 token
    const tokens = [];
    let j = 0;
    const sLen = section.length;
    while (j < sLen) {
      const c = section.charCodeAt(j);
      if (c < 97 || c > 122) {
        j += 1;
        continue;
      }
      const wordStart = j;
      while (j < sLen && section.charCodeAt(j) >= 97 && section.charCodeAt(j) <= 122) j += 1;
      const word = section.slice(wordStart, j);
      if (word === 'general') continue;
      // 处理 am/pm 与 a/p（中间可能夹着 /）
      if ((word === 'am' && section.startsWith('/pm', j)) || (word === 'a' && section.startsWith('/p', j))) {
        j += word === 'am' ? 3 : 2;
        continue;
      }
      // 拆分为同字母连续 run（兼容 yyyymmdd / hhmmss 与分隔形式 yyyy-mm-dd / h:mm）
      let k = 0;
      while (k < word.length) {
        const chCode = word.charCodeAt(k);
        const runStart = k;
        while (k < word.length && word.charCodeAt(k) === chCode) k += 1;
        tokens.push(word.slice(runStart, k));
      }
    }

    for (let t = 0; t < tokens.length; t += 1) {
      const tok = tokens[t];
      const first = tok.charCodeAt(0);
      if (first === 121 /* y */ || first === 100 /* d */) {
        return true;
      }
      if (first === 109 /* m */) {
        const prev = t > 0 ? tokens[t - 1].charCodeAt(0) : -1;
        const next = t + 1 < tokens.length ? tokens[t + 1].charCodeAt(0) : -1;
        const adjacentTime = prev === 104 /* h */ || prev === 115 /* s */
          || next === 104 /* h */ || next === 115 /* s */;
        if (!adjacentTime) return true;
      }
    }
  }
  return false;
}

function parseStyles(xmlRaw) {
  if (!xmlRaw) return [];
  const xml = toUtf8String(xmlRaw);
  assertSafeXml(xml);
  const customNumFmts = new Map();
  const cellXfFmtIds = [];
  let inCellXfs = false;

  scanXml(xml, {
    onOpenTag(name, attrStr) {
      if (name === 'numFmt') {
        const attrs = parseAttrs(attrStr);
        const id = Number(attrs.numFmtId);
        if (Number.isInteger(id) && typeof attrs.formatCode === 'string') {
          customNumFmts.set(id, attrs.formatCode);
        }
      } else if (name === 'cellXfs') {
        inCellXfs = true;
      } else if (inCellXfs && name === 'xf') {
        const attrs = parseAttrs(attrStr);
        const numFmtId = attrs.numFmtId !== undefined ? Number(attrs.numFmtId) : 0;
        cellXfFmtIds.push(Number.isInteger(numFmtId) ? numFmtId : 0);
      }
    },
    onCloseTag(name) {
      if (name === 'cellXfs') inCellXfs = false;
    },
  });

  return cellXfFmtIds.map((id) => {
    if (BUILTIN_DATE_FMT_IDS.has(id)) return true;
    const custom = customNumFmts.get(id);
    return custom ? isDateFormatCode(custom) : false;
  });
}

/**
 * Excel 日期序列号换算为 YYYY-MM-DD（全程 Date.UTC 整数天数运算，杜绝本地时区/DST 偏移）。
 * - 1900 基准：serial 1..59 为 1900-01-01..1900-02-28；
 *   serial === 60 兼容历史闰年 Bug 映射为 1900-02-28；
 *   serial > 60 减 1 天（61 -> 1900-03-01）。
 * - 1904 基准：serial 0 -> 1904-01-01。
 */
export function excelSerialToIsoDate(serial, date1904 = false, fallback = '') {
  if (!Number.isFinite(serial)) return fallback;
  const days = Math.floor(serial);
  if (date1904) {
    if (days < 0 || days > MAX_EXCEL_SERIAL_DAYS) return fallback;
    return new Date(Date.UTC(1904, 0, 1 + days)).toISOString().slice(0, 10);
  }
  if (days < 1 || days > MAX_EXCEL_SERIAL_DAYS) return fallback;
  const utcMs = days < 60
    ? Date.UTC(1899, 11, 31 + days)
    : Date.UTC(1899, 11, 30 + days);
  return new Date(utcMs).toISOString().slice(0, 10);
}

function parseCellRef(ref) {
  if (!ref) return null;
  let i = 0;
  const len = ref.length;
  let col = 0;
  let hasCol = false;
  while (i < len) {
    const c = ref.charCodeAt(i);
    if (c >= 65 && c <= 90) {
      col = col * 26 + (c - 64);
      hasCol = true;
      i += 1;
    } else if (c >= 97 && c <= 122) {
      col = col * 26 + (c - 96);
      hasCol = true;
      i += 1;
    } else {
      break;
    }
  }
  if (!hasCol || i >= len) return null;
  let row = 0;
  let hasRow = false;
  while (i < len) {
    const c = ref.charCodeAt(i);
    if (c < 48 || c > 57) return null;
    row = row * 10 + (c - 48);
    hasRow = true;
    i += 1;
  }
  if (!hasRow || row < 1 || col < 1) return null;
  return { row: row - 1, col: col - 1 };
}

function normalizeIsoDateCell(raw) {
  if (raw.length >= 10 && raw.charCodeAt(4) === 45 && raw.charCodeAt(7) === 45) {
    const candidate = raw.slice(0, 10);
    let ok = true;
    for (let i = 0; i < 10; i += 1) {
      if (i === 4 || i === 7) continue;
      if (!isDecDigit(candidate.charCodeAt(i))) { ok = false; break; }
    }
    if (ok) return candidate;
  }
  return raw;
}

function parseWorksheet(xmlRaw, { name, sharedStrings, cellXfIsDate, date1904, maxRowsPerSheet, maxColsPerRow }) {
  const xml = toUtf8String(xmlRaw);
  assertSafeXml(xml);

  const sparseRows = new Map();
  const merges = [];
  let maxRowUsed = -1;
  let maxColUsed = -1;
  let truncated = false;

  let currentRowIdx = -1;
  let lastColIdx = -1;
  let inC = false;
  let cellRow = -1;
  let cellCol = -1;
  let cellType = '';
  let cellStyle = -1;
  let cellV = '';
  let cellHasV = false;
  let inV = false;
  let inIs = false;
  let inRPh = false;
  let inT = false;
  let inlineBuf = '';
  let tBuf = '';

  scanXml(xml, {
    onOpenTag(tag, attrStr) {
      if (tag === 'row') {
        const attrs = attrStr ? parseAttrs(attrStr) : null;
        if (attrs && attrs.r) {
          const rNum = Number(attrs.r);
          currentRowIdx = Number.isInteger(rNum) && rNum >= 1 ? rNum - 1 : currentRowIdx + 1;
        } else {
          currentRowIdx += 1;
        }
        lastColIdx = -1;
      } else if (tag === 'c') {
        const attrs = attrStr ? parseAttrs(attrStr) : Object.create(null);
        if (attrs.r) {
          const parsed = parseCellRef(attrs.r);
          if (parsed) {
            cellRow = parsed.row;
            cellCol = parsed.col;
          } else {
            cellRow = currentRowIdx;
            cellCol = lastColIdx + 1;
          }
        } else {
          cellRow = currentRowIdx;
          cellCol = lastColIdx + 1;
        }
        lastColIdx = cellCol;
        cellType = attrs.t || '';
        cellStyle = attrs.s !== undefined ? Number(attrs.s) : -1;
        cellV = '';
        cellHasV = false;
        inlineBuf = '';
        tBuf = '';
        inC = true;
        inV = false;
        inIs = false;
        inRPh = false;
        inT = false;
      } else if (inC && tag === 'v') {
        inV = true;
        cellHasV = true;
      } else if (inC && tag === 'is') {
        inIs = true;
        inRPh = false;
        inT = false;
        inlineBuf = '';
      } else if (inIs && tag === 'rPh') {
        inRPh = true;
      } else if (inIs && !inRPh && tag === 't') {
        inT = true;
        tBuf = '';
      } else if (tag === 'mergeCell') {
        const attrs = attrStr ? parseAttrs(attrStr) : null;
        const ref = attrs?.ref;
        if (ref) {
          const colon = ref.indexOf(':');
          const startPart = colon === -1 ? ref : ref.slice(0, colon);
          const endPart = colon === -1 ? ref : ref.slice(colon + 1);
          const s = parseCellRef(startPart.trim());
          const e = parseCellRef(endPart.trim());
          if (s && e) {
            const sr = Math.min(s.row, e.row);
            const er = Math.max(s.row, e.row);
            const sc = Math.min(s.col, e.col);
            const ec = Math.max(s.col, e.col);
            if (sr < maxRowsPerSheet && sc < maxColsPerRow) {
              merges.push({
                s: { r: sr, c: sc },
                e: {
                  r: Math.min(er, maxRowsPerSheet - 1),
                  c: Math.min(ec, maxColsPerRow - 1),
                },
              });
            }
          }
        }
      }
    },
    onText(text, isCdata) {
      if (inV) {
        cellV += isCdata ? text : decodeXmlEntities(text);
      } else if (inT) {
        tBuf += isCdata ? text : decodeXmlEntities(text);
      }
    },
    onCloseTag(tag) {
      if (tag === 'v' && inV) {
        inV = false;
      } else if (tag === 't' && inT) {
        inlineBuf += decodeOoxmlEscapes(tBuf);
        tBuf = '';
        inT = false;
      } else if (tag === 'rPh' && inRPh) {
        inRPh = false;
      } else if (tag === 'is' && inIs) {
        inIs = false;
        inRPh = false;
        inT = false;
      } else if (tag === 'c' && inC) {
        let value = '';
        if (cellType === 's') {
          if (cellHasV) {
            const idx = Number(cellV.trim());
            value = Number.isInteger(idx) && idx >= 0 && idx < sharedStrings.length ? sharedStrings[idx] : '';
          }
        } else if (cellType === 'inlineStr') {
          value = inlineBuf;
        } else if (cellType === 'str') {
          value = cellHasV ? decodeOoxmlEscapes(cellV) : '';
        } else if (cellType === 'b') {
          if (cellHasV) {
            const lower = cellV.trim().toLowerCase();
            if (lower === '1' || lower === 'true') value = 'TRUE';
            else if (lower === '0' || lower === 'false') value = 'FALSE';
            else value = cellV.trim();
          }
        } else if (cellType === 'e') {
          value = cellHasV ? cellV.trim() : '';
        } else if (cellType === 'd') {
          value = cellHasV ? normalizeIsoDateCell(cellV.trim()) : '';
        } else if (cellHasV) {
          const raw = cellV.trim();
          if (raw !== '') {
            if (Number.isInteger(cellStyle) && cellStyle >= 0 && cellStyle < cellXfIsDate.length && cellXfIsDate[cellStyle]) {
              const num = Number(raw);
              value = Number.isFinite(num) ? excelSerialToIsoDate(num, date1904, raw) : raw;
            } else {
              value = raw;
            }
          }
        }

        if (value !== '' && cellRow >= 0 && cellCol >= 0) {
          if (cellRow >= maxRowsPerSheet || cellCol >= maxColsPerRow) {
            truncated = true;
          } else {
            let rowMap = sparseRows.get(cellRow);
            if (!rowMap) {
              rowMap = new Map();
              sparseRows.set(cellRow, rowMap);
            }
            rowMap.set(cellCol, value);
            if (cellRow > maxRowUsed) maxRowUsed = cellRow;
            if (cellCol > maxColUsed) maxColUsed = cellCol;
          }
        }

        inC = false;
        inV = false;
        inIs = false;
        inRPh = false;
        inT = false;
      }
    },
  });

  const rowCount = maxRowUsed >= 0 ? maxRowUsed + 1 : 0;
  const colCount = maxColUsed >= 0 ? maxColUsed + 1 : 0;
  const rows = [];
  for (let r = 0; r < rowCount; r += 1) {
    const rowArr = new Array(colCount).fill('');
    const rowMap = sparseRows.get(r);
    if (rowMap) {
      for (const [c, val] of rowMap) {
        rowArr[c] = val;
      }
    }
    rows.push(rowArr);
  }

  return {
    name,
    rowCount,
    colCount,
    rows,
    merges,
    truncated,
  };
}

if (parentPort) {
  parentPort.on('message', (msg) => {
    try {
      if (msg?.phase === 'discover') {
        const result = parseWorkbookAndRels(msg.workbookXml, msg.relsXml);
        parentPort.postMessage({ ok: true, phase: 'discover', ...result });
        return;
      }
      if (msg?.phase === 'extract') {
        const sharedStrings = parseSharedStrings(msg.sharedStringsXml);
        const cellXfIsDate = parseStyles(msg.stylesXml);
        const sheets = (msg.sheets || []).map((sheet) => parseWorksheet(sheet.xml, {
          name: sheet.name,
          sharedStrings,
          cellXfIsDate,
          date1904: Boolean(msg.date1904),
          maxRowsPerSheet: msg.maxRowsPerSheet,
          maxColsPerRow: msg.maxColsPerRow,
        }));
        parentPort.postMessage({ ok: true, phase: 'extract', sheets });
        return;
      }
      throw makeError('未知的工作线程解析阶段', 400, 'INVALID_XLSX');
    } catch (err) {
      parentPort.postMessage({
        ok: false,
        phase: msg?.phase || 'unknown',
        error: {
          message: err?.message || 'XML 解析失败',
          status: typeof err?.status === 'number' ? err.status : 400,
          code: typeof err?.code === 'string' ? err.code : 'INVALID_XLSX',
        },
      });
    }
  });
}
