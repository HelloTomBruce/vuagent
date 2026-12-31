/**
 * Vuagent 组件元数据 —— registry 生成器、llms.txt 生成器与组件展示壳的单一数据源。
 * dir = src/components/<dir>；slug = registry 名；props 用于 llms-full.txt 的表格。
 *
 * 类型用 JSDoc typedef 声明（不是手写 .d.mts）：给条目加字段时类型自动跟着走，
 * 不会出现"声明文件与数据文件各说各话"的漂移。
 *
 * @typedef {object} ComponentPropMeta
 * @property {string} name
 * @property {string} type
 * @property {string} default
 * @property {string} desc
 * @property {string} [descEn]  // 英文译文（docs 站 /en/ 侧展示；registry 与 llms 生成器仍读 desc）
 *
 * @typedef {object} ComponentMeta
 * @property {string} dir
 * @property {string} slug
 * @property {string} title
 * @property {string} category
 * @property {string} desc
 * @property {string} [descEn]  // 英文译文（同上）
 * @property {string[]} components
 * @property {string[]} [deps]
 * @property {ComponentPropMeta[]} props
 *
 * @typedef {object} CategoryMeta
 * @property {string} id
 * @property {string} label
 * @property {string} hint
 * @property {string} [hintEn]  // 英文译文（docs 站 /en/ 侧展示）
 */

/**
 * 分类目录（展示壳与 docs 站共用的唯一口径）：
 * id 用于 URL（/c/:id），label 与组件条目的 category 字段严格相等。
 * @type {CategoryMeta[]}
 */
export const categories = [
  { id: "agent-ops", label: "Agent-Ops", labelEn: "Agent-Ops", hint: "运行时操作层：计划、审批、工具链、上下文与变更审阅", hintEn: "Runtime operations layer: plans, approvals, tool calls, context, and change review" },
  { id: "chat", label: "Chat", labelEn: "Chat", hint: "对话：轮次、流式输出、输入框、模型与会话管理", hintEn: "Conversation: turns, streaming output, composer, and model/session management" },
  { id: "basics", label: "基础", labelEn: "Basics", hint: "原子控件：按钮、选择、浮层、对话框、反馈原语", hintEn: "Atomic controls: buttons, selects, popovers, dialogs, and feedback primitives" },
  { id: "forms", label: "表单", labelEn: "Forms", hint: "分步表单、日期区间、提示词资产与集成引导", hintEn: "Stepper forms, date ranges, prompt assets, and integration onboarding" },
  { id: "feedback", label: "反馈", labelEn: "Feedback", hint: "通知、建议、能力卡与轻量交互反馈", hintEn: "Notifications, recommendations, capability cards, and lightweight interaction feedback" },
  { id: "charts", label: "图表", labelEn: "Charts", hint: "零依赖 SVG 指标卡、趋势图与实验结论", hintEn: "Zero-dependency SVG metric cards, trend charts, and experiment conclusions" },
  { id: "screens", label: "Screens", labelEn: "Screens", hint: "开箱即用的整屏界面：工作台、会话、运行、设置", hintEn: "Ready-to-use full screens: workspace, chat, run, and settings" },
  { id: "blocks", label: "Blocks", labelEn: "Blocks", hint: "可嵌入业务系统的组合区块", hintEn: "Composable blocks embeddable into business systems" },
  { id: "illustrations", label: "Illustrations", labelEn: "Illustrations", hint: "纯 CSS/SVG 插画", hintEn: "Pure CSS/SVG illustrations" },
  { id: "motion", label: "动效", labelEn: "Motion", hint: "文字浮现、渐变、倾斜、遮罩与光效", hintEn: "Text reveal, gradients, tilt, scrims, and lighting effects" },
];

/** @type {ComponentMeta[]} */
export const components = [
  /* ---------- Agent-Ops 旗舰 ---------- */
  {
    dir: "trajectory", slug: "trajectory", title: "Trajectory", category: "Agent-Ops", components: ["VaTrajectory"],
    desc: "轨迹视图（dsh 形态）：时长/轮次/调用指标条 + 输入/模型/工具三泳道时间线 + 扁平事件台账（角色彩签、第N轮分组、工具 args→result、搜索）。",
    descEn: "Trajectory view (dsh flavor): a duration/turns/calls metric strip, a three-lane timeline (input / model / tools), and a flat event ledger (role color tags, turn-N grouping, tool args→result, search).",
    props: [
      { name: "events", type: "TrajEvent[]", default: "-", desc: "lane/role/title/detail/result/at/endAt/turn", descEn: "lane/role/title/detail/result/at/endAt/turn" },
      { name: "ledgerMaxHeight", type: "number", default: "-", desc: "台账区最大高度", descEn: "Max height of the ledger area" },
      { name: "@toggle", type: "-", default: "-", desc: "展开/收起某行", descEn: "Expand/collapse a row" },
    ],
  },
  {
    dir: "context-view", slug: "context-view", title: "Context View", category: "Agent-Ops", components: ["VaContextView"], deps: ["context-window", "button"],
    desc: "上下文审视面：水位带 + 系统提示/工具/历史/其他四组清单 + 主从详情，回答“窗口里到底装了什么”。",
    descEn: "Context inspection surface: a water-level meter plus four inventory groups (system prompt / tools / history / other) with master-detail view — answers \"what exactly is in the window\".",
    props: [
      { name: "meter", type: "ContextMeter", default: "-", desc: "水位组：parts / capacity / used? / budget? / remaining? / usedSource?（主数字口径自报出处）", descEn: "Meter group: parts / capacity / used? / budget? / remaining? / usedSource? (the headline number self-reports its source)" },
      { name: "inventory", type: "ContextInventory", default: "-", desc: "清单组：groups（四组）/ truncated? / systemDrift?（系统提示口径漂移）", descEn: "Inventory group: groups (four groups) / truncated? / systemDrift? (system-prompt accounting drift)" },
      { name: "selection", type: "ContextSelection", default: "{}", desc: "选中组：selectedId / detail / detailLoading（正文由父层按需拉取回填）", descEn: "Selection group: selectedId / detail / detailLoading (body is fetched on demand and backfilled by the parent)" },
      { name: "loading / error", type: "boolean / string | null", default: "false / null", desc: "读取中占位；失败原因（优先于空态渲染，不把 404/500 显示成「没有历史」）", descEn: "Loading placeholder; failure reason (takes precedence over the empty state — never renders 404/500 as \"no history\")" },
      { name: "running / samplingStep", type: "boolean / number | null", default: "false / null", desc: "执行中水位脉冲，并如实标注「采样自第 N 步」", descEn: "Pulses the meter while running, and honestly labels \"sampled at step N\"" },
      { name: "compacting / emptyReason", type: `boolean / "no_history" | "no_session"`, default: "false / -", desc: "压缩中格子收缩动画；空态成因（无历史快照 / 未选会话）分开说", descEn: "Cell-shrink animation while compacting; empty-state cause (no history snapshot / no session selected) reported separately" },
      { name: "@select / @retry / @compact", type: "-", default: "-", desc: "选中行变化（null = 清空）/ 失败重试 / 压缩对话（透传水位带按钮）", descEn: "Selection change (null = cleared) / retry on failure / compact conversation (forwarded from the meter button)" },
      { name: "@copy-item / @copy-system-prompt / @export / @locate-turn", type: "-", default: "-", desc: "复制单项正文 / 复制完整系统提示 / 导出快照 / 在轨迹中定位轮次", descEn: "Copy one item's body / copy the full system prompt / export snapshot / locate a turn in the trajectory" },
    ],
  },
  {
    dir: "tool-call", slug: "tool-call", title: "Tool Call / Group", category: "Agent-Ops", components: ["VaToolCallCard", "VaToolCallGroup"], deps: ["button"],
    desc: "agent 的一次工具调用：实时秒表、失败自动展开并给出重试；Group 自动汇总多张卡。",
    descEn: "A single agent tool call: live stopwatch, auto-expand on failure with retry; Group aggregates multiple cards automatically.",
    props: [
      { name: "name", type: "string", default: "-", desc: "工具名，等宽展示", descEn: "Tool name, rendered in monospace" },
      { name: "status", type: `"running" | "success" | "error"`, default: "-", desc: "调用状态", descEn: "Call status" },
      { name: "args / result", type: "unknown", default: "-", desc: "对象自动美化，JSON 字符串自动解析", descEn: "Objects are pretty-printed; JSON strings are parsed automatically" },
      { name: "startedAt / duration", type: "number", default: "-", desc: "开始时间戳 / 最终耗时 ms", descEn: "Start timestamp / final duration in ms" },
      { name: "error", type: "string", default: "-", desc: "错误信息 + 重试按钮", descEn: "Error message + retry button" },
      { name: "v-model:open", type: "boolean", default: "false", desc: "展开状态；失败会自动展开", descEn: "Expanded state; auto-expands on failure" },
    ],
  },
  {
    dir: "agent-plan", slug: "agent-plan", title: "Agent Plan", category: "Agent-Ops", components: ["VaAgentPlan"], deps: ["button"],
    desc: "执行计划：编辑态可重命名/排序/增删，运行态逐项计时打勾、失败可重试；collaborative 协作态（L3）支持步骤编辑发 patch 增量、「确认计划/放弃」终态收口与 server 422 fieldErrors 就地回显。",
    descEn: "Execution plan: rename/reorder/add/remove steps in edit mode; per-step timing and check-off in run mode with retry on failure. The collaborative mode (L3) emits patch deltas for step edits (without waking the model), renders the \"confirm plan / discard\" terminal actions, and echoes server 422 fieldErrors in place.",
    props: [
      { name: "steps", type: "PlanStep[]", default: "-", desc: "步骤（id/title/detail/status/startedAt/duration）", descEn: "Steps (id/title/detail/status/startedAt/duration)" },
      { name: "editable", type: "boolean", default: "false", desc: "审阅编辑模式", descEn: "Review edit mode" },
      { name: "collaborative", type: "boolean", default: "false", desc: "L3 协作态：编辑发 patch 增量（不唤醒模型）、底部渲染确认/放弃终态出口", descEn: "L3 collaborative mode: edits emit patch deltas (model not woken); renders confirm/discard terminal exits at the bottom" },
      { name: "fieldErrors", type: "Record<string, string>", default: "-", desc: "server 422 回填的逐字段错误（重填闭环）", descEn: "Per-field errors backfilled from server 422 (refill loop)" },
      { name: "@update:steps", type: "-", default: "-", desc: "编辑后的完整步骤数组（协作态发射 patch 信封）", descEn: "Full edited steps array (emits a patch envelope in collaborative mode)" },
      { name: "@retry", type: "-", default: "-", desc: "点击失败步骤的重试（协作态发射 submit{retryStepId}）", descEn: "Retry on a failed step click (emits submit{retryStepId} in collaborative mode)" },
      { name: "@confirm / @cancel", type: "-", default: "-", desc: "协作终态：确认（submit 空值，server 合并 patch）/ 放弃（cancel 信封）", descEn: "Collaborative terminal actions: confirm (empty submit; server merges the patch) / discard (cancel envelope)" },
    ],
  },
  {
    dir: "approval-card", slug: "approval-card", title: "Approval Card", category: "Agent-Ops", components: ["VaApprovalCard"], deps: ["button"],
    desc: "审批门：风险徽章 + 命令预览 + 倒计时自动拒绝（悬停/聚焦暂停）+ alertdialog 初始聚焦与 aria-modal；快捷键安全默认 Enter/Esc 均拒绝，approveShortcut 开启后 Enter 才批准，决策后 morph 成结果行。",
    descEn: "Approval gate: risk badge + command preview + countdown auto-deny (paused on hover/focus) + alertdialog initial focus and aria-modal. Safe shortcut defaults: both Enter and Esc deny; Enter approves only when approveShortcut is on. Morphs into a result row after decision.",
    props: [
      { name: "title", type: "string", default: "-", desc: "请求文案", descEn: "Request text" },
      { name: "detail", type: "string", default: "-", desc: "补充说明", descEn: "Additional details" },
      { name: "risk", type: `"low" | "medium" | "high"`, default: `"medium"`, desc: "风险等级徽章", descEn: "Risk level badge" },
      { name: "preview", type: "string", default: "-", desc: "命令/代码预览", descEn: "Command/code preview" },
      { name: "confirmLabel", type: "string", default: `"批准"`, desc: "批准按钮文案", descEn: "Approve button label" },
      { name: "denyLabel", type: "string", default: `"拒绝"`, desc: "拒绝按钮文案", descEn: "Deny button label" },
      { name: "countdown", type: "number", default: "-", desc: "秒数，到 0 自动拒绝", descEn: "Seconds; auto-denies at 0" },
      { name: "shortcuts", type: "boolean", default: "true", desc: "显示快捷键提示（缺省 Enter/Esc 均拒绝）", descEn: "Show shortcut hints (both Enter/Esc deny by default)" },
      { name: "approveShortcut", type: "boolean", default: "false", desc: "显式开启后 Enter=批准；缺省 Enter 与 Esc 均为拒绝（安全默认）", descEn: "When explicitly enabled, Enter = approve; by default both Enter and Esc deny (safe default)" },
      { name: "status", type: `"approved" | "denied" | "pending"`, default: "-", desc: "外部受控决策状态（持久化恢复）", descEn: "Externally controlled decision state (persisted recovery)" },
      { name: "reason", type: "string", default: "-", desc: "外部传入决策原因（超时或驳回说明）", descEn: "Externally supplied decision reason (timeout or rejection note)" },
      { name: "collapsible", type: "boolean", default: "true", desc: "是否支持折叠展开", descEn: "Whether collapse/expand is supported" },
      { name: "defaultCollapsed", type: "boolean", default: "-", desc: "默认折叠；不传时已决策默认折叠、未决策默认展开", descEn: "Collapsed by default; when omitted, decided cards default to collapsed and undecided ones to expanded" },
      { name: "@approve / @deny", type: "-", default: "-", desc: "决策回调（deny 带原因）", descEn: "Decision callbacks (deny carries a reason)" },
    ],
  },
  {
    dir: "decision-inbox", slug: "decision-inbox", title: "Decision Inbox", category: "Agent-Ops", components: ["VaDecisionInbox"], deps: ["button"],
    desc: "业务决策收件箱：每条两个答案，选完确认并折叠离开列表。",
    descEn: "Business decision inbox: each item offers two answers; confirm a choice and the item collapses out of the list.",
    props: [
      { name: "decisions", type: "Decision[]", default: "-", desc: "id/title/detail/source/primary/secondary/collapsed（source=来源标识，独占一行 chip 标明归属，超长省略）", descEn: "id/title/detail/source/primary/secondary/collapsed (source = provenance chip on its own line marking ownership, ellipsized when long)" },
      { name: "@decide", type: "-", default: "-", desc: "回调（决策与所选答案）", descEn: "Callback (decision and chosen answer)" },
    ],
  },
  {
    dir: "agent-inbox", slug: "agent-inbox", title: "Agent Inbox", category: "Agent-Ops", components: ["VaAgentInbox"],
    desc: "后台任务收件箱：过滤 tab 带计数、live 时钟、行展开看步骤与操作，排序变化平滑滑动。",
    descEn: "Background task inbox: filter tabs with counts, live clock, row expansion for steps and actions, smooth sliding on reorder.",
    props: [
      { name: "tasks", type: "AgentTask[]", default: "-", desc: "queued/running/waiting/done/error", descEn: "queued/running/waiting/done/error" },
      { name: "@open / @retry / @cancel", type: "-", default: "-", desc: "行内操作", descEn: "Row actions" },
    ],
  },
  {
    dir: "context-window", slug: "context-window", title: "Context Window", category: "Agent-Ops", components: ["VaContextWindow"], deps: ["button"],
    desc: "上下文可视化：按 token 占比的格子场，悬停点亮、文件可移除、压缩对话时历史微光收缩。",
    descEn: "Context visualization: a grid field sized by token share — hover to light up, files removable, history glow shrinks while compacting.",
    props: [
      { name: "parts", type: "ContextPart[]", default: "-", desc: "id/label/tokens/kind(system|file|history|tools)", descEn: "id/label/tokens/kind(system|file|history|tools)" },
      { name: "capacity", type: "number", default: "-", desc: "容量 tokens，如 128_000", descEn: "Capacity in tokens, e.g. 128_000" },
      { name: "compacting", type: "boolean", default: "false", desc: "压缩动画进行中", descEn: "Compaction animation in progress" },
      { name: "@remove / @compact", type: "-", default: "-", desc: "移除文件 / 请求压缩", descEn: "Remove file / request compaction" },
    ],
  },
  {
    dir: "inline-diff", slug: "inline-diff", title: "Inline Diff", category: "Agent-Ops", components: ["VaInlineDiff"], deps: ["button"],
    desc: "AI 文案修改逐词接受/拒绝：CJK 逐字分词的零依赖 diff、撤销栈、全部决断后应用。",
    descEn: "Word-by-word accept/reject of AI copy edits: zero-dependency diff with CJK per-character tokenization, undo stack, and apply after all decisions.",
    props: [
      { name: "original / revised", type: "string", default: "-", desc: "原文与修改稿", descEn: "Original and revised text" },
      { name: "@apply", type: "-", default: "-", desc: "全部决断后回调，携带合成文本", descEn: "Callback after all decisions, carrying the composed text" },
    ],
  },
  {
    dir: "memory-panel", slug: "memory-panel", title: "Memory Panel", category: "Agent-Ops", components: ["VaMemoryPanel"], deps: ["button"],
    desc: "助手记忆面板：分类过滤、就地编辑、暂停/遗忘（带撤销托盘）、总开关。",
    descEn: "Assistant memory panel: category filter, in-place editing, pause/forget (with undo tray), and a master switch.",
    props: [
      { name: "memories", type: "MemoryItem[]", default: "-", desc: "id/text/category/paused", descEn: "id/text/category/paused" },
      { name: "v-model:enabled", type: "boolean", default: "true", desc: "记忆总开关", descEn: "Master memory switch" },
      { name: "@edit / @pause / @forget / @restore", type: "-", default: "-", desc: "数据操作回调", descEn: "Data operation callbacks" },
    ],
  },

  /* ---------- Chat 配套 ---------- */
  {
    dir: "thinking-loader", slug: "thinking-loader", title: "Thinking Loader", category: "Chat", components: ["VaThinkingLoader"],
    desc: "思考态加载器：阶段轮播 + 微光标签；完成后转为对勾与用时。",
    descEn: "Thinking-state loader: phase carousel + shimmer label; turns into a check mark with elapsed time when done.",
    props: [
      { name: "phases", type: "string[]", default: `["思考中", …]`, desc: "轮播的阶段文案", descEn: "Phase texts to rotate through" },
      { name: "interval", type: "number", default: "1600", desc: "每阶段毫秒数", descEn: "Milliseconds per phase" },
      { name: "done / doneLabel", type: "boolean / string", default: "-", desc: "完成态", descEn: "Done state" },
    ],
  },
  {
    dir: "dock", slug: "dock", title: "Dock", category: "Chat", components: ["VaDock"],
    desc: "右侧面板停靠容器：tab 胶囊条 + ≤2 分屏（分隔条可拖 20-80%）+ 全屏 + 折叠，面板内容由宿主经作用域插槽注入。",
    descEn: "Right-side panel docking container: tab pill bar + up to 2 split panes (divider draggable 20-80%) + fullscreen + collapse; pane content is injected by the host via scoped slots.",
    props: [
      { name: "panes", type: "DockPaneState[]", default: "-", desc: "1-2 个 pane（tabs + activeId），受控", descEn: "1-2 panes (tabs + activeId), controlled" },
      { name: "ratio", type: "number", default: "0.55", desc: "分屏分隔位置 0.2-0.8", descEn: "Split divider position, 0.2-0.8" },
      { name: "fullscreenPane", type: "number | null", default: "null", desc: "全屏 pane 下标", descEn: "Index of the fullscreen pane" },
      { name: "#pane", type: "-", default: "-", desc: "作用域插槽（pane-index / tab-id），宿主渲染面板内容", descEn: "Scoped slot (pane-index / tab-id); the host renders pane content" },
      { name: "@select/@close/@add/@split/@unsplit/@fullscreen/@resize/@collapse", type: "-", default: "-", desc: "停靠操作回调", descEn: "Docking operation callbacks" },
    ],
  },
  {
    dir: "queue-dock", slug: "queue-dock", title: "Queue Dock", category: "Chat", components: ["VaQueueDock"],
    desc: "排队消息 dock：运行中入队的消息逐条展示，支持插队（zap 置顶）、行内编辑、移除。",
    descEn: "Queued-message dock: shows messages enqueued during a run one by one; supports jump-the-queue (zap to top), inline editing, and removal.",
    props: [
      { name: "items", type: "QueueItem[]", default: "-", desc: "id/text", descEn: "id/text" },
      { name: "disabled", type: "boolean", default: "false", desc: "审批接管期禁操作", descEn: "Disables operations while an approval takes over" },
      { name: "@sendNow / @edit / @remove", type: "-", default: "-", desc: "插队 / 行内编辑 / 移除（按下标）", descEn: "Send now / inline edit / remove (by index)" },
    ],
  },
  {
    dir: "conversation-header", slug: "conversation-header", title: "Conversation Header", category: "Chat", components: ["VaConversationHeader"],
    desc: "会话头：标题行内重命名 + 视图 tabs（聊天/轨迹）+ 运行中/待审批状态徽标。",
    descEn: "Conversation header: inline title rename + view tabs (chat/trajectory) + running/pending-approval status badges.",
    props: [
      { name: "title", type: "string", default: "''", desc: "会话标题（空显示未命名）", descEn: "Conversation title (shows Untitled when empty)" },
      { name: "running / elapsedLabel", type: "boolean / string", default: "false / ''", desc: "运行中徽标与计时", descEn: "Running badge and elapsed-time label" },
      { name: "waitingApproval", type: "boolean", default: "false", desc: "待审批红标", descEn: "Pending-approval red badge" },
      { name: "views / activeView", type: "HeaderView[] / string", default: "[聊天]", desc: "视图 tabs", descEn: "View tabs" },
      { name: "@update:activeView / @rename", type: "-", default: "-", desc: "视图切换 / 重命名提交", descEn: "View switch / rename submit" },
    ],
  },
  {
    dir: "empty-hero", slug: "empty-hero", title: "Empty Hero", category: "Chat", components: ["VaEmptyHero"],
    desc: "空会话引导：工作区卡片点击即建会话，虚线卡触发新建工作区。",
    descEn: "Empty-session hero: clicking a workspace card creates a session; the dashed card creates a new workspace.",
    props: [
      { name: "workspaces", type: "HeroWorkspace[]", default: "[]", desc: "id/name/path", descEn: "id/name/path" },
      { name: "creating", type: "boolean", default: "false", desc: "创建中禁用", descEn: "Disabled while creating" },
      { name: "@createSession / @createWorkspace", type: "-", default: "-", desc: "选卡建会话 / 新建工作区", descEn: "Create session from a card / create workspace" },
    ],
  },
  {
    dir: "composer", slug: "composer", title: "Composer", category: "Chat", components: ["VaComposer"], deps: ["model-picker"],
    desc: "任务输入框：自动增高、Enter 发送（Shift+Enter 换行、中文输入法安全）、可插入模型选择等前缀。",
    descEn: "Task input box: auto-growing, Enter to send (Shift+Enter for newline, CJK-IME safe), with prefix slots such as a model picker.",
    props: [
      { name: "v-model:text", type: "string", default: `""`, desc: "输入内容", descEn: "Input content" },
      { name: "placeholder", type: "string", default: `"给 agent 一个任务…"`, desc: "占位文案", descEn: "Placeholder text" },
      { name: "busy", type: "boolean", default: "false", desc: "运行中禁发", descEn: "Disables sending while running" },
      { name: "@send", type: "-", default: "-", desc: "携带文本", descEn: "Carries the text" },
    ],
  },
  {
    dir: "model-picker", slug: "model-picker", title: "Model Picker", category: "Chat", components: ["VaModelPicker"],
    desc: "模型选择菜单：触发按钮 + 键盘可导航的下拉列表。",
    descEn: "Model picker menu: trigger button + keyboard-navigable dropdown list.",
    props: [
      { name: "models", type: "ModelItem[]", default: "内置主流模型", desc: "id/name/tag", descEn: "id/name/tag" },
      { name: "v-model:selected", type: "string", default: "-", desc: "选中模型 id", descEn: "Selected model id" },
    ],
  },
  {
    dir: "session-manager", slug: "session-manager", title: "Session Manager", category: "Chat", components: ["VaSessionManager"],
    desc: "会话管理下拉：活跃/归档分组、新建、行内重命名、归档恢复与二次确认删除。",
    descEn: "Session management dropdown: active/archived groups, create, inline rename, archive/restore, and double-confirmed delete.",
    props: [
      { name: "sessions", type: "SessionItem[]", default: "-", desc: "id/title/createdAt/updatedAt/archived", descEn: "id/title/createdAt/updatedAt/archived" },
      { name: "activeId", type: "string", default: "-", desc: "当前会话", descEn: "Current session" },
      { name: "@select/@create/@rename/@archive/@remove", type: "-", default: "-", desc: "生命周期回调（删除已二次确认）", descEn: "Lifecycle callbacks (delete is double-confirmed)" },
    ],
  },
  {
    dir: "session-tree", slug: "session-tree", title: "Session List", category: "Chat", components: ["VaSessionTree"],
    desc: "会话侧栏：工作区为平铺分组标题（无树形折叠）、会话一列排开，支持行内重命名/归档恢复/删除二次确认（confirmMode 可交由宿主模态确认）；footer 插槽承载底部操作区。",
    descEn: "Session sidebar: workspaces as flat group headings (no tree folding), sessions listed in one column, with inline rename/archive-restore/double-confirmed delete (confirmMode can delegate to a host modal); a footer slot hosts bottom actions.",
    props: [
      { name: "workspaces", type: "TreeWorkspace[]", default: "-", desc: "工作区分组标题（平铺）", descEn: "Workspace group headings (flat)" },
      { name: "sessions", type: "TreeSession[]", default: "-", desc: "非归档会话（按 workspaceId 归组）", descEn: "Non-archived sessions (grouped by workspaceId)" },
      { name: "archived", type: "TreeSession[]", default: "-", desc: "归档会话（底部折叠分区）", descEn: "Archived sessions (collapsed section at the bottom)" },
      { name: "newSession / searchable", type: "boolean", default: "false", desc: "常驻新建会话钮（目标=当前工作区）/ 会话搜索框", descEn: "Persistent new-session button (targets the current workspace) / session search box" },
      { name: "collapsible", type: "boolean", default: "false", desc: "工作区分组可折叠；默认态：有会话的组展开、空组（无会话）收起，空组获得首个会话时自动展开一次", descEn: "Collapsible workspace groups; defaults: groups with sessions start expanded, empty groups (no sessions) start collapsed and auto-expand once when they gain their first session" },
      { name: "confirmMode", type: `"inline" | "none"`, default: `"inline"`, desc: "删除确认：行内二次确认 / 直接发 remove·removeWorkspace 事件由宿主路由到 vaConfirm 等模态确认", descEn: "Delete confirmation: inline double-confirm / emit remove·removeWorkspace directly for the host to route to a modal like vaConfirm" },
      { name: "#footer", type: "-", default: "-", desc: "树底部操作区插槽（margin-top:auto 沉底，如设置入口）", descEn: "Bottom action-area slot (pinned via margin-top:auto, e.g. settings entry)" },
      { name: "running / waitingApproval / pinned", type: "TreeSession 字段", default: "-", desc: "行内状态点（脉冲/红点+徽标）与置顶图钉", descEn: "Inline status dots (pulse / red dot + badge) and pin-to-top" },
      { name: "@selectSession/@createSession/@togglePin/@removeWorkspace/@rename/@archive/@remove", type: "-", default: "-", desc: "操作回调", descEn: "Operation callbacks" },
    ],
  },
  {
    dir: "stream-answer", slug: "stream-answer", title: "Stream Answer", category: "Chat", components: ["VaStreamAnswer"],
    desc: "流式回答：按节奏逐字吐出 source，带流式光标，完成后 emit complete，支持重放。",
    descEn: "Streaming answer: types out the source character by character with a streaming cursor; emits complete when done; replayable.",
    props: [
      { name: "source", type: "string", default: "-", desc: "完整回答文本", descEn: "Full answer text" },
      { name: "autoPlay", type: "boolean", default: "true", desc: "挂载即播放", descEn: "Play on mount" },
      { name: "interval", type: "number", default: "24", desc: "逐字间隔 ms", descEn: "Per-character interval in ms" },
      { name: "@complete", type: "-", default: "-", desc: "播放完成", descEn: "Playback finished" },
    ],
  },
  {
    dir: "markdown", slug: "markdown", title: "Markdown", category: "Chat", components: ["VaMarkdown"],
    desc: "轻量高质量 Markdown 渲染器：基于 markdown-it，支持流式光标、代码块、表格、列表及排版样式。",
    descEn: "Lightweight, high-quality Markdown renderer: built on markdown-it, with streaming cursor, code blocks, tables, lists, and typographic styles.",
    props: [
      { name: "content", type: "string", default: `""`, desc: "Markdown 原文", descEn: "Raw Markdown content" },
      { name: "streaming", type: "boolean", default: "false", desc: "流式输出中（在文末显示呼吸跳动光标）", descEn: "Streaming output (shows a breathing cursor at the end)" },
      { name: "linkify", type: "boolean", default: "true", desc: "自动将 URL 识别为可点击超链接", descEn: "Automatically linkifies URLs into clickable links" },
      { name: "breaks", type: "boolean", default: "true", desc: "软换行转换为 <br>", descEn: "Converts soft line breaks to <br>" },
    ],
  },
  {
    dir: "thought-box", slug: "thought-box", title: "Thought Box", category: "Chat", components: ["VaThoughtBox"],
    desc: "思考过程与摘要折叠：支持脑电波脉冲动效、流式思考态，以及回答结束收拢的「已完成·耗时·工具调用」单行摘要条。",
    descEn: "Collapsible thinking process and summary: brain-wave pulse animation, streaming thinking state, and a one-line \"done · duration · tool calls\" summary bar that collapses when the answer ends.",
    props: [
      { name: "thought", type: "string", default: `""`, desc: "思考过程正文", descEn: "Thinking-process body" },
      { name: "expanded", type: "boolean", default: "true", desc: "展开详细思考内容", descEn: "Expand the detailed thinking content" },
      { name: "duration", type: "number", default: "-", desc: "思考耗时（秒）", descEn: "Thinking duration (seconds)" },
      { name: "streaming", type: "boolean", default: "false", desc: "正在深度思考中", descEn: "Deep thinking in progress" },
      { name: "summaryMode", type: "boolean", default: "false", desc: "过程摘要条模式", descEn: "Summary-bar mode" },
      { name: "toolCount", type: "number", default: "0", desc: "工具调用次数", descEn: "Number of tool calls" },
    ],
  },
  {
    dir: "scroll-follow", slug: "scroll-follow", title: "Scroll Follow", category: "基础", components: ["VaScrollFollow"],
    desc: "滚动跟随容器：贴底自动跟随、用户上翻暂停（wheel/touch/键盘为权威意图）、回底逐帧收敛（历史直喂/行物化/字体图片迟到也能到底）。内容增长经 ResizeObserver 观察，插槽作用域暴露 isPinned/scrollToBottom，宿主无需模板 ref。",
    descEn: "Scroll-following container: auto-follows when pinned to the bottom, pauses on user scroll-up (wheel/touch/keyboard are authoritative intent), and converges back to the bottom frame by frame (history backfill / row materialization / late fonts & images still land at bottom). Content growth is observed via ResizeObserver; the slot scope exposes isPinned/scrollToBottom so the host needs no template ref.",
    props: [
      { name: "threshold", type: "number", default: "64", desc: "距底部多少 px 视为贴底（终端等密集内容可传 32）", descEn: "Distance from bottom in px considered pinned (pass 32 for dense content like terminals)" },
      { name: "maxHeight", type: "number", default: "-", desc: "内容区最大高度；不设则由外层 flex 约束", descEn: "Max height of the content area; constrained by outer flex when unset" },
      { name: "autoFollow", type: "boolean", default: "true", desc: "内容高度增长时自动跟随（false = 纯容器）", descEn: "Auto-follow when content height grows (false = plain container)" },
      { name: "behavior", type: `"auto"|"smooth"`, default: `"auto"`, desc: "回底滚动行为；smooth 为一次性，不参与逐帧收敛", descEn: "Scroll-back-to-bottom behavior; smooth is one-shot and does not join the frame-by-frame convergence" },
      { name: "update:pinned / 插槽作用域 isPinned+scrollToBottom", type: "-", default: "-", desc: "钉底状态与编程回底（「回到底部」按钮等产品控件由宿主渲染）", descEn: "Pinned state and programmatic scroll-to-bottom (product controls like a \"back to bottom\" button are rendered by the host)" },
    ],
  },
  {
    dir: "user-bubble", slug: "user-bubble", title: "User Bubble", category: "Chat", components: ["VaUserBubble"],
    desc: "用户提问气泡：支持头像、文本排版，以及多模态图片和文档附件的即时预览。",
    descEn: "User question bubble: avatar, text layout, and instant preview of multimodal image and document attachments.",
    props: [
      { name: "content", type: "string", default: `""`, desc: "提问文本内容", descEn: "Question text content" },
      { name: "attachments", type: "UserAttachment[]", default: "[]", desc: "多模态附件列表", descEn: "Multimodal attachment list" },
      { name: "avatar", type: "string", default: `"你"`, desc: "用户头像文字/图片链接", descEn: "User avatar text / image URL" },
    ],
  },
  {
    dir: "assistant-turn", slug: "assistant-turn", title: "Assistant Turn", category: "Chat", components: ["VaAssistantTurn"], deps: ["markdown", "thought-box", "message-actions"],
    desc: "助手消息轮次复合组件：整合思考链（ThoughtBox）、Markdown 正文排版、工具卡片时序穿插插槽、操作栏及流式中止状态。",
    descEn: "Assistant message-turn composite: integrates the thought chain (ThoughtBox), Markdown body layout, chronologically interleaved tool-card slots, an action bar, and streaming-abort state.",
    props: [
      { name: "content", type: "string", default: `""`, desc: "正文回答", descEn: "Body answer" },
      { name: "thought", type: "string", default: `""`, desc: "思考链过程", descEn: "Thought-chain process" },
      { name: "streaming", type: "boolean", default: "false", desc: "流式生成中", descEn: "Streaming generation in progress" },
      { name: "blocks", type: "TurnBlockItem[]", default: "[]", desc: "时序交错分块（文本/卡片）", descEn: "Chronologically interleaved blocks (text/cards)" },
      { name: "cards", type: "ActionCardItem[]", default: "[]", desc: "卡片数据列表", descEn: "Card data list" },
      { name: "aborted", type: "boolean", default: "false", desc: "任务是否中止", descEn: "Whether the task was aborted" },
    ],
  },
  {
    dir: "turn-list", slug: "turn-list", title: "Turn List", category: "Chat", components: ["VaTurnList"], deps: ["user-bubble", "assistant-turn"],
    desc: "消息时序瀑布流：按角色自动将对话轮次路由给 UserBubble 与 AssistantTurn，提供穿透卡片插槽与空状态。",
    descEn: "Chronological message waterfall: routes turns to UserBubble or AssistantTurn by role, with pass-through card slots and an empty state.",
    props: [
      { name: "turns", type: "TurnItem[]", default: "[]", desc: "对话轮次列表", descEn: "Conversation turn list" },
      { name: "emptyText", type: "string", default: "-", desc: "列表为空时的占位文案", descEn: "Placeholder text when the list is empty" },
    ],
  },
  {
    dir: "turn-rail", slug: "turn-rail", title: "Turn Rail", category: "Chat", components: ["VaTurnRail"],
    desc: "多轮对话右侧快速跳转轨（turn rail + scroll-spy）：一列轮次标记，点击/键盘直跳某一轮，滚动跟随高亮当前轮并填充进度轨，悬停出「#N + 文案」预览卡；轮次过少自动隐藏。",
    descEn: "Quick-jump rail for multi-turn conversations (turn rail + scroll-spy): a column of turn markers; click/keyboard to jump straight to a turn; scroll-follow highlights the current turn and fills a progress track; hovering shows a \"#N + text\" preview card; auto-hides when there are too few turns.",
    props: [
      { name: "items", type: "TurnRailItem[]", default: "[]", desc: "轮次标记（id / label / role / status）", descEn: "Turn markers (id / label / role / status)" },
      { name: "container", type: "HTMLElement | null", default: "null", desc: "滚动容器元素；传入才启用点击跳转与滚动跟随", descEn: "Scroll container element; click-to-jump and scroll-follow are enabled only when provided" },
      { name: "anchorAttr", type: "string", default: `"data-turn-id"`, desc: "容器内锚点属性名，取值须等于 item.id", descEn: "Anchor attribute name inside the container; its value must equal item.id" },
      { name: "offset", type: "number", default: "16", desc: "跳转后锚点距容器顶部留白（px）", descEn: "Top gap (px) between the anchor and the container after jumping" },
      { name: "minItems", type: "number", default: "1", desc: "轮次数 ≤ 该值自动隐藏（0 = 始终显示）", descEn: "Auto-hides when turn count ≤ this value (0 = always visible)" },
      { name: "maxHeight", type: "string", default: "min(52vh, 320px)", desc: "标记列表最大高度；超出后轨内滚动 + 溢出渐隐 + 当前轮自动跟随", descEn: "Max height of the marker list; overflows into in-rail scrolling + fade-out edges + auto-follow of the current turn" },
      { name: "preview / floating", type: "boolean", default: "true", desc: "悬停预览卡 / 悬浮定位（父级 position: relative）", descEn: "Hover preview card / floating positioning (parent needs position: relative)" },
      { name: "v-model:active-id", type: "string", default: "-", desc: "受控当前轮次 id；不传则由滚动位置自算", descEn: "Controlled current turn id; computed from scroll position when omitted" },
      { name: "@select / @update:activeId", type: "-", default: "-", desc: "选中轮次(id, index) / 当前轮次变化(id)", descEn: "Turn selected (id, index) / current turn changed (id)" },
    ],
  },
  {
    dir: "message-actions", slug: "message-actions", title: "Message Actions / Text", category: "Chat", components: ["VaMessageActions", "VaMessageText"],
    desc: "AI 消息的操作条：复制、再生成、点赞点踩（拒绝附原因输入）、版本切换；MessageText 提供版本交叉淡入。",
    descEn: "Action bar for AI messages: copy, regenerate, thumbs up/down (down offers a reason input), version switching; MessageText provides version crossfade.",
    props: [
      { name: "text", type: "string", default: "-", desc: "复制的内容", descEn: "Content to copy" },
      { name: "versions", type: "number", default: "-", desc: "版本数，≥2 显示切换器", descEn: "Number of versions; shows the switcher when ≥ 2" },
      { name: "v-model:version", type: "number", default: "-", desc: "当前版本下标", descEn: "Current version index" },
      { name: "@copy / @regenerate / @feedback", type: "-", default: "-", desc: "操作回调", descEn: "Action callbacks" },
    ],
  },

  /* ---------- 基础 ---------- */
  {
    dir: "button", slug: "button", title: "Button", category: "基础", components: ["VaButton"],
    desc: "语义按钮：四变体 × 三尺寸，加载态标签微光。",
    descEn: "Semantic button: four variants × three sizes; label shimmers while loading.",
    props: [
      { name: "variant", type: `"primary" | "secondary" | "ghost" | "destructive"`, default: `"primary"`, desc: "语义变体", descEn: "Semantic variant" },
      { name: "size", type: `"sm" | "md" | "lg"`, default: `"md"`, desc: "尺寸", descEn: "Size" },
      { name: "loading", type: "boolean", default: "false", desc: "加载态并阻止点击", descEn: "Loading state; blocks clicks" },
    ],
  },
  {
    dir: "segmented-control", slug: "segmented-control", title: "Segmented Control", category: "基础", components: ["VaSegmentedControl"],
    desc: "分段控件：滑块指示器平滑滑动，完整键盘导航。",
    descEn: "Segmented control: sliding thumb indicator with smooth motion; full keyboard navigation.",
    props: [
      { name: "options", type: "SegmentOption[]", default: "-", desc: "value/label/disabled", descEn: "value/label/disabled" },
      { name: "v-model", type: "string", default: "-", desc: "选中值", descEn: "Selected value" },
      { name: "fullWidth", type: "boolean", default: "false", desc: "等分撑满", descEn: "Evenly fills the full width" },
    ],
  },
  {
    dir: "toaster", slug: "toaster", title: "Toaster", category: "基础", components: ["VaToaster"],
    desc: "全局通知：vaToaster.add() 任意位置发通知，宿主组件渲染堆叠，自动消失可手动关。",
    descEn: "Global notifications: vaToaster.add() fires a notification from anywhere; the host component renders the stack; auto-dismiss with manual close.",
    props: [
      { name: "position", type: `"bottom-right" | "top-center"`, default: `"bottom-right"`, desc: "堆叠位置", descEn: "Stack position" },
      { name: "vaToaster.add()", type: "-", default: "-", desc: "{ title, description?, kind?, duration? }", descEn: "{ title, description?, kind?, duration? }" },
    ],
  },
  {
    dir: "shimmer", slug: "skeleton", title: "Skeleton / Shimmer Text", category: "基础", components: ["VaSkeleton", "VaShimmerText"],
    desc: "骨架屏与微光文字：共享一道柔和扫光。",
    descEn: "Skeleton and shimmer text: share one soft sweeping light.",
    props: [
      { name: "width / height / radius", type: "number | string", default: "-", desc: "尺寸与圆角", descEn: "Size and border radius" },
      { name: "circle", type: "boolean", default: "false", desc: "圆形（头像）", descEn: "Circle (avatar)" },
    ],
  },
  {
    dir: "number-ticker", slug: "number-ticker", title: "Number Ticker", category: "基础", components: ["VaNumberTicker"],
    desc: "里程表数字滚动：进视口从零数起，数值变化每一位独立滚动。",
    descEn: "Odometer number rolling: counts up from zero when entering the viewport; each digit rolls independently on value change.",
    props: [
      { name: "value", type: "number", default: "-", desc: "目标数字", descEn: "Target number" },
      { name: "format", type: "Intl.NumberFormatOptions", default: "-", desc: "如货币/千分位", descEn: "e.g. currency / thousands separator" },
      { name: "duration / delay", type: "number", default: "900 / 0", desc: "滚动时长与延迟", descEn: "Roll duration and delay" },
    ],
  },

  /* ---------- 动效 ---------- */
  {
    dir: "text-reveal", slug: "text-reveal", title: "Text Reveal", category: "动效", components: ["VaTextReveal"],
    desc: "文本入场：逐词/逐字从轻微模糊与位移中浮现，滚动进视口触发。",
    descEn: "Text entrance: emerges word by word or char by char from slight blur and offset; triggered on scroll into view.",
    props: [
      { name: "text", type: "string", default: "-", desc: "文本内容", descEn: "Text content" },
      { name: "by", type: `"word" | "char"`, default: `"word"`, desc: "切分粒度", descEn: "Split granularity" },
      { name: "stagger / duration", type: "number", default: "40 / 600", desc: "间隔与单段时长 ms", descEn: "Stagger and per-segment duration in ms" },
      { name: "as", type: `"span" | "p" | "h1"…"h3"`, default: `"span"`, desc: "渲染标签", descEn: "Rendered tag" },
    ],
  },
  {
    dir: "grid-background", slug: "grid-background", title: "Grid Background", category: "动效", components: ["VaGridBackground"],
    desc: "缓慢漂移的细网格背景，边缘渐隐，可作 Hero 底纹；内容放默认插槽。",
    descEn: "Slow-drifting fine grid background with edge fade-out; works as a hero backdrop; content goes in the default slot.",
    props: [
      { name: "size", type: "number", default: "44", desc: "格子边长 px", descEn: "Cell edge length in px" },
      { name: "speed", type: "number", default: "2.4", desc: "每格漂移秒数，0 静止", descEn: "Seconds per-cell drift; 0 freezes" },
      { name: "direction", type: `"diagonal" | "up" | "down" | "left" | "right"`, default: `"diagonal"`, desc: "漂移方向", descEn: "Drift direction" },
      { name: "fade", type: "number", default: "70", desc: "边缘渐隐强度 %", descEn: "Edge fade intensity in %" },
    ],
  },

  /* ---------- M5 · Agent 客户端刚需 ---------- */
  {
    dir: "code-diff", slug: "code-diff", title: "Code Diff", category: "Agent-Ops", components: ["VaCodeDiff"], deps: ["button"],
    desc: "文件级代码 diff：±行渲染、行内词级高亮、上下文折叠与展开、+N −M 统计、复制新文件——agent 改代码的验收主界面。",
    descEn: "File-level code diff: ± line rendering, inline word-level highlighting, context collapse/expand, +N −M stats, and copy-new-file — the main acceptance surface for agent code changes.",
    props: [
      { name: "oldText / newText", type: "string", default: "-", desc: "旧/新版本全文（LCS 行级 diff）", descEn: "Full old/new text (LCS line-level diff)" },
      { name: "fileName", type: "string", default: "-", desc: "头部文件名（等宽）", descEn: "Header file name (monospace)" },
      { name: "context", type: "number", default: "3", desc: "变更行保留的上下文行数，其余折叠", descEn: "Context lines kept around changed lines; the rest is collapsed" },
      { name: "wordLevel", type: "boolean", default: "true", desc: "配对的 del/add 行内词级高亮", descEn: "Word-level highlighting inside paired del/add lines" },
      { name: "defaultExpandAll", type: "boolean", default: "false", desc: "初始不折叠", descEn: "Initially expanded (no collapsing)" },
      { name: "@copy", type: "-", default: "-", desc: "复制新文件内容", descEn: "Copy the new file content" },
    ],
  },
  {
    dir: "file-tree", slug: "file-tree", title: "File Tree", category: "Agent-Ops", components: ["VaFileTree"],
    desc: "带变更标记的文件树：M/A/D/U 徽章、目录折叠、目录变更计数、完整方向键导航；buildFileTree() 可从扁平 git 变更列表直接建树。",
    descEn: "File tree with change markers: M/A/D/U badges, directory collapsing, per-directory change counts, full arrow-key navigation; buildFileTree() builds a tree directly from a flat git change list.",
    props: [
      { name: "tree", type: "FileNode[]", default: "-", desc: "层级树（path/type/status/children）", descEn: "Hierarchical tree (path/type/status/children)" },
      { name: "defaultExpandDepth", type: "number", default: "1", desc: "初始展开深度", descEn: "Initial expansion depth" },
      { name: "v-model:selected", type: "string", default: "-", desc: "选中文件完整路径", descEn: "Full path of the selected file" },
      { name: "@select / @toggle", type: "-", default: "-", desc: "点击文件 / 目录折叠展开", descEn: "File click / directory collapse-expand" },
    ],
  },
  {
    dir: "terminal-log", slug: "terminal-log", title: "Terminal Log", category: "Agent-Ops", components: ["VaTerminalLog"], deps: ["scroll-follow"],
    desc: "命令输出流：深底终端窗、等宽、ANSI 常用色（含 256/真彩、\\r 进度条重写）、语义行着色、自动滚动（上翻暂停）、行复制。",
    descEn: "Command output stream: dark terminal window, monospace, common ANSI colors (incl. 256/truecolor and \\r progress-bar rewrites), semantic line coloring, auto-scroll (pauses on scroll-up), and line copy.",
    props: [
      { name: "lines", type: `(string | TerminalLine)[]`, default: "-", desc: "输出行；含 ANSI 序列自动解析", descEn: "Output lines; ANSI sequences are parsed automatically" },
      { name: "title", type: "string", default: `"terminal"`, desc: "窗口标题栏", descEn: "Window title bar" },
      { name: "autoScroll", type: "boolean", default: "true", desc: "贴底自动滚动，用户上翻暂停", descEn: "Auto-scroll pinned to bottom; pauses when the user scrolls up" },
      { name: "maxLines", type: "number", default: "1000", desc: "环形上限，超出丢最旧", descEn: "Ring buffer cap; oldest lines are dropped beyond it" },
      { name: "@copy", type: "-", default: "-", desc: "行复制（携带纯文本）", descEn: "Line copy (carries plain text)" },
    ],
  },
  {
    dir: "checkpoint-list", slug: "checkpoint-list", title: "Checkpoint List", category: "Agent-Ops", components: ["VaCheckpointList"], deps: ["button"],
    desc: "检查点/回滚时间线：每步快照摘要与相对时间、当前位标记、diff 预览入口、二次确认的一键恢复（3 秒武器化窗口）。",
    descEn: "Checkpoint/rollback timeline: per-step snapshot summary with relative time, current-position marker, diff preview entry, and double-confirmed one-click restore (3-second undo window).",
    props: [
      { name: "checkpoints", type: "Checkpoint[]", default: "-", desc: "id/label/createdAt/summary/current", descEn: "id/label/createdAt/summary/current" },
      { name: "restoring", type: "string", default: "-", desc: "恢复进行中的检查点 id", descEn: "Id of the checkpoint being restored" },
      { name: "@restore / @preview", type: "-", default: "-", desc: "确认恢复 / 打开 diff 预览", descEn: "Confirm restore / open diff preview" },
    ],
  },
  {
    dir: "comment-thread", slug: "comment-thread", title: "Comment Thread", category: "Chat", components: ["VaCommentThread"], deps: ["checkpoint-list", "button"],
    desc: "评论线程：agent 起草待审条目（采纳/重写/丢弃操作条）、人发评论、首字母头像、⌘/Ctrl+Enter 发布。",
    descEn: "Comment thread: agent-drafted pending items (adopt/rewrite/discard action bar), human comments, initial-letter avatars, and ⌘/Ctrl+Enter to post.",
    props: [
      { name: "comments", type: "CommentItem[]", default: "-", desc: "id/author/text/pending…", descEn: "id/author/text/pending…" },
      { name: "busy", type: "boolean", default: "false", desc: "发布中禁发", descEn: "Disables posting while publishing" },
      { name: "composer", type: "boolean", default: "true", desc: "底部输入框开关", descEn: "Bottom composer toggle" },
      { name: "@submit / @adopt / @rewrite / @discard", type: "-", default: "-", desc: "发布与草稿处理", descEn: "Posting and draft handling" },
    ],
  },
  {
    dir: "usage-meter", slug: "usage-meter", title: "Usage Meter", category: "基础", components: ["VaUsageMeter"], deps: ["button"],
    desc: "用量仪表：多段堆叠条（fast/slow tokens、credits）+ 图例 + 限额预警（默认 80%）/超限态与「管理额度」入口。",
    descEn: "Usage meter: multi-segment stacked bar (fast/slow tokens, credits) + legend + quota warning (default 80%)/over-limit state and a \"manage quota\" entry.",
    props: [
      { name: "segments", type: "UsageSegment[]", default: "-", desc: "label/used/color 多段用量", descEn: "Multi-segment usage (label/used/color)" },
      { name: "limit", type: "number", default: "-", desc: "周期限额（分母）", descEn: "Period quota (denominator)" },
      { name: "unit / period", type: "string", default: "-", desc: "单位与周期文案", descEn: "Unit and period labels" },
      { name: "warnAt", type: "number", default: "0.8", desc: "预警阈值（占比）", descEn: "Warning threshold (ratio)" },
      { name: "@manage", type: "-", default: "-", desc: "预警/超限时的管理入口", descEn: "Manage entry when warning/over-limit" },
    ],
  },
  {
    dir: "command-menu", slug: "command-menu", title: "Command Menu", category: "基础", components: ["VaCommandMenu"],
    desc: "⌘K 命令面板：触发按钮 + 居中对话框，子串过滤、分组渲染、↑↓ 循环高亮、Enter 选中、Esc/遮罩关闭、焦点圈进与恢复。",
    descEn: "⌘K command palette: trigger button + centered dialog, substring filtering, grouped rendering, ↑↓ wrap-around highlight, Enter to select, Esc/mask to close, and focus trap with restore.",
    props: [
      { name: "commands", type: "CommandItem[]", default: "-", desc: "id/label/group/hint/keywords/danger", descEn: "id/label/group/hint/keywords/danger" },
      { name: "v-model:open", type: "boolean", default: "false", desc: "受控开关（含 defaultOpen 哨兵回落）", descEn: "Controlled open state (with defaultOpen sentinel fallback)" },
      { name: "hotkey / triggerLabel", type: "string", default: `"⌘K" / "命令"`, desc: "触发按钮提示", descEn: "Trigger button hints" },
      { name: "@select", type: "-", default: "-", desc: "选中命令项", descEn: "Command item selected" },
    ],
  },
  {
    dir: "dropzone", slug: "dropzone", title: "Dropzone", category: "基础", components: ["VaDropzone"],
    desc: "拖放上传区：拖入高亮（计数防抖）、点击/键盘选择、大小校验拒绝、文件列表带进度条与错误回显、受控列表由宿主驱动。",
    descEn: "Drag-and-drop upload zone: drag-over highlight (debounced counter), click/keyboard selection, size-check rejection, file list with progress bars and error echo; the controlled list is driven by the host.",
    props: [
      { name: "files", type: "DropzoneFile[]", default: "-", desc: "受控列表（progress/status/error 由宿主更新）", descEn: "Controlled list (progress/status/error updated by the host)" },
      { name: "accept / multiple / maxSizeMb", type: "string / boolean / number", default: "- / false / -", desc: "选择约束", descEn: "Selection constraints" },
      { name: "@add / @remove / @reject", type: "-", default: "-", desc: "添加 / 移除 / 超大小拒绝", descEn: "Add / remove / reject oversize" },
    ],
  },

  /* ---------- M6 · 输入·表单·导航·反馈 ---------- */
  {
    dir: "combobox", slug: "combobox", title: "Combobox", category: "基础", components: ["VaCombobox"],
    desc: "可搜索下拉选择：输入过滤、↑↓ 循环高亮、Enter 选中、Esc 关闭；creatable 可把输入创建为新值。",
    descEn: "Searchable dropdown select: type-to-filter, ↑↓ wrap-around highlight, Enter to select, Esc to close; creatable turns input into a new value.",
    props: [
      { name: "options", type: "ComboboxOption[]", default: "-", desc: "value/label/hint/disabled", descEn: "value/label/hint/disabled" },
      { name: "v-model", type: "string", default: "-", desc: "选中值", descEn: "Selected value" },
      { name: "creatable", type: "boolean", default: "false", desc: "允许创建输入中的新值", descEn: "Allows creating a new value from the input" },
      { name: "@create / @select", type: "-", default: "-", desc: "创建新值 / 选中列表项", descEn: "Create new value / select list item" },
    ],
  },
  {
    dir: "select", slug: "select", title: "Select", category: "基础", components: ["VaSelect"], deps: ["popover"],
    desc: "纯选择型下拉（区别于 combobox 的可输入创建）：单选/多选（勾选框 + string[]）/可搜索/可清除，分组渲染（role=group + 组标题），完整键盘导航（↑↓ 跳过 disabled、Home/End、字母首字符跳转、Esc 还原焦点），基于 VaPopover（matchAnchorWidth + bottom-start）。",
    descEn: "Pure selection dropdown (unlike combobox's type-to-create): single/multiple (checkboxes + string[])/searchable/clearable, grouped rendering (role=group + group titles), full keyboard navigation (↑↓ skips disabled, Home/End, first-letter jump, Esc restores focus), built on VaPopover (matchAnchorWidth + bottom-start).",
    props: [
      { name: "options", type: "SelectOption[]", default: "-", desc: "value/label/disabled/group/description", descEn: "value/label/disabled/group/description" },
      { name: "v-model / defaultValue", type: "string | string[]", default: "-", desc: "受控选中值 / 非受控初始值（多选为 string[]）", descEn: "Controlled selected value / uncontrolled initial value (string[] for multiple)" },
      { name: "multiple / searchable / clearable", type: "boolean", default: "false", desc: "多选（勾选框）/ 弹层搜索 / hover 清除按钮", descEn: "Multiple (checkboxes) / in-popup search / hover clear button" },
      { name: "size", type: `"sm" | "md" | "lg"`, default: `"md"`, desc: "尺寸", descEn: "Size" },
      { name: "disabled / invalid / loading", type: "boolean", default: "false", desc: "禁用 / 错误态（红框 + aria-invalid）/ 加载 spinner", descEn: "Disabled / invalid state (red border + aria-invalid) / loading spinner" },
      { name: "placeholder / emptyLabel / label", type: "string", default: `"请选择" / "无匹配项" / -`, desc: "占位 / 无匹配文案 / aria-label", descEn: "Placeholder / no-match text / aria-label" },
      { name: "@update:modelValue / @change / @clear / @visibleChange", type: "-", default: "-", desc: "值同步 / 选中 / 清除 / 弹层开关", descEn: "Value sync / selection / clear / popup toggle" },
      { name: "#option / #empty / #value", type: "-", default: "-", desc: "自定义选项 / 无匹配 / 选中回显插槽", descEn: "Custom option / no-match / selected-display slots" },
    ],
  },
  {
    dir: "input", slug: "input", title: "Input", category: "基础", components: ["VaInput"],
    desc: "单行文本输入：text/password/email/search、可清除（clearable）、只读/禁用/校验失败态（红框 + aria-invalid）、sm/md 尺寸、focus 高亮走 --va-accent。",
    descEn: "Single-line text input: text/password/email/search, clearable, readonly/disabled/invalid states (red border + aria-invalid), sm/md sizes, accent focus ring.",
    props: [
      { name: "v-model", type: "string", default: `""`, desc: "受控值", descEn: "Controlled value" },
      { name: "type / placeholder / maxlength", type: "string / number", default: `"text" / - / -`, desc: "原生属性透传", descEn: "Native passthrough" },
      { name: "clearable / readonly / disabled / invalid", type: "boolean", default: "false", desc: "可清除 / 只读 / 禁用 / 错误态", descEn: "Clearable / readonly / disabled / invalid" },
      { name: "size", type: `"sm" | "md"`, default: `"md"`, desc: "尺寸", descEn: "Size" },
      { name: "@update:modelValue / @input / @change", type: "-", default: "-", desc: "值同步", descEn: "Value sync" },
    ],
  },
  {
    dir: "textarea", slug: "textarea", title: "Textarea", category: "基础", components: ["VaTextarea"],
    desc: "多行文本输入：rows 行数、resize 方向（none/vertical/both）、只读/禁用/校验失败态，与 VaInput 同族主题。",
    descEn: "Multi-line text input: rows, resize direction (none/vertical/both), readonly/disabled/invalid states, same theme family as VaInput.",
    props: [
      { name: "v-model", type: "string", default: `""`, desc: "受控值", descEn: "Controlled value" },
      { name: "rows / resize / maxlength", type: "number / string", default: "3 / vertical / -", desc: "行数 / 拖拽方向 / 原生 maxlength", descEn: "Rows / resize direction / native maxlength" },
      { name: "readonly / disabled / invalid", type: "boolean", default: "false", desc: "只读 / 禁用 / 错误态", descEn: "Readonly / disabled / invalid" },
      { name: "@update:modelValue / @input / @change", type: "-", default: "-", desc: "值同步", descEn: "Value sync" },
    ],
  },
  {
    dir: "radio-group", slug: "radio-group", title: "Radio Group", category: "基础", components: ["VaRadioGroup"], deps: ["select"],
    desc: "单选组：原生 radio + 库内主题（组内 margin:0 修复圈圈与文案错位），纵/横排列，options 与 VaSelect 同形（value/label/disabled）。",
    descEn: "Radio group: native radios themed (in-group margin:0 fixes circle/label misalignment), vertical/horizontal layout, options shaped like VaSelect (value/label/disabled).",
    props: [
      { name: "v-model", type: "string", default: `""`, desc: "受控选中值", descEn: "Controlled selected value" },
      { name: "options", type: "SelectOption[]", default: "-", desc: "value/label/disabled", descEn: "value/label/disabled" },
      { name: "direction", type: `"vertical" | "horizontal"`, default: `"vertical"`, desc: "排列方向", descEn: "Layout direction" },
      { name: "disabled / ariaLabel", type: "boolean / string", default: "false / -", desc: "整组禁用 / aria-label", descEn: "Group disabled / aria-label" },
      { name: "@update:modelValue / @change", type: "-", default: "-", desc: "值同步", descEn: "Value sync" },
    ],
  },
  {
    dir: "transfer", slug: "transfer", title: "Transfer", category: "基础", components: ["VaTransfer"], deps: ["button", "select"],
    desc: "穿梭选择框：双栏（可选/已选）+ 树形分组（父节点三态复选框整组勾选、▸ 展开折叠、组内计数）、左栏搜索、勾选为待移动批量集、中间 »« 移动按钮；options 复用 SelectOption（group 字段分组）。",
    descEn: "Transfer picker: dual panels (available/selected) + grouped tree (parent tri-state checkbox toggles whole group, chevron expand/collapse, group counts), left-panel search, panel checks stage batch moves, middle »« buttons execute; options reuse SelectOption (group field).",
    props: [
      { name: "v-model", type: "string[]", default: "[]", desc: "受控选中集（右栏）", descEn: "Controlled selected values (right panel)" },
      { name: "options", type: "SelectOption[]", default: "[]", desc: "全集（group 字段分组）", descEn: "Full set (group field)" },
      { name: "searchable / disabled", type: "boolean", default: "true / false", desc: "左栏搜索 / 禁用", descEn: "Left-panel search / disabled" },
      { name: "sourceTitle / targetTitle", type: "string", default: "-", desc: "栏标题（缺省走库内 i18n）", descEn: "Panel titles (default: library i18n)" },
      { name: "@update:modelValue", type: "-", default: "-", desc: "选中集同步", descEn: "Selection sync" },
    ],
  },
  {
    dir: "dropdown", slug: "dropdown", title: "Dropdown", category: "基础", components: ["VaDropdown"], deps: ["popover"],
    desc: "动作下拉菜单（三点菜单，区别于 command-menu 命令面板 / filter-menu 多组过滤）：divider 分隔线、group 组标题、shortcut 提示、danger 项红字、checked 项对勾、一层子菜单（→ 展开 / ← 收起，独立浮层不被父菜单裁切）；完整键盘导航（↑↓/Home/End/Enter/Space/Esc 还原焦点/Tab 关闭），click / contextmenu（右键虚拟锚点）/ manual 三种触发。",
    descEn: "Action dropdown menu (three-dot menu; distinct from the command-menu palette / filter-menu multi-group filter): divider lines, group titles, shortcut hints, danger items in red, checked items with a checkmark, one level of submenu (→ expands / ← collapses; its own floating layer is not clipped by the parent menu); full keyboard navigation (↑↓/Home/End/Enter/Space/Esc restores focus/Tab closes); three triggers: click / contextmenu (virtual anchor at the right-click position) / manual.",
    props: [
      { name: "items", type: "DropdownItem[]", default: "-", desc: "id/label/icon/shortcut/disabled/danger/divider/group/checked/children（一层子菜单）", descEn: "id/label/icon/shortcut/disabled/danger/divider/group/checked/children (one level of submenu)" },
      { name: "trigger", type: `"click" | "contextmenu" | "manual"`, default: `"click"`, desc: "触发方式；contextmenu 以右键位置为虚拟锚点", descEn: "Trigger mode; contextmenu uses the right-click position as a virtual anchor" },
      { name: "placement", type: "PopoverPlacement", default: `"bottom-end"`, desc: "浮层方位（默认贴合三点菜单）", descEn: "Popup placement (defaults to fit a three-dot menu)" },
      { name: "v-model:open / defaultOpen", type: "boolean", default: "-", desc: "受控 / 非受控开关", descEn: "Controlled / uncontrolled open state" },
      { name: "triggerLabel / triggerIcon / hideChevron", type: "string / string / boolean", default: `- / "⋮" / false`, desc: "触发器文案（无图标时）/ 图标 / 隐藏箭头", descEn: "Trigger label (when no icon) / icon / hide chevron" },
      { name: "keepOpenOnSelect / disabled", type: "boolean", default: "false", desc: "选中保持打开 / 禁用", descEn: "Stay open on select / disabled" },
      { name: "@select / @update:open / @open / @close", type: "-", default: "-", desc: "选中叶子项 / 开关同步", descEn: "Leaf item selected / open-state sync" },
      { name: "#trigger / #item", type: "-", default: "-", desc: "自定义触发器 / 单项渲染", descEn: "Custom trigger / per-item rendering" },
    ],
  },
  {
    dir: "popover", slug: "popover", title: "Popover", category: "基础", components: ["VaPopover"],
    desc: "浮层原语（Select / Dropdown / Tooltip 共用基座）：useFloating 定位引擎（flip 主方向翻转 + shift 8px 视口边距 + matchAnchorWidth）+ Teleport 到 body + 点击外部/Esc 关闭（栈顶响应）。零依赖，trigger 插槽或外部 anchor 双模式。",
    descEn: "Popover primitive (shared base of Select / Dropdown / Tooltip): useFloating positioning engine (flip on the main axis + shift with 8px viewport margin + matchAnchorWidth) + Teleport to body + outside-click/Esc close (top of stack responds). Zero dependencies; dual modes via trigger slot or external anchor.",
    props: [
      { name: "v-model:open / defaultOpen", type: "boolean", default: "-", desc: "受控 / 非受控开关", descEn: "Controlled / uncontrolled open state" },
      { name: "anchor", type: "HTMLElement | VirtualAnchor | null", default: "-", desc: "外部锚点；缺省用 trigger 插槽包装元素", descEn: "External anchor; defaults to the trigger slot's wrapper element" },
      { name: "placement", type: `"bottom-start" | "bottom" | "bottom-end" | "top-start" | "top" | "top-end" | "right" | "left"`, default: `"bottom-start"`, desc: "初始方位，top/bottom 空间不足自动翻转", descEn: "Initial placement; flips automatically when top/bottom space is insufficient" },
      { name: "offset / matchAnchorWidth", type: "number / boolean", default: "6 / false", desc: "锚点间距 / 浮层 min-width=锚点宽", descEn: "Anchor offset / popup min-width = anchor width" },
      { name: "closeOnOutsideClick / closeOnEscape", type: "boolean", default: "true / true", desc: "外部点击 / Esc（仅栈顶）关闭", descEn: "Close on outside click / Esc (top of stack only)" },
      { name: "disabled / teleportTo", type: "boolean / string | HTMLElement", default: `false / "body"`, desc: "禁用切换 / Teleport 目标", descEn: "Disable toggling / Teleport target" },
      { name: "#trigger({open,toggle}) / #default({close})", type: "-", default: "-", desc: "触发器与浮层内容插槽", descEn: "Trigger and popup-content slots" },
    ],
  },
  {
    dir: "tooltip", slug: "tooltip", title: "Tooltip", category: "基础", components: ["VaTooltip"], deps: ["popover"],
    desc: "轻量文字提示（基于 VaPopover，无交互仅 hover/focus 展示）：delay 延迟打开 + hideDelay 延迟关闭 + Esc 立即关；触发元素自动回填 aria-describedby 指向浮层 id（触发器自带 aria-label 时跳过，避免覆盖）；role=tooltip 且 pointer-events:none 不拦截指针；inverse 默认深底白字随主题自动反转。与既有 title 属性共存时优先用 VaTooltip（title 不可样式化、各浏览器延迟与读屏播报不一致）。",
    descEn: "Lightweight text tooltip (built on VaPopover; non-interactive, shown on hover/focus only): delay to open + hideDelay to close + Esc closes instantly; the trigger element automatically gets aria-describedby pointing at the popup id (skipped when the trigger already has aria-label, to avoid overriding); role=tooltip with pointer-events:none so it never intercepts the pointer; the inverse variant defaults to dark background with light text and auto-inverts with the theme. Prefer VaTooltip over the native title attribute (title is not stylable, and its delay and screen-reader announcement differ across browsers).",
    props: [
      { name: "content", type: "string", default: "-", desc: "提示文案（a11y 必需；与 #content 插槽皆空时不显示）", descEn: "Tooltip text (required for a11y; not shown when both this and the #content slot are empty)" },
      { name: "placement", type: "TooltipPlacement", default: `"top"`, desc: "方位（top/bottom/left/right 及 *-start/*-end；上下空间不足自动翻转）", descEn: "Placement (top/bottom/left/right plus *-start/*-end; flips automatically when vertical space is insufficient)" },
      { name: "delay / hideDelay", type: "number", default: "300 / 80", desc: "hover/focus 打开延迟 / 移出关闭延迟 ms（Esc 与外部点击立即关）", descEn: "Open delay on hover/focus / close delay on leave in ms (Esc and outside click close instantly)" },
      { name: "maxWidth / variant", type: `number / "default" | "inverse"`, default: `280 / "inverse"`, desc: "提示泡最大宽度 px / 视觉变体", descEn: "Max tooltip width in px / visual variant" },
      { name: "disabled", type: "boolean", default: "false", desc: "禁用后不再打开；打开中置 true 立即收起", descEn: "No longer opens when disabled; setting true while open closes it immediately" },
      { name: "@show / @hide", type: "-", default: "-", desc: "实际显示 / 关闭回调", descEn: "Actually shown / hidden callbacks" },
      { name: "#default / #content", type: "-", default: "-", desc: "触发器（应可聚焦）/ 自定义提示内容", descEn: "Trigger (should be focusable) / custom tooltip content" },
    ],
  },
  {
    dir: "dialog", slug: "dialog", title: "Dialog", category: "基础", components: ["VaDialog"],
    desc: "模态弹窗原语：useFocusTrap 焦点陷阱（Tab 循环 + 焦点恢复）+ 模块级堆叠栈（Esc/遮罩仅栈顶响应）+ body 滚动锁计数器（叠开不提前解锁、补偿滚动条宽度防抖动）+ 进出场动画（opacity/scale，尊重 prefers-reduced-motion）+ 完整 ARIA（role=dialog / aria-modal / labelledby·describedby 自动关联）。destroyOnClose=false 时退出动画后仅 visibility 隐藏不卸载。",
    descEn: "Modal dialog primitive: useFocusTrap focus trap (Tab cycling + focus restore) + module-level stacking (Esc/mask respond at the top of stack only) + body scroll-lock counter (stacked opens don't unlock early; scrollbar width compensation prevents jitter) + enter/exit animations (opacity/scale, respecting prefers-reduced-motion) + full ARIA (role=dialog / aria-modal / labelledby·describedby auto-association). With destroyOnClose=false, content is only visibility-hidden after the exit animation, not unmounted.",
    props: [
      { name: "v-model:open / defaultOpen", type: "boolean", default: "-", desc: "受控 / 非受控开关", descEn: "Controlled / uncontrolled open state" },
      { name: "title / description / ariaLabel", type: "string", default: "-", desc: "标题（自动 aria-labelledby）/ 描述 / 无标题时必填的 aria-label（缺省警告）", descEn: "Title (auto aria-labelledby) / description / aria-label required when there is no title (warns when missing)" },
      { name: "role", type: `"dialog" | "alertdialog"`, default: `"dialog"`, desc: "语义角色；危险操作确认用 alertdialog（读屏立即播报）", descEn: "Semantic role; use alertdialog for dangerous confirmations (screen readers announce it immediately)" },
      { name: "size", type: `"sm" | "md" | "lg" | "full"`, default: `"md"`, desc: "尺寸（full 占满视口留 16px 边距）", descEn: "Size (full fills the viewport with a 16px margin)" },
      { name: "closable / maskClosable / closeOnEscape", type: "boolean", default: "true", desc: "右上角关闭按钮 / 点遮罩 / Esc（后两者仅栈顶响应）", descEn: "Top-right close button / mask click / Esc (the latter two respond at the top of stack only)" },
      { name: "lockScroll / destroyOnClose", type: "boolean", default: "true / false", desc: "body 滚动锁（计数器）/ 关闭动画后卸载内容", descEn: "Body scroll lock (counter) / unmount content after the close animation" },
      { name: "initialFocus / teleportTo", type: "string | HTMLElement | null / string | HTMLElement", default: `null / "body"`, desc: "初始焦点（选择器或元素，缺省聚焦首个可聚焦元素）/ Teleport 目标", descEn: "Initial focus (selector or element; defaults to the first focusable element) / Teleport target" },
      { name: "@update:open / @close / @opened / @closed", type: "-", default: "-", desc: "开关同步 / 请求关闭 / 进出场动画结束", descEn: "Open-state sync / close requested / enter & exit animations finished" },
      { name: "#default / #header / #title / #footer", type: "-", default: "-", desc: "主体 / 头部整块 / 标题内容 / 底部操作区（均带 {close}）", descEn: "Body / whole header / title content / footer actions (all expose {close})" },
    ],
  },
  {
    dir: "confirm", slug: "confirm", title: "Confirm", category: "基础", components: ["VaConfirmHost"], deps: ["dialog", "button"],
    desc: "命令式确认框：await vaConfirm() 返回 Promise<boolean>，宿主 VaConfirmHost 渲染（基于 VaDialog，role=alertdialog）；tone=danger/warning 时确认按钮危险配色且初始聚焦取消（安全默认），requireText 需逐字输入才可确认，checkboxLabel 勾选态经 vaConfirm.details 返回；并发调用按队列串行，closeAll() 一键拒绝；无宿主时开发期警告并 fail-closed 返回 false。",
    descEn: "Imperative confirm box: await vaConfirm() returns Promise<boolean>; the host VaConfirmHost renders it (built on VaDialog, role=alertdialog). With tone=danger/warning the confirm button uses danger colors and initial focus lands on cancel (safe default); requireText demands exact typed input to confirm; the checkbox state of checkboxLabel is returned via vaConfirm.details. Concurrent calls are serialized in a queue; closeAll() rejects all at once; without a host it warns in development and fails closed by returning false.",
    props: [
      { name: "title / description", type: "string", default: "-", desc: "标题（兼作可访问名）/ 补充说明", descEn: "Title (also the accessible name) / additional description" },
      { name: "confirmText / cancelText", type: "string", default: `"确认" / "取消"`, desc: "按钮文案", descEn: "Button labels" },
      { name: "tone", type: `"default" | "danger" | "warning"`, default: `"default"`, desc: "语气：danger/warning 用危险配色并初始聚焦取消按钮", descEn: "Tone: danger/warning use danger colors and focus the cancel button initially" },
      { name: "icon", type: "boolean", default: "false", desc: "标题前置语气图标", descEn: "Tone icon before the title" },
      { name: "requireText", type: "string", default: "-", desc: "开启手输确认：输入需逐字匹配，否则确认按钮 disabled", descEn: "Typed confirmation: input must match exactly, otherwise the confirm button stays disabled" },
      { name: "checkboxLabel", type: "string", default: "-", desc: "可选勾选项；勾选态经 vaConfirm.details.checked 返回", descEn: "Optional checkbox; its state is returned via vaConfirm.details.checked" },
      { name: "vaConfirm.details", type: "{ ok, checked } | null", default: "-", desc: "最近一次确认结果（Promise 只返回 ok）", descEn: "Result of the latest confirmation (the Promise only resolves ok)" },
      { name: "vaConfirm.closeAll()", type: "-", default: "-", desc: "拒绝全部待确认项并关闭当前弹窗（均 resolve false）", descEn: "Rejects all pending confirms and closes the current dialog (all resolve false)" },
    ],
  },
  {
    dir: "filter-menu", slug: "filter-menu", title: "Filter Menu", category: "基础", components: ["VaFilterMenu"], deps: ["button"],
    desc: "过滤条件下拉：checkbox 多选组 + radio 单选组，触发按钮带激活计数徽章，一键清除全部。",
    descEn: "Filter dropdown: checkbox multi-select groups + radio single-select groups; the trigger button carries an active-count badge; one-click clear all.",
    props: [
      { name: "groups", type: "FilterGroup[]", default: "-", desc: "id/label/type/options 过滤组", descEn: "Filter groups (id/label/type/options)" },
      { name: "v-model", type: "FilterValue", default: "{}", desc: "Record<groupId, string[] | string>", descEn: "Record<groupId, string[] | string>" },
      { name: "@clear", type: "-", default: "-", desc: "清除全部", descEn: "Clear all" },
    ],
  },
  {
    dir: "otp-input", slug: "otp-input", title: "OTP Input", category: "基础", components: ["VaOtpInput"],
    desc: "验证码格子输入：自动跳格与选中、退格回退、整段粘贴分发、方向键移动、填满回调。",
    descEn: "OTP cell input: auto-advance and selection, backspace retreat, whole-string paste distribution, arrow-key movement, and filled callback.",
    props: [
      { name: "v-model", type: "string", default: `""`, desc: "验证码字符串", descEn: "OTP string" },
      { name: "length", type: "number", default: "6", desc: "格子数", descEn: "Number of cells" },
      { name: "@complete", type: "-", default: "-", desc: "全部填满时触发", descEn: "Fired when all cells are filled" },
    ],
  },
  {
    dir: "profile-menu", slug: "profile-menu", title: "Profile Menu", category: "基础", components: ["VaProfileMenu"],
    desc: "头像账户菜单：首字母色块头像、未读徽标、用户信息头 + 菜单列表（danger 项）、Esc/外部点击关闭。",
    descEn: "Avatar account menu: initial-letter color avatar, unread badge, user-info header + menu list (danger items), closes on Esc/outside click.",
    props: [
      { name: "name / email / avatar", type: "string", default: "-", desc: "账户信息", descEn: "Account info" },
      { name: "items", type: "ProfileMenuItem[]", default: "-", desc: "菜单项（danger 标红）", descEn: "Menu items (danger shown in red)" },
      { name: "@select", type: "-", default: "-", desc: "点击菜单项", descEn: "Menu item clicked" },
    ],
  },
  {
    dir: "stepper-form", slug: "stepper-form", title: "Stepper Form", category: "表单", components: ["VaStepperForm"], deps: ["progress-tracker", "button"],
    desc: "分步表单壳：步骤条 + 每步具名插槽（#step-{id}）+ 上一步/下一步导航，nextDisabled 承接宿主校验，最后一步转提交。",
    descEn: "Stepper form shell: step bar + a named slot per step (#step-{id}) + back/next navigation; nextDisabled accepts host validation; the last step turns into submit.",
    props: [
      { name: "steps", type: "StepperStep[]", default: "-", desc: "id/title/description", descEn: "id/title/description" },
      { name: "v-model:step", type: "number", default: "0", desc: "当前步下标（哨兵受控）", descEn: "Current step index (sentinel-controlled)" },
      { name: "nextDisabled / submitting", type: "boolean", default: "false", desc: "校验未过 / 提交中", descEn: "Validation failed / submitting" },
      { name: "@next / @back / @submit", type: "-", default: "-", desc: "流程回调", descEn: "Flow callbacks" },
    ],
  },
  {
    dir: "progress-tracker", slug: "progress-tracker", title: "Progress Tracker", category: "基础", components: ["VaProgressTracker"],
    desc: "步骤进度条（横/竖）：done/current/pending/error 四态节点 + 完成段连线填充，点击节点回调。",
    descEn: "Step progress bar (horizontal/vertical): done/current/pending/error four-state nodes + completed-segment line fill, with node click callback.",
    props: [
      { name: "steps", type: "TrackerStep[]", default: "-", desc: "label/status（缺省按 current 推断）", descEn: "label/status (inferred from current when omitted)" },
      { name: "current", type: "number", default: "0", desc: "当前步下标", descEn: "Current step index" },
      { name: "orientation", type: `"horizontal" | "vertical"`, default: `"horizontal"`, desc: "方向", descEn: "Orientation" },
    ],
  },
  {
    dir: "setup-guide", slug: "setup-guide", title: "Setup Guide", category: "表单", components: ["VaSetupGuide"], deps: ["button"],
    desc: "上手引导清单：逐项完成/跳过（optional 步骤）、进度计数、全部就绪收尾提示，完成时触发 allDone。",
    descEn: "Onboarding checklist: complete/skip per item (optional steps), progress counter, all-ready closing note; fires allDone when finished.",
    props: [
      { name: "steps", type: "SetupStep[]", default: "-", desc: "id/title/description/status/optional", descEn: "id/title/description/status/optional" },
      { name: "@complete / @skip / @allDone", type: "-", default: "-", desc: "步骤处理回调", descEn: "Step handling callbacks" },
    ],
  },
  {
    dir: "smart-recommendation", slug: "smart-recommendation", title: "Smart Recommendation", category: "反馈", components: ["VaSmartRecommendation"], deps: ["button"],
    desc: "agent 建议卡：标题 + 理由 + 收益标签 + 主/次操作按钮，可关闭忽略。",
    descEn: "Agent recommendation card: title + rationale + benefit label + primary/secondary action buttons; dismissible.",
    props: [
      { name: "title / description / impact", type: "string", default: "-", desc: "建议内容与收益标签", descEn: "Recommendation content and benefit label" },
      { name: "actions", type: "RecommendationAction[]", default: "-", desc: "id/label/primary", descEn: "id/label/primary" },
      { name: "@action / @dismiss", type: "-", default: "-", desc: "操作 / 忽略", descEn: "Action / dismiss" },
    ],
  },
  {
    dir: "capability-card", slug: "capability-card", title: "Capability Card", category: "反馈", components: ["VaCapabilityCard"],
    desc: "能力级别概念卡：L{n} 徽标 + 描述 + 协议事件/涉及组件双列清单，用于渐进式 agent 搭建说明。",
    descEn: "Capability-level concept card: L{n} badge + description + two-column lists of protocol events/involved components, for explaining progressive agent building.",
    props: [
      { name: "level", type: "number", default: "-", desc: "级别徽标（L0–L4）", descEn: "Level badge (L0–L4)" },
      { name: "name", type: "string", default: "-", desc: "级别名", descEn: "Level name" },
      { name: "events", type: "string[]", default: "-", desc: "引入的协议事件", descEn: "Protocol events introduced" },
      { name: "components", type: "string[]", default: "-", desc: "涉及组件", descEn: "Components involved" },
      { name: "@dismiss", type: "-", default: "-", desc: "dismissible 时可关闭", descEn: "Closable when dismissible" },
    ],
  },
  {
    dir: "prompt-library", slug: "prompt-library", title: "Prompt Library", category: "表单", components: ["VaPromptLibrary"], deps: ["button"],
    desc: "提示词库：搜索（标题/正文/标签）+ 分类 tab + 卡片网格 + 使用按钮。",
    descEn: "Prompt library: search (title/body/tags) + category tabs + card grid + use button.",
    props: [
      { name: "prompts", type: "PromptItem[]", default: "-", desc: "id/title/body/category/tags", descEn: "id/title/body/category/tags" },
      { name: "query", type: "string", default: "内部维护", desc: "受控搜索词", descEn: "Controlled search query" },
      { name: "@use", type: "-", default: "-", desc: "点击使用（携带完整条目）", descEn: "Use clicked (carries the full item)" },
    ],
  },
  {
    dir: "date-range-picker", slug: "date-range-picker", title: "Date Range Picker", category: "表单", components: ["VaDateRangePicker"], deps: ["button"],
    desc: "日期范围选择：双月日历（周一起始、零依赖手写）、两次点击选范围（反向自动交换）、悬停预览区间、今天/7天/30天预设。",
    descEn: "Date range picker: dual-month calendar (weeks start Monday; hand-written, zero dependencies), two clicks to pick a range (reversed order auto-swapped), hover range preview, and today/7-day/30-day presets.",
    props: [
      { name: "v-model:start / v-model:end", type: "number", default: "-", desc: "当日 00:00 本地时区 ms", descEn: "00:00 local-time ms of the day" },
      { name: "presets", type: "DateRangePreset[]", default: "今天/7天/30天", desc: "自定义预设（from/to 天偏移）", descEn: "Custom presets (from/to day offsets)" },
      { name: "months", type: "1 | 2", default: "2", desc: "单月紧凑/双月", descEn: "Single compact month / dual months" },
      { name: "@change", type: "-", default: "-", desc: "完整范围确定", descEn: "Full range settled" },
    ],
  },
  {
    dir: "integration", slug: "integration", title: "Integration Picker / Settings", category: "表单", components: ["VaIntegrationPicker", "VaIntegrationSettings"], deps: ["button"],
    desc: "集成对接两件套：Picker 是服务卡片网格（已连接态、点击切换）；Settings 是配置面板（开关 + API key 等字段 + 保存/断开）。",
    descEn: "Integration pairing set: Picker is a service-card grid (connected state, click to toggle); Settings is a config panel (switch + fields like API key + save/disconnect).",
    props: [
      { name: "items", type: "IntegrationItem[]", default: "-", desc: "Picker：服务列表", descEn: "Picker: service list" },
      { name: "v-model:enabled / v-model:values", type: "boolean / Record", default: "-", desc: "Settings：开关与表单值", descEn: "Settings: switch and form values" },
      { name: "fields", type: "IntegrationField[]", default: "-", desc: "Settings：label/secret/required/error", descEn: "Settings: label/secret/required/error" },
      { name: "@toggle / @save / @disconnect", type: "-", default: "-", desc: "连接切换 / 保存 / 断开", descEn: "Connection toggle / save / disconnect" },
    ],
  },
  {
    dir: "skills-panel", slug: "skills-panel", title: "Skills Panel", category: "Blocks", components: ["VaSkillsPanel"],
    desc: "技能管理面板：合并目录列表（来源徽标：项目/用户/内置）+ 名称/描述搜索过滤 + 行内启停开关；文件级禁用（disable-model-invocation）锁定态展示。数据经 props 注入、启停经 @toggle 由宿主编排持久化。",
    descEn: "Skills management panel: merged catalog list (source badges: project/user/built-in) + name/description search filter + inline enable switches; file-level disabled (disable-model-invocation) shown as locked. Data is injected via props; toggles are persisted by the host via @toggle.",
    props: [
      { name: "skills", type: "SkillItem[]", default: "-", desc: "技能合并目录：name/description/source/fileDisabled/enabled", descEn: "Merged skills catalog: name/description/source/fileDisabled/enabled" },
      { name: "loading", type: "boolean", default: "false", desc: "首次拉取中", descEn: "Initial fetch in progress" },
      { name: "loadError", type: "string", default: "\"\"", desc: "拉取失败提示", descEn: "Fetch failure message" },
      { name: "workspaceName", type: "string", default: "\"\"", desc: "目录作用域提示的工作区名；空=仅全局层", descEn: "Workspace name for catalog-scope hint; empty = global layer only" },
      { name: "@toggle", type: "-", default: "-", desc: "切换启停（宿主编排持久化；下一轮生效语义由宿主提示）", descEn: "Toggle enable/disable (the host orchestrates persistence and hints the takes-effect-next-turn semantics)" },
    ],
  },
  {
    dir: "notification-stack", slug: "notification-stack", title: "Notification Stack", category: "反馈", components: ["VaNotificationStack"], deps: ["checkpoint-list"],
    desc: "通知中心列表：未读徽标与未读点、语义 icon（info/success/warning/danger/agent）、相对时间、单条/全部已读。",
    descEn: "Notification center list: unread badge and dots, semantic icons (info/success/warning/danger/agent), relative time, mark one/all as read.",
    props: [
      { name: "notifications", type: "NotificationItem[]", default: "-", desc: "id/title/body/kind/unread/createdAt", descEn: "id/title/body/kind/unread/createdAt" },
      { name: "@open / @read / @allRead", type: "-", default: "-", desc: "打开 / 标记已读", descEn: "Open / mark as read" },
    ],
  },
  {
    dir: "tips-panel", slug: "tips-panel", title: "Tips Panel", category: "反馈", components: ["VaTipsPanel"],
    desc: "使用技巧面板：高亮小卡承载 1-N 条 tip，单条可关闭。",
    descEn: "Tips panel: highlighted cards holding 1-N tips; each dismissible.",
    props: [
      { name: "tips", type: "TipItem[]", default: "-", desc: "id/title/body", descEn: "id/title/body" },
      { name: "dismissible", type: "boolean", default: "false", desc: "显示单条关闭按钮", descEn: "Show a per-tip close button" },
      { name: "@dismiss", type: "-", default: "-", desc: "关闭某条", descEn: "Close a tip" },
    ],
  },
  {
    dir: "reaction-bar", slug: "reaction-bar", title: "Reaction Bar", category: "反馈", components: ["VaReactionBar"],
    desc: "emoji 快速反馈条：aria-pressed 切换态、计数徽章、按下微缩动效（reduced-motion 降级）。",
    descEn: "Emoji quick-reaction bar: aria-pressed toggle state, count badges, press shrink animation (degrades under reduced-motion).",
    props: [
      { name: "reactions", type: "ReactionItem[]", default: "-", desc: "id/emoji/label/count/active", descEn: "id/emoji/label/count/active" },
      { name: "@toggle", type: "-", default: "-", desc: "携带目标态", descEn: "Carries the target state" },
    ],
  },
  {
    dir: "change-summary", slug: "change-summary", title: "Change Summary", category: "Agent-Ops", components: ["VaChangeSummary"], deps: ["file-tree"],
    desc: "agent 一轮工作摘要卡：N 文件 +adds −dels、耗时与工具调用次数、逐文件行（M/A/D 徽章 + 增删计数），可折叠长列表。",
    descEn: "Summary card for one agent work round: N files +adds −dels, duration and tool-call count, per-file rows (M/A/D badges + add/del counts), collapsible for long lists.",
    props: [
      { name: "files", type: "SummaryFile[]", default: "-", desc: "path/status/additions/deletions", descEn: "path/status/additions/deletions" },
      { name: "duration / toolCalls", type: "number", default: "-", desc: "耗时 ms / 工具调用次数", descEn: "Duration in ms / tool-call count" },
      { name: "maxFiles", type: "number", default: "-", desc: "超出折叠（展开按钮）", descEn: "Collapsed beyond this count (expand button)" },
      { name: "@openFile", type: "-", default: "-", desc: "点击文件行（联动 CodeDiff）", descEn: "File row clicked (links to CodeDiff)" },
    ],
  },

  /* ---------- M7 · 数据图表 ---------- */
  {
    dir: "kpi-chart", slug: "kpi-chart", title: "KPI Chart", category: "图表", components: ["VaKpiChart"],
    desc: "指标卡 + sparkline：手写 SVG 折线（中点平滑/面积渐变/描线入场），环比涨跌徽章（invertDelta 适配错误率类「跌=好」），aria 摘要。",
    descEn: "Metric card + sparkline: hand-written SVG line (midpoint smoothing / area gradient / stroke-draw entrance), delta badge (invertDelta fits error-rate-style \"down = good\"), aria summary.",
    props: [
      { name: "label / value / series", type: "string / number / number[]", default: "-", desc: "指标名、当前值、趋势序列", descEn: "Metric name, current value, trend series" },
      { name: "delta / deltaLabel", type: "number / string", default: "-", desc: "环比小数（0.12=+12%）与参照文案", descEn: "Delta as a decimal (0.12 = +12%) and reference label" },
      { name: "invertDelta", type: "boolean", default: "false", desc: "下跌视为好（错误率场景）", descEn: "Treat a decrease as good (error-rate scenarios)" },
      { name: "width / height / color", type: "number / number / string", default: "120 / 36 / accent", desc: "sparkline 尺寸与线色", descEn: "Sparkline size and line color" },
    ],
  },
  {
    dir: "breakdown-chart", slug: "breakdown-chart", title: "Breakdown Chart", category: "图表", components: ["VaBreakdownChart"],
    desc: "横向分布条：按值降序、色板/自定义色、barScale 按最大项或总量、maxRows 折叠「其他」、行可点选。",
    descEn: "Horizontal distribution bars: sorted descending by value, palette/custom colors, barScale against the max item or the total, maxRows folds into \"Other\", rows are clickable.",
    props: [
      { name: "items", type: "BreakdownItem[]", default: "-", desc: "label/value/color", descEn: "label/value/color" },
      { name: "total / unit", type: "number / string", default: "求和 / -", desc: "分母与单位", descEn: "Denominator and unit" },
      { name: "barScale", type: `"max" | "total"`, default: `"max"`, desc: "条长基准", descEn: "Bar-length baseline" },
      { name: "maxRows", type: "number", default: "-", desc: "超出折叠为「其他」", descEn: "Folds beyond this into \"Other\"" },
      { name: "@select", type: "-", default: "-", desc: "点击行", descEn: "Row clicked" },
    ],
  },
  {
    dir: "compact-breakdown", slug: "compact-breakdown", title: "Compact Breakdown", category: "图表", components: ["VaCompactBreakdown"],
    desc: "单行堆叠占比条 + 内联图例：一行放下的迷你分布（嵌入卡片头、表格行内）。",
    descEn: "Single-line stacked ratio bar + inline legend: a mini distribution that fits in one row (embeds in card headers, table rows).",
    props: [
      { name: "segments", type: "CompactSegment[]", default: "-", desc: "label/value/color", descEn: "label/value/color" },
      { name: "total / height", type: "number / number", default: "求和 / 8", desc: "分母与条高 px", descEn: "Denominator and bar height in px" },
      { name: "legend", type: "boolean", default: "true", desc: "内联图例开关", descEn: "Inline legend toggle" },
    ],
  },
  {
    dir: "metric-chart", slug: "metric-chart", title: "Metric Chart", category: "图表", components: ["VaMetricChart"],
    desc: "时序指标图：纯 SVG 折线/柱状两种形态，标题与单位内联展示，适合埋点/业务指标的趋势呈现。",
    descEn: "Time-series metric chart: pure SVG in line or bar form, title and unit inline; suited to trends of telemetry/business metrics.",
    props: [
      { name: "title", type: "string", default: "-", desc: "图表标题", descEn: "Chart title" },
      { name: "chartType", type: `"line" | "bar"`, default: `"line"`, desc: "图表形态", descEn: "Chart form" },
      { name: "unit", type: "string", default: "-", desc: "数值单位", descEn: "Value unit" },
      { name: "series", type: "MetricSeriesItem[]", default: "-", desc: "数据序列（label/value）", descEn: "Data series (label/value)" },
    ],
  },
  {
    dir: "experiment-card", slug: "experiment-card", title: "Experiment Card", category: "图表", components: ["VaExperimentCard"], deps: ["button"],
    desc: "A/B 实验对比卡：变体并列（胜者描边 + ✓）、置信度条与结论（未达显著给「继续观察」）、running 态实时时长 + 结束/重开。",
    descEn: "A/B experiment comparison card: variants side by side (winner outlined + ✓), confidence bar and conclusion (\"keep observing\" below significance), live duration while running + stop/reopen.",
    props: [
      { name: "variants", type: "ExperimentVariant[]", default: "-", desc: "id/name/value/format/delta/winner", descEn: "id/name/value/format/delta/winner" },
      { name: "metric / status", type: `string / "running"|"success"|"error"`, default: `- / "running"`, desc: "对比指标与状态", descEn: "Compared metric and status" },
      { name: "confidence / confidenceThreshold", type: "number / number", default: "- / 0.95", desc: "置信度与显著阈值", descEn: "Confidence and significance threshold" },
      { name: "@stop / @reopen", type: "-", default: "-", desc: "结束 / 重新开始", descEn: "Stop / restart" },
    ],
  },
  {
    dir: "ai-answer", slug: "ai-answer", title: "AI Answer", category: "图表", components: ["VaAiAnswer"],
    desc: "带来源引用的回答卡：正文 [n] 标记渲染为可点击上标角标（无对应来源原样保留）、来源列表（序号 + 标题 + 出处）、流式光标。",
    descEn: "Answer card with source citations: [n] markers in the body render as clickable superscript badges (kept as-is without a matching source), a source list (number + title + origin), and a streaming cursor.",
    props: [
      { name: "answer", type: "string", default: "-", desc: "回答正文，支持 [1] 引用标记", descEn: "Answer body; supports [1] citation markers" },
      { name: "sources", type: "AnswerSource[]", default: "-", desc: "id/title/url/origin", descEn: "id/title/url/origin" },
      { name: "question / streaming", type: "string / boolean", default: "- / false", desc: "问题小字 / 流式光标", descEn: "Question subtext / streaming cursor" },
      { name: "@source", type: "-", default: "-", desc: "点击角标或来源行", descEn: "Badge or source row clicked" },
    ],
  },

  /* ---------- M7 · 动效补齐 ---------- */
  {
    dir: "tilt-card", slug: "tilt-card", title: "Tilt Card", category: "动效", components: ["VaTiltCard"],
    desc: "3D 倾斜卡：指针驱动 rotateX/Y（可调最大角与透视）、可选跟随光斑与悬停微放大；reduced-motion 与触屏自动静态。",
    descEn: "3D tilt card: pointer-driven rotateX/Y (adjustable max angle and perspective), optional pointer-tracking glare and hover zoom; auto-static under reduced-motion and touch.",
    props: [
      { name: "maxTilt / perspective", type: "number / number", default: "8 / 600", desc: "最大倾角度数与透视距离", descEn: "Max tilt degrees and perspective distance" },
      { name: "glare / glareOpacity", type: "boolean / number", default: "false / 0.18", desc: "跟随光斑", descEn: "Pointer-tracking glare" },
      { name: "zoom", type: "boolean", default: "false", desc: "悬停 scale(1.02)", descEn: "Hover scale(1.02)" },
    ],
  },
  {
    dir: "blur-crossfade", slug: "blur-crossfade", title: "Blur Crossfade", category: "动效", components: ["VaBlurCrossfade"],
    desc: "内容切换的模糊交叉过渡：target 变化时新内容 blur-in + 上浮；可调时长/模糊半径/位移；reduced-motion 只留淡入。",
    descEn: "Blurry crossfade for content switching: on target change, new content blurs in + rises; adjustable duration/blur radius/offset; reduced-motion keeps only the fade.",
    props: [
      { name: "target", type: "string | number", default: "-", desc: "切换键，变化即重播", descEn: "Switch key; replays on change" },
      { name: "duration / blur / rise", type: "number", default: "300 / 8 / 8", desc: "毫秒 / 模糊 px / 上浮 px", descEn: "Milliseconds / blur px / rise px" },
    ],
  },
  {
    dir: "gradient", slug: "gradient", title: "Gradient Floor / Text", category: "动效", components: ["VaGradientFloor", "VaGradientText"],
    desc: "装饰两件：Floor 是页面底部双色光晕（呼吸动画，绝对定位铺底）；Text 是 background-clip 渐变文字（可缓慢流动）。",
    descEn: "Decorative pair: Floor is a two-color glow at the page bottom (breathing animation, absolutely positioned at the base); Text is background-clip gradient text (can flow slowly).",
    props: [
      { name: "color / color2 / opacity / height", type: "string / string / number / number", default: "accent / info / 0.5 / 320", desc: "Floor：双色/不透明度/高度", descEn: "Floor: two colors / opacity / height" },
      { name: "breathing", type: "boolean", default: "true", desc: "Floor：呼吸动画", descEn: "Floor: breathing animation" },
      { name: "text / from / to / angle / animated", type: "string / … / boolean", default: "- / accent / info / 120 / false", desc: "Text：内容与渐变", descEn: "Text: content and gradient" },
    ],
  },

  /* ---------- 光影渐变原语（TASK-109） ---------- */
  {
    dir: "spotlight-card", slug: "spotlight-card", title: "Spotlight Card", category: "动效", components: ["VaSpotlightCard"],
    desc: "聚光卡（VaTiltCard 静态版）：accent 发光描边 + 舞台级深投影 + hover 指针光斑（复用 useSpotlight）；触屏与 reduced-motion 自动静态，静态发光保留；暗色下可配 --va-stage-raised 舞台抬升面。",
    descEn: "Spotlight card (static VaTiltCard): accent glowing border + stage-grade deep shadow + hover pointer spotlight (reuses useSpotlight); auto-static on touch and reduced-motion while keeping the static glow; pair with --va-stage-raised raised stage surface in dark mode.",
    props: [
      { name: "glow", type: "boolean", default: "true", desc: "accent 发光描边（--va-glow-accent，静态样式非动画）", descEn: "Accent glowing border (--va-glow-accent; static style, not animated)" },
      { name: "spot", type: "boolean", default: "true", desc: "指针光斑（hover 点亮；hover:none / reduced-motion / SSR 自动关闭）", descEn: "Pointer spotlight (lights on hover; auto-off for hover:none / reduced-motion / SSR)" },
      { name: "elevation", type: "number", default: "4", desc: "投影档位 1-4（--va-shadow-N）", descEn: "Shadow level 1-4 (--va-shadow-N)" },
    ],
  },
  {
    dir: "scrim-edge", slug: "scrim-edge", title: "Scrim Edge", category: "动效", components: ["VaScrimEdge"],
    desc: "边缘渐变 scrim 原语：bottom/top/left/right 四向线性渐隐遮罩，叠在卡片/媒体封面上（父级需 relative）；颜色缺省取 --va-scrim 遮罩色（亮暗自适应），纯 CSS 无动画。",
    descEn: "Edge-gradient scrim primitive: linear fade masks in four directions (bottom/top/left/right), layered over cards/media covers (parent needs relative); color defaults to the --va-scrim mask color (light/dark adaptive); pure CSS, no animation.",
    props: [
      { name: "direction", type: `"bottom" | "top" | "left" | "right"`, default: `"bottom"`, desc: "渐变依附边", descEn: "Edge the gradient attaches to" },
      { name: "scrimColor", type: "string", default: "var(--va-scrim)", desc: "scrim 颜色（CSS 色）", descEn: "Scrim color (CSS color)" },
      { name: "height", type: "number", default: "72", desc: "厚度 px（bottom/top 为高，left/right 为宽）", descEn: "Thickness in px (height for bottom/top, width for left/right)" },
      { name: "stops", type: "[number, number]", default: "[0, 100]", desc: "全色起点 / 全透明终点（%）", descEn: "Full-color start / fully-transparent end (%)" },
    ],
  },
  {
    dir: "gradient-border", slug: "gradient-border", title: "Gradient Border", category: "动效", components: ["VaGradientBorder"],
    desc: "渐变边框原语：static 双色渐变描边（padding-box/border-box 双背景）；running 态 conic 光环慢速旋转（Agent Ops「运行中」语义，speed 缺省走 --va-dur-loop）；reduced-motion 光环静止降级静态渐变。",
    descEn: "Gradient border primitive: static two-color gradient border (padding-box/border-box dual backgrounds); a slowly rotating conic halo in running state (Agent Ops \"running\" semantics; speed defaults to --va-dur-loop); under reduced-motion the halo freezes and degrades to the static gradient.",
    props: [
      { name: "variant", type: `"static" | "running"`, default: `"static"`, desc: "静态描边 / 运行中光环", descEn: "Static border / running halo" },
      { name: "from / to", type: "string", default: "accent 渐变端点", desc: "渐变起止色（--va-grad-accent-from/-to）", descEn: "Gradient start/end colors (--va-grad-accent-from/-to)" },
      { name: "width", type: "number", default: "1", desc: "边框宽度 px", descEn: "Border width in px" },
      { name: "speed", type: "string | number", default: "var(--va-dur-loop, 1.8s)", desc: "running 光环周期（CSS 时长或毫秒）", descEn: "Running halo period (CSS duration or milliseconds)" },
    ],
  },

  /* ---------- M7 · Screens 精选 ---------- */
  {
    dir: "app-shell", slug: "app-shell", title: "App Shell", category: "Screens", components: ["VaAppShell"],
    desc: "应用外壳：品牌侧栏 + 导航（徽标/禁用/哨兵受控）+ 顶栏与主区插槽；窄屏自动抽屉化（scrim + 汉堡）。",
    descEn: "App shell: brand sidebar + navigation (badges/disabled/sentinel-controlled) + topbar and main-area slots; auto-drawer on narrow screens (scrim + hamburger).",
    props: [
      { name: "brand / nav", type: "string / NavItem[]", default: `"Vuagent" / -`, desc: "品牌与导航项", descEn: "Brand and nav items" },
      { name: "v-model:active", type: "string", default: "-", desc: "当前导航项", descEn: "Current nav item" },
      { name: "v-model:sidebar-open", type: "boolean", default: "false", desc: "窄屏抽屉态", descEn: "Narrow-screen drawer state" },
      { name: "#topbar / #sidebar-foot / default", type: "-", default: "-", desc: "顶栏/侧栏尾/主内容插槽", descEn: "Topbar / sidebar-foot / main-content slots" },
    ],
  },
  {
    dir: "message-stream", slug: "message-stream", title: "Message Stream", category: "Screens", components: ["VaMessageStream"],
    deps: ["markdown", "thought-box", "user-bubble", "scroll-follow"],
    desc: "消息流渲染面（块模型进 → 完整消息流出）：用户气泡/思考折叠框/markdown/组件块/流式指示器/中止徽标/钉底跟随 + 插槽化扩展面（#user-bubble/#thought/#component/#actions/#abort-badge/#streaming-indicator + messageAttrs + isPinned expose）——console 级自建数据域宿主经插槽注入领域 chrome 全量复用；一站式场景用 Agent Chat（缺省零插槽零影响）。",
    descEn: "Message-stream rendering surface (block model in → full message flow out): user bubbles / collapsible thought box / markdown / component blocks / streaming indicator / abort badge / pin-to-bottom following + a slot-based extension surface (#user-bubble/#thought/#component/#actions/#abort-badge/#streaming-indicator + messageAttrs + isPinned expose) — console-grade hosts with their own data domain inject domain chrome via slots and reuse everything; for one-stop scenarios use Agent Chat (zero slots, zero impact by default).",
    props: [
      { name: "messages", type: "ChatMessage[]", default: "-", desc: "块模型消息（thought/text/component）", descEn: "Block-model messages (thought/text/component)" },
      { name: "isStreaming / abortedReason", type: "boolean / string", default: "-", desc: "流式态与中止归因", descEn: "Streaming state and abort reason" },
      { name: "onSubmitAction / ask", type: "callback", default: "-", desc: "交互信封回传 / 驱动对话（L0 卡）", descEn: "Interactive envelope return / drive the conversation (L0 cards)" },
      { name: "components / features / showUnregistered", type: "-", default: "全量", desc: "接入策略与特性开关", descEn: "Mounting policy and feature switches" },
      { name: "#empty / maxHeight", type: "-", default: "-", desc: "空态插槽与高度", descEn: "Empty-state slot and height" },
    ],
  },
  {
    dir: "agent-chat", slug: "agent-chat", title: "Agent Chat", category: "Screens", components: ["VaAgentChat"],
    deps: ["composer", "markdown", "thought-box", "user-bubble"],
    desc: "一站式对话挂载点（内联 runtime）：流式正文/思考链、工具卡片与 HITL 审批表单（registry 查表 + 信封回传内建）、会话切换与钉底跟随——宿主注册组件/工具后挂载即可，渲染零处理。",
    descEn: "One-stop conversation mount point (inline runtime): streaming body/thought chain, tool cards and HITL approval forms (registry lookup + built-in envelope return), session switching and pin-to-bottom following — mount after the host registers components/tools; zero rendering work.",
    props: [
      { name: "apiBaseUrl / sessionId", type: "string", default: "-", desc: "服务地址；sessionId 响应式变更即清屏换会话", descEn: "Service URL; a reactive sessionId change clears the screen and switches sessions" },
      { name: "greeting", type: "string", default: "-", desc: "首挂载/会话切换的问候种子", descEn: "Greeting seed on first mount / session switch" },
      { name: "sendOptions", type: "SendMessageOptions", default: "-", desc: "每轮透传（permission/mode/safety）", descEn: "Per-turn pass-through (permission/mode/safety)" },
      { name: "components", type: "{ allow?/deny?/onBlocked? }", default: "全量", desc: "内置组件接入策略（per-instance 渲染闸）", descEn: "Built-in component mounting policy (per-instance render gate)" },
      { name: "features", type: "{ thought/abortedBadge/streamingIndicator }", default: "全开", desc: "内建特性开关", descEn: "Built-in feature switches" },
      { name: "composerless / maxHeight / title / placeholder", type: "-", default: "-", desc: "布局与文案", descEn: "Layout and copy" },
      { name: "#composer / #empty / #stream-foot", type: "-", default: "-", desc: "输入区/空态/流尾部插槽覆盖", descEn: "Composer / empty-state / stream-foot slot overrides" },
      { name: "@event / @suspension / @error", type: "-", default: "-", desc: "runtime 事件透传（联动/遥测挂钩）", descEn: "Runtime event pass-through (linkage/telemetry hooks)" },
      { name: "expose ask/clear/chat", type: "-", default: "-", desc: "编程驱动与逃逸舱", descEn: "Programmatic driving and escape hatch" },
    ],
  },
  {
    dir: "agent-run", slug: "agent-run", title: "Agent Run", category: "Screens", components: ["VaAgentRun"],
    desc: "运行页骨架：头部（状态徽章 + 耗时 + actions 插槽）+ 三栏（计划 | 执行流 | 上下文），窄屏自动降栏；内容全插槽注入。",
    descEn: "Run page skeleton: header (status badge + duration + actions slot) + three columns (plan | execution flow | context), auto-stacking on narrow screens; all content injected via slots.",
    props: [
      { name: "status / statusLabel / duration", type: `"running"|"success"|"error" / string / number`, default: "- / - / -", desc: "运行状态与耗时 ms", descEn: "Run status and duration in ms" },
      { name: "compact", type: "boolean", default: "false", desc: "单栏顺排", descEn: "Single-column stacking" },
      { name: "#plan / default / #aside / #actions", type: "-", default: "-", desc: "三栏与操作区插槽", descEn: "Three-column and action-area slots" },
    ],
  },
  {
    dir: "onboarding", slug: "onboarding", title: "Onboarding", category: "Screens", components: ["VaOnboarding"], deps: ["button"],
    desc: "上手引导页：居中 hero（品牌徽标 + 大标题 + 主/次 CTA）+ 步骤区插槽（放 SetupGuide 等）。",
    descEn: "Onboarding page: centered hero (brand badge + headline + primary/secondary CTA) + steps-area slot (for SetupGuide etc.).",
    props: [
      { name: "title / subtitle", type: "string / string", default: "- / -", desc: "主副标题", descEn: "Title and subtitle" },
      { name: "ctaLabel / secondaryCtaLabel", type: "string / string", default: `"开始使用" / -`, desc: "CTA 文案", descEn: "CTA labels" },
      { name: "@cta / @secondaryCta", type: "-", default: "-", desc: "CTA 回调", descEn: "CTA callbacks" },
    ],
  },
  {
    dir: "settings-billing", slug: "settings-billing", title: "Settings / Billing", category: "Screens", components: ["VaSettingsBilling"], deps: ["button"],
    desc: "设置/账单页：左侧设置导航（哨兵受控）+ 用量插槽 + 套餐卡网格（当前/推荐态、特性清单、切换回调）。",
    descEn: "Settings/billing page: left settings nav (sentinel-controlled) + usage slot + plan-card grid (current/recommended states, feature list, switch callback).",
    props: [
      { name: "nav / v-model:active", type: `NavItem[] / string`, default: "- / -", desc: "设置导航", descEn: "Settings navigation" },
      { name: "plans", type: "BillingPlan[]", default: "-", desc: "name/price/features/current/recommended", descEn: "name/price/features/current/recommended" },
      { name: "@choosePlan", type: "-", default: "-", desc: "切换套餐", descEn: "Switch plan" },
      { name: "#usage / #plans / default", type: "-", default: "-", desc: "用量/自定义套餐/更多内容插槽", descEn: "Usage / custom-plans / more-content slots" },
    ],
  },

  /* ---------- M7 · Blocks / Illustrations 精选 ---------- */
  {
    dir: "task-board", slug: "task-board", title: "Task Board", category: "Blocks", components: ["VaTaskBoard"],
    desc: "任务看板：列 × 卡片（优先级色点、负责人首字母、角标 meta），列计数自动、卡片哨兵受控选中。",
    descEn: "Task board: columns × cards (priority color dot, assignee initial, corner meta), automatic column counts, sentinel-controlled card selection.",
    props: [
      { name: "columns / tasks", type: "BoardColumn[] / BoardTask[]", default: "-", desc: "列与任务（columnId 关联）", descEn: "Columns and tasks (linked by columnId)" },
      { name: "v-model:selected", type: "string", default: "-", desc: "选中任务 id", descEn: "Selected task id" },
      { name: "@open", type: "-", default: "-", desc: "点击卡片（携带任务）", descEn: "Card clicked (carries the task)" },
    ],
  },
  {
    dir: "workspace-blocks", slug: "workspace-blocks", title: "Pricing Plans / AI Workspace", category: "Blocks", components: ["VaPricingPlans", "VaAIWorkspace"], deps: ["file-tree", "button"],
    desc: "Blocks 两件：PricingPlans 定价卡组（推荐/当前态 + 特性清单 + CTA）；AIWorkspace 文件栏 + 预览区双栏工作块（M/A/D 徽标、选中联动、作用域插槽传当前文件）。",
    descEn: "Two blocks: PricingPlans pricing-card set (recommended/current states + feature list + CTA); AIWorkspace dual-pane work block with file rail + preview area (M/A/D badges, selection linkage, scoped slot passing the current file).",
    props: [
      { name: "tiers", type: "PricingTier[]", default: "-", desc: "PricingPlans：套餐档", descEn: "PricingPlans: pricing tiers" },
      { name: "@choose", type: "-", default: "-", desc: "PricingPlans：选择套餐", descEn: "PricingPlans: choose a tier" },
      { name: "files / v-model:selected", type: "WorkspaceFile[] / string", default: "- / 首个", desc: "Workspace：文件与选中", descEn: "Workspace: files and selection" },
      { name: "#default（作用域 file）", type: "-", default: "-", desc: "Workspace：预览区内容", descEn: "Workspace: preview-area content" },
    ],
  },
  {
    dir: "illustrations", slug: "illustrations", title: "Voice Orb / Agent Team / Model Wheel", category: "Illustrations", components: ["VaVoiceOrb", "VaAgentTeam", "VaModelWheel"],
    desc: "插画三件：VoiceOrb 语音球（idle/listening/speaking 三态波纹与声浪）；AgentTeam 环形悬浮徽标阵；ModelWheel 模型轮盘（缓慢自转）。纯装饰、reduced-motion 全降级。",
    descEn: "Three illustrations: VoiceOrb voice orb (idle/listening/speaking ripple and sound-wave states); AgentTeam floating badge ring; ModelWheel model wheel (slow spin). Purely decorative; fully degrade under reduced-motion.",
    props: [
      { name: "state", type: `"idle" | "listening" | "speaking"`, default: `"idle"`, desc: "VoiceOrb：语音状态", descEn: "VoiceOrb: voice state" },
      { name: "size / color", type: "number / string", default: "96 / accent", desc: "VoiceOrb：尺寸与主色", descEn: "VoiceOrb: size and primary color" },
      { name: "agents / models", type: "Array<{id,name}>", default: "-", desc: "Team/Wheel：徽标名单", descEn: "Team/Wheel: badge roster" },
      { name: "floating / spinning", type: "boolean / boolean", default: "true / true", desc: "Team 悬浮 / Wheel 自转", descEn: "Team floating / Wheel spinning" },
    ],
  },
  {
    dir: "form", slug: "form", title: "Form", category: "Agent-Ops", components: ["VaForm"], deps: ["button", "select"],
    desc: "L2 值采集表单卡（ui_form）：六型字段（text/textarea/number/boolean/select/date）、必填星标、敏感字段密码态与显隐切换、单位后缀、server 422 fieldErrors 就地回显（用户修正后重提，§4.2 重填闭环）。resultSchema 由 fields 派生（deriveFormResultSchema，模型不允许自行声明）。",
    descEn: "L2 value-collection form card (ui_form): six field types (text/textarea/number/boolean/select/date), required asterisks, password state with show/hide toggle for sensitive fields, unit suffixes, and in-place echo of server 422 fieldErrors (resubmit after user fixes; §4.2 refill loop). resultSchema is derived from fields (deriveFormResultSchema; the model may not declare it itself).",
    props: [
      { name: "title / description", type: "string / string", default: "-", desc: "表单标题 / 为什么需要这些信息", descEn: "Form title / why this information is needed" },
      { name: "fields", type: "FormFieldItem[]", default: "-", desc: "字段定义（key/label/type/required/default/options/unit/secret/placeholder）", descEn: "Field definitions (key/label/type/required/default/options/unit/secret/placeholder)" },
      { name: "fieldErrors", type: "Record<string, string>", default: "-", desc: "server 422 回填的逐字段错误", descEn: "Per-field errors backfilled from server 422" },
      { name: "disabled / loading", type: "boolean / boolean", default: "false / false", desc: "非 executing 态禁用整表 / 提交中", descEn: "Disable the whole form outside the executing state / submitting" },
      { name: "@submit", type: "(values, editedFields) => void", default: "-", desc: "提交：类型收敛后的值集合 + 用户亲自修改的字段 key", descEn: "Submit: type-normalized value set + keys of fields the user personally edited" },
      { name: "@cancel", type: "()", default: "-", desc: "取消（cancel 信封：一等公民而非错误）", descEn: "Cancel (cancel envelope: a first-class outcome, not an error)" },
    ],
  },
  {
    dir: "option-picker", slug: "option-picker", title: "Option Picker", category: "Agent-Ops", components: ["VaOptionPicker"], deps: ["button"],
    desc: "L2 方案拍板卡（ui_option_picker，0.9.0）：单选/多选选项卡片，recommended 推荐徽标与逐项 description 展开；selected 恒为 id 数组（单选长度 1，语义归一）。resultSchema 由 options 派生（anyOf 枚举与 label 回映同体，模型不允许自行声明）。422 fieldErrors 就地回显。",
    descEn: "L2 decision card (ui_option_picker, 0.9.0): single/multiple-choice option cards with a recommended badge and per-option expandable description; selected is always an id array (length 1 for single choice — unified semantics). resultSchema is derived from options (anyOf enum with label mirrored back; the model may not declare it itself). 422 fieldErrors echoed in place.",
    props: [
      { name: "title / description", type: "string / string", default: "-", desc: "选择器标题 / 决策背景说明", descEn: "Picker title / decision background" },
      { name: "options", type: "{id,label,description?,recommended?}[]", default: "[]", desc: "选项列表（2-12 个）", descEn: "Option list (2-12 items)" },
      { name: "multiple", type: "boolean", default: "false", desc: "多选开关", descEn: "Multiple-selection toggle" },
      { name: "fieldErrors", type: "{path,message}[]", default: "-", desc: "server 422 回显", descEn: "server 422 echo" },
      { name: "@submit", type: "(selected: string[]) => void", default: "-", desc: "提交选中的选项 id 数组", descEn: "Submit the selected option id array" },
      { name: "@cancel", type: "() => void", default: "-", desc: "取消", descEn: "Cancel" },
    ],
  },
  {
    dir: "data-table", slug: "data-table", title: "Data Table", category: "Agent-Ops", components: ["VaDataTable"], deps: ["button", "select"],
    desc: "L2 结构化行采集卡（ui_data_table，0.9.0）：可增删行表格，四型列（text/number/boolean/select），预填初始行与行数边界（minRows/maxRows）。resultSchema 的 values=行对象数组按 columns 派生；422 fieldErrors 就地回显（humanizePath 行级定位）。",
    descEn: "L2 structured row-collection card (ui_data_table, 0.9.0): table with add/remove rows, four column types (text/number/boolean/select), prefilled initial rows and row-count bounds (minRows/maxRows). resultSchema's values = row-object array derived from columns; 422 fieldErrors echoed in place (humanizePath row-level locating).",
    props: [
      { name: "title / description", type: "string / string", default: "-", desc: "表格标题 / 采集背景说明", descEn: "Table title / collection background" },
      { name: "columns", type: "{key,label,type?,required?,options?}[]", default: "[]", desc: "列定义（1-12 列）", descEn: "Column definitions (1-12 columns)" },
      { name: "rows", type: "Row[]", default: "[]", desc: "预填初始行", descEn: "Prefilled initial rows" },
      { name: "minRows / maxRows", type: "number", default: "0 / 50", desc: "行数边界", descEn: "Row-count bounds" },
      { name: "fieldErrors", type: "{path,message}[]", default: "-", desc: "server 422 回显（行级定位）", descEn: "server 422 echo (row-level locating)" },
      { name: "@submit", type: "(values: Row[]) => void", default: "-", desc: "提交行对象数组", descEn: "Submit the row-object array" },
      { name: "@cancel", type: "() => void", default: "-", desc: "取消", descEn: "Cancel" },
    ],
  },
];
