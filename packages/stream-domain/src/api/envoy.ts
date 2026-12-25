import { authHeaders, acceptLanguageHeader, httpGet } from "./client.js";

/**
 * Envoy missions API 客户端（envoy-orchestration-p1-design.md §3/§4）：
 * console 特使面板的数据面——列表/详情/完整回放/操作四类。
 * 行结构 duck-type（missions.db 由 envoy 进程落库，字段缺失容忍）。
 */

export interface EnvoyMissionEscalation {
  actionId: string;
  tool: string;
  args: Record<string, unknown>;
  resolved: boolean;
  decision?: "approve" | "deny";
  note?: string;
}

export interface EnvoyMissionItem {
  id: string;
  sessionId?: string;
  title?: string;
  /** running / paused / completed / failed / budget_exhausted / approval_denied / cancelled */
  status?: string;
  /** 询问中（运行中且存在未决 escalate）——角标/徽标琥珀脉冲 */
  pendingAnswer?: boolean;
  workspacePath?: string;
  lineage?: { parentSessionId?: string; traceId?: string };
  report?: {
    status?: string;
    finishReason?: string;
    summary?: string;
    /** 结论契约：产物清单（finish_task deliverables 编译，path 为工作区内相对/绝对路径） */
    artifacts?: Array<{ path: string; kind?: string }>;
    metrics?: Record<string, unknown>;
    error?: { code?: string; message?: string };
  };
  createdAt?: number;
  startedAt?: number;
  finishedAt?: number;
  /** 详情接口：仅 supervisor 在本进程有活条目时携带 */
  escalations?: EnvoyMissionEscalation[];
}

export interface EnvoyMissionsResponse {
  missions: EnvoyMissionItem[];
  counts: { running: number; pendingAnswer: number; paused: number; terminal: number };
}

export interface EnvoyTurnSummary {
  id: string;
  prompt: string;
  status?: string;
  finishReason?: string;
  stepCount?: number;
  abortedReason?: string;
}

export interface EnvoyMissionDetail {
  mission: EnvoyMissionItem;
  turns: EnvoyTurnSummary[];
}

/** 特使事件流（NDJSON）：回放缓冲 + 实时订阅 */
export interface EnvoyStreamEvent {
  type: string;
  [key: string]: unknown;
}

export function streamEnvoyMission(
  missionId: string,
  onEvent: (event: EnvoyStreamEvent) => void,
  onDone?: () => void
): () => void {
  const ctrl = new AbortController();
  void (async () => {
    const res = await fetch(`/api/envoy/missions/${encodeURIComponent(missionId)}/stream`, {
      signal: ctrl.signal,
    });
    if (!res.ok || !res.body) return;
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          if (!line.startsWith("data: ")) continue;
          const payload = line.slice(6);
          if (payload === "[DONE]") {
            onDone?.();
            return;
          }
          try {
            onEvent(JSON.parse(payload) as EnvoyStreamEvent);
          } catch { /* 忽略非法行 */ }
        }
      }
    } catch { /* 连接中断 */ }
  })();
  return () => ctrl.abort();
}

/** 完整回放：与 GET /api/sessions/:id 同形状的会话装配 */
export interface EnvoySessionReplay {
  id: string;
  turns?: Array<Record<string, unknown>>;
  [key: string]: unknown;
}

export function listEnvoyMissions(parentSessionId?: string): Promise<EnvoyMissionsResponse | null> {
  const q = parentSessionId ? `?parentSessionId=${encodeURIComponent(parentSessionId)}` : "";
  return httpGet<EnvoyMissionsResponse>(`/api/envoy/missions${q}`);
}

export function getEnvoyMission(id: string): Promise<EnvoyMissionDetail | null> {
  return httpGet<EnvoyMissionDetail>(`/api/envoy/missions/${encodeURIComponent(id)}`);
}

export function getEnvoyMissionReplay(id: string): Promise<EnvoySessionReplay | null> {
  return httpGet<EnvoySessionReplay>(`/api/envoy/missions/${encodeURIComponent(id)}/replay`);
}

/** pause / resume / cancel —— 返回操作结果与失败原因（code/message 供 toast 呈现） */
export async function envoyMissionAction(
  id: string,
  action: "pause" | "resume" | "cancel"
): Promise<{ ok: boolean; code?: string; message?: string }> {
  const res = await fetch(`/api/envoy/missions/${encodeURIComponent(id)}/${action}`, {
    method: "POST",
    headers: { ...authHeaders(), ...acceptLanguageHeader() },
  });
  const body = (await res.json().catch(() => ({}))) as {
    error?: string;
    code?: string;
  };
  return res.ok
    ? { ok: true }
    : { ok: false, code: body.code, message: body.error ?? `HTTP ${res.status}` };
}

export async function deleteEnvoyMission(
  id: string
): Promise<{ ok: boolean; code?: string; message?: string }> {
  const res = await fetch(`/api/envoy/missions/${encodeURIComponent(id)}`, {
    method: "DELETE",
    headers: { ...authHeaders(), ...acceptLanguageHeader() },
  });
  const body = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
  return res.ok
    ? { ok: true }
    : { ok: false, code: body.code, message: body.error ?? `HTTP ${res.status}` };
}
