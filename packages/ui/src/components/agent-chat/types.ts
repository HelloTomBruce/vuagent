/**
 * VaAgentChat v2 类型定义（注册即渲染 B+，Breaking 重构）
 *
 * v1 的 props 喂纯文本 messages 形态已移除——v2 内联 runtime（useAgentChat），
 * 宿主接入 = 注册组件/工具 + 本组件一个挂载点；渲染零处理。
 */

import type { AgentSuspension, SendMessageOptions } from "../../runtime/useAgentChat.js";
import type { HarnessStreamEvent } from "../../runtime/types.js";

/** 内置组件接入控制（per-instance 渲染闸，设计文档 §2.5） */
export interface AgentChatComponentPolicy {
  /** 允许渲染的内置组件名集合；缺省 = 全部（allow / deny 二选一，同给以 deny 优先） */
  allow?: string[];
  /** 排除法：除这些外全部允许 */
  deny?: string[];
  /** 非允许组件的呈现：fallback 降级卡（缺省，信息可见）/ hidden 整块不渲染 */
  onBlocked?: "fallback" | "hidden";
}

/** 内建渲染特性开关（非组件类轻量特性，缺省全开） */
export interface AgentChatFeatures {
  /** 思考折叠框（默认 true） */
  thought?: boolean;
  /** 中止归因徽标（默认 true） */
  abortedBadge?: boolean;
  /** 流式指示器（默认 true） */
  streamingIndicator?: boolean;
}

export interface AgentChatProps {
  apiBaseUrl?: string;
  /** 响应式：变更时清空消息流并换会话（场景切换的内建化） */
  sessionId?: string;
  /** 会话切换 / 首挂载时的问候语（种子助手消息） */
  greeting?: string;
  /** 标题栏文案 */
  title?: string;
  /** 消息区最大高度（缺省随容器滚动） */
  maxHeight?: number;
  /** 每轮随请求透传（permission / mode / safety / workspaceId…） */
  sendOptions?: Omit<SendMessageOptions, "apiBaseUrl" | "sessionId">;
  /** 空态文案 */
  placeholder?: string;
  /** 隐藏输入区（纯展示态） */
  composerless?: boolean;
  /** 输入区占位文案 */
  composerPlaceholder?: string;
  /** 内置组件接入策略（缺省全量） */
  components?: AgentChatComponentPolicy;
  /** 内建特性开关（缺省全开） */
  features?: AgentChatFeatures;
  /** 渲染 registry 未注册组件块（诊断降级卡）；缺省 false = 普通工具过程块静默 */
  showUnregistered?: boolean;
}

export interface AgentChatEvents {
  /** runtime 事件透传（宿主联动/遥测的唯一挂钩；先于内部归约触发） */
  (e: "event", event: HarnessStreamEvent): void;
  (e: "turn-end"): void;
  (e: "error", err: unknown): void;
  /** 挂起出现（宿主可弹通知等；卡片渲染已内建） */
  (e: "suspension", s: AgentSuspension): void;
  /** 流式期间发起的驱动意图已入队（轮末自动下发；宿主可据此提示「稍后发送」） */
  (e: "ask-queued", prompt: string): void;
  (e: "scroll-to-bottom"): void;
}
