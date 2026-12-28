import type { ActionHub, ActionResponse } from "@vuagent/server";
import { ENVOY_EVENT_PROTOCOL_VERSION } from "@vuagent/server";

/**
 * stdio 双向通道（envoy-design.md §6）：
 * - 出：NDJSON 事件行（progress 原始流事件含 suspended + 终态 report 行）写 stdout，
 *   统一打 pv 协议 stamp（server 侧据此留痕版本漂移，2026-12-25）；
 * - 入：stdin 逐行 JSON 裁决（{type:"approval-response", actionId, decision}）→
 *   hub.resolveAction，并向 stdout 回 action_ack 事件（送达闭环——父侧可判定
 *   「裁决行已被子进程消费」，避免「父已放行、子静默等待」的盲区）；
 *   管道关闭 → 全部在途 escalate abortAction（fail-closed）。
 *
 * 模式对齐 MCP stdio——单进程形态下「审批升级给派发方」不占端口、不设回调。
 */

export interface ApprovalResponseLine {
  type: "approval-response";
  actionId: string;
  decision: "approve" | "deny";
  note?: string;
  /**
   * 预算追加载荷（envoy-budget-softlanding-design §6）：仅 budget_request 询问
   * 的 approve 裁决携带——patch 后的绝对上限，经 ActionResponse.budgetPatch 到达 budgetGate。
   */
  budget?: {
    maxSteps?: number;
    maxRunTokens?: number;
    timeoutMs?: number;
    maxCostUsd?: number;
  };
}

function isApprovalResponse(value: unknown): value is ApprovalResponseLine {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { type?: unknown }).type === "approval-response" &&
    typeof (value as { actionId?: unknown }).actionId === "string" &&
    ((value as { decision?: unknown }).decision === "approve" ||
      (value as { decision?: unknown }).decision === "deny")
  );
}

export interface StdioChannelOptions {
  stdout: NodeJS.WritableStream;
  /** undefined = 无双向通道（progress none / 测试）；关闭语义只对已 attach 的 hub 生效 */
  stdin?: NodeJS.ReadableStream | undefined;
}

export class StdioChannel {
  private buffer = "";
  private stdin?: NodeJS.ReadableStream | undefined;
  private dataListener?: (chunk: string | Buffer) => void;
  private endListener?: () => void;
  /** 未知行/非法行计数（诊断用，不中断——主版本内前向兼容口径） */
  ignoredLines = 0;

  constructor(private readonly options: StdioChannelOptions) {
    this.stdin = options.stdin;
  }

  /** 写一行 NDJSON 事件（progress 原始事件 / 终态前的任何中间事件）；统一打 pv 协议 stamp */
  writeEvent(event: unknown): void {
    const stamped =
      event && typeof event === "object" && !("pv" in event)
        ? { ...(event as Record<string, unknown>), pv: ENVOY_EVENT_PROTOCOL_VERSION }
        : event;
    this.options.stdout.write(`${JSON.stringify(stamped)}\n`);
  }

  /**
   * 挂接裁决回写。stdin 'end'（管道关闭）→ 在途挂起全部 abort（fail-closed，
   * PolicyActionHub 落账 escalate:aborted）——派发方失联按拒绝计。
   */
  attach(hub: ActionHub): void {
    const stdin = this.stdin;
    if (!stdin) return;

    this.dataListener = (chunk) => {
      this.buffer += typeof chunk === "string" ? chunk : chunk.toString("utf8");
      let idx: number;
      while ((idx = this.buffer.indexOf("\n")) >= 0) {
        const line = this.buffer.slice(0, idx).trim();
        this.buffer = this.buffer.slice(idx + 1);
        if (!line) continue;
        this.handleLine(hub, line);
      }
    };
    this.endListener = () => {
      // 派发方失联：在途挂起全部驳回（escalate:aborted 落账）
      for (const info of hub.listSuspended()) {
        hub.abortAction(info.actionId, "stdin-closed");
      }
    };
    stdin.on("data", this.dataListener);
    stdin.on("end", this.endListener);
  }

  private handleLine(hub: ActionHub, line: string): void {
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      this.ignoredLines += 1;
      return;
    }
    if (!isApprovalResponse(parsed)) {
      this.ignoredLines += 1;
      return;
    }
    const payload: ActionResponse = {
      approved: parsed.decision === "approve",
      reason: "manual",
      note: parsed.note ?? `dispatcher:${parsed.decision}`,
      ...(parsed.budget ? { budgetPatch: parsed.budget } : {}),
    };
    hub.resolveAction(parsed.actionId, payload);
    // 裁决回执（2026-12-25）：父侧 answer() 写入后只能盲等——此事件让 supervisor
    // 能确认「裁决行已被子进程消费」，超时未收到即管道/版本漂移留痕
    this.writeEvent({ type: "action_ack", actionId: parsed.actionId });
  }

  /** 解除 stdin 监听（不关流——流归进程所有） */
  close(): void {
    const stdin = this.stdin;
    if (!stdin || !this.dataListener || !this.endListener) return;
    stdin.removeListener("data", this.dataListener);
    stdin.removeListener("end", this.endListener);
    this.dataListener = undefined;
    this.endListener = undefined;
  }
}
