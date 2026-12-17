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
import { computed, ref } from "vue";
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
  const plan = useAgentPlanState();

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
    plan.reset();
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
              { isActiveSession: isActiveSession(targetSessionId) },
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
      { isActiveSession: isActiveSession(targetSessionId) },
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
   * 接入/建立会话 SSE 流（支持全新发起与断线/切换会话重连）
   * 与原实现行为对应：后台执行不随连接断开而中断
   */
  async function connectToSessionStream(
    targetSessionId: string,
    targetTurn: TurnView,
    isPostChat: boolean,
    postBody?: ChatRequestBody
  ) {
    const abortCtrl = new AbortController();
    registry.markRunning(targetSessionId, abortCtrl);

    const startTime = Date.now();
    resetTurnDeltaBuffer(targetTurn); // 新连接新缓冲（同 turn 对象可能被重连复用）

    try {
      const { aborted } = await consumeSSEStream<HarnessStreamEvent>({
        open: () =>
          isPostChat
            ? openChatStream(postBody as ChatRequestBody, t)
            : openSessionStream(targetSessionId, t),
        signal: abortCtrl.signal,
        onEvent: (event) => handleStreamEvent(event, targetTurn, targetSessionId),
        onDone: () => {
          flushTurnDelta(targetTurn); // TASK-114：收尾前提交缓冲，全文完整
          targetTurn.isStreaming = false;
        },
      });
      if (aborted) {
        flushTurnDelta(targetTurn);
        // R1 修复：中止徽标呈现（aborted 事件已发时幂等），不再注入斜体假正文
        targetTurn.abortedReason ??= "user";
      }
    } catch (err: unknown) {
      flushTurnDelta(targetTurn); // 错误文案追加前先落账已收文本（顺序正确）
      const message = (err as { message?: string })?.message || String(err);
      targetTurn.content += t("console.chatStream.callError", { message });
    } finally {
      flushTurnDelta(targetTurn);
      resetTurnDeltaBuffer(targetTurn);
      targetTurn.isStreaming = false;
      // 瞬态状态提示随流收尾清除（turn 对象可能被重连复用，避免残留提示闪现）
      targetTurn.statusNotice = undefined;
      targetTurn.thoughtDuration = Math.round((Date.now() - startTime) / 100) / 10;
      registry.markStopped(targetSessionId);
      // isRunning 为派生值，markStopped 后自动翻转；回底仅限当前查看的会话
      if (options.getActiveSessionId() === targetSessionId) {
        options.scrollToBottom();
      }
      await options.refreshSessions();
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
    void connectToSessionStream(opts.sessionId, reactiveTurn, true, {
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
    });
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
    sendPrompt,
    connectToSessionStream,
    stopExecution,
  };
}

export type ChatStreamApi = ReturnType<typeof useChatStream>;
