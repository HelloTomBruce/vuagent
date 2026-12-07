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
 *
 * @typedef {object} ComponentMeta
 * @property {string} dir
 * @property {string} slug
 * @property {string} title
 * @property {string} category
 * @property {string} desc
 * @property {string[]} components
 * @property {string[]} [deps]
 * @property {ComponentPropMeta[]} props
 *
 * @typedef {object} CategoryMeta
 * @property {string} id
 * @property {string} label
 * @property {string} hint
 */

/**
 * 分类目录（展示壳与 docs 站共用的唯一口径）：
 * id 用于 URL（/c/:id），label 与组件条目的 category 字段严格相等。
 * @type {CategoryMeta[]}
 */
export const categories = [
  { id: "agent-ops", label: "Agent-Ops", hint: "运行时操作层：计划、审批、工具链、上下文与变更审阅" },
  { id: "chat", label: "Chat", hint: "对话：轮次、流式输出、输入框、模型与会话管理" },
  { id: "basics", label: "基础", hint: "原子控件：按钮、选择、浮层、对话框、反馈原语" },
  { id: "forms", label: "表单", hint: "分步表单、日期区间、提示词资产与集成引导" },
  { id: "feedback", label: "反馈", hint: "通知、建议、能力卡与轻量交互反馈" },
  { id: "charts", label: "图表", hint: "零依赖 SVG 指标卡、趋势图与实验结论" },
  { id: "screens", label: "Screens", hint: "开箱即用的整屏界面：工作台、会话、运行、设置" },
  { id: "blocks", label: "Blocks", hint: "可嵌入业务系统的组合区块" },
  { id: "illustrations", label: "Illustrations", hint: "纯 CSS/SVG 插画" },
  { id: "motion", label: "动效", hint: "文字浮现、渐变、倾斜、遮罩与光效" },
];

/** @type {ComponentMeta[]} */
export const components = [
  /* ---------- Agent-Ops 旗舰 ---------- */
  {
    dir: "trajectory", slug: "trajectory", title: "Trajectory", category: "Agent-Ops", components: ["VaTrajectory"],
    desc: "轨迹视图（dsh 形态）：时长/轮次/调用指标条 + 输入/模型/工具三泳道时间线 + 扁平事件台账（角色彩签、第N轮分组、工具 args→result、搜索）。",
    props: [
      { name: "events", type: "TrajEvent[]", default: "-", desc: "lane/role/title/detail/result/at/endAt/turn" },
      { name: "ledgerMaxHeight", type: "number", default: "-", desc: "台账区最大高度" },
      { name: "@toggle", type: "-", default: "-", desc: "展开/收起某行" },
    ],
  },
  {
    dir: "context-view", slug: "context-view", title: "Context View", category: "Agent-Ops", components: ["VaContextView"], deps: ["context-window"],
    desc: "上下文审视面：水位带 + 系统提示/工具/历史/其他四组清单 + 主从详情，回答“窗口里到底装了什么”。",
    props: [
      { name: "meter", type: "ContextMeter", default: "-", desc: "水位组：parts / capacity / used? / budget? / remaining? / usedSource?（主数字口径自报出处）" },
      { name: "inventory", type: "ContextInventory", default: "-", desc: "清单组：groups（四组）/ truncated? / systemDrift?（系统提示口径漂移）" },
      { name: "selection", type: "ContextSelection", default: "{}", desc: "选中组：selectedId / detail / detailLoading（正文由父层按需拉取回填）" },
      { name: "loading / error", type: "boolean / string | null", default: "false / null", desc: "读取中占位；失败原因（优先于空态渲染，不把 404/500 显示成「没有历史」）" },
      { name: "running / samplingStep", type: "boolean / number | null", default: "false / null", desc: "执行中水位脉冲，并如实标注「采样自第 N 步」" },
      { name: "compacting / emptyReason", type: `boolean / "no_history" | "no_session"`, default: "false / -", desc: "压缩中格子收缩动画；空态成因（无历史快照 / 未选会话）分开说" },
      { name: "@select / @retry / @compact", type: "-", default: "-", desc: "选中行变化（null = 清空）/ 失败重试 / 压缩对话（透传水位带按钮）" },
      { name: "@copy-item / @copy-system-prompt / @export / @locate-turn", type: "-", default: "-", desc: "复制单项正文 / 复制完整系统提示 / 导出快照 / 在轨迹中定位轮次" },
    ],
  },
  {
    dir: "tool-call", slug: "tool-call", title: "Tool Call / Group", category: "Agent-Ops", components: ["VaToolCallCard", "VaToolCallGroup"],
    desc: "agent 的一次工具调用：实时秒表、失败自动展开并给出重试；Group 自动汇总多张卡。",
    props: [
      { name: "name", type: "string", default: "-", desc: "工具名，等宽展示" },
      { name: "status", type: `"running" | "success" | "error"`, default: "-", desc: "调用状态" },
      { name: "args / result", type: "unknown", default: "-", desc: "对象自动美化，JSON 字符串自动解析" },
      { name: "startedAt / duration", type: "number", default: "-", desc: "开始时间戳 / 最终耗时 ms" },
      { name: "error", type: "string", default: "-", desc: "错误信息 + 重试按钮" },
      { name: "v-model:open", type: "boolean", default: "false", desc: "展开状态；失败会自动展开" },
    ],
  },
  {
    dir: "agent-plan", slug: "agent-plan", title: "Agent Plan", category: "Agent-Ops", components: ["VaAgentPlan"], deps: ["button"],
    desc: "执行计划：编辑态可重命名/排序/增删，运行态逐项计时打勾、失败可重试；collaborative 协作态（L3）支持步骤编辑发 patch 增量、「确认计划/放弃」终态收口与 server 422 fieldErrors 就地回显。",
    props: [
      { name: "steps", type: "PlanStep[]", default: "-", desc: "步骤（id/title/detail/status/startedAt/duration）" },
      { name: "editable", type: "boolean", default: "false", desc: "审阅编辑模式" },
      { name: "collaborative", type: "boolean", default: "false", desc: "L3 协作态：编辑发 patch 增量（不唤醒模型）、底部渲染确认/放弃终态出口" },
      { name: "fieldErrors", type: "Record<string, string>", default: "-", desc: "server 422 回填的逐字段错误（重填闭环）" },
      { name: "@update:steps", type: "-", default: "-", desc: "编辑后的完整步骤数组（协作态发射 patch 信封）" },
      { name: "@retry", type: "-", default: "-", desc: "点击失败步骤的重试（协作态发射 submit{retryStepId}）" },
      { name: "@confirm / @cancel", type: "-", default: "-", desc: "协作终态：确认（submit 空值，server 合并 patch）/ 放弃（cancel 信封）" },
    ],
  },
  {
    dir: "approval-card", slug: "approval-card", title: "Approval Card", category: "Agent-Ops", components: ["VaApprovalCard"],
    desc: "审批门：风险徽章 + 命令预览 + 倒计时自动拒绝（悬停/聚焦暂停）+ alertdialog 初始聚焦与 aria-modal；快捷键安全默认 Enter/Esc 均拒绝，approveShortcut 开启后 Enter 才批准，决策后 morph 成结果行。",
    props: [
      { name: "title", type: "string", default: "-", desc: "请求文案" },
      { name: "detail", type: "string", default: "-", desc: "补充说明" },
      { name: "risk", type: `"low" | "medium" | "high"`, default: `"medium"`, desc: "风险等级徽章" },
      { name: "preview", type: "string", default: "-", desc: "命令/代码预览" },
      { name: "confirmLabel", type: "string", default: `"批准"`, desc: "批准按钮文案" },
      { name: "denyLabel", type: "string", default: `"拒绝"`, desc: "拒绝按钮文案" },
      { name: "countdown", type: "number", default: "-", desc: "秒数，到 0 自动拒绝" },
      { name: "shortcuts", type: "boolean", default: "true", desc: "显示快捷键提示（缺省 Enter/Esc 均拒绝）" },
      { name: "approveShortcut", type: "boolean", default: "false", desc: "显式开启后 Enter=批准；缺省 Enter 与 Esc 均为拒绝（安全默认）" },
      { name: "status", type: `"approved" | "denied" | "pending"`, default: "-", desc: "外部受控决策状态（持久化恢复）" },
      { name: "reason", type: "string", default: "-", desc: "外部传入决策原因（超时或驳回说明）" },
      { name: "collapsible", type: "boolean", default: "true", desc: "是否支持折叠展开" },
      { name: "defaultCollapsed", type: "boolean", default: "-", desc: "默认折叠；不传时已决策默认折叠、未决策默认展开" },
      { name: "@approve / @deny", type: "-", default: "-", desc: "决策回调（deny 带原因）" },
    ],
  },
  {
    dir: "decision-inbox", slug: "decision-inbox", title: "Decision Inbox", category: "Agent-Ops", components: ["VaDecisionInbox"],
    desc: "业务决策收件箱：每条两个答案，选完确认并折叠离开列表。",
    props: [
      { name: "decisions", type: "Decision[]", default: "-", desc: "id/title/detail/primary/secondary/collapsed" },
      { name: "@decide", type: "-", default: "-", desc: "回调（决策与所选答案）" },
    ],
  },
  {
    dir: "agent-inbox", slug: "agent-inbox", title: "Agent Inbox", category: "Agent-Ops", components: ["VaAgentInbox"],
    desc: "后台任务收件箱：过滤 tab 带计数、live 时钟、行展开看步骤与操作，排序变化平滑滑动。",
    props: [
      { name: "tasks", type: "AgentTask[]", default: "-", desc: "queued/running/waiting/done/error" },
      { name: "@open / @retry / @cancel", type: "-", default: "-", desc: "行内操作" },
    ],
  },
  {
    dir: "context-window", slug: "context-window", title: "Context Window", category: "Agent-Ops", components: ["VaContextWindow"],
    desc: "上下文可视化：按 token 占比的格子场，悬停点亮、文件可移除、压缩对话时历史微光收缩。",
    props: [
      { name: "parts", type: "ContextPart[]", default: "-", desc: "id/label/tokens/kind(system|file|history|tools)" },
      { name: "capacity", type: "number", default: "-", desc: "容量 tokens，如 128_000" },
      { name: "compacting", type: "boolean", default: "false", desc: "压缩动画进行中" },
      { name: "@remove / @compact", type: "-", default: "-", desc: "移除文件 / 请求压缩" },
    ],
  },
  {
    dir: "inline-diff", slug: "inline-diff", title: "Inline Diff", category: "Agent-Ops", components: ["VaInlineDiff"],
    desc: "AI 文案修改逐词接受/拒绝：CJK 逐字分词的零依赖 diff、撤销栈、全部决断后应用。",
    props: [
      { name: "original / revised", type: "string", default: "-", desc: "原文与修改稿" },
      { name: "@apply", type: "-", default: "-", desc: "全部决断后回调，携带合成文本" },
    ],
  },
  {
    dir: "memory-panel", slug: "memory-panel", title: "Memory Panel", category: "Agent-Ops", components: ["VaMemoryPanel"],
    desc: "助手记忆面板：分类过滤、就地编辑、暂停/遗忘（带撤销托盘）、总开关。",
    props: [
      { name: "memories", type: "MemoryItem[]", default: "-", desc: "id/text/category/paused" },
      { name: "v-model:enabled", type: "boolean", default: "true", desc: "记忆总开关" },
      { name: "@edit / @pause / @forget / @restore", type: "-", default: "-", desc: "数据操作回调" },
    ],
  },

  /* ---------- Chat 配套 ---------- */
  {
    dir: "thinking-loader", slug: "thinking-loader", title: "Thinking Loader", category: "Chat", components: ["VaThinkingLoader"],
    desc: "思考态加载器：阶段轮播 + 微光标签；完成后转为对勾与用时。",
    props: [
      { name: "phases", type: "string[]", default: `["思考中", …]`, desc: "轮播的阶段文案" },
      { name: "interval", type: "number", default: "1600", desc: "每阶段毫秒数" },
      { name: "done / doneLabel", type: "boolean / string", default: "-", desc: "完成态" },
    ],
  },
  {
    dir: "dock", slug: "dock", title: "Dock", category: "Chat", components: ["VaDock"],
    desc: "右侧面板停靠容器：tab 胶囊条 + ≤2 分屏（分隔条可拖 20-80%）+ 全屏 + 折叠，面板内容由宿主经作用域插槽注入。",
    props: [
      { name: "panes", type: "DockPaneState[]", default: "-", desc: "1-2 个 pane（tabs + activeId），受控" },
      { name: "ratio", type: "number", default: "0.55", desc: "分屏分隔位置 0.2-0.8" },
      { name: "fullscreenPane", type: "number | null", default: "null", desc: "全屏 pane 下标" },
      { name: "#pane", type: "-", default: "-", desc: "作用域插槽（pane-index / tab-id），宿主渲染面板内容" },
      { name: "@select/@close/@add/@split/@unsplit/@fullscreen/@resize/@collapse", type: "-", default: "-", desc: "停靠操作回调" },
    ],
  },
  {
    dir: "queue-dock", slug: "queue-dock", title: "Queue Dock", category: "Chat", components: ["VaQueueDock"],
    desc: "排队消息 dock：运行中入队的消息逐条展示，支持插队（zap 置顶）、行内编辑、移除。",
    props: [
      { name: "items", type: "QueueItem[]", default: "-", desc: "id/text" },
      { name: "disabled", type: "boolean", default: "false", desc: "审批接管期禁操作" },
      { name: "@sendNow / @edit / @remove", type: "-", default: "-", desc: "插队 / 行内编辑 / 移除（按下标）" },
    ],
  },
  {
    dir: "conversation-header", slug: "conversation-header", title: "Conversation Header", category: "Chat", components: ["VaConversationHeader"],
    desc: "会话头：标题行内重命名 + 视图 tabs（聊天/轨迹）+ 运行中/待审批状态徽标。",
    props: [
      { name: "title", type: "string", default: "''", desc: "会话标题（空显示未命名）" },
      { name: "running / elapsedLabel", type: "boolean / string", default: "false / ''", desc: "运行中徽标与计时" },
      { name: "waitingApproval", type: "boolean", default: "false", desc: "待审批红标" },
      { name: "views / activeView", type: "HeaderView[] / string", default: "[聊天]", desc: "视图 tabs" },
      { name: "@update:activeView / @rename", type: "-", default: "-", desc: "视图切换 / 重命名提交" },
    ],
  },
  {
    dir: "empty-hero", slug: "empty-hero", title: "Empty Hero", category: "Chat", components: ["VaEmptyHero"],
    desc: "空会话引导：工作区卡片点击即建会话，虚线卡触发新建工作区。",
    props: [
      { name: "workspaces", type: "HeroWorkspace[]", default: "[]", desc: "id/name/path" },
      { name: "creating", type: "boolean", default: "false", desc: "创建中禁用" },
      { name: "@createSession / @createWorkspace", type: "-", default: "-", desc: "选卡建会话 / 新建工作区" },
    ],
  },
  {
    dir: "composer", slug: "composer", title: "Composer", category: "Chat", components: ["VaComposer"], deps: ["model-picker"],
    desc: "任务输入框：自动增高、Enter 发送（Shift+Enter 换行、中文输入法安全）、可插入模型选择等前缀。",
    props: [
      { name: "v-model:text", type: "string", default: `""`, desc: "输入内容" },
      { name: "placeholder", type: "string", default: `"给 agent 一个任务…"`, desc: "占位文案" },
      { name: "busy", type: "boolean", default: "false", desc: "运行中禁发" },
      { name: "@send", type: "-", default: "-", desc: "携带文本" },
    ],
  },
  {
    dir: "model-picker", slug: "model-picker", title: "Model Picker", category: "Chat", components: ["VaModelPicker"],
    desc: "模型选择菜单：触发按钮 + 键盘可导航的下拉列表。",
    props: [
      { name: "models", type: "ModelItem[]", default: "内置主流模型", desc: "id/name/tag" },
      { name: "v-model:selected", type: "string", default: "-", desc: "选中模型 id" },
    ],
  },
  {
    dir: "session-manager", slug: "session-manager", title: "Session Manager", category: "Chat", components: ["VaSessionManager"],
    desc: "会话管理下拉：活跃/归档分组、新建、行内重命名、归档恢复与二次确认删除。",
    props: [
      { name: "sessions", type: "SessionItem[]", default: "-", desc: "id/title/createdAt/updatedAt/archived" },
      { name: "activeId", type: "string", default: "-", desc: "当前会话" },
      { name: "@select/@create/@rename/@archive/@remove", type: "-", default: "-", desc: "生命周期回调（删除已二次确认）" },
    ],
  },
  {
    dir: "session-tree", slug: "session-tree", title: "Session List", category: "Chat", components: ["VaSessionTree"],
    desc: "会话侧栏：工作区为平铺分组标题（无树形折叠）、会话一列排开，支持行内重命名/归档恢复/删除二次确认（confirmMode 可交由宿主模态确认）；footer 插槽承载底部操作区。",
    props: [
      { name: "workspaces", type: "TreeWorkspace[]", default: "-", desc: "工作区分组标题（平铺）" },
      { name: "sessions", type: "TreeSession[]", default: "-", desc: "非归档会话（按 workspaceId 归组）" },
      { name: "archived", type: "TreeSession[]", default: "-", desc: "归档会话（底部折叠分区）" },
      { name: "newSession / searchable", type: "boolean", default: "false", desc: "常驻新建会话钮（目标=当前工作区）/ 会话搜索框" },
      { name: "confirmMode", type: `"inline" | "none"`, default: `"inline"`, desc: "删除确认：行内二次确认 / 直接发 remove·removeWorkspace 事件由宿主路由到 vaConfirm 等模态确认" },
      { name: "#footer", type: "-", default: "-", desc: "树底部操作区插槽（margin-top:auto 沉底，如设置入口）" },
      { name: "running / waitingApproval / pinned", type: "TreeSession 字段", default: "-", desc: "行内状态点（脉冲/红点+徽标）与置顶图钉" },
      { name: "@selectSession/@createSession/@togglePin/@removeWorkspace/@rename/@archive/@remove", type: "-", default: "-", desc: "操作回调" },
    ],
  },
  {
    dir: "stream-answer", slug: "stream-answer", title: "Stream Answer", category: "Chat", components: ["VaStreamAnswer"],
    desc: "流式回答：按节奏逐字吐出 source，带流式光标，完成后 emit complete，支持重放。",
    props: [
      { name: "source", type: "string", default: "-", desc: "完整回答文本" },
      { name: "autoPlay", type: "boolean", default: "true", desc: "挂载即播放" },
      { name: "interval", type: "number", default: "24", desc: "逐字间隔 ms" },
      { name: "@complete", type: "-", default: "-", desc: "播放完成" },
    ],
  },
  {
    dir: "markdown", slug: "markdown", title: "Markdown", category: "Chat", components: ["VaMarkdown"],
    desc: "轻量高质量 Markdown 渲染器：基于 markdown-it，支持流式光标、代码块、表格、列表及排版样式。",
    props: [
      { name: "content", type: "string", default: `""`, desc: "Markdown 原文" },
      { name: "streaming", type: "boolean", default: "false", desc: "流式输出中（在文末显示呼吸跳动光标）" },
      { name: "linkify", type: "boolean", default: "true", desc: "自动将 URL 识别为可点击超链接" },
      { name: "breaks", type: "boolean", default: "true", desc: "软换行转换为 <br>" },
    ],
  },
  {
    dir: "thought-box", slug: "thought-box", title: "Thought Box", category: "Chat", components: ["VaThoughtBox"],
    desc: "思考过程与摘要折叠：支持脑电波脉冲动效、流式思考态，以及回答结束收拢的「已完成·耗时·工具调用」单行摘要条。",
    props: [
      { name: "thought", type: "string", default: `""`, desc: "思考过程正文" },
      { name: "expanded", type: "boolean", default: "true", desc: "展开详细思考内容" },
      { name: "duration", type: "number", default: "-", desc: "思考耗时（秒）" },
      { name: "streaming", type: "boolean", default: "false", desc: "正在深度思考中" },
      { name: "summaryMode", type: "boolean", default: "false", desc: "过程摘要条模式" },
      { name: "toolCount", type: "number", default: "0", desc: "工具调用次数" },
    ],
  },
  {
    dir: "scroll-follow", slug: "scroll-follow", title: "Scroll Follow", category: "基础", components: ["VaScrollFollow"],
    desc: "滚动跟随容器：贴底自动跟随、用户上翻暂停（wheel/touch/键盘为权威意图）、回底逐帧收敛（历史直喂/行物化/字体图片迟到也能到底）。内容增长经 ResizeObserver 观察，插槽作用域暴露 isPinned/scrollToBottom，宿主无需模板 ref。",
    props: [
      { name: "threshold", type: "number", default: "64", desc: "距底部多少 px 视为贴底（终端等密集内容可传 32）" },
      { name: "maxHeight", type: "number", default: "-", desc: "内容区最大高度；不设则由外层 flex 约束" },
      { name: "autoFollow", type: "boolean", default: "true", desc: "内容高度增长时自动跟随（false = 纯容器）" },
      { name: "behavior", type: `"auto"|"smooth"`, default: `"auto"`, desc: "回底滚动行为；smooth 为一次性，不参与逐帧收敛" },
      { name: "update:pinned / 插槽作用域 isPinned+scrollToBottom", type: "-", default: "-", desc: "钉底状态与编程回底（「回到底部」按钮等产品控件由宿主渲染）" },
    ],
  },
  {
    dir: "user-bubble", slug: "user-bubble", title: "User Bubble", category: "Chat", components: ["VaUserBubble"],
    desc: "用户提问气泡：支持头像、文本排版，以及多模态图片和文档附件的即时预览。",
    props: [
      { name: "content", type: "string", default: `""`, desc: "提问文本内容" },
      { name: "attachments", type: "UserAttachment[]", default: "[]", desc: "多模态附件列表" },
      { name: "avatar", type: "string", default: `"你"`, desc: "用户头像文字/图片链接" },
    ],
  },
  {
    dir: "assistant-turn", slug: "assistant-turn", title: "Assistant Turn", category: "Chat", components: ["VaAssistantTurn"], deps: ["markdown", "thought-box", "message-actions"],
    desc: "助手消息轮次复合组件：整合思考链（ThoughtBox）、Markdown 正文排版、工具卡片时序穿插插槽、操作栏及流式中止状态。",
    props: [
      { name: "content", type: "string", default: `""`, desc: "正文回答" },
      { name: "thought", type: "string", default: `""`, desc: "思考链过程" },
      { name: "streaming", type: "boolean", default: "false", desc: "流式生成中" },
      { name: "blocks", type: "TurnBlockItem[]", default: "[]", desc: "时序交错分块（文本/卡片）" },
      { name: "cards", type: "ActionCardItem[]", default: "[]", desc: "卡片数据列表" },
      { name: "aborted", type: "boolean", default: "false", desc: "任务是否中止" },
    ],
  },
  {
    dir: "turn-list", slug: "turn-list", title: "Turn List", category: "Chat", components: ["VaTurnList"], deps: ["user-bubble", "assistant-turn"],
    desc: "消息时序瀑布流：按角色自动将对话轮次路由给 UserBubble 与 AssistantTurn，提供穿透卡片插槽与空状态。",
    props: [
      { name: "turns", type: "TurnItem[]", default: "[]", desc: "对话轮次列表" },
      { name: "emptyText", type: "string", default: "-", desc: "列表为空时的占位文案" },
    ],
  },
  {
    dir: "turn-rail", slug: "turn-rail", title: "Turn Rail", category: "Chat", components: ["VaTurnRail"],
    desc: "多轮对话右侧快速跳转轨（turn rail + scroll-spy）：一列轮次标记，点击/键盘直跳某一轮，滚动跟随高亮当前轮并填充进度轨，悬停出「#N + 文案」预览卡；轮次过少自动隐藏。",
    props: [
      { name: "items", type: "TurnRailItem[]", default: "[]", desc: "轮次标记（id / label / role / status）" },
      { name: "container", type: "HTMLElement | null", default: "null", desc: "滚动容器元素；传入才启用点击跳转与滚动跟随" },
      { name: "anchorAttr", type: "string", default: `"data-turn-id"`, desc: "容器内锚点属性名，取值须等于 item.id" },
      { name: "offset", type: "number", default: "16", desc: "跳转后锚点距容器顶部留白（px）" },
      { name: "minItems", type: "number", default: "1", desc: "轮次数 ≤ 该值自动隐藏（0 = 始终显示）" },
      { name: "maxHeight", type: "string", default: "min(52vh, 320px)", desc: "标记列表最大高度；超出后轨内滚动 + 溢出渐隐 + 当前轮自动跟随" },
      { name: "preview / floating", type: "boolean", default: "true", desc: "悬停预览卡 / 悬浮定位（父级 position: relative）" },
      { name: "v-model:active-id", type: "string", default: "-", desc: "受控当前轮次 id；不传则由滚动位置自算" },
      { name: "@select / @update:activeId", type: "-", default: "-", desc: "选中轮次(id, index) / 当前轮次变化(id)" },
    ],
  },
  {
    dir: "message-actions", slug: "message-actions", title: "Message Actions / Text", category: "Chat", components: ["VaMessageActions", "VaMessageText"],
    desc: "AI 消息的操作条：复制、再生成、点赞点踩（拒绝附原因输入）、版本切换；MessageText 提供版本交叉淡入。",
    props: [
      { name: "text", type: "string", default: "-", desc: "复制的内容" },
      { name: "versions", type: "number", default: "-", desc: "版本数，≥2 显示切换器" },
      { name: "v-model:version", type: "number", default: "-", desc: "当前版本下标" },
      { name: "@copy / @regenerate / @feedback", type: "-", default: "-", desc: "操作回调" },
    ],
  },

  /* ---------- 基础 ---------- */
  {
    dir: "button", slug: "button", title: "Button", category: "基础", components: ["VaButton"],
    desc: "语义按钮：四变体 × 三尺寸，加载态标签微光。",
    props: [
      { name: "variant", type: `"primary" | "secondary" | "ghost" | "destructive"`, default: `"primary"`, desc: "语义变体" },
      { name: "size", type: `"sm" | "md" | "lg"`, default: `"md"`, desc: "尺寸" },
      { name: "loading", type: "boolean", default: "false", desc: "加载态并阻止点击" },
    ],
  },
  {
    dir: "segmented-control", slug: "segmented-control", title: "Segmented Control", category: "基础", components: ["VaSegmentedControl"],
    desc: "分段控件：滑块指示器平滑滑动，完整键盘导航。",
    props: [
      { name: "options", type: "SegmentOption[]", default: "-", desc: "value/label/disabled" },
      { name: "v-model", type: "string", default: "-", desc: "选中值" },
      { name: "fullWidth", type: "boolean", default: "false", desc: "等分撑满" },
    ],
  },
  {
    dir: "toaster", slug: "toaster", title: "Toaster", category: "基础", components: ["VaToaster"],
    desc: "全局通知：vaToaster.add() 任意位置发通知，宿主组件渲染堆叠，自动消失可手动关。",
    props: [
      { name: "position", type: `"bottom-right" | "top-center"`, default: `"bottom-right"`, desc: "堆叠位置" },
      { name: "vaToaster.add()", type: "-", default: "-", desc: "{ title, description?, kind?, duration? }" },
    ],
  },
  {
    dir: "shimmer", slug: "skeleton", title: "Skeleton / Shimmer Text", category: "基础", components: ["VaSkeleton", "VaShimmerText"],
    desc: "骨架屏与微光文字：共享一道柔和扫光。",
    props: [
      { name: "width / height / radius", type: "number | string", default: "-", desc: "尺寸与圆角" },
      { name: "circle", type: "boolean", default: "false", desc: "圆形（头像）" },
    ],
  },
  {
    dir: "number-ticker", slug: "number-ticker", title: "Number Ticker", category: "基础", components: ["VaNumberTicker"],
    desc: "里程表数字滚动：进视口从零数起，数值变化每一位独立滚动。",
    props: [
      { name: "value", type: "number", default: "-", desc: "目标数字" },
      { name: "format", type: "Intl.NumberFormatOptions", default: "-", desc: "如货币/千分位" },
      { name: "duration / delay", type: "number", default: "900 / 0", desc: "滚动时长与延迟" },
    ],
  },

  /* ---------- 动效 ---------- */
  {
    dir: "text-reveal", slug: "text-reveal", title: "Text Reveal", category: "动效", components: ["VaTextReveal"],
    desc: "文本入场：逐词/逐字从轻微模糊与位移中浮现，滚动进视口触发。",
    props: [
      { name: "text", type: "string", default: "-", desc: "文本内容" },
      { name: "by", type: `"word" | "char"`, default: `"word"`, desc: "切分粒度" },
      { name: "stagger / duration", type: "number", default: "40 / 600", desc: "间隔与单段时长 ms" },
      { name: "as", type: `"span" | "p" | "h1"…"h3"`, default: `"span"`, desc: "渲染标签" },
    ],
  },
  {
    dir: "grid-background", slug: "grid-background", title: "Grid Background", category: "动效", components: ["VaGridBackground"],
    desc: "缓慢漂移的细网格背景，边缘渐隐，可作 Hero 底纹；内容放默认插槽。",
    props: [
      { name: "size", type: "number", default: "44", desc: "格子边长 px" },
      { name: "speed", type: "number", default: "2.4", desc: "每格漂移秒数，0 静止" },
      { name: "direction", type: `"diagonal" | "up" | "down" | "left" | "right"`, default: `"diagonal"`, desc: "漂移方向" },
      { name: "fade", type: "number", default: "70", desc: "边缘渐隐强度 %" },
    ],
  },

  /* ---------- M5 · Agent 客户端刚需 ---------- */
  {
    dir: "code-diff", slug: "code-diff", title: "Code Diff", category: "Agent-Ops", components: ["VaCodeDiff"],
    desc: "文件级代码 diff：±行渲染、行内词级高亮、上下文折叠与展开、+N −M 统计、复制新文件——agent 改代码的验收主界面。",
    props: [
      { name: "oldText / newText", type: "string", default: "-", desc: "旧/新版本全文（LCS 行级 diff）" },
      { name: "fileName", type: "string", default: "-", desc: "头部文件名（等宽）" },
      { name: "context", type: "number", default: "3", desc: "变更行保留的上下文行数，其余折叠" },
      { name: "wordLevel", type: "boolean", default: "true", desc: "配对的 del/add 行内词级高亮" },
      { name: "defaultExpandAll", type: "boolean", default: "false", desc: "初始不折叠" },
      { name: "@copy", type: "-", default: "-", desc: "复制新文件内容" },
    ],
  },
  {
    dir: "file-tree", slug: "file-tree", title: "File Tree", category: "Agent-Ops", components: ["VaFileTree"],
    desc: "带变更标记的文件树：M/A/D/U 徽章、目录折叠、目录变更计数、完整方向键导航；buildFileTree() 可从扁平 git 变更列表直接建树。",
    props: [
      { name: "tree", type: "FileNode[]", default: "-", desc: "层级树（path/type/status/children）" },
      { name: "defaultExpandDepth", type: "number", default: "1", desc: "初始展开深度" },
      { name: "v-model:selected", type: "string", default: "-", desc: "选中文件完整路径" },
      { name: "@select / @toggle", type: "-", default: "-", desc: "点击文件 / 目录折叠展开" },
    ],
  },
  {
    dir: "terminal-log", slug: "terminal-log", title: "Terminal Log", category: "Agent-Ops", components: ["VaTerminalLog"],
    desc: "命令输出流：深底终端窗、等宽、ANSI 常用色（含 256/真彩、\\r 进度条重写）、语义行着色、自动滚动（上翻暂停）、行复制。",
    props: [
      { name: "lines", type: `(string | TerminalLine)[]`, default: "-", desc: "输出行；含 ANSI 序列自动解析" },
      { name: "title", type: "string", default: `"terminal"`, desc: "窗口标题栏" },
      { name: "autoScroll", type: "boolean", default: "true", desc: "贴底自动滚动，用户上翻暂停" },
      { name: "maxLines", type: "number", default: "1000", desc: "环形上限，超出丢最旧" },
      { name: "@copy", type: "-", default: "-", desc: "行复制（携带纯文本）" },
    ],
  },
  {
    dir: "checkpoint-list", slug: "checkpoint-list", title: "Checkpoint List", category: "Agent-Ops", components: ["VaCheckpointList"],
    desc: "检查点/回滚时间线：每步快照摘要与相对时间、当前位标记、diff 预览入口、二次确认的一键恢复（3 秒武器化窗口）。",
    props: [
      { name: "checkpoints", type: "Checkpoint[]", default: "-", desc: "id/label/createdAt/summary/current" },
      { name: "restoring", type: "string", default: "-", desc: "恢复进行中的检查点 id" },
      { name: "@restore / @preview", type: "-", default: "-", desc: "确认恢复 / 打开 diff 预览" },
    ],
  },
  {
    dir: "comment-thread", slug: "comment-thread", title: "Comment Thread", category: "Chat", components: ["VaCommentThread"], deps: ["checkpoint-list"],
    desc: "评论线程：agent 起草待审条目（采纳/重写/丢弃操作条）、人发评论、首字母头像、⌘/Ctrl+Enter 发布。",
    props: [
      { name: "comments", type: "CommentItem[]", default: "-", desc: "id/author/text/pending…" },
      { name: "busy", type: "boolean", default: "false", desc: "发布中禁发" },
      { name: "composer", type: "boolean", default: "true", desc: "底部输入框开关" },
      { name: "@submit / @adopt / @rewrite / @discard", type: "-", default: "-", desc: "发布与草稿处理" },
    ],
  },
  {
    dir: "usage-meter", slug: "usage-meter", title: "Usage Meter", category: "基础", components: ["VaUsageMeter"],
    desc: "用量仪表：多段堆叠条（fast/slow tokens、credits）+ 图例 + 限额预警（默认 80%）/超限态与「管理额度」入口。",
    props: [
      { name: "segments", type: "UsageSegment[]", default: "-", desc: "label/used/color 多段用量" },
      { name: "limit", type: "number", default: "-", desc: "周期限额（分母）" },
      { name: "unit / period", type: "string", default: "-", desc: "单位与周期文案" },
      { name: "warnAt", type: "number", default: "0.8", desc: "预警阈值（占比）" },
      { name: "@manage", type: "-", default: "-", desc: "预警/超限时的管理入口" },
    ],
  },
  {
    dir: "command-menu", slug: "command-menu", title: "Command Menu", category: "基础", components: ["VaCommandMenu"],
    desc: "⌘K 命令面板：触发按钮 + 居中对话框，子串过滤、分组渲染、↑↓ 循环高亮、Enter 选中、Esc/遮罩关闭、焦点圈进与恢复。",
    props: [
      { name: "commands", type: "CommandItem[]", default: "-", desc: "id/label/group/hint/keywords/danger" },
      { name: "v-model:open", type: "boolean", default: "false", desc: "受控开关（含 defaultOpen 哨兵回落）" },
      { name: "hotkey / triggerLabel", type: "string", default: `"⌘K" / "命令"`, desc: "触发按钮提示" },
      { name: "@select", type: "-", default: "-", desc: "选中命令项" },
    ],
  },
  {
    dir: "dropzone", slug: "dropzone", title: "Dropzone", category: "基础", components: ["VaDropzone"],
    desc: "拖放上传区：拖入高亮（计数防抖）、点击/键盘选择、大小校验拒绝、文件列表带进度条与错误回显、受控列表由宿主驱动。",
    props: [
      { name: "files", type: "DropzoneFile[]", default: "-", desc: "受控列表（progress/status/error 由宿主更新）" },
      { name: "accept / multiple / maxSizeMb", type: "string / boolean / number", default: "- / false / -", desc: "选择约束" },
      { name: "@add / @remove / @reject", type: "-", default: "-", desc: "添加 / 移除 / 超大小拒绝" },
    ],
  },

  /* ---------- M6 · 输入·表单·导航·反馈 ---------- */
  {
    dir: "combobox", slug: "combobox", title: "Combobox", category: "基础", components: ["VaCombobox"],
    desc: "可搜索下拉选择：输入过滤、↑↓ 循环高亮、Enter 选中、Esc 关闭；creatable 可把输入创建为新值。",
    props: [
      { name: "options", type: "ComboboxOption[]", default: "-", desc: "value/label/hint/disabled" },
      { name: "v-model", type: "string", default: "-", desc: "选中值" },
      { name: "creatable", type: "boolean", default: "false", desc: "允许创建输入中的新值" },
      { name: "@create / @select", type: "-", default: "-", desc: "创建新值 / 选中列表项" },
    ],
  },
  {
    dir: "select", slug: "select", title: "Select", category: "基础", components: ["VaSelect"], deps: ["popover"],
    desc: "纯选择型下拉（区别于 combobox 的可输入创建）：单选/多选（勾选框 + string[]）/可搜索/可清除，分组渲染（role=group + 组标题），完整键盘导航（↑↓ 跳过 disabled、Home/End、字母首字符跳转、Esc 还原焦点），基于 VaPopover（matchAnchorWidth + bottom-start）。",
    props: [
      { name: "options", type: "SelectOption[]", default: "-", desc: "value/label/disabled/group/description" },
      { name: "v-model / defaultValue", type: "string | string[]", default: "-", desc: "受控选中值 / 非受控初始值（多选为 string[]）" },
      { name: "multiple / searchable / clearable", type: "boolean", default: "false", desc: "多选（勾选框）/ 弹层搜索 / hover 清除按钮" },
      { name: "size", type: `"sm" | "md" | "lg"`, default: `"md"`, desc: "尺寸" },
      { name: "disabled / invalid / loading", type: "boolean", default: "false", desc: "禁用 / 错误态（红框 + aria-invalid）/ 加载 spinner" },
      { name: "placeholder / emptyLabel / label", type: "string", default: `"请选择" / "无匹配项" / -`, desc: "占位 / 无匹配文案 / aria-label" },
      { name: "@update:modelValue / @change / @clear / @visibleChange", type: "-", default: "-", desc: "值同步 / 选中 / 清除 / 弹层开关" },
      { name: "#option / #empty / #value", type: "-", default: "-", desc: "自定义选项 / 无匹配 / 选中回显插槽" },
    ],
  },
  {
    dir: "dropdown", slug: "dropdown", title: "Dropdown", category: "基础", components: ["VaDropdown"], deps: ["popover"],
    desc: "动作下拉菜单（三点菜单，区别于 command-menu 命令面板 / filter-menu 多组过滤）：divider 分隔线、group 组标题、shortcut 提示、danger 项红字、checked 项对勾、一层子菜单（→ 展开 / ← 收起，独立浮层不被父菜单裁切）；完整键盘导航（↑↓/Home/End/Enter/Space/Esc 还原焦点/Tab 关闭），click / contextmenu（右键虚拟锚点）/ manual 三种触发。",
    props: [
      { name: "items", type: "DropdownItem[]", default: "-", desc: "id/label/icon/shortcut/disabled/danger/divider/group/checked/children（一层子菜单）" },
      { name: "trigger", type: `"click" | "contextmenu" | "manual"`, default: `"click"`, desc: "触发方式；contextmenu 以右键位置为虚拟锚点" },
      { name: "placement", type: "PopoverPlacement", default: `"bottom-end"`, desc: "浮层方位（默认贴合三点菜单）" },
      { name: "v-model:open / defaultOpen", type: "boolean", default: "-", desc: "受控 / 非受控开关" },
      { name: "triggerLabel / triggerIcon / hideChevron", type: "string / string / boolean", default: `- / "⋮" / false`, desc: "触发器文案（无图标时）/ 图标 / 隐藏箭头" },
      { name: "keepOpenOnSelect / disabled", type: "boolean", default: "false", desc: "选中保持打开 / 禁用" },
      { name: "@select / @update:open / @open / @close", type: "-", default: "-", desc: "选中叶子项 / 开关同步" },
      { name: "#trigger / #item", type: "-", default: "-", desc: "自定义触发器 / 单项渲染" },
    ],
  },
  {
    dir: "popover", slug: "popover", title: "Popover", category: "基础", components: ["VaPopover"],
    desc: "浮层原语（Select / Dropdown / Tooltip 共用基座）：useFloating 定位引擎（flip 主方向翻转 + shift 8px 视口边距 + matchAnchorWidth）+ Teleport 到 body + 点击外部/Esc 关闭（栈顶响应）。零依赖，trigger 插槽或外部 anchor 双模式。",
    props: [
      { name: "v-model:open / defaultOpen", type: "boolean", default: "-", desc: "受控 / 非受控开关" },
      { name: "anchor", type: "HTMLElement | VirtualAnchor | null", default: "-", desc: "外部锚点；缺省用 trigger 插槽包装元素" },
      { name: "placement", type: `"bottom-start" | "bottom" | "bottom-end" | "top-start" | "top" | "top-end" | "right" | "left"`, default: `"bottom-start"`, desc: "初始方位，top/bottom 空间不足自动翻转" },
      { name: "offset / matchAnchorWidth", type: "number / boolean", default: "6 / false", desc: "锚点间距 / 浮层 min-width=锚点宽" },
      { name: "closeOnOutsideClick / closeOnEscape", type: "boolean", default: "true / true", desc: "外部点击 / Esc（仅栈顶）关闭" },
      { name: "disabled / teleportTo", type: "boolean / string | HTMLElement", default: `false / "body"`, desc: "禁用切换 / Teleport 目标" },
      { name: "#trigger({open,toggle}) / #default({close})", type: "-", default: "-", desc: "触发器与浮层内容插槽" },
    ],
  },
  {
    dir: "tooltip", slug: "tooltip", title: "Tooltip", category: "基础", components: ["VaTooltip"], deps: ["popover"],
    desc: "轻量文字提示（基于 VaPopover，无交互仅 hover/focus 展示）：delay 延迟打开 + hideDelay 延迟关闭 + Esc 立即关；触发元素自动回填 aria-describedby 指向浮层 id（触发器自带 aria-label 时跳过，避免覆盖）；role=tooltip 且 pointer-events:none 不拦截指针；inverse 默认深底白字随主题自动反转。与既有 title 属性共存时优先用 VaTooltip（title 不可样式化、各浏览器延迟与读屏播报不一致）。",
    props: [
      { name: "content", type: "string", default: "-", desc: "提示文案（a11y 必需；与 #content 插槽皆空时不显示）" },
      { name: "placement", type: "TooltipPlacement", default: `"top"`, desc: "方位（top/bottom/left/right 及 *-start/*-end；上下空间不足自动翻转）" },
      { name: "delay / hideDelay", type: "number", default: "300 / 80", desc: "hover/focus 打开延迟 / 移出关闭延迟 ms（Esc 与外部点击立即关）" },
      { name: "maxWidth / variant", type: `number / "default" | "inverse"`, default: `280 / "inverse"`, desc: "提示泡最大宽度 px / 视觉变体" },
      { name: "disabled", type: "boolean", default: "false", desc: "禁用后不再打开；打开中置 true 立即收起" },
      { name: "@show / @hide", type: "-", default: "-", desc: "实际显示 / 关闭回调" },
      { name: "#default / #content", type: "-", default: "-", desc: "触发器（应可聚焦）/ 自定义提示内容" },
    ],
  },
  {
    dir: "dialog", slug: "dialog", title: "Dialog", category: "基础", components: ["VaDialog"],
    desc: "模态弹窗原语：useFocusTrap 焦点陷阱（Tab 循环 + 焦点恢复）+ 模块级堆叠栈（Esc/遮罩仅栈顶响应）+ body 滚动锁计数器（叠开不提前解锁、补偿滚动条宽度防抖动）+ 进出场动画（opacity/scale，尊重 prefers-reduced-motion）+ 完整 ARIA（role=dialog / aria-modal / labelledby·describedby 自动关联）。destroyOnClose=false 时退出动画后仅 visibility 隐藏不卸载。",
    props: [
      { name: "v-model:open / defaultOpen", type: "boolean", default: "-", desc: "受控 / 非受控开关" },
      { name: "title / description / ariaLabel", type: "string", default: "-", desc: "标题（自动 aria-labelledby）/ 描述 / 无标题时必填的 aria-label（缺省警告）" },
      { name: "role", type: `"dialog" | "alertdialog"`, default: `"dialog"`, desc: "语义角色；危险操作确认用 alertdialog（读屏立即播报）" },
      { name: "size", type: `"sm" | "md" | "lg" | "full"`, default: `"md"`, desc: "尺寸（full 占满视口留 16px 边距）" },
      { name: "closable / maskClosable / closeOnEscape", type: "boolean", default: "true", desc: "右上角关闭按钮 / 点遮罩 / Esc（后两者仅栈顶响应）" },
      { name: "lockScroll / destroyOnClose", type: "boolean", default: "true / false", desc: "body 滚动锁（计数器）/ 关闭动画后卸载内容" },
      { name: "initialFocus / teleportTo", type: "string | HTMLElement | null / string | HTMLElement", default: `null / "body"`, desc: "初始焦点（选择器或元素，缺省聚焦首个可聚焦元素）/ Teleport 目标" },
      { name: "@update:open / @close / @opened / @closed", type: "-", default: "-", desc: "开关同步 / 请求关闭 / 进出场动画结束" },
      { name: "#default / #header / #title / #footer", type: "-", default: "-", desc: "主体 / 头部整块 / 标题内容 / 底部操作区（均带 {close}）" },
    ],
  },
  {
    dir: "confirm", slug: "confirm", title: "Confirm", category: "基础", components: ["VaConfirmHost"], deps: ["dialog"],
    desc: "命令式确认框：await vaConfirm() 返回 Promise<boolean>，宿主 VaConfirmHost 渲染（基于 VaDialog，role=alertdialog）；tone=danger/warning 时确认按钮危险配色且初始聚焦取消（安全默认），requireText 需逐字输入才可确认，checkboxLabel 勾选态经 vaConfirm.details 返回；并发调用按队列串行，closeAll() 一键拒绝；无宿主时开发期警告并 fail-closed 返回 false。",
    props: [
      { name: "title / description", type: "string", default: "-", desc: "标题（兼作可访问名）/ 补充说明" },
      { name: "confirmText / cancelText", type: "string", default: `"确认" / "取消"`, desc: "按钮文案" },
      { name: "tone", type: `"default" | "danger" | "warning"`, default: `"default"`, desc: "语气：danger/warning 用危险配色并初始聚焦取消按钮" },
      { name: "icon", type: "boolean", default: "false", desc: "标题前置语气图标" },
      { name: "requireText", type: "string", default: "-", desc: "开启手输确认：输入需逐字匹配，否则确认按钮 disabled" },
      { name: "checkboxLabel", type: "string", default: "-", desc: "可选勾选项；勾选态经 vaConfirm.details.checked 返回" },
      { name: "vaConfirm.details", type: "{ ok, checked } | null", default: "-", desc: "最近一次确认结果（Promise 只返回 ok）" },
      { name: "vaConfirm.closeAll()", type: "-", default: "-", desc: "拒绝全部待确认项并关闭当前弹窗（均 resolve false）" },
    ],
  },
  {
    dir: "filter-menu", slug: "filter-menu", title: "Filter Menu", category: "基础", components: ["VaFilterMenu"],
    desc: "过滤条件下拉：checkbox 多选组 + radio 单选组，触发按钮带激活计数徽章，一键清除全部。",
    props: [
      { name: "groups", type: "FilterGroup[]", default: "-", desc: "id/label/type/options 过滤组" },
      { name: "v-model", type: "FilterValue", default: "{}", desc: "Record<groupId, string[] | string>" },
      { name: "@clear", type: "-", default: "-", desc: "清除全部" },
    ],
  },
  {
    dir: "otp-input", slug: "otp-input", title: "OTP Input", category: "基础", components: ["VaOtpInput"],
    desc: "验证码格子输入：自动跳格与选中、退格回退、整段粘贴分发、方向键移动、填满回调。",
    props: [
      { name: "v-model", type: "string", default: `""`, desc: "验证码字符串" },
      { name: "length", type: "number", default: "6", desc: "格子数" },
      { name: "@complete", type: "-", default: "-", desc: "全部填满时触发" },
    ],
  },
  {
    dir: "profile-menu", slug: "profile-menu", title: "Profile Menu", category: "基础", components: ["VaProfileMenu"],
    desc: "头像账户菜单：首字母色块头像、未读徽标、用户信息头 + 菜单列表（danger 项）、Esc/外部点击关闭。",
    props: [
      { name: "name / email / avatar", type: "string", default: "-", desc: "账户信息" },
      { name: "items", type: "ProfileMenuItem[]", default: "-", desc: "菜单项（danger 标红）" },
      { name: "@select", type: "-", default: "-", desc: "点击菜单项" },
    ],
  },
  {
    dir: "stepper-form", slug: "stepper-form", title: "Stepper Form", category: "表单", components: ["VaStepperForm"], deps: ["progress-tracker"],
    desc: "分步表单壳：步骤条 + 每步具名插槽（#step-{id}）+ 上一步/下一步导航，nextDisabled 承接宿主校验，最后一步转提交。",
    props: [
      { name: "steps", type: "StepperStep[]", default: "-", desc: "id/title/description" },
      { name: "v-model:step", type: "number", default: "0", desc: "当前步下标（哨兵受控）" },
      { name: "nextDisabled / submitting", type: "boolean", default: "false", desc: "校验未过 / 提交中" },
      { name: "@next / @back / @submit", type: "-", default: "-", desc: "流程回调" },
    ],
  },
  {
    dir: "progress-tracker", slug: "progress-tracker", title: "Progress Tracker", category: "基础", components: ["VaProgressTracker"],
    desc: "步骤进度条（横/竖）：done/current/pending/error 四态节点 + 完成段连线填充，点击节点回调。",
    props: [
      { name: "steps", type: "TrackerStep[]", default: "-", desc: "label/status（缺省按 current 推断）" },
      { name: "current", type: "number", default: "0", desc: "当前步下标" },
      { name: "orientation", type: `"horizontal" | "vertical"`, default: `"horizontal"`, desc: "方向" },
    ],
  },
  {
    dir: "setup-guide", slug: "setup-guide", title: "Setup Guide", category: "表单", components: ["VaSetupGuide"],
    desc: "上手引导清单：逐项完成/跳过（optional 步骤）、进度计数、全部就绪收尾提示，完成时触发 allDone。",
    props: [
      { name: "steps", type: "SetupStep[]", default: "-", desc: "id/title/description/status/optional" },
      { name: "@complete / @skip / @allDone", type: "-", default: "-", desc: "步骤处理回调" },
    ],
  },
  {
    dir: "smart-recommendation", slug: "smart-recommendation", title: "Smart Recommendation", category: "反馈", components: ["VaSmartRecommendation"],
    desc: "agent 建议卡：标题 + 理由 + 收益标签 + 主/次操作按钮，可关闭忽略。",
    props: [
      { name: "title / description / impact", type: "string", default: "-", desc: "建议内容与收益标签" },
      { name: "actions", type: "RecommendationAction[]", default: "-", desc: "id/label/primary" },
      { name: "@action / @dismiss", type: "-", default: "-", desc: "操作 / 忽略" },
    ],
  },
  {
    dir: "capability-card", slug: "capability-card", title: "Capability Card", category: "反馈", components: ["VaCapabilityCard"],
    desc: "能力级别概念卡：L{n} 徽标 + 描述 + 协议事件/涉及组件双列清单，用于渐进式 agent 搭建说明。",
    props: [
      { name: "level", type: "number", default: "-", desc: "级别徽标（L0–L4）" },
      { name: "name", type: "string", default: "-", desc: "级别名" },
      { name: "events", type: "string[]", default: "-", desc: "引入的协议事件" },
      { name: "components", type: "string[]", default: "-", desc: "涉及组件" },
      { name: "@dismiss", type: "-", default: "-", desc: "dismissible 时可关闭" },
    ],
  },
  {
    dir: "prompt-library", slug: "prompt-library", title: "Prompt Library", category: "表单", components: ["VaPromptLibrary"],
    desc: "提示词库：搜索（标题/正文/标签）+ 分类 tab + 卡片网格 + 使用按钮。",
    props: [
      { name: "prompts", type: "PromptItem[]", default: "-", desc: "id/title/body/category/tags" },
      { name: "query", type: "string", default: "内部维护", desc: "受控搜索词" },
      { name: "@use", type: "-", default: "-", desc: "点击使用（携带完整条目）" },
    ],
  },
  {
    dir: "date-range-picker", slug: "date-range-picker", title: "Date Range Picker", category: "表单", components: ["VaDateRangePicker"],
    desc: "日期范围选择：双月日历（周一起始、零依赖手写）、两次点击选范围（反向自动交换）、悬停预览区间、今天/7天/30天预设。",
    props: [
      { name: "v-model:start / v-model:end", type: "number", default: "-", desc: "当日 00:00 本地时区 ms" },
      { name: "presets", type: "DateRangePreset[]", default: "今天/7天/30天", desc: "自定义预设（from/to 天偏移）" },
      { name: "months", type: "1 | 2", default: "2", desc: "单月紧凑/双月" },
      { name: "@change", type: "-", default: "-", desc: "完整范围确定" },
    ],
  },
  {
    dir: "integration", slug: "integration", title: "Integration Picker / Settings", category: "表单", components: ["VaIntegrationPicker", "VaIntegrationSettings"],
    desc: "集成对接两件套：Picker 是服务卡片网格（已连接态、点击切换）；Settings 是配置面板（开关 + API key 等字段 + 保存/断开）。",
    props: [
      { name: "items", type: "IntegrationItem[]", default: "-", desc: "Picker：服务列表" },
      { name: "v-model:enabled / v-model:values", type: "boolean / Record", default: "-", desc: "Settings：开关与表单值" },
      { name: "fields", type: "IntegrationField[]", default: "-", desc: "Settings：label/secret/required/error" },
      { name: "@toggle / @save / @disconnect", type: "-", default: "-", desc: "连接切换 / 保存 / 断开" },
    ],
  },
  {
    dir: "skills-panel", slug: "skills-panel", title: "Skills Panel", category: "Blocks", components: ["VaSkillsPanel"],
    desc: "技能管理面板：合并目录列表（来源徽标：项目/用户/内置）+ 名称/描述搜索过滤 + 行内启停开关；文件级禁用（disable-model-invocation）锁定态展示。数据经 props 注入、启停经 @toggle 由宿主编排持久化。",
    props: [
      { name: "skills", type: "SkillItem[]", default: "-", desc: "技能合并目录：name/description/source/fileDisabled/enabled" },
      { name: "loading", type: "boolean", default: "false", desc: "首次拉取中" },
      { name: "loadError", type: "string", default: "\"\"", desc: "拉取失败提示" },
      { name: "workspaceName", type: "string", default: "\"\"", desc: "目录作用域提示的工作区名；空=仅全局层" },
      { name: "@toggle", type: "-", default: "-", desc: "切换启停（宿主编排持久化；下一轮生效语义由宿主提示）" },
    ],
  },
  {
    dir: "notification-stack", slug: "notification-stack", title: "Notification Stack", category: "反馈", components: ["VaNotificationStack"], deps: ["checkpoint-list"],
    desc: "通知中心列表：未读徽标与未读点、语义 icon（info/success/warning/danger/agent）、相对时间、单条/全部已读。",
    props: [
      { name: "notifications", type: "NotificationItem[]", default: "-", desc: "id/title/body/kind/unread/createdAt" },
      { name: "@open / @read / @allRead", type: "-", default: "-", desc: "打开 / 标记已读" },
    ],
  },
  {
    dir: "tips-panel", slug: "tips-panel", title: "Tips Panel", category: "反馈", components: ["VaTipsPanel"],
    desc: "使用技巧面板：高亮小卡承载 1-N 条 tip，单条可关闭。",
    props: [
      { name: "tips", type: "TipItem[]", default: "-", desc: "id/title/body" },
      { name: "dismissible", type: "boolean", default: "false", desc: "显示单条关闭按钮" },
      { name: "@dismiss", type: "-", default: "-", desc: "关闭某条" },
    ],
  },
  {
    dir: "reaction-bar", slug: "reaction-bar", title: "Reaction Bar", category: "反馈", components: ["VaReactionBar"],
    desc: "emoji 快速反馈条：aria-pressed 切换态、计数徽章、按下微缩动效（reduced-motion 降级）。",
    props: [
      { name: "reactions", type: "ReactionItem[]", default: "-", desc: "id/emoji/label/count/active" },
      { name: "@toggle", type: "-", default: "-", desc: "携带目标态" },
    ],
  },
  {
    dir: "change-summary", slug: "change-summary", title: "Change Summary", category: "Agent-Ops", components: ["VaChangeSummary"], deps: ["file-tree"],
    desc: "agent 一轮工作摘要卡：N 文件 +adds −dels、耗时与工具调用次数、逐文件行（M/A/D 徽章 + 增删计数），可折叠长列表。",
    props: [
      { name: "files", type: "SummaryFile[]", default: "-", desc: "path/status/additions/deletions" },
      { name: "duration / toolCalls", type: "number", default: "-", desc: "耗时 ms / 工具调用次数" },
      { name: "maxFiles", type: "number", default: "-", desc: "超出折叠（展开按钮）" },
      { name: "@openFile", type: "-", default: "-", desc: "点击文件行（联动 CodeDiff）" },
    ],
  },

  /* ---------- M7 · 数据图表 ---------- */
  {
    dir: "kpi-chart", slug: "kpi-chart", title: "KPI Chart", category: "图表", components: ["VaKpiChart"],
    desc: "指标卡 + sparkline：手写 SVG 折线（中点平滑/面积渐变/描线入场），环比涨跌徽章（invertDelta 适配错误率类「跌=好」），aria 摘要。",
    props: [
      { name: "label / value / series", type: "string / number / number[]", default: "-", desc: "指标名、当前值、趋势序列" },
      { name: "delta / deltaLabel", type: "number / string", default: "-", desc: "环比小数（0.12=+12%）与参照文案" },
      { name: "invertDelta", type: "boolean", default: "false", desc: "下跌视为好（错误率场景）" },
      { name: "width / height / color", type: "number / number / string", default: "120 / 36 / accent", desc: "sparkline 尺寸与线色" },
    ],
  },
  {
    dir: "breakdown-chart", slug: "breakdown-chart", title: "Breakdown Chart", category: "图表", components: ["VaBreakdownChart"],
    desc: "横向分布条：按值降序、色板/自定义色、barScale 按最大项或总量、maxRows 折叠「其他」、行可点选。",
    props: [
      { name: "items", type: "BreakdownItem[]", default: "-", desc: "label/value/color" },
      { name: "total / unit", type: "number / string", default: "求和 / -", desc: "分母与单位" },
      { name: "barScale", type: `"max" | "total"`, default: `"max"`, desc: "条长基准" },
      { name: "maxRows", type: "number", default: "-", desc: "超出折叠为「其他」" },
      { name: "@select", type: "-", default: "-", desc: "点击行" },
    ],
  },
  {
    dir: "compact-breakdown", slug: "compact-breakdown", title: "Compact Breakdown", category: "图表", components: ["VaCompactBreakdown"],
    desc: "单行堆叠占比条 + 内联图例：一行放下的迷你分布（嵌入卡片头、表格行内）。",
    props: [
      { name: "segments", type: "CompactSegment[]", default: "-", desc: "label/value/color" },
      { name: "total / height", type: "number / number", default: "求和 / 8", desc: "分母与条高 px" },
      { name: "legend", type: "boolean", default: "true", desc: "内联图例开关" },
    ],
  },
  {
    dir: "metric-chart", slug: "metric-chart", title: "Metric Chart", category: "图表", components: ["VaMetricChart"],
    desc: "时序指标图：纯 SVG 折线/柱状两种形态，标题与单位内联展示，适合埋点/业务指标的趋势呈现。",
    props: [
      { name: "title", type: "string", default: "-", desc: "图表标题" },
      { name: "chartType", type: `"line" | "bar"`, default: `"line"`, desc: "图表形态" },
      { name: "unit", type: "string", default: "-", desc: "数值单位" },
      { name: "series", type: "MetricSeriesItem[]", default: "-", desc: "数据序列（label/value）" },
    ],
  },
  {
    dir: "experiment-card", slug: "experiment-card", title: "Experiment Card", category: "图表", components: ["VaExperimentCard"],
    desc: "A/B 实验对比卡：变体并列（胜者描边 + ✓）、置信度条与结论（未达显著给「继续观察」）、running 态实时时长 + 结束/重开。",
    props: [
      { name: "variants", type: "ExperimentVariant[]", default: "-", desc: "id/name/value/format/delta/winner" },
      { name: "metric / status", type: `string / "running"|"success"|"error"`, default: `- / "running"`, desc: "对比指标与状态" },
      { name: "confidence / confidenceThreshold", type: "number / number", default: "- / 0.95", desc: "置信度与显著阈值" },
      { name: "@stop / @reopen", type: "-", default: "-", desc: "结束 / 重新开始" },
    ],
  },
  {
    dir: "ai-answer", slug: "ai-answer", title: "AI Answer", category: "图表", components: ["VaAiAnswer"],
    desc: "带来源引用的回答卡：正文 [n] 标记渲染为可点击上标角标（无对应来源原样保留）、来源列表（序号 + 标题 + 出处）、流式光标。",
    props: [
      { name: "answer", type: "string", default: "-", desc: "回答正文，支持 [1] 引用标记" },
      { name: "sources", type: "AnswerSource[]", default: "-", desc: "id/title/url/origin" },
      { name: "question / streaming", type: "string / boolean", default: "- / false", desc: "问题小字 / 流式光标" },
      { name: "@source", type: "-", default: "-", desc: "点击角标或来源行" },
    ],
  },

  /* ---------- M7 · 动效补齐 ---------- */
  {
    dir: "tilt-card", slug: "tilt-card", title: "Tilt Card", category: "动效", components: ["VaTiltCard"],
    desc: "3D 倾斜卡：指针驱动 rotateX/Y（可调最大角与透视）、可选跟随光斑与悬停微放大；reduced-motion 与触屏自动静态。",
    props: [
      { name: "maxTilt / perspective", type: "number / number", default: "8 / 600", desc: "最大倾角度数与透视距离" },
      { name: "glare / glareOpacity", type: "boolean / number", default: "false / 0.18", desc: "跟随光斑" },
      { name: "zoom", type: "boolean", default: "false", desc: "悬停 scale(1.02)" },
    ],
  },
  {
    dir: "blur-crossfade", slug: "blur-crossfade", title: "Blur Crossfade", category: "动效", components: ["VaBlurCrossfade"],
    desc: "内容切换的模糊交叉过渡：target 变化时新内容 blur-in + 上浮；可调时长/模糊半径/位移；reduced-motion 只留淡入。",
    props: [
      { name: "target", type: "string | number", default: "-", desc: "切换键，变化即重播" },
      { name: "duration / blur / rise", type: "number", default: "300 / 8 / 8", desc: "毫秒 / 模糊 px / 上浮 px" },
    ],
  },
  {
    dir: "gradient", slug: "gradient", title: "Gradient Floor / Text", category: "动效", components: ["VaGradientFloor", "VaGradientText"],
    desc: "装饰两件：Floor 是页面底部双色光晕（呼吸动画，绝对定位铺底）；Text 是 background-clip 渐变文字（可缓慢流动）。",
    props: [
      { name: "color / color2 / opacity / height", type: "string / string / number / number", default: "accent / info / 0.5 / 320", desc: "Floor：双色/不透明度/高度" },
      { name: "breathing", type: "boolean", default: "true", desc: "Floor：呼吸动画" },
      { name: "text / from / to / angle / animated", type: "string / … / boolean", default: "- / accent / info / 120 / false", desc: "Text：内容与渐变" },
    ],
  },

  /* ---------- 光影渐变原语（TASK-109） ---------- */
  {
    dir: "spotlight-card", slug: "spotlight-card", title: "Spotlight Card", category: "动效", components: ["VaSpotlightCard"],
    desc: "聚光卡（VaTiltCard 静态版）：accent 发光描边 + 舞台级深投影 + hover 指针光斑（复用 useSpotlight）；触屏与 reduced-motion 自动静态，静态发光保留；暗色下可配 --va-stage-raised 舞台抬升面。",
    props: [
      { name: "glow", type: "boolean", default: "true", desc: "accent 发光描边（--va-glow-accent，静态样式非动画）" },
      { name: "spot", type: "boolean", default: "true", desc: "指针光斑（hover 点亮；hover:none / reduced-motion / SSR 自动关闭）" },
      { name: "elevation", type: "number", default: "4", desc: "投影档位 1-4（--va-shadow-N）" },
    ],
  },
  {
    dir: "scrim-edge", slug: "scrim-edge", title: "Scrim Edge", category: "动效", components: ["VaScrimEdge"],
    desc: "边缘渐变 scrim 原语：bottom/top/left/right 四向线性渐隐遮罩，叠在卡片/媒体封面上（父级需 relative）；颜色缺省取 --va-scrim 遮罩色（亮暗自适应），纯 CSS 无动画。",
    props: [
      { name: "direction", type: `"bottom" | "top" | "left" | "right"`, default: `"bottom"`, desc: "渐变依附边" },
      { name: "scrimColor", type: "string", default: "var(--va-scrim)", desc: "scrim 颜色（CSS 色）" },
      { name: "height", type: "number", default: "72", desc: "厚度 px（bottom/top 为高，left/right 为宽）" },
      { name: "stops", type: "[number, number]", default: "[0, 100]", desc: "全色起点 / 全透明终点（%）" },
    ],
  },
  {
    dir: "gradient-border", slug: "gradient-border", title: "Gradient Border", category: "动效", components: ["VaGradientBorder"],
    desc: "渐变边框原语：static 双色渐变描边（padding-box/border-box 双背景）；running 态 conic 光环慢速旋转（Agent Ops「运行中」语义，speed 缺省走 --va-dur-loop）；reduced-motion 光环静止降级静态渐变。",
    props: [
      { name: "variant", type: `"static" | "running"`, default: `"static"`, desc: "静态描边 / 运行中光环" },
      { name: "from / to", type: "string", default: "accent 渐变端点", desc: "渐变起止色（--va-grad-accent-from/-to）" },
      { name: "width", type: "number", default: "1", desc: "边框宽度 px" },
      { name: "speed", type: "string | number", default: "var(--va-dur-loop, 1.8s)", desc: "running 光环周期（CSS 时长或毫秒）" },
    ],
  },

  /* ---------- M7 · Screens 精选 ---------- */
  {
    dir: "app-shell", slug: "app-shell", title: "App Shell", category: "Screens", components: ["VaAppShell"],
    desc: "应用外壳：品牌侧栏 + 导航（徽标/禁用/哨兵受控）+ 顶栏与主区插槽；窄屏自动抽屉化（scrim + 汉堡）。",
    props: [
      { name: "brand / nav", type: "string / NavItem[]", default: `"Vuagent" / -`, desc: "品牌与导航项" },
      { name: "v-model:active", type: "string", default: "-", desc: "当前导航项" },
      { name: "v-model:sidebar-open", type: "boolean", default: "false", desc: "窄屏抽屉态" },
      { name: "#topbar / #sidebar-foot / default", type: "-", default: "-", desc: "顶栏/侧栏尾/主内容插槽" },
    ],
  },
  {
    dir: "message-stream", slug: "message-stream", title: "Message Stream", category: "Screens", components: ["VaMessageStream"],
    deps: ["markdown", "thought-box", "user-bubble"],
    desc: "消息流渲染面（块模型进 → 完整消息流出）：用户气泡/思考折叠框/markdown/组件块/流式指示器/中止徽标/钉底跟随 + 插槽化扩展面（#user-bubble/#thought/#component/#actions/#abort-badge/#streaming-indicator + messageAttrs + isPinned expose）——console 级自建数据域宿主经插槽注入领域 chrome 全量复用；一站式场景用 Agent Chat（缺省零插槽零影响）。",
    props: [
      { name: "messages", type: "ChatMessage[]", default: "-", desc: "块模型消息（thought/text/component）" },
      { name: "isStreaming / abortedReason", type: "boolean / string", default: "-", desc: "流式态与中止归因" },
      { name: "onSubmitAction / ask", type: "callback", default: "-", desc: "交互信封回传 / 驱动对话（L0 卡）" },
      { name: "components / features / showUnregistered", type: "-", default: "全量", desc: "接入策略与特性开关" },
      { name: "#empty / maxHeight", type: "-", default: "-", desc: "空态插槽与高度" },
    ],
  },
  {
    dir: "agent-chat", slug: "agent-chat", title: "Agent Chat", category: "Screens", components: ["VaAgentChat"],
    deps: ["composer", "markdown", "thought-box", "user-bubble"],
    desc: "一站式对话挂载点（内联 runtime）：流式正文/思考链、工具卡片与 HITL 审批表单（registry 查表 + 信封回传内建）、会话切换与钉底跟随——宿主注册组件/工具后挂载即可，渲染零处理。",
    props: [
      { name: "apiBaseUrl / sessionId", type: "string", default: "-", desc: "服务地址；sessionId 响应式变更即清屏换会话" },
      { name: "greeting", type: "string", default: "-", desc: "首挂载/会话切换的问候种子" },
      { name: "sendOptions", type: "SendMessageOptions", default: "-", desc: "每轮透传（permission/mode/safety）" },
      { name: "components", type: "{ allow?/deny?/onBlocked? }", default: "全量", desc: "内置组件接入策略（per-instance 渲染闸）" },
      { name: "features", type: "{ thought/abortedBadge/streamingIndicator }", default: "全开", desc: "内建特性开关" },
      { name: "composerless / maxHeight / title / placeholder", type: "-", default: "-", desc: "布局与文案" },
      { name: "#composer / #empty / #stream-foot", type: "-", default: "-", desc: "输入区/空态/流尾部插槽覆盖" },
      { name: "@event / @suspension / @error", type: "-", default: "-", desc: "runtime 事件透传（联动/遥测挂钩）" },
      { name: "expose ask/clear/chat", type: "-", default: "-", desc: "编程驱动与逃逸舱" },
    ],
  },
  {
    dir: "agent-run", slug: "agent-run", title: "Agent Run", category: "Screens", components: ["VaAgentRun"],
    desc: "运行页骨架：头部（状态徽章 + 耗时 + actions 插槽）+ 三栏（计划 | 执行流 | 上下文），窄屏自动降栏；内容全插槽注入。",
    props: [
      { name: "status / statusLabel / duration", type: `"running"|"success"|"error" / string / number`, default: "- / - / -", desc: "运行状态与耗时 ms" },
      { name: "compact", type: "boolean", default: "false", desc: "单栏顺排" },
      { name: "#plan / default / #aside / #actions", type: "-", default: "-", desc: "三栏与操作区插槽" },
    ],
  },
  {
    dir: "onboarding", slug: "onboarding", title: "Onboarding", category: "Screens", components: ["VaOnboarding"],
    desc: "上手引导页：居中 hero（品牌徽标 + 大标题 + 主/次 CTA）+ 步骤区插槽（放 SetupGuide 等）。",
    props: [
      { name: "title / subtitle", type: "string / string", default: "- / -", desc: "主副标题" },
      { name: "ctaLabel / secondaryCtaLabel", type: "string / string", default: `"开始使用" / -`, desc: "CTA 文案" },
      { name: "@cta / @secondaryCta", type: "-", default: "-", desc: "CTA 回调" },
    ],
  },
  {
    dir: "settings-billing", slug: "settings-billing", title: "Settings / Billing", category: "Screens", components: ["VaSettingsBilling"],
    desc: "设置/账单页：左侧设置导航（哨兵受控）+ 用量插槽 + 套餐卡网格（当前/推荐态、特性清单、切换回调）。",
    props: [
      { name: "nav / v-model:active", type: `NavItem[] / string`, default: "- / -", desc: "设置导航" },
      { name: "plans", type: "BillingPlan[]", default: "-", desc: "name/price/features/current/recommended" },
      { name: "@choosePlan", type: "-", default: "-", desc: "切换套餐" },
      { name: "#usage / #plans / default", type: "-", default: "-", desc: "用量/自定义套餐/更多内容插槽" },
    ],
  },

  /* ---------- M7 · Blocks / Illustrations 精选 ---------- */
  {
    dir: "task-board", slug: "task-board", title: "Task Board", category: "Blocks", components: ["VaTaskBoard"],
    desc: "任务看板：列 × 卡片（优先级色点、负责人首字母、角标 meta），列计数自动、卡片哨兵受控选中。",
    props: [
      { name: "columns / tasks", type: "BoardColumn[] / BoardTask[]", default: "-", desc: "列与任务（columnId 关联）" },
      { name: "v-model:selected", type: "string", default: "-", desc: "选中任务 id" },
      { name: "@open", type: "-", default: "-", desc: "点击卡片（携带任务）" },
    ],
  },
  {
    dir: "workspace-blocks", slug: "workspace-blocks", title: "Pricing Plans / AI Workspace", category: "Blocks", components: ["VaPricingPlans", "VaAIWorkspace"], deps: ["file-tree"],
    desc: "Blocks 两件：PricingPlans 定价卡组（推荐/当前态 + 特性清单 + CTA）；AIWorkspace 文件栏 + 预览区双栏工作块（M/A/D 徽标、选中联动、作用域插槽传当前文件）。",
    props: [
      { name: "tiers", type: "PricingTier[]", default: "-", desc: "PricingPlans：套餐档" },
      { name: "@choose", type: "-", default: "-", desc: "PricingPlans：选择套餐" },
      { name: "files / v-model:selected", type: "WorkspaceFile[] / string", default: "- / 首个", desc: "Workspace：文件与选中" },
      { name: "#default（作用域 file）", type: "-", default: "-", desc: "Workspace：预览区内容" },
    ],
  },
  {
    dir: "illustrations", slug: "illustrations", title: "Voice Orb / Agent Team / Model Wheel", category: "Illustrations", components: ["VaVoiceOrb", "VaAgentTeam", "VaModelWheel"],
    desc: "插画三件：VoiceOrb 语音球（idle/listening/speaking 三态波纹与声浪）；AgentTeam 环形悬浮徽标阵；ModelWheel 模型轮盘（缓慢自转）。纯装饰、reduced-motion 全降级。",
    props: [
      { name: "state", type: `"idle" | "listening" | "speaking"`, default: `"idle"`, desc: "VoiceOrb：语音状态" },
      { name: "size / color", type: "number / string", default: "96 / accent", desc: "VoiceOrb：尺寸与主色" },
      { name: "agents / models", type: "Array<{id,name}>", default: "-", desc: "Team/Wheel：徽标名单" },
      { name: "floating / spinning", type: "boolean / boolean", default: "true / true", desc: "Team 悬浮 / Wheel 自转" },
    ],
  },
  {
    dir: "form", slug: "form", title: "Form", category: "Agent-Ops", components: ["VaForm"], deps: ["button", "select"],
    desc: "L2 值采集表单卡（ui_form）：六型字段（text/textarea/number/boolean/select/date）、必填星标、敏感字段密码态与显隐切换、单位后缀、server 422 fieldErrors 就地回显（用户修正后重提，§4.2 重填闭环）。resultSchema 由 fields 派生（deriveFormResultSchema，模型不允许自行声明）。",
    props: [
      { name: "title / description", type: "string / string", default: "-", desc: "表单标题 / 为什么需要这些信息" },
      { name: "fields", type: "FormFieldItem[]", default: "-", desc: "字段定义（key/label/type/required/default/options/unit/secret/placeholder）" },
      { name: "fieldErrors", type: "Record<string, string>", default: "-", desc: "server 422 回填的逐字段错误" },
      { name: "disabled / loading", type: "boolean / boolean", default: "false / false", desc: "非 executing 态禁用整表 / 提交中" },
      { name: "@submit", type: "(values, editedFields) => void", default: "-", desc: "提交：类型收敛后的值集合 + 用户亲自修改的字段 key" },
      { name: "@cancel", type: "()", default: "-", desc: "取消（cancel 信封：一等公民而非错误）" },
    ],
  },
  {
    dir: "option-picker", slug: "option-picker", title: "Option Picker", category: "Agent-Ops", components: ["VaOptionPicker"], deps: ["button"],
    desc: "L2 方案拍板卡（ui_option_picker，0.9.0）：单选/多选选项卡片，recommended 推荐徽标与逐项 description 展开；selected 恒为 id 数组（单选长度 1，语义归一）。resultSchema 由 options 派生（anyOf 枚举与 label 回映同体，模型不允许自行声明）。422 fieldErrors 就地回显。",
    props: [
      { name: "title / description", type: "string / string", default: "-", desc: "选择器标题 / 决策背景说明" },
      { name: "options", type: "{id,label,description?,recommended?}[]", default: "[]", desc: "选项列表（2-12 个）" },
      { name: "multiple", type: "boolean", default: "false", desc: "多选开关" },
      { name: "fieldErrors", type: "{path,message}[]", default: "-", desc: "server 422 回显" },
      { name: "@submit", type: "(selected: string[]) => void", default: "-", desc: "提交选中的选项 id 数组" },
      { name: "@cancel", type: "() => void", default: "-", desc: "取消" },
    ],
  },
  {
    dir: "data-table", slug: "data-table", title: "Data Table", category: "Agent-Ops", components: ["VaDataTable"], deps: ["button", "select"],
    desc: "L2 结构化行采集卡（ui_data_table，0.9.0）：可增删行表格，四型列（text/number/boolean/select），预填初始行与行数边界（minRows/maxRows）。resultSchema 的 values=行对象数组按 columns 派生；422 fieldErrors 就地回显（humanizePath 行级定位）。",
    props: [
      { name: "title / description", type: "string / string", default: "-", desc: "表格标题 / 采集背景说明" },
      { name: "columns", type: "{key,label,type?,required?,options?}[]", default: "[]", desc: "列定义（1-12 列）" },
      { name: "rows", type: "Row[]", default: "[]", desc: "预填初始行" },
      { name: "minRows / maxRows", type: "number", default: "0 / 50", desc: "行数边界" },
      { name: "fieldErrors", type: "{path,message}[]", default: "-", desc: "server 422 回显（行级定位）" },
      { name: "@submit", type: "(values: Row[]) => void", default: "-", desc: "提交行对象数组" },
      { name: "@cancel", type: "() => void", default: "-", desc: "取消" },
    ],
  },
];
