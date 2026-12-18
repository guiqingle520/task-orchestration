import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { deflateRawSync } from 'node:zlib';
import { parseXlsxBuffer, XLSX_LIMITS, XlsxParseError } from '../server/xlsx-parser.mjs';

// --- 最小 CRC32 与动态 ZIP / OOXML / CFB 夹具构造器（零外部依赖、不提交二进制夹具） ---

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function buildZip(entries, options = {}) {
  const localParts = [];
  const cdParts = [];
  let offset = 0;

  for (const item of entries) {
    const nameBuf = Buffer.from(item.name, 'utf8');
    const rawBuf = Buffer.isBuffer(item.content) ? item.content : Buffer.from(String(item.content), 'utf8');
    const method = item.method !== undefined ? item.method : 8;
    const flags = item.flags !== undefined ? item.flags : 0;
    const compressed = item.rawCompressed !== undefined
      ? item.rawCompressed
      : (method === 8 ? deflateRawSync(rawBuf) : rawBuf);
    const crc = crc32(rawBuf);
    const localExtra = item.localExtra || Buffer.alloc(0);
    const cdExtra = item.cdExtra || Buffer.alloc(0);
    const streaming = (flags & 0x0008) !== 0;

    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(flags, 6);
    lfh.writeUInt16LE(method, 8);
    lfh.writeUInt16LE(0, 10);
    lfh.writeUInt16LE(0, 12);
    lfh.writeUInt32LE(streaming ? 0 : crc, 14);
    lfh.writeUInt32LE(streaming ? 0 : compressed.length, 18);
    lfh.writeUInt32LE(streaming ? 0 : (item.fakeUncompressedSize ?? rawBuf.length), 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(localExtra.length, 28);

    const dataDesc = streaming ? Buffer.alloc(16) : Buffer.alloc(0);
    if (streaming) {
      dataDesc.writeUInt32LE(0x08074b50, 0);
      dataDesc.writeUInt32LE(crc, 4);
      dataDesc.writeUInt32LE(compressed.length, 8);
      dataDesc.writeUInt32LE(item.fakeUncompressedSize ?? rawBuf.length, 12);
    }

    localParts.push(lfh, nameBuf, localExtra, compressed, dataDesc);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(flags, 8);
    cd.writeUInt16LE(method, 10);
    cd.writeUInt16LE(0, 12);
    cd.writeUInt16LE(0, 14);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(item.forceZip64CdSize ? 0xffffffff : compressed.length, 20);
    cd.writeUInt32LE(item.fakeUncompressedSize ?? rawBuf.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt16LE(cdExtra.length, 30);
    cd.writeUInt16LE(0, 32);
    cd.writeUInt16LE(0, 34);
    cd.writeUInt16LE(0, 36);
    cd.writeUInt32LE(0, 38);
    cd.writeUInt32LE(offset, 42);
    cdParts.push(cd, nameBuf, cdExtra);

    offset += lfh.length + nameBuf.length + localExtra.length + compressed.length + dataDesc.length;
  }

  const cdBuf = Buffer.concat(cdParts);
  const zip64Locator = options.zip64Locator ? Buffer.alloc(20) : Buffer.alloc(0);
  if (options.zip64Locator) {
    zip64Locator.writeUInt32LE(0x07064b50, 0);
  }
  const commentBuf = Buffer.from(options.zipComment || '', 'utf8');
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(options.forceZip64Eocd ? 0xffff : entries.length, 8);
  eocd.writeUInt16LE(options.forceZip64Eocd ? 0xffff : entries.length, 10);
  eocd.writeUInt32LE(options.forceZip64Eocd ? 0xffffffff : cdBuf.length, 12);
  eocd.writeUInt32LE(options.forceZip64Eocd ? 0xffffffff : offset, 16);
  eocd.writeUInt16LE(commentBuf.length, 20);

  return Buffer.concat([...localParts, cdBuf, zip64Locator, eocd, commentBuf]);
}

function buildMinimalXlsx({
  sheets = [{ name: 'Sheet1', target: 'worksheets/sheet1.xml', zipPath: 'xl/worksheets/sheet1.xml', xml: '<worksheet><sheetData/></worksheet>' }],
  date1904 = null,
  sharedStringsXml = null,
  stylesXml = null,
  extraEntries = [],
  zipOptions = {},
  workbookXmlOverride = null,
  relsXmlOverride = null,
} = {}) {
  const wbPr = date1904 !== null ? `<workbookPr date1904="${date1904}"/>` : '';
  const sheetsTag = sheets
    .map((s, idx) => `<sheet name="${s.name}" sheetId="${idx + 1}" r:id="rId${idx + 1}"/>`)
    .join('');
  const workbookXml = workbookXmlOverride || `<?xml version="1.0" encoding="UTF-8"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  ${wbPr}
  <sheets>${sheetsTag}</sheets>
</workbook>`;

  const relsItems = sheets
    .map((s, idx) => `<Relationship Id="rId${idx + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="${s.target}"/>`)
    .join('');
  const relsXml = relsXmlOverride || `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${relsItems}
</Relationships>`;

  const entries = [
    { name: 'xl/workbook.xml', content: workbookXml },
    { name: 'xl/_rels/workbook.xml.rels', content: relsXml },
  ];
  if (sharedStringsXml !== null) {
    entries.push({ name: 'xl/sharedStrings.xml', content: sharedStringsXml });
  }
  if (stylesXml !== null) {
    entries.push({ name: 'xl/styles.xml', content: stylesXml });
  }
  for (const s of sheets) {
    if (s.skipZipEntry) continue;
    entries.push({
      name: s.zipPath || `xl/${s.target.replace(/^\/+/, '')}`,
      content: s.xml,
      method: s.method,
      flags: s.flags,
      localExtra: s.localExtra,
      cdExtra: s.cdExtra,
      fakeUncompressedSize: s.fakeUncompressedSize,
      rawCompressed: s.rawCompressed,
    });
  }
  for (const extra of extraEntries) entries.push(extra);
  return buildZip(entries, zipOptions);
}

function buildCfbContainer(entryNames) {
  // 512B header + sector 0 (directory) + sector 1 (FAT)
  const buf = Buffer.alloc(512 * 3, 0);
  // OLE2 signature
  Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(buf, 0);
  buf.writeUInt16LE(3, 26); // major version 3
  buf.writeUInt16LE(0xfffe, 28); // little endian
  buf.writeUInt16LE(9, 30); // sectorShift = 9 (512B)
  buf.writeUInt16LE(6, 32); // miniSectorShift
  buf.writeUInt32LE(1, 44); // 1 FAT sector
  buf.writeUInt32LE(0, 48); // first directory sector = 0
  buf.writeUInt32LE(0xfffffffe, 60); // no miniFAT
  buf.writeUInt32LE(0xfffffffe, 68); // no DIFAT chain
  // DIFAT[0] = sector 1 (FAT), rest = FREESECT
  buf.writeUInt32LE(1, 76);
  for (let i = 1; i < 109; i += 1) {
    buf.writeUInt32LE(0xffffffff, 76 + i * 4);
  }
  // Sector 0 (offset 512): directory entries (max 4 per 512B sector)
  entryNames.forEach((name, idx) => {
    const off = 512 + idx * 128;
    const encoded = Buffer.from(`${name}\0`, 'utf16le');
    encoded.copy(buf, off);
    buf.writeUInt16LE(encoded.length, off + 64);
    buf[off + 66] = idx === 0 ? 5 : 2; // Root Storage / Stream
  });
  // Sector 1 (offset 1024): FAT
  buf.writeUInt32LE(0xfffffffe, 1024); // sector 0 = ENDOFCHAIN
  buf.writeUInt32LE(0xfffffffd, 1028); // sector 1 = FATSECT
  for (let i = 2; i < 128; i += 1) {
    buf.writeUInt32LE(0xffffffff, 1024 + i * 4);
  }
  return buf;
}

async function freePort() {
  const socket = createServer();
  await new Promise((done) => socket.listen(0, '127.0.0.1', done));
  const port = socket.address().port;
  await new Promise((done) => socket.close(done));
  return port;
}

async function startCockpitServer(t) {
  const root = await mkdtemp(join(tmpdir(), 'm32-t153-'));
  for (const entry of ['server', 'scripts', 'web', 'package.json']) {
    await cp(resolve(entry), join(root, entry), { recursive: true });
  }
  await mkdir(join(root, 'plan'), { recursive: true });
  await writeFile(join(root, 'plan', 'plan.md'), await readFile(resolve('plan/plan.md'), 'utf8'));
  const port = await freePort();
  const managedHome = join(root, '.managed-home');
  const child = spawn(process.execPath, ['server/server.mjs'], {
    cwd: root,
    env: {
      ...process.env,
      PORT: String(port),
      TASK_COCKPIT_HOME: managedHome,
      TASK_COCKPIT_PROJECT_ROOT: root,
    },
  });
  let stderr = '';
  child.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8'); });
  t.after(async () => {
    child.kill();
    if (child.exitCode === null && child.signalCode === null) await new Promise((done) => child.once('exit', done));
    await rm(root, { recursive: true, force: true });
  });

  const base = `http://127.0.0.1:${port}`;
  let ready = null;
  for (let i = 0; i < 60; i += 1) {
    try {
      ready = await fetch(`${base}/api/meta`);
      if (ready.ok) break;
    } catch { /* wait */ }
    await delay(100);
  }
  assert.ok(ready?.ok, `测试服务启动失败: ${stderr}`);
  return { root, port, base };
}

function rawHttpPost(port, path, headers, bodyOrChunks) {
  return new Promise((resolvePromise, rejectPromise) => {
    const req = httpRequest({ hostname: '127.0.0.1', port, path, method: 'POST', headers }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { text += chunk; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(text); } catch { /* ignore */ }
        resolvePromise({ status: res.statusCode, text, json });
      });
    });
    req.on('error', (err) => {
      // 当服务端因 413 主动关闭连接时，响应可能已到达或正在写入
      rejectPromise(err);
    });
    if (Array.isArray(bodyOrChunks)) {
      let i = 0;
      const writeNext = () => {
        if (req.destroyed) return;
        if (i >= bodyOrChunks.length) {
          req.end();
          return;
        }
        const ok = req.write(bodyOrChunks[i]);
        i += 1;
        if (ok) setImmediate(writeNext);
        else req.once('drain', writeNext);
      };
      writeNext();
    } else if (bodyOrChunks !== undefined) {
      req.end(bodyOrChunks);
    } else {
      req.end();
    }
  });
}

// ============================================================================
// 1. 常量与真实多工作表解析（共享字符串、富文本、实体、合并单元格、稀疏坐标与截断）
// ============================================================================

test('T-153: XLSX_LIMITS is frozen with exact bounds and parses multi-sheet workbook with rich text, merges, types and truncation', async () => {
  assert.ok(Object.isFrozen(XLSX_LIMITS));
  assert.deepEqual(XLSX_LIMITS, {
    maxRawBytes: 5 * 1024 * 1024,
    maxEntries: 200,
    maxEntryBytes: 16 * 1024 * 1024,
    maxTotalUncompressedBytes: 32 * 1024 * 1024,
    maxRowsPerSheet: 2000,
    maxColsPerRow: 64,
    workerTimeoutMs: 5000,
  });

  const sharedStringsXml = `<?xml version="1.0" encoding="UTF-8"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="3" uniqueCount="3">
  <si><t>阶段 &amp; 任务 &lt;Q4&gt; &quot;发布&quot; &apos;V1&apos;</t></si>
  <si>
    <r><t>第一行&#10;</t></r>
    <r><rPr><b/></rPr><t xml:space="preserve">第二行&#xA;换行_x000D_尾</t></r>
    <rPh sb="0" eb="1"><t>IGNORED_PHONETIC</t></rPh>
  </si>
  <si><t>研发组</t></si>
</sst>`;

  const sheet1Xml = `<?xml version="1.0" encoding="UTF-8"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1">
      <c r="A1" t="s"><v>0</v></c>
      <c r="C1" t="inlineStr"><is><r><t>内联</t></r><r><t>富文本</t></r></is></c>
    </row>
    <row r="3">
      <c r="B3" t="s"><v>1</v></c>
      <c r="D3" t="str"><f>"A"&amp;"B"</f><v>公式文本_x000D_OK</v></c>
      <c r="E3" t="b"><v>1</v></c>
      <c r="F3" t="b"><v>0</v></c>
      <c r="G3" t="e"><v>#DIV/0!</v></c>
      <c r="H3"><f>SUM(1,2)</f><v>42</v></c>
    </row>
  </sheetData>
  <mergeCells count="2">
    <mergeCell ref="A1:B1"/>
    <mergeCell ref="A2:A4"/>
  </mergeCells>
</worksheet>`;

  const sheet2Xml = `<?xml version="1.0" encoding="UTF-8"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1">
      <c r="A1" t="s"><v>2</v></c>
      <c r="BL1"><v>64th-col</v></c>
      <c r="BM1"><v>65th-col-truncated</v></c>
    </row>
    <row r="2000">
      <c r="A2000"><v>row-2000</v></c>
    </row>
    <row r="2001">
      <c r="A2001"><v>row-2001-truncated</v></c>
    </row>
  </sheetData>
</worksheet>`;

  const xlsx = buildMinimalXlsx({
    sharedStringsXml,
    sheets: [
      { name: '主排期', target: 'worksheets/sheet1.xml', zipPath: 'xl/worksheets/sheet1.xml', xml: sheet1Xml },
      { name: '大表截断', target: 'worksheets/sheet2.xml', zipPath: 'xl/worksheets/sheet2.xml', xml: sheet2Xml },
    ],
  });

  const parsed = await parseXlsxBuffer(xlsx);
  assert.equal(parsed.sheetCount, 2);

  const s1 = parsed.sheets[0];
  assert.equal(s1.name, '主排期');
  assert.equal(s1.truncated, false);
  assert.equal(s1.rowCount, 3);
  assert.equal(s1.colCount, 8);
  assert.equal(s1.rows[0][0], '阶段 & 任务 <Q4> "发布" \'V1\'');
  assert.equal(s1.rows[0][1], '');
  assert.equal(s1.rows[0][2], '内联富文本');
  assert.deepEqual(s1.rows[1], ['', '', '', '', '', '', '', '']); // 稀疏第 2 行补空
  assert.equal(s1.rows[2][0], '');
  assert.equal(s1.rows[2][1], '第一行\n第二行\n换行\r尾');
  assert.equal(s1.rows[2][3], '公式文本\rOK');
  assert.equal(s1.rows[2][4], 'TRUE');
  assert.equal(s1.rows[2][5], 'FALSE');
  assert.equal(s1.rows[2][6], '#DIV/0!');
  assert.equal(s1.rows[2][7], '42');
  assert.deepEqual(s1.merges, [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 1 } },
    { s: { r: 1, c: 0 }, e: { r: 3, c: 0 } },
  ]);

  const s2 = parsed.sheets[1];
  assert.equal(s2.name, '大表截断');
  assert.equal(s2.truncated, true);
  assert.equal(s2.rowCount, 2000);
  assert.equal(s2.colCount, 64);
  assert.equal(s2.rows[0][0], '研发组');
  assert.equal(s2.rows[0][63], '64th-col');
  assert.equal(s2.rows[1999][0], 'row-2000');
});

// ============================================================================
// 2. 日期识别（内置 14/27-36/50-58、自定义日期、h:mm/[h]:mm 排除、1900/1904 UTC）
// ============================================================================

test('T-153: dates handle zh-CN builtin IDs, custom formats, h:mm/[h]:mm exclusion, 1900 leap bug and date1904', async () => {
  const stylesXml = `<?xml version="1.0" encoding="UTF-8"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="9">
    <numFmt numFmtId="164" formatCode="[$-804]yyyy&quot;年&quot;m&quot;月&quot;d&quot;日&quot;;@"/>
    <numFmt numFmtId="165" formatCode="[Red]yyyy/mm/dd"/>
    <numFmt numFmtId="166" formatCode="h:mm"/>
    <numFmt numFmtId="167" formatCode="[h]:mm"/>
    <numFmt numFmtId="168" formatCode="[h]:mm:ss"/>
    <numFmt numFmtId="169" formatCode="mm:ss.0"/>
    <numFmt numFmtId="170" formatCode="0.00&quot;m&quot;"/>
    <numFmt numFmtId="171" formatCode="h:mm AM/PM"/>
    <numFmt numFmtId="172" formatCode="mmmm"/>
  </numFmts>
  <cellStyleXfs count="1">
    <xf numFmtId="14"/>
  </cellStyleXfs>
  <cellXfs count="15">
    <xf numFmtId="0"/>
    <xf numFmtId="14"/>
    <xf numFmtId="31"/>
    <xf numFmtId="27"/>
    <xf numFmtId="58"/>
    <xf numFmtId="164"/>
    <xf numFmtId="165"/>
    <xf numFmtId="166"/>
    <xf numFmtId="167"/>
    <xf numFmtId="168"/>
    <xf numFmtId="169"/>
    <xf numFmtId="170"/>
    <xf numFmtId="171"/>
    <xf numFmtId="172"/>
    <xf numFmtId="45"/>
  </cellXfs>
</styleSheet>`;

  // 46379 = 2026-12-23 (1900 系统); 31557 = 1986-05-25 (中国历史夏令时期间)
  const sheetXml1900 = `<?xml version="1.0" encoding="UTF-8"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1">
      <c r="A1" s="1"><v>46379</v></c>
      <c r="B1" s="2"><v>46379</v></c>
      <c r="C1" s="3"><v>31557</v></c>
      <c r="D1" s="4"><v>46379</v></c>
      <c r="E1" s="5"><v>46379</v></c>
      <c r="F1" s="6"><v>46379</v></c>
      <c r="G1" s="13"><v>46379</v></c>
      <c r="H1" s="14"><v>46379</v></c>
    </row>
    <row r="2">
      <c r="A2" s="7"><v>0.375</v></c>
      <c r="B2" s="8"><v>1.5</v></c>
      <c r="C2" s="9"><v>2.25</v></c>
      <c r="D2" s="10"><v>0.01</v></c>
      <c r="E2" s="11"><v>12.5</v></c>
      <c r="F2" s="12"><v>0.75</v></c>
      <c r="G2" s="0"><v>46379</v></c>
    </row>
    <row r="3">
      <c r="A3" s="1"><v>1</v></c>
      <c r="B3" s="1"><v>59</v></c>
      <c r="C3" s="1"><v>60</v></c>
      <c r="D3" s="1"><v>61</v></c>
    </row>
  </sheetData>
</worksheet>`;

  const parsed1900 = await parseXlsxBuffer(buildMinimalXlsx({
    stylesXml,
    sheets: [{ name: 'Dates', target: 'worksheets/sheet1.xml', zipPath: 'xl/worksheets/sheet1.xml', xml: sheetXml1900 }],
  }));
  const r = parsed1900.sheets[0].rows;
  // 所有日期格式统一输出 YYYY-MM-DD
  assert.equal(r[0][0], '2026-12-23'); // numFmtId=14
  assert.equal(r[0][1], '2026-12-23'); // zh-CN numFmtId=31
  assert.equal(r[0][2], '1986-05-25'); // zh-CN numFmtId=27 + DST 期间 UTC 精确换算
  assert.equal(r[0][3], '2026-12-23'); // zh-CN numFmtId=58
  assert.equal(r[0][4], '2026-12-23'); // custom [$-804]yyyy"年"m"月"d"日"
  assert.equal(r[0][5], '2026-12-23'); // custom [Red]yyyy/mm/dd
  assert.equal(r[0][6], '2026-12-23'); // custom mmmm (独立月份)
  assert.equal(r[0][7], '2026-12-23'); // builtin 45

  // 时长 / 非日期格式绝不误判为日期
  assert.equal(r[1][0], '0.375'); // h:mm
  assert.equal(r[1][1], '1.5');   // [h]:mm
  assert.equal(r[1][2], '2.25');  // [h]:mm:ss
  assert.equal(r[1][3], '0.01');  // mm:ss.0
  assert.equal(r[1][4], '12.5');  // 0.00"m"
  assert.equal(r[1][5], '0.75');  // h:mm AM/PM
  assert.equal(r[1][6], '46379'); // General (cellStyleXfs 的 numFmtId=14 不得污染 cellXfs[0])

  // 1900 闰年边界
  assert.equal(r[2][0], '1900-01-01');
  assert.equal(r[2][1], '1900-02-28');
  assert.equal(r[2][2], '1900-02-28'); // serial === 60 合法日期兼容
  assert.equal(r[2][3], '1900-03-01'); // serial > 60 减 1 天

  // date1904="1" 与 date1904="true" 均正确按 1904-01-01 基准换算
  const sheetXml1904 = `<worksheet><sheetData><row r="1"><c r="A1" s="1"><v>0</v></c><c r="B1" s="1"><v>44917</v></c></row></sheetData></worksheet>`;
  for (const flag of ['1', 'true']) {
    const parsed1904 = await parseXlsxBuffer(buildMinimalXlsx({
      date1904: flag,
      stylesXml,
      sheets: [{ name: 'MacDates', target: 'worksheets/sheet1.xml', zipPath: 'xl/worksheets/sheet1.xml', xml: sheetXml1904 }],
    }));
    assert.deepEqual(parsed1904.sheets[0].rows[0], ['1904-01-01', '2026-12-23'], `date1904="${flag}" 应按 1904 基准换算`);
  }
});

// ============================================================================
// 3. 路径归一化与 ZIP 兼容（/xl/...、大小写不敏感、Local extraLen、bit3、懒解压）
// ============================================================================

test('T-153: supports root-relative rels, case-insensitive lookup, mismatched LFH extraLen, bit 3 data descriptor, and lazy decompression', async () => {
  const sheet1Xml = '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>OpenPyXL Root Target</t></is></c></row></sheetData></worksheet>';
  const sheet2Xml = '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Streaming Bit3 + Stored</t></is></c></row></sheetData></worksheet>';

  const xlsx = buildMinimalXlsx({
    sheets: [
      {
        name: 'SheetA',
        target: '/xl/worksheets/sheet1.xml', // openpyxl 风格根路径
        zipPath: 'XL/WorkSheets/SHEET1.XML', // 混合大小写条目名
        xml: sheet1Xml,
        localExtra: Buffer.alloc(24, 0xaa),  // LFH extraLen = 24, CD extraLen = 0
        cdExtra: Buffer.alloc(0),
      },
      {
        name: 'SheetB',
        target: 'worksheets/sheet2.xml',
        zipPath: 'xl/worksheets/Sheet2.XML',
        xml: sheet2Xml,
        flags: 0x0008, // bit 3 streaming data descriptor
        method: 8,
        localExtra: Buffer.alloc(12, 0xbb),
        cdExtra: Buffer.alloc(4, 0xcc),
      },
    ],
    // 无关嵌入条目即使压缩数据损坏，也不应被按需懒解压触碰
    extraEntries: [
      {
        name: 'xl/media/unused-corrupt.bin',
        content: 'ignored',
        method: 8,
        rawCompressed: Buffer.from([0xff, 0x00, 0xde, 0xad, 0xbe, 0xef]),
      },
    ],
    zipOptions: { zipComment: 'Generated by openpyxl / streaming test' },
  });

  const parsed = await parseXlsxBuffer(xlsx);
  assert.equal(parsed.sheetCount, 2);
  assert.deepEqual(parsed.sheets[0].rows, [['OpenPyXL Root Target']]);
  assert.deepEqual(parsed.sheets[1].rows, [['Streaming Bit3 + Stored']]);
});

// ============================================================================
// 4. 安全与防攻击测试（CFB 加密 vs .xls、XXE、ZIP64、重名、越界、条目超限、ZIP 炸弹）
// ============================================================================

test('T-153: distinguishes CFB encrypted .xlsx from legacy .xls and rejects invalid containers', async () => {
  const encryptedPkg = buildCfbContainer(['Root Entry', 'EncryptionInfo', 'EncryptedPackage']);
  await assert.rejects(
    () => parseXlsxBuffer(encryptedPkg),
    (err) => err instanceof XlsxParseError && err.status === 400 && err.code === 'ENCRYPTED_XLSX_UNSUPPORTED' && /密码/.test(err.message),
  );

  const legacyXls = buildCfbContainer(['Root Entry', 'Workbook', 'SummaryInformation']);
  await assert.rejects(
    () => parseXlsxBuffer(legacyXls),
    (err) => err instanceof XlsxParseError && err.status === 400 && err.code === 'LEGACY_XLS_UNSUPPORTED' && /\.xlsx/.test(err.message),
  );

  await assert.rejects(
    () => parseXlsxBuffer(Buffer.from('not a zip file at all')),
    (err) => err instanceof XlsxParseError && err.status === 400 && err.code === 'INVALID_XLSX',
  );
});

test('T-153: rejects XXE <!DOCTYPE / <!ENTITY with 400 UNSAFE_XML', async () => {
  const xxeDoctype = buildMinimalXlsx({
    sheets: [{
      name: 'Evil',
      target: 'worksheets/sheet1.xml',
      zipPath: 'xl/worksheets/sheet1.xml',
      xml: '<?xml version="1.0"?><!DOCTYPE foo [<!ELEMENT foo ANY>]><worksheet><sheetData/></worksheet>',
    }],
  });
  await assert.rejects(
    () => parseXlsxBuffer(xxeDoctype),
    (err) => err instanceof XlsxParseError && err.status === 400 && err.code === 'UNSAFE_XML',
  );

  const xxeEntity = buildMinimalXlsx({
    workbookXmlOverride: '<?xml version="1.0"?><!ENTITY xxe SYSTEM "file:///etc/passwd"><workbook><sheets/></workbook>',
  });
  await assert.rejects(
    () => parseXlsxBuffer(xxeEntity),
    (err) => err instanceof XlsxParseError && err.status === 400 && err.code === 'UNSAFE_XML',
  );
});

test('T-153: rejects ZIP64, encrypted ZIP bit0, duplicate entries, path traversal, entry limit, and ZIP bombs', async () => {
  // 1. ZIP64 EOCD Locator (0x07064b50)
  const zip64Loc = buildMinimalXlsx({ zipOptions: { zip64Locator: true } });
  await assert.rejects(
    () => parseXlsxBuffer(zip64Loc),
    (err) => err instanceof XlsxParseError && err.status === 400 && err.code === 'INVALID_XLSX',
  );

  // 2. ZIP64 0xFFFFFFFF in Central Directory
  const zip64Cd = buildZip([
    { name: 'xl/workbook.xml', content: '<workbook/>', forceZip64CdSize: true },
  ]);
  await assert.rejects(
    () => parseXlsxBuffer(zip64Cd),
    (err) => err instanceof XlsxParseError && err.status === 400 && err.code === 'INVALID_XLSX',
  );

  // 3. ZIP bit 0 加密标志
  const bit0Enc = buildMinimalXlsx({
    sheets: [{ name: 'S1', target: 'worksheets/sheet1.xml', zipPath: 'xl/worksheets/sheet1.xml', xml: '<worksheet/>', flags: 0x0001 }],
  });
  await assert.rejects(
    () => parseXlsxBuffer(bit0Enc),
    (err) => err instanceof XlsxParseError && err.status === 400 && err.code === 'INVALID_XLSX',
  );

  // 4. 重名条目（精确重名与忽略大小写重名均拒）
  const exactDupEntries = buildMinimalXlsx({
    extraEntries: [{ name: 'xl/workbook.xml', content: '<workbook/>' }],
  });
  await assert.rejects(
    () => parseXlsxBuffer(exactDupEntries),
    (err) => err instanceof XlsxParseError && err.status === 400 && err.code === 'INVALID_XLSX',
  );

  const dupEntries = buildMinimalXlsx({
    extraEntries: [{ name: 'XL/WORKBOOK.XML', content: '<workbook/>' }],
  });
  await assert.rejects(
    () => parseXlsxBuffer(dupEntries),
    (err) => err instanceof XlsxParseError && err.status === 400 && err.code === 'INVALID_XLSX',
  );

  // 4b. 不支持的压缩算法（method=9）拒绝；Stored（method=0）支持
  const unsupportedMethod = buildMinimalXlsx({
    sheets: [{ name: 'S1', target: 'worksheets/sheet1.xml', zipPath: 'xl/worksheets/sheet1.xml', xml: '<worksheet><sheetData/></worksheet>', method: 9 }],
  });
  await assert.rejects(
    () => parseXlsxBuffer(unsupportedMethod),
    (err) => err instanceof XlsxParseError && err.status === 400 && err.code === 'INVALID_XLSX',
  );
  const storedSheet = buildMinimalXlsx({
    sheets: [{
      name: 'Stored',
      target: 'worksheets/sheet1.xml',
      zipPath: 'xl/worksheets/sheet1.xml',
      xml: '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>StoredOK</t></is></c></row></sheetData></worksheet>',
      method: 0,
    }],
  });
  assert.deepEqual((await parseXlsxBuffer(storedSheet)).sheets[0].rows, [['StoredOK']]);

  // 5. 条目数超过 maxEntries = 200
  const manyEntries = Array.from({ length: 201 }, (_, i) => ({ name: `f/${i}.txt`, content: 'x', method: 0 }));
  await assert.rejects(
    () => parseXlsxBuffer(buildZip(manyEntries)),
    (err) => err instanceof XlsxParseError && err.status === 413 && err.code === 'XLSX_LIMIT_EXCEEDED',
  );

  // 6. .. 路径越界与缺失目标工作表拒绝
  for (const badTarget of ['../../secret.xml', '/../secret.xml', 'worksheets/missing.xml']) {
    const badRel = buildMinimalXlsx({
      sheets: [{ name: 'Bad', target: badTarget, skipZipEntry: true, xml: '' }],
    });
    await assert.rejects(
      () => parseXlsxBuffer(badRel),
      (err) => err instanceof XlsxParseError && err.status === 400 && err.code === 'INVALID_XLSX',
      `Target="${badTarget}" 必须被拒绝`,
    );
  }

  // 7. 单条目 ZIP 炸弹（ZIP 头谎报 uncompressedSize = 100，实际解压 > 16 MB）
  const bombXml = Buffer.alloc(17 * 1024 * 1024, 0x20); // 17 MB 空格，压缩后仅 ~17 KB
  const singleBomb = buildMinimalXlsx({
    sheets: [{
      name: 'Bomb',
      target: 'worksheets/sheet1.xml',
      zipPath: 'xl/worksheets/sheet1.xml',
      xml: bombXml,
      fakeUncompressedSize: 100,
    }],
  });
  assert.ok(singleBomb.length < 100 * 1024, 'ZIP 炸弹原始包体应极小');
  await assert.rejects(
    () => parseXlsxBuffer(singleBomb),
    (err) => err instanceof XlsxParseError && err.status === 413 && err.code === 'XLSX_LIMIT_EXCEEDED',
  );

  // 8. 多条目累计总解压超过 32 MB（每表 12 MB < 16 MB，但 3 表合计 36 MB > 32 MB）
  const chunk12M = Buffer.alloc(12 * 1024 * 1024, 0x20);
  const totalBomb = buildMinimalXlsx({
    sheets: [
      { name: 'B1', target: 'worksheets/sheet1.xml', zipPath: 'xl/worksheets/sheet1.xml', xml: chunk12M, fakeUncompressedSize: 50 },
      { name: 'B2', target: 'worksheets/sheet2.xml', zipPath: 'xl/worksheets/sheet2.xml', xml: chunk12M, fakeUncompressedSize: 50 },
      { name: 'B3', target: 'worksheets/sheet3.xml', zipPath: 'xl/worksheets/sheet3.xml', xml: chunk12M, fakeUncompressedSize: 50 },
    ],
  });
  await assert.rejects(
    () => parseXlsxBuffer(totalBomb),
    (err) => err instanceof XlsxParseError && err.status === 413 && err.code === 'XLSX_LIMIT_EXCEEDED',
  );

  // 9. Worker 超时终止与并发槽自动释放，以及线性扫描防 ReDoS
  const redosLikeXml = `<worksheet><sheetData><row r="1"><c / ${' '.repeat(80000)} r="A1" t="inlineStr"><is><t>${'a'.repeat(50000)}</t></is></c></row></sheetData></worksheet>`;
  const redosXlsx = buildMinimalXlsx({
    sheets: [{ name: 'Linear', target: 'worksheets/sheet1.xml', zipPath: 'xl/worksheets/sheet1.xml', xml: redosLikeXml }],
  });
  const t0 = Date.now();
  const linearParsed = await parseXlsxBuffer(redosXlsx);
  assert.ok(Date.now() - t0 < 2000, '线性 indexOf 扫描不得触发 ReDoS 卡顿');
  assert.equal(linearParsed.sheets[0].rows[0][0].length, 50000);

  await assert.rejects(
    () => parseXlsxBuffer(redosXlsx, { workerTimeoutMs: 1 }),
    (err) => err instanceof XlsxParseError && err.code === 'XLSX_PARSE_TIMEOUT',
  );
  // 超时终止 Worker 后必须释放并发槽，下一次请求正常成功
  const recovered = await parseXlsxBuffer(storedSheet);
  assert.deepEqual(recovered.sheets[0].rows, [['StoredOK']]);
});

// ============================================================================
// 5. HTTP 端点集成测试：POST /api/import/xlsx
// ============================================================================

test('T-153: POST /api/import/xlsx enforces same-origin 403, Content-Type 415, 5MB 413, filename handling, and 429 concurrency guard', { timeout: 25000 }, async (t) => {
  const { port, base } = await startCockpitServer(t);

  const validXlsx = buildMinimalXlsx({
    sheets: [{
      name: '计划表',
      target: 'worksheets/sheet1.xml',
      zipPath: 'xl/worksheets/sheet1.xml',
      xml: '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>任务标题</t></is></c><c r="B1"><v>3</v></c></row></sheetData></worksheet>',
    }],
  });

  // 1. 同源 Host / Origin 403 拦截
  const badHost = await rawHttpPost(port, '/api/import/xlsx', {
    host: `evil.example:${port}`,
    'content-type': 'application/octet-stream',
    'content-length': String(validXlsx.length),
  }, validXlsx);
  assert.equal(badHost.status, 403);

  const badOrigin = await rawHttpPost(port, '/api/import/xlsx', {
    host: `127.0.0.1:${port}`,
    origin: 'http://evil.example',
    'content-type': 'application/octet-stream',
    'content-length': String(validXlsx.length),
  }, validXlsx);
  assert.equal(badOrigin.status, 403);

  // 2. Content-Type 强制校验（text/plain, multipart/form-data, application/json -> 415）
  for (const ct of ['text/plain', 'multipart/form-data; boundary=---abc', 'application/json']) {
    const res = await fetch(`${base}/api/import/xlsx`, {
      method: 'POST',
      headers: { 'content-type': ct },
      body: validXlsx,
    });
    assert.equal(res.status, 415, `Content-Type=${ct} 必须返回 415`);
  }

  // 3. 正常解析（含带参数的 application/octet-stream 与中文/非法 URI 编码的 ?filename）
  const okRes = await fetch(`${base}/api/import/xlsx?filename=${encodeURIComponent('年度排期.xlsx')}`, {
    method: 'POST',
    headers: { 'content-type': 'application/octet-stream; charset=binary' },
    body: validXlsx,
  });
  assert.equal(okRes.status, 200);
  const okBody = await okRes.json();
  assert.equal(okBody.ok, true);
  assert.equal(okBody.filename, '年度排期.xlsx');
  assert.equal(okBody.sheetCount, 1);
  assert.deepEqual(okBody.sheets[0].rows, [['任务标题', '3']]);

  const malformedNameRes = await fetch(`${base}/api/import/xlsx?filename=%E0%A4%A`, {
    method: 'POST',
    headers: { 'content-type': 'application/octet-stream' },
    body: validXlsx,
  });
  assert.equal(malformedNameRes.status, 200);
  const malformedNameBody = await malformedNameRes.json();
  assert.equal(malformedNameBody.filename, 'upload.xlsx');

  // 4. 安全错误透传（CFB 加密 / .xls / XXE）
  const encRes = await fetch(`${base}/api/import/xlsx`, {
    method: 'POST',
    headers: { 'content-type': 'application/octet-stream' },
    body: buildCfbContainer(['Root Entry', 'EncryptedPackage']),
  });
  assert.equal(encRes.status, 400);
  assert.equal((await encRes.json()).code, 'ENCRYPTED_XLSX_UNSUPPORTED');

  // 5. withRawBody 超 5 MB 返回 413（Content-Length 预检与分块流式超限）
  const overHeader = await rawHttpPost(port, '/api/import/xlsx', {
    host: `127.0.0.1:${port}`,
    'content-type': 'application/octet-stream',
    'content-length': String(XLSX_LIMITS.maxRawBytes + 1),
  }, Buffer.alloc(16));
  assert.equal(overHeader.status, 413);
  assert.equal(overHeader.json?.code, 'XLSX_LIMIT_EXCEEDED');

  // 无 Content-Length（chunked 流式传输）累计超 5 MB 立即返回 413
  const chunk1M = Buffer.alloc(1024 * 1024, 0x41);
  const overChunked = await rawHttpPost(port, '/api/import/xlsx', {
    host: `127.0.0.1:${port}`,
    'content-type': 'application/octet-stream',
    'transfer-encoding': 'chunked',
  }, [chunk1M, chunk1M, chunk1M, chunk1M, chunk1M, Buffer.alloc(1024, 0x42)]);
  assert.equal(overChunked.status, 413);
  assert.equal(overChunked.json?.code, 'XLSX_LIMIT_EXCEEDED');

  // 6. 并发两个解析请求：全局并发限 1，第 2 个立即返回 429 XLSX_PARSER_BUSY，结束后槽位自动释放
  const heavyRows = Array.from({ length: 1800 }, (_, i) => (
    `<row r="${i + 1}"><c r="A${i + 1}" t="inlineStr"><is><t>Task-${i + 1}</t></is></c><c r="B${i + 1}"><v>${i}</v></c></row>`
  )).join('');
  const heavyXlsx = buildMinimalXlsx({
    sheets: [{
      name: 'Heavy',
      target: 'worksheets/sheet1.xml',
      zipPath: 'xl/worksheets/sheet1.xml',
      xml: `<worksheet><sheetData>${heavyRows}</sheetData></worksheet>`,
    }],
  });

  const [r1, r2] = await Promise.all([
    fetch(`${base}/api/import/xlsx?filename=one.xlsx`, {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream' },
      body: heavyXlsx,
    }).then(async (res) => ({ status: res.status, body: await res.json() })),
    fetch(`${base}/api/import/xlsx?filename=two.xlsx`, {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream' },
      body: heavyXlsx,
    }).then(async (res) => ({ status: res.status, body: await res.json() })),
  ]);

  const statuses = [r1.status, r2.status].sort((a, b) => a - b);
  assert.deepEqual(statuses, [200, 429], `并发两个解析请求应返回 [200, 429]，实际: ${JSON.stringify([r1, r2])}`);
  const busy = r1.status === 429 ? r1.body : r2.body;
  assert.equal(busy.code, 'XLSX_PARSER_BUSY');

  // 确认并发槽已通过 finally 释放，后续请求正常返回 200
  const afterRes = await fetch(`${base}/api/import/xlsx?filename=after.xlsx`, {
    method: 'POST',
    headers: { 'content-type': 'application/octet-stream' },
    body: validXlsx,
  });
  assert.equal(afterRes.status, 200);
  assert.equal((await afterRes.json()).ok, true);
});
