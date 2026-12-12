# M31 阶段详细技术设计规范（V2.1 · 架构复核修订稿）

本文档定义里程碑 **M31（多智能体协同闭环、CLI 零门槛接入与 Inspector 就地闭环）** 的完整技术方案、MCP 与 REST API 契约、启发式调度与跨项目冲突预检规则、CLI 体检与客户端配置生成规范、前端 Inspector 模块化设计以及验收矩阵。

> **V2.1 说明**：在 V2 基础上由顶级架构师对照当前源码（`plan-lock.mjs` / `claims.mjs` / `claim-service.mjs` / `decisions.mjs` / `team.mjs` / `server.mjs` / `mcp.mjs` / `bin/task-cockpit.mjs` / `scripts/sync-git-progress.mjs`）做了并发、契约、性能与实现边界复核，修订点以 `〔V2.1〕` 标注，完整改动清单见第 10 节。
>
> **状态说明**：本版本为 **V2 评审修订稿**（目标发版 `v1.11.0`），已对照当前仓库源码逐项核验并吸收 **PR 评审-禅师** 的全部评审意见（4 Blocker / 19 Major / 10 Minor，处置记录见第 9 节）。确认定稿后，再按 `docs/PLAN_SPEC.md` 写入 `plan/plan.md`（拟登记 `M31`：`T-138 ~ T-142`）并启动研发。

> **验收补充（2026-12-12）**：M31 后续新增 T-143 ~ T-146 验收修复与最终独立 QA/复审，详见 `plan/plan.md`。

---

## 0. 核心架构约束与既定拍板边界

1. **严格零第三方运行时依赖**：继续仅使用 Node.js >= 18 内置标准库（`node:fs`、`node:path`、`node:crypto`、`node:http`、`node:child_process`、`node:net`、`node:os`、`node:test`）与原生浏览器 ES Module + DOM/SVG，无需 `npm install`。
2. **`plan/plan.md` 零新增字段**：严格遵守 `docs/PLAN_SPEC.md`，**不向 `plan/plan.md` 的 YAML front matter 增删任何字段**。`plan_next_task` 完全基于既有计划字段（`status` / `deps` / `owner` / `start` / `end` / `milestone`）、`web/metrics.js` 关键路径/逾期计算，以及侧车文件（`claims.json`、`decisions.json`、`team.json`）完成确定性调度。
3. **单一事实源与锁安全边界**：
   - 本阶段不引入跨进程内存缓存，避免外部编辑器/Git/多进程 MCP 修改引发脏读；
   - **单项目严格互斥**：同一项目的所有写操作统一收口于 `server/plan-lock.mjs` 的 `withPlanLock` + `atomicReplaceFile`；
   - **跨项目预检软限制声明**：为避免多项目加锁死锁，跨项目并行超载检查仅读取其余项目只读快照，属于 **best-effort 软限制**，不承诺在双 Agent 同时锁不同项目（A/B）的瞬时竞态下绝对杜绝突破 `dailyLimit`。
   - 〔V2.1〕**锁使用三条硬规则**（源码依据：`plan-lock.mjs:71-99` 的 `withPlanLock` 为同步 `Atomics.wait` 自旋、**不可重入**、默认 `timeoutMs=2500`；`claim-service.mjs:9-24` 的 `withClaimsSnapshot` 会在锁内执行 `reconcileDoneClaims`，**可能写盘**）：
     1. **跨项目读取一律无锁**：对非目标项目只允许 `readPlanSnapshot` + `readClaims` + `evaluateClaims`（与 `server.mjs:407-408` 的 `/api/portfolio`、`team.mjs` 同一读法）；**严禁**对其调用 `getClaimsSnapshot` / `withClaimsSnapshot` / `withPlanLock`——否则既会 A→B、B→A 交叉持锁死等 2.5s 后 `LOCK_BUSY`，又会在“只读预检”里给别的项目写 `claims.json`。
     2. **临界区内不得再取同一把锁**：锁不可重入，嵌套调用会自旋到超时。锁内读取决策一律用 lock-free 的 `readDecisions(planPath)`（`decisions.mjs:43`），**不得**在锁内调用 `requestDecision` / `resolveDecision` / `mutateClaims` 等自带 `withPlanLock` 的函数。
     3. **临界区内只做有界的纯内存计算与目标项目自身文件 I/O**：Git 子进程、跨项目扫描、归档目录扫描一律放在锁外（HTTP 进程里 `withPlanLock` 会同步阻塞整个事件循环，锁持有越久，仪表盘 SSE 与其他请求卡得越久，且超过 2.5s 的持有会让其他 Agent 收到 `LOCK_BUSY`）。
4. **Inspector 审计与防冒用边界**：
   - Inspector 就地编辑仅限**执行状态与进度**（提交 `status` + `progress`，乐观锁 `expected` 携带完整 `status` / `progress` / `actualStart` / `actualEnd` 四字段快照，`actualStart` / `actualEnd` 由服务端 `server.mjs:updateTask` 按 `today` 自动维护；自定义实际日期仍走完整编辑弹窗），复用 `POST /api/task`，**免填变更原因**，但严格执行乐观锁 `expected` 与活跃认领租约校验；
   - **严禁前端冒用 AI 智能体租约身份**：当任务被 `actorKind === 'agent'` 活跃持锁时，Inspector 锁定快捷编辑并引导人工先执行带原因的「强制解锁（`force_release`）」记录至 `auditLog`，再进行人工修改；
   - 结构/排期变更（改标题、改日期、改依赖、拆任务）仍严格归口规划模式弹窗与必填单行变更原因。
   - 〔V2.1〕**防冒用的真实强度**：服务端 `checkTaskWrite`（`claims.mjs:229-242`）只比对 `actor` 字符串与可选 `leaseId`，**不区分调用方是浏览器还是 Agent**，且 `/api/claims` 会把 `leaseId` 下发给浏览器——因此“不冒用 AI 租约”是 **前端行为约束 + 审计约束**，不是服务端强制。必须用单测固化：Inspector 构造的 `POST /api/task` 载荷在 `claim.actorKind === 'agent'` 且租约 `active` 时**永不携带**该 Agent 的 `actor` / `leaseId`（见 §6.2(1)）。
5. **前端渐进瘦身原则**：`web/app.js` 已达 4,195 行，Inspector 升级**必须**独立抽离为 `web/inspector-panel.js`，只接收纯数据与回调（禁止注入未转义 HTML 字符串回调），实现 `app.js` 净减负与 Node 侧可单测。
6. **离线导出与静态 Demo 隔离红线**：`server/exporter.mjs` 与静态 GitHub Pages Live Demo 继续严格隔离，严禁暴露 `/api/meta` 或内联 `claims.json`、`decisions.json`、`team.json` 及任何本地配置路径。

---

## 1. 模块总览与架构关系

```mermaid
flowchart LR
  subgraph CLI["CLI 接入层 (bin/task-cockpit.mjs)"]
    DOC["doctor 只读体检"]
    INITC["init --client"]
  end

  subgraph MCP["MCP 服务层 (server/mcp.mjs)"]
    VER["真实版本 + 契约测试"]
    NEXT["plan_next_task"]
    CTX["plan_get_task_context"]
  end

  subgraph CORE["服务端核心模块"]
    SCHED["server/scheduler.mjs"]
    CTXSVC["server/task-context.mjs"]
    CLAIMS["server/claims.mjs + claim-service.mjs"]
    DEC["server/decisions.mjs"]
    TEAM["server/team.mjs"]
    LOCK["server/plan-lock.mjs"]
  end

  subgraph WEB["Web 驾驶舱"]
    META["GET /api/meta (同源校验)"]
    INSP["web/inspector-panel.js"]
    APP["web/app.js (胶水层)"]
  end

  DOC --> MCP
  NEXT --> SCHED
  SCHED --> CLAIMS
  SCHED --> DEC
  SCHED --> TEAM
  SCHED --> LOCK
  CTX --> CTXSVC
  CTXSVC --> CLAIMS
  CTXSVC --> DEC
  INSP --> APP
  INSP -->|POST /api/task| LOCK
  INSP -->|POST /api/decisions/resolve| DEC
```

---

## 2. API / MCP 协议版本化与契约测试（拟 T-138）

在新增 2 个 MCP 工具之前，先修复版本硬编码并固化自动化契约防线，防止后续迭代静默破坏 Claude Code / Codex / Cursor 等客户端兼容性。

### 2.1 修复 MCP 真实版本（`server/mcp.mjs`）

- 〔V2.1〕`bin/task-cockpit.mjs:18-24` 已有一份回退值为 `'1.0.0'` 的 `readPackageVersion()`，与本节 `'0.0.0'` 回退语义冲突；统一为 `server/mcp.mjs` 导出单一 `PACKAGE_VERSION`（`bin` 与 `/api/meta`、`doctor` 全部复用），避免三处版本来源不一致。
- 替换 `server/mcp.mjs` 中硬编码的 `version: '1.0.0'`，改为启动时从 `join(DEFAULT_ROOT, 'package.json')` 动态读取真实版本号（`DEFAULT_ROOT` 指向包根目录，源码已确认；npm 打包规范默认始终包含 `package.json`，不依赖 `files` 白名单；若读取失败则回退 `'0.0.0'`，契约测试强断言版本非 `'0.0.0'` 且等于 `package.json.version`）。
- 导出 `SERVER_INFO` 与 `PROTOCOL_VERSION = '2024-11-05'` 供 `server/server.mjs`（`/api/meta`）与 `server/cli-doctor.mjs` 复用。
- 〔V2.1〕**协议版本语义**：现有 `initialize`（`mcp.mjs:549`）会**回显客户端传入的 `protocolVersion`**，仅在客户端未传时才回落到 `PROTOCOL_VERSION`。因此 `/api/meta.mcp.protocolVersion` 与 `doctor` 展示的是“服务端默认/基线协议版本”，不是握手结果；契约测试须同时断言“回显”与“缺省回落”两条路径，且 `SERVER_INFO` 以 `Object.freeze` 导出，防止被调用方就地篡改。
- `toolCount` 与 `tools` 列表必须动态从 `MCP_TOOL_DEFINITIONS` 派生，严禁硬编码数字。

### 2.2 新增服务元信息端点 `GET /api/meta`（`server/server.mjs`）

- **安全位置（强制）**：路由放置于 `server/server.mjs` 请求处理器顶部的 **Host / Origin 同源校验（防 DNS rebinding）之后**、**`?project=` 项目解析之前**（与 `/api/projects`、`/api/team` 同级），不要求 `?project=` 参数，但严格拒绝非本机或跨源请求（返回 `403`）。
- **离线导出与静态 Demo 隔离**：`server/exporter.mjs` 与 `scripts/build-live-demo.mjs` 不包含也不请求 `/api/meta`。
- 〔V2.1〕**校验位置与测试写法（已核实源码）**：同源校验在 `server.mjs:398-400` 的请求处理器**最顶部**，正则为 `^(?:localhost|127\.0\.0\.1):<port>$`，`Origin` **仅在存在时**才与 `http://<host>` 比较——无 `Origin` 的非浏览器请求（curl / Node `fetch`）合法放行。所以 `/api/meta` 放在任何路由处即自动受保护，契约测试必须用 `http.request` 显式覆写 `Host`（如 `evil.example:<port>`）与 `Origin`（如 `http://evil.example`）才能真正覆盖 403 分支，不能依赖 `fetch`（`Host` 为禁用请求头，无法覆写）。
- 〔V2.1〕**`apiVersion` 递增规则**：仅在出现**不兼容**变更（删字段/改类型/改语义）时递增；新增可选字段与新增工具不递增。`features` 取值来自模块级常量表，禁止在请求路径上做 fs 探测，保证该端点 O(1) 且无副作用。
- 响应 `200 OK`（`cache-control: no-store`，以下 `version` 与 `toolCount` 为示例值，运行时动态派生）：
  ```json
  {
    "name": "task-cockpit",
    "version": "1.11.0",
    "apiVersion": "1",
    "mcp": {
      "serverName": "task-orchestration",
      "protocolVersion": "2024-11-05",
      "toolCount": 17,
      "tools": ["plan_list_projects", "..."]
    },
    "demoMode": false,
    "features": {
      "claims": true,
      "hitl": true,
      "archives": true,
      "nextTaskScheduler": true,
      "taskContextPack": true,
      "inspectorInlineEdit": true
    }
  }
  ```

### 2.3 自动化契约测试（`tests/contract.test.mjs`）

基于 `node:test` 与 `node:assert/strict` 建立零依赖契约门禁，纳入 `npm test` 与 GitHub Actions CI：

1. **版本与元信息一致性**：
   - `MCP initialize.result.serverInfo.version === package.json.version` 且 `!== '0.0.0'`；
   - `GET /api/meta` 返回的 `version`、`mcp.toolCount`、`mcp.tools` 与 `MCP_TOOL_DEFINITIONS` 一致；
   - 携带非法 `Host` 或跨源 `Origin` 请求 `GET /api/meta` 必须返回 `403`。
2. **完整输入 Schema 契约快照（覆盖全部 15 个既有基线工具 + 新增工具）**：
   - 使用键序规范化序列化对比每个既有工具的**完整 `inputSchema`**（涵盖 `required`、`properties` 键名/类型/`enum`、`additionalProperties: false`）；
   - 升级契约规则：对既有工具仅允许**向后兼容地新增可选属性**，严禁删除已有属性、修改属性类型/枚举值或向既有工具追加 `required` 字段；
   - 〔V2.1〕**快照形态**：以 `v1.10.0` 已发布基线冻结 `tests/__snapshots__/mcp-baseline.json`，用“**向后兼容比较器**”（逐工具比对：`required` 不增、`properties` 不删不改型、`enum` 仅可扩展）而非逐字节相等，这样合规的“新增可选属性”不会逼开发者重写基线；新增工具单独存签名快照。刷新快照必须显式设置 `UPDATE_CONTRACT=1` 并在 PR 中人工复核 diff。
   - 〔V2.1〕**运行时行为澄清**：现有服务端**没有**通用的 `inputSchema` 运行时校验（仅 `plan_update_task` 用 `allowedKeys` 白名单返回 `403 FORBIDDEN_FIELDS`，`mcp.mjs:462-466`）。`additionalProperties: false` 的拒绝行为主要发生在**客户端**按 schema 校验时，因此下述风险是客户端相关的。**新增的 2 个工具与 `POST /api/claims/next` 必须在服务端自行校验未知字段**（统一返回 `400 INVALID_INPUT` 并列出 `unknownFields`），避免 MCP 与 REST 语义不对称。
   - **兼容性说明**：因全量工具启用 `additionalProperties: false`，部分客户端向旧版服务端发送新可选字段时会被自身的 schema 校验拒绝，调用方应先通过 `initialize.serverInfo.version` 或 `GET /api/meta` 的 `features` 探测能力后再传新字段。
3. **核心输出顶层键快照**：锁定 `plan_list_projects`、`plan_get_overview`、`plan_get_task`、`plan_update_task`、`plan_validate` 及 `GET /api/meta`、`GET /api/plan`、`GET /api/claims`、`GET /api/decisions`、`GET /api/archives` 的必备顶层字段集合。
4. **错误码与 HTTP 状态码契约**：〔V2.1〕必须**区分 MCP 与 HTTP 两套口径**（源码现状）——MCP 侧统一为 `toolErr(status, code, ...)`，包括 `TASK_NOT_FOUND (404)`、`CONFLICT (409，带 current/revision)`、`FORBIDDEN_FIELDS (403)`、`TASK_LOCKED_BY_CLAIM (409)`、`CLAIM_CONFLICT (409)`、`LEASE_SUPERSEDED (409)`、`TASK_ALREADY_CLAIMED (409)`、`CLAIM_STALE_CONFIRM_REQUIRED (409)`、`LOCK_BUSY (409，可重试)`、新增 `SCHEDULER_CONFLICT (409)` / `INVALID_INPUT (400)`；HTTP 侧 `POST /api/task` 的冲突现状是 `409 { conflict: true, message }`（`server.mjs:266/278`，**无 `code`**），任务不存在现状是普通 `Error` → `400 { message }`（**不是** `404 TASK_NOT_FOUND`）。契约测试仅断言各侧现有形态，不得把 MCP 的码表套到 HTTP 上；如需 HTTP 侧统一，只允许**加法式**补 `code` 字段。〔V2.1〕为支撑 Inspector 409 差异展示，`updateTask` 的冲突响应要**加法式**追加 `current`（当前 `status/progress/actualStart/actualEnd`）与 `revision`，对齐 MCP `CONFLICT` 的形态（`mcp.mjs:491`）；以上均稳定不漂移。

---

## 3. 多 Agent 认领调度器 `plan_next_task` 与冲突预检（拟 T-139）

### 3.1 设计目标

解决多 Agent 并行工作时“各看总览各自挑活 → 撞车抢锁/重复领新活 → 领到被 HITL 阻塞的任务”的空转问题，提供**自持任务优先续做 + 确定性挑活 + 跨项目冲突预检（best-effort 软限制）+ 同项目单锁原子认领**。

### 3.2 新增核心模块 `server/scheduler.mjs`

将上限常量、调度排序、跨项目冲突预检与原子认领统一收敛到 `server/scheduler.mjs`，MCP 与 HTTP 共用：

- **集中限流常量**：
  ```js
  export const SCHEDULER_LIMITS = Object.freeze({
    defaultLimit: 3,
    maxLimit: 10,
    maxSkipped: 20,
    maxActiveClaimSamples: 10,   // 〔V2.1〕仅限制返回体里的样本条数；判定 `globalLimitReached` 用截断前的完整计数
    maxOverlapConflicts: 5,
    maxCrossProjects: 20,        // 〔V2.1〕跨项目预检最多扫描的其余项目数
    crossProjectBudgetMs: 300,   // 〔V2.1〕跨项目扫描总预算，超时即降级为“部分扫描”并在 warnings 中声明
  });
  ```
- **导出函数**：
  - `resolveCanonicalActor(rawActor, teamConfig)`：基于 `team.json` 的 `aliases` 做大小写不敏感、去首尾空白的归一化（与 `team.mjs` 的 `keyOf` 同口径）；未命中配置时回退原串 `trim()`（比较键为 `toLowerCase()`）。〔V2.1〕**删除“同一别名多映射按 ID 字典序取首个”的原设定**：`readTeamConfig` → `normalizeTeamConfig`（`team.mjs:22-88`）在别名冲突、ID 重复、`dailyLimit` 越界等情况下直接**抛 `TeamConfigError`**，导致该分支不可达。正确语义：`team.json` 解析或校验失败时，调度器**降级为空配置 `{ version: 1, members: [] }`（缺省 `agent=1` / `human=2`）并在返回体 `warnings` 中给出 `TEAM_CONFIG_INVALID`**，不阻断调度；`doctor` 对应报 `fail`（非 `warn`）。
  - `readCrossProjectSnapshot({ workspaces, excludeProjectId, teamConfig, now })`：〔V2.1〕**无锁**读取其余项目（见 §0.3 硬规则 1），逐项目 `try/catch`：单个项目路径异常、plan 无效或 `claims.json` 损坏（`workspaces.get` 会对“项目路径已改变”抛错）**仅跳过该项目**并记入 `warnings: [{ projectId, code: 'PROJECT_UNREADABLE' }]`，绝不使整次调度失败；受 `maxCrossProjects` 与 `crossProjectBudgetMs` 约束，预算耗尽返回 `enforcement: 'best-effort-partial'`。**必须在获取目标项目计划锁之前完成**。
  - `precheckActorConflicts({ actor, candidateTask, projectId, today, now, crossSnapshot, targetClaims, teamConfig })`：〔V2.1〕纯函数，入参改为预先读好的 `crossSnapshot`（锁外读取的结果）与锁内的 `targetClaims`，不再接收 `workspaces`，从结构上杀掉“锁内再扫其他项目”的可能。
  - `rankNextTasks({ plan, claims, decisions, metrics, today, actor, owner, milestone, includeEarly, includeStaleClaims, teamConfig })`
  - `selectNextTask(project, workspaces, input, { today, configRoot })`

> **依赖与性能说明**：`web/metrics.js` 的 `compute()` 已证实为无 DOM 纯函数（`server/server.mjs` 与 `server/mcp.mjs` 均已直接引用）。按无缓存前提，百级活跃任务每次调度耗时为毫秒级；若活跃计划达到千级任务，建议优先通过 M26 里程碑归档瘦身 `plan/plan.md`。

### 3.3 MCP 工具 Schema：`plan_next_task`

```json
{
  "name": "plan_next_task",
  "description": "按自持续做、依赖就绪、归属匹配、关键路径与截止日期等确定性规则推荐下一项任务，执行跨项目冲突预检，并支持在同一计划锁内原子认领。",
  "inputSchema": {
    "type": "object",
    "required": ["actor"],
    "properties": {
      "projectId": { "type": "string", "description": "项目 ID，默认使用工作区默认项目。" },
      "actor": { "type": "string", "description": "拟执行任务的人类或智能体标识，用于自持续做识别、归属加权、跨项目冲突预检与认领。" },
      "owner": { "type": "string", "description": "可选，仅筛选指定 task.owner 的任务。" },
      "milestone": { "type": "string", "description": "可选，仅筛选指定里程碑的任务。" },
      "includeEarly": { "type": "boolean", "description": "是否包含前置依赖已完成但计划开始日晚于 today 的可提前开工任务，默认 true。" },
      "includeStaleClaims": { "type": "boolean", "description": "是否将他人租约已超时的未完成任务纳入候选（排在普通 todo 之后），默认 false。" },
      "confirmStaleTakeover": { "type": "boolean", "description": "仅 claim=true 且选中他人超时租约任务时生效：须显式传 true 确认接管，否则返回 409 CLAIM_STALE_CONFIRM_REQUIRED，默认 false。" },
      "limit": { "type": "integer", "minimum": 1, "maximum": 10, "description": "返回推荐候选上限，默认 3。" },
      "claim": { "type": "boolean", "description": "默认 false（只读推荐）；为 true 时在同一次计划锁内原子认领首个无阻断冲突的候选任务。" },
      "allowConflict": { "type": "boolean", "description": "仅 claim=true 生效：存在跨项目超载 block 预警时是否仍覆盖认领，默认 false。" },
      "startImmediately": { "type": "boolean", "description": "仅 claim=true 生效：认领后立即将 todo 置为 doing（10%），默认 false。" },
      "actorKind": { "type": "string", "enum": ["human", "agent"], "description": "仅 claim=true 生效，覆盖推断的执行者类型。" },
      "ttlMinutes": { "type": "integer", "minimum": 5, "maximum": 1440, "description": "仅 claim=true 生效，租约时长。" },
      "note": { "type": "string", "description": "仅 claim=true 生效，认领备注。" },
      "today": { "type": "string", "description": "可选统计日 YYYY-MM-DD，默认本机今天。" }
    },
    "additionalProperties": false
  }
}
```

### 3.4 硬过滤、自持续做与确定性排序规则

#### (1) 硬过滤与 `skipped`（上限 `SCHEDULER_LIMITS.maxSkipped = 20`）

扫描目标项目中所有 `status !== 'done'` 的任务（先应用 `owner` / `milestone` 过滤，且对悬空 `deps` ID 容错视为未完成依赖而不抛错）：

| 场景 | 处理方式 | `reasonCode` |
| --- | --- | --- |
| 任务存在未裁决阻塞型 HITL（`status === 'pending' && blocking !== false`） | 排除至 `skipped`（即使自己持锁也提示需先等人类裁决） | `BLOCKED_BY_HITL`（附 `decisionIds`） |
| **当前 `actor` 自己持有该任务的 `active` 或 `stale` 认领**（任务未 `done` 且非 `blocked`） | **纳入候选（最高优先 L0 续做）**，标记 `resumeOwnedClaim: true` | `RESUME_OWNED_CLAIM` |
| **他人**持有 `active` 认领 | 排除至 `skipped` | `ACTIVE_CLAIM`（附 `claimedBy`、`expiresAt`） |
| 存在未完成或悬空的前置依赖 | 排除至 `skipped` | `UNMET_DEPS`（附 `unmetDeps`） |
| 任务状态为 `blocked` | 排除至 `skipped` | `TASK_BLOCKED` |
| 任务状态为 `doing` 且无他人 `stale` 认领（且非自己持锁） | 排除至 `skipped` | `ALREADY_IN_PROGRESS` |
| 他人 `stale` 租约但 `includeStaleClaims !== true` | 排除至 `skipped` | `STALE_CLAIM_EXCLUDED` |
| `task.start > today` 且 `includeEarly === false` | 排除至 `skipped` | `EARLY_START_EXCLUDED` |

#### (2) 确定性七级排序键（Tuple Compare）

对候选集按严格词典序排序（每个候选同时返回机器可解析的 `reasonCodes: string[]` 与人类可读的 `reasons: string[]`）：

- **L0 · 自持任务续做优先**：`resumeOwnedClaim === true`（`0`）优于新领任务（`1`）——避免 Agent 忘记手头已认领任务重复开新坑。
- **L1 · 常规就绪与超时接管分层**：`todo` 且 `availability === 'now'`（`0`）> `todo` 且 `availability === 'early'`（`1`）> 他人超时接管 `staleTakeover`（`2`，默认降权，避免 Agent 优先抢他人超时任务而非推进自己的 `todo`）。
- **L2 · 归属匹配**：经 `resolveCanonicalActor` 归一化后，匹配 `actor`（`0`）> `unassigned`（`1`）> 归属其他成员（`2`，附 `reasonCode: 'OTHER_OWNER'`）。
- **L3 · 风险优先级**：复用 `compute(plan, today).info[id]`：`overdue === true`（`0`）> `critical === true`（`1`）> 常规（`2`）。
- **L4 · 截止紧迫度**：`task.end`（YYYY-MM-DD 字典序）升序 → `milestone.due || '9999-12-31'` 升序 → `task.start` 升序。
- **L5 · 下游解锁价值**：直接依赖本任务的未完成下游任务数降序。
- **L6 · 稳定兜底**：`task.id` 自然数字升序（`T-2` < `T-10`）。

### 3.5 跨项目冲突预检（Best-Effort 软限制）

复用 `server/team.mjs` 的 `readTeamConfig`（规范化口径与 `buildTeamOverview` 同源）。〔V2.1〕执行顺序固定为：**① 锁外**调用 `readCrossProjectSnapshot` 无锁读取其余项目（`readPlanSnapshot` + `readClaims` + `evaluateClaims`，与 `/api/portfolio` 同一读法）→ **② 锁内**只用目标项目当前 `withClaimsSnapshot` 快照与①的结果做纯内存预检。这样临界区持锁时间与项目数无关，且“先读后锁”与“锁内读”在 best-effort 语义下等价（跨项目部分本来就不承诺强一致）：

1. 确定 `actor` 的 `canonicalId`、`kind` 与 `dailyLimit`（来自 `team.json`，缺省 `agent = 1`、`human = 2`；规范化失败按 §3.2 降级）。
2. 统计 `actor` 在所有项目上当前的**活跃认领集合 `loadSet`**：〔V2.1〕判定口径明确为 `claimState === 'active'` 且 `resolveCanonicalActor(claim.actor) === canonicalId` 的认领（`claim.actor` 在 `claims.json` 中是**原始串**，必须先经同一归一化再比较，否则别名不同写法会绕过上限），排除候选任务自身；`stale` 租约**不计入** `loadSet`（它们走 L0 续做或超时接管路径）。**计数使用完整集合，仅对返回体中的 `activeClaims` 样本截断至 `maxActiveClaimSamples = 10`**——`team.json` 允许 `dailyLimit` 至 20，若按截断后长度判定，上限 >10 的成员永远不会触发 `globalLimitReached`。
3. 若候选属于 `resumeOwnedClaim === true`（续做自己已持锁任务）：不因自身活跃认领触发 `block`（`severity: 'none'`）。
4. 否则，评估冲突（〔V2.1〕**简化并消除死分支**）：
   - **全局并行上限已满**（`globalLimitReached: loadSet.length >= dailyLimit`）→ `severity: 'block'`。这是**唯一的 `block` 来源**。
   - 〔V2.1〕**原“候选排期区间超载即 `block`”规则删除默认 `block` 语义**，理由有二：(a) 若叠加集合仍是 `loadSet`，则某日计数 `> dailyLimit` 仅在 `loadSet.length >= dailyLimit` 时可能发生，它完全被 `globalLimitReached` 包含，是**死逻辑**（同时使§3.6 “跳过撞期候选”的自动回退永远不会触发）；(b) 若改用 `team.mjs` 的 `scheduleTasks`（按 `owner` 归属的全部未完成任务），则“名下挂了 2 个重叠 `todo` 的 agent”会被判定为超载并且候选任务自身也在该集合里（自己把自己算进去），导致所有候选永久 `block`、Agent 永远领不到活。结论：排期区间超载**只降为 `warn`**：用 `team.mjs` 同口径的 `scheduleTasks`（**先排除候选任务自身**）叠加候选 `[start, end]`，若某日计数 `> dailyLimit` 则 `severity: 'warn'` 并记录最多 `maxOverlapConflicts = 5` 个冲突日样本，这与团队视图的“超载”提示保持一致但不硬阻断。
   - **软提示**：未触发上述任一情形，但存在跨项目同日并行（`projectCount >= 2`）或任务归属他人 → `severity: 'warn'`；无冲突 → `severity: 'none'`。
5. 预检返回体显式携带 `enforcement: 'best-effort-cross-project'`（部分扫描时为 `'best-effort-partial'`）与 `warnings[]`，在文档与返回 `message` 中明确告知跨项目检查为软限制。〔V2.1〕注意 `loadSet` 的**跨项目**部分不受目标项目锁保护，这正是 B1 的软限制边界；**同项目**部分（目标项目 `claims.json`）在锁内，是强一致的。

### 3.6 同锁原子认领、自动回退与双写恢复语义（`claim: true`）

当 `claim === true` 时，〔V2.1〕整体流程为：**锁外**先完成 `readCrossProjectSnapshot`（见 §3.5），然后在目标项目的**单次 `withClaimsSnapshot`（即 `withPlanLock` 临界区）**内完成“排序 → 预检 → 选择 → 写入”。`claim === false`（只读推荐）同样使用 `withClaimsSnapshot`，与现有 `plan_get_overview` / `plan_get_task`（`mcp.mjs:409/442`）保持一致，以保证 `reconcileDoneClaims` 对已完成任务的自愈。临界区内的全部逻辑必须遵守 §0.3 三条硬规则：

1. **空态处理**：若 `candidates.length === 0`，返回 `200 { ok: true, claimed: false, selected: null, candidates: [], skipped, message }`。
2. **候选选择（〔V2.1〕原“非 block 自动回退下一候选”简化）**：`block` 只由 `globalLimitReached` 产生，它只与 `actor` 有关、与具体候选无关，因此候选之间不存在“跳过撞期候选再选下一个”的情形（原 `skippedConflicts` 已删除）：
   - 若 `globalLimitReached === true` 且候选集中**没有 L0 自持续做项**且 `allowConflict !== true` → 直接拒绝，不写盘，返回 `409 SCHEDULER_CONFLICT`（附 `candidates`、`conflictPrecheck`、`activeClaims` 样本，以便 Agent 知道应先去继续/释放哪个项目的哪个任务）；
   - 否则取 `candidates[0]`（L0 天然排在最前，如存在则优先续做）。`allowConflict === true` 仅用于绕过 `globalLimitReached`，并在审计与返回体中记录 `overrodeConflict: true`。
3. **他人 `stale` 接管显式确认对齐**：
   - 若最终选中的候选为他人 `stale` 租约（`staleTakeover === true`）且调用方未传 `confirmStaleTakeover: true` → 返回 `409 CLAIM_STALE_CONFIRM_REQUIRED`（与 `plan_claim_task` 语义完全对齐，不静默抢锁）。
   - 若已传 `confirmStaleTakeover: true` → 透传 `takeoverStale: true` 调用 `claimTask` 并写入 `auditLog (type: 'takeover')`。
4. **自持任务续做（L0）**：对 `resumeOwnedClaim === true` 的任务调用 `claimTask` 执行幂等续租（保留原 `leaseId`，若其为自己的 `stale` 租约则透传 `expectedLeaseId: current.leaseId` 原地续租恢复）。
   - 〔V2.1〕**`actor` 字符串必须用“已存储的原串”而非规范化后的 ID**：`claimTask`（`claims.mjs:156`）与 `heartbeatTask` / `releaseClaim`（`claims.mjs:190/212`）都是 `current.actor === actor` 的**精确字符串比较**。L0 识别用规范化比较，但调用 `claimTask` 时必须传 `current.actor`（已存储原串），否则别名不同写法会被误判为“他人租约”而触发 `TASK_ALREADY_CLAIMED` / `CLAIM_STALE_CONFIRM_REQUIRED`。新认领一律写入调用方传入的 `actor.trim()` 原串（与 `plan_claim_task` 一致），**不得**写入规范化 ID。
   - 返回体必须回显 `claim.actor`，工具描述中要求后续 `plan_heartbeat_task` / `plan_release_task` 使用该原串，否则会得到 `CLAIM_CONFLICT`。
5. **两次写入顺序与崩溃可恢复性（对齐 `server/claim-service.mjs` `mutateClaims`，已核实 `claim-service.mjs:41-65` 已实现该契约）**：
   - 〔V2.1〕**实现约束：禁止在 `scheduler.mjs` 里重写双写逻辑**。需把 `mutateClaims` 中 `case 'claim'` 分支抽取为导出函数 `applyClaimInSnapshot(snapshot, input, today)`（纯重构，行为不变，现有 `tests/claims.test.mjs` / `claims-e2e.test.mjs` 必须不改用例即通过），`mutateClaims` 与 `selectNextTask` 共用它，从而保证“写序、`CLAIMED_BUT_NOT_STARTED` 形态、`actualStart/progress=10` 语义”只有一份实现。
   - **写序**：在 `withPlanLock` 临界区内 **① 先原子写 `claims.json`（`writeClaims`）→ ② 若 `startImmediately === true && task.status === 'todo'`，再校验并原子写 `plan.md`（`atomicReplaceFile(planPath, output, revision)`）**。
   - **部分失败契约**：若步骤 ① 成功而步骤 ② 失败（包括 `atomicReplaceFile` 因外部编辑器修改导致 revision 不匹配而返回 `false`），**保留已生效租约，必须返回 `200 { ok: true, claimed: true, claim, taskStarted: false, claimed_but_not_started: true, warningCode: 'CLAIMED_BUT_NOT_STARTED', message }`**（字段名沿用现有实现，含 snake_case 的 `claimed_but_not_started`，不重新起名）——绝不返回非 2xx 错误误导调用方盲目重试。〔V2.1〕**重试收敛性补充**：同 `actor` 用 `startImmediately: true` 重试时，步骤 ① 对同 `actor` 幂等续租、L0 优先选中该任务、步骤 ② 重新尝试开工（`task.status` 仍为 `todo`），因此重试是**收敛的**，绝不触发 `TASK_ALREADY_CLAIMED`；若第二次仍失败则继续返回同一 warning，调用方应改用 `plan_update_task` 按乐观锁继续，不得无限重试。
   - **中途崩溃恢复**：若进程在 ① 和 ② 之间崩溃，磁盘仅留有一条合法认领（从未出现“已变 `doing` 但无认领锁”的孤立状态）；若后续手动完结任务，`reconcileDoneClaims` 亦会自动自愈清理。
6. **REST 端点同步提供**：`POST /api/claims/next?project=<id>`，与 `/api/claims` 共享同一 Host/Origin 校验 + `withJsonBody`（`application/json`）CSRF 保护 + 严格的请求体白名单校验（未知字段 `400 INVALID_INPUT`）。
7. 〔V2.1〕**错误映射与可重试性**：`withPlanLock` 超时抓取不到锁时抛 `LOCK_BUSY (409)`（`plan-lock.mjs:84`），必须原样透传并在返回体附 `retryable: true`，与不可重试的 `SCHEDULER_CONFLICT` / `CLAIM_STALE_CONFIRM_REQUIRED` 区分。HTTP 进程中 `withPlanLock` 是同步阻塞的，所以该端点的锁内耗时必须保持为毫秒级（参见 §0.3 第 3 条）。
8. 〔V2.1〕**并发语义与验收口径纠正**：锁保证的是“**同一任务绝不被两个 Agent 同时持有**”，而不是“两个 Agent 并发只有一人能领到任务”——第二个 Agent 在锁内会看到第一个的 `active` 认领（`ACTIVE_CLAIM` 被排除），若还有其他就绪任务它会**领到下一个候选**，这正是期望行为。验收与测试需分两类：(a) 单候选场景：两个 Agent 同时领同一任务，恰好一个 `claimed: true`，另一个 `claimed: false` / `candidates: []`；(b) 多候选场景：两个 Agent 分别领到不同任务，且 `claims.json` 中没有任何任务被两人持有。**并发测试必须用多个子进程**（如 `spawn` 两个 `server/mcp.mjs` stdio 进程共享同一 `plan/`），因为 `withPlanLock` 是同步的，同一进程内 `Promise.all` 会被强行串行化，测不到真正的竞态。

---

## 4. 任务上下文交接包 `plan_get_task_context`（拟 T-140）

### 4.1 设计目标与模块/锁边界

一次只读调用为 Agent 返回可直接开工的完整工作包，并通过稳定指纹 `contextVersion` 判断前置依赖、认领或 HITL 裁决是否变化。

- 〔V2.1〕**独立服务模块 `server/task-context.mjs`**：将核心组装逻辑从 `server/mcp.mjs` 抽离至独立模块 `server/task-context.mjs`（`mcp.mjs` 仅负责注册工具 Schema、校验未知入参并返回 `400 INVALID_INPUT` 以及委托调用），最大限度减少与 `T-139` 在 `server/mcp.mjs` 上的并行合入冲突。
- 〔V2.1〕**两阶段锁边界（强制执行 §0.3 硬规则第 2、3 条）**：
  - **阶段 1（`withClaimsSnapshot` 锁内）**：仅读取 `snap`（`data`、`raw`、`revision`、`config`、`now`）及无锁 `readDecisions(snap.planPath)`（`decisions.mjs:43`，**严禁**在锁内调用任何自带 `withPlanLock` 的辅助函数）。若目标 `task` 不存在，立即返回 `{ notFound: true }` 并释放锁；否则仅在内存中计算 `upstream`、`downstream`、`milestone`、`acceptance`、`claim`、`decisions`、`activity` 与 `contextVersion` 后即刻退出临界区释放锁。
  - **阶段 2（`withPlanLock` 锁外）**：若阶段 1 返回 `{ notFound: true }`，再执行有界只读归档扫描（见 §4.4）并返回 `404 TASK_NOT_FOUND`；否则当 `includeGit !== false` 时在锁外执行 Git 子进程（见 §4.4）并挂载 `git` 字段。**持锁期间绝不执行任何 Git 子进程或归档目录 I/O**。

### 4.2 MCP 工具 Schema：`plan_get_task_context`

```json
{
  "name": "plan_get_task_context",
  "description": "单次只读聚合任务开工所需的完整上下文交接包（任务详情、上下游依赖状态、里程碑进度、验收标准、关联 HITL 裁决、认领与活动日志、容错 Git 提交及稳定 contextVersion 指纹）。",
  "inputSchema": {
    "type": "object",
    "required": ["id"],
    "properties": {
      "projectId": { "type": "string", "description": "项目 ID，默认使用工作区默认项目。" },
      "id": { "type": "string", "description": "任务编号，如 T-138。" },
      "includeGit": { "type": "boolean", "description": "是否附带当前分支、HEAD 短哈希及关联最近提交（最多 5 条），默认 true；对极低延迟循环可传 false 跳过 Git。" },
      "includeActivity": { "type": "boolean", "description": "是否附带该任务最近的认领/审计事件（最多 10 条），默认 true。" },
      "includeSpecSummary": { "type": "boolean", "description": "是否附带精简执行者权限规则摘要，默认 true。" }
    },
    "additionalProperties": false
  }
}
```

### 4.3 `contextVersion` 稳定指纹与规范化序列化

1. **排除高频噪声字段**：指纹输入刻意排除 `generatedAt`、`git` 信息，以及 **`claim.heartbeatAt` / `claim.expiresAt`** 和 〔V2.1〕`evaluateClaims`（`web/claims.js:33`）附加的动态计算字段 **`claim.remainingMinutes` / `claim.overdueMinutes`**（避免时间流逝或正常心跳续租导致 Agent 误判“上下文过期”）。
2. **纳入全部影响开工判断的实质字段**（〔V2.1〕修正 `decisions` 字段口径：`server/decisions.mjs:270` 将裁决结果写入 `decision.status`（`'pending' | 'approved' | 'rejected' | 'answered'`），源码中**不存在** `decision.resolution` 字段；同时对 `downstream` 与 `decisions` 显式按 ID 升序稳定排序，消除顺序抖动）：
   ```js
   const naturalIdAsc = (a, b) => a.id.localeCompare(b.id, 'en', { numeric: true });
   const fingerprintInput = {
     revision: snap.revision,
     task, // 全量任务字段
     milestone: milestone ? { id: milestone.id, name: milestone.name, due: milestone.due } : null,
     acceptance,
     // upstream 保持 task.deps 声明顺序，missing 归一化为布尔值
     upstream: upstream.map(({ id, title, status, progress, actualEnd, missing }) => ({
       id, title: title ?? null, status: status ?? null, progress: progress ?? null, actualEnd: actualEnd ?? null, missing: Boolean(missing),
     })),
     // downstream 与 decisions 先按 ID 升序固定顺序，消除扫描/排序并列导致的哈希抖动
     downstream: [...downstream].sort(naturalIdAsc).map(({ id, title, status, progress }) => ({ id, title, status, progress })),
     claim: claim ? { state: claim.state, actor: claim.actor, leaseId: claim.leaseId, note: claim.note } : null,
     decisions: [...taskDecisions].sort(naturalIdAsc).map((d) => ({
       id: d.id,
       kind: d.kind,
       status: d.status,
       blocking: d.blocking !== false,
       selectedOption: d.selectedOption ?? null,
       humanNote: d.humanNote ?? '',
       resolvedBy: d.resolvedBy ?? null,
       resolvedAt: d.resolvedAt ?? null,
     })),
   };
   ```
3. **稳定键序序列化 `stableStringify(value)`**：〔V2.1〕递归对所有普通对象键按**标准 UTF-16 码元序 `Object.keys(v).sort()`**（对齐 RFC 8785 JCS 规范，消除跨平台/跨 ICU 的 `localeCompare('en')` 差异并提速约 20 倍）排序后 `JSON.stringify`，再计算 SHA-256 取前 16 位十六进制，保证不同运行时字段插入顺序下结果严格一致。

### 4.4 `decisions.nextAction`、Git 容错与归档提示

- **`decisions.nextAction` 聚合规则**：
  - 存在任一 `pendingBlocking` → `'WAIT_FOR_HUMAN'`；
  - 否则筛选已裁决决策（`status !== 'pending'`）按 `String(b.resolvedAt || '').localeCompare(String(a.resolvedAt || ''))` 降序排序，〔V2.1〕**若 `resolvedAt` 并列（如同毫秒测试时钟），按 `DEC-<n>` 数字序号降序打破平局**（`DEC-10` > `DEC-2`）；若最新一条 `status === 'rejected'` → `'STOP_AND_REVISE'`；
  - 否则 → `'RESUME_TASK'`。
- **Git 读取兼容性与性能优化（〔V2.1〕锁外执行并修复 `rev-parse` 参数错误）**：
  - 现有测试套件（`tests/claims-e2e.test.mjs`、`tests/decisions.test.mjs` 等）直接同步调用 `createMcpService().callTool(...)`，因此保持 `callTool` 同步返回契约不破坏兼容；
  - 〔V2.1〕经 Git CLI 实测，`git rev-parse --abbrev-ref HEAD --short HEAD` 会将 `--abbrev-ref` 作用于全部参数导致输出两行分支名而无短哈希（互换参数顺序更会报 `fatal: Needed a single revision`）。改为在**锁外**执行最多 **2 条轻量命令**（单次 `timeout: 800`、`maxBuffer: 1024 * 1024`、`stdio: ['ignore', 'pipe', 'ignore']`）：
    1. `git symbolic-ref --quiet --short HEAD`：仅读取 `.git/HEAD`（0 提交空仓库也可直接返回分支名）；若退出码为 `1`（detached HEAD），则置 `branch: null`（不返回误导性的 `'HEAD'`）；若退出码为 `128`（非仓库、`safe.directory` 受阻或无 `git`），立即统一降级为 `{ available: false, branch: null, head: null, relatedCommits: [] }`；
    2. `git log -n 50 --format=%h%x09%cs%x09%s%x09%b%x1e`：首条记录的 `%h` 即为 `head` 短哈希；随后在 JS 侧对每条记录的 `subject + '\n' + body` 复用 `scripts/sync-git-progress.mjs:29` 的 `parseCommitMessage`（精确 `\b(T-\d+)\b` 词边界匹配，与 `readGitCommits` 一致支持正文任务引用且绝不把 `T-10` 误配给 `T-1`），输出单行 `{ hash, date, subject: subject.trim() }` 并截取最新 5 条；若第 1 步成功但无提交的 0 提交空仓库导致 `git log` 退出码 `128`，则返回 `{ available: true, branch, head: null, relatedCommits: [] }`。
  - `project.repoRoot` 来自 `workspaces.get()` 校验后的注册路径。
- **已归档任务友好提示（〔V2.1〕锁外有界扫描）**：
  - 当 `id` 不在当前 `plan/plan.md` 时先释放锁，再返回标准 `404 TASK_NOT_FOUND`；若 `plan/archive/` 存在，在**锁外**做有界只读扫描（最多扫描 **30** 个合规归档文件、跳过单文件 `> 2 MB`、总时间预算 **`150ms`**，异常静默忽略）：先用行首锚定正则 `new RegExp('^\\s*-\\s+id:\\s*["\']?' + escapedId + '["\']?\\s*(?:#.*)?$', 'm')` 预过滤文本，命中后再调用 `parseFrontMatter` 校验并收集最多 **5** 条 `archivedIn: [{ name, archiveId }]`，否则附静态 `hint` 提示调用 `plan_list_archives` / `plan_get_archive`。

---

## 5. CLI 零门槛接入：`doctor` 与 `init --client`（拟 T-141）

新增独立模块 **`server/cli-doctor.mjs`**（由 `bin/task-cockpit.mjs` 调用），所有客户端路径与配置格式以单文件数据常量 **`MCP_CLIENT_SPECS`**（含 `schemaLastVerified: '2026-12'` 元信息）集中维护，便于随客户端演进维护与单测隔离。

### 5.1 `npx task-cockpit doctor`（严格只读）

```sh
npx task-cockpit doctor [--json] [--strict] [--lang zh|en] [--client claude|codex|cursor|vscode|windsurf|all] [--port 5173] [--root <dir>]
```

- **全程严格只读红线**：`doctor` 绝不创建 `~/.task-cockpit` 目录、绝不写 `workspaces.json`、绝不建 `.lock` 目录、绝不自动 `init` 或修文件。
- **7 项诊断矩阵**：
  1. `node`：`process.versions.node` 主版本 >= 18（`< 18` 为 `fail`）。
  2. `git`：`git --version`、是否 Git 仓库、`.githooks` 配置状态（缺失为 `warn`）。
  3. `plan`：`plan/plan.md` 存在性、`parseFrontMatter` + `validate()`（缺失或报错为 `fail`）。
  4. `sidecars`：〔V2.1〕**按真实落盘位置区分只读探测**：`claims.json`、`decisions.json`、`owners.json` 位于 `plan/plan.md` 同目录，而 `team.json` 位于 `teamPath(configRoot)`（`<configRoot>/plan/team.json`，见 `server/team.mjs:18`）。**修正冲突严重度口径（对齐 §3.2）**：`readTeamConfig` 抛出的任何 `TeamConfigError`（含 JSON 损坏、别名冲突、成员 ID 重复、保留名 `unassigned`、`dailyLimit` 越界）以及上述侧车 JSON 损坏均判定为 **`fail`**（与 `/api/team` 运行时失败一致，不再标 `warn`）；存在 `stale`/`orphaned` 租约或 `pending` HITL 判定为 `warn`。
  5. `mcp`：〔V2.1〕**规避 `workspaces.json` 默认项目覆盖陷阱**：源码 `workspaces.mjs:32-40` 表明，当 `<configRoot>/plan/workspaces.json` 已存在时，空 `projectId` 会解析到注册表的 `default` 项目而非 `defaultRepoRoot`。因此探测流程为：若 `targetRoot` 命中 `workspaces.json` 中某项目的规范 `repoRoot`，传其 `projectId: matched.id` 校验；否则构造隔离的无盘内存实例 `createMcpService(PACKAGE_ROOT, { configRoot: targetRoot, defaultRepoRoot: targetRoot })`（零磁盘写入且保证回退到 `targetRoot/plan/plan.md`）。对实例执行 `initialize`、`tools/list`、`plan_validate`（三者均纯内存/`readFileSync` 只读，不触发 `withPlanLock`），校验 `serverInfo.version === PACKAGE_VERSION` 且 **`tools.length === MCP_TOOL_DEFINITIONS.length`**（严禁硬编码 `15` 或 `17`，确保 `T-141` 可与 `T-139`/`T-140` 并行）。
  6. `workspace`：探测 `TASK_COCKPIT_HOME` 目录状态、当前目录是否已注册、并通过临时绑定 `net.createServer().listen(port, '127.0.0.1')` 立即 `close()` 探测目标端口可用性（未注册或端口占用为 `warn`）。
  7. `clients`：按 `MCP_CLIENT_SPECS` 只读探测本机客户端是否已配置 `task-orchestration` / `task-cockpit`（附 `schemaLastVerified` 提示）。
- **退出码**：默认无 `fail` 返回 `0`（有 `warn` 也返回 `0`），存在 `fail` 返回 `1`；传入 `--strict` 时存在任意 `warn` 或 `fail` 均返回 `1`。

### 5.2 `npx task-cockpit init --client`

```sh
npx task-cockpit init --client <claude|codex|cursor|vscode|windsurf> [--apply] [--scope project|user] [--root <dir>] [--local] [--no-backup] [--force] [--lang zh|en]
```

- 〔V2.1〕**CLI 正交路由（`bin/task-cockpit.mjs:250`）**：当 `init` 携带 `--client` 时，`bin/task-cockpit.mjs` **必须独占路由至 `runInitClient`**，**绝不**隐式连带执行 `initProject(cwd)`——既保证未传 `--apply` 时绝对零写入，也防止 `init --client codex --scope user` 在用户 `$HOME` 等无关目录误建 `plan/plan.md`；若 `--scope project` 下目标目录缺少 `plan/plan.md`，仅输出非阻断提示建议另行运行 `npx task-cockpit init`。

#### (1) 客户端配置映射（`MCP_CLIENT_SPECS`）

| `--client` | 默认 `--scope` | 目标路径（`project` / `user`） | 格式与合并键 |
|---|---|---|---|
| `claude` | `project` | `.mcp.json` / `~/.claude.json`（〔V2.1〕user 级**即使传入 `--apply` 也绝不改写 `~/.claude.json`** 这类含登录态/会话数据的共享文件，仅输出官方 `claude mcp add --scope user task-orchestration -- ...` 命令并退出码 0，返回 `applied: false, manualCommandOnly: true`） | JSON · `mcpServers["task-orchestration"]` |
| `cursor` | `project` | `.cursor/mcp.json` / `~/.cursor/mcp.json` | JSON · `mcpServers["task-orchestration"]` |
| `vscode` | `project` | `.vscode/mcp.json` / — | JSON · `servers["task-orchestration"]`（含 `"type": "stdio"`） |
| `codex` | `user` | `.codex/config.toml` / `~/.codex/config.toml` | TOML · `[mcp_servers.task-orchestration]` |
| `windsurf` | `user` | — / `~/.codeium/windsurf/mcp_config.json` | JSON · `mcpServers["task-orchestration"]` |

- 〔V2.1〕**不支持组合明确报错**：`vscode` + `--scope user`、`windsurf` + `--scope project` 等表内未定义组合直接退出码 `1`（`INVALID_SCOPE`）并提示支持的 scope。

#### (2) 可移植路径与跨平台命令生成

- **项目级配置使用启动目录**：`--scope project` 省略 `--root` 时，生成 `--project-cwd`，由两个 MCP 入口将启动目录设为本次会话的默认项目。客户端从其他目录启动时，可用 `--root` 指定项目。显式 `projectId` 仍可访问注册表中的其他项目。旧项目配置可重新预览并合并生成的启动参数。若用户显式传入绝对 `--root`，输出提醒建议将该文件加入 `.gitignore`。
- **用户级配置携带仓库路径**：当 `--scope user` 时，写入 `resolve(repoRoot)` 作为 `--root` 参数。
- **跨平台启动命令**：Windows 上的 `npx` 配置使用 `{ command: "cmd", args: ["/c", "npx", "-y", "task-cockpit", "mcp", ...] }`，以兼容 Claude Code 和 Cursor。`--local` 使用 `process.execPath` 和本地 `bin/task-cockpit.mjs` 的绝对路径运行 `mcp` 子命令。两种配置共用包 CLI 的注册表选择逻辑，外部项目默认读取 `~/.task-cockpit/plan/workspaces.json`，也可用 `TASK_COCKPIT_HOME` 指定配置根目录。

#### (3) 非破坏性写入与备份安全护栏

1. **默认 Dry-Run**：不传 `--apply` 时零磁盘写入，打印目标路径、完整配置片段、CLI 快捷命令与 `--apply` 提示。
2. **父目录按需创建、符号链接保护与写前备份**：
   - 〔V2.1〕仅在 `--apply` 且将执行落盘时，先按需 `mkdirSync(dirname(targetPath), { recursive: true })`（如新建项目尚无 `.cursor/` 或 `.vscode/` 目录）；
   - 〔V2.1〕**符号链接保护**：写前若目标已存在且 `lstatSync(targetPath).isSymbolicLink()` 为 `true`，**禁止调用 `atomicReplaceFile`**（`renameSync` 会把 dotfiles/Stow/chezmoi/Nix 管理的软链接替换成普通文件），自动降级为 Dry-Run 并打印软链接目标与配置片段（退出码 `0` 附警告）；
   - 对常规已存在文件写回前默认生成同目录备份 `<file>.bak-<YYYYMMDD-HHMMSS>`（`--no-backup` 可跳过）；原子写回复用 `atomicReplaceFile`（经源码核实其在目标文件同目录写入临时文件后同卷 `renameSync`，不依赖 plan 锁目录）。
3. **JSON / JSONC 字符串感知安全合并**：
   - 保留原文件 UTF-8 BOM（若存在）；
   - 〔V2.1〕若 `JSON.parse` 失败，**不得用简单文本正则判断注释**（否则含 `"https://..."` URL 的损坏 JSON 会被误判为 JSONC）。改用**字符串感知扫描器**：保留 `"..."` 字符串字面量（正确跳过 `\"` 转义），仅剥离字符串外部的 `//...`、`/*...*/` 注释及尾随逗号 `,\s*([}\]])`，**仅当剥离后的文本能通过 `JSON.parse` 时才判定为 JSONC** 并自动降级为 Dry-Run 打印待粘贴片段（退出码 `0` 附警告）；对剥离后仍无法 `JSON.parse` 的真正损坏文件报错中止并保留原文件（退出码 `1`）；
   - 已存在 `task-orchestration` 条目且未传 `--force` 时保留原配置并提示 `already configured`。
4. **TOML 安全检测与防误覆盖（Codex）**：
   - 〔V2.1〕检测前使用状态机/扫描器完整剥离 TOML 四种字符串字面量（`"""..."""`、`'''...'''`、`"..."`、` '...' `）与 `#` 注释，同时检测标准表头 `[mcp_servers.task-orchestration]`、`[mcp_servers."task-orchestration"]`、`[mcp_servers.'task-orchestration']`、表数组 `[[mcp_servers...]]`、父表 `[mcp_servers]` 下键 `task-orchestration =` 以及 dotted key `mcp_servers.task-orchestration`；
   - 当顶层 `mcp_servers` 已通过赋值（含行内表）或表数组定义时，保留原文件并提示手动合并。父级允许追加且未命中既有服务器定义时，先备份，再在文件末尾追加标准 TOML 块。若原文件末尾无换行符，先补 `\n`。Windows 路径使用单引号字面量或转义反斜杠。
   - **若已命中既有服务器定义**：保留原文件，包括传入 `--force` 的情况。输出冲突行号和供手动合并的 TOML 片段。

---

## 6. Inspector 就地闭环与前端模块化（拟 T-142）

### 6.1 窄接口模块化架构：`web/inspector-panel.js`

将原 `web/app.js` 的 `renderClaimTimes` / `renderDetail` 与详情抽屉事件处理整体抽离至 **`web/inspector-panel.js`**，严格遵循“只传纯数据 + 回调”窄接口，便于 Node 侧脱离浏览器做全量单测：

```js
// web/inspector-panel.js
export function createInspectorPanel({
  container,      // $('detail')
  stageEl,        // $('timelineStage')
  getSnapshot,    // () => ({
                  //   selected, task, milestone, taskInfo,
                  //   allTasks, commits, claim, decisions, issueState,
                  //   isTimeMachine, plannerMode, claimsFetchFailed,
                  //   ownerLabel, currentHumanActor
                  // })
  actions: {
    onClose,            // () => void
    onJumpTask,         // (taskId) => void
    onUpdateTask,       // (payload) => Promise<{ ok, conflict?, code?, current?, revision?, message?, task? }>
    onResolveDecision,  // (payload) => Promise<{ ok, status?, code?, message?, decision?, nextAction? }>
    onOpenDecision,     // (decisionId) => void
    onOpenTaskModal,    // (task) => void
    onClaimOp,          // (op, taskId) => void
    onRefreshClaims,    // () => void
    onCopyHandoff,      // (taskId) => void
    onCopyTaskLink,     // (taskId) => void
    onShowStage,        // (milestoneId) => void
    onRefreshPlan,      // () => Promise<void>
  },
  i18n,           // { t, getLang }
})
// 返回: { render(), resetHistory(), hasDirtyDraft(), handleDocumentClick(e), destroy() }
```

- **消除 HTML 注入点**：〔V2.1〕原 `m5Panels.issueMarkup(t.id)` 不再向 Inspector 传入原始 HTML 字符串，改为在 `m5Panels` 补充数据读取方法 **`m5Panels.issueState(t.id)`**，返回 `{ enabled: boolean, issue: { url: string | null, number: string | number, state: string } | null }`（未接入或未激活时 `enabled: false`；`url` 在 `m5-panels.js:723-728` 经 `new URL` 校验须满足 `protocol === 'https:' && !username && !password`，否则为 `null`）。只要 `enabled === true`，`inspector-panel.js` 对 `issue?.url` 转义渲染 `<a>` 徽章，且**始终保留** `<button type="button" class="btn-sm" data-issue-task="${esc(t.id)}">` 按钮（确保未绑定 Issue 的任务仍可经 `m5-panels.js:709` 同步创建/关联 Issue）。
- **导出纯函数供 Node 单测**：
  - `deriveInlineTaskPatch(task, patch)`
  - `canInlineEditTask({ task, claim, isTimeMachine, claimsFetchFailed })`
  - `selectTaskDecisions(decisions, taskId)`
  - `buildDependencyGraph(tasks, taskId)`
- 〔V2.1〕**既有 Node 模拟 DOM 测试套件兼容红线**（覆盖 `tests/m4-frontend.test.mjs`、`today-actions-frontend.test.mjs`、`time-machine-frontend.test.mjs`、`m12.test.mjs`）：
  1. 现有测试 `makeEl()` 不提供完整 `classList` 与事件冒泡，保留可选链调用 `stageEl?.classList?.add?.('has-detail')` / `stageEl?.classList?.toggle?.('has-detail', ...)`；
  2. 现有测试直接调用 `app.js` 顶层 `document` `click` 监听器（`docListeners.click[0]`）派发 `[data-edit-task]`、`[data-handoff-task]`、`[data-claim-op]` 等点击；因此 `app.js` 的单条 `document` `click` 监听必须保留并转调 `inspectorPanel.handleDocumentClick(e)`（不能只绑在 `container` 上导致模拟点击收不到）；
  3. 保留 `#taskCopyMessage`、`#taskLinkFallback`（`app.js:2088-2093`）、`renderClaimTimes` 中的 `<time datetime="...">` 结构（`today-actions-frontend.test.mjs:426-428`），以及 `isTimeMachine === true` 时不渲染 `data-edit-task`（`time-machine-frontend.test.mjs:132`）。

### 6.2 三大就地交互闭环与安全/并发细则

#### (1) 就地快捷编辑执行字段（免填变更原因 · 防冒用 AI 租约）

- **控件设计**：
  - 状态分段按钮：`todo` / `doing` / `blocked` / `done`；
  - 进度滑块使用 **`step="1"`**（绝不用 `step="5"`，保证 MCP 或 Git 写入的任意进度如 `33%` 原样显示不发生吸附误改），下方附快捷预设芯片 `0%` / `25%` / `50%` / `75%` / `100%`；
  - 双向联动：切 `todo` → `0%`；切 `done` → `100%`；从 `todo`/`done` 拖至 `1..99%` 自动切 `doing`；拖至 `100%` 自动切 `done`。
  - 显式「保存进度」与「还原」按钮仅在草稿与快照存在差异时激活；`Ctrl+Enter` 快捷键**仅绑定在进度编辑区块内部**，在 HITL `<textarea>` 中不触发保存进度。
- **活跃租约保护矩阵（杜绝审计污染与误锁死）**：
  - 〔V2.1〕**精准提交载荷与本地写抑制**：`POST /api/task` 载荷严格构造为 `{ id: task.id, expected: { status, progress, actualStart, actualEnd }, status, progress, ...(activeHumanClaim ? { actor: claim.actor, leaseId: claim.leaseId } : {}) }`；`onUpdateTask` 在 `fetch` 前必须先调用 `markLocalWrite()`（`app.js:102`），防止自身保存触发外部变更 SSE 提示条。
  - 〔V2.1〕`claimsFetchFailed === true`（**Fail-Closed**）：`/api/claims` 读取失败时无法确认是否被 AI 持锁，**禁用就地编辑控件**并提示先点击「重试读取」，绝不按无锁放行；
  - `claim.state === 'active' && claim.actorKind === 'agent'`：**禁用就地编辑控件**，展示清晰提示「AI 智能体 `<claim.actor>` 执行中，为防并发覆盖与审计失真已锁定编辑」与按钮 **「强制解锁后编辑」**（点击复用既有 `force_release` 流程，要求填写 ≥2 字原因并写入 `auditLog`；解锁成功后再开放快捷编辑，绝不冒充 AI 的 `actor + leaseId` 提交）；
  - `claim.state === 'active' && claim.actorKind === 'human'`：允许携带该人类持有人 `actor` + `leaseId` 快捷更新，并明确标示「以 `<claim.actor>` 身份更新」；
  - 〔V2.1〕`claim.state === 'stale'`：允许编辑但不得携带已超时租约的 `leaseId`（`claims.mjs:234` 会对过期 `leaseId` 抛 `409 LEASE_SUPERSEDED`）；若 `claim.actorKind === 'agent'`，展示黄色提醒条告知原 AI 租约已超时、直接保存将覆盖未提交进度（或引导先「强制解锁」）；
  - 无活跃租约：直接提交 `POST /api/task`（附 `expected` 快照，不传 `actor` / `leaseId`），**免填变更原因**。
- **SSE 刷新草稿保护与双类型 `409` 差异恢复**：
  - 面板内部维护 `dirtyDraft`（按 `taskId` 绑定进度草稿与 HITL 说明草稿）；
  - 当后台 SSE 推送触发 `render()` 时，若当前选中任务存在未保存草稿，**保留用户输入不覆写控件**，并在编辑区顶部展示柔和提示条「后台数据已更新（最新：`<status> <progress>%`）· [同步最新并放弃草稿]」；
  - 〔V2.1〕**严格区分两类 `409` 响应**：
    1. **乐观锁数据冲突**（`result.conflict === true`，配合 §2.3(4) `updateTask` 加法式返回的 `result.current`）：保留草稿，在 Inspector 内联展示对比（「你的草稿：`doing 60%` vs 服务端最新：`doing 80%`」），提供「刷新并放弃草稿」与「基于最新快照重试提交」两个动作；
    2. **运行时认领锁冲突**（`result.code` 为 `TASK_LOCKED_BY_CLAIM` / `LEASE_SUPERSEDED` / `CLAIM_CONFLICT`，如保存瞬间被 AI 抢先认领）：保留草稿、立即调用 `onRefreshClaims()` 刷新锁状态，并展示锁冲突横幅提示（不误渲染空的 `current` 数值差异）。

#### (2) 上下游依赖可点击跳转 + 面包屑回退 + 容错

- 同时展示 **前置依赖（`upstream`）** 与 **后置依赖（`downstream`）**，均通过 `buildDependencyGraph(allTasks, task.id)` 仅做 1 跳查询（天然免疫循环依赖，对悬空不存在的任务 ID 渲染为禁用态灰色标签不崩溃）。
- `data-jump-task` 在渲染和点击分派两处均校验 `/^T-\d+$/` 白名单；时间机器模式下若目标依赖在当前历史快照中不存在，胶囊置灰并提示「该任务在当前历史快照中不存在」。
- 内部维护上限 8 步的跳转历史栈，顶栏展示 `← 返回 T-x`；关闭抽屉、切换项目或切换时间机器自动清空。

#### (3) 关联 HITL 决策就地审批与 DOM 安全

- **服务端双保险校验与三种 `decision.kind` 载荷矩阵（已源码核实 `server/decisions.mjs:256-267`）**：
  - 〔V2.1〕前端构造 `POST /api/decisions/resolve` 载荷必须严格对齐服务端校验，避免 `400 INVALID_DECISION_INPUT`：
    - `kind === 'choice'`：主按钮发送 `resolution: 'approved'` + 必填 `selectedOption`；驳回发送 `resolution: 'rejected'` + `selectedOption: null`（未选时）；
    - `kind === 'approval'`：固定传 `selectedOption: null`（非空会触发 `400`），主按钮 `'approved'` / 驳回 `'rejected'`；
    - `kind === 'input'`：固定传 `selectedOption: null`，主按钮**必须**发送 `resolution: 'answered'` + 非空 `humanNote`（传 `'approved'` 会在 `decisions.mjs:265` 触发 `400`），驳回 `'rejected'`。
  - 服务端在 `withPlanLock` 内对并发已被裁决的请求返回 `409 DECISION_ALREADY_RESOLVED`；前端在提交前做即时提示，并针对 `409 DECISION_ALREADY_RESOLVED` 展示「该决策已被他人裁决」并自动刷新。
- **裁决人身份与防 Agent 身份污染（〔V2.1〕）**：`resolvedBy` 使用 `currentHumanActor || 'human'`，且 `onResolveDecision` 在 `fetch` 前调用 `markLocalWrite()`。源码 `app.js:3536/3833` 中的 `localStorage['task-orchestration.preferredActor']` 会缓存 AI 标识（如 `'codex'`），因此计算 `currentHumanActor` 时**必须校验候选身份确认为人类**（`roster`/`team` 中 `kind === 'human'` 或 `inferActorKind(actor) === 'human'`），若为空或为 `agent` 一律回退 `'human'`，防止把人类 HITL 审批记录归因到 AI 账号下。
- **驳回联动提示**：用户点击「驳回重做」并收到 `nextAction === 'STOP_AND_REVISE'` 后，在卡片内联展示明确提示「已驳回：AI 下次轮询将收到 `STOP_AND_REVISE` 并停止修订」。
- **DOM XSS 安全红线**：所有来自 Agent 的 `question`、`context`、`options[].label/desc`、`humanNote` 以及任务/依赖 `title` 一律经 `esc()` 纯文本转义（绝不解析 Markdown 或原始 HTML）。
- **时间机器严格隔离**：当 `isTimeMachine === true` 时，**完全隐藏实时认领区块与实时 HITL 审批区块**，仅展示「历史回放快照（不显示实时认领与实时决策）」提示徽章，杜绝历史任务与实时侧车混显。

### 6.3 双语与双主题规范

- `web/i18n.js` 补齐 Inspector 全部新增中英文词条（状态分段、AI 锁定保护、草稿/409 冲突对比提示、上下游依赖、面包屑回退、就地 HITL 审批与驳回反馈）。
- 样式统一落于 `web/theme-cockpit.css`（复用现有 CSS 变量），确保 Dark / Light 双主题对比度与 `:focus-visible` 键盘焦点可见。

---

## 7. 拟定排期拆解草案（待评审定稿后写入 `plan/plan.md`）

> **并行优化**：吸收评审意见（m1），解除 `T-142` 对 `T-139 ~ T-141` 的非必要前置依赖。`T-138` 完成后，`T-139`、`T-140`、`T-141` 可完全并行；`T-142`（Inspector 独立模块）无新后端依赖，可同步并行推进，显著压缩关键路径。当前最新任务水位为 `T-137`（`M30`），新里程碑顺延为 `M31`（`T-138 ~ T-142`）。

| 任务 ID | 标题 | 依赖 | 涉及核心文件 | 核心验收标准 |
|---|---|---|---|---|
| **T-138** | 实现 API/MCP 真实版本化、`/api/meta` 同源端点与完整契约快照测试 | `[]` | `server/mcp.mjs`, `server/server.mjs`, `bin/task-cockpit.mjs`, `tests/contract.test.mjs`, `tests/__snapshots__/mcp-baseline.json` | `server/mcp.mjs` 导出冻结的 `PACKAGE_VERSION` / `SERVER_INFO` 供 `bin` 与 `/api/meta` 复用（非 `0.0.0`）；`GET /api/meta` 经 Host/Origin 校验（`http.request` 覆写头测试 403）且不出现在导出/静态 Demo；`server.mjs:updateTask` 409 加法式返回 `current` 与 `revision`；15 工具 `v1.10.0` 基线向后兼容比较器 + 动态 `toolCount === MCP_TOOL_DEFINITIONS.length` 进 `npm test`。 |
| **T-139** | 实现多 Agent 认领调度器 `plan_next_task`、跨项目软限制预检与同锁原子认领 | `[T-138]` | `server/scheduler.mjs`, `server/claim-service.mjs`, `server/mcp.mjs`, `server/server.mjs`, `tests/scheduler.test.mjs`, `tests/contract.test.mjs` | 锁前无锁 `readCrossProjectSnapshot` 含预算与坏项目隔离；`globalLimitReached`（全量计数+规范化匹配）为唯一 `block`、排期重叠降为 `warn`；L0 自持续做透传已存 `claim.actor` 原串；复用抽取自 `claim-service.mjs` 的 `applyClaimInSnapshot`，`startImmediately` 失败返回 `ok:true + CLAIMED_BUT_NOT_STARTED`；未知字段返回 `400 INVALID_INPUT`；`child_process.spawn` 多进程并发测通单候选单胜者与多候选不撞车。 |
| **T-140** | 实现任务上下文交接包 `plan_get_task_context` 与稳定 `contextVersion` 指纹 | `[T-138]` | `server/task-context.mjs`, `server/mcp.mjs`, `tests/mcp.test.mjs`, `tests/contract.test.mjs` | 独立模块两阶段执行，Git（`symbolic-ref` + 含正文词边界匹配的 `git log`）与有界 404 归档预过滤全部在 `withPlanLock` 锁外；`contextVersion` 采用 `Object.keys().sort()` 码元序、排序 `downstream`/`decisions`、对齐 `decisions.status`（无幽灵 `resolution`）且排除 `remainingMinutes`/`overdueMinutes`；404 附有界归档提示；未知字段返回 `400 INVALID_INPUT`；更新全量契约测试。 |
| **T-141** | 实现只读 `npx task-cockpit doctor` 与非破坏性 `init --client` | `[T-138]` | `server/cli-doctor.mjs`, `bin/task-cockpit.mjs`, `tests/cli-doctor.test.mjs` | `doctor` 全程只读覆盖 7 项检查（`teamPath(configRoot)` 的 `TeamConfigError` 报 `fail`、未注册 `--root` 走隔离无盘 MCP 探测、动态工具数断言）并支持 `--json`/`--strict`/双语；`init --client` 正交路由不隐式建 `plan/plan.md`、默认 dry-run、`--scope project` 省略 `--root`、软链接安全降级、字符串感知 JSONC 降级 vs 损坏 JSON 退出 1、四形态 TOML 扫描（`--force` 不盲写 TOML）、Windows 下生成 `cmd /c npx`。 |
| **T-142** | 抽离 `web/inspector-panel.js` 实现就地执行编辑、依赖跳转与就地 HITL 审批并同步双语文档 | `[]` | `web/inspector-panel.js`, `web/app.js`, `web/m5-panels.js`, `web/i18n.js`, `web/theme-cockpit.css`, `tests/inspector-panel.test.mjs`, `README.md`, `README.zh-CN.md`, `docs/USER_MANUAL.md`, `AGENTS.md` | `web/app.js` 净减行数且零回归既有 Node 模拟 DOM 测试；`m5Panels.issueState` 保留未绑定任务同步按钮；`step="1"` 保留任意进度；`claimsFetchFailed` Fail-Closed、`active` AI 锁禁改并引导 `force_release`、`stale` 不传 `leaseId`；SSE 保留草稿、区分数据 `409` 与认领锁 `409`；HITL 覆盖三类 `kind` 载荷与非 AI `currentHumanActor` 保护；DOM 全转义、双语双主题、`npm run plan:check` 与 `npm test` 通过。 |

---

## 8. 回归验证与发版前检查

1. **全量自动化验证**：每项任务完成后执行 `npm run plan:check` 与 `npm test`；发版前加跑 `npm pack --dry-run` 确认 `server/scheduler.mjs`、`server/task-context.mjs`、`server/cli-doctor.mjs`、`web/inspector-panel.js` 均随 `server/`、`web/` 自动打入 npm 包，且工作区文件保持 UTF-8（无 BOM）+ LF 行尾。
2. **跨平台重点场景**：Windows 下 `cmd /c npx` 与 TOML 四形态字符串/路径转义、符号链接降级、含 URL 损坏 JSON（退出 `1`）与合法 JSONC（降级 `0`）区分、`withPlanLock` 多进程（`spawn`）同项目并发认领竞态、detached HEAD / 0 提交空仓 / 非 Git / `safe.directory` 降级。

---

## 9. V1 → V2 评审意见处置对照表（PR 评审-禅师）

| 编号 | 评审要点 | 处置结论 | 修订位置 |
|---|---|---|---|
| **B1** | 跨项目预检不持其他项目锁，不能承诺杜绝跨项目超载 | **完全采纳**：明确定位为 best-effort 软限制，验收收窄为「同项目双 Agent 并发仅一人成功」 | §0.3, §3.5, §7 |
| **B2** | `startImmediately` 失败回退与双写顺序/崩溃恢复 | **完全采纳（对照源码核实）**：明确先 `claims.json` 后 `plan.md` 写序，失败必返 `200 ok:true + warningCode: CLAIMED_BUT_NOT_STARTED`，同 `actor` 重试幂等 | §3.6(5) |
| **B3** | TOML 检测盲区、JSONC 误判、写前备份、`atomicReplaceFile` 同卷核实 | **完全采纳（对照源码核实）**：JSONC 自动降级 dry-run、写前生成时间戳 `.bak`、TOML 去注释/字符串多形态检测且 `--force` 拒盲写、核实 `atomicReplaceFile` 同目录原子替换 | §5.2(3) |
| **B4** | `GET /api/meta` 同源防 DNS rebinding 与导出/Demo 隔离 | **完全采纳（对照源码核实）**：明确定位于 Host/Origin 校验之后并加 403 契约测试，禁止导出器与静态 Demo 暴露 | §0.6, §2.2, §2.3 |
| **M1~M2** | 契约快照覆盖完整 `inputSchema` 与输出顶层键；`version` 非 `0.0.0`；`toolCount` 动态派生 | **完全采纳** | §2.1, §2.3 |
| **M3~M7** | 别名冲突回退、L0 自持续做优先、他人 `stale` 降权并对齐 `CLAIM_STALE_CONFIRM_REQUIRED`、非全局 `block` 自动回退下一候选、错误码改 `SCHEDULER_CONFLICT` | **完全采纳** | §3.2 ~ §3.6 |
| **M8** | `contextVersion` 排除 `heartbeatAt`、纳入 `acceptance`/`milestone`/`downstream`/全量决策、稳定键序序列化 | **完全采纳** | §4.3 |
| **M9** | Git 同步调用阻塞风险与 `--grep=T-1` 误匹配 | **结合源码折中采纳**：核实既有测试同步调用 `callTool` 不可破坏，故保留同步契约，收敛为最多 2 条短超时（800ms）命令 + JS 侧 `parseCommitMessage` 精确词边界过滤，并提供 `includeGit: false` 旁路与全面降级 | §4.4 |
| **M10** | 404 已归档任务提供便宜的归档索引提示 | **完全采纳** | §4.4 |
| **M11~M13** | `doctor` 全程只读 + `--strict`；数据驱动客户端路径表；Windows `cmd /c npx`；项目级不写绝对 `--root` | **完全采纳** | §5.1, §5.2 |
| **M14~M19** | 禁前端冒用 AI 租约（改为强制解锁流程）；SSE 草稿保留与 409 差异；HITL 服务端校验（已核实）与 409/驳回提示；时间机器彻底隐藏实时侧车；DOM 全转义与 `issueLink` 纯数据替代 HTML 注入；悬空/循环依赖容错 | **完全采纳** | §0.4, §6.1, §6.2 |
| **m1~m10** | 并行排期解除 `T-142` 强依赖、去行号引用、限流常量、Unicode 箭头、`Ctrl+Enter` 作用域、`step="1"` 滑块、窄 props 接口 | **全部采纳** | §3.2, §3.5, §6.1, §6.2, §7 |

---

## 10. V2 → V2.1 架构复核修订对照表（顶级架构师-泽明）

| 编号 | 复核发现与源码证据 | 修订决策 | 修订位置 |
|---|---|---|---|
| **A1** | `withPlanLock` 为同步不可重入锁（`plan-lock.mjs:71-99`），`withClaimsSnapshot` 会执行写盘的 `reconcileDoneClaims`（`claim-service.mjs:9-24`），锁内读他项或调带锁函数会死锁/阻塞事件循环 | 确立三条锁硬规则：跨项目只读严禁加锁（对齐 `server.mjs:407-408`）、锁内查决策改用无锁 `readDecisions`（`decisions.mjs:43`）、Git 与归档扫描全移出临界区 | §0.3, §3.2, §3.5, §3.6, §4.1 |
| **A2** | `bin/task-cockpit.mjs:18-24` 已有一份回退 `'1.0.0'` 的版本读取，`mcp.mjs:549` 会回显客户端 `protocolVersion`；`server.mjs:398-400` 校验 `Host` 且无 `Origin` 放行 | 统一由 `mcp.mjs` 导出冻结 `PACKAGE_VERSION` / `SERVER_INFO`；测试区分“回显/缺省”并用 `http.request` 覆写 `Host`/`Origin` 测 403；明确 `apiVersion` 递增条件 | §2.1, §2.2, §7 |
| **A3** | 现服务端无通用 `additionalProperties` 校验（仅 `plan_update_task` 白名单 `403`，`mcp.mjs:462-466`）；HTTP `updateTask` 409 无 `code` 且缺 `current`（`server.mjs:266,278`） | 新增 2 工具与 `/api/claims/next` 服务端自检未知字段返回 `400 INVALID_INPUT`；MCP/HTTP 错码双口径建契约；`updateTask` 409 加法式补 `current` 与 `revision`；用向后兼容比较器对比 `v1.10.0` 基线 | §2.3, §6.2(1), §7 |
| **A4** | `readTeamConfig` 遇别名冲突直接抛 `TeamConfigError`（`team.mjs:22-88`）；`maxActiveClaims=10` 截断导致 `dailyLimit>10` 失效；排期叠加 `block` 为死分支或自锁；`claimTask` 精确比对 `actor` 原串（`claims.mjs:156,190,212`） | `team.json` 异常降级空配置+`TEAM_CONFIG_INVALID` 告警；预检全量计数仅截断样本；`globalLimitReached` 为唯一 `block`，排期重叠降为 `warn`；L0 续做透传 `current.actor` 原串 | §3.2, §3.5, §3.6(2,4) |
| **A5** | `claim-service.mjs:41-65` 已实现双写与 `CLAIMED_BUT_NOT_STARTED`；同进程 `Promise.all` 会被 `Atomics.wait` 串行化，且多候选场景双 Agent 会领不同任务而非仅一人成功 | 抽取共用 `applyClaimInSnapshot` 消除双写分叉；透传 `LOCK_BUSY`（`retryable: true`）；用 `spawn` 多子进程按单/多候选两类口径验收 | §3.6(5,7,8), §7, §8 |
| **A6** | `plan_get_task_context` 塞入 `mcp.mjs` 加剧 `T-139/T-140` 冲突；锁内扫描 `plan/archive/` 阻塞事件循环（`archive.mjs:153-180`） | 抽离独立 `server/task-context.mjs`；两阶段锁分离；404 归档查找限 30 文件/2MB/150ms 并用行首正则预过滤 | §1, §4.1, §4.4, §7 |
| **A7** | `git rev-parse --abbrev-ref HEAD --short HEAD` 实测会输出两行分支名而无短哈希；只扫 `%s` 会漏掉 `readGitCommits`（`sync-git-progress.mjs:207`）支持的正文任务引用 | 改用 `git symbolic-ref --quiet --short HEAD` + `git log -n 50 --format=...%b%x1e`，处理 detached HEAD（`branch: null`）、0 提交空仓与正文词边界匹配 | §4.4, §8 |
| **A8** | `decisions.mjs:270` 无 `resolution` 字段（写 `status`）；`evaluateClaims` 附加动态 `remainingMinutes`/`overdueMinutes`（`web/claims.js:33`）；`localeCompare('en')` 受 ICU 影响且慢 | 修正 `decisions` 指纹字段并按 ID 排序；排序 `downstream`；显式排除动态分钟数；`stableStringify` 改用 `Object.keys().sort()`；`nextAction` 同毫秒用 `DEC-<n>` 破平局 | §4.3, §4.4, §7 |
| **A9** | `team.json` 位于 `configRoot`（`team.mjs:18`）且异常在调度/团队视图均为失败而非警告；`workspaces.json` 存在时 `createMcpService` 空 `projectId` 会偏向 `default` 项目（`workspaces.mjs:32-40`） | `doctor` 区分侧车路径并将 `TeamConfigError` 统一标 `fail`；未注册 `--root` 用隔离实例探测 MCP；动态校验 `MCP_TOOL_DEFINITIONS.length` | §5.1, §7 |
| **A10** | `bin/task-cockpit.mjs:250` 路由若未独占分流会误执行 `initProject(cwd)`；未建父目录或覆盖软链接会失败/毁坏 dotfiles；简陋正则会把含 URL 的坏 JSON 误判为 JSONC | `init --client` 独占路由不连带初始化计划；`--scope project` 固定省略 `--root`；`--apply` 按需建目录并对软链接降级；字符串感知 JSONC 校验（剥离后能 `JSON.parse` 才降级）；四形态 TOML 扫描与末尾补 `\n` | §5.2, §7, §8 |
| **A11** | `m5Panels.issueMarkup`（`m5-panels.js:718-731`）为未绑定任务也渲染同步按钮；`/api/claims` 失败或 `stale` 传入旧 `leaseId`（`claims.mjs:234`）会破坏安全或触发 `LEASE_SUPERSEDED`；防冒用属前端+审计约束（`claims.mjs:229-242`） | 改用 `m5Panels.issueState` 并保留同步按钮；新增 `claimsFetchFailed` Fail-Closed、`stale` 禁带 `leaseId`、数据 `409` vs 锁 `409` 分流；要求 `markLocalWrite()` 抑制误提示；单测固化防冒用载荷 | §0.4, §6.1, §6.2(1), §7 |
| **A12** | `decisions.mjs:256-267` 对 `input` 类要求 `resolution: 'answered'`；`preferredActor` 会存 AI 名（`app.js:3536,3833`）；既有 Node 模拟 DOM 测试依赖 `docListeners.click[0]` 与 `?.classList?.` | 固化三类 `kind` 载荷矩阵；`currentHumanActor` 校验非 Agent 后回退 `'human'`；保留 `document` `click` 转调、可选链与 `<time datetime>` 等测试兼容契约 | §6.1, §6.2(3), §7 |

> **架构定稿结论**：经 V2.1 核实与修订，文档在并发锁边界、MCP/HTTP 双口径契约、Git/TOML/JSONC 跨平台兼容性及前端模块与既有测试兼容上已无架构级阻塞缺陷。**建议定稿**，可按第 7 节 `M31（T-138 ~ T-142）` 写入 `plan/plan.md` 启动研发。
