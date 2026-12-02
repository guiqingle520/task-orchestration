---
project: task-orchestration
milestones:
  - id: M1
    name: 驾驶舱 MVP
    due: 2026-11-20
  - id: M2
    name: 交互强化与自动化演进
    due: 2026-12-04
  - id: M3
    name: 多维分析与团队协作发布
    due: 2026-12-18
  - id: M4
    name: 多项目工作区、可视化规划与预警演进
    due: 2026-12-15
  - id: M5
    name: 深度可视化交互、时间机器、精细核算与平台生态
    due: 2027-01-08
  - id: M6
    name: 任务查找与日常跟进
    due: 2026-12-09
  - id: M7
    name: 跨项目总览与汇报
    due: 2026-12-18
  - id: M8
    name: 今日行动工作台、新项目接入向导与 MCP 插件
    due: 2026-12-25
  - id: M9
    name: 多负责人与多智能体协同、任务认领锁与动态面板
    due: 2026-12-02
  - id: M10
    name: 发布 task-cockpit 1.2.0
    due: 2026-12-04
  - id: M11
    name: 体验提效与统一收口
    due: 2026-12-11
  - id: M12
    name: 看板视图与人机协同工作台升级
    due: 2026-12-16
  - id: M13
    name: 跨项目团队负载防撞车与站会按人视图
    due: 2026-12-21
  - id: M14
    name: 数据衡量可视化图形报表
    due: 2026-12-26
  - id: M15
    name: 发布 task-cockpit 1.5.0
    due: 2026-11-29
  - id: M16
    name: 历史回放路径兼容与缺陷修复
    due: 2026-11-29
  - id: M17
    name: 发布 task-cockpit 1.5.1 补丁版本
    due: 2026-11-29
  - id: M18
    name: 极客精密暗黑驾驶舱主题与图表 Tab 修复
    due: 2026-12-01
  - id: M19
    name: 浅色精密驾驶舱主题与统一主题表重构
    due: 2026-12-02
  - id: M20
    name: 时间线工具栏瘦身与右侧 Inspector 抽屉升级
    due: 2026-12-04
  - id: M21
    name: 操作手册同步 P0–P2 视觉升级与截图刷新
    due: 2026-12-05
  - id: M22
    name: Human-in-the-Loop 决策队列、--demo 沙盒与双语 README 收尾
    due: 2026-12-10
  - id: M23
    name: 修复五项代码审查发现并验证回归
    due: 2026-12-02
  - id: M24
    name: 同步 Git 变更预览与确认弹框
    due: 2026-12-03
  - id: M25
    name: 工作日历可视化选日与法定节假日预设
    due: 2026-12-03
tasks:
  - id: T-16
    title: 编写 Antigravity 代理启动脚本并验证端口检测与启动参数
    owner: codex
    milestone: M1
    start: 2026-11-17
    end: 2026-11-17
    deps: []
    status: done
    progress: 100
    actualStart: 2026-11-17
    actualEnd: 2026-11-17
  - id: T-1
    title: 定义 plan.md 规范与校验器
    owner: planner
    milestone: M1
    start: 2026-11-17
    end: 2026-11-17
    deps: []
    status: done
    progress: 100
    actualStart: 2026-11-17
    actualEnd: 2026-11-17
  - id: T-2
    title: 驾驶舱服务端(读取并解析 plan.md,提供 /api/plan)
    owner: dev
    milestone: M1
    start: 2026-11-17
    end: 2026-11-18
    deps: [T-1]
    status: done
    progress: 100
    actualStart: 2026-11-17
    actualEnd: 2026-11-17
  - id: T-3
    title: 指标计算(偏差、关键路径、延期传导、负载)
    owner: dev
    milestone: M1
    start: 2026-11-18
    end: 2026-11-20
    deps: [T-2]
    status: done
    progress: 100
    actualStart: 2026-11-17
    actualEnd: 2026-11-17
  - id: T-4
    title: 前端页面(指标条、甘特图、风险面板、负载条)
    owner: dev
    milestone: M1
    start: 2026-11-19
    end: 2026-11-27
    deps: [T-3]
    status: done
    progress: 100
    actualStart: 2026-11-17
    actualEnd: 2026-11-17
  - id: T-5
    title: 界面优化(浅色精密风格、甘特图自适应、风险点击联动高亮)
    owner: dev
    milestone: M1
    start: 2026-11-17
    end: 2026-11-18
    deps: [T-4]
    status: done
    progress: 100
    actualStart: 2026-11-17
    actualEnd: 2026-11-17
  - id: T-6
    title: 「生成计划」技能(generate-plan skill)
    owner: dev
    milestone: M1
    start: 2026-11-17
    end: 2026-11-18
    deps: [T-1]
    status: done
    progress: 100
    actualStart: 2026-11-17
    actualEnd: 2026-11-17
  - id: T-7
    title: 解析 git commit 任务 ID 自动同步 plan.md 进度与钩子
    owner: dev
    milestone: M1
    start: 2026-11-18
    end: 2026-11-19
    deps: [T-1]
    status: done
    progress: 100
    actualStart: 2026-11-17
    actualEnd: 2026-11-17
  - id: T-8
    title: 甘特图缩放与视图切换(日/周/月跨度与多里程碑折叠)
    owner: codex
    milestone: M2
    start: 2026-11-21
    end: 2026-11-24
    deps: [T-5]
    status: done
    progress: 100
    actualStart: 2026-11-17
    actualEnd: 2026-11-17
  - id: T-9
    title: 任务交互抽屉(查看详情、直接修改状态与手工触发校验)
    owner: codex
    milestone: M2
    start: 2026-11-25
    end: 2026-11-27
    deps: [T-8]
    status: done
    progress: 100
    actualStart: 2026-11-17
    actualEnd: 2026-11-17
  - id: T-10
    title: 本地文件变更监听(fs.watch 实现 plan.md 秒级 SSE/热更新)
    owner: codex
    milestone: M2
    start: 2026-11-21
    end: 2026-11-24
    deps: [T-2]
    status: done
    progress: 100
    actualStart: 2026-11-17
    actualEnd: 2026-11-17
  - id: T-11
    title: 模拟演练推演算法(metrics.js 纯函数:模拟延期与关键路径连锁传导)
    owner: codex
    milestone: M2
    start: 2026-11-25
    end: 2026-11-27
    deps: [T-3, T-10]
    status: done
    progress: 100
    actualStart: 2026-11-17
    actualEnd: 2026-11-17
  - id: T-15
    title: 模拟演练界面(拖拽模拟延期并展示推演结果)
    owner: codex
    milestone: M2
    start: 2026-11-30
    end: 2026-12-03
    deps: [T-9, T-11]
    status: done
    progress: 100
    actualStart: 2026-11-17
    actualEnd: 2026-11-17
  - id: T-12
    title: 项目基线与历史快照对比(对比版本间排期变更与进度滑动)
    owner: codex
    milestone: M3
    start: 2026-12-05
    end: 2026-12-08
    deps: [T-15]
    status: done
    progress: 100
    actualStart: 2026-11-17
    actualEnd: 2026-11-17
  - id: T-13
    title: 人员负载热力图与资源冲突再平衡建议
    owner: codex
    milestone: M3
    start: 2026-12-09
    end: 2026-12-12
    deps: [T-12]
    status: done
    progress: 100
    actualStart: 2026-11-17
    actualEnd: 2026-11-17
  - id: T-14
    title: 进度报告与周报导出(Markdown、SVG与一键复制摘要)
    owner: codex
    milestone: M3
    start: 2026-12-15
    end: 2026-12-18
    deps: [T-13]
    status: done
    progress: 100
    actualStart: 2026-11-17
    actualEnd: 2026-11-17
  - id: T-17
    title: 计算燃尽图曲线与七日速率完工预测纯函数并补齐单测
    owner: codex
    milestone: M4
    start: 2026-11-23
    end: 2026-11-25
    deps: [T-3]
    status: done
    progress: 100
    actualStart: 2026-11-17
    actualEnd: 2026-11-17
  - id: T-18
    title: 渲染 SVG 燃尽图与速率预测卡片并支持按里程碑筛选
    owner: antigravity
    milestone: M4
    start: 2026-11-30
    end: 2026-12-02
    deps: [T-4, T-17]
    status: done
    progress: 100
    actualStart: 2026-11-17
    actualEnd: 2026-11-17
  - id: T-19
    title: 实现 plan.md 结构化序列化回写与规划者变更原因审计接口
    owner: codex
    milestone: M4
    start: 2026-11-26
    end: 2026-11-27
    deps: [T-1, T-2]
    status: done
    progress: 100
    actualStart: 2026-11-17
    actualEnd: 2026-11-17
  - id: T-20
    title: 构建可视化规划器界面支持新增拆分任务与甘特拖拽改期
    owner: antigravity
    milestone: M4
    start: 2026-12-03
    end: 2026-12-04
    deps: [T-9, T-19]
    status: done
    progress: 100
    actualStart: 2026-11-17
    actualEnd: 2026-11-17
  - id: T-21
    title: 实现多项目工作区注册表与多目录监听服务接口
    owner: codex
    milestone: M4
    start: 2026-11-30
    end: 2026-12-02
    deps: [T-10]
    status: done
    progress: 100
    actualStart: 2026-11-17
    actualEnd: 2026-11-17
  - id: T-22
    title: 新增顶栏多项目切换器与本地仓库路径注册弹窗
    owner: antigravity
    milestone: M4
    start: 2026-12-07
    end: 2026-12-09
    deps: [T-20, T-21]
    status: done
    progress: 100
    actualStart: 2026-11-17
    actualEnd: 2026-11-17
  - id: T-23
    title: 实现飞书钉钉企微通用 Webhook 适配器与风险指纹去重推送
    owner: codex
    milestone: M4
    start: 2026-12-03
    end: 2026-12-04
    deps: [T-3, T-21]
    status: done
    progress: 100
    actualStart: 2026-11-17
    actualEnd: 2026-11-17
  - id: T-24
    title: 新增 Webhook 渠道配置弹窗与风险周报一键推送交互
    owner: antigravity
    milestone: M4
    start: 2026-12-10
    end: 2026-12-11
    deps: [T-22, T-23]
    status: done
    progress: 100
    actualStart: 2026-11-17
    actualEnd: 2026-11-17
  - id: T-25
    title: 修复 M4 审查问题(弹窗版本锁、项目切换隔离、Webhook项目范围、引号ID回写、默认计划容错)
    owner: codex
    milestone: M4
    start: 2026-12-14
    end: 2026-12-14
    deps: [T-24]
    status: done
    progress: 100
    actualStart: 2026-11-18
    actualEnd: 2026-11-18
  - id: T-26
    title: 实现甘特排期变更与依赖连线预检算法(环检测与下游冲突顺延试算)
    owner: codex
    milestone: M5
    start: 2026-12-15
    end: 2026-12-16
    deps: [T-11, T-19]
    status: done
    progress: 100
    actualStart: 2026-11-18
    actualEnd: 2026-11-18
  - id: T-27
    title: 构建甘特图双端拉伸改期与锚点连线建立依赖及冲突高亮交互
    owner: codex
    milestone: M5
    start: 2026-12-17
    end: 2026-12-18
    deps: [T-20, T-26]
    status: done
    progress: 100
    actualStart: 2026-11-18
    actualEnd: 2026-11-18
  - id: T-28
    title: 实现 Git 历史计划切片提取接口与时间线演进差异对比算法
    owner: codex
    milestone: M5
    start: 2026-12-17
    end: 2026-12-18
    deps: [T-7, T-12, T-21]
    status: done
    progress: 100
    actualStart: 2026-11-18
    actualEnd: 2026-11-18
  - id: T-29
    title: 新增时间机器回放控制栏与甘特图历史基线幽灵条叠加交互
    owner: antigravity
    milestone: M5
    start: 2026-12-21
    end: 2026-12-22
    deps: [T-27, T-28]
    status: done
    progress: 100
    actualStart: 2026-11-18
    actualEnd: 2026-11-18
  - id: T-30
    title: 实现单文件自包含离线 HTML 打包器与敏感字段脱敏清洗纯函数
    owner: codex
    milestone: M5
    start: 2026-12-21
    end: 2026-12-22
    deps: [T-14]
    status: done
    progress: 100
    actualStart: 2026-11-18
    actualEnd: 2026-11-18
  - id: T-31
    title: 新增离线驾驶舱导出弹窗支持脱敏选项配置与一键生成分享包
    owner: codex
    milestone: M5
    start: 2026-12-23
    end: 2026-12-24
    deps: [T-29, T-30]
    status: done
    progress: 100
    actualStart: 2026-11-18
    actualEnd: 2026-11-18
  - id: T-32
    title: 实现工作日历与工时估算侧车服务及团队预估准确率核算算法
    owner: codex
    milestone: M5
    start: 2026-12-23
    end: 2026-12-25
    deps: [T-13, T-17]
    status: done
    progress: 100
    actualStart: 2026-11-18
    actualEnd: 2026-11-18
  - id: T-33
    title: 新增工作日历与工时故事点配置面板及团队预估偏差分析视图
    owner: codex
    milestone: M5
    start: 2026-12-28
    end: 2026-12-30
    deps: [T-18, T-31, T-32]
    status: done
    progress: 100
    actualStart: 2026-11-18
    actualEnd: 2026-11-18
  - id: T-34
    title: 实现 GitHub 与 GitLab Issue 双向同步适配器与服务接口
    owner: codex
    milestone: M5
    start: 2026-12-28
    end: 2026-12-30
    deps: [T-23, T-25]
    status: done
    progress: 100
    actualStart: 2026-11-18
    actualEnd: 2026-11-18
  - id: T-35
    title: 新增代码托管平台配置弹窗与任务 Issue 双向绑定同步交互
    owner: codex
    milestone: M5
    start: 2027-01-04
    end: 2027-01-05
    deps: [T-24, T-33, T-34]
    status: done
    progress: 100
    actualStart: 2026-11-18
    actualEnd: 2026-11-18
  - id: T-36
    title: 修复旧服务导致离线网页导出失败并验证明确的重启提示
    owner: codex
    milestone: M5
    start: 2027-01-06
    end: 2027-01-06
    deps: [T-31]
    status: done
    progress: 100
    actualStart: 2026-11-18
    actualEnd: 2026-11-18
  - id: T-37
    title: 修复甘特图里程碑图例悬停消失并验证里程碑卡片正常
    owner: codex
    milestone: M5
    start: 2027-01-07
    end: 2027-01-07
    deps: [T-27]
    status: done
    progress: 100
    actualStart: 2026-11-18
    actualEnd: 2026-11-18
  - id: T-38
    title: 实现白底状态色驾驶舱首版并验证甘特交互与窄屏布局
    owner: codex
    milestone: M5
    start: 2027-01-08
    end: 2027-01-08
    deps: [T-37]
    status: done
    progress: 100
    actualStart: 2026-11-18
    actualEnd: 2026-11-18
  - id: T-39
    title: 统一任务查询规则并验证关键词与组合筛选
    owner: codex
    milestone: M6
    start: 2026-11-23
    end: 2026-11-24
    deps: []
    status: done
    progress: 100
    actualStart: 2026-11-19
    actualEnd: 2026-11-19
  - id: T-40
    title: 接入甘特图筛选并处理空结果、依赖线和窄屏键盘操作
    owner: codex
    milestone: M6
    start: 2026-11-25
    end: 2026-11-26
    deps: [T-39]
    status: done
    progress: 100
    actualStart: 2026-11-19
    actualEnd: 2026-11-19
  - id: T-41
    title: 新增日常跟进列表并支持按负责人查看及定位任务
    owner: codex
    milestone: M6
    start: 2026-11-27
    end: 2026-11-30
    deps: [T-40]
    status: done
    progress: 100
    actualStart: 2026-11-19
    actualEnd: 2026-11-19
  - id: T-42
    title: 支持复制和打开任务链接并验证切换项目及失效定位
    owner: codex
    milestone: M6
    start: 2026-12-01
    end: 2026-12-02
    deps: [T-41]
    status: done
    progress: 100
    actualStart: 2026-11-19
    actualEnd: 2026-11-19
  - id: T-43
    title: 提供跨项目只读统计并处理单项目不可用
    owner: codex
    milestone: M7
    start: 2026-12-10
    end: 2026-12-11
    deps: []
    status: done
    progress: 100
    actualStart: 2026-11-19
    actualEnd: 2026-11-19
  - id: T-44
    title: 新增跨项目总览并支持按风险排序和进入项目
    owner: codex
    milestone: M7
    start: 2026-12-14
    end: 2026-12-15
    deps: [T-43, T-47]
    status: done
    progress: 100
    actualStart: 2026-11-19
    actualEnd: 2026-11-19
  - id: T-45
    title: 从跨项目总览复制 Markdown 摘要并核对统计一致性
    owner: codex
    milestone: M7
    start: 2026-12-16
    end: 2026-12-16
    deps: [T-44]
    status: done
    progress: 100
    actualStart: 2026-11-19
    actualEnd: 2026-11-19
  - id: T-46
    title: 为动态下拉框添加模糊搜索并验证键盘与多选操作
    owner: codex
    milestone: M6
    start: 2026-12-03
    end: 2026-12-04
    deps: [T-41]
    status: done
    progress: 100
    actualStart: 2026-11-19
    actualEnd: 2026-11-19
  - id: T-47
    title: 展示各里程碑阶段的进度与任务数并支持查看对应任务
    owner: codex
    milestone: M6
    start: 2026-11-20
    end: 2026-11-20
    deps: []
    status: done
    progress: 100
    actualStart: 2026-11-19
    actualEnd: 2026-11-19
  - id: T-48
    title: 区分七个驾驶舱导航图标的颜色并保留黑白界面
    owner: codex
    milestone: M6
    start: 2026-11-19
    end: 2026-11-19
    deps: []
    status: done
    progress: 100
    actualStart: 2026-11-19
    actualEnd: 2026-11-19
  - id: T-49
    title: 为计划时间线增加专注模式和浏览器全屏并恢复查看位置
    owner: codex
    milestone: M6
    start: 2026-11-19
    end: 2026-11-19
    deps: []
    status: done
    progress: 100
    actualStart: 2026-11-19
    actualEnd: 2026-11-19
  - id: T-50
    title: 加固服务端静态文件边界校验、统一 JSON 请求体解析与计划原子写入
    owner: antigravity
    milestone: M7
    start: 2026-11-19
    end: 2026-11-19
    deps: []
    status: done
    progress: 100
    actualStart: 2026-11-19
    actualEnd: 2026-11-19
  - id: T-51
    title: 优化窄屏甘特图日期刻度自适应步长与里程碑竖线标签防重叠
    owner: antigravity
    milestone: M7
    start: 2026-11-19
    end: 2026-11-19
    deps: [T-50]
    status: done
    progress: 100
    actualStart: 2026-11-19
    actualEnd: 2026-11-19
  - id: T-52
    title: 统一驾驶舱全局按钮、下拉触发器与分段控件视觉样式
    owner: antigravity
    milestone: M7
    start: 2026-11-19
    end: 2026-11-19
    deps: [T-51]
    status: done
    progress: 100
    actualStart: 2026-11-19
    actualEnd: 2026-11-19
  - id: T-53
    title: 修复添加项目等弹窗表单的标签对齐与输入框满宽布局
    owner: antigravity
    milestone: M7
    start: 2026-11-19
    end: 2026-11-19
    deps: [T-52]
    status: done
    progress: 100
    actualStart: 2026-11-19
    actualEnd: 2026-11-19
  - id: T-54
    title: 支持注册项目时调用系统原生目录选择器选择本地仓库文件夹
    owner: antigravity
    milestone: M7
    start: 2026-11-19
    end: 2026-11-19
    deps: [T-53]
    status: done
    progress: 100
    actualStart: 2026-11-19
    actualEnd: 2026-11-19
  - id: T-55
    title: 优化 Windows 文件夹选择器启动延迟（弹窗打开时预热与常驻复用）
    owner: antigravity
    milestone: M7
    start: 2026-11-19
    end: 2026-11-19
    deps: [T-54]
    status: done
    progress: 100
    actualStart: 2026-11-19
    actualEnd: 2026-11-19
  - id: T-56
    title: 重构驾驶舱为侧栏真分页多视图架构与通栏全宽计划时间线
    owner: antigravity
    milestone: M7
    start: 2026-11-19
    end: 2026-11-19
    deps: [T-55]
    status: done
    progress: 100
    actualStart: 2026-11-19
    actualEnd: 2026-11-19
  - id: T-57
    title: 实现可开工任务判定（区分现在可开工与可提前开始）、验收要求精确提取与智能体交接说明生成
    owner: codex
    milestone: M8
    start: 2026-12-21
    end: 2026-12-22
    deps: [T-56]
    status: done
    progress: 100
    actualStart: 2026-11-19
    actualEnd: 2026-11-19
  - id: T-58
    title: 在项目总览实现今日行动（需跟进与可开工）负责人筛选、进度更新与交接说明预览复制
    owner: antigravity
    milestone: M8
    start: 2026-12-22
    end: 2026-12-23
    deps: [T-57]
    status: done
    progress: 100
    actualStart: 2026-11-19
    actualEnd: 2026-11-20
  - id: T-59
    title: 实现新项目接入向导支持目录计划预检、缺失计划模板预览创建与格式错误原文件保护
    owner: codex
    milestone: M8
    start: 2026-12-23
    end: 2026-12-24
    deps: [T-54, T-57]
    status: done
    progress: 100
    actualStart: 2026-11-19
    actualEnd: 2026-11-19
  - id: T-60
    title: 实现零依赖 stdio MCP 服务（查询、校验与带并发冲突检查的进度写回）及双端智能体插件封装
    owner: antigravity
    milestone: M8
    start: 2026-12-24
    end: 2026-12-25
    deps: [T-58, T-59]
    status: done
    progress: 100
    actualStart: 2026-11-19
    actualEnd: 2026-11-20
  - id: T-61
    title: 固定时间线任务与日期表头并保持横向刻度对齐
    owner: codex
    milestone: M8
    start: 2026-11-20
    end: 2026-11-20
    deps: []
    status: done
    progress: 100
    actualStart: 2026-11-20
    actualEnd: 2026-11-20
  - id: T-62
    title: 展开时间线筛选与工具时定位到工具栏
    owner: codex
    milestone: M8
    start: 2026-11-20
    end: 2026-11-20
    deps: []
    status: done
    progress: 100
    actualStart: 2026-11-20
    actualEnd: 2026-11-20
  - id: T-63
    title: 优化时间机器的历史加载与滑块切换响应
    owner: codex
    milestone: M8
    start: 2026-11-20
    end: 2026-11-20
    deps: []
    status: done
    progress: 100
    actualStart: 2026-11-20
    actualEnd: 2026-11-20
  - id: T-64
    title: 收起筛选与工具后让专注时间线填满剩余高度
    owner: codex
    milestone: M8
    start: 2026-11-20
    end: 2026-11-20
    deps: []
    status: done
    progress: 100
    actualStart: 2026-11-20
    actualEnd: 2026-11-20
  - id: T-65
    title: 移除侧栏本地工作区标签并保留连接状态
    owner: codex
    milestone: M8
    start: 2026-11-20
    end: 2026-11-20
    deps: []
    status: done
    progress: 100
    actualStart: 2026-11-20
    actualEnd: 2026-11-20
  - id: T-66
    title: 修复联合验收发现的 7 项问题（下个里程碑口径、专注按钮重复、弹窗下拉框、甘特避让与横幅排版）
    owner: antigravity
    milestone: M8
    start: 2026-11-20
    end: 2026-11-20
    deps: []
    status: done
    progress: 100
    actualStart: 2026-11-20
    actualEnd: 2026-11-20
  - id: T-67
    title: 实现计划级跨进程互斥锁、租约代次判定纯函数与多负责人侧车存储服务
    owner: codex
    milestone: M9
    start: 2026-11-23
    end: 2026-11-24
    deps: []
    status: done
    progress: 100
    actualStart: 2026-11-22
    actualEnd: 2026-11-22
  - id: T-68
    title: 扩展 MCP 认领、代次心跳与释放工具并统一全写入口租约冲突拦截
    owner: codex
    milestone: M9
    start: 2026-11-25
    end: 2026-11-26
    deps: [T-67]
    status: done
    progress: 100
    actualStart: 2026-11-22
    actualEnd: 2026-11-22
  - id: T-69
    title: 提供多负责人与任务认领 REST 接口并扩展侧车文件变更 SSE 实时广播
    owner: codex
    milestone: M9
    start: 2026-11-25
    end: 2026-11-26
    deps: [T-67]
    status: done
    progress: 100
    actualStart: 2026-11-22
    actualEnd: 2026-11-22
  - id: T-70
    title: 升级多负责人选择器并在今日行动与开工说明弹窗实现分步认领与复制交互
    owner: antigravity
    milestone: M9
    start: 2026-11-26
    end: 2026-11-27
    deps: [T-67, T-69]
    status: done
    progress: 100
    actualStart: 2026-11-22
    actualEnd: 2026-11-22
  - id: T-71
    title: 在负载页构建执行动态与名录面板并在甘特任务列与详情区接入锁状态与接管交互
    owner: antigravity
    milestone: M9
    start: 2026-11-30
    end: 2026-12-01
    deps: [T-69, T-70]
    status: done
    progress: 100
    actualStart: 2026-11-22
    actualEnd: 2026-11-22
  - id: T-72
    title: 补齐跨进程并发抢单、代次接管、Git 同步防绕过与离线导出脱敏回归测试
    owner: codex
    milestone: M9
    start: 2026-12-02
    end: 2026-12-02
    deps: [T-68, T-71]
    status: done
    progress: 100
    actualStart: 2026-11-22
    actualEnd: 2026-11-22
  - id: T-73
    title: 将 task-cockpit 的 npm 发布与 CLI 入口接入 M9 并保留升级兼容
    owner: codex
    milestone: M10
    start: 2026-12-02
    end: 2026-12-03
    deps: [T-72]
    status: done
    progress: 100
    actualStart: 2026-11-22
    actualEnd: 2026-11-22
  - id: T-74
    title: 验证 1.2.0 打包清单、独立安装和 M9 认领流程
    owner: codex
    milestone: M10
    start: 2026-12-03
    end: 2026-12-04
    deps: [T-73]
    status: done
    progress: 100
    actualStart: 2026-11-22
    actualEnd: 2026-11-22
  - id: T-75
    title: 发布 task-cockpit 1.2.0 并核验 npm 下载版本
    owner: codex
    milestone: M10
    start: 2026-12-04
    end: 2026-12-04
    deps: [T-74]
    status: done
    progress: 100
    actualStart: 2026-11-22
    actualEnd: 2026-11-28
  - id: T-76
    title: 增强任务状态可视化区分：总览与今日行动显性展示进行中任务，甘特图与状态徽章区分四态并为进行中增加动态效果
    owner: antigravity
    milestone: M10
    start: 2026-12-04
    end: 2026-12-04
    deps: []
    status: done
    progress: 100
    actualStart: 2026-11-28
    actualEnd: 2026-11-28
  - id: T-77
    title: 筛选下拉框支持多选（状态/负责人/里程碑与今日行动负责人）：勾选多项组合筛选、一键清空并兼容旧单选调用
    owner: antigravity
    milestone: M10
    start: 2026-12-04
    end: 2026-12-04
    deps: []
    status: done
    progress: 100
    actualStart: 2026-11-28
    actualEnd: 2026-11-28
  - id: T-78
    title: 瘦身 npm 打包清单移除手册大图，将包体积从 1.6MB 降至约 150KB 并验证打包与全量测试
    owner: antigravity
    milestone: M11
    start: 2026-12-07
    end: 2026-12-07
    deps: []
    status: done
    progress: 100
    actualStart: 2026-11-28
    actualEnd: 2026-11-28
  - id: T-79
    title: 实现时间线快捷筛选胶囊（全部/未完成/进行中/阻塞与逾期）与按项目持久化筛选偏好
    owner: antigravity
    milestone: M11
    start: 2026-12-07
    end: 2026-12-08
    deps: [T-78]
    status: done
    progress: 100
    actualStart: 2026-11-28
    actualEnd: 2026-11-28
  - id: T-80
    title: 实现甘特图双击编辑、快捷进度档位按钮与今日行动收录已认领待更新进度任务
    owner: antigravity
    milestone: M11
    start: 2026-12-08
    end: 2026-12-09
    deps: [T-79]
    status: done
    progress: 100
    actualStart: 2026-11-28
    actualEnd: 2026-11-28
  - id: T-81
    title: 合并维护负责人与管理负责人名录为统一团队与智能体名录入口并保持双文件兼容
    owner: antigravity
    milestone: M11
    start: 2026-12-09
    end: 2026-12-10
    deps: [T-80]
    status: done
    progress: 100
    actualStart: 2026-11-28
    actualEnd: 2026-11-28
  - id: T-82
    title: 新增工作区项目移除与设为默认接口及界面入口，规划模式自动预填变更原因
    owner: antigravity
    milestone: M11
    start: 2026-12-10
    end: 2026-12-11
    deps: [T-81]
    status: done
    progress: 100
    actualStart: 2026-11-28
    actualEnd: 2026-11-28
  - id: T-83
    title: 实现时间线甘特图/看板（Kanban）切换视图，支持拖拽更新状态与认领锁/只读隔离
    owner: antigravity
    milestone: M12
    start: 2026-12-14
    end: 2026-12-15
    deps: [T-82]
    status: done
    progress: 100
    actualStart: 2026-11-28
    actualEnd: 2026-11-28
  - id: T-84
    title: 实现跨项目进行中/在岗 AI 计数与今日行动聚合，并增加外部 AI 变更轻量 Toast 提醒
    owner: antigravity
    milestone: M12
    start: 2026-12-15
    end: 2026-12-16
    deps: [T-83]
    status: done
    progress: 100
    actualStart: 2026-11-28
    actualEnd: 2026-11-28
  - id: T-85
    title: 实现工作区团队配置（team.json）、跨项目人员负载与多项目撞车检测接口
    owner: antigravity
    milestone: M13
    start: 2026-12-17
    end: 2026-12-18
    deps: [T-84]
    status: done
    progress: 100
    actualStart: 2026-11-28
    actualEnd: 2026-11-28
  - id: T-86
    title: 实现「团队与负载」跨项目个人负载热力表与每日站会按人视图
    owner: antigravity
    milestone: M13
    start: 2026-12-18
    end: 2026-12-19
    deps: [T-85]
    status: done
    progress: 100
    actualStart: 2026-11-28
    actualEnd: 2026-11-28
  - id: T-87
    title: 实现全局团队配置与别名归并弹窗、单项目一键导入与 M13 测试文档
    owner: antigravity
    milestone: M13
    start: 2026-12-20
    end: 2026-12-21
    deps: [T-86]
    status: done
    progress: 100
    actualStart: 2026-11-28
    actualEnd: 2026-11-28
  - id: T-88
    title: 实现 5 类零依赖原生 SVG 数据图形报表与统计聚合模块（web/charts.js）
    owner: antigravity
    milestone: M14
    start: 2026-12-22
    end: 2026-12-23
    deps: [T-87]
    status: done
    progress: 100
    actualStart: 2026-11-29
    actualEnd: 2026-11-29
  - id: T-89
    title: 将状态环形图、交付速率、里程碑对比图、成员堆叠柱图与工时偏差图接入驾驶舱 Tab 与卡片
    owner: antigravity
    milestone: M14
    start: 2026-12-23
    end: 2026-12-24
    deps: [T-88]
    status: done
    progress: 100
    actualStart: 2026-11-29
    actualEnd: 2026-11-29
  - id: T-90
    title: 补充 M14 图形报表自动化测试（tests/m14.test.mjs）并更新操作手册
    owner: antigravity
    milestone: M14
    start: 2026-12-25
    end: 2026-12-26
    deps: [T-89]
    status: done
    progress: 100
    actualStart: 2026-11-29
    actualEnd: 2026-11-29
  - id: T-91
    title: 更新 v1.5.0 操作手册、推送代码并发布 npm 1.5.0
    owner: codex
    milestone: M15
    start: 2026-11-29
    end: 2026-11-29
    deps: [T-90]
    status: done
    progress: 100
    actualStart: 2026-11-29
    actualEnd: 2026-11-29
  - id: T-92
    title: 修复 macOS 符号链接路径下 Git 历史回放边界误判并补齐回归
    owner: codex
    milestone: M16
    start: 2026-11-29
    end: 2026-11-29
    deps: [T-91]
    status: done
    progress: 100
    actualStart: 2026-11-29
    actualEnd: 2026-11-29
  - id: T-93
    title: 升级版本至 1.5.1、推送代码与标签并发布 npm 补丁版本
    owner: codex
    milestone: M17
    start: 2026-11-29
    end: 2026-11-29
    deps: [T-92]
    status: done
    progress: 100
    actualStart: 2026-11-29
    actualEnd: 2026-11-29
  - id: T-94
    title: 新增极客精密暗黑主题 web/theme-cockpit-dark.css 并实现暗黑/浅色一键切换
    owner: antigravity
    milestone: M18
    start: 2026-11-30
    end: 2026-12-01
    deps: [T-93]
    status: done
    progress: 100
    actualStart: 2026-11-30
    actualEnd: 2026-11-30
  - id: T-95
    title: 优化 web/charts.js SVG 暗黑兼容性并修复 overviewChartTabs 属性不匹配 Bug
    owner: antigravity
    milestone: M18
    start: 2026-11-30
    end: 2026-12-01
    deps: [T-94]
    status: done
    progress: 100
    actualStart: 2026-11-30
    actualEnd: 2026-11-30
  - id: T-96
    title: 完成暗黑/浅色/离线导出全视图验收并确保 npm test 全部通过
    owner: antigravity
    milestone: M18
    start: 2026-12-01
    end: 2026-12-01
    deps: [T-95]
    status: done
    progress: 100
    actualStart: 2026-11-30
    actualEnd: 2026-11-30
  - id: T-97
    title: 合并暗黑与 Linear/Stripe 浅色精密主题至 web/theme-cockpit.css 并更新 index.html
    owner: antigravity
    milestone: M19
    start: 2026-11-30
    end: 2026-12-02
    deps: [T-96]
    status: done
    progress: 100
    actualStart: 2026-11-30
    actualEnd: 2026-11-30
  - id: T-98
    title: 核验暗黑与浅色双模式全视图无缝切换及 npm test 全量通过
    owner: antigravity
    milestone: M19
    start: 2026-12-01
    end: 2026-12-02
    deps: [T-97]
    status: done
    progress: 100
    actualStart: 2026-11-30
    actualEnd: 2026-11-30
  - id: T-99
    title: P1 时间线顶部工具栏瘦身为 2 层极简栏 + 轻量折叠区，释放首屏甘特高度
    owner: antigravity
    milestone: M20
    start: 2026-11-30
    end: 2026-12-03
    deps: [T-98]
    status: done
    progress: 100
    actualStart: 2026-11-30
    actualEnd: 2026-11-30
  - id: T-100
    title: P2 将任务详情面板升级为右侧结构化 Inspector 检视抽屉与并排联动舞台
    owner: antigravity
    milestone: M20
    start: 2026-12-01
    end: 2026-12-04
    deps: [T-99]
    status: done
    progress: 100
    actualStart: 2026-11-30
    actualEnd: 2026-11-30
  - id: T-101
    title: 补充 P1/P2 前端验证并确保 npm test 与暗黑/浅色全视图验收通过
    owner: antigravity
    milestone: M20
    start: 2026-12-03
    end: 2026-12-04
    deps: [T-100]
    status: done
    progress: 100
    actualStart: 2026-11-30
    actualEnd: 2026-11-30
  - id: T-102
    title: 搭建示例项目与无头浏览器截图脚本,启动驾驶舱做一轮视觉验证
    owner: antigravity
    milestone: M21
    start: 2026-12-01
    end: 2026-12-01
    deps: [T-101]
    status: done
    progress: 100
    actualStart: 2026-12-01
    actualEnd: 2026-12-01
  - id: T-103
    title: 刷新 docs/images/user-manual 截图并新增 Inspector 抽屉与主题切换截图
    owner: antigravity
    milestone: M21
    start: 2026-12-02
    end: 2026-12-03
    deps: [T-102]
    status: done
    progress: 100
    actualStart: 2026-12-01
    actualEnd: 2026-12-01
  - id: T-104
    title: 更新 USER_MANUAL.md 版本说明与操作描述并通过 plan:check 与 npm test
    owner: antigravity
    milestone: M21
    start: 2026-12-04
    end: 2026-12-05
    deps: [T-103]
    status: done
    progress: 100
    actualStart: 2026-12-01
    actualEnd: 2026-12-01
  - id: T-105
    title: 为其余手册场景(多项目、Git 历史、认领、团队、弹窗)构造示例数据并统一重拍截图
    owner: antigravity
    milestone: M21
    start: 2026-12-01
    end: 2026-12-05
    deps: [T-104]
    status: done
    progress: 100
    actualStart: 2026-12-01
    actualEnd: 2026-12-01
  - id: T-106
    title: 升级版本至 1.6.1,推送仓库与 v1.6.1 标签并发布版本更新说明
    owner: antigravity
    milestone: M21
    start: 2026-12-01
    end: 2026-12-01
    deps: [T-105]
    status: done
    progress: 100
    actualStart: 2026-12-01
    actualEnd: 2026-12-01
  - id: T-107
    title: 实现 HITL 决策队列服务端存储、HTTP API、SSE 广播与 3 个 MCP Tools
    owner: antigravity
    milestone: M22
    start: 2026-12-01
    end: 2026-12-05
    deps: [T-106]
    status: done
    progress: 100
    actualStart: 2026-12-01
    actualEnd: 2026-12-01
  - id: T-108
    title: 实现驾驶舱 HITL 顶栏 HUD 胶囊、今日行动置顶、双主题决策弹窗与 Toast 联动
    owner: antigravity
    milestone: M22
    start: 2026-12-01
    end: 2026-12-05
    deps: [T-107]
    status: done
    progress: 100
    actualStart: 2026-12-01
    actualEnd: 2026-12-01
  - id: T-109
    title: 实现 npx task-cockpit --demo 零门槛演示沙盒、动态数据集与前端提示横幅
    owner: antigravity
    milestone: M22
    start: 2026-12-01
    end: 2026-12-05
    deps: [T-108]
    status: done
    progress: 100
    actualStart: 2026-12-01
    actualEnd: 2026-12-01
  - id: T-110
    title: 拆分 README.zh-CN.md 并重写面向全球开发者的英文 README.md
    owner: antigravity
    milestone: M22
    start: 2026-12-01
    end: 2026-12-05
    deps: [T-109]
    status: done
    progress: 100
    actualStart: 2026-12-01
    actualEnd: 2026-12-01
  - id: T-111
    title: 启动 --demo 自动拍摄 3 张新版高清实景截图并嵌入双语 README
    owner: antigravity
    milestone: M22
    start: 2026-12-01
    end: 2026-12-05
    deps: [T-110]
    status: done
    progress: 100
    actualStart: 2026-12-01
    actualEnd: 2026-12-01
  - id: T-112
    title: 完成全量测试、npm pack --dry-run 打包审查与发版前检查
    owner: antigravity
    milestone: M22
    start: 2026-12-01
    end: 2026-12-05
    deps: [T-111]
    status: done
    progress: 100
    actualStart: 2026-12-01
    actualEnd: 2026-12-01
  - id: T-113
    title: 隔离复用项目的集成配置、保护 Git 暂存区、修正两项决策行为和引号内井号解析并验证回归
    owner: codex
    milestone: M23
    start: 2026-12-02
    end: 2026-12-02
    deps: []
    status: done
    progress: 100
    actualStart: 2026-12-02
    actualEnd: 2026-12-02
  - id: T-114
    title: 实现同步 Git 变更预览接口、确认弹框展示与自动化回归测试
    owner: antigravity
    milestone: M24
    start: 2026-12-02
    end: 2026-12-03
    deps: []
    status: done
    progress: 100
    actualStart: 2026-12-02
    actualEnd: 2026-12-02
  - id: T-115
    title: 改造工作日历弹窗为可视化月历选日、范围添加与法定节假日一键预设并补充回归测试
    owner: antigravity
    milestone: M25
    start: 2026-12-02
    end: 2026-12-03
    deps: []
    status: done
    progress: 100
    actualStart: 2026-12-02
    actualEnd: 2026-12-02
  - id: T-116
    title: 扩展工作日历节假日预设支持多国与多地区(CN/HK/US/UK/JP/SG/DE)并补充回归测试
    owner: antigravity
    milestone: M25
    start: 2026-12-02
    end: 2026-12-03
    deps: [T-115]
    status: done
    progress: 100
    actualStart: 2026-12-02
    actualEnd: 2026-12-02
  - id: T-117
    title: 修复暗黑主题月历休班标记优先级、导入预设自动跳转含假日月份与点击芯片定位
    owner: antigravity
    milestone: M25
    start: 2026-12-02
    end: 2026-12-03
    deps: [T-116]
    status: done
    progress: 100
    actualStart: 2026-12-02
    actualEnd: 2026-12-02
  - id: T-118
    title: 优化工作日历已选日期展示：连续区间自动合并、紧凑芯片排版及区间/逐日与本月筛选
    owner: antigravity
    milestone: M25
    start: 2026-12-02
    end: 2026-12-03
    deps: [T-117]
    status: done
    progress: 100
    actualStart: 2026-12-02
    actualEnd: 2026-12-02
  - id: T-119
    title: 在工作日历与工时弹窗补充故事点说明备注、表头提示与打分参考
    owner: antigravity
    milestone: M25
    start: 2026-12-02
    end: 2026-12-03
    deps: [T-118]
    status: done
    progress: 100
    actualStart: 2026-12-02
    actualEnd: 2026-12-02
---

# 计划说明

变更记录:2026-12-02 规划者根据本次审查新增 M23，假设由 codex 当日完成 T-113 的五项修复及回归验证。
变更记录:2026-12-02 codex 完成 T-113，五项审查场景通过回归验证，全量 109 项测试通过。

变更记录:2026-11-17 规划者新增 T-16，按用户要求交付 Windows Antigravity Clash 代理启动脚本；由 codex 当日完成，不依赖驾驶舱功能。

前端采用零依赖方案(原生 ES 模块 + SVG + Node 服务),无需 npm install。
变更记录:2026-11-17 规划者将原 T-2/T-3 拆分为 T-2/T-3/T-4。
变更记录:2026-11-17 规划者新增 T-5(界面优化),依据用户选择浅色风格并要求风险联动高亮。
变更记录:2026-11-17 规划者新增 T-6(生成计划技能),依据用户需求。
变更记录:2026-11-17 规划者新增 T-7(git commit 自动更新任务进度),依据用户需求。
变更记录:2026-11-17 规划者增量规划后续功能(M2 交互强化与自动化、M3 多维分析与报告),新增 T-8 ~ T-14。
变更记录:2026-11-17 规划者按用户确认将 M2 并行分工:T-8/T-9 归 antigravity,T-10 归 codex 并提前至 11-21 开始(仅依赖 T-2);T-11 拆为算法(codex)与新增 T-15 界面(antigravity),T-12 改依赖 T-15。

变更记录:2026-11-17 codex 修复用户移动到桌面的 T-16 启动入口，配套脚本改为同目录引用并通过检查。

变更记录:2026-11-17 codex 按用户要求将完整 T-16 启动文件及使用说明复制至桌面 start-Antigravity 文件夹，启动前检查通过。

变更记录:2026-11-17 codex 修复 T-16 将 agy-node sidecar 误判为桌面主程序的问题；同步桌面两处脚本，检查确认桌面进程为零且识别一项辅助进程，未终止后台程序。

变更记录:2026-11-17 规划者根据用户要求将未完成的 T-8、T-9、T-15、T-12、T-13、T-14 转交 codex；原计划日期和依赖保持不变。
变更记录:2026-11-17 规划者按用户确认的 M4 方案增量规划里程碑 M4 与任务 T-17 ~ T-24(燃尽图、可视化规划器、多项目工作区、多渠道 Webhook 预警),由 codex 与 antigravity 并行分工。
变更记录:2026-11-18 规划者按用户要求将 T-25 交由 codex 接手；计划日期排在 T-24 之后，因 M4 已实际交付，修复于 11-18 提前开始。
变更记录:2026-11-18 规划者按用户要求增量规划里程碑 M5 与任务 T-26 ~ T-35(甘特深度交互、时间机器历史回放、单文件离线导出、工作日历与工时预估准确率核算、GitHub/GitLab Issue 双向同步),由 codex 与 antigravity 流水线并行完成。
变更记录:2026-11-18 规划者按用户要求由 codex 先行开发 T-26/T-27；T-27 转交 codex，原计划日期和依赖不变。
变更记录:2026-11-18 antigravity 完成 T-29 时间机器回放控制栏、历史只读横幅与甘特图历史基线幽灵条叠加交互。
变更记录:2026-11-18 规划者按用户要求将 M5 剩余 T-31/T-33/T-35 转交 codex，与 T-34 一并完成；已完成的 T-29 及原计划日期、依赖不变。
变更记录:2026-11-18 规划者新增 T-36，修复 M5 更新后旧 Node 服务仍运行时的离线网页导出报错，实际当天处理。
变更记录:2026-11-18 规划者新增 T-37，修复里程碑图例与卡片共用样式导致悬停消失的问题，实际当天处理。
变更记录:2026-11-18 规划者新增 T-38，按确认的 Figma 白底状态色方案实现驾驶舱首版；计划接续 T-37，按用户要求当天提前开始。

## 下一阶段路线与验收

截至 2026-11-19，M1–M5 的 38 项任务均已完成。以下为拟定排期；按用户此前安排，由 codex 承担开发，按工作日串行推进。M6 在 12 月 7–9 日预留 3 个工作日，M7 在 12 月 17–18 日预留 2 个工作日，用于联动回归、手册更新和修整。旧计划日期作为基线保留；新任务以已实际完成的功能为起点，依赖只记录本轮尚未完成的前置。

### M6 · 任务查找与日常跟进（优先交付）

| 任务 | 验收标准 |
|---|---|
| T-39 | 关键词可按任务编号和标题查找，英文不区分大小写；状态、负责人、里程碑可与关键词同时使用。清空条件后恢复全部任务。 |
| T-40 | 甘特图只显示命中的任务；依赖线仅在两端均可见时绘制。无结果可一键清空条件，窄屏可用键盘操作。筛选只影响甘特图和跟进列表，项目整体指标、燃尽图和导出仍按完整计划统计；时间机器按回放切片筛选，继续只读。 |
| T-41 | 跟进列表按阻塞、逾期、未来 7 天到期排序，重复命中仅出现一次，已完成任务不进入列表。可按手动选择的负责人聚焦，不引入登录；点击可展开对应里程碑并定位甘特图任务。 |
| T-42 | 复制的链接只包含项目 ID 和任务 ID；在同一个本地驾驶舱打开时，直接加载当前计划并定位任务。切换项目不带入上一项目的筛选；项目或任务不存在时明确提示，不定位到其他同编号任务。 |
| T-46 | 项目、任务、负责人、里程碑、历史快照等随数据增长的选择框可在展开后输入搜索，覆盖现有模拟演练、Issue 同步任务范围和 M6 新筛选。按名称、标题或可见编号匹配，中文支持片段，英文忽略大小写，忽略首尾空格；例如输入“离线”可找到带该词的任务，输入“t-3”优先显示完整编号 T-3。无结果时显示提示，清空输入恢复全部候选。支持方向键、回车和 Esc；中文输入法选字时不提前选中。输入、取消和清空搜索文字都不改变已选值，多选任务在搜索后保留此前的勾选。播放倍速、状态、平台等固定短列表保留原控件。 |
| T-47 | 从侧栏「里程碑」进入阶段进度，默认列出当前项目的全部阶段，包括已完成和已过期的阶段。每行显示进度条、百分比、已完成/总任务数、计划交付日；有延期风险时补充预计交付日。点击阶段可在甘特图展开其任务。 |
| T-48 | 驾驶舱七个导航图标分别使用蓝、青、紫、灰蓝、玫红、砖红、绿；导航文字、白底和选中背景保留原样。桌面侧栏和紧凑导航的默认、悬停、选中状态都可辨认，链接及键盘焦点不变。 |
| T-49 | 时间线主按钮展开至整个浏览器内容区，保留筛选、缩放、时间机器和任务操作；更多显示选项提供浏览器全屏。不支持或拒绝全屏时继续使用展开视图并提示。退出或按 Esc 恢复原布局及页面和甘特图滚动位置；窄屏默认收起筛选与工具，仍可手动展开。 |

里程碑进度口径（T-47）：沿用现有按计划工期加权的进度算法，与甘特图阶段进度一致；已完成任务数按任务状态统计。没有任务的阶段显示「暂无任务」和 0/0，不判为已完成；甘特图筛选不改变阶段统计，时间机器查看回放版本时使用同一版本的数据。

里程碑延期标记（T-47）：阶段进度列表和甘特图里程碑行统一用红色标签并显示文字。超过计划交付日且仍有未完成任务时标为「已延期 N 天」，按当前统计日计算；未到期但预计晚于计划交付日时标为「预计延期 N 天」，同时显示预计交付日；全部任务完成但实际交付日超过计划时标为「延期完成 N 天」，以最后一项任务的实际完成日计算。计划交付日当天不算已延期，空阶段不标延期。

项目状态标记（T-46）：项目下拉框收起时显示当前项目的状态，展开或搜索时每个项目选项都显示对应标记。统一使用色点加状态文字：绿色「正常」、琥珀色「有风险」、红色「告急」、灰色「不可用」。复用现有项目健康度，计划缺失或无效时显示「不可用」，并验证四种标记在白底、键盘高亮和窄屏下都可辨认。

### M7 · 跨项目总览与汇报

| 任务 | 验收标准 |
|---|---|
| T-43 | 基于已注册项目和同一统计日返回健康度、总体进度、逾期数、阻塞数与下一个尚未完成的里程碑；全部完成时显示无待交付里程碑。单个计划丢失或无效时标记不可用，其他项目仍可查看。总览数据不包含本地路径或渠道配置。 |
| T-44 | 提供全项目总览入口，默认优先显示存在阻塞或逾期的项目，任一可用项目都可进入原驾驶舱，并可从总览的「查看里程碑」直接打开该项目的阶段进度。每个项目使用与下拉框一致的状态色和文字。不可用项目单独标记，不按零风险展示或计入有效项目合计。 |
| T-45 | 从当前总览快照复制 Markdown，统计日、项目数和风险计数与页面一致，显式列出不可用项目。摘要只包含项目名、汇总指标和里程碑信息，不包含任务明细、负责人、Git 记录或本地路径。 |

本轮沿用现有计划字段和零第三方运行依赖。跨项目只查看和复制总结；跨项目依赖编辑、跨项目离线网页和自动推送留待有明确需求时再排。

变更记录:2026-11-19 规划者增量新增 M6–M7 与 T-39–T-45，优先缩短单项目查找与跟进路径，再复用现有统计口径提供跨项目总览和汇报。
变更记录:2026-11-19 规划者按用户要求新增 M6 的 T-46，下拉框模糊搜索安排在 12 月 3–4 日。为确保单人串行且保留回归缓冲，M6 由 12 月 4 日调整至 12 月 9 日，M7 由 12 月 15 日调整至 12 月 18 日；T-43 至 T-45 随之顺延。
变更记录:2026-11-19 规划者按用户要求在 T-46 与 T-44 补充统一的项目状态色验收，分别覆盖项目下拉框和跨项目总览。
变更记录:2026-11-19 规划者按用户要求新增 M6 的 T-47，复用现有进度计算完善各里程碑阶段查看，安排在 11 月 20 日；M7 的 T-44 补充直达入口并依赖 T-47，里程碑交付日不变。
变更记录:2026-11-19 规划者按用户要求在 T-47 中补充里程碑延期红色标签及实际和预计延期的验收规则。
变更记录:2026-11-19 规划者新增 M6 的 T-48，当日按截图为七个导航入口区分图标颜色，其他任务排期不变。
变更记录:2026-11-19 按用户要求将 T-48 的里程碑导航图标改为红色，并用偏玫红的深红与风险图标的砖红区分。
变更记录:2026-11-19 按用户要求优先交付 M6，T-39 至 T-42、T-46 和 T-47 提前开工；保留原计划日期和 M7 排期。
变更记录:2026-11-19 M6 的七项任务全部完成。任务筛选、跟进、链接、可搜索下拉框和里程碑进度已通过 42 项回归测试与桌面及窄屏浏览器验证。
变更记录:2026-11-19 按用户要求启动 M7 的 T-43 至 T-45，复用现有工作区和 M6 的状态标签，原计划日期保留。
变更记录:2026-11-19 M7 三项任务全部完成；跨项目总览、状态色、项目及里程碑跳转和同口径 Markdown 摘要通过 45 项测试与桌面、窄屏浏览器验收。
变更记录:2026-11-19 规划者按用户确认新增 M6 体验改进 T-49，增加时间线专注模式和可选浏览器全屏，沿用原交付日。
变更记录:2026-11-19 完成 T-49；在 Chromium 验证 1440px 和 390px 布局、原生全屏及回退、滚动恢复、规划编辑与历史只读，47 项测试通过。
变更记录:2026-11-19 规划者按代码评审结论新增 M7 的 T-50，加固服务端静态文件边界校验、统一 POST JSON 解析并统一 plan.md 原子写入。
变更记录:2026-11-19 antigravity 完成 T-50；服务端目录读取保护、同前缀路径逃逸拦截、统一 withJsonBody 限流与 plan.md 原子写入均已通过 48 项测试。
变更记录:2026-11-19 规划者按代码评审 P2 结论新增 M7 的 T-51，按可用宽度自适应稀疏化甘特日期刻度并防止里程碑竖线标签重叠。
变更记录:2026-11-19 antigravity 完成 T-51；抽取甘特布局纯函数实现窄屏刻度自适应、里程碑标签两层错排/边界翻转与 resize 重绘，全量 50 项测试通过。
变更记录:2026-11-19 规划者按用户反馈新增 M7 的 T-52，统一驾驶舱所有按钮、下拉触发器、分段控件与组合按钮的现代白底风格。
变更记录:2026-11-19 antigravity 完成 T-52；消除原生灰底硬框按钮，统一主/次/轻按钮、浅灰胶囊分段器、组合下拉与 hover/active/disabled 状态，全量 50 项测试通过。
变更记录:2026-11-19 规划者按用户反馈新增 M7 的 T-53，统一修复添加项目及其他弹窗的表单字段对齐与输入框宽度布局。
变更记录:2026-11-19 antigravity 完成 T-53；统一所有弹窗表单为标签在上、满宽输入框在下，修正复选框对齐、聚焦高亮与底部分隔操作栏。
变更记录:2026-11-19 规划者按用户要求新增 M7 的 T-54，新增本机目录选择接口并在添加项目弹窗提供「选择文件夹」按钮及名称自动预填。
变更记录:2026-11-19 antigravity 完成 T-54；新增 server/folder-picker.mjs 与 POST /api/projects/pick-directory 接口，支持原生文件夹选择与项目名/代号自动预填，全量 53 项测试通过。
变更记录:2026-11-19 规划者按用户反馈新增 M7 的 T-55，通过弹窗打开时预热与短时常驻 PowerShell STA 进程消除文件夹选择器冷启动卡顿。
变更记录:2026-11-19 antigravity 完成 T-55；实现 Windows 常驻 STA 进程复用（3 分钟空闲自动回收、Base64 安全传输与打开弹窗后台预热），点击选择文件夹即时弹出。
变更记录:2026-11-19 规划者按用户确认的布局方案新增 M7 的 T-56，重构驾驶舱为侧栏真分页多视图（跨项目总览/项目总览/计划时间线/里程碑与风险/负载与工时/报告与集成），并将计划时间线改为通栏全宽展示。
变更记录:2026-11-19 antigravity 完成 T-56；重构为 6 视图真分页架构、2 列等宽平衡网格与通栏全宽时间线，兼容所有历史锚点与跨视图联动跳转，全量 53 项测试通过。

### M8 · 今日行动工作台、新项目接入向导与 MCP 插件

| 任务 | 验收标准 |
|---|---|
| T-57 | 只有 `todo` 且全部前置已 `done` 的任务才进入候选，无依赖也算就绪。按当前统计日区分「现在可开工」（`start <= today`）和「可提前开始」（`start > today`），并给出入选原因（如「无前置依赖」「前置 T-26、T-27 均已完成」）。提取验收要求时精确匹配任务 ID（`T-5` 不得误配 `T-50`）；计划正文无对应验收条目时明确显示「未填写」。 |
| T-58 | 将项目总览右下卡片由「人员负载」替换为「今日行动」（「人员负载」保留在「负载与工时」页）。「需跟进」和「可开工」共用负责人筛选，保留各自入选原因。每行优先露出「更新进度」和「复制开工说明」，点击任务标题跳到计划时间线定位；不设 `+25%` 按钮。更新进度复用现有弹窗与 `expected` 冲突检查；复制开工说明支持预览并保持任务原状态不变；时间机器历史回放模式保持只读。端到端验收：在总览完成前置任务 → 下游任务立即出现在可开工列表 → 预览并复制开工说明 → 刷新后确认下游任务仍为 `todo`。 |
| T-59 | 选定目录后明确区分三种结果：1) 计划存在且有效则直接注册；2) 缺少 `plan/plan.md` 则提供默认模板预览并经用户确认后创建注册；3) 已有 `plan/plan.md` 但格式或校验错误则明确显示错误并保留原文件，绝不覆盖用户已有的计划文件。 |
| T-60 | 先交付查询与校验工具，再开放进度写回。严格遵守 `docs/PLAN_SPEC.md` 角色权限：普通执行工具仅允许更新任务执行字段（`status` / `progress` / `actualStart` / `actualEnd`）。写入须覆盖并发冲突检查：两个 Agent 同时读到旧进度并先后提交时，后提交者收到 `409`/冲突提示而不覆盖前次结果。插件封装分别以 Codex 和 Antigravity 实际加载并调用成功为准。 |

变更记录:2026-11-19 规划者汇总用户、Codex 与 Antigravity 共识，新增里程碑 M8 与任务 T-57 ~ T-60（共 4 项任务：T-57/T-59 由 codex 负责，T-58/T-60 由 antigravity 负责），并将四条验收细则写入计划说明。
变更记录:2026-11-19 antigravity 接手并完成 T-58；在项目总览实现「今日行动（需跟进 + 可开工）」、共用负责人筛选、复用弹窗更新进度及开工说明预览复制（时间机器保持只读），全量 57 项测试通过。
变更记录:2026-11-20 antigravity 完成 T-60；实现零依赖 stdio MCP 服务（server/mcp.mjs，覆盖查询、校验、角色权限拦截与双 Agent 409 并发冲突检查）及 Antigravity/Codex 双端插件封装与本机注册。
变更记录:2026-11-19 codex 开始 T-57，按既定验收标准提前开发，保留原计划日期。
变更记录:2026-11-19 codex 完成 T-57。T-58 可从 web/task-handoff.js 引入 readyTasks(last.data.tasks, last.m.today)，先用完整任务列表判定，再按负责人筛选，availability 为 now 或 early，reason 为入选原因。总览与任务详情共用 buildTaskHandoff(last.data, taskId, last.acceptanceByTask) 生成纯文本预览及复制内容。实时与历史快照分别提供本版本的验收标准。
变更记录:2026-11-19 codex 提前开始 T-59，保留原排期。
变更记录:2026-11-19 codex 完成 T-59，已验证有效计划直接注册、缺失计划预览确认创建和错误计划原文件保护。浏览器验证覆盖取消预览及预览后其他进程创建计划的情况。
变更记录:2026-11-20 按用户要求新增 T-61，固定计划时间线表头，覆盖普通、专注与全屏视图。
变更记录:2026-11-20 codex 完成 T-61，已在桌面普通、专注、浏览器全屏和窄屏视图验证纵向表头固定、横向任务列固定以及日期与网格对齐。
变更记录:2026-11-20 按用户反馈新增 T-62，修复紧凑专注视图展开工具后工具栏仍在视口外的问题。
变更记录:2026-11-20 codex 完成 T-62，展开时将工具栏滚动到可见位置并显示对应的展开或收起操作，已用窄屏浏览器复测。
变更记录:2026-11-20 按用户反馈新增 T-63，优化历史快照加载、滑块拖动和连续回放。
变更记录:2026-11-20 codex 完成 T-63，批量读取 Git 快照并在容量上限内预加载，滑块合并连续输入。浏览器验证打开回放、快速切帧、2 倍速播放和退出恢复，63 项测试通过。
变更记录:2026-11-20 按用户反馈补充 T-62 响应验证，展开时仅滚动时间线容器，避免后台刷新重复替换未变化的甘特图。
变更记录:2026-11-20 codex 完成 T-62 响应修复，窄屏浏览器验证展开后直接定位，以及后台刷新时复用内容相同的甘特图。63 项测试通过。
变更记录:2026-11-20 按用户当前浏览器反馈补充 T-62，统一各视图的工具栏显隐状态与按钮文字。
变更记录:2026-11-20 codex 完成 T-62 修正，普通和专注视图均已在用户当前浏览器实际验证展开、收起和任务筛选。
变更记录:2026-11-20 按用户要求新增 T-64，收起工具栏后让专注与全屏时间线利用剩余高度。
变更记录:2026-11-20 codex 完成 T-64，已在 1920×911 桌面、窄屏和浏览器全屏验证收起后甘特图填满可用高度，任务详情仍可滚动访问。
变更记录:2026-11-20 按用户要求新增 T-65，精简侧栏底部的状态显示。
变更记录:2026-11-20 codex 完成 T-65，已确认本地页面移除固定标签和黑点，保留更新时间与连接状态。
变更记录:2026-11-20 规划者按双端联合验收报告 docs/QA_2026-11-20.md 新增 M8 的 T-66，一次性收口剩余 7 项口径、交互与视觉细节问题。
变更记录:2026-11-20 antigravity 完成 T-66；统一单项目与跨项目下个里程碑口径，修复普通时间线专注按钮重复显示、弹窗 select 箭头折行、甘特今天徽章避让、底部里程碑安全留白、时间机器横幅按钮换行及 390px 总览头部排版，65 项测试全部通过。

### M9 · 多负责人与多智能体协同、任务认领锁与动态面板（V2 评审定稿）

| 任务 | 验收标准 |
|---|---|
| T-67 | 实现计划级跨进程互斥锁 `withPlanLock(planPath, fn)`（基于 `<planPath>.lock` 原子互斥与 Windows `EPERM/EACCES` 有界退避重试，失败保留原文件并清理临时文件）。侧车文件与 `capacity.json` 同构隔离（标准计划为 `plan/claims.json`，自定义计划为 `<planFile>.claims.json`），不修改 `plan/plan.md` 的 YAML 字段。导出纯函数 `evaluateClaims(claimsData, planData, nowIso)`（外部注入 `nowIso`，不依赖真实 sleep），精确判定 `active`（`now < expiresAt`）、`stale`（`now >= expiresAt`）与 `orphaned`（任务已删除）；区分智能体（`kind: 'agent'`，默认 TTL 30 分钟）与人类负责人（`kind: 'human'`，默认 TTL 480 分钟/8 小时）。每次认领或接管生成唯一租约代次 `leaseId`；进入协调锁或读取时，若任务在 `plan.md` 已 `done` 则幂等自愈清理该完工周期前的残留租约；常规事件写入 `activityLog`（上限 100 条），强制接管与强制释放独立写入 `auditLog`（上限 100 条）防高频心跳冲刷。 |
| T-68 | 新增 MCP 工具 `plan_claim_task`、`plan_heartbeat_task`、`plan_release_task`，并增强 `plan_update_task`、`plan_get_overview`（支持 `unclaimedOnly: true`）、`plan_get_task`。所有受支持的写入口（MCP、REST `/api/task`、`/api/claims`、`/api/plan/save`、`syncFromGit` / `scripts/sync-git-progress.mjs`、Issue 拉取确认）统一收口在 `withPlanLock` 临界区内重读并校验租约与版本。已 `done` 任务拒绝认领（`409 TASK_ALREADY_DONE`）；存在他人 `active` 租约且非 `force` 时认领或写回返回 `409`；超时租约接管须显式传 `takeoverStale: true`（或 `force: true` 并填 `reason`）生成新 `leaseId`，原执行者（含同名重启实例）持旧 `leaseId` 迟到的心跳、进度更新或释放一律返回 `409 LEASE_SUPERSEDED`，绝不误删新锁。旧版未传 `actor` 的调用在目标任务无 `active` 租约时保持兼容，有 `active` 租约时返回 `409 TASK_LOCKED_BY_CLAIM`；`status: 'done'` 写回成功时按匹配的当前 `leaseId` 条件释放租约。Git 同步遇到他人 `active` 租约任务时跳过自动改写并报告冲突；规划保存 `savePlan` 删改 `active` 持锁任务时默认返回 `409 ACTIVE_CLAIM_CONFLICT`（除非显式确认清理）。 |
| T-69 | 提供 `GET /api/claims?project=<id>` 与 `POST /api/claims?project=<id>`（支持 `claim / heartbeat / release / roster`）。認领默认 `startImmediately: false`（不把 `todo` 静默塞入 `10%` 假进度）；若显式传 `startImmediately: true` 且写 `plan.md` 失败，返回明确状态 `claimed_but_not_started: true` 及恢复指引。扩展 `server/server.mjs` 的 `watchProject` 同时监听 `plan.md` 与 `<planFile>.claims.json` 的原子重命名，外部 MCP 认领/续租/释放时通过 `/api/events` 秒级通知 Web 端刷新。离线 HTML 导出（`POST /api/export/html`）严格保持白名单，绝不将 `claims.json` 的 `actor`、心跳 `note`、名录 `roster` 或 `activityLog/auditLog` 写入导出源码；`buildTaskHandoff` 仅附加当前任务一行认领状态与 MCP 指令，不附带名录或他人备注。 |
| T-70 | 在任务编辑、今日行动与时间线筛选器中支持开放式多负责人选择与录入（自动聚合 `plan.md` 既有 `owner` 与名录 `roster`，支持新增人类成员、团队或 AI 智能体）。严守 M8 既有契约：保留原「复制开工说明」（纯只读复制，不认领、不改状态），并列新增独立的「认领并复制」操作（事前明确展示认领人 `actor`、租约期限及是否同时将 `todo` 转为 `doing`）；若认领成功但剪贴板失败，明确提示「已认领，复制失败」并保留手动复制重试。日常界面当未认领或 `actor === task.owner` 时合并展示单一标识，仅在跨负责人代领时并列展示「负责人：X · 执行中：Y」。时间机器历史回放模式下禁用所有认领写操作，并标注「历史回放，不显示实时认领」。 |
| T-71 | 保持现有 6 视图导航不新增第 7 主导航：在「负载与工时」页新增项目级「在岗执行动态与负责人名录」区块（展示活跃认领、已超时可接管项、双轨协同事件流及名录管理弹窗；人员负载统计仍以 `task.owner` 为准，在岗执行按 `claim.actor` 另计）。甘特图任务条内部不堆叠长姓名或倒计时（避免遮挡进度与拖拽手柄），改为在左侧固定任务名称列渲染紧凑无障碍锁状态标识（待认领/持锁中/已超时），点击任务在下方详情区查看完整 `actor`、到期时间、心跳备注并执行认领、发送心跳、确认接管或必填原因强制解锁。接管超时任务时明确提示「租约已过期，原执行者可能仍在工作」并二次确认；`390px` 窄屏下纵向阅读无横向溢出，断线重连后自动重读权威快照。 |
| T-72 | 复用 `tests/mcp.test.mjs` 的 `mkdtemp + spawn stdio` 模式补齐自动化回归测试套件并保持全量测试通过：1) 双子进程同步屏障并发认领同一任务，必有一方 `200`、一方 `409`；2) A 租约超时 → B 接管生成新 `leaseId` → A（含同名实例）延迟发心跳、写进度、释放均返回 `409 LEASE_SUPERSEDED` 且 B 租约完好；3) `startImmediately` 与 `done` 释放的故障注入半成功状态及重启幂等自愈；4) `git commit` / `plan:sync` 与 `savePlan` 对他人 `active` 持锁任务的防绕过拦截与孤儿租约安全渲染；5) `POST /api/export/html` 在开启/关闭脱敏时导出 HTML 源码均零侧车数据泄漏。 |

变更记录:2026-11-22 规划者根据用户确认与本地 Multica 方案头脑风暴智囊团（GUIQ-26）五视角评审结论，新增里程碑 M9（2026-12-02 交付）与任务 T-67 ~ T-72，并产出详细技术设计规范 `docs/M9_DESIGN.md`。
变更记录:2026-11-22 codex 完成 T-67、T-68、T-69 核心锁服务、MCP/REST 认领接口与 5 大边界测试。
变更记录:2026-11-22 antigravity 完成 T-70、T-71；实现开放式多负责人选择与录入、开工说明「仅复制（不改状态）」与「认领并复制」分步反馈、甘特图固定任务列紧凑锁徽章、任务详情认领/心跳/超时接管/强制解锁交互以及「负载与工时」页在岗执行动态与负责人名录面板（含双轨协同事件流与历史回放只读隔离），全量 76 项自动化测试通过。

变更记录:2026-11-22 规划者按用户确认新增 M10 和 T-73 ~ T-75。沿用 npm 包 task-cockpit，将 M9 合入 1.2.0。计划日期按 M9 既定排期和工作日估算，codex 当日提前开始。正式发布取决于 npm 维护者账号完成授权。

变更记录:2026-11-22 codex 完成 T-73，恢复原 npm CLI、兼容简写计划与负责人维护，并接入 M9 认领保护。全量自动化测试通过，开始 T-74 的打包安装验证。

变更记录:2026-11-22 codex 完成 T-74。发布包共 72 个文件，80 项测试通过、1 项 Windows 专用测试跳过。Node.js 18 和 24 均验证从 1.1.1 安装升级、工作区与负责人数据保留、CLI 和 Web/MCP 共用认领。

变更记录:2026-11-22 T-75 发布受阻。npm 登录校验返回 401，发布请求返回 404 权限类错误。待维护者登录后对同一已验证产物重试。
变更记录:2026-11-28 规划者按用户反馈新增 M10 的 T-76（总览 KPI 与今日行动显性展示进行中任务，甘特图及状态徽章清晰区分未开始/进行中/阻塞/已完成四态，并为进行中增加呼吸光点与流动进度条动态效果），由 antigravity 当日开始实现。
变更记录:2026-11-28 antigravity 完成 T-76；在项目总览 KPI 和今日行动新增「进行中」动态分组与呼吸胶囊，在甘特图区分未开始/进行中/阻塞/已完成四态视觉样式并增加进行中斜纹流动进度条（兼容 prefers-reduced-motion），全量自动化测试通过。
变更记录:2026-11-28 规划者按用户反馈新增 M10 的 T-77（时间线状态/负责人/里程碑及今日行动负责人下拉框支持多选组合筛选，支持勾选多项与一键清空），由 antigravity 当日开始实现。
变更记录:2026-11-28 antigravity 完成 T-77；filterTasks 与时间线状态/负责人/里程碑、今日行动负责人下拉框全面支持多选（带搜索、摘要标签与弹层内一键清空已选），保持向后兼容，全量前端与单元测试通过。
变更记录:2026-11-28 antigravity 核验 task-cockpit@1.2.0 已在线上 npm 发布（标记 T-75 完成），并升级版本至 1.2.1 以包含 T-76（进行中动态与四态可视化）和 T-77（筛选多选下拉框）。

### M11 · 体验提效与统一收口

| 任务 | 验收标准 |
|---|---|
| T-78 | `package.json` 的 `files` 移除 `docs/images/user-manual/` 截图目录，`npm pack --dry-run` 打包体积降至约 150KB 且不缺失 CLI、Web、MCP 及文档运行所需文件；全量自动化测试通过。 |
| T-79 | 时间线筛选条上方提供「全部 / 未完成 / 进行中 / 阻塞与逾期」快捷胶囊，点击可同步勾选对应状态并刷新甘特图与跟进列表；筛选状态按项目持久化到 `localStorage`，刷新页面后保持且切换项目互不串扰。 |
| T-80 | 甘特图支持双击任务行直接打开编辑弹窗（时间机器只读模式除外）；编辑弹窗新增 `0% / 25% / 50% / 75% / 100%` 快捷进度按钮并自动联动状态；「今日行动 → 进行中」同步展示已被活跃认领（`claim.state === 'active'`）但仍为 `todo` 的任务并标注「已认领·待更新进度」。 |
| T-81 | 合并「负载与工时」页的「维护负责人」与「管理负责人名录」为单一入口「管理团队与智能体」，在同一弹窗中统一维护姓名、类型（人类/AI）、默认租约时长、备注、启用/停用、无任务项删除与「更名并更新当前计划」，底层兼容读写 `owners.json` 与 `claims.json`。 |
| T-82 | 服务端提供项目移除（`DELETE /api/projects` 或 `POST /api/projects/remove`，仅移除注册不删本地文件，保护最后一个项目或自动回退默认项）与设为默认项目接口；在「跨项目总览」不可用/可用项目卡片及项目区提供对应入口；规划模式新建、改期、拆分、建/解依赖时自动预填单行默认变更原因（仍允许用户改写）。 |

### M12 · 看板视图与人机协同工作台升级

| 任务 | 验收标准 |
|---|---|
| T-83 | 计划时间线支持「甘特图 / 看板」视图切换，复用现有筛选器；看板按未开始 / 进行中 / 阻塞 / 已完成四列展示（已完成列默认折叠较早任务，支持展开），支持拖拽卡片跨列更新状态并严格复用现有并发锁、M9 认领锁校验及时间机器只读隔离。 |
| T-84 | 「跨项目总览」每张可用项目卡片补充展示「进行中 X 项 · 在岗 AI Y 个」，并新增跨项目今日行动聚合列表（汇总各可用项目的阻塞、进行中与可开工任务）；当 SSE 收到外部智能体更新任务为 `done` / `blocked` 或认领变化时，在页面右上角弹出非侵入式 Toast 提示并支持点击定位任务。 |

### M13 · 跨项目团队负载防撞车与站会按人视图

| 任务 | 验收标准 |
|---|---|
| T-85 | 支持可选工作区全局团队配置 `plan/team.json`（小组、成员类别、每日并行上限：人类默认 2 / AI 默认 1、跨项目别名归并）与 `GET/POST /api/team`、`GET /api/team/overview` 接口；无需预配置即可按同名自动聚合所有可用项目的未完成任务与活跃认领，准确计算每人近 4 周并行峰值、多项目并行（≥2 项目）与超上限撞车日期及冲突任务明细。 |
| T-86 | 侧栏「工作区」新增「团队与负载」（`#team`）视图：展示跨项目个人负载热力表（支持点击查看跨项目撞车冲突明细），以及每日站会按人卡片视图（进行中/持锁、阻塞卡点、近 2 天已完成、待认领可开工），支持按小组/人类/AI/撞车状态与关键词筛选，点击任务直达对应项目时间线。 |
| T-87 | 「团队与负载」支持可视化编辑全局团队配置、并行上限与跨项目别名；单项目「管理团队与智能体」支持从全局团队一键导入成员；补充 `tests/m13.test.mjs` 自动化测试并更新 `docs/USER_MANUAL.md` 与 `README.md`。 |

### M14 · 数据衡量可视化图形报表

| 任务 | 验收标准 |
|---|---|
| T-88 | 新增纯原生 SVG 报表模块 `web/charts.js`，实现任务四态环形图（支持里程碑过滤）、近 14 天交付吞吐量柱线图（含 7 日均值）、里程碑完成率与延期对比条形图、成员工作量四态堆叠柱图、预估 vs 实际工时对比柱图。 |
| T-89 | 「项目总览 → 燃尽趋势」卡片支持 `燃尽趋势 \| 状态分布 \| 交付速率` Tab 切换，环形图扇区支持点击跳转时间线并筛选对应状态；「里程碑与风险」支持 `里程碑列表 \| 阶段对比图` 切换；「负载与工时」支持 `并行热力 \| 成员分布图` 切换并在工时核算区展示预估 vs 实际对比柱图。 |
| T-90 | 补充 `tests/m14.test.mjs` 覆盖 5 类图形报表的数据聚合与 SVG 渲染，更新 `docs/USER_MANUAL.md` 并通过 `validate-plan.mjs` 与全量测试。 |

变更记录:2026-11-28 规划者按用户确认新增里程碑 M11（T-78 ~ T-82，2026-12-11 交付）与 M12（T-83 ~ T-84，2026-12-16 交付），均由 antigravity 承接，并将 7 项任务验收标准写入计划说明。
变更记录:2026-11-28 antigravity 完成 M11（T-78 ~ T-82）：瘦身 npm 包、实现快捷筛选胶囊与按项目持久化、甘特双击编辑与进度档位、统一团队与智能体名录、工作区设为默认/移除及规划原因自动预填，并更新自动化测试。
变更记录:2026-11-28 antigravity 完成 M12（T-83 ~ T-84）：实现时间线甘特图/看板视图切换与拖拽改状态、跨项目总览进行中/在岗 AI 计数与今日行动聚合、以及外部 AI 变更轻量 Toast 提醒与定位，并补充自动化测试。
变更记录:2026-11-28 规划者按用户确认新增里程碑 M13（T-85 ~ T-87，2026-12-21 交付），聚焦本机中控模式下的跨项目个人负载防撞车与每日站会按人视图，由 antigravity 承接。
变更记录:2026-11-28 antigravity 完成 M13（T-85 ~ T-87）：实现工作区 `plan/team.json` 与 `/api/team*` 接口、「团队与负载」跨项目个人负载热力表与防撞车明细、每日站会按人视图、单项目一键导入与自动化测试文档。
变更记录:2026-11-29 规划者按用户确认新增里程碑 M14（T-88 ~ T-90，2026-12-26 交付），为驾驶舱数据衡量区补充 5 类原生 SVG 图形报表，由 antigravity 承接。
变更记录:2026-11-29 antigravity 完成 M14（T-88 ~ T-90）：新增 `web/charts.js` 纯原生 SVG 报表模块，接入状态分布环形图（支持点击跳转筛选）、近 14 天交付吞吐量柱线图、里程碑完成率与延期对比条形图、成员工作量四态堆叠柱图及预估 vs 实际工时对比柱图，补充 `tests/m14.test.mjs` 并更新 `docs/USER_MANUAL.md`。
变更记录:2026-11-29 规划者按用户确认新增里程碑 M15 与任务 T-91，收口 v1.5.0 操作手册、代码推送与 npm 发布。
变更记录:2026-11-29 codex 完成 T-91；操作手册已更新至 M14 / v1.5.0，提交已推送至 origin/dev，task-cockpit@1.5.0 已发布到 npm。
变更记录:2026-11-29 规划者按用户确认新增里程碑 M16 与任务 T-92，修复 macOS 临时目录符号链接导致 Git 历史回放误判计划越界的问题。
变更记录:2026-11-29 codex 完成 T-92；gitContext 对计划路径也做 realpath（文件不存在时回退到父目录解析），全量测试 98 项通过、1 项 Windows 专用用例跳过，计划校验通过。
变更记录:2026-11-29 规划者按用户确认新增里程碑 M17 与任务 T-93，将 T-92 的路径修复作为 task-cockpit 1.5.1 补丁版本发布。
变更记录:2026-11-29 codex 完成 T-93；版本升级至 1.5.1，提交与 v1.5.1 标签已推送，task-cockpit@1.5.1 已发布到 npm，全量测试 98 项通过、1 项 Windows 专用用例跳过。

### M18 · 极客精密暗黑驾驶舱主题与图表 Tab 修复

| 任务 | 验收标准 |
|---|---|
| T-94 | 新增 `web/theme-cockpit-dark.css`（严格限定 `.dashboard[data-theme="dark"]` 作用域，不污染 `.offline` 导出），覆盖三层明度、发丝边框、等宽数字、语义玻璃胶囊、左侧栏、顶部 HUD、KPI、甘特图、看板与 3D 扑克堆叠、M9 协同与团队矩阵、弹窗/搜索下拉/Toast；顶栏增加 `#themeToggle` 并支持 `localStorage` 持久化。 |
| T-95 | `web/charts.js` 所有轨道与语义色改用 CSS 变量（带浅色 fallback）；修复 `web/index.html` 中 `#overviewChartTabs` 的 `data-overview-chart` 与 `web/app.js` `data-chart-tab` 不匹配问题，三项图表可正常切换。 |
| T-96 | `npm test` 与 `npm run plan:check` 全部通过；暗黑/浅色/离线导出双模式视觉核验无白底漏色与对比度问题。 |

变更记录:2026-11-30 规划者按用户要求新增里程碑 M18（T-94 ~ T-96，2026-12-01 交付），实施极客精密暗黑驾驶舱视觉升级、主题切换与图表 Tab 修复，由 antigravity 承接。
变更记录:2026-11-30 antigravity 完成 M18（T-94 ~ T-96）：新增 `web/theme-cockpit-dark.css`（严格限定 `.dashboard[data-theme="dark"]`，隔离 `.offline` 导出），接入顶栏 `#themeToggle` 与 `localStorage` 持久化，优化 `web/charts.js` SVG 暗黑变量兼容并修复 `#overviewChartTabs` `data-chart-tab` 属性不匹配 Bug。

### M19 · 浅色精密驾驶舱主题与统一主题表重构

| 任务 | 验收标准 |
|---|---|
| T-97 | 将暗黑与浅色主题统一合并至 `web/theme-cockpit.css`（分别严格限定在 `.dashboard[data-theme="dark"]` 与 `.dashboard[data-theme="light"]`，隔离 `.offline` 导出）；浅色模式实现三层冷白景深 `#f4f6fa`、磨砂侧栏/顶栏、立体浮起卡片、靛蓝渐变主按钮、马卡龙高对比语义胶囊、四态甘特条、看板堆叠、团队矩阵、弹窗浮层与图表变量兼容。 |
| T-98 | 暗黑/浅色一键切换无缝过渡，`npm test` 与 `npm run plan:check` 100% 通过。 |

变更记录:2026-11-30 规划者按用户要求新增里程碑 M19（T-97 ~ T-98，2026-12-02 交付），升级浅色模式为 Linear/Stripe 精密驾驶舱风格并与暗黑模式统一到 `web/theme-cockpit.css`，由 antigravity 承接。
变更记录:2026-11-30 antigravity 完成 M19（T-97 ~ T-98）：将暗黑与浅色主题统一合并至 `web/theme-cockpit.css`（严格限定 `.dashboard[data-theme="dark"]` 与 `.dashboard[data-theme="light"]`，隔离 `.offline`），完成浅色三层冷白景深、磨砂侧栏/顶栏、浮起卡片、靛蓝主按钮、马卡龙胶囊、四态甘特与图表变量升级，并修复 `.kanban-deck-badge` 暗黑对比度及工时柱图左右边距。

### M20 · 时间线工具栏瘦身与右侧 Inspector 抽屉升级

| 任务 | 验收标准 |
|---|---|
| T-99 | `#timeline` 顶部收拢为「主控制条（含 `#gctrl`）+ 单行紧凑筛选栏 `#taskFilters` + 默认折叠 `<details class="timeline-extra-tools">`（图例/基线/模拟演练）」，规划模式或模拟演练激活时保持对应控件直达，非专注模式下 `#gantt` 高度提升至 `clamp(500px, 68vh, 840px)`，所有原有 ID 与 `timeline-view.test.mjs` 断言保持不变。 |
| T-100 | 将 `#gantt`/`#kanban` 与 `#detail` 放入 `.timeline-stage`：未选中时甘特/看板占满 100%，选中任务或里程碑时桌面宽屏（`>=1120px`）右侧展开 `360px~390px` 独立滚动 Inspector 抽屉，窄屏回落底部流；支持 `data-close-detail` 与 `Esc` 收起；`renderDetail` 改用结构化卡片排版并保留全部原有信息与测试断言。 |
| T-101 | `npm test` 与 `npm run plan:check` 全部通过，暗黑/浅色/离线导出全视图验证通过。 |

变更记录:2026-11-30 规划者按用户要求新增里程碑 M20（T-99 ~ T-101，2026-12-04 交付），实施时间线工具栏瘦身（P1）与右侧结构化 Inspector 抽屉（P2），由 antigravity 承接。
变更记录:2026-11-30 antigravity 完成 M20（T-99 ~ T-101）：实现时间线顶部工具栏瘦身（`#gctrl` 上移主控条、单行紧凑 `#taskFilters`、`#timelineExtraTools` 默认折叠、`#gantt` 高度提升）与右侧结构化 Inspector 抽屉（`.timeline-stage.has-detail` 并排联动、`data-close-detail` / `Esc` 收起、结构化进度/排期/M9 认领/Git 提交/操作栏卡片），全量测试通过。
-12-01 规划者按用户要求新增里程碑 M21(T-102 ~ T-104,2026-12-05 交付),验证 P0–P2 视觉升级并同步更新操作手册截图与操作描述,由 antigravity 承接。

变更记录:2026-12-01 antigravity 完成 M21(T-102 ~ T-104):用示例项目「支付服务升级」和无头 Edge 做视觉验证,刷新 01/04/07/20/23 截图并新增 27(Inspector 抽屉)与 29(暗黑主题)截图;验证中顺手修复暗黑模式进行中行与「待认领」徽章底色、浅色里程碑表「查看阶段任务」按钮被裁切、抽屉内徽章拉伸;手册新增主题切换与 Inspector 章节并更新工具栏描述;npm test 99 项通过。

变更记录:2026-12-01 规划者按用户要求在 M21 新增 T-105(依赖 T-104),为剩余手册截图构造多项目、Git 历史、认领、团队与弹窗场景数据并统一重拍。

变更记录:2026-12-01 antigravity 完成 T-105:补造多项目、Git 历史、双认领、团队配置与规划改期场景数据,统一重拍并核验其余 21 张手册截图(含 17-mobile-focus 与 18-plan-change),全手册 28 张截图已统一为 v1.6.0 视觉风格。

变更记录:2026-12-01 antigravity 完成 T-106:修复暗黑模式弹框与卡片样式漏洞、统一全手册 28 张截图为暗黑主题(含 1 张浅色对比图)、升级 package.json 至 1.6.1 并推送 dev 与 v1.6.1 标签发布 GitHub Release。

变更记录:2026-12-01 规划者按用户要求新增里程碑 M22(T-107 ~ T-112,2026-12-10 交付),涵盖 Human-in-the-Loop 决策队列、npx task-cockpit --demo 沙盒、双语 README 拆分、自动化截图与发版前全量检查,由 antigravity 承接。

变更记录:2026-12-01 antigravity 完成 M22(T-107 ~ T-112):落地 HITL 决策队列(`server/decisions.mjs`、HTTP/SSE API、3 个 MCP Tools 与双主题 HUD/弹窗/Toast)、`npx task-cockpit --demo` 零门槛演示沙盒(`server/demo.mjs` + CLI)、`README.md`/`README.zh-CN.md` 拆分与 3 张 1440×900 `--demo` 实景截图替换，并完成 `npm test`、`npm run plan:check`、`npm pack --dry-run` 与 `git status` 收尾验收。

变更记录:2026-12-02 规划者按用户要求新增里程碑 M24 与任务 T-114（2026-12-03 交付），为「同步 Git」按钮增加预览弹框展示待同步任务变更、关联提交与跳过原因，由 antigravity 当日开始实现。

变更记录:2026-12-02 antigravity 完成 T-114：新增只读 `POST /api/sync-git?dryRun=1` 变更预览接口与 `syncPlanFromCommits` `dryRun`/`changes`/`matchedCommits` 详情返回，构建 `#syncGitDialog` 预览确认弹框、暗黑/浅色双主题样式与同步完成 Toast 反馈，并补充 `tests/sync-git-dialog.test.mjs` 回归测试（全量 111 项测试通过）。

变更记录:2026-12-02 规划者按用户反馈新增里程碑 M25 与任务 T-115（2026-12-03 交付），将「工作日历与工时」弹窗中的节假日与调休补班日手动文本框升级为可视化月历选日、日期范围添加、标签管理及 2026/2027 中国法定节假日一键预设，由 antigravity 当日开始实现。

变更记录:2026-12-02 antigravity 完成 T-115：新增 `web/calendar-editor.js` 纯函数日历逻辑与 2026/2027 中国法定节假日调休预设，改造 `web/index.html` 与 `web/m5-panels.js` 的 `#capacityDialog` 为可视化月历点击切换 + 日期区间快速添加 + 带星期标签的可移除芯片列表，完善暗黑/浅色主题样式，并补充 `tests/calendar-editor.test.mjs` 回归测试（全量 114 项测试通过）。

变更记录:2026-12-02 规划者按用户反馈在 M25 新增 T-116（依赖 T-115），将工作日历预设扩展为支持中国大陆、中国香港、美国、英国、日本、新加坡、德国 7 个地区（2026/2027），由 antigravity 当日开始实现。

变更记录:2026-12-02 antigravity 完成 T-116：在 `web/calendar-editor.js` 扩充 CN/HK/US/UK/JP/SG/DE 七个地区 × 2026/2027 年共 14 组节假日与调休补班预设及浏览器语言默认地区识别，升级 `#capacityDialog` 与 `capacity-calendar-preview.html` 为地区+年份双下拉选择器，并扩充 `tests/calendar-editor.test.mjs` 全面覆盖 14 组预设与关键补休日期校验（全量 114 项测试通过）。

变更记录:2026-12-02 规划者按用户截图反馈在 M25 新增 T-117（依赖 T-116），修复暗黑模式下月历休/班标记、模式切换与芯片删除按钮的 CSS 优先级冲突，导入预设后自动跳转到最近含假日月份，并支持点击日期芯片定位月历，由 antigravity 当日开始实现。

变更记录:2026-12-02 antigravity 完成 T-117：在 `web/theme-cockpit.css` 以 `#capacityDialog` 作用域提升优先级彻底修复暗黑/浅色下 `休`/`班` 日历格、模式切换按钮及芯片删除 `×` 的底色冲突；在 `web/calendar-editor.js` 新增 `findNearestMarkedMonth` 使导入预设自动定位到最近含标记月份（如 2026 年中国预设从 12 月自动跳至 10 月）；在 `web/m5-panels.js` 支持点击右侧日期芯片跳转左侧月历并展示本月休/班统计，同步更新 `tests/calendar-editor.test.mjs` 回归测试（全量 114 项测试通过）。

变更记录:2026-12-02 规划者按用户截图反馈在 M25 新增 T-118（依赖 T-117），将已选节假日/补班日列表升级为默认按连续日期区间合并展示、修复芯片按钮过高的样式问题并新增「合并区间 / 逐日明细」与「仅看当前月」切换，由 antigravity 当日开始实现。

变更记录:2026-12-02 antigravity 完成 T-118：在 `web/calendar-editor.js` 新增 `compressDateRanges`、`formatDateRangeLabel` 与 `removeCalendarRange`；在 `web/index.html` 与 `web/m5-panels.js` 将已选节假日/补班日列表升级为默认「合并区间」展示（支持一键移除整段区间，也可切换「逐日明细」及「仅看当前月」）；在 `web/style.css` 与 `web/theme-cockpit.css` 覆写 `.dashboard button` 默认 `min-height: 30px` 高度让芯片恢复紧凑清晰，并补充 `tests/calendar-editor.test.mjs` 回归测试（全量 114 项测试通过）。

变更记录:2026-12-02 antigravity 按用户反馈微调 `T-118`：将 `#capacityDialog` 弹窗宽度由 `800px` 放宽至 `960px`，左栏月历列宽与栏间距同步加宽。

变更记录:2026-12-02 规划者按用户要求在 M25 新增 T-119（依赖 T-118），在「工作日历与工时」弹窗补充故事点概念说明、默认推算口径与斐波那契打分参考，由 antigravity 当日开始实现。

变更记录:2026-12-02 antigravity 完成 T-119：在 `web/index.html` 的 `#capacityDialog` 补充「留空按 1 工作日 = 1 点推算」说明、可展开的「什么是故事点？查看打分参考」卡片（含 0 / 1 / 2–3 / 5 / 8–13 斐波那契参考）以及「故事点」表头 `?` 悬浮提示，并在 `web/style.css` 与 `web/theme-cockpit.css` 完成暗黑/浅色双主题样式适配（全量 114 项测试通过）。
