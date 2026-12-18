// Zero-dependency zh-CN / en bilingual i18n engine for Task Cockpit.
// Defaults to 'zh' in Node/test runtimes so existing unit tests stay 100% untouched.

export const LANG_STORAGE_KEY = 'task-orchestration.lang';

const ZH_EXACT = new Map([
  // Brand & Shell
  ['任务时间线驾驶舱', 'Task Cockpit'],
  ['项目调度台', 'Mission Control'],
  ['跳到项目总览', 'Skip to Project Overview'],
  ['跳到计划时间线', 'Skip to Timeline'],
  ['跳到跨项目总览', 'Skip to Portfolio'],
  ['跳到团队与负载', 'Skip to Team & Load'],
  ['工作区侧栏', 'Workspace Sidebar'],
  ['驾驶舱导航', 'Cockpit Navigation'],
  ['工作区', 'Workspace'],
  ['项目视图', 'Project Views'],
  ['当前项目', 'Current Project'],
  ['选择工作区项目', 'Select workspace project'],
  ['工作区项目', 'Workspace project'],
  ['搜索工作区项目', 'Search workspace projects'],
  ['+ 添加项目', '+ Add Project'],
  ['注册本地项目路径', 'Register local project directory'],
  ['设为默认', 'Set Default'],
  ['将当前项目设为默认打开项', 'Set as default startup project'],
  ['移除', 'Remove'],
  ['从工作区移除当前项目（不删本地文件）', 'Remove from workspace (keeps local files)'],
  ['跨项目总览', 'Portfolio'],
  ['团队与负载', 'Team & Load'],
  ['项目总览', 'Overview'],
  ['计划时间线', 'Timeline'],
  ['里程碑与风险', 'Milestones & Risks'],
  ['负载与工时', 'Workload & Capacity'],
  ['报告与集成', 'Reports & Integrations'],
  ['连接中…', 'Connecting…'],
  ['已连接', 'Connected'],
  ['收起左侧栏', 'Collapse sidebar'],
  ['展开左侧栏', 'Expand sidebar'],

  // Top bar controls
  ['统计日', 'As of'],
  ['重置', 'Reset'],
  ['恢复为真实今天', 'Reset to today'],
  ['规划模式', 'Planner'],
  ['开启后可新建/拆分任务、拖拽调整排期并记录变更原因', 'Enable to create/split tasks, drag dates, and log plan changes'],
  ['同步 Git', 'Sync Git'],
  ['扫描 git commit 历史中的任务 ID 并同步进度', 'Scan Git commits for task IDs and sync progress'],
  ['历史归档', 'Archives'],
  ['归档早期已完成里程碑或浏览历史归档', 'Archive completed milestones or browse historical archives'],
  ['AI 等待人类决策队列 (HITL)', 'AI Human-in-the-Loop Decision Queue (HITL)'],
  ['AI 等待人类决策队列（HITL）', 'AI Human-in-the-Loop Decision Queue (HITL)'],
  ['决策 0', 'Decisions 0'],
  ['切换暗黑 / 浅色主题', 'Toggle dark / light theme'],
  ['切换到浅色模式', 'Switch to light mode'],
  ['切换到暗黑驾驶舱模式', 'Switch to dark cockpit mode'],
  ['☀ 浅色', '☀ Light'],
  ['☾ 暗黑', '☾ Dark'],
  ['演示沙盒模式 · 所有拖拽、编辑、认领与决策操作仅保存在临时沙盒中，退出服务后自动清理。', 'Demo Sandbox Mode · All edits, drags, claims, and decisions stay in an isolated temp folder and are cleaned up on exit.'],

  // Portfolio & Team
  ['查看工作区所有项目的进度、风险和下一次交付。', 'Track progress, risks, and upcoming deliveries across all registered projects.'],
  ['复制 Markdown 摘要', 'Copy Markdown'],
  ['跨项目 Markdown 摘要', 'Portfolio Markdown Summary'],
  ['跨项目个人并行负载防撞车与每日站会按人视图。', 'Detect cross-project daily parallel overload and review per-person daily standups.'],
  ['配置团队与上限', 'Team & Limits'],
  ['刷新', 'Refresh'],
  ['筛选团队成员', 'Filter team members'],
  ['全部', 'All'],
  ['人类负责人', 'Humans'],
  ['AI 智能体', 'AI Agents'],
  ['撞车与阻塞', 'Collisions & Blocked'],
  ['按小组筛选', 'Filter by group'],
  ['全部分组', 'All Groups'],
  ['搜索成员、小组或任务', 'Search member, group, or task'],
  ['正常', 'Healthy'],
  ['延期风险', 'At Risk'],
  ['有风险', 'At Risk'],
  ['告急', 'Critical'],
  ['已交付', 'Delivered'],
  ['不可用', 'Unavailable'],
  ['可用项目', 'Active Projects'],
  ['已注册项目', 'Registered'],
  ['撞车预警', 'Collisions'],
  ['多项目并行', 'Cross-Project'],
  ['空闲', 'Idle'],
  ['执行中', 'Active'],
  ['阻塞卡点', 'Blocked'],
  ['近 2 天已完成', 'Done (2d)'],
  ['待认领 / 可开工', 'Ready to Start'],
  ['进行中 / 持锁执行', 'In Progress / Claimed'],
  ['成员 × 状态矩阵，横向扫视阻塞、进展、近期完成与可接手任务', 'Member × status matrix for quick standup scanning of blockers, progress, and ready tasks'],
  ['跨项目今日行动', 'Cross-Project Today'],
  ['站会展示模式', 'Standup View'],
  ['默认展开重点关注成员，点击成员行展开或收起明细', 'Focus members expanded by default; click any row to toggle details'],
  ['收起明细', 'Hide details'],
  ['展开', 'Expand'],
  ['收起', 'Collapse'],
  ['暂无可统计的项目。', 'No projects available yet.'],

  // Overview & KPIs
  ['迭代计划与交付进度', 'Iteration Plan & Delivery Progress'],
  ['打开计划时间线 →', 'Open Timeline →'],
  ['总体进度', 'Overall Progress'],
  ['已完成任务', 'Completed Tasks'],
  ['逾期 / 阻塞', 'Overdue / Blocked'],
  ['距下个里程碑', 'Next Milestone'],
  ['已完成', 'Completed'],
  ['进行中', 'In Progress'],
  ['未开始', 'To Do'],
  ['阻塞', 'Blocked'],
  ['阻塞任务', 'Blocked'],
  ['逾期任务', 'Overdue'],
  ['计划进度', 'Expected'],
  ['下个里程碑', 'Next Milestone'],
  ['距离交付', 'Due in'],
  ['无待交付里程碑', 'No upcoming milestone'],
  ['今天到期', 'Due today'],
  ['即将到期', 'Due Soon'],
  ['阶段', 'Stage'],
  ['已完成/总计', 'Done / Total'],
  ['进度', 'Progress'],
  ['操作', 'Action'],
  ['查看阶段任务', 'View Tasks'],
  ['人日剩余', 'd left'],
  ['按期', 'On track'],
  ['偏慢', 'Behind'],
  ['提前', 'Ahead'],
  ['延期', 'Delayed'],
  ['预计延期', 'Est. Delay'],
  ['延期完成', 'Completed Late'],
  ['已延期', 'Overdue'],
  ['逾期', 'Overdue'],
  ['关键路径', 'Critical Path'],
  ['计划校验通过', 'Plan Valid'],
  ['有任务需要跟进', 'Needs Follow-up'],

  // Overview Charts & Risks & Milestones
  ['数据趋势', 'Analytics & Trends'],
  ['切换总览报表', 'Switch overview chart'],
  ['燃尽趋势', 'Burndown'],
  ['状态分布', 'Status Mix'],
  ['交付速率', 'Throughput'],
  ['筛选燃尽图里程碑', 'Filter burndown milestone'],
  ['全部里程碑', 'All Milestones'],
  ['实际', 'Actual'],
  ['计划', 'Planned'],
  ['基线', 'Baseline'],
  ['里程碑', 'Milestone'],
  ['今天', 'Today'],
  ['需要关注', 'Attention Needed'],
  ['推送预警', 'Push Alerts'],
  ['配置渠道', 'Webhooks'],
  ['暂无风险', 'No active risks'],
  ['暂无逾期或阻塞', 'No overdue or blocked tasks'],
  ['里程碑进度', 'Milestone Progress'],
  ['切换里程碑展示', 'Switch milestone view'],
  ['列表', 'List'],
  ['对比图', 'Chart'],
  ['搜索阶段编号或名称', 'Search milestone ID or name'],
  ['里程碑分页', 'Milestone pagination'],
  ['速率待形成', 'Velocity pending'],
  ['追踪阶段交付进度、延期风险与 Webhook 预警推送。', 'Track milestone delivery health, delay risks, and webhook alert channels.'],
  ['查看成员每周并行峰值、工作日历配置与预估准确率。', 'Monitor weekly parallel peaks, working calendar rules, and estimation accuracy.'],
  ['导出周报与脱敏离线驾驶舱、管理快照并同步平台 Issue。', 'Export reports & sanitized offline HTML, manage snapshots, and sync external issues.'],

  // Today Actions & HITL
  ['今日行动', 'Today Actions'],
  ['按负责人筛选今日行动', 'Filter Today Actions by owner'],
  ['全部负责人', 'All Owners'],
  ['待人类决策（HITL）', 'Awaiting Human Decision (HITL)'],
  ['需跟进', 'Follow-Up'],
  ['可开工', 'Ready to Start'],
  ['当前无进行中任务。', 'No tasks in progress.'],
  ['当前无可开工任务。', 'No ready-to-start tasks.'],
  ['当前无阻塞任务。', 'No blocked tasks.'],
  ['去裁决', 'Resolve'],
  ['立即裁决', 'Resolve Now'],
  ['处理决策', 'Resolve'],
  ['交接', 'Handoff'],
  ['认领', 'Claim'],
  ['认领任务', 'Claim Task'],
  ['编辑', 'Edit'],
  ['查看', 'Inspect'],
  ['快进', 'Quick Update'],
  ['任务详情', 'Task Inspector'],
  ['任务详情 ↓', 'Inspector ↓'],
  ['选择任务、里程碑或风险，即可在此查看详情。', 'Select a task, milestone, or risk to inspect details.'],

  // Timeline & Gantt & Kanban
  ['规划表', 'Planning Table'],
  ['任务名称', 'Task name'],
  ['+ 新增阶段', '+ Add stage'],
  ['改期自动顺推下游', 'Shift dependent tasks automatically'],
  ['未保存变更', 'Unsaved changes'],
  ['撤销', 'Undo'],
  ['重做', 'Redo'],
  ['保存计划', 'Save plan'],
  ['备注（选填）', 'Note (optional)'],
  ['变更原因（必填）', 'Reason (required)'],
  ['请填写变更原因（至少两个字符）', 'Enter a change reason (at least two characters)'],
  ['草稿冲突', 'Draft conflicts'],
  ['冲突', 'Conflict'],
  ['保留本地', 'Keep local'],
  ['采用最新', 'Use latest'],
  ['草稿已合并最新计划', 'Draft merged with the latest plan'],
  ['发现此版本的未保存草稿', 'An unsaved draft exists for this plan revision'],
  ['恢复草稿', 'Restore draft'],
  ['丢弃草稿', 'Discard draft'],
  ['无法恢复此草稿', 'Could not restore this draft'],
  ['无法在此浏览器保留草稿', 'Could not store the draft in this browser'],
  ['有未保存的规划表变更，仍要切换项目吗？', 'The planning table has unsaved changes. Switch projects?'],
  ['规划表已保存', 'Plan saved'],
  ['规划表保存失败', 'Could not save the plan'],
  ['更新待安装，请先保存草稿', 'An update is pending. Save your draft first.'],
  ['认领只读', 'Read-only claim'],
  ['认领状态未知，任务行暂时只读', 'Claim status is unavailable. Task rows are temporarily read-only.'],
  ['活跃认领任务仍依赖此任务', 'An actively claimed task depends on this task'],
  ['级联顺推已停止', 'Dependency shift stopped'],
  ['依赖日期重叠', 'Dependency dates overlap'],
  ['展开阶段', 'Expand stage'],
  ['折叠阶段', 'Collapse stage'],
  ['阶段名称', 'Stage name'],
  ['目标交付日', 'Target delivery date'],
  ['+ 添加任务', '+ Add task'],
  ['删除阶段', 'Delete stage'],
  ['工期（工作日）', 'Duration (workdays)'],
  ['开始日', 'Start date'],
  ['结束日', 'End date'],
  ['选择前置依赖', 'Select dependencies'],
  ['搜索前置任务', 'Search preceding tasks'],
  ['接上一项', 'Link previous task'],
  ['进度（%）', 'Progress (%)'],
  ['上移', 'Move up'],
  ['下移', 'Move down'],
  ['请输入有效整数', 'Enter a valid integer'],
  ['结束日不能早于开始日', 'End date cannot precede the start date'],
  ['请填写任务名称', 'Enter a task name'],
  ['请填写阶段名称', 'Enter a stage name'],
  ['不能删除最后一项任务', 'The last task cannot be deleted'],
  ['不能删除最后一个里程碑', 'The last stage cannot be deleted'],
  ['请先迁移里程碑内的任务，或确认级联删除', 'Move the tasks out of this stage before deleting it'],
  ['任务存在循环依赖', 'Tasks contain a dependency cycle'],
  ['前置任务不存在', 'Preceding task does not exist'],
  ['不能依赖自身', 'Cannot depend on itself'],
  ['计划至少需要一个里程碑和一项任务', 'The plan needs at least one stage and one task'],
  ['里程碑不存在', 'Stage does not exist'],
  ['任务起止日期无效', 'Invalid task dates'],
  ['任务日期无效或开始日期晚于结束日期', 'Invalid task dates or start date after end date'],
  ['里程碑日期无效', 'Invalid stage delivery date'],
  ['工期须为至少 1 天的整数', 'Duration must be an integer of at least one day'],
  ['工期超出 YYYY-MM-DD 日期范围', 'Duration exceeds the YYYY-MM-DD date range'],
  ['整行', 'Entire row'],
  ['顺序', 'Order'],
  ['本地', 'Local'],
  ['最新', 'Latest'],
  ['新阶段', 'New stage'],
  ['新任务', 'New task'],
  ['切换时间线视图', 'Switch timeline view'],
  ['甘特图', 'Gantt'],
  ['看板', 'Kanban'],
  ['适应', 'Fit'],
  ['日', 'Day'],
  ['周', 'Week'],
  ['月', 'Month'],
  ['全部展开', 'Expand All'],
  ['全部折叠', 'Collapse All'],
  ['全部收起', 'Collapse All'],
  ['折叠已完结阶段', 'Fold Completed'],
  ['显示已完结阶段', 'Show Completed'],
  ['历史回放', 'Time Machine'],
  ['时间机器', 'Time Machine'],
  ['回到今天', 'Today'],
  ['叠加基线幽灵条', 'Baseline Overlay'],
  ['任务与状态', 'Tasks & Status'],
  ['⚠️ 超时', '⚠️ Expired'],
  ['负责人 / 执行', 'Owner / Actor'],
  ['首次认领时间', 'Claimed'],
  ['最后心跳时间', 'Heartbeat'],
  ['到期时间', 'Expires'],
  ['发送心跳/备注', 'Send Heartbeat'],
  ['释放认领锁', 'Release Lease'],
  ['复制开工说明', 'Copy Handoff'],
  ['复制任务链接', 'Copy Link'],
  ['新建任务', 'New Task'],
  ['新建里程碑', 'New Milestone'],
  ['收起筛选与工具', 'Hide Filters'],
  ['展开筛选与工具', 'Show Filters'],
  ['展开时间线', 'Focus View'],
  ['退出专注', 'Exit Focus'],
  ['更多显示选项', 'More display options'],
  ['浏览器全屏', 'Fullscreen'],
  ['退出全屏', 'Exit Fullscreen'],
  ['退出浏览器全屏', 'Exit Fullscreen'],
  ['筛选时间线和跟进任务', 'Filter timeline and follow-up tasks'],
  ['快捷筛选', 'Quick filters'],
  ['未完成', 'Open'],
  ['阻塞与逾期', 'Blocked & Overdue'],
  ['搜索任务', 'Search Tasks'],
  ['搜索编号或标题', 'Search ID or title'],
  ['搜索任务编号或标题', 'Search task ID or title'],
  ['搜索编号、标题、负责人或阶段', 'Search ID, title, owner, or milestone'],
  ['搜索项目、编号或标题', 'Search project, ID, or title'],
  ['状态', 'Status'],
  ['全部状态', 'All Statuses'],
  ['负责人', 'Owner'],
  ['清空筛选', 'Clear Filters'],
  ['日常跟进', 'Daily Follow-Up'],
  ['日常跟进 ↓', 'Follow-Up ↓'],
  ['阻塞、逾期和 7 天内到期', 'Blocked, overdue, and due within 7 days'],
  ['图例 / 基线 / 模拟演练', 'Legend / Baseline / What-If Simulation'],
  ['模拟演练', 'What-If Simulation'],
  ['拖动时间线上的蓝色任务条，或选择任务输入延期天数。', 'Drag blue planned bars on the Gantt chart or pick a task and enter delay days.'],
  ['任务', 'Task'],
  ['延期天数', 'Delay (days)'],
  ['推演', 'Simulate'],
  ['清空推演', 'Reset Sim'],
  ['历史回放 · 只读', 'Time Machine · Read-Only'],
  ['▶ 播放', '▶ Play'],
  ['⏸ 暂停', '⏸ Pause'],
  ['历史提交时间轴', 'Git history timeline'],
  ['播放倍速', 'Playback speed'],
  ['退出回放', 'Exit Replay'],
  ['正在以历史只读模式回放 Git 计划切片：', 'Replaying Git plan snapshot in read-only mode:'],
  ['看板视图 · 拖拽卡片跨列更新状态', 'Kanban Board · Drag cards across columns to update status'],
  ['看板视图 · 历史回放（只读）', 'Kanban Board · Time Machine (Read-Only)'],
  ['看板视图 · 无匹配任务', 'Kanban Board · No matching tasks'],
  ['当前范围内暂无任务', 'No tasks in current scope'],
  ['对比基线', 'Compare Baseline'],
  ['清除基线', 'Clear Baseline'],
  ['在甘特图上叠加历史基线幽灵条对比排期演变', 'Overlay baseline ghost bars on Gantt to compare schedule drift'],
  ['基于 Git 历史切片回放计划演进', 'Replay plan evolution from Git commit history'],
  ['时间线缩放', 'Timeline zoom'],

  // Inspector Drawer
  ['完成进度', 'Progress'],
  ['计划周期', 'Planned'],
  ['实际周期', 'Actual'],
  ['前置依赖', 'Prerequisites'],
  ['后置依赖', 'Dependents'],
  ['依赖任务不可用', 'Dependency unavailable'],
  ['该任务在当前历史快照中不存在', 'This task is missing from the historical snapshot'],
  ['← 返回 {id}', '← Back to {id}'],
  ['历史回放快照（不显示实时认领与实时决策）', 'Historical snapshot · live claims and decisions hidden'],
  ['认领状态未知', 'Claim status unknown'],
  ['重试读取', 'Retry loading claims'],
  ['认领状态：任务已完成（无需认领锁）', 'Task completed · no lease required'],
  ['当前无活跃执行锁', 'No active lease'],
  ['🔒 {actor} 执行中', '🔒 {actor} is working'],
  ['⚠️ {actor} 租约已超时 {minutes} 分钟', '⚠️ {actor}’s lease expired {minutes} minutes ago'],
  ['{kind} · 剩余 {minutes} 分钟', '{kind} · {minutes} min remaining'],
  ['原执行者可能仍在本地工作', 'The previous holder may still be working'],
  ['代次', 'Lease ID'],
  ['最新心跳备注', 'Latest heartbeat note'],
  ['最后心跳备注', 'Last heartbeat note'],
  ['确认接管任务', 'Confirm Takeover'],
  ['原持有人续租', 'Renew Existing Lease'],
  ['认领状态未知，请先重试读取。', 'Claim status is unknown. Retry loading claims to edit progress.'],
  ['AI 智能体 {actor} 执行中，已锁定就地编辑。', 'AI agent {actor} is working. Progress editing is locked.'],
  ['强制解锁后编辑', 'Force Unlock to Edit'],
  ['以 {actor} 身份更新', 'Updating as {actor}'],
  ['AI 智能体 {actor} 的租约已超时，保存可能覆盖其未提交的进度。', 'AI agent {actor}’s lease expired. Saving may overwrite its unsubmitted progress.'],
  ['服务端最新 · {value}', 'Latest on server · {value}'],
  ['服务端数据已变化，刷新后可读取最新进度。', 'Server data changed. Refresh to load the latest progress.'],
  ['你的草稿 · {value}', 'Your draft · {value}'],
  ['刷新并放弃草稿', 'Refresh and Discard Draft'],
  ['基于最新快照重试提交', 'Retry with Latest Snapshot'],
  ['认领锁已变化，已保留你的进度草稿。', 'The claim lock changed. Your progress draft is still here.'],
  ['后台数据已更新（最新：{value}）', 'The background sync loaded {value}.'],
  ['同步最新并放弃草稿', 'Sync and Discard Draft'],
  ['就地编辑执行进度', 'Update Task Progress'],
  ['任务状态', 'Task Status'],
  ['正在保存…', 'Saving…'],
  ['保存进度', 'Save Progress'],
  ['还原', 'Reset Draft'],
  ['无法读取最新计划，草稿已保留。', 'Could not load the latest plan. Your draft is still here.'],
  ['计划暂时不可用，草稿已保留。', 'The plan is temporarily unavailable. Your drafts are still here.'],
  ['重试读取计划', 'Retry loading the plan'],
  ['进度保存失败。', 'Could not save progress.'],
  ['关联人工决策', 'Linked Human Decisions'],
  ['决策', 'Decision'],
  ['已裁决', 'Resolved'],
  ['备选方案', 'Options'],
  ['答复', 'Response'],
  ['裁决备注', 'Decision Note'],
  ['你的答复草稿', 'Your draft response'],
  ['发送答复', 'Send Response'],
  ['批准', 'Approve'],
  ['驳回重做', 'Reject and Request Changes'],
  ['暂时无法读取决策，草稿已保留。', 'The decision is temporarily unavailable. Your draft is still here.'],
  ['请选择一个方案。', 'Choose an option.'],
  ['请填写答复。', 'Enter a response.'],
  ['该决策已被他人裁决。', 'Someone else already resolved this decision.'],
  ['已驳回。AI 下次轮询时将停止当前工作并修订（STOP_AND_REVISE）。', 'Rejected. The AI will stop its current work and revise it at the next check (STOP_AND_REVISE).'],
  ['裁决已提交。', 'Decision submitted.'],
  ['裁决提交失败。', 'Could not submit the decision.'],
  ['任务正在执行，请提供当前认领信息或等待释放', 'This task has an active claim. Supply the lease or wait for release.'],
  ['执行人与当前认领不匹配', 'The actor does not match the current claim.'],
  ['租约已失效或被接管，请重新读取任务', 'The lease expired or was taken over. Reload the task.'],
  ['状态或进度无效', 'Invalid status or progress.'],
  ['任务不存在', 'Task not found.'],
  ['计划已变化，请刷新后重试', 'The plan changed. Refresh and retry.'],
  ['任务已被其他操作修改，请刷新后重试', 'Another change touched this task. Refresh and retry.'],
  ['无法安全写回任务进度，计划未修改', 'Could not safely write the progress. The plan is unchanged.'],
  ['无法完成计划操作', 'Could not complete the plan operation.'],
  ['无法读取人类决策队列文件，请检查文件格式和权限', 'Could not read the human decision queue. Check its format and permissions.'],
  ['选择型决策确认裁决时必须选定一个方案 (selectedOption)', 'Choose an option before resolving this decision (selectedOption).'],
  ['进度已保存。', 'Progress saved.'],
  ['同步此任务 Issue', 'Sync Task Issue'],
  ['任务链接', 'Task Link'],
  ['无法访问剪贴板，请手动复制链接。', 'Clipboard access failed. Copy the link manually.'],
  ['预计延期 {days} 天 ({date})', 'Est. {days}d late ({date})'],
  ['应达 {progress}%', 'Expected {progress}%'],
  ['{days} 天', '{days}d'],
  ['完成 {done}/{total} 项', '{done}/{total} completed'],
  ['规划/拆分任务', 'Plan / Split Task'],
  ['关联提交', 'Linked Commits'],
  ['无', 'None'],
  ['计划交付', 'Planned Due'],
  ['预计完工', 'Forecast'],
  ['筛选该阶段任务', 'Filter Stage Tasks'],
  ['编辑任务', 'Edit Task'],
  ['开工说明', 'Handoff'],
  ['复制链接', 'Copy Link'],
  ['认领 / 锁', 'Claim / Lease'],
  ['关闭任务详情', 'Close task inspector'],
  ['关闭里程碑详情', 'Close milestone inspector'],
  ['关闭 (Esc)', 'Close (Esc)'],
  ['关闭', 'Close'],
  ['取消', 'Cancel'],
  ['保存', 'Save'],
  ['保存变更', 'Save Changes'],
  ['确认', 'Confirm'],
  ['删除', 'Delete'],
  ['停用', 'Disable'],
  ['启用', 'Enable'],
  ['清空', 'Clear'],

  // Workload, Capacity, Live Claims
  ['人员负载', 'Team Workload'],
  ['每周并行峰值（按计划负责人）', 'Weekly parallel peak by planned owner'],
  ['切换负载展示', 'Switch load view'],
  ['并行热力', 'Heatmap'],
  ['成员分布图', 'Chart'],
  ['管理团队与智能体', 'Manage Roster'],
  ['工时与预估核算', 'Capacity & Effort'],
  ['配置日历 / 工时', 'Calendar & Effort'],
  ['在岗执行动态与负责人名录', 'Live Agent Claims & Roster'],
  ['刷新动态', 'Refresh'],
  ['近期协同事件与审计流', 'Recent Collaboration & Audit Events'],
  ['切换事件流类型', 'Switch event stream'],
  ['常规协同', 'Activity'],
  ['接管与强制解锁审计', 'Takeover & Force-Unlock Audit'],
  ['活跃认领', 'Active Leases'],
  ['租约超时', 'Stale Lease'],
  ['⚠️ 租约超时', '⚠️ Stale Lease'],
  ['强制接管', 'Force Takeover'],
  ['强制解锁', 'Force Unlock'],
  ['主动释放', 'Released'],
  ['续租', 'Renew'],
  ['释放', 'Release'],
  ['暂无近期协同动态记录。', 'No recent collaboration events.'],
  ['暂无强制接管或强制解锁审计记录。', 'No takeover or force-unlock audit records.'],

  // Reports, Snapshots, Integrations
  ['进度报告', 'Progress Reports'],
  ['导出 Markdown', 'Export Markdown'],
  ['导出 SVG', 'Export SVG'],
  ['导出离线网页', 'Export Offline HTML'],
  ['复制摘要', 'Copy Summary'],
  ['推送周报', 'Push Weekly Report'],
  ['基线与历史快照', 'Baselines & Snapshots'],
  ['保存当前快照', 'Save Snapshot'],
  ['对比', 'Compare'],
  ['选择历史快照', 'Select snapshot'],
  ['快照保存在当前浏览器，可与当前计划对比。', 'Snapshots are stored locally in your browser for plan diffing.'],
  ['GitHub / GitLab Issue 同步', 'GitHub / GitLab Issue Sync'],
  ['Issue 同步', 'Issue Sync'],
  ['平台集成', 'Integrations'],
  ['配置平台', 'Configure'],
  ['预览远端拉取', 'Preview Pull'],
  ['推送到平台', 'Push to Remote'],
  ['校验计划', 'Validate Plan'],
  ['任务列表', 'Task List'],
  ['允许全量推送', 'Allow full push'],
  ['平台配置', 'Platform Settings'],
  ['保存平台配置', 'Save Settings'],
  ['启用此项目的集成', 'Enable integration for this project'],
  ['平台', 'Platform'],
  ['仓库', 'Repository'],
  ['API 地址', 'API Endpoint'],
  ['访问 Token', 'Access Token'],

  // HITL Decision Dialog
  ['关闭决策弹窗', 'Close decision dialog'],
  ['决策列表', 'Decision Queue'],
  ['待裁决', 'Pending'],
  ['待决策', 'Pending'],
  ['待认领', 'Unclaimed'],
  ['更新进度', 'Update Progress'],
  ['续租/备注', 'Renew / Note'],
  ['确认接管', 'Confirm Takeover'],
  ['可提前开始', 'Can Start Early'],
  ['可提前', 'Early Start'],
  ['无 ≥3 并发冲突', 'No ≥3 WIP collisions'],
  ['成员', 'Member'],
  ['未完成分布', 'Open Breakdown'],
  ['当前持锁', 'Active Leases'],
  ['任务明细', 'Tasks'],
  ['已批准', 'Approved'],
  ['已答复', 'Answered'],
  ['已驳回', 'Rejected'],
  ['刚刚', 'just now'],
  ['✓ 确认裁决并唤醒 Agent', '✓ Confirm & Resume Agent'],
  ['✓ 发送答复并唤醒 Agent', '✓ Send Answer & Resume Agent'],
  ['✕ 驳回并要求重做', '✕ Reject & Request Revision'],
  ['驳回 / 暂停', 'Reject / Pause'],
  ['人类补充指令 / 裁决备注', 'Human Instructions / Resolution Note'],
  ['向 Agent 补充架构约束、验收条件或返工说明…', 'Add architectural constraints, acceptance notes, or revision guidance for the agent…'],
  ['MCP 实时回传载荷预览', 'MCP Live Response Payload Preview'],
  ['MCP 实时回传载荷预览 (plan_get_decision)', 'MCP Live Response Payload Preview (plan_get_decision)'],
  ['MCP 实时回传载荷预览（plan_get_decision）', 'MCP Live Response Payload Preview (plan_get_decision)'],
  ['影响文件', 'Files Touched'],
  ['选择方案', 'Select Option'],
  ['人工补充说明', 'Human Note'],
  ['高危变更审批', 'High-Risk Approval'],
  ['高危审批', 'High-Risk Approval'],
  ['阻塞等待中', 'Blocking'],
  ['阻塞中', 'Blocking'],
  ['架构/方案选型', 'Architecture Choice'],
  ['补充信息输入', 'Input Request'],
  ['当前无待处理决策', 'No pending decisions'],
  ['所有 AI 决策均已处理。', 'All AI agent decisions have been resolved.'],

  // Archive Modal
  ['里程碑归档与历史记录', 'Milestone Archiving & History'],
  ['关闭归档弹窗', 'Close archive dialog'],
  ['归档功能标签页', 'Archive tabs'],
  ['归档管理', 'Archive Wizard'],
  ['归档批次列表', 'Archive batches'],
  ['选择要归档的里程碑', 'Select milestones to archive'],
  ['全选可归档', 'Select All Eligible'],
  ['清空选择', 'Clear Selection'],
  ['自动裁剪已完成跨阶段依赖', 'Auto-prune completed cross-stage dependencies'],
  ['迁移匹配正文小节与关联变更记录', 'Migrate matching notes & changelog entries'],
  ['刷新预演', 'Refresh Dry-Run'],
  ['确认归档', 'Confirm Archive'],
  ['可归档（推荐）', 'Eligible (Recommended)'],
  ['可归档（保留最新阶段建议留存）', 'Eligible (Keep latest active stage recommended)'],

  // Sync Git Modal
  ['同步 Git 提交进度', 'Sync Git Commit Progress'],
  ['关闭同步 Git 弹窗', 'Close Sync Git dialog'],
  ['确认同步', 'Confirm Sync'],
  ['确认写入', 'Confirm Write'],
  ['无待同步变更', 'No pending changes'],
  ['扫描中…', 'Scanning…'],
  ['同步中…', 'Syncing…'],
  ['Git 同步完成（无变更）', 'Git sync complete (no changes)'],
  ['Git 无新变更', 'No new Git changes'],

  // Calendar & Capacity Modal
  ['工作日历与工时', 'Working Calendar & Effort'],
  ['节假日与调休补班日可视化配置', 'Visual Holidays & Makeup Workdays Editor'],
  ['节假日预设', 'Holiday Presets'],
  ['节假日预设地区', 'Preset region'],
  ['节假日预设年份', 'Preset year'],
  ['一键导入预设', 'Import Preset'],
  ['工作日历月视图', 'Working calendar month view'],
  ['上个月', 'Previous month'],
  ['下个月', 'Next month'],
  ['本月', 'This month'],
  ['点击月历时的标记模式', 'Click mode on calendar'],
  ['标为节假日 (休)', 'Mark Holiday'],
  ['标为调休补班 (班)', 'Mark Workday'],
  ['点击日期即可切换「休 / 班」（自动去重互斥，节假日优先于补班日）', 'Click any date to toggle Holiday / Makeup Workday (auto-deduped; holidays take priority)'],
  ['按日期或区间快速添加', 'Quick Add Date / Range'],
  ['起始日期', 'Start date'],
  ['结束日期（单日可留空）', 'End date (optional)'],
  ['至', 'to'],
  ['+ 设为节假日', '+ Add Holiday'],
  ['+ 设为补班日', '+ Add Workday'],
  ['清空日历', 'Clear Calendar'],
  ['自动排除周末', 'Exclude weekends'],
  ['每日标准工时', 'Hours / day'],
  ['已选日期展示方式', 'Date display mode'],
  ['合并区间', 'Group Ranges'],
  ['逐日明细', 'Individual Days'],
  ['仅看当前月', 'Current Month Only'],
  ['故事点', 'Story Points'],
  ['故事点（Story Points）', 'Story Points'],
  ['什么是故事点？查看打分参考', 'What are Story Points? Scoring guide'],
  ['预估工时', 'Est. Hours'],
  ['实际工时', 'Actual Hours'],
  ['预估准确率', 'Est. Accuracy'],
  ['总预估', 'Total Est.'],
  ['实际填报', 'Logged'],
  ['实际推算', 'Inferred'],
  ['实测准确率', 'Accuracy'],
  ['实测膨胀系数', 'Effort Ratio'],
  ['暂无可计算的实测样本', 'No comparable completed samples yet'],
  ['超出预估 15%+', 'Over estimate 15%+'],
  ['暂无资源冲突建议', 'No overload shifts needed'],
  ['每周展示每日并行任务峰值；≥3 标红。', 'Weekly daily parallel peak per owner; ≥3 highlighted red.'],
  ['在岗认领与超时预警', 'Active Leases & Stale Alerts'],
  ['筛选工时与故事点任务', 'Filter effort & story point tasks'],
  ['按里程碑筛选任务', 'Filter by milestone'],
  ['仅显示未完成', 'Open only'],
  ['保存配置', 'Save Settings'],
  ['中国大陆 (CN · 含调休)', 'China Mainland (CN · w/ makeup days)'],
  ['中国香港 (HK)', 'Hong Kong (HK)'],
  ['美国联邦 (US)', 'United States Federal (US)'],
  ['英国 · 英格兰与威尔士 (UK)', 'United Kingdom (UK)'],
  ['日本 (JP)', 'Japan (JP)'],
  ['新加坡 (SG)', 'Singapore (SG)'],
  ['德国 · 全国统一 (DE)', 'Germany National (DE)'],
  ['2026 年', '2026'],
  ['2027 年', '2027'],
  ['一', 'Mon'],
  ['二', 'Tue'],
  ['三', 'Wed'],
  ['四', 'Thu'],
  ['五', 'Fri'],
  ['六', 'Sat'],
  ['周一', 'Mon'],
  ['周二', 'Tue'],
  ['周三', 'Wed'],
  ['周四', 'Thu'],
  ['周五', 'Fri'],
  ['周六', 'Sat'],
  ['周日', 'Sun'],
  ['工作日', 'Workday'],
  ['周末', 'Weekend'],
  ['节假日', 'Holiday'],
  ['调休补班', 'Makeup'],
  ['调休补班日', 'Makeup Workday'],

  // Other Modals (Project Wizard, Task Edit, Handoff, Claim, Webhook, Team, Offline Export)
  ['注册本地项目工作区', 'Register Local Project Workspace'],
  ['仓库绝对路径', 'Repository Absolute Path'],
  ['如 D:/dev/payment-service', 'e.g. /path/to/payment-service'],
  ['选择文件夹', 'Browse'],
  ['项目代号', 'Project Name'],
  ['默认取文件夹名，可自定义', 'Defaults to folder name'],
  ['检查并注册', 'Check & Register'],
  ['默认计划预览', 'Default Plan Preview'],
  ['任务编号', 'Task ID'],
  ['任务标题', 'Task Title'],
  ['所属里程碑', 'Milestone'],
  ['计划开始', 'Planned Start'],
  ['计划结束', 'Planned End'],
  ['进度 (%)', 'Progress (%)'],
  ['快捷进度', 'Quick Progress'],
  ['变更原因', 'Change Reason'],
  ['变更原因（选填）', 'Reason (optional)'],
  ['必填：说明新增、拆分或改期原因', 'Required: explain why adding, splitting, or rescheduling'],
  ['必填：新增里程碑原因', 'Required: reason for adding milestone'],
  ['同时顺延受影响的任务', 'Cascade shift downstream tasks'],
  ['拆分为两个子任务', 'Split into two subtasks'],
  ['里程碑 ID', 'Milestone ID'],
  ['里程碑名称', 'Milestone Name'],
  ['目标日期', 'Due Date'],
  ['保存里程碑', 'Save Milestone'],
  ['确认排期变更', 'Confirm Schedule Change'],
  ['排期冲突', 'Schedule Conflict'],
  ['日期变更', 'Date Changes'],
  ['任务开工说明', 'Task Handoff Brief'],
  ['任务开工说明预览', 'Task Handoff Preview'],
  ['仅复制说明（不改状态）', 'Copy Brief Only'],
  ['认领并复制说明', 'Claim & Copy Brief'],
  ['认领执行人 (actor)', 'Claim Actor'],
  ['执行人标识 (actor)', 'Actor ID'],
  ['租约时长 (分钟)', 'Lease TTL (min)'],
  ['租约时长（分钟）', 'Lease TTL (min)'],
  ['认领备注（可选）', 'Claim Note (optional)'],
  ['心跳 / 进展备注', 'Heartbeat / Progress Note'],
  ['一句话说明当前进展', 'Brief progress update'],
  ['任务认领与锁操作', 'Task Claim & Lease'],
  ['导出标题', 'Export Title'],
  ['默认取计划项目名，可自定义', 'Defaults to project name'],
  ['匿名化负责人', 'Anonymize owners'],
  ['排除 Git 提交和标记的内部备注', 'Strip Git commits & internal notes'],
  ['生成并下载 HTML', 'Generate & Download HTML'],
  ['Webhook 预警渠道配置', 'Webhook Alert Channels'],
  ['+ 添加渠道', '+ Add Channel'],
  ['当前项目团队与智能体', 'Project Team & Agents'],
  ['+ 新增成员', '+ Add Member'],
  ['+ 新增成员 / 智能体', '+ Add Member / Agent'],
  ['从全局团队导入', 'Import from Global Team'],
  ['全局团队与并行上限配置', 'Global Team & WIP Limits'],
  ['+ 从现有项目导入未配置成员', '+ Import Unconfigured Members'],
  ['显示名称', 'Display Name'],
  ['成员类型', 'Member Kind'],
  ['类型', 'Type'],
  ['人类', 'Human'],
  ['默认租约 (分钟)', 'Default TTL (min)'],
  ['角色备注（选填）', 'Role Note (optional)'],
  ['保存失败', 'Save failed'],
  ['操作失败', 'Action failed'],
  ['无法连接服务', 'Cannot connect to server'],
  ['摘要已复制', 'Summary copied'],
  ['任务链接已复制。', 'Task link copied.'],
  ['Markdown 摘要已复制。', 'Markdown summary copied.'],
  ['快照已保存', 'Snapshot saved'],
  ['已下载', 'Downloaded'],
  ['关闭通知', 'Dismiss'],
  ['（未指定）', '(Unassigned)'],
  // T-150: EN-mode gaps found by independent regression (Today / Follow-Up / Risks / pagination / archive / handoff / HITL)
  ['当前没有正在开发的任务。', 'No tasks in progress.'],
  ['当前没有阻塞、逾期或 7 天内到期的任务。', 'No blocked, overdue, or due-within-7-days tasks.'],
  ['当前没有前置已完成的待开始任务。', 'No ready-to-start tasks with completed prerequisites.'],
  ['当前条件下没有需要跟进的任务。', 'No tasks need follow-up under the current filters.'],
  ['暂无需要关注的风险', 'No risks need attention'],
  ['上一页', 'Prev'],
  ['下一页', 'Next'],
  ['编号', 'ID'],
  ['完成日', 'Completed'],
  ['现在可开工', 'Ready Now'],
  ['已认领·待更新进度', 'Claimed · pending update'],
  ['最大任务号', 'Max Task ID'],
  ['预估/实际工时', 'Est. / Actual Hours'],
  ['归档里程碑', 'Archived Milestones'],
  ['该任务已完成，无需认领，可直接复制说明。', 'This task is done; no claim needed. Copy the brief directly.'],
  ['暂时无法读取实时认领状态，仍可复制说明或尝试认领。', 'Cannot read live claim status right now; you can still copy the brief or try to claim.'],
  ['已复制开工说明到剪贴板，任务状态与认领锁均未改动。', 'Handoff brief copied to clipboard; task status and claim lock unchanged.'],
  ['当前项目暂无 AI 决策请求。', 'No AI decision requests in this project.'],
  ['选择左侧决策项以查看上下文，或等待 Agent 通过 MCP `plan_request_decision` 发起提问。', 'Select a decision on the left to view context, or wait for an agent to ask via MCP `plan_request_decision`.'],
  ['支持「仅复制说明（不改状态）」或「认领并复制说明（防多人/多智能体抢单）」。', 'Choose "Copy brief only (no state change)" or "Claim & copy brief (prevents multi-agent contention)".'],
  // T-151: Managed workspace creation, empty-state onboarding, orphan recovery, and business/dev workspace mode
  ['切换工作模式', 'Switch workspace mode'],
  ['业务规划', 'Business'],
  ['研发协同', 'Dev'],
  ['精简研发技术控件，专注业务排期与里程碑管理', 'Streamlined view for business planning and milestones'],
  ['展示 Git 同步、认领锁、故事点与智能体协同功能', 'Full engineering view with Git sync, leases, story points, and AI agents'],
  ['管理成员', 'Manage Members'],
  ['计划文件校验问题:', 'Plan Validation Issues:'],
  ['尚未创建计划', 'No plan yet'],
  ['新建或添加项目', 'New or Add Project'],
  ['新建本机托管计划：只需填写项目名称，计划保存在本机托管目录，无需选择代码文件夹。', 'Create a local managed plan: enter only a project name — stored safely in the local managed folder without choosing a repository.'],
  ['项目名称', 'Project Name'],
  ['如 2027 年度产品发布计划', 'e.g. 2027 Product Launch Plan'],
  ['计划开始日期（可选）', 'Start Date (optional)'],
  ['立即创建托管计划', 'Create Managed Plan'],
  ['高级：关联本地已有文件夹', 'Advanced: Link Existing Local Folder'],
  ['请填写项目名称', 'Please enter a project name'],
  ['正在创建本机托管计划…', 'Creating local managed plan…'],
  ['创建失败，请重试', 'Could not create project. Please retry.'],
  ['开始你的项目计划', 'Start Your Project Plan'],
  ['当前工作区尚未创建计划文件，选择以下任一方式快速起盘：', 'No plan file exists in this workspace yet. Choose how to get started:'],
  ['从空白规划表开始', 'Start from Blank Plan'],
  ['只需输入项目名称，立即创建带示例阶段与任务的本机托管计划。', 'Enter a project name to create a local managed plan with a starter milestone and task.'],
  ['导入 Excel / CSV 排期', 'Import Excel / CSV Schedule'],
  ['支持 .xlsx、.csv 与表格粘贴，自动映射列并生成项目时间线。', 'Import .xlsx, .csv, or pasted tables with automatic column mapping into a timeline.'],
  ['粘贴会议纪要 / 大纲', 'Paste Meeting Notes / Outline'],
  ['直接粘贴项目讨论大纲或清单，自动识别阶段、负责人与工期。', 'Paste an outline or checklist to detect milestones, owners, and durations.'],
  ['关联已有本地目录', 'Link Existing Folder'],
  ['选择已有代码仓库或含 plan/plan.md 的项目文件夹加入工作区。', 'Register an existing repository or folder containing plan/plan.md.'],
  ['Excel / CSV 导入入口已就绪，可先点击「从空白规划表开始」或「关联已有本地目录」起盘。', 'Excel / CSV import entry is ready. You can start from a blank plan or link an existing folder first.'],
  ['会议纪要大纲导入入口已就绪，可先点击「从空白规划表开始」或「关联已有本地目录」起盘。', 'Outline import entry is ready. You can start from a blank plan or link an existing folder first.'],
  ['一键恢复', 'Restore'],
  ['恢复托管项目失败', 'Could not restore managed project'],
  ['演示沙盒模式不支持创建托管项目', 'Demo sandbox mode is read-only and cannot create managed projects.'],
  ['演示沙盒模式不支持恢复托管项目', 'Demo sandbox mode is read-only and cannot restore managed projects.'],
  ['同名托管项目已存在，请更换项目名称', 'A managed project with this name already exists. Choose a different name.'],
  ['同名托管项目目录已存在，请更换项目名称', 'A managed project folder with this name already exists. Choose a different name.'],
  // T-155: desktop update checker badge & dialog
  ['版本更新', 'Software Update'],
  ['查看新版本详情与升级方式', 'View new version details and upgrade instructions'],
  ['关闭版本更新弹窗', 'Close update dialog'],
  ['当前版本', 'Current Version'],
  ['最新版本', 'Latest Version'],
  ['查看发布说明 ↗', 'View Release Notes ↗'],
  ['当前为命令行启动模式，请在终端运行以下命令完成升级：', 'Started from CLI. Run the following command in your terminal to upgrade:'],
  ['升级命令', 'Upgrade command'],
  ['复制升级命令', 'Copy Upgrade Command'],
  ['立即检查更新', 'Check for Updates'],
  ['暂不提醒此版本', 'Dismiss This Version'],
  ['正在检查更新…', 'Checking for updates…'],
  ['操作过于频繁，请 10 秒后再试', 'Please wait 10 seconds before checking again.'],
  ['当前已是最新版本', 'You are already on the latest version.'],
  ['已复制升级命令到剪贴板', 'Upgrade command copied to clipboard.'],
  ['无法自动访问剪贴板，已选中升级命令，请按 Ctrl+C 手动复制', 'Clipboard unavailable; command selected — press Ctrl+C to copy.'],
  ['正在保存设置…', 'Saving preference…'],
  ['检查更新失败', 'Update check failed'],
  ['忽略此版本失败', 'Could not dismiss this version'],
  ['未检测', 'Not checked'],
  ['演示沙盒模式不支持检查或执行更新', 'Demo sandbox mode does not support update checks or upgrades.'],
  ['演示沙盒模式不支持忽略版本提醒', 'Demo sandbox mode does not support dismissing update notices.'],
  ['版本号格式无效，须符合 Semver 规范', 'Invalid version format; expected a valid Semver string.'],
  ['更新源地址为空', 'Registry URL is empty'],
  ['更新源返回的 JSON 无法解析', 'Registry returned invalid JSON'],
  ['网络请求失败', 'Network request failed'],
  ['网络异常', 'Network error'],
  // T-157: one-click atomic upgrade, dirty-draft guard, and automatic rollback notices
  ['一键升级并重启', 'Upgrade & Restart'],
  ['检测到未保存排期草稿，请先保存或还原后再升级', 'Unsaved schedule draft detected. Save or discard it before upgrading.'],
  ['正在下载并校验新版本，请稍候…', 'Downloading and verifying the new version…'],
  ['新版本已就绪，正在重启服务并验证…', 'New version ready. Restarting and verifying service…'],
  ['新版本启动异常，已自动回退到原版本，所有计划与草稿不受影响', 'The new version failed to start and was automatically rolled back. All plans and drafts are intact.'],
  ['等待新版本重启超时，请刷新页面或运行 npx task-cockpit desktop --repair 排查', 'Timed out waiting for restart. Refresh the page or run npx task-cockpit desktop --repair.'],
  ['当前为桌面托管模式，支持一键原子升级并在启动异常时自动回退。', 'Running in managed desktop mode with one-click atomic upgrade and automatic rollback.'],
  ['当前为非桌面托管启动，请在终端手动执行升级命令', 'Not running in managed desktop mode. Please run the upgrade command in your terminal.'],
  ['已有升级任务正在进行中，请稍候', 'An upgrade is already in progress. Please wait.'],
  ['当前没有可用的新版本', 'No newer version is available.'],
  ['升级失败，当前版本不受影响', 'Upgrade failed. Your current version is unaffected.'],
  ['新版本安装超时，已保留当前版本继续运行', 'Upgrade installation timed out. Continuing on the current version.'],
  ['新版本安装包缺少启动入口，已中止升级', 'Installed package is missing its entry script. Upgrade aborted.'],
  ['新版本自检未通过，已保留当前版本继续运行', 'New version self-check failed. Continuing on the current version.'],
  ['上次升级异常已自动回退', 'Previous upgrade failed and rolled back automatically'],
  ['未找到本机 npm-cli.js，无法执行自动升级', 'Local npm-cli.js was not found. Automatic upgrade cannot run.'],
  // T-156: Three-in-one quick import wizard, dependency remapping, and Excel CSV export
  ['快速导入', 'Quick Import'],
  ['导出 Excel (.csv)', 'Export Excel (.csv)'],
  ['Excel (.csv) 已导出', 'Excel (.csv) exported'],
  ['三合一快速导入计划', 'Quick Plan Import Wizard'],
  ['支持上传 .xlsx / .csv、粘贴 Excel / WPS / 飞书表格，或粘贴会议纪要大纲生成项目计划。', 'Upload .xlsx / .csv, paste Excel / WPS / Feishu tables, or paste a meeting outline to generate a project plan.'],
  ['关闭导入弹窗', 'Close import dialog'],
  ['选择导入方式', 'Select import source'],
  ['Excel / CSV 文件', 'Excel / CSV File'],
  ['粘贴表格 (TSV)', 'Paste Table (TSV)'],
  ['会议纪要 / 大纲', 'Meeting Notes / Outline'],
  ['拖拽 .xlsx 或 .csv 文件到此处', 'Drag & drop a .xlsx or .csv file here'],
  ['仅本机解析，不上传任何第三方云服务（最大 5 MB）。', 'Parsed locally with zero cloud uploads (max 5 MB).'],
  ['选择文件', 'Choose File'],
  ['下载标准 CSV 模板', 'Download CSV Template'],
  ['已下载标准 CSV 模板', 'Standard CSV template downloaded'],
  ['选择工作表 (Sheet)', 'Select Sheet'],
  ['选择工作表', 'Select sheet'],
  ['纵向合并单元格自动向下继承', 'Propagate vertical merged cells downward'],
  ['粘贴 Excel / WPS / 飞书表格内容（支持制表符与逗号分隔）', 'Paste Excel / WPS / Feishu table (TSV or CSV)'],
  ['粘贴会议纪要或项目大纲（支持 # 阶段、@负责人、3天/3d、| 分隔、接上一项）', 'Paste meeting notes or outline (# Stage, @owner, 3d, | columns, prev dep)'],
  ['阶段\t任务名称\t负责人\t开始日期\t结束日期\t前置依赖\n需求设计\t需求调研\talice\t2026-12-21\t2026-12-22\t\n\t方案评审\tbob\t2026-12-23\t2026-12-24\t2', 'Stage\tTask Name\tOwner\tStart\tEnd\tDeps\nDesign\tUser Research\talice\t2026-12-21\t2026-12-22\t\n\tDesign Review\tbob\t2026-12-23\t2026-12-24\t2'],
  ['# 阶段一：需求调研 (2026-12-25)\n- 竞品分析 @alice 2天\n- 方案评审 | bob | 3d | 接上一项', '# Phase 1: Discovery (2026-12-25)\n- Market analysis @alice 2d\n- Proposal review | bob | 3d | prev'],
  ['导入目标', 'Import Target'],
  ['新建为本机托管项目', 'Create New Local Managed Project'],
  ['追加到当前计划草稿', 'Append to Current Plan Draft'],
  ['默认起始日期', 'Default Start Date'],
  ['新项目名称', 'New Project Name'],
  ['如 2027 渠道增长计划', 'e.g. 2027 Channel Growth Plan'],
  ['新项目工作日历', 'New Project Calendar'],
  ['使用干净默认日历（排除周末）', 'Clean Default Calendar (Weekends Excluded)'],
  ['复制当前项目工作日历', 'Copy Current Project Calendar'],
  ['列头映射（可手动调整）', 'Column Mapping (Editable)'],
  ['（自动/忽略）', '(Auto / Ignore)'],
  ['里程碑ID', 'Milestone ID'],
  ['阶段 / 里程碑', 'Stage / Milestone'],
  ['里程碑目标日', 'Milestone Due'],
  ['任务ID', 'Task ID'],
  ['工期 / 有效工作日', 'Duration / Workdays'],
  ['有效工作日', 'Workdays'],
  ['进度(%)', 'Progress (%)'],
  ['请上传文件、粘贴表格或输入会议纪要大纲以实时预览', 'Upload a file, paste a table, or enter an outline to preview'],
  ['正在执行服务端往返校验…', 'Running server round-trip validation…'],
  ['服务端往返校验通过', 'Server round-trip validation passed'],
  ['服务端校验未通过，请修正下方问题', 'Server validation failed; fix the issues below'],
  ['服务端预检暂不可用，已展示本地解析结果', 'Server preflight unavailable; showing local preview'],
  ['校验错误', 'Validation Errors'],
  ['解析提示与告警', 'Import Warnings & Notes'],
  ['暂无可预览的任务数据', 'No tasks parsed for preview yet'],
  ['刷新校验', 'Re-validate'],
  ['创建托管项目', 'Create Managed Project'],
  ['合入当前草稿', 'Append to Draft'],
  ['正在解析工作簿…', 'Parsing workbook…'],
  ['正在创建本机托管项目…', 'Creating local managed project…'],
  ['创建托管项目失败', 'Could not create managed project'],
  ['无法连接服务，请重试', 'Cannot connect to server. Please retry.'],
  ['上传或解析工作簿失败', 'Failed to upload or parse workbook'],
  ['读取 CSV 文件失败', 'Failed to read CSV file'],
  ['服务端计划校验失败', 'Server plan validation failed'],
  ['导入请求失败，请检查输入后重试。', 'Import request failed. Check your input and retry.'],
  ['未识别到任何可导入的任务行', 'No importable task rows detected'],
  ['未能识别「任务名称」列，请在列映射中手动指定', 'Could not detect the Task Name column. Select it manually in Column Mapping.'],
  ['导入计划格式无效', 'Invalid imported plan format'],
  ['已合入规划表草稿，确认后点击保存计划', 'Appended to planning table draft. Review and click Save plan.'],
  ['暂不支持老版 .xls 二进制格式，请先在 Excel/WPS 中另存为 .xlsx 或 .csv 后重新导入。', 'Legacy .xls binary format is not supported. Save the file as .xlsx or .csv in Excel/WPS and retry.'],
  ['检测到受密码保护的加密工作簿，请先取消密码保护后再导入。', 'Password-protected encrypted workbooks are not supported. Remove the password and retry.'],
  ['工作簿体积或行列数超出安全上限（最大 5 MB / 每表 2000 行），请拆分后导入。', 'Workbook size or row/column count exceeds the safety limit (max 5 MB / 2000 rows per sheet). Split the file and retry.'],
  ['检测到不安全的 XML 实体声明，已拒绝解析该工作簿。', 'Unsafe XML entity declaration detected. Parsing was rejected.'],
  ['当前已有工作簿正在解析中，请稍候片刻再重试。', 'Another workbook is currently being parsed. Please wait a moment and retry.'],
  ['无法解析该工作簿，请确认文件为未损坏的标准 .xlsx 格式。', 'Could not parse this workbook. Ensure it is a valid, uncorrupted .xlsx file.'],
  ['上传格式不被服务端接受，请重新选择 .xlsx 文件。', 'Upload media type was rejected by the server. Please select a .xlsx file again.'],
  ['演示沙盒模式为只读，不支持新建本机托管项目；你仍可预览解析结果或追加到当前计划草稿演练。', 'Demo sandbox mode is read-only and cannot create managed projects. You can still preview results or append to the current draft.'],
  ['工作簿解析失败，请检查文件后重试。', 'Workbook parsing failed. Check the file and retry.'],
  ['检测到导入任务间存在循环依赖，请在预览或规划表中修正依赖关系', 'Dependency cycle detected among imported tasks. Fix dependencies in preview or planning table.'],
  // T-158: complete M32 EN-mode audit coverage (project wizard, updater fallback, generic project label)
  ['项目', 'Project'],
  ['请求失败', 'Request failed'],
  ['当前服务不支持此操作，请重启驾驶舱服务', 'The current server does not support this action. Restart Task Cockpit and retry.'],
  ['请求失败，请重试', 'Request failed. Please retry.'],
  ['正在检查 plan/plan.md…', 'Checking plan/plan.md…'],
  ['确认创建并注册', 'Confirm Create & Register'],
  ['未找到计划。确认后将把以下模板写入所选目录的 plan/plan.md。', 'No plan found. Confirm to write the template below to plan/plan.md in the selected folder.'],
  ['未能确认计划状态，请重新检查', 'Could not verify plan status. Please check again.'],
  ['正在注册项目…', 'Registering project…'],
  ['未找到本机 npm-cli.js，无法执行代理兜底检查', 'Local npm-cli.js was not found; proxy fallback check unavailable.'],
  ['npm 代理兜底失败', 'npm proxy fallback failed'],
  ['当前运行时缺少 fetch 支持', 'Current runtime does not support fetch'],
  ['更新源地址无效', 'Invalid registry URL'],
]);

// Ordered regex replacements for dynamic interpolated Chinese strings.
const ZH_PATTERNS = [
  [/^⚠\s*(\d+)\s*待决策$/, '⚠ $1 Pending'],
  [/^决策\s+(\d+)$/, 'Decisions $1'],
  [/^(\d+)\s*项$/, '$1 items'],
  [/^共\s*(\d+)\s*项$/, '$1 items'],
  [/^(\d+)\s*项任务$/, '$1 tasks'],
  [/^(\d+)\s*\/\s*(\d+)\s*项任务$/, '$1 / $2 tasks'],
  [/^显示\s*(\d+)\s*\/\s*(\d+)\s*项$/, 'Showing $1 / $2'],
  [/^完成\s*(\d+)\/(\d+)\s*项$/, '$1/$2 done'],
  [/^应达\s*(\d+)%$/, 'Target $1%'],
  [/^计划应达\s*(\d+)%$/, 'Expected $1%'],
  [/^总体进度\s*(\d+)%，计划应达\s*(\d+)%$/, 'Overall $1%, expected $2%'],
  [/^预计延期\s*(\d+)\s*天\s*\(([^)]+)\)$/, 'Est. +$1d slip ($2)'],
  [/^预计延期\s*(\d+)\s*天$/, 'Est. +$1d slip'],
  [/^预计延期\s*(\d+)\s*天\(预计\s*([^)]+)\)$/, 'Est. +$1d late ($2)'],
  [/^延期完成\s*(\d+)\s*天$/, 'Completed $1d late'],
  [/^已延期\s*(\d+)\s*天$/, '$1d overdue'],
  [/^找不到决策项\s*(DEC-\d+)$/, 'Decision $1 not found'],
  [/^决策项\s*(DEC-\d+)\s*已完成裁决\s*\((\w+)\)$/, 'Decision $1 is already resolved ($2)'],
  [/^预计晚\s*(\d+)\s*天$/, 'Est. +$1d late'],
  [/^逾期\s*(\d+)\s*天$/, '$1d overdue'],
  [/^已逾期\s*(\d+)\s*天$/, '$1d overdue'],
  [/^距截止\s*(\d+)\s*天$/, 'Due in $1d'],
  [/^(\d+)\s*天后到期$/, 'Due in $1d'],
  [/^提前\s*(\d+)\s*天$/, '$1d early'],
  [/^延期\s*(\d+)\s*天$/, '+$1d slip'],
  [/^(\d+)\s*分钟$/, '$1m'],
  [/^(\d+)\s*小时$/, '$1h'],
  [/^(\d+)\s*天$/, '$1d'],
  [/^等待\s*(\d+)\s*分钟$/, 'Waiting $1m'],
  [/^等待\s*(\d+)\s*小时$/, 'Waiting $1h'],
  [/^等待\s*(\d+)\s*天$/, 'Waiting $1d'],
  [/^等待\s*刚刚$/, 'Just now'],
  [/^待裁决\s*(\d+)\s*项\s*·\s*已处理\s*(\d+)\s*项$/, '$1 pending · $2 resolved'],
  [/^已由\s*(.+?)\s*认领，剩余\s*(\d+)\s*分钟$/, 'Claimed by $1 · $2m left'],
  [/^由\s*(.+?)\s*认领$/, 'Claimed by $1'],
  [/^负责人：(.+) · ⚠️ 租约已超时 (\d+)m · 可接管$/, 'Owner: $1 · ⚠️ Lease expired $2m ago · Takeover available'],
  [/^负责人：(.+) · ⚠️ 租约超时：(.+)（已超时 (\d+)m · 可接管）$/, 'Owner: $1 · ⚠️ $2’s lease expired $3m ago · Takeover available'],
  [/^(.+?)\s*租约已超时\s*(\d+)\s*分钟，可接管$/, '$1 lease expired ${2}m ago · takeover available'.replace('${2}', '$2')],
  [/^(.+?)\s*租约已超时\s*(\d+)m\s*·\s*可接管$/, '$1 lease expired $2m · takeover'],
  [/^剩余\s*(\d+)m$/, '$1m left'],
  [/^已超时\s*(\d+)m\s*·\s*可接管$/, 'Expired $1m · Takeover'],
  [/^已超时\s*(\d+)m$/, 'Expired $1m'],
  [/^截止\s*(\d{4}-\d{2}-\d{2})$/, 'Due $1'],
  [/^完成于\s*(\d{4}-\d{2}-\d{2})$/, 'Done $1'],
  [/^计划截止\s*(\d{4}-\d{2}-\d{2})$/, 'Due $1'],
  [/^阻塞中\s*·\s*计划截止\s*(\d{4}-\d{2}-\d{2})$/, 'Blocked · Due $1'],
  [/^(.+) 执行中（剩余 (\d+)m）$/, '$1 is working ($2m left)'],
  [/^负责人：(.+) · 执行中：(.+)（剩余 (\d+)m）$/, 'Owner: $1 · $2 is working ($3m left)'],
  [/^负责人：(.+)$/, 'Owner: $1'],
  [/^计划负责人\s+(.+)$/, 'Planned owner $1'],
  [/^统计日：(.+)$/, 'As of $1'],
  [/^当前项目：(.+)$/, 'Project: $1'],
  [/^更新于\s*(.+)$/, 'Updated $1'],
  [/^明细\s*\((\d+)\)$/, 'Details ($1)'],
  [/^常规协同\s*\((\d+)\)$/, 'Activity ($1)'],
  [/^接管与强制解锁审计\s*\((\d+)\)$/, 'Audit ($1)'],
  [/^在岗活跃认领\s*(\d+)\s*项$/, '$1 active leases'],
  [/^超时可接管\s*(\d+)\s*项$/, '$1 stale leases'],
  [/^孤儿租约\s*(\d+)\s*项$/, '$1 orphaned leases'],
  [/^最大日并行\s*(\d+)\s*项$/, 'Peak $1/day'],
  [/^确认同步（更新\s*(\d+)\s*项）$/, 'Confirm Sync ($1 updates)'],
  [/^Git 同步完成（更新\s*(\d+)\s*项）$/, 'Git sync done ($1 updated)'],
  [/^可用项目合计：阻塞\s*(\d+)\s*项，逾期\s*(\d+)\s*项$/, 'Active totals: $1 blocked, $2 overdue'],
  [/^项目：(\d+)\s*个（(\d+)\s*个可用，(\d+)\s*个不可用）$/, 'Projects: $1 total ($2 active, $3 unavailable)'],
  [/^剩余\s*([\d.]+)\s*天当量\s*·\s*7\s*日速率\s*([^\s·]+)\s*·\s*预计\s*(.+)$/, '$1d remaining · 7d velocity $2 · Est. $3'],
  [/^(\d{4}-\d{2}-\d{2})\s*至\s*(\d{4}-\d{2}-\d{2})$/, '$1 to $2'],
  [/^已选节假日\s*\($/, 'Selected Holidays ('],
  [/^已选调休补班日\s*\($/, 'Selected Makeup Days ('],
  [/^天\)$/, 'd)'],
  [/^(.+?)（共\s*(\d+)\s*项）$/, (_, prefix, count) => `${translatePhrase(prefix)} (${count})`],
  [/^(.+?)\s+被阻塞$/, '$1 is blocked'],
  [/^(.+?)\s+已逾期\s*(\d+)\s*天\(进度\s*(\d+)%\)$/, '$1 is $2d overdue ($3%)'],
  [/^(.+?)\s+落后计划\s*(\d+)\s*个百分点$/, '$1 is $2% behind schedule'],
  [/^(.+?)\s+受上游延期影响,预计晚\s*(\d+)\s*天$/, '$1 impacted by upstream delay (+$2d)'],
  [/^里程碑\s+(.+?)\s+预计延期\s*(\d+)\s*天\(预计\s*([^)]+)\)$/, 'Milestone $1 est. +$2d late ($3)'],
  [/^🤖\s*(.+?)\s*请求人类决策\s*\(([^)]+)\)$/, '🤖 $1 requested human decision ($2)'],
  [/^(.+?)\s*执行中（(.+)）$/, (_, actor, inner) => `${actor} active (${translatePhrase(inner)})`],
  [/^🔒\s*由\s*(.+?)\s*认领\s*·\s*(.+)$/, (_, actor, inner) => `🔒 Claimed by ${actor} · ${translatePhrase(inner)}`],
  [/^⚠️\s*(.+?)\s*已超时\s*(\d+)m\s*·\s*可接管$/, '⚠️ $1 expired $2m · Takeover'],
  [/^成员\s*(\d+)$/, 'Members $1'],
  [/^在岗\s*AI\s*(\d+)$/, 'Active AI $1'],
  [/^(\d+)\s*项持锁$/, '$1 active lease(s)'],
  [/^(\d+)\s*进行\s*·\s*(\d+)\s*阻塞\s*·\s*(\d+)\s*待办$/, '$1 doing · $2 blocked · $3 todo'],
  [/^(\d+)\s*个里程碑\s*·\s*(\d+)\s*项任务$/, '$1 milestones · $2 tasks'],
  [/^(\d+)\s*个任务\s*·\s*(\d+)%$/, '$1 tasks · $2%'],
  [/^较计划\s*([+-]?\d+)\s*个百分点$/, '$1% vs plan'],
  [/^定位\s+(T-\d+)$/, 'Locate $1'],
  [/^共\s*([\d.]+)\s*人日\s*·\s*7\s*日速率\s*([^\s·]+)\s*人日\/天\s*·\s*预计早\s*(\d+)\s*天\s*\(([^)]+)\)$/, '$1d total · 7d velocity $2d/day · Est. $3d early ($4)'],
  [/^共\s*([\d.]+)\s*人日\s*·\s*7\s*日速率\s*([^\s·]+)\s*人日\/天\s*·\s*预计晚\s*(\d+)\s*天\s*\(([^)]+)\)$/, '$1d total · 7d velocity $2d/day · Est. $3d late ($4)'],
  [/^共\s*([\d.]+)\s*人日\s*·\s*7\s*日速率\s*([^\s·]+)\s*人日\/天\s*·\s*预计按期\s*\(([^)]+)\)$/, '$1d total · 7d velocity $2d/day · On track ($3)'],
  [/^共\s*([\d.]+)\s*人日\s*·\s*7\s*日速率\s*([^\s·]+)\s*人日\/天$/, '$1d total · 7d velocity $2d/day'],
  [/^预计早\s*(\d+)\s*天\s*\(([^)]+)\)$/, 'Est. $1d early ($2)'],
  [/^预计晚\s*(\d+)\s*天\s*\(([^)]+)\)$/, 'Est. $1d late ($2)'],
  [/^预计按期\s*\(([^)]+)\)$/, 'On track ($1)'],
  [/^🔒\s*(.+?)\s*执行中$/, '🔒 $1 active'],
  [/^类型：(.+?)\s*·\s*剩余\s*(\d+)\s*分钟\s*·\s*代次$/, (_, kind, m) => `Kind: ${translatePhrase(kind)} · ${m}m left · Gen`],
  [/^类型：(.+?)\s*·\s*已超时\s*(\d+)\s*分钟\s*·\s*代次$/, (_, kind, m) => `Kind: ${translatePhrase(kind)} · Expired ${m}m · Gen`],
  [/^(.+?)\s*·\s*(\d+)\s*天后到期$/, '$1 · due in $2d'],
  [/^(.+?)\s*·\s*今天到期$/, '$1 · due today'],
  [/^(.+?)\s*·\s*已逾期\s*(\d+)\s*天$/, '$1 · $2d overdue'],
  [/^(.+?)\s*·\s*预计延期\s*(\d+)\s*天\(预计\s*([^)]+)\)$/, '$1 · Est. +$2d late ($3)'],
  [/^当前计划\s*(.+?)，建议归档早期已完成里程碑以保持性能$/, 'Plan is $1 — consider archiving completed milestones'],
  [/^近\s*(\d+)\s*天已完成$/, 'Done ($1d)'],
  // T-150: composite EN-mode strings (owner filter, pagination, archive header / batch / snapshot)
  [/^今日行动负责人：(.+)$/, (_, owner) => `Today Actions Owner: ${translatePhrase(owner)}`],
  [/^工作区项目：(.+?)(?:，(正常|有风险|告急|不可用))?$/, (_, project, health) =>
    `Workspace project: ${project}${health ? ', ' + translatePhrase(health) : ''}`],
  [/^共\s*(\d+)\s*项\s*·\s*第\s*(\d+)\s*\/\s*(\d+)\s*页$/, 'Total $1 · Page $2 / $3'],
  [/^只读快照\s*·\s*(.+)$/, 'Read-only snapshot · $1'],
  [/^(\d{4}-\d{2}-\d{2})\s*·\s*(\d+)\s*阶段\s*·\s*(\d+)\s*任务\s*·\s*(.+)$/, '$1 · $2 stages · $3 tasks · $4'],
  [/^当前活跃体积\s*(.+?)\s*·\s*已归档\s*(\d+)\s*批（共\s*(\d+)\s*项任务）·\s*全局下一编号\s*(.+)$/, 'Active $1 · Archived $2 batch(es) ($3 tasks) · Next global ID $4'],
  // T-151: orphan recovery & business-mode claim lock protection messages
  [/^发现\s*(\d+)\s*个未注册的本机托管计划$/, 'Found $1 unregistered local managed plan(s)'],
  [/^(\d+)\s*阶段\s*·\s*(\d+)\s*任务$/, '$1 stages · $2 tasks'],
  [/^(.+?)。业务规划模式不允许强制覆盖活跃认领，请等待释放或切换到研发协同模式处理。$/, (_, prefix) => `${translatePhrase(prefix)}. Business mode never force-overrides active leases; wait for release or switch to Dev mode.`],
  // T-155: desktop update badge & status patterns
  [/^有新版本\s+v([0-9A-Za-z.-]+)$/, 'Update available v$1'],
  [/^发现新版本\s+v([0-9A-Za-z.-]+)$/, 'New version v$1 available'],
  [/^已暂不提醒\s+v([0-9A-Za-z.-]+)$/, 'Dismissed version v$1'],
  [/^检查更新失败：(.+)$/, (_, msg) => `Update check failed: ${translatePhrase(msg)}`],
  [/^上次检查失败：(.+)$/, (_, msg) => `Last check failed: ${translatePhrase(msg)}`],
  [/^更新检查超时（超过\s*(\d+)ms）$/, 'Update check timed out (exceeded $1ms)'],
  [/^更新源返回异常状态码\s*\(([^)]+)\)$/, 'Registry returned HTTP status ($1)'],
  [/^拒绝非 HTTPS 的更新源地址：(.+)$/, 'Rejected non-HTTPS registry URL: $1'],
  [/^无效的更新源地址：(.+)$/, 'Invalid registry URL: $1'],
  [/^更新源返回的版本号不符合 Semver 规范：(.+)$/, 'Registry returned non-Semver version: $1'],
  // T-157: one-click upgrade & rollback dynamic patterns
  [/^已成功升级至\s+v([0-9A-Za-z.-]+)，正在刷新页面…$/, 'Upgraded to v$1. Reloading page…'],
  [/^升级失败：(.+)$/, (_, msg) => `Upgrade failed: ${translatePhrase(msg)}`],
  [/^上次升级\s+v([0-9A-Za-z.-]+)\s+启动异常，已自动回退至\s+v([0-9A-Za-z.-]+)$/, 'Previous upgrade to v$1 failed to start and rolled back to v$2'],
  [/^新版本自检未通过（期望\s*([^，]+)，实际\s*([^）]+)），已保留当前版本继续运行$/, 'Self-check failed (expected $1, got $2). Continuing on the current version.'],
  [/^新版本自检未通过，已保留当前版本继续运行：(.+)$/, (_, msg) => `Self-check failed, continuing on current version: ${translatePhrase(msg)}`],
  [/^新版本安装失败：(.+)$/, (_, msg) => `Install failed: ${translatePhrase(msg)}`],
  [/^新版本安装失败（退出码\s*(\d+)）$/, 'Install failed (exit code $1)'],
  // T-156: plan import draft notice
  [/^已导入\s*(\d+)\s*项任务到规划表草稿，确认后点击保存计划$/, 'Imported $1 task(s) into planning table draft. Review and click Save plan.'],
  // T-158: M32 plan-import dynamic warnings & desktop-updater fallback error patterns
  [/^(.+?)\s*中的换行或英文双引号已规范化处理$/, (_, label) => `Normalized line breaks or ASCII double quotes in ${translatePhrase(label)}`],
  [/^第\s*(\d+)\s*行阶段名称$/, 'Row $1 stage name'],
  [/^任务\s+(T-\d+)\s+名称$/, 'Task $1 title'],
  [/^任务\s+(T-\d+)\s+负责人$/, 'Task $1 owner'],
  [/^任务\s+(T-\d+)（(.+?)）忽略了指向自身的前置依赖「(.+?)」$/, 'Task $1 ($2) ignored self-dependency "$3"'],
  [/^任务\s+(T-\d+)（(.+?)）标记了「接上一项」，但它是首项任务，已忽略该依赖$/, 'Task $1 ($2) referenced "previous task" on the first row; ignored'],
  [/^任务\s+(T-\d+)（(.+?)）标记了「(.+?)」，但它是首项任务，已忽略该依赖$/, 'Task $1 ($2) referenced "$3" on the first row; ignored'],
  [/^任务\s+(T-\d+)（(.+?)）的前置依赖「(.+?)」无法解析，请核对后补充$/, 'Task $1 ($2) has unresolved dependency "$3"; review and update'],
  [/^任务\s+(T-\d+)（(.+?)）的结束日\s*(\d{4}-\d{2}-\d{2})\s*早于开始日\s*(\d{4}-\d{2}-\d{2})，已调整为\s*(\d{4}-\d{2}-\d{2})$/, 'Task $1 ($2) end date $3 was before start date $4; adjusted to $5'],
  [/^任务\s+(T-\d+)（(.+?)）缺少结束日与工期，已按默认\s*(\d+)\s*个工作日推算$/, 'Task $1 ($2) had no end date or duration; estimated with default $3 workday(s)'],
  [/^任务\s+(T-\d+)（(.+?)）缺少开始日与工期，已按默认\s*(\d+)\s*个工作日反推$/, 'Task $1 ($2) had no start date or duration; back-calculated with default $3 workday(s)'],
  [/^任务\s+(T-\d+)（(.+?)）未提供起止日期与工期，已按默认\s*(\d+)\s*个工作日自动排期$/, 'Task $1 ($2) had no dates or duration; auto-scheduled with default $3 workday(s)'],
  [/^启动安装进程失败：(.+)$/, (_, msg) => `Failed to start installer process: ${translatePhrase(msg)}`],
  [/^npm 兜底返回了无效版本号：(.+)$/, 'npm fallback returned invalid version: $1'],
  [/^npm 返回了无效的版本号：(.+)$/, 'npm returned invalid version: $1'],
];

// Inline fragment replacements for mixed text nodes (e.g. "进度 75%", "交付 2026-12-10").
const ZH_FRAGMENTS = [
  ['待人类决策（HITL）', 'Pending Decisions (HITL)'],
  ['MCP 实时回传载荷预览', 'MCP Live Response Payload Preview'],
  ['最新心跳备注：', 'Latest Heartbeat Note: '],
  ['高危审批', 'High-Risk Approval'],
  ['高危变更', 'High Risk'],
  ['高危', 'High Risk'],
  ['普通风险', 'Normal'],
  ['阻塞等待中', 'Blocking'],
  ['阻塞等待', 'Blocking'],
  ['阻塞中', 'Blocking'],
  ['持锁中', 'Active Lease'],
  ['非阻塞', 'Non-blocking'],
  ['选型', 'Choice'],
  ['审批', 'Approval'],
  ['输入', 'Input'],
  ['待裁决', 'Pending'],
  ['待决策', 'Pending'],
  ['待认领', 'Unclaimed'],
  ['更新进度', 'Update Progress'],
  ['续租/备注', 'Renew / Note'],
  ['确认接管', 'Confirm Takeover'],
  ['可提前开始', 'Can Start Early'],
  ['可提前', 'Early Start'],
  ['无 ≥3 并发冲突', 'No ≥3 WIP collisions'],
  ['成员', 'Member'],
  ['未完成分布', 'Open Breakdown'],
  ['当前持锁', 'Active Leases'],
  ['任务明细', 'Tasks'],
  ['已批准', 'Approved'],
  ['已答复', 'Answered'],
  ['已驳回', 'Rejected'],
  ['已结束', 'Closed'],
  ['未开始', 'To Do'],
  ['进行中', 'In Progress'],
  ['已完成', 'Done'],
  ['阻塞', 'Blocked'],
  ['关键路径', 'Critical'],
  ['完成进度', 'Progress'],
  ['计划周期', 'Planned'],
  ['实际周期', 'Actual'],
  ['计划交付', 'Due'],
  ['预计完工', 'Forecast'],
  ['交付 ', 'Due '],
  ['预计 ', 'Est. '],
  ['已等待 ', 'Waiting '],
  ['距截止 ', 'Due in '],
  ['天后到期', 'd left'],
  ['后到期', ' left'],
  ['今天到期', 'Due today'],
  ['已逾期', 'Overdue'],
  ['租约已超时 ', 'Lease expired '],
  ['均已完成', 'all done'],
  ['前置 ', 'Deps '],
  ['开始', 'start'],
  ['当前 ', 'Now '],
  ['进度 ', 'Progress '],
  ['执行中（', 'active ('],
  ['）', ')'],
  ['（', '('],
  ['剩余 ', ''],
  [' 分钟', 'm'],
  [' 小时', 'h'],
  [' 天', 'd'],
  ['人日/天', 'd/day'],
  ['人日', 'd'],
  ['7 日速率', '7d velocity'],
  ['共 ', 'Total '],
  ['持锁人：', 'Holder: '],
  ['任务：', 'Task: '],
  ['里程碑：', 'Milestone: '],
  ['负责人：', 'Owner: '],
  ['备注：', 'Note: '],
  ['原因：', 'Reason: '],
  ['依赖 ', 'Deps '],
  ['可接管', 'Takeover'],
  ['租约超时', 'Lease Expired'],
  ['活跃认领', 'Active Lease'],
  ['个里程碑', ' milestones'],
  ['项任务', ' tasks'],
  ['天当量', 'd effort'],
  ['统计日', 'As of'],
];

const originalTextCache = new WeakMap();
const originalAttrCache = new WeakMap();
const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'PRE', 'CODE', 'NOSCRIPT']);
const TRANSLATABLE_ATTRS = ['title', 'placeholder', 'aria-label', 'data-empty-label'];

let currentLocale = 'zh';
let userPinnedLocale = false;
let observer = null;
let isApplying = false;
let pendingFrame = false;
const listeners = new Set();

export function normalizeLocale(value) {
  const raw = String(value || '').trim().toLowerCase();
  if (raw === 'en' || raw.startsWith('en-')) return 'en';
  if (raw === 'zh' || raw.startsWith('zh-')) return 'zh';
  return '';
}

export function getLocale() {
  return currentLocale;
}

export function translatePhrase(text) {
  if (typeof text !== 'string' || !text) return text;
  if (!/[\u4e00-\u9fff]/.test(text)) return text;
  const leading = text.match(/^\s*/)?.[0] || '';
  const trailing = text.match(/\s*$/)?.[0] || '';
  const trimmed = text.trim();
  if (!trimmed) return text;

  const exact = ZH_EXACT.get(trimmed);
  if (exact !== undefined) return leading + exact + trailing;

  for (const [pattern, replacement] of ZH_PATTERNS) {
    if (pattern.test(trimmed)) {
      return leading + trimmed.replace(pattern, replacement) + trailing;
    }
  }

  let out = trimmed;
  let changed = false;
  for (const [zh, en] of ZH_FRAGMENTS) {
    if (out.includes(zh)) {
      out = out.split(zh).join(en);
      changed = true;
    }
  }
  return changed ? leading + out + trailing : text;
}

export function t(zhText, enOverride) {
  if (currentLocale !== 'en') return zhText;
  if (typeof enOverride === 'string') return enOverride;
  return translatePhrase(zhText);
}

function shouldSkipElement(el) {
  if (!el || el.nodeType !== 1) return false;
  if (SKIP_TAGS.has(el.tagName)) return true;
  if (el.getAttribute?.('data-i18n-skip') === 'true') return true;
  return false;
}

function applyToTextNode(node, locale) {
  const val = node.nodeValue;
  if (!val) return;
  if (locale === 'en') {
    if (/[\u4e00-\u9fff]/.test(val)) {
      originalTextCache.set(node, val);
      const translated = translatePhrase(val);
      if (translated !== val) node.nodeValue = translated;
    }
  } else {
    const orig = originalTextCache.get(node);
    if (orig !== undefined && node.nodeValue !== orig) {
      node.nodeValue = orig;
    }
  }
}

function applyToElementAttrs(el, locale) {
  if (!el || typeof el.getAttribute !== 'function') return;
  let map = originalAttrCache.get(el);
  for (const attr of TRANSLATABLE_ATTRS) {
    const val = el.getAttribute(attr);
    if (val == null) continue;
    if (locale === 'en') {
      if (/[\u4e00-\u9fff]/.test(val)) {
        if (!map) { map = {}; originalAttrCache.set(el, map); }
        map[attr] = val;
        const translated = translatePhrase(val);
        if (translated !== val) el.setAttribute(attr, translated);
      }
    } else if (map && map[attr] !== undefined && val !== map[attr]) {
      el.setAttribute(attr, map[attr]);
    }
  }
}

export function translateDomTree(root, locale = currentLocale) {
  if (!root || typeof root !== 'object') return;
  const wasApplying = isApplying;
  isApplying = true;
  try {
    const walk = (node) => {
      if (!node) return;
      if (node.nodeType === 3) {
        applyToTextNode(node, locale);
        return;
      }
      if (node.nodeType === 1) {
        if (shouldSkipElement(node)) return;
        applyToElementAttrs(node, locale);
        if (node.tagName === 'TEXTAREA') return;
      }
      const children = node.childNodes;
      if (!children) return;
      for (let i = 0; i < children.length; i++) walk(children[i]);
    };
    walk(root);
  } finally {
    isApplying = wasApplying;
  }
}

export function applyDocumentLocale(locale = currentLocale) {
  if (typeof document === 'undefined') return;
  const docEl = document.documentElement;
  if (docEl) docEl.lang = locale === 'en' ? 'en' : 'zh-CN';
  if (document.body?.dataset) document.body.dataset.lang = locale;
  if (typeof document.title === 'string') {
    document.title = locale === 'en' ? 'Task Cockpit' : '任务时间线驾驶舱';
  }
  const btn = document.getElementById?.('langToggle');
  if (btn) {
    btn.textContent = locale === 'en' ? '中文' : 'EN';
    btn.title = locale === 'en' ? 'Switch to Chinese (中文)' : 'Switch to English (EN)';
    btn.setAttribute?.('aria-label', btn.title);
    btn.setAttribute?.('aria-pressed', String(locale === 'en'));
  }
  if (document.body) translateDomTree(document.body, locale);
}

export function setLocale(nextLocale, { persist = false } = {}) {
  const normalized = normalizeLocale(nextLocale) || 'zh';
  const changed = normalized !== currentLocale;
  currentLocale = normalized;
  if (persist) {
    userPinnedLocale = true;
    if (typeof localStorage !== 'undefined') {
      try { localStorage.setItem(LANG_STORAGE_KEY, normalized); } catch {}
    }
  }
  applyDocumentLocale(normalized);
  if (changed) {
    for (const fn of listeners) {
      try { fn(normalized); } catch {}
    }
  }
  return normalized;
}

export function onLocaleChange(fn) {
  if (typeof fn === 'function') listeners.add(fn);
  return () => listeners.delete(fn);
}

export function applyServerLocaleHint(hint) {
  if (userPinnedLocale) return currentLocale;
  const normalized = normalizeLocale(hint);
  if (!normalized || normalized === currentLocale) return currentLocale;
  return setLocale(normalized, { persist: false });
}

export function initLocale({ search = globalThis.location?.search, navLang = globalThis.navigator?.language } = {}) {
  let resolved = '';
  try {
    const q = new URLSearchParams(search || '').get('lang');
    const fromQuery = normalizeLocale(q);
    if (fromQuery) {
      resolved = fromQuery;
      userPinnedLocale = true;
    }
  } catch {}

  if (!resolved && typeof localStorage !== 'undefined') {
    try {
      const saved = normalizeLocale(localStorage.getItem(LANG_STORAGE_KEY));
      if (saved) {
        resolved = saved;
        userPinnedLocale = true;
      }
    } catch {}
  }

  // Only auto-detect browser language in real browser sessions (not Node/test mocks).
  if (!resolved && typeof window !== 'undefined' && typeof document !== 'undefined' && navLang) {
    const fromNav = normalizeLocale(navLang);
    if (fromNav === 'en') resolved = 'en';
  }

  currentLocale = resolved || 'zh';
  applyDocumentLocale(currentLocale);
  return currentLocale;
}

export function installI18nObserver(root = typeof document !== 'undefined' ? document.body : null) {
  if (!root || typeof MutationObserver !== 'function' || observer) return;
  observer = new MutationObserver(() => {
    if (isApplying || currentLocale !== 'en' || pendingFrame) return;
    pendingFrame = true;
    const flush = () => {
      pendingFrame = false;
      if (currentLocale === 'en') translateDomTree(root, 'en');
    };
    if (typeof queueMicrotask === 'function') queueMicrotask(flush);
    else Promise.resolve().then(flush);
  });
  observer.observe(root, { childList: true, subtree: true, characterData: true });
}
