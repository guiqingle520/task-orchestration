import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRecentHistory, installCommandPalette, parsePaletteQuery, searchPalette } from '../web/command-palette.js';
import { setLocale } from '../web/i18n.js';

const memoryStorage = () => {
  const values = new Map();
  return { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) };
};

test('task ranking favors exact ID, title prefix, substring, then fuzzy subsequence', () => {
  const tasks = [
    { id: 'T-12', title: 'Turn 1', group: 'tasks' },
    { id: 'T-4', title: 'Ship T-1 migration', group: 'tasks' },
    { id: 'T-3', title: 'T-1 checklist', group: 'tasks' },
    { id: 'T-1', title: 'Ship release', group: 'tasks', search: ['Alice', 'M2'] },
    { id: 'T-5', title: 'Try - issue 1', group: 'tasks' },
  ];
  assert.deepEqual(searchPalette(tasks, 'Ｔ-１').map(item => item.id), ['T-1', 'T-3', 'T-12', 'T-4', 'T-5']);
  assert.deepEqual(searchPalette(tasks, 'shp alice m2').map(item => item.id), ['T-1']);
  assert.deepEqual(searchPalette(tasks, 'shp alice m3'), []);
});

test('prefixes restrict results and default search covers tasks, milestones and commands', () => {
  const groups = ['tasks', 'milestones', 'owners', 'projects', 'commands'];
  const entries = groups.map(group => ({ group, title: 'Build' }));
  for (const [prefix, group] of Object.entries({ '#': 'tasks', '@': 'owners', 'P:': 'projects', '>': 'commands' })) {
    assert.deepEqual(parsePaletteQuery(` ${prefix}  BUILD `), { group, query: 'build' });
    assert.deepEqual(searchPalette(entries, `${prefix} bu`).map(item => item.group), [group]);
  }
  assert.deepEqual(parsePaletteQuery('＃'), { group: 'tasks', query: '' });
  assert.deepEqual(searchPalette(entries, 'build').map(item => item.group), ['tasks', 'milestones', 'commands']);
});

test('recent history deduplicates, stays within five entries, and reloads from localStorage', () => {
  const storage = memoryStorage();
  const first = createRecentHistory(storage);
  for (const key of ['a', 'b', 'c', 'd', 'e', 'f', 'b']) first.record(key);
  assert.deepEqual(createRecentHistory(storage).keys(), ['b', 'f', 'e', 'd', 'c']);
  const unavailable = createRecentHistory({ getItem() { throw Error(); }, setItem() { throw Error(); } });
  unavailable.record('fallback');
  assert.deepEqual(unavailable.keys(), ['fallback']);
  assert.deepEqual(createRecentHistory({ getItem: () => 'broken JSON' }).keys(), []);
});

class Element extends EventTarget {
  constructor(doc, tag, id = '') {
    super();
    this.doc = doc;
    this.tag = tag;
    this.id = id;
    this.attrs = new Map();
    this.dataset = {};
    this.children = [];
    this.value = '';
    this.scrollTop = 0;
    this.isConnected = true;
  }

  get textContent() { return this.text ?? this.children.map(child => child.textContent).join(''); }
  set textContent(value) { this.text = value; this.children = []; }
  get lastElementChild() { return this.children.at(-1); }
  setAttribute(key, value) { this.attrs.set(key, value); }
  getAttribute(key) { return this.attrs.get(key); }
  removeAttribute(key) { this.attrs.delete(key); }
  append(...nodes) {
    for (const node of nodes) {
      if (node.tag === 'fragment') this.append(...node.children);
      else {
        this.children.push(node);
        node.parent = this;
      }
    }
  }
  replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
  contains(node) { return node === this || this.children.some(child => child.contains?.(node)); }
  matches(selector) { return selector.split(', ').includes(this.tag); }
  closest(selector) {
    if (selector === '[data-palette-index]' && this.dataset.paletteIndex !== undefined) return this;
    return this.parent?.closest(selector);
  }
  focus() { this.doc.activeElement = this; this.doc.dispatchEvent(new Event('focusin')); }
  scrollIntoView(options) { this.scrollOptions = options; }
  showModal() { this.open = true; }
  close() { this.open = false; this.dispatchEvent(new Event('close')); }
  getBoundingClientRect() { return { left: 100, right: 700, top: 80, bottom: 520 }; }
}

function setup({ locale = 'zh-CN', storage = memoryStorage(), platform = 'Win32' } = {}) {
  setLocale(locale);
  const doc = new EventTarget();
  const el = (tag, id) => new Element(doc, tag, id);
  const nodes = new Map();
  for (const [id, tag] of Object.entries({
    commandPaletteBtn: 'button', commandPaletteDialog: 'dialog', commandPaletteInput: 'input',
    commandPaletteKey: 'kbd', commandPaletteResults: 'div', commandPaletteTitle: 'span',
    commandPalettePrefixesLabel: 'span',
    commandPaletteEmpty: 'p', commandPaletteMove: 'span', commandPaletteRun: 'span',
    commandPaletteClose: 'button', shortcutsDialog: 'dialog', shortcutsClose: 'button',
    shortcutsTitle: 'h2', shortcutsContent: 'div', otherDialog: 'dialog', trigger: 'button',
  })) nodes.set(id, el(tag, id));
  const $ = id => nodes.get(id);
  $('commandPaletteClose').append(el('span'));
  doc.activeElement = $('trigger');
  doc.getElementById = $;
  doc.createElement = tag => el(tag);
  doc.createTextNode = textContent => ({ textContent });
  doc.createDocumentFragment = () => el('fragment');
  doc.querySelectorAll = () => [...nodes.values()].filter(node => node.tag === 'dialog' && node.open);
  doc.defaultView = { navigator: { platform }, localStorage: storage };
  const calls = [];
  const context = {
    hasPlan: true, projectId: 'default', readOnly: false,
    tasks: [
      { id: 'T-1', title: '<img src=x onerror=alert(1)> Fix login', milestone: 'M1', progress: 60, owner: 'Mina', status: 'doing' },
      { id: 'T-2', title: 'Schedule release', milestone: 'M1', progress: 0, owner: 'Mina', status: 'todo' },
    ],
    milestones: [{ id: 'M1', name: 'Delivery schedule' }],
    owners: [{ id: 'mina', label: 'Mina' }],
    projects: [{ id: 'default', name: 'Default project' }, { id: 'infra', name: 'Infrastructure' }],
  };
  const actions = Object.fromEntries([
    'navigate', 'revealTask', 'filterOwner', 'filterMilestone', 'switchProject', 'gantt', 'kanban', 'collapseDone',
    'expandDone', 'focus', 'theme', 'language', 'decisions', 'syncGit', 'archive', 'calendar', 'planner',
    'newTask', 'clearFilters', 'risks',
  ].map(name => [name, (...args) => calls.push([name, ...args])]));
  let time = 0;
  const palette = installCommandPalette({ document: doc, getContext: () => context, actions, now: () => time });
  const input = $('commandPaletteInput');
  const dialog = $('commandPaletteDialog');
  const shortcuts = $('shortcutsDialog');
  const rows = () => $('commandPaletteResults').children.flatMap(group => group.children.slice(1));
  function dispatch(type, props) {
    const target = props.target ?? doc.activeElement;
    const event = new Event(type, { cancelable: true });
    Object.defineProperty(event, 'target', { value: target });
    Object.assign(event, { composedPath: () => [target], ...Object.fromEntries(Object.entries(props).filter(([key]) => key !== 'target')) });
    doc.dispatchEvent(event);
    return event.defaultPrevented;
  }
  return {
    $, calls, context, palette, doc, dialog, shortcuts, input, rows, storage,
    advance: ms => { time += ms; },
    key: (key, mods = {}) => dispatch('keydown', { key, ...mods }),
    move: (target, clientX, clientY) => dispatch('pointermove', { target, clientX, clientY, pointerType: 'mouse' }),
    query(value) { input.value = value; input.dispatchEvent(new Event('input')); },
    selected: () => rows().find(row => row.getAttribute('aria-selected') === 'true'),
  };
}

test('dialog keys wrap, scroll, execute, close, restore focus and save a recent task', () => {
  const ui = setup();
  assert.equal(ui.key('k', { ctrlKey: true }), true);
  assert.equal(ui.doc.activeElement, ui.input);
  ui.query('#');
  const [first, second] = ui.rows();
  ui.key('ArrowUp');
  assert.equal(ui.selected(), second);
  assert.deepEqual(second.scrollOptions, { block: 'nearest' });
  ui.key('ArrowDown');
  assert.equal(ui.selected(), first);
  ui.key('n', { ctrlKey: true });
  assert.equal(ui.selected(), second);
  ui.key('p', { ctrlKey: true });
  assert.equal(ui.selected(), first);
  assert.equal(ui.key('Enter', { isComposing: true }), false);
  assert.deepEqual(ui.calls, []);
  ui.key('Enter');
  assert.deepEqual(ui.calls, [['revealTask', 'T-1']]);
  assert.equal(ui.dialog.open, false);
  assert.equal(ui.doc.activeElement, ui.$('trigger'));
  assert.ok(createRecentHistory(ui.storage).keys().length);
  const reload = setup({ storage: ui.storage });
  reload.key('/');
  assert.match(reload.rows()[0].textContent, /Fix login/);
  assert.equal(reload.key('Escape'), true);
  assert.equal(reload.dialog.open, false);
  assert.equal(reload.doc.activeElement, reload.$('trigger'));
});

test('stationary pointers leave the keyboard selection in place and highlights use text nodes', () => {
  const ui = setup();
  ui.key('/');
  ui.query('# img');
  const [row] = ui.rows();
  const line = row.children[0].children[0];
  const title = line.children.at(-1);
  assert.deepEqual(title.children.filter(child => child.tag).map(child => [child.tag, child.textContent]), [['mark', 'img']]);
  assert.match(title.textContent, /^<img src=x onerror=alert\(1\)>/);
  ui.query('#');
  const [first, second] = ui.rows();
  ui.move(first, 10, 10);
  ui.key('ArrowDown');
  ui.move(first, 10, 10);
  assert.equal(ui.selected(), second);
  ui.move(first, 10, 11);
  assert.equal(ui.selected(), first);
});

test('g sequences expire, allow all view shortcuts, and yield to editing, IME and other dialogs', () => {
  const ui = setup();
  for (const [key, view] of [['o', 'overview'], ['t', 'timeline'], ['d', 'delivery'], ['c', 'capacity'],
    ['r', 'tools'], ['p', 'portfolio'], ['m', 'team']]) {
    ui.key('g');
    ui.advance(800);
    assert.equal(ui.key(key), true);
    assert.deepEqual(ui.calls.at(-1), ['navigate', view]);
  }
  ui.key('g');
  ui.advance(801);
  assert.equal(ui.key('t'), false);
  ui.key('g');
  ui.key('x');
  assert.equal(ui.key('t'), false);
  for (const tag of ['input', 'textarea', 'select', 'editable']) {
    const target = new Element(ui.doc, tag);
    target.isContentEditable = tag === 'editable';
    assert.equal(ui.key('/', { target }), false);
    assert.equal(ui.key('?', { target }), false);
    ui.key('g', { target });
    assert.equal(ui.key('o'), false);
    ui.key('g');
    assert.equal(ui.key('t', { target }), false);
  }
  for (const key of ['/', '?', 'g', 'k']) assert.equal(ui.key(key, { isComposing: true, ctrlKey: key === 'k' }), false);
  assert.equal(ui.key('t'), false);
  assert.equal(ui.calls.length, 7);
  ui.$('otherDialog').showModal();
  for (const key of ['/', '?', 'g', 't', 'Escape', 'k']) assert.equal(ui.key(key, { ctrlKey: key === 'k' }), false);
  assert.equal(ui.$('otherDialog').open, true);
});

test('prefixed results invoke owner reset, project switch and milestone filtering', () => {
  const ui = setup();
  for (const query of ['@ mina', '@', 'p: inf', 'M1']) {
    ui.key('/');
    ui.query(query);
    ui.key('Enter');
  }
  assert.deepEqual(ui.calls, [['filterOwner', 'mina'], ['filterOwner', ''], ['switchProject', 'infra'], ['filterMilestone', 'M1']]);
});

test('time machine hides write commands and recent copies and rechecks stale results before execution', () => {
  const ui = setup({ locale: 'en' });
  ui.key('/');
  ui.query('> Create task');
  ui.key('Enter');
  assert.deepEqual(ui.calls, [['newTask']]);
  ui.key('/');
  ui.query('> Preview Git sync');
  ui.context.readOnly = true;
  ui.key('Enter');
  assert.deepEqual(ui.calls, [['newTask']]);
  ui.query('>');
  const rendered = ui.rows().map(row => row.textContent).join(' ');
  for (const title of ['Create task', 'Git sync', 'HITL', 'archive', 'work calendar', 'planning mode']) assert.ok(!rendered.includes(title));
  assert.match(rendered, /Show Gantt chart/);
  ui.query('');
  assert.ok(ui.rows().every(row => !row.textContent.includes('Create task')));
});

test('zh-CN and en updates re-render command titles, groups, search labels and shortcut guide live', () => {
  const ui = setup({ platform: 'MacIntel' });
  assert.equal(ui.$('commandPaletteKey').textContent, '⌘K');
  ui.key('k', { metaKey: true });
  assert.equal(ui.$('commandPaletteResults').children[0].getAttribute('aria-label'), '推荐操作');
  assert.match(ui.rows()[0].textContent, /项目总览/);
  setLocale('en');
  assert.equal(ui.input.placeholder, 'Search tasks or commands…');
  assert.equal(ui.$('commandPaletteResults').children[0].getAttribute('aria-label'), 'Suggested actions');
  assert.match(ui.rows()[0].textContent, /Overview/);
  ui.query('shortcuts');
  ui.key('Enter');
  assert.equal(ui.shortcuts.open, true);
  assert.equal(ui.$('shortcutsTitle').textContent, 'Keyboard shortcuts');
  const guide = ui.$('shortcutsContent');
  for (const label of ['Global palette', 'Go to view', 'Search prefixes', 'Timeline & dialogs', 'g m', 'p:']) assert.ok(guide.textContent.includes(label));
  setLocale('zh-CN');
  for (const label of ['全局面板', '视图快跳', '前缀过滤', '时间线与弹窗']) assert.ok(guide.textContent.includes(label));
  assert.equal(ui.doc.activeElement, ui.$('shortcutsClose'));
  ui.key('Escape');
  assert.equal(ui.shortcuts.open, false);
  assert.equal(ui.doc.activeElement, ui.$('trigger'));
  ui.key('?', { shiftKey: true });
  assert.equal(ui.shortcuts.open, true);
  ui.key('Escape');
  assert.equal(ui.shortcuts.open, false);
  assert.equal(ui.$('commandPalettePrefixesLabel').textContent, '前缀');
  setLocale('en');
  assert.equal(ui.$('commandPalettePrefixesLabel').textContent, 'Prefixes');
});

test('clicking outside dialog bounds closes palette and shortcuts dialogs while clicks inside stay open', () => {
  const ui = setup();
  const clickAt = (el, clientX, clientY) => {
    const ev = new Event('click');
    Object.assign(ev, { clientX, clientY });
    Object.defineProperty(ev, 'target', { value: el });
    el.dispatchEvent(ev);
  };
  ui.key('/');
  assert.equal(ui.dialog.open, true);
  clickAt(ui.dialog, 250, 200);
  assert.equal(ui.dialog.open, true);
  clickAt(ui.dialog, 20, 20);
  assert.equal(ui.dialog.open, false);

  ui.key('?');
  assert.equal(ui.shortcuts.open, true);
  clickAt(ui.shortcuts, 400, 300);
  assert.equal(ui.shortcuts.open, true);
  clickAt(ui.shortcuts, 10, 10);
  assert.equal(ui.shortcuts.open, false);
});
