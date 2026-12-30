/**
 * Console 统一 API 客户端
 * 约定：业务码非 2xx 时返回 null（由调用方决定兜底行为），网络异常向上抛出（由调用方记录上下文日志）。
 */
import type { ModelCapabilities, ModeItem, ModelProfileItem, ProviderItem, SessionItem, WorkspaceItem } from "../types";
import type { UsageContextPart } from "@vuagent/protocol";
import type { ContextDetail, ContextGroup } from "@vuagent/ui";
import { identityCopy, type VaCopyFn } from "../locale.js";

const JSON_HEADERS: Record<string, string> = { "Content-Type": "application/json" };

/**
 * Accept-Language（i18n）注入点（评审设计 §4.2）：随当前 UI 语言偏好下发，
 * 服务端据此本地化 schema/错误文案（如 /api/config 的字段 title/description）。
 * stream-domain 不感知任何 locale store——宿主经 setAcceptLanguageProvider 注入
 * （console 装配传 () => useLocaleStore().preference.value），缺省不下发该头。
 */
let acceptLanguageProvider: (() => string | undefined) | undefined;
export function setAcceptLanguageProvider(fn: (() => string | undefined) | undefined): void {
  acceptLanguageProvider = fn;
}
export function acceptLanguageHeader(): Record<string, string> {
  try {
    const lang = acceptLanguageProvider?.();
    return lang ? { "Accept-Language": lang } : {};
  } catch {
    return {};
  }
}

/**
 * TASK-011 安全基线：服务端配置 VUAGENT_TOKEN 后要求 Bearer 鉴权。
 * 令牌来源：localStorage("vuagent_token") 优先，其次构建期注入的 VITE_VUAGENT_TOKEN。
 * dev 场景走 vite 代理（同源），令牌随请求头透传到后端。
 */
function resolveAuthToken(): string {
  let token = "";
  try {
    token = localStorage.getItem("vuagent_token") || "";
  } catch {
    // 非浏览器环境忽略
  }
  const env = (import.meta as { env?: Record<string, string | undefined> }).env;
  return token || env?.VITE_VUAGENT_TOKEN || "";
}

/**
 * 文案缺省注入点（评审设计 §4.2）：全部函数的 t 尾参缺省读此模块变量——
 * 宿主经 setClientCopy 一处装配（console 装配经桥包装层传入），缺省
 * identityCopy（键名回显，开发期可见不静默）。
 */
let moduleCopy: VaCopyFn = identityCopy;
export function setClientCopy(fn: VaCopyFn): void {
  moduleCopy = fn;
}

export function authHeaders(): Record<string, string> {
  const token = resolveAuthToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export async function httpGet<T>(url: string, extraHeaders?: Record<string, string>): Promise<T | null> {
  // Accept-Language 默认挂载：本地化面（config schema / /api/tools 描述）随界面语言；
  // 未装配 Provider 时为空对象，零行为变化。extraHeaders 仍可覆盖。
  const res = await fetch(url, { headers: { ...authHeaders(), ...acceptLanguageHeader(), ...extraHeaders } });
  if (!res.ok) return null;
  return (await res.json()) as T;
}

export async function httpSend<T>(
  url: string,
  method: "POST" | "PATCH" | "DELETE",
  body?: unknown
): Promise<T | null> {
  const res = await fetch(url, {
    method,
    headers: { ...authHeaders(), ...acceptLanguageHeader(), ...(body === undefined ? {} : JSON_HEADERS) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) {
    const errorBody = (await res.json().catch(() => ({}))) as { error?: string };
    if (errorBody?.error) {
      throw new Error(errorBody.error);
    }
    return null;
  }
  return (await res.json()) as T;
}

/* ==========================================================================
   类型
   ========================================================================== */

export interface SessionDetail extends SessionItem {
  turns?: any[];
  isRunning?: boolean;
  activeRun?: {
    turnId: string;
    prompt: string;
    startedAt: number;
  };
}

export interface ChatRequestBody {
  sessionId: string;
  workspaceId: string;
  prompt: string;
  modelProfileId?: string;
  permission?: string;
  /** 推理档位（能力运行时 P1）：服务端按模型能力声明校验，不合法静默忽略 */
  reasoningEffort?: string;
  /** 图片附件（能力运行时 P2）：base64 无前缀；能力门禁与结构校验在服务端 */
  images?: Array<{ name: string; mediaType: string; data: string }>;
  /** 附件回显元数据（TASK-050）：轻量 name/kind/size（不含 dataUrl），服务端白名单校验后落库 */
  attachments?: Array<{ name: string; kind: "image" | "file"; size: number }>;
}

export interface PickDirectoryResult extends Partial<WorkspaceItem> {
  cancelled?: boolean;
}

/** 原生选择器调用的三态结果（0.7.2：取消不再伪装成失败） */
export type PickDirectoryOutcome =
  | {
      kind: "picked";
      workspace: PickDirectoryResult;
      /** 目录去重命中：服务端返回了既有工作区（200）而非新建（201）——前端据此提示「已为你选中」 */
      existed?: boolean;
    }
  | { kind: "cancelled" }
  | { kind: "busy"; error: string }
  | { kind: "unavailable"; error: string; hint?: string };

/** 原生框可能等用户很久（服务端上限 10 分钟），客户端留一点余量后主动放弃 */
const PICK_DIRECTORY_TIMEOUT_MS = 11 * 60_000;

export interface ModelProfilePayload {
  name: string;
  provider: string;
  model: string;
  providerId?: string;
  baseUrl?: string;
  apiKey?: string;
  contextWindow?: number;
  capabilities?: ModelCapabilities;
  temperature?: number;
  isDefault?: boolean;
}

export interface ProviderPayload {
  name: string;
  provider: string;
  baseUrl?: string;
  apiKey?: string;
  parameters?: { temperature?: number; maxTokens?: number; [k: string]: unknown };
}

/* ==========================================================================
   工作区
   ========================================================================== */

export function listWorkspaces(): Promise<WorkspaceItem[] | null> {
  return httpGet<WorkspaceItem[]>("/api/workspaces");
}

export function createWorkspace(body: {
  name: string;
  rootPath: string;
  permission: string;
}): Promise<WorkspaceItem | null> {
  return httpSend<WorkspaceItem>("/api/workspaces", "POST", body);
}

/** 工作区文件树节点（结构与 @vuagent/ui 的 FileNode 对齐，path 为相对 rootPath 的 POSIX 路径） */
export interface WorkspaceFileNode {
  path: string;
  type: "file" | "dir";
  children?: WorkspaceFileNode[];
}

/** 工作区文件树（只读、有界：深度 4 / 节点 2000；truncated=true 表示超限截断） */
export function fetchWorkspaceFiles(id: string): Promise<{ tree: WorkspaceFileNode[]; truncated: boolean } | null> {
  return httpGet<{ root: string; tree: WorkspaceFileNode[]; truncated: boolean }>(
    `/api/workspaces/${id}/files`,
  );
}

/* ---------------- Git 状态（右栏 Git tab） ---------------- */

/** 与服务端 GitFileStatus 同构（对齐 VaFileTree 的 FileStatus） */
export type GitFileStatus = "modified" | "added" | "deleted" | "untracked";

export interface GitStatusEntry {
  path: string;
  status: GitFileStatus;
}

export interface WorkspaceGitStatus {
  root: string;
  supported: boolean;
  reason?: string;
  branch?: string;
  ahead?: number;
  behind?: number;
  entries?: GitStatusEntry[];
  truncated?: boolean;
}

/** 工作区 git 状态（只读；非仓库 / git 缺失时 supported=false） */
export function fetchWorkspaceGitStatus(id: string): Promise<WorkspaceGitStatus | null> {
  return httpGet<WorkspaceGitStatus>(`/api/workspaces/${id}/git-status`);
}

/* ---------------- 提交历史（Git tab「历史提交」区） ---------------- */

export interface GitCommitEntry {
  /** 完整 40 位哈希（列表 key；展示取短哈希） */
  hash: string;
  /** 单行 subject */
  subject: string;
  /** author name */
  author: string;
  /** 提交时间（ISO 8601） */
  date: string;
}

export interface WorkspaceGitLog {
  root: string;
  supported: boolean;
  reason?: string;
  /** 最近提交（新→旧，服务端上限 100 条） */
  commits?: GitCommitEntry[];
  /** 达服务端上限被截断 */
  truncated?: boolean;
}

/** 提交历史（只读 git log；非仓库 / git 缺失时 supported=false） */
export function fetchWorkspaceGitLog(id: string): Promise<WorkspaceGitLog | null> {
  return httpGet<WorkspaceGitLog>(`/api/workspaces/${id}/git-log`);
}

export interface GitFileDiff {
  root: string;
  path: string;
  supported: boolean;
  reason?: string;
  oldText: string;
  newText: string;
  binary?: boolean;
}

/** 单文件新旧版本（HEAD vs 工作区；非法路径 supported=false，二进制 binary=true） */
export function fetchGitFileDiff(id: string, path: string): Promise<GitFileDiff | null> {
  return httpGet<GitFileDiff>(`/api/workspaces/${id}/git-file-diff?path=${encodeURIComponent(path)}`);
}

/* ---------------- 工作区文件内容查看（右栏文件树 → 只读预览弹窗） ---------------- */

export type WorkspaceFileKind = "text" | "markdown" | "image" | "binary";

export interface WorkspaceFileContent {
  supported: boolean;
  reason?: string;
  path: string;
  kind: WorkspaceFileKind;
  /** image 时的精确 MIME（svg → image/svg+xml；前端 data URL 直接使用） */
  mime?: string;
  size: number;
  truncated: boolean;
  content?: string;
  encoding?: "base64";
}

/** 读工作区文件内容（只读预览）：按格式分类（markdown/text/image/binary），
 *  文本超 512KB 截断标记；不支持时 supported=false + reason；请求失败返回 null */
export function fetchWorkspaceFileContent(id: string, path: string): Promise<WorkspaceFileContent | null> {
  return httpGet<WorkspaceFileContent>(
    `/api/workspaces/${id}/file-content?path=${encodeURIComponent(path)}`
  );
}

/** 文件下载直链（attachment；浏览器原生下载，二进制/超大文件的兜底出口） */
export function workspaceFileDownloadUrl(id: string, path: string): string {
  return `/api/workspaces/${id}/file-download?path=${encodeURIComponent(path)}`;
}

/* ---------------- 工作区终端（node-pty + SSE，右栏终端 tab） ---------------- */

/** 在工作区根目录创建 PTY 终端；上限满时返回 409（result.ok=false, status=409） */
export async function createWorkspaceTerminal(
  id: string,
  cols = 80,
  rows = 24,
  t: VaCopyFn = moduleCopy,
): Promise<{ ok: boolean; status: number; id?: string; error?: string }> {
  try {
    const res = await fetch(`/api/workspaces/${id}/terminal`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ cols, rows }),
    });
    const body = (await res.json().catch(() => ({}))) as { id?: string; error?: string };
    return { ok: res.ok, status: res.status, id: body.id, error: body.error };
  } catch {
    return { ok: false, status: 0, error: t("console.api.networkError") };
  }
}

/** 终端输出 SSE 地址（EventSource 用，base64 数据帧 + event:exit） */
export function terminalOutputUrl(terminalId: string): string {
  return `/api/terminals/${terminalId}/output`;
}

/** 向终端写入（用户键入） */
export async function writeTerminalInput(terminalId: string, data: string): Promise<boolean> {
  try {
    const res = await fetch(`/api/terminals/${terminalId}/input`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ data }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/** 调整终端尺寸（xterm fit 后调用） */
export async function resizeTerminal(terminalId: string, cols: number, rows: number): Promise<boolean> {
  try {
    const res = await fetch(`/api/terminals/${terminalId}/resize`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ cols, rows }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/** 关闭终端（tab 切走 / 组件卸载时调用；404 = 已不存在，视为成功） */
export async function closeTerminal(terminalId: string): Promise<void> {
  await fetch(`/api/terminals/${terminalId}`, { method: "DELETE" }).catch(() => {});
}

export function deleteWorkspaceById(id: string): Promise<{ success: boolean } | null> {
  return httpSend<{ success: boolean }>(`/api/workspaces/${id}`, "DELETE");
}

/**
 * 调起原生文件夹选择器并创建工作区。
 * 与 httpSend 的区别：需要区分 200 取消 / 409 忙碌 / 503 不可用，所以自己读响应体
 * （httpSend 对非 2xx 一律返回 null，会把「用户取消」和「选择器不可用」混成一种降级）。
 */
export async function pickDirectory(t: VaCopyFn = moduleCopy): Promise<PickDirectoryOutcome> {
  let res: Response;
  try {
    res = await fetch("/api/workspaces/pick-directory", {
      method: "POST",
      headers: authHeaders(),
      signal: AbortSignal.timeout(PICK_DIRECTORY_TIMEOUT_MS),
    });
  } catch (err) {
    return {
      kind: "unavailable",
      error: err instanceof Error && err.name === "TimeoutError" ? t("console.api.pickTimeout") : String(err),
      hint: t("console.api.pickRetryHint"),
    };
  }

  const body = (await res.json().catch(() => null)) as
    | (PickDirectoryResult & { error?: string; code?: string; hint?: string })
    | null;

  if (res.ok) {
    if (body?.cancelled) return { kind: "cancelled" };
    // 200 = 目录去重命中（返回既有工作区）；201 = 新建
    return { kind: "picked", workspace: body ?? {}, existed: res.status === 200 };
  }
  if (res.status === 409) {
    return { kind: "busy", error: body?.error ?? t("console.api.pickBusy") };
  }
  return {
    kind: "unavailable",
    error: body?.error ?? t("console.api.pickFailed", { status: res.status }),
    hint: body?.hint,
  };
}

/* ==========================================================================
   会话
   ========================================================================== */

/* ==========================================================================
   模式（mode-profile-design.md §5）：CRUD 桥接
   ========================================================================== */

export function listModes(): Promise<ModeItem[] | null> {
  return httpGet<ModeItem[]>("/api/modes");
}

export function createModeApi(
  body: Partial<ModeItem> & { name: string }
): Promise<ModeItem | null> {
  return httpSend<ModeItem>("/api/modes", "POST", body);
}

export function patchModeApi(id: string, body: Partial<ModeItem>): Promise<ModeItem | null> {
  return httpSend<ModeItem>(`/api/modes/${encodeURIComponent(id)}`, "PATCH", body);
}

/** 失败（409 被引用/builtin 等）经 httpSend 抛 Error（errorBody.error 文案） */
export async function deleteModeApi(id: string): Promise<boolean> {
  const res = await httpSend<{ ok: boolean }>(`/api/modes/${encodeURIComponent(id)}`, "DELETE");
  return res?.ok === true;
}

export function listSessions(): Promise<SessionItem[] | null> {
  return httpGet<SessionItem[]>("/api/sessions");
}

export function getSessionDetail(id: string): Promise<SessionDetail | null> {
  return httpGet<SessionDetail>(`/api/sessions/${id}`);
}

export function createSessionApi(body: {
  workspaceId: string;
  title: string;
  activeModelProfileId?: string;
  permission?: string;
  /** 模式绑定（mode-profile-design.md）；steward 不可选由服务端校验 */
  modeId?: string;
}): Promise<SessionItem | null> {
  return httpSend<SessionItem>("/api/sessions", "POST", body);
}

export function patchSession(
  id: string,
  body: Record<string, unknown>
): Promise<SessionItem | null> {
  return httpSend<SessionItem>(`/api/sessions/${id}`, "PATCH", body);
}

export function deleteSessionById(id: string): Promise<{ success: boolean } | null> {
  return httpSend<{ success: boolean }>(`/api/sessions/${id}`, "DELETE");
}

/* ==========================================================================
   会话手动压缩（TASK-008）
   ========================================================================== */

export interface CompactSessionResult {
  success: boolean;
  /** false 表示历史不足以折叠（返回原占用），前端提示无需压缩 */
  compacted?: boolean;
  checkpointId?: string;
  beforeTokens: number;
  afterTokens: number;
  /** 释放的 token 估算（beforeTokens - afterTokens） */
  freed: number;
  /** 压缩后的上下文占用（前端仪表直接覆盖展示） */
  totalTokens: number;
  /** 压缩后的分段估算（system/history/tools），与 usage 事件 parts 同形 */
  parts?: UsageContextPart[];
  /** 累计折叠为摘要的轮次数 */
  compactedTurnCount: number;
}

/**
 * 手动压缩会话历史：服务端把早期轮次摘要化折叠（system + 摘要占位 + 最近 N 轮），
 * 直接返回压缩后的新占用。非 2xx 时抛出携带服务端错误信息的异常（供 toast 展示）。
 */
export async function compactSession(id: string, t: VaCopyFn = moduleCopy): Promise<CompactSessionResult> {
  const res = await fetch(`/api/sessions/${id}/compact`, {
    method: "POST",
    headers: authHeaders(),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(
      (json as { error?: string })?.error || t("console.api.compactFailed", { status: res.status, statusText: res.statusText })
    );
  }
  return json as CompactSessionResult;
}

/* ==========================================================================
   上下文审视（上下文 tab 的数据源）
   ========================================================================== */

/**
 * 会话上下文快照（GET /api/sessions/:id/context）。
 * 与 SSE usage.parts 的区别：这里带**块级清单**（系统提示块 / 工具 / 历史轮次 / 其他），
 * parts 仍是三段协议分段（水位带用），两者口径刻意不同（见设计文档 §5）。
 */
export interface SessionContextSnapshot {
  sessionId: string;
  sampledAt: number;
  /** 采样自第几步 checkpoint（null = 无快照）；执行中会落后 in-flight */
  samplingStep: number | null;
  running: boolean;
  capacity: number;
  budget: number;
  used: number;
  remaining: number;
  /** used 口径：服务端最近一轮上报 / 按快照估算 */
  usedSource: "reported" | "estimate";
  lastReportedContextTokens?: number;
  parts: UsageContextPart[];
  groups: ContextGroup[];
  /** 系统提示口径漂移（清单按当前配置组装 vs 快照当时注入；仅显著时出现） */
  systemDrift?: { snapshotTokens: number; assembledTokens: number; diverged: boolean };
  truncated?: boolean;
  reason?: "no_history";
}

/** 会话上下文快照（只读、无副作用；失败回落 null 由调用方保持旧值） */
export function getSessionContext(id: string): Promise<SessionContextSnapshot | null> {
  return httpGet<SessionContextSnapshot>(`/api/sessions/${id}/context`);
}

/** 单条上下文项正文（列表只给 preview，点开才拉全文） */
export function getSessionContextItem(
  id: string,
  itemId: string
): Promise<ContextDetail | null> {
  return httpGet<ContextDetail>(`/api/sessions/${id}/context/items/${encodeURIComponent(itemId)}`);
}

/** 完整系统提示（「复制完整系统提示」的唯一取数口，与模型收到的字节一致） */
export function getSessionSystemPrompt(
  id: string
): Promise<{ text: string; tokens: number; blocks: number } | null> {
  return httpGet<{ text: string; tokens: number; blocks: number }>(
    `/api/sessions/${id}/context/system-prompt`
  );
}

/* ==========================================================================
   模型配置
   ========================================================================== */

export function listModelProfiles(): Promise<ModelProfileItem[] | null> {
  return httpGet<ModelProfileItem[]>("/api/settings/models");
}

export function createModelProfileApi(
  body: ModelProfilePayload
): Promise<ModelProfileItem | null> {
  return httpSend<ModelProfileItem>("/api/settings/models", "POST", body);
}

export function updateModelProfileApi(
  id: string,
  /** PATCH 部分更新语义：服务端白名单只 pick 出现过的字段 */
  body: Partial<ModelProfilePayload>
): Promise<ModelProfileItem | null> {
  return httpSend<ModelProfileItem>(`/api/settings/models/${id}`, "PATCH", body);
}

export function deleteModelProfileById(id: string): Promise<{ success: boolean } | null> {
  return httpSend<{ success: boolean }>(`/api/settings/models/${id}`, "DELETE");
}

/* -------- 供应商层（P0：provider 1:N model） -------- */

/** 列出供应商（含归属模型，apiKey 已服务端脱敏） */
export function listProviders(): Promise<ProviderItem[] | null> {
  return httpGet<ProviderItem[]>("/api/settings/providers");
}

export function createProviderApi(body: ProviderPayload): Promise<ProviderItem | null> {
  return httpSend<ProviderItem>("/api/settings/providers", "POST", body);
}

export function updateProviderApi(
  id: string,
  body: Partial<ProviderPayload>
): Promise<ProviderItem | null> {
  return httpSend<ProviderItem>(`/api/settings/providers/${id}`, "PATCH", body);
}

/**
 * 删除供应商；cascade=true 时连带删除其下模型。
 *
 * 单独实现而不复用 httpSend：服务端在「仍挂着模型」时返回 409 + 具体文案，
 * 而 httpSend 对非 2xx 一律返回 null 并丢弃 body——那样这条提示永远到不了用户眼前。
 */
export async function deleteProviderApi(
  id: string,
  cascade = false
): Promise<{ success: boolean; removedModels?: number; boundModels?: number; error?: string; reason?: string } | null> {
  const res = await fetch(`/api/settings/providers/${id}${cascade ? "?cascade=true" : ""}`, {
    method: "DELETE",
    headers: authHeaders(),
  });

  if (res.status === 409) {
    const body = (await res.json().catch(() => ({}))) as { error?: string; boundModels?: number; reason?: string };
    return { success: false, error: body.error, boundModels: body.boundModels, reason: body.reason };
  }
  if (!res.ok) return null;
  return (await res.json()) as { success: boolean; removedModels?: number };
}

/** 在指定供应商下新增模型（端点与凭证自动继承供应商） */
export function createModelUnderProvider(
  providerId: string,
  body: Omit<ModelProfilePayload, "provider" | "baseUrl" | "apiKey">
): Promise<ModelProfileItem | null> {
  return httpSend<ModelProfileItem>(`/api/settings/providers/${providerId}/models`, "POST", body);
}

/** 能力验证三态结果（TASK-058）：ok=true 通过 / false 不符 / null 无法判定 */
export interface CapabilityVerdict {
  capability: string;
  ok: boolean | null;
  detail: string;
}

/** 对模型勾选能力逐项最小探测（服务端代发，产生真实 API 费用，显式触发） */
export function verifyModelCapabilities(
  id: string
): Promise<{ results: CapabilityVerdict[]; note?: string } | null> {
  return httpSend(`/api/settings/models/${id}/verify-capabilities`, "POST", {});
}

/** 供应商返回的单个模型及其可探测到的能力 */
export interface DetectedModelInfo {
  id: string;
  displayName?: string;
  capabilities?: ModelCapabilities;
}

export interface DiscoverModelsResult {
  ok: boolean;
  endpoint: string;
  /** 纯 id 列表（兼容） */
  models?: string[];
  /** 详细条目：含 displayName 与服务端探测到的 capabilities */
  items?: DetectedModelInfo[];
  error?: string;
}

/** 拉取供应商可用模型列表（服务端代发 GET {baseUrl}/models，凭证明文不出服务端） */
export function discoverProviderModels(providerId: string): Promise<DiscoverModelsResult | null> {
  return httpGet<DiscoverModelsResult>(`/api/settings/providers/${providerId}/models/discover`);
}

export interface ModelProbeResult {
  ok: boolean;
  latencyMs: number;
  endpoint: string;
  model: string;
  error?: string;
}

/** 连通性真探测（TASK-005）：发起最小 chat completion，返回首响应时延或真实错误 */
export async function testModelConnectionApi(body: {
  profileId?: string;
  /** 供应商层探测：用该供应商存储的端点与凭证 */
  providerId?: string;
  baseUrl?: string;
  apiKey?: string;
  model: string;
}, t: VaCopyFn = moduleCopy): Promise<ModelProbeResult> {
  const res = await fetch("/api/settings/models/test", {
    method: "POST",
    headers: { ...authHeaders(), ...JSON_HEADERS },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    throw new Error(t("console.api.probeFailed", { status: res.status, statusText: res.statusText }));
  }
  return (await res.json()) as ModelProbeResult;
}

/* ==========================================================================
   配置中心（TASK-024 服务端 /api/config；TASK-028 面板消费）
   ========================================================================== */

/** 配置字段描述（服务端 CONFIG_SCHEMA 下发；locked = env 部署级强制锁命中） */
export interface ConfigField {
  key: string;
  title: string;
  description: string;
  type: "boolean" | "number" | "string" | "text" | "select";
  default: unknown;
  min?: number;
  max?: number;
  maxLength?: number;
  options?: Array<{ value: string; label: string }>;
  risk?: "high" | "medium" | "low";
  envLock?: string;
  /** env 显式设置时由服务端标记 true：UI 只读 + 锁标记，PATCH 会被 400 拒绝 */
  locked?: boolean;
}

/** 配置命名空间（schema 表驱动；values 为生效值，含 env 锁定覆盖） */
export interface ConfigNamespace {
  id: string;
  title: string;
  description: string;
  fields: ConfigField[];
  values: Record<string, unknown>;
  isDefault: boolean;
}

/** GET /api/config：schema + 各命名空间生效值（schema 文案按 UI 语言本地化） */
export function getConfig(): Promise<{ namespaces: ConfigNamespace[] } | null> {
  return httpGet<{ namespaces: ConfigNamespace[] }>("/api/config", acceptLanguageHeader());
}

/** PATCH /api/config/:namespace：部分更新，返回落库后的生效值（含钳制/截断结果） */
export function patchConfig(
  namespace: string,
  values: Record<string, unknown>
): Promise<{ namespace: string; values: Record<string, unknown>; updatedAt: number } | null> {
  return httpSend(`/api/config/${encodeURIComponent(namespace)}`, "PATCH", values);
}

/** POST /api/config/:namespace/reset：恢复该命名空间全默认 */
export function resetConfig(
  namespace: string
): Promise<{ namespace: string; values: Record<string, unknown>; isDefault: boolean } | null> {
  return httpSend(`/api/config/${encodeURIComponent(namespace)}/reset`, "POST");
}

/* ==========================================================================
   工具启停（TASK-020；服务端 TASK-019 /api/tools）
   ========================================================================== */

/** GET /api/tools 单条工具描述（registry 元数据 ∪ 全局启用状态） */
export interface ToolItem {
  name: string;
  description: string;
  /** 服务端风险等级；缺省时服务端已兜底 "medium" */
  riskLevel: "high" | "medium" | "low";
  /** 是否具备写工作区副作用（写文件 / 执行命令） */
  writesWorkspace: boolean;
  /** 调用前是否强制 HITL 审批 */
  requiresApproval: boolean;
  /** 全局启用状态；缺配置记录 = 启用 */
  enabled: boolean;
  /** per-tool 超时覆盖（TASK-026）；null 表示未覆盖 */
  timeoutMs?: number | null;
  /** 工具来源：内置系统工具、业务扩展工具、场景 UI 组件 或 MCP 外部服务 */
  source: "builtin" | "ui_component" | "custom" | "mcp";
}

/** 拉取内置工具清单（含启停状态），非 2xx 返回 null */
export function listTools(): Promise<ToolItem[] | null> {
  return httpGet<ToolItem[]>("/api/tools");
}

/** PATCH /api/tools/:name：提交启停，返回服务端落库后的最新状态（实体含 timeoutMs/requiresApproval 覆盖字段） */
export function patchToolEnabled(
  name: string,
  enabled: boolean
): Promise<{ name: string; enabled: boolean; updatedAt: number } | null> {
  return httpSend<{ name: string; enabled: boolean; updatedAt: number }>(
    `/api/tools/${encodeURIComponent(name)}`,
    "PATCH",
    { enabled }
  );
}

/* ==========================================================================
   技能目录与启停（TASK-097 技能设置页；SkillItem 契约随组件内聚于 @vuagent/ui）
   ========================================================================== */

import type { SkillItem } from "@vuagent/ui";
export type { SkillItem, SkillSource } from "@vuagent/ui";

/**
 * 拉取技能合并目录（含启停状态）。
 * 传 workspaceId 时目录含 project 层（跟随该工作区）；缺省仅全局层（user/bundled）。
 */
export function listSkills(workspaceId?: string): Promise<SkillItem[] | null> {
  const query = workspaceId ? `?workspaceId=${encodeURIComponent(workspaceId)}` : "";
  return httpGet<SkillItem[]>(`/api/skills${query}`);
}

/** PATCH /api/skills/:name：切换运行时启停（下一轮对话生效），返回服务端确认 */
export function patchSkillEnabled(
  name: string,
  enabled: boolean
): Promise<{ name: string; enabled: boolean } | null> {
  return httpSend<{ name: string; enabled: boolean }>(
    `/api/skills/${encodeURIComponent(name)}`,
    "PATCH",
    { enabled }
  );
}

/* ==========================================================================
   工作区记忆管理面（TASK-180，workspace-memory-design.md §5.4）
   ========================================================================== */

/** 服务端 MemoryItemEntity 的 API 投影（字段与仓储实体同形） */
export interface MemoryItemApi {
  id: string;
  workspaceRoot: string;
  title: string;
  detail?: string;
  category: string;
  status: "active" | "paused" | "archived";
  confidence: number;
  sourceSessionId?: string;
  createdAt: number;
  updatedAt: number;
  lastUsedAt?: number;
  supersededById?: string;
}

/** GET /api/memory?workspaceId：工作区记忆清单（不含 archived；最近使用优先） */
export function listMemories(
  workspaceId: string
): Promise<{ workspaceId: string; memories: MemoryItemApi[] } | null> {
  return httpGet(`/api/memory?workspaceId=${encodeURIComponent(workspaceId)}`);
}

/** PATCH /api/memory/:id：编辑（title/detail/category；查重冲突等服务端错误抛 Error） */
export function editMemory(
  id: string,
  patch: { title?: string; detail?: string; category?: string }
): Promise<{ memory: MemoryItemApi } | null> {
  return httpSend<{ memory: MemoryItemApi }>(
    `/api/memory/${encodeURIComponent(id)}`,
    "PATCH",
    patch
  );
}

/** POST /api/memory/:id/:action：pause / resume / forget / restore（软删恢复） */
export function memoryAction(
  id: string,
  action: "pause" | "resume" | "forget" | "restore"
): Promise<{ memory: MemoryItemApi } | null> {
  return httpSend<{ memory: MemoryItemApi }>(
    `/api/memory/${encodeURIComponent(id)}/${action}`,
    "POST"
  );
}

/* ==========================================================================
   MCP Server 管理（Console MCP 设置页）
   ========================================================================== */

export interface McpServerItem {
  name: string;
  /** 传输类型：stdio（缺省）| http（远程 Streamable HTTP） */
  type?: "stdio" | "http";
  command: string;
  args: string[];
  /** http 专属：远程 server 地址 */
  url?: string;
  /** http 专属：静态鉴权头 */
  headers?: Record<string, string>;
  env: Record<string, string>;
  trust: "confirm" | "trusted";
  timeoutMs?: number;
  enabled: boolean;
  defer: boolean;
  state: "connected" | "error" | "disabled" | "not-started";
  tools: string[];
  error?: string;
}

export interface McpListResponse {
  supported: boolean;
  configPath?: string;
  servers: McpServerItem[];
  error?: string;
}

export interface McpServerPayload {
  name?: string;
  /** 传输类型：stdio（缺省，本地子进程）| http（远程 Streamable HTTP） */
  type?: "stdio" | "http";
  command: string;
  /** http 专属：远程 server 地址 */
  url?: string;
  /** http 专属：静态鉴权头 */
  headers?: Record<string, string>;
  args?: string[];
  env?: Record<string, string>;
  trust?: "confirm" | "trusted";
  timeoutMs?: number | null;
  enabled?: boolean;
  defer?: boolean;
}

export function listMcpServers(): Promise<McpListResponse | null> {
  return httpGet<McpListResponse>("/api/mcp");
}

export function createMcpServer(payload: McpServerPayload & { name: string }): Promise<McpServerItem | null> {
  return httpSend<McpServerItem>("/api/mcp/servers", "POST", payload);
}

export function updateMcpServer(
  name: string,
  patch: Partial<McpServerPayload>
): Promise<McpServerItem | null> {
  return httpSend<McpServerItem>(
    `/api/mcp/servers/${encodeURIComponent(name)}`,
    "PATCH",
    patch
  );
}

export function deleteMcpServer(name: string): Promise<{ success: boolean } | null> {
  return httpSend<{ success: boolean }>(
    `/api/mcp/servers/${encodeURIComponent(name)}`,
    "DELETE"
  );
}

export function reconnectMcpServer(name: string): Promise<McpServerItem | null> {
  return httpSend<McpServerItem>(
    `/api/mcp/servers/${encodeURIComponent(name)}/reconnect`,
    "POST"
  );
}

/* ==========================================================================
   HITL 审批 / 中止
   ========================================================================== */

/** 跨会话待审批列表（审批收件箱数据源） */
export interface SuspendedActionItem {
  actionId: string;
  toolName: string;
  args: Record<string, unknown>;
  sessionId?: string;
  createdAt: number;
  timeoutMs: number;
  expiresAt: number;
}

export async function listSuspendedActions(): Promise<SuspendedActionItem[] | null> {
  return httpGet<SuspendedActionItem[]>("/api/action/suspended");
}

export async function submitAction(
  actionId: string,
  payload: { approved: boolean; note?: string }
): Promise<boolean> {
  const res = await fetch(`/api/action/${actionId}`, {
    method: "POST",
    headers: { ...authHeaders(), ...JSON_HEADERS },
    body: JSON.stringify(payload),
  });
  return res.ok;
}

/**
 * TASK-092（设计文档 §3/§4.2）：通用交互信封提交（L2 表单 submit/cancel）。
 * server 422 + fieldErrors（ENVELOPE_VALUES_INVALID）返回给调用方就地回显——
 * 校验失败不是终态而是重填的新输入，表单卡片保持可编辑。
 */
export async function submitActionEnvelope(
  actionId: string,
  envelope: unknown
): Promise<{ ok: boolean; status: number; fieldErrors?: Record<string, string> | Array<{ path: string; message: string }> }> {
  const res = await fetch(`/api/action/${actionId}`, {
    method: "POST",
    headers: { ...authHeaders(), ...JSON_HEADERS },
    body: JSON.stringify(envelope),
  });
  if (res.status === 422) {
    const body = (await res.json().catch(() => null)) as {
      fieldErrors?: Record<string, string> | Array<{ path: string; message: string }>;
    } | null;
    if (body?.fieldErrors && Object.keys(body.fieldErrors).length > 0) {
      return { ok: false, status: 422, fieldErrors: body.fieldErrors };
    }
  }
  return { ok: res.ok, status: res.status };
}

export async function abortSession(sessionId: string): Promise<void> {
  try {
    await fetch(`/api/sessions/${sessionId}/abort`, {
      method: "POST",
      headers: authHeaders(),
    });
  } catch {
    // 与原实现一致：中止请求失败静默吞掉
  }
}

/* ==========================================================================
   SSE 流（返回原始 Response，由 useChatStream 消费 reader）
   ========================================================================== */

export async function openChatStream(body: ChatRequestBody, t: VaCopyFn = moduleCopy): Promise<Response> {
  const res = await fetch("/api/chat", {
    method: "POST",
    headers: { ...authHeaders(), ...JSON_HEADERS },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    // 优先透出服务端结构化错误（如 IMAGE_INPUT_REJECTED 的指引文案）
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error || t("console.api.serverError", { status: res.status, statusText: res.statusText }));
  }
  return res;
}

export async function openSessionStream(
  sessionId: string,
  t: VaCopyFn = moduleCopy,
  fromSeq?: number
): Promise<Response> {
  const q = typeof fromSeq === "number" && fromSeq >= 0 ? `?fromSeq=${fromSeq}` : "";
  const res = await fetch(`/api/sessions/${sessionId}/stream${q}`, { headers: authHeaders() });
  if (!res.ok) {
    throw new Error(t("console.api.serverError", { status: res.status, statusText: res.statusText }));
  }
  return res;
}

/* ==========================================================================
   成本观测（TASK-075：/api/finops/summary 首次前端消费）
   ========================================================================== */

/** 窗口用量（tokens = prompt + completion；costUsd 计价表命中才记钱） */
export interface FinopsWindowUsage {
  tokens: number;
  costUsd: number;
  recordCount: number;
}

export interface FinopsSummary extends FinopsWindowUsage {
  windowMs: number;
  since?: number;
  until?: number;
  byModel: Record<string, FinopsWindowUsage>;
}

/** GET /api/finops/summary：windowMs 滚动窗口（至此刻、无上界）或 since/until 自定义区间 */
export function fetchFinopsSummary(
  params: { windowMs?: number; since?: number; until?: number } = {}
): Promise<FinopsSummary | null> {
  const qs = new URLSearchParams();
  if (params.since && params.until) {
    qs.set("since", String(params.since));
    qs.set("until", String(params.until));
  } else if (params.windowMs) {
    qs.set("windowMs", String(params.windowMs));
  }
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  return httpGet<FinopsSummary>(`/api/finops/summary${suffix}`);
}

/** finops 配额生效值（UsageMeter 分母；0 = 不限） */
export interface FinopsLimits {
  windowTokenLimit: number;
  windowUsdLimit: number;
  windowMs: number;
}

/** 从配置中心取 finops 配额生效值；结构异常回退 0（不限，配额条隐藏） */
/** 会话级成本聚合（TASK-056；窗口默认 30d 覆盖活跃会话） */
export interface FinopsBySession {
  windowMs: number;
  bySession: Record<string, { tokens: number; costUsd: number; recordCount: number }>;
}

export async function fetchFinopsBySession(windowMs = 30 * 24 * 3_600_000): Promise<FinopsBySession | null> {
  return httpGet<FinopsBySession>(`/api/finops/by-session?windowMs=${windowMs}`);
}

export async function fetchFinopsLimits(): Promise<FinopsLimits> {
  const cfg = await getConfig();
  const ns = cfg?.namespaces.find((n) => n.id === "finops");
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);
  return {
    windowTokenLimit: num(ns?.values.windowTokenLimit),
    windowUsdLimit: num(ns?.values.windowUsdLimit),
    windowMs: num(ns?.values.windowMs) || 86_400_000,
  };
}
