/**
 * 流事件 → TurnView 归约器（纯函数，可单测）
 * 事件类型来自 @vuagent/protocol 的 HarnessStreamEvent（TASK-002 统一契约）。
 * - 卡片写入直接原地修改 turn（保持引用语义，流式期间视图即时更新）
 * - ui_agent_plan 仅在事件属于当前激活会话时通过 sink 上抛
 * - tool_call_result 携带 UiComponentRenderResult({component, props}) 时分发为对应卡片
 * - 卡片 id 以 toolCallId 派生，重复重放（断线重连）自动去重
 */
import type {
  HarnessStreamEvent,
  UiComponentRenderResult,
} from "@vuagent/protocol";
import type { ActionCard, TurnView, PlanStep } from "../types";
import { identityCopy, type VaCopyFn } from "../locale.js";

/** enforcement → 终端卡状态行标签的 i18n key（封闭映射：key 可检索、拼错编译期报错） */
const ENFORCEMENT_LABEL_KEY: Record<"direct" | "seatbelt" | "windows-account", string> = {
  direct: "console.reducer.enforcement.direct",
  seatbelt: "console.reducer.enforcement.seatbelt",
  "windows-account": "console.reducer.enforcement.windows-account",
};

export interface StreamEventContext {
  /** 该事件是否属于当前激活会话 */
  isActiveSession: boolean;
}

export interface ReducerSink {
  /** ui_agent_plan / ui_agent_plan 工具结果：全量同步任务计划（仅激活会话时回调） */
  setPlanSteps: (steps: PlanStep[]) => void;
}

function ensureCards(turn: TurnView): NonNullable<TurnView["cards"]> {
  turn.cards = turn.cards || [];
  return turn.cards;
}

/** 按 id 去重写入卡片（重连重放场景下同一 toolCallId 的卡片不重复） */
function pushCardUnique(turn: TurnView, card: ActionCard): ActionCard {
  const cards = ensureCards(turn);
  const existing = cards.find((c) => c.id === card.id);
  if (existing) return existing;
  cards.push(card);
  return card;
}

/* ==========================================================================
   输出时序块（blocks）：卡片按发生位置插入文本流
   ========================================================================== */

function appendTextBlock(turn: TurnView, text: string): void {
  if (!text) return;
  if (!turn.blocks) turn.blocks = [];
  const last = turn.blocks[turn.blocks.length - 1];
  if (last && last.kind === "text") {
    last.content += text;
  } else {
    turn.blocks.push({ kind: "text", content: text });
  }
}

function placeCardBlock(turn: TurnView, cardId: string): void {
  if (!turn.blocks) turn.blocks = [];
  if (turn.blocks.some((b) => b.kind === "card" && b.cardId === cardId)) return;
  turn.blocks.push({ kind: "card", cardId });
}

function placeTurnCard(turn: TurnView, card: ActionCard): ActionCard {
  const placed = pushCardUnique(turn, card);
  placeCardBlock(turn, placed.id);
  return placed;
}

/**
 * UI 工具结果 → 卡片分发（打通「模型调 ui_* 工具 → 前端渲染」断链）
 *
 * 双卡治理（已拍板方案 A）：纯 UI 工具成功产出业务卡后，移除伴生的技术向
 * VaToolCallCard（tool_call_start→executing 期间的进度反馈已完成使命）；
 * 执行失败不产业务卡、自然不会走到这里，call 卡保留报错详情供排障。
 * 例外（各有专属流通道，不动 call 卡）：ui_agent_plan（planSteps/DockedPlanBar）、
 * 声明 interaction 的 L2/L3 组件与 ui_approval_card 的 **HITL 挂起回声**
 * （suspended 卡已在场时工具结果不重复建卡——该流由审批/表单卡专属呈现）。
 * 非 HITL 回声的**直接渲染**（如模型演示性调用 ui_approval_card）正常落 ui 卡，
 * 免得只留一张裸工具调用卡（B2 后修复：原实现无条件丢弃，演示场景审批卡不渲染）。
 */
export function applyUiComponentResult(
  turn: TurnView,
  data: unknown,
  toolCallId: string,
  sink: ReducerSink,
  t: VaCopyFn = identityCopy
): void {
  const result = data as UiComponentRenderResult | null | undefined;
  if (!result || typeof result !== "object" || !result.component) return;

  const props = (result.props || {}) as Record<string, any>;

  /** 该 toolCallId 是否已有 HITL 挂起卡（approval/form）——有 = HITL 流负责呈现，工具结果不重复建卡 */
  const hasSuspensionCard = () =>
    (turn.cards ?? []).some(
      (c) =>
        (c.type === "approval" || c.type === "form") &&
        String((c.data as { actionId?: string } | undefined)?.actionId ?? "") === String(toolCallId)
    );

  /** 移除伴生调用链卡（含其在 blocks 时序中的占位） */
  const supersedeCallCard = () => {
    const id = `call-${toolCallId}`;
    const idx = turn.cards?.findIndex((c) => c.id === id) ?? -1;
    if (idx >= 0) turn.cards!.splice(idx, 1);
    const bIdx = turn.blocks?.findIndex((b) => b.kind === "card" && b.cardId === id) ?? -1;
    if (bIdx >= 0) turn.blocks!.splice(bIdx, 1);
  };

  switch (result.component) {
    case "ui_code_diff":
      placeTurnCard(turn, {
        id: `diff-${toolCallId}`,
        type: "diff",
        data: {
          file: props.fileName || "untitled.ts",
          oldCode: props.oldText || "",
          newCode: props.newText || "",
          view: props.layout || "unified",
        },
      });
      supersedeCallCard();
      break;

    case "ui_metric_chart":
      placeTurnCard(turn, {
        id: `metric-${toolCallId}`,
        type: "metric",
        data: {
          title: props.title || t("console.reducer.metricFallbackTitle"),
          series: Array.isArray(props.series) ? props.series : [],
        },
      });
      supersedeCallCard();
      break;

    case "ui_agent_plan":
      if (Array.isArray(props.steps)) {
        sink.setPlanSteps(props.steps as PlanStep[]);
      }
      break;

    case "ui_file_tree":
      placeTurnCard(turn, {
        id: `tree-${toolCallId}`,
        type: "tree",
        data: {
          title: props.title,
          tree: Array.isArray(props.tree) ? props.tree : [],
          defaultExpandDepth: props.defaultExpandDepth,
        },
      });
      supersedeCallCard();
      break;

    case "ui_trajectory":
      placeTurnCard(turn, {
        id: `traj-${toolCallId}`,
        type: "trajectory",
        data: {
          events: Array.isArray(props.events) ? props.events : [],
          ledgerMaxHeight: props.ledgerMaxHeight,
        },
      });
      supersedeCallCard();
      break;

    case "ui_approval_card":
      // HITL 审批流（suspended/resumed）在场 → 审批卡已由挂起呈现，工具结果不重复建卡；
      // 直接渲染（模型演示性调用，无挂起）→ 落 ui 卡渲染只读审批卡（原先无条件丢弃，
      // 导致演示场景只剩一张裸工具调用卡——「审批卡没有正确渲染」的根因）
      if (hasSuspensionCard()) break;
      placeTurnCard(turn, {
        id: `ui-${toolCallId}`,
        type: "ui",
        data: {
          component: "ui_approval_card",
          props,
        },
      });
      supersedeCallCard();
      break;

    default:
      // 声明交互级别（L1/L2/L3）组件的 **HITL 挂起回声** 由专属通道负责——
      // 此处再落通用 ui 卡会在提交后多出一张虚线降级卡（重复 + 泄露 values）；
      // 无挂起卡的直接渲染正常落 ui 卡（只读呈现， CardRenderer/registry 负责）
      if (hasSuspensionCard()) break;
      // 业务场景自定义组件（Generative UI）：以 "ui" 契约卡片派发，交由 CardRenderer 动态分发给注册组件
      placeTurnCard(turn, {
        id: `ui-${toolCallId}`,
        type: "ui",
        data: {
          component: result.component,
          props,
        },
      });
      supersedeCallCard();
      break;
  }
}

/** TASK-054：seq 广播序号记录（R7 修复后由 handleStreamEvent 入口统一调用，
 *  usage/traj 拦截分支不再绕过；增量重连去重寻址备用） */
export function recordSeq(turn: TurnView, event: HarnessStreamEvent): void {
  const seq = (event as { seq?: unknown }).seq;
  if (typeof seq === "number") {
    turn.lastSeq = seq;
  }
}

export interface ReducerDeps {
  /**
   * ui registry 查表注入（评审设计 §4.1）：form 卡分发按组件声明的
   * interaction.level（L2 值采集 / L3 协作）。缺省 undefined = 不检测
   * （未装配宿主的 form 卡退化 approval 通道——console 装配时必须注入）。
   */
  interactionLevelOf?: (toolName: string) => "L2" | "L3" | undefined;
}

export function applyStreamEvent(
  turn: TurnView,
  event: HarnessStreamEvent,
  ctx: StreamEventContext,
  sink: ReducerSink,
  t: VaCopyFn = identityCopy,
  deps: ReducerDeps = {}
): void {
  switch (event.type) {
    case "turn_start":
      // 控制事件：轮次开始（turn 已由调用方创建且 isStreaming=true，此处仅作时序锚点）
      turn.isStreaming = true;
      break;

    case "aborted":
      // 控制事件：中止徽标呈现（取代旧版假 text_delta 斜体正文注入）
      turn.abortedReason = event.reason;
      turn.isStreaming = false;
      break;

    case "text_delta":
      turn.content += event.delta || "";
      appendTextBlock(turn, event.delta || "");
      break;

    case "thought_delta":
      turn.thought = (turn.thought || "") + (event.delta || "");
      break;

    case "error":
      {
        const msg = t("console.reducer.errorNotice", {
          message: event.message || t("console.reducer.errorNoticeFallback"),
        });
        turn.content += (turn.content ? "\n\n" : "") + msg.trimStart();
        appendTextBlock(turn, msg);
      }
      break;

    case "ui_agent_plan":
      if (event.steps && Array.isArray(event.steps)) {
        if (ctx.isActiveSession) {
          sink.setPlanSteps(event.steps);
        }
      }
      break;

    case "ui_code_diff":
      // 事件源卡片沿用 Date.now() id（与原实现一致），工具结果卡片才做 toolCallId 去重
      placeTurnCard(turn, {
        id: `diff-${Date.now()}`,
        type: "diff",
        data: {
          file: event.file || "untitled.ts",
          additions: event.additions || 0,
          deletions: event.deletions || 0,
          oldCode: event.oldCode || "",
          newCode: event.newCode || "",
          view: "side-by-side",
        },
      });
      break;

    case "ui_terminal_log":
      placeTurnCard(turn, {
        id: `term-${Date.now()}`,
        type: "terminal",
        data: {
          title: event.title || t("console.reducer.terminalFallbackTitle"),
          lines: event.lines || [
            { text: `$ npm run build`, kind: "cmd" },
            {
              text: "Build finished successfully in 410ms.",
              kind: "stdout",
            },
          ],
        },
      });
      break;

    case "ui_metric_chart":
      placeTurnCard(turn, {
        id: `metric-${Date.now()}`,
        type: "metric",
        data: {
          title: event.title || t("console.reducer.metricFallbackTitle"),
          series: Array.isArray(event.points)
            ? event.points.map((p) => ({ label: p.time, value: p.value }))
            : [],
        },
      });
      break;

    case "suspended": {
      const cards = ensureCards(turn);
      if (!cards.some((c) => c.data?.actionId === event.actionId)) {
        // TASK-092（设计文档 §3）：L2 值采集与 L3 协作（ui_agent_plan collaborative）
        // 走同一表单卡通道——值以 submit/cancel 信封回传（非审批 approve/deny 语义），
        // 复用同一挂起流。透传超时窗（对齐审批卡 expiresAt 机制）：超时由服务端
        // 裁决（cancel 语义），resumed 携带 timeout reason 时收口为「已超时关闭」。
        // 分发按 UI registry 的 interaction.level 声明而非工具名硬编码（0.9.0 W3
        // 修正：if(toolName) 分支会把新交互组件错误渲染成审批卡——抽象泄漏信号
        // 按 plan §6.3 回修抽象）。interactionLevel 落到卡 data 上：历史恢复与
        // CardRenderer 渲染据此区分 L2/L3（L3 patch 增量、L2 仅 submit/cancel）。
        const interactionLevel = deps.interactionLevelOf?.(event.toolName || "");
        if (interactionLevel === "L2" || interactionLevel === "L3") {
          const formCard: ActionCard = {
            id: event.actionId,
            type: "form",
            data: {
              actionId: event.actionId,
              toolName: event.toolName,
              interactionLevel,
              formArgs: event.args || {},
              status: "pending",
              timeoutMs: event.timeoutMs,
              expiresAt: Date.now() + (event.timeoutMs || 0),
            },
          };
          cards.push(formCard);
          placeCardBlock(turn, formCard.id);
          break;
        }
        const card: ActionCard = {
          id: event.actionId,
          type: "approval",
          data: {
            actionId: event.actionId,
            risk: "high",
            title: event.toolName
              ? t("console.reducer.approvalTitleWithTool", { toolName: event.toolName })
              : t("console.reducer.approvalTitleFallback"),
            command: JSON.stringify(event.args || {}, null, 2),
            status: "pending",
            expiresInSec: Math.round((event.timeoutMs || 60000) / 1000),
            // 截止时刻（墙钟）：组件重挂载（切会话回来/列表重渲染）时据此换算真实剩余，
            // 避免以全量 expiresInSec 快照从头重数导致倒数虚高
            expiresAt: Date.now() + (event.timeoutMs || 60000),
          },
        };
        cards.push(card);
        placeCardBlock(turn, card.id);
      }
      break;
    }

    case "resumed": {
      if (turn.cards && event.actionId) {
        const card = turn.cards.find(
          (c) =>
            c.data?.actionId === event.actionId ||
            c.id === event.actionId ||
            c.id === `approval-${event.actionId}`
        );
        if (card) {
          // TASK-092：表单/交互卡被唤醒——按收口原因区分展示：
          // - 超时（服务端裁决）= 用户放弃，需说明；
          // - cancel 信封 / aborted（轮次中止）= 「已放弃」而非「已提交」；
          // - 其余（submit，含审批 approved/denied 语义之外的普通提交）= done。
          // patch 增量不产生 resumed，挂起态保持不变。
          if (card.type === "form") {
            const payload = (event.payload || {}) as {
              reason?: string;
              envelope?: { kind?: string };
            };
            if (payload.reason === "timeout" || payload.reason === "aborted") {
              card.data.status = payload.reason === "timeout" ? "timeout" : "cancelled";
            } else if (payload.envelope?.kind === "cancel") {
              card.data.status = "cancelled";
            } else {
              card.data.status = "done";
            }
            break;
          }
          const payload = (event.payload || {}) as {
            approved?: boolean;
            reason?: string;
            note?: string;
          };
          card.data.status = payload.approved ? "approved" : "denied";
          card.data.reason = payload.note || payload.reason;
        }
      }
      break;
    }

    case "tool_call_start":
      // 工具调用链卡片：streaming（参数生成中）→ executing → done/error
      placeTurnCard(turn, {
        id: `call-${event.toolCallId}`,
        type: "toolcall",
        data: {
          toolName: event.toolName,
          status: "streaming",
          args: {},
          startedAt: Date.now(),
        },
      });
      break;

    case "tool_call_args_delta": {
      // 渐进渲染：模型吐出的半截 JSON 实时回填到调用卡片
      const deltaCard = turn.cards?.find(
        (c) => c.id === `call-${event.toolCallId}`
      );
      if (deltaCard && deltaCard.type === "toolcall") {
        deltaCard.data.args = event.partialArgs || {};
      }
      break;
    }

    case "tool_call_executing": {
      const execCard = turn.cards?.find(
        (c) => c.id === `call-${event.toolCallId}`
      );
      if (execCard && execCard.type === "toolcall") {
        execCard.data.status = "executing";
        execCard.data.args = event.args || {};
      }
      break;
    }

    case "tool_call_result": {
      // 收敛调用链卡片状态（成功/失败/耗时/结果）
      const callCard = turn.cards?.find(
        (c) => c.id === `call-${event.toolCallId}`
      );
      if (callCard && callCard.type === "toolcall") {
        callCard.data.status = event.status === "error" ? "error" : "done";
        callCard.data.result = event.data;
        callCard.data.error = event.error;
        callCard.data.duration = callCard.data.startedAt
          ? Date.now() - callCard.data.startedAt
          : undefined;
      }

      // 沙箱系统工具：bash_run 以终端卡片展示原始输出
      if (event.toolName === "bash_run") {
        placeTurnCard(turn, {
          id: `term-${event.toolCallId}`,
          type: "terminal",
          data: {
            title: t("console.reducer.terminalExecTitle", { toolName: event.toolName }),
            lines: [
              {
                // M5 审计面可见化：状态行标注执行环境级别（旧 server 无 enforcement
                // 字段时按协议注释口径回退 direct 呈现）
                text: t("console.reducer.terminalStatusLabel", {
                  status: event.status,
                  enforcement: t(ENFORCEMENT_LABEL_KEY[event.enforcement ?? "direct"]),
                }),
                kind: "cmd",
              },
              {
                text:
                  typeof event.data === "string"
                    ? event.data
                    : JSON.stringify(event.data || event.error || ""),
                kind: event.status === "error" ? "err" : "stdout",
              },
            ],
          },
        });
        break;
      }
      // 契约 UI 工具：{component, props} → 卡片分发
      applyUiComponentResult(turn, event.data, event.toolCallId, sink, t);
      break;
    }
  }
}
