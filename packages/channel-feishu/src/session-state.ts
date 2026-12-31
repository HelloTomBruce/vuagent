/**
 * 会话进展/产出聚合（design §3.1）：内存态只读投影，不发明新存储。
 * 数据源 = streamSession 的事件流；重启后靠重新订阅 + REST 重建，不落盘。
 */

import type { StreamEvent } from "./api-client.js";

export interface SessionObservation {
  /** 最近工具动作（tool_call_result），新在上，上限 20 条 */
  recentActions: RecentAction[];
  /** 改动类动作（fs_write/fs_edit/fs_delete）触达的路径集合——「产出」清单 */
  changedPaths: Set<string>;
  /** 累计 usage（tokens/成本） */
  totalTokens: number;
  totalCost: number;
  /** 最近一次 assistant 文本（「产出」摘要层素材） */
  lastReplyTail: string;
  /** 每轮的 assistant 结论（turn_end 时封口；「结论」命令数据源） */
  turnConclusions: TurnConclusion[];
  /** 当前是否挂起等审批 */
  suspended: boolean;
  turnCount: number;
}

export interface TurnConclusion {
  /** 第几轮（1 起） */
  turn: number;
  /** 该轮 assistant 文本（截断 2000 字） */
  text: string;
}

/**
 * 持久轮次 → 轮结论投影（「结论」命令的 REST 兜底数据源，与
 * GET /api/sessions/:id 的 turns / steward session_turn_detail 同口径）。
 * 与 SSE 聚合（SessionState.observe）是两个数据源、一个投影形态——
 * 展示层（router.conclusion）不感知来源差异。
 */
export function conclusionsFromTurns(
  turns: Array<{ content?: string }>,
): TurnConclusion[] {
  // 头部截断（C5：结论总结在开头；与 SSE 聚合的 REPLY_TAIL_MAX 同量级）
  return turns
    .map((t, i) => ({ turn: i + 1, text: (t.content ?? "").trim().slice(0, 2000) }))
    .filter((c) => c.text.length > 0);
}

export interface RecentAction {
  toolName: string;
  /** bash 取 command，fs 类取 path，其余 JSON 截断 */
  summary: string;
  status: "done" | "error";
  at: number;
}

const MAX_ACTIONS = 20;
const REPLY_TAIL_MAX = 2000;
/** 保留的轮结论上限（「结论」命令列表深度） */
const MAX_TURNS = 20;

/** 从事件里提取工具名/参数摘要（与 api-client summarizeSuspension 同口径） */
function describeToolEvent(ev: StreamEvent): { toolName: string; summary: string } {
  const toolName = typeof ev.toolName === "string" ? ev.toolName : "unknown";
  const args = (ev.args ?? {}) as Record<string, unknown>;
  const cmd = typeof args.command === "string" ? args.command : undefined;
  const path =
    typeof args.path === "string"
      ? args.path
      : typeof args.file_path === "string"
      ? args.file_path
      : undefined;
  const summary = cmd ?? path ?? JSON.stringify(args).slice(0, 120);
  return { toolName, summary };
}

export class SessionState {
  readonly #recent: RecentAction[] = [];
  readonly #changed = new Set<string>();
  #tokens = 0;
  #cost = 0;
  #tail = "";
  #suspended = false;
  #turns = 0;
  /** 当前轮正在累积的 assistant 文本（turn_end 封口进结论列表） */
  #currentTurnText = "";
  readonly #conclusions: TurnConclusion[] = [];

  observe(ev: StreamEvent): void {
    switch (ev.type) {
      case "tool_call_result": {
        const { toolName, summary } = describeToolEvent(ev);
        const status = ev.status === "error" ? "error" : "done";
        this.#recent.unshift({ toolName, summary, status, at: Date.now() });
        if (this.#recent.length > MAX_ACTIONS) this.#recent.length = MAX_ACTIONS;
        if (
          status === "done" &&
          ["fs_write", "fs_edit", "fs_delete"].includes(toolName) &&
          typeof summary === "string" &&
          summary
        ) {
          this.#changed.add(summary);
        }
        break;
      }
      case "usage": {
        const tokens = Number(ev.totalTokens ?? ev.tokens);
        const cost = Number(ev.totalCost ?? ev.cost);
        if (Number.isFinite(tokens)) this.#tokens += tokens;
        if (Number.isFinite(cost)) this.#cost += cost;
        break;
      }
      case "text_delta":
        if (typeof ev.delta === "string") {
          this.#tail = (this.#tail + ev.delta).slice(-REPLY_TAIL_MAX);
          // 轮结论取头部（C5：assistant 结论的总结在开头，slice(-N) 取尾会
          // 恰好丢掉总结；#tail（产出尾段）保留取尾语义——那是「最新内容」）
          this.#currentTurnText = (this.#currentTurnText + ev.delta).slice(0, REPLY_TAIL_MAX);
        }
        break;
      case "suspended":
        this.#suspended = true;
        break;
      case "resumed":
        this.#suspended = false;
        break;
      case "turn_end":
        this.#turns += 1;
        // 封口本轮结论（「结论」命令数据源）；空文本轮不计
        if (this.#currentTurnText.trim()) {
          this.#conclusions.push({
            turn: this.#turns,
            text: this.#currentTurnText.trim(),
          });
          if (this.#conclusions.length > MAX_TURNS) this.#conclusions.shift();
        }
        this.#currentTurnText = "";
        break;
    }
  }

  snapshot(): SessionObservation {
    return {
      recentActions: [...this.#recent],
      changedPaths: new Set(this.#changed),
      totalTokens: this.#tokens,
      totalCost: this.#cost,
      lastReplyTail: this.#tail,
      turnConclusions: [...this.#conclusions],
      suspended: this.#suspended,
      turnCount: this.#turns,
    };
  }

  /** 「产出」默认层的渲染（摘要 + 改动清单）；空态返回 null 由调用方兜底 */
  renderOutput(): string | null {
    const s = this.snapshot();
    const parts: string[] = [];
    if (s.lastReplyTail.trim()) {
      parts.push(s.lastReplyTail.trim().length > 800 ? s.lastReplyTail.slice(-800) : s.lastReplyTail.trim());
    }
    if (s.changedPaths.size > 0) {
      parts.push(`📝 改动文件（${s.changedPaths.size}）\n${[...s.changedPaths].map((p) => `  · ${p}`).join("\n")}`);
    }
    const counts = s.recentActions.reduce(
      (acc, a) => {
        acc[a.status === "error" ? "err" : "ok"] += 1;
        return acc;
      },
      { ok: 0, err: 0 }
    );
    if (counts.ok + counts.err > 0) {
      parts.push(`🔧 近期动作 ${counts.ok + counts.err} 步（成功 ${counts.ok} / 出错 ${counts.err}）`);
    }
    return parts.length > 0 ? parts.join("\n\n") : null;
  }
}
