/**
 * vuagent server 公开 REST/SSE 自调用封装。
 *
 * 独立性约束（im-channel-design.md D2/D3）：本文件是 channel 触达 server 的
 * **唯一层**——只依赖公开 HTTP 面（与 console 同款端点），不 import server 内部
 * 模块；Bearer token 自调用，复用 server 安全基线，不豁免。
 */

import type { ChannelConfig } from "./types.js";

/* ---------- server 端点响应的最小类型（只取 channel 关心的字段） ---------- */

export interface WorkspaceInfo {
  id: string;
  name: string;
  rootPath: string;
}

export interface SessionMeta {
  id: string;
  title?: string;
  workspaceId: string;
  status?: string;
  isRunning?: boolean;
  envoyAlive?: boolean;
  updatedAt?: number;
  /**
   * 持久化轮次（GET /api/sessions/:id 详情返回；列表端点不含）。
   * 「结论」命令的冷会话兜底数据源——与 steward session_turn_detail 同源
   * （TASK-092 拆表模型），本地/Redis 形态通吃。
   */
  turns?: SessionTurn[];
}

/** 轮次的最小只读投影（TurnEntity 子集——「结论」命令只需要这些） */
export interface SessionTurn {
  id: string;
  content?: string;
  prompt?: string;
  status?: string;
  stepCount?: number;
  telemetry?: { totalTokens?: number };
}

export interface SuspendedActionInfo {
  actionId: string;
  toolName: string;
  args: Record<string, unknown>;
  sessionId?: string;
  createdAt: number;
  expiresAt?: number;
}

/** SSE 事件的最小形状（text_delta / turn_end / usage / suspended） */
export interface StreamEvent {
  type: string;
  [k: string]: unknown;
}

export interface MissionRow {
  id: string;
  title?: string;
  status?: string;
  pendingAnswer?: boolean;
  lineage?: { parentSessionId?: string };
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly body?: string
  ) {
    super(message);
  }
}

/**
 * SSE 响应消费：按空行分帧、data: 行逐条解析为事件对象（[DONE] 跳过）。
 * chat 与 session stream 共用（design §3.1：进展数据源 = 会话流订阅）。
 */
async function consumeSse(
  body: ReadableStream<Uint8Array>,
  onEvent: (ev: StreamEvent) => void
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let idx: number;
    while ((idx = buf.indexOf("\n\n")) >= 0) {
      const frame = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      for (const line of frame.split("\n")) {
        if (!line.startsWith("data:")) continue;
        const payload = line.slice(5).trim();
        if (!payload || payload === "[DONE]") continue;
        try {
          onEvent(JSON.parse(payload) as StreamEvent);
        } catch {
          // 非 JSON data 行（心跳等）静默跳过
        }
      }
    }
  }
}

/* ------------------------------- ApiClient ------------------------------- */

export class VuagentApiClient {
  constructor(private cfg: ChannelConfig, private fetchImpl: typeof fetch = fetch) {}

  private async req(
    path: string,
    init?: RequestInit & { raw?: boolean }
  ): Promise<Response> {
    const headers: Record<string, string> = {
      "content-type": "application/json",
      ...(this.cfg.token ? { authorization: `Bearer ${this.cfg.token}` } : {}),
      // 通道标识：服务端据此放行非 selectable 模式（steward）的会话创建
      ...(this.cfg.channelTag ? { "x-vuagent-channel": this.cfg.channelTag } : {}),
      ...((init?.headers as Record<string, string>) ?? {}),
    };
    const res = await this.fetchImpl(`${this.cfg.baseUrl}${path}`, {
      ...init,
      headers,
    });
    if (!res.ok && !init?.raw) {
      const body = await res.text().catch(() => "");
      throw new ApiError(`${path} -> ${res.status}`, res.status, body);
    }
    return res;
  }

  private async json<T>(path: string, init?: RequestInit): Promise<T> {
    const res = await this.req(path, init);
    return (await res.json()) as T;
  }

  /* ------------------------------ 工作区/会话 ------------------------------ */

  listWorkspaces(): Promise<WorkspaceInfo[]> {
    return this.json<WorkspaceInfo[]>("/api/workspaces");
  }

  listSessions(workspaceId?: string): Promise<SessionMeta[]> {
    const q = workspaceId ? `?workspaceId=${encodeURIComponent(workspaceId)}` : "";
    return this.json<SessionMeta[]>(`/api/sessions${q}`);
  }

  createSession(workspaceId: string, title?: string, modeId?: string): Promise<SessionMeta> {
    return this.json<SessionMeta>("/api/sessions", {
      method: "POST",
      body: JSON.stringify({
        workspaceId,
        ...(title ? { title } : {}),
        // steward 落点（steward-mode-design P1-b）：服务端凭 x-vuagent-channel 头放行
        ...(modeId ? { modeId } : {}),
      }),
    });
  }

  getSession(id: string): Promise<SessionMeta> {
    return this.json<SessionMeta>(`/api/sessions/${encodeURIComponent(id)}`);
  }

  abortSession(id: string): Promise<void> {
    return this.json(`/api/sessions/${encodeURIComponent(id)}/abort`, {
      method: "POST",
      body: "{}",
    }).then(() => undefined);
  }

  /** 会话成本（finops）；server 无数据时返回空对象，调用方自行兜底 */
  async sessionCost(sessionId: string): Promise<Record<string, unknown>> {
    return await this.json<Record<string, unknown>>(
      `/api/finops/by-session?sessionId=${encodeURIComponent(sessionId)}`
    ).catch(() => ({}));
  }

  /* --------------------------------- chat --------------------------------- */

  /**
   * 发送消息并消费 SSE 流。返回聚合结果：assistant 全文（text_delta 拼接）、
   * 是否挂起（suspended）、用量摘要。流异常中断时返回已聚合的部分结果——
   * IM 场景宁可给半截回复，不静默丢消息。
   */
  async chat(
    sessionId: string,
    prompt: string
  ): Promise<{ text: string; suspended: boolean; usage?: string }> {
    const res = await this.req("/api/chat", {
      method: "POST",
      body: JSON.stringify({ sessionId, prompt }),
      raw: true,
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new ApiError(`/api/chat -> ${res.status}`, res.status, body);
    }
    if (!res.body) return { text: "", suspended: false };

    let text = "";
    let suspended = false;
    let usage: string | undefined;
    await consumeSse(res.body, (ev) => {
      if (ev.type === "text_delta" && typeof ev.delta === "string") {
        text += ev.delta;
      } else if (ev.type === "suspended") {
        suspended = true;
      } else if (ev.type === "usage") {
        usage = describeUsage(ev);
      }
    });
    return { text: text.trim(), suspended, usage };
  }

  /**
   * 订阅会话实时流（GET /api/sessions/:id/stream?fromSeq=0）——「进展/产出」只读
   * 聚合的数据源（tool_call_result 记改动、usage 记成本、suspended/resumed 记审批态）。
   *
   * fromSeq=0：显式全量回放——冷会话（run 已淘汰/服务重启后）server 侧 eventLog
   * 只有带 fromSeq 才回放，无 fromSeq 会直接返回 JSON {isRunning:false}（非 SSE），
   * 聚合态将永远为空（即「IM 看不到进展/产出」的根因）。每次聚焦都新建
   * SessionState，全量回放幂等。返回 stop()：中断底层 reader 结束订阅。
   */
  async streamSession(sessionId: string, onEvent: (ev: StreamEvent) => void): Promise<() => void> {
    const res = await this.req(
      `/api/sessions/${encodeURIComponent(sessionId)}/stream?fromSeq=0`,
      { raw: true, headers: { accept: "text/event-stream" } }
    );
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new ApiError(`stream -> ${res.status}`, res.status, body);
    }
    // 冷会话且 eventLog 无事件时 server 返回 JSON（非 SSE）——不误当流解析
    const contentType = res.headers.get("content-type") ?? "";
    if (!contentType.includes("text/event-stream")) {
      await res.text().catch(() => "");
      return () => {};
    }
    if (!res.body) return () => {};
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    let stopped = false;
    void (async () => {
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done || stopped) break;
          buf += decoder.decode(value, { stream: true });
          let idx: number;
          while ((idx = buf.indexOf("\n\n")) >= 0) {
            const frame = buf.slice(0, idx);
            buf = buf.slice(idx + 2);
            for (const line of frame.split("\n")) {
              if (!line.startsWith("data:")) continue;
              const payload = line.slice(5).trim();
              if (!payload || payload === "[DONE]") continue;
              try {
                onEvent(JSON.parse(payload) as StreamEvent);
              } catch {
                // 心跳/非 JSON 行跳过
              }
            }
          }
        }
      } catch {
        // 连接断开（server 重启/网络）——调用方靠轮询兜底，不抛出
      }
    })();
    return () => {
      stopped = true;
      void reader.cancel().catch(() => {});
    };
  }

  /* ------------------------------ envoy 任务 ------------------------------ */

  /** envoy mission 台账（GET /api/envoy/missions；steward 会话用 check_missions 亦可） */
  listMissions(): Promise<MissionRow[] | null> {
    return this.json<MissionRow[]>("/api/envoy/missions").catch(() => null);
  }

  /* --------------------------------- 审批 --------------------------------- */

  listSuspended(): Promise<SuspendedActionInfo[]> {
    return this.json<SuspendedActionInfo[]>("/api/action/suspended");
  }

  /** 处置审批（旧审批形态 {approved} 直通——server 兼容映射为 L1 submit 信封） */
  async resolveAction(actionId: string, approved: boolean, note?: string): Promise<void> {
    await this.json(`/api/action/${encodeURIComponent(actionId)}`, {
      method: "POST",
      body: JSON.stringify({ approved, ...(note ? { note } : {}) }),
    });
  }
}

function describeUsage(ev: StreamEvent): string | undefined {
  const tokens = Number(ev.totalTokens ?? ev.tokens);
  const cost = Number(ev.totalCost ?? ev.cost);
  const parts: string[] = [];
  if (Number.isFinite(tokens) && tokens > 0) parts.push(`tokens ${tokens}`);
  if (Number.isFinite(cost) && cost > 0) parts.push(`¥${cost.toFixed(2)}`);
  return parts.length > 0 ? parts.join(" · ") : undefined;
}

/** 从挂起动作参数里提取人类可读摘要（bash 取 command、fs_* 取 path） */
export function summarizeSuspension(info: SuspendedActionInfo): string {
  const args = info.args ?? {};
  const cmd = typeof args.command === "string" ? args.command : undefined;
  const path = typeof args.path === "string" ? args.path : typeof args.file_path === "string" ? args.file_path : undefined;
  if (cmd) return cmd.length > 200 ? cmd.slice(0, 200) + "…" : cmd;
  if (path) return path;
  return JSON.stringify(args).slice(0, 200);
}
