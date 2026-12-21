/**
 * @vuagent/ui - useAgentChat Composable
 * 前端流式状态机：驱动 MessageBlock 混合流、处理 SSE 事件与 HITL 动作回调
 *
 * v0.14：事件词表从已退役的 UIStreamEvent 迁移至 HarnessStreamEvent
 * （server SSE 直发词表，全链路单一事实来源——TASK-056 退役计划条件 1 兑现）。
 * 同步获得：thought_delta 思考链（独立 thought 块，rAF 合帧）、suspended/resumed
 * 挂起面（suspensions，审批/表单卡的数据源）、aborted/usage 事件面。
 * ui_agent_plan / ui_code_diff / ui_terminal_log / ui_metric_chart 四个直发卡事件
 * 不在 runtime 内建卡（console 的 reducer 专属渲染通道），宿主经 onEvent 自行消费。
 */

import { getCurrentInstance, onBeforeUnmount, ref, shallowRef } from "vue";
import type {
  CustomProviderConfig,
  HarnessStreamEvent,
  MessageBlock,
  UIActionEnvelope,
} from "./types.js";
import { getAgentComponent, setupDefaultAgentRegistry } from "./registry.js";
import { resolveSuspensionMaterialization } from "./suspension-materialization.js";
import {
  UIActionLocalValidationError,
  localValidationSchemaOf,
  validateValuesLocally,
} from "./interaction-validation.js";
import { consumeSSEStream } from "./sse.js";
import { createDeltaBuffer } from "./useDeltaBuffer.js";
import { useVaCopy } from "../locale/index.js";
import {
  clearAllFormFieldErrors,
  clearFormFieldErrors,
  setFormFieldErrors,
  toFieldErrorRecord,
} from "./form-errors.js";
import { clearAllPlanStepsMirrors } from "./plan-steps-mirror.js";

export interface ChatMessage {
  id: string;
  role: "user" | "assistant" | "system";
  content?: string;
  blocks?: MessageBlock[];
  createdAt: number;
  /**
   * 该消息自身的流式态（多轮宿主按轮携带；ui runtime 单活跃轮可省略，
   * 组件回落到全局 isStreaming prop）。思考段等 per-message 时序呈现以此为准，
   * 避免旧轮在会话级 isRunning 下被误标「正在思考中」。
   */
  streaming?: boolean;
}

/**
 * UiComponentRenderResult 的本地消费形态（对齐 protocol stream.ts 同名接口；
 * 非导出——不进发布类型面与卡口名集合，形状漂移由事件快照测试兜底）：
 * 模型调用 ui_* 工具后 server 经 tool_call_result.data 传出，前端据
 * component 名分发到注册的 Va* 卡片渲染。
 */
interface UiComponentRenderResultShape {
  rendered?: boolean;
  component?: string;
  props?: Record<string, unknown>;
}

/**
 * HITL 挂起面（suspended/resumed 事件的数据形态）。
 *
 * ⚠️ 程序化状态面（v0.14 注册即渲染 B 起降级）：渲染唯一事实源 = 消息块管线
 * （挂起物化为组件块，走 registry 渲染 + submitAction 提交通路）——本接口仅供
 * 宿主程序化访问（遥测 / @suspension 通知 / 调试），**勿用于渲染**。
 * 退役条件：L3（collab）物化方案落地后，整体收敛为块的 computed 派生视图。
 */
export interface AgentSuspension {
  actionId: string;
  toolName: string;
  args: Record<string, unknown>;
  /** 挂起超时窗（毫秒；服务端超时裁决后以 resumed reason=timeout 通知） */
  timeoutMs: number;
  /** pending 挂起中 / submitted 已提交 / approved·denied 审批终态 / cancelled·timeout 放弃终态 */
  status: "pending" | "submitted" | "approved" | "denied" | "cancelled" | "timeout";
  /** resumed 携带的载荷原样透传（审批 reason / 表单收口原因等） */
  payload?: unknown;
  /**
   * 挂起种类（宿主渲染分轨数据源，避免各宿主自行按 toolName 猜）：
   * approval = 审批闸挂起（requiresApproval，registry 无声明亦归此类——保守口径）；
   * form = 表单交互挂起（registry 声明 interaction.level = L2）；
   * collab = 协作计划挂起（registry 声明 interaction.level = L3 且 collaborative）。
   * server 侧 suspended 事件来自审批闸（executor L357）与表单/协作挂起（L457）
   * 两个通道，单靠 toolName 无法区分——此处按 agent registry 的交互声明归一。
   */
  kind: "approval" | "form" | "collab";
}

export interface UseAgentChatOptions {
  apiBaseUrl?: string;
  sessionId?: string;
  onEvent?: (event: HarnessStreamEvent) => void;
  onTurnEnd?: () => void;
  onError?: (err: any) => void;
  /** usage 事件（步级 token 计量）回调；同时计入 lastUsage */
  onUsage?: (event: Extract<HarnessStreamEvent, { type: "usage" }>) => void;
  /**
   * 交互提交传输通道（可选宿主接管；local-first 演示与无后端宿主的注入缝）。
   * 缺省 undefined = fetch `${apiBaseUrl}/api/action/${toolCallId}`（既有行为）。
   * 注入后提交通路整体替换（信封已是最终出参；本地预校验/在途去重/乐观更新
   * 照常执行），与 console CardRenderer 的 onSubmitAction prop 注入同一条设计
   * 硬边界——组件零 fetch。抛错走通用失败语义（乐观更新不发生）；**422
   * fieldErrors 的就地回显由宿主负责**——用导出的 setFormFieldErrors(toolCallId,
   * errors) 写入通道后抛出/返回均可；返回值原样透传给调用方。
   */
  actionTransport?: (
    toolCallId: string,
    envelope: UIActionEnvelope
  ) => Promise<unknown>;
}

export interface SendMessageOptions {
  apiBaseUrl?: string;
  sessionId?: string;
  workspaceId?: string;
  mode?: "code" | "plan" | "ask";
  safety?: "auto" | "review";
  /** 权限档（透传 /api/chat；缺省走服务端配置） */
  permission?: string;
  /**
   * mid-turn resume（TASK-101 v0.14 转正，与 /api/chat 请求体同名字段透传）：
   * 从指定 checkpoint 快照续跑；豁免清单内工具命中快照 (name, args) 时回放原值
   * 不重发执行器。仅显式携带时生效，缺省路径行为不变（诚实语义：续跑是叠加选项）。
   */
  resumeFromCheckpointId?: string;
  resumeSideEffectFreeTools?: string[];
  contextFiles?: Array<{ path: string; content?: string }>;
  headers?: Record<string, string>;
  providerConfig?: CustomProviderConfig;
}

export function useAgentChat(options: UseAgentChatOptions = {}) {
  // 兜底初始化：宿主若未显式调用 setupDefaultAgentRegistry()，这里确保内置组件已注册（幂等）。
  // 注意这是运行时调用而非模块顶层副作用，不影响消费方 tree-shaking。
  setupDefaultAgentRegistry();

  // i18n 文案插值器（i18n-plan §3.1）：本地预校验/在途去重等错误信息经目录取词
  const { t } = useVaCopy();

  const messages = ref<ChatMessage[]>([]);
  const isStreaming = ref(false);
  const error = ref<string | null>(null);
  /** HITL 挂起面（跨消息聚合；程序化状态面，渲染勿消费——见 AgentSuspension 注释与退役条件） */
  const suspensions = ref<AgentSuspension[]>([]);
  /** 已物化为挂起块的 actionId 集合：其后到场的 tool_call_result 不得覆盖审批卡终态 */
  const suspensionBlockIds = new Set<string>();
  /** 最近一次 usage 事件（步级 token 计量；宿主仪表数据源） */
  const lastUsage = ref<Extract<HarnessStreamEvent, { type: "usage" }> | null>(null);
  /** 中止归因（aborted 事件；user/timeout/preempt/process_restart/token_budget） */
  const abortedReason = ref<Extract<HarnessStreamEvent, { type: "aborted" }>["reason"] | null>(
    null
  );
  /** 续跑归因（turn_start.resumedCheckpointId；null = 本轮非续跑）——宿主徽标数据源 */
  const resumedFromCheckpointId = ref<string | null>(null);

  // 当前正在流式接收的助手消息引用。
  // 注意保存的是 messages 数组内的响应式代理（而非原始对象）：
  // 流式期间对 blocks/content 的写入必须经代理触发依赖更新，
  // 否则 rAF commit 后模板不会重渲（绕过缓冲的直写点由此杜绝）。
  const currentAssistantMsg = shallowRef<ChatMessage | null>(null);

  // ---- 流式 rAF 合帧（TASK-104，TASK-114 抽离为共享件 runtime/useDeltaBuffer）----
  // delta 只进缓冲，requestAnimationFrame 每帧一次 commit 到响应式 block；
  // markdown 重解析随 commit 同帧节流。响应式链路唯一写入点就是 commit 回调。
  // v0.14：正文（text）与思考链（thought）各自独立缓冲——两类 delta 交错到达时
  // 各归各位，互不串写（thought_delta 进 text 缓冲是旧词表时代不存在的问题，
  // Harness 词表下两条流并行，独立缓冲是块序正确的唯一保障）。
  let bufferBlock: Extract<MessageBlock, { kind: "text" }> | null = null;
  const textBuffer = createDeltaBuffer({
    commit: (text) => {
      if (bufferBlock && text) {
        bufferBlock.content += text;
      }
    },
  });
  let thoughtBufferBlock: Extract<MessageBlock, { kind: "thought" }> | null = null;
  const thoughtBuffer = createDeltaBuffer({
    commit: (text) => {
      if (thoughtBufferBlock && text) {
        thoughtBufferBlock.content += text;
      }
    },
  });

  /**
   * 即时 flush：取消待执行帧并同步提交缓冲（幂等）。
   * 复制/截图等需要立刻取全文的场景，以及流结束 / 错误 / 组件卸载路径
   * 统一走这里，保证流式结束时全文完整无丢字。
   */
  const flushNow = () => {
    textBuffer.flush();
    thoughtBuffer.flush();
  };
  /** 丢弃缓冲：clearMessages/setMessages 换血消息时旧块已不可达，无需提交 */
  const dropTextBuffer = () => {
    textBuffer.drop();
    thoughtBuffer.drop();
    bufferBlock = null;
    thoughtBufferBlock = null;
  };

  /**
   * 流代际与在途连接（会话切换隔离的唯一事实源）。
   *
   * 为什么需要：挂起窗口可达 180s，切会话恰是高频路径。若只清屏不终止在途流，
   * 旧流后续事件会在空列表里 `ensureAssistantMessage()` 重建消息（文本/审批卡
   * 泄漏进新会话），且 isStreaming 恒 true 使新会话首轮 sendMessage 被静默拒绝。
   *
   * 语义：generation 自增即作废旧流——事件/终态/错误三处入口一律先校验 `live()`，
   * 旧流的一切落账动作失效；同时 abort 连接省 token。
   */
  let streamGeneration = 0;
  let activeStreamController: AbortController | null = null;

  /**
   * 终止在途轮（换会话 / 宿主主动中止的唯一入口）。
   * ① 代际自增作废旧流；② 断开连接；③ 复位流式态与当前轮引用。
   */
  const abort = () => {
    streamGeneration += 1;
    activeStreamController?.abort();
    activeStreamController = null;
    flushNow();
    isStreaming.value = false;
    currentAssistantMsg.value = null;
  };

  /** 清洗或追加流式块（rAF 合帧版）：kind 决定落点（text/thought 各自成块） */
  function appendBufferedDelta<K extends MessageBlock["kind"] & ("text" | "thought")>(
    msg: ChatMessage,
    kind: K,
    delta: string,
    buffers: {
      current: Extract<MessageBlock, { kind: K }> | null;
      set: (b: Extract<MessageBlock, { kind: K }> | null) => void;
      push: (d: string) => void;
      flushOther: () => void;
    }
  ) {
    if (!msg.blocks) {
      msg.blocks = [];
    }
    const lastBlock = msg.blocks[msg.blocks.length - 1];
    let target: Extract<MessageBlock, { kind: K }>;
    if (lastBlock && lastBlock.kind === kind) {
      target = lastBlock as Extract<MessageBlock, { kind: K }>;
    } else {
      msg.blocks.push(
        kind === "text"
          ? { id: `blk-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, kind: "text", content: "" }
          : { id: `thb-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, kind: "thought", content: "" }
      );
      // 从响应式数组读回代理引用：commit 经代理写入才能触发依赖更新
      target = msg.blocks[msg.blocks.length - 1] as Extract<MessageBlock, { kind: K }>;
    }

    if (buffers.current && buffers.current !== target) {
      // 防御层：正常链路结构事件前已 flush；此处兜底跨块缓冲串字，旧块缓冲立即提交保块序
      buffers.flushOther();
    }
    buffers.set(target);
    buffers.push(delta);
  }

  const appendTextDelta = (msg: ChatMessage, delta: string) => {
    appendBufferedDelta(msg, "text", delta, {
      current: bufferBlock,
      set: (b) => (bufferBlock = b),
      push: (d) => textBuffer.push(d),
      flushOther: () => thoughtBuffer.flush(),
    });
  };

  const appendThoughtDelta = (msg: ChatMessage, delta: string) => {
    appendBufferedDelta(msg, "thought", delta, {
      current: thoughtBufferBlock,
      set: (b) => (thoughtBufferBlock = b),
      push: (d) => thoughtBuffer.push(d),
      flushOther: () => textBuffer.flush(),
    });
  };

  // 组件作用域内注册卸载钩子：卸载时强制 flush，缓冲文本不丢
  // （单测等非组件环境无实例，自然跳过）
  if (getCurrentInstance()) {
    onBeforeUnmount(flushNow);
  }

  /**
   * 查找组件块（当前流式助手消息内）
   */
  const findComponentBlock = (toolCallId: string) => {
    if (!currentAssistantMsg.value?.blocks) return null;
    return currentAssistantMsg.value.blocks.find(
      (b) => b.kind === "component" && b.toolCallId === toolCallId
    ) as Extract<MessageBlock, { kind: "component" }> | undefined;
  };

  /**
   * 全局块查找（跨消息倒序）：挂起块终态翻转 / submitAction 乐观更新的稳健定位——
   * 挂起块物化在触发轮消息里，resumed 可能晚于 currentAssistantMsg 切换到达
   */
  const findComponentBlockById = (toolCallId: string) => {
    for (let i = messages.value.length - 1; i >= 0; i--) {
      const blocks = messages.value[i].blocks;
      const hit = blocks?.find((b) => b.kind === "component" && b.toolCallId === toolCallId);
      if (hit) return hit as Extract<MessageBlock, { kind: "component" }>;
    }
    return undefined;
  };

  /**
   * 挂起物化为组件块（注册即渲染 B 阶段）。
   * 关键事实：审批闸挂起的 actionId === 被挂起工具调用的 toolCallId——
   * tool_call_start/executing 已为该 id 创建同名过程块，因此挂起到达时的
   * 正确动作是「就地转化」该块（组件名/args 换形为审批/表单卡），而非新建；
   * suspended 重放与转化后重复到达均安全（幂等）。
   * 物化规则（L1/L2 直挂 / 审批闸兜底 / L3 跳过）全部收敛在
   * resolveSuspensionMaterialization 策略表（suspension-materialization.ts，
   * 纯函数 + 单测钉死）——本状态机只按计划执行，不含规则判断与呈现文案；
   * 转化过的块 id 记入 suspensionBlockIds：其后到场的 tool_call_result /
   * tool_call_executing（审批后真实执行/超时驳回/重放补发）不得覆盖挂起卡。
   */
  function materializeSuspensionBlock(event: Extract<HarnessStreamEvent, { type: "suspended" }>) {
    const plan = resolveSuspensionMaterialization({
      toolName: event.toolName,
      args: event.args as Record<string, unknown> | undefined,
      timeoutMs: event.timeoutMs,
      riskLevel: event.riskLevel,
      // M5 审计面：硬底线命中标记透传到卡 args——registry propAdapter 据此隐藏
      // 「本会话总是允许」入口（硬底线永不进 allowlist）
      floor: event.floor,
      enforcement: event.enforcement,
      now: Date.now(),
      lookupInteractionLevel: (name) => getAgentComponent(name)?.interaction?.level,
    });
    if (plan.strategy === "skip") return;
    const msg = ensureAssistantMessage();
    if (!msg.blocks) msg.blocks = [];

    const existing = msg.blocks.find(
      (b) => b.kind === "component" && b.toolCallId === event.actionId
    ) as Extract<MessageBlock, { kind: "component" }> | undefined;
    if (existing) {
      existing.componentName = plan.componentName;
      existing.args = plan.args;
      existing.status = "executing";
      suspensionBlockIds.add(event.actionId);
      return;
    }
    msg.blocks.push({
      id: event.actionId,
      kind: "component",
      toolCallId: event.actionId,
      componentName: plan.componentName,
      status: "executing",
      args: plan.args,
    });
    suspensionBlockIds.add(event.actionId);
  }

  /** 挂起面按 actionId 定位（suspended/resumed/submitAction 三方共用的主键） */
  const findSuspension = (actionId: string) =>
    suspensions.value.find((s) => s.actionId === actionId);

  /**
   * 核心：处理单条 HarnessStreamEvent（server SSE 直发词表）
   */
  const handleStreamEvent = (event: HarnessStreamEvent) => {
    options.onEvent?.(event);

    // 合帧纪律：仅 text/thought delta 进缓冲；其余事件（结构变化 / 终态 / 错误）
    // 处理前先同步 flush——块结构切换时已收文本先就位（保块序），
    // 终态与错误事件保证流式结束时全文完整无丢字。
    if (event.type !== "text_delta" && event.type !== "thought_delta") {
      flushNow();
    }

    switch (event.type) {
      case "turn_start": {
        isStreaming.value = true;
        resumedFromCheckpointId.value = event.resumedCheckpointId ?? null;
        ensureAssistantMessage();
        break;
      }

      case "turn_end": {
        isStreaming.value = false;
        if (currentAssistantMsg.value?.blocks) {
          currentAssistantMsg.value.blocks = currentAssistantMsg.value.blocks.filter(
            (b) => b.kind !== "component" || (b.componentName && b.componentName !== "unknown")
          );
        }
        currentAssistantMsg.value = null;
        options.onTurnEnd?.();
        break;
      }

      case "text_delta": {
        ensureAssistantMessage();
        appendTextDelta(currentAssistantMsg.value!, event.delta);
        break;
      }

      case "thought_delta": {
        ensureAssistantMessage();
        appendThoughtDelta(currentAssistantMsg.value!, event.delta);
        break;
      }

      case "tool_call_start": {
        const msg = ensureAssistantMessage();
        if (!msg.blocks) msg.blocks = [];
        const existing = findComponentBlock(event.toolCallId);
        if (!existing) {
          msg.blocks.push({
            id: event.toolCallId,
            kind: "component",
            toolCallId: event.toolCallId,
            componentName: event.toolName,
            status: "streaming",
            args: {},
          });
        }
        break;
      }

      case "tool_call_args_delta": {
        const block = findComponentBlock(event.toolCallId);
        if (block) {
          block.args = { ...block.args, ...event.partialArgs };
        }
        break;
      }

      case "tool_call_executing": {
        // 挂起块保护（与 tool_call_result 同盾）：物化后的审批/表单卡不得被
        // executing 改写——事件重放/重连补发 executing 会把 status 翻回 executing
        // （卡片回退待审批）且 componentName 被工具名覆盖（卡片隐藏）
        // 入口已统一 flush（见 handleStreamEvent 顶部），此处不再重复提交缓冲
        if (suspensionBlockIds.has(event.toolCallId)) break;
        const block = findComponentBlock(event.toolCallId);
        if (!block) {
          const msg = ensureAssistantMessage();
          if (!msg.blocks) msg.blocks = [];
          msg.blocks.push({
            id: event.toolCallId,
            kind: "component",
            toolCallId: event.toolCallId,
            componentName: event.toolName,
            status: "executing",
            args: (event.args as Record<string, any>) || {},
          });
        } else {
          block.status = "executing";
          if (event.toolName) block.componentName = event.toolName;
          block.args = { ...block.args, ...(event.args as Record<string, any>) };
        }
        break;
      }

      case "tool_call_result": {
        // 挂起块保护：审批后的真实执行结果不覆盖审批卡终态呈现（resumed 已定）
        // 入口已统一 flush（见 handleStreamEvent 顶部），此处不再重复提交缓冲
        if (suspensionBlockIds.has(event.toolCallId)) break;
        const block = findComponentBlock(event.toolCallId);
        if (!block) {
          // 无 start/executing 前置的结果（如历史重放缺前序事件）：按结果直建
          const msg = ensureAssistantMessage();
          if (!msg.blocks) msg.blocks = [];
          const created: Extract<MessageBlock, { kind: "component" }> = {
            id: event.toolCallId,
            kind: "component",
            toolCallId: event.toolCallId,
            componentName: event.toolName,
            status: event.status === "error" ? "error" : "done",
            args: {},
          };
          applyToolCallResult(created, event);
          msg.blocks.push(created);
          break;
        }
        block.status = event.status === "error" ? "error" : "done";
        applyToolCallResult(block, event);
        break;
      }

      case "suspended": {
        flushNow();
        if (!findSuspension(event.actionId)) {
          suspensions.value.push({
            actionId: event.actionId,
            toolName: event.toolName,
            args: event.args,
            timeoutMs: event.timeoutMs,
            status: "pending",
            kind: resolveSuspensionKind(event.toolName),
          });
          // 注册即渲染（B 阶段）：挂起物化为组件块——渲染唯一事实源 = 块管线
          // （registry 查表挂载 + submitAction 提交通路 + 归轮/恢复天然正确），
          // suspensions 数组降级为程序化状态面（resumed 双写同步）
          materializeSuspensionBlock(event);
        }
        break;
      }

      case "resumed": {
        flushNow();
        const entry = findSuspension(event.actionId);
        if (entry) {
          entry.payload = event.payload;
          entry.status = resolveSuspensionStatus(event.payload);
        }
        // 块管线终态翻转（渲染事实源与数组双写同步）：propAdapter 据此映射终态呈现
        const block = findComponentBlockById(event.actionId);
        if (block) {
          block.status = "done";
          block.result = event.payload;
        }
        break;
      }

      case "aborted": {
        flushNow();
        abortedReason.value = event.reason;
        isStreaming.value = false;
        // 轮次已终结：复位当前助手消息引用，下一轮 ensureAssistantMessage 新建
        // （否则新轮 delta 会串写到上一轮被中止的消息块里）
        currentAssistantMsg.value = null;
        break;
      }

      case "error": {
        flushNow();
        isStreaming.value = false;
        error.value = event.message;
        // 同 aborted：错误终结轮次，复位引用防跨轮串写（turn_end 同款语义）
        currentAssistantMsg.value = null;
        options.onError?.(new Error(event.message));
        break;
      }

      case "usage": {
        lastUsage.value = event;
        options.onUsage?.(event);
        break;
      }

      // traj 是轨迹台账信封、四个 ui_* 是直发卡事件（console reducer 专属渲染通道）：
      // runtime 不内建渲染，宿主经 onEvent 自行消费
      default:
        break;
    }
  };

  /** 确保有活跃助手消息（响应式代理入列，写入路径见 currentAssistantMsg 注释） */
  function ensureAssistantMessage(): ChatMessage {
    if (!currentAssistantMsg.value) {
      const msg: ChatMessage = {
        id: `msg-${Date.now()}`,
        role: "assistant",
        blocks: [],
        createdAt: Date.now(),
      };
      messages.value.push(msg);
      currentAssistantMsg.value = messages.value[messages.value.length - 1];
    }
    return currentAssistantMsg.value!;
  }

  /** tool_call_result 落块：UiComponentRenderResult（rendered）→ 组件名替换 + props 进 result */
  function applyToolCallResult(
    block: Extract<MessageBlock, { kind: "component" }>,
    event: Extract<HarnessStreamEvent, { type: "tool_call_result" }>
  ) {
    block.error = event.error;
    const rendered = event.data as UiComponentRenderResultShape | null | undefined;
    if (
      rendered &&
      typeof rendered === "object" &&
      rendered.rendered &&
      typeof rendered.component === "string" &&
      rendered.component
    ) {
      // 契约 UI 工具：组件名以 render 结果为准（ui_* 工具 → 注册组件名），props 即渲染入参
      block.componentName = rendered.component;
      block.result = (rendered.props ?? {}) as Record<string, any>;
    } else {
      block.result = event.data;
    }
  }

  /** resumed 收口归因（对齐 console reducer 语义）：超时=timeout / 中止与取消=cancelled / 审批按 approved / 其余=submitted */
  function resolveSuspensionStatus(
    payload: unknown
  ): AgentSuspension["status"] {
    const p = (payload || {}) as {
      reason?: string;
      approved?: boolean;
      envelope?: { kind?: string };
    };
    if (p.reason === "timeout") return "timeout";
    if (p.reason === "aborted" || p.envelope?.kind === "cancel") return "cancelled";
    if (p.approved === true) return "approved";
    if (p.approved === false) return "denied";
    return "submitted";
  }

  /**
   * 挂起种类归一（单一事实源，宿主不再各自按 toolName 猜）：
   * registry 声明 L2 → form；L3 → collab；其余（含 registry 无声明的审批闸工具）
   * 一律 approval——保守口径：未知工具被挂起只可能是审批闸。
   */
  function resolveSuspensionKind(toolName: string): AgentSuspension["kind"] {
    const level = getAgentComponent(toolName)?.interaction?.level;
    if (level === "L2") return "form";
    if (level === "L3") return "collab";
    return "approval";
  }

  /**
   * 发起对话 (SSE)
   */
  const sendMessage = async (
    prompt: string,
    extraOptions?: SendMessageOptions | Record<string, string>
  ) => {
    if (!prompt.trim() || isStreaming.value) return;

    // 代际捕获：本轮一切落账动作先校验 live()——换会话/中止后旧流不得写状态
    const generation = (streamGeneration += 1);
    const live = () => generation === streamGeneration;
    const controller = new AbortController();
    activeStreamController = controller;

    error.value = null;
    abortedReason.value = null;
    resumedFromCheckpointId.value = null;
    isStreaming.value = true;

    // 1. 追加用户消息
    messages.value.push({
      id: `usr-${Date.now()}`,
      role: "user",
      content: prompt,
      createdAt: Date.now(),
    });

    let baseUrl = options.apiBaseUrl || "";
    let headers: Record<string, string> = {};
    let providerConfig: CustomProviderConfig | undefined = undefined;
    let targetSessionId = options.sessionId;

    if (extraOptions) {
      if (
        "apiBaseUrl" in extraOptions ||
        "headers" in extraOptions ||
        "providerConfig" in extraOptions ||
        "sessionId" in extraOptions
      ) {
        const opt = extraOptions as SendMessageOptions;
        if (opt.apiBaseUrl !== undefined) baseUrl = opt.apiBaseUrl;
        if (opt.sessionId !== undefined) targetSessionId = opt.sessionId;
        if (opt.headers) headers = opt.headers;
        if (opt.providerConfig) providerConfig = opt.providerConfig;
      } else {
        headers = extraOptions as Record<string, string>;
      }
    }

    const opt = extraOptions as SendMessageOptions | undefined;

    try {
      // SSE 消费循环收口至共享件 runtime/sse.ts：跨 chunk 半包 / CRLF / 多行 data 合并
      const { aborted } = await consumeSSEStream<HarnessStreamEvent>({
        open: async () => {
          const res = await fetch(`${baseUrl}/api/chat`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              ...headers,
            },
            // 与 consumeSSEStream 同 signal：abort 同时断开连接与读取循环
            signal: controller.signal,
            body: JSON.stringify({
              prompt,
              providerConfig,
              sessionId: targetSessionId,
              workspaceId: opt?.workspaceId,
              mode: opt?.mode,
              safety: opt?.safety,
              permission: opt?.permission,
              // TASK-101（v0.14 转正）：mid-turn resume 透传（仅显式携带时生效）
              resumeFromCheckpointId: opt?.resumeFromCheckpointId,
              resumeSideEffectFreeTools: opt?.resumeSideEffectFreeTools,
              contextFiles: opt?.contextFiles,
            }),
          });
          if (!res.ok) {
            throw new Error(`Chat request failed with status ${res.status}`);
          }
          return res;
        },
        signal: controller.signal,
        // 代际守卫：换会话/中止后的迟到事件一律丢弃（防跨会话串写）
        onEvent: (event) => {
          if (live()) handleStreamEvent(event);
        },
        onDone: () => {
          if (!live()) return;
          // 流自然结束但未发 turn_end（异常收尾）的兜底复位；flush 由 catch 前后路径统一承担
          if (isStreaming.value) {
            flushNow();
            isStreaming.value = false;
            // 同 turn_end 语义：轮次终结即复位引用，防下一轮 delta 串写到旧消息
            currentAssistantMsg.value = null;
            options.onTurnEnd?.();
          }
        },
      });
      // 已作废的流（换会话/中止）不落账：缓冲已随换血清空，isStreaming 由 abort 复位
      if (!live()) return;
      // 本地中止与异常收尾都强制 flush：
      // 流正常读完（含未发 turn_end 的异常收尾）也强制 flush，缓冲不丢字
      void aborted;
      flushNow();
    } catch (err: any) {
      // 作废流的中止不写 error（不是本轮失败）
      if (!live()) return;
      // 请求失败路径强制 flush：已收到的文本先完整落账
      flushNow();
      error.value = err.message || "Failed to send message";
      isStreaming.value = false;
      options.onError?.(err);
    } finally {
      // 仅当仍是本轮连接时才清引用（换会话时 abort 已置空，不得误清新连接）
      if (activeStreamController === controller) activeStreamController = null;
    }
  };

  /**
   * 提交 HITL 交互动作（TASK-090：前端提交一律走信封）
   *
   * - envelope 为判别联合（submit/cancel/patch，见 runtime/protocol-types.ts）；
   * - 组件声明了 interaction.resultSchema 且信封携带 values 时先做本地预校验：
   *   失败抛 UIActionLocalValidationError，**不发请求、不做乐观更新**；
   *   通过则在 meta 上标记 clientValidated（server 边界仍复核，设计文档 §8）；
   * - 乐观更新迁移到信封语义：submit 与 cancel 都标 done（挂起面记 submitted/cancelled），
   *   result 记信封本身（UI 据此区分「已提交」与「已取消」展示）。
   */
  /** 在途提交集合（按 actionId）：同挂起的上一次请求返回前拒绝新提交 */
  const inFlightActions = new Set<string>();
  const submitAction = async (toolCallId: string, envelope: UIActionEnvelope) => {
    const baseUrl = options.apiBaseUrl || "";

    // 在途去重（评审 R2）：同一挂起的上一次提交尚未返回前拒绝新提交——
    // 防双击重复信封（同体靠 server 幂等无害，但「确认后立刻放弃」这类
    // 异体二次提交会产生无 fieldErrors 的 422 混淆）
    if (inFlightActions.has(toolCallId)) {
      throw new Error(t("runtime.submitPending"));
    }
    inFlightActions.add(toolCallId);

    // 本地预校验与网络提交（含在途去重 try/finally）——见 try 块内实现
    let outgoing = envelope;
    try {
      // 本地预校验（resultSchema 可获取时）：组件块在历史消息中或组件未声明
      // interaction 时 schema 不可得，跳过本地校验（server 边界是权威）。
      // TASK-092：resultSchema 可由 interaction.deriveResultSchema 按挂起 args
      // 派生（ui_form：fields → resultSchema，模型不允许自行声明，设计文档 §7）。
      const block = findComponentBlockById(toolCallId);
      const entry = block?.componentName ? getAgentComponent(block.componentName) : undefined;
      const interaction = entry?.interaction;
      const valueCarrying = envelope.kind === "submit" || envelope.kind === "patch";
      const localSchema =
        localValidationSchemaOf(interaction, envelope.kind) ??
        (valueCarrying && interaction?.deriveResultSchema && block
          ? interaction.deriveResultSchema(block.args ?? {})
          : undefined);

      if (localSchema && valueCarrying) {
        const fieldErrors = validateValuesLocally(envelope.values, localSchema, t);
        if (Object.keys(fieldErrors).length > 0) {
          // 设计文档 §4.2：校验失败就地回显（不唤醒 agent、不发请求、不做乐观更新）
          setFormFieldErrors(toolCallId, fieldErrors);
          throw new UIActionLocalValidationError(fieldErrors, t);
        }
        outgoing = { ...envelope, meta: { ...envelope.meta, clientValidated: true } };
      }

      clearFormFieldErrors(toolCallId);
      // 提交通道二选一：宿主注入的 actionTransport（零 fetch，无后端宿主/演示）
      // 或缺省 HTTP POST。两者共享同一前置（本地预校验/在途去重）与后置
      // （乐观更新/挂起面终态推进）——传输层是唯一分叉点。
      let payload: unknown;
      if (options.actionTransport) {
        payload = await options.actionTransport(toolCallId, outgoing);
      } else {
        const res = await fetch(`${baseUrl}/api/action/${toolCallId}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(outgoing),
        });

        if (!res.ok) {
          // TASK-092（§4.2 重填闭环）：server 边界校验失败 422 携带 fieldErrors——
          // 同样就地回显在表单卡片（组件保持 executing 态，用户修正后重提交），
          // 不做乐观更新。其余非 2xx（含同键异体 422）维持通用失败语义。
          if (res.status === 422) {
            const body = (await res.json().catch(() => null)) as {
              fieldErrors?: unknown;
            } | null;
            const record = toFieldErrorRecord(body?.fieldErrors);
            if (Object.keys(record).length > 0) {
              setFormFieldErrors(toolCallId, record);
              throw new UIActionLocalValidationError(record, t);
            }
          }
          throw new Error(`Failed to submit action: status ${res.status}`);
        }
        payload = await res.json();
      }

      // 乐观更新对应组件状态：仅限**终态信封**（submit / cancel）。patch 是增量
      // （server 200 accepted 但挂起不终结，设计文档 §3/§8）——标 done 会让
      // propAdapter 停发协作出口（确认/放弃按钮消失），L3 第一次编辑即死锁
      if (block && envelope.kind !== "patch") {
        block.status = "done";
        block.result = outgoing;
      }
      // 挂起块终态同步（若提交目标是物化的挂起块）：status 已由上方置 done，
      // suspension 数组由 resumed 事件确认/覆盖（双写契约，单测钉死）
      // 挂起面乐观推进（resumed 事件随后确认/覆盖）：submit → submitted，
      // cancel → cancelled；patch 不终结挂起
      if (envelope.kind !== "patch") {
        const entry = findSuspension(toolCallId);
        if (entry) entry.status = envelope.kind === "cancel" ? "cancelled" : "submitted";
      }
      return payload;
    } finally {
      inFlightActions.delete(toolCallId);
    }
  };

  /**
   * 离线回放/Mock 调试模式：按指定间隔分发 HarnessStreamEvent 序列
   */
  const playMockEvents = async (events: HarnessStreamEvent[], delayMs = 60) => {
    // 回放同样受代际约束：回放中换会话/中止，后续脚本事件不得落到新会话
    const generation = (streamGeneration += 1);
    const live = () => generation === streamGeneration;
    isStreaming.value = true;
    error.value = null;

    for (const evt of events) {
      if (!live()) return;
      handleStreamEvent(evt);
      if (delayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }
    if (!live()) return;
    // 回放结束（序列未含 turn_end 时）同样强制 flush；并强制复位 isStreaming——
    // 序列缺终态事件时此前会永久悬挂在流式态（审查修复轮补记）
    flushNow();
    isStreaming.value = false;
  };

  const clearMessages = () => {
    abort(); // 换血即终止在途轮：防旧流事件写入新会话 + 新轮发送被 isStreaming 拒绝
    dropTextBuffer(); // 旧消息整体丢弃，缓冲块已不可达，直接丢弃不提交
    clearAllFormFieldErrors(); // TASK-092：表单错误通道随消息换血整体清空（防泄漏）
    clearAllPlanStepsMirrors(); // 协作计划 steps 镜像随消息换血整体清空（防泄漏）
    suspensionBlockIds.clear(); // 挂起块屏蔽集合随消息换血整体清空（防跨会话残留）
    messages.value = [];
    suspensions.value = [];
    error.value = null;
    abortedReason.value = null;
    resumedFromCheckpointId.value = null;
    lastUsage.value = null;
  };

  /**
   * 整表换血（历史恢复/宿主直喂）：与 clearMessages 同口径——
   * 程序化状态面（挂起数组/屏蔽集合/表单错误/usage/中止归因）一并复位，
   * 否则换血后残留的悬挂屏蔽集合会让同 id 的新块被静默吞掉。
   */
  const setMessages = (newMessages: ChatMessage[]) => {
    clearMessages();
    messages.value = [...newMessages];
  };

  return {
    messages,
    isStreaming,
    error,
    /** HITL 挂起面（suspended/resumed 数据源；宿主渲染审批/表单卡并经 submitAction 回传） */
    suspensions,
    /** 最近一次 usage 事件（步级 token 计量） */
    lastUsage,
    /** 中止归因（aborted 事件；null = 本轮无中止） */
    abortedReason,
    /** 续跑归因（turn_start.resumedCheckpointId；null = 本轮非续跑） */
    resumedFromCheckpointId,
    /** 即时提交合帧缓冲（复制/截图等需要立刻取全文的场景；测试亦经此手动 flush） */
    flushNow,
    sendMessage,
    submitAction,
    handleStreamEvent,
    playMockEvents,
    clearMessages,
    setMessages,
    /** 终止在途轮（换会话/宿主主动中止；清屏由 clearMessages 自行调用） */
    abort,
  };
}
