/** VaScrollFollow 的类型定义 */

import type { ScrollToBottomOptions } from "../../composables/useStickToBottom";

export interface ScrollFollowProps {
  /** 距底部多少像素以内视为「贴底」（默认 64；终端等密集内容可传 32） */
  threshold?: number;
  /** 内容区最大高度 px；不设则由外层 flex 约束（组件自带 min-height:0） */
  maxHeight?: number;
  /**
   * 内容高度增长时自动跟随（默认 true）。
   * false = 纯容器：只有宿主显式调用 `scrollToBottom()` 才滚动（如终端关闭 autoScroll）。
   */
  autoFollow?: boolean;
  /**
   * 回底的滚动行为（默认 "auto"）。
   * "smooth" 为一次性平滑滚动，不进入逐帧收敛（避免动画被反复改写打断）；
   * 「布局迟到也一定到底」的场景（历史加载/切会话）请用 "auto"。
   */
  behavior?: ScrollBehavior;
}

export interface ScrollFollowEvents {
  /** 钉底状态变化（false = 用户上翻脱离跟随；宿主「回到底部」按钮显隐用） */
  (e: "update:pinned", pinned: boolean): void;
}

/** 缺省插槽作用域：宿主渲染「回到底部」等产品化控件时取用，不需要模板 ref */
export interface ScrollFollowSlotScope {
  isPinned: boolean;
  scrollToBottom: (options?: ScrollToBottomOptions) => void;
}

export interface ScrollFollowExpose {
  scrollToBottom: (options?: ScrollToBottomOptions) => void;
  isPinned: boolean;
  /** 滚动容器元素（跳转轨定位、外部监听等） */
  el: HTMLElement | null;
}
