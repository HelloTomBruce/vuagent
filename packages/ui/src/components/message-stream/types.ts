/**
 * VaMessageStream 类型（消息流渲染组件，B+ 提炼）
 *
 * 输入契约 = ui runtime 的块模型（ChatMessage/MessageBlock）：
 * 自建数据域的宿主（如 console）按同形视图模型喂入即可复用整条渲染面；
 * 一站式场景直接用 VaAgentChat（内联 runtime + composer + 本组件）。
 */
import type { ChatMessage } from "../../runtime/useAgentChat.js";

/** 内置组件接入控制（per-instance 渲染闸，设计文档 §2.5） */
export interface MessageStreamComponentPolicy {
  /** 允许渲染的内置组件名集合；缺省 = 全部（allow / deny 二选一，同给以 deny 优先） */
  allow?: string[];
  /** 排除法：除这些外全部允许 */
  deny?: string[];
  /** 非允许组件的呈现：fallback 降级卡（缺省，信息可见）/ hidden 整块不渲染 */
  onBlocked?: "fallback" | "hidden";
}

/** 内建渲染特性开关（缺省全开） */
export interface MessageStreamFeatures {
  /** 思考折叠框（默认 true） */
  thought?: boolean;
  /** 中止归因徽标（默认 true） */
  abortedBadge?: boolean;
  /** 流式指示器（默认 true） */
  streamingIndicator?: boolean;
}

export interface MessageStreamProps {
  /** 块模型消息（ui runtime ChatMessage；含 thought/text/component 块与挂起块） */
  messages: ChatMessage[];
  /** 流式态（流式指示器 / markdown streaming 标记） */
  isStreaming?: boolean;
  /** 中止归因（aborted 事件；非空渲染中止徽标） */
  abortedReason?: string | null;
  /** 空态文案 */
  placeholder?: string;
  /** 消息区最大高度（缺省随容器滚动） */
  maxHeight?: number;
  /** 内置组件接入策略（缺省全量） */
  components?: MessageStreamComponentPolicy;
  /** 内建特性开关（缺省全开） */
  features?: MessageStreamFeatures;
  /** 渲染 registry 未注册组件块（诊断降级卡）；缺省 false = 普通工具过程块静默 */
  showUnregistered?: boolean;
  /** 交互提交胶水（组件 onSubmitAction → 宿主落信封；一站式宿主接 runtime.submitAction） */
  onSubmitAction?: (toolCallId: string, payload: unknown) => void | Promise<void>;
  /** 驱动对话回调（L0 卡经此发起下一轮） */
  ask?: (prompt: string) => void;
  /**
   * 每条消息行根节点的动态属性（class/style/data-* 等）。
   * `data-turn-id` 已由组件原生渲染（值 = message.id），无需在此重复；
   * 典型用途：长会话渲染预算类（content-visibility）等宿主行级策略。
   */
  messageAttrs?: (message: ChatMessage) => Record<string, unknown>;
  /**
   * 按消息隐藏内联思考段（首个 thought 块之外的分段）：返回 true 时不渲染。
   * 宿主过程折叠语义（如 console 的「已完成」摘要条）由此接入——
   * 工具卡经宿主插槽自管显隐，思考分段须走本回调保持同一折叠口径。
   */
  hideInlineThoughtBlocks?: (message: ChatMessage) => boolean;
}

export interface MessageStreamEvents {
  /** 钉底跟随触发（宿主需要感知滚动时） */
  (e: "scroll-to-bottom"): void;
}
