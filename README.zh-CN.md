<p align="center">
  <img src="assets/logo.svg" width="72" alt="Task Cockpit Logo">
</p>

<h1 align="center">任务时间线驾驶舱（Task Cockpit）</h1>

<p align="center">
  <strong>零依赖本地任务时间线驾驶舱 & AI 智能体协同 MCP 服务</strong><br>
  直接以仓库内的 <code>plan/plan.md</code> 作为单一事实源，支持人类开发者与多个 AI Coding Agent 协同推进、认领租约与人机决策（HITL）。
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/task-cockpit"><img src="https://img.shields.io/npm/v/task-cockpit?color=6366f1&label=npm" alt="npm version"></a>
  <a href="https://github.com/guiqingle520/task-orchestration/actions/workflows/ci.yml"><img src="https://github.com/guiqingle520/task-orchestration/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <img src="https://img.shields.io/badge/dependencies-0-10b981" alt="0 dependencies">
  <img src="https://img.shields.io/badge/MCP-17%20Tools-38bdf8" alt="MCP 17 Tools">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-8b5cf6" alt="MIT License"></a>
</p>

<p align="center">
  <a href="https://guiqingle520.github.io/task-orchestration/"><strong>▶ 在线 Live Demo</strong></a> ·
  <a href="README.md">English</a> | <strong>简体中文</strong> ·
  <a href="docs/USER_MANUAL.md">操作手册</a> ·
  <a href="docs/PLAN_SPEC.md">计划格式规范</a> ·
  <a href="CHANGELOG.md">更新日志</a>
</p>

---

## 核心亮点与实景预览

- **命令面板与快捷键**。按 `Ctrl+K`（macOS 用 `Cmd+K`）或 `/` 搜索任务和里程碑。用 `>` 查命令、`#` 查任务、`@` 筛负责人、`p:` 切项目，方向键选择后按回车执行。依次按 `g` 和 `o / t / d / c / r / p / m` 可跳转视图，按 `?` 查看速查表。
- **双主题 + 中英双语精密驾驶舱**：支持极客暗黑（默认）与冷白浅色一键切换，并支持顶栏 `EN / 中文` 零依赖双语切换（兼容 `?lang=en|zh`）；时间线顶部紧凑三层控制栏支持「折叠已完结阶段」，点击任意任务在右侧展开独立滚动的 **Inspector 结构化抽屉**。
- **任务详情抽屉（Inspector）**。选中任务即可编辑状态和进度、在前置和后置任务之间跳转并返回，也可直接处理关联的人工决策。冲突时保留草稿，计划冲突可刷新或重试。AI 活跃认领或无法读取认领状态时，就地编辑会禁用。历史回放隐藏实时认领和决策。
- **Human-in-the-Loop（HITL）决策队列**：Agent 遇到架构选型、高危变更或规格歧义时可调用 `plan_request_decision` 等待裁决。驾驶舱顶栏、今日行动与 SSE Toast 提醒人类处理，Agent 通过 `plan_get_decision` 轮询取得下一步指令。
- **里程碑原子归档与历史回溯**：长期迭代后可通过顶栏「历史归档」弹窗或 `npx task-cockpit archive` 将早期已完成里程碑原子归档至 `plan/archive/`，保持活跃 `plan/plan.md` 轻量清晰；同时自动扫描历史 ID 水位防止新任务撞号，并通过 `plan_list_archives` / `plan_get_archive` 供 AI 只读回溯。
- **可视化多地区工作日历与 Git 同步预览**：工时配置支持 7 个国家/地区（`CN` / `HK` / `US` / `UK` / `JP` / `SG` / `DE`，2026/2027）节假日一键导入、可视化月历格子点选及批量区间添加；点击「同步 Git」先弹出 dry-run 差异预览，核对提交与任务变更后再确认写回。
- **零门槛演示沙盒（`npx task-cockpit --demo`）**：无需建项目、不写当前目录任何文件，秒级拉起含双项目碰撞、认领租约、HITL 待裁决与 Git 时间机器的完整沙盒，退出自动清理。

![暗黑精密驾驶舱：计划时间线与右侧 Inspector 抽屉](docs/images/cockpit-dark-timeline.png)

<details>
<summary>查看更多界面：HITL 决策弹窗与浅色项目总览</summary>

![HITL 人类决策队列弹窗与 MCP 实时回传载荷预览](docs/images/cockpit-dark-hitl.png)

![浅色冷白模式：项目总览、数据趋势与今日行动置顶 HITL](docs/images/cockpit-light-overview.png)

</details>

---

## 30 秒快速开始

本机仅需 Node.js >= 18 和 npm（**零第三方运行时依赖**，无需 `npm install`）。Git 同步与历史回放需要本机已安装 Git。

### 1. 一键体验完整演示沙盒（零污染）

```sh
npx task-cockpit --demo
```

命令会在系统临时目录构造两个动态日期示例项目、AI 认领租约、跨项目并行撞车预警及 2 条待裁决 HITL 请求，并自动在浏览器打开驾驶舱；按 `Ctrl+C` 退出后自动清理。

### 2. 在你自己的仓库中使用

```sh
npx task-cockpit init
npx task-cockpit
```

已有 `plan/plan.md` 时直接运行 `npx task-cockpit` 即可。

### 3. 运行源码仓库（`dev` 分支）

```sh
git clone --branch dev https://github.com/guiqingle520/task-orchestration.git
cd task-orchestration
npm start
```

默认打开 [http://localhost:5173](http://localhost:5173)；若端口被占用，CLI 会自动顺延可用端口，或通过 `PORT=5196 npm start` 指定端口。

---

### 4. 从空白开始或导入现有排期

从项目切换器或空态引导新建托管项目，默认保存在 `~/.task-cockpit/projects/`。切换到「业务规划」可精简工作区，再进入「计划时间线 → 规划表」编辑草稿、校验并批量保存。

「快速导入」支持 `.xlsx`、CSV 或 TSV 文件、粘贴表格及会议纪要大纲。核对列映射和校验结果后，可创建项目或加入当前草稿。「导出 Excel (.csv)」可下载当前项目排期。

在 Windows 或 macOS 上，`npx task-cockpit desktop --install` 可创建桌面启动器（默认端口 `5199`）。使用 `desktop --status` 查看状态，`desktop --repair` 重建启动器和运行环境并保留项目数据，`desktop --uninstall` 移除启动器和运行环境并保留项目。

## 可以做什么

| 你要做什么 | 从哪里开始 |
| --- | --- |
| 响应 AI 的等待决策请求 | 点击顶栏「`⚠ N 待决策`」HUD 胶囊或「项目总览 → 今日行动」置顶的 HITL 分组，在结构化弹窗内选定方案、填写补充指令并确认裁决或驳回重做。 |
| 看今天该处理什么 | 在「项目总览 → 今日行动」查看待人类决策、进行中（含已认领待更新进度）、需跟进和可开工任务。 |
| 看排期、看板与关键路径 | 在「计划时间线」使用快捷筛选、多选过滤（按项目持久化），切换**甘特图 / 看板**并拖拽跨列改状态；点击任务展开右侧 Inspector 抽屉；规划者可在「规划模式」改期或「模拟演练」。 |
| 跟进多个项目、团队负载与交付风险 | 在「跨项目总览」查看各项目进行中／在岗 AI 计数与**跨项目今日行动**聚合；在「团队与负载」查看**跨项目个人负载防撞车**与**每日站会按人视图**；在「里程碑与风险」「负载与工时」查看交付风险与工时核算。 |
| 交接任务与管理团队名录 | 从任务详情认领或复制开工说明，在「负载与工时」通过「管理团队与智能体」统一维护负责人与 AI 名录；外部 AI 推进任务、认领或发起决策时右上角会弹出 Toast 提醒。 |
| 回看、归档和分享项目进展 | 用「时间机器」回放 Git 历史；通过顶栏「历史归档」将早期已完成里程碑安全归档或只读浏览历史批次；在「报告与集成」导出 Markdown、SVG 或可离线脱敏打开的 HTML。 |
| 同步外部协作与配置工作日历 | 点「同步 Git」预览待同步提交后再确认写回；在「负载与工时 → 配置日历 / 工时」可视化点选或按地区预设导入节假日与补班日；在「报告与集成」配置 GitHub / GitLab Issue 同步，或在风险页配置 Webhook 预警。 |

逐步操作和全套界面截图见 [操作手册](docs/USER_MANUAL.md)。

---

## 计划与多智能体 MCP 协作

每个项目通过 `plan/plan.md` 开头的 YAML Front Matter 记录项目、里程碑与任务，侧车文件（`claims.json`、`decisions.json`、`owners.json`）均通过跨进程文件锁与原子替换保护。字段与权限规范见 [计划规范](docs/PLAN_SPEC.md)，初始化参考 [计划模板](plan/plan.template.md)。

- **规划者与执行者边界**：规划者维护任务结构、日期和依赖；执行者更新自己任务的 `status`、`progress`、`actualStart`、`actualEnd`。
- **认领租约与 HITL 闭环**：AI 智能体先通过 `plan_claim_task` 取得租约，遇到架构或高危抉择时调用 `plan_request_decision` 挂起并通过 `plan_get_decision` 轮询人类裁决（`WAIT_FOR_HUMAN` → `RESUME_TASK` / `STOP_AND_REVISE`）。
- **Git 提交自动同步**：Commit 消息带上任务编号（如 `T-3 60%` 或 `done T-3`），可通过页面「同步 Git」或 `npm run plan:sync` 同步进度（跳过有活跃认领的任务）。

### 接入 MCP（Claude Code / Codex CLI / Cursor / Windsurf / VS Code / Antigravity）

```sh
# Claude Code
claude mcp add task-orchestration -- npx -y task-cockpit mcp --root "/绝对路径/你的仓库"

# Codex CLI（推荐）
codex mcp add task-orchestration -- npx -y task-cockpit mcp --root "/绝对路径/你的仓库"

# 使用本地源码
codex mcp add task-orchestration -- node "/绝对路径/task-orchestration/server/mcp.mjs"
```

在项目目录运行以下命令。第一条预览配置，第二条请求安全写入配置。

```sh
npx task-cockpit init --client vscode --scope project
npx task-cockpit init --client vscode --scope project --apply
npx task-cockpit doctor --client vscode --json
```

Claude Code、Codex CLI、Cursor 和 VS Code 支持项目级配置。Codex CLI、Cursor 和 Windsurf 支持用户级配置。Claude Code 用户级配置会输出需手动执行的命令。客户端配置与初始化计划是两个独立操作。默认只预览，更新现有配置时默认备份，遇到 JSONC 或符号链接时提供手动配置说明。Antigravity 用户可在源码仓库根目录运行 `npm run plugin:install`。

项目级配置默认通过 `--project-cwd` 使用 MCP 进程的工作目录来选中项目。客户端从其他目录启动 MCP 时，可用 `--root <目录>`。如果已有配置，先预览新命令，再把启动参数合并到客户端配置中。

#### MCP 工具一览（共 17 个）

| 工具名 | 用途 |
| --- | --- |
| `plan_list_projects` | 列出已注册项目及其健康度、总体进度、阻塞与逾期数 |
| `plan_get_overview` | 查询当前项目总览、需跟进、可开工与过滤任务列表 |
| `plan_get_task` | 读取单个任务、`expected` 乐观锁快照、验收标准与开工说明 |
| `plan_get_task_context` | 获取任务、验收标准、依赖、认领、决策和 `contextVersion` 指纹，可选附带近期活动、Git 上下文和计划规范摘要 |
| `plan_validate` | 校验 `plan/plan.md` 格式、日期合法性与无环依赖 |
| `plan_update_task` | 带并发冲突检查写回执行字段（`status` / `progress` / 实际日期） |
| `plan_claim_task` | 认领任务并返回租约代次 `leaseId` |
| `plan_heartbeat_task` | 携带 `leaseId` 续租并更新进度备注 |
| `plan_release_task` | 正常释放或强制解锁认领租约 |
| `plan_next_task` | 对候选任务排序，并尽可能预检跨项目冲突。传入 `claim: true` 可在目标项目的同一计划锁内尝试选择并认领。HTTP 可调用 `POST /api/claims/next?project=<id>`。 |
| `plan_request_decision` | 发起人类决策请求。默认等待裁决，传入 `blocking: false` 时可在等待答复期间继续工作。 |
| `plan_get_decision` | 按 `decisionId` 或 `taskId` 读取裁决结果与 `nextAction` |
| `plan_list_decisions` | 列出项目内 `pending` / `resolved` / 全部决策队列 |
| `plan_spec` | 读取计划规范、模板与最小四字段示例 |
| `plan_init` | 在空项目初始化 `plan/plan.md` 并自动注册工作区 |
| `plan_list_archives` | 只读列出历史归档批次索引、全局任务/里程碑 ID 水位及可归档阶段 |
| `plan_get_archive` | 按归档文件名、`archiveId` 或 `milestoneId` 只读读取历史归档任务与正文 |

本地服务的 `GET /api/meta` 返回包版本 `version`、API 版本 `apiVersion`、`demoMode` 和 MCP 服务名、默认协议版本、工具数量及名称。启动时确定的能力标志包括 `claims`、`hitl`、`archives`、`nextTaskScheduler`、`taskContextPack` 和 `inspectorInlineEdit`。端点检查本机 Host 和请求同源。静态演示和离线导出可独立使用。

---

## CLI 与开发命令

| 命令 | 用途 |
| --- | --- |
| `npx task-cockpit --demo [--lang zh\|en]` | 启动零门槛临时演示沙盒（支持 `--lang en` 英文沙盒，退出自动清理） |
| `npx task-cockpit` | 启动本地驾驶舱并自动注册当前目录 |
| `npx task-cockpit init [--all]` | 初始化 `plan/plan.md`（可选安装 `.githooks` 与 `AGENTS.md`） |
| `npx task-cockpit init --client <name> [--scope <scope>] [--local] [--apply]` | 预览 MCP 客户端配置或请求安全写入 |
| `npx task-cockpit doctor [--json] [--strict]` | 只读检查 Node、Git 与钩子、计划、侧车、工作区与端口、MCP 和客户端配置。严格模式遇警告或失败时退出码为 1。 |
| `npx task-cockpit check [--fix]` | 校验或规范化计划文件 |
| `npx task-cockpit sync` | 根据 Git 提交同步任务进度 |
| `npx task-cockpit archive [--milestones M1,M2] [--apply]` | 预演或原子归档早期已完成里程碑至 `plan/archive/` |
| `npx task-cockpit mcp --root <dir>` | 启动标准 stdio MCP 服务 |
| `npm start` | 在源码仓库启动驾驶舱 |
| `npm run plan:check` | 校验本仓库 `plan/plan.md` |
| `npm run plan:archive` | 在源码仓库预演归档（加 `-- --apply` 正式写入） |
| `npm test` | 运行全部自动化测试 |

开始编码前请先遵守 [仓库工作规则](AGENTS.md) 更新排期；欢迎阅读 [贡献指南](CONTRIBUTING.md) 参与共建。认领与协同机制详见 [M9 技术设计](docs/M9_DESIGN.md)。

## License

[MIT License](LICENSE)
