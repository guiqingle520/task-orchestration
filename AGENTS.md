# 智能体规则

## 项目概览
- 这是一个读取 `plan/plan.md` 并展示进度、甘特图、风险和人员负载的本地驾驶舱。
- 使用 Node.js 内置模块和原生浏览器 ES 模块,当前没有第三方运行依赖,无需 `npm install`。
- `server/server.mjs` 提供静态页面、计划读取和写入、Git 同步，以及本机同源 `GET /api/meta`。元信息返回包版本、API 版本、Demo 状态、MCP 默认协议及 17 个工具和六项启动能力标志。
- `server/mcp.mjs` 提供 17 个 stdio MCP 工具，其中 `plan_next_task` 与 `POST /api/claims/next` 共用调度器。跨项目冲突预检尽可能覆盖已注册项目，选择和认领受目标项目计划锁保护。`plan_get_task_context` 提供含 `contextVersion` 的任务交接包。
- `web/` 包含页面、样式和前端逻辑;`web/metrics.js` 是浏览器与 Node 共用的指标计算模块。
- `web/inspector-panel.js` 负责就地状态与进度编辑、依赖跳转与返回以及关联人工决策。计划冲突与认领冲突分别处理，并保留草稿。AI 活跃认领或认领状态读取失败时禁用就地编辑。
- `scripts/validate-plan.mjs` 解析和校验计划;`scripts/sync-git-progress.mjs` 根据 Git 提交同步任务进度。
- `docs/PLAN_SPEC.md` 是计划格式与权限规范,`plan/plan.template.md` 是模板,`plan/plan.md` 是当前计划。
- `docs/M4_DESIGN.md` 是 M4 阶段(T-17 ~ T-24:燃尽图、可视化规划器、多项目工作区、Webhook 预警)的详细技术设计与前后端接口契约。
- `docs/M5_DESIGN.md` 是 M5 阶段(T-26 ~ T-35:甘特深度交互、时间机器、离线 HTML 导出、工作日历与工时预估核算、GitHub/GitLab Issue 双向同步)的详细技术设计与前后端接口契约。
- `docs/M9_DESIGN.md` 是 M9 阶段(T-67 ~ T-72:多负责人与多智能体协同、计划级跨进程互斥锁、任务认领租约代次与动态面板)的详细技术设计与前后端接口契约。
- `docs/M31_DESIGN.md` 记录 M31（T-138 至 T-142）的 V2.1 设计与 T-143 至 T-146 的验收修复说明，覆盖版本契约、调度、交接包、CLI 和 Inspector。
- `docs/M32_DESIGN.md` 记录 M32（T-151 至 T-159）的托管工作区、业务规划模式、规划表草稿、Excel 导入和桌面更新契约。M32 HTTP 路由集中在 `server/routes-m32.mjs`，离线导出与静态 Live Demo 使用独立的页面生成路径。

## 启动与验证
- 在项目根目录运行 `npm start`,打开 `http://localhost:5173`;可用环境变量 `PORT` 修改端口。
- 桌面入口由 `npx task-cockpit desktop --install` 安装，默认端口为 `5199`。`--status` 查看状态，`--repair` 重建启动器和运行环境，`--uninstall` 移除桌面入口和运行环境。托管项目默认位于 `~/.task-cockpit/projects/`，修复和卸载保留该目录。
- `npx task-cockpit doctor [--json] [--strict]` 执行只读诊断。`npx task-cockpit init --client <name>` 默认预览 MCP 客户端配置，加 `--apply` 请求安全写入。初始化项目计划使用单独的 `npx task-cockpit init`。
- 运行 `npm run plan:check` 或 `node scripts/validate-plan.mjs` 校验计划；运行 `npm test` 执行全量自动化测试。代码变更后须确保两项均通过。
- 运行 `npm run plan:archive`（默认预演 `--dry-run`，加 `--apply` 正式写入）可安全归档早期已完成里程碑至 `plan/archive/`，保持活跃 `plan/plan.md` 轻量化；也可通过 MCP 只读工具 `plan_list_archives` / `plan_get_archive` 回溯历史归档。
- `npm run plan:sync` 会扫描 Git 历史并可能修改 `plan/plan.md`;运行前先确认需要同步,随后校验计划并检查变更。
- `.githooks/` 提供提交前校验及根据提交消息同步进度的钩子;仅在 Git 配置了 `core.hooksPath=.githooks` 时自动生效。
- `CLAUDE.md` 和 `GEMINI.md` 引用本文件;更新共用项目指引时维护 `AGENTS.md`。

## 计划规则(强制)
- 任何编码任务开始前,必须先在 `plan/plan.md` 生成或更新排期,格式严格遵循 `docs/PLAN_SPEC.md` 和 `plan/plan.template.md`。未完成前不得开始写代码。
- 任务开始/完成时,必须更新对应任务的 `status`、`progress`、`actualStart`、`actualEnd`。
- 每次修改 `plan/plan.md` 后必须运行 `node scripts/validate-plan.mjs`,通过后才能结束任务。
- 只有规划者可以改任务结构、依赖和计划日期,详见 `docs/PLAN_SPEC.md`。
- 生成或更新计划时,按 `.agents/skills/generate-plan/SKILL.md` 的步骤执行(不支持技能的工具请直接阅读该文件)。
- git commit 消息须包含任务 ID(如 `T-3 60%`、`done T-3`),可通过 `npm run plan:sync` 或 `.githooks/commit-msg` 自动同步进度到 `plan/plan.md`。

## 发版规则(强制)
- 每次发版前必须同步更新 `package.json` 版本号与 `CHANGELOG.md` 对应版本条目，并通过 `npm run plan:check`、`npm test` 与 `npm pack --dry-run` 校验。
- 每次创建 GitHub Release（`vX.Y.Z`）时，**必须编写结构化的中英文版本发布说明**（包含 `Highlights (EN)` 与 `更新亮点（中文）`，列清核心新增、重要改动与问题修复），严禁发布空白或仅含提交列表的 Release。
- 发版完成后，必须在交付汇报中直接附上完整的版本发布说明，便于核对与对外同步。
