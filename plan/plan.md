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
