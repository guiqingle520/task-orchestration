import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDate, normalizePlan, parseFrontMatter, serializePlanMarkdown, validate } from '../scripts/validate-plan.mjs';
import { CapacityConfigError, normalizeCapacityConfig } from './capacity.mjs';
import { PlanLockError } from './plan-lock.mjs';
import { replaceAsciiQuotes, sanitizeProjectName, WorkspaceError } from './workspaces.mjs';
import { parseXlsxBuffer, XLSX_LIMITS, XlsxParseError } from './xlsx-parser.mjs';
import { createUpdateService, isValidSemver, UpdateServiceError } from './desktop-updater.mjs';

const MAX_PLAN_BODY = 1024 * 1024;
const CLEAN_DEFAULT_CALENDAR = Object.freeze({
  hoursPerDay: 8,
  excludeWeekends: true,
  holidays: [],
  workdays: [],
  tasks: {},
});

function addCalendarDays(dateStr, days) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

function loadTemplateSkeleton(root) {
  const templateFile = join(root, 'plan', 'plan.template.md');
  if (existsSync(templateFile)) {
    const template = readFileSync(templateFile, 'utf8');
    return template.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---(?=\r?\n|$)/, '---\nproject: template\n---');
  }
  return '---\nproject: template\n---\n\n# 计划说明\n\n';
}

function sanitizeYamlString(value, warnings, label) {
  if (typeof value !== 'string') return value;
  const hadQuote = value.includes('"');
  const hadBreak = /[\r\n]/.test(value);
  let out = value;
  if (hadBreak) out = out.replace(/[\r\n]+/g, ' ');
  if (hadQuote) out = replaceAsciiQuotes(out);
  out = out.trim();
  if (hadQuote || hadBreak) {
    warnings.push(`${label} 中的换行或英文双引号已规范化处理`);
  }
  return out;
}

function sanitizePlanInput(rawPlan, warnings) {
  const plan = structuredClone(rawPlan);
  if (typeof plan.project === 'string') {
    plan.project = sanitizeYamlString(plan.project, warnings, '项目名称');
  }
  if (Array.isArray(plan.milestones)) {
    for (const ms of plan.milestones) {
      if (!ms || typeof ms !== 'object') continue;
      if (typeof ms.id === 'string') ms.id = ms.id.trim();
      if (typeof ms.name === 'string') ms.name = sanitizeYamlString(ms.name, warnings, `里程碑 ${ms.id || ''}`.trim());
    }
  }
  if (Array.isArray(plan.tasks)) {
    for (const task of plan.tasks) {
      if (!task || typeof task !== 'object') continue;
      if (typeof task.id === 'string') task.id = task.id.trim();
      if (typeof task.title === 'string') task.title = sanitizeYamlString(task.title, warnings, `任务 ${task.id || ''}`.trim());
      if (typeof task.owner === 'string') task.owner = sanitizeYamlString(task.owner, warnings, `任务 ${task.id || ''} 负责人`.trim());
      if (typeof task.milestone === 'string') task.milestone = task.milestone.trim();
      if (Array.isArray(task.deps)) {
        task.deps = task.deps.map((dep) => (typeof dep === 'string' ? dep.trim() : dep));
      }
    }
  }
  return plan;
}

export function validatePlanRoundTrip(inputPlan, { root, calendar } = {}) {
  const warnings = [];
  const errors = [];
  if (!inputPlan || typeof inputPlan !== 'object' || Array.isArray(inputPlan)) {
    return { ok: false, valid: false, normalizedPlan: null, markdown: null, errors: ['计划数据必须是对象'], warnings };
  }

  let normalizedCalendar = normalizeCapacityConfig({ ...CLEAN_DEFAULT_CALENDAR });
  if (calendar !== undefined) {
    try {
      normalizedCalendar = normalizeCapacityConfig(calendar);
    } catch (err) {
      errors.push(err instanceof CapacityConfigError ? err.message : '工作日历配置无效');
    }
  }

  const sanitized = sanitizePlanInput(inputPlan, warnings);
  const candidate = {
    project: sanitized.project,
    milestones: sanitized.milestones,
    tasks: sanitized.tasks,
  };
  for (const key of Object.keys(sanitized)) {
    if (!['project', 'milestones', 'tasks'].includes(key)) {
      errors.push(`计划包含不支持的顶层字段：${key}`);
    }
  }

  const normalizedPlan = normalizePlan(candidate);
  const validationErrors = validate(normalizedPlan);
  errors.push(...validationErrors);

  let markdown = null;
  if (errors.length === 0) {
    try {
      const skeleton = loadTemplateSkeleton(root);
      markdown = serializePlanMarkdown(normalizedPlan, skeleton);
      const reparsed = parseFrontMatter(markdown);
      if (!reparsed) {
        errors.push('序列化后的计划无法重新解析');
      } else {
        const reparsedErrors = validate(reparsed);
        if (reparsedErrors.length) errors.push(...reparsedErrors);
      }
    } catch (err) {
      errors.push(err?.message || '计划序列化往返校验失败');
    }
  }

  const valid = errors.length === 0;
  return {
    ok: valid,
    valid,
    normalizedPlan,
    normalizedCalendar,
    markdown: valid ? markdown : null,
    errors,
    warnings,
  };
}

function buildBlankPlan(name, startDate) {
  const endDate = addCalendarDays(startDate, 2);
  const dueDate = addCalendarDays(startDate, 14);
  return {
    project: name,
    milestones: [
      { id: 'M1', name: '第一阶段', due: dueDate },
    ],
    tasks: [
      {
        id: 'T-1',
        title: '初始任务',
        owner: 'unassigned',
        milestone: 'M1',
        start: startDate,
        end: endDate,
        deps: [],
        status: 'todo',
        progress: 0,
        actualStart: null,
        actualEnd: null,
      },
    ],
  };
}

function sendRouteError(res, err, ctx) {
  if (err instanceof WorkspaceError) {
    return ctx.json(res, err.status, { ok: false, code: err.code, message: err.message });
  }
  if (err instanceof CapacityConfigError) {
    return ctx.json(res, 400, { ok: false, code: 'INVALID_CALENDAR', message: err.message });
  }
  if (err instanceof PlanLockError) {
    return ctx.planErrorResponse(res, err);
  }
  if (err instanceof XlsxParseError) {
    return ctx.json(res, err.status, { ok: false, code: err.code, message: err.message });
  }
  if (err instanceof UpdateServiceError) {
    return ctx.json(res, err.status, { ok: false, code: err.code, message: err.message });
  }
  return ctx.json(res, 400, { ok: false, message: err?.message || '请求失败' });
}

function resolveUpdater(ctx) {
  if (!ctx.updater) {
    ctx.updater = createUpdateService({ demoMode: Boolean(ctx.demoMode) });
  }
  return ctx.updater;
}

function extractImportFilename(url) {
  let decoded = '';
  const rawQuery = url.search ? url.search.slice(1) : '';
  let rawParam = null;
  for (const pair of rawQuery.split('&')) {
    if (!pair) continue;
    const eq = pair.indexOf('=');
    const key = eq === -1 ? pair : pair.slice(0, eq);
    if (key === 'filename') {
      rawParam = eq === -1 ? '' : pair.slice(eq + 1);
      break;
    }
  }
  if (rawParam !== null) {
    try {
      decoded = decodeURIComponent(rawParam.replaceAll('+', ' '));
    } catch {
      return 'upload.xlsx';
    }
  }
  const base = decoded.split(/[\\/]/).pop() || '';
  const clean = base.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 200);
  return clean || 'upload.xlsx';
}

export function withRawBody(req, res, maxBytes, handle) {
  let aborted = false;
  let size = 0;
  const chunks = [];

  const rejectOversize = () => {
    if (aborted) return;
    aborted = true;
    chunks.length = 0;
    req.pause();
    if (!res.writableEnded) {
      res.writeHead(413, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        connection: 'close',
      });
      res.end(
        JSON.stringify({
          ok: false,
          code: 'XLSX_LIMIT_EXCEEDED',
          message: `文件体积超过上限（最大 ${Math.round(maxBytes / (1024 * 1024))} MB）`,
        }),
        () => {
          req.destroy();
        },
      );
    } else {
      req.destroy();
    }
  };

  req.on('error', () => {
    aborted = true;
    chunks.length = 0;
  });

  if (req.headers['content-length'] !== undefined) {
    const declared = Number(String(req.headers['content-length']).trim());
    if (Number.isFinite(declared) && declared > maxBytes) {
      rejectOversize();
      return;
    }
  }

  req.on('data', (chunk) => {
    if (aborted) return;
    size += chunk.length;
    if (size > maxBytes) {
      rejectOversize();
      return;
    }
    chunks.push(chunk);
  });

  req.on('end', () => {
    if (aborted) return;
    handle(Buffer.concat(chunks, size));
  });
}

export function handleM32(req, res, url, ctx) {
  if (url.pathname === '/api/import/xlsx' && req.method === 'POST') {
    if (!/^application\/octet-stream(?:\s*;|$)/i.test(req.headers['content-type'] || '')) {
      ctx.json(res, 415, {
        ok: false,
        code: 'UNSUPPORTED_MEDIA_TYPE',
        message: '仅支持 application/octet-stream 二进制流上传 .xlsx 文件',
      });
      return true;
    }
    const filename = extractImportFilename(url);
    withRawBody(req, res, XLSX_LIMITS.maxRawBytes, (rawBuffer) => {
      void (async () => {
        try {
          const parsed = await parseXlsxBuffer(rawBuffer);
          if (res.writableEnded) return;
          ctx.json(res, 200, {
            ok: true,
            filename,
            sheetCount: parsed.sheetCount,
            sheets: parsed.sheets,
          });
        } catch (err) {
          if (res.writableEnded) return;
          if (err instanceof XlsxParseError) {
            ctx.json(res, err.status, { ok: false, code: err.code, message: err.message });
          } else {
            ctx.json(res, 500, { ok: false, code: 'XLSX_INTERNAL_ERROR', message: '工作簿解析失败' });
          }
        }
      })();
    });
    return true;
  }
  if (url.pathname === '/api/projects/create-managed' && req.method === 'POST') {
    ctx.withJsonBody(req, res, MAX_PLAN_BODY, (input) => {
      try {
        if (!input || typeof input !== 'object' || Array.isArray(input)) {
          return ctx.json(res, 400, { ok: false, code: 'INVALID_INPUT', message: '请求体必须是 JSON 对象' });
        }
        const dryRun = input.dryRun === true;
        if (ctx.demoMode && !dryRun) {
          return ctx.json(res, 403, { ok: false, code: 'DEMO_READ_ONLY', message: '演示沙盒模式不支持创建托管项目' });
        }
        const starter = input.starter === undefined ? 'blank' : input.starter;
        if (starter !== 'blank' && starter !== 'import') {
          return ctx.json(res, 400, { ok: false, code: 'INVALID_STARTER', message: '起盘方式仅支持 blank 或 import' });
        }
        const cleanName = sanitizeProjectName(input.name);
        let candidatePlan;
        if (starter === 'blank') {
          const startDate = input.startDate === undefined || input.startDate === '' ? ctx.dashboardToday() : input.startDate;
          if (!isDate(startDate)) {
            return ctx.json(res, 400, { ok: false, code: 'INVALID_START_DATE', message: 'startDate 必须是有效的 YYYY-MM-DD 日期' });
          }
          candidatePlan = buildBlankPlan(cleanName, startDate);
        } else {
          if (!input.initialPlan || typeof input.initialPlan !== 'object' || Array.isArray(input.initialPlan)) {
            return ctx.json(res, 400, { ok: false, code: 'INVALID_PLAN', message: 'import 模式必须提供 initialPlan 对象' });
          }
          candidatePlan = { ...input.initialPlan, project: cleanName };
        }

        const checked = validatePlanRoundTrip(candidatePlan, { root: ctx.root, calendar: input.calendar });
        if (dryRun) {
          return ctx.json(res, 200, {
            ok: checked.valid,
            valid: checked.valid,
            normalizedPlan: checked.normalizedPlan,
            errors: checked.errors,
            warnings: checked.warnings,
          });
        }
        if (!checked.valid) {
          return ctx.json(res, 400, {
            ok: false,
            valid: false,
            errors: checked.errors,
            warnings: checked.warnings,
            message: checked.errors.join('；'),
          });
        }
        const created = ctx.workspaces.createManaged({
          name: cleanName,
          slug: input.slug,
          markdown: checked.markdown,
          calendar: checked.normalizedCalendar,
        });
        ctx.watchProject(created.project);
        return ctx.json(res, 200, {
          ok: true,
          project: created.project,
          planPath: created.planPath,
          warnings: checked.warnings,
        });
      } catch (err) {
        return sendRouteError(res, err, ctx);
      }
    });
    return true;
  }

  if (url.pathname === '/api/plan/validate' && req.method === 'POST') {
    ctx.withJsonBody(req, res, MAX_PLAN_BODY, (input) => {
      try {
        if (!input || typeof input !== 'object' || Array.isArray(input)) {
          return ctx.json(res, 400, { ok: false, valid: false, normalizedPlan: null, errors: ['请求体必须是 JSON 对象'], warnings: [] });
        }
        const rawPlan = input.plan && typeof input.plan === 'object' && !Array.isArray(input.plan)
          ? input.plan
          : { project: input.project, milestones: input.milestones, tasks: input.tasks };
        const checked = validatePlanRoundTrip(rawPlan, { root: ctx.root, calendar: input.calendar });
        return ctx.json(res, 200, {
          ok: checked.valid,
          valid: checked.valid,
          normalizedPlan: checked.normalizedPlan,
          errors: checked.errors,
          warnings: checked.warnings,
        });
      } catch (err) {
        return sendRouteError(res, err, ctx);
      }
    });
    return true;
  }

  if (url.pathname === '/api/projects/orphans' && req.method === 'GET') {
    try {
      const orphans = ctx.workspaces.scanOrphans();
      ctx.json(res, 200, { ok: true, orphans });
    } catch (err) {
      sendRouteError(res, err, ctx);
    }
    return true;
  }

  if (url.pathname === '/api/projects/recover-managed' && req.method === 'POST') {
    ctx.withJsonBody(req, res, 16 * 1024, (input) => {
      try {
        if (ctx.demoMode) {
          return ctx.json(res, 403, { ok: false, code: 'DEMO_READ_ONLY', message: '演示沙盒模式不支持恢复托管项目' });
        }
        const project = ctx.workspaces.recoverManaged(input?.slug);
        ctx.watchProject(project);
        return ctx.json(res, 200, { ok: true, project });
      } catch (err) {
        return sendRouteError(res, err, ctx);
      }
    });
    return true;
  }

  if (url.pathname === '/api/update/status' && req.method === 'GET') {
    try {
      ctx.json(res, 200, resolveUpdater(ctx).getStatus());
    } catch (err) {
      sendRouteError(res, err, ctx);
    }
    return true;
  }

  if (url.pathname === '/api/update/check' && req.method === 'POST') {
    ctx.withJsonBody(req, res, 16 * 1024, (input) => {
      if (!input || typeof input !== 'object' || Array.isArray(input)) {
        return ctx.json(res, 400, { ok: false, code: 'INVALID_INPUT', message: '请求体必须是 JSON 对象' });
      }
      if (ctx.demoMode) {
        return ctx.json(res, 403, { ok: false, code: 'DEMO_READ_ONLY', message: '演示沙盒模式不支持检查或执行更新' });
      }
      void (async () => {
        try {
          const status = await resolveUpdater(ctx).checkNow();
          if (res.writableEnded) return;
          ctx.json(res, 200, status);
        } catch (err) {
          if (res.writableEnded) return;
          sendRouteError(res, err, ctx);
        }
      })();
    });
    return true;
  }

  if (url.pathname === '/api/update/dismiss' && req.method === 'POST') {
    ctx.withJsonBody(req, res, 16 * 1024, (input) => {
      try {
        if (!input || typeof input !== 'object' || Array.isArray(input)) {
          return ctx.json(res, 400, { ok: false, code: 'INVALID_INPUT', message: '请求体必须是 JSON 对象' });
        }
        if (ctx.demoMode) {
          return ctx.json(res, 403, { ok: false, code: 'DEMO_READ_ONLY', message: '演示沙盒模式不支持忽略版本提醒' });
        }
        const version = typeof input.version === 'string' ? input.version.trim() : '';
        if (!isValidSemver(version)) {
          return ctx.json(res, 400, { ok: false, code: 'INVALID_VERSION', message: '版本号格式无效，须符合 Semver 规范' });
        }
        const status = resolveUpdater(ctx).dismissVersion(version);
        return ctx.json(res, 200, status);
      } catch (err) {
        return sendRouteError(res, err, ctx);
      }
    });
    return true;
  }

  if (url.pathname === '/api/update/apply' && req.method === 'POST') {
    ctx.withJsonBody(req, res, 16 * 1024, (input) => {
      if (!input || typeof input !== 'object' || Array.isArray(input)) {
        return ctx.json(res, 400, { ok: false, code: 'INVALID_INPUT', message: '请求体必须是 JSON 对象' });
      }
      if (ctx.demoMode) {
        return ctx.json(res, 403, { ok: false, code: 'DEMO_READ_ONLY', message: '演示沙盒模式不支持检查或执行更新' });
      }
      const updater = resolveUpdater(ctx);
      const statusBefore = updater.getStatus();
      if (!statusBefore.managed) {
        return ctx.json(res, 409, {
          ok: false,
          code: 'MANUAL_UPGRADE_REQUIRED',
          message: '当前为非桌面托管启动，请在终端手动执行升级命令',
          installGuide: statusBefore.installGuide,
        });
      }
      void (async () => {
        try {
          const result = await updater.applyUpdate();
          if (res.writableEnded) return;
          ctx.broadcastUpdatePending?.({ targetVersion: result.targetVersion });
          ctx.json(res, 202, {
            ok: true,
            state: 'restarting',
            targetVersion: result.targetVersion,
          });
          ctx.requestRestartForUpdate?.();
        } catch (err) {
          if (res.writableEnded) return;
          if (err instanceof UpdateServiceError && err.code === 'MANUAL_UPGRADE_REQUIRED') {
            return ctx.json(res, err.status, {
              ok: false,
              code: err.code,
              message: err.message,
              installGuide: statusBefore.installGuide,
            });
          }
          sendRouteError(res, err, ctx);
        }
      })();
    });
    return true;
  }

  return false;
}
