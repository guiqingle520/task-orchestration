import { inflateRaw } from 'node:zlib';
import { Worker } from 'node:worker_threads';

export const XLSX_LIMITS = Object.freeze({
  maxRawBytes: 5 * 1024 * 1024,
  maxEntries: 200,
  maxEntryBytes: 16 * 1024 * 1024,
  maxTotalUncompressedBytes: 32 * 1024 * 1024,
  maxRowsPerSheet: 2000,
  maxColsPerRow: 64,
  workerTimeoutMs: 5000,
});

export class XlsxParseError extends Error {
  constructor(message, { status = 400, code = 'INVALID_XLSX' } = {}) {
    super(message);
    this.name = 'XlsxParseError';
    this.status = status;
    this.code = code;
  }
}

const WORKER_URL = new URL('./xlsx-worker.mjs', import.meta.url);
const UTF16_ENCRYPTED_PACKAGE = Buffer.from('EncryptedPackage', 'utf16le');
const UTF16_ENCRYPTION_INFO = Buffer.from('EncryptionInfo', 'utf16le');
const EOCD_SIG = 0x06054b50;
const ZIP64_LOCATOR_SIG = 0x07064b50;
const CD_SIG = 0x02014b50;
const LFH_SIG = 0x04034b50;
const MAX_ZIP_COMMENT = 65535;
const CFB_FREESECT = 0xffffffff;
const CFB_ENDOFCHAIN = 0xfffffffe;
const CFB_FATSECT = 0xfffffffd;
const CFB_DIFSECT = 0xfffffffc;

let activeParseCount = 0;

function toBuffer(input) {
  if (Buffer.isBuffer(input)) return input;
  if (input instanceof Uint8Array) return Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  if (input instanceof ArrayBuffer) return Buffer.from(input);
  throw new XlsxParseError('输入内容必须是二进制 Buffer', { status: 400, code: 'INVALID_XLSX' });
}

function isOle2Magic(buf) {
  return buf.length >= 4
    && buf[0] === 0xd0
    && buf[1] === 0xcf
    && buf[2] === 0x11
    && buf[3] === 0xe0;
}

function isZipLocalMagic(buf) {
  return buf.length >= 4
    && buf[0] === 0x50
    && buf[1] === 0x4b
    && buf[2] === 0x03
    && buf[3] === 0x04;
}

function isCfbSpecialSector(sector) {
  return sector === CFB_FREESECT || sector === CFB_ENDOFCHAIN || sector === CFB_FATSECT || sector === CFB_DIFSECT;
}

/**
 * 扫描 OLE2 / CFB 容器目录扇区，查找 UTF-16LE 编码的 EncryptedPackage / EncryptionInfo：
 * - 命中：受密码保护的加密 .xlsx
 * - 未命中：老版二进制 .xls
 */
export function isCfbEncryptedPackage(buf) {
  if (buf.length >= 512) {
    const sectorShift = buf.readUInt16LE(30);
    if (sectorShift === 9 || sectorShift === 12) {
      const sectorSize = 1 << sectorShift;
      const firstDirSector = buf.readUInt32LE(48);

      // 收集 FAT 扇区列表（头内 109 个 DIFAT 条目 + 可选 DIFAT 链）
      const fatSectors = [];
      for (let i = 0; i < 109; i += 1) {
        const sec = buf.readUInt32LE(76 + i * 4);
        if (!isCfbSpecialSector(sec)) fatSectors.push(sec);
      }
      let difatSector = buf.readUInt32LE(68);
      const numDifat = Math.min(buf.readUInt32LE(72), 64);
      const seenDifat = new Set();
      for (let d = 0; d < numDifat && !isCfbSpecialSector(difatSector) && !seenDifat.has(difatSector); d += 1) {
        seenDifat.add(difatSector);
        const off = (difatSector + 1) * sectorSize;
        if (off < 0 || off + sectorSize > buf.length) break;
        const entriesPerDifat = (sectorSize / 4) - 1;
        for (let k = 0; k < entriesPerDifat; k += 1) {
          const sec = buf.readUInt32LE(off + k * 4);
          if (!isCfbSpecialSector(sec)) fatSectors.push(sec);
        }
        difatSector = buf.readUInt32LE(off + sectorSize - 4);
      }

      const entriesPerFat = sectorSize / 4;
      const nextFatSector = (sec) => {
        const fatIdx = Math.floor(sec / entriesPerFat);
        if (fatIdx < 0 || fatIdx >= fatSectors.length) return CFB_ENDOFCHAIN;
        const fatSecOff = (fatSectors[fatIdx] + 1) * sectorSize;
        const entryOff = fatSecOff + (sec % entriesPerFat) * 4;
        if (entryOff < 0 || entryOff + 4 > buf.length) return CFB_ENDOFCHAIN;
        return buf.readUInt32LE(entryOff);
      };

      const visitedDir = new Set();
      let dirSec = firstDirSector;
      let sawValidEntry = false;
      for (let step = 0; step < 1024 && !isCfbSpecialSector(dirSec) && !visitedDir.has(dirSec); step += 1) {
        visitedDir.add(dirSec);
        const off = (dirSec + 1) * sectorSize;
        if (off < 0 || off + sectorSize > buf.length) break;
        for (let e = 0; e + 128 <= sectorSize; e += 128) {
          const entryOff = off + e;
          const objType = buf[entryOff + 66];
          const nameLen = buf.readUInt16LE(entryOff + 64);
          if ((objType === 1 || objType === 2 || objType === 5) && nameLen >= 2 && nameLen <= 64) {
            sawValidEntry = true;
            const name = buf
              .subarray(entryOff, entryOff + nameLen - 2)
              .toString('utf16le')
              .replace(/\0+$/, '')
              .toLowerCase();
            if (name === 'encryptedpackage' || name === 'encryptioninfo') {
              return true;
            }
          }
        }
        dirSec = nextFatSector(dirSec);
      }
      if (sawValidEntry) return false;
    }
  }

  // 兜底：兼容未完整填充 FAT/目录头的精简 CFB 容器片段
  return buf.includes(UTF16_ENCRYPTED_PACKAGE) || buf.includes(UTF16_ENCRYPTION_INFO);
}

function hasZip64ExtraField(buf, start, length) {
  let pos = start;
  const end = start + length;
  if (end > buf.length) return false;
  while (pos + 4 <= end) {
    const headerId = buf.readUInt16LE(pos);
    const dataSize = buf.readUInt16LE(pos + 2);
    if (headerId === 0x0001) return true;
    pos += 4 + dataSize;
  }
  return false;
}

function parseZipDirectory(buf, limits) {
  if (buf.length < 22) {
    throw new XlsxParseError('ZIP 文件结构不完整', { status: 400, code: 'INVALID_XLSX' });
  }

  const minOffset = Math.max(0, buf.length - 22 - MAX_ZIP_COMMENT);
  let eocdPos = -1;
  for (let pos = buf.length - 22; pos >= minOffset; pos -= 1) {
    if (buf.readUInt32LE(pos) === EOCD_SIG) {
      const commentLen = buf.readUInt16LE(pos + 20);
      if (pos + 22 + commentLen === buf.length) {
        eocdPos = pos;
        break;
      }
    }
  }
  if (eocdPos === -1) {
    throw new XlsxParseError('找不到有效的 ZIP 结尾目录记录（EOCD）', { status: 400, code: 'INVALID_XLSX' });
  }

  // 显式拒绝 ZIP64 EOCD 定位器（0x07064b50）
  if (eocdPos >= 20 && buf.readUInt32LE(eocdPos - 20) === ZIP64_LOCATOR_SIG) {
    throw new XlsxParseError('不支持 ZIP64 格式的工作簿', { status: 400, code: 'INVALID_XLSX' });
  }

  const diskNum = buf.readUInt16LE(eocdPos + 4);
  const cdDisk = buf.readUInt16LE(eocdPos + 6);
  const entriesOnDisk = buf.readUInt16LE(eocdPos + 8);
  const totalEntries = buf.readUInt16LE(eocdPos + 10);
  const cdSize = buf.readUInt32LE(eocdPos + 12);
  const cdOffset = buf.readUInt32LE(eocdPos + 16);

  if (
    diskNum === 0xffff
    || cdDisk === 0xffff
    || entriesOnDisk === 0xffff
    || totalEntries === 0xffff
    || cdSize === 0xffffffff
    || cdOffset === 0xffffffff
  ) {
    throw new XlsxParseError('不支持 ZIP64 格式的工作簿', { status: 400, code: 'INVALID_XLSX' });
  }
  if (diskNum !== 0 || cdDisk !== 0 || entriesOnDisk !== totalEntries) {
    throw new XlsxParseError('不支持分卷 ZIP 工作簿', { status: 400, code: 'INVALID_XLSX' });
  }
  if (totalEntries > limits.maxEntries) {
    throw new XlsxParseError(`工作簿包含过多条目（超过 ${limits.maxEntries} 项安全上限）`, {
      status: 413,
      code: 'XLSX_LIMIT_EXCEEDED',
    });
  }
  if (cdOffset + cdSize > eocdPos) {
    throw new XlsxParseError('ZIP 中央目录偏移或长度越界', { status: 400, code: 'INVALID_XLSX' });
  }

  const entries = new Map();
  let pos = cdOffset;
  const cdEnd = cdOffset + cdSize;

  for (let i = 0; i < totalEntries; i += 1) {
    if (pos + 46 > cdEnd || buf.readUInt32LE(pos) !== CD_SIG) {
      throw new XlsxParseError('ZIP 中央目录记录损坏', { status: 400, code: 'INVALID_XLSX' });
    }
    const flags = buf.readUInt16LE(pos + 8);
    const method = buf.readUInt16LE(pos + 10);
    const compressedSize = buf.readUInt32LE(pos + 20);
    const uncompressedSize = buf.readUInt32LE(pos + 24);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localHeaderOffset = buf.readUInt32LE(pos + 42);

    const recordEnd = pos + 46 + nameLen + extraLen + commentLen;
    if (recordEnd > cdEnd) {
      throw new XlsxParseError('ZIP 中央目录条目越界', { status: 400, code: 'INVALID_XLSX' });
    }

    if (
      compressedSize === 0xffffffff
      || uncompressedSize === 0xffffffff
      || localHeaderOffset === 0xffffffff
      || hasZip64ExtraField(buf, pos + 46 + nameLen, extraLen)
    ) {
      throw new XlsxParseError('不支持 ZIP64 格式的工作簿', { status: 400, code: 'INVALID_XLSX' });
    }
    if ((flags & 0x0001) !== 0) {
      throw new XlsxParseError('不支持 ZIP 加密条目，请先取消密码保护', { status: 400, code: 'INVALID_XLSX' });
    }
    if (method !== 0 && method !== 8) {
      throw new XlsxParseError(`不支持的 ZIP 压缩算法（method=${method}）`, { status: 400, code: 'INVALID_XLSX' });
    }

    const rawName = buf.subarray(pos + 46, pos + 46 + nameLen).toString('utf8');
    if (!rawName || rawName.indexOf('\0') !== -1) {
      throw new XlsxParseError('ZIP 条目路径无效', { status: 400, code: 'INVALID_XLSX' });
    }
    const key = rawName.replaceAll('\\', '/').replace(/^\/+/, '').toLowerCase();
    if (entries.has(key)) {
      throw new XlsxParseError(`ZIP 包含重复条目（${rawName}），已拒绝解析`, { status: 400, code: 'INVALID_XLSX' });
    }

    entries.set(key, {
      name: rawName,
      key,
      flags,
      method,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
    });
    pos = recordEnd;
  }

  return { cdOffset, entries };
}

function inflateRawAsync(compressed, maxOutputLength) {
  return new Promise((resolvePromise, rejectPromise) => {
    inflateRaw(compressed, { maxOutputLength }, (err, result) => {
      if (err) {
        if (err.code === 'ERR_BUFFER_TOO_LARGE') {
          rejectPromise(new XlsxParseError('工作簿解压体积超出安全上限', {
            status: 413,
            code: 'XLSX_LIMIT_EXCEEDED',
          }));
        } else {
          rejectPromise(new XlsxParseError('工作簿压缩数据损坏或无法解压', {
            status: 400,
            code: 'INVALID_XLSX',
          }));
        }
        return;
      }
      if (result.length > maxOutputLength) {
        rejectPromise(new XlsxParseError('工作簿解压体积超出安全上限', {
          status: 413,
          code: 'XLSX_LIMIT_EXCEEDED',
        }));
        return;
      }
      resolvePromise(result);
    });
  });
}

function createLazyZipReader(buf, { cdOffset, entries }, limits) {
  let totalUncompressedBytes = 0;
  const cache = new Map();

  async function readEntry(path, { required = false } = {}) {
    const key = String(path || '').replaceAll('\\', '/').replace(/^\/+/, '').toLowerCase();
    const entry = entries.get(key);
    if (!entry) {
      if (required) {
        throw new XlsxParseError(`工作簿缺少必要部件：${path}`, { status: 400, code: 'INVALID_XLSX' });
      }
      return null;
    }
    if (cache.has(key)) return cache.get(key);

    const lfh = entry.localHeaderOffset;
    if (lfh + 30 > cdOffset || buf.readUInt32LE(lfh) !== LFH_SIG) {
      throw new XlsxParseError(`ZIP 本地文件头损坏：${entry.name}`, { status: 400, code: 'INVALID_XLSX' });
    }
    const localFlags = buf.readUInt16LE(lfh + 6);
    const localMethod = buf.readUInt16LE(lfh + 8);
    const localCompSize = buf.readUInt32LE(lfh + 18);
    const localUncompSize = buf.readUInt32LE(lfh + 22);
    const localNameLen = buf.readUInt16LE(lfh + 26);
    const localExtraLen = buf.readUInt16LE(lfh + 28);

    if ((localFlags & 0x0001) !== 0) {
      throw new XlsxParseError('不支持 ZIP 加密条目，请先取消密码保护', { status: 400, code: 'INVALID_XLSX' });
    }
    if (localMethod !== entry.method) {
      throw new XlsxParseError(`ZIP 本地文件头与中央目录压缩方式不一致：${entry.name}`, { status: 400, code: 'INVALID_XLSX' });
    }
    if (
      localCompSize === 0xffffffff
      || localUncompSize === 0xffffffff
      || hasZip64ExtraField(buf, lfh + 30 + localNameLen, localExtraLen)
    ) {
      throw new XlsxParseError('不支持 ZIP64 格式的工作簿', { status: 400, code: 'INVALID_XLSX' });
    }

    // 严格按 Local File Header 自身的 nameLen + extraLen 计算数据起始偏移，兼容 bit 3 streaming data descriptor
    const dataStart = lfh + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + entry.compressedSize;
    if (dataStart > cdOffset || dataEnd > cdOffset || dataEnd < dataStart) {
      throw new XlsxParseError(`ZIP 条目数据偏移越界：${entry.name}`, { status: 400, code: 'INVALID_XLSX' });
    }

    const remainingTotalBudget = limits.maxTotalUncompressedBytes - totalUncompressedBytes;
    if (remainingTotalBudget <= 0) {
      throw new XlsxParseError('工作簿累计解压体积超出安全上限', {
        status: 413,
        code: 'XLSX_LIMIT_EXCEEDED',
      });
    }
    const maxOutputLength = Math.min(limits.maxEntryBytes, remainingTotalBudget);
    const compressed = buf.subarray(dataStart, dataEnd);

    let output;
    if (entry.method === 0) {
      if (compressed.length > maxOutputLength) {
        throw new XlsxParseError('工作簿解压体积超出安全上限', {
          status: 413,
          code: 'XLSX_LIMIT_EXCEEDED',
        });
      }
      output = compressed;
    } else {
      output = await inflateRawAsync(compressed, maxOutputLength);
    }

    totalUncompressedBytes += output.length;
    if (totalUncompressedBytes > limits.maxTotalUncompressedBytes) {
      throw new XlsxParseError('工作簿累计解压体积超出安全上限', {
        status: 413,
        code: 'XLSX_LIMIT_EXCEEDED',
      });
    }
    cache.set(key, output);
    return output;
  }

  return {
    readEntry,
    hasEntry(path) {
      const key = String(path || '').replaceAll('\\', '/').replace(/^\/+/, '').toLowerCase();
      return entries.has(key);
    },
    getTotalUncompressedBytes() {
      return totalUncompressedBytes;
    },
  };
}

function createWorkerClient(timeoutMs) {
  const worker = new Worker(WORKER_URL, {
    resourceLimits: {
      maxOldGenerationSizeMb: 128,
      maxYoungGenerationSizeMb: 32,
      codeRangeSizeMb: 16,
    },
  });

  let pending = null;
  let closedError = null;
  let settled = false;

  const failPending = (err) => {
    if (closedError) return;
    closedError = err;
    if (pending) {
      const { reject } = pending;
      pending = null;
      reject(err);
    }
  };

  const timer = setTimeout(() => {
    failPending(new XlsxParseError(`工作簿解析超时（超过 ${timeoutMs}ms）`, {
      status: 408,
      code: 'XLSX_PARSE_TIMEOUT',
    }));
    void worker.terminate().catch(() => {});
  }, timeoutMs);
  timer.unref?.();

  worker.on('message', (msg) => {
    if (!pending) return;
    const { resolve, reject } = pending;
    pending = null;
    if (msg && msg.ok) {
      resolve(msg);
      return;
    }
    const errInfo = msg?.error || {};
    reject(new XlsxParseError(errInfo.message || '工作簿 XML 解析失败', {
      status: typeof errInfo.status === 'number' ? errInfo.status : 400,
      code: typeof errInfo.code === 'string' ? errInfo.code : 'INVALID_XLSX',
    }));
  });

  worker.on('error', (err) => {
    const isOom = err?.code === 'ERR_WORKER_OUT_OF_MEMORY';
    failPending(new XlsxParseError(
      isOom ? '工作簿解析内存超出安全限制' : (err?.message || '工作簿解析工作线程异常'),
      { status: isOom ? 413 : 400, code: isOom ? 'XLSX_LIMIT_EXCEEDED' : 'INVALID_XLSX' },
    ));
  });

  worker.on('exit', (code) => {
    if (settled) return;
    failPending(new XlsxParseError(`工作簿解析工作线程提前退出（code=${code}）`, {
      status: 400,
      code: 'INVALID_XLSX',
    }));
  });

  return {
    call(payload) {
      if (closedError) return Promise.reject(closedError);
      return new Promise((resolve, reject) => {
        pending = { resolve, reject };
        worker.postMessage(payload);
      });
    },
    async close() {
      settled = true;
      clearTimeout(timer);
      try {
        await worker.terminate();
      } catch {
        // 忽略终止时的竞态错误
      }
    },
  };
}

export async function parseXlsxBuffer(input, options = {}) {
  if (activeParseCount >= 1) {
    throw new XlsxParseError('当前已有正在解析的工作簿，请稍后重试', {
      status: 429,
      code: 'XLSX_PARSER_BUSY',
    });
  }

  const limits = {
    ...XLSX_LIMITS,
    ...(typeof options.workerTimeoutMs === 'number' && options.workerTimeoutMs > 0
      ? { workerTimeoutMs: Math.min(options.workerTimeoutMs, XLSX_LIMITS.workerTimeoutMs) }
      : {}),
  };

  activeParseCount += 1;
  let workerClient = null;
  try {
    const buf = toBuffer(input);
    if (buf.length > limits.maxRawBytes) {
      throw new XlsxParseError(`工作簿体积超过上限（最大 ${Math.round(limits.maxRawBytes / (1024 * 1024))} MB）`, {
        status: 413,
        code: 'XLSX_LIMIT_EXCEEDED',
      });
    }
    if (isOle2Magic(buf)) {
      if (isCfbEncryptedPackage(buf)) {
        throw new XlsxParseError('检测到受密码保护的加密 .xlsx 文件，请先在 Excel/WPS 中取消工作簿密码后再导入', {
          status: 400,
          code: 'ENCRYPTED_XLSX_UNSUPPORTED',
        });
      }
      throw new XlsxParseError('暂不支持老版二进制 .xls 文件，请另存为 .xlsx / .csv 或直接复制粘贴表格内容', {
        status: 400,
        code: 'LEGACY_XLS_UNSUPPORTED',
      });
    }
    if (!isZipLocalMagic(buf)) {
      throw new XlsxParseError('文件不是有效的 .xlsx 工作簿格式', {
        status: 400,
        code: 'INVALID_XLSX',
      });
    }

    const zipDir = parseZipDirectory(buf, limits);
    const reader = createLazyZipReader(buf, zipDir, limits);

    // 阶段 1：仅按需顺序解压 workbook.xml 与 workbook.xml.rels，并交由独立 Worker 解析工作表映射
    const workbookXml = await reader.readEntry('xl/workbook.xml', { required: true });
    const relsXml = await reader.readEntry('xl/_rels/workbook.xml.rels', { required: true });

    workerClient = createWorkerClient(limits.workerTimeoutMs);
    const discovered = await workerClient.call({
      phase: 'discover',
      workbookXml,
      relsXml,
    });

    // 校验所有工作表目标条目存在，再按需解压 sharedStrings / styles 与实际工作表 XML
    for (const meta of discovered.sheets) {
      if (!reader.hasEntry(meta.targetPath)) {
        throw new XlsxParseError(`工作簿缺少目标工作表：${meta.targetPath}`, {
          status: 400,
          code: 'INVALID_XLSX',
        });
      }
    }

    const sharedStringsXml = await reader.readEntry('xl/sharedStrings.xml', { required: false });
    const stylesXml = await reader.readEntry('xl/styles.xml', { required: false });
    const sheetPayloads = [];
    for (const meta of discovered.sheets) {
      const xml = await reader.readEntry(meta.targetPath, { required: true });
      sheetPayloads.push({ name: meta.name, xml });
    }

    // 阶段 2：交由 Worker 隔离解析全部 XML 并构建二维表格与合并单元格
    const extracted = await workerClient.call({
      phase: 'extract',
      date1904: discovered.date1904,
      maxRowsPerSheet: limits.maxRowsPerSheet,
      maxColsPerRow: limits.maxColsPerRow,
      sharedStringsXml,
      stylesXml,
      sheets: sheetPayloads,
    });

    return {
      sheetCount: extracted.sheets.length,
      sheets: extracted.sheets,
    };
  } finally {
    if (workerClient) await workerClient.close();
    activeParseCount -= 1;
  }
}
