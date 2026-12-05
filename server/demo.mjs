import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseFrontMatter, serializePlanMarkdown, validate } from '../scripts/validate-plan.mjs';
import { fromDay, toDay } from '../web/metrics.js';

function localToday() {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

function shiftDate(today, offsetDays) {
  return fromDay(toDay(today) + offsetDays);
}

export function normalizeDemoLang(lang) {
  const raw = String(lang || '').trim().toLowerCase();
  return raw === 'en' || raw.startsWith('en-') ? 'en' : 'zh';
}

export function buildDemoPrimaryPlan(today = localToday(), lang = 'zh') {
  const en = normalizeDemoLang(lang) === 'en';
  const d = (offset) => shiftDate(today, offset);
  const plan = en ? {
    project: 'AI SaaS 2.0 Launch',
    milestones: [
      { id: 'M1', name: 'Core Platform & Auth', due: d(-2) },
      { id: 'M2', name: 'HITL Queue & Billing Cutover', due: d(8) },
      { id: 'M3', name: 'Canary Rollout & Launch Review', due: d(15) },
    ],
    tasks: [
      { id: 'T-1', title: 'Multi-tenant data model & RBAC auth', owner: 'alice', milestone: 'M1', start: d(-7), end: d(-5), deps: [], status: 'done', progress: 100, actualStart: d(-7), actualEnd: d(-5) },
      { id: 'T-2', title: 'Real-time SSE event bus & change broadcast', owner: 'antigravity', milestone: 'M1', start: d(-6), end: d(-4), deps: [], status: 'done', progress: 100, actualStart: d(-6), actualEnd: d(-4) },
      { id: 'T-3', title: 'Concurrent claim lease locks & sidecar storage', owner: 'codex', milestone: 'M1', start: d(-4), end: d(-2), deps: ['T-1', 'T-2'], status: 'done', progress: 100, actualStart: d(-4), actualEnd: d(-2) },
      { id: 'T-4', title: 'Multi-project workspace registry & validation', owner: 'antigravity', milestone: 'M1', start: d(-4), end: d(-2), deps: ['T-2'], status: 'done', progress: 100, actualStart: d(-4), actualEnd: d(-2) },
      { id: 'T-5', title: 'HITL decision queue modal & top-bar HUD pill', owner: 'antigravity', milestone: 'M2', start: d(-2), end: d(2), deps: ['T-3', 'T-4'], status: 'doing', progress: 75, actualStart: d(-2), actualEnd: null },
      { id: 'T-6', title: 'OAuth 2.1 PKCE multi-region session layer', owner: 'claude-code', milestone: 'M2', start: d(-2), end: d(3), deps: ['T-1'], status: 'doing', progress: 55, actualStart: d(-2), actualEnd: null },
      { id: 'T-7', title: 'Drop legacy v1_tokens table & switch webhook signing', owner: 'codex', milestone: 'M2', start: d(-1), end: d(2), deps: ['T-3'], status: 'blocked', progress: 30, actualStart: d(-1), actualEnd: null },
      { id: 'T-8', title: 'Billing ledger reconciliation & quota rate limits', owner: 'alice', milestone: 'M2', start: d(-1), end: d(4), deps: ['T-3'], status: 'doing', progress: 40, actualStart: d(-1), actualEnd: null },
      { id: 'T-9', title: 'CLI --demo sandbox & sanitized offline HTML tests', owner: 'bob', milestone: 'M2', start: d(1), end: d(4), deps: ['T-4'], status: 'todo', progress: 0, actualStart: null, actualEnd: null },
      { id: 'T-10', title: 'Canary load test & cross-region latency baseline', owner: 'bob', milestone: 'M2', start: d(6), end: d(8), deps: ['T-5', 'T-6', 'T-7'], status: 'todo', progress: 0, actualStart: null, actualEnd: null },
      { id: 'T-11', title: 'Pre-launch security audit & rollback drill', owner: 'alice', milestone: 'M3', start: d(9), end: d(11), deps: ['T-8', 'T-10'], status: 'todo', progress: 0, actualStart: null, actualEnd: null },
      { id: 'T-12', title: 'Release v2.0.0 & publish bilingual docs', owner: 'antigravity', milestone: 'M3', start: d(12), end: d(13), deps: ['T-9', 'T-11'], status: 'todo', progress: 0, actualStart: null, actualEnd: null },
      { id: 'T-13', title: 'Week-1 production monitoring & post-launch archive', owner: 'bob', milestone: 'M3', start: d(14), end: d(15), deps: ['T-12'], status: 'todo', progress: 0, actualStart: null, actualEnd: null },
    ],
  } : {
    project: 'AI SaaS 2.0 Launch',
    milestones: [
      { id: 'M1', name: '核心底座与鉴权', due: d(-2) },
      { id: 'M2', name: 'HITL 协同与计费重构', due: d(8) },
      { id: 'M3', name: '灰度发布与上线复盘', due: d(15) },
    ],
    tasks: [
      { id: 'T-1', title: '完成多租户模型与 RBAC 鉴权', owner: 'alice', milestone: 'M1', start: d(-7), end: d(-5), deps: [], status: 'done', progress: 100, actualStart: d(-7), actualEnd: d(-5) },
      { id: 'T-2', title: '搭建实时 SSE 事件总线', owner: 'antigravity', milestone: 'M1', start: d(-6), end: d(-4), deps: [], status: 'done', progress: 100, actualStart: d(-6), actualEnd: d(-4) },
      { id: 'T-3', title: '实现任务并发租约锁与侧车存储', owner: 'codex', milestone: 'M1', start: d(-4), end: d(-2), deps: ['T-1', 'T-2'], status: 'done', progress: 100, actualStart: d(-4), actualEnd: d(-2) },
      { id: 'T-4', title: '接入工作区多项目注册与校验', owner: 'antigravity', milestone: 'M1', start: d(-4), end: d(-2), deps: ['T-2'], status: 'done', progress: 100, actualStart: d(-4), actualEnd: d(-2) },
      { id: 'T-5', title: '实现 HITL 人类决策队列与 HUD 弹窗', owner: 'antigravity', milestone: 'M2', start: d(-2), end: d(2), deps: ['T-3', 'T-4'], status: 'doing', progress: 75, actualStart: d(-2), actualEnd: null },
      { id: 'T-6', title: 'OAuth 2.1 PKCE 多区域会话层改造', owner: 'claude-code', milestone: 'M2', start: d(-2), end: d(3), deps: ['T-1'], status: 'doing', progress: 55, actualStart: d(-2), actualEnd: null },
      { id: 'T-7', title: '清理 v1_tokens 旧表并切换 Webhook 验签', owner: 'codex', milestone: 'M2', start: d(-1), end: d(2), deps: ['T-3'], status: 'blocked', progress: 30, actualStart: d(-1), actualEnd: null },
      { id: 'T-8', title: '计费账单对账与用量配额限流', owner: 'alice', milestone: 'M2', start: d(-1), end: d(4), deps: ['T-3'], status: 'doing', progress: 40, actualStart: d(-1), actualEnd: null },
      { id: 'T-9', title: 'CLI --demo 沙盒与离线导出脱敏测试', owner: 'bob', milestone: 'M2', start: d(1), end: d(4), deps: ['T-4'], status: 'todo', progress: 0, actualStart: null, actualEnd: null },
      { id: 'T-10', title: '灰度环境压测与跨区域延迟基线', owner: 'bob', milestone: 'M2', start: d(6), end: d(8), deps: ['T-5', 'T-6', 'T-7'], status: 'todo', progress: 0, actualStart: null, actualEnd: null },
      { id: 'T-11', title: '全量发布前安全审计与回滚演练', owner: 'alice', milestone: 'M3', start: d(9), end: d(11), deps: ['T-8', 'T-10'], status: 'todo', progress: 0, actualStart: null, actualEnd: null },
      { id: 'T-12', title: '发布 v2.0.0 与双语文档上线', owner: 'antigravity', milestone: 'M3', start: d(12), end: d(13), deps: ['T-9', 'T-11'], status: 'todo', progress: 0, actualStart: null, actualEnd: null },
      { id: 'T-13', title: '线上首周监控巡检与复盘归档', owner: 'bob', milestone: 'M3', start: d(14), end: d(15), deps: ['T-12'], status: 'todo', progress: 0, actualStart: null, actualEnd: null },
    ],
  };
  const body = en
    ? `---\nproject: ${plan.project}\n---\n\n# Plan Notes\n\nInteractive demo sandbox project (AI SaaS 2.0 Launch). All dates are shifted dynamically relative to today.\n\n| Task | Acceptance Criteria |\n|---|---|\n| T-5 | Top-bar HUD pill, pinned Today Actions card, structured HITL modal, and MCP live payload verified end-to-end |\n| T-6 | PKCE callback & revocation integration tests pass after multi-region session architecture choice |\n| T-7 | Webhook signing cutover and rollback script verified after high-risk table drop approval |\n| T-9 | --demo sandbox cleans up temp files on exit and sanitized offline HTML leaks no private notes |\n`
    : `---\nproject: ${plan.project}\n---\n\n# 计划说明\n\n演示沙盒示例项目（AI SaaS 2.0 Launch），所有日期均相对于启动当天动态生成。\n\n| 任务 | 验收标准 |\n|---|---|\n| T-5 | 顶栏 HUD、今日行动置顶、结构化裁决弹窗与 MCP 实时回传全链路联调通过 |\n| T-6 | 多区域 OAuth 会话选型确认后完成 PKCE 回调与吊销集成测试 |\n| T-7 | 高危迁表审批通过后完成 Webhook 验签切换与回滚脚本校验 |\n| T-9 | --demo 沙盒退出自动清理临时目录且离线 HTML 脱敏导出无泄漏 |\n`;
  const markdown = serializePlanMarkdown(plan, body);
  const errors = validate(parseFrontMatter(markdown));
  if (errors.length) throw new Error(`Demo primary plan invalid: ${errors.join('; ')}`);
  return { plan, markdown, body };
}

function buildSecondaryPlan(today, lang = 'zh') {
  const en = normalizeDemoLang(lang) === 'en';
  const d = (offset) => shiftDate(today, offset);
  const plan = en ? {
    project: 'Mobile SDK v3',
    milestones: [
      { id: 'M1', name: 'SDK Core Refactor', due: d(4) },
      { id: 'M2', name: 'iOS & Android Release', due: d(12) },
    ],
    tasks: [
      { id: 'T-1', title: 'Align iOS & Android auth SDK protocol', owner: 'alice', milestone: 'M1', start: d(-5), end: d(-3), deps: [], status: 'done', progress: 100, actualStart: d(-5), actualEnd: d(-3) },
      { id: 'T-2', title: 'Integrate OAuth PKCE mobile client adapter', owner: 'claude-code', milestone: 'M1', start: d(-1), end: d(3), deps: ['T-1'], status: 'doing', progress: 50, actualStart: d(-1), actualEnd: null },
      { id: 'T-3', title: 'Offline queue resume & local encryption', owner: 'bob', milestone: 'M1', start: d(1), end: d(4), deps: ['T-1'], status: 'todo', progress: 0, actualStart: null, actualEnd: null },
      { id: 'T-4', title: 'Cross-platform benchmark & flaky-network suite', owner: 'alice', milestone: 'M2', start: d(5), end: d(8), deps: ['T-2', 'T-3'], status: 'todo', progress: 0, actualStart: null, actualEnd: null },
      { id: 'T-5', title: 'Publish CocoaPods & Maven artifacts', owner: 'bob', milestone: 'M2', start: d(9), end: d(12), deps: ['T-4'], status: 'todo', progress: 0, actualStart: null, actualEnd: null },
    ],
  } : {
    project: 'Mobile SDK v3',
    milestones: [
      { id: 'M1', name: 'SDK 核心重构', due: d(4) },
      { id: 'M2', name: '双端制品发布', due: d(12) },
    ],
    tasks: [
      { id: 'T-1', title: 'iOS/Android 鉴权 SDK 协议对齐', owner: 'alice', milestone: 'M1', start: d(-5), end: d(-3), deps: [], status: 'done', progress: 100, actualStart: d(-5), actualEnd: d(-3) },
      { id: 'T-2', title: '接入 OAuth PKCE 移动客户端适配器', owner: 'claude-code', milestone: 'M1', start: d(-1), end: d(3), deps: ['T-1'], status: 'doing', progress: 50, actualStart: d(-1), actualEnd: null },
      { id: 'T-3', title: '离线队列断点续传与本地加密', owner: 'bob', milestone: 'M1', start: d(1), end: d(4), deps: ['T-1'], status: 'todo', progress: 0, actualStart: null, actualEnd: null },
      { id: 'T-4', title: '双端性能基准与弱网测试', owner: 'alice', milestone: 'M2', start: d(5), end: d(8), deps: ['T-2', 'T-3'], status: 'todo', progress: 0, actualStart: null, actualEnd: null },
      { id: 'T-5', title: '发布 CocoaPods 与 Maven 制品', owner: 'bob', milestone: 'M2', start: d(9), end: d(12), deps: ['T-4'], status: 'todo', progress: 0, actualStart: null, actualEnd: null },
    ],
  };
  const notes = en
    ? `---\nproject: ${plan.project}\n---\n\n# Plan Notes\n\nSecondary demo sandbox project (Mobile SDK v3) showcasing portfolio health and cross-project collision alerts.\n`
    : `---\nproject: ${plan.project}\n---\n\n# 计划说明\n\n演示沙盒副项目（Mobile SDK v3），用于展示跨项目总览与人员并发撞车预警。\n`;
  const markdown = serializePlanMarkdown(plan, notes);
  const errors = validate(parseFrontMatter(markdown));
  if (errors.length) throw new Error(`Demo secondary plan invalid: ${errors.join('; ')}`);
  return { plan, markdown };
}

function seedPrimaryClaims(now, lang = 'zh') {
  const en = normalizeDemoLang(lang) === 'en';
  const iso = (offsetMs) => new Date(now + offsetMs).toISOString();
  const claims = {
    'T-6': {
      taskId: 'T-6',
      leaseId: '11111111-1111-4111-8111-111111111106',
      actor: 'claude-code',
      actorKind: 'agent',
      ownerSnapshot: 'claude-code',
      claimedAt: iso(-42 * 60_000),
      ttlMinutes: 30,
      heartbeatAt: iso(-6 * 60_000),
      expiresAt: iso(24 * 60_000),
      note: en
        ? 'Implementing OAuth PKCE callback & multi-region session layer; paused for DEC-1 architecture choice'
        : '正在实现 OAuth PKCE 回调与多区域会话层，等待 DEC-1 架构选型裁决',
    },
    'T-5': {
      taskId: 'T-5',
      leaseId: '11111111-1111-4111-8111-111111111105',
      actor: 'antigravity',
      actorKind: 'agent',
      ownerSnapshot: 'antigravity',
      claimedAt: iso(-35 * 60_000),
      ttlMinutes: 30,
      heartbeatAt: iso(-11 * 60_000),
      expiresAt: iso(19 * 60_000),
      note: en
        ? 'Wired HITL top-bar HUD pill & SSE live alerts; polishing dual-theme visual states'
        : '已完成 HITL 顶栏胶囊与 SSE 实时推送联调，正在核验双主题细节',
    },
    'T-7': {
      taskId: 'T-7',
      leaseId: '11111111-1111-4111-8111-111111111107',
      actor: 'codex',
      actorKind: 'agent',
      ownerSnapshot: 'codex',
      claimedAt: iso(-74 * 60_000),
      ttlMinutes: 30,
      heartbeatAt: iso(-44 * 60_000),
      expiresAt: iso(-14 * 60_000),
      note: en
        ? 'Drafted v1_tokens migration SQL; waiting on DEC-2 high-risk approval (lease expired, safe to take over)'
        : '已完成 v1_tokens 迁移脚本草案，等待 DEC-2 高危变更审批（租约已超时，可接管）',
    },
  };
  return {
    version: 1,
    roster: [
      { id: 'alice', label: 'Alice', kind: 'human', defaultTtlMinutes: 480 },
      { id: 'bob', label: 'Bob', kind: 'human', defaultTtlMinutes: 480 },
      { id: 'claude-code', label: 'claude-code', kind: 'agent', defaultTtlMinutes: 30 },
      { id: 'antigravity', label: 'antigravity', kind: 'agent', defaultTtlMinutes: 30 },
      { id: 'codex', label: 'codex', kind: 'agent', defaultTtlMinutes: 30 },
    ],
    claims,
    activityLog: [
      { id: '22222222-2222-4222-8222-222222222201', at: iso(-74 * 60_000), type: 'claim', taskId: 'T-7', actor: 'codex', leaseId: claims['T-7'].leaseId },
      { id: '22222222-2222-4222-8222-222222222202', at: iso(-42 * 60_000), type: 'claim', taskId: 'T-6', actor: 'claude-code', leaseId: claims['T-6'].leaseId },
      { id: '22222222-2222-4222-8222-222222222203', at: iso(-35 * 60_000), type: 'claim', taskId: 'T-5', actor: 'antigravity', leaseId: claims['T-5'].leaseId },
    ],
    auditLog: [],
  };
}

function seedPrimaryDecisions(now, lang = 'zh') {
  const en = normalizeDemoLang(lang) === 'en';
  const iso = (offsetMs) => new Date(now + offsetMs).toISOString();
  return {
    version: 1,
    nextSeq: 4,
    decisions: en ? [
      {
        id: 'DEC-1',
        taskId: 'T-6',
        actor: 'claude-code',
        kind: 'choice',
        risk: 'normal',
        question: 'Which architecture should we use for multi-region OAuth session storage?',
        context: 'Primary DB is in us-east while APAC and EU edge nodes require sub-10ms verification and instant token revocation. Select the rollout strategy.',
        options: [
          { id: 'opt-jwt', label: 'Stateless short-lived JWT + Refresh rotation', desc: 'Zero cross-region cache dependency, up to 5-min revocation window.' },
          { id: 'opt-redis', label: 'Global Redis session store + read replicas', desc: 'Instant force-logout and session audit, adds cross-region replica ops.' },
          { id: 'opt-hybrid', label: 'Edge JWT + Bloom revocation broadcast (Recommended)', desc: '0ms local verification with <3s global ban propagation; isolated to auth middleware.' },
        ],
        filesTouched: ['server/auth/session.mjs', 'server/auth/oauth.mjs', 'docs/AUTH_ADR.md'],
        blocking: true,
        status: 'pending',
        selectedOption: null,
        humanNote: '',
        resolvedBy: null,
        createdAt: iso(-12 * 60_000),
        resolvedAt: null,
      },
      {
        id: 'DEC-2',
        taskId: 'T-7',
        actor: 'codex',
        kind: 'approval',
        risk: 'high',
        question: 'Approve dropping legacy v1_tokens table and cutting over webhook signature verification?',
        context: 'Telemetry shows ~0.3% of legacy SDK traffic still sent v1_tokens over the past 7 days. Direct DROP TABLE is irreversible — approve migration policy.',
        options: [
          { id: 'opt-shadow-14d', label: 'Shadow dual-write for 14 days before drop (Safer)', desc: 'Keep read-only archive and log deprecation alerts to avoid breaking legacy clients.' },
          { id: 'opt-backup-drop', label: 'Cold backup then execute DROP TABLE immediately', desc: 'Clears tech debt right away, but legacy SDK calls immediately receive HTTP 401.' },
        ],
        filesTouched: ['migrations/012_drop_v1_tokens.sql', 'server/billing/webhook.mjs'],
        blocking: true,
        status: 'pending',
        selectedOption: null,
        humanNote: '',
        resolvedBy: null,
        createdAt: iso(-26 * 60_000),
        resolvedAt: null,
      },
      {
        id: 'DEC-3',
        taskId: 'T-4',
        actor: 'antigravity',
        kind: 'choice',
        risk: 'normal',
        question: 'How should open cockpit tabs sync when the workspace registry changes?',
        context: 'Ensure CLI and browser project switches stay consistent across all open tabs.',
        options: [
          { id: 'opt-sse', label: 'Broadcast refresh over existing /api/events SSE stream', desc: 'Zero extra connections; unified with plan change listeners.' },
          { id: 'opt-poll', label: 'Poll /api/projects every 10 seconds', desc: 'Simplest implementation, up to 10s propagation lag.' },
        ],
        filesTouched: ['server/workspaces.mjs', 'server/server.mjs'],
        blocking: true,
        status: 'approved',
        selectedOption: 'opt-sse',
        humanNote: 'Reuse SSE stream and keep 2.5s debounce after local writes.',
        resolvedBy: 'alice',
        createdAt: iso(-110 * 60_000),
        resolvedAt: iso(-90 * 60_000),
      },
    ] : [
      {
        id: 'DEC-1',
        taskId: 'T-6',
        actor: 'claude-code',
        kind: 'choice',
        risk: 'normal',
        question: '多区域 OAuth 会话存储应采用哪种架构方案？',
        context: '主库位于 us-east，亚太与欧洲边缘节点需要毫秒级鉴权与即时吊销能力。请权衡延迟、复杂度与一致性要求后选定落地方案。',
        options: [
          { id: 'opt-jwt', label: '无状态短效 JWT + Refresh 轮换', desc: '零跨区缓存依赖，但吊销存在最多 5 分钟窗口延迟。' },
          { id: 'opt-redis', label: '全局 Redis 中心会话 + 只读副本', desc: '支持秒级强制登出与会话审计，需维护跨区副本同步。' },
          { id: 'opt-hybrid', label: '边缘 JWT + 黑名单布隆广播（推荐）', desc: '兼顾本地 0ms 验签与 3 秒内全网封禁，改动集中于 auth 中间件。' },
        ],
        filesTouched: ['server/auth/session.mjs', 'server/auth/oauth.mjs', 'docs/AUTH_ADR.md'],
        blocking: true,
        status: 'pending',
        selectedOption: null,
        humanNote: '',
        resolvedBy: null,
        createdAt: iso(-12 * 60_000),
        resolvedAt: null,
      },
      {
        id: 'DEC-2',
        taskId: 'T-7',
        actor: 'codex',
        kind: 'approval',
        risk: 'high',
        question: '是否批准删除旧版 v1_tokens 数据表并切换计费 Webhook 验签？',
        context: '监控显示近 7 天仍有约 0.3% 的遗留 SDK 携带 v1_tokens；直接 DROP TABLE 属于不可逆高危变更，请审批执行策略。',
        options: [
          { id: 'opt-shadow-14d', label: '先双写观测 14 天再物理删表（稳妥）', desc: '保留旧表只读归档并记录告警日志，避免灰度期间老客户端中断。' },
          { id: 'opt-backup-drop', label: '冷备导出后立即执行 DROP TABLE', desc: '彻底消除技术债，但旧版本 SDK 请求将立即返回 401。' },
        ],
        filesTouched: ['migrations/012_drop_v1_tokens.sql', 'server/billing/webhook.mjs'],
        blocking: true,
        status: 'pending',
        selectedOption: null,
        humanNote: '',
        resolvedBy: null,
        createdAt: iso(-26 * 60_000),
        resolvedAt: null,
      },
      {
        id: 'DEC-3',
        taskId: 'T-4',
        actor: 'antigravity',
        kind: 'choice',
        risk: 'normal',
        question: '多项目注册表变更后如何同步所有已打开驾驶舱页签？',
        context: '需要确保 CLI 与前端切换项目时，工作区列表与事件监听保持一致。',
        options: [
          { id: 'opt-sse', label: '复用 /api/events SSE 通道广播刷新', desc: '零额外连接开销，与现有计划变更监听统一。' },
          { id: 'opt-poll', label: '前端每 10 秒轮询 /api/projects', desc: '实现最简单，但跨页签存在最高 10 秒感知延迟。' },
        ],
        filesTouched: ['server/workspaces.mjs', 'server/server.mjs'],
        blocking: true,
        status: 'approved',
        selectedOption: 'opt-sse',
        humanNote: '复用现有 SSE 通道并在本地写入后保留 2.5 秒防抖抑制。',
        resolvedBy: 'alice',
        createdAt: iso(-110 * 60_000),
        resolvedAt: iso(-90 * 60_000),
      },
    ],
    auditLog: [
      { id: '33333333-3333-4333-8333-333333333301', at: iso(-110 * 60_000), type: 'requested', decisionId: 'DEC-3', taskId: 'T-4', actor: 'antigravity', risk: 'normal' },
      { id: '33333333-3333-4333-8333-333333333302', at: iso(-90 * 60_000), type: 'resolved', decisionId: 'DEC-3', taskId: 'T-4', resolution: 'approved', selectedOption: 'opt-sse', resolvedBy: 'alice' },
      { id: '33333333-3333-4333-8333-333333333303', at: iso(-26 * 60_000), type: 'requested', decisionId: 'DEC-2', taskId: 'T-7', actor: 'codex', risk: 'high' },
      { id: '33333333-3333-4333-8333-333333333304', at: iso(-12 * 60_000), type: 'requested', decisionId: 'DEC-1', taskId: 'T-6', actor: 'claude-code', risk: 'normal' },
    ],
  };
}

function seedPrimaryGitHistory(repoRoot, { plan, body, finalMarkdown }, today, lang = 'zh') {
  const en = normalizeDemoLang(lang) === 'en';
  try {
    const git = (args, dateStr) => execFileSync(
      'git',
      ['-c', 'user.name=alice', '-c', 'user.email=alice@example.com', '-c', 'commit.gpgSign=false', '-c', 'core.autocrlf=false', ...args],
      { cwd: repoRoot, stdio: 'ignore', env: { ...process.env, GIT_AUTHOR_DATE: dateStr, GIT_COMMITTER_DATE: dateStr } },
    );
    const snapshot = (edits) => {
      const copy = structuredClone(plan);
      for (const task of copy.tasks) {
        const patch = edits[task.id];
        if (patch) Object.assign(task, patch);
        else Object.assign(task, { status: 'todo', progress: 0, actualStart: null, actualEnd: null });
      }
      return serializePlanMarkdown(copy, body);
    };
    const d = (offset) => shiftDate(today, offset);
    const commitAt = (offset, msg, md, isNew = false) => {
      writeFileSync(join(repoRoot, 'plan', 'plan.md'), md, 'utf8');
      const ts = `${d(offset)}T18:00:00+08:00`;
      if (isNew) git(['add', 'plan/plan.md', '.gitignore'], ts);
      git(['commit', isNew ? '-qm' : '-qam', msg], ts);
    };

    writeFileSync(join(repoRoot, '.gitignore'), 'plan/claims.json\nplan/decisions.json\nplan/owners.json\nplan/capacity.json\n', 'utf8');
    git(['init', '-q'], `${d(-7)}T09:00:00+08:00`);
    commitAt(-7, en ? 'chore(plan): initialize AI SaaS 2.0 launch plan' : '建立 AI SaaS 2.0 初始计划', snapshot({}), true);
    commitAt(-4, 'done T-1 T-2', snapshot({
      'T-1': { status: 'done', progress: 100, actualStart: d(-7), actualEnd: d(-5) },
      'T-2': { status: 'done', progress: 100, actualStart: d(-6), actualEnd: d(-4) },
    }));
    commitAt(-2, 'done T-3 T-4 · T-5 40%', snapshot({
      'T-1': { status: 'done', progress: 100, actualStart: d(-7), actualEnd: d(-5) },
      'T-2': { status: 'done', progress: 100, actualStart: d(-6), actualEnd: d(-4) },
      'T-3': { status: 'done', progress: 100, actualStart: d(-4), actualEnd: d(-2) },
      'T-4': { status: 'done', progress: 100, actualStart: d(-4), actualEnd: d(-2) },
      'T-5': { status: 'doing', progress: 40, actualStart: d(-2), actualEnd: null },
      'T-6': { status: 'doing', progress: 25, actualStart: d(-2), actualEnd: null },
    }));
    commitAt(0, 'T-5 75% · T-6 55% · blocked T-7', finalMarkdown);
  } catch {
    // Git 不可用时静默降级，确保当前 plan/plan.md 完整可用
    writeFileSync(join(repoRoot, 'plan', 'plan.md'), finalMarkdown, 'utf8');
  }
}

export function createDemoSandbox({ today = localToday(), now = Date.now(), initGit = true, lang = 'zh' } = {}) {
  const demoLang = normalizeDemoLang(lang);
  const en = demoLang === 'en';
  const rootDir = realpathSync(mkdtempSync(join(tmpdir(), 'task-cockpit-demo-')));
  const homeDir = join(rootDir, 'home');
  const homePlanDir = join(homeDir, 'plan');
  const primaryDir = join(rootDir, 'ai-saas-launch');
  const secondaryDir = join(rootDir, 'mobile-sdk-v3');

  mkdirSync(homePlanDir, { recursive: true });
  mkdirSync(join(primaryDir, 'plan'), { recursive: true });
  mkdirSync(join(secondaryDir, 'plan'), { recursive: true });

  const primaryRepoRoot = realpathSync(primaryDir);
  const secondaryRepoRoot = realpathSync(secondaryDir);
  const primaryPlanPath = join(primaryRepoRoot, 'plan', 'plan.md');
  const secondaryPlanPath = join(secondaryRepoRoot, 'plan', 'plan.md');

  const primary = buildDemoPrimaryPlan(today, demoLang);
  const secondary = buildSecondaryPlan(today, demoLang);

  writeFileSync(primaryPlanPath, primary.markdown, 'utf8');
  writeFileSync(secondaryPlanPath, secondary.markdown, 'utf8');
  writeFileSync(join(primaryRepoRoot, 'plan', 'claims.json'), JSON.stringify(seedPrimaryClaims(now, demoLang), null, 2) + '\n', 'utf8');
  writeFileSync(join(primaryRepoRoot, 'plan', 'decisions.json'), JSON.stringify(seedPrimaryDecisions(now, demoLang), null, 2) + '\n', 'utf8');

  if (initGit) {
    seedPrimaryGitHistory(primaryRepoRoot, { plan: primary.plan, body: primary.body, finalMarkdown: primary.markdown }, today, demoLang);
  }

  const projects = [
    { id: 'saas-launch', name: 'AI SaaS 2.0 Launch', repoRoot: primaryRepoRoot, planPath: realpathSync(primaryPlanPath) },
    { id: 'mobile-sdk', name: 'Mobile SDK v3', repoRoot: secondaryRepoRoot, planPath: realpathSync(secondaryPlanPath) },
  ];

  writeFileSync(join(homePlanDir, 'workspaces.json'), JSON.stringify({ default: 'saas-launch', projects }, null, 2) + '\n', 'utf8');
  writeFileSync(join(homePlanDir, 'team.json'), JSON.stringify({
    version: 1,
    members: [
      { id: 'alice', label: 'Alice', group: en ? 'Backend' : '后端', kind: 'human', dailyLimit: 2, defaultTtlMinutes: 480, aliases: [] },
      { id: 'bob', label: 'Bob', group: en ? 'QA' : '测试', kind: 'human', defaultTtlMinutes: 480, aliases: [] },
      { id: 'claude-code', label: 'claude-code', group: 'AI', kind: 'agent', dailyLimit: 1, defaultTtlMinutes: 30, aliases: [] },
      { id: 'antigravity', label: 'antigravity', group: 'AI', kind: 'agent', dailyLimit: 1, defaultTtlMinutes: 30, aliases: [] },
      { id: 'codex', label: 'codex', group: 'AI', kind: 'agent', dailyLimit: 1, defaultTtlMinutes: 30, aliases: [] },
    ],
  }, null, 2) + '\n', 'utf8');

  return {
    rootDir,
    homeDir: realpathSync(homeDir),
    primaryRepoRoot,
    secondaryRepoRoot,
    projects,
    lang: demoLang,
  };
}

export function cleanupDemoSandbox(rootDir) {
  if (!rootDir) return;
  try {
    rmSync(rootDir, { recursive: true, force: true });
  } catch { /* 清理失败时静默忽略 */ }
}
