/**
 * 贴底跟随滚动（stick-to-bottom）：与 VaTerminalLog 的「贴底时跟随，上翻暂停」同一约定。
 *
 * 修复痛点：流式输出期间每个 SSE 数据块都无条件 scrollTop = scrollHeight，
 * 用户上翻查看历史时被持续拽回底部，滚轮与强制滚动互相打架导致「一卡一卡」。
 *
 * 行为契约：
 * - 用户处于底部（距底 < threshold px，默认 64）时，流式内容自动跟随到底；
 * - 用户主动上翻超过阈值后，流式期间不再强制滚动，阅读位置保持稳定；
 * - 用户滚回底部自动恢复跟随；发送消息 / 切换会话等场景走 force 通道强制回底；
 * - 同一帧内的多次调用经 requestAnimationFrame 合并为一次滚动。
 */
// type 成员必须内联（import { type X }）：registry 共享模块内联器会剥整句 import type 的
// type 语义，拷出单文件在严格 ESM 宿主会因值导入类型而报错
import { getCurrentInstance, onBeforeUnmount, ref, type Ref } from "vue";

/** 默认距底部多少像素以内视为「贴底」（聊天流内容较高，略宽于终端流的 32px） */
export const BOTTOM_THRESHOLD_PX = 64;

export interface ScrollToBottomOptions {
  /** 强制滚到底（用户发送消息 / 切换会话等显式上下文），无视当前钉底状态 */
  force?: boolean;
}

export interface UseStickToBottomOptions {
  /** 距底部多少像素以内视为「贴底」（默认 64；终端流等密集内容可用 32） */
  threshold?: number;
  /**
   * 回底的滚动行为（默认 "auto"）。
   * "smooth" 为一次性平滑滚动，**不进入逐帧收敛**（反复改写会与动画互相打断）；
   * 需要「布局迟到也一定到底」的场景（历史加载/切会话）请用 "auto"。
   */
  behavior?: ScrollBehavior;
}

export function useStickToBottom(
  scrollRef: Ref<HTMLElement | null>,
  options?: UseStickToBottomOptions,
) {
  const threshold = options?.threshold ?? BOTTOM_THRESHOLD_PX;
  const behavior: ScrollBehavior = options?.behavior ?? "auto";

  /** 是否钉在底部（跟随流式输出）；用户上翻超过阈值即解除 */
  const isPinned = ref(true);

  let rafId: ReturnType<typeof requestAnimationFrame> | null = null;
  let pendingForce = false;
  let disposed = false;
  /** 强制收敛期（**仅 force 开启**）截止时刻与起点 */
  let followDeadline = 0;
  let followStartedAt = 0;
  /** 上一帧观察到的 scrollHeight（判断内容是否仍在长高） */
  let followedHeight = -1;
  /** 高度连续稳定的帧数（收敛判据） */
  let stableFrames = 0;

  /**
   * force 的布局校正（为什么需要）：
   * force 语义是「必须回到底部」（发送消息 / 切会话 / 历史加载），但**调用时刻的
   * scrollHeight 往往还没反映新内容**——
   *   - Vue 的 DOM patch 可能晚于本帧（历史直接落盘后一次性渲染）；
   *   - `content-visibility: auto` 的消息行按内在尺寸估算，滚动时逐行物化会改变总高；
   *   - 字体/图片加载后高度再变。
   * 实测（console 历史加载）：写入时 scrollHeight=视口高 → 被钳在 0；40ms 后长到 2427；
   * 又过 10ms 再变 2598。单次写入必然落空。
   *
   * 因此 force 后进入「关注期」，逐帧贴底直到：内容高度连续 FOLLOW_STABLE_FRAMES 帧
   * 不再变化且已到底（收敛），或超出 FOLLOW_MAX_MS（安全阀），或用户上翻（立即停）。
   */
  const FOLLOW_MAX_MS = 4000;
  const FOLLOW_STABLE_FRAMES = 10;

  /** 依据当前滚动位置重算钉底状态（滚动容器 scroll 事件里调用） */
  function updatePinned() {
    const el = scrollRef.value;
    if (!el) return;
    isPinned.value = el.scrollHeight - el.scrollTop - el.clientHeight < threshold;
  }

  /** 用户输入意图时间戳（wheel / touchmove / keydown）——「上翻」的权威信号；-Infinity = 从未 */
  let userIntentAt = Number.NEGATIVE_INFINITY;

  /**
   * 滚动事件处理器（模板里 @scroll.passive 绑定）。
   *
   * 关注期（force 后）内不能凭几何量判定「用户上翻」：
   * 程序化贴底会触发浏览器滚动锚定 / content-visibility 行物化，scrollTop 与
   * scrollHeight 在随后几帧内变动，事件里的「离底距离」根本不代表用户意图
   * （实测：刚贴底后高度 2427→2598，事件算出剩 171px，被误判为上翻，跟随立即中断）。
   * 因此关注期内只认用户输入事件（onUserScrollIntent）；关注期结束后恢复几何判定。
   */
  function onScroll() {
    const now = performance.now();
    // 仅「强制收敛期」内忽略滚动事件（自身写入/滚动锚定/行物化都会改写 scrollTop）；
    // 流式跟随期（非 force）必须让几何量即时生效，否则用户上翻会被逐帧拽回。
    if (now < followDeadline && userIntentAt < followStartedAt) return;
    updatePinned();
  }

  /**
   * 用户滚动意图（wheel / touchmove / keydown 绑定）：
   * 强制收敛期内这是解除跟随的唯一依据——用户真的动手了才停下来。
   */
  function onUserScrollIntent() {
    userIntentAt = performance.now();
    updatePinned();
  }

  /**
   * 请求滚到底部：默认仅在钉底状态下生效（跟随模式），force 时无条件滚动。
   * 同一帧内多次调用合并为一次执行（rafId 去重）；进入收敛期后逐帧校正直到
   * 内容高度稳定且贴底——布局可能晚于调用时刻（DOM patch / content-visibility
   * 内在尺寸 / 字体与图片），单次写入会落空（见 FOLLOW_MAX_MS 注释）。
   */
  function scrollToBottom(options?: ScrollToBottomOptions) {
    // SSR / 无 rAF 环境（Node SSR 渲染期调用是合法路径，如 message-stream 的
    // immediate watch）：没有帧调度就没有滚动可言，静默跳过即可
    if (typeof requestAnimationFrame !== "function") return;
    if (behavior === "smooth") {
      // 平滑为一次性：不进收敛、不做帧循环
      if (options?.force) pendingForce = true;
      if (rafId !== null) return;
      rafId = requestAnimationFrame(tick);
      return;
    }
    if (options?.force) {
      pendingForce = true;
      // 只有 force 进入收敛期：调用时刻的 scrollHeight 未必已反映新内容
      // （DOM patch / content-visibility 行物化 / 字体图片），单帧写入会落空。
      const now = performance.now();
      followStartedAt = now;
      followDeadline = now + FOLLOW_MAX_MS;
      followedHeight = -1;
      stableFrames = 0;
    }
    if (rafId !== null) return;
    rafId = requestAnimationFrame(tick);
  }

  /**
   * 单帧滚动执行：force 或钉底态下贴底。
   * 关注期内（force 开启）逐帧跟进——内容迟到的布局变化会持续被拉回底部。
   */
  function tick() {
    rafId = null;
    if (disposed) return;
    const now = performance.now();
    const force = pendingForce;
    pendingForce = false;
    const el = scrollRef.value;
    /** 是否处于 force 收敛期，且用户尚未介入（介入 = 用户滚轮/触摸/键盘晚于收敛起点） */
    const following = now < followDeadline && userIntentAt < followStartedAt;
    if (!el) {
      // 组件可能尚未挂载（hero → 会话视图）：收敛期内继续等
      if (following) rafId = requestAnimationFrame(tick);
      return;
    }
    // 用户上翻：普通跟随立即停；强制收敛期内用户一旦介入也停
    if (!force && !following && !isPinned.value) return;
    if (!force && following && userIntentAt >= followStartedAt) return;
    if (behavior === "smooth") {
      el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
      isPinned.value = true;
      return;
    }
    el.scrollTop = el.scrollHeight;
    // 回到底部即恢复跟随；收敛期内用户未介入时才回写（避免覆盖用户上翻）
    if (force || following) isPinned.value = true;

    // 收敛判据：高度不再变化且已贴底 → 收手，避免长期占用帧
    const height = el.scrollHeight;
    if (height === followedHeight) stableFrames += 1;
    else {
      followedHeight = height;
      stableFrames = 0;
    }
    const atBottom = height - el.scrollTop - el.clientHeight <= threshold;
    if (following && !(atBottom && stableFrames >= FOLLOW_STABLE_FRAMES)) {
      rafId = requestAnimationFrame(tick);
    }
  }

  function dispose() {
    disposed = true;
    followDeadline = 0;
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
      pendingForce = false;
    }
  }

  // 仅在组件作用域内注册卸载钩子（单测等非组件环境直接调 dispose）
  if (getCurrentInstance()) {
    onBeforeUnmount(dispose);
  }

  return { isPinned, onScroll, onUserScrollIntent, updatePinned, scrollToBottom, dispose };
}
