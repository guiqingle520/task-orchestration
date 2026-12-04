import assert from 'node:assert/strict';
import { test } from 'node:test';
import { installM5Panels } from '../web/m5-panels.js';

test('offline export explains a legacy text 404, preserves JSON validation messages and can retry', async (t) => {
  const saved = { document: globalThis.document, fetch: globalThis.fetch };
  t.after(() => Object.assign(globalThis, saved));
  const elements = new Map();
  const el = (id) => {
    if (!elements.has(id)) {
      const events = new Map();
      elements.set(id, {
        open: false, addEventListener: (type, handler) => events.set(type, handler),
        showModal() { this.open = true; },
        close() { this.open = false; events.get('close')?.(); },
        fire: (name) => events.get(name)?.({ preventDefault() {} }),
      });
    }
    return elements.get(id);
  };
  globalThis.document = { getElementById: el, addEventListener() {} };
  const responses = [
    new Response('Not found', { status: 404 }),
    Response.json({ message: '统计日期无效' }, { status: 400 }),
    Response.json({ html: '<!doctype html><title>Share</title>', filename: 'share.html' }),
  ];
  globalThis.fetch = async (path) => path.startsWith('/api/export/html?') ? responses.shift() : Response.json({});
  let downloaded;
  const base = { projectId: 'default', epoch: 0, m: { today: '2026-11-18' }, data: { project: 'Demo', milestones: [], tasks: [] } };
  const panels = installM5Panels({
    getLive: () => base, apiUrl: (path, id) => path + '?project=' + id,
    downloadFile: (_content, _type, filename) => { downloaded = filename; },
    refresh() {}, rerenderDetail() {}, esc: String,
  });
  panels.setAvailable(base);
  el('exportHtmlBtn').fire('click');
  await el('exportHtmlForm').fire('submit');
  assert.match(el('exportHtmlStatus').textContent, /重启 npm start/);
  assert.doesNotMatch(el('exportHtmlStatus').textContent, /Unexpected token/);
  assert.equal(el('exportHtmlDialog').open, true);
  assert.equal(el('exportHtmlSubmit').disabled, false);
  await el('exportHtmlForm').fire('submit');
  assert.equal(el('exportHtmlStatus').textContent, '统计日期无效');
  await el('exportHtmlForm').fire('submit');
  assert.equal(downloaded, 'share.html');
  assert.equal(el('exportHtmlDialog').open, false);
});

test('capacity dialog filters tasks by milestone/search/open and preserves draft edits across filter changes', async (t) => {
  const saved = { document: globalThis.document, fetch: globalThis.fetch };
  t.after(() => Object.assign(globalThis, saved));
  const elements = new Map();
  const parseAttrs = (raw) => {
    const attrs = {};
    for (const m of raw.matchAll(/(\S+)="([^"]*)"/g)) attrs[m[1]] = m[2];
    return attrs;
  };
  function buildRows(html) {
    const rows = [];
    for (const rowMatch of html.matchAll(/<tr data-capacity-id="([^"]+)">([\s\S]*?)<\/tr>/g)) {
      const inputs = [...rowMatch[2].matchAll(/<input([^>]+)>/g)].map((im) => {
        const attrs = parseAttrs(im[1]);
        const inputEl = {
          value: attrs.value ?? '',
          dataset: { capacityField: attrs['data-capacity-field'] },
          closest(selector) {
            if (selector === '[data-capacity-field]') return inputEl;
            if (selector === '[data-capacity-id]') return rowEl;
            return null;
          },
        };
        return inputEl;
      });
      const rowEl = {
        dataset: { capacityId: rowMatch[1] },
        querySelectorAll(selector) {
          return selector === '[data-capacity-field]' ? inputs : [];
        },
      };
      rows.push(rowEl);
    }
    return rows;
  }
  const el = (id) => {
    if (!elements.has(id)) {
      const events = new Map();
      let markup = '';
      let parsedRows = [];
      elements.set(id, {
        open: false,
        value: '',
        checked: false,
        disabled: false,
        addEventListener: (type, handler) => events.set(type, handler),
        showModal() { this.open = true; },
        close() { this.open = false; events.get('close')?.(); },
        fire: (name, ev = {}) => events.get(name)?.({ preventDefault() {}, ...ev }),
        get innerHTML() { return markup; },
        set innerHTML(val) {
          markup = String(val);
          if (id === 'capacityTaskRows') parsedRows = buildRows(markup);
        },
        querySelectorAll(selector) {
          return id === 'capacityTaskRows' && selector === '[data-capacity-id]' ? parsedRows : [];
        },
      });
    }
    return elements.get(id);
  };
  globalThis.document = { getElementById: el, addEventListener() {} };

  let savedBody = null;
  globalThis.fetch = async (_path, init) => {
    if (!init) {
      return Response.json({
        config: {
          hoursPerDay: 8,
          excludeWeekends: true,
          holidays: [],
          workdays: [],
          tasks: { 'T-1': { storyPoints: 2, actualHours: 4 } },
        },
        metrics: {},
      });
    }
    savedBody = JSON.parse(init.body);
    return Response.json({ config: savedBody, metrics: {} });
  };

  const base = {
    projectId: 'default',
    epoch: 1,
    m: { today: '2026-12-02' },
    data: {
      project: 'FilterDemo',
      milestones: [
        { id: 'M1', name: 'Old', due: '2026-11-30' },
        { id: 'M2', name: 'New', due: '2026-12-10' },
      ],
      tasks: [
        { id: 'T-1', title: 'Done M1', milestone: 'M1', status: 'done', owner: 'alice' },
        { id: 'T-2', title: 'Active M2', milestone: 'M2', status: 'doing', owner: 'bob' },
        { id: 'T-3', title: 'Todo M2', milestone: 'M2', status: 'todo', owner: 'codex' },
      ],
    },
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
  await el('configCapacityBtn').fire('click');

  assert.equal(el('capacityTaskCount').textContent, '显示 3 / 3 项');

  // 只筛选未完成任务（隐藏 T-1），并修改 T-2 的故事点
  el('capacityOnlyOpen').checked = true;
  el('capacityOnlyOpen').fire('change');
  assert.equal(el('capacityTaskCount').textContent, '显示 2 / 3 项');
  const t2Row = el('capacityTaskRows').querySelectorAll('[data-capacity-id]').find((r) => r.dataset.capacityId === 'T-2');
  const t2SpInput = t2Row.querySelectorAll('[data-capacity-field]')[0];
  t2SpInput.value = '5';
  el('capacityTaskRows').fire('input', { target: t2SpInput });

  // 切换到按里程碑 M1 筛选（T-2 不再渲染在 DOM 中），T-2 的修改与原 T-1 数据必须保留
  el('capacityOnlyOpen').checked = false;
  el('capacityOnlyOpen').fire('change');
  el('capacityMilestoneFilter').value = 'M1';
  el('capacityMilestoneFilter').fire('change');
  assert.equal(el('capacityTaskCount').textContent, '显示 1 / 3 项');

  await el('capacityForm').fire('submit');
  assert.deepEqual(savedBody.tasks['T-1'], { storyPoints: 2, actualHours: 4 });
  assert.deepEqual(savedBody.tasks['T-2'], { storyPoints: 5 });
});
