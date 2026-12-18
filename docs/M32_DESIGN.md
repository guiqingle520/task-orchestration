# M32 阶段详细技术设计规范（V2 · 架构复核修订稿）

本文档定义里程碑 **M32（业务规划工作台、零依赖 Excel 导入与桌面免命令行安全升级）** 的技术架构、数据与接口契约、零依赖异步 `.xlsx` 解析与安全护栏、规划表与草稿三方合并状态机、桌面启动器与 A/B 两阶段自动回退机制以及验收矩阵。

> **状态说明**：本版本为 **V2 架构复核修订稿**（目标发版 `v1.12.0`），已对照仓库当前源码逐项核验并完整吸收 **顶级架构师-泽明** 的评审意见（3 Blocker / 24 Major / 7 Minor 与 ADR，处置明细见第 10 节），修订要点以 `〔V2〕` 标注。已同步将 [`plan/plan.md`](../plan/plan.md) 中的 `M32` 更新为 **`T-151 ~ T-159`（交付日 `2027-01-05`）**，待用户确认后启动编码。

---

## 0. 核心架构约束与既定拍板边界

1. **严格零第三方运行时依赖**：继续仅使用 Node.js >= 18 内置标准库（含 `node:zlib`、`node:worker_threads`、`node:fs`、`node:path`、`node:crypto`、`node:http`、`node:child_process`、`node:net`、`node:os`、`node:test`）与原生浏览器 ES Module / DOM / SVG，无需 `npm install`。
2. **`plan/plan.md` 零新增字段**：严格遵守 `docs/PLAN_SPEC.md` YAML 子集，不向 `plan/plan.md` 的 YAML front matter 增删任何字段；始终遵循非空 `milestones` 与 `tasks` 规则及严格 `/^T-\d+$/` 任务 ID 规范；导入管线将字段中的 ASCII 双引号 `"` 规范化替换为全角 `“”` 并清洗换行符 `[\r\n]`，且最终以 `serializePlanMarkdown` → `parseFrontMatter` 往返校验为准。
3. **既有契约向后兼容边界**：
   - 不修改既有 17 个 MCP 工具及 `tests/__snapshots__/mcp-baseline.json`；
   - **保持 `GET /api/meta` 现有顶层键集合（`name`, `version`, `apiVersion`, `mcp`, `demoMode`, `features`）与 6 个 `features` 键（`claims`, `hitl`, `archives`, `nextTaskScheduler`, `taskContextPack`, `inspectorInlineEdit`）不变**（避免破坏 `tests/contract.test.mjs` 的精确键集合断言），M32 能力通过独立端点 `/api/projects/create-managed`、`/api/plan/validate`、`/api/import/xlsx`、`/api/update/*` 暴露；
   - 所有新增 HTTP 端点统一位于 `server/server.mjs` 的 Host/Origin 同源校验之后、`?project=` 解析之前；
   - 〔V2〕**统一路由收敛**：所有 M32 HTTP 路由收口于 `server/routes-m32.mjs`（导出 `handleM32(req, res, url, ctx)`），`server/server.mjs` 仅增一行分发，避免并行分支修改 `server/server.mjs` 同一区间造成合流冲突；
   - 〔V2〕**离线导出与 Live Demo 隔离红线**：`server/exporter.mjs` 与 `scripts/build-live-demo.mjs` 严禁引入新 Web 模块，并在测试中增加明确断言——导出产物与 Live Demo HTML 中绝不包含 `/api/import`、`/api/update`、`create-managed` 字符串。
4. **并发、锁与主线程不阻塞边界**：
   - `plan/plan.md` 与 `workspaces.json` 写盘继续统一经过 `server/plan-lock.mjs` 的 `withPlanLock` + `atomicReplaceFile`；
   - 〔V2〕**异步与工作线程隔离**：`.xlsx` 解压改用异步 `zlib.inflateRaw`，XML → 单元格解析放入 `node:worker_threads`（配置 `resourceLimits` 与 5 秒超时，全局并发限 1，第 2 个请求返回 `429`）；npm 联网版本检查与包安装全部异步或子进程执行，绝不阻塞 HTTP 主线程与其他项目 SSE/读写；
   - 桌面升级采用独立 `runtime/upgrade.lock` 目录互斥锁（复用 `plan-lock.mjs` 死锁回收逻辑且 `staleLockMs > npmTimeoutMs`），禁止与 `plan-lock` 交叉持锁。
5. **升级向后兼容红线**：
   - 〔V2〕**禁止破坏性数据迁移**：新版写入 `~/.task-cockpit`（包含 `claims` / `decisions` / `owners` / `capacity` / `workspaces` / `update-state`）仅允许向后兼容地追加可选字段，确保发生自动回退后旧版本仍能无报错读取全部本机与项目数据。
6. **前端模块化瘦身与双语就地交付原则**：
   - 新功能抽离为 `web/plan-draft.js`、`web/wbs-table.js`、`web/plan-import.js`、`web/desktop-update.js`，全部采用纯函数或窄 props 回调设计，控制 `web/app.js` 胶水层增量；
   - 〔V2〕各 UI 任务（`T-151`、`T-154`、`T-155`、`T-156`、`T-157`）在各自完成标准内自带 `web/i18n.js` 中英文映射与验证，避免后期集中补漏引发回归。

---

## 1. 总体架构与模块关系

```mermaid
flowchart LR
  subgraph ENTRY["CLI 与桌面启动器层"]
    CLI["bin/task-cockpit.mjs (desktop 子命令)"]
    SUP["runtime/supervisor.mjs (固定端口与 A/B 回退)"]
    ICON["桌面快捷入口 (Win .lnk+.cmd / macOS .command)"]
  end

  subgraph SRV["服务端模块 (Node >= 18)"]
    HTTP["server/server.mjs (同源校验与一行分发)"]
    RM32["server/routes-m32.mjs (M32 统一路由)"]
    WS["server/workspaces.mjs (resolveManagedRoot + 锁)"]
    XLSX["server/xlsx-parser.mjs (inflateRaw + Worker 池)"]
    UPD["server/desktop-updater.mjs (candidate 两阶段升级)"]
    LOCK["server/plan-lock.mjs (withPlanLock)"]
  end

  subgraph WEB["前端工作台模块 (原生 ESM)"]
    APP["web/app.js (胶水层与状态协调)"]
    ANA["web/analysis.js (createWorkingDayCalendar)"]
    DRAFT["web/plan-draft.js (三方合并与撤销栈)"]
    WBS["web/wbs-table.js (规划表 WBS 视图)"]
    IMP["web/plan-import.js (三合一导入与 CSV 导出)"]
    DUPD["web/desktop-update.js (顶栏升级徽章与确认)"]
  end

  subgraph STORE["本机持久化事实源"]
    PLAN["plan/plan.md (YAML + 验收正文)"]
    MPROJ["~/.task-cockpit/projects/<slug>/plan/plan.md"]
    RUNT["~/.task-cockpit/runtime/ (versions + current.json)"]
  end

  ICON --> SUP
  CLI --> SUP
  CLI --> UPD
  SUP -->|PORT + TASK_COCKPIT_MANAGED=1 + cwd=managedRoot| HTTP
  HTTP --> RM32
  RM32 --> WS
  RM32 --> XLSX
  RM32 --> UPD
  WS --> LOCK
  LOCK --> PLAN
  WS --> MPROJ
  UPD --> RUNT
  APP --> DRAFT
  APP --> WBS
  APP --> IMP
  APP --> DUPD
  DRAFT --> ANA
  WBS --> DRAFT
  IMP -->|POST /api/import/xlsx| RM32
  IMP -->|POST /api/projects/create-managed| RM32
  DRAFT -->|POST /api/plan/save| HTTP
  DUPD -->|/api/update/*| RM32
```

---

## 2. 托管根目录、新建项目、空态引导与工作模式（T-151）

### 2.1 托管根目录 `resolveManagedRoot()` 与工作区并发安全（`server/workspaces.mjs`）

- 〔V2 · B1〕**永不回退到包目录 `root`**：
  - 源码现状：`server/server.mjs:41` 使用 `configRoot = TASK_COCKPIT_HOME || root`、`server/workspaces.mjs:21-22,31` 在无 `workspaces.json` 时把包目录 `root` 作为 fallback 项目写进注册表。若桌面启动器从版本槽启动或开发者运行 `npm start`，托管项目将落入 `versions/<ver>/` 并在两次升级 GC 后永久丢失。
  - 修订方案：导出 `resolveManagedRoot()`，固定解析为 `process.env.TASK_COCKPIT_HOME || join(homedir(), '.task-cockpit')`，**绝对禁止回退到包根目录 `root`**；`create-managed` 仅使用 `join(resolveManagedRoot(), 'projects', slug)`。
  - `supervisor.mjs` 拉起 `server.mjs` 时必须显式注入：`TASK_COCKPIT_HOME=<managedRoot>`、`TASK_COCKPIT_PROJECT_ROOT=<managedRoot>/projects`、`PORT=<desktopPort>`、`TASK_COCKPIT_MANAGED=1`，并将子进程 `cwd` 固定为 `<managedRoot>`（避免 Windows 目录句柄占用导致旧版本槽无法 GC）。
- 〔V2 · M1〕**`workspaces.json` 跨进程加锁**：
  - 把 `workspaces.mjs` 中 `add` / `remove` / `setDefault` / `createManaged` 的读改写操作统一包入 `withPlanLock(configPath, ...)`，防止浏览器多标签、`ensureWorkspaceForCwd` 与 `MCP registerWorkspace` 并发写入造成注册丢失与孤儿目录；
  - 启动或列出工作区时扫描 `<managedRoot>/projects/*/plan/plan.md`，若发现未登记在 `workspaces.json` 中的合法托管计划，在界面提示「发现未注册的本机托管计划 · 一键恢复」。
- 〔V2 · M2〕**安全 `slug`、原子抢占与大小写安全边界**：
  - 基于项目名称生成安全 `slug`（提取 `[a-zA-Z0-9_-]` 前缀，中文/特殊字符回退 `proj` + 8 位短哈希），先对托管父目录执行 `realpathSync`（兼容 `~/.task-cockpit` 本身为符号链接或 Windows Junction）；
  - 使用**不带 `recursive` 的 `mkdirSync(targetDir)`** 原子抢占目录（目录已存在抛出 `EEXIST` 直接返回 `409`）；初始化期间任何校验或写盘失败，**仅 `rmSync` 本次新建的 `targetDir`**；
  - `assertInside` 两端先做 `realpathSync` 归一化，在 `win32` 平台对比路径时忽略大小写。

### 2.2 新增接口：`POST /api/projects/create-managed` 与 `POST /api/plan/validate`

均位于 `server/routes-m32.mjs`（Host/Origin 同源校验之后、`?project=` 解析之前，且在 `demoMode === true` 时返回 `403 DEMO_READ_ONLY`）：

- **`POST /api/projects/create-managed`**（请求上限 `1 MB`）：
  - 请求体：`{ name, starter: 'blank' | 'import', startDate?, initialPlan?, calendar?, dryRun? }`；
  - `name` 经规范化清洗（去除换行、ASCII `"` 转全角 `“”`，长度 `1..100`）；
  - `starter === 'blank'` 生成 `M1` + `T-1`；`starter === 'import'` 校验 `initialPlan`；
  - 〔V2 · M15〕**`dryRun: true` 预检唯一事实源**：执行 `normalizePlan` → `validate` → `serializePlanMarkdown` → `parseFrontMatter` 全套服务端往返校验，返回 `{ ok, valid, normalizedPlan, errors, warnings }` 且**零磁盘写入**；
  - 〔V2 · M10〕**独立新项目工作日历**：支持可选 `calendar` 字段，落盘时同步原子写入新项目的 `plan/capacity.json`；未传时使用干净默认日历（排除周末、无节假日），**绝不误借当前已打开项目的工作日历**；
  - 正式创建时用 `flag: 'wx'` 独占写 `plan/plan.md`，在 `withPlanLock(configPath, ...)` 内登记至 `workspaces.json` 并注册 `watchProject`，返回 `200 { ok: true, project, planPath }`。
- **`POST /api/plan/validate`**（置于 `?project=` 之前，请求上限 `1 MB`）：
  - 供导入「追加到当前计划」或本地草稿预检调用，执行与 `create-managed (dryRun: true)` 完全相同的往返校验逻辑，避免前端复制校验规则导致漂移。

### 2.3 空态引导与错误码对齐

- 〔V2 · M3〕在 `server/server.mjs` 的 `GET /api/plan` 响应中加法式补充 `code` 字段（`tests/contract.test.mjs` 对 `/api/plan` 使用 `hasKeys` 必检子集断言，加法扩展完全兼容）：
  - 缺失计划文件：`code: 'PLAN_MISSING'`；
  - 计划存在但 YAML 语法或结构校验失败：`code: 'PLAN_PARSE_ERROR'`。
- 前端严格依据 `code === 'PLAN_MISSING'` 展示 4 入口起盘引导页（**空白规划表 / Excel·CSV·`.xlsx` 导入 / 粘贴会议纪要大纲 / 关联已有目录**）；遇 `PLAN_PARSE_ERROR` 则保留错误详情修复提示，绝不引导覆盖用户已有损坏文件。

### 2.4 「业务规划（`business`）/ 研发协同（`dev`）」工作模式切换

- **持久化与安全自动探测**：
  - 按项目持久化于 `localStorage['task-orchestration.workspaceMode.<projectId>']`（`'business' | 'dev'`）；
  - 〔V2 · M5〕**防止父目录 dotfiles Git 误判**：`scripts/sync-git-progress.mjs` / 服务端在探测项目是否为 Git 仓库时，先执行 `git rev-parse --show-toplevel`（并比对归一化 `realpathSync` 后的 `repoRoot`）或设置 `GIT_CEILING_DIRECTORIES`，避免 `~/.task-cockpit` 位于用户 dotfiles Git 仓内时把纯托管计划误判为 `dev` 模式；
  - 无本仓库 Git 提交且无活跃 AI 认领与待办 HITL 决策 → 默认 `'business'`；否则默认 `'dev'`。
- **业务模式减噪与认领锁保护**：
  - 顶栏隐藏 `同步 Git`；`pendingDecisions === 0` 时隐藏 `决策 0`（**一旦存在待办决策强制展示**）；
  - 隐藏表单认领字段、故事点、Issue 同步与在岗智能体筛选，文案去技术化；
  - 〔V2 · M4〕**认领锁铁律**：`business` 模式下前端**永不发送 `forceOverrideClaims: true`**；当任务存在活跃认领时，WBS 行置为只读并明确展示持锁人提示，阻止业务用户误踢掉 AI 租约。

---

## 3. 工作日历扩展、草稿三方合并状态机（T-152）与 WBS 规划表（T-154）

### 3.1 `web/analysis.js` 工作日历纯函数扩展

- 〔V2 · Minor〕导出 **`createWorkingDayCalendar(calendarConfig = {})`**：一次构建 `holidays` / `workdays` Set 与 `excludeWeekends` 配置对象，提供 `isWorkingDay(dateStr)`、`nextWorkingDay(dateStr)`、`nextWorkingDayAfter(dateStr)`、`addWorkingDays(startStr, durationDays)` 方法，供 `plan-draft.js` 在 2000 行级联顺推时复用（`O(1)` 集合查询，避免每次重建 `Set` 退化为 `O(H × 天数)`）；同时保留独立纯函数便捷导出：
  - 严格 **inclusive（含首尾）**语义：`durationDays >= 1` 整数，`countWorkingDays(start, end, cfg) === durationDays`；
  - 最大搜索步长 **`MAX_CALENDAR_SEARCH_DAYS = 3650`** 天，防止全假期死循环。

### 3.2 `web/plan-draft.js` 草稿、三方合并与冲突恢复状态机

无 DOM 依赖纯状态机（支持 Node 独立单测）：

- **撤销与快照栈**：维护 `basePlan`、`baseRevision`、`present`、`undoStack` / `redoStack`（上限 **50 步**），支持里程碑与任务增删改排序、自动避开已有与 `archiveMeta` 编号生成新 ID、工期算结束日、前置依赖下拉增删与一键「接上一项」。
- 〔V2 · M8〕**级联顺推安全边界**：
  - 仅作用于 `status === 'todo' || status === 'blocked'` 的下游任务；
  - 遇到 `status === 'doing'`、`status === 'done'` 或处于活跃认领（`active` claim）的任务时**立即停止顺推并在冲突汇总中标红提示**，绝不篡改已开工/已完成任务的历史与实际日期。
- 〔V2 · M9〕**依赖冲突语义严格对齐服务端**：
  - 高亮与保存阻断完全复用 `web/metrics.js` 的 `findNewDependencyConflicts(basePlan, present)` 判定（`overlap = upstream.end - downstream.start <= 0` 即放行，**同日接续合法**，且只拦截新增冲突或恶化重叠），绝不对存量合法计划大面积误报标红；
  - `nextWorkingDayAfter` 仅用于新建任务选择「接上一项」或导入缺省推算时的默认建议排期。
- 〔V2 · M6/M7/M21〕**SSE 精准去重、三方合并 `rebase()` 与本地草稿恢复**：
  - **SSE revision 去重**：收到 `plan-change` 事件后先请求 `GET /api/plan` 对比 `latest.revision === baseRevision`；若 `revision` 未变（说明仅 `claims`/`owners`/`decisions` 侧车变动），直接更新侧车态并静默忽略，不打扰编辑；
  - **任务级三方合并 `rebase(latestPlan, latestRevision)`**：对比 `(basePlan, latestPlan, present)`——用户未修改的任务直接无感采纳 `latest`；双方修改不同字段自动合并；仅当同一任务的同一字段同时被双方改写时标为冲突并逐条引导用户取舍；
  - **`localStorage` 草稿持久化**：将草稿按 `localStorage['task-orchestration.draft.<projectId>.<baseRevision>']` 持久化（桌面固定端口后 origin 稳定），重载/升级重启后自动提示恢复；
  - 监听服务端 SSE `update-pending` 事件：若存在未保存草稿，向用户弹出保存或否决提示，防止热重启丢失编辑内容；
  - 保存统一调用 `POST /api/plan/save`：`business` 模式下备注留空自动生成单行汇总摘要（满足 `reason.length >= 2`）；`dev` 模式维持必填原因校验。

### 3.3 `web/wbs-table.js` 规划表视图（T-154）

- 时间线视图模式切换扩展为 **`[ 规划表 | 甘特图 | 看板 ]`**（`wbs` / `gantt` / `kanban`）；
- 按阶段分组、行内编辑标题/负责人/工期/开始日/结束日/前置任务多选下拉/状态进度；支持 `Tab` 切格、`Enter` 同阶段新增行；
- 依据 `/api/claims` 自动锁定 `active` 认领任务行（只读标徽）并显示级联阻断原因；所有文本经 `esc()` 纯文本转义，原生支持 `web/i18n.js` 双语切换。

---

## 4. 零依赖异步 `.xlsx` 解析引擎（T-153）

### 4.1 传输入口与异步资源隔离（`server/xlsx-parser.mjs` + `server/routes-m32.mjs`）

- **唯一二进制端点**：`POST /api/import/xlsx`（Host/Origin 校验之后、`?project=` 之前；仅接受 `application/octet-stream`，显式拒绝 `text/plain`、`multipart/form-data` 与非二进制请求，返回 `415`）。
- 〔V2 · M11/M17〕**专用流式限流读体 `withRawBody`**：先校验 `Content-Length`（缺失或超 `5 MB` 立即返回 `413` 并调用 `req.destroy()`），同时在 `data` 事件累计字节超限时立即 `req.destroy()`，避免大包撑爆内存。
- 〔V2 · M11〕**异步解压 + `worker_threads` 隔离**：
  - ZIP 条目解压全部使用异步 `zlib.inflateRaw`（运行于 libuv 线程池，不卡主线程事件循环），按**实际输出字节数**控制 `maxOutputLength = Math.min(maxEntryBytes, remainingBudget)`；
  - XML 字符串解析与单元格矩阵构建移入独立的 `node:worker_threads` 解析器（配置 `resourceLimits` 与 **5 秒超时**）；同时最多运行 **1 个** 解析 Worker，第 2 个并发解析请求立即返回 **`429 XLSX_PARSER_BUSY`**，保护本地服务稳定性。

### 4.2 魔数、加密容器与 ZIP 硬护栏

| 文件特征 | 检测方法 | 响应码与语义 |
| --- | --- | --- |
| `50 4B 03 04` (`PK\x03\x04`) | 校验 EOCD 与 Central Directory | 进入按需 OOXML 解压 |
| `D0 CF 11 E0`（OLE2/CFB 容器） | 〔V2 · M12〕扫描 CFB 目录扇区 UTF-16LE `EncryptedPackage` | 命中返回 **`400 ENCRYPTED_XLSX_UNSUPPORTED`**（提示取消工作簿密码）；未命中返回 **`400 LEGACY_XLS_UNSUPPORTED`**（提示另存 `.xlsx`/`.csv`） |
| 含 ZIP64（大小/偏移 `0xFFFFFFFF` 或 `0x07064b50`）、bit0 加密标志、重名条目 | Central Directory / Local Header 检查 | **`400 INVALID_XLSX`** 或 **`413 XLSX_LIMIT_EXCEEDED`** |
| XML 含 `<!DOCTYPE` 或 `<!ENTITY` | Worker 内线性扫描检查（先于正则/解析） | **`400 UNSAFE_XML`** |

- 〔V2 · M17〕**ZIP 偏移与按需解压细则**：
  - 冻结限流常量：`maxRawBytes: 5MB`、`maxEntries: 200`、`maxEntryBytes: 16MB`、`maxTotalUncompressedBytes: 32MB`、`maxRowsPerSheet: 2000`、`maxColsPerRow: 64`；
  - 数据起始偏移严格按 **`localHeaderOffset + 30 + localNameLen + localExtraLen`** 读取（从本地头读取 `extraLen`，避免部分工具本地头与中央目录 `extraLen` 不一致导致解错偏移）；
  - 仅按需懒解压 `xl/workbook.xml`、`xl/_rels/workbook.xml.rels`、`xl/sharedStrings.xml`、`xl/styles.xml` 与工作表 XML，不盲解 200 个无关嵌入资源；
  - XML 分词采用基于 `indexOf` 的**线性扫描状态机**，禁止在最多 16 MB 的 XML 文本上使用回溯正则（防 ReDoS）。

### 4.3 OOXML 日期、样式与跨 库路径兼容

- 〔V2 · M14〕**关系路径归一化**：`xl/_rels/workbook.xml.rels` 中 `Target` 若以 `/` 开头（如 openpyxl 生成的 `/xl/worksheets/sheet1.xml`）按包根解析，否则相对 `xl/` 解析；归一化后仅在内存 ZIP 条目 Map 中**忽略大小写**查找，仅当归一化后含 `..` 越界或条目不存在时拒绝。
- 〔V2 · M13〕**中英文 Excel 日期全识别与 UTC 精确换算**：
  - 内置日期格式 ID 完整覆盖 **`14–22`、`27–36`、`45–47`、`50–58`**（含中文 Excel 常见的 `31 = yyyy"年"m"月"d"日"`）；
  - 自定义 `formatCode` 先剥离引号内字面量与 `[Color]`/`[$-...]` 区域前缀，再按规则 **“含 `d` 或 `y`；或含 `m` 且前后紧邻字符非 `h`/`s`”** 判断（彻底避免把 `h:mm`、`[h]:mm` 时长误判为日期）；
  - `workbookPr` 的 `date1904` 同时兼容 `"1"` 与 `"true"`；序列号换算全程使用 **`Date.UTC` 整数天数**计算，杜绝中国等历史夏令时时区偏差一天；
  - 完整提取 `<mergeCells>` 返回 `merges` 元数据供导入向导使用。

---

## 5. 三合一快速导入向导与 Excel(CSV) 导出（T-156）

模块 `web/plan-import.js`（浏览器与 Node 共享纯解析引擎）：

1. **统一四入口**：
   - `.xlsx` 拖拽/上传（调 `/api/import/xlsx`、支持多 Sheet 切换与横向/纵向合并单元格向下继承）；
   - `.csv` 上传（RFC 4180 解析 + 剥离 UTF-8 BOM + 内置标准 CSV 模板下载）；
   - Excel / WPS / 飞书 `Ctrl+V` TSV 粘贴；
   - 会议纪要 / 大纲文本解析（`#` 阶段、`@` / `|` 负责人、`3天/3d` 工期、`接上一项` 依赖、纯清单兜底）。
2. 〔V2 · Minor〕**合并与继承对齐**：TSV 与 CSV 导入同样应用「阶段列为空时继承上一行阶段名」的启发式规则，并把导出 CSV 的表头（`里程碑ID`、`任务ID`、`计划开始`、`计划结束`、`有效工作日`）全量纳入列映射同义词表。
3. 〔V2 · M15/M16/Minor〕**清洗、依赖重映射与唯一事实源预览**：
   - 清洗字段时将 ASCII `"` 替换为全角 `“”` 保留原意，清洗换行符，导入文本中若含防 CSV 公式注入的前导单引号 `'` 则自动剥离；
   - 预览阶段统一调用 `POST /api/projects/create-managed (dryRun: true)` 或 `POST /api/plan/validate` 执行 `serializePlanMarkdown -> parseFrontMatter` 往返校验；
   - 追加导入时按全局水位 `archiveMeta.nextTaskId` / `nextMilestoneId` 重新编号，并先建立 `oldId -> newId` 映射表重改全部 `deps`（支持源表行号或原 `T-x`），无法解析的前置引用保留到警告面板提示用户，绝不静默吞掉；
   - `demoMode === true` 时禁止写入新托管项目（返 `403`），仅可预览或在内存演练。
4. **一键导出 Excel (`.csv`)**：输出带 UTF-8 BOM 的标准 `.csv`（含全量字段与有效工作日），对 `=`、`+`、`−`/`-`、`@`、`\t`、`\r` 开头单元格前置 `'` 防公式注入，并补充 **导出 → 再导入往返测试**。
5. **存量编号说明**：记录「删除任务后仅扫描活跃计划与归档的 ID 水位可能与历史 Git 提交中 `T-xxx` 编号重合」为既有存量待办，不列入 M32 破坏性修改范围。

---

## 6. 后台更新检查（T-155）与桌面启动器/两阶段安全升级（T-157）

按评审结论（B3）与 ADR，将更新能力严格拆分为**低风险检查提示（`T-155`，必进 `v1.12.0`）**与**高风险桌面启动器及 A/B 自愈升级（`T-157`，受发布门禁控制）**。

### 6.1 低风险更新检查与顶栏提示（`T-155`，必进 `v1.12.0`）

- **状态文件**：`join(resolveManagedRoot(), 'update-state.json')`（`{ policy: 'weekly' | 'daily' | 'manual', checkIntervalHours: 168, lastCheckedAt, latestVersion, releaseUrl, lastError, dismissedVersion }`）。
- **零阻塞异步检查**：每 7 天异步检查一次 npm registry（`TASK_COCKPIT_REGISTRY` → `npm config get registry` → `https://registry.npmjs.org/`，校验 HTTPS，3 秒超时，断网静默跳过）；严格校验返回版本号符合 `/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/`。
  - 〔V2 · M22〕**企业代理环境兜底**：由于 Node 18–22 原生 `fetch`/`https` 默认不读取 `HTTP_PROXY` 环境变量，在**手动触发检查**失败时可回退执行 `process.execPath <npm-cli.js> view task-cockpit version`（带 6 秒超时），并始终在提示区展示可手动检查与复制升级命令（`npm install -g task-cockpit@latest`）。
- **同源更新检查路由（`server/routes-m32.mjs`）**：
  - `GET /api/update/status`：返回当前版本、最新版本、`updateAvailable`、`managed`（`TASK_COCKPIT_MANAGED === '1'`）、`instanceId`（每次进程启动生成的 UUID）、`configRootFingerprint`（`resolveManagedRoot()` 路径指纹）、`policy`、`lastError`、`lastRollback`、`candidateVersion`、`installGuide`；
  - `POST /api/update/check`（10 秒防抖冷却）；
  - `POST /api/update/dismiss`（记录暂不提示版本）。
- **前端模块 `web/desktop-update.js`**：在顶栏渲染温和徽章；非托管模式下点击可一键复制命令行升级命令并给出说明；托管模式下触发 `T-157` 升级流程。

### 6.2 桌面免命令行启动器与固定端口单实例（`T-157`）

- **CLI 子命令**：`npx task-cockpit desktop [--install | --uninstall | --status | --repair] [--policy weekly|daily|manual] [--console]`
  - `--uninstall`：仅卸载桌面入口与 `runtime/`，**绝不触碰 `projects/`**；
  - 〔V2 · B2〕**`--repair` 自修复入口**：一键重写最新 `supervisor.mjs` 与桌面快捷方式、清除卡死的 `candidate*` 字段并回收僵尸 `upgrade.lock`，解决“第一版启动器或升级器损坏后顾问无门排障”的问题。
- 〔V2 · M18〕**Windows / macOS 启动器硬化**：
  - **弃用 VBScript**：Windows 11 24H2 已将 VBScript 列为按需功能且企业常禁用 WScript。改用桌面 `.lnk` 快捷方式直接指向 `runtime/launch.cmd` 并设为最小化窗口；`launch.cmd` 用 `start "" /min` 拉起 `supervisor.mjs` 后立即退出；`supervisor.mjs` 再以 `{ detached: true, windowsHide: true }` 拉起服务实现静默运行；
  - **桌面路径与环境变量传参**：Windows 获取桌面路径必须调用 `[Environment]::GetFolderPath('Desktop')`（兼容 OneDrive 重定向与中文系统路径），生成 `.lnk` 时所有路径参数通过**环境变量**传给 `powershell -NoProfile -NonInteractive`，禁止字符串拼接防命令注入；若系统禁用 PowerShell，自动降级在桌面生成可双击的 `任务驾驶舱.cmd`；
  - **Node 可执行文件兜底**：安装时将当前 `process.execPath` 绝对路径写入 `launch.cmd` / `任务驾驶舱.command` 作为首选，系统 `where node` / `which node` / Homebrew & nvm 常见路径作为兜底，解决双击启动时环境变量缺失导致找不到 `node` 的问题。
- 〔V2 · M19〕**固定端口单实例锁与指纹校验**：
  - 桌面模式采用固定端口（默认 **`5199`**，可在 `desktop` 安装或配置中指定）充当互斥锁并保障浏览器 `localStorage` origin 永不漂移；
  - 新开 `supervisor.mjs` 若监听 `5199` 报 `EADDRINUSE`（或检测到活跃 `instance.json`），向 `http://127.0.0.1:<port>/api/update/status` 发起探活，严格校验 `instanceId` 与 `configRootFingerprint` 匹配当前托管目录（绝不误复用开发者临时打开的 `npx task-cockpit` 实例），确认后直接拉起浏览器打开已有 URL。

### 6.3 A/B `candidate` 两阶段原子提交与自动回退（`T-157`）

- 〔V2 · B2〕**运行态目录与 `current.json` 结构**：
  - `runtime/versions/<ver>-<uuid>/`：直接将新版本安装进独立不可变目录（〔V2 · M18〕不再 `rename(staging -> versions)`，彻底规避 Windows 杀毒软件与索引器文件句柄占用造成的 `EPERM`）；
  - `runtime/current.json`：
    ```json
    {
      "schemaVersion": 2,
      "supervisorSchemaVersion": 1,
      "currentVersion": "1.12.0",
      "currentEntry": "C:/Users/.../.task-cockpit/runtime/versions/1.12.0-xxxx/.../bin/task-cockpit.mjs",
      "previousVersion": "1.11.0",
      "previousEntry": "...",
      "candidateVersion": null,
      "candidateEntry": null,
      "candidateAttempts": 0,
      "verifiedAt": "2026-12-28T10:00:00.000Z",
      "lastRollback": null
    }
    ```
- 〔V2 · M18/M22/Minor〕**安装执行方式（ADR 决策：方案 A + candidate 两阶段）**：
  - `POST /api/update/apply` 强制通过 `withJsonBody` 读取（哪怕空体也需 `application/json`，利用 CORS 预检拦截跨站表单攻击），`demoMode` 返 `403`，非桌面托管启动（`TASK_COCKPIT_MANAGED !== '1'`）返 `409 MANUAL_UPGRADE_REQUIRED`；
  - 服务端**仅允许安装最近一次有效检查缓存的 `latestVersion`**，不信任客户端任意版本号参数；
  - 获取 `runtime/upgrade.lock`（`staleLockMs > npmTimeoutMs`）后，直接定位 `npm-cli.js`（`process.env.npm_execpath` 优先，再探测 `join(dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js')` 或 POSIX `../lib/node_modules/npm/bin/npm-cli.js`），以 `spawn(process.execPath, [npmCliPath, 'install', '--prefix', slotDir, '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund', 'task-cockpit@' + targetVersion])` 执行（无 `shell: true`，规避 Windows Node CVE-2024-27980 `EINVAL` 与参数注入）；
  - 超时（90s）时在 Windows 调用 `taskkill /T /F /PID` 杀死整个进程树，防止残留 npm 子进程继续写盘报 `EBUSY`；失败后尝试清理本次 `slotDir`（清理被占用失败记日志留待下次启动 GC，不作为致命报错）。
- 〔V2 · B2/M20/M21/Minor〕**两阶段切换、SSE 草稿保护与自动回退流程**：

```mermaid
flowchart TD
  A["点击顶栏一键升级 (POST /api/update/apply)"] --> B{"环境与草稿检查"}
  B -->|"MANAGED != 1"| B1["返回 409 MANUAL_UPGRADE_REQUIRED · 服务不中断"]
  B -->|"托管模式"| C["SSE 广播 update-pending · 脏草稿本地持久与提醒"]
  C -->|"加锁 upgrade.lock"| D["process.execPath + npm-cli.js 装入 versions/<ver>-<uuid>/"]
  D -->|"失败 / 超时 90s / --version 不匹配"| E1["保留旧 slot 清理残余 · 服务零中断"]
  D -->|"自检通过"| F["仅写 candidateVersion / candidateEntry / attempts=0 (不改 current)"]
  F --> G["返回 202 restarting · server.closeAllConnections() · exit(75)"]
  G --> H["supervisor.mjs 读取 current.json · 发现 candidate 且 attempts < 1"]
  H --> I["先写 candidateAttempts=1 落盘 · 注入环境与 cwd=managedRoot 启动新版"]
  I --> J["30s 探活 (/api/meta 版本匹配 且 /api/plan?project=default 返回 200)"]
  J -->|"成功并稳定存活 20s"| K["提升为 currentVersion · 记 verifiedAt · 更新 supervisor · GC 旧槽"]
  J -->|"进程早退 或 30s 超时 或 20s 内崩溃"| L["清除 candidate* 记 lastRollback · 立即重启原 currentVersion"]
```

- **发布决策门禁（B3）**：若在 `2026-12-30` 前 `T-157` 的 Windows（含 OneDrive 桌面、杀软延迟、路径空格、中文用户名）与 macOS 真机回退演练未能 100% 通过，`v1.12.0` 将采用降级方案 C 发布——先随 `v1.12.0` 交付经充分验证的 `T-151 ~ T-156`（含 `T-155` 检查提醒与一键复制命令），`T-157` 顺延至 `v1.12.1`，绝不拿未验证的自动更新器冒险。

### 6.4 ADR：T-157 升级执行方式选型

| 方案 | 优点 | 缺点 |
| --- | --- | --- |
| **A. `process.execPath + npm-cli.js` 装到 `versions/<ver>-<uuid>` + A/B `candidate` 指针** | 无 shell 无注入风险；原生遵守用户代理/私有镜像/integrity 校验 | 依赖本机 Node 随附 npm 目录结构（需多路径探测 + 兜底） |
| **B. 直接 `fetch` `dist.tarball` + 内置 tar 解包 + sha512 校验** | 完全零子进程 | Node 18–22 原生 fetch/https 不走 `HTTP_PROXY`；需自研完整 tar 解析 |
| **C. `v1.12.0` 仅做版本检查 + 提示 + 复制命令** | 零本地修改与启动器风险 | 单独发布达不到顾问“网页点一下自动升级”的诉求 |

- **决策**：采用 **方案 A + B2 两阶段 `candidate` 模型**，按 B3 拆分为 `T-155` 与 `T-157`；若 `T-157` 真机门禁未达标则启用 **方案 C** 降级随 `v1.12.0` 先行交付。
- **会改变推荐的条件**：若后续明确目标用户群多数处于完全禁止运行 `npm` 的隔离内网环境，则改用 **方案 B** 配合内部制品库镜像及离线 `.tgz` 导入包。

---

## 7. 双语走查、双主题对比度与文档同步（T-158）

1. 各功能任务（`T-151` / `T-154` / `T-155` / `T-156` / `T-157`）在实现各自界面控件时同步补齐 `web/i18n.js` 整串与复合模式词条；
2. `T-158` 负责全量双语洁净度回归（确保英文模式下无中英混排并支持往返中文）、Dark/Light 双主题（`web/theme-cockpit.css`）对比度与 `:focus-visible` 焦点环全走查；
3. 同步更新 [`README.md`](../README.md)、[`README.zh-CN.md`](../README.zh-CN.md)、[`docs/USER_MANUAL.md`](../docs/USER_MANUAL.md)（包含 `npx task-cockpit desktop` 与 `--repair` 故障自愈指南）及 [`AGENTS.md`](../AGENTS.md) 模块索引。

---

## 8. 里程碑排期与验收矩阵（M32 · T-151 ~ T-159）

在既有水位（`M31` / `T-150`）之后顺延登记 **`M32`（交付日 `2027-01-05`）**，共 9 项任务，工作日跳过周末与 `2027-01-01` 元旦，任意工作日并发任务数 `<= 2`。关键路径为 **`T-151 → T-154 → T-156 → T-158 → T-159`**。

| 任务 ID | 标题 | 依赖 | 计划日期 | 涉及核心文件 | 量化验收标准 |
| --- | --- | --- | --- | --- | --- |
| **T-151** | 抽离 M32 路由骨架、实现托管根目录与新建项目、空态引导及业务模式切换并补双语与单测 | `[]` | `2026-12-21` ~ `2026-12-22` | `server/routes-m32.mjs`, `server/workspaces.mjs`, `server/server.mjs`, `web/project-wizard.js`, `web/app.js`, `web/i18n.js`, `tests/managed-workspace.test.mjs` | 落地 `routes-m32.mjs` 一行分发；`resolveManagedRoot()` 永不回退包目录且注册表写加 `withPlanLock`；非递归抢占目录 + 孤儿恢复；`/api/plan` 补 `PLAN_MISSING` / `PLAN_PARSE_ERROR`；Git 探测校验 `show-toplevel`；`business` 模式禁传 `forceOverrideClaims` 且待办 HITL 强制可见；自带双语与单测通过。 |
| **T-152** | 扩展工作日历纯函数与草稿三方合并撤销状态机并补单测 | `[]` | `2026-12-21` ~ `2026-12-22` | `web/analysis.js`, `web/plan-draft.js`, `tests/wbs-draft.test.mjs` | `createWorkingDayCalendar` 一次构建集合且 `addWorkingDays` 与 `countWorkingDays` 在含周末/节假日/调休下完全自洽；50 步撤销重做、循环依赖拦截、级联遇 `doing`/`done` 或活跃认领停止、依赖冲突对齐 `metrics.js` 同日接续语义、`rebase()` 任务级三方合并全测通。 |
| **T-153** | 实现零依赖异步 `.xlsx` 原文件解析引擎与工作线程护栏并补安全单测 | `[T-151]` | `2026-12-23` ~ `2026-12-24` | `server/xlsx-parser.mjs`, `server/routes-m32.mjs`, `tests/xlsx-parser.test.mjs` | 仅留 `application/octet-stream` + `withRawBody` 流式限流；异步 `inflateRaw` + `worker_threads`（限 1 并发、第 2 个 429、5s 超时）；CFB `EncryptedPackage` 识别与 `.xls` 区分；zh-CN 日期 ID `27-36`/`50-58` 与 `m` 消歧、UTC 整数换算；`/` 起始 rels 兼容；Local Header 偏移、ZIP64 拒绝与 `indexOf` 分词；单测通过。 |
| **T-154** | 抽离规划表 WBS 视图、SSE 版本感知草稿条与活跃认领只读保护并补双语与单测 | `[T-151, T-152]` | `2026-12-23` ~ `2026-12-25` | `web/wbs-table.js`, `web/app.js`, `web/index.html`, `web/i18n.js`, `tests/wbs-draft.test.mjs` | 视图扩展 `[ 规划表 | 甘特图 | 看板 ]`；`Tab`/`Enter` 键盘操作顺畅；SSE 先比对 `revision` 防侧车误报；`localStorage` 草稿按 `projectId + baseRevision` 持久化恢复；活跃认领行只读保护；`business` 模式免手填原因保存；自带双语与单测通过。 |
| **T-155** | 实现后台版本检查、同源更新状态接口与顶栏提示徽章并补双语与单测 | `[T-151]` | `2026-12-25` ~ `2026-12-25` | `server/desktop-updater.mjs`, `server/routes-m32.mjs`, `web/desktop-update.js`, `web/index.html`, `web/i18n.js`, `tests/desktop-updater.test.mjs` | 7 天异步查更新（3s 超时断网静默跳过，手动可回退 `npm-cli.js` 兼容代理）；`/api/update/status` 返回 `instanceId` 与 `configRootFingerprint`；支持 `check`/`dismiss`；顶栏徽章与非托管复制升级命令；自带双语与单测通过。 |
| **T-156** | 实现三合一快速导入向导（.xlsx/剪贴板/CSV/大纲）、依赖重映射与 Excel CSV 导出并补双语与单测 | `[T-153, T-154]` | `2026-12-28` ~ `2026-12-29` | `web/plan-import.js`, `web/app.js`, `web/index.html`, `web/i18n.js`, `tests/plan-import.test.mjs` | 四入口及 TSV/CSV 阶段向下继承齐备；ASCII `"` 转全角 `“”`；预览走 `create-managed (dryRun)` / `/api/plan/validate` 唯一事实源并支持独立 `calendar`；追加导入按水位映射重改 `deps`；导出 CSV 含 BOM 与公式前缀转义，含导出→再导入往返单测。 |
| **T-157** | 实现桌面启动器、两阶段 candidate 原子升级、自动回退与 desktop --repair 并补真机与单测 | `[T-151, T-155]` | `2026-12-28` ~ `2026-12-30` | `server/desktop-updater.mjs`, `bin/task-cockpit.mjs`, `server/routes-m32.mjs`, `web/desktop-update.js`, `tests/desktop-updater.test.mjs` | `desktop --install/--uninstall/--status/--repair`（弃用 `.vbs`、环境变量传参、`GetFolderPath('Desktop')`、固定端口 `5199` 与指纹单实例、注入 env 与 `cwd=managedRoot`）；`execPath + npm-cli.js` 装入 `versions/<ver>-<uuid>`；两阶段 `candidate` + `closeAllConnections` 退出码 `75` + 30s 探活 + 20s 稳态才提升与 GC；未过真机门禁则触发降级发版。 |
| **T-158** | 完成 M32 暗浅双主题对比度走查、双语洁净度复核并同步 README/用户手册/AGENTS 文档 | `[T-156, T-157]` | `2026-12-31` ~ `2026-12-31` | `web/theme-cockpit.css`, `web/i18n.js`, `tests/i18n.test.mjs`, `README.md`, `README.zh-CN.md`, `docs/USER_MANUAL.md`, `AGENTS.md` | 全部 M32 视图/弹窗英文无混排且往返中文无遗漏；Dark/Light 双主题对比度与焦点环走查通过；文档（含 `--repair` 手册）同步更新。 |
| **T-159** | 完成 M32 全量回归测试、两次升级 GC 数据保全与回退演练及跨平台端到端验收 | `[T-158]` | `2027-01-04` ~ `2027-01-05` | `tests/*.test.mjs`, `tests/contract.test.mjs`, `plan/plan.md` | `npm run plan:check`、`npm test`（含离线导出与 Live Demo 隔离新断言）与 `npm pack --dry-run` 全通过；实测模拟两次升级 + GC 后 `projects/` 与 `workspaces.json` 全部 `planPath` 仍可读且崩溃必自动回退。 |

---

## 9. 回归验证与风险控制

1. **新增自动化测试套件**：
   - `tests/managed-workspace.test.mjs`：覆盖 `resolveManagedRoot()` 隔离、`workspaces.json` 并发加锁、`mkdirSync` 抢占 `409`、孤儿计划恢复、`PLAN_MISSING` vs `PLAN_PARSE_ERROR`、`dryRun` 与独立 `calendar`、Git 父仓防误判及 `demoMode` `403`；
   - `tests/wbs-draft.test.mjs`：覆盖 `createWorkingDayCalendar`、inclusive 日历边界、50 步撤销重做、循环依赖阻断、仅顺推 `todo|blocked`、同日接续合规性、`rebase()` 三方合并及 SSE `revision` 过滤；
   - `tests/xlsx-parser.test.mjs`：构造真实压缩 `.xlsx`（多表、合并单元格、富文本、zh-CN 日期格式 `27-36`/`50-58`、`h:mm` 排除、`/` 起始 rels、Local Header 额外长度、1900/1904 日期），实测 CFB 加密包 vs `.xls` 区分、XXE、ZIP64、`413` 流式阻断与 Worker 并发 `429`；
   - `tests/plan-import.test.mjs`：覆盖 CSV/TSV 阶段向下继承、会议纪要大纲、`oldId -> newId` 依赖重映射、引号全角化、`demoMode` 禁写，以及 CSV 导出 → 再导入往返测试；
   - `tests/desktop-updater.test.mjs`：使用 mock registry 与子进程监督器实测：固定端口 `5199` 与指纹单实例复用、非托管 `409`、升级中断/失败零影响、A/B `candidate` 探活失败/20s 内早退自动回退并记 `lastRollback`、`desktop --repair` 自愈，以及**两次升级 + GC 后 `projects/` 与 `workspaces.json` 完整可读**。
2. **全量既有回归防线**：
   - 每次变更必跑 `npm run plan:check` 与 `npm test`，确保全量既有测试与 `tests/contract.test.mjs`（17 个 MCP 工具向后兼容、`/api/meta` 精确键集合、离线导出与 Live Demo 不含 `/api/import` / `/api/update` / `create-managed` 隔离断言）全量通过；
   - 发版前必跑 `npm pack --dry-run` 验证新增服务端与前端模块全部自动打包，且工作区保持 UTF-8 无 BOM 规范。

---

## 10. V1 → V2 架构复核修订对照表（顶级架构师-泽明）

| 编号 | 评审发现与源码核实 | 修订决策 | 修订位置 |
| --- | --- | --- | --- |
| **B1** | `server.mjs:41` 与 `workspaces.mjs:21-22,31` 会使托管数据或默认项目落进包目录/版本槽，两次升级 GC 后丢失 | 新增永不回退包 `root` 的 `resolveManagedRoot()`；`supervisor` 显式注入 env 且 `cwd = managedRoot`；补两次升级+GC 后数据可读验收 | §1, §2.1, §8 (T-159), §9 |
| **B2** | 缺两阶段 `candidate` 状态、`supervisor` 固化无法更新、updater 损坏缺自愈入口 | 新增 `candidateVersion`/`candidateAttempts`/`verifiedAt` 与 30s 探活+20s 存活判据；支持 `supervisorSchemaVersion` 升级；新增 `desktop --repair`；禁止破坏性侧车迁移 | §0.5, §6.2, §6.3, §8 (T-157) |
| **B3** | `T-155` 3 天塞入跨平台启动器+supervisor+回退且当前缺 macOS 真机环境 | 拆为低风险 `T-155`（检查/徽章，必进 `v1.12.0`）与高风险 `T-157`（启动器/升级/回退 + 真机门禁，12-30 未过则降级顺延 `v1.12.1`） | §6.1–6.4, §8 |
| **M1** | `workspaces.mjs:93-114` RMW 无锁导致多进程并发丢注册 | `workspaces.mjs` 写操作统一入 `withPlanLock(configPath)`；启动扫 `projects/*` 提示恢复未注册计划 | §0.4, §2.1 |
| **M2** | 递归新建目录清理危险、`assertInside` 未处理符号链接/Windows 大小写 | 非递归 `mkdirSync` 抢占（`EEXIST->409`），失败仅删本次新建目录；`assertInside` 两端 `realpathSync` + Win 忽略大小写 | §2.1 |
| **M3** | 空态判定依赖中文报错文本脆弱 | `/api/plan` 加法式补 `code: 'PLAN_MISSING' | 'PLAN_PARSE_ERROR'` | §2.3 |
| **M4** | `business` 模式允许 `forceOverrideClaims` 会误踢 AI 租约 | `business` 模式永不发送 `forceOverrideClaims`；WBS 对活跃认领行置只读并停止顺推 | §2.4, §3.2, §3.3 |
| **M5** | `scripts/sync-git-progress.mjs:196` 会向上追溯父目录 dotfiles 仓库误判 `dev` | 探测 Git 前校验 `rev-parse --show-toplevel === repoRoot` 或设置 `GIT_CEILING_DIRECTORIES` | §2.4 |
| **M6** | `server.mjs:88-94` 侧车变动也发 `plan-change` 导致误报草稿过期 | 收到 SSE 先比对 `GET /api/plan` `revision`，未变直接忽略 | §3.2 |
| **M7** | 冲突仅支持“放弃草稿”在协同场景不可用 | 实现任务/字段级三方合并 `rebase()`，未冲突变更自动合入 | §3.2 |
| **M8** | 级联顺推改写 `doing`/`done` 等同篡改实际历史 | 级联仅作用于 `todo|blocked`，遇 `doing`/`done` 停止并标红 | §3.2 |
| **M9** | `start <= max(upstream.end)` 与 `metrics.js` 允许同日接续冲突 | 高亮/阻断对齐 `metrics.js`（`overlap <= 0` 放行且仅拦新增冲突）；`nextWorkingDayAfter` 仅用于新建默认值 | §3.2 |
| **M10** | 导入新建项目误借当前打开项目的工作日历 | `create-managed` 接受可选 `calendar` 写入新项目 `capacity.json`，缺省用干净默认日历 | §2.2 |
| **M11** | `inflateRawSync` 与大 XML 正则同步阻塞 HTTP 主线程 | 解压用异步 `zlib.inflateRaw`，XML 解析进 `node:worker_threads`（并发 1 + 第 2 个 429 + 5s 超时） | §0.4, §4.1 |
| **M12** | 加密 `.xlsx` 为 OLE2 (`D0 CF 11 E0`) 会误报为老版 `.xls` | 命中 `D0 CF 11 E0` 扫描 CFB UTF-16LE `EncryptedPackage` 精确区分加密与 `.xls` | §4.2 |
| **M13** | 漏识别 zh-CN 日期 ID（`27-36`/`50-58`）、`h:mm` 误判与本地时区 DST 偏差 | 补全内置日期 ID；优化 `m` 消歧规则；序列号全程用 UTC 整数运算；`date1904` 兼容 `"1"`/`"true"` | §4.3 |
| **M14** | 拒绝对 `/` 开头的 `rels Target` 会误伤 openpyxl 等标准导出包 | `/` 开头按包根、其余相对 `xl/` 归一化后在 ZIP Map 忽略大小写查找 | §4.3 |
| **M15** | 前端无法加载 `scripts/validate-plan.mjs` 缺预览唯一事实源 | `create-managed (dryRun: true)` 与 `POST /api/plan/validate` 提供服务端往返校验 | §2.2, §5 |
| **M16** | 追加导入重编号后未重映射 `deps` 引用 | 先建 `oldId -> newId` 映射重改 `deps`，无法解析的进告警区 | §5 |
| **M17** | ZIP 本地头长度、实输出预算、ZIP64、重名、ReDoS 与传输通道细节缺口 | 改用 Local Header `extraLen`、按实输出预算限流、拒 ZIP64/bit0/重名、按需解压、`indexOf` 分词、`withRawBody` + 单一二进制流 | §4.1, §4.2 |
| **M18** | Win Node CVE-2024-27980 `npm.cmd` `EINVAL`、进程树、`EPERM`、`.vbs` 弃用、OneDrive 桌面与 PATH 缺失 | `execPath + npm-cli.js` 无 shell；`taskkill /T /F`；直装 `versions/<ver>-<uuid>`；弃用 `.vbs` 改用最小化 `.lnk` + 环境变量传参；`GetFolderPath('Desktop')`；写入 `execPath` 绝对路径 | §6.2, §6.3 |
| **M19** | 单实例启动竞态导致端口漂移与 `localStorage` origin 丢失 | 固定桌面端口（默认 `5199`）+ 探活校验 `instanceId` 与 `configRootFingerprint` | §6.2 |
| **M20** | 10s/15s 超时在 Win 杀软延迟下易误判回退 | `supervisor` 探活放宽至 30s + 20s 存活确认；前端轮询放宽至 60s 以 `/api/update/status` 为准 | §6.3 |
| **M21** | 热重启可能导致多标签页/他项目草稿丢失 | 草稿按 `projectId + baseRevision` 持久化 `localStorage`，apply 前 SSE 广播 `update-pending` | §3.2, §6.3 |
| **M22** | Node fetch 代理盲区、`upgrade.lock` 缺死锁回收、客户端伪造版本与 Demo 写泄漏 | 手动检查可回退 `npm-cli.js`；复用 `deadOwner` 锁回收；只装缓存 `latestVersion`；`demoMode` 禁写返 `403` | §2.2, §5, §6.1, §6.3 |
| **M23** | 离线导出与 Live Demo 隔离缺明文自动化断言 | 新增断言确保导出与 Demo 产物不含 `/api/import`、`/api/update`、`create-managed` | §0.3, §9 |
| **M24** | 并行依赖阻塞、路由合流冲突、i18n 滞后、交付日零缓冲与硬编码测试数 | 剥离纯状态机 `T-152`；路由收敛 `routes-m32.mjs`；各任务自带双语；跳过元旦延至 `2027-01-05`；去除硬编码总数 | §0.3, §0.6, §7, §8 |
| **Minor 1–7** | 引号清洗方式、CSV 往返、粘贴继承、Set 重复创建、SSE 挂起退不出、CORS 预检与删号备注 | `"` 转全角 `“”`；导出表头入同义词+去 `'`+往返测试；TSV/CSV 阶段继承；`createWorkingDayCalendar`；`closeAllConnections()`；`withJsonBody` 与拒 `text/plain`；记录旧号待办 | §0.2, §3.1, §4.1, §5, §6.3 |
