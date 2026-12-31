import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { secureHeaders } from "hono/secure-headers";
import { serveStatic } from "@hono/node-server/serve-static";
import { randomUUID } from "node:crypto";
import { Type } from "@sinclair/typebox";
import fs from "node:fs";
import fsPromises from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { IStorageDriver } from "./storage/drivers/base.driver.js";
import type { RedisLike } from "./storage/drivers/redis.driver.js";
import { TurnLeaseManager } from "./core/turn-lease.js";
import type { LeaseOptions } from "./core/session-execution-hub.js";
import { pickNativeDirectory } from "./core/native-picker.js";
import { applySecurityBaseline, bearerMatches, isProfileSelectionOnly, resolveSecurityConfig, sanitizeForLog, sanitizeModelProfile, sanitizeProvider, secureEqual } from "./security.js";
import type { Context } from "hono";
import { MetricsRegistry, createOpsMetricsSink } from "./core/metrics-registry.js";
import { createRateLimitMiddleware, DEFAULT_RATE_LIMITS } from "./core/rate-limit.js";
import type { RateLimitOptions } from "./core/rate-limit.js";
import { createOtlpSink } from "./core/otlp-sink.js";
import { createOtlpTraceSink } from "./core/otlp-trace-sink.js";
import { createAdmissionPipeline } from "./core/admission.js";
import { buildFileTree, readWorkspaceFile, resolveWorkspaceFileDownload } from "./core/workspace-files.js";
import { readGitLog, readGitStatus, readGitFileDiff } from "./core/git-status.js";
import { TerminalHub, type TerminalHubLike, TerminalLimitError } from "./core/terminal-hub.js";
import {
  MissionSupervisor,
  MissionSupervisorError,
  MISSIONS_COLLECTION,
} from "./core/mission-supervisor.js";
import {
  listEnvoyMissions,
  getEnvoyMissionDetail,
  getEnvoySessionReplay,
} from "./core/envoy-observatory.js";
import type { ModelProfileEntity, SessionEntity } from "./storage/interfaces.js";
import { isProviderKind, toCheckpointMeta } from "./storage/interfaces.js";
import type { ModelCapabilities, ProviderEntity, ProviderKind } from "./storage/interfaces.js";
import { detectModels } from "./core/model-probe.js";
import { defaultBaseUrlFor, isAnthropicNativeEndpoint, protocolFor } from "./core/provider-defaults.js";
import { setCurrentTraceContext } from "./core/trace-context.js";
import { createSSEResponse } from "./core/sse-response.js";
import { createRedisActionPersist, createRedisEventLog } from "./core/redis-externalize.js";
import { createSqliteActionPersist } from "./storage/sqlite-action-persist.js";
import {
  validateCreateWorkspaceBody,
  validateCreateSessionBody,
  validateUpdateSessionBody,
  validateCreateModelProfileBody,
  isHttpUrl,
} from "./core/http-body-guards.js";
import type { TurnImageInput, HarnessTool, HarnessStreamEvent } from "./core/types.js";

/** 整数 env 读取：非法/缺省回落默认值；≤0 合法（=关闭对应作用域） */
function readIntEnv(key: string, fallback: number): number {
  const raw = Number((process.env[key] || "").trim());
  return Number.isFinite(raw) && raw >= 0 && Number.isInteger(raw) ? raw : fallback;
}

/** 当前协议版本（TASK-054 头；TASK-101 协商锚点） */
const PROTOCOL_VERSION = "1";

/**
 * 协议版本协商（TASK-101 + 审查 Optional 修复）：客户端显式携带 x-vuagent-protocol-version
 * 且与**主版本**不兼容 → 426 + Upgrade 头（RFC 9110 §10.12 建议 426 携带 Upgrade）
 * + 支持版本清单；主版本相同（"1.1" vs "1"）视为兼容放行（为协议升版留轨道）；
 * 未携带头 = 旧客户端，放行（兼容）。
 */
function negotiateProtocolOr426(c: { req: { header: (name: string) => string | undefined } }): Response | null {
  const requested = c.req.header("x-vuagent-protocol-version");
  if (!requested) return null;
  const reqMajor = requested.trim().split(".")[0] ?? "";
  if (reqMajor === PROTOCOL_VERSION.split(".")[0]) return null;
  const t = resolveServerCopy(c.req.header("accept-language"));
  return new Response(
    JSON.stringify({
      error: t("s.server.protocolVersionMismatch", {
        requested: requested.trim(),
        supported: PROTOCOL_VERSION,
      }),
      code: "PROTOCOL_VERSION_MISMATCH",
      supported: [PROTOCOL_VERSION],
    }),
    {
      status: 426,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "x-vuagent-protocol-version": PROTOCOL_VERSION,
        Upgrade: `vuagent-protocol/${PROTOCOL_VERSION}`,
      },
    }
  );
}

/** SSE 心跳间隔（TASK-090）：注释帧保活防反代空闲超时掐流；0=关闭 */
const SSE_HEARTBEAT_MS = readIntEnv("VUAGENT_SSE_HEARTBEAT_MS", 15_000);

/** SSE 指标回调装配（TASK-097）：连接开/关 + 事件类型计数（闭包持有 registry） */
function sseMetricsOf(registry: MetricsRegistry) {
  return {
    onOpen: () => registry.incCounter("vuagent_sse_active_connections"),
    onClose: () => registry.decGauge("vuagent_sse_active_connections"),
    onEvent: (type: string) => registry.incCounter("vuagent_sse_events_total", { type }),
  };
}

/**
 * HTTP 指标的路由模板归一（TASK-097）：参数化段的实际 id 归一为 ":id"，
 * 防标签基数爆炸（每个会话/工作区 id 一个样本行会撑爆 Prometheus）。
 * 兜底一律归一为常量 "unmatched"（审查 Required 修复：原「未知路由原样返回」
 * 会让扫描器的每个随机 404 路径成为常驻样本——路径稳定 ≠ 基数有界）。
 */
function httpRouteTemplate(c: { req: { path: string; routePath?: unknown } }): string {
  try {
    // hono 4.7：routePath 为 getter 属性（路由模板字符串）
    const rp: unknown = c.req.routePath;
    const routePath = typeof rp === "function" ? (rp as () => string)() : typeof rp === "string" ? rp : undefined;
    if (typeof routePath === "string" && routePath) return routePath;
  } catch {
    // routePath 不可用（极早中间件等）回落静态归一
  }
  const p = c.req.path;
  const dynamicRoots = ["sessions", "workspaces", "action", "actions", "providers", "models", "tools", "config"];
  const segments = p.split("/").filter(Boolean);
  // /api/<root>/<id>[...] → /api/<root>/:id[...]
  if (segments.length >= 3 && segments[0] === "api" && dynamicRoots.includes(segments[1])) {
    return `/api/${segments[1]}/:id${segments.length > 3 ? `/${segments.slice(3).join("/")}` : ""}`;
  }
  // /api/settings/providers/<id>[...] 与 /api/settings/models/<id>[...]
  if (segments.length >= 4 && segments[0] === "api" && segments[1] === "settings") {
    const third = segments[2];
    if (third === "providers" || third === "models") {
      return `/api/settings/${third}/:id${segments.length > 4 ? `/${segments.slice(4).join("/")}` : ""}`;
    }
  }
  // /metrics 与其余未匹配 404 路径：无既有模板可归一 → 常量标签（基数有界）
  return "unmatched";
}

/**
 * 外呼探测错误回显截断：provider 报错语义是能力判定特征（TASK-080 依赖原文
 * 指向被测参数），故保留原文口径不收口——仅封顶长度，防极端响应体撑爆
 * 响应与 NDJSON 日志。与全局 onError 的「内部异常不外泄」口径互补：
 * 这里回显的是**外呼目标**（用户自配 baseUrl）返回的错误，非内部基础设施信息。
 */
function clipExternalError(msg: string, max: number = 500): string {
  return msg.length > max ? `${msg.slice(0, max)}…[+${msg.length - max} 字符]` : msg;
}
import { SQLiteStorageDriver } from "./storage/drivers/sqlite.driver.js";
import { MemoryStorageDriver } from "./storage/drivers/memory.driver.js";
import { WorkspaceRepository } from "./storage/repositories/workspace.repository.js";
import { SessionRepository } from "./storage/repositories/session.repository.js";
import { CheckpointRepository } from "./storage/repositories/checkpoint.repository.js";
import { SettingsRepository } from "./storage/repositories/settings.repository.js";
import { ToolConfigRepository } from "./storage/repositories/tool-config.repository.js";
import { ModeRepository, ModeValidationError } from "./storage/repositories/mode.repository.js";
import { STEWARD_TOOLSET, isMcpToolName, isNameAllowedByRef, mcpServerOfTool, resolveModeOverlay, resolveModeRefs } from "./core/mode-resolver.js";
import type { ModeEntity } from "./storage/interfaces.js";
import { SkillConfigRepository } from "./storage/repositories/skill-config.repository.js";
import { MemoryRepository } from "./storage/repositories/memory.repository.js";
import { MemoryRepoError } from "./storage/repositories/memory.repository.js";
import { scanSecretHit, redactSecrets } from "./core/memory-secret-scan.js";
import { SessionMemoryDigestStore } from "./core/memory-digest.js";
import { createMemoryTools } from "./tools/system/memory-tools.js";
import { HarnessConfigRepository } from "./storage/repositories/harness-config.repository.js";
import { CONFIG_SCHEMA, envPolicyWithSandbox, getNamespaceSchema, localizeConfigSchema } from "./core/config-schema.js";
import { ConfigResolver, isEnvLocked, resolveNamespaceValues, validateNamespacePatch } from "./core/config-resolver.js";
import { ToolRegistry } from "./core/tool-registry.js";
import { createContextMaterialBuilder } from "./core/context-material.js";
import { resolveLatestSnapshot } from "./core/context-snapshot.js";
import { ActionHub } from "./core/action-hub.js";
import { AgentLoop } from "./core/agent-loop.js";
// M5 自主权阶梯：审批路由写会话白名单前复判硬底线（服务端纵深防御）
import { evaluateHardFloor } from "./core/tool-guards.js";
import {
  ContextCompactor,
  sanitizeMessagesForCheckpoint,
  type ChatMessage,
} from "./core/context-compactor.js";
// TASK-090：SSE 序列化收口至 core/sse-response.ts（server.ts 不再直接消费 StreamOrchestrator）
import { SessionExecutionHub } from "./core/session-execution-hub.js";
import type { CheckpointEntity, TurnEntity } from "./storage/interfaces.js";
import type { IModelDriver } from "./adapters/model-driver.js";
import { OpenAICompatibleDriver } from "./adapters/openai-driver.js";
import { FsEditTool, FsReadTool, FsWriteTool } from "./tools/system/fs-tools.js";
import { BashRunTool, createBashRunTool } from "./tools/system/bash-tool.js";
import { createStewardTools, makeStewardDefaultPermission } from "./tools/steward/index.js";
import { SeatbeltSandboxProvider } from "./core/sandbox/seatbelt-provider.js";
import { WindowsAccountSandboxProvider } from "./core/sandbox/windows-account.js";
import { resolveDataPaths } from "./storage/paths.js";
import { EgressProxy } from "./core/sandbox/egress-proxy.js";
import { GlobTool, GrepTool } from "./tools/system/search-tools.js";
import { FinishTaskTool } from "./tools/system/finish-task-tool.js";
import { createMissionOrchestrationTools } from "./tools/system/mission-tools.js";
import {
  createContextArchiveTool,
  createContextRecallTool,
  createContextStatusTool,
} from "./tools/system/context-tools.js";
import { createToolSearchTool } from "./tools/system/tool-search-tool.js";
import { createWebFetchTool } from "./tools/web/web-tools.js";
import { createWebSearchTool, resolveSearchConfig } from "./tools/web/search-tools.js";
import { SkillRegistry } from "./core/skill-registry.js";
import { createSkillTool } from "./tools/system/skill-tool.js";
import {
  McpConfigError,
  McpHostService,
  type McpServerInput,
  type McpServerPatch,
} from "./core/mcp-host.js";
import { AllBuiltinTools } from "./tools/ui/protocol-tools.js";
import { recoverInterruptedTurns } from "./core/recovery.js";
import {
  createConsoleNdjsonSink,
  compositeSink,
  shouldLog,
  type HarnessEventSink,
  type HarnessOpsCode,
} from "./core/event-sink.js";
import { ModelPricingTable, computeCostUsd, type ModelPricing } from "./core/pricing-table.js";
import { CostRecordRepository } from "./storage/repositories/cost-record.repository.js";
import type { UIComponentDefinition } from "@vuagent/protocol";
import { formatMissionEventLines, missionNotificationPrompt } from "./core/mission-notify.js";
import type { UIActionEnvelope } from "@vuagent/protocol";
import { UIComponentRegistry } from "./core/ui-registry.js";
import {
  parseActionEnvelope,
  UIActionParseError,
  validateEnvelopeValues,
  hashEnvelope,
  decisionPayloadHash,
  resolveInteractionResultSchema,
} from "./core/action-envelope.js";
import {
  InMemorySecretStore,
  stripSecretFieldValues,
  type SecretStore,
} from "./core/secret-store.js";
import { PatchStash } from "./core/patch-stash.js";
import { pickServerLocale, resolveServerCopy, toolDescriptionEn } from "./locale/index.js";

/**
 * 4 把核心原子系统工具（对齐 Pi coding agent 极简内核）
 */
export const CoreSystemTools = [
  FsReadTool,
  FsWriteTool,
  FsEditTool,
  BashRunTool,
] as const;

export interface ServerOptions {
  storageDriver?: IStorageDriver;
  /**
   * 原生文件夹选择器的实现覆盖（测试注入用）。
   * 默认 `pickNativeDirectory()`：按平台调 osascript / PowerShell / zenity。
   */
  pickDirectory?: () => Promise<import("./core/native-picker.js").PickerOutcome>;
  modelDriver?: IModelDriver;
  dbPath?: string;
  /** 本副本实例标识（Redis 租约形态的归属与清扫目标）；缺省 VUAGENT_INSTANCE_ID > os.hostname() */
  instanceId?: string;
  /** 跨副本轮次租约客户端（Redis 形态）；提供后同会话全集群互斥 + 心跳保活 + 启动清扫 */
  redisClient?: RedisLike;
  /** 安全基线覆盖项（测试注入用）；缺省走 VUAGENT_* 环境变量 */
  security?: { authToken?: string; allowByoProvider?: boolean; extraOrigins?: string[] };
  /** 限流规则覆盖（TASK-088，编程注入优先于 env）；缺省 env > 默认 240/12 每分钟，limit=0 关闭 */
  rateLimit?: RateLimitOptions;
  /** 运维事件出口（TASK-051）：缺省 console NDJSON；测试注入内存 sink 断言事件流 */
  eventSink?: HarnessEventSink;
  /** 计价表来源（TASK-052）：JSON 文件路径或内存表；缺省 `${cwd}/config/model-pricing.json`（缺失=只记量不记钱） */
  pricingPath?: string;
  pricingTable?: Record<string, ModelPricing>;
  /**
   * MCP server 连接配置（0.9.0 W1）：mcp.json 路径（CLI 传 dataDir/config/mcp.json）。
   * 缺省不传 = 不启用 MCP（库形态诚实行为）；文件存在但无 mcpServers = 空配置（懒启动零开销）。
   */
  mcpConfigPath?: string;
  /** 开放场景 UI 组件定义（由 UIComponentRegistry 管理并注册为模型工具与前端卡片契约） */
  customUIComponents?: UIComponentDefinition[];
  /** 终端池实现覆盖（测试注入内存假实现，无需真实 pty；缺省 new TerminalHub()） */
  terminalHub?: TerminalHubLike;
  /** 自定义 UI 注册中心（可选显式注入） */
  uiRegistry?: UIComponentRegistry;
  /**
   * 技能注册中心（TASK-095 / 评审 C1）：缺省自建（分层发现 project `.vuagent/skills`
   * > user `VUAGENT_USER_SKILLS_DIR`|`~/.vuagent/skills`）；宿主可注入自定义实现
   * （自定义根目录 / 内置技能 bundled 目录 / 测试隔离）。
   */
  skillRegistry?: SkillRegistry;
  /**
   * 运行角色（TASK-165，断裂2）：parent（缺省）= console 主 agent harness；envoy = 特使子进程 harness。
   * envoy 角色工具面「白名单起步」——不注册编排工具（派发/统筹是父会话职责），
   * 技能/MCP 默认关闭（由 options.skills / mcpConfigPath 显式 opt-in，正向不注册而非注册后删）。
   */
  role?: "parent" | "envoy";
  /**
   * 技能工具面开关（TASK-165）：envoy 角色缺省 false（envelope.tools.skills 白名单显式
   * 允许时由执行器传 true）；parent 角色缺省 true（保持既有全量技能）。
   */
  skills?: boolean;
  /**
   * ActionHub 注入位（TASK-101 评测自动批准 / 宿主自定义）：缺省自建（含挂起
   * 持久化装配）。评测 runner 注入自动批准实现（挂起即批准、note 留痕）——
   * 不经配置覆盖侵蚀 deny-wins 权限语义，只在显式注入该实现的进程内生效。
   */
  actionHub?: ActionHub;
  /**
   * MissionSupervisor 注入位（envoy-orchestration-p1-design.md，测试/宿主自定义）：
   * 缺省自建——dataDir 取 dbPath 同级目录（与 sandboxDataDir 同口径）。
   */
  missionSupervisor?: MissionSupervisor;
  /**
   * console 静态托管（0.7.0 CLI 形态）：传入即挂载「/assets/* 长缓存静态 +
   * SPA fallback 回 index.html」；缺省不托管（仅 /api/*，库形态行为不变）。
   * 安全边界：外层绑定闸门（resolveBindPlan）已保证对外绑定必须配 VUAGENT_TOKEN，
   * 本选项不做二次校验——CLI 在 unsafeExempted 时会显著提示 console 已对内网开放。
   */
  console?: {
    /** console 静态资源目录（vite build 产物，须含 index.html） */
    dir: string;
    /** SPA 入口文件，默认 index.html */
    entry?: string;
    /** /assets/* 是否加 immutable 长缓存（vite 产物带内容哈希；默认 true） */
    immutableAssets?: boolean;
  };
  /** 自定义业务动作工具（非 UI 契约的函数/动作工具） */
  customTools?: HarnessTool[];
  /**
   * 内置工具注册裁剪（v0.14 注册即渲染，部署形态决定工具面）：
   * - include 缺省 = 全部内置（不传零差异）；include/exclude 互斥，同给启动报错；
   * - 未知名 fail-fast（报错附可裁名清单）；裁掉的内置工具不进 registry /
   *   系统提示词工具目录 / /api/tools，运行期 PATCH 对其 404；
   * - 作用域 = 内置系统工具 + 内置 ui_* 契约工具（AllBuiltinTools + 默认场景组件派生）；
   *   customTools / customUIComponents / MCP 为宿主自有面，不受此选项影响。
   * 运行期启停（toolConfigRepo / PATCH）与其正交：那层管「注册但禁用」，本层管「存在」。
   */
  builtInTools?: { include?: string[]; exclude?: string[] };
  /**
   * 敏感值存储（TASK-092，设计文档 §5 宿主注入点）：表单 secret 字段的真实值归属。
   * 缺省进程内存形态（与 ActionHub 内存挂起的单机语义对齐，重启即失效）；
   * Redis 形态（多副本共享/重启可还原）留作后续任务尾巴——实现同一契约即可替换。
   */
  secretStore?: SecretStore;
  /**
   * 沙箱 provider 注入（M2 / sandbox-hardfloor-plan §2，对齐 SecretStore 先例）：
   * 宿主显式注入时优先于配置中心 security.sandboxProvider（服务器级配置，
   * 工作区/会话不可覆盖——防被 clone 的仓库自降围栏）。缺省按配置中心解析：
   * seatbelt（仅 darwin）→ SeatbeltSandboxProvider，direct → 不包装（零回归）。
   * 墙立不起来 = 沙箱拒绝该次调用（多行诊断），绝不降级 direct 直跑。
   */
  sandboxProvider?: import("./core/sandbox/types.js").SandboxProvider;
}

export const defaultSceneComponents: UIComponentDefinition[] = [
  {
    name: "ui_deploy_status",
    title: "微服务部署与巡检卡片",
    description: "渲染微服务部署进展与健康巡检的专用可视化卡片",
    catalogSummary: "用于展示微服务部署状态、健康指标与端点列表",
    schema: Type.Object({
      serviceName: Type.String({ description: "服务名称，例如 auth-service" }),
      environment: Type.Union([
        Type.Literal("staging"),
        Type.Literal("production"),
        Type.Literal("preview"),
      ], { description: "部署环境" }),
      version: Type.String({ description: "版本号，例如 v2.4.1" }),
      status: Type.Union([
        Type.Literal("deploying"),
        Type.Literal("healthy"),
        Type.Literal("degraded"),
        Type.Literal("failed"),
      ], { description: "服务健康状态" }),
      endpoints: Type.Optional(Type.Array(Type.String(), { description: "服务访问端点列表" })),
      metrics: Type.Optional(
        Type.Object({
          cpu: Type.Optional(Type.String({ description: "CPU 负载" })),
          memory: Type.Optional(Type.String({ description: "内存使用" })),
          replicas: Type.Optional(Type.String({ description: "副本状态，例如 4/4 Ready" })),
        })
      ),
      commit: Type.Optional(
        Type.Object({
          hash: Type.Optional(Type.String({ description: "提交哈希" })),
          message: Type.Optional(Type.String({ description: "提交说明" })),
          author: Type.Optional(Type.String({ description: "提交作者" })),
        })
      ),
    }),
  },
  // ==========================================
  // view-only 探针家族（本地优先交互样板，docs/design/local-first-interactions.md §6）：
  // 验证纯展示组件的注册使用——四种交互类型的 L0 + local:"view-only" 场景卡。
  // 视觉组件由宿主经 card registry 注册（workbench-ui PreviewProbes / playground
  // 演示页）；未注册宿主走 fallback。交互只在客户端本地裁决，零回传。
  // ==========================================
  {
    name: "ui_preview_slider",
    title: "容量费用预估滑块",
    description: "渲染可拖动的副本数滑块并本地即时估算月度费用（纯展示，交互不出客户端）",
    catalogSummary: "滑块调参本地即时预览费用（纯展示交互样板）",
    schema: Type.Object({
      title: Type.Optional(Type.String({ description: "卡片标题" })),
      unitPrice: Type.Number({ description: "单副本月度单价" }),
      currency: Type.Optional(Type.String({ description: "货币符号，缺省 ¥" })),
      maxReplicas: Type.Optional(Type.Number({ description: "滑块上限副本数，缺省 12" })),
      defaultReplicas: Type.Optional(Type.Number({ description: "初始副本数，缺省 2" })),
    }),
    interaction: { level: "L0", local: "view-only" },
  },
  {
    name: "ui_preview_segment",
    title: "指标视图切换",
    description: "渲染分段单选控件并本地切换数据视图（纯展示，交互不出客户端）",
    catalogSummary: "分段切换本地预览不同指标视图（纯展示交互样板）",
    schema: Type.Object({
      title: Type.Optional(Type.String({ description: "卡片标题" })),
      variants: Type.Array(
        Type.Object({
          label: Type.String({ description: "视图名（分段按钮文案）" }),
          detail: Type.String({ description: "该视图的预览说明" }),
        }),
        { description: "可选视图列表（2-4 个）", minItems: 1 }
      ),
    }),
    interaction: { level: "L0", local: "view-only" },
  },
  {
    name: "ui_preview_toggle",
    title: "效果预览开关",
    description: "渲染开关控件并本地预览启用/关闭的效果说明（纯展示，交互不出客户端）",
    catalogSummary: "开关本地预览启用效果（纯展示交互样板）",
    schema: Type.Object({
      title: Type.Optional(Type.String({ description: "卡片标题" })),
      feature: Type.Optional(Type.String({ description: "特性名称，例如 紧凑模式" })),
      defaultOn: Type.Optional(Type.Boolean({ description: "初始是否开启，缺省 true" })),
    }),
    interaction: { level: "L0", local: "view-only" },
  },
  {
    name: "ui_preview_sort",
    title: "本地排序预览",
    description: "渲染可上下移动的列表并本地重排（纯展示，重排不出客户端）",
    catalogSummary: "列表本地重排预览（纯展示交互样板）",
    schema: Type.Object({
      title: Type.Optional(Type.String({ description: "卡片标题" })),
      items: Type.Array(
        Type.Object({
          id: Type.String({ description: "条目唯一标识" }),
          label: Type.String({ description: "条目显示文案" }),
        }),
        { description: "可重排条目列表" }
      ),
    }),
    interaction: { level: "L0", local: "view-only" },
  },
];

export function createHarnessServer(options: ServerOptions = {}) {
  // TASK-165：角色声明决定默认工具面（白名单起步）——envoy 不注册编排工具/技能/MCP
  const isEnvoyRole = options.role === "envoy";
  const skillsEnabled = options.skills ?? !isEnvoyRole;
  const app = new Hono<{ Variables: { requestId: string } }>();

  // TASK-089：安全响应头（Hono 内建 nosniff / frame 防嵌套等，零配置默认档）
  app.use("*", secureHeaders());

  // TASK-089：请求 ID 生成/透传——贯穿错误信封与服务端日志，客户端报障可对账。
  // 客户端提供的 ID 须过白名单（长度 ≤64、字符集受限）——原样采信可注入任意长
  // 日志噪声与伪造对账 id（审查 Optional 修复）。
  const CLIENT_REQUEST_ID_RE = /^[A-Za-z0-9._-]{1,64}$/;
  app.use("/api/*", async (c, next) => {
    const provided = c.req.header("x-request-id") || "";
    const requestId = CLIENT_REQUEST_ID_RE.test(provided) ? provided : `req-${randomUUID().slice(0, 8)}`;
    c.set("requestId", requestId);
    c.header("x-request-id", requestId);
    await next();
  });

  // TASK-089：全局错误收口——handler 抛错统一 500 信封，err.message 不外泄
  // （原样回传可能携带内部路径/密钥样字符串）；详情进 NDJSON 带 requestId 供排查。
  app.onError((err, c) => {
    const requestId = c.get("requestId") ?? "req-unknown";
    console.error(
      JSON.stringify({
        level: "error",
        code: "UNHANDLED_ERROR",
        requestId,
        method: c.req.method,
        path: c.req.path,
        message: err instanceof Error ? err.message : String(err),
        stack: err instanceof Error ? err.stack : undefined,
      })
    );
    return c.json(
      { error: resolveServerCopy(c.req.header("accept-language"))("s.server.internalError"), code: "INTERNAL_ERROR", requestId },
      500
    );
  });

  // TASK-089：404 统一信封（此前落 Hono 默认 404 text，响应格式不一致）
  app.notFound((c) => c.json({ error: `Not Found: ${c.req.method} ${c.req.path}`, code: "NOT_FOUND" }, 404));
  // TASK-051 运维事件出口：缺省 console NDJSON（error 级走 stderr）
  // 可观测出口（三轨 composite，注入 sink 的宿主/测试仍整链接管）：
  // ① console NDJSON（运维日志）；② Prometheus 指标注册表（GET /metrics 拉取）；
  // ③ 可选 OTLP HTTP JSON 推送（OTEL_EXPORTER_OTLP_ENDPOINT 配置启用）
  const metricsRegistry = new MetricsRegistry();

  // TASK-097：进程级指标——eventloop 延迟周期采样（1s，unref 不阻退出），
  // 内存快照走抓取时采集器（无定时器常驻）
  {
    const eventloopTimer = setInterval(() => {
      const start = process.hrtime.bigint();
      setImmediate(() => {
        const lagMs = Number(process.hrtime.bigint() - start) / 1e6;
        metricsRegistry.setGauge("vuagent_eventloop_lag_ms", Math.round(lagMs * 100) / 100);
      });
    }, 1_000);
    eventloopTimer.unref?.();

    metricsRegistry.setGaugeCollector("vuagent_process_heap_bytes", () => [
      { value: process.memoryUsage().heapUsed },
    ]);
    metricsRegistry.setGaugeCollector("vuagent_process_rss_bytes", () => [
      { value: process.memoryUsage().rss },
    ]);
  }

  const otlpEndpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
  // TASK-098：可选 OTLP traces 推送（独立端点变量；未配置零开销——不创建 sink）
  const otlpTracesEndpoint = process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT;
  const eventSink: HarnessEventSink = options.eventSink ?? compositeSink(
    createConsoleNdjsonSink(),
    createOpsMetricsSink(metricsRegistry),
    ...(otlpEndpoint
      ? [createOtlpSink({ endpoint: otlpEndpoint, serviceName: "vuagent-server" })]
      : []),
    ...(otlpTracesEndpoint
      ? [createOtlpTraceSink({ endpoint: otlpTracesEndpoint, serviceName: "vuagent-server" })]
      : [])
  );
  // 安全基线（TASK-011）：CORS/Origin 白名单 + 可选 Bearer 鉴权，替代原先 cors() 全开。
  // 注意装配顺序：限流与 bodyLimit 先于本函数注册（见下），鉴权失败/超限请求
  // 都必须在中间件层可见。
  const security = resolveSecurityConfig(options.security);

  // 限流（TASK-088 + 审查 Critical 修复）：**必须注册在鉴权之前**——原「鉴权之后
  // 计数」口径下，错令牌被鉴权中间件 401 短路，限流器永远看不到爆破流量；
  // 且旧 key 含请求方令牌指纹，每次错误猜测都是新桶（计数归 1）。现口径：
  // 无效/缺失令牌共享 IP 桶，仅有效令牌进指纹分桶；X-Forwarded-For 默认不采信
  // （直连可伪造），显式 VUAGENT_TRUST_PROXY=1（反代形态）才取 XFF 末段。
  const rateLimits = options.rateLimit ?? {
    global: {
      windowMs: DEFAULT_RATE_LIMITS.global.windowMs,
      limit: readIntEnv("VUAGENT_RATE_LIMIT_GLOBAL", DEFAULT_RATE_LIMITS.global.limit),
    },
    probe: {
      windowMs: DEFAULT_RATE_LIMITS.probe.windowMs,
      limit: readIntEnv("VUAGENT_RATE_LIMIT_PROBE", DEFAULT_RATE_LIMITS.probe.limit),
    },
  };
  app.use(
    "/api/*",
    createRateLimitMiddleware({
      ...rateLimits,
      trustProxy: ["1", "true"].includes((process.env.VUAGENT_TRUST_PROXY || "").trim().toLowerCase()),
      isValidToken: security.authToken
        ? (token) => secureEqual(token, security.authToken)
        : undefined,
    })
  );

  // TASK-087/084：请求体上限（审查 Required 修复：**必须注册在所有路由之前**——
  // Hono 后注册的中间件不包裹先注册的终态 handler，原注册点在 PATCH /api/tools/:name
  // 与 PATCH /api/config/:namespace 之后，两条路由静默绕过 1MB 上限，无界请求体
  // 全量进内存恰是本闸门要堵的 DoS 面）。实例提升为常量（原闭包每请求重建）。
  const globalApiBodyLimit = bodyLimit({
    maxSize: 1024 * 1024,
    onError: (c) =>
      c.json(
        { error: resolveServerCopy(c.req.header("accept-language"))("s.server.payloadTooLarge1MB"), code: "PAYLOAD_TOO_LARGE" },
        413
      ),
  });
  const chatBodyLimit = bodyLimit({
    maxSize: 32 * 1024 * 1024,
    onError: (c) =>
      c.json(
        {
          error: resolveServerCopy(c.req.header("accept-language"))("s.server.payloadTooLarge32MB"),
          code: "PAYLOAD_TOO_LARGE",
        },
        413
      ),
  });
  // 其余 /api/* 全局 1MB（解析前拦截）。workspaces/sessions/providers/models/config
  // 等实体路由 payload 均为小 JSON，1MB 已富余；/api/chat* 跳过（下方 32MB 专属
  // 上限接管），避免链式叠加后 1MB 误杀图片大载荷。
  app.use("/api/*", (c, next) => {
    if (c.req.path === "/api/chat" || c.req.path.startsWith("/api/chat/")) return next();
    return globalApiBodyLimit(c, next);
  });
  // /api/chat 请求体硬上限：视觉通道让多 MB base64 载荷常态化（4 张 ×5MB 解码
  // ≈ base64 26.7MB + prompt/JSON 开销），32MB 兼容满载图片请求。
  app.use("/api/chat", chatBodyLimit);

  // 入站 traceparent 解析（TASK-098 基建接线）：写入 AsyncLocalStorage 供出站
  // LLM 请求注入 traceparent 与 otlp-trace-sink 根 span 关联；非法/缺失静默跳过
  app.use("/api/*", (c, next) => {
    setCurrentTraceContext(c.req.header("traceparent"));
    return next();
  });

  applySecurityBaseline(app, security);

  // 统一请求日志中间件 (TASK: 服务端日志增强)
  app.use("/api/*", async (c, next) => {
    const start = Date.now();
    const method = c.req.method;
    const path = c.req.path;
    await next();
    const duration = Date.now() - start;
    const status = c.res.status;
    // TASK-097：HTTP 指标（route 用路由模板防标签基数爆炸）
    const route = httpRouteTemplate(c);
    metricsRegistry.incCounter("vuagent_http_requests_total", {
      method,
      route,
      status: String(status),
    });
    metricsRegistry.observeHistogram("vuagent_http_request_duration_ms", duration, { route });
    // TASK-089/096：日志行携带 requestId，与 x-request-id 响应头对账；LOG_LEVEL 门控
    if (shouldLog("info")) {
      console.log(
        `[Vuagent Server] ${method} ${path} -> ${status} (${duration}ms) req=${c.get("requestId")}`
      );
    }
  });

  // 1. 初始化存储层
  const driver: IStorageDriver =
    options.storageDriver ||
    (options.dbPath === ":memory:"
      ? new MemoryStorageDriver()
      : new SQLiteStorageDriver(options.dbPath || ":memory:"));

  /** 原生选择框单飞标志：两个浏览器标签同时点「新建工作区」不应叠两个系统对话框 */
  let pickerInFlight = false;

  const workspaceRepo = new WorkspaceRepository(driver);
  // 控制台右栏「终端」tab 的 PTY 会话池（宿主 close() 时统一回收子进程）
  const terminalHub = options.terminalHub ?? new TerminalHub();
  const sessionRepo = new SessionRepository(driver);
  // W2 拆行存储：checkpoint 独立集合（append-only 快照），读路径无论写模式都可用
  const checkpointsRepo = new CheckpointRepository(driver);
  const settingsRepo = new SettingsRepository(driver);
  const toolConfigRepo = new ToolConfigRepository(driver);
  // 模式（mode-profile-design.md §3）：场景预设包仓储；启动懒播种 global/steward
  const modeRepo = new ModeRepository(driver);
  // TASK-097：技能启停持久化仓储（boot 禁用名单在 skillRegistry 构造后加载，见下）
  // 配置中心（TASK-024）：分层配置的存储与解析门面（无缓存，PATCH 即生效）
  const harnessConfigRepo = new HarnessConfigRepository(driver);
  const configResolver = new ConfigResolver(harnessConfigRepo);

  // TASK-052 成本台账：计价表（缺省 config/model-pricing.json，缺失=只记量不记钱）+ 台账仓储
  const costRepo = new CostRecordRepository(driver);
  const pricingTable = new ModelPricingTable(options.pricingTable ?? options.pricingPath);

  // TASK-093：台账保留策略——启动时修剪过期记录（缺省 30 天，0=不清理；fire-and-forget）
  const costRetentionDays = readIntEnv("VUAGENT_COST_RETENTION_DAYS", 30);
  if (costRetentionDays > 0) {
    void costRepo
      .pruneBefore(Date.now() - costRetentionDays * 24 * 60 * 60 * 1000)
      .catch(() => {
        // fail-open：修剪失败不影响启动
      });
  }

  // 2. 初始化核心组件与工具注册中心
  const toolRegistry = new ToolRegistry();

  // 会话 → 绑定模式（global/未绑/已删 → null）：模式解析的统一入口（chat 路由 /
  // agent-loop / 审视面 / skill 门控四处共用，避免语义判定各写一遍漂移）
  const modeOfSession = async (session: SessionEntity): Promise<ModeEntity | null> => {
    if (!session.modeId || session.modeId === "global") return null;
    return modeRepo.get(session.modeId).catch(() => null);
  };
  const modeOverlayOfSession = async (session: SessionEntity) =>
    resolveModeOverlay(
      await modeOfSession(session),
      new Set(toolRegistry.list().map((t) => t.name))
    );
  const modeRefsOfSession = async (session: SessionEntity) =>
    resolveModeRefs(await modeOfSession(session));

  // 内置工具注册裁剪闸（v0.14 注册即渲染）：include/exclude 互斥 + 未知名 fail-fast。
  // 合法名清单在注册过程中收集（CoreSystemTools + bash_run + Glob/Grep + web_fetch/search
  // + skill + finish_task + context.*/tool_search + AllBuiltinTools(ui_* 契约) + 默认场景组件），
  // 收集完成后的未知名校验在最后一个内置注册点（uiRegistry.toHarnessTools 之后）执行。
  const trimCfg = options.builtInTools;
  if (trimCfg?.include?.length && trimCfg.exclude?.length) {
    throw new Error(
      "[Vuagent Server] builtInTools.include 与 exclude 互斥（部署形态是显式决定，拒绝歧义配置），请二选一"
    );
  }
  if (trimCfg && trimCfg.include && trimCfg.include.length === 0) {
    throw new Error(
      "[Vuagent Server] builtInTools.include 为空数组（歧义配置：显式传入却被当作缺省全量）。" +
        "部署形态是显式决定——全量请不传 include，裁剪请用 exclude 或非空 include"
    );
  }
  const legalBuiltInNames = new Set<string>();
  const trimmedBuiltInNames = new Set<string>();
  const registerBuiltIn = (tool: HarnessTool) => {
    legalBuiltInNames.add(tool.name);
    const { include, exclude } = trimCfg ?? {};
    const blocked = include?.length
      ? !include.includes(tool.name)
      : exclude?.length
        ? exclude.includes(tool.name)
        : false;
    if (blocked) {
      trimmedBuiltInNames.add(tool.name); // 诊断面：启动日志输出裁剪清单（不进 API 面——裁剪语义 = 「不存在」）
      return;
    }
    toolRegistry.register(tool);
  };

  for (const t of CoreSystemTools) {
    // TASK-088：bash_run 以下方配置中心驱动的工厂注册（环境策略运行中生效），跳过静态注册
    if (t === BashRunTool) {
      legalBuiltInNames.add(t.name); // bash_run 是合法可裁名（工厂注册点受闸）
      continue;
    }
    registerBuiltIn(t);
  }
  // M2 沙箱（sandbox-hardfloor-plan §2/§5.4）：resolveSandbox 闭包按配置中心逐次解析
  // provider 与策略（workspace 根 + 额外只读路径 + 网络档位），运行中改档即次生效；
  // 联动校验（§9 不变式 4）：sandboxProvider ≠ direct 时 bashEnvPolicy=inherit 强制降
  // safe——否则密钥被显式传进墙内，与沙箱语义矛盾。
  const seatbeltProvider = new SeatbeltSandboxProvider();
  // M4-W2 Windows 账户沙箱（sandbox-hardfloor-plan §7）：凭据 blob 与 provisioning
  // 脚本落「库文件同级的 sandbox/ 目录」（--db 覆盖时随库走，与 CLI sandbox status 同口径）
  const sandboxDataDir =
    options.dbPath && options.dbPath !== ":memory:"
      ? path.dirname(options.dbPath)
      : resolveDataPaths().dataDir.path;
  const windowsAccountProvider = new WindowsAccountSandboxProvider({ dataDir: sandboxDataDir });
  // Envoy 编排（envoy-orchestration-p1-design.md §2）：特使进程池——数据目录与
  // sandbox 同口径（dbPath 同级；:memory: 库形态回落默认数据目录）
  const missionSupervisor =
    options.missionSupervisor ??
    new MissionSupervisor({
      dataDir:
        options.dbPath && options.dbPath !== ":memory:"
          ? path.dirname(options.dbPath)
          : resolveDataPaths().dataDir.path,
      // 事件驱动 auto-turn（envoy-event-queue-design.md）：特使事件到达 →
      // session 空闲且队列非空 → 自动启动后续轮次让 agent 处理事件
      onEvent: (sessionId) => {
        void maybeAutoTurn(sessionId);
      },
    });
  // 设置中心接线（TASK-160）：envoy 命名空间存储覆盖 → supervisor 上限
  // （boot 异步应用一次；此后 PATCH /api/config/envoy 即时生效）
  void configResolver
    .resolve("envoy")
    .then((ns) => {
      const n = Number(ns?.maxConcurrentMissions);
      if (Number.isFinite(n) && n >= 0) missionSupervisor.setMaxConcurrent(n);
    })
    .catch(() => {});
  // 孤儿回收（TASK-161 缺陷修复）：server 重启后，无主且 pid 已死的 running/paused
  // mission 标 failed（process_restart）；外部 CLI 特使（pid 存活）保留不动
  void missionSupervisor.recoverStaleRows().catch(() => {});

  /**
   * 空闲 auto-turn（envoy-event-queue-design.md）：session 空闲且事件队列非空时
   * 自动启动后续轮次，让 agent 处理特使事件（answer/收报告）。
   * 防循环：连续 auto-turn ≤ 3 次（用户主动发消息重置）。
   * 函数声明提升到 createHarnessServer 闭包顶部——onEvent 回调异步触发时已可用。
   */
  const AUTO_TURN_MAX = 3;
  /** envoy 编排诊断日志开关（与 supervisor 侧同名 env） */
  const ENVOY_DEBUG = process.env.VUAGENT_ENVOY_DEBUG === "1";
  async function maybeAutoTurn(sessionId: string): Promise<void> {
    if (executionHub.isRunning(sessionId)) {
      if (ENVOY_DEBUG) console.error(`[envoy:auto] SKIP session=${sessionId} (isRunning=true)`);
      return;
    }
    // 注：不设「有特使在跑就跳过」守卫——挂起等裁决的特使 status 仍是 running，
    // 该守卫会造成「特使等派发方答复 / 派发方（守卫）等特使结束」死锁；
    // auto-turn 处理的是父会话轮次，与特使子进程互不干扰。
    // 先查队列与会话，再烧计数：落定钩子高频触发，空查/无效会话不消耗防循环配额
    if (!missionSupervisor.hasEvents(sessionId)) return;
    const sess = await sessionRepo.get(sessionId);
    if (!sess) {
      if (ENVOY_DEBUG) console.error(`[envoy:auto] SKIP session=${sessionId} (session not found)`);
      return;
    }
    const count = missionSupervisor.incrementAutoTurn(sessionId);
    if (count > AUTO_TURN_MAX) {
      if (ENVOY_DEBUG) console.error(`[envoy:auto] SKIP session=${sessionId} (auto-turn count=${count} > max=${AUTO_TURN_MAX})`);
      return;
    }
    const events = missionSupervisor.drainEvents(sessionId);
    // 2026-12-25 拍板：通知不做面向人的渲染面——队列事件直接格式化为模型侧 prose 行
    // （特使 ↔ 主 agent 的唯一通信载体），随 auto-turn 轮次进模型上下文并落 TurnEntity.prompt
    const prompt = missionNotificationPrompt(formatMissionEventLines(events));
    if (ENVOY_DEBUG) console.error(`[envoy:auto] STARTING auto-turn session=${sessionId} prompt=${prompt.slice(0, 120)}`);
    try {
      await executionHub.startOrAttachTurn(
        { sessionId, workspaceId: sess.workspaceId, prompt },
        () => {}
      );
    } catch (err) {
      // 事件已 drain——启动失败必须可见（fail-loud），不静默吞掉
      console.error(`[envoy:auto] auto-turn FAILED session=${sessionId}: ${err instanceof Error ? err.message : err}`);
      return;
    }
    // 实际处理了事件 → 重置计数（下次事件仍可触发 auto-turn）
    missionSupervisor.resetAutoTurnCounter(sessionId);
    if (ENVOY_DEBUG) console.error(`[envoy:auto] auto-turn FINISHED session=${sessionId} (counter reset)`);
  }

  // M3 出口代理（sandbox-hardfloor-plan §6）：服务进程内单例；被拒主机走 eventSink
  // 运维日志（可 grep 的 EGRESS_DENIED 码）——诊断同时经 403 响应体喂回模型 stderr
  const egressProxy = new EgressProxy({
    onDenied: ({ host, port }) => {
      eventSink.emit({
        type: "warn",
        at: Date.now(),
        code: "EGRESS_DENIED",
        detail: `sandbox egress denied: ${host}:${port}（不在 sandboxNetworkHosts 白名单）`,
      });
    },
  });
  const splitCsvPaths = (raw: unknown): string[] =>
    typeof raw === "string"
      ? raw.split(",").map((s) => s.trim()).filter((s) => s.length > 0)
      : [];
  registerBuiltIn(
    createBashRunTool(async () => {
      const tools = await configResolver.resolve("tools");
      const security = await configResolver.resolve("security");
      // 联动校验（§9 不变式 4，envPolicyWithSandbox 抽出为唯一事实源）：
      // inherit 与沙箱互斥——任一非 direct 沙箱档（seatbelt / windows-account）
      // 强制降 safe（fail-closed 语义）。沙箱开关在「安全」命名空间（与权限模式/
      // 网络边界同页），环境变量策略仍在「工具策略」
      return envPolicyWithSandbox(security?.sandboxProvider, tools?.bashEnvPolicy);
    }, async (workspaceRootPath) => {
      const security = await configResolver.resolve("security");
      const configured = security?.sandboxProvider;
      const provider =
        options.sandboxProvider ??
        (configured === "seatbelt"
          ? seatbeltProvider
          : configured === "windows-account"
            ? windowsAccountProvider
            : undefined);
      if (!provider || provider.name === "direct") return undefined;
      const networkProfile = security?.sandboxNetworkProfile === "open" ? "open" : "allowlist";
      // M3 出口代理（§6）：allowlist 档惰性起本地代理（随机端口），env 注入 +
      // SBPL 端口子句都由此驱动；sandboxNetworkHosts 热更新（逐次生效，无需重启）
      let proxyPort = 0;
      let proxyEnabled = false;
      if (networkProfile === "allowlist") {
        proxyPort = await egressProxy.ensureStarted();
        egressProxy.setAllowlist(splitCsvPaths(security?.sandboxNetworkHosts));
        proxyEnabled = true;
      }
      return {
        provider,
        policy: {
          writableRoots: [workspaceRootPath],
          extraReadPaths: splitCsvPaths(security?.sandboxExtraReadPaths),
          networkProfile,
          proxyPort,
          proxyEnabled,
        },
      };
    })
  );
  registerBuiltIn(GlobTool);
  registerBuiltIn(GrepTool);
  // TASK-095：技能注册中心（分层发现 + 按需加载）+ skill 工具注册
  // 评审 C1：宿主可经 options.skillRegistry 注入自定义实现（对齐 uiRegistry 先例）
  const skillRegistry = options.skillRegistry ?? new SkillRegistry();
  // TASK-097：加载持久化禁用名单（重启保持；registry 实例共享给 AgentLoop，
  // PATCH 路由更新内存态后下一轮对话即生效）。createHarnessServer 为同步签名，
  // boot 加载 fire-and-forget：加载完成前的短暂窗口全启用（fail-open，与
  // mcpHost 懒连接同口径）。评审 C3：PATCH 路由 await 此 promise——初载未完成前
  // 的 PATCH 不再可能被随后 resolve 的旧名单覆盖。
  const skillConfigRepo = new SkillConfigRepository(driver);
  const skillRuntimeReady = skillConfigRepo
    .disabledNames()
    .then((names) => skillRegistry.setDisabledNames(names))
    .catch(() => {
      // fail-open：名单加载失败不阻断启动；PATCH 时以仓储为准自纠
    });
  if (skillsEnabled) {
    registerBuiltIn(
      createSkillTool(skillRegistry, {
        // 模式技能面 = 硬边界：白名单之外的技能不允许经 skill 工具加载
        // （系统提示词目录只是可见性投影，执行期门控才防「按名硬调」）
        isSkillAllowed: async (ctx, name) => {
          if (!ctx.sessionId) return true;
          const session = await sessionRepo.get(ctx.sessionId).catch(() => null);
          if (!session) return true;
          const mode = await modeOfSession(session);
          return isNameAllowedByRef(name, mode?.skills);
        },
      })
    );
  }
  // 显式终态协议工具：注册进 registry（执行链可见性由 finishTaskMode 推导的
  // hideTools 控制——off 时对模型不可见；enforced 时由 agent-loop 拦截裁决）
  registerBuiltIn(FinishTaskTool);
  // 模型自管上下文（TASK-104/105）：工具无状态注册——句柄经 ToolExecutionContext
  // 逐调用穿线（评审修复：原 broker 单槽在并发轮次下串扰，已移除）；可见性由
  // contextManagementMode 推导的 hideTools 控制——harness 时整族对模型隐藏。
  registerBuiltIn(createContextStatusTool());
  // 工作区记忆（TASK-179）：memoryRepo 挂全库 driver（数据按 workspaceRoot 列自作用域）；
  // 工具常驻注册（可经 builtInTools 裁剪），读写开关由 agent-loop 轮次快照控制——
  // memory.generate=false 隐藏 save/forget、memory.use=false 隐藏 recall（默认 false，opt-in）
  const memoryRepo = new MemoryRepository(driver);
  const sessionMemoryDigest = new SessionMemoryDigestStore();
  for (const t of createMemoryTools({
    memoryRepo,
    loadMemoryConfig: () => configResolver.resolve("memory"),
  })) {
    registerBuiltIn(t);
  }
  registerBuiltIn(createContextArchiveTool());
  registerBuiltIn(createContextRecallTool());
  registerBuiltIn(createToolSearchTool());
  // TASK-026：私网放行改走配置中心 security.allowPrivateFetch（env 显式设置时
  // 由 resolver 的 envLock 锁定为 env 值），运行中改档逐次执行即时生效
  registerBuiltIn(
    createWebFetchTool(async () => {
      const sec = await configResolver.resolve("security");
      return sec?.allowPrivateFetch === true;
    })
  );
  // web_search（0.9.0 W2）：有可用搜索 key（env）才注册——工具不存在就不进
  // 启停页/模型 definitions，比「注册 + hideTools」更诚实；无 key 时 web_fetch
  // 描述里的「如已配置」语义保持准确
  const searchConfig = resolveSearchConfig();
  if (searchConfig) {
    registerBuiltIn(createWebSearchTool(searchConfig.provider));
  }

  // MCP server 接入（0.9.0 W1 + Console 动态管理）：
  // 传入 mcpConfigPath 即构造 McpHostService（文件尚不存在时不报错，允许设置页首次添加时建文件）；
  // 文件存在时连接懒启动（fire-and-forget）。库形态不传 mcpConfigPath = 不启用 MCP。
  let mcpHost: McpHostService | null = null;
  if (options.mcpConfigPath?.trim()) {
    mcpHost = new McpHostService({
      configPath: options.mcpConfigPath.trim(),
      register: (tool, regOpts) => toolRegistry.register(tool, regOpts),
      unregister: (name) => toolRegistry.remove(name),
      clientVersion: "0.9.0",
    });
    if (fs.existsSync(options.mcpConfigPath.trim())) {
      void mcpHost.ensureConnected().catch(() => {
        // 全体连接失败的兜底：各 server 错误已在 status 里，启动不打断
      });
    }
  }
  for (const t of AllBuiltinTools) {
    registerBuiltIn(t);
  }

  // 未知名 fail-fast（部署形态是显式决定）：合法名 = 可裁内置全集（含条件注册缺席者不在列——
  // 如无搜索 key 时的 web_search，报错清单自洽）；宿主自有面（customTools/customUIComponents/MCP）
  // 不在裁剪作用域，写入其名按未知处理。
  if (trimCfg) {
    const requested = [...(trimCfg.include ?? []), ...(trimCfg.exclude ?? [])];
    const unknown = requested.filter((n) => !legalBuiltInNames.has(n));
    if (unknown.length > 0) {
      throw new Error(
        `[Vuagent Server] builtInTools 含未知内置工具名: ${unknown.join("、")}。` +
          `可裁内置清单: ${[...legalBuiltInNames].sort().join("、")}；` +
          `customTools / customUIComponents / MCP 为宿主自有面，不受 builtInTools 影响。`
      );
    }
  }

  // 开放场景 UI 组件注册中心 (UIComponentRegistry)
  const uiRegistry = options.uiRegistry ?? new UIComponentRegistry();
  for (const def of defaultSceneComponents) {
    uiRegistry.register(def);
  }
  if (options.customUIComponents) {
    for (const def of options.customUIComponents) {
      uiRegistry.register(def);
    }
  }
  const customUiToolNames = new Set((options.customUIComponents ?? []).map((d) => d.name));
  for (const t of uiRegistry.toHarnessTools()) {
    if (customUiToolNames.has(t.name)) {
      toolRegistry.register(t); // 宿主自有面：不受 builtInTools 裁剪
      continue;
    }
    registerBuiltIn(t); // 默认场景组件派生的 ui_* 契约工具：可裁
  }

  // 裁剪诊断日志（最后一个内置注册点之后）：运维可诊断「工具为什么不可见」，
  // 清单只在启动日志——/api/tools 不输出（被裁工具的语义是「不存在」，见 ServerOptions.builtInTools）
  if (trimmedBuiltInNames.size > 0) {
    console.log(
      `[Vuagent Server] builtInTools 裁剪生效：已裁剪 ${trimmedBuiltInNames.size} 个内置工具（${[...trimmedBuiltInNames].sort().join("、")}）` +
        `——不进 registry / 系统提示词工具目录 / /api/tools，运行期 PATCH 对其 404。`
    );
  }

  // 业务自定义动作工具（由使用方通过 options.customTools 显式注册）
  const customToolNames = new Set<string>();
  if (options.customTools) {
    for (const t of options.customTools) {
      toolRegistry.register(t);
      customToolNames.add(t.name);
    }
  }

  // TASK-100：Redis 形态外置——挂起持久化（审批跨重启可落账/回写）与事件缓冲 ring；
  // SQLite 单机形态（送达后幂等尾巴）注入决策落账外置（storage/sqlite-action-persist.ts，
  // 挂起维持内存态）——送达后的重复 POST 由 prior 命中幂等返回，不再回落兜底扫描 404。
  const actionPersist = options.redisClient
    ? createRedisActionPersist(options.redisClient)
    : driver instanceof SQLiteStorageDriver
      ? createSqliteActionPersist(driver.database)
      : undefined;
  const actionHub = options.actionHub ?? new ActionHub(actionPersist);
  // Envoy 编排工具组（envoy-orchestration-p1-design.md §1）：派发/统筹/答复/暂停恢复取消
  // ——置于 actionHub 构造之后（dispatch await 模式经本 hub 转人工兜底）。
  // TASK-165：仅 parent 角色注册（envoy 角色白名单起步，根本不注册编排工具——
  // 子 harness 的编排工具指向子进程自己的 supervisor，语义全错）。
  if (!isEnvoyRole) {
    for (const tool of createMissionOrchestrationTools({
      supervisor: missionSupervisor,
      getSessionModelProfile: async (sessionId) =>
        (await sessionRepo.get(sessionId))?.activeModelProfileId,
      listModelProfiles: () => settingsRepo.listProfiles(),
    })) {
      registerBuiltIn(tool);
    }
  }
  // Phase 3（L3 patch 运行时）：协作组件增量编辑的内存暂存——patch 不唤醒协程、
  // 不落账、不进模型上下文（设计文档 §3/§8），只在终态（submit/cancel/超时/
  // 孤儿落账）以合并值进入摘要与落账信封。超时裁决路径经 ActionHub 终态钩子
  // 清理（该路径无 HTTP 请求上下文）；其余遗留靠容量逐出惰性兜底。
  const patchStash = new PatchStash();
  actionHub.onPendingSettled = (actionId) => patchStash.delete(actionId);
  // 注意（评审 N-1 的谨慎结论）：secret 明文 purge **不**挂 settle——决策到达时
  // 工具尚未执行，ref 还原消费点在执行时；此处清理会让执行点拿到 undefined。
  // InMemorySecretStore 已提供 purgeByAction(actionId)，宿主可在「轮次终结」
  // 时机（turn 收尾/会话关闭）自行调用；默认实现不自动清理并在文件头声明取舍。
  // TASK-092：敏感值通道（设计文档 §5）——secret 字段真实值的唯一归属，
  // 模型上下文/台账/落库只见 { ref, masked } 占位（路由边界 stripSecretFieldValues 剥离）
  const secretStore: SecretStore = options.secretStore ?? new InMemorySecretStore();
  // TASK-008：压缩器单例，AgentLoop（自动滑动窗口）与会话压缩接口（手动摘要化）共用裁剪口径
  const compactor = new ContextCompactor();
  // 模型驱动透传（宿主/测试注入用）；缺省由 AgentLoop 按所选模型档案逐轮构造，
  // 生产路径不再默认构造占位驱动（与 agent-loop 逐档案构造口径一致）
  const modelDriver = options.modelDriver;

  const agentLoop = new AgentLoop({
    workspaceRepo,
    sessionRepo,
    checkpointsRepo,
    settingsRepo,
    toolConfigRepo,
    toolRegistry,
    actionHub,
    ...(skillsEnabled ? { skillRegistry } : {}),
    modelDriver,
    compactor,
    configResolver,
    eventSink,
    // 模式（mode-profile-design.md §4）：会话 modeId → 服务端权威工具面禁用集；
    // 未绑定/global 会话也走叠加层（管家工具仅管家模式可见，其余会话全禁）。
    // 附加 systemContext 不走此钩子（chat 路由解析后经 req.modeSystemContext 传入）
    modeDisabledTools: async (session) => (await modeOverlayOfSession(session)).disabledTools,
    // P0-c：技能/MCP 引用面（resolveModeRefs；无模式 → {}，行为与历史一致）
    modeRefs: async (session) => modeRefsOfSession(session),
    mcpReadyWaiter: mcpHost ? (ms) => mcpHost!.waitUntilReady(ms) : undefined,
    mcpServerBriefs: mcpHost ? () => mcpHost!.serverBriefs() : undefined,
    // 工作区记忆（TASK-179）：digest 会话期快照与 agent-loop / context-material 同源
    memoryRepo,
    sessionMemoryDigest,
    // TASK-052 成本记账：turn 收尾按计价表折算 USD 后落账（fail-open）
    costRecorder: async (entry) => {
      const pricing = pricingTable.priceFor(entry.model);
      // 分档计价（能力运行时 P1）：缓存读取/写入与推理 token 按各自单价折算
      const costUsd = pricing
        ? computeCostUsd(pricing, entry.promptTokens, entry.completionTokens, {
            cachedPromptTokens: entry.cachedTokens,
            cacheCreationTokens: entry.cacheCreationTokens,
            reasoningTokens: entry.reasoningTokens,
          })
        : undefined;
      await costRepo.record({ ...entry, costUsd });
    },
  });

  // 跨副本租约（Redis 形态，TASK-074）：提供 redisClient 时启用——同会话全集群互斥、
  // ttl/3 心跳保活（连续失败中止本副本轮次防双主）、抽干落库后释放、启动清扫本实例遗留
  const instanceId = options.instanceId ?? process.env.VUAGENT_INSTANCE_ID ?? os.hostname();
  const lease: LeaseOptions | undefined = options.redisClient
    ? {
        manager: new TurnLeaseManager(options.redisClient, instanceId),
        instanceId,
      }
    : undefined;
  const executionHub = new SessionExecutionHub(agentLoop, eventSink, lease, {
    eventLog: options.redisClient ? createRedisEventLog(options.redisClient) ?? undefined : undefined,
    // 父闲补查：轮次结束 → 特使事件队列若有积压（父忙期间入队的）→ auto-turn 消费
    // 覆盖竞态：特使 escalate 在父轮 running 期间到达 → maybeAutoTurn 跳过 →
    // 轮次结束（isRunning=false）→ 本回调补查，询问不再挂死
    onTurnSettled: (sessionId) => {
      void maybeAutoTurn(sessionId);
    },
  });

  // 管家工具集（steward-mode-design §D2 / mode-profile-design P1）：全量注册；
  // 可见性由 modeDisabledTools 面管——仅 modeId=steward 的会话可见，其余会话全禁。
  // 缺省权限档兜底值与 chat 路由同源（security.defaultPermissionMode，缺省 review）。
  // 传 getter 惰性解析（bug 修复：此前传启动时刻的值快照，闭包永久捕获初始
  // "review"——运行期在设置里改 auto 后 session_send 派发的目标会话仍是 review）。
  // 每次派发重新 resolve，与 chat 路由的请求时解析同语义
  for (const t of createStewardTools({
    workspaceRepo,
    sessionRepo,
    executionHub,
    defaultPermissionMode: makeStewardDefaultPermission(configResolver),
  })) {
    registerBuiltIn(t);
  }

  // 启动清扫（Redis 形态）：清理本实例上次进程崩溃/重启遗留的租约（fire-and-forget）
  if (lease) {
    void lease.manager.sweepOrphans(instanceId).then((swept: string[]) => {
      if (swept.length > 0) {
        eventSink.emit({
          type: "warn",
          at: Date.now(),
          code: "RECOVERED_LEASES",
          detail: `instanceId=${instanceId} swept=${swept.length} sessions=[${swept.join(",")}]`,
        });
      }
    });
  }

  // TASK-049 进程重启恢复：扫描遗留 running 轮次，诚实标记 error/process_restart。
  // fire-and-forget：createHarnessServer 保持同步签名；恢复完成前极端情况下
  // 新请求读到的仍是 running 行，属可接受的启动竞态窗。
  void recoverInterruptedTurns(sessionRepo)
    .then((recovered) => {
      if (recovered.length > 0) {
        // TASK-051：恢复告警走事件出口（可 grep 的 RECOVERED_TURNS）；
        // TASK-060：去除 console.warn 双发——事件出口是运维日志唯一通道，避免双份噪音
        eventSink.emit({
          type: "warn",
          at: Date.now(),
          code: "RECOVERED_TURNS",
          detail: `${recovered.length} 个中断轮次已标记 process_restart：${recovered.map((r) => `${r.sessionId}/${r.turnId}@${r.checkpointCount}cp`).join(", ")}`,
        });
      }
    })
    .catch(() => {
      // 恢复扫描失败不阻断服务启动
    });

  // 3. 注册路由

  // Prometheus 指标拉取端点（文本格式 v0.0.4）：配置 VUAGENT_TOKEN 时同样要求
  // Bearer 令牌（与 /api/* 同一口径，Prometheus scrape 配置 bearer_token 即可）。
  // 鉴权判定复用 security.ts 的 bearerMatches（原手写副本存在漂移风险）；
  // Origin 主动拒绝已由 applySecurityBaseline 对 /metrics 同口径注册（防无令牌
  // 模式下 DNS-rebinding 同源读取运维指标）。
  app.get("/metrics", (c) => {
    const security = resolveSecurityConfig(options.security);
    if (security.authToken && !bearerMatches(c.req.header("Authorization") || "", security.authToken)) {
      return c.json(
        { error: resolveServerCopy(c.req.header("accept-language"))("s.server.metricsUnauthorized") },
        401
      );
    }
    return c.text(metricsRegistry.renderPrometheus(), 200, {
      "Content-Type": "text/plain; version=0.0.4; charset=utf-8",
    });
  });

  // 健康探针
  app.get("/api/health", async (c) => {
    const t = resolveServerCopy(c.req.header("accept-language"));
    const base = {
      status: "ok",
      timestamp: Date.now(),
      registeredToolsCount: toolRegistry.list().length,
      suspendedActionsCount: actionHub.listSuspended().length,
    };
    // TASK-096：deep=1 = readiness 深度探测（依赖连通性），默认浅探 = liveness。
    // detail 收口（审查 Required 修复）：驱动层 err.message 可能含 sqlite 文件路径/
    // redis 主机与连接错误原文，而 health 免鉴权免限流（可被无限制反复触发）——
    // 原因明细只进服务端日志（带 requestId 对账），响应只给泛化 detail。
    if (c.req.query("deep") !== "1") return c.json(base);
    const requestId = c.get("requestId") ?? "req-unknown";

    const checks: Record<string, { ok: boolean; latencyMs: number; detail?: string; code?: string }> = {};
    const probe = async (name: string, fn: () => Promise<unknown>) => {
      const start = Date.now();
      try {
        await fn();
        checks[name] = { ok: true, latencyMs: Date.now() - start };
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        console.warn(
          JSON.stringify({
            level: "warn",
            code: "HEALTH_PROBE_FAILED",
            requestId,
            component: name,
            detail: reason,
          })
        );
        checks[name] = {
          ok: false,
          latencyMs: Date.now() - start,
          detail: t("s.server.healthProbeFailed"),
          code: "probe-failed",
        };
      }
    };
    // 存储驱动连通性（泛型 get 探针——sqlite prepare / memory / redis GET 均覆盖）
    await probe("db", () => driver.get("__health_probe__", "noop"));
    if (options.redisClient) {
      await probe("redis", async () => {
        const client = options.redisClient as unknown as { ping?: () => Promise<unknown> };
        if (typeof client.ping === "function") await client.ping();
        else await options.redisClient!.get("__health_probe__");
      });
    }
    const degraded = Object.values(checks).some((check) => !check.ok);
    return c.json({ ...base, status: degraded ? "degraded" : "ok", checks }, degraded ? 503 : 200);
  });

  // 工具配置（TASK-019 启停；TASK-026 per-tool timeoutMs/requiresApproval 覆盖）：
  // registry 元数据 ∪ 全局配置。缺配置记录 = 启用且无覆盖；PATCH 即时生效
  // （agent-loop 逐工具调用实时读）。requiresApproval 返回的是生效值——
  // 覆盖 deny-wins（只能升不能降），存储的 override=false 不放宽推导结果。
  app.get("/api/tools", async (c) => {
    const configs = await toolConfigRepo.list();
    const cfgByName = new Map(configs.map((cfg) => [cfg.name, cfg]));
    // 工具描述展示层本地化（i18n 补齐）：Accept-Language 裁决经共享 pickServerLocale
    //（与错误文案 copy 同一策略），命中 en-US 且目录已迁移该工具时返回 EN 描述，
    // 否则原文（zh，同时是模型词汇表单一事实来源）。MCP/自定义等外部工具未迁移
    // 自然回退原文。模型词汇表不经此层——HarnessTool.description 原样。
    c.header("Vary", "Accept-Language"); // 内容协商资源：防反代/CDN 缓存串语言
    const wantsEn = pickServerLocale(c.req.header("accept-language")) === "en-US";
    const tools = toolRegistry
      .list()
      // 管家工具是系统内部工具集（仅管家模式可见，见 resolveModeOverlay）——
      // 不进用户侧工具管理面：避免在 设置→工具 / 模式编辑器里被误选为普通工具
      .filter((t) => !STEWARD_TOOLSET.has(t.name))
      .map((t) => {
        const cfg = cfgByName.get(t.name);
        const derivedApproval = t.requiresApproval === true || t.riskLevel === "high";
        const isUI = uiRegistry.get(t.name) !== undefined;
        const isCustom = customToolNames.has(t.name);
        const isMcp = t.name.startsWith("mcp__") && !isUI && !isCustom;
        const source: "builtin" | "ui_component" | "custom" | "mcp" = isUI
          ? "ui_component"
          : isCustom
          ? "custom"
          : isMcp
          ? "mcp"
          : "builtin";
        return {
          name: t.name,
          description: wantsEn ? (toolDescriptionEn(t.name) ?? t.description) : t.description,
          riskLevel: t.riskLevel ?? "medium",
          writesWorkspace: t.writesWorkspace === true,
          requiresApproval: derivedApproval || cfg?.requiresApproval === true,
          enabled: cfg?.enabled !== false,
          timeoutMs: cfg?.timeoutMs ?? null,
          source,
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
    return c.json(tools);
  });

  app.patch("/api/tools/:name", async (c) => {
    const name = c.req.param("name");
    if (!toolRegistry.get(name)) {
      return c.json({ error: `Unknown tool [${name}]` }, 404);
    }
    const body = await c.req.json().catch(() => ({}));
    const t = resolveServerCopy(c.req.header("accept-language"));
    if (typeof body !== "object" || body === null || Array.isArray(body)) {
      return c.json({ error: t("s.server.approvalsBodyObject") }, 400);
    }
    const ALLOWED_KEYS = ["enabled", "timeoutMs", "requiresApproval"] as const;
    const patch: { enabled?: boolean; timeoutMs?: number; requiresApproval?: boolean } = {};
    for (const [key, raw] of Object.entries(body as Record<string, unknown>)) {
      if (!(ALLOWED_KEYS as readonly string[]).includes(key)) {
        return c.json({ error: t("s.server.approvalsUnknownField", { key, allowed: ALLOWED_KEYS.join("/") }) }, 400);
      }
      if (key === "enabled" || key === "requiresApproval") {
        if (typeof raw !== "boolean") return c.json({ error: t("s.server.approvalsFieldBoolean", { key }) }, 400);
        patch[key] = raw;
      } else {
        // API 下限 1000ms 是 UI 防呆（避免面板误填 50ms 之类自杀值）；
        // 引擎层（agent-loop 对 repo 直写的覆盖）接受 ≥1ms，属有意的分层宽容
        if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 1_000) {
          return c.json({ error: t("s.server.approvalsTimeoutRange") }, 400);
        }
        patch.timeoutMs = raw;
      }
    }
    if (Object.keys(patch).length === 0) {
      return c.json({ error: t("s.server.approvalsAtLeastOne") }, 400);
    }
    const config = await toolConfigRepo.update(name, patch);
    return c.json(config);
  });

  // 技能目录与启停（TASK-097 技能设置页）：
  // GET 返回合并目录（project+user+bundled，带来源与文件级禁用标记）+ 运行时启停态；
  //   workspaceId 缺省 = 仅全局层（user/bundled）——project 层按工作区不同；
  // PATCH 切换运行时启停（持久化 skill_configs + registry 内存态，下一轮对话生效）。
  // 文件级禁用（disable-model-invocation）不可经此启用：返回 400（作者声明优先）。
  app.get("/api/skills", async (c) => {
    const workspaceId = c.req.query("workspaceId");
    let rootPath: string | undefined;
    if (workspaceId) {
      const ws = await workspaceRepo.get(workspaceId);
      if (!ws) return c.json({ error: `Workspace [${workspaceId}] not found` }, 404);
      rootPath = ws.rootPath;
    }
    const catalog = await skillRegistry.catalog(rootPath ?? null); // null = 显式全局层（评审 R3）
    const runtimeDisabled = await skillConfigRepo.disabledNames();
    const skills = catalog.map((entry) => ({
      name: entry.name,
      description: entry.description,
      source: entry.source,
      fileDisabled: entry.fileDisabled,
      enabled: !entry.fileDisabled && !runtimeDisabled.has(entry.name),
    }));
    return c.json(skills);
  });

  app.patch("/api/skills/:name", async (c) => {
    const name = c.req.param("name");
    // 可选 workspaceId：传入时文件级禁用校验覆盖 project 层（UI 始终携带；
    // 缺省仅校验全局层——结构性强制仍由 get()/list() 的遮蔽兜底，此处 400 只是明示）
    const workspaceId = c.req.query("workspaceId");
    let rootPath: string | null = null; // null = 仅校验全局层（评审 R3，同 GET 口径）
    if (workspaceId) {
      const ws = await workspaceRepo.get(workspaceId);
      if (!ws) return c.json({ error: `Workspace [${workspaceId}] not found` }, 404);
      rootPath = ws.rootPath;
    }
    const body = await c.req.json().catch(() => ({}));
    const t = resolveServerCopy(c.req.header("accept-language"));
    if (typeof body !== "object" || body === null || Array.isArray(body)) {
      return c.json({ error: t("s.server.toolsBodyObject") }, 400);
    }
    const keys = Object.keys(body as Record<string, unknown>);
    if (keys.length !== 1 || keys[0] !== "enabled") {
      return c.json({ error: t("s.server.toolsBodyOnlyEnabled") }, 400);
    }
    const enabled = (body as { enabled: unknown }).enabled;
    if (typeof enabled !== "boolean") {
      return c.json({ error: t("s.server.toolsEnabledBoolean") }, 400);
    }
    // 文件级禁用优先于运行时开关：禁用的技能不可被设置页启用（400 明示而非静默）
    await skillRuntimeReady; // 评审 C3：初载完成后再变更，杜绝旧名单覆盖新决策
    const catalog = await skillRegistry.catalog(rootPath);
    const entry = catalog.find((e) => e.name === name);
    if (entry?.fileDisabled && enabled) {
      return c.json(
        { error: t("s.server.skillDisabledByManifest", { name }) },
        400
      );
    }
    await skillConfigRepo.setEnabled(name, enabled);
    skillRegistry.setDisabledNames(await skillConfigRepo.disabledNames());
    return c.json({ name, enabled });
  });

  // MCP Server 动态管理（Console MCP 设置页）：列表 / 添加 / 编辑启停 / 删除 / 重连
  const mcpUnsupported = (c: Parameters<typeof serverError>[0]) =>
    c.json(
      { error: resolveServerCopy(c.req.header("accept-language"))("s.server.mcpNotConfigured") },
      400
    );

  const handleMcpErr = (c: Parameters<typeof serverError>[0], err: unknown) => {
    if (err instanceof McpConfigError) {
      const status = err.code === "NOT_FOUND" ? 404 : err.code === "CONFLICT" ? 409 : 400;
      return c.json({ error: err.message, code: err.code }, status);
    }
    return serverError(c, "MCP_OPERATION_FAILED", err);
  };

  // ===== 模式（mode-profile-design.md）：CRUD + staleRefs 失效清单 + 归一化 =====
  // 权威口径是「模式存意图、解析时不猜」：staleRefs 只做可观测，解析链动态过滤。
  const computeStaleRefs = async (mode: ModeEntity): Promise<ModeEntity["staleRefs"]> => {
    const registeredToolNames = new Set(toolRegistry.list().map((t) => t.name));
    let skillNames = new Set<string>();
    try {
      skillNames = new Set((await skillRegistry.catalog(null)).map((s) => s.name));
    } catch {
      // 目录不可用时视为全部失效待查（不阻塞模式列表）
    }
    // MCP 引用面 = MCP 工具名（mcp__server__tool），兼容旧数据的 server 名：
    // server 已移除 → 失效；server 仍在（即使未连接、工具清单未知）→ 不算失效
    const mcpServers = mcpHost?.listServers() ?? [];
    const mcpServerNames = new Set(mcpServers.map((s) => s.name));
    const mcpToolNames = new Set<string>();
    for (const s of mcpServers) for (const t of s.tools ?? []) mcpToolNames.add(t);
    for (const name of registeredToolNames) if (isMcpToolName(name)) mcpToolNames.add(name);
    const knownMcpRef = (ref: string): boolean => {
      if (mcpServerNames.has(ref) || mcpToolNames.has(ref)) return true;
      const server = mcpServerOfTool(ref);
      return server !== undefined && mcpServerNames.has(server);
    };
    const diff = (refSet: { enabled?: string[]; disabled?: string[] } | undefined, known: (name: string) => boolean): string[] => {
      if (!refSet) return [];
      const referenced = [...(refSet.enabled ?? []), ...(refSet.disabled ?? [])];
      return referenced.filter((name) => !known(name));
    };
    const stale = {
      tools: diff(mode.tools, (name) => registeredToolNames.has(name)),
      skills: diff(mode.skills, (name) => skillNames.has(name)),
      mcp: diff(mode.mcp, knownMcpRef),
    };
    const empty = stale.tools.length === 0 && stale.skills.length === 0 && stale.mcp.length === 0;
    return empty ? undefined : stale;
  };

  app.get("/api/modes", async (c) => {
    const modes = await modeRepo.list();
    const enriched = await Promise.all(
      modes.map(async (m) => ({ ...m, staleRefs: await computeStaleRefs(m) }))
    );
    return c.json(enriched);
  });

  app.post("/api/modes", async (c) => {
    const body = await c.req.json().catch(() => null);
    if (!body || typeof body !== "object") return c.json({ error: "body is required" }, 400);
    const { id: _ignored, createdAt: _c, updatedAt: _u, builtin: _b, selectable: _s, staleRefs: _sr, ...data } =
      body as Record<string, unknown>;
    if (typeof data.name !== "string" || !data.name.trim()) {
      return c.json({ error: "name is required" }, 400);
    }
    try {
      return c.json(await modeRepo.create(data as never), 201);
    } catch (err) {
      if (err instanceof ModeValidationError) return c.json({ error: err.message }, 400);
      throw err;
    }
  });

  app.patch("/api/modes/:id", async (c) => {
    const id = c.req.param("id");
    const body = await c.req.json().catch(() => ({}));
    const { id: _i, createdAt: _c, updatedAt: _u, builtin: _b, selectable: _s, staleRefs: _sr, ...patch } =
      body as Record<string, unknown>;
    try {
      const updated = await modeRepo.update(id, patch as never);
      if (!updated) return c.json({ error: `Mode [${id}] not found` }, 404);
      return c.json(updated);
    } catch (err) {
      if (err instanceof ModeValidationError) return c.json({ error: err.message }, 409);
      throw err;
    }
  });

  app.delete("/api/modes/:id", async (c) => {
    const id = c.req.param("id");
    const existing = await modeRepo.get(id);
    if (!existing) return c.json({ error: `Mode [${id}] not found` }, 404);
    if (existing.builtin) return c.json({ error: `Mode [${id}] is builtin and cannot be deleted` }, 409);
    // 被引用拒删（拍板 §9.4）：提示引用中的会话数
    const sessions = await sessionRepo.list();
    const referenced = sessions.filter((s) => (s as { modeId?: string }).modeId === id).length;
    if (referenced > 0) {
      return c.json(
        { error: `Mode [${id}] is referenced by ${referenced} session(s); unbind them first` },
        409
      );
    }
    return c.json({ ok: await modeRepo.delete(id) });
  });

  app.get("/api/mcp", (c) => {
    if (!mcpHost) {
      return c.json({ supported: false, servers: [] });
    }
    try {
      return c.json({
        supported: true,
        configPath: options.mcpConfigPath?.trim(),
        servers: mcpHost.listServers(),
      });
    } catch (err) {
      return c.json({
        supported: true,
        configPath: options.mcpConfigPath?.trim(),
        servers: [],
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  app.post("/api/mcp/servers", async (c) => {
    if (!mcpHost) return mcpUnsupported(c);
    const body = await c.req.json().catch(() => null);
    const t = resolveServerCopy(c.req.header("accept-language"));
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return c.json({ error: t("s.server.mcpCreateBodyObject") }, 400);
    }
    try {
      const created = await mcpHost.addServer(body as McpServerInput);
      return c.json(created, 201);
    } catch (err) {
      return handleMcpErr(c, err);
    }
  });

  app.patch("/api/mcp/servers/:name", async (c) => {
    if (!mcpHost) return mcpUnsupported(c);
    const name = c.req.param("name");
    const body = await c.req.json().catch(() => null);
    const t = resolveServerCopy(c.req.header("accept-language"));
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return c.json({ error: t("s.server.mcpUpdateBodyObject") }, 400);
    }
    const allowedKeys = new Set(["command", "args", "env", "trust", "timeoutMs", "enabled", "defer"]);
    for (const key of Object.keys(body as Record<string, unknown>)) {
      if (!allowedKeys.has(key)) {
        return c.json({ error: t("s.server.mcpUnknownField", { key }) }, 400);
      }
    }
    try {
      const updated = await mcpHost.updateServer(name, body as McpServerPatch);
      return c.json(updated);
    } catch (err) {
      return handleMcpErr(c, err);
    }
  });

  app.delete("/api/mcp/servers/:name", async (c) => {
    if (!mcpHost) return mcpUnsupported(c);
    const name = c.req.param("name");
    try {
      await mcpHost.deleteServer(name);
      return c.json({ success: true });
    } catch (err) {
      return handleMcpErr(c, err);
    }
  });

  app.post("/api/mcp/servers/:name/reconnect", async (c) => {
    if (!mcpHost) return mcpUnsupported(c);
    const name = c.req.param("name");
    try {
      const view = await mcpHost.reconnectServer(name);
      return c.json(view);
    } catch (err) {
      return handleMcpErr(c, err);
    }
  });

  // 配置中心（TASK-024）：CONFIG_SCHEMA 驱动的分层配置。
  // GET 返回 schema + 各命名空间生效值 + isDefault 标记（前端表驱动渲染）；
  // PATCH 严格校验（未知 key/类型不符/env 锁定 → 400，number 钳制、text 截断）；
  // reset 删除记录恢复全默认（缺记录=全默认）。
  app.get("/api/config", async (c) => {
    // schema 文案按 Accept-Language 本地化（缺省 zh；i18n-plan Phase 3）
    const tSchema = resolveServerCopy(c.req.header("accept-language"));
    const localized = localizeConfigSchema(CONFIG_SCHEMA, tSchema);
    const namespaces = await Promise.all(
      localized.map(async (ns) => {
        const stored = await harnessConfigRepo.getNamespace(ns.id);
        return {
          id: ns.id,
          title: ns.title,
          description: ns.description,
          // locked：env 显式设置的部署级强制锁（UI 据此只读展示锁标记，TASK-028）
          fields: ns.fields.map((f) => ({ ...f, locked: isEnvLocked(f) })),
          values: resolveNamespaceValues(ns, stored?.values),
          isDefault: !stored || Object.keys(stored.values).length === 0,
        };
      })
    );
    return c.json({ namespaces });
  });

  app.patch("/api/config/:namespace", async (c) => {
    const ns = getNamespaceSchema(c.req.param("namespace"));
    if (!ns) {
      return c.json({ error: `Unknown config namespace [${c.req.param("namespace")}]` }, 404);
    }
    const body = await c.req.json().catch(() => ({}));
    // schema 错误文案按 Accept-Language（i18n Phase 3）
    const t = resolveServerCopy(c.req.header("accept-language"));
    const validation = validateNamespacePatch(ns, body, t);
    if (!validation.ok) {
      return c.json({ error: validation.error }, 400);
    }
    const entity = await harnessConfigRepo.patchNamespace(ns.id, validation.values);
    // envoy 命名空间 PATCH 即时生效（TASK-160）：supervisor 并发上限热更新
    if (ns.id === "envoy") {
      const n = Number(validation.values.maxConcurrentMissions);
      if (Number.isFinite(n) && n >= 0) missionSupervisor.setMaxConcurrent(n);
    }
    // 返回生效值（含 envLock 覆盖与钳制结果），调用方以此为准
    return c.json({
      namespace: ns.id,
      values: resolveNamespaceValues(ns, entity.values),
      updatedAt: entity.updatedAt,
    });
  });

  app.post("/api/config/:namespace/reset", async (c) => {
    const ns = getNamespaceSchema(c.req.param("namespace"));
    if (!ns) {
      return c.json({ error: `Unknown config namespace [${c.req.param("namespace")}]` }, 404);
    }
    await harnessConfigRepo.resetNamespace(ns.id);
    return c.json({
      namespace: ns.id,
      values: resolveNamespaceValues(ns, null),
      isDefault: true,
    });
  });

  // 工作区记忆管理面（TASK-180，设计 workspace-memory-design.md §5.4）：
  // console 记忆分区的 CRUD 数据源。数据按 workspace.rootPath 作用域（拍板结论 1），
  // 路由只做装配：仓储类型化错误（MemoryRepoError.status）直接映射 HTTP 状态码。
  const memoryRouteError = (
    c: { json: (b: unknown, s: 400 | 404 | 409 | 500) => Response },
    e: unknown
  ): Response => {
    // 500 分支固定文案：非类型化异常的消息可能携带内部细节，不回显给客户端；
    // MemoryRepoError 的消息是面向用户/面板的 curated 行为指引，原样透传
    const status = e instanceof MemoryRepoError ? e.status : 500;
    const message = e instanceof MemoryRepoError ? e.message : "internal error";
    return c.json({ error: message }, status);
  };

  app.get("/api/memory", async (c) => {
    const workspaceId = c.req.query("workspaceId") ?? "";
    const workspace = workspaceId ? await workspaceRepo.get(workspaceId) : null;
    if (!workspace) return c.json({ error: "workspace not found" }, 404);
    // 读侧打码（防历史脏数据）：写入口已拒绝式脱敏，此为第二道防线
    const memories = (await memoryRepo.listByWorkspace(workspace.rootPath)).map((m) => ({
      ...m,
      title: redactSecrets(m.title),
      ...(m.detail !== undefined ? { detail: redactSecrets(m.detail) } : {}),
    }));
    return c.json({ workspaceId, memories });
  });

  app.patch("/api/memory/:id", async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const patch: { title?: string; detail?: string; category?: string } = {};
    for (const key of ["title", "detail", "category"] as const) {
      const value = (body as Record<string, unknown>)[key];
      if (value === undefined) continue;
      if (typeof value !== "string") {
        return c.json({ error: `字段 ${key} 必须为字符串` }, 400);
      }
      patch[key] = value;
    }
    // 面板编辑与模型工具同一写入口径：疑似凭据拒绝（错误信息只出示打码样例）
    const secretHit = scanSecretHit(patch.title, patch.detail);
    if (secretHit) {
      return c.json(
        {
          error: `拒绝保存：疑似${secretHit.label}（${secretHit.maskedSample}）。凭据值走 secretStore，记忆只记事实本身`,
        },
        400,
      );
    }
    try {
      return c.json({ memory: await memoryRepo.replace(c.req.param("id"), patch) });
    } catch (e) {
      return memoryRouteError(c, e);
    }
  });

  for (const action of ["pause", "resume", "forget", "restore"] as const) {
    app.post(`/api/memory/:id/${action}`, async (c) => {
      const id = c.req.param("id");
      try {
        const memory =
          action === "pause"
            ? await memoryRepo.setPaused(id, true)
            : action === "resume"
              ? await memoryRepo.setPaused(id, false)
              : action === "forget"
                ? await memoryRepo.forget(id)
                : await memoryRepo.restore(id);
        return c.json({ memory });
      } catch (e) {
        return memoryRouteError(c, e);
      }
    });
  }

  // TASK-087/084 的 bodyLimit 已前移至鉴权前统一注册（见中间件装配段）——
  // 此处原注册点在 PATCH 路由之后会使那两条路由绕过上限，已删除。

  // 核心对话流式接口 (SSE，委托 SessionExecutionHub 独立生命周期)
  // 会话级成本聚合（TASK-056 会话徽标数据源，一次批量避免逐会话 N+1）。
  // 与 summary 同域挂 finops 命名空间；窗口钳制 [1min, 30d]，默认 24h
  app.get("/api/finops/by-session", async (c) => {
    const raw = Number(c.req.query("windowMs"));
    const windowMs =
      Number.isFinite(raw) && raw > 0 ? Math.min(Math.max(Math.floor(raw), 60_000), 30 * 24 * 3_600_000) : 86_400_000;
    return c.json({ windowMs, bySession: await costRepo.sumWindowBySession(windowMs) });
  });

  app.post("/api/chat", async (c) => {
    // TASK-101：协议版本协商（显式头且不兼容 → 426）
    const mismatch = negotiateProtocolOr426(c);
    if (mismatch) return mismatch;
    const body = await c.req.json().catch(() => ({}));
    const prompt = String(body.prompt || "").trim();
    // i18n（Phase 3）：按 Accept-Language 解析请求语言（错误信封 / SSE 兜底文案共用）
    const t = resolveServerCopy(c.req.header("accept-language"));

    if (!prompt) {
      return c.json({ error: "prompt is required" }, 400);
    }

    // providerConfig / modelOverride 信任边界（TASK-011）：
    // 默认拒绝前端自备 baseUrl/apiKey（SSRF 面）；BYO 开关显式放行；
    // modelOverride 仅允许切换服务端已登记 profile
    // TASK-026：BYO 开关与默认权限模式接入配置中心 security 命名空间
    // （请求时解析，运行中改档即生效；env 显式设置时由 envLock 锁定为 env 值）。
    // options.security.allowByoProvider 显式注入（测试）优先级最高。
    const securityNs = (await configResolver.resolve("security")) ?? {};
    const allowByoProvider =
      options.security?.allowByoProvider ?? securityNs.allowByoProvider === true;
    const defaultPermissionMode =
      typeof securityNs.defaultPermissionMode === "string"
        ? securityNs.defaultPermissionMode
        : "review";

    let modelProfileId: string | undefined = body.modelProfileId;
    let modelOverride: Partial<ModelProfileEntity> | undefined;
    const hasProviderConfig = body.providerConfig !== undefined && body.providerConfig !== null;
    const hasModelOverride = body.modelOverride !== undefined && body.modelOverride !== null;

    if (hasProviderConfig || hasModelOverride) {
      if (allowByoProvider) {
        // 自备供应商模式：显式开启后透传（行为与历史版本一致）
        modelOverride = body.modelOverride || body.providerConfig;
      } else if (hasProviderConfig) {
        return c.json({ error: t("s.security.byoForbidden"), code: "PROVIDER_OVERRIDE_FORBIDDEN" }, 403);
      } else if (isProfileSelectionOnly(body.modelOverride)) {
        // 走 listProfiles 触发默认 profile 懒播种，避免全新库下误判未登记
        const profiles = await settingsRepo.listProfiles();
        const profile = profiles.find((p) => p.id === body.modelOverride.id);
        if (!profile) {
          return c.json(
            {
              error: t("s.server.modelOverrideUnknownProfile", { id: body.modelOverride.id }),
              code: "PROVIDER_OVERRIDE_FORBIDDEN",
            },
            403
          );
        }
        // 合法：仅切换服务端已登记 profile，等价于 modelProfileId
        if (!modelProfileId) modelProfileId = body.modelOverride.id;
      } else {
        return c.json({ error: t("s.security.byoForbidden"), code: "PROVIDER_OVERRIDE_FORBIDDEN" }, 403);
      }
    }

    // 视觉通道（能力运行时 P2）：结构硬校验 + 能力门禁。
    // 保守策略：生效档案未声明 inputModalities 含 image → 400 带指引文案，
    // 不猜能力（宁可拒收，不传图后吃 provider 400）。
    let turnImages: TurnImageInput[] | undefined;
    if (body.images !== undefined && body.images !== null) {
      const structCheck = pickTurnImages(body.images, t);
      if ("error" in structCheck) {
        return c.json({ error: structCheck.error, code: "IMAGE_INPUT_REJECTED" }, 400);
      }
      if (structCheck.images.length > 0) {
        const sessionForModel = body.sessionId
          ? await sessionRepo.get(String(body.sessionId))
          : null;
        // 与 agent-loop 的 resolve 同参（含 BYO override），保证门禁判断的就是
        // 实际执行的档案——否则 BYO 模式下门禁按默认档案误判放行/拒绝
        const effProfile = await settingsRepo.resolveEffectiveSettings(
          modelProfileId || sessionForModel?.activeModelProfileId,
          modelOverride
        );
        const mods = effProfile.capabilities?.inputModalities;
        if (!Array.isArray(mods) || !mods.includes("image")) {
          return c.json(
            {
              error: t("s.server.modelNoImageSupport", { name: effProfile.name }),
              code: "IMAGE_INPUT_REJECTED",
            },
            400
          );
        }
        turnImages = structCheck.images;
      }
    }

    const preempt = body.preempt === true;

    // 准入洋葱管线（TASK-071 自内联提取为可组合中间件，拒绝口径逐字节一致）：
    // 并发门禁 → 配额门禁。maxConcurrentTurns=0 不限；preempt 对目标会话豁免 1
    // （旧轮即将被顶替释放，避免 maxConcurrentTurns=1 时 preempt 永远 429 死锁）。
    // 新增准入策略 = 向 createAdmissionPipeline 追加中间件，不再改动路由主体。
    const execAdmission = await configResolver.resolve("execution");
    const maxConcurrentTurns = Number(execAdmission?.maxConcurrentTurns) || 0;
    const admission = createAdmissionPipeline(
      { executionHub, configResolver, costRepo, eventSink },
      maxConcurrentTurns
    );
    const rejection = await admission({ sessionId: body.sessionId, preempt, t });
    if (rejection) {
      return c.json(rejection.body, rejection.status);
    }
    // 用户主动发消息 → 重置 auto-turn 计数（新意图优先于事件处理）
    missionSupervisor.resetAutoTurnCounter(body.sessionId);

    // 默认工作区兜底（若前端传入但不存在于库中，则自动初始化持久化）
    let workspaceId = body.workspaceId;
    if (!workspaceId) {
      const list = await workspaceRepo.list();
      if (list.length > 0) {
        workspaceId = list[0].id;
      } else {
        const defaultWs = await workspaceRepo.create({
          name: "Default Workspace",
          rootPath: process.cwd(),
          permission: "read-write",
        });
        workspaceId = defaultWs.id;
      }
    } else {
      const existingWs = await workspaceRepo.get(workspaceId);
      if (!existingWs) {
        const defaultWs = await workspaceRepo.create({
          id: workspaceId,
          name: "Default Workspace",
          rootPath: process.cwd(),
          permission: "read-write",
        });
        workspaceId = defaultWs.id;
      }
    }

    // 默认会话兜底（若前端指定了自定义 sessionId 但尚未入库，自动补充建档）
    let sessionId = body.sessionId;
    if (!sessionId) {
      const newSess = await sessionRepo.create({
        workspaceId,
        title: prompt.slice(0, 30),
      });
      sessionId = newSess.id;
    } else {
      const existingSess = await sessionRepo.get(sessionId);
      if (!existingSess) {
        const newSess = await sessionRepo.create({
          id: sessionId,
          workspaceId,
          title: prompt.slice(0, 30),
        });
        sessionId = newSess.id;
      }
    }

    console.log(
      `[Vuagent Server] /api/chat: prompt="${prompt.slice(0, 60)}" | session=${sessionId} | workspace=${workspaceId}`
    );

    // TASK-050 并发语义：先做原子开轮声明——会话运行中默认 409 拒绝
    // （错误文案引导停止后重发）；body.preempt:true 顶替语义 = 中止旧轮
    // （new_task 成因）→ 等待抽干落库（上限 10s）→ 开新轮；超时仍 409。
    // claim 在 SSE Response 创建之前完成，使拒绝以正确 HTTP 状态呈现。
    const pickToolNames = (raw: unknown): string[] | undefined =>
      Array.isArray(raw)
        ? raw.map((item) => String(item).trim()).filter(Boolean)
        : undefined;
    const allowedTools = pickToolNames(body.allowedTools);
    const disabledTools = pickToolNames(body.disabledTools);

    // 模式解析（mode-profile-design.md §4）：会话显式覆盖 > 模式 > 全局兜底。
    // 无模式（global/未绑/模式已删）→ overlay 全空，后续行为逐字节不变。
    const boundSession = await sessionRepo.get(sessionId);
    const boundMode = boundSession ? await modeOfSession(boundSession) : null;
    const modeOverlay = resolveModeOverlay(
      boundMode,
      new Set(toolRegistry.list().map((tool) => tool.name))
    );
    const mergedDisabledTools = [...(disabledTools ?? []), ...modeOverlay.disabledTools];
    if (!modelProfileId && !boundSession?.activeModelProfileId && modeOverlay.modelProfileId) {
      modelProfileId = modeOverlay.modelProfileId;
    }

    let claim: Awaited<ReturnType<typeof executionHub.claimTurn>>;
    try {
      claim = await executionHub.claimTurn(
        {
          sessionId,
          workspaceId,
          prompt,
          // 权限链：请求显式 > 模式缺省 > 全局缺省（mode-profile-design §4）
          permission: body.permission || modeOverlay.permission || defaultPermissionMode,
          modelProfileId,
          modelOverride,
          maxSteps: body.maxSteps,
          timeoutMs: body.timeoutMs,
          allowedTools,
          disabledTools: mergedDisabledTools.length > 0 ? mergedDisabledTools : undefined,
          // 模式附加指令（追加在 session.systemContext 之后；无模式时 undefined）
          modeSystemContext: modeOverlay.systemContextAppend,
          // 能力运行时 P1：推理档位（字符串档名；合法性由 agent-loop 按能力声明裁决）
          reasoningEffort:
            typeof body.reasoningEffort === "string" ? body.reasoningEffort.trim() || undefined : undefined,
          // 能力运行时 P2：图片附件（路由层已完成结构与能力校验）
          images: turnImages,
          // TASK-050：附件元数据（回显用，白名单校验，不参与请求构造）
          attachments: pickAttachmentMeta(body.attachments),
          // TASK-101（v0.14 转正）：mid-turn resume——仅显式携带时生效（诚实语义：
          // 续跑是叠加选项，缺省路径行为逐字节不变）；豁免清单随请求声明
          resumeFromCheckpointId:
            typeof body.resumeFromCheckpointId === "string" && body.resumeFromCheckpointId.trim()
              ? body.resumeFromCheckpointId.trim()
              : undefined,
          resumeSideEffectFreeTools: pickToolNames(body.resumeSideEffectFreeTools),
        },
        // t：SSE 轨迹标题 / tool guards / 校验错误沿 hub → runTurn → executor 全链本地化（i18n Phase 3）
        { preempt, t }
      );
    } catch (err: unknown) {
      // TASK-089：详情只进服务端日志，不再把 err.message 原样回传客户端
      return serverError(c, "CHAT_SUBMIT_FAILED", err);
    }
    if (!claim.ok) {
      const code: HarnessOpsCode =
        claim.reason === "running" ? "SESSION_RUNNING_REJECTED" : "PREEMPT_TIMEOUT";
      // TASK-051：准入拒绝运维事件
      eventSink.emit({
        type: "warn",
        at: Date.now(),
        code,
        sessionId,
        detail: claim.reason === "running" ? `prompt: ${prompt.slice(0, 80)}` : "preempt 抽干等待超时",
      });
      const message =
        claim.reason === "running"
          ? t("s.server.claimSessionRunning")
          : t("s.server.claimPreemptTimeout");
      return c.json({ error: message, code }, 409);
    }

    // 设置 SSE 流式响应：claim 成功后仅订阅事件流（claim 与订阅之间的
    // 事件缓冲在 run.events 中，subscribe 从头重放保证顺序完整）。
    // TASK-090：改走 createSSEResponse（心跳注释帧保活 + 订阅先行缓冲）；
    // 新开轮次无重连语义，fromSeq 不适用（全量重放缓冲）。
    return createSSEResponse({
      signal: c.req.raw.signal,
      heartbeatMs: SSE_HEARTBEAT_MS,
      metrics: sseMetricsOf(metricsRegistry),
      t,
      attach: (pump) => {
        const sub = executionHub.subscribeFromSeq(sessionId, pump);
        if (!sub) return null;
        // 当单次 HTTP 请求断开（如前端切换会话），仅退订事件流，后台 Agent 执行绝不中断
        return { unsubscribe: sub.unsubscribe, replayMode: sub.replayMode };
      },
      extraHeaders: {
        // TASK-054：协议版本头（增量重连/跨端协商的锚点）
        "x-vuagent-protocol-version": "1",
      },
    });
  });

  // 中止正在运行的会话轮次
  app.post("/api/chat/abort", async (c) => {
    const mismatch = negotiateProtocolOr426(c);
    if (mismatch) return mismatch;
    const body = await c.req.json().catch(() => ({}));
    const sessionId = body.sessionId;
    const ok = executionHub.abort(sessionId);
    return c.json({ success: ok });
  });

  app.post("/api/sessions/:id/abort", async (c) => {
    const mismatch = negotiateProtocolOr426(c);
    if (mismatch) return mismatch;
    const sessionId = c.req.param("id");
    const ok = executionHub.abort(sessionId);
    return c.json({ success: ok });
  });

  // 断点重连 / 切换回会话 / 页面刷新后重新连入会话事件流
  // TASK-090：消费 Last-Event-ID 头（SSE 标准重连寻址）或 ?fromSeq= 查询参数，
  // 按 seq 增量重放未读事件；缺口（缓冲淘汰）诚实回退全量并以 x-vuagent-replay: full 标注。
  app.get("/api/sessions/:id/stream", async (c) => {
    // TASK-101：协议版本协商（显式头且不兼容 → 426）
    const mismatch = negotiateProtocolOr426(c);
    if (mismatch) return mismatch;
    const sessionId = c.req.param("id");
    // fromSeq 解析前置（TASK-100 外置回放预检也需要）
    const lastEventId = Number.parseInt(c.req.header("Last-Event-ID") || "", 10);
    const fromQuery = Number.parseInt(c.req.query("fromSeq") || "", 10);
    const fromSeq = Number.isFinite(lastEventId) && lastEventId >= 0
      ? lastEventId
      : Number.isFinite(fromQuery) && fromQuery >= 0
        ? fromQuery
        : undefined;
    // i18n（Phase 3）：重连流 attach 失败（顶替）兜底文案按请求语言取词
    const t = resolveServerCopy(c.req.header("accept-language"));

    const activeRun = executionHub.getActiveRun(sessionId);
    if (!activeRun || activeRun.isDone) {
      // 缺陷修复（2026-12-25 用户实测：模型 429 快速失败轮 4.4s < console 空闲心跳 5s
      // → 轮次整个落在两次心跳之间，事件永久丢失，「分析中」挂显、错误不渲染）：
      // done run 的内存缓冲此前只有「fromSeq + 外置 eventLog」才回放，内存缓冲被路由
      // 无视——「抽干后 run 保留供重放」的语义没兑现。现在 done run 存在即走
      // subscribeFromSeq（自带 seq 寻址：console 心跳携带 lastSeq → 空回放 + [DONE]
      // 不重复入列；首挂无 fromSeq → 全量补看一次）。
      if (activeRun) {
        return createSSEResponse({
          signal: c.req.raw.signal,
          heartbeatMs: SSE_HEARTBEAT_MS,
          metrics: sseMetricsOf(metricsRegistry),
          attach: (pump) => {
            const sub = executionHub.subscribeFromSeq(sessionId, pump, fromSeq);
            if (!sub) {
              // aborted 抽干中：订阅面已断开，诚实空收尾（落库由后台抽干完成）
              pump("[DONE]");
              return { unsubscribe: () => {}, replayMode: "full" as const };
            }
            return { unsubscribe: sub.unsubscribe, replayMode: sub.replayMode };
          },
          extraHeaders: {
            "x-vuagent-protocol-version": "1",
            // 历史补看标注：客户端可据此区分「活跃直播」与「补看」
            "x-vuagent-history-only": "1",
          },
        });
      }
      // 服务重启后（无内存 run）：fromSeq + 外置 eventLog 增量/全量回放（TASK-100）
      const eventLog = executionHub.getEventLog();
      let buffered: HarnessStreamEvent[] = [];
      let replayMode: "full" | "partial" = "partial";
      if (eventLog && fromSeq !== undefined) {
        const { events, gap } = await eventLog.readAfter(sessionId, fromSeq);
        if (gap) {
          // 缺口（ring 裁剪/过期/seq 越界）：从 ring 头全量重放——不判 events.length，
          // fromSeq 越界而 ring 有事件时同样回退（否则仍会静默丢缓冲）
          const fromHead = await eventLog.readAfter(sessionId, 0);
          buffered = fromHead.events;
          replayMode = "full";
        } else {
          buffered = events;
        }
      }
      if (buffered.length === 0) {
        return c.json({ isRunning: false }, 200);
      }
      return createSSEResponse({
        signal: c.req.raw.signal,
        heartbeatMs: SSE_HEARTBEAT_MS,
        metrics: sseMetricsOf(metricsRegistry),
        attach: (pump) => {
          for (const event of buffered) pump(event as HarnessStreamEvent);
          pump("[DONE]");
          return { unsubscribe: () => {}, replayMode };
        },
        extraHeaders: {
          "x-vuagent-protocol-version": "1",
          // 历史补看标注：客户端可据此区分「活跃直播」与「中断后补看」
          "x-vuagent-history-only": "1",
        },
      });
    }

    return createSSEResponse({
      signal: c.req.raw.signal,
      heartbeatMs: SSE_HEARTBEAT_MS,
      metrics: sseMetricsOf(metricsRegistry),
      t,
      attach: (pump) => {
        const sub = executionHub.subscribeFromSeq(sessionId, pump, fromSeq);
        if (!sub) return null;
        return { unsubscribe: sub.unsubscribe, replayMode: sub.replayMode };
      },
      extraHeaders: {
        "x-vuagent-protocol-version": "1",
        // x-vuagent-replay 由 sse-response 按 subscribeFromSeq 的实际模式自动标注
      },
    });
  });

  // HITL 交互提交回调（同时支持 /api/action/:actionId 与 /api/actions/:actionId/approval 别名）
  const handleResolveAction = async (c: any) => {
    // TASK-101：协议版本协商——审批决策是交互面，新协议客户端不得在未协商端点
    // 上以不兼容语义提交（覆盖 chat/stream 之外的遗留面）
    const mismatch = negotiateProtocolOr426(c);
    if (mismatch) return mismatch;
    // i18n（Phase 3）：决策/补丁的拒绝与提示文案按请求语言取词
    const t = resolveServerCopy(c.req.header("accept-language"));
    const actionId = c.req.param("actionId");
    const payload = await c.req.json().catch(() => ({}));
    console.log(`[Vuagent Server] Resolving action [${actionId}], payload: ${sanitizeForLog(payload)}`);

    // TASK-089（契约 TASK-B）：信封解析——合法信封直通；无 kind 的旧审批形态
    // （{approved, reason, note}）兼容映射为 L1 submit 信封；无法识别 → 400（设计文档 §3/§8）
    let envelope: UIActionEnvelope;
    try {
      envelope = parseActionEnvelope(payload);
    } catch (err) {
      if (err instanceof UIActionParseError) {
        return c.json({ error: err.message, code: "ACTION_PAYLOAD_INVALID" }, 400);
      }
      throw err;
    }

    // patch（L3 增量编辑）不在信封解析后立即裁决——需先定位挂起组件的
    // interaction 声明（L3 → PatchStash 暂存 200 accepted；其余 422
    // PATCH_UNSUPPORTED），处理点见下方 toolName/interaction 解析之后。

    // 归一 ActionResponse：旧字段直通 + envelope 挂载 + approved 归一
    // （cancel → 不批准；submit 显式携带 approved 时以其为准；其余 submit 视为「继续」）
    //
    // TASK-091 键名归一（E2E 回归核对发现的不一致修复）：新旧客户端的文案键位置不同——
    // 新客户端信封 deny 的 note 只在 values 内（{kind:"submit", values:{approved:false, note}}），
    // 旧客户端 {approved, reason, note} 在顶层。统一回填 response 顶层（note 优先、reason 兜底），
    // 供摘要生成器（digestApprovalDecision）与审批卡回写路径一致消费。
    // 注意：reason 不从 note 反推——客户端倒计时触发的 deny 以 note="timeout" 作展示性标记，
    // 若回填 reason 会被摘要误分类为服务端超时裁决（超时的权威裁决在 ActionHub）。
    const payloadRecord = payload as Record<string, unknown>;
    const submitValues = envelope.kind === "submit" ? envelope.values : undefined;
    const derivedReason =
      typeof payloadRecord.reason === "string"
        ? payloadRecord.reason
        : typeof submitValues?.reason === "string"
        ? submitValues.reason
        : undefined;
    const derivedNote =
      typeof payloadRecord.note === "string"
        ? payloadRecord.note
        : typeof submitValues?.note === "string"
        ? submitValues.note
        : derivedReason;
    // TASK-092：信封形态载荷（带 kind）的 kind/values/meta 不再铺到 response 顶层——
    // 信封是唯一载体（response.envelope），原样铺开会在 secret 剥离后残留明文副本
    // （values 顶层层与 envelope.values 双份，前者未剥离即泄漏）。旧审批形态
    // （无 kind 的 {approved, reason, note}）保持顶层直通兼容。
    const { kind: _kind, values: _values, meta: _meta, ...envelopeFreePayload } = payloadRecord;
    const isEnvelopePayload = typeof payloadRecord.kind === "string";
    const response: Record<string, unknown> & { approved: boolean; envelope: UIActionEnvelope } = {
      ...(isEnvelopePayload ? envelopeFreePayload : payloadRecord),
      envelope,
      ...(derivedReason !== undefined ? { reason: derivedReason } : {}),
      ...(derivedNote !== undefined ? { note: derivedNote } : {}),
      approved:
        typeof payloadRecord.approved === "boolean"
          ? (payloadRecord.approved as boolean)
          : envelope.kind === "cancel"
          ? false
          : typeof envelope.values.approved === "boolean"
          ? envelope.values.approved
          : true,
    };

    // TASK-089：组件级边界校验——L2/L3 声明组件的 submit values 按 resultSchema
    // TypeBox Value.Check 校验（与 tool-registry 入参闸门同口径）；失败 422 + fieldErrors，
    // 不唤醒协程、不落账（§4.2：校验失败是前端重填的新输入，不是终态）。
    // toolName/args 来源：内存挂起优先，孤儿场景回落外置挂起记录（只读查询）。
    // TASK-092：resultSchema 可由 deriveResultSchema 按挂起 args 派生（ui_form：
    // fields → resultSchema，模型不允许自行声明，设计文档 §7）——路由与执行器
    // 共享 resolveInteractionResultSchema 解析口径。
    const suspendedInfo = actionHub.getSuspended(actionId);
    let toolName = suspendedInfo?.toolName;
    let suspendedArgs = suspendedInfo?.args;
    // L3 patch 的「仍挂起」判定源（Phase 3）：内存挂起命中即存活；无内存挂起时
    // 查外置挂起记录（Redis 形态），命中即存活——此标记必须在下方 prior 恢复
    // 之前取得：prior（已落账决策）恢复的 toolName 不代表挂起仍存活，
    // patch 不得据此接受增量（终态后的 patch 一律 PATCH_UNSUPPORTED）。
    const pendingLive = suspendedInfo !== undefined;
    let externalPendingFound = false;
    let externalPending: { instanceId?: string } | undefined;
    if (!toolName && actionPersist) {
      const pendingList = await actionPersist.listPending().catch(() => []);
      const pending = pendingList.find((a) => a.actionId === actionId);
      if (pending) {
        externalPendingFound = true;
        externalPending = pending;
        toolName = pending.toolName;
        suspendedArgs = pending.args;
      }
    }
    // 幂等消费（审查 Optional 修复：getDecision 此前只写不读）——孤儿决策落账后
    // 的重复 POST 直接返回已记录决策，不再走 fallbackScan 404 谎报「无此挂起」。
    // 前置查询原因（TASK-092）：送达/孤儿落账后挂起记录已清理，回放时 toolName 无从
    // 获知——决策落账随附 toolName/args（见下方 saveDecision），此处据此恢复组件上下文，
    // 保证 secret 剥离与幂等哈希对「落账后的同体重放」对称（否则剥离前后哈希必然漂移）。
    const prior = actionPersist
      ? await actionPersist.getDecision(actionId).catch(() => undefined)
      : undefined;
    if (!toolName && prior) {
      toolName = (prior as { toolName?: string }).toolName;
      suspendedArgs = (prior as { args?: Record<string, unknown> }).args;
    }
    // TASK-092（孤儿重放修复）：决策落账必须随附组件上下文（toolName/args）——
    // 落账后的同体重放依赖 prior 恢复交互组件身份：重派生 resultSchema → 校验 →
    // 重放确定性 secret 剥离（ref=actionId+field，同明文剥离结果逐字节一致）。
    // 若落账缺 toolName，重放会跳过剥离，明文哈希与已剥离落账哈希必然漂移，
    // 幂等契约（同体 200）被误判为异体 422（ACTION_PAYLOAD_MISMATCH）。
    if (toolName) {
      response.toolName = toolName;
      if (suspendedArgs !== undefined) response.args = suspendedArgs;
    }
    const interaction = toolName ? toolRegistry.get(toolName)?.interaction : undefined;
    const isFormInteraction = interaction?.level === "L2" || interaction?.level === "L3";
    const effectiveResultSchema =
      interaction && isFormInteraction
        ? resolveInteractionResultSchema(interaction, suspendedArgs)
        : undefined;

    // ==========================================
    // Phase 3（L3 patch 运行时，设计文档 §3 patch 语义 / §8 patch 风暴防护）
    // ==========================================
    // patch 只对「声明 L3 且挂起仍存活」的组件生效：增量值合并进 PatchStash
    // 后立即 200 accepted——**不唤醒协程、不落账决策、不触发幂等哈希**
    // （patch 不是决策，模型只在终态被唤醒一次，防增量编辑刷屏上下文）。
    // 其余情况（L2 表单 / L1 审批 / L0 / 非交互组件 / 挂起已终结）维持
    // 422 PATCH_UNSUPPORTED，避免客户端误以为增量值已生效。
    if (envelope.kind === "patch") {
      // 本地优先契约（local-first-interactions.md §5）：声明 edits-until-submit
      // 的组件，patch 通道在声明层面关闭——编辑增量由客户端本地镜像累积、
      // submit 终态一次全量回传。收到 patch 即接线错误，专用错误码把它挡在
      // 边界上（区别于 PATCH_UNSUPPORTED：后者是等级/挂起态不符，此处是
      // 契约声明拒绝——无论挂起是否存活，通道都不可用）。
      if (interaction?.local === "edits-until-submit") {
        return c.json(
          {
            success: false,
            error: t("s.server.patchLocalMode"),
            code: "PATCH_LOCAL_MODE",
          },
          422
        );
      }
      const pendingAlive = pendingLive || externalPendingFound;
      if (interaction?.level !== "L3" || !pendingAlive) {
        return c.json(
          {
            success: false,
            error: t("s.server.patchUnsupported"),
            code: "PATCH_UNSUPPORTED",
          },
          422
        );
      }
      // 多副本归属闸门（评审 R2，与孤儿 submit 路径同口径）：patch 被负载均衡到
      // 非持有副本时若照常 200 accepted，增量只进本副本 stash——持有副本唤醒
      // 合并时看不到，用户编辑静默丢失。诚实拒绝（409）让客户端重试路由。
      if (!pendingLive && externalPendingFound) {
        const ownerInstanceId = (externalPending as { instanceId?: string } | undefined)?.instanceId;
        if (ownerInstanceId && ownerInstanceId !== instanceId) {
          return c.json(
            {
              success: false,
              delivered: false,
              code: "PENDING_OWNED_BY_OTHER_INSTANCE",
              note: t("s.server.patchOwnedByOtherInstance", { instanceId: ownerInstanceId }),
            },
            409
          );
        }
      }
      // 增量值边界校验（与 submit 同口径）：按 resultSchema 校验 patch.values，
      // 失败 422 + fieldErrors——不暂存、不唤醒（§4.2：校验失败是前端重填的新输入）
      const patchValidation = validateEnvelopeValues(envelope, {
        ...interaction,
        resultSchema: effectiveResultSchema,
      });
      if (!patchValidation.ok) {
        return c.json(
          {
            success: false,
            error: t("s.server.patchValuesInvalid"),
            code: "ENVELOPE_VALUES_INVALID",
            fieldErrors: patchValidation.fieldErrors,
          },
          422
        );
      }
      const patchKeys = patchStash.merge(actionId, envelope.values);
      return c.json({ success: true, accepted: true, patchKeys }, 200);
    }

    // L3 submit 合并（设计文档 §3 patch 语义的终态收口）：最终 values =
    // { ...stash.values, ...submit.values }（submit 覆盖同名键）——合并值
    // 过 resultSchema 校验、进摘要生成与落账信封；meta.editedFields 保持
    // 提交侧原值（只描述用户显式改动，不因合并扩大）。无暂存时合并值
    // 逐字节等于 submit 原值（纯展示语义路径不受影响）。终态后 stash 由
    // ActionHub 终态钩子 / 孤儿落账路径清理。
    if (envelope.kind === "submit" && interaction?.level === "L3") {
      // 合并源三级回退（评审 C-1 修复）：终态钩子会清空 stash——相同体重放时
      // 必须用落账时随决策持久化的 patchBase 重算合并，否则重算结果 = 裸 submit 值，
      // 与落账的合并信封哈希必然漂移，合法重放被误判 422 ACTION_PAYLOAD_MISMATCH
      const stashed =
        patchStash.get(actionId)?.values ??
        (prior as { patchBase?: Record<string, unknown> } | undefined)?.patchBase ??
        {};
      envelope = { ...envelope, values: { ...stashed, ...envelope.values } };
      response.envelope = envelope;
      // 合并基准随决策落账：同体重放的幂等重算依赖（仅 stash 非空时需要；
      // 空 stash 的合并值逐字节等于 submit 原值，天然对称）
      if (Object.keys(stashed).length > 0) response.patchBase = stashed;
    }

    if (envelope.kind === "submit" && isFormInteraction) {
      const validation = validateEnvelopeValues(envelope, {
        ...interaction,
        resultSchema: effectiveResultSchema,
      });
      if (!validation.ok) {
        return c.json(
          {
            success: false,
            error: t("s.server.submitValuesInvalid"),
            code: "ENVELOPE_VALUES_INVALID",
            fieldErrors: validation.fieldErrors,
          },
          422
        );
      }

      // TASK-092（设计文档 §5 敏感值通道）：校验通过后、唤醒/落账之前，
      // secret 字段值从 envelope.values 剥离——真实值入 secret store（宿主注入点），
      // 原位替换为 { ref, masked } 占位。此后摘要/附录、幂等哈希、决策落账、
      // 轨迹台账与会话卡片四处只见占位不见明文。
      // ref 按 actionId+field 确定性推导：同键重放剥离结果逐字节一致，
      // 幂等契约（同体 200 / 异体 422）不受剥离影响。
      const stripped = await stripSecretFieldValues(
        envelope.kind === "submit" ? envelope.values : {},
        effectiveResultSchema,
        secretStore,
        { actionId, sessionId: suspendedInfo?.sessionId }
      );
      if (stripped.stripped.length > 0 && envelope.kind === "submit") {
        envelope = { ...envelope, values: stripped.values };
        response.envelope = envelope;
      }
    }

    // TASK-089 升格为契约（设计文档 §3「幂等键 = actionId」）：同键异体 422——
    // 比较规范化信封哈希，与已落账决策不一致时拒绝处理（防误重试覆盖）。
    if (prior) {
        const priorHash = decisionPayloadHash(prior);
        // 无法判定（更早期无信封数据）时回落旧幂等行为，不误伤合法重试
        if (priorHash !== undefined && priorHash !== hashEnvelope(envelope)) {
          return c.json(
            {
              success: false,
              delivered: false,
              error: t("s.server.actionPayloadMismatch"),
              code: "ACTION_PAYLOAD_MISMATCH",
            },
            422
          );
        }
        return c.json({
          success: true,
          delivered: false,
          prior,
          note: t("s.server.actionDuplicateSubmit"),
        });
    }

    // TASK-005：命中挂起索引时按 sessionId 直达目标会话，免除全库 O(N) 扫描
    const indexedSessionId = actionHub.getSessionIdForAction(actionId);
    const ok = actionHub.resolveAction(actionId, response);

    // M5 自主权阶梯（sandbox-hardfloor-plan §8）：用户选「本会话总是允许」（scope=session）
    // 时写会话级 allowlist——只对工具审批闸生效，且**服务端复判硬底线**：
    // 即使客户端伪造 scope=session，危险命令也不会进白名单（纵深防御，UI 不给入口
    // 是第二道防线而非唯一防线）。写入失败不影响本次决策送达（fail-open 于存储）。
    if (
      ok &&
      response.approved &&
      envelope.kind === "submit" &&
      envelope.values.scope === "session" &&
      suspendedInfo?.toolName &&
      suspendedInfo.sessionId
    ) {
      const floorHit = evaluateHardFloor(suspendedInfo.toolName, suspendedInfo.args ?? {});
      // 只对「执行类工具」生效：声明了 interaction 的 UI 契约工具（ui_approval_card /
      // ui_form …）的挂起是展示/收集语义，写白名单无意义——也防模型用伪造的 toolName
      // 把自己的卡片塞进白名单（评审 O1）
      const gatedTool = toolRegistry.get(suspendedInfo.toolName);
      const allowlistable = gatedTool !== undefined && gatedTool.interaction === undefined;
      if (!floorHit && allowlistable) {
        await sessionRepo
          .addApprovalAllowlistEntry(suspendedInfo.sessionId, suspendedInfo.toolName)
          .catch(() => {});
      } else {
        eventSink.emit({
          type: "warn",
          at: Date.now(),
          code: "ALLOWLIST_REJECTED",
          detail: floorHit
            ? `拒绝将硬底线工具加入会话白名单：${suspendedInfo.toolName}（${floorHit.reason}）`
            : `拒绝将非执行类工具加入会话白名单：${suspendedInfo.toolName}`,
        });
      }
    }

    // TASK-091：送达路径同步落账决策（Redis 形态，24h TTL）——幂等契约化
    // （设计文档 §3「幂等键 = actionId」）覆盖送达场景：重复同体 POST 返回已落账决策
    // （200 delivered:false，不重复处理），异体重放 422 ACTION_PAYLOAD_MISMATCH；
    // 此前仅孤儿路径落账，送达后的重复提交会回落兜底扫描并 404 谎报「无此挂起」。
    if (ok && actionPersist) {
      await actionPersist.saveDecision(actionId, response).catch(() => {});
    }

    // TASK-100：孤儿挂起（Redis 形态下进程重启后到达的决策）——等待协程已随进程
    // 消失，唤醒不可能；诚实语义 = 决策落账（防重复处理）+ 审批卡回写，delivered:false。
    // 两道防谎报闸门（审查 Required/Optional 修复）：
    // ① 本副本活挂起复查：正常 resolve 的 fire-and-forget 删除落盘前的重复 POST
    //    不再误判孤儿（毫秒级竞态窗口）；
    // ② 多副本归属校验：挂起记录携带发起副本 instanceId，非本实例持有时不落孤儿账
    //    （决策 POST 被负载均衡到其他副本时，原协程仍在等待——伪造「已随重启中断」
    //    会丢失人的真实决策），返回 409 让客户端重试/由持有副本处理。
    let orphanSessionId: string | undefined;
    let orphanFound = false;
    if (!ok && actionPersist) {
      const liveHere = (actionHub as { hasPending?: (id: string) => boolean }).hasPending?.(actionId) ?? false;
      const pendingList = await actionPersist.listPending().catch(() => []);
      const orphan = pendingList.find((a) => a.actionId === actionId);
      const ownerInstanceId = (orphan as { instanceId?: string } | undefined)?.instanceId;
      if (orphan && !liveHere) {
        if (ownerInstanceId && ownerInstanceId !== instanceId) {
          return c.json(
            {
              success: false,
              delivered: false,
              code: "PENDING_OWNED_BY_OTHER_INSTANCE",
              note: t("s.server.decisionOwnedByOtherInstance", { instanceId: ownerInstanceId }),
            },
            409
          );
        }
        orphanFound = true;
        orphanSessionId = orphan.sessionId;
        await actionPersist.saveDecision(actionId, response).catch(() => {});
        await actionPersist.deletePending(actionId).catch(() => {});
        // Phase 3：孤儿落账即终态——清理 L3 patch 暂存（此路径无活挂起，
        // ActionHub 终态钩子不会触发，须显式清理）
        patchStash.delete(actionId);
      }
    }

    // 同步更新数据库中历史会话的审批卡片状态，保证切换会话或刷新后状态依然保持
    const updateSessionCards = async (sessionId: string): Promise<void> => {
      const sess = await sessionRepo.get(sessionId);
      if (!sess) return;
      let modified = false;
      for (const turn of sess.turns) {
        if (!turn.cards) continue;
        for (const card of turn.cards) {
          if (card.type === "approval" && card.data?.actionId === actionId) {
            card.data.status = response.approved ? "approved" : "denied";
            // TASK-091：与执行器审批卡回写同口径（note 优先、reason 兜底）——
            // 此前为 reason 优先，与 tool-step-executor 的 note || reason 不一致
            card.data.reason = (response.note as string | undefined) || (response.reason as string | undefined);
            modified = true;
          }
          // L2/L3 交互卡持久化回写：唤醒后收敛为 done/cancelled，兼容旧库无 interactionLevel 的 ui_form 卡
          if (
            card.type === "ui" &&
            card.data?.actionId === actionId &&
            (card.data?.interactionLevel === "L2" ||
              card.data?.interactionLevel === "L3" ||
              card.data?.component === "ui_form")
          ) {
            card.data.status = envelope.kind === "cancel" ? "cancelled" : "done";
            modified = true;
          }
        }
      }
      if (modified) {
        // TASK-092：轮次已拆行存储——走全量回写兼容通道
        await sessionRepo.replaceTurns(sess.id, sess.turns);
      }
    };

    const fallbackScan = !indexedSessionId && !orphanFound;
    try {
      if (indexedSessionId) {
        await updateSessionCards(indexedSessionId);
      } else if (orphanSessionId) {
        await updateSessionCards(orphanSessionId);
      } else if (fallbackScan) {
        // 兜底：无索引信息（如进程重启后遗留的 actionId）退回全库扫描
        const allSessions = await sessionRepo.list();
        for (const sess of allSessions) {
          await updateSessionCards(sess.id);
        }
      }
    } catch (e) {
      console.warn("更新会话卡片审批持久化状态失败:", e);
    }

    if (!ok && orphanFound) {
      return c.json({
        success: true,
        delivered: false,
        note: t("s.server.decisionRecordedAfterRestart"),
      });
    }

    // 并发窗口闭合（评审 N-9）：送达 saveDecision 与 resolveAction 之间被 await
    // 让出时，并发同体重复 POST 可能走到此处（!ok 且非孤儿）——重读一次 prior，
    // 命中则幂等返回而非 404 谎报「无此挂起」
    if (!ok && actionPersist) {
      const priorRetry = await actionPersist.getDecision(actionId).catch(() => undefined);
      if (priorRetry) {
        return c.json({
          success: true,
          delivered: false,
          prior: priorRetry,
          note: t("s.server.decisionConcurrentDuplicate"),
        });
      }
    }
    return c.json({ success: ok }, ok ? 200 : 404);
  };

  app.post("/api/action/:actionId", handleResolveAction);
  app.post("/api/actions/:actionId/approval", handleResolveAction);

  // 查询当前挂起的动作列表
  // TASK-100：Redis 形态合并外置挂起（进程重启后仍可见；去重 + 过期剔除）
  app.get("/api/action/suspended", async (c) => {
    const inMemory = actionHub.listSuspended();
    if (!actionPersist) return c.json(inMemory);
    const persisted = await actionPersist.listPending().catch(() => []);
    const inMemoryIds = new Set(inMemory.map((a) => a.actionId));
    const now = Date.now();
    const orphans = persisted.filter(
      (a) => !inMemoryIds.has(a.actionId) && a.expiresAt > now
    );
    return c.json([...inMemory, ...orphans]);
  });

  // ===== Envoy missions 观测/操作面（envoy-orchestration-p1-design.md §3）=====
  // 跨库只读 missions.db + supervisor 操作；错误码映射 404/409/400
  const envoyDb = () => missionSupervisor.getMissionDb();
  const envoyErrorStatus = (err: unknown): 400 | 404 | 409 | null => {
    if (!(err instanceof MissionSupervisorError)) return null;
    if (err.code === "MISSION_NOT_FOUND") return 404;
    if (err.code === "INVALID_STATE") return 409;
    return 400;
  };

  app.get("/api/envoy/missions", async (c) => {
    const parentSessionId = c.req.query("parentSessionId");
    const rows = await listEnvoyMissions(envoyDb());
    const enriched = rows.map((row) => {
      const live = missionSupervisor.get(row.id);
      const status = live?.status ?? (typeof row.status === "string" ? row.status : "running");
      const pendingAnswer = live ? live.escalations.some((e) => !e.resolved) : false;
      return { ...row, status, pendingAnswer };
    });
    const filtered = parentSessionId
      ? enriched.filter((r) => r.lineage?.parentSessionId === parentSessionId)
      : enriched;
    const counts = {
      running: filtered.filter((r) => r.status === "running" && !r.pendingAnswer).length,
      pendingAnswer: filtered.filter((r) => r.pendingAnswer).length,
      paused: filtered.filter((r) => r.status === "paused").length,
      terminal: filtered.filter(
        (r) => !["running", "paused"].includes(String(r.status))
      ).length,
    };
    return c.json({ missions: filtered, counts });
  });

  app.get("/api/envoy/missions/:id", async (c) => {
    const detail = await getEnvoyMissionDetail(envoyDb(), c.req.param("id"));
    if (!detail) return c.json({ error: "Mission not found", code: "MISSION_NOT_FOUND" }, 404);
    const live = missionSupervisor.get(detail.mission.id);
    const mission = {
      ...detail.mission,
      status: live?.status ?? detail.mission.status,
      pendingAnswer: live ? live.escalations.some((e) => !e.resolved) : false,
      // 诊断面：子进程崩溃/秒退时 stderr 尾巴随详情透出（观测面排障）
      ...(live?.exitError?.trim() ? { stderrTail: live.exitError.slice(-800) } : {}),
      ...(live ? { escalations: live.escalations } : {}),
    };
    return c.json({ mission, turns: detail.turns });
  });

  // 完整回放：GET /api/sessions/:id 同形状，数据源换 missions.db（envoy 平面库）
  /**
   * 特使事件流（实时详情）：NDJSON 增量——回放缓冲 + 实时订阅；
   * 终态后补 [DONE] 标记并关闭。用于详情页实时展示子进程 stdout 事件。
   */
  app.get("/api/envoy/missions/:id/stream", async (c) => {
    const missionId = c.req.param("id");
    const mission = await envoyDb().get(MISSIONS_COLLECTION, missionId);
    if (!mission) return c.json({ error: "Mission not found", code: "MISSION_NOT_FOUND" }, 404);

    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      start(controller) {
        // 幂等收尾：[DONE]/abort 竞态下重复 close/重复 enqueue 会 throw TypeError（uncaught）
        let unsubscribe: (() => void) | null = null;
        let closed = false;
        const closeOnce = () => {
          if (closed) return;
          closed = true;
          try { controller.close(); } catch { /* 已关闭 */ }
        };
        const stop = () => { try { unsubscribe?.(); } catch { /* noop */ } };
        unsubscribe = missionSupervisor.subscribeMissionEvents(missionId, (event) => {
          if (event && typeof event === "object" && (event as { type?: string }).type === "[DONE]") {
            controller.enqueue(encoder.encode("data: [DONE]\n\n"));
            closeOnce();
            return;
          }
          try {
            controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
          } catch {
            // 流已关闭（客户端断开竞态）：停订即可，不再投递
            stop();
          }
        });
        if (!unsubscribe) {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: "error", message: "Mission not found" })}\n\n`));
          closeOnce();
          return;
        }
        c.req.raw.signal.addEventListener("abort", () => {
          stop();
          closeOnce();
        });
      },
    });
    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      },
    });
  });

  app.get("/api/envoy/missions/:id/replay", async (c) => {
    const mission = await envoyDb().get(MISSIONS_COLLECTION, c.req.param("id"));
    if (!mission) return c.json({ error: "Mission not found", code: "MISSION_NOT_FOUND" }, 404);
    const sessionId = (mission as { sessionId?: string }).sessionId;
    if (!sessionId) return c.json({ error: "Mission has no session", code: "NO_SESSION" }, 409);
    const session = await getEnvoySessionReplay(envoyDb(), sessionId);
    if (!session) return c.json({ error: "Session not found", code: "SESSION_NOT_FOUND" }, 404);
    return c.json({ ...session, isRunning: false });
  });

  for (const op of ["pause", "resume", "cancel"] as const) {
    app.post(`/api/envoy/missions/:id/${op}`, async (c) => {
      try {
        if (op === "pause") missionSupervisor.pause(c.req.param("id"));
        else if (op === "resume") missionSupervisor.resume(c.req.param("id"));
        else missionSupervisor.cancel(c.req.param("id"));
        return c.json({ ok: true });
      } catch (err) {
        const status = envoyErrorStatus(err);
        if (status === null) throw err;
        return c.json({ error: (err as Error).message, code: (err as MissionSupervisorError).code }, status);
      }
    });
  }

  app.delete("/api/envoy/missions/:id", async (c) => {
    try {
      await missionSupervisor.delete(c.req.param("id"));
      return c.json({ ok: true });
    } catch (err) {
      const status = envoyErrorStatus(err);
      if (status === null) throw err;
      return c.json({ error: (err as Error).message, code: (err as MissionSupervisorError).code }, status);
    }
  });

  // TASK-052 成本台账查询出口：滚动窗口累计与按模型聚合（TASK-075 起由前端用量面板消费）
  // 两种窗口形态：windowMs（滚动至此刻）或 since+until（自定义日期区间，毫秒时间戳，[since, until)）
  app.get("/api/finops/summary", async (c) => {
    const sinceQ = Number(c.req.query("since"));
    const untilQ = Number(c.req.query("until"));
    const hasRange =
      Number.isFinite(sinceQ) && Number.isFinite(untilQ) && sinceQ > 0 && untilQ > sinceQ;

    if (hasRange) {
      const [usage, byModel] = await Promise.all([
        costRepo.sumWindowBetween(sinceQ, untilQ),
        costRepo.sumWindowByModelBetween(sinceQ, untilQ),
      ]);
      return c.json({ windowMs: untilQ - sinceQ, since: sinceQ, until: untilQ, ...usage, byModel });
    }

    // TASK-084：滚动窗口钳制与 by-session / clampCostWindow 同口径（[1min, 30d]），
    // 补上界——此前无限大窗口会让全表明细扫描失去时间过滤
    const raw = Number(c.req.query("windowMs"));
    const windowMs =
      Number.isFinite(raw) && raw > 0
        ? Math.min(Math.max(Math.floor(raw), 60_000), 30 * 24 * 3_600_000)
        : 86_400_000;
    const [usage, byModel] = await Promise.all([
      costRepo.sumWindow(windowMs),
      costRepo.sumWindowByModel(windowMs),
    ]);
    return c.json({ windowMs, ...usage, byModel });
  });

  // 工作区接口
  app.get("/api/workspaces", async (c) => {
    const list = await workspaceRepo.list();
    return c.json(list);
  });

  app.post("/api/workspaces", async (c) => {
    // TASK-086：body 直通曾让任意 rootPath 迁移 fs/bash 沙箱——白名单 + 绝对路径
    // + 可选 VUAGENT_WORKSPACE_ROOTS 前缀白名单（沙箱边界闸门）
    const body = await c.req.json().catch(() => null);
    const guard = validateCreateWorkspaceBody(body, process.env, resolveServerCopy(c.req.header("accept-language")));
    if (!guard.ok) return c.json({ error: guard.error }, 400);
    // 实体 permission 为必填而 API 层保持可选（存量语义：未传由仓储落 undefined），
    // 校验器已枚举把关，此处受控断言
    // 目录去重：同一路径（path.resolve 规范化后相等）已注册过工作区时返回既有实体
    //（200），不重复建卡——幂等创建，前端按返回 id 选中
    const duplicateRootPath = path.resolve(guard.value.rootPath);
    const duplicate = (await workspaceRepo.list()).find(
      (w) => path.resolve(w.rootPath) === duplicateRootPath,
    );
    if (duplicate) return c.json(duplicate, 200);
    const ws = await workspaceRepo.create(guard.value as Parameters<typeof workspaceRepo.create>[0]);
    return c.json(ws, 201);
  });

  app.delete("/api/workspaces/:id", async (c) => {
    const id = c.req.param("id");
    const ok = await workspaceRepo.delete(id);
    return c.json({ success: ok }, ok ? 200 : 404);
  });

  // 工作区文件树（只读、有界：深度 4 / 节点 2000，忽略 node_modules/.git 等目录），
  // 供控制台右栏 VaFileTree 展示当前工作区目录结构
  app.get("/api/workspaces/:id/files", async (c) => {
    const ws = await workspaceRepo.get(c.req.param("id"));
    if (!ws) return c.json({ error: "workspace not found" }, 404);
    try {
      const result = await buildFileTree(ws.rootPath);
      return c.json({ root: ws.rootPath, ...result });
    } catch (e) {
      // TASK-089：目录错误详情进服务端日志，响应侧通用信封（500 不外泄内部路径细节）
      return serverError(c, "WORKSPACE_FILES_READ_FAILED", e);
    }
  });

  // 文件内容查看（只读预览）：path 为工作区相对路径。安全链（越界/软链逃逸/dot 段/
  // 敏感目录拒绝）与格式分类（image/markdown/text/binary，按 NUL 嗅探 + 扩展名）
  // 见 readWorkspaceFile；文本超 512KB 截断标记 truncated，图片 base64，二进制不回内容。
  // unsupported 返回 200 + supported:false（对齐 git-file-diff 同族模式）——
  // 客户端 httpGet 会把非 2xx 折叠为 null，400 会让前端丢失 reason
  app.get("/api/workspaces/:id/file-content", async (c) => {
    const ws = await workspaceRepo.get(c.req.param("id"));
    if (!ws) return c.json({ error: "workspace not found" }, 404);
    const relPath = c.req.query("path") ?? "";
    const result = await readWorkspaceFile(ws.rootPath, relPath);
    return c.json({ root: ws.rootPath, ...result });
  });

  // 文件下载（attachment）：同安全链 + 20MB 封顶。二进制/图片/超大文件的查看兜底出口
  app.get("/api/workspaces/:id/file-download", async (c) => {
    const ws = await workspaceRepo.get(c.req.param("id"));
    if (!ws) return c.json({ error: "workspace not found" }, 404);
    const relPath = c.req.query("path") ?? "";
    const checked = await resolveWorkspaceFileDownload(ws.rootPath, relPath);
    if ("error" in checked) {
      return c.json({ root: ws.rootPath, supported: false, reason: checked.error }, 400);
    }
    const buf = await fsPromises.readFile(checked.real);
    const filename = relPath.slice(relPath.lastIndexOf("/") + 1) || "download";
    // RFC 5987：非 ASCII 文件名走 filename*（ASCII 名两个都会带）
    c.header("Content-Type", "application/octet-stream");
    c.header("Content-Length", String(buf.length));
    c.header("Content-Disposition", `attachment; filename="${encodeURIComponent(filename)}"; filename*=UTF-8''${encodeURIComponent(filename)}`);
    return c.body(buf);
  });

  // 工作区 git 状态（只读）：porcelain 解析 + 优雅降级，供控制台右栏 Git tab
  app.get("/api/workspaces/:id/git-status", async (c) => {
    const ws = await workspaceRepo.get(c.req.param("id"));
    if (!ws) return c.json({ error: "workspace not found" }, 404);
    const result = await readGitStatus(ws.rootPath);
    return c.json({ root: ws.rootPath, ...result });
  });

  // 提交历史（只读 git log，最近 100 条；非仓库/git 缺失优雅降级 supported:false）
  app.get("/api/workspaces/:id/git-log", async (c) => {
    const ws = await workspaceRepo.get(c.req.param("id"));
    if (!ws) return c.json({ error: "workspace not found" }, 404);
    const result = await readGitLog(ws.rootPath);
    return c.json({ root: ws.rootPath, ...result });
  });

  // 单文件新旧版本（HEAD vs 工作区，只读）：Git tab 点击变更文件的 diff 弹窗数据源。
  // path 为仓库内相对路径（服务端做越界/NUL 校验），二进制或超限时 binary=true
  app.get("/api/workspaces/:id/git-file-diff", async (c) => {
    const ws = await workspaceRepo.get(c.req.param("id"));
    if (!ws) return c.json({ error: "workspace not found" }, 404);
    const relPath = c.req.query("path") ?? "";
    const result = await readGitFileDiff(ws.rootPath, relPath);
    return c.json({ root: ws.rootPath, path: relPath, ...result });
  });

  /* ---------------- 工作区终端（node-pty + SSE，右栏终端 tab） ---------------- */

  // 在工作区根目录创建 PTY 终端（shell/argv 固定，cwd 锁定 rootPath）
  app.post("/api/workspaces/:id/terminal", async (c) => {
    const ws = await workspaceRepo.get(c.req.param("id"));
    if (!ws) return c.json({ error: "workspace not found" }, 404);
    const body = await c.req.json<{ cols?: number; rows?: number }>().catch(() => ({}) as { cols?: number; rows?: number });
    try {
      const id = terminalHub.create(ws.id, ws.rootPath, body.cols, body.rows);
      return c.json({ id, workspaceId: ws.id }, 201);
    } catch (e) {
      // 上限（409 语义）/ 启动失败（500 信封）
      // 上限 → 409（类型化错误，不做 message 字符串匹配）；其余 → 500 信封
      if (e instanceof TerminalLimitError) {
        return c.json({ error: e.message, code: e.code }, 409);
      }
      const t = resolveServerCopy(c.req.header("accept-language"));
      const message = e instanceof Error ? e.message : t("s.server.terminalSpawnFailed");
      return c.json({ error: message, code: "TERMINAL_SPAWN_FAILED" }, 500);
    }
  });

  // 终端输出流（SSE）：先回放环形缓冲，再实况推送；数据帧为 UTF-8 的 base64
  // （SSE 是文本协议，base64 保证任意字节安全）；pty 退出时下发 event:exit
  app.get("/api/terminals/:id/output", (c) => {
    const id = c.req.param("id");
    if (!terminalHub.snapshot(id)) return c.json({ error: "terminal not found" }, 404);

    const encoder = new TextEncoder();
    let heartbeat: ReturnType<typeof setInterval> | null = null;
    let unsubscribe: (() => void) | null = null;

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const send = (text: string) => {
          try {
            controller.enqueue(encoder.encode(text));
          } catch {
            /* 流已关：静默 */
          }
        };
        const dataFrame = (chunk: string) =>
          send(`data: ${Buffer.from(chunk, "utf8").toString("base64")}\n\n`);

        // 订阅实况 → 回放缓冲 → 补退出态：同步完成，实况与回放无交错窗口
        const sub = terminalHub.subscribe(id, (chunk: string) => {
          if (chunk === "") {
            const code = terminalHub.snapshot(id)?.exitCode ?? null;
            send(`event: exit\ndata: ${JSON.stringify({ exitCode: code })}\n\n`);
          } else {
            dataFrame(chunk);
          }
        });
        unsubscribe = sub?.unsubscribe ?? null;
        if (sub) dataFrame(sub.replay);
        if (sub?.exited) send(`event: exit\ndata: ${JSON.stringify({ exitCode: sub.exitCode ?? null })}\n\n`);

        heartbeat = setInterval(() => send(": keepalive\n\n"), 15000);
        c.req.raw.signal.addEventListener("abort", () => {
          if (heartbeat) clearInterval(heartbeat);
          unsubscribe?.();
          try {
            controller.close();
          } catch {
            /* 已关：静默 */
          }
        });
      },
      cancel() {
        if (heartbeat) clearInterval(heartbeat);
        unsubscribe?.();
      },
    });

    return new Response(stream, {
      headers: {
        "content-type": "text/event-stream",
        "cache-control": "no-cache",
        connection: "keep-alive",
      },
    });
  });

  // 向终端写入（用户键入；xterm onData 逐段转发）
  app.post("/api/terminals/:id/input", async (c) => {
    const body = await c.req.json<{ data?: string }>().catch(() => null);
    if (!body || typeof body.data !== "string" || body.data.length > 8192) {
      return c.json(
        { error: resolveServerCopy(c.req.header("accept-language"))("s.server.terminalDataTooLong") },
        400
      );
    }
    const ok = terminalHub.write(c.req.param("id"), body.data);
    return c.json({ ok }, ok ? 200 : 404);
  });

  // 调整终端尺寸（xterm fit 后调用）
  app.post("/api/terminals/:id/resize", async (c) => {
    const body = await c.req.json<{ cols?: number; rows?: number }>().catch(() => null);
    if (!body || typeof body.cols !== "number" || typeof body.rows !== "number") {
      return c.json(
        { error: resolveServerCopy(c.req.header("accept-language"))("s.server.terminalSizeInvalid") },
        400
      );
    }
    const ok = terminalHub.resize(c.req.param("id"), body.cols, body.rows);
    return c.json({ ok }, ok ? 200 : 404);
  });

  // 关闭终端（tab 关闭 / 前端卸载）
  app.delete("/api/terminals/:id", (c) => {
    const ok = terminalHub.dispose(c.req.param("id"));
    return c.json({ ok }, ok ? 200 : 404);
  });

  /**
   * 调起操作系统原生文件夹选择器 → 直接创建工作区。
   *
   * 0.7.1 及更早：所有非零退出都回 500（用户点「取消」也是 500），前端于是降级成
   * 「手动输入路径」——用户看到的现象是「点新建工作区却要我手打路径」。现在三态分开：
   *   200 {cancelled:true}  用户取消（静默返回，不弹任何输入框）
   *   201 workspace         选中并创建
   *   409 PICKER_BUSY       已有一个选择框在等用户（避免叠框）
   *   503 PICKER_UNAVAILABLE 选择器不可用（附可执行 hint：装 zenity / 从图形终端启动）
   */
  app.post("/api/workspaces/pick-directory", async (c) => {
    const t = resolveServerCopy(c.req.header("accept-language"));
    if (pickerInFlight) {
      return c.json({ error: t("s.server.pickerBusy"), code: "PICKER_BUSY" }, 409);
    }
    pickerInFlight = true;
    try {
      const outcome = options.pickDirectory
        ? await options.pickDirectory()
        : await pickNativeDirectory({ t });
      if (outcome.status === "cancelled") {
        return c.json({ cancelled: true }, 200);
      }
      if (outcome.status === "unavailable") {
        console.warn(`[Vuagent Server] 原生文件夹选择器不可用：${sanitizeForLog(outcome.reason)}`);
        return c.json(
          { error: outcome.reason, code: "PICKER_UNAVAILABLE", hint: outcome.hint },
          503,
        );
      }

      const name = path.basename(outcome.path) || "workspace";
      // 目录去重：同一路径（path.resolve 规范化后相等）已注册过工作区时不再重复
      // 建卡——返回既有实体（200），前端按返回 id 选中即可。
      // 已知局限：resolve 不解析符号链接、不折叠大小写（macOS 大小写不敏感 fs 下
      // /a/Proj 与 /a/proj 视为不同目录）——以「字符串规范化路径」为身份语义
      const rootPath = path.resolve(outcome.path);
      const existing = (await workspaceRepo.list()).find(
        (w) => path.resolve(w.rootPath) === rootPath,
      );
      if (existing) return c.json(existing, 200);
      const ws = await workspaceRepo.create({
        name,
        rootPath: outcome.path,
        permission: "read-write",
      });
      return c.json(ws, 201);
    } catch (err: unknown) {
      // TASK-089：创建失败详情进服务端日志，响应侧通用信封
      return serverError(c, "PICK_DIRECTORY_FAILED", err);
    } finally {
      pickerInFlight = false;
    }
  });

  // 会话接口
  app.get("/api/sessions", async (c) => {
    const workspaceId = c.req.query("workspaceId");
    // TASK-093：列表瘦身——只读主文档元数据（不含 turns/checkpoints 全文档），
    // isRunning 由执行中心在途集合补齐（此前为加该字段全量装配每个会话的全部轮次）。
    // 轮次正文走 GET /api/sessions/:id 详情端点。
    const list = await sessionRepo.listMeta(
      workspaceId ? (s) => s.workspaceId === workspaceId : undefined
    );
    // 断裂4（TASK-167）：两个独立真值并列，不再合并进同一布尔——
    // isRunning = 主轮次在途（executionHub）；envoyAlive = 特使子进程存活/挂起（supervisor）。
    // 合并会让「特使在跑」伪装成「主 agent 在跑」，侧栏脉冲点失真。
    const enriched = list.map((s) => ({
      ...s,
      isRunning: executionHub.isRunning(s.id),
      envoyAlive: missionSupervisor.hasRunningMissionsForSession(s.id),
    }));
    return c.json(enriched);
  });

  app.post("/api/sessions", async (c) => {
    // TASK-086：白名单校验（workspaceId 必填；id/turns/status 等服务端属主字段不可由客户端指定）
    const body = await c.req.json().catch(() => null);
    const guard = validateCreateSessionBody(body, resolveServerCopy(c.req.header("accept-language")));
    if (!guard.ok) return c.json({ error: guard.error }, 400);
    // 模式校验（mode-profile-design.md §7）：必须存在且 selectable。通道约定
    // （steward-mode-design P1-b）：非 selectable 模式（steward）仅系统面（IM 通道）
    // 可建——请求须携带 x-vuagent-channel 头（防 console UI 误选的第一道闸；通道
    // 自身另有 IM 用户白名单 + 管理面开关两层）
    if (guard.value.modeId) {
      const mode = await modeRepo.get(guard.value.modeId).catch(() => null);
      if (!mode) return c.json({ error: `Mode [${guard.value.modeId}] not found` }, 400);
      if (mode.selectable === false && !c.req.header("x-vuagent-channel")) {
        return c.json({ error: `Mode [${guard.value.modeId}] is not selectable for sessions` }, 400);
      }
    }
    const sess = await sessionRepo.create(guard.value);
    return c.json(sess, 201);
  });

  app.patch("/api/sessions/:id", async (c) => {
    const id = c.req.param("id");
    // TASK-086：只能改元数据（title/status/pinned/archived/activeModelProfileId/permission/systemContext），
    // turns/workspaceId/compaction 等属主数据不在白名单
    const body = await c.req.json().catch(() => null);
    const guard = validateUpdateSessionBody(body, resolveServerCopy(c.req.header("accept-language")));
    if (!guard.ok) return c.json({ error: guard.error }, 400);
    // 模式切换校验（mode-profile-design.md §9.2/§9.3）：运行中拒绝（409）；
    // 目标模式必须存在且 selectable；显式 null/空 = 解绑回落全局（放行）
    if ("modeId" in guard.value && guard.value.modeId) {
      const existing = await sessionRepo.get(id);
      if (existing && executionHub.isRunning(id)) {
        return c.json({ error: "Cannot switch mode while a turn is running; stop the session first" }, 409);
      }
      const mode = await modeRepo.get(guard.value.modeId).catch(() => null);
      if (!mode) return c.json({ error: `Mode [${guard.value.modeId}] not found` }, 400);
      if (mode.selectable === false) {
        return c.json({ error: `Mode [${guard.value.modeId}] is not selectable for sessions` }, 400);
      }
    }
    // status 的存量事实值 "archived"（playground 归档切换）不在 SessionStatus 类型联合内，
    // 校验器已白名单把关，此处受控断言（见 http-body-guards.ts SESSION_STATUSES 注释）
    const updated = await sessionRepo.update(id, guard.value as Partial<SessionEntity>);
    if (!updated) return c.json({ error: "Session not found" }, 404);
    return c.json(updated);
  });

  app.get("/api/sessions/:id", async (c) => {
    const id = c.req.param("id");
    const session = await sessionRepo.get(id);
    if (!session) return c.json({ error: "Session not found" }, 404);
    const isRunning = executionHub.isRunning(session.id);
    const activeRun = executionHub.getActiveRun(session.id);
    return c.json({
      ...session,
      isRunning,
      // 断裂4（TASK-167）：特使存活独立真值（与列表端点同口径）
      envoyAlive: missionSupervisor.hasRunningMissionsForSession(session.id),
      activeRun: activeRun
        ? {
            turnId: activeRun.turnId,
            prompt: activeRun.prompt,
            startedAt: activeRun.startedAt,
          }
        : undefined,
    });
  });

  // W2 拆行存储：checkpoint 元数据列表（大对象不在此端点；详情走 checkpoints/:cpId）
  app.get("/api/sessions/:id/turns/:turnId/checkpoints", async (c) => {
    const sessionId = c.req.param("id");
    const turnId = c.req.param("turnId");
    const session = await sessionRepo.get(sessionId);
    if (!session) return c.json({ error: "Session not found" }, 404);

    const limit = Math.min(Math.max(Number(c.req.query("limit")) || 200, 1), 500);
    const offset = Math.max(Number(c.req.query("offset")) || 0, 0);
    const all = await checkpointsRepo.listMeta(sessionId, turnId);
    // 落库顺序倒序 = 最新在前（前端「最近步骤」视图主序）
    const page = all.slice().reverse().slice(offset, offset + limit);
    return c.json({ turnId, total: all.length, limit, offset, checkpoints: page });
  });

  // W2 拆行存储：单条 checkpoint；默认只元数据，?snapshot=1 才带 messagesSnapshot
  // （大对象显式取，避免列表/误链路背着几百 KB 的上下文投影跑）
  app.get("/api/sessions/:id/checkpoints/:cpId", async (c) => {
    const sessionId = c.req.param("id");
    const cpId = c.req.param("cpId");
    const session = await sessionRepo.get(sessionId);
    if (!session) return c.json({ error: "Session not found" }, 404);

    // cpId 全局唯一但键含 turnId：扫会话级元数据定位（meta 含 turnId），再点查完整实体
    const metas = await checkpointsRepo.listMeta(sessionId);
    const meta = metas.find((m) => m.id === cpId);
    if (!meta) return c.json({ error: "Checkpoint not found", code: "NOT_FOUND" }, 404);

    if (c.req.query("snapshot") !== "1") {
      return c.json({ ...meta });
    }
    const full = await checkpointsRepo.getById(sessionId, meta.turnId, cpId);
    return c.json(full ?? { ...meta });
  });

  app.delete("/api/sessions/:id", async (c) => {
    const id = c.req.param("id");
    const ok = await sessionRepo.delete(id);
    return c.json({ success: ok }, ok ? 200 : 404);
  });

  // TASK-008 手动压缩：把当前会话历史摘要化折叠（system + 摘要占位 + 最近 keepTokens 原始对话），
  // 上下文占用断崖回落；直接返回新占用（totalTokens/parts）供前端刷新仪表。
  // 与自动滑动窗口裁剪（ContextCompactor.compact，每步生效）互补，此处为用户显式干预入口。
  app.post("/api/sessions/:id/compact", async (c) => {
    const sessionId = c.req.param("id");
    const session = await sessionRepo.get(sessionId);
    if (!session) return c.json({ error: "Session not found" }, 404);

    // 执行中的会话压缩会与 ReAct 回环竞争上下文状态，拒绝并提示稍后再试
    const t = resolveServerCopy(c.req.header("accept-language"));
    if (executionHub.isRunning(sessionId)) {
      return c.json(
        { error: t("s.server.compressSessionRunning"), code: "SESSION_RUNNING" },
        409
      );
    }

    const body = await c.req.json().catch(() => ({}));
    const keepTokens =
      typeof body?.keepTokens === "number" && body.keepTokens >= 1000
        ? Math.floor(body.keepTokens)
        : undefined;

    // 1. 取会话最近 checkpoint 快照作为完整历史（取数口径与上下文审视端点同源）
    const latest = await resolveLatestSnapshot(checkpointsRepo, session);
    if (!latest) {
      return c.json({ error: t("s.server.compressNoHistory"), code: "NO_HISTORY" }, 400);
    }
    const snapshot: ChatMessage[] = latest.messages;
    const snapshotTurn: TurnEntity = latest.turn;
    const snapshotCp: CheckpointEntity | null = latest.checkpoint;
    const latestSplit = latest.fromSplit ? latest.checkpoint : null;

    const beforeTokens = compactor.estimateTokens(snapshot);
    const previousCompacted = session.compaction?.compactedTurnCount ?? 0;

    // 2. 摘要化折叠：保留 system + 摘要占位 + 最近 keepTokens 原始对话（sanitize 保证配对合法）
    const folded = compactor.manualCompact(snapshot, {
      keepTokens,
      previousCompactedTurns: previousCompacted,
    });

    // 历史不足以折叠（无新折叠轮次）：原占用返回，前端提示无需压缩
    if (folded.foldedTurnCount === 0) {
      return c.json({
        success: true,
        compacted: false,
        checkpointId: snapshotCp?.id,
        beforeTokens,
        afterTokens: beforeTokens,
        freed: 0,
        totalTokens: beforeTokens,
        parts: compactor.estimateParts(snapshot),
        compactedTurnCount: previousCompacted,
      });
    }

    const afterMessages = folded.messages;
    const afterTokens = compactor.estimateTokens(afterMessages);
    const parts = compactor.estimateParts(afterMessages);

    // 3. 落 compaction checkpoint（挂在最近带快照的轮次上，可追溯可回滚）
    const checkpointId = `cp-compact-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const compactCp: CheckpointEntity = {
      id: checkpointId,
      turnId: snapshotTurn.id,
      stepIndex: (snapshotCp?.stepIndex ?? 0) + 1,
      messagesSnapshot: sanitizeMessagesForCheckpoint(afterMessages),
      snapshotAt: Date.now(),
    };
    if (latestSplit) {
      // W2 拆行形态：快照 append 独立集合（同事务维护 turn meta），内存 turn 同步 meta
      await checkpointsRepo.appendCheckpoint(sessionId, snapshotTurn.id, compactCp);
      if (!Array.isArray(snapshotTurn.checkpoints)) snapshotTurn.checkpoints = [];
      snapshotTurn.checkpoints = [
        ...snapshotTurn.checkpoints.filter((m) => m.id !== checkpointId),
        toCheckpointMeta(compactCp),
      ];
      snapshotTurn.checkpointCount = snapshotTurn.checkpoints.length;
      snapshotTurn.checkpointsSplit = true;
    } else {
      // legacy/inline 形态：快照内联 turn 行（原口径）
      if (!Array.isArray(snapshotTurn.checkpoints)) {
        snapshotTurn.checkpoints = [];
      }
      (snapshotTurn.checkpoints as CheckpointEntity[]).push(compactCp);
    }

    // 4. 前端水合口径：selectSession 按「最后一个带 contextTokens 的 turn」恢复仪表，
    //    同步压缩后的占用，保证刷新页面后显示压缩后的值
    if (snapshotTurn.telemetry) {
      snapshotTurn.telemetry.contextTokens = afterTokens;
    } else {
      snapshotTurn.telemetry = { durationMs: 0, laneEventsCount: 0, contextTokens: afterTokens };
    }

    // 5. 持久化压缩元数据：下一轮 runTurn 重建历史时据此折叠轮次并注入摘要占位
    const compactionRecord = {
      compactedTurnCount: folded.totalCompactedTurns,
      summary: folded.summary,
      checkpointId,
      beforeTokens,
      afterTokens,
      compactedAt: Date.now(),
    };
    session.compaction = compactionRecord;
    // TASK-092：轮次已拆行存储——turns 变更（compaction checkpoint + 仪表水合值）走
    // 全量回写兼容通道；compaction 元数据走主文档 update
    await sessionRepo.replaceTurns(sessionId, session.turns);
    await sessionRepo.update(sessionId, { compaction: compactionRecord });

    return c.json({
      success: true,
      compacted: true,
      checkpointId,
      beforeTokens,
      afterTokens,
      freed: Math.max(0, beforeTokens - afterTokens),
      totalTokens: afterTokens,
      parts,
      compactedTurnCount: folded.totalCompactedTurns,
    });
  });

  /* ==========================================================================
     上下文审视（Context Inspector）：只读快照 + 明细按需拉
     组装逻辑在 core/context-material（三级取数），这里只做装配与错误映射。
     ========================================================================== */

  const contextMaterial = createContextMaterialBuilder({
    workspaceRepo,
    settingsRepo,
    toolConfigRepo,
    toolRegistry,
    skillRegistry,
    configResolver,
    compactor,
    executionHub,
    checkpointsRepo,
    // 工作区记忆（TASK-179）：审视面与实跑同源（快照 peek 优先，miss 自算 touch:false）
    memoryRepo,
    sessionMemoryDigest,
    // 模式：审视面与实跑同源（工具禁用集 / 技能引用面）
    modeDisabledTools: async (session) => (await modeOverlayOfSession(session)).disabledTools,
    modeRefs: async (session) => modeRefsOfSession(session),
  });

  /** workspace 缺失的统一出口（会话指向已删除的工作区） */
  const sendWorkspaceMissing = (c: { json: (b: unknown, s: 404) => Response }, sessionId: string) =>
    c.json({ error: `Workspace [${sessionId}] not found`, code: "WORKSPACE_MISSING" }, 404);

  app.get("/api/sessions/:id/context", async (c) => {
    const session = await sessionRepo.get(c.req.param("id"));
    if (!session) return c.json({ error: "Session not found" }, 404);
    const snapshot = await contextMaterial.fullSnapshot(session);
    if (!snapshot) return sendWorkspaceMissing(c, session.workspaceId);
    return c.json(snapshot);
  });

  app.get("/api/sessions/:id/context/system-prompt", async (c) => {
    const session = await sessionRepo.get(c.req.param("id"));
    if (!session) return c.json({ error: "Session not found" }, 404);
    const prompt = await contextMaterial.fullSystemPrompt(session);
    if (!prompt) return sendWorkspaceMissing(c, session.workspaceId);
    return c.json(prompt);
  });

  /**
   * 明细正文（按需拉）：列表只给 preview，点开才要全文——系统提示几十 KB、
   * 工具 schema 数 KB，一次性塞进列表会让首屏载荷与滚动都变差。
   * 按 id 前缀分级取数：system/tool 不读历史快照，history 才读（性能见设计文档 §12.6）。
   */
  app.get("/api/sessions/:id/context/items/:itemId", async (c) => {
    const session = await sessionRepo.get(c.req.param("id"));
    if (!session) return c.json({ error: "Session not found" }, 404);
    // 路径参数已由 Hono 解码一次，这里不再 decodeURIComponent（二次解码遇 "%" 会抛 URIError → 500）
    const itemId = c.req.param("itemId");
    const t = resolveServerCopy(c.req.header("accept-language"));

    if (itemId.startsWith("system:")) {
      const item = await contextMaterial.systemBlockItem(session, itemId.slice("system:".length));
      if (!item) return c.json({ error: t("s.server.contextItemNotFound", { itemId }), code: "ITEM_NOT_FOUND" }, 404);
      return c.json(item);
    }
    if (itemId.startsWith("tool:")) {
      const item = await contextMaterial.toolItem(session, itemId.slice("tool:".length));
      if (!item) return c.json({ error: t("s.server.contextToolNotVisible", { itemId }), code: "ITEM_NOT_FOUND" }, 404);
      return c.json(item);
    }
    if (itemId.startsWith("history:")) {
      const index = Number(itemId.slice("history:".length));
      const item =
        Number.isInteger(index) && index >= 0
          ? await contextMaterial.historyItem(session, index)
          : null;
      if (!item) return c.json({ error: t("s.server.historyItemNotFound", { itemId }), code: "ITEM_NOT_FOUND" }, 404);
      return c.json(item);
    }
    return c.json({ error: t("s.server.contextItemUnsupported", { itemId }), code: "ITEM_NOT_FOUND" }, 404);
  });

  // 供应商层（P0 模型设置重构）：端点/凭证在此存一份，1:N 挂载多个模型

  /**
   * 供应商入参白名单（**部分更新语义**：只返回 body 里实际出现的键）。
   *
   * 不能直接 {...body} 透传：createProvider 的签名允许传入 id，前端若传一个
   * 已存在的 id 就会静默覆盖另一个供应商（含其凭证）。
   *
   * 也不能用「未传字段填默认值」的做法：PATCH 只改 baseUrl 时会把 name 填成空串，
   * 等于顺手清空名称。所以这里只 pick 出现过的字段，由调用方决定新建时的默认值。
   */
  const pickProviderPatch = (body: Record<string, unknown>) => {
    const out: Record<string, unknown> = {};
    if ("name" in body) out.name = typeof body.name === "string" ? body.name.trim() : "";
    if ("provider" in body) out.provider = isProviderKind(body.provider) ? body.provider : "custom";
    if ("baseUrl" in body) {
      out.baseUrl = typeof body.baseUrl === "string" ? body.baseUrl.trim() || undefined : undefined;
    }
    if ("apiKey" in body) out.apiKey = typeof body.apiKey === "string" ? body.apiKey || undefined : undefined;
    if ("parameters" in body) {
      out.parameters =
        body.parameters && typeof body.parameters === "object"
          ? (body.parameters as Record<string, unknown>)
          : undefined;
    }
    return out;
  };

  /** 模型入参白名单（同理：不允许前端指定 id / 时间戳；providerId 由路径决定） */
  const pickModelPatch = (body: Record<string, unknown>) => {
    const out: Record<string, unknown> = {};
    if ("name" in body) out.name = typeof body.name === "string" ? body.name.trim() : "";
    if ("model" in body) out.model = typeof body.model === "string" ? body.model.trim() : "";
    // baseUrl/apiKey 仅在「旧路由改遗留内联配置」时可用；
    // 在供应商下建模型时由调用方显式丢弃，凭证始终继承 provider。
    if ("baseUrl" in body) {
      out.baseUrl = typeof body.baseUrl === "string" ? body.baseUrl.trim() || undefined : undefined;
    }
    if ("apiKey" in body) out.apiKey = typeof body.apiKey === "string" ? body.apiKey || undefined : undefined;
    if ("contextWindow" in body) {
      out.contextWindow = typeof body.contextWindow === "number" ? body.contextWindow : undefined;
    }
    if ("capabilities" in body) {
      out.capabilities =
        body.capabilities && typeof body.capabilities === "object"
          ? (body.capabilities as Record<string, unknown>)
          : undefined;
    }
    if ("parameters" in body) {
      out.parameters =
        body.parameters && typeof body.parameters === "object"
          ? (body.parameters as Record<string, unknown>)
          : undefined;
    }
    // 兼容旧前端：顶层 temperature 由 repository 归一到 parameters.temperature
    if ("temperature" in body) {
      out.temperature = typeof body.temperature === "number" ? body.temperature : undefined;
    }
    if ("isDefault" in body) out.isDefault = body.isDefault === true;
    return out;
  };

  /* ---------- 视觉通道入参校验（能力运行时 P2） ---------- */
  const MAX_TURN_IMAGES = 4;
  /** base64 字符数上限：解码后 ≈5MB（×3/4） */
  const MAX_IMAGE_BASE64_LENGTH = Math.ceil((5 * 1024 * 1024 * 3) / 4);
  const IMAGE_MEDIA_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);

  /** 结构校验：张数 / 大小 / 类型白名单；能力门禁在路由内按生效档案另行判断 */
  const pickTurnImages = (
    raw: unknown,
    t?: import("./locale/index.js").ServerCopyFn
  ): { images: TurnImageInput[] } | { error: string } => {
    const copy = t ?? resolveServerCopy(null);
    if (!Array.isArray(raw)) return { error: copy("s.server.imagesMustBeArray") };
    if (raw.length === 0) return { images: [] };
    if (raw.length > MAX_TURN_IMAGES) return { error: copy("s.server.imagesTooMany", { max: MAX_TURN_IMAGES }) };
    const images: TurnImageInput[] = [];
    for (const item of raw) {
      const o = (item ?? {}) as Record<string, unknown>;
      const name = typeof o.name === "string" ? o.name : "";
      const mediaType = typeof o.mediaType === "string" ? o.mediaType : "";
      const data = typeof o.data === "string" ? o.data : "";
      if (!IMAGE_MEDIA_TYPES.has(mediaType)) {
        return { error: copy("s.server.imageUnsupportedType", { type: mediaType || "(空)" }) };
      }
      if (!data) return { error: copy("s.server.imageMissingData", { name: name || mediaType }) };
      if (!/^[A-Za-z0-9+/]+={0,2}$/.test(data)) {
        return { error: copy("s.server.imageInvalidBase64", { name }) };
      }
      if (data.length > MAX_IMAGE_BASE64_LENGTH) return { error: copy("s.server.imageTooLarge", { name }) };
      images.push({ name, mediaType: mediaType as TurnImageInput["mediaType"], data });
    }
    return { images };
  };

  /** 附件元数据校验（TASK-050 回显）：只收 name/kind/size，其余字段丢弃，≤6 条 */
  const pickAttachmentMeta = (
    raw: unknown
  ): Array<{ name: string; kind: "image" | "file"; size: number }> | undefined => {
    if (!Array.isArray(raw) || raw.length === 0) return undefined;
    const out: Array<{ name: string; kind: "image" | "file"; size: number }> = [];
    for (const item of raw.slice(0, 6)) {
      const o = (item ?? {}) as Record<string, unknown>;
      const name = typeof o.name === "string" ? o.name.slice(0, 200) : "";
      const kind = o.kind === "image" ? "image" : "file";
      const size = typeof o.size === "number" && Number.isFinite(o.size) ? Math.max(0, Math.floor(o.size)) : 0;
      if (!name) continue;
      out.push({ name, kind, size });
    }
    return out.length > 0 ? out : undefined;
  };

  /** http(s) 判定收口至 core/http-body-guards.ts（TASK-086，模型/供应商共用） */

  /**
   * 500 收口（TASK-089）：err 详情进 NDJSON 带 requestId 供排查，响应侧只给
   * 通用信封——err.message 原样回传可能携带内部路径/密钥样字符串。
   */
  const serverError = (c: Context, code: string, err: unknown) => {
    const requestId = c.get("requestId");
    const msg = clipExternalError(err instanceof Error ? err.message : String(err));
    console.error(
      JSON.stringify({
        level: "error",
        code,
        requestId,
        message: msg,
        stack: err instanceof Error ? err.stack : undefined,
      })
    );
    return c.json(
      { error: resolveServerCopy(c.req.header("accept-language"))("s.server.internalError"), code, requestId },
      500
    );
  };

  app.get("/api/settings/providers", async (c) => {
    const providers = await settingsRepo.providers.listProviders();
    const models = await settingsRepo.listProfiles();
    return c.json(
      providers.map((p) => ({
        ...sanitizeProvider(p),
        models: models
          .filter((m) => m.providerId === p.id)
          .map((m) => sanitizeModelProfile(m)),
      }))
    );
  });

  app.post("/api/settings/providers", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const fields = pickProviderPatch(body);
    const t = resolveServerCopy(c.req.header("accept-language"));
    if (!fields.name) return c.json({ error: t("s.server.providerNameRequired") }, 400);
    if (typeof fields.baseUrl === "string" && !isHttpUrl(fields.baseUrl)) {
      return c.json({ error: t("s.server.providerBaseUrlHttpOnly") }, 400);
    }
    const provider = await settingsRepo.providers.createProvider({
      name: fields.name as string,
      provider: (fields.provider as ProviderKind) ?? "custom",
      baseUrl: fields.baseUrl as string | undefined,
      apiKey: fields.apiKey as string | undefined,
      parameters: fields.parameters as ProviderEntity["parameters"],
    });
    return c.json(sanitizeProvider(provider), 201);
  });

  app.patch("/api/settings/providers/:id", async (c) => {
    const id = c.req.param("id");
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const fields = pickProviderPatch(body);
    // 与 POST 同规：显式传了 name 就必须是非空字符串（防 number 等脏类型被
    // pick 归一成 "" 后静默清空名称）
    const t = resolveServerCopy(c.req.header("accept-language"));
    if ("name" in body && !fields.name) {
      return c.json({ error: t("s.server.providerNameRequired") }, 400);
    }
    if (typeof fields.baseUrl === "string" && !isHttpUrl(fields.baseUrl)) {
      return c.json({ error: t("s.server.providerBaseUrlHttpOnly") }, 400);
    }
    const updated = await settingsRepo.providers.updateProvider(id, fields);
    if (!updated) return c.json({ error: "Provider not found" }, 404);
    return c.json(sanitizeProvider(updated));
  });

  app.delete("/api/settings/providers/:id", async (c) => {
    const id = c.req.param("id");
    const cascade = c.req.query("cascade") === "true";
    const result = await settingsRepo.providers.deleteProvider(id, { cascade });
    if (!result.deleted) {
      if (result.reason === "not_found") return c.json({ error: "Provider not found" }, 404);
      const t = resolveServerCopy(c.req.header("accept-language"));
      // 仍挂着模型：提示前端确认后再带 cascade 重试，避免静默级联删除
      return c.json(
        {
          success: false,
          reason: result.reason,
          boundModels: result.boundModels,
          error: t("s.server.providerHasBoundModels", {
            count: String(result.boundModels ?? "若干"),
          }),
          code: "provider-has-bound-models",
        },
        409
      );
    }
    return c.json({ success: true, removedModels: result.removedModels });
  });

  /**
   * 在指定供应商下新增模型：provider 类型与端点一律取自供应商，
   * 前端无法借建模型绕过凭证归层（也避免同一 provider 下模型各自带 baseUrl 的漂移）。
   */
  app.post("/api/settings/providers/:id/models", async (c) => {
    const providerId = c.req.param("id");
    const provider = await settingsRepo.providers.getProvider(providerId);
    if (!provider) return c.json({ error: "Provider not found" }, 404);

    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const fields = pickModelPatch(body);
    const t = resolveServerCopy(c.req.header("accept-language"));
    if (!fields.name || !fields.model) {
      return c.json({ error: t("s.server.modelNameRequired") }, 400);
    }
    const model = await settingsRepo.createProfile({
      name: fields.name as string,
      model: fields.model as string,
      providerId,
      provider: provider.provider,
      contextWindow: fields.contextWindow as number | undefined,
      capabilities: fields.capabilities as ModelCapabilities | undefined,
      parameters: fields.parameters as ModelProfileEntity["parameters"],
      isDefault: fields.isDefault as boolean | undefined,
    });
    return c.json(sanitizeModelProfile(model), 201);
  });

  /**
   * 拉取供应商可用模型列表（GET {baseUrl}/models）。
   *
   * 安全：端点取自服务端已存的 provider（不接受前端传入的 URL），凭证明文不出服务端；
   * 仅允许 http(s) 协议，避免被用作 file:// 或非 HTTP 协议的探测器。
   */
  app.get("/api/settings/providers/:id/models/discover", async (c) => {
    const providerId = c.req.param("id");
    const provider = await settingsRepo.providers.getProvider(providerId);
    if (!provider) return c.json({ error: "Provider not found" }, 404);

    // 默认端点取共享映射（provider-defaults）：完整覆盖各家官方端点，
    // 不再把 anthropic/deepseek/qwen 兜到 OpenAI 上
    const baseUrl = (provider.baseUrl || defaultBaseUrlFor(provider.provider)).replace(/\/+$/, "");

    if (!isHttpUrl(baseUrl)) {
      return c.json(
        {
          ok: false,
          endpoint: baseUrl,
          error: resolveServerCopy(c.req.header("accept-language"))("s.server.providerBaseUrlHttpOnly"),
          code: "invalid-base-url",
        },
        200
      );
    }
    const endpoint = `${baseUrl}/models`;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15_000);
    try {
      const headers: Record<string, string> = { Accept: "application/json" };
      if (provider.apiKey) {
        // Anthropic 官方端点（默认或显式指向 anthropic.com）用 x-api-key；
        // 走自定义网关的 anthropic 兼容端点仍用 Bearer
        if (isAnthropicNativeEndpoint(baseUrl, protocolFor(provider.provider))) {
          headers["x-api-key"] = provider.apiKey;
          headers["anthropic-version"] = "2023-06-01";
        } else {
          headers.Authorization = `Bearer ${provider.apiKey}`;
        }
      }
      const res = await fetch(endpoint, { headers, signal: controller.signal });
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        return c.json(
          { ok: false, endpoint, error: `HTTP ${res.status} ${text.slice(0, 200)}` },
          200
        );
      }
      const json = await res.json();
      // 能力探测：不同供应商的 /models 信息量差异极大（智谱只有 id，Kimi 带
      // context_length/supports_image_in/think_efforts），统一归一化后一并回传，
      // 前端选中模型即可自动填充能力标记，不必让用户手抄上下文窗口。
      const detected = detectModels(json);
      return c.json({
        ok: true,
        endpoint,
        /** 兼容字段：纯 id 列表（旧前端/脚本用） */
        models: detected.map((d) => d.id),
        /** 详细条目：含 displayName 与探测到的 capabilities */
        items: detected,
      });
    } catch (err: unknown) {
      const msg = clipExternalError(err instanceof Error ? err.message : String(err));
      return c.json({ ok: false, endpoint, error: msg }, 200);
    } finally {
      clearTimeout(timeout);
    }
  });

  /**
   * 能力验证（TASK-057）：对档案勾选的能力逐项发最小探测请求，实测声明与
   * 端点真实行为是否一致（防手勾漂移）。信任边界与 discover/models-test 同源：
   * 服务端代发、端点取自已存配置、凭据不出服务端；用户显式点击才触发
   * （探测产生真实 API 费用，请求均压成本：常规 max_tokens=1；Anthropic thinking
   * 探测受 max_tokens > budget_tokens 约束抬至 2048，仍是最小可行值）。串行、单项 15s。
   */
  app.post("/api/settings/models/:id/verify-capabilities", async (c) => {
    const id = c.req.param("id");
    const t = resolveServerCopy(c.req.header("accept-language"));
    const raw = await settingsRepo.getProfile(id);
    if (!raw) return c.json({ error: "Profile not found" }, 404);
    const profile = await settingsRepo.hydrateProfile(raw);

    const baseUrl = (profile.baseUrl || defaultBaseUrlFor(profile.provider)).replace(/\/+$/, "");
    const isAnthropic = isAnthropicNativeEndpoint(baseUrl, protocolFor(profile.provider));

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      ...(profile.apiKey
        ? isAnthropic
          ? { "x-api-key": profile.apiKey, "anthropic-version": "2023-06-01" }
          : { Authorization: `Bearer ${profile.apiKey}` }
        : {}),
    };
    const chatBody = (extra: Record<string, unknown>) =>
      isAnthropic
        ? { model: profile.model, max_tokens: 1, messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }], ...extra }
        : { model: profile.model, max_tokens: 1, messages: [{ role: "user", content: "hi" }], ...extra };

    /**
     * 单项探测：ok（端点接受）/ fail（4xx 且报错指向被测参数本身 → 声明与实际不符）/
     * inconclusive（鉴权/网络/报错只涉及其他参数，不代表能力）。
     * TASK-080 fail 双闸门：rejectHint（参数类拒绝形态）与 paramRef（报错文本提及
     * 被测参数本身）同时命中才判 fail——报错只提 max_tokens 等探测体自身参数时
     * 归 inconclusive，防止「端点不接受探测体的其他参数」被误判为「能力不被支持」
     * （典型：o 系模型拒 max_tokens、网关钳 max_tokens 上限）。
     */
    const probe = async (
      capability: string,
      extra: Record<string, unknown>,
      rejectHint: RegExp,
      paramRef: RegExp
    ): Promise<{ capability: string; ok: boolean | null; detail: string; code?: string }> => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15_000);
      try {
        // Anthropic baseUrl 通常已含 /v1（默认端点即 https://api.anthropic.com/v1），
        // 先归一再拼路径，否则拼出 /v1/v1/messages 必 404（TASK-080 顺带修正）
        const probeUrl = isAnthropic
          ? `${baseUrl.replace(/\/v1$/i, "")}/v1/messages`
          : `${baseUrl}/chat/completions`;
        const res = await fetch(probeUrl, {
          method: "POST",
          headers,
          body: JSON.stringify(chatBody(extra)),
          signal: controller.signal,
        });
        if (res.ok) return { capability, ok: true, detail: t("s.server.capabilityAccepted") };
        const text = (await res.text().catch(() => "")).slice(0, 200);
        if (res.status === 401 || res.status === 403) {
          return {
            capability,
            ok: null,
            detail: t("s.server.capabilityAuthFailed", { status: res.status, text }),
            code: "capability-undetermined",
          };
        }
        if (res.status >= 400 && res.status < 500 && rejectHint.test(text)) {
          if (paramRef.test(text)) {
            return {
              capability,
              ok: false,
              detail: t("s.server.capabilityRejected", { status: res.status, text }),
              code: "capability-rejected",
            };
          }
          // 报错指向探测体其他参数而非被测能力，不作能力结论
          return {
            capability,
            ok: null,
            detail: t("s.server.capabilityNotPointed", { status: res.status, text }),
            code: "capability-undetermined",
          };
        }
        return {
          capability,
          ok: null,
          detail: t("s.server.capabilityProbeHttp", {
            status: res.status,
            text: text || t("s.server.capabilityNoResponseBody"),
          }),
          code: "capability-undetermined",
        };
      } catch (err: unknown) {
        return {
          capability,
          ok: null,
          detail: t("s.server.capabilityProbeFailed", {
            reason: clipExternalError(err instanceof Error ? err.message : String(err)),
          }),
          code: "probe-failed",
        };
      } finally {
        clearTimeout(timer);
      }
    };

    const results: Array<{ capability: string; ok: boolean | null; detail: string; code?: string }> = [];
    // 图片：发 1×1 PNG（OpenAI image_url / Anthropic image base64）
    if (profile.capabilities?.inputModalities?.includes("image")) {
      const png =
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
      results.push(
        await probe(
          "image",
          isAnthropic
            ? { messages: [{ role: "user", content: [{ type: "text", text: "hi" }, { type: "image", source: { type: "base64", media_type: "image/png", data: png } }] }] }
            : { messages: [{ role: "user", content: [{ type: "text", text: "hi" }, { type: "image_url", image_url: { url: `data:image/png;base64,${png}` } }] }] },
          /image|vision|modalit|multimodal|content.*type/i,
          /image|vision|modalit|multimodal/i
        )
      );
    }
    // 推理档位：最低档 effort（effort 关键词被拒且报错指向推理参数 → 声明与实际不符）
    const efforts = profile.capabilities?.reasoning?.supported
      ? profile.capabilities.reasoning.supportedEfforts
      : undefined;
    if (efforts?.length) {
      results.push(
        await probe(
          "reasoning",
          isAnthropic
            ? // TASK-080：Anthropic 强制 max_tokens > thinking.budget_tokens，
              // max_tokens=1 恒 400 且报错含 thinking 字样，曾造成恒误报 fail
              { thinking: { type: "enabled", budget_tokens: 1024 }, max_tokens: 2048 }
            : { reasoning_effort: efforts[0] },
          /effort|reasoning|thinking|unsupported.*param|unknown.*parameter/i,
          /reasoning_effort|effort|reasoning|thinking|budget_tokens/i
        )
      );
    }
    if (results.length === 0) {
      return c.json({ results, note: t("s.server.capabilityNoneSelected") });
    }
    return c.json({ results });
  });

  // 模型配置接口（TASK-011：apiKey 脱敏回显，任何响应不包含明文密钥）
  app.get("/api/settings/models", async (c) => {
    const list = await settingsRepo.listProfiles();
    return c.json(list.map(sanitizeModelProfile));
  });

  // 模型连通性真探测（TASK-005）：用表单配置发起最小 chat 探测，返回真实首响应时延或错误
  // TASK-011：支持 profileId 兜底——编辑已保存配置且未重新输入密钥时，探测走服务端存储的凭据
  app.post("/api/settings/models/test", async (c) => {
    const body = await c.req.json().catch(() => ({}));

    // 模型层探测：profileId 指向的模型可能把凭证存在所属供应商上，
    // 因此必须先 hydrate 再取 baseUrl/apiKey，否则从 provider 新建的模型一定探测失败。
    const rawProfile = body.profileId
      ? await settingsRepo.getProfile(String(body.profileId))
      : null;
    const storedProfile = rawProfile ? await settingsRepo.hydrateProfile(rawProfile) : null;

    // 供应商层探测：直接测该端点连通性（未指定模型时用列表首个模型或探测默认）
    const storedProvider = body.providerId
      ? await settingsRepo.providers.getProvider(String(body.providerId))
      : null;

    const endpoint = String(
      body.baseUrl ||
        storedProfile?.baseUrl ||
        storedProvider?.baseUrl ||
        process.env.OPENAI_BASE_URL ||
        "https://api.openai.com/v1"
    );
    const apiKeyCandidates = [
      body.apiKey,
      storedProfile?.apiKey,
      storedProvider?.apiKey,
      process.env.OPENAI_API_KEY,
    ];
    // 掩码守卫（评审 N-7）：回传 `****xxxx` 掩码当真探测会产出误导性 401——视为缺省
    const apiKey = apiKeyCandidates.find(
      (v) => typeof v === "string" && v && !/^\*{4}/.test(v)
    );
    // 模型标识缺失时拒绝探测而非回退默认值——回退 "gpt-4o-mini" 会在
    // 非 OpenAI 端点上产出与用户配置无关的 1211「模型不存在」误报
    const model = String(body.model || storedProfile?.model || "").trim();
    if (!model) {
      return c.json(
        {
          ok: false,
          latencyMs: 0,
          endpoint,
          model: "",
          error: resolveServerCopy(c.req.header("accept-language"))("s.server.modelTestMissingModel"),
          code: "model-id-required",
        },
        400
      );
    }

    const startedAt = Date.now();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15_000);
    try {
      // 连通性探测关闭韧性（TASK-048）：探测要如实反映首响应时延与故障，
      // 重试会掩盖失败并扭曲 latencyMs 语义
      const probeDriver = new OpenAICompatibleDriver(apiKey, endpoint, { resilience: false });
      const stream = probeDriver.generateStream({
        model,
        messages: [{ role: "user", content: "ping" }],
        parameters: { max_tokens: 1 },
        abortSignal: controller.signal,
        // 占位会话：按域名规则注入 x-opencode-session 的网关（如 OpenCode Go）对
        // 缺该头的请求直接 400 MissingSessionID——探测是孤立请求没有真实会话，
        // 用固定占位值让会话路由类网关放行（仅 opencode.ai 域名会消费此头）。
        sessionId: "connectivity-probe",
      });
      let firstResponseAt = 0;
      for await (const chunk of stream) {
        if (chunk.type === "text_delta" || chunk.type === "done" || chunk.type === "usage") {
          firstResponseAt = Date.now();
          break; // 探测到首个响应即认为连通，无需完整生成
        }
      }
      if (!firstResponseAt) firstResponseAt = Date.now();
      return c.json({
        ok: true,
        latencyMs: firstResponseAt - startedAt,
        endpoint,
        model,
      });
    } catch (err: unknown) {
      const msg = clipExternalError(err instanceof Error ? err.message : String(err));
      return c.json(
        { ok: false, latencyMs: Date.now() - startedAt, endpoint, model, error: msg },
        200
      );
    } finally {
      clearTimeout(timeout);
    }
  });

  app.post("/api/settings/models", async (c) => {
    // TASK-086：遗留内联创建路径补白名单校验（provider 走 isProviderKind 枚举闸门，
    // baseUrl http(s) 校验；id/时间戳等属主字段不可由客户端指定）
    const body = await c.req.json().catch(() => null);
    const guard = validateCreateModelProfileBody(body, isProviderKind, resolveServerCopy(c.req.header("accept-language")));
    if (!guard.ok) return c.json({ error: guard.error }, 400);
    const profile = await settingsRepo.createProfile(guard.value);
    return c.json(sanitizeModelProfile(profile), 201);
  });

  app.patch("/api/settings/models/:id", async (c) => {
    const id = c.req.param("id");
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const fields = pickModelPatch(body);
    const t = resolveServerCopy(c.req.header("accept-language"));
    // 显式传了 name/model 就必须非空（与 POST /providers/:id/models 同规）
    if (("name" in body && !fields.name) || ("model" in body && !fields.model)) {
      return c.json({ error: t("s.server.modelNameRequired") }, 400);
    }
    const updated = await settingsRepo.updateProfile(id, fields);
    if (!updated) return c.json({ error: "Profile not found" }, 404);
    return c.json(sanitizeModelProfile(updated));
  });

  app.delete("/api/settings/models/:id", async (c) => {
    const id = c.req.param("id");
    const ok = await settingsRepo.deleteProfile(id);
    return c.json({ success: ok }, ok ? 200 : 404);
  });

  // ─── console 静态托管（0.7.0 CLI 形态，可选）────────────────────────────
  // 挂载顺序（必须在所有 /api 路由之后）：
  //   1. /assets/* 静态（vite 产物带内容哈希 → immutable 长缓存）；
  //   2. /* 静态（favicon 等；目录命中 index 时按 SPA 入口处理 → no-cache）；
  //   3. SPA fallback：/api 前缀保持 404 JSON（不吞 API 错误），其余 GET 回 index.html。
  if (options.console?.dir) {
    const consoleDir = options.console.dir;
    const consoleEntry = options.console.entry ?? "index.html";
    const indexFile = path.join(consoleDir, consoleEntry);
    if (!fs.existsSync(indexFile)) {
      throw new Error(`console.dir 缺少 SPA 入口：${indexFile}（先构建 console 产物或检查 --console-dir）`);
    }
    const indexHtml = fs.readFileSync(indexFile, "utf8");
    const immutableAssets = options.console.immutableAssets !== false;

    // /assets/*：命中后补 immutable 长缓存。serveStatic 的 onFound 里 c.header 不会进
    // 最终响应（实测），可靠姿势是前置中间件在 next() 之后补头：静态未命中（404 走
    // fallback）与 fallback 自标 no-cache 的响应都不受影响（cache-control 已存在则不覆盖）。
    app.use("/assets/*", async (c, next) => {
      await next();
      if (immutableAssets && c.res.status === 200 && !c.res.headers.has("Cache-Control")) {
        c.res.headers.set("Cache-Control", "public, max-age=31536000, immutable");
      }
    });
    app.use("/assets/*", serveStatic({ root: consoleDir }));
    // 其余静态文件（favicon 等）。「/」改写为不存在的路径强制走 SPA fallback：
    // serveStatic 的目录索引会绕过 fallback 的 no-cache 口径，统一让入口只从 fallback 出。
    app.use(
      "/*",
      serveStatic({
        root: consoleDir,
        rewriteRequestPath: (p) => (p === "/" ? "/__vuagent_spa_fallback__" : p),
      })
    );
    app.get("*", (c) => {
      // /api 与 /assets 前缀的未命中保持 404 JSON：不吞 API 错误，静态资源缺失也不回 SPA
      // （顺带把 ..%2f 之类穿越尝试挡在 404，而不是回 200 首页）
      if (
        c.req.path === "/api" ||
        c.req.path.startsWith("/api/") ||
        c.req.path.startsWith("/assets/")
      ) {
        return c.json({ error: `Not Found: ${c.req.method} ${c.req.path}`, code: "NOT_FOUND" }, 404);
      }
      c.header("Cache-Control", "no-cache");
      return c.html(indexHtml);
    });
  }

  return {
    app,
    /** 底层存储驱动（测试种子数据 / 宿主诊断入口；:memory: 为内存库） */
    driver,
    workspaceRepo,
    sessionRepo,
    settingsRepo,
    /** 记忆仓储（TASK-180，测试/宿主种子数据入口） */
    memoryRepo,
    /** 配置中心仓储（TASK-108 evals 需要按臂 patch execution 命名空间；宿主注入点） */
    harnessConfigRepo,
    toolRegistry,
    uiRegistry,
    actionHub,
    /** 敏感值存储（TASK-092，§5 宿主注入点）：secret 字段真实值的归属，ref → 明文还原入口 */
    missionSupervisor,
    secretStore,
    agentLoop,
    /** 执行中心（优雅停机抽干等待 / 指标观测的入口） */
    executionHub,
    /** MCP server 连接管理（0.9.0 W1；null = 未启用——无 mcpConfigPath）。doctor/诊断用 */
    mcpHost,
    /** 关闭底层存储（TASK-095 优雅停机收口；sqlite close，无句柄驱动为空操作）。
     *  关闭前先批量 flush 在途轮次持久化缓冲（审查 O1 修复）：抽干超时被放弃的
     *  轮次其 ≤250ms 防抖窗口内的进度不再直接丢失，缩小恢复状态回退窗口；
     *  flush fail-open，不阻塞停机。
     *  0.9.0 W1：MCP stdio 子进程随停机回收（transport.close kill 进程树），
     *  关停路径 fail-open——单个 server 关闭失败不阻断其余。 */
    close: async () => {
      missionSupervisor.shutdown(); // 特使子进程随停机回收（envoy-orchestration-p1-design.md §2）
      await agentLoop.flushInFlightPersistence();
      // M3 出口代理：本地监听句柄随停机回收（懒启动，未启用时为空操作）
      await egressProxy.stop().catch(() => {});
      terminalHub.killAll(); // node-pty 子进程树随停机回收（fail-open）
      if (mcpHost) await mcpHost.shutdown().catch(() => {});
      const closable = driver as unknown as { close?: () => void };
      closable.close?.();
    },
  };
}
