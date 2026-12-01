/**
 * hooks 元数据 —— 展示壳 /hooks 的唯一数据源（与 components.mjs 同口径）。
 *
 * kind：
 *   shared    → packages/ui/src/composables（与组件无关的通用能力，可独立复用）
 *   component → 随组件导出的逻辑 composable（useSelect / useDropdown / …）
 *   runtime   → packages/ui/src/runtime（Agentic Runtime 流式与会话）
 *
 * 类型用 JSDoc typedef 声明（理由同 components.mjs：避免手写声明漂移）。
 *
 * @typedef {object} HookMeta
 * @property {string} name
 * @property {"shared"|"component"|"runtime"} kind
 * @property {string} signature
 * @property {string} desc
 *
 * demo 文件：apps/playground/src/showcase/hooks/<name>.vue（名字必须与 name 完全一致，
 * scripts/check-showcase.mjs 双向校验）。
 */

/** @type {HookMeta[]} */
export const hooks = [
  /* ---------- shared：通用能力 ---------- */
  {
    name: "useNow",
    kind: "shared",
    signature: "useNow(intervalMs: number, enabled: Ref<boolean>): Readonly<Ref<number>>",
    desc: "共享实时时钟：enabled 为 true 期间按 interval 更新 now（ms 时间戳）。工具卡计时、计划计时、收件箱时钟复用；SSR 安全。",
  },
  {
    name: "useCountdown",
    kind: "shared",
    signature: "useCountdown(totalSeconds: Ref<number>, paused: Ref<boolean>, onEnd: () => void)",
    desc: "墙钟驱动的倒计时：暂停冻结、归零回调；主线程繁忙时不会走慢（按截止时刻重算，而非固定步进）。",
  },
  {
    name: "useCopyable",
    kind: "shared",
    signature: "useCopyable(getText: () => string, onCopy?: (text: string) => void)",
    desc: "复制到剪贴板 + copied 短暂置真反馈；剪贴板不可用时静默降级，SSR 安全。",
  },
  {
    name: "useStagger",
    kind: "shared",
    signature: "useStagger(options?: UseStaggerOptions): { delayStyle(index: number) }",
    desc: "列表子项进出场错峰编排：delayStyle(i) 配合 .va-enter-* 动画类使用，步长对齐 --va-stagger；reduced-motion 下延迟归零。",
  },
  {
    name: "useShake",
    kind: "shared",
    signature: "useShake(target?: MaybeRefOrGetter<HTMLElement | null>): { shake() }",
    desc: "错误反馈横向微振：程序化重启动画（移除类 → 强制 reflow → 挂回），reduced-motion 下自动降级。",
  },
  {
    name: "useSpotlight",
    kind: "shared",
    signature: "useSpotlight(options?: UseSpotlightOptions): { onPointerEnter, onPointerMove, onPointerLeave }",
    desc: "静态光斑指针追踪：rAF 节流把指针百分比写入 --va-spot-x/--va-spot-y，配合 .va-spotlight 消费。",
  },
  {
    name: "useStickToBottom",
    kind: "shared",
    signature: "useStickToBottom(el, opts?): { pinned, onScroll, scrollToBottom(force?) }",
    desc: "贴底跟随滚动：在底部时自动跟随，用户上翻后暂停，滚回底部恢复；同一帧多次调用合并为一次滚动。",
  },
  {
    name: "useCardRegistry",
    kind: "shared",
    signature: "useCardRegistry(): { register, unregister, get, list }",
    desc: "生成式 UI 的场景组件注册表：业务方注册富卡片，CardRenderer 按大模型下发的组件名动态挂载。",
  },

  /* ---------- component：随组件导出 ---------- */
  {
    name: "useToaster",
    kind: "component",
    signature: "useToaster(): { push, dismiss, clear } · vaToaster.push(...)",
    desc: "全局吐司队列：模块级单例（vaToaster）可直接在任意模块调用，也提供组件内 composable 形态。",
  },
  {
    name: "useSelect",
    kind: "component",
    signature: "useSelect(props, emit): { open, active, onKeydown, … }",
    desc: "VaSelect 的逻辑层：键盘导航、类型唤醒、受控展开；可复用于自定义下拉。",
  },
  {
    name: "useDropdown",
    kind: "component",
    signature: "useDropdown(props, emit): { open, close, toggle, onKeydown }",
    desc: "VaDropdown 的逻辑层：锚点定位、点外关闭、Esc 收口与键盘导航。",
  },
  {
    name: "useFloating",
    kind: "component",
    signature: "useFloating(anchor, floating, opts?): { x, y, update }",
    desc: "轻量浮层定位：锚点/浮层矩形 + 视口边界夹取 + 首选方向翻转，无外部依赖。",
  },
  {
    name: "useFocusTrap",
    kind: "component",
    signature: "useFocusTrap(container, enabled): { activate, deactivate }",
    desc: "对话框焦点陷阱：Tab/Shift+Tab 环内循环、初始聚焦、关闭后归还焦点。",
  },
  {
    name: "useConfirm",
    kind: "component",
    signature: "useConfirm(): Promise<boolean> · vaConfirm.open({...})",
    desc: "命令式确认框：await 拿到布尔结果，宿主只需挂一个 VaConfirmHost。",
  },
  {
    name: "useSpotlightCard",
    kind: "component",
    signature: "useSpotlightCard(el): { onPointerMove, onPointerLeave }",
    desc: "VaSpotlightCard 的 3D 倾斜 + 光斑逻辑（glare 数学与 VaTiltCard 对齐），可复用于自定义卡片。",
  },

  /* ---------- runtime：Agentic Runtime ---------- */
  {
    name: "useAgentChat",
    kind: "runtime",
    signature: "useAgentChat(options?): { messages, send, stop, status, … }",
    desc: "会话运行时：SSE 流式消费、消息追加、中断与错误恢复；可接任意 SSE 端点（演示用 mock 流）。",
  },
  {
    name: "createDeltaBuffer",
    kind: "runtime",
    signature: "createDeltaBuffer(options): DeltaBuffer",
    desc: "流式增量缓冲：按帧合并 token 增量，避免逐 token 触发重渲染；与 useAgentChat 同一实现。",
  },
];
