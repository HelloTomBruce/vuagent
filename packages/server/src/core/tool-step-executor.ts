import type { HarnessStreamEvent, ToolActivationHandle, ToolExecutionContext } from "./types.js";
import type { ToolConfigRepository } from "../storage/repositories/tool-config.repository.js";
import type { SessionRepository } from "../storage/repositories/session.repository.js";
import type { ToolRegistry } from "./tool-registry.js";
import type { ActionHub } from "./action-hub.js";
import type { WorkspaceEntity } from "../storage/interfaces.js";
import type { EffectivePermissionMode } from "./permissions.js";
import { resolveLivePermissionMode } from "./permissions.js";

/** enforcement → 终端卡状态行标签的 i18n key（封闭映射：key 可检索、拼错编译期报错） */
const ENFORCEMENT_LABEL_KEY: Record<"direct" | "seatbelt" | "windows-account", string> = {
  direct: "s.toolStep.enforcement.direct",
  seatbelt: "s.toolStep.enforcement.seatbelt",
  "windows-account": "s.toolStep.enforcement.windows-account",
};
import { sanitizeForLog } from "../security.js";
import { parsePartialJson } from "./stream-orchestrator.js";
import { clipTrajectoryEvent, type TelemetryLedger } from "./telemetry.js";
import type { ChatMessage } from "./context-compactor.js";
import type { ContextHandle } from "./context-handle.js";
import { pruneToolResult } from "./tool-result-pruner.js";
import type { OpsReporter } from "./ops-reporter.js";
import { defaultServerCopy, type ServerCopyFn } from "../locale/index.js";
import {
  createToolGuardState,
  runToolGuards,
  type ToolGuardContext,
} from "./tool-guards.js";
import {
  buildDualLayerContent,
  buildInteractionResultContent,
  buildResultAppendix,
  digestApprovalDecision,
  digestApprovalGranted,
  digestCancel,
  digestTimeout,
} from "./result-digest.js";
import { resolveInteractionResultSchema } from "./action-envelope.js";
import type { UIComponentInteraction } from "@vuagent/protocol";

/**
 * 工具调用执行段（TASK-057 自 agent-loop.ts 拆出，行为逐字节等价）：
 * 启停仲裁 → 工作区闸门 → 权限模式 → HITL 审批 → 沙箱执行 → 卡片收敛 → 结果喂回上下文。
 *
 * 接收上下文对象、以异步生成器返回结果事件流；ReAct 主循环只负责调用与转发。
 *
 * TASK-094 并行执行（execution.parallelTools，默认开）：
 * - Phase A 决策段（串行）：解析/守卫链/权限重读/HITL 审批逐 call 实时——审批语义、
 *   suspended/resumed 事件序与旧版逐字节一致；守卫/驳回早败路径的结果事件即时发出；
 * - Phase B 执行段（并行）：不同名读类工具的沙箱执行并行（Promise.all），**同名工具
 *   互斥串行**（保守口径——fs 写等以名字近似的互斥粒度，细化转 backlog）；
 *   写类工具（writesWorkspace=true）统一并入单一串行写组并与所有其他组互斥
 *   （先写后读屏障序，评审 #3：跨名写并行会竞态写坏工作区）；
 *   任一分支失败时队列经 finally 收尾、错误重抛（评审 C3：失败不再永久卡死 drain）；
 *   每个工具的结果事件（traj / tool_call_result）按完成时序即时流出（AsyncEventQueue），
 *   不等待整批结束——长工具不挡住快工具的事件面；
 * - Phase C 归位段：tool 结果消息按 call 序追加进 messages（模型侧确定性序），
 *   早败路径同样延迟到本段写入——保证整体消息序与工具声明序一致。
 * 派生卡片（终端/差异/ui 卡）与遥测事件按完成时序落表（并行语义下的自然序）；
 * 卡片定位不依赖数组序（contentOffset 机制），并行不改变其定位语义。
 */

export interface ToolStepExecutorDeps {
  toolConfigRepo: ToolConfigRepository;
  sessionRepo: SessionRepository;
  toolRegistry: ToolRegistry;
  actionHub: ActionHub;
  ops: OpsReporter;
  /** 当前轮的上下文操作句柄（模型自管上下文，TASK-104）；缺省 = context.* 工具轮外 fail-closed */
  contextHandle?: ContextHandle;
  /** 当前轮的延迟工具激活句柄（启用 deferredLoading 时由 agent-loop 注入） */
  toolActivationHandle?: ToolActivationHandle;
  /** 请求语言取词器（i18n Phase 3，agent-loop 按轮透传）；缺省回退 zh-CN 默认目录 */
  t?: ServerCopyFn;
  /**
   * M5 审计面：解析当前执行环境级别（bash_run 用；缺省 direct）。
   * 生产装配从配置中心 security.sandboxProvider 读取；缺省不传 = direct（零行为变化）。
   */
  resolveEnforcement?: () => Promise<"direct" | "seatbelt" | "windows-account">;
}

export interface ToolCallRecord {
  id: string;
  name: string;
  argumentsStr: string;
}

export interface ToolStepInput {
  /** 本步解析出的完整工具调用集合 */
  calls: ToolCallRecord[];
  /** 整轮中止信号（客户端 abort 与看门狗合并后） */
  runSignal: AbortSignal;
  workspace: WorkspaceEntity;
  sessionId: string;
  /** 轮次起点交集解析的生效模式（请求级∩会话级，更严者生效） */
  effectiveMode: EffectivePermissionMode;
  /** 轮次开始时的会话档（运行中改档感知的基线） */
  sessionPermissionAtStart: string | undefined;
  approvalTimeoutMs: number;
  bashTimeoutCeilingMs: number;
  /** 正文长度读取器：卡片 contentOffset 对齐 blocks 时序定位机制 */
  getContentLength: () => number;
  /** 卡片累积表（调用链卡/审批卡/终端卡/ui 卡原地收敛后 push 进来） */
  accumulatedCards: Array<{ id: string; type: string; data: any }>;
  /** ReAct 上下文（tool 结果就地喂回） */
  messages: ChatMessage[];
  telemetry: TelemetryLedger;
  /** TASK-091：审批挂起前强制落盘缓冲中的最新进度（含审批卡），挂起窗口（可达 180s）内崩溃不丢痕 */
  beforeSuspend?: () => Promise<void> | void;
  /** TASK-094：工具并行执行开关（execution.parallelTools，默认 true；false 回退旧串行语义） */
  parallelTools?: boolean;
  /** TASK-094：单条工具结果进上下文的最大字符数（execution.maxToolResultChars）；<=0 禁用剪枝 */
  maxToolResultChars?: number;
  /** 轮次级附加禁用工具名集合（来自 allowedTools / disabledTools） */
  turnDisabledNames?: Set<string>;
  /**
   * TASK-101（v0.14 转正）：续跑重放表（键 = toolReplayKey，值 = 快照内原值结果）。
   * 命中且该工具 ∈ 宿主豁免清单（resumeSideEffectFreeTools）→ 不重发执行器，
   * 直接回放原值（幂等工具的确定性重放）；缺省不传 = 全部真实执行（保守默认）。
   */
  replayResults?: Map<string, string>;
}

/**
 * 续跑重放表的键（TASK-101）：工具名 + 规范化参数（键递归排序后序列化，
 * 消除模型两次吐参的键序噪声）。构建（agent-loop 从快照提取）与查询
 * （executor 重放短路）共用同一函数——两端口径漂移即重放失效。
 */
export function toolReplayKey(name: string, args: unknown): string {
  const canonical = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(canonical);
    if (value && typeof value === "object") {
      const record = value as Record<string, unknown>;
      const out: Record<string, unknown> = {};
      for (const key of Object.keys(record).sort()) out[key] = canonical(record[key]);
      return out;
    }
    return value;
  };
  try {
    return `${name}::${JSON.stringify(canonical(args))}`;
  } catch {
    // 不可序列化参数（理论不可达）：退化为原始字符串形态
    return `${name}::${String(args)}`;
  }
}

/** 调用链卡片（TASK-006 持久化卡片的运行时形态） */
interface CallCard {
  id: string;
  type: string;
  data: {
    toolName: string;
    status: string;
    args: Record<string, unknown>;
    startedAt: number;
    contentOffset: number;
    result?: unknown;
    error?: string;
    duration?: number;
  };
}

/** Phase A 决策结果：沙箱执行阶段所需的全部裁决态 */
interface CallDecision {
  call: ToolCallRecord;
  parsedArgs: Record<string, unknown>;
  isError: boolean;
  errorMessage?: string;
  /** 早败路径的执行结果（如守卫拦截）；执行路径由 registry 产出 */
  earlyResult?: unknown;
  /**
   * TASK-089（契约 TASK-B）：声明了 interaction 的工具（或审批驳回路径）的
   * 结果消息 content——「语义摘要 + ```json 附录」双层格式（result-digest.ts 生成）。
   * 未设置时结果消息按旧规则（正文/JSON 裸 dump）构造，逐字节不变。
   */
  interactionContent?: string;
  /** 守卫链超时策略裁决值（timeoutPolicy 守卫写入；undefined 时 registry 走默认 60s） */
  executorTimeoutMs?: number;
  effectiveParsedArgs: Record<string, unknown>;
  callCard: CallCard;
  /**
   * 审计级别（M5 / sandbox-hardfloor-plan §8）：本调用实际所处的执行环境。
   * bash_run 取配置中心 sandboxProvider（direct/seatbelt/windows-account），
   * 其余工具无 OS 沙箱恒 direct。随 suspended / tool_call_result 事件与审批卡落库。
   */
  enforcement?: "direct" | "seatbelt" | "windows-account";
  /** 硬底线命中标记（M5 审计面：审批卡与结果事件携带，供复盘区分「为何被强制挂起」） */
  floor?: "hard-floor";
  /** 结果事件缓冲（traj + tool_call_result），按完成时序流出 */
  events: HarnessStreamEvent[];
  /** 结果消息（Phase C 按 call 序归位；isError→Error 文案，否则正文/JSON） */
  resultMessage?: ChatMessage;
}

/** 执行段事件队列：结果事件按完成时序即时流出，不阻塞等待整批 */
class AsyncEventQueue<T> {
  private items: T[] = [];
  private waiting: Array<() => void> = [];
  private closed = false;

  push(item: T): void {
    this.items.push(item);
    this.notify();
  }

  /** 生产端收尾：唤醒等待中的消费端让 drain 退出 */
  close(): void {
    this.closed = true;
    this.notify();
  }

  private notify(): void {
    const waiters = this.waiting.splice(0);
    for (const resolve of waiters) resolve();
  }

  /** 生成器式排空：有事件即流出；close 且队空后结束 */
  async *drain(): AsyncGenerator<T> {
    for (;;) {
      while (this.items.length > 0) {
        yield this.items.shift()!;
      }
      if (this.closed) return;
      await new Promise<void>((resolve) => this.waiting.push(resolve));
    }
  }
}

export async function* executeToolCallStep(
  deps: ToolStepExecutorDeps,
  input: ToolStepInput
): AsyncIterable<HarnessStreamEvent> {
  const {
    calls,
    runSignal,
    workspace,
    sessionId,
    effectiveMode,
    sessionPermissionAtStart,
    approvalTimeoutMs,
    bashTimeoutCeilingMs,
    getContentLength,
    accumulatedCards,
    messages,
  } = input;

  const decisions: CallDecision[] = [];
  const toExecute: CallDecision[] = [];

  /* ================= Phase A：决策段（串行，事件实时） ================= */
  for (const call of calls) {
    if (runSignal.aborted) break;

    let parsedArgs: Record<string, unknown> = {};
    try {
      parsedArgs = JSON.parse(call.argumentsStr || "{}");
    } catch {
      // TASK-101：partial JSON 静默修复可观测化——修复即发 ops 事件（不再无声吞掉格式错误）
      parsedArgs = parsePartialJson(call.argumentsStr) || {};
      deps.ops.partialRepair(call.name);
    }

    // TASK-089：args 日志经脱敏——密钥样键名掩码、长字符串（文件内容/base64）截断
    console.log(`[Vuagent Tool] Executing tool [${call.name}] args: ${sanitizeForLog(parsedArgs)}`);
    yield {
      type: "tool_call_executing",
      toolCallId: call.id,
      toolName: call.name,
      args: parsedArgs,
    };

    // TASK-006：工具调用链卡片持久化（刷新后卡片可恢复）
    // contentOffset 对齐 blocks 时序定位机制；tool_call_result 时原地收敛终态
    const callCard: CallCard = {
      id: `call-${call.id}`,
      type: "toolcall",
      data: {
        toolName: call.name,
        status: "executing",
        args: parsedArgs,
        startedAt: Date.now(),
        contentOffset: getContentLength(),
      },
    };
    accumulatedCards.push(callCard);

    const decision: CallDecision = {
      call,
      parsedArgs,
      isError: false,
      effectiveParsedArgs: {},
      callCard,
      events: [],
    };
    decisions.push(decision);

    const toolDef = deps.toolRegistry.get(call.name);
    const toolCfg = await deps.toolConfigRepo.get(call.name);

    // TASK-012 权限仲裁（评审 P0-2 修复）：
    // ① 请求级 req.permission 与会话级 session.permission 取交集，更严者生效。
    //    严重度：read-only(3) > review(2) > auto(1)
    // TASK-014：轮次起点交集解析（effectiveMode）供系统提示词声明；
    // 运行中改档感知（用户反馈）：逐工具调用重读会话最新档，与起点不一致
    // （UI 改档即 PATCH 会话）则以最新会话档为准——正在输出的轮次对
    // 「后续工具调用」立即可感知权限变化，而非等到下一轮才生效
    let mode = effectiveMode;
    let sessionAllowlist: Set<string> | undefined;
    try {
      const latestSession = await deps.sessionRepo.get(sessionId);
      if (latestSession) {
        mode = resolveLivePermissionMode(
          effectiveMode,
          sessionPermissionAtStart,
          latestSession.permission
        );
        // M5 自主权阶梯：会话级白名单逐次重读（用户刚点「本会话总是允许」即对
        // 后续工具调用生效，无需等下一轮）
        sessionAllowlist = new Set(latestSession.approvalAllowlist ?? []);
      }
    } catch {
      // 会话读取失败时保守回落轮次起点口径，不阻断仲裁
    }

    // M5 审计面：本调用的执行环境级别（bash_run 取配置中心，其余工具恒 direct）
    const enforcement: "direct" | "seatbelt" | "windows-account" =
      call.name === "bash_run" ? ((await deps.resolveEnforcement?.()) ?? "direct") : "direct";
    decision.enforcement = enforcement;

    // 守卫链（TASK-071 自内联序列提取，行为逐字节等价）：
    // 启停仲裁 → 工作区级硬闸门 → 只读模式闸门 → 审批判定（deny-wins）→ 入参闸门 → 超时策略。
    // 裁决文案与短路顺序是契约面，定义见 core/tool-guards.ts；
    // HITL 挂起与沙箱执行是流耦合副作用，留在本生成器内消费裁决结果
    const guardCtx: ToolGuardContext = {
      call,
      toolDef,
      toolCfg,
      turnDisabledNames: input.turnDisabledNames,
      workspacePermission: workspace.permission,
      mode,
      parsedArgs,
      validateParams: (name: string, args: unknown) =>
        deps.toolRegistry.validateParams(name, args, deps.t),
      bashTimeoutCeilingMs,
      ...(sessionAllowlist ? { sessionAllowlist } : {}),
      t: deps.t,
    };
    const guardState = createToolGuardState();
    await runToolGuards(guardCtx, guardState);
    let executionResult: unknown = guardState.executionResult;
    decision.isError = guardState.isError;
    decision.errorMessage = guardState.errorMessage;
    const requiresApproval = guardState.requiresApproval;
    if (guardState.hardFloor) decision.floor = "hard-floor";

    // HITL 拦截机制 (仅在需要人工审批且未被只读限制时进入)
    if (requiresApproval && !decision.isError) {
      // M1 硬底线（sandbox-hardfloor-plan §4.2）：命中时 title 换成人话警告——
      // 用户无需 UI 发版即可读到危险原因；data.floor 附加字段供前端未来富化
      // （protocol 校验非严格、旧 UI 忽略未知字段，零协议改动）。
      const floor = guardState.hardFloor;
      const t = deps.t ?? defaultServerCopy;
      const approvalCard = {
        id: `approval-${call.id}`,
        type: "approval",
        data: {
          actionId: call.id,
          toolName: call.name,
          title: floor
            ? t(`s.toolGuards.hardFloor.${floor.category}`, { detail: floor.reason })
            : t("s.toolStep.approvalTitle", { name: call.name }),
          command: `${call.name} ${JSON.stringify(parsedArgs, null, 2)}`,
          // 工具入参快照：供前端对特定工具渲染富审批 UI（组件内决策替代 JSON 预览），
          // 缺省时回退 command 文本
          args: parsedArgs,
          risk: toolDef?.riskLevel || "high",
          ...(floor ? { floor: "hard-floor" as const } : {}),
          // M5 审计面：审批卡落库即记录执行环境级别（复盘区分 direct / seatbelt）
          enforcement,
          expiresInSec: 180,
          status: "pending",
          reason: "" as string | undefined,
          resolvedAt: 0 as number | undefined,
          contentOffset: getContentLength(),
        },
      };
      accumulatedCards.push(approvalCard);

      // 提前挂起并进入等待表，确保外部可以立刻查询到该挂起项
      //（TASK-025：挂起超时接入配置中心 execution.approvalTimeoutMs，默认 180s）
      const actionPromise = deps.actionHub.waitForAction(call.id, {
        toolName: call.name,
        args: parsedArgs,
        timeoutMs: approvalTimeoutMs,
        sessionId,
      });

      console.log(`[Vuagent Tool] Suspended for approval: [${call.name}], actionId=${call.id}`);
      yield {
        type: "suspended",
        actionId: call.id,
        toolName: call.name,
        args: parsedArgs,
        timeoutMs: approvalTimeoutMs,
        // 工具声明的风险级别透传（前端审批卡增形据此呈现真实级别；缺省由前端保守回退 high，
        // 与上方 approvalCard.data.risk 同口径）
        riskLevel: toolDef?.riskLevel ?? "high",
        // M5 审计面：执行环境级别 + 硬底线命中标记（protocol 非严格校验，旧 UI 忽略未知字段）
        enforcement,
        ...(guardState.hardFloor ? { floor: "hard-floor" as const } : {}),
      };

      // TASK-091：挂起窗口前强制落盘（挂起可达 approvalTimeoutMs=180s，期间崩溃须留痕）
      await input.beforeSuspend?.();

      const userAction = await actionPromise;

      // 审批完成后立即同步卡片决策状态，保证后续持久化与重连完全一致
      approvalCard.data.status = userAction.approved ? "approved" : "denied";
      approvalCard.data.reason = userAction.note || userAction.reason;
      (approvalCard.data as any).resolvedAt = Date.now();

      yield {
        type: "resumed",
        actionId: call.id,
        payload: userAction,
      };

      if (!userAction.approved) {
        // TASK-089（契约 TASK-B，预期行为变更）：审批驳回从 `Error: 操作被用户驳回...`
        // 迁移为信封摘要——cancel/deny 语义是用户的合法意图而非系统错误
        // （设计文档 §3「cancel 是一等公民」），isError=false、不进入沙箱执行。
        decision.interactionContent = digestApprovalDecision({
          toolName: call.name,
          envelope: userAction.envelope,
          reason: userAction.reason,
          note: userAction.note,
          timeoutMs: approvalTimeoutMs,
        });
        executionResult = {
          approved: false,
          reason: userAction.reason,
          note: userAction.note,
          ...(userAction.envelope ? { envelope: userAction.envelope } : {}),
        };
        decision.earlyResult = executionResult;
      } else if (toolDef?.interaction && userAction.envelope) {
        // TASK-089：声明 interaction 的工具（L1 审批卡等）——批准路径的结果消息
        // 走「语义摘要 + JSON 附录」双层 content（信封是用户决策的事实来源）：
        // L1 用审批决策摘要；L2/L3 用 §4.1 表单摘要（词汇表 = resultSchema）。
        if (toolDef.interaction.level === "L2" || toolDef.interaction.level === "L3") {
          decision.interactionContent = buildInteractionResultContent({
            title: call.name,
            envelope: userAction.envelope,
            interaction: toolDef.interaction,
          });
        } else {
          const granted = digestApprovalGranted({
            toolName: call.name,
            envelope: userAction.envelope,
            note: userAction.note,
          });
          decision.interactionContent =
            userAction.envelope.kind === "submit"
              ? buildDualLayerContent(
                  granted,
                  buildResultAppendix(userAction.envelope.values, toolDef.interaction.resultSchema)
                )
              : granted;
        }
      }
    }

    // TASK-092（契约 TASK-E）：L2/L3 值采集挂起——「无审批挂起」新路径。
    // 挂起由 interaction.level 驱动，与 HITL 审批守卫（requiresApproval）解耦：
    // 「L2 挂起≠审批」——tool-guards 的 approvalDecision 不命中本类工具
    // （ui_form：requiresApproval=false、riskLevel=low），任何权限模式下都直接
    // 挂起等待填写，不产生审批卡、不评估高风险策略；超时的语义归属按
    // interaction.timeoutMeaning（L2 缺省 cancel，设计文档 §6 状态机）。
    // 与审批路径的组合：若某组件同时声明 requiresApproval（当前无此类成员），
    // 审批挂起先于本段串行执行（先过人、再收值），不并行嵌套。
    //
    // Phase 3（L3 patch 运行时）：L3 协作组件的挂起由模型入参 collaborative
    // 驱动（interaction 恒声明 L3，但仅在 parsedArgs.collaborative === true 时
    // 挂起等待用户协作修改——patch 增量由路由 PatchStash 暂存，不唤醒本协程；
    // 缺省 false 走纯展示沙箱执行路径，行为逐字节不变）。
    if (
      !decision.isError &&
      decision.earlyResult === undefined &&
      toolDef?.interaction !== undefined &&
      (toolDef.interaction.level === "L2" ||
        (toolDef.interaction.level === "L3" && parsedArgs.collaborative === true))
    ) {
      const formInteraction = toolDef.interaction;
      const actionPromise = deps.actionHub.waitForAction(call.id, {
        toolName: call.name,
        args: parsedArgs,
        timeoutMs: approvalTimeoutMs,
        sessionId,
      });

      console.log(
        `[Vuagent Tool] Suspended for form interaction: [${call.name}], actionId=${call.id}`
      );
      yield {
        type: "suspended",
        actionId: call.id,
        toolName: call.name,
        args: parsedArgs,
        timeoutMs: approvalTimeoutMs,
        // 交互组件挂起同样透传声明风险级别（ui_form 等 L2 通常 low）
        riskLevel: toolDef?.riskLevel,
      };

      // 表单/交互卡历史恢复（L2 全家族 + L3 协作）：记录真实 component 与 interactionLevel，
      // 刷新/事件缓冲裁剪后可按原组件类型恢复，唤醒时原位更新为终态。
      // L3 协作（ui_agent_plan collaborative:true）同样落卡：turn.plan 只承载 steps
      // 列表，不承载协作挂起态（actionId/确认/放弃出口）——不落卡则刷新后
      // 协作交互永久丢失（挂起可达 180s，刷新是高频操作）。
      // 纯展示（collaborative !== true）不进本分支，turn.plan 通道不受影响。
      accumulatedCards.push({
        id: `ui-${call.id}`,
        type: "ui",
        data: {
          component: call.name,
          interactionLevel: formInteraction.level,
          props: parsedArgs,
          actionId: call.id,
          status: "pending",
          contentOffset: getContentLength(),
        },
      });

      // 挂起窗口前强制落盘（与审批路径同口径：挂起可达 180s，期间崩溃须留痕）
      await input.beforeSuspend?.();

      const userAction = await actionPromise;

      yield {
        type: "resumed",
        actionId: call.id,
        payload: userAction,
      };

      // resultSchema 由 fields 派生（设计文档 §7：不允许模型声明）——
      // 与路由边界校验同源（resolveInteractionResultSchema 共享解析口径）；
      // 摘要/附录据此驱动词汇表、enum label 回映与 secret 打码。
      // 此时 envelope.values 的 secret 字段已在路由边界剥离为 { ref, masked } 占位
      // （core/secret-store.ts），摘要/附录/台账/落库只见占位。
      const formResultSchema = resolveInteractionResultSchema(formInteraction, parsedArgs);
      const formTitle =
        typeof parsedArgs.title === "string" && parsedArgs.title.trim()
          ? parsedArgs.title
          : call.name;
      const formInteractionWithSchema: UIComponentInteraction = {
        ...formInteraction,
        resultSchema: formResultSchema,
      };

      if (userAction.envelope?.kind === "submit") {
        decision.interactionContent = buildInteractionResultContent({
          title: formTitle,
          envelope: userAction.envelope,
          interaction: formInteractionWithSchema,
        });
        executionResult = {
          rendered: true,
          component: call.name,
          props: {
            ...parsedArgs,
            values: userAction.envelope.values,
            status: "submitted",
          },
        };
      } else if (userAction.envelope?.kind === "cancel" || userAction.reason === "aborted") {
        // cancel 是一等公民而非错误（设计文档 §3）：正常结果，isError=false
        decision.interactionContent = digestCancel({
          title: formTitle,
          reason:
            (userAction.envelope?.kind === "cancel" ? userAction.envelope.reason : undefined) ??
            userAction.note,
        });
        executionResult = {
          rendered: true,
          component: call.name,
          props: { ...parsedArgs, status: "cancelled" },
        };
      } else {
        // 超时（服务端裁决，无信封——不允许客户端伪造超时）
        decision.interactionContent = digestTimeout({
          title: formTitle,
          meaning: formInteraction.timeoutMeaning ?? "cancel",
          timeoutMs: approvalTimeoutMs,
        });
        executionResult = {
          rendered: true,
          component: call.name,
          props: { ...parsedArgs, status: "timeout" },
        };
      }
      decision.earlyResult = executionResult;
    }

    if (decision.isError) {
      // 早败路径（守卫拦截）：结果事件即时实时发出（串行口径与旧行为一致）；
      // 结果消息延迟到 Phase C 按 call 序归位
      decision.earlyResult = executionResult;
      decision.resultMessage = {
        role: "tool",
        tool_call_id: call.id,
        name: call.name,
        content: `Error: ${decision.errorMessage}`,
      };
      finalizeAndEmit(deps, input, decision, true, executionResult, decision.errorMessage, 0);
      for (const event of decision.events) yield event;
      decision.events.length = 0;
    } else if (decision.earlyResult !== undefined) {
      // 审批驳回早收（TASK-089 非错误通道）：摘要消息由 finalizeAndEmit 装配
      // （interactionContent 优先），事件即时流出；不进入沙箱执行段
      finalizeAndEmit(deps, input, decision, false, executionResult, undefined, 0);
      for (const event of decision.events) yield event;
      decision.events.length = 0;
    } else {
      decision.executorTimeoutMs = guardState.executorTimeoutMs;
      decision.effectiveParsedArgs = guardState.effectiveParsedArgs;
      toExecute.push(decision);
    }
  }

  /* ================= Phase B：执行段（并行/串行双形态） ================= */
  if (toExecute.length > 0) {
    if (!input.parallelTools || toExecute.length <= 1) {
      // 串行形态（开关关闭 / 单工具）：与旧行为逐字节一致
      for (const decision of toExecute) {
        await runSandboxExec(deps, input, decision);
        for (const event of decision.events) yield event;
        decision.events.length = 0;
      }
    } else {
      // 并行形态分组（评审 C3/#3）：
      // - 读类工具按名字互斥并行（同名串行，保守口径不变）；
      // - 写类工具（writesWorkspace=true，见 HarnessTool 声明）统一并入单一串行写组，
      //   且与「所有其他组」互斥（先写后读屏障序）——跨名写并行（如 fs_write + bash_run）
      //   会竞态写坏工作区，写与读并行则读到撕裂状态；
      //   未声明 writesWorkspace 的工具按读类处理（写副作用必须显式声明 true）。
      const groups = new Map<string, CallDecision[]>();
      let writesGroup: CallDecision[] | undefined;
      for (const decision of toExecute) {
        const isWrite =
          deps.toolRegistry.get(decision.call.name)?.writesWorkspace === true;
        if (isWrite) {
          writesGroup ??= [];
          writesGroup.push(decision);
          continue;
        }
        const group = groups.get(decision.call.name) ?? [];
        group.push(decision);
        groups.set(decision.call.name, group);
      }
      const queue = new AsyncEventQueue<HarnessStreamEvent>();
      const runGroup = async (group: CallDecision[]): Promise<void> => {
        for (const decision of group) {
          await runSandboxExec(deps, input, decision);
          for (const event of decision.events) queue.push(event);
          decision.events.length = 0;
        }
      };
      // C3 修复：收尾用 finally——任一分支失败时队列也要关闭，让 drain 正常结束、
      // 生成器走到 `await work` 把原始错误重抛给上层（对齐串行路径轮次落 error 语义）。
      // 此前 `.then(() => queue.close())` 在失败路径不关闭队列，drain 永久挂起。
      const work = (async () => {
        if (writesGroup) {
          // 屏障序：写组独占先执行（执行期并发=1），结束后读组再按名字互斥并行
          await runGroup(writesGroup);
        }
        await Promise.all([...groups.values()].map(runGroup));
      })().finally(() => {
        queue.close();
      });
      yield* queue.drain();
      await work;
    }
  }

  /* ================= Phase C：结果消息按 call 序归位 ================= */
  for (const decision of decisions) {
    if (decision.resultMessage) {
      messages.push(decision.resultMessage);
    }
  }
}

/**
 * 沙箱执行（Phase B 单工具）：registry.execute（超时策略已由守卫链裁决）→
 * 结果归账 → finalizeAndEmit（事件缓冲进 decision.events，由调用方按时机流出）。
 */
async function runSandboxExec(
  deps: ToolStepExecutorDeps,
  input: ToolStepInput,
  decision: CallDecision
): Promise<void> {
  const ctx: ToolExecutionContext = {
    toolCallId: decision.call.id,
    args: decision.effectiveParsedArgs,
    workspace: input.workspace,
    actionHub: deps.actionHub,
    abortSignal: input.runSignal,
    contextHandle: deps.contextHandle,
    toolActivationHandle: deps.toolActivationHandle,
    t: deps.t,
  };

  // TASK-101 续跑重放短路：豁免清单内工具 + (name, args) 与快照内调用一致
  // → 不重发执行器，回放快照原值（事件链照常发出，前端呈现与真实执行一致）
  const replayKey = toolReplayKey(decision.call.name, decision.effectiveParsedArgs);
  if (input.replayResults?.has(replayKey)) {
    const replayed = input.replayResults.get(replayKey)!;
    console.log(`[Vuagent Tool] Replay [${decision.call.name}] from resume snapshot (side-effect-free)`);
    finalizeAndEmit(
      deps,
      input,
      decision,
      false,
      replayed,
      undefined,
      0
    );
    return;
  }

  const execRes = await deps.toolRegistry.execute(
    decision.call.name,
    ctx,
    decision.executorTimeoutMs
  );
  finalizeAndEmit(
    deps,
    input,
    decision,
    execRes.isError,
    execRes.result,
    execRes.error,
    execRes.durationMs ?? 0
  );
}

/**
 * 结果归账与事件装配（双路径共用）：
 * traj 遥测事件 → ops 运维事件 → 日志 → tool_call_result 事件 → 卡片终态收敛
 * （调用链卡原地收敛 + bash 终端卡 + fs_edit 差异卡 + ui 契约卡）→ 结果消息。
 * 事件写入 decision.events 缓冲（不直接 yield），时序由生成器按路径决定。
 */
function finalizeAndEmit(
  deps: ToolStepExecutorDeps,
  input: ToolStepInput,
  decision: CallDecision,
  isError: boolean,
  executionResult: unknown,
  errorMessage: string | undefined,
  toolDurationMs: number
): void {
  const { call, callCard, parsedArgs } = decision;
  const { telemetry, accumulatedCards, getContentLength } = input;

  {
    const ev = telemetry.recordEvent({
      at: Date.now(),
      lane: "tool",
      role: "tool",
      title: (deps.t ?? defaultServerCopy)("s.toolStep.execTitle", { name: call.name }),
      detail: JSON.stringify(parsedArgs),
      result: isError ? errorMessage : JSON.stringify(executionResult),
    });
    decision.events.push({ type: "traj", event: clipTrajectoryEvent(ev) });
  }

  // TASK-051：工具结果运维事件（含禁用/驳回/执行失败三类非 ok 路径）
  deps.ops.toolResult({
    tool: call.name,
    ok: !isError,
    durationMs: toolDurationMs,
    error: isError ? errorMessage : undefined,
  });

  console.log(`[Vuagent Tool] Tool [${call.name}] result (error=${isError})`);
  decision.events.push({
    type: "tool_call_result",
    toolCallId: call.id,
    toolName: call.name,
    status: isError ? "error" : "done",
    data: executionResult,
    error: errorMessage,
    // M5 审计面：逐调用记录执行环境级别与硬底线命中（「每个结果标注哪个模式产出」）
    ...(decision.enforcement ? { enforcement: decision.enforcement } : {}),
    ...(decision.floor ? { floor: decision.floor } : {}),
  });

  // TASK-006：收敛调用链卡片终态并派生持久化卡片
  callCard.data.status = isError ? "error" : "done";
  callCard.data.result = executionResult;
  callCard.data.error = errorMessage;
  callCard.data.duration = callCard.data.startedAt
    ? Date.now() - callCard.data.startedAt
    : undefined;

  // bash_run：终端卡持久化原始输出
  if (call.name === "bash_run") {
    accumulatedCards.push({
      id: `term-${call.id}`,
      type: "terminal",
      data: {
        title: (deps.t ?? defaultServerCopy)("s.toolStep.terminalTitle", { name: call.name }),
        lines: [
          {
            text: (deps.t ?? defaultServerCopy)("s.toolStep.terminalStatusLine", {
              status: isError ? "error" : "done",
              // M5 审计面可见化：终端卡状态行标注本次执行环境级别——用户扫一眼即知
              // 命令是否在沙箱内执行（direct=无沙箱，与配置中心 sandboxProvider 同源）
              enforcement: (deps.t ?? defaultServerCopy)(
                ENFORCEMENT_LABEL_KEY[decision.enforcement ?? "direct"]
              ),
            }),
            kind: "cmd",
          },
          {
            text:
              typeof executionResult === "string"
                ? executionResult
                : JSON.stringify(executionResult || errorMessage || ""),
            kind: isError ? "err" : "stdout",
          },
        ],
        contentOffset: getContentLength(),
      },
    });
  }

  // fs_edit 自然投影：成功编辑时派发代码差异卡片 (Diff)，免除模型调用伪工具 ui_code_diff 的负担
  if (call.name === "fs_edit" && !isError) {
    accumulatedCards.push({
      id: `diff-${call.id}`,
      type: "diff",
      data: {
        file: String(parsedArgs.filePath || ""),
        oldCode: String(parsedArgs.oldString || ""),
        newCode: String(parsedArgs.newString || ""),
        view: "unified",
        contentOffset: getContentLength(),
      },
    });
  }

  // ui_* 契约工具：持久化通用 {component, props} 载荷，前端 CardRenderer 动态分发。
  // 「审批卡由 HITL 流负责、非协作 agent_plan 由 turn.plan 负责」仅约束【新增落卡】；
  // 挂起阶段已落的 pending 卡（L2 全家族 + L3 协作 ui_agent_plan）一律【原位更新】
  // 为终态（status/props/actionId），不因组件排除而遗留永远 pending 的卡。
  const renderResult =
    !isError && executionResult && typeof executionResult === "object"
      ? (executionResult as { rendered?: boolean; component?: string; props?: Record<string, unknown> })
      : null;
  /** 纯展示 UI 工具已产出业务卡（双卡治理：移除伴生调用链卡的判定） */
  let businessCardRendered = false;
  if (renderResult?.rendered && typeof renderResult.component === "string") {
    const payloadCard = {
      id: `ui-${call.id}`,
      type: "ui",
      data: {
        component: renderResult.component,
        props: renderResult.props || {},
        contentOffset: getContentLength(),
      },
    };
    const pendingIdx = accumulatedCards.findIndex((c) => c.id === payloadCard.id);
    if (pendingIdx >= 0) {
      const existingData = accumulatedCards[pendingIdx]?.data || {};
      const settledStatus =
        renderResult.props?.status === "cancelled"
          ? "cancelled"
          : renderResult.props?.status === "timeout"
            ? "timeout"
            : "done";
      accumulatedCards[pendingIdx] = {
        ...payloadCard,
        data: {
          ...existingData,
          ...payloadCard.data,
          props: renderResult.props || {},
          status: settledStatus,
          actionId: call.id,
        },
      };
    } else if (
      renderResult.component !== "ui_approval_card" &&
      renderResult.component !== "ui_agent_plan"
    ) {
      // 非挂起结果照旧落通用 ui 卡（approval/非协作 plan 由各自专用通道渲染）
      accumulatedCards.push(payloadCard);
      businessCardRendered = true;
    }
  }

  // 双卡治理（已拍板方案 A，与前端 reducer.applyUiComponentResult 同口径）：
  // 纯展示 UI 工具（无 interaction 声明）成功产出业务卡后，移除伴生的技术向调用链卡
  // （`{component, rendered, props}` 回执对用户无信息量）。L1/L2/L3 交互工具保留
  // call 卡作审计轨迹（时长/信封摘要可追溯）；失败路径无业务卡，call 卡保留报错。
  if (
    businessCardRendered &&
    deps.toolRegistry.get(call.name)?.interaction === undefined
  ) {
    const idx = accumulatedCards.findIndex((c) => c.id === callCard.id);
    if (idx >= 0) accumulatedCards.splice(idx, 1);
  }

  // 结果消息（Phase C 按 call 序归位）
  // TASK-089：声明 interaction 的工具/审批驳回路径优先使用双层 content
  // （语义摘要 + JSON 附录）；其余工具按旧规则构造，逐字节不变
  let resultContent = isError
    ? `Error: ${errorMessage}`
    : decision.interactionContent ??
      (typeof executionResult === "string"
        ? executionResult
        : JSON.stringify(executionResult));

  // TASK-094：工具结果即时剪枝（head+tail）——超长结果不再全文进入下一轮模型请求。
  // 仅作用于非错误、非双层交互摘要（interactionContent 已是摘要，不剪）的普通工具结果。
  // 剪枝后落库（与 ContextCompactor.compact 口径一致：工具结果可随时重取，不保留原文）。
  if (!isError && !decision.interactionContent && (input.maxToolResultChars ?? 0) > 0) {
    const pruned = pruneToolResult(resultContent, input.maxToolResultChars!);
    if (pruned) {
      resultContent = pruned.content;
      deps.ops.toolResultPruned({
        tool: call.name,
        charsBefore: pruned.charsBefore,
        charsAfter: pruned.charsAfter,
      });
    }
  }

  decision.resultMessage = {
    role: "tool",
    tool_call_id: call.id,
    name: call.name,
    content: resultContent,
  };
}
