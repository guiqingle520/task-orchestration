import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { parseFrontMatter, serializePlanMarkdown, validate } from '../scripts/validate-plan.mjs';
import { atomicReplaceFile, withPlanLock } from './plan-lock.mjs';
import { normalizeCapacityConfig, writeCapacityConfig } from './capacity.mjs';

export class WorkspaceError extends Error {
  constructor(status, code, message, options) {
    super(message, options);
    this.status = status;
    this.code = code;
  }
}

export function resolveManagedRoot(env = process.env) {
  const configured = typeof env?.TASK_COCKPIT_HOME === 'string' ? env.TASK_COCKPIT_HOME.trim() : '';
  return resolve(configured || join(homedir(), '.task-cockpit'));
}

export function replaceAsciiQuotes(text) {
  let open = true;
  return String(text ?? '').replace(/"/g, () => {
    const ch = open ? '“' : '”';
    open = !open;
    return ch;
  });
}

export function sanitizeProjectName(rawName) {
  if (typeof rawName !== 'string') throw new WorkspaceError(400, 'INVALID_NAME', '项目名称必须为字符串');
  const cleaned = replaceAsciiQuotes(rawName.replace(/[\r\n]+/g, ' ')).replace(/\s+/g, ' ').trim();
  if (!cleaned || cleaned.length > 100) {
    throw new WorkspaceError(400, 'INVALID_NAME', '项目名称长度须在 1 至 100 个字符之间');
  }
  return cleaned;
}

export function buildManagedSlug(name, explicitSlug = '') {
  if (explicitSlug) {
    const slug = String(explicitSlug).trim();
    if (!/^[a-zA-Z0-9_-]{1,80}$/.test(slug)) {
      throw new WorkspaceError(400, 'INVALID_SLUG', '托管项目目录名仅支持 1-80 位字母、数字、下划线或连字符');
    }
    return slug;
  }
  const cleanName = sanitizeProjectName(name);
  const rawPrefix = cleanName
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase()
    .slice(0, 48);
  const prefix = rawPrefix || 'proj';
  const shortHash = createHash('sha256').update(cleanName).digest('hex').slice(0, 8);
  return `${prefix}-${shortHash}`;
}

function canonicalPath(targetPath) {
  const abs = resolve(targetPath);
  try {
    return realpathSync(abs);
  } catch (err) {
    if (err?.code !== 'ENOENT') throw err;
    const parent = dirname(abs);
    if (parent === abs) return abs;
    return join(canonicalPath(parent), basename(abs));
  }
}

function pathKey(targetPath) {
  const norm = canonicalPath(targetPath);
  return process.platform === 'win32' ? norm.toLowerCase() : norm;
}

export function assertInside(base, target, message = '计划文件必须位于项目目录内') {
  const normBase = canonicalPath(base);
  const normTarget = canonicalPath(target);
  const cmpBase = process.platform === 'win32' ? normBase.toLowerCase() : normBase;
  const cmpTarget = process.platform === 'win32' ? normTarget.toLowerCase() : normTarget;
  const rel = relative(cmpBase, cmpTarget);
  if (!rel || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    throw new WorkspaceError(400, 'PATH_OUTSIDE_ROOT', message);
  }
  return normTarget;
}

function validPlan(file) {
  if (!statSync(file).isFile()) throw new Error('计划路径不是普通文件');
  const data = parseFrontMatter(readFileSync(file, 'utf8'));
  if (!data) throw new Error('项目计划缺少 YAML front matter');
  const errors = validate(data);
  if (errors.length) throw new Error(errors.join('；'));
  return data;
}

export function scanOrphanManagedProjects({
  managedRoot = resolveManagedRoot(),
  registeredProjects = [],
} = {}) {
  const projectsDirRaw = join(resolve(managedRoot), 'projects');
  if (!existsSync(projectsDirRaw)) return [];
  let projectsDir;
  try {
    projectsDir = realpathSync(projectsDirRaw);
    if (!statSync(projectsDir).isDirectory()) return [];
  } catch {
    return [];
  }
  const registeredPlans = new Set();
  const registeredRoots = new Set();
  for (const proj of registeredProjects || []) {
    if (proj?.planPath) {
      try { registeredPlans.add(pathKey(proj.planPath)); } catch { /* ignore */ }
    }
    if (proj?.repoRoot) {
      try { registeredRoots.add(pathKey(proj.repoRoot)); } catch { /* ignore */ }
    }
  }
  const orphans = [];
  let entries = [];
  try {
    entries = readdirSync(projectsDir, { withFileTypes: true });
  } catch {
    return [];
  }
  for (const entry of entries) {
    if (!entry.name || entry.name.startsWith('.')) continue;
    const rawEntryDir = join(projectsDir, entry.name);
    try {
      const repoRoot = realpathSync(rawEntryDir);
      assertInside(projectsDir, repoRoot, '托管项目目录越界');
      if (!statSync(repoRoot).isDirectory()) continue;
      const rawPlan = join(repoRoot, 'plan', 'plan.md');
      if (!existsSync(rawPlan)) continue;
      const planPath = realpathSync(rawPlan);
      assertInside(repoRoot, planPath);
      if (registeredPlans.has(pathKey(planPath)) || registeredRoots.has(pathKey(repoRoot))) continue;
      const data = validPlan(planPath);
      const id = entry.name.replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80)
        || `proj-${createHash('sha256').update(repoRoot).digest('hex').slice(0, 8)}`;
      orphans.push({
        slug: entry.name,
        id,
        name: String(data.project || entry.name).slice(0, 100),
        repoRoot,
        planPath,
        milestoneCount: data.milestones.length,
        taskCount: data.tasks.length,
      });
    } catch {
      // 忽略损坏、无计划或越界的孤儿目录
    }
  }
  return orphans.sort((a, b) => a.slug.localeCompare(b.slug));
}

export function createWorkspaces(root, {
  configRoot = process.env.TASK_COCKPIT_HOME || root,
  defaultRepoRoot = process.env.TASK_COCKPIT_PROJECT_ROOT || root,
  managedRoot = null,
} = {}) {
  const defaultRoot = existsSync(defaultRepoRoot) ? realpathSync(defaultRepoRoot) : resolve(defaultRepoRoot);
  const configPath = join(configRoot, 'plan', 'workspaces.json');
  const defaultPlan = join(defaultRoot, 'plan', 'plan.md');
  const getManagedRoot = () => (managedRoot ? resolve(managedRoot) : resolveManagedRoot());
  const defaultName = () => {
    // 默认计划缺失或无法解析时不能让服务启动失败,该项目之后会被标记为不可用
    try { return parseFrontMatter(readFileSync(defaultPlan, 'utf8'))?.project || '默认项目'; } catch { return '默认项目'; }
  };
  const fallback = () => ({ default: 'default', projects: [{ id: 'default', name: defaultName(), repoRoot: defaultRoot, planPath: defaultPlan }] });
  function read() {
    if (!existsSync(configPath)) return fallback();
    const data = JSON.parse(readFileSync(configPath, 'utf8'));
    if (!data || !Array.isArray(data.projects) || !data.projects.some((item) => item.id === data.default)) throw new Error('工作区配置无效');
    return data;
  }
  function withRegistryLock(fn) {
    mkdirSync(dirname(configPath), { recursive: true });
    return withPlanLock(configPath, () => fn());
  }
  function get(id, data = read()) {
    const project = data.projects.find((item) => item.id === (id || data.default));
    if (!project) throw new Error('项目不存在');
    // 计划文件尚不存在时没有可读写内容,交给调用方报告“不可用”,不在这里抛错
    if (!existsSync(project.planPath)) return project;
    const canonicalRoot = realpathSync(project.repoRoot), canonicalPlan = realpathSync(project.planPath);
    const cmpRoot = process.platform === 'win32' ? canonicalRoot.toLowerCase() : canonicalRoot;
    const cmpPlan = process.platform === 'win32' ? canonicalPlan.toLowerCase() : canonicalPlan;
    const cmpStored = process.platform === 'win32' ? resolve(project.planPath).toLowerCase() : project.planPath;
    const rel = relative(cmpRoot, cmpPlan);
    if (!rel || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel) || cmpPlan !== cmpStored) throw new Error('项目路径已改变，请重新注册');
    return project;
  }
  function preflight(input) {
    if (typeof input?.repoRoot !== 'string' || !isAbsolute(input.repoRoot)) throw new Error('项目路径必须是绝对路径');
    const repoRoot = realpathSync(input.repoRoot);
    if (!statSync(repoRoot).isDirectory()) throw new Error('请选择项目文件夹');
    const folder = basename(repoRoot) || 'project';
    const hash = createHash('sha256').update(repoRoot);
    const id = folder.replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80)
      || 'project-' + hash.copy().digest('hex').slice(0, 8);
    const planDir = join(repoRoot, 'plan');
    const target = join(planDir, 'plan.md');
    try {
      if (lstatSync(planDir, { throwIfNoEntry: false })) {
        assertInside(repoRoot, realpathSync(planDir));
        if (!statSync(planDir).isDirectory()) throw new Error('plan 路径不是目录');
      }
      if (lstatSync(target, { throwIfNoEntry: false })) {
        const file = realpathSync(target);
        assertInside(repoRoot, file);
        return { state: 'valid', id, name: validPlan(file).project, repoRoot };
      }
    } catch (err) {
      return { state: 'invalid', message: '无法使用 plan/plan.md：' + err.message };
    }
    const template = readFileSync(join(root, 'plan', 'plan.template.md'), 'utf8');
    const defaults = parseFrontMatter(template);
    if (!defaults || validate(defaults).length) throw new Error('默认计划模板未通过校验，请检查 plan/plan.template.md');
    if (!/["\r\n]|\s+#/.test(folder)) defaults.project = folder;
    // Generate editable YAML from the template, keeping its Markdown instructions.
    const skeleton = template.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---(?=\r?\n|$)/, '---\nproject: template\n---');
    const preview = serializePlanMarkdown(defaults, skeleton);
    return { state: 'missing', id, name: folder.slice(0, 100), repoRoot, preview, previewId: hash.update('\0' + preview).digest('hex') };
  }

  function saveRegistry(registry) {
    mkdirSync(dirname(configPath), { recursive: true });
    atomicReplaceFile(configPath, JSON.stringify(registry, null, 2) + '\n', null, { mode: 0o600 });
  }

  function add(input) {
    const id = typeof input.id === 'string' ? input.id.trim() : '';
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    if (!/^[a-zA-Z0-9_-]{1,80}$/.test(id) || !name || name.length > 100) throw new Error('项目 ID 或名称无效');
    if ((!input.repoRoot && !input.planPath) || (input.repoRoot && !isAbsolute(input.repoRoot)) || (input.planPath && !isAbsolute(input.planPath))) throw new Error('项目路径必须是绝对路径');
    return withRegistryLock(() => {
      const registry = read();
      if (registry.projects.some((item) => item.id === id)) throw new Error('项目 ID 已存在');
      if (input.previewId !== undefined) {
        if (input.planPath) throw new Error('新计划仅支持默认计划路径');
        const check = preflight(input);
        if (check.state !== 'missing' || check.previewId !== input.previewId) throw new Error('计划或目录已变化，请重新检查');
        const dir = join(check.repoRoot, 'plan');
        const target = join(dir, 'plan.md');
        const targetKey = pathKey(target);
        if (registry.projects.some((item) => pathKey(item.planPath) === targetKey)) throw new Error('计划路径已注册');
        mkdirSync(dir, { recursive: true });
        assertInside(check.repoRoot, realpathSync(dir));
        // Exclusive create: another process may have saved a plan since the preview.
        writeFileSync(target, check.preview, { encoding: 'utf8', flag: 'wx' });
      }
      const file = realpathSync(input.planPath || join(input.repoRoot, 'plan', 'plan.md'));
      const repoRoot = realpathSync(input.repoRoot || (basename(dirname(file)) === 'plan' ? dirname(dirname(file)) : dirname(file)));
      assertInside(repoRoot, file);
      validPlan(file);
      const fileKey = pathKey(file);
      if (registry.projects.some((item) => pathKey(item.planPath) === fileKey)) throw new Error('计划路径已注册');
      const project = { id, name, repoRoot, planPath: file, registrationId: randomUUID() };
      registry.projects.push(project);
      saveRegistry(registry);
      return project;
    });
  }

  function createManaged({ name, slug: explicitSlug = '', markdown, calendar } = {}) {
    const cleanName = sanitizeProjectName(name);
    const slug = buildManagedSlug(cleanName, explicitSlug);
    if (typeof markdown !== 'string' || !markdown.trim()) {
      throw new WorkspaceError(400, 'INVALID_PLAN', '缺少有效的计划内容');
    }
    const parsed = parseFrontMatter(markdown);
    if (!parsed) throw new WorkspaceError(400, 'INVALID_PLAN', '计划内容缺少有效的 YAML front matter');
    const errs = validate(parsed);
    if (errs.length) throw new WorkspaceError(400, 'INVALID_PLAN', errs.join('；'));

    const normalizedCalendar = normalizeCapacityConfig(
      calendar !== undefined ? calendar : { hoursPerDay: 8, excludeWeekends: true, holidays: [], workdays: [], tasks: {} },
    );

    return withRegistryLock(() => {
      const registry = read();
      if (registry.projects.some((item) => item.id === slug)) {
        throw new WorkspaceError(409, 'PROJECT_EXISTS', '同名托管项目已存在，请更换项目名称');
      }
      const managedBase = getManagedRoot();
      const projectsDirRaw = join(managedBase, 'projects');
      mkdirSync(projectsDirRaw, { recursive: true });
      const projectsDir = realpathSync(projectsDirRaw);
      const targetDir = join(projectsDir, slug);
      assertInside(projectsDir, targetDir, '托管项目路径越界');

      let createdTargetDir = false;
      try {
        try {
          // 原子非递归抢占目标目录，避免覆盖已有托管项目
          mkdirSync(targetDir);
          createdTargetDir = true;
        } catch (err) {
          if (err?.code === 'EEXIST') {
            throw new WorkspaceError(409, 'PROJECT_EXISTS', '同名托管项目目录已存在，请更换项目名称');
          }
          throw err;
        }

        const canonicalTarget = realpathSync(targetDir);
        assertInside(projectsDir, canonicalTarget, '托管项目路径越界');
        const planDir = join(canonicalTarget, 'plan');
        mkdirSync(planDir);
        const planPathRaw = join(planDir, 'plan.md');
        assertInside(canonicalTarget, planPathRaw);
        writeFileSync(planPathRaw, markdown, { encoding: 'utf8', flag: 'wx' });
        const canonicalPlan = realpathSync(planPathRaw);
        assertInside(canonicalTarget, canonicalPlan);

        const project = {
          id: slug,
          name: cleanName,
          repoRoot: canonicalTarget,
          planPath: canonicalPlan,
          managed: true,
          registrationId: randomUUID(),
        };
        writeCapacityConfig(project, normalizedCalendar);

        const planKey = pathKey(canonicalPlan);
        if (registry.projects.some((item) => pathKey(item.planPath) === planKey)) {
          throw new WorkspaceError(409, 'PROJECT_EXISTS', '计划路径已注册');
        }
        registry.projects.push(project);
        saveRegistry(registry);
        return { project, planPath: canonicalPlan };
      } catch (err) {
        if (createdTargetDir) {
          try { rmSync(targetDir, { recursive: true, force: true }); } catch { /* 保留原始错误 */ }
        }
        throw err;
      }
    });
  }

  function scanOrphans() {
    let registeredProjects = [];
    try { registeredProjects = read().projects; } catch { registeredProjects = []; }
    return scanOrphanManagedProjects({ managedRoot: getManagedRoot(), registeredProjects });
  }

  function recoverManaged(slug) {
    const cleanSlug = typeof slug === 'string' ? slug.trim() : '';
    if (!cleanSlug || /[/\\]/.test(cleanSlug) || cleanSlug === '.' || cleanSlug === '..' || !/^[a-zA-Z0-9._-]{1,100}$/.test(cleanSlug)) {
      throw new WorkspaceError(400, 'INVALID_SLUG', '托管项目目录名无效');
    }
    return withRegistryLock(() => {
      const managedBase = getManagedRoot();
      const projectsDirRaw = join(managedBase, 'projects');
      if (!existsSync(projectsDirRaw)) throw new WorkspaceError(404, 'ORPHAN_NOT_FOUND', '未找到可恢复的托管项目');
      const projectsDir = realpathSync(projectsDirRaw);
      const rawDir = join(projectsDir, cleanSlug);
      if (!existsSync(rawDir)) throw new WorkspaceError(404, 'ORPHAN_NOT_FOUND', '未找到指定的托管项目目录');
      const repoRoot = realpathSync(rawDir);
      assertInside(projectsDir, repoRoot, '托管项目路径越界');
      if (!statSync(repoRoot).isDirectory()) throw new WorkspaceError(400, 'INVALID_ORPHAN', '托管项目路径不是目录');
      const rawPlan = join(repoRoot, 'plan', 'plan.md');
      if (!existsSync(rawPlan)) throw new WorkspaceError(404, 'PLAN_MISSING', '该托管项目缺少 plan/plan.md');
      const planPath = realpathSync(rawPlan);
      assertInside(repoRoot, planPath);
      const data = validPlan(planPath);

      const registry = read();
      const targetKey = pathKey(planPath);
      const existing = registry.projects.find((item) => pathKey(item.planPath) === targetKey);
      if (existing) return existing;

      const baseId = cleanSlug.replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80)
        || `proj-${createHash('sha256').update(repoRoot).digest('hex').slice(0, 8)}`;
      const id = registry.projects.some((item) => item.id === baseId)
        ? `${baseId.slice(0, 67)}-${randomUUID().slice(0, 12)}`
        : baseId;
      const project = {
        id,
        name: String(data.project || cleanSlug).slice(0, 100),
        repoRoot,
        planPath,
        managed: true,
        registrationId: randomUUID(),
      };
      registry.projects.push(project);
      saveRegistry(registry);
      return project;
    });
  }

  function remove(id) {
    const targetId = typeof id === 'string' ? id.trim() : '';
    if (!targetId) throw new Error('请提供要移除的项目 ID');
    return withRegistryLock(() => {
      const registry = read();
      const index = registry.projects.findIndex((item) => item.id === targetId);
      if (index < 0) throw new Error('项目不存在');
      if (registry.projects.length <= 1) throw new Error('至少保留一个工作区项目，无法移除最后一个项目');
      const [removed] = registry.projects.splice(index, 1);
      if (registry.default === targetId) registry.default = registry.projects[0].id;
      saveRegistry(registry);
      return { removed, default: registry.default, projects: registry.projects };
    });
  }

  function setDefault(id) {
    const targetId = typeof id === 'string' ? id.trim() : '';
    if (!targetId) throw new Error('请提供要设为默认的项目 ID');
    return withRegistryLock(() => {
      const registry = read();
      if (!registry.projects.some((item) => item.id === targetId)) throw new Error('项目不存在');
      registry.default = targetId;
      saveRegistry(registry);
      return { default: registry.default, projects: registry.projects };
    });
  }

  return { read, get, add, remove, setDefault, preflight, createManaged, scanOrphans, recoverManaged };
}

export function registerWorkspace(workspaces, repoRoot) {
  const check = workspaces.preflight({ repoRoot });
  if (check.state !== 'valid') return { projectId: null, registered: false };
  const planPath = realpathSync(join(check.repoRoot, 'plan', 'plan.md'));
  const targetKey = pathKey(planPath);
  const { projects } = workspaces.read();
  const existing = projects.find((project) => pathKey(project.planPath) === targetKey);
  if (existing) return { projectId: existing.id, registered: false };
  const id = projects.some((project) => project.id === check.id)
    ? `${check.id.slice(0, 67)}-${randomUUID().slice(0, 12)}`
    : check.id;
  try {
    const added = workspaces.add({ repoRoot: check.repoRoot, id, name: check.name });
    return { projectId: added.id, registered: true };
  } catch (err) {
    if (err?.message === '计划路径已注册') {
      const latest = workspaces.read().projects.find((project) => pathKey(project.planPath) === targetKey);
      if (latest) return { projectId: latest.id, registered: false };
    }
    throw err;
  }
}
