/**
 * 聊天流编排层（TASK-113 抽取后瘦身）：
 * 组合五个可复用 hooks（SSE 消费 / 会话运行登记表 / 上下文仪表 / 计划条 / 中止编排），
 * 保留事件分发与活跃会话镜像态。事件归约逻辑在 stream/reducer.ts（纯函数，可单测）。
 *
 * 公开 API 与抽取前逐成员一致（Console.vue / useSessions 零改动）；
 * 0.12.x 派生化重构：isRunning 由 Ref 改为 ComputedRef（registry 单一事实源），
 * 移除零读消费者的 activeAbortController。
 *
 * P1-S6 上移改造（console-capability-packages-p1-design.md §4）：
 * - copy 尾参注入（缺省 identityCopy）：宿主传取词器以本地化文案；
 * - ui 组件注册表初始化副作用移出本模块（数据域零 @vuagent/ui 运行时依赖）——
 *   由宿主装配时调用（console 桥文件承担）；
 * - createDeltaBuffer/DeltaBuffer 消费本包 stream/delta-buffer（单轨反转）。
 */
import { computed, getCurrentScope, onScopeDispose, ref } from "vue";
import { identityCopy, type VaCopyFn } from "../locale.js";
import { createDeltaBuffer } from "../stream/delta-buffer.js";
import type { DeltaBuffer } from "../stream/delta-buffer.js";
import { openChatStream, openSessionStream } from "../api/client.js";
import type { ChatRequestBody } from "../api/client.js";
import { applyStreamEvent, recordSeq } from "../stream/reducer.js";
import { consumeSSEStream } from "./useSSEConnection";
import {
  appendReactiveTurn,
  useSessionRunRegistry,
} from "./useSessionRunRegistry";
import { useContextGauge } from "./useContextGauge";
import { useAgentPlanState } from "./useAgentPlanState";
import { useTurnAbort } from "./useTurnAbort";
import type { ScrollToBottomOptions } from "@vuagent/ui";
import type { HarnessStreamEvent } from "@vuagent/protocol";
import type { TurnView } from "../types";

export interface ChatStreamOptions {
  getActiveSessionId: () => string;
  refreshSessions: () => Promise<void>;
  /** 流式期间的跟随滚动（钉底时才真正滚动）；发送消息用 { force: true } */
  scrollToBottom: (options?: ScrollToBottomOptions) => void;
  /**
   * ui registry 查表注入（评审 C2 修复）：form 卡分发按组件声明的
   * interaction.level（L2 值采集/L3 协作）——缺省 undefined = 不检测，
   * 声明了交互级别的 suspended 会退化 approval 卡（console 装配必须注入）。
   */
  interactionLevelOf?: (toolName: string) => "L2" | "L3" | undefined;
}

export interface SendPromptOptions {
  sessionId: string;
  workspaceId: string;
  modelProfileId?: string;
  permission: string;
  /** 推理档位（能力运行时 P1）：透传 /api/chat，服务端按能力声明裁决 */
  reasoningEffort?: string;
  /** 图片附件（能力运行时 P2）：base64，服务端组装为 content parts */
  images?: Array<{ name: string; mediaType: string; data: string }>;
  /** 附件回显元数据（TASK-050）：user turn 渲染用；dataUrl 仅存在于当日会话内存态 */
  attachments?: Array<{ name: string; kind: "image" | "file"; size: number; dataUrl?: string }>;
}

export function useChatStream(options: ChatStreamOptions, copy: VaCopyFn = identityCopy) {
  const t = copy;
  const chatTurns = ref<TurnView[]>([]);

  // ---- 可复用 hooks（TASK-113）----
  const registry = useSessionRunRegistry(options.getActiveSessionId);
  const gauge = useContextGauge(options.getActiveSessionId, t);
  const plan = useAgentPlanState(options.getActiveSessionId);

  // 活跃会话运行态：registry 是单一事实源，isRunning 为派生值——
  // 会话记帐（sessionRunningMap）与激活会话（activeSessionId）任一变化自动跟随，
  // 切换会话/新建会话/后台流收尾均无需手工回写镜像，根治多入口镜像失同步
  // （曾经的镜像 ref 在「流式中切新建会话」时残留 true，导致新视图 Composer 锁死）
  const isRunning = computed(() => {
    const id = options.getActiveSessionId();
    return id !== "" && registry.sessionRunningMap.get(id) === true;
  });

  function isActiveSession(targetSessionId?: string) {
    return registry.isActiveSession(targetSessionId);
  }

  // ---- text_delta rAF 合帧（TASK-114，消费库共享件 createDeltaBuffer）----
  // delta 累积进缓冲、每帧一次经 reducer 归约（markdown 重渲染同帧节流）；
  // 按目标 turn 分键（WeakMap）——多会话并行流式互不串字；
  // 非文本事件前同步 flush（保块序），流收尾/中止/出错路径 flush 保全文完整。
  const turnDeltaBuffers = new WeakMap<TurnView, DeltaBuffer>();

  function flushTurnDelta(turn: TurnView): void {
    turnDeltaBuffers.get(turn)?.flush();
  }

  function resetTurnDeltaBuffer(turn: TurnView): void {
    turnDeltaBuffers.delete(turn);
  }

  function resetTurns() {
    chatTurns.value = [];
    // 只清当前视图桶：后台会话（多会话并行跑）的计划桶不能被新建聊天误清
    plan.reset(options.getActiveSessionId());
    gauge.reset();
  }

  /** 事件分发：seq 记录 → usage 拦截（仪表）→ traj 追加 → 其余交 reducer 归约 */
  function handleStreamEvent(event: HarnessStreamEvent, turn: TurnView, targetSessionId?: string) {
    // R7 修复：seq 广播序号在入口统一记录——usage/traj 提前 return 的分支
    // 不再绕过（此前 lastSeq 永远落后真实广播序号，增量重连游标会失真）
    recordSeq(turn, event);

    // usage 是会话级事件（不挂在具体 turn 上），先行拦截更新上下文仪表
    if (event.type === "usage") {
      gauge.applyUsageEvent(event, targetSessionId);
      return;
    }

    // traj 是 turn 级轨迹事件：实时追加到当前 assistant turn（对齐 dsh 轨迹随 turn 生长）
    if (event.type === "traj") {
      if (!turn.trajEvents) turn.trajEvents = [];
      turn.trajEvents.push(event.event);
      // 模型重试 / 降级切换：同步到流式指示器（避免终端卡渲染后静默等待重试看似卡死）
      if (event.event.noticeKind === "retry" || event.event.noticeKind === "fallback") {
        turn.statusNotice = event.event.title;
      }
      return;
    }

    // TASK-114：text_delta 合帧——其余事件先 flush 已收文本（保块序）
    if (event.type === "text_delta") {
      let buffer = turnDeltaBuffers.get(turn);
      if (!buffer) {
        buffer = createDeltaBuffer({
          commit: (text) => {
            applyStreamEvent(
              turn,
              { type: "text_delta", delta: text } as HarnessStreamEvent,
              { isActiveSession: isActiveSession(targetSessionId), sessionId: targetSessionId },
              { setPlanSteps: plan.setPlanSteps },
              t,
              { interactionLevelOf: options.interactionLevelOf }
            );
            // 钉底跟随：正文长高后回底。rAF 晚于 Vue DOM patch（scrollHeight 已是新值），
            // isPinned 门控与同帧合并由 useStickToBottom 承担——非 force，用户上翻不打扰
            options.scrollToBottom();
          },
        });
        turnDeltaBuffers.set(turn, buffer);
      }
      buffer.push(event.delta);
      return;
    }

    flushTurnDelta(turn);
    applyStreamEvent(
      turn,
      event,
      { isActiveSession: isActiveSession(targetSessionId), sessionId: targetSessionId },
      {
        setPlanSteps: plan.setPlanSteps,
      },
      t,
      { interactionLevelOf: options.interactionLevelOf }
    );
    // 钉底跟随：thought_delta 长高思考框 / 卡片与审批卡插入等改变消息流高度的事件后
    // 回底（usage/traj 已提前 return，不影响消息流高度，天然不触发）。
    // 后台会话的事件写入缓存 turns 时视图内容未变，钉底态下 scrollTop=scrollHeight
    // 为无感 no-op，非钉底被门控——均无副作用
    options.scrollToBottom();
  }

  /**
   * ══ 持久订阅（2026-12-25 统一订阅架构）══
   * 聊天 = 会话的实时视图：会话打开即挂 GET 流，与「谁发起轮次」解耦——
   * 用户消息（POST 仅作发起）、auto-turn、未来任何 server 发起源，事件统一经
   * 本订阅到达（seq 去重 + Last-Event-ID 断线续传，TASK-100/101 基础设施复用）。
   * POST 响应体改为后台 discard 泵（防反压阻塞服务端写入，不渲染）。
   */

  /** 每会话一条持久订阅（并行多会话流式：按 session 分键互不干扰） */
  interface PersistentSub {
    abort: AbortController;
    open: boolean;
    failures: number;
    /** 会话级广播序号水位（重连 fromSeq 续传——只补未见的，不重放已渲染） */
    lastSeq?: number;
    liveTurn: TurnView | undefined;
    /** 发起方乐观 assistant turn——首个事件到达时绑定（sendPrompt 路径） */
    pendingBind: TurnView | undefined;
  }
  const persistentSubs = new Map<string, PersistentSub>();

  /** 目标 turn 绑定：首个事件绑定发起方乐观 turn（无则新建流式 turn，replay 重建） */
  function resolvePersistentTurn(sessionId: string, event: HarnessStreamEvent): TurnView {
    const sub = persistentSubs.get(sessionId);
    if (!sub) {
      // detach 竞态尾事件：写入孤立 turn（不进任何视图，无害丢弃）
      return {
        id: `turn-orphan-${Date.now()}`,
        role: "assistant",
        content: "",
        isStreaming: false,
        cards: [],
        blocks: [],
        trajEvents: [],
        timestamp: Date.now(),
      };
    }
    if (sub.pendingBind) {
      const t = sub.pendingBind;
      sub.pendingBind = undefined;
      // id 对齐服务端 turnId（重放查重失配修复）：乐观 turn 创建时是前端时间戳
      // （turn-asst-<Date.now()>），而下方重放查重按 turn-asst-<event.turnId> 构造
      // existingId——不对齐则 HMR/断连全量重放时查重必失配，同一轮次被重复
      // append 成双胞胎气泡。绑定时内容尚空（turn_start 先于数据事件，TASK-054），
      // 改 id 无渲染风险
      if (event.type === "turn_start" && typeof event.turnId === "string") {
        t.id = `turn-asst-${event.turnId}`;
      }
      sub.liveTurn = t;
      return t;
    }
    if (sub.liveTurn) {
      // 早退分支补 id 对齐：pendingBind 可能被 turn_start 之外的首事件（乱序重放的
      // text_delta 等）提前消费，真正 turn_start 到达时走本分支——前端时间戳形态
      // 的 id（turn-asst-<数字>）仍需对齐服务端 turnId，否则后续重放查重失配。
      // 已对齐/水合形态（turn-asst-turn-<ts>-<rand>）不被正则命中，不受影响
      if (event.type === "turn_start" && /^turn-asst-\d+$/.test(sub.liveTurn.id)) {
        sub.liveTurn.id = `turn-asst-${event.turnId}`;
      }
      return sub.liveTurn;
    }
    // 2026-12-25 缺陷防御：全量重放/水合竞态下同 turnId 的轮可能已在列
    // （历史水合行、或上一轮心跳的全量重放）——复用并重置重建，绝不重复 append
    // （服务端 seq 已改会话级单调，这里是第二道保险：消息区一条都不多）
    if (event.type === "turn_start") {
      const existingId = `turn-asst-${event.turnId}`;
      const existing = chatTurns.value.find((t) => t.id === existingId);
      if (existing) {
        // existing 取自响应式数组，本身就是代理——直接复用，绝不能 appendReactiveTurn（会二次入列）
        existing.content = "";
        existing.thought = "";
        existing.cards = [];
        existing.blocks = [];
        existing.trajEvents = [];
        existing.isStreaming = true;
        resetTurnDeltaBuffer(existing); // 重放重建前清增量缓冲
        sub.liveTurn = existing;
        return existing;
      }
    }
    const t: TurnView = {
      id:
        event.type === "turn_start"
          ? `turn-asst-${event.turnId}`
          : `turn-asst-${Date.now()}`,
      role: "assistant",
      content: "",
      thought: "",
      isStreaming: true,
      cards: [],
      blocks: [],
      trajEvents: [],
      timestamp: Date.now(),
    };
    const reactive = appendReactiveTurn(chatTurns, t);
    resetTurnDeltaBuffer(reactive); // 新连接新缓冲
    sub.liveTurn = reactive;
    return reactive;
  }

  /** detach 全部订阅（切会话/卸载；desired 清除——重开调度随之失效） */
  function detachPersistentStream(): void {
    for (const sub of persistentSubs.values()) {
      sub.pendingBind = undefined;
      sub.liveTurn = undefined;
      sub.open = false;
      sub.abort.abort();
    }
    persistentSubs.clear();
  }

  // 宿主卸载兜底（2026-12-25）：detach 目前只有切会话路径调用——组件卸载而不切会话时，
  // 5s idle 重开循环会随闭包永久空转（每 5s 一次 GET）。stream-domain 是库，
  // 不能假定宿主记得在 onUnmounted 里调 detach，这里挂 effect 作用域兜底。
  if (getCurrentScope()) {
    onScopeDispose(() => detachPersistentStream());
  }

  /**
   * 幂等挂载：同会话已挂直接返回；连接关闭后按策略延时重开
   * （idle 5s / 错误 1.2s×3 后回落 5s）——单定时器无紧循环。
   */
  function ensurePersistentStream(sessionId: string): void {
    const existing = persistentSubs.get(sessionId);
    if (existing && existing.open) return;
    const sub: PersistentSub = existing ?? {
      abort: new AbortController(),
      open: false,
      failures: 0,
      liveTurn: undefined,
      pendingBind: undefined,
    };
    sub.abort = new AbortController();
    sub.open = true;
    sub.failures = 0;
    persistentSubs.set(sessionId, sub);
    void pumpPersistent(sessionId, sub);
  }

  /** 延时重开（sub 引用校验 + !open 防重入；单定时器无紧循环） */
  function reopenPersistent(sessionId: string, sub: PersistentSub, delayMs: number): void {
    if (persistentSubs.get(sessionId) !== sub) return;
    setTimeout(() => {
      const cur = persistentSubs.get(sessionId);
      if (cur === sub && !cur.open) ensurePersistentStream(sessionId);
    }, delayMs);
  }

  async function pumpPersistent(sessionId: string, sub: PersistentSub): Promise<void> {
    try {
      const { aborted } = await consumeSSEStream<HarnessStreamEvent>({
        open: () => openSessionStream(sessionId, t, sub.lastSeq),
        signal: sub.abort.signal,
        onEvent: (event) => {
          // 会话级 seq 水位（重连续传游标——usage/traj 提前 return 也记录）
          if (typeof event.seq === "number" && event.seq > (sub.lastSeq ?? 0)) {
            sub.lastSeq = event.seq;
          }
          // 首事件登记运行态（stop 按钮可用；sendPrompt 已同步预登记时不换 ctrl）
          if (!registry.sessionRunningMap.get(sessionId)) {
            registry.markRunning(sessionId, sub.abort);
          }
          const turn = resolvePersistentTurn(sessionId, event);
          handleStreamEvent(event, turn, sessionId);
        },
        onDone: () => {
          if (sub.liveTurn) {
            flushTurnDelta(sub.liveTurn);
            sub.liveTurn.isStreaming = false; // [DONE] 收尾（旧实现口径——reducer 无流车道 turn_end case）
          }
          sub.liveTurn = undefined;
          registry.markStopped(sessionId); // [DONE] = run settled
          sub.open = false;
          reopenPersistent(sessionId, sub, 5_000); // idle 重开：心跳 GET 保底触发下一个 auto-turn
        },
      });
      if (aborted) {
        // 本地中止需区分两类来源（2026-12-25 缺陷修复：stop 杀死持久订阅后
        // open 卡 true、ensurePersistentStream 永远早退，会话从此失聪）：
        // - detach（切会话/卸载）：map 已清，此 sub 不再是当前订阅 → 不重连；
        // - stop 兜底 abort（useTurnAbort 对 server 起源轮 abort 的是本订阅的
        //   ctrl）：订阅仍是当前会话的渲染主通道 → 重置 open + 快速重连续传。
        if (persistentSubs.get(sessionId) !== sub) return;
        if (sub.liveTurn) {
          flushTurnDelta(sub.liveTurn);
          sub.liveTurn.isStreaming = false;
        }
        sub.liveTurn = undefined;
        registry.markStopped(sessionId);
        sub.open = false;
        reopenPersistent(sessionId, sub, 1_200);
        return;
      }
      // 异常收尾（服务端重启等，无 [DONE]）
      if (sub.liveTurn) {
        flushTurnDelta(sub.liveTurn);
        sub.liveTurn.isStreaming = false;
      }
      sub.liveTurn = undefined;
      registry.markStopped(sessionId);
      sub.open = false;
      reopenPersistent(sessionId, sub, 5_000);
    } catch (err) {
      if (sub.liveTurn) {
        flushTurnDelta(sub.liveTurn);
        sub.liveTurn.isStreaming = false;
      }
      sub.liveTurn = undefined;
      registry.markStopped(sessionId);
      sub.open = false;
      if (persistentSubs.get(sessionId) !== sub) return; // 已切走：不再重连
      // 重连（上限 3 次；成功 open 后清零，超限回落 idle 5s 慢轮询）
      sub.failures += 1;
      reopenPersistent(sessionId, sub, sub.failures <= 3 ? 1_200 : 5_000);
    }
  }

  /**
   * 发起一轮任务：追加用户 Turn + 流式助手 Turn，随后建立 POST /api/chat 推流
   * （会话创建前置逻辑留在视图层编排）
   */
  async function sendPrompt(prompt: string, opts: SendPromptOptions) {
    const userTurn: TurnView = {
      id: `turn-user-${Date.now()}`,
      role: "user",
      content: prompt,
      ...(opts.attachments?.length ? { attachments: opts.attachments } : {}),
      timestamp: Date.now(),
    };
    chatTurns.value.push(userTurn);

    const assistantTurn: TurnView = {
      id: `turn-asst-${Date.now()}`,
      role: "assistant",
      content: "",
      thought: "",
      thoughtExpanded: true,
      thoughtDuration: 0,
      isStreaming: true,
      cards: [],
      blocks: [],
      trajEvents: [],
      timestamp: Date.now(),
    };
    registry.cacheTurns(opts.sessionId, chatTurns.value);
    // assistant turn 只能经 appendReactiveTurn 入列一次：它既完成追加又读回代理引用，
    // 这里再手动 push 会让同一 turn 出现两份（思考过程/正文双份渲染，R8 回归）
    const reactiveTurn = appendReactiveTurn(chatTurns, assistantTurn);
    // 用户刚发出消息：强制回底（无视钉底状态；两条 turn 均已入列后再滚）
    options.scrollToBottom({ force: true });
    // 发起即运行（同步登记，旧口径保持）：首个持久事件到达时 pump 不换 ctrl
    const sendCtrl = new AbortController();
    registry.markRunning(opts.sessionId, sendCtrl);
    // 持久订阅为渲染主通道：POST 仅作发起语义（响应体后台耗尽防反压，事件经
    // 持久订阅到达并渲染）。乐观 assistant turn 经 pendingBind 与 turn_start 绑定。
    ensurePersistentStream(opts.sessionId);
    const subForBind = persistentSubs.get(opts.sessionId);
    if (subForBind) subForBind.pendingBind = reactiveTurn;
    const body: ChatRequestBody = {
      sessionId: opts.sessionId,
      workspaceId: opts.workspaceId,
      prompt,
      modelProfileId: opts.modelProfileId,
      permission: opts.permission,
      reasoningEffort: opts.reasoningEffort,
      images: opts.images,
      // 落库元数据剥离 dataUrl（服务端不存内容）；JSON 序列化自动丢弃 undefined
      attachments: opts.attachments?.length
        ? opts.attachments.map(({ name, kind, size }) => ({ name, kind, size }))
        : undefined,
    };
    void (async () => {
      try {
        const res = await openChatStream(body, t);
        // 200：后台耗尽响应体（丢弃渲染——防 TCP 缓冲积压反压服务端写入）
        void res.body?.cancel().catch(() => {});
      } catch (err) {
        const bindSub = persistentSubs.get(opts.sessionId);
        if (bindSub) bindSub.pendingBind = undefined;
        reactiveTurn.content += t("console.chatStream.callError", {
          message: err instanceof Error ? err.message : String(err),
        });
        registry.markStopped(opts.sessionId);
        options.scrollToBottom();
      }
    })();
  }

  // 中止编排（R1 顺序知识固化在 useTurnAbort）：isRunning 为派生值，
  // markStopped 后自动翻转，无需镜像回写
  const { stopExecution } = useTurnAbort({
    getActiveSessionId: options.getActiveSessionId,
    registry,
  });

  return {
    chatTurns,
    planSteps: plan.planSteps,
    isPlanVisible: plan.isPlanVisible,
    isPlanExpanded: plan.isPlanExpanded,
    completedStepsCount: plan.completedStepsCount,
    currentRunningStep: plan.currentRunningStep,
    isRunning,
    contextUsed: gauge.contextUsed,
    contextLimit: gauge.contextLimit,
    sessionTokensUsed: gauge.sessionTokensUsed,
    sessionTokensUsedMap: gauge.sessionTokensUsedMap,
    ctxParts: gauge.ctxParts,
    sessionTurnsCache: registry.sessionTurnsCache,
    cacheTurns: registry.cacheTurns,
    getCachedTurns: registry.getCachedTurns,
    sessionRunningMap: registry.sessionRunningMap,
    resetTurns,
    /** 计划面板分桶入口（会话切换清桶 / 历史水合按会话写桶——useSessions 消费） */
    plan,
    sendPrompt,
    ensurePersistentStream,
    detachPersistentStream,
    stopExecution,
  };
}

export type ChatStreamApi = ReturnType<typeof useChatStream>;
