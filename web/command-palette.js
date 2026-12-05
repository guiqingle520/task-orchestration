import { t, onLocaleChange } from './i18n.js';
import { normalizeQuery } from './m6.js';

const RECENT_KEY = 'task-orchestration.command-palette.recent';
const RECENT_LIMIT = 5;
const PREFIXES = { '>': 'commands', '#': 'tasks', '@': 'owners', 'p:': 'projects' };
const VIEWS = [
  ['o', 'overview', '项目总览', 'Overview'],
  ['t', 'timeline', '计划时间线', 'Timeline'],
  ['d', 'delivery', '里程碑与风险', 'Delivery'],
  ['c', 'capacity', '负载与工时', 'Capacity'],
  ['r', 'tools', '报告与集成', 'Reports & integrations'],
  ['p', 'portfolio', '跨项目总览', 'Portfolio'],
  ['m', 'team', '团队与负载', 'Team'],
];
const GROUPS = {
  recent: ['最近使用', 'Recent'],
  recommended: ['推荐操作', 'Suggested actions'],
  tasks: ['任务', 'Tasks'],
  milestones: ['里程碑', 'Milestones'],
  owners: ['负责人', 'Owners'],
  projects: ['项目', 'Projects'],
  commands: ['命令', 'Commands'],
};
const STATUSES = {
  todo: ['未开始', 'To do'],
  doing: ['进行中', 'In progress'],
  done: ['已完成', 'Done'],
  blocked: ['阻塞', 'Blocked'],
};

export function parsePaletteQuery(value) {
  const query = normalizeQuery(value);
  for (const [prefix, group] of Object.entries(PREFIXES)) {
    if (query.startsWith(prefix)) return { group, query: query.slice(prefix.length).trim() };
  }
  return { group: null, query };
}

function matchText(text, query) {
  const start = text.indexOf(query);
  if (start >= 0) return { start, end: start + query.length };
  const indexes = [];
  let offset = 0;
  for (const char of query) {
    const index = text.indexOf(char, offset);
    if (index < 0) return null;
    for (let part = 0; part < char.length; part++) indexes.push(index + part);
    offset = index + char.length;
  }
  return { indexes };
}

function scoreEntry(entry, query, terms) {
  const id = normalizeQuery(entry.id || '');
  const title = normalizeQuery(entry.title);
  if (id && id === query) return 0;
  const aliases = (entry.aliases || []).map(normalizeQuery);
  if (title === query || aliases.includes(query)) return 1;
  if ([title, ...aliases].some(label => label.startsWith(query))) return 2;
  if (id.startsWith(query)) return 3;
  const fields = [title, id, ...aliases, ...(entry.search || []).map(normalizeQuery)];
  if (fields.some(field => field.includes(query))) return 4;
  if (terms.every(term => fields.some(field => field.includes(term)))) return 5;
  if (terms.every(term => fields.some(field => matchText(field, term)))) return 6;
  return Infinity;
}

export function searchPalette(entries, value) {
  const { group, query } = parsePaletteQuery(value);
  const visible = entries.filter(entry => group ? entry.group === group : !['owners', 'projects'].includes(entry.group));
  if (!query) return visible;
  const terms = query.split(/\s+/u);
  return visible.map(entry => ({ entry, score: scoreEntry(entry, query, terms) }))
    .filter(({ score }) => Number.isFinite(score))
    .sort((a, b) => a.score - b.score)
    .map(({ entry }) => entry);
}

export function createRecentHistory(storage) {
  let keys = [];
  try {
    const saved = JSON.parse(storage?.getItem(RECENT_KEY));
    if (Array.isArray(saved)) keys = [...new Set(saved.filter(key => typeof key === 'string'))].slice(0, RECENT_LIMIT);
  } catch { /* Storage can be unavailable. */ }
  return {
    keys: () => [...keys],
    record(key) {
      keys = [key, ...keys.filter(previous => previous !== key)].slice(0, RECENT_LIMIT);
      try { storage?.setItem(RECENT_KEY, JSON.stringify(keys)); } catch { /* Keep the in-memory history. */ }
    },
  };
}

export function createPaletteRegistry() {
  const commands = new Map();
  return {
    register(key, labels, run, options = {}) {
      commands.set(key, { ...options, group: 'commands', key, labels, run });
    },
    commands({ readOnly, hasPlan }) {
      return [...commands.values()]
        .filter(command => (!readOnly || !command.writes) && (hasPlan || !command.needsPlan))
        .map(command => ({ ...command, title: t(...command.labels), aliases: [...command.labels, ...(command.aliases || [])] }));
    },
  };
}

function registerCockpitCommands(registry, actions, openShortcuts) {
  for (const [key, view, zh, en] of VIEWS) {
    registry.register(view, [zh, en], () => actions.navigate(view), {
      recommended: view === 'timeline' || view === 'overview',
      shortcut: `g ${key}`,
    });
  }
  const actionCommands = [
    ['gantt', ['切换到甘特图', 'Show Gantt chart']],
    ['kanban', ['切换到看板', 'Show Kanban board']],
    ['collapseDone', ['折叠已完结阶段', 'Collapse completed milestones']],
    ['expandDone', ['展开已完结阶段', 'Expand completed milestones']],
    ['focus', ['切换专注模式', 'Toggle focus mode']],
    ['theme', ['切换暗黑 / 浅色主题', 'Toggle dark / light theme'], { recommended: true, needsPlan: false }],
    ['language', ['切换 EN / 中文', 'Switch English / Chinese'], { recommended: true, needsPlan: false, aliases: ['language', '语言'] }],
    ['decisions', ['打开 HITL 决策队列', 'Open HITL decision queue'], { writes: true }],
    ['syncGit', ['预览同步 Git', 'Preview Git sync'], { writes: true }],
    ['archive', ['打开历史归档', 'Open archive history'], { writes: true }],
    ['calendar', ['打开工作日历与工时', 'Open work calendar & hours'], { writes: true }],
    ['planner', ['切换规划模式', 'Toggle planning mode'], { writes: true }],
    ['newTask', ['新建任务', 'Create task'], { writes: true, recommended: true }],
    ['clearFilters', ['清空筛选', 'Clear filters']],
    ['risks', ['筛选阻塞与逾期', 'Filter blocked & overdue']],
  ];
  for (const [key, labels, options] of actionCommands) {
    registry.register(key, labels, actions[key], { needsPlan: true, ...options });
  }
  registry.register('shortcuts', ['快捷键', 'Keyboard shortcuts'], openShortcuts, {
    recommended: true, shortcut: '?', aliases: ['shortcuts'],
  });
}

function planEntries({ projectId, tasks, milestones, owners, projects, hasPlan }, actions) {
  function entry(group, data, title, run, extra = {}) {
    return { ...extra, group, key: JSON.stringify([group, projectId, data.id]), id: data.id, title, run };
  }
  return [
    ...tasks.map(task => entry('tasks', task, task.title, () => actions.revealTask(task.id), {
      details: [task.milestone, task.owner === 'unassigned' ? t('未分配', 'Unassigned') : task.owner],
      search: task.owner === 'unassigned' ? [task.milestone, '未分配', 'unassigned'] : [task.milestone, task.owner],
      status: task.status,
      progress: task.progress,
    })),
    ...milestones.map(milestone => entry('milestones', milestone, milestone.name, () => actions.filterMilestone(milestone.id))),
    ...(hasPlan ? [{
      group: 'owners', key: JSON.stringify(['owners', projectId, null]),
      title: t('全部负责人', 'All owners'), search: ['全部负责人', 'All owners'],
      run: () => actions.filterOwner(''),
    }] : []),
    ...owners.map(owner => entry('owners', owner, owner.id === 'unassigned' ? t('未分配', 'Unassigned') : owner.label || owner.id,
      () => actions.filterOwner(owner.id))),
    ...projects.map(project => ({
      group: 'projects', key: JSON.stringify(['projects', project.id]),
      id: project.id, title: project.name, run: () => actions.switchProject(project.id),
    })),
  ];
}

function resultGroups(entries, value, recentKeys) {
  if (!value.trim()) {
    const byKey = new Map(entries.map(entry => [entry.key, entry]));
    const recent = recentKeys.map(key => byKey.get(key)).filter(Boolean);
    const suggested = entries.filter(entry => entry.recommended && !recent.includes(entry));
    return [['recent', recent], ['recommended', suggested]].filter(([, items]) => items.length);
  }
  const grouped = new Map();
  for (const entry of searchPalette(entries, value)) {
    if (!grouped.has(entry.group)) grouped.set(entry.group, []);
    grouped.get(entry.group).push(entry);
  }
  return [...grouped];
}

// Keep normalized character positions mapped to the displayed text, including full-width input.
function appendHighlighted(doc, element, value, query) {
  if (!query) { element.textContent = value; return; }
  const chars = value.match(/\P{Mark}\p{Mark}*|\p{Mark}+/gu) || [];
  const positions = [];
  let text = '';
  for (const [index, char] of chars.entries()) {
    const normalized = char.normalize('NFKC').toLowerCase();
    text += normalized;
    for (let i = 0; i < normalized.length; i++) positions.push(index);
  }
  const hits = new Set();
  for (const term of query.split(/\s+/u).filter(Boolean)) {
    const match = matchText(text, term);
    if (!match) continue;
    if (match.indexes) {
      for (const index of match.indexes) hits.add(positions[index]);
    } else {
      for (let index = match.start; index < match.end; index++) hits.add(positions[index]);
    }
  }
  let start = 0;
  while (start < chars.length) {
    const marked = hits.has(start);
    let end = start + 1;
    while (end < chars.length && hits.has(end) === marked) end++;
    const chunk = chars.slice(start, end).join('');
    const node = marked ? doc.createElement('mark') : doc.createTextNode(chunk);
    if (marked) node.textContent = chunk;
    element.append(node);
    start = end;
  }
}

function shortcutSections(modifier) {
  return [
    [t('全局面板', 'Global palette'), [
      [[modifier, '/'], t('打开命令面板', 'Open command palette')],
      [['?'], t('打开快捷键速查', 'Open keyboard shortcuts')],
    ]],
    [t('视图快跳', 'Go to view'), VIEWS.map(([key, , zh, en]) => [[`g ${key}`], t(zh, en)])],
    [t('前缀过滤', 'Search prefixes'), [
      [['>'], t('命令与操作', 'Commands & actions')],
      [['#'], t('当前计划任务', 'Tasks in the current plan')],
      [['@'], t('负责人', 'Owners')],
      [['p:'], t('工作区项目', 'Workspace projects')],
    ]],
    [t('时间线与弹窗', 'Timeline & dialogs'), [
      [['↑', '↓'], t('移动结果高亮', 'Move selection')],
      [['Ctrl+N', 'Ctrl+P'], t('下一项 / 上一项', 'Next / previous result')],
      [['Enter'], t('执行命令或定位任务', 'Run command or locate task')],
      [['Esc'], t('关闭弹窗或退出时间线专注', 'Close a dialog or exit timeline focus')],
    ]],
  ];
}

function isEditing(event) {
  const path = event.composedPath?.() || [event.target];
  const target = path[0];
  return target?.isContentEditable
    || path.some(node => node.matches?.('input, textarea, select'));
}

export function installCommandPalette({
  document: doc = document,
  getContext,
  actions,
  now = () => performance.now(),
} = {}) {
  const $ = id => doc.getElementById(id);
  const launcher = $('commandPaletteBtn');
  const dialog = $('commandPaletteDialog');
  if (!launcher || !dialog?.showModal || !doc.createDocumentFragment) return;
  const shortcuts = $('shortcutsDialog');
  const input = $('commandPaletteInput');
  const list = $('commandPaletteResults');
  const apple = /Mac|iPad|iPhone|iPod/i.test(doc.defaultView?.navigator?.platform || '');
  const modifier = apple ? '⌘K' : 'Ctrl K';
  let storage;
  try { storage = doc.defaultView?.localStorage; } catch { /* Storage can be blocked. */ }
  const recent = createRecentHistory(storage);
  const registry = createPaletteRegistry();
  let results = [];
  let rows = [];
  let active = -1;
  let pending = null;
  let pointer = null;
  const origins = new Map();

  function make(tag, className, label) {
    const element = doc.createElement(tag);
    if (className) element.className = className;
    if (label) element.textContent = label;
    return element;
  }

  function entries() {
    const context = getContext();
    return [...registry.commands(context), ...planEntries(context, actions)];
  }

  function select(index, scroll = false) {
    rows[active]?.setAttribute('aria-selected', 'false');
    active = index;
    const row = rows[active];
    if (!row) {
      input.removeAttribute('aria-activedescendant');
      return;
    }
    row.setAttribute('aria-selected', 'true');
    input.setAttribute('aria-activedescendant', row.id);
    if (scroll) row.scrollIntoView({ block: 'nearest' });
  }

  function render({ preserve = false } = {}) {
    const previous = preserve ? results[active]?.key : null;
    const scrollTop = preserve ? list.scrollTop : 0;
    const groups = resultGroups(entries(), input.value, recent.keys());
    const { query } = parsePaletteQuery(input.value);
    results = [];
    rows = [];
    active = -1;
    const fragment = doc.createDocumentFragment();
    for (const [group, items] of groups) {
      const section = make('div', 'command-palette-group');
      section.setAttribute('role', 'group');
      section.setAttribute('aria-label', t(...GROUPS[group]));
      const heading = make('div', 'command-palette-group-title', t(...GROUPS[group]));
      heading.setAttribute('aria-hidden', 'true');
      section.append(heading);
      for (const entry of items) {
        const row = make('div', 'command-palette-option');
        row.id = `commandPaletteOption-${results.length}`;
        row.dataset.paletteIndex = String(results.length);
        row.setAttribute('role', 'option');
        row.setAttribute('aria-selected', 'false');
        const body = make('span', 'command-palette-option-body');
        const line = make('span', 'command-palette-option-line');
        const parts = [];
        if (entry.id && entry.id !== entry.title) parts.push(['command-palette-id', entry.id]);
        parts.push(['command-palette-option-title', entry.title]);
        for (const [className, value] of parts) {
          const span = make('span', className);
          appendHighlighted(doc, span, value, query);
          line.append(span);
        }
        body.append(line);
        if (entry.details) {
          const detail = make('span', 'command-palette-option-details');
          appendHighlighted(doc, detail, entry.details.filter(Boolean).join(' · '), query);
          body.append(detail);
        }
        row.append(body);
        if (Object.hasOwn(STATUSES, entry.status)) {
          const badge = make('span', `task-status st-${entry.status}`, t(...STATUSES[entry.status]));
          row.append(badge, make('span', 'command-palette-progress', `${entry.progress}%`));
        }
        if (entry.shortcut) row.append(make('kbd', 'command-palette-key', entry.shortcut));
        section.append(row);
        rows.push(row);
        results.push(entry);
      }
      fragment.append(section);
    }
    list.replaceChildren(fragment);
    $('commandPaletteEmpty').hidden = Boolean(results.length);
    const retained = results.findIndex(entry => entry.key === previous);
    select(retained >= 0 ? retained : results.length ? 0 : -1);
    list.scrollTop = retained >= 0 ? scrollTop : 0;
    if (retained < 0 && preserve) rows[active]?.scrollIntoView({ block: 'nearest' });
  }

  function updateLabels() {
    const label = t('打开命令面板', 'Open command palette');
    launcher.title = label;
    launcher.setAttribute('aria-label', label);
    launcher.setAttribute('aria-keyshortcuts', apple ? 'Meta+K /' : 'Control+K /');
    $('commandPaletteKey').textContent = modifier;
    $('commandPaletteTitle').textContent = t('命令面板', 'Command palette');
    const searchLabel = t('搜索任务或命令…', 'Search tasks or commands…');
    input.placeholder = searchLabel;
    input.setAttribute('aria-label', searchLabel);
    list.setAttribute('aria-label', t('搜索结果', 'Search results'));
    $('commandPaletteEmpty').textContent = t('没有匹配结果', 'No results found');
    $('commandPaletteMove').textContent = t('选择', 'Select');
    $('commandPaletteRun').textContent = t('执行', 'Run');
    if ($('commandPalettePrefixesLabel')) $('commandPalettePrefixesLabel').textContent = t('前缀', 'Prefixes');
    $('commandPaletteClose').lastElementChild.textContent = t('关闭', 'Close');
    $('shortcutsTitle').textContent = t('快捷键速查', 'Keyboard shortcuts');
    $('shortcutsClose').textContent = t('关闭', 'Close');
    const sections = shortcutSections(modifier).map(([section, bindings]) => {
      const group = make('section', 'command-shortcuts-group');
      const definitions = make('dl', 'command-shortcuts-list');
      for (const [keys, description] of bindings) {
        const row = make('div', 'command-shortcuts-row');
        const term = make('dt');
        for (const key of keys) term.append(make('kbd', 'command-palette-key', key));
        row.append(term, make('dd', '', description));
        definitions.append(row);
      }
      group.append(make('h3', '', section), definitions);
      return group;
    });
    const columns = [sections.slice(0, 2), sections.slice(2)].map(groups => {
      const column = make('div', 'command-shortcuts-column');
      column.append(...groups);
      return column;
    });
    $('shortcutsContent').replaceChildren(...columns);
    if (dialog.open) render({ preserve: true });
  }

  function otherDialog(openDialog) {
    return [...doc.querySelectorAll('dialog[open]')].some(element => element !== openDialog);
  }

  function restoreFocus(element) {
    if (!origins.has(element)) return;
    const origin = origins.get(element);
    origins.delete(element);
    if (!otherDialog(element)) (origin?.isConnected ? origin : launcher).focus({ preventScroll: true });
  }

  function close(element) {
    element.close();
    restoreFocus(element);
  }

  function open(element, focus) {
    if (element.open || otherDialog(element)) return;
    actions.beforeOpen?.(element === dialog);
    origins.set(element, doc.activeElement);
    element.showModal();
    focus.focus({ preventScroll: true });
    pending = null;
  }

  function openPalette() {
    if (otherDialog(dialog)) return;
    input.value = '';
    render();
    open(dialog, input);
  }

  const openShortcuts = () => open(shortcuts, $('shortcutsClose'));
  registerCockpitCommands(registry, actions, openShortcuts);

  function run(index) {
    const key = results[index]?.key;
    const entry = entries().find(item => item.key === key);
    if (!entry) { render({ preserve: true }); return; }
    close(dialog);
    recent.record(entry.key);
    entry.run();
  }

  launcher.addEventListener('click', openPalette);
  $('commandPaletteClose').addEventListener('click', () => close(dialog));
  $('shortcutsClose').addEventListener('click', () => close(shortcuts));
  for (const element of [dialog, shortcuts]) {
    element.addEventListener('click', event => {
      if (event.target !== element || !element.open || otherDialog(element)) return;
      const rect = element.getBoundingClientRect?.();
      if (!rect) return;
      const inside = event.clientX >= rect.left && event.clientX <= rect.right
        && event.clientY >= rect.top && event.clientY <= rect.bottom;
      if (!inside) close(element);
    });
    element.addEventListener('cancel', event => {
      if (otherDialog(element)) return;
      event.preventDefault();
      close(element);
    });
    element.addEventListener('close', () => { if (!element.open) restoreFocus(element); });
  }
  input.addEventListener('input', event => { if (!event.isComposing) render(); });
  input.addEventListener('compositionend', () => render());
  list.addEventListener('pointerdown', event => {
    if (event.pointerType === 'mouse' && event.target.closest('[data-palette-index]')) event.preventDefault();
  });
  list.addEventListener('click', event => {
    const row = event.target.closest('[data-palette-index]');
    if (row) run(Number(row.dataset.paletteIndex));
  });

  doc.addEventListener('pointermove', event => {
    const moved = !pointer || pointer.x !== event.clientX || pointer.y !== event.clientY;
    pointer = { x: event.clientX, y: event.clientY };
    if (!dialog.open || !moved || event.pointerType === 'touch') return;
    const row = event.target.closest?.('[data-palette-index]');
    if (row && list.contains(row)) select(Number(row.dataset.paletteIndex));
  }, true);
  for (const type of ['focusin', 'compositionstart', 'pointerdown']) {
    doc.addEventListener(type, () => { pending = null; }, true);
  }
  doc.addEventListener('keydown', event => {
    const started = pending;
    pending = null;
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
    const key = event.key.toLowerCase();
    const modal = dialog.open ? dialog : shortcuts.open ? shortcuts : null;
    if (otherDialog(modal)) return;
    const toggle = key === 'k' && Boolean(event.ctrlKey) !== Boolean(event.metaKey) && !event.altKey && !event.shiftKey;
    function consume(action) {
      event.preventDefault();
      action();
    }
    if (modal && key === 'escape') { consume(() => close(modal)); return; }
    if (toggle && modal !== shortcuts) {
      if (!event.repeat) consume(() => dialog.open ? close(dialog) : openPalette());
      else event.preventDefault();
      return;
    }
    if (dialog.open && event.target === input) {
      const ctrl = event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey;
      const plain = !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey;
      const next = (plain && key === 'arrowdown') || (ctrl && key === 'n');
      const prev = (plain && key === 'arrowup') || (ctrl && key === 'p');
      if (next || prev) {
        consume(() => {
          if (rows.length) select((active + rows.length + (next ? 1 : -1)) % rows.length, true);
        });
      } else if (plain && key === 'enter') consume(() => { if (active >= 0) run(active); });
      return;
    }
    if (modal || event.ctrlKey || event.metaKey || event.altKey || isEditing(event)) return;
    if (event.repeat) { pending = started; return; }
    if (key === '/') consume(openPalette);
    else if (key === '?') consume(openShortcuts);
    else if (!event.shiftKey) {
      const view = VIEWS.find(([shortcut]) => shortcut === key)?.[1];
      if (view && started !== null && now() - started <= 800) consume(() => actions.navigate(view));
      else if (key === 'g') pending = now();
    }
  }, true);

  updateLabels();
  onLocaleChange(updateLabels);
  return { refresh() { if (dialog.open) render({ preserve: true }); } };
}
