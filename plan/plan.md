---
project: task-orchestration
milestones:
  - id: M26
    name: 里程碑原子归档、前端减负与 MCP 历史回溯
    due: 2026-12-05
  - id: M27
    name: 文档体系同步（中英文 README 与操作手册截图全量更新）
    due: 2026-12-05
  - id: M28
    name: 开源社区基建、国际化双语体验与 GitHub Pages 在线演示
    due: 2026-12-11
  - id: M29
    name: 全局命令面板与键盘优先工作流
    due: 2026-12-10
  - id: M30
    name: npm 自动发布工作流（GitHub Actions）
    due: 2026-12-08
  - id: M31
    name: 多智能体协同闭环、CLI 零门槛接入与 Inspector 就地闭环
    due: 2026-12-16
  - id: M32
    name: 业务规划工作台、零依赖 Excel 导入与桌面免命令行安全升级
    due: 2027-01-05
tasks:
  - id: T-120
    title: 实现里程碑归档核心引擎、ID 水位扫描、Sidecar 清理与 CLI
    owner: antigravity
    milestone: M26
    start: 2026-12-02
    end: 2026-12-03
    deps: []
    status: done
    progress: 100
    actualStart: 2026-12-02
    actualEnd: 2026-12-02
  - id: T-121
    title: 接入服务端归档 HTTP API 与 /api/plan 归档元信息及 ID 水位
    owner: antigravity
    milestone: M26
    start: 2026-12-03
    end: 2026-12-04
    deps: [T-120]
    status: done
    progress: 100
    actualStart: 2026-12-02
    actualEnd: 2026-12-02
  - id: T-122
    title: 实现 Web 驾驶舱归档向导、只读归档浏览器与前端减负（工作量表筛选与已完结阶段折叠）
    owner: antigravity
    milestone: M26
    start: 2026-12-04
    end: 2026-12-05
    deps: [T-121]
    status: done
    progress: 100
    actualStart: 2026-12-02
    actualEnd: 2026-12-02
  - id: T-123
    title: 接入 MCP 只读归档回溯工具、补充全量回归测试并同步规范文档
    owner: antigravity
    milestone: M26
    start: 2026-12-04
    end: 2026-12-05
    deps: [T-121]
    status: done
    progress: 100
    actualStart: 2026-12-02
    actualEnd: 2026-12-02
  - id: T-124
    title: 更新 README.md 与 README.zh-CN.md（补充归档功能、15 个 MCP 工具与 CLI 命令）
    owner: antigravity
    milestone: M27
    start: 2026-12-04
    end: 2026-12-04
    deps: []
    status: done
    progress: 100
    actualStart: 2026-12-04
    actualEnd: 2026-12-04
  - id: T-125
    title: 构造统一暗黑场景并拍摄新版操作手册弹窗实景截图
    owner: antigravity
    milestone: M27
    start: 2026-12-04
    end: 2026-12-04
    deps: []
    status: done
    progress: 100
    actualStart: 2026-12-04
    actualEnd: 2026-12-04
  - id: T-126
    title: 同步更新 docs/USER_MANUAL.md 操作步骤、MCP 工具清单与命令索引
    owner: antigravity
    milestone: M27
    start: 2026-12-04
    end: 2026-12-05
    deps: [T-125]
    status: done
    progress: 100
    actualStart: 2026-12-04
    actualEnd: 2026-12-04
  - id: T-127
    title: 补齐开源仓库基建与 CI（LICENSE、CHANGELOG、CONTRIBUTING、Issue/PR 模板与 GitHub Actions）
    owner: antigravity
    milestone: M28
    start: 2026-12-07
    end: 2026-12-08
    deps: []
    status: done
    progress: 100
    actualStart: 2026-12-05
    actualEnd: 2026-12-05
  - id: T-128
    title: 实现零依赖中英双语前端架构（web/i18n.js、顶栏语言切换、核心视图与离线导出双语适配及单测）
    owner: antigravity
    milestone: M28
    start: 2026-12-07
    end: 2026-12-09
    deps: []
    status: done
    progress: 100
    actualStart: 2026-12-05
    actualEnd: 2026-12-05
  - id: T-129
    title: 支持 --demo --lang 双语沙盒、CLI 双语帮助与英文 Live Demo GitHub Pages 自动构建
    owner: antigravity
    milestone: M28
    start: 2026-12-09
    end: 2026-12-10
    deps: [T-128]
    status: done
    progress: 100
    actualStart: 2026-12-05
    actualEnd: 2026-12-05
  - id: T-130
    title: 拍摄英文驾驶舱截图、升级双语 README（多客户端 MCP 指南与 Live Demo 入口）及 package.json 关键词
    owner: antigravity
    milestone: M28
    start: 2026-12-10
    end: 2026-12-11
    deps: [T-127, T-129]
    status: done
    progress: 100
    actualStart: 2026-12-05
    actualEnd: 2026-12-05
  - id: T-131
    title: 更新 GitHub 仓库元数据（Description/Topics/Homepage）并完成全量回归验证
    owner: antigravity
    milestone: M28
    start: 2026-12-11
    end: 2026-12-11
    deps: [T-130]
    status: done
    progress: 100
    actualStart: 2026-12-05
    actualEnd: 2026-12-05
  - id: T-133
    title: 实现命令注册、模糊检索、前缀过滤与最近使用记录
    owner: codex
    milestone: M29
    start: 2026-12-07
    end: 2026-12-07
    deps: []
    status: done
    progress: 100
    actualStart: 2026-12-05
    actualEnd: 2026-12-05
  - id: T-134
    title: 接入驾驶舱命令、任务定位与时间机器写入保护
    owner: codex
    milestone: M29
    start: 2026-12-08
    end: 2026-12-08
    deps: [T-133]
    status: done
    progress: 100
    actualStart: 2026-12-05
    actualEnd: 2026-12-05
  - id: T-135
    title: 实现双语双主题弹窗、键盘导航、视图快跳与快捷键速查
    owner: codex
    milestone: M29
    start: 2026-12-08
    end: 2026-12-09
    deps: [T-133]
    status: done
    progress: 100
    actualStart: 2026-12-05
    actualEnd: 2026-12-05
  - id: T-136
    title: 覆盖命令面板回归测试、更新双语文档并验证演示场景
    owner: codex
    milestone: M29
    start: 2026-12-10
    end: 2026-12-10
    deps: [T-134, T-135]
    status: done
    progress: 100
    actualStart: 2026-12-05
    actualEnd: 2026-12-05
  - id: T-137
    title: 新增 .github/workflows/publish.yml 自动发布 npm 工作流并补充发版配置说明
    owner: antigravity
    milestone: M30
    start: 2026-12-07
    end: 2026-12-08
    deps: []
    status: done
    progress: 100
    actualStart: 2026-12-05
    actualEnd: 2026-12-05
  - id: T-138
    title: 实现 API/MCP 真实版本化、/api/meta 同源端点与完整契约快照测试
    owner: 全栈工程师-新一
    milestone: M31
    start: 2026-12-11
    end: 2026-12-12
    deps: []
    status: done
    progress: 100
    actualStart: 2026-12-11
    actualEnd: 2026-12-11
  - id: T-139
    title: 实现多 Agent 认领调度器 plan_next_task、跨项目软限制预检与同锁原子认领
    owner: 全栈工程师-新一
    milestone: M31
    start: 2026-12-14
    end: 2026-12-15
    deps: [T-138]
    status: done
    progress: 100
    actualStart: 2026-12-11
    actualEnd: 2026-12-11
  - id: T-140
    title: 实现任务上下文交接包 plan_get_task_context 与稳定 contextVersion 指纹
    owner: 全栈工程师-阿华
    milestone: M31
    start: 2026-12-14
    end: 2026-12-15
    deps: [T-138]
    status: done
    progress: 100
    actualStart: 2026-12-11
    actualEnd: 2026-12-11
  - id: T-141
    title: 实现只读 npx task-cockpit doctor 与非破坏性 init --client
    owner: 全栈工程师-青鸟
    milestone: M31
    start: 2026-12-14
    end: 2026-12-15
    deps: [T-138]
    status: done
    progress: 100
    actualStart: 2026-12-12
    actualEnd: 2026-12-12
  - id: T-142
    title: 抽离 web/inspector-panel.js 实现就地执行编辑、依赖跳转与就地 HITL 审批并同步双语文档
    owner: 全栈工程师-阿华
    milestone: M31
    start: 2026-12-11
    end: 2026-12-16
    deps: []
    status: done
    progress: 100
    actualStart: 2026-12-11
    actualEnd: 2026-12-12
  - id: T-143
    title: 修复 MCP 项目定位与 Codex TOML 安全写入并补回归
    owner: codex-cli
    milestone: M31
    start: 2026-12-14
    end: 2026-12-15
    deps: []
    status: done
    progress: 100
    actualStart: 2026-12-12
    actualEnd: 2026-12-12
  - id: T-144
    title: 修复跨项目认领计数、人工审批读取失败保护与超限审计并补回归
    owner: codex-scheduler
    milestone: M31
    start: 2026-12-14
    end: 2026-12-15
    deps: []
    status: done
    progress: 100
    actualStart: 2026-12-12
    actualEnd: 2026-12-12
  - id: T-145
    title: 修复 Inspector 重试基准与显示不一致并补回归
    owner: codex-inspector
    milestone: M31
    start: 2026-12-14
    end: 2026-12-15
    deps: []
    status: done
    progress: 100
    actualStart: 2026-12-12
    actualEnd: 2026-12-12
  - id: T-146
    title: 合流六项修复并完成独立 QA 与代码复审
    owner: codex
    milestone: M31
    start: 2026-12-15
    end: 2026-12-16
    deps: [T-143, T-144, T-145]
    status: done
    progress: 100
    actualStart: 2026-12-12
    actualEnd: 2026-12-12
  - id: T-147
    title: 关闭 M31 体验走查遗留的草稿丢失、焦点回退、选中态与双语缺口并补回归
    owner: codex
    milestone: M31
    start: 2026-12-12
    end: 2026-12-16
    deps: []
    status: done
    progress: 100
    actualStart: 2026-12-12
    actualEnd: 2026-12-12
  - id: T-148
    title: 独立回归验收 T-147 修复与 M31 全量能力
    owner: 测试工程师-铁蛋
    milestone: M31
    start: 2026-12-12
    end: 2026-12-16
    deps: [T-147]
    status: done
    progress: 100
    actualStart: 2026-12-12
    actualEnd: 2026-12-12
  - id: T-149
    title: 修复 T-148 验收发现的保存焦点丢失、英文里程碑与风险文案及错误码翻译并补回归
    owner: codex
    milestone: M31
    start: 2026-12-12
    end: 2026-12-16
    deps: [T-148]
    status: done
    progress: 100
    actualStart: 2026-12-12
    actualEnd: 2026-12-12
  - id: T-150
    title: 补齐英文模式今日行动/跟进/风险/分页/归档/交接/HITL 文案国际化映射并补回归
    owner: codex
    milestone: M31
    start: 2026-12-12
    end: 2026-12-12
    deps: []
    status: done
    progress: 100
    actualStart: 2026-12-12
    actualEnd: 2026-12-12
  - id: T-151
    title: 抽离 M32 路由骨架、实现托管根目录与新建项目、空态引导及业务模式切换并补双语与单测
    owner: antigravity
    milestone: M32
    start: 2026-12-21
    end: 2026-12-22
    deps: []
    status: done
    progress: 100
    actualStart: 2026-12-18
    actualEnd: 2026-12-18
  - id: T-152
    title: 扩展工作日历纯函数与草稿三方合并撤销状态机并补单测
    owner: codex
    milestone: M32
    start: 2026-12-21
    end: 2026-12-22
    deps: []
    status: done
    progress: 100
    actualStart: 2026-12-18
    actualEnd: 2026-12-18
  - id: T-153
    title: 实现零依赖异步 .xlsx 原文件解析引擎与工作线程护栏并补安全单测
    owner: antigravity
    milestone: M32
    start: 2026-12-23
    end: 2026-12-24
    deps: [T-151]
    status: done
    progress: 100
    actualStart: 2026-12-18
    actualEnd: 2026-12-18
  - id: T-154
    title: 抽离规划表 WBS 视图、SSE 版本感知草稿条与活跃认领只读保护并补双语与单测
    owner: codex
    milestone: M32
    start: 2026-12-23
    end: 2026-12-25
    deps: [T-151, T-152]
    status: done
    progress: 100
    actualStart: 2026-12-18
    actualEnd: 2026-12-18
  - id: T-155
    title: 实现后台版本检查、同源更新状态接口与顶栏提示徽章并补双语与单测
    owner: antigravity
    milestone: M32
    start: 2026-12-25
    end: 2026-12-25
    deps: [T-151]
    status: done
    progress: 100
    actualStart: 2026-12-18
    actualEnd: 2026-12-18
  - id: T-156
    title: 实现三合一快速导入向导（.xlsx/剪贴板/CSV/大纲）、依赖重映射与 Excel CSV 导出并补双语与单测
    owner: antigravity
    milestone: M32
    start: 2026-12-28
    end: 2026-12-29
    deps: [T-153, T-154]
    status: done
    progress: 100
    actualStart: 2026-12-18
    actualEnd: 2026-12-18
  - id: T-157
    title: 实现桌面启动器、两阶段 candidate 原子升级、自动回退与 desktop --repair 并补真机与单测
    owner: antigravity
    milestone: M32
    start: 2026-12-28
    end: 2026-12-30
    deps: [T-151, T-155]
    status: done
    progress: 100
    actualStart: 2026-12-18
    actualEnd: 2026-12-18
  - id: T-158
    title: 完成 M32 暗浅双主题对比度走查、双语洁净度复核并同步 README/用户手册/AGENTS 文档
    owner: antigravity
    milestone: M32
    start: 2026-12-31
    end: 2026-12-31
    deps: [T-156, T-157]
    status: done
    progress: 100
    actualStart: 2026-12-18
    actualEnd: 2026-12-18
  - id: T-159
    title: 完成 M32 全量回归测试、两次升级 GC 数据保全与回退演练及跨平台端到端验收
    owner: unassigned
    milestone: M32
    start: 2027-01-04
    end: 2027-01-05
    deps: [T-158]
    status: doing
    progress: 90
    actualStart: 2026-12-18
    actualEnd: null
---

# 计划说明

前端采用零依赖方案(原生 ES 模块 + SVG + Node 服务),无需 npm install。

## 下一阶段路线与验收

截至 2026-11-19，M1–M5 的 38 项任务均已完成。以下为拟定排期；按用户此前安排，由 codex 承担开发，按工作日串行推进。M6 在 12 月 7–9 日预留 3 个工作日，M7 在 12 月 17–18 日预留 2 个工作日，用于联动回归、手册更新和修整。旧计划日期作为基线保留；新任务以已实际完成的功能为起点，依赖只记录本轮尚未完成的前置。

-12-01 规划者按用户要求新增里程碑 M21(T-102 ~ T-104,2026-12-05 交付),验证 P0–P2 视觉升级并同步更新操作手册截图与操作描述,由 antigravity 承接。

变更记录:2026-12-02 规划者按用户确认的设计方案新增里程碑 M26（T-120 ~ T-123，2026-12-05 交付），覆盖里程碑原子归档核心引擎与 CLI、服务端归档 HTTP API、驾驶舱归档向导与前端减负、以及 MCP 只读历史回溯工具，由 antigravity 承接。

变更记录:2026-12-02 antigravity 完成 M26（T-120 ~ T-123）：新增 `server/archive.mjs` 里程碑原子归档引擎（兼容平面 YAML、全局任务/里程碑 ID 水位、已完成跨边界依赖裁剪、认领/决策/工时 sidecar 校验清理、正文与独占变更记录迁移、冲突回滚）及 `scripts/archive-plan.mjs`（`npm run plan:archive` / `npx task-cockpit archive`）；在 `server/server.mjs` 新增 `/api/archives`、`/api/archives/:name`、`POST /api/plan/archive` 与 `/api/plan` `archiveMeta`；新增 `web/archive-panel.js` 归档向导与只读归档浏览器，并在 `web/m5-panels.js` / `web/app.js` 落地工作量表多维过滤草稿保留、时间线「折叠已完结阶段」与大计划时间机器提示；在 `server/mcp.mjs` 接入 `plan_list_archives` / `plan_get_archive`，同步更新 `docs/PLAN_SPEC.md` / `AGENTS.md` 与 `tests/archive.test.mjs`、`tests/mcp.test.mjs`、`tests/m5-panels.test.mjs`（全量 119 项测试通过）。

变更记录:2026-12-03 planner 归档里程碑 M1, M2, M3, M4, M5, M6, M7, M8, M9, M10, M11, M12, M13, M14, M15, M16, M17, M18, M19, M20, M21, M22, M23, M24, M25（共 119 项任务）至 2026-12_M1-M25.md
变更记录:2026-12-04 规划者按用户要求新增里程碑 M27（T-124 ~ T-126，2026-12-05 交付），同步更新 README.md、README.zh-CN.md 与 docs/USER_MANUAL.md（含可视化多地区工作日历、Git 同步预览、归档向导与历史回溯、HITL 与 --demo 实景截图）。
变更记录:2026-12-04 antigravity 完成 M27（T-124 ~ T-126）：更新 README.md / README.zh-CN.md（补齐归档能力、15 个 MCP 工具表与 CLI 命令表）；统一暗黑主题重新拍摄并新增 docs/images/user-manual/13-capacity.png、29-hitl-decision.png、30-sync-git-preview.png、31-archive-wizard.png、32-archive-history.png；全面同步 docs/USER_MANUAL.md 操作指南与命令索引。
变更记录:2026-12-05 规划者按用户确认的开源社区与 npm 增长方向新增里程碑 M28（T-127 ~ T-131，2026-12-11 交付），涵盖开源仓库基建与 GitHub Actions CI、零依赖中英双语 Web 驾驶舱与离线导出、双语 --demo 沙盒与 GitHub Pages 英文 Live Demo、英文截图与多客户端 MCP 接入 README 升级，以及 GitHub 仓库元数据完善。
变更记录:2026-12-05 antigravity 完成 M28（T-127 ~ T-131）：新增 MIT LICENSE、CHANGELOG.md、CONTRIBUTING.md、GitHub Issue/PR 模板、跨平台 CI（.github/workflows/ci.yml）与 Pages 自动部署工作流（.github/workflows/pages.yml）；新增零依赖双语引擎 web/i18n.js、顶栏 EN/中文 切换及双语暗黑离线导出；支持 --demo --lang en|zh 双语沙盒、CLI 双语帮助与 scripts/build-live-demo.mjs；拍摄 3 张英文首屏截图（docs/images/en/）、升级双语 README（多客户端 MCP 接入指南与 Live Demo 入口）及 package.json 关键词；配置 GitHub 仓库 Description、12 个 Topics、Homepage 与 Pages workflow 并通过全量验证。

变更记录:2026-12-05 规划者登记 M29（T-133 ~ T-136），以用户指定的 T-132 为编号水位。由 codex 承接，按 2026-12-07 至 2026-12-10 工作日预留实现与验收时间，重点验证弹窗焦点、时间机器与双语双主题。

变更记录:2026-12-05 codex 完成 M29（T-133 ~ T-136）。交付零依赖全局命令面板、任务定位与前缀筛选、最近使用记录、七组视图快跳和双语快捷键速查。已验证弹窗焦点恢复、时间机器写入保护及中英文演示的暗黑和浅色显示。同步更新两份 README 与操作手册，全量 133 项测试通过。
变更记录:2026-12-05 规划者按用户要求新增里程碑 M30（T-137，2026-12-08 交付），补齐 .github/workflows/publish.yml 实现 GitHub Release / 手动触发自动发布 npmjs（支持 OIDC Trusted Publishing 与 NPM_TOKEN 双模式、版本一致性与幂等性校验）。
变更记录:2026-12-05 antigravity 完成 M30（T-137）：新增 .github/workflows/publish.yml（release:published 与 workflow_dispatch 触发，内置 plan:check + npm test + 版本一致性/幂等性检查 + OIDC Trusted Publishing / NPM_TOKEN 双模式发布与 dry_run 支持），并在 CONTRIBUTING.md 补充配置指引。
变更记录:2026-12-11 planner 按用户确认的 V2.1 设计规范新增里程碑 M31（T-138 ~ T-142，2026-12-16 交付），涵盖 API/MCP 版本化与契约测试、多智能体认领调度器、任务上下文交接包、CLI doctor/init --client 与 Inspector 就地闭环，由全栈工程师-新一、全栈工程师-阿华、全栈工程师-青鸟并行承接。

变更记录:2026-12-12 完成 T-141 合流与 T-142 本地联调，验证两类 409、依赖跳转与人工决策，并同步双语文档。

变更记录:2026-12-12 按独立验收新增 T-143 至 T-146，三组修复并行，合流后重新安排独立 QA 和代码复审，延续 M31 原计划交付日期。负责人按 Orca 分工登记。

变更记录:2026-12-12 独立复审发现本地 MCP 启动在默认用户注册表下仍可能选错计划，重新打开 T-143 补齐此路径。

变更记录:2026-12-12 完成 T-146 独立 QA 与代码复审（候选 a69448d，均 GO）：注册表 P1 关闭，其余五项修复保持通过，全量 201 项测试通过；同步补齐 README/AGENTS/M31_DESIGN 文档缺口。

变更记录:2026-12-12 项目负责人承接后复核 UE/UI 走查遗留项并新增 T-147：修复同项目读取失败清空两类草稿（稳定工作区身份 + 计划不可用重试入口）、保存/还原后焦点掉出 Inspector、选中态被全局按钮规则覆盖及里程碑延期/租约文案与错误码英文漏翻；新增 3 组回归用例，双主题浏览器复核通过。

变更记录:2026-12-12 新增 T-148（负责人 测试工程师-铁蛋），对 T-147 增量与 M31 全量能力做独立回归验收。

变更记录:2026-12-12 按 T-148 验收结论新增 T-149：修复保存成功后焦点掉出 Inspector（标题参与焦点恢复）、EN 里程碑徽章与风险条目仍显示中文、保存成功缺少 role=status 提示、错误码映射与服务端实际文案不一致，并将 history Git 超时放宽到 10s；新增/扩展回归用例。

变更记录:2026-12-12 完成 T-148 独立回归验收（候选 03bed22）：T-149 两项 P1 与 P2 提示/错误码均通过，M31 契约与全量 204 项测试无退化，判定 GO；并按复测建议清除切换任务后滞留的「进度已保存。」提示。

变更记录:2026-12-12 规划者按电脑控制独立回归结论新增 T-150（M31 收尾，负责人 codex，沿用修复任务惯例）：英文模式下今日行动/跟进列表空态、负责人筛选按钮、里程碑风险空态与分页、归档对话框头部与标签、交接对话框副标题/状态/提示、HITL 决策空态存在中英混杂，根因为 web/i18n.js 的 ZH_EXACT/ZH_PATTERNS 遗漏动态复合串、词级兜底产生混排。修复为纯增量补充映射，不改渲染函数；交接包正文（agent 面向、与中文计划一致）不在本次范围；补英文模式回归用例。验收：plan:check 与 npm test 全通过，英文模式上述区域无中英混杂。

变更记录:2026-12-12 完成 T-150：向 web/i18n.js 增补 21 条 ZH_EXACT 整串、5 条 ZH_PATTERNS 复合串（负责人筛选/分页/归档头部·批次·只读快照）及 2 条日期片段（今天到期/已逾期），不改渲染函数；新增 2 组回归用例（整串/复合串清洁度 + DOM 往返）。浏览器英文模式复验：今日行动空态与活动项日期串、负责人按钮、分页 Prev/Next、归档头部/详情/批次/表头均无中英混杂（任务标题等计划数据保留中文）。全量 207 项测试通过，plan:check 通过。

## M32 业务规划工作台与桌面免命令行体验

- **排期假设**：基于 2026-12-18 拟定并按架构复核意见修订为 V2；自下个工作日 2026-12-21 起按工作日跳过周末与 2027-01-01 元旦排期（2027-01-05 交付，预留端到端回归与跨平台缓冲）；`owner` 暂登记为 `unassigned` 待开工前指派，任意工作日并行任务数 <= 2，详设见 `docs/M32_DESIGN.md`。
- **发布门禁**：若 2026-12-30 前 `T-157` 未 100% 通过 Windows/macOS 真机与回退演练，`v1.12.0` 仅发 `T-151 ~ T-156`（含 `T-155` 更新检查与一键复制升级命令），`T-157` 顺延至 `v1.12.1`。
- **关键路径**：`T-151 → T-154 → T-156 → T-158 → T-159`。

| 任务 | 验收标准 |
| --- | --- |
| T-151 | `server/routes-m32.mjs` 收口 M32 路由与 `server/server.mjs` 一行分发；`resolveManagedRoot()` 永不回退包目录且 `workspaces.json` 读写受 `withPlanLock` 保护；非递归 `mkdirSync` 抢占目录并支持未注册孤儿恢复；`/api/plan` 补充 `PLAN_MISSING` 与 `PLAN_PARSE_ERROR` 错误码；Git 探测校验 `show-toplevel`；`business` 模式禁发 `forceOverrideClaims` 且待办 HITL 强制可见；自带双语与 `tests/managed-workspace.test.mjs` 通过。 |
| T-152 | `web/analysis.js` 导出 `createWorkingDayCalendar` 一次构建集合且 `addWorkingDays` 与 `countWorkingDays` 自洽；`web/plan-draft.js` 覆盖 50 步撤销重做、循环依赖阻断、级联遇 `doing`/`done` 或活跃认领停止、依赖冲突对齐 `web/metrics.js` 同日接续语义、`rebase()` 任务级三方合并；`tests/wbs-draft.test.mjs` 通过。 |
| T-153 | `server/xlsx-parser.mjs` 仅接 `application/octet-stream` 与 `withRawBody` 流式限流；异步 `zlib.inflateRaw` + `node:worker_threads`（并发限 1、第 2 个返 429、5s 超时）；CFB `EncryptedPackage` 识别并区分 `.xls`；zh-CN 日期格式 `27-36` / `50-58` 与 `m` 消歧、UTC 整数换算；`/` 起始 `rels Target` 兼容；Local Header 偏移、ZIP64 拒绝与线性 `indexOf` 分词；`tests/xlsx-parser.test.mjs` 通过。 |
| T-154 | 抽离 `web/wbs-table.js` 并将时间线模式扩展为 `[ 规划表 \| 甘特图 \| 看板 ]`；`Tab`/`Enter` 键盘操作顺畅；SSE `plan-change` 先比对 `revision` 防侧车误报；草稿按 `projectId + baseRevision` 持久化 `localStorage`；活跃认领行置只读；`business` 模式免手填原因保存；自带双语与 `tests/wbs-draft.test.mjs` 通过。 |
| T-155 | `T-155` 实现后台 7 天异步检查（3s 超时断网静默跳过，手动可回退 `npm-cli.js` 兼容企业代理）；`/api/update/status` 暴露 `instanceId` 与 `configRootFingerprint`；支持 `check` 与 `dismiss`；顶栏徽章与非托管模式一键复制升级命令；自带双语与 `tests/desktop-updater.test.mjs` 对应单测通过。 |
| T-156 | `web/plan-import.js` 完备 `.xlsx` 拖拽（合并单元格向下继承）、CSV/TSV 阶段向下继承、会议大纲解析、ASCII `"` 转全角 `“”`；预览走 `create-managed (dryRun)` 或 `/api/plan/validate` 唯一事实源并支持独立 `calendar`；追加模式按全局 `nextTaskId` 水位重映射 `deps`；CSV 导出含 BOM 与 `= + - @` 转义并补导出再导入往返测试；自带双语与 `tests/plan-import.test.mjs` 通过。 |
| T-157 | `npx task-cockpit desktop` 支持 `--install`/`--uninstall`/`--status`/`--repair`（弃用 `.vbs`、环境变量传参、`GetFolderPath('Desktop')`、固定端口 5199 与指纹单实例、显式注入 env 且 `cwd=managedRoot`）；`execPath + npm-cli.js` 直装 `versions/<ver>-<uuid>`；两阶段 `candidate` + `closeAllConnections` 退出码 75 + 30s 探活 + 20s 稳态才提升与 GC；完成 Win/macOS 真机与回退演练及 `tests/desktop-updater.test.mjs` 通过。 |
| T-158 | `web/i18n.js` 全部 M32 页面弹窗英文无混排且可往返中文；`web/theme-cockpit.css` 完成 Geek Dark 与 Precision Light 双主题对比度及焦点环走查；同步更新 `README.md`、`README.zh-CN.md`、`docs/USER_MANUAL.md`（含 `--repair`）与 `AGENTS.md`。 |
| T-159 | `npm run plan:check`、`npm test`（含离线导出与 Live Demo 不含 `/api/import`、`/api/update`、`create-managed` 隔离断言）与 `npm pack --dry-run` 全量通过；实测两次升级与 GC 后 `projects/` 与 `workspaces.json` 全部 `planPath` 仍可读且崩溃必自动回退。 |

变更记录:2026-12-18 planner 按用户确认的业务规划延伸方案新增里程碑 M32（T-151 ~ T-157，2026-12-31 交付），覆盖托管式本地新建与工作模式减噪、规划表 WBS 与草稿批量保存、零依赖 .xlsx 解析与三合一导入导出、以及桌面启动器与顶栏失败安全一键升级，详见 docs/M32_DESIGN.md。

变更记录:2026-12-18 planner 吸收顶级架构师-泽明 M32 架构复核意见（3 Blocker / 24 Major / 7 Minor），升级 docs/M32_DESIGN.md 至 V2，拆细 M32 为 T-151 ~ T-159（剥离纯状态机 T-152、拆分低风险更新检查 T-155 与高风险启动器升级回退 T-157、收敛 routes-m32.mjs），跳过 2027-01-01 元旦并将 M32 交付日延至 2027-01-05 预留回归缓冲。

变更记录:2026-12-18 planner 按用户确认启动 M32 双窗口并行开发（窗口 A antigravity 承接 T-151/T-153/T-155/T-157，窗口 B codex 承接 T-152/T-154/T-156），第 1 波开启 T-151 与 T-152（status: doing, progress: 10, actualStart: 2026-12-18）。

变更记录:2026-12-18 codex 完成 T-152（commit e3417c6）并合流至业务时间线：扩展 web/analysis.js 工作日历纯函数与 createWorkingDayCalendar，新增 web/plan-draft.js 草稿三方合并与 50 步撤销状态机及 tests/wbs-draft.test.mjs（12 项新测试），全量 219 项测试与 plan:check 通过。

变更记录:2026-12-18 antigravity 完成 T-151（commit c5b95c1）并合流至业务时间线（routes-m32.mjs 路由骨架、resolveManagedRoot 与锁、空态引导、业务规划模式与 tests/managed-workspace.test.mjs），第 1 波全部合流通过全量测试；同步启动第 2 波双窗口并行开发：T-153（antigravity）与 T-154（codex）。

变更记录:2026-12-18 codex 完成 T-154（commit 0b41051）并合流至业务时间线：新增 web/wbs-table.js 实现 [规划表|甘特图|看板] 三视图、甘特草稿实时预览、SSE revision 过滤与三方冲突裁决、活跃认领只读保护、双语双主题与模拟 DOM 回归测试，全量 232 项测试与 plan:check 通过。

变更记录:2026-12-18 antigravity 完成 T-153（commit b7aaed9）并合流至业务时间线（server/xlsx-parser.mjs、server/xlsx-worker.mjs、routes-m32.mjs /api/import/xlsx 与 tests/xlsx-parser.test.mjs），第 2 波全部合流通过全量测试；同步启动第 3 波双窗口并行开发：T-155（antigravity）与 T-156（codex）。

变更记录:2026-12-18 antigravity 完成 T-155（commit bd8bfb5）并合流至业务时间线（server/desktop-updater.mjs、web/desktop-update.js、/api/update/status|check|dismiss 与 tests/desktop-updater.test.mjs），全量 246 项测试与 plan:check 通过；同步启动窗口 A 下一步任务 T-157（antigravity），窗口 B T-156（codex，ctx_1c31dfa0caab）重试启动中。

变更记录:2026-12-18 planner 因窗口 B codex 连续两次启动超时，按用户确认将 T-156 改派由 antigravity 在原工作树 m32-t156 承接并与窗口 A T-157 并行推进。

变更记录:2026-12-18 antigravity 完成 T-157（commit ee3b9d3）并合流至业务时间线：新增 npx task-cockpit desktop --install/--status/--repair/--uninstall 桌面启动器（弃用 .vbs、固定端口 5199 指纹单实例、cwd=managedRoot）、execPath + npm-cli.js 隔离槽安装、两阶段 candidate + closeAllConnections(75) 原子升级与崩溃/版本不匹配自动回退、SSE update-pending 与前端倒计时状态回传及 tests/desktop-updater.test.mjs（12 项含真子进程双升 GC 与回退验证），全量 251 项测试与 plan:check 通过。

变更记录:2026-12-18 antigravity 完成 T-156（commit b7e090f）并合流至业务时间线：新增 web/plan-import.js 与 tests/plan-import.test.mjs，交付三合一快速导入向导（.xlsx 合并单元格继承 / Excel TSV·RFC 4180 CSV / 会议大纲解析）、全局水位依赖重映射、服务端 dry-run 往返预检与防公式注入 UTF-8 BOM CSV 导出（9 项新测试），全量 260 项测试与 plan:check 通过。

变更记录:2026-12-18 codex 完成 T-158（commit 2ef86be），同步双语文档并复测项目向导、导入、规划表及主题与语言切换。T-159 已通过计划校验、全量 261 项测试、打包预检与静态 Demo 隔离检查。Windows 上的子进程演练确认连续两次升级并回收旧槽后计划仍可读取，失败候选版本可自动回退。跨平台真机验收仍需 macOS 环境及 Windows 专项场景（OneDrive 桌面、杀软延迟）验证。

变更记录:2026-12-18 codex 在 Windows 隔离目录中修复并复测真实 .lnk 启动，覆盖中文和空格路径、固定端口单实例、PATH 回退、修复和卸载，项目文件 SHA-256 保持一致。加入 Windows 候选版本延迟启动 11 秒及旧版本目录被进程句柄占用的升级回归。本机桌面未重定向到 OneDrive，Defender 实时防护未开启，实际重定向、实时扫描与 macOS 真机仍待验证。
