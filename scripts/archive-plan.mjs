#!/usr/bin/env node
// 里程碑归档 CLI：node scripts/archive-plan.mjs [--plan plan/plan.md] [--milestones M1,M2] [--dry-run|--apply] [--keep-body] [--name <id>] [--json]
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  archivePlanMilestones,
  evaluateArchivableMilestones,
} from '../server/archive.mjs';
import { parseFrontMatter } from './validate-plan.mjs';

function getFlagValue(args, flag) {
  const idx = args.indexOf(flag);
  return idx >= 0 && args[idx + 1] && !args[idx + 1].startsWith('-') ? args[idx + 1] : null;
}

export function runArchiveCli(argv = process.argv.slice(2)) {
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log(`用法: node scripts/archive-plan.mjs [选项]

选项:
  --plan <path>            指定计划文件（默认 plan/plan.md）
  --milestones M1,M2       指定要归档的里程碑列表（默认自动挑选全部可归档早期阶段，保留最后阶段）
  --dry-run                仅预演校验并输出对比，不写入磁盘（默认行为）
  --apply                  正式执行归档并写回文件
  --keep-body              仅迁移 YAML 任务，不迁移正文小节和关联变更记录
  --no-prune-cross-deps    存在已完成跨阶段依赖时不自动裁剪（改为拒绝归档）
  --name <archiveName>     自定义归档文件名（不含或含 .md 后缀）
  --json                   以 JSON 格式输出结果`);
    return { exitCode: 0 };
  }

  const planArg = getFlagValue(argv, '--plan') || 'plan/plan.md';
  const planPath = resolve(planArg);
  const asJson = argv.includes('--json');
  const apply = argv.includes('--apply') && !argv.includes('--dry-run');
  const dryRun = !apply;
  const moveBodySections = !argv.includes('--keep-body');
  const pruneCompletedCrossDeps = !argv.includes('--no-prune-cross-deps');
  const archiveName = getFlagValue(argv, '--name') || '';
  const msArg = getFlagValue(argv, '--milestones');

  try {
    if (!existsSync(planPath)) {
      throw new Error(`找不到计划文件：${planArg}`);
    }
    const raw = readFileSync(planPath, 'utf8');
    const data = parseFrontMatter(raw);
    if (!data) throw new Error('计划文件缺少有效的 YAML front matter');

    let milestoneIds;
    if (msArg) {
      milestoneIds = msArg.split(',').map((s) => s.trim()).filter(Boolean);
    } else {
      const evaluated = evaluateArchivableMilestones(planPath, data);
      milestoneIds = evaluated.filter((m) => m.recommended).map((m) => m.id);
      if (!milestoneIds.length) {
        const payload = {
          ok: true,
          dryRun,
          noop: true,
          message: '当前没有符合安全归档条件的早期已完成里程碑（将保留最新活跃阶段）。',
          milestones: evaluated.map(({ id, name, doneCount, taskCount, eligible, recommended, reasons }) => ({
            id,
            name,
            doneCount,
            taskCount,
            eligible,
            recommended,
            reasons,
          })),
        };
        if (asJson) console.log(JSON.stringify(payload, null, 2));
        else console.log(`• ${payload.message}`);
        return { exitCode: 0, payload };
      }
    }

    const result = archivePlanMilestones(planPath, {
      milestoneIds,
      dryRun,
      archiveName,
      pruneCompletedCrossDeps,
      moveBodySections,
      sourcePlanLabel: planArg,
    });

    if (asJson) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      const modeTag = dryRun ? '[预演 Dry-Run]' : '[已归档]';
      console.log(`${modeTag} 目标归档文件: ${result.archiveFileName}`);
      console.log(`  - 归档里程碑 (${result.stats.archivedMilestoneCount}): ${result.milestoneIds.join(', ')}`);
      console.log(`  - 归档任务 (${result.stats.archivedTaskCount}): ${result.archivedTaskIds.join(', ')}`);
      console.log(
        `  - 活跃计划瘦身: ${result.stats.beforeBytes} B (${result.stats.beforeLines} 行) -> ${result.stats.afterBytes} B (${result.stats.afterLines} 行)，减少 ${result.stats.savedBytes} B`,
      );
      if (result.prunedDeps.length) {
        console.log(`  - 已裁剪已完成跨边界依赖边: ${result.prunedDeps.map((p) => `${p.taskId} <- [${p.removedDeps.join(', ')}]`).join('；')}`);
      }
      if (dryRun) {
        console.log('提示: 加 --apply 参数正式写入归档与精简后的计划。');
      }
    }
    return { exitCode: 0, payload: result };
  } catch (err) {
    const errPayload = {
      ok: false,
      code: err.code || 'ARCHIVE_FAILED',
      message: err.message,
      details: err.details || {},
    };
    if (asJson) console.error(JSON.stringify(errPayload, null, 2));
    else console.error(`✗ 归档失败: ${err.message}`);
    return { exitCode: 1, payload: errPayload };
  }
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const { exitCode } = runArchiveCli(process.argv.slice(2));
  if (exitCode !== 0) process.exit(exitCode);
}
