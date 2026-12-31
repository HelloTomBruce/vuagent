import type {
  HarnessStreamEvent,
  AgentTurnRequest,
  ToolActivationHandle,
} from "./types.js";
import {
  BudgetGateController,
  TURN_TIMEOUT_MIN_MS,
  TURN_TIMEOUT_MAX_MS,
} from "./budget-gate-controller.js";
import type { WorkspaceRepository } from "../storage/repositories/workspace.repository.js";
import type { SessionRepository } from "../storage/repositories/session.repository.js";
import type { SessionEntity } from "../storage/interfaces.js";
import { filterByRefSet, filterMcpBriefsByRef, isNameAllowedByRef } from "./mode-resolver.js";
import type { ModeRefSet } from "../storage/interfaces.js";
import type { CheckpointRepository } from "../storage/repositories/checkpoint.repository.js";
import type { SettingsRepository } from "../storage/repositories/settings.repository.js";
import type { ToolConfigRepository } from "../storage/repositories/tool-config.repository.js";
import type { ConfigResolver } from "./config-resolver.js";
import type { ToolRegistry } from "./tool-registry.js";
import type { ActionHub } from "./action-hub.js";
import type { IModelDriver, ModelStreamChunk } from "../adapters/model-driver.js";
import {
  ContextCompactor,
  sanitizeMessagesForCheckpoint,
  type ChatMessage,
} from "./context-compactor.js";
import { parsePartialJson } from "./stream-orchestrator.js";
import { TelemetryLedger, clipTrajectoryEvent } from "./telemetry.js";
import { runDemoTurn } from "./demo-turn.js";
import {
  buildRuntimeContextSnapshot,
  buildSystemPrompt,
  collectRuntimeEnv,
  type SandboxEnforcement,
} from "./system-prompt.js";
import type { SkillRegistry } from "./skill-registry.js";
import { parseReferenceDeclarations, resolveReferences } from "./references.js";
import type { MemoryRepository } from "../storage/repositories/memory.repository.js";
import { SessionMemoryDigestStore } from "./memory-digest.js";
import { resolveProjectInstructions } from "./workspace-instructions.js";
import { resolveEffectivePermissionMode } from "./permissions.js";
import { buildDriverForProfile, fallbackApiKeyEnv, profileNeedsApiKey } from "./driver-factory.js";
import { defaultNamespaceValues, getNamespaceSchema } from "./config-schema.js";
import { resolveContextWindow } from "./model-catalog.js";
import type { McpPromptBrief } from "./system-prompt.js";
import { computeBaseHiddenTools, resolveToolExposure, withoutMemoryManagedTools } from "./tool-exposure.js";
import { resolveContextPolicy } from "./context-policy.js";
import {
  FallbackChainDriver,
  type FallbackAttempt,
} from "./fallback-driver.js";
import {
  FINISH_TASK_TOOL_NAME,
  defaultDeliverableAssertion,
  type DeliverableAssertion,
} from "./finish-task.js";
import { ClassifiedModelError, resolveResiliencePolicy } from "../adapters/resilience.js";
import {
  opsCodeForErrorClass,
  createNoopSink,
  mapAbortCause,
  type HarnessEventSink,
  type HarnessOpsCode,
} from "./event-sink.js";
import type { CostRecorder } from "./pricing-table.js";
import type { CheckpointEntity, ModelProfileEntity } from "../storage/interfaces.js";
import { OpsReporter } from "./ops-reporter.js";
import { TurnPersistence, type TurnFinalState } from "./turn-persistence.js";
import { buildHistoryMessages, SLASH_SKILL_INJECTION_PREFIX, CONTEXT_PRESSURE_PREFIX } from "./history-builder.js";
import { executeToolCallStep, toolReplayKey } from "./tool-step-executor.js";
import { LiveContextHandle } from "./context-handle.js";
import { defaultServerCopy, type ServerCopyFn } from "../locale/index.js";
import { TOOL_SEARCH_TOOL_NAME } from "@vuagent/protocol";
import {
  MEMORY_SAVE_TOOL_NAME,
  MEMORY_RECALL_TOOL_NAME,
  MEMORY_FORGET_TOOL_NAME,
} from "@vuagent/protocol";

/**
 * TASK-101（v0.14 转正）：从续跑快照提取「豁免清单内工具」的重放表。
 * 快照形态 = assistant(tool_calls) + role:"tool"(tool_call_id → content) 配对；
 * 仅收编 (name ∈ 豁免清单) 的配对，键与 executor 查询共用 toolReplayKey 口径。
 * 同 (name, args) 在快照内多次出现时取**最后一次**结果（Map.set 覆盖）：
 * 豁免工具被声明为无副作用，其结果确定，最后一次即快照边界处的最新事实。
 */
function buildSnapshotReplayMap(
  snapshot: ChatMessage[],
  exemptTools: string[]
): Map<string, string> | undefined {
  if (exemptTools.length === 0) return undefined; // 保守默认：无豁免 = 无重放表 = 全部真实重发
  const exempt = new Set(exemptTools);
  const callById = new Map<string, { name: string; argsRaw: string }>();
  for (const msg of snapshot) {
    if (msg.role === "assistant" && Array.isArray(msg.tool_calls)) {
      for (const call of msg.tool_calls) {
        callById.set(call.id, { name: call.function.name, argsRaw: call.function.arguments });
      }
    }
  }
  const map = new Map<string, string>();
  for (const msg of snapshot) {
    if (msg.role !== "tool" || !msg.tool_call_id) continue;
    const call = callById.get(msg.tool_call_id);
    if (!call || !exempt.has(call.name)) continue;
    let args: unknown = call.argsRaw;
    try {
      args = JSON.parse(call.argsRaw || "{}");
    } catch {
      /* 半截参数（理论不可达：快照在步边界）——退化为原始串键 */
    }
    const content = typeof msg.content === "string" ? msg.content : JSON.stringify(msg.content);
    map.set(toolReplayKey(call.name, args), content);
  }
  return map.size > 0 ? map : undefined;
}

/** 整轮看门狗超时钳制边界（TASK-048）：MIN/MAX 由 budget-gate-controller 导出（请求级覆盖同样受钳） */
const TURN_TIMEOUT_DEFAULT_MS = 600_000;

/** execution / tools / references 命名空间 schema（模块级常量：CONFIG_SCHEMA 静态不可变） */
const EXECUTION_NS = getNamespaceSchema("execution")!;
const TOOLS_NS = getNamespaceSchema("tools")!;
const PROMPT_NS = getNamespaceSchema("prompt")!;
const REFERENCES_NS = getNamespaceSchema("references")!;
const MEMORY_NS = getNamespaceSchema("memory")!;


/**
 * 能力驱动的推理档位解析（保守策略，能力运行时 P1）。
 *
 * 三个条件全满足才返回档位，任一不满足返回 undefined（不发送）：
 *   1. 请求显式携带档位（前端档位选择器只在模型声明时渲染，这里是服务端二次防线）；
 *   2. 生效档案声明 capabilities.reasoning.supported = true；
 *   3. 档位在声明的 supportedEfforts 集合内（集合缺失视为无法校验，同样不发送）。
 *
 * 注意：档位并入 parameters 后随降级链共用——不支持该参数的备用端点会按
 * 「请求非法」类错误上抛（不触发降级重试），错误文案直达用户，不静默吞掉。
 */
function resolveReasoningEffort(
  profile: ModelProfileEntity,
  requested?: string
): string | undefined {
  const effort = typeof requested === "string" ? requested.trim() : "";
  if (!effort) return undefined;
  const reasoning = profile.capabilities?.reasoning;
  if (!reasoning?.supported) return undefined;
  if (!reasoning.supportedEfforts?.includes(effort)) return undefined;
  return effort;
}

export interface AgentLoopServices {
  workspaceRepo: WorkspaceRepository;
  sessionRepo: SessionRepository;
  /** checkpoint 独立仓储（0.7.0 W2 拆行）：缺省回落 inline 快照内联行为（单测/回退开关） */
  checkpointsRepo?: CheckpointRepository;
  settingsRepo: SettingsRepository;
  /** 工具启停配置（全局层，缺记录=启用；逐工具调用实时读，运行中改档立即生效） */
  toolConfigRepo: ToolConfigRepository;
  /** 配置中心解析器（TASK-024 基座注入备用；下游任务逐层消费执行/安全/提示词命名空间） */
  configResolver?: ConfigResolver;
  toolRegistry: ToolRegistry;
  actionHub: ActionHub;
  /** 显式注入的模型驱动（宿主/测试替身用，直接信任）；缺省按所选模型档案逐轮构造 OpenAI 兼容驱动 */
  modelDriver?: IModelDriver;
  /** 按档案构造驱动的工厂注入点（测试替身 / 自定义协议驱动）；缺省构造 OpenAI 兼容驱动 */
  driverFactory?: (profile: ModelProfileEntity) => IModelDriver;
  /**
   * 可插拔交付断言（finishTaskMode=enforced 时生效）：验收 finish_task 自述与
   * 轮次实际产出是否匹配；缺省非空内容/卡片断言（防空跑最小守卫）
   */
  deliverableAssertion?: DeliverableAssertion;
  compactor?: ContextCompactor;
  /** 运维事件出口（TASK-051）；缺省 no-op，server 注入 console NDJSON */
  eventSink?: HarnessEventSink;
  /** 成本记账器（TASK-052）：turn 收尾记账，fail-open；缺省不记账 */
  costRecorder?: CostRecorder;
  /** 技能注册中心（TASK-095）：缺省不注入 skill 能力（目录块不出现） */
  skillRegistry?: SkillRegistry;
  /** MCP 首连有界等待钩子：开轮前最多等待指定毫秒，避免冷启动首轮丢失 MCP 工具 */
  mcpReadyWaiter?: (timeoutMs: number) => Promise<void>;
  /** 已连接 MCP server 全貌投影：注入 system prompt MCP 块（server 级开关关闭的
   *  server 不在其中；工具级开关不影响——instructions 描述 server 整体） */
  mcpServerBriefs?: () => McpPromptBrief[];
  /** 工作区记忆仓储（TASK-179）：缺省不注入（digest 块不出现、memory.* 工具不注册） */
  memoryRepo?: MemoryRepository;
  /** 会话级 digest 快照（KV-cache 前缀稳定）；与 memoryRepo 成对注入 */
  sessionMemoryDigest?: SessionMemoryDigestStore;
  /** 模式（mode-profile-design.md）：会话 → 服务端权威禁用工具名集（与全局禁用取
   *  并集）；缺省不注入 = 无模式体系，行为与历史逐字节一致。附加 systemContext 走
   *  req.modeSystemContext（chat 路由解析后随 claimTurn 传入），不经本钩子。 */
  modeDisabledTools?: (session: SessionEntity) => Promise<string[]>;
  /** 模式技能/MCP 引用面（P0-c）：技能目录与 MCP briefs 按会话模式过滤；
   *  缺省不注入 = 无模式体系，行为与历史逐字节一致 */
  modeRefs?: (session: SessionEntity) => Promise<{ skills?: ModeRefSet; mcp?: ModeRefSet }>;
}

/**
 * 核心调度器：AgentLoop
 * 实现 ReAct 循环调度、HITL 挂起校验、沙箱工具分发、检查点快照与可观测台账
 *
 * 结构（TASK-057 四刀拆分，纯结构不改行为）：
 * - core/ops-reporter.ts      每轮预绑 sessionId/turnId 的运维事件发射器
 * - core/turn-persistence.ts  running 行 / per-step 增量 / 终态 upsert / 成本记账
 * - core/tool-step-executor.ts 工具执行段（启停→闸门→权限→HITL→执行→卡片收敛）
 * - core/history-builder.ts   历史重建（压缩折叠 + checkpoint 快照回放）
 * 本文件只保留编排骨架：配置解析 → 上下文组装 → ReAct 回环 → 终态收尾。
 */
export class AgentLoop {
  private compactor: ContextCompactor;
  private ops: HarnessEventSink;
  /** 在途轮次持久化登记（审查 O1 修复）：优雅停机时批量 flush ≤250ms 防抖窗口 */
  private inFlightPersistence = new Set<TurnPersistence>();

  constructor(private services: AgentLoopServices) {
    this.compactor = services.compactor ?? new ContextCompactor();
    this.ops = services.eventSink ?? createNoopSink();
  }

  /**
   * M5 审计面（sandbox-hardfloor-plan §8）：解析当前 bash 执行环境级别。
   * 配置中心 security.sandboxProvider 为唯一事实源（direct / seatbelt / windows-account）；
   * 缺省/异常回落 direct（诚实标注：未开沙箱）。
   */
  private async resolveEnforcementLevel(): Promise<
    "direct" | "seatbelt" | "windows-account"
  > {
    if (!this.services.configResolver) return "direct";
    try {
      const security = await this.services.configResolver.resolve("security");
      const configured = security?.sandboxProvider;
      return configured === "seatbelt" || configured === "windows-account" ? configured : "direct";
    } catch {
      return "direct";
    }
  }

  /**
   * 批量 flush 所有在途轮次的持久化缓冲（审查 O1 修复）：优雅停机关存储前调用，
   * 把抽干超时被放弃轮次的 pending 进度（≤250ms 防抖窗口）落库，缩小恢复机制的
   * 状态回退窗口；单条失败 fail-open（停机路径不因 flush 失败而阻塞）。
   */
  async flushInFlightPersistence(): Promise<void> {
    const pending = [...this.inFlightPersistence];
    await Promise.allSettled(pending.map((p) => p.flushProgress().catch(() => {})));
  }

  /**
   * 启动单轮 Agent 执行，返回异步事件流 (AsyncIterable<HarnessStreamEvent>)
   */
  async *runTurn(
    req: AgentTurnRequest,
    abortSignal?: AbortSignal,
    locale?: { t?: ServerCopyFn }
  ): AsyncIterable<HarnessStreamEvent> {
    const startAt = Date.now();
    // i18n（Phase 3）：SSE 轨迹标题与工具链用户可见文案按请求语言取词；
    // 未透传（存量调用方/测试）回退 zh-CN 默认目录，默认语言零行为变化。
    const t = locale?.t ?? defaultServerCopy;

    // TASK-025：执行层配置每轮解析一次（运行中改配置下一轮生效，与工具启停同口径）；
    // 未注入 resolver 时回落 schema 默认。
    // req.maxSteps 请求级覆盖优先级最高（解析链：请求 > 全局配置 > 内置默认）。
    // 步数上限 0 = 无硬上限（R10，对齐 Claude Code 交互模式）：死循环风险由整轮
    // 看门狗 / token 预算熔断 / 上下文压缩 / 人工中止四层兜底，finishReason=truncated
    // 仅在显式设置了正数上限时可达。
    const execCfg =
      (await this.services.configResolver?.resolve("execution")) ??
      defaultNamespaceValues(EXECUTION_NS);
    const maxSteps = req.maxSteps ?? (execCfg.maxSteps as number);
    const maxStepsLimit = maxSteps > 0 ? maxSteps : Number.POSITIVE_INFINITY;
    const approvalTimeoutMs = execCfg.approvalTimeoutMs as number;
    // TASK-094：工具并行执行开关（缺省 true，配置 false 回退旧串行语义）
    const parallelTools = execCfg.parallelTools !== false;
    // 单轮 token 预算熔断（0 = 不限）：计费口径跨步累计，超限自动中止保留进度；
    // 请求级 maxRunTokens 覆盖优先（评测 runner 成本硬闸，对齐 maxSteps/timeoutMs 先例）
    const maxRunTokens = req.maxRunTokens ?? (execCfg.maxRunTokens as number);
    // 历史压缩时单条工具结果截断长度（ContextCompactor 早期历史收窄口径）
    const maxToolResultChars = execCfg.maxToolResultChars as number;
    // 当前步即时剪枝上限（独立配置项，默认 30000，上限 100000；0 = 不剪枝）
    const liveToolResultMaxChars = execCfg.liveToolResultMaxChars as number;
    // 降级链备用档案 id（逗号分隔，按序尝试）
    const modelFallbackIdsCfg = String(execCfg.modelFallbackIds ?? "");
    // TASK-048 整轮看门狗：解析链 请求级 req.timeoutMs > 配置中心 execution.turnTimeoutMs > 内置默认；
    // 请求级覆盖同样受 30s–1h 钳制；0 = 显式禁用（无步数上限跑法的配套开关，
    // 防前述 SSE 停滞永久挂起的守卫按需重新开启）。此前该参数被接收但从未消费。
    const configuredTimeout = Number(execCfg.turnTimeoutMs);
    const requestedTimeout = Number(req.timeoutMs);
    const requestedValid = Number.isFinite(requestedTimeout) && requestedTimeout > 0;
    const configuredValid = Number.isFinite(configuredTimeout) && configuredTimeout >= 0;
    const rawTurnTimeout = requestedValid
      ? requestedTimeout
      : configuredValid
      ? configuredTimeout
      : TURN_TIMEOUT_DEFAULT_MS;
    const watchdogDisabled = rawTurnTimeout === 0;
    const turnTimeoutMs = watchdogDisabled
      ? 0
      : Math.min(
          Math.max(Math.round(rawTurnTimeout), TURN_TIMEOUT_MIN_MS),
          TURN_TIMEOUT_MAX_MS
        );
    const turnTimeoutSeconds = Math.round(turnTimeoutMs / 1000);
    this.compactor.configure({
      preserveRecentTurns: execCfg.preserveRecentTurns as number,
      maxToolResultChars,
    });

    // TASK-026：工具策略命名空间（bash 超时全局封顶 + 延迟加载）同样每轮解析一次
    const toolsCfg =
      (await this.services.configResolver?.resolve("tools")) ??
      defaultNamespaceValues(TOOLS_NS);
    const bashTimeoutCeilingMs = toolsCfg.bashTimeoutCeilingMs as number;
    const deferredModeRaw = toolsCfg.deferredLoadingMode as string;
    const deferredLoadingMode: "off" | "auto" | "always" =
      deferredModeRaw === "auto" || deferredModeRaw === "always" ? deferredModeRaw : "off";
    const thresholdRaw = Number(toolsCfg.deferredToolThreshold);
    const deferredToolThreshold =
      Number.isFinite(thresholdRaw) && thresholdRaw >= 1 ? Math.round(thresholdRaw) : 20;

    // 冷启动有界等待 MCP 连接完成，避免首轮请求因异步握手未完成而丢失 MCP 工具（超时不阻塞）
    if (this.services.mcpReadyWaiter) {
      await this.services.mcpReadyWaiter(1_500).catch(() => {});
    }

    // TASK-027：提示词组装命名空间（全局自定义指令 + 环境块/权限块开关），
    // 每轮解析一次，运行中改配置下一轮生效（与执行/工具层同口径）
    const promptCfg =
      (await this.services.configResolver?.resolve("prompt")) ??
      defaultNamespaceValues(PROMPT_NS);

    // 1. 获取工作区与会话
    const workspace = await this.services.workspaceRepo.get(req.workspaceId);
    if (!workspace) {
      yield { type: "error", message: `Workspace [${req.workspaceId}] not found` };
      return;
    }

    const session = await this.services.sessionRepo.get(req.sessionId);
    if (!session) {
      yield { type: "error", message: `Session [${req.sessionId}] not found` };
      return;
    }

    // 2. 解析生效的模型配置
    const modelProfile = await this.services.settingsRepo.resolveEffectiveSettings(
      req.modelProfileId || session.activeModelProfileId,
      req.modelOverride
    );
    // 能力驱动的推理档位（保守）：声明校验不通过 = 不发送，与未携带时逐字节一致
    const reasoningEffort = resolveReasoningEffort(modelProfile, req.reasoningEffort);
    // 输出上限（能力运行时 P3）：仅声明 capabilities.maxOutputTokens 时注入请求。
    // 只发 max_tokens（兼容面最广：OpenAI 兼容端点/DeepSeek/Kimi 均认；
    // OpenAI 官方不允许 max_tokens 与 max_completion_tokens 同发，故不同发）。
    // Anthropic 驱动经 parameters 展开覆盖其默认 max_tokens；thinking 启用时
    // 驱动内还有「max_tokens 必须 > budget」的抬升保护。
    const declaredMaxOutput = modelProfile.capabilities?.maxOutputTokens;

    // 上下文窗口动态解析：档案显式值 > 模型名前缀查表 > 默认兜底，恒钳制 [8k, 2M]
    //（修正档案漏填/错填导致的过早压缩或滑动窗口失效）
    const effectiveContextWindow = resolveContextWindow({
      model: modelProfile.model,
      contextWindow: modelProfile.contextWindow,
    });
    // 终结协议 / 上下文自管模式 / 预算比例：与审视面共用同一份解析（core/context-policy），
    // 钳制与默认值只此一处——界面上的预算条不能被第二份拷贝漂移掉。
    const contextPolicy = resolveContextPolicy(execCfg);
    const finishTaskMode = contextPolicy.finishTaskMode;
    const contextManagementMode = contextPolicy.managementMode;
    const pressureWarnRatioRaw = Number(execCfg.contextPressureWarnRatio);
    const contextPressureWarnRatio = Number.isFinite(pressureWarnRatioRaw)
      ? Math.min(0.95, Math.max(0.5, pressureWarnRatioRaw))
      : 0.75;
    const pressureWarnCooldownRaw = Number(execCfg.contextPressureWarnCooldownSteps);
    const contextPressureWarnCooldownSteps = Number.isFinite(pressureWarnCooldownRaw)
      ? Math.min(20, Math.max(0, Math.round(pressureWarnCooldownRaw)))
      : 3;
    const archiveMinFreedRaw = Number(execCfg.contextArchiveMinFreedTokens);
    const contextArchiveMinFreedTokens = Number.isFinite(archiveMinFreedRaw)
      ? Math.max(0, archiveMinFreedRaw)
      : 1_000;
    const archiveKeepRecentRaw = Number(execCfg.contextArchiveKeepRecentTurns);
    const contextArchiveKeepRecentTurns = Number.isFinite(archiveKeepRecentRaw)
      ? Math.min(20, Math.max(1, Math.round(archiveKeepRecentRaw)))
      : 2;
    const archiveMaxBytesRaw = Number(execCfg.contextArchiveMaxOriginalBytes);
    const contextArchiveMaxOriginalBytes = Number.isFinite(archiveMaxBytesRaw)
      ? Math.min(2_097_152, Math.max(1_024, Math.round(archiveMaxBytesRaw)))
      : 204_800;

    // 3. 构建历史消息上下文
    // TASK-058：turnId 单一事实来源——hub spawnRun 生成后经 req.turnId 传入，
    // 直接调用方（无 hub）缺省时回落自生成，全链路（事件/落库/ops 台账）一致
    const turnId = req.turnId ?? `turn-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

    // envoy 预算软着陆（budget-softlanding-design §4，TASK-176）：预算影子上限与
    // 步边界检查收进 BudgetGateController；loop 只持有 watchdog 句柄与消息注入所有权。
    const budgetCtl = new BudgetGateController({
      gate: req.budgetGate,
      maxSteps: maxStepsLimit,
      maxRunTokens,
      timeoutMs: turnTimeoutMs,
      startAt,
      sessionId: session.id,
      turnId,
      emitTopUpApproved: (detail) => {
        this.ops.emit({
          type: "warn",
          at: Date.now(),
          code: "BUDGET_TOP_UP_APPROVED",
          sessionId: session.id,
          turnId,
          detail,
        });
      },
    });
    const turnNumber = session.turns.length + 1;
    const telemetry = new TelemetryLedger(turnId, turnNumber);

    // 每轮运维事件发射器（预绑 sessionId/turnId）与持久化助手
    const ops = new OpsReporter(this.ops, { sessionId: session.id, turnId });
    const persistence = new TurnPersistence({
      sessionRepo: this.services.sessionRepo,
      checkpointsRepo: this.services.checkpointsRepo,
      costRecorder: this.services.costRecorder,
      ops,
      telemetry,
      sessionId: session.id,
      turnId,
      turnPrompt: req.prompt,
    });
    this.inFlightPersistence.add(persistence);

    // TASK-051 运维事件：轮次开始（effectiveMode 在下方 TASK-014 段才声明，
    // 此处用请求级与会话级原始值即可，运维画像不需要交集解析结果）
    ops.turnStart({
      at: startAt,
      model: modelProfile.model,
      permission: req.permission ?? session.permission,
    });

    const messages: ChatMessage[] = [];

    // TASK-014：生效权限模式（请求级∩会话级，更严者生效）在轮次开始时解析一次，
    // 系统提示词的「模式声明」与下方工具仲裁的「模式执行」共用同一解析结果，口径不漂移
    const effectiveMode = resolveEffectivePermissionMode(req.permission, session.permission);
    console.log(
      `[Vuagent AgentLoop] Turn start: session=${session.id} | model=${modelProfile.model} | permission=${effectiveMode}`
    );

    // 系统提示词（TASK-014 重构）：运行环境披露（平台/OS/shell/日期/git）
    // + 权限模式声明 + 操作纪律 + 工作区/会话自定义指令，对标 Codex ## Environment 机制
    // TASK-095：技能目录（name+description 摘要级）——registry 未注入时为空数组（目录块不出现）
    // 模式技能/MCP 引用面（P0-c）：轮次起点取一次，技能目录与 briefs 共用
    const modeRefs = (await this.services.modeRefs?.(session)) ?? {};
    const skillCatalogFull = this.services.skillRegistry
      ? await this.services.skillRegistry.list(workspace.rootPath)
      : [];
    // 模式技能面（P0-c）：enabled 白名单 / disabled 黑名单，动态过滤（引用已
    // 删除的技能名是天然 no-op）；未注入 modeRefs = 不过滤，行为与历史一致
    const skillCatalog = modeRefs.skills
      ? filterByRefSet(skillCatalogFull, modeRefs.skills)
      : skillCatalogFull;

    // TASK-096：外部知识源声明——references 命名空间 JSON → 解析 + 存在性验证（缺失降级跳过）
    const referencesResolved = await (async () => {
      const refsCfg =
        (await this.services.configResolver?.resolve("references")) ??
        defaultNamespaceValues(REFERENCES_NS);
      const decls = parseReferenceDeclarations(String(refsCfg.declarations ?? "[]"));
      if (decls.length === 0) return [];
      return resolveReferences(decls, workspace.rootPath);
    })();

    // TASK-141：自动发现全局及项目根→工作区的 AGENTS.md / CLAUDE.md（含 .local.md），预算截断、异常降级
    const projectInstructions = await resolveProjectInstructions(promptCfg, workspace.rootPath);

    // 工作区记忆（TASK-179）：memory 命名空间生效配置——use/generate 在轮次起点快照
    //（与 toolConfig 全局禁用同一口径：运行中改配置下一轮生效，会话内不切换）
    const memoryCfg =
      (await this.services.configResolver?.resolve("memory")) ??
      defaultNamespaceValues(MEMORY_NS);
    const memoryUseEnabled = memoryCfg.use !== false;
    const memoryGenerateEnabled = memoryCfg.generate !== false;
    // digest 会话期快照（SessionMemoryDigestStore）：首轮计算（注入即消费，touch 命中条目），
    // 本会话逐轮复用同一文本——KV-cache 前缀稳定（块序固定 + 内容会话内逐字节不变）
    const memoryDigest =
      memoryUseEnabled && this.services.memoryRepo && this.services.sessionMemoryDigest
        ? (
            await this.services.sessionMemoryDigest.resolve(
              this.services.memoryRepo,
              session.id,
              workspace.rootPath,
              {
                maxChars: Number(memoryCfg.digestMaxChars ?? 1200),
                ttlDays: Number(memoryCfg.ttlDays ?? 30),
              }
            )
          ).text
        : undefined;

    // 轮次级工具可见性快照（保前缀缓存：全局禁用集在轮次起点拍照，轮内保持 tools 列表稳定；
    // 运行中管理员新禁用的工具由 tool-guards 的 disabledGuard 在执行期实时拦截，下一轮再从列表移除）。
    // memory 三件不在 tool_configs 管辖内（评审拍板：启停唯一来源是 memory 命名空间）——
    // 剔除存量残留，避免「工具页显示启用而模型不可见」的状态歧义。
    const globalDisabledAtStart = withoutMemoryManagedTools(
      new Set([
        ...(await this.services.toolConfigRepo.disabledNames()),
        // 模式叠加（mode-profile-design.md §4）：服务端权威禁用集（未注入 = 无叠加）
        ...((await this.services.modeDisabledTools?.(session)) ?? []),
      ])
    );
    const turnExtraDisabled = new Set<string>();
    const reqDisabledSet = new Set(
      Array.isArray(req.disabledTools)
        ? req.disabledTools.map((s) => String(s).trim()).filter(Boolean)
        : []
    );
    const reqAllowedSet = Array.isArray(req.allowedTools)
      ? new Set(req.allowedTools.map((s) => String(s).trim()).filter(Boolean))
      : null;

    // 引擎条件隐藏集（finish_task off / context.* harness / read-only 写工具）与延迟加载决策
    // 收敛在 core/tool-exposure（上下文审视面共用同一口径，避免「视图报的工具≠实际下发的工具」）
    const isReadOnlyTurn =
      effectiveMode === "read-only" || workspace.permission === "read-only";
    const registeredTools = this.services.toolRegistry.list();
    const baseHiddenComputed = computeBaseHiddenTools({
      tools: registeredTools,
      finishTaskMode,
      contextManagementMode,
      isReadOnlyTurn,
    });

    for (const t of registeredTools) {
      if (t.name === TOOL_SEARCH_TOOL_NAME) continue;
      // 工作区记忆开关（TASK-179）：generate=false 隐藏写入对；use=false 隐藏 recall
      if (
        (t.name === MEMORY_SAVE_TOOL_NAME || t.name === MEMORY_FORGET_TOOL_NAME) &&
        !memoryGenerateEnabled
      ) {
        turnExtraDisabled.add(t.name);
        continue;
      }
      if (t.name === MEMORY_RECALL_TOOL_NAME && !memoryUseEnabled) {
        turnExtraDisabled.add(t.name);
        continue;
      }
      if (reqDisabledSet.has(t.name)) {
        turnExtraDisabled.add(t.name);
        continue;
      }
      if (reqAllowedSet && !reqAllowedSet.has(t.name)) {
        // 若处于 enforced 终态模式，保留 finish_task 避免死锁
        if (!(finishTaskMode === "enforced" && t.name === FINISH_TASK_TOOL_NAME)) {
          turnExtraDisabled.add(t.name);
        }
      }
    }

    const snapshotDisabledNames = new Set<string>([
      ...globalDisabledAtStart,
      ...turnExtraDisabled,
    ]);

    const hasToolSearchRegistered =
      this.services.toolRegistry.get(TOOL_SEARCH_TOOL_NAME) !== undefined &&
      !globalDisabledAtStart.has(TOOL_SEARCH_TOOL_NAME) &&
      !reqDisabledSet.has(TOOL_SEARCH_TOOL_NAME);
    const exposure = resolveToolExposure({
      tools: registeredTools,
      disabledNames: snapshotDisabledNames,
      baseHidden: baseHiddenComputed,
      hasToolSearch: hasToolSearchRegistered,
      deferredLoadingMode,
      deferredToolThreshold,
    });
    const visibleCandidates = exposure.visible;
    const deferrableCandidates = exposure.deferrable;
    const shouldDeferTools = exposure.shouldDefer;
    const baseHideToolNames = exposure.baseHidden;

    const deferredToolByName = new Map(deferrableCandidates.map((t) => [t.name, t]));
    const activatedDeferredSet = new Set<string>();
    const activatedDeferredOrder: string[] = [];
    const activeNonDeferredSet = new Set(
      visibleCandidates.filter((t) => !deferredToolByName.has(t.name)).map((t) => t.name)
    );
    const toolActivationHandle: ToolActivationHandle | undefined = shouldDeferTools
      ? {
          listDeferred: () =>
            deferrableCandidates
              .filter((t) => !activatedDeferredSet.has(t.name))
              .map((t) => ({
                name: t.name,
                description: t.description,
                category: t.category,
              })),
          activate: ({ query, names, limit = 10 }) => {
            const cap = Math.min(20, Math.max(1, Math.floor(limit)));
            const activated: Array<{ name: string; description: string }> = [];
            const alreadyActive: string[] = [];
            const notFound: string[] = [];
            const picked = new Set<string>();

            const tryActivate = (toolName: string): void => {
              if (picked.has(toolName)) return;
              if (activatedDeferredSet.has(toolName) || activeNonDeferredSet.has(toolName)) {
                picked.add(toolName);
                alreadyActive.push(toolName);
                return;
              }
              const def = deferredToolByName.get(toolName);
              if (!def) {
                notFound.push(toolName);
                return;
              }
              if (activated.length >= cap) return;
              picked.add(toolName);
              activatedDeferredSet.add(toolName);
              activatedDeferredOrder.push(toolName);
              activated.push({ name: def.name, description: def.description });
            };

            if (Array.isArray(names)) {
              for (const n of names) tryActivate(n);
            }
            const kw = query?.trim().toLowerCase();
            if (kw && activated.length < cap) {
              for (const def of deferrableCandidates) {
                if (activated.length >= cap) break;
                if (picked.has(def.name)) continue;
                const hay = `${def.name}\n${def.description}`.toLowerCase();
                if (!hay.includes(kw)) continue;
                if (activatedDeferredSet.has(def.name)) {
                  alreadyActive.push(def.name);
                  continue;
                }
                picked.add(def.name);
                activatedDeferredSet.add(def.name);
                activatedDeferredOrder.push(def.name);
                activated.push({ name: def.name, description: def.description });
              }
            }
            return { activated, alreadyActive, notFound };
          },
        }
      : undefined;

    const hasVisibleUiTools = visibleCandidates.some(
      (t) => t.category === "ui" || t.name.startsWith("ui_")
    );
    // Phase 3.3：按本轮可见交互级别裁剪 UI 交互说明块——
    // hasL1 覆盖 ui_approval_card 与任意 requiresApproval 工具（审批语义不只在 UI 工具）；
    // 延迟工具仍在 visibleCandidates 内（目录可见即计入，激活后语义不漂移）。
    const uiInteractionCapabilities = {
      hasL1: visibleCandidates.some(
        (t) => t.interaction?.level === "L1" || t.requiresApproval === true
      ),
      hasL2: visibleCandidates.some((t) => t.interaction?.level === "L2"),
      hasL3: visibleCandidates.some((t) => t.interaction?.level === "L3"),
    };

    // TASK-142：静态 system 与动态运行时快照拆分（默认开；includeRuntimeContext=false 回退旧内联形态）
    const splitRuntime = promptCfg.includeRuntimeContext !== false;
    const sandboxCfg = splitRuntime
      ? await this.services.configResolver?.resolve("security").catch(() => undefined)
      : undefined;

    const runtimeEnv = collectRuntimeEnv(workspace.rootPath);
    messages.push({
      role: "system",
      content: buildSystemPrompt({
        workspace,
        effectiveMode,
        env: runtimeEnv,
        sessionSystemContext: [
          session.systemContext,
          req.modeSystemContext,
        ]
          .filter((s): s is string => typeof s === "string" && s.trim().length > 0)
          .join("\n\n") || undefined,
        skillCatalog,
        // 模式声明了技能面（含空白名单）→ 提示词明示仅允许目录内技能，避免模型
        // 经文件/命令工具去技能目录「翻」未授权技能
        skillsRestricted: modeRefs.skills !== undefined,
        references: referencesResolved,
        projectInstructions,
        // 已连接 MCP server 全貌（instructions + 命名空间工具清单）：
        // 模型开局即知各 server 是谁、官方建议怎么用（server 级开关关闭者不在投影中）
        // MCP 面 = MCP 工具级白/黑名单（兼容旧 server 名）：brief 按「命中名单的
        // server 或其工具」过滤，工具列表同步裁剪，避免提示词声明被禁用的工具
        mcpBriefs: filterMcpBriefsByRef(this.services.mcpServerBriefs?.() ?? [], modeRefs.mcp),
        // 工作区记忆摘要（TASK-179）：use=true 且仓储在场时注入会话期快照（缺省不注入）
        memoryDigest,
        // 本轮模型可见工具名全集（exposure.visible 投影）：环境块内 bash_run
        // 执行机制提示按真实可见性注入——被 builtInTools 裁剪的工具不出现在提示词
        visibleToolNames: visibleCandidates.map((t) => t.name),
        deferredTools: shouldDeferTools
          ? deferrableCandidates.map((t) => ({
              name: t.name,
              description: t.description,
              ...(t.catalogSummary ? { catalogSummary: t.catalogSummary } : {}),
            }))
          : [],
        promptConfig: {
          customInstructions: promptCfg.customInstructions as string,
          includeEnvironmentBlock: promptCfg.includeEnvironmentBlock as boolean,
          includePermissionBlock: promptCfg.includePermissionBlock as boolean,
          includeRuntimeContext: promptCfg.includeRuntimeContext as boolean,
          finishTaskEnforced: finishTaskMode === "enforced",
          // 上下文自管教学块与工具可见性同源：harness 模式工具隐藏、教学块不注入
          contextManagementMode:
            contextManagementMode === "harness" ? undefined : contextManagementMode,
          // hasL1 兜底：UI 工具全关但 requiresApproval 工具可见（纯审批场景）时
          // 仍注入 cancel 合法性指引——方案 §3.3 口径，不能被旧门控吞掉
          includeUiInteractionBlock: hasVisibleUiTools || uiInteractionCapabilities.hasL1,
          uiInteractionCapabilities,
        },
      }),
    });
    if (splitRuntime) {
      // 独立 system 快照：history-builder 回放会跳过所有 system 消息，故每轮自动刷新且不污染历史
      messages.push({
        role: "system",
        content: buildRuntimeContextSnapshot({
          workspace,
          effectiveMode,
          env: runtimeEnv,
          sandboxProvider: sandboxCfg?.sandboxProvider as SandboxEnforcement | undefined,
          sandboxNetworkProfile: sandboxCfg?.sandboxNetworkProfile as "allowlist" | "open" | undefined,
          includePermissionBlock: promptCfg.includePermissionBlock as boolean,
        }),
      });
    }

    // 历史重建（压缩折叠 + checkpoint 快照回放 + 追加本轮用户输入）
    // TASK-101（v0.14 转正）：请求显式携带 resumeFromCheckpointId 时，以该
    // checkpoint 的 messagesSnapshot 为历史起点续跑（诚实归因 TURN_RESUMED ops
    // 事件 + turn_start.resumed 归因字段；副作用豁免由宿主声明式给出，豁免内
    // 工具命中重放表时回放原值不重发）。请求不携带或快照缺失 → 一律回落常规
    // history-builder 口径（行为不变）。
    const resumeSnapshot = await (async () => {
      if (!req.resumeFromCheckpointId) return null;
      for (const turn of session.turns) {
        const cp = turn.checkpoints?.find((c) => c.id === req.resumeFromCheckpointId);
        if (!cp) continue;
        // W2 拆行：turn.checkpoints 是元数据（无快照）→ 独立集合点查完整实体；
        // legacy 内联形态直接用行内快照。
        const inline = (cp as CheckpointEntity).messagesSnapshot;
        if (Array.isArray(inline) && inline.length > 0) return cp as CheckpointEntity;
        const full = await this.services.checkpointsRepo?.getById(session.id, turn.id, req.resumeFromCheckpointId);
        if (full && Array.isArray(full.messagesSnapshot) && full.messagesSnapshot.length > 0) return full;
      }
      return null;
    })();
    // TASK-101 续跑重放表：从快照提取「豁免清单内工具」的 (name, args) -> 原值结果。
    // 模型续跑中重发一致调用时，executor 短路回放原值、不重发执行器（幂等确定性重放）；
    // 清单外工具不在表中 = 真实重发（保守默认）。
    const resumeReplayResults = resumeSnapshot
      ? buildSnapshotReplayMap(
          resumeSnapshot.messagesSnapshot as ChatMessage[],
          req.resumeSideEffectFreeTools ?? []
        )
      : undefined;
    if (resumeSnapshot) {
      messages.push(
        // 过滤快照内旧 system 消息（旧静态提示与旧运行时快照）：仅保留本轮开头注入的最新 system，
        // 否则续跑会出现新旧时间/权限/沙箱策略并存，且重复 checkpoint 会让 system 消息成倍累积
        ...(resumeSnapshot.messagesSnapshot as ChatMessage[])
          .filter((m) => m.role !== "system")
          .map((m) => ({ ...m })),
        // 诚实续跑注释：快照之后的执行进度与副作用状态未知——模型重做清单外
        // 副作用操作前必须先核实现状（先读后写）；豁免清单内工具可安全重放
        {
          role: "system",
          content:
            `本会话从 checkpoint 续跑：历史恢复至快照边界，快照之后的执行进度与副作用状态未知。` +
            `重做有副作用的操作（写入/执行/发送类）前，先核实现状再行动（先读后写）。`,
        },
        { role: "user", content: req.prompt }
      );
      ops.turnResumed(resumeSnapshot.id);
    } else {
      // W2 拆行：会话级最新快照（含此前所有轮次内容）交给 history-builder 做
      // 单快照重放；无独立仓储（inline 形态）时保持逐轮快照回放，行为不变。
      const latestSnapshot = this.services.checkpointsRepo
        ? ((await this.services.checkpointsRepo.latestWithSnapshot(session.id))
            ?.messagesSnapshot as ChatMessage[] | undefined) ?? null
        : null;
      messages.push(
        ...buildHistoryMessages({ session, currentPrompt: req.prompt, latestSnapshot })
      );
    }

    // TASK-098：斜杠技能调用——提示词以连续的 /name 令牌开头时逐个解析注入
    // （评审 N5：支持 /a /b 任务 多技能调用；首个非技能令牌处停止，其后内容是
    // 任务本体）。运行时/文件级禁用的技能 get() 返回 undefined → 链在此停止、
    // 剩余原文照常入上下文（诚实不注入）。注入位置：历史之后、本轮 user 消息
    // 之前（与提问相邻，技能知识限定本轮任务语境）。
    if (this.services.skillRegistry && messages.length > 1) {
      let rest = req.prompt;
      const injectedSkills: Array<{ name: string; body: string }> = [];
      for (;;) {
        const m = /^\/([a-z0-9]+(?:-[a-z0-9]+)*)(?:\s|$)/.exec(rest);
        if (!m) break;
        // 模式技能面是硬边界：白名单之外的技能不注入（与 skill 工具门控同源）
        if (!isNameAllowedByRef(m[1], modeRefs.skills)) break;
        const body = await this.services.skillRegistry.get(m[1], workspace.rootPath);
        if (!body || !body.trim()) break; // 未知/禁用/文件级禁用：停止链
        injectedSkills.push({ name: m[1], body });
        rest = rest.slice(m[0].length);
      }
      for (const skill of injectedSkills) {
        messages.splice(messages.length - 1, 0, {
          role: "user",
          content:
            // 前缀与 history-builder 的回放透传识别共享同一常量（评审 R2）
            `${SLASH_SKILL_INJECTION_PREFIX}${skill.name} 调用了技能。以下是该技能的操作知识` +
            `（用户显式调用，请按其指导执行接下来的任务）：\n\n${skill.body}`,
        });
        console.log(`[Vuagent AgentLoop] Slash skill invoked: /${skill.name}`);
      }
    }

    // 视觉通道（能力运行时 P2）：本轮携带图片时，把「本轮 user 消息」升级为
    // 多模态 content parts（buildHistoryMessages 追加的最后一条即本轮输入）。
    // 历史轮次的图片不进上下文：checkpoint 落库前已把 base64 降级为 [图片] 占位
    // （TASK-083，见 sanitizeMessagesForCheckpoint），history-builder 对历史图片轮的
    // user 消息注入同款占位文本，明示模型该轮曾有图。
    if (req.images && req.images.length > 0 && messages.length > 0) {
      const last = messages[messages.length - 1];
      if (last.role === "user") {
        last.content = [
          { type: "text", text: req.prompt },
          ...req.images.map((img) => ({
            type: "image_url" as const,
            image_url: { url: `data:${img.mediaType};base64,${img.data}` },
          })),
        ];
      }
    }

    {
      const ev = telemetry.recordEvent({
        at: startAt,
        lane: "input",
        role: "user",
        title: t("s.agentLoop.userInputTitle"),
        detail: req.prompt,
      });
      yield { type: "traj", event: clipTrajectoryEvent(ev) };
    }

    const checkpoints: CheckpointEntity[] = [];
    let currentStep = 0;
    const currentMsgId = `msg-${turnId}`;

    // 模型自管上下文（TASK-104/105）：每轮构造观察+归档句柄，经 ToolStepExecutorDeps
    // 透传进工具执行上下文——逐调用穿线，并发轮次下天然按调用隔离（评审修复：
    // 原 broker 单槽发布点在并发轮次下存在跨轮串扰，且与 ctx.contextHandle 通道重复）。
    // archiveRange 走「V1–V7 校验 → sessionRepo.update 写库 → 原地 splice 投影」顺序
    // （投影事实源 = archives 记录，快照只是加速缓存）。
    // 预算口径与压缩水位同源（评审 O-1 拍板）：hybrid 抬高滑窗水位给模型更大自主区间，
    // 读数预算必须随之抬高，否则 remainingTokens 会系统性偏低、诱发无谓归档。
    // 预算比例 = 策略模块解析的生效值（与审视面同源，勿在此另算）
    const effectiveBudgetRatio = contextPolicy.effectiveBudgetRatio;
    let currentStepToolDefsTokens = 0;
    const contextHandle = new LiveContextHandle({
      t,
      messages,
      compactor: this.compactor,
      effectiveWindowTokens: effectiveContextWindow,
      budgetRatio: effectiveBudgetRatio,
      getToolDefinitionsTokens: () => currentStepToolDefsTokens,
      session: { id: session.id, turns: session.turns },
      initialArchives: session.archives,
      limits: {
        minFreedTokens: contextArchiveMinFreedTokens,
        keepRecentTurns: contextArchiveKeepRecentTurns,
        maxOriginalBytes: contextArchiveMaxOriginalBytes,
      },
      persistArchives: async (archives) => {
        await this.services.sessionRepo.update(session.id, { archives });
      },
      // CONTEXT_ARCHIVED / CONTEXT_RECALL / CONTEXT_ARCHIVE_REJECTED 运维事件（TASK-106）
      onEvent: (event) =>
        this.ops.emit({
          type: event.kind === "rejected" ? "warn" : "info",
          at: Date.now(),
          sessionId: session.id,
          turnId,
          code:
            event.kind === "archived"
              ? "CONTEXT_ARCHIVED"
              : event.kind === "recalled"
                ? "CONTEXT_RECALL"
                : "CONTEXT_ARCHIVE_REJECTED",
          detail: event.detail,
        }),
    });
    // 压力警告注入的步级冷却与每轮封顶（防重复刷屏；NOOA 三件套之「警告」）。
    // 评审 R-5：另设「检查冷却」——低于水位时若每步都全量 estimateTokens，
    // 会让 hybrid 默认模式每步多一次 BPE 编码（长上下文实测性开销）。
    // 检查本身也按冷却步频执行，代价降到 1/cooldown；代价是压力跨过水位的
    // 感知延迟最多 cooldown 步（默认 3 步，可接受）。
    let lastPressureWarnStep = -Infinity;
    let lastPressureCheckStep = -Infinity;
    let pressureWarnCount = 0;

    // 模型驱动解析：显式注入的驱动（ServerOptions.modelDriver，宿主/测试替身用）直接信任；
    // 缺省时按所选模型档案逐轮构造 OpenAI 兼容驱动
    const injectedDriver = this.services.modelDriver;
    // 凭据判定按**预设**而非 id 白名单：本地无鉴权供应商（ollama / lmstudio / 未来的）
    // 一律免密钥，否则会被误踢进沙箱演示分支（评审 R2）
    const hasApiKey = Boolean(
      modelProfile.apiKey || fallbackApiKeyEnv(modelProfile) || !profileNeedsApiKey(modelProfile)
    );

    if (!injectedDriver && !this.services.driverFactory && !hasApiKey) {
      // 未配置大模型 API Key 时进入演示轮次分支（TASK-005：演示脚本剥离至 core/demo-turn.ts，核心引擎保持纯净）
      // TASK-008：携带与主流程同口径的上下文快照与占用估算，演示轮次同样落 checkpoint——
      // 历史可恢复、手动压缩在演示会话上同样可用
      yield* runDemoTurn(
        {
          workspace,
          sessionId: session.id,
          prompt: req.prompt,
          attachments: req.attachments,
          modelProfileName: modelProfile.name,
          modelProfileProvider: modelProfile.provider,
          messageId: currentMsgId,
          turnId,
          startAt,
          messagesSnapshot: sanitizeMessagesForCheckpoint(messages),
          usage: {
            promptTokens: this.compactor.estimateTokens(messages),
            parts: this.compactor.estimateParts(messages),
          },
        },
        (turnEntity) => this.services.sessionRepo.appendTurn(session.id, turnEntity)
      );

      // TASK-060：演示分支补 ops turn_finish 配对——ops.turnStart 对全部轮次发出，
      // 此分支此前 yield* 后直接 return 绕过主流程收尾，运维台账出现孤立 turn_start。
      // stepCount/totalTokens 与 demo-turn 落库 TurnEntity 的演示脚本固定口径一致。
      ops.turnFinish({
        status: "done",
        stepCount: 1,
        durationMs: Date.now() - startAt,
        totalTokens: 256,
      });
      return;
    }

    let accumulatedContent = "";
    let accumulatedThought = "";
    let lastContextTokens = 0;
    const accumulatedCards: Array<{ id: string; type: string; data: any }> = [];
    /**
     * 任务计划最新态（ui_agent_plan 工具结果的跟踪镜像）：
     * 模型收尾步常漏调最后一次计划更新（最后一步停在 running）——终态时
     * 由 finalizePlanForTerminal 兜底归一（done→running 置 done；error/中止置 error），
     * 既即时下发给实时前端，也持久化供历史恢复（此前真实轮次不落 plan，刷新后计划条消失）。
     */
    let latestPlan: TurnFinalState["plan"] | null = null;
    /** provider 完成原因（本步流 done 携带）：length = 输出被 max_tokens 截断 */
    let modelFinish: string | undefined;
    /** 工具执行流透传器：旁路记录最近一次 ui_agent_plan 的计划态（事件本身原样下发） */
    async function* trackPlanEvents(
      stream: AsyncIterable<HarnessStreamEvent>
    ): AsyncGenerator<HarnessStreamEvent> {
      for await (const ev of stream) {
        if (ev.type === "tool_call_result" && ev.toolName === "ui_agent_plan" && ev.status === "done") {
          const props = (ev.data as { props?: { title?: unknown; steps?: unknown } } | null | undefined)?.props;
          if (props && Array.isArray(props.steps)) {
            latestPlan = {
              title: typeof props.title === "string" && props.title ? props.title : t("s.agentLoop.planTitleFallback"),
              steps: props.steps as NonNullable<TurnFinalState["plan"]>["steps"],
            };
          }
        }
        yield ev;
      }
    }
    /**
     * 计划终态归一：done 轮将 running 步骤置 done；error/中止/截断轮置 error。
     * pending 步骤保持原样（模型未执行的步骤不虚报完成）。changed=false 时
     * 不额外下发计划事件（避免与模型的最后一次正常更新重复闪烁），但照常落库。
     */
    function finalizePlanForTerminal(
      terminal: "done" | "error"
    ): { plan: NonNullable<TurnFinalState["plan"]>; changed: boolean } | null {
      if (!latestPlan) return null;
      let changed = false;
      const steps = latestPlan.steps.map((s) => {
        if (s.status === "running") {
          changed = true;
          return { ...s, status: (terminal === "done" ? "done" : "error") as "done" | "error" };
        }
        return s;
      });
      return { plan: { title: latestPlan.title, steps }, changed };
    }
    /** 非正常收尾的分类码（中止/超时/预算），正常 done 为 undefined */
    let turnFinishCode: HarnessOpsCode | undefined;
    /** R8：中止成因（协议 reason 枚举），落库持久化供历史恢复呈现徽标 */
    let abortedReasonForPersist: "user" | "timeout" | "preempt" | "token_budget" | undefined;
    /** 单轮 token 预算熔断触发标记（与看门狗共用 watchdogController 中止通道） */
    let tokenBudgetFired = false;
    /** 单轮累计消耗（计费口径：输入+输出跨步求和） */
    let runTokensUsed = 0;
    /** 模型重试/降级通知缓冲：驱动回调收集，在流推进点即时下发为 traj 事件（前端不再静默干等） */
    const pendingModelNotices: Array<{
      at: number;
      title: string;
      detail: string;
      noticeKind: "retry" | "fallback";
    }> = [];
    const resiliencePolicy = resolveResiliencePolicy({
      requestTimeoutMs: Number(execCfg.modelRequestTimeoutMs),
      maxRetries: Number(execCfg.modelMaxRetries),
    });
    const drainModelNotices = (): HarnessStreamEvent[] =>
      pendingModelNotices.splice(0).map((n) => ({
        type: "traj",
        event: clipTrajectoryEvent(
          telemetry.recordEvent({
            at: n.at,
            lane: "model",
            role: "system",
            title: n.title,
            detail: n.detail,
            noticeKind: n.noticeKind,
          })
        ),
      }));
    /** 轮次收尾形态：explicit（finish_task 显式宣告）/ natural（自然停机）/ truncated（步数耗尽）；中止时 undefined */
    let finishReason: "explicit" | "natural" | "truncated" | undefined;

    // TASK-049 即时落库：轮次开始即落 running 行（中途崩溃留痕），
    // 每 step 增量更新，终态 appendTurn upsert 兜底（幂等替换，不产生重复行）
    await persistence.appendRunningRow({ prompt: req.prompt, startAt, attachments: req.attachments });

    /** TASK-091：step 进度改为防抖缓冲（scheduleProgress），窗口到期/HITL 挂起前统一落盘 */
    const persistProgress = (): void => {
      persistence.scheduleProgress(
        {
          content: accumulatedContent,
          thought: accumulatedThought,
          cards: accumulatedCards,
          stepCount: currentStep,
          checkpoints,
          contextTokens: lastContextTokens,
        },
        startAt
      );
    };

    // TASK-048 整轮看门狗：独立 controller + 定时器，与客户端 abort 信号合并。
    // 超时/用户停止共用同一收尾路径（中止 → 抽干 → 落库），消息按 watchdogFired 区分成因。
    // 看门狗禁用（turnTimeoutMs=0）时不设定时器、runSignal 只挂客户端 abort。
    const watchdogController = new AbortController();
    let watchdogFired = false;
    // budgetGate 挂起协调（budget-softlanding-design §4 拍板②）：看门狗改 deadline 驱动——
    // 预算询问 await 期间 clearTimeout 暂停（挂起等答复不算超时），恢复后按剩余重启；
    // 批准 timeoutMs patch 时按新上限重算。gate 缺省路径 restart 恒等价原 setTimeout。
    let watchdogDeadline = watchdogDisabled ? 0 : Date.now() + turnTimeoutMs;
    const fireWatchdog = (): void => {
      watchdogFired = true;
      watchdogController.abort();
    };
    let watchdogTimer = watchdogDisabled ? null : setTimeout(fireWatchdog, turnTimeoutMs);
    /** 暂停看门狗（预算询问挂起期间）：返回剩余毫秒（未启用返回 0） */
    const pauseWatchdog = (): number => {
      if (watchdogDisabled || !watchdogTimer) return 0;
      const remaining = Math.max(0, watchdogDeadline - Date.now());
      clearTimeout(watchdogTimer);
      watchdogTimer = null;
      return remaining;
    };
    /** 重启看门狗：remainingMs>0 按剩余重启；<=0（未启用/异常）按当前预算上限重启 */
    const resumeWatchdog = (remainingMs: number): void => {
      if (watchdogDisabled) return;
      const wait = remainingMs > 0 ? remainingMs : Math.max(1, budgetCtl.wallBudgetMs);
      watchdogDeadline = Date.now() + wait;
      watchdogTimer = setTimeout(fireWatchdog, wait);
    };
    // TASK-060：AbortSignal.any 原生组合（替代已废弃的 combineAbortSignals）
    const runSignal = !watchdogDisabled
      ? abortSignal
        ? AbortSignal.any([abortSignal, watchdogController.signal])
        : watchdogController.signal
      : (abortSignal ?? watchdogController.signal);
    const abortMessage = () =>
      tokenBudgetFired
        ? `本轮累计 token 消耗（${runTokensUsed}）已达预算上限（${budgetCtl.runTokensBudget}），已自动中止并保留已完成进度`
        : watchdogFired
        ? `本轮执行已超时（看门狗上限 ${turnTimeoutSeconds}s），已自动中止并保留已完成进度`
        : "Agent execution was aborted by client";

    // 模型驱动解析（每轮一次，自 while 内联提升）：注入驱动直接信任；
    // 否则主档案 + 按序降级链——仅「流开始前」的限流/服务端/网络类失败触发切换
    //（诚实重试边界，见 FallbackChainDriver）；auth/请求非法/窗口溢出不降级。
    const hasProfileCreds = (profile: ModelProfileEntity) =>
      Boolean(
        this.services.driverFactory ||
          profile.apiKey ||
          fallbackApiKeyEnv(profile) ||
          !profileNeedsApiKey(profile)
      );
    const buildProfileDriver = (profile: ModelProfileEntity) =>
      // 协议路由收敛到 driver-factory：按预设表的 protocol 决定驱动（评审 C1——
      // 此前只看 provider==="anthropic"，MiniMax 这类 Anthropic 兼容网关会被错发 OpenAI 载荷）
      buildDriverForProfile(profile, {
        ...(this.services.driverFactory ? { injected: this.services.driverFactory(profile) } : {}),
        // TASK-099：prompt caching 档位（配置中心 execution.promptCaching，缺省 auto；
        // 函数形态逐请求求值——运行中改档下一请求生效）
        promptCaching: () => (execCfg.promptCaching === "off" ? "off" : "auto"),
        // TASK-051：TASK-048 韧性层的重试遥测接缝 → model_retry 运维事件 + 即时 traj 通知
        resilience: resiliencePolicy,
        onRetry: (info) => {
          ops.modelRetry(info);
          pendingModelNotices.push({
            at: Date.now(),
            noticeKind: "retry",
            title: t("s.agentLoop.modelRetryTitle", {
              attempt: info.attempt,
              max: resiliencePolicy.maxRetries,
              seconds: Math.round(info.delayMs / 100) / 10,
            }),
            detail: `${info.errorClass}: ${info.reason}`,
          });
        },
      });

    let effectiveDriver: IModelDriver;
    if (injectedDriver) {
      effectiveDriver = injectedDriver;
    } else {
      const attempts: FallbackAttempt[] = [
        { name: modelProfile.name, model: modelProfile.model, driver: buildProfileDriver(modelProfile) },
      ];
      const fallbackIds = modelFallbackIdsCfg
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      if (fallbackIds.length > 0) {
        const allProfiles = await this.services.settingsRepo.listProfiles();
        for (const id of fallbackIds) {
          const fp = allProfiles.find((p) => p.id === id);
          if (!fp || fp.id === modelProfile.id || !hasProfileCreds(fp)) continue;
          attempts.push({ name: fp.name, model: fp.model, driver: buildProfileDriver(fp) });
        }
      }
      effectiveDriver =
        attempts.length > 1
          ? new FallbackChainDriver(attempts, (notice) => {
              ops.modelFallback({
                from: notice.from,
                to: notice.to,
                errorClass: notice.errorClass,
                reason: notice.reason,
              });
              pendingModelNotices.push({
                at: notice.at,
                noticeKind: "fallback",
                title: t("s.agentLoop.modelFallbackTitle", { from: notice.from, to: notice.to }),
                detail: notice.reason,
              });
            })
          : attempts[0].driver;
    }

    try {
      // TASK-050/049：轮次开始即落 running 行（中途崩溃留痕）已在上方完成；
      // TASK-054：控制事件 turn_start 先于首个数据事件（前端据此进入 loading 态）；
      // TASK-101（v0.14 转正）：续跑轮次携带 resumed 归因字段（前端徽标数据源）

      yield {
        type: "turn_start",
        turnId,
        startedAt: startAt,
        ...(resumeSnapshot
          ? { resumed: true, resumedCheckpointId: resumeSnapshot.id }
          : {}),
      };

      // 4. 进入 ReAct 核心回环
      while (currentStep < budgetCtl.maxStepsBudget) {
        if (runSignal.aborted) {
          // R5 修复：成因经 mapAbortCause 集中映射（token 预算 > watchdog > signal.reason=new_task > user），
          // hub abort(kind) 透传的 preempt 不再被误记为 TURN_ABORTED
          const cause = mapAbortCause({ watchdogFired, tokenBudgetFired, signalReason: runSignal.reason });
          ops.abort({ reason: cause.opsReason, code: cause.code });
          // TASK-054：aborted 控制事件取代旧假 text_delta 文案
          yield {
            type: "aborted",
            turnId,
            reason: cause.protocolReason,
          };
          yield { type: "error", message: abortMessage(), code: cause.code };
          turnFinishCode = cause.code;
          abortedReasonForPersist = cause.protocolReason;
          break;
        }

        currentStep++;

        // envoy 预算软着陆（budget-softlanding-design §3/§4，TASK-176）：
        // 步边界预算水位检查收进 BudgetGateController——预警挂起/patch/软着陆
        // 全部在控制器内；loop 只负责把收尾提醒注入 messages。不传 gate 时无操作。
        const softLandingText = await budgetCtl.checkStepBoundary({
          currentStep,
          runTokensUsed,
          isAborted: () => runSignal.aborted,
          hooks: { pauseWatchdog, resumeWatchdog, persistProgress },
        });
        if (softLandingText) messages.push({ role: "user", content: softLandingText });

        // 先构造本步的 toolsDefinition（保前缀缓存：基础集合用轮次起点快照 + 字典序，
        // 轮内经 tool_search 新激活的工具追加在末尾），再据此计算工具定义 Token 开销并扣除预算
        const stepHideToolNames = new Set(baseHideToolNames);
        if (shouldDeferTools) {
          for (const deferredName of deferredToolByName.keys()) {
            if (!activatedDeferredSet.has(deferredName)) {
              stepHideToolNames.add(deferredName);
            }
          }
        }
        const toolsDefinition = this.services.toolRegistry.toModelToolDefinitions({
          disabledNames: snapshotDisabledNames,
          hideTools: stepHideToolNames.size > 0 ? stepHideToolNames : undefined,
          appendOrder:
            activatedDeferredOrder.length > 0 ? activatedDeferredOrder : undefined,
        });
        currentStepToolDefsTokens =
          this.compactor.estimateToolDefinitionsTokens(toolsDefinition);

        // 模型自管上下文 · 压力警告（TASK-104）：占用（含工具定义）超过 contextPressureWarnRatio 水位时
        // 注入一次 user 提示（持久化随 checkpoint，history-builder 按 marker 原序透传）。
        // 仅 hybrid/model 模式生效（harness 下工具对模型隐藏，提示无意义）；冷却 + 每轮 ≤2 条。
        if (
          contextManagementMode !== "harness" &&
          pressureWarnCount < 2 &&
          currentStep - lastPressureWarnStep >= contextPressureWarnCooldownSteps &&
          currentStep - lastPressureCheckStep >= contextPressureWarnCooldownSteps
        ) {
          lastPressureCheckStep = currentStep;
          const usedTokens =
            this.compactor.estimateTokens(messages) + currentStepToolDefsTokens;
          const warnBudget = Math.floor(effectiveContextWindow * contextPressureWarnRatio);
          if (usedTokens > warnBudget) {
            const windowPct = Math.min(100, Math.round((usedTokens / effectiveContextWindow) * 100));
            messages.push({
              role: "user",
              content:
                `${CONTEXT_PRESSURE_PREFIX} 当前上下文占用约 ${usedTokens} tokens` +
                `（窗口的 ${windowPct}%，警告水位 ${warnBudget}）。` +
                "若早期历史对当前任务已无直接依赖，建议先调用 context_status 复核占用，" +
                "并考虑折叠早期块；不强制。",
            });
            lastPressureWarnStep = currentStep;
            pressureWarnCount += 1;
          }
        }
        // 裁剪阈值跟随模型真实窗口（扣除本步 tools 定义占用）：
        // TASK-108 model 臂语义：仅模型自管——自动滑窗不跑（压力警告仍注入），
        // 框架只在 provider 溢出时走 manualCompact 自愈（下方 catch 分支不受影响）。
        const maxMessageBudget = Math.max(
          1_000,
          Math.floor(effectiveContextWindow * effectiveBudgetRatio) -
            currentStepToolDefsTokens
        );
        const compactedMessages =
          contextManagementMode === "model"
            ? this.compactor.sanitize(messages)
            : this.compactor.compact(messages, {
                // hybrid 用抬高水位（O-1）：让模型先有机会归档，滑窗只做最后兜底
                maxTokens: maxMessageBudget,
              });

        let stepContent = "";
        let stepThought = "";
        const pendingToolCalls: Map<
          number,
          { id: string; name: string; argumentsStr: string }
        > = new Map();

        // 调用模型流式输出（effectiveDriver 已在轮次开始前装配：注入驱动或主档案+降级链）
        // 推理档位并入 parameters：OpenAI 兼容端点经 ...parameters 展开自然到达
        // reasoning_effort；Anthropic 原生驱动在请求构造时映射为 thinking budget
        const createModelStream = (msgs: ChatMessage[]) =>
          effectiveDriver.generateStream({
            model: modelProfile.model,
            messages: msgs,
            tools: toolsDefinition,
            parameters: {
              ...modelProfile.parameters,
              ...(reasoningEffort ? { reasoning_effort: reasoningEffort } : {}),
              ...(typeof declaredMaxOutput === "number" && declaredMaxOutput > 0
                ? { max_tokens: declaredMaxOutput }
                : {}),
            },
            abortSignal: runSignal,
            sessionId: session.id,
            turnId,
          });

        let activeStream = createModelStream(compactedMessages);
        let streamIterator = activeStream[Symbol.asyncIterator]();
        let chunkResult: IteratorResult<ModelStreamChunk>;

        try {
          chunkResult = await streamIterator.next();
          // 首 chunk 前若发生了退避重试，先下发重试状态通知
          for (const ev of drainModelNotices()) yield ev;
        } catch (err: unknown) {
          for (const ev of drainModelNotices()) yield ev;
          // 诚实自愈边界：在流尚未吐出任何 chunk 前若遭遇模型端 400 上下文超限（context_overflow），
          // 触发一次紧急深度压缩折叠历史并自动重试
          if (err instanceof ClassifiedModelError && err.errorClass === "context_overflow") {
            const emergencyMessages = this.compactor.manualCompact(compactedMessages, {
              keepTokens: Math.max(1000, Math.floor(effectiveContextWindow * 0.5)),
            }).messages;
            this.ops.emit({
              type: "warn",
              at: Date.now(),
              code: "MODEL_CONTEXT_OVERFLOW_AUTO_HEAL",
              sessionId: session.id,
              turnId,
              detail: "遭遇模型端上下文溢出 (400)，触发紧急深度压缩并自动重试",
            });
            activeStream = createModelStream(emergencyMessages);
            streamIterator = activeStream[Symbol.asyncIterator]();
            chunkResult = await streamIterator.next();
            for (const ev of drainModelNotices()) yield ev;
          } else {
            throw err;
          }
        }

        // 每步流开始重置：finish 只描述本步（防上一步 length 残留误判本步）
        modelFinish = undefined;
        while (!chunkResult.done) {
          const chunk = chunkResult.value;
          if (runSignal.aborted) break;

          // provider 完成原因透传：length = 输出被 max_tokens/预算截断，
          // 不得静默标 natural（见 step 尾部的截断处理）
          if (chunk.type === "done" && chunk.finish) modelFinish = chunk.finish;

          if (chunk.type === "usage" && chunk.usage) {
            telemetry.addTokens(chunk.usage.promptTokens, chunk.usage.completionTokens, {
              reasoningTokens: chunk.usage.reasoningTokens,
              cachedTokens: chunk.usage.cachedTokens,
              cacheCreationTokens: chunk.usage.cacheCreationTokens,
            });
            // 单轮 token 预算熔断：计费口径（输入+输出）跨步累计，超限即经看门狗通道中止
            //（mapAbortCause 按 tokenBudgetFired 优先分流成因，保留已完成进度落库）
            runTokensUsed += chunk.usage.promptTokens + chunk.usage.completionTokens;
            if (budgetCtl.runTokensBudget > 0 && runTokensUsed >= budgetCtl.runTokensBudget && !tokenBudgetFired) {
              tokenBudgetFired = true;
              watchdogController.abort();
            }
            // 窗口占用口径（与 Codex/Claude Code 一致）：promptTokens 为本步发送的全部上下文
            // （ReAct 每步重发历史，取"最近一次调用"即当前真实占用），前端直接覆盖展示；
            // 跨步累加值仅作为计费口径存入 telemetry.totalTokens，不推给窗口仪表。
            lastContextTokens =
              chunk.usage.promptTokens + chunk.usage.completionTokens;
            // 协议级分段估算（system/history/tools）：按本步实际发送的上下文统计，
            // 与 promptTokens 同口径。本步助手输出（completionTokens）并入 history 段——
            // 下一步起它就是重发历史的一部分，且最后一步的输出不会再有后续 usage 覆盖，
            // 并入后分段之和 ≈ totalTokens，仪表触发器文案与面板数值保持一致。
            const parts = this.compactor.estimateParts(
              compactedMessages,
              currentStepToolDefsTokens > 0
                ? { toolDefinitionTokens: currentStepToolDefsTokens }
                : undefined
            );
            const historyPart = parts.find((p) => p.kind === "history");
            if (historyPart) {
              historyPart.tokens += chunk.usage.completionTokens;
            } else if (chunk.usage.completionTokens > 0) {
              parts.push({
                id: "history",
                label: t("s.agentLoop.historyTrajLabel"),
                tokens: chunk.usage.completionTokens,
                kind: "history",
              });
            }
            yield {
              type: "usage",
              promptTokens: chunk.usage.promptTokens,
              completionTokens: chunk.usage.completionTokens,
              totalTokens: lastContextTokens,
              contextWindow: effectiveContextWindow,
              parts,
              // 分档计价数据源（能力运行时 P1）：端点不提供时字段缺省，前端旧版本兼容
              ...(chunk.usage.reasoningTokens !== undefined ? { reasoningTokens: chunk.usage.reasoningTokens } : {}),
              ...(chunk.usage.cachedTokens !== undefined ? { cachedTokens: chunk.usage.cachedTokens } : {}),
              ...(chunk.usage.cacheCreationTokens !== undefined
                ? { cacheCreationTokens: chunk.usage.cacheCreationTokens }
                : {}),
            };
          }

          if (chunk.type === "thought_delta" && chunk.text) {
            // 平铺累加（前端已按工具边界分段交错展示）。已知取舍：持久化的 thought
            // 无段落边界，刷新后恢复为顶部平铺样式，交错仅存在于实时流。
            accumulatedThought += chunk.text;
            stepThought += chunk.text;
            yield {
              type: "thought_delta",
              messageId: currentMsgId,
              delta: chunk.text,
            };
          }

          if (chunk.type === "text_delta" && chunk.text) {
            telemetry.recordFirstToken();
            stepContent += chunk.text;
            accumulatedContent += chunk.text;
            yield {
              type: "text_delta",
              messageId: currentMsgId,
              delta: chunk.text,
            };
          }

          if (chunk.type === "tool_call_delta" && chunk.toolCall) {
            const { index, id, name, argumentsDelta } = chunk.toolCall;
            let currentCall = pendingToolCalls.get(index);
            if (!currentCall) {
              currentCall = {
                id: id || `call-${Date.now()}-${index}`,
                name: name || "",
                argumentsStr: "",
              };
              pendingToolCalls.set(index, currentCall);

              if (currentCall.name) {
                yield {
                  type: "tool_call_start",
                  messageId: currentMsgId,
                  toolCallId: currentCall.id,
                  toolName: currentCall.name,
                };
              }
            } else {
              if (id) currentCall.id = id;
              if (name) currentCall.name = name;
            }

            if (argumentsDelta) {
              currentCall.argumentsStr += argumentsDelta;
              // 容错 Partial JSON 解析
              const partial = parsePartialJson(currentCall.argumentsStr);
              if (partial) {
                yield {
                  type: "tool_call_args_delta",
                  toolCallId: currentCall.id,
                  partialArgs: partial,
                };
              }
            }
          }

          chunkResult = await streamIterator.next();
          for (const ev of drainModelNotices()) yield ev;
        }

        // 重试 / 降级通知即时收敛为轨迹事件（模型 lane，前端流式指示器与时间线可见）
        for (const ev of drainModelNotices()) yield ev;

        // 保存本步骤助手的文本输出（Kimi K3 保留式思考：附带 reasoning_content）
        if (stepContent) {
          messages.push({
            role: "assistant",
            content: stepContent,
            ...(stepThought ? { reasoning_content: stepThought } : {}),
          });
          const ev = telemetry.recordEvent({
            at: Date.now(),
            lane: "model",
            role: "assistant",
            title: t("s.agentLoop.modelThinkingTitle"),
            detail: stepContent,
          });
          yield { type: "traj", event: clipTrajectoryEvent(ev) };
        }

        // 检查是否有工具调用
        if (pendingToolCalls.size === 0) {
          // 显式终态协议（enforced）：自然停机同样过交付断言——无实质产出的空跑
          // 不放行，注入纠偏指令继续执行；步数耗尽/中止信号在即则兜底放行
          if (finishTaskMode === "enforced" && !runSignal.aborted && currentStep < budgetCtl.maxStepsBudget) {
            const verdict = (this.services.deliverableAssertion ?? defaultDeliverableAssertion)({
              args: {},
              content: accumulatedContent,
              cardCount: accumulatedCards.length,
              stepCount: currentStep,
            });
            if (!verdict.ok) {
              messages.push({
                role: "user",
                content: `交付断言未通过：${verdict.reason} 请继续执行任务并产出实质内容，完成后调用 finish_task 宣告完成。`,
              });
              const ev = telemetry.recordEvent({
                at: Date.now(),
                lane: "tool",
                role: "tool",
                title: t("s.agentLoop.deliverableAssertionBlocked"),
                detail: verdict.ok ? "" : verdict.reason,
              });
              yield { type: "traj", event: clipTrajectoryEvent(ev) };
              await persistProgress();
              continue;
            }
          }
          // 自然停机（off 模式默认路径 / enforced 模式断言通过的兜底）。
          // finish_reason=length：输出被 max_tokens/推理预算截断；finish=eof：SSE 流
          // 无完成标记被掐断（代理/网关超时/网络抖动）——两者都诚实标记 truncated，
          // 正文追加可操作说明（前端可见、可重试），不静默标 done/natural
          if (modelFinish === "length" || modelFinish === "eof") {
            finishReason = "truncated";
            const note =
              modelFinish === "length"
                ? t("s.agentLoop.lengthTruncatedNote")
                : t("s.agentLoop.eofTruncatedNote");
            accumulatedContent += (accumulatedContent ? "\n\n" : "") + note;
            const ev = telemetry.recordEvent({
              at: Date.now(),
              lane: "model",
              role: "assistant",
              title:
                modelFinish === "length"
                  ? t("s.agentLoop.lengthTruncatedTitle")
                  : t("s.agentLoop.eofTruncatedTitle"),
              detail: note,
            });
            yield { type: "traj", event: clipTrajectoryEvent(ev) };
          } else {
            finishReason = "natural";
          }
          // 无工具调用，表示 Agent 任务已彻底完成。
          // 纯文本完成步同样落检查点（TASK-008 修复）：此前提前 break 跳过了末尾的
          // checkpoint 记录，纯对话轮次没有 messagesSnapshot——历史重建会丢失 assistant
          // 回复（上下文只剩连续 user 消息），手动压缩也取不到完整历史快照
          const cp: CheckpointEntity = {
            id: `cp-${turnId}-${currentStep}`,
            turnId,
            stepIndex: currentStep,
            messagesSnapshot: sanitizeMessagesForCheckpoint(messages),
            snapshotAt: Date.now(),
          };
          checkpoints.push(cp);
          // W2 拆行：快照即时 append 独立集合（fail-open），进度行不再背快照
          await persistence.appendCheckpoint(cp);
          await persistProgress();
          break;
        }

        // 整理工具调用对象入上下文（Kimi K3 保留式思考：工具调用 assistant 消息同样保留 reasoning_content）
        const callsArray = Array.from(pendingToolCalls.values());
        messages.push({
          role: "assistant",
          ...(stepThought ? { reasoning_content: stepThought } : {}),
          tool_calls: callsArray.map((c) => ({
            id: c.id,
            type: "function",
            function: {
              name: c.name,
              arguments: c.argumentsStr,
            },
          })),
        });

        // 显式终态协议（enforced）：finish_task 不进通用执行链——
        // 交付断言在此裁决：通过 → 成功结果喂回并宣告显式完成；未通过 →
        // 断言驳回文案喂回（isError 口径），模型继续产出实质内容。
        // 其余同步出现的工具调用照常执行，保证 tool_calls↔tool 配对完整
        const finishCall = callsArray.find((c) => c.name === FINISH_TASK_TOOL_NAME);
        // 禁用仲裁先行：用户禁用 finish_task（含轮中实时禁用）后，
        // 拦截语义失效——交还通用执行链按「已禁用」结构化报错回喂
        const finishCfgNow = finishCall
          ? await this.services.toolConfigRepo.get(FINISH_TASK_TOOL_NAME)
          : null;
        const finishDisabled =
          finishCall !== undefined &&
          (snapshotDisabledNames.has(FINISH_TASK_TOOL_NAME) ||
            finishCfgNow?.enabled === false);
        // 计划镜像前置同步（任务面板刷新回退修复）：ui_agent_plan 的调用参数即计划
        // 真值（工具执行只是渲染回执）。同步收尾（plan 更新与 finish_task 同批）时，
        // 并行批次的结果事件可能被收束吞掉、事件流镜像（trackPlanEvents）漏最后一次
        // 更新 → 终态落库停在中间态、刷新后计划回退。此处直接从参数流镜像，不依赖
        // 结果事件；事件流镜像保留（幂等同值，覆盖参数解析失败的场景）。
        for (const planCall of callsArray) {
          if (planCall.name !== "ui_agent_plan") continue;
          // 未执行的声明不镜像：执行链早败的 plan 调用不得污染落库/面板
          // （事件流镜像只在 status=done 更新，无此面）。对齐执行链三道闸：
          // ①轮首禁用快照（tools.deny/轮中实时禁用）；②未注册（模型幻觉调用）；
          // ③live 配置禁用（用户轮中关掉工具，与 finishCfgNow 同源的实时读取）
          if (snapshotDisabledNames.has(planCall.name)) continue;
          if (!this.services.toolRegistry.get(planCall.name)) continue;
          const liveCfg = await this.services.toolConfigRepo.get(planCall.name);
          if (liveCfg?.enabled === false) continue;
          try {
            const parsed = JSON.parse(planCall.argumentsStr || "{}");
            const steps = Array.isArray(parsed.steps) ? parsed.steps : undefined;
            if (!steps) continue;
            // ④schema 校验（与执行链 validateParams 同闸）：模型吐非法 steps
            // （status 枚举错/缺 id）时工具早败，垃圾声明不得进镜像落库
            if (!this.services.toolRegistry.validateParams(planCall.name, parsed).ok) continue;
            latestPlan = {
              title:
                typeof parsed.title === "string" && parsed.title
                  ? parsed.title
                  : t("s.agentLoop.planTitleFallback"),
              steps: steps as NonNullable<TurnFinalState["plan"]>["steps"],
            };
          } catch {
            // 模型输出半截/畸形 JSON 时跳过本调用——事件流镜像（执行成功才更新）兜底
          }
        }
        if (finishTaskMode === "enforced" && finishCall && !finishDisabled) {
          let parsedFinish: { summary?: string; deliverables?: unknown } = {};
          try {
            parsedFinish = JSON.parse(finishCall.argumentsStr || "{}");
          } catch {
            parsedFinish = parsePartialJson(finishCall.argumentsStr) || {};
          }
          const verdict = (this.services.deliverableAssertion ?? defaultDeliverableAssertion)({
            args: parsedFinish as Parameters<DeliverableAssertion>[0]["args"],
            content: accumulatedContent,
            cardCount: accumulatedCards.length,
            stepCount: currentStep,
          });
          const approved = verdict.ok;

          const restCalls = callsArray.filter((c) => c !== finishCall);
          if (restCalls.length > 0) {
            yield* trackPlanEvents(
              executeToolCallStep(
                {
                  toolConfigRepo: this.services.toolConfigRepo,
                  sessionRepo: this.services.sessionRepo,
                  toolRegistry: this.services.toolRegistry,
                  actionHub: this.services.actionHub,
                  ops,
                  contextHandle,
                  toolActivationHandle,
                  t,
                  // M5 审计面：逐调用标注执行环境级别（direct / seatbelt）
                  resolveEnforcement: () => this.resolveEnforcementLevel(),
                },
                {
                  calls: restCalls,
                  runSignal,
                  workspace,
                  sessionId: session.id,
                  effectiveMode,
                  sessionPermissionAtStart: session.permission,
                  approvalTimeoutMs,
                  bashTimeoutCeilingMs,
                  getContentLength: () => accumulatedContent.length,
                  accumulatedCards,
                  messages,
                  telemetry,
                  // TASK-091：挂起窗口（可达 180s）前强制落盘缓冲进度
                  beforeSuspend: () => persistence.flushProgress(),
                  parallelTools,
                  maxToolResultChars: liveToolResultMaxChars,
                  turnDisabledNames: turnExtraDisabled,
                  // TASK-101 续跑重放表（豁免清单内工具的原值结果；非续跑轮为 undefined）
                  replayResults: resumeReplayResults,
                }
              )
            );
          }

          messages.push({
            role: "tool",
            tool_call_id: finishCall.id,
            name: FINISH_TASK_TOOL_NAME,
            content: approved
              ? JSON.stringify({
                  finished: true,
                  summary: typeof parsedFinish.summary === "string" ? parsedFinish.summary : "",
                  deliverables: Array.isArray(parsedFinish.deliverables) ? parsedFinish.deliverables : [],
                })
              : `Error: 交付断言未通过：${(verdict as { ok: false; reason: string }).reason} 请继续完成任务、产出实质内容后再次调用 finish_task。`,
          });
          this.compactor.patchUnansweredToolCalls(messages);

          const ev = telemetry.recordEvent({
            at: Date.now(),
            lane: "tool",
            role: "tool",
            title: approved ? "任务显式完成（finish_task）" : "交付断言未通过（finish_task 驳回）",
            detail: typeof parsedFinish.summary === "string" ? parsedFinish.summary : "",
            result: approved ? undefined : (verdict as { ok: false; reason: string }).reason,
          });
          yield { type: "traj", event: clipTrajectoryEvent(ev) };

          const cpFinish: CheckpointEntity = {
            id: `cp-${turnId}-${currentStep}`,
            turnId,
            stepIndex: currentStep,
            messagesSnapshot: sanitizeMessagesForCheckpoint(messages),
            snapshotAt: Date.now(),
          };
          checkpoints.push(cpFinish);
          // W2 拆行：同上，即时 append 独立集合
          await persistence.appendCheckpoint(cpFinish);
          await persistProgress();

          if (approved) {
            finishReason = "explicit";
            break;
          }
          // 断言未通过：继续 ReAct（模型将看到驳回文案），步数预算照常消耗
          continue;
        }

        // 逐个执行工具调用（启停仲裁 → 工作区闸门 → 权限模式 → HITL 审批 → 执行 → 卡片收敛）
        yield* trackPlanEvents(
          executeToolCallStep(
            {
              toolConfigRepo: this.services.toolConfigRepo,
              sessionRepo: this.services.sessionRepo,
              toolRegistry: this.services.toolRegistry,
              actionHub: this.services.actionHub,
              ops,
              contextHandle,
              toolActivationHandle,
              t,
              // M5 审计面：逐调用标注执行环境级别（direct / seatbelt）
              resolveEnforcement: () => this.resolveEnforcementLevel(),
            },
            {
              calls: callsArray,
              runSignal,
              workspace,
              sessionId: session.id,
              effectiveMode,
              sessionPermissionAtStart: session.permission,
              approvalTimeoutMs,
              bashTimeoutCeilingMs,
              getContentLength: () => accumulatedContent.length,
              accumulatedCards,
              messages,
              telemetry,
              // TASK-091：挂起窗口（可达 180s）前强制落盘缓冲进度
              beforeSuspend: () => persistence.flushProgress(),
              parallelTools,
              maxToolResultChars: liveToolResultMaxChars,
              turnDisabledNames: turnExtraDisabled,
              // TASK-101 续跑重放表（豁免清单内工具的原值结果；非续跑轮为 undefined）
              replayResults: resumeReplayResults,
            }
          )
        );

        // 收敛半截工具调用：工具循环中被 abort 打断时，assistant.tool_calls 已入上下文
        // 但部分 tool 响应缺失；补占位结果保证 checkpoint 快照与下一轮恢复的历史
        // 对模型 API 始终合法（否则触发如 GLM 1214 "messages 参数非法"）
        this.compactor.patchUnansweredToolCalls(messages);

        // 记录本步检查点
        const cp: CheckpointEntity = {
          id: `cp-${turnId}-${currentStep}`,
          turnId,
          stepIndex: currentStep,
          messagesSnapshot: sanitizeMessagesForCheckpoint(messages),
          snapshotAt: Date.now(),
        };
        checkpoints.push(cp);
        // W2 拆行：快照即时 append 独立集合（fail-open），进度行不再背快照
        await persistence.appendCheckpoint(cp);
        // TASK-049：每 step 即时落库（含本步 checkpoint），崩溃时已完成步骤留痕
        await persistProgress();
      }

      // while 条件耗尽（非 break 退出）= 步数截断收尾（仅显式设置正数上限时可达，
      // 0=无上限时循环只能经 natural/explicit/中止路径退出）；中止路径 finishReason 保持 undefined
      if (!finishReason && !turnFinishCode) {
        finishReason = "truncated";
      }

      const totalDuration = Date.now() - startAt;

      // 计划终态兜底：模型收尾步忘更状态时归一 running 步骤（正常完成置 done；
      // 截断/中止置 error——truncated 是步数耗尽被迫收尾，running 步骤并未完成）。
      // changed 时即时补发计划事件，实时前端的计划条同步到最终态，不再停在 running。
      const planTerminal = abortedReasonForPersist || finishReason === "truncated" ? "error" : "done";
      const finalizedPlan = finalizePlanForTerminal(planTerminal);
      if (finalizedPlan?.changed) {
        yield {
          type: "ui_agent_plan",
          title: finalizedPlan.plan.title,
          steps: finalizedPlan.plan.steps,
        } as HarnessStreamEvent;
      }

      yield {
        type: "turn_end",
        stepCount: currentStep,
        durationMs: totalDuration,
      };

      // 5. 保存本轮会话（终态 upsert done 段 + 成本记账）
      await persistence.finalizeDone({
        prompt: req.prompt,
        attachments: req.attachments,
        content: accumulatedContent,
        thought: accumulatedThought,
        cards: accumulatedCards,
        abortedReason: abortedReasonForPersist,
        finishReason,
        stepCount: currentStep,
        checkpoints,
        durationMs: totalDuration,
        contextTokens: lastContextTokens,
        ...(finalizedPlan ? { plan: finalizedPlan.plan } : {}),
        startAt,
      });
      persistence.recordCost(modelProfile.model);

      // TASK-051：轮次正常收尾（turnFinishCode 存在时代表被中止/超时后收尾）
      ops.turnFinish({
        status: "done",
        stepCount: currentStep,
        durationMs: totalDuration,
        totalTokens: telemetry.exportSummary().tokens.totalTokens,
        code: turnFinishCode,
        finishReason,
        // provider 完成原因入日志：stop=模型真说完 / length=max_tokens 截断 /
        // eof=静默断流——排查「任务提前终止」的一手证据，不再靠日志推断
        ...(modelFinish ? { modelFinish } : {}),
      });
    } catch (err: unknown) {
      // R5 修复：catch 路径同样走集中映射（token 预算 > watchdog > 顶替 > user）
      const catchCause = mapAbortCause({ watchdogFired, tokenBudgetFired, signalReason: runSignal.reason });
      // 重试/降级通知兜底收敛：流中途异常时，本步流结束后的常规收敛点不会到达——
      // 在此补发已发生的重试与降级轨迹，运维台账与前端时间线不丢事实
      for (const ev of drainModelNotices()) yield ev;
      // TASK-054：信号中止在流内部以异常冒出时，先补 aborted 控制事件（区分成因）
      if (runSignal.aborted) {
        abortedReasonForPersist = catchCause.protocolReason;
        yield {
          type: "aborted",
          turnId,
          reason: catchCause.protocolReason,
        };
      }
      const rawMsg = err instanceof Error ? err.message : String(err);
      // TASK-048：看门狗触发的异常统一改为超时口径（卡在模型流/工具执行内部时
      // 异常从深处冒出，loop-top 检查来不及拦），成因区分不丢；token 预算熔断同口径优先
      const msg = tokenBudgetFired
        ? `本轮累计 token 消耗（${runTokensUsed}）已达预算上限（${budgetCtl.runTokensBudget}）：${rawMsg}`
        : watchdogFired
        ? `本轮执行已超时（看门狗上限 ${turnTimeoutSeconds}s）：${rawMsg}`
        : runSignal.aborted && err instanceof Error && /abort/i.test(rawMsg)
        ? abortMessage()
        : rawMsg;
      // TASK-051：终态分类码——信号中止按 catchCause / 已分类模型错误 / 其余执行失败
      const finishCode: HarnessOpsCode = runSignal.aborted
        ? catchCause.code
        : err instanceof ClassifiedModelError
        ? opsCodeForErrorClass(err.errorClass)
        : "TURN_EXECUTION_FAILED";
      // 计划终态兜底（异常路径）：running 步骤统一置 error——中断的步骤不虚报完成
      const finalizedPlanOnError = finalizePlanForTerminal("error");
      if (finalizedPlanOnError?.changed) {
        yield {
          type: "ui_agent_plan",
          title: finalizedPlanOnError.plan.title,
          steps: finalizedPlanOnError.plan.steps,
        } as HarnessStreamEvent;
      }
      yield {
        type: "error",
        message: msg,
        code: finishCode,
      };

      // 终态 upsert error 段 + 成本记账；落库二次失败在 helper 内显式告警
      await persistence.finalizeError(
        {
          prompt: req.prompt,
          attachments: req.attachments,
          content: accumulatedContent,
          thought: accumulatedThought,
          cards: accumulatedCards,
          abortedReason: abortedReasonForPersist,
          stepCount: currentStep,
          checkpoints,
          startAt,
          errorMessage: msg,
          ...(finalizedPlanOnError ? { plan: finalizedPlanOnError.plan } : {}),
        },
        modelProfile.model
      );

      ops.turnFinish({
        status: "error",
        stepCount: currentStep,
        durationMs: Date.now() - startAt,
        totalTokens: telemetry.exportSummary().tokens.totalTokens,
        code: finishCode,
        message: msg,
      });
    } finally {
      // 看门狗定时器在轮次终态（done/error）后必须清除，避免悬挂计时器
      //（watchdogDisabled 时为 null，无需清除）
      if (watchdogTimer) clearTimeout(watchdogTimer);
      // 轮次终态后在途登记摘除（停机 flush 只针对真正的在途轮次）
      this.inFlightPersistence.delete(persistence);
    }
  }
}
