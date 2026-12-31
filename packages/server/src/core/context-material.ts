import { defaultNamespaceValues, getNamespaceSchema } from "./config-schema.js";
import type { ConfigResolver } from "./config-resolver.js";
import { listTurnBlocks } from "./context-blocks.js";
import {
  contentAsText,
  type ChatMessage,
  type ContextCompactor,
} from "./context-compactor.js";
import { buildSessionContextSnapshot, type SessionContextSnapshot } from "./context-inspector.js";
import { resolveContextPolicy, type ContextPolicy } from "./context-policy.js";
import { resolveLatestSnapshot, type CheckpointSnapshotSource } from "./context-snapshot.js";
import { resolveContextWindow } from "./model-catalog.js";
import { resolveEffectivePermissionMode } from "./permissions.js";
import { parseReferenceDeclarations, resolveReferences } from "./references.js";
import type { SkillRegistry } from "./skill-registry.js";
import {
  buildRuntimeContextSnapshot,
  buildSystemPromptBlocks,
  collectRuntimeEnv,
  type PromptBlock,
  type SandboxEnforcement,
} from "./system-prompt.js";
import { resolveProjectInstructions } from "./workspace-instructions.js";
import { computeBaseHiddenTools, resolveToolExposure, withoutMemoryManagedTools } from "./tool-exposure.js";
import type { SessionMemoryDigestStore } from "./memory-digest.js";
import type { MemoryRepository } from "../storage/repositories/memory.repository.js";
import type { ToolRegistry } from "./tool-registry.js";
import type { HarnessTool } from "./types.js";
import { TOOL_SEARCH_TOOL_NAME } from "@vuagent/protocol";
import type {
  ModeRefSet,
  ModelProfileEntity,
  SessionEntity,
  WorkspaceEntity,
} from "../storage/interfaces.js";
import { filterByRefSet } from "./mode-resolver.js";

/**
 * 上下文审视 · 事实组装（TASK-116，设计见 docs/design/console-context-inspector.md）
 *
 * 这是「把当前会话的上下文事实读出来」的唯一入口：路由只做 4–8 行的装配与错误映射，
 * 解析/计量/取数全在本模块。放在 core 而不是 server.ts 的原因：
 * ① 路由文件已 3000 行，编排混在里面既不可单测也难以阅读；
 * ② 同一份事实被三个端点消费，按「本次请求真正需要什么」分级取数是性能修复的关键。
 *
 * **三级取数**（每级只做下一级真正需要的事）：
 *   resolveEnv        工作区 / 模型档案 / 配置 / 窗口容量 / 预算
 *   buildPromptView   技能目录 / 参考源 / 工具曝光度 / 系统提示块 / 工具 schema 计量
 *   resolveMessages   最近 checkpoint 快照（333 条消息的大对象，最贵）
 * 于是「看一个系统提示块」不必去读整份快照（实测 300ms 级 → 十毫秒级）。
 */

const EXECUTION_NS = getNamespaceSchema("execution")!;
const TOOLS_NS = getNamespaceSchema("tools")!;
const PROMPT_NS = getNamespaceSchema("prompt")!;
const REFERENCES_NS = getNamespaceSchema("references")!;
const MEMORY_NS = getNamespaceSchema("memory")!;

/** 明细正文上限（超出截断并标记，前端提示「已截断」而非静默残缺） */
const DETAIL_TEXT_LIMIT = 256 * 1024;

type ModelToolDefinition = ReturnType<ToolRegistry["toModelToolDefinitions"]>[number];

/** 结构性依赖：只声明本模块用到的能力，便于单测注入替身（不绑具体仓储类） */
export interface ContextMaterialDeps {
  workspaceRepo: { get(id: string): Promise<WorkspaceEntity | null> };
  settingsRepo: { resolveEffectiveSettings(profileId?: string): Promise<ModelProfileEntity> };
  toolConfigRepo: { disabledNames(): Promise<Set<string>> };
  toolRegistry: Pick<ToolRegistry, "list" | "get" | "toModelToolDefinitions">;
  skillRegistry?: Pick<SkillRegistry, "list">;
  configResolver?: Pick<ConfigResolver, "resolve">;
  compactor: Pick<
    ContextCompactor,
    | "countTextTokens"
    | "estimateTokens"
    | "estimateParts"
    | "estimateToolDefinitionTokens"
    | "estimateToolDefinitionsTokens"
  >;
  executionHub: { isRunning(sessionId: string): boolean };
  checkpointsRepo: CheckpointSnapshotSource;
  /** 工作区记忆（TASK-179）：与 agent-loop 同源取数——缺省不注入（digest 块 omitted） */
  memoryRepo?: MemoryRepository;
  /** 会话级 digest 快照：peek 复用模型实跑文本（miss 才自算 touch:false，不污染保鲜期） */
  sessionMemoryDigest?: SessionMemoryDigestStore;
  /** 模式：会话 → 服务端权威禁用工具名（与 agent-loop 同源；缺省不注入 = 不叠加） */
  modeDisabledTools?: (session: SessionEntity) => Promise<string[]>;
  /** 模式：技能/MCP 引用面（与 agent-loop 同源；缺省不注入 = 不过滤） */
  modeRefs?: (session: SessionEntity) => Promise<{ skills?: ModeRefSet; mcp?: ModeRefSet }>;
}

/** 一级事实：不依赖历史消息 */
interface ContextEnv {
  workspace: WorkspaceEntity;
  session: SessionEntity;
  capacity: number;
  budget: number;
  policy: ContextPolicy;
  toolsCfg: Record<string, unknown>;
  promptCfg: Record<string, unknown>;
  refsCfg: Record<string, unknown>;
  memoryCfg: Record<string, unknown>;
}

/** 二级事实：提示词块 + 工具曝光度（同样不依赖历史消息） */
interface PromptView {
  promptBlocks: PromptBlock[];
  definitions: ModelToolDefinition[];
  deferredDefinitions: ModelToolDefinition[];
  /** 已下发 schema 的工具 + 逐个 token 成本 */
  sentTools: Array<{ name: string; tokens: number }>;
  /** 延迟候选（只进目录，不发 schema） */
  deferredTools: Array<{ name: string; tokens: number }>;
  toolDefinitionTokens: number;
}

export interface ContextItemDetail {
  id: string;
  label: string;
  text: string;
  truncated: boolean;
  bytes: number;
  tokens: number;
}

function clip(text: string): { text: string; truncated: boolean; bytes: number } {
  return {
    text: text.length > DETAIL_TEXT_LIMIT ? text.slice(0, DETAIL_TEXT_LIMIT) : text,
    truncated: text.length > DETAIL_TEXT_LIMIT,
    bytes: Buffer.byteLength(text, "utf8"),
  };
}

/** 轮次块正文：role 分段 + 工具调用声明（与轨迹台账同语汇，便于对照） */
function formatBlockMessages(messages: ChatMessage[]): string {
  const lines: string[] = [];
  for (const msg of messages) {
    const text = typeof msg.content === "string" ? msg.content : contentAsText(msg);
    const calls = (msg.tool_calls ?? [])
      .map((tc) => `  ↳ ${tc.function.name}(${tc.function.arguments})`)
      .join("\n");
    lines.push(`[${msg.role}]${msg.name ? ` ${msg.name}` : ""}\n${text}${calls ? `\n${calls}` : ""}`);
  }
  return lines.join("\n\n");
}

const turnLabelOf = (turnIndex: number, index: number): string =>
  turnIndex >= 0 ? `第 ${turnIndex + 1} 轮` : `块 ${index}`;

export function createContextMaterialBuilder(deps: ContextMaterialDeps) {
  const { compactor } = deps;

  /** 命名空间配置：缺 resolver 或未配置时回退 schema 默认值（与 agent-loop 同口径） */
  async function namespace(
    id: string,
    schema: Parameters<typeof defaultNamespaceValues>[0]
  ): Promise<Record<string, unknown>> {
    if (!deps.configResolver) return defaultNamespaceValues(schema);
    return (await deps.configResolver.resolve(id)) ?? defaultNamespaceValues(schema);
  }

  /** 单工具边际成本：直接问 compactor（不再从总量减列表开销反推，避免耦合其实现常数） */
  const toolTokens = (def: ModelToolDefinition): number => compactor.estimateToolDefinitionTokens(def);

  /** 一级：工作区 / 档案 / 配置 / 容量 / 预算（无 workspace 返回 null → 路由给 404） */
  async function resolveEnv(session: SessionEntity): Promise<ContextEnv | null> {
    const workspace = await deps.workspaceRepo.get(session.workspaceId);
    if (!workspace) return null;
    const profile = await deps.settingsRepo.resolveEffectiveSettings(session.activeModelProfileId);
    const capacity = resolveContextWindow({
      model: profile.model,
      contextWindow: profile.contextWindow,
    });
    const [execCfg, toolsCfg, promptCfg, refsCfg, memoryCfg] = await Promise.all([
      namespace("execution", EXECUTION_NS),
      namespace("tools", TOOLS_NS),
      namespace("prompt", PROMPT_NS),
      namespace("references", REFERENCES_NS),
      namespace("memory", MEMORY_NS),
    ]);
    const policy = resolveContextPolicy(execCfg);
    return {
      workspace,
      session,
      capacity,
      budget: Math.max(1, Math.floor(capacity * policy.effectiveBudgetRatio)),
      policy,
      toolsCfg,
      promptCfg,
      refsCfg,
      memoryCfg,
    };
  }

  /** 二级：提示词块 + 工具曝光度（明细里的 system/tool 项只需要这一级） */
  async function buildPromptView(env: ContextEnv): Promise<PromptView> {
    const { workspace, session, policy, toolsCfg, promptCfg, refsCfg } = env;
    const effectiveMode = resolveEffectivePermissionMode(undefined, session.permission);
    const isReadOnlyTurn = effectiveMode === "read-only" || workspace.permission === "read-only";

    // 模式引用面：与 agent-loop 同一取数（审视面不得报出模型实际看不到的工具/技能）
    const modeRefs = (await deps.modeRefs?.(session)) ?? {};
    // 技能目录 / 外部知识源：与 agent-loop 同一取数（空目录 → 提示块显示「未使用」）
    const skillCatalogFull = deps.skillRegistry
      ? await deps.skillRegistry.list(workspace.rootPath)
      : [];
    const skillCatalog = modeRefs.skills
      ? filterByRefSet(skillCatalogFull, modeRefs.skills)
      : skillCatalogFull;
    const references = await (async () => {
      const decls = parseReferenceDeclarations(String(refsCfg.declarations ?? "[]"));
      if (decls.length === 0) return [];
      return resolveReferences(decls, workspace.rootPath);
    })();
    const projectInstructions = await resolveProjectInstructions(promptCfg, workspace.rootPath);

    // 工作区记忆摘要（TASK-179）：与 agent-loop 同源——优先 peek 会话期快照（模型实跑文本），
    // miss（审视先于首轮 / 独立路由）才自算且 touch:false（观测不算消费，不污染保鲜期）
    const memoryDigest = await (async () => {
      if (env.memoryCfg.use === false || !deps.memoryRepo) return undefined;
      const peeked = deps.sessionMemoryDigest?.peek(session.id);
      if (peeked) return peeked.text;
      const digest = await deps.memoryRepo.activeDigest(workspace.rootPath, {
        maxChars: Number(env.memoryCfg.digestMaxChars ?? 1200),
        ttlDays: Number(env.memoryCfg.ttlDays ?? 30),
        touch: false,
      });
      return digest.text;
    })();

    const registeredTools = deps.toolRegistry.list();
    // 与 agent-loop 同口径：memory 三件不受 tool_configs 管辖（审视面不撒谎）；
    // 模式禁用集与全局禁用取并集
    const globalDisabled = withoutMemoryManagedTools(
      new Set([
        ...(await deps.toolConfigRepo.disabledNames()),
        ...((deps.modeDisabledTools ? await deps.modeDisabledTools(session) : []) ?? []),
      ])
    );
    const baseHidden = computeBaseHiddenTools({
      tools: registeredTools,
      finishTaskMode: policy.finishTaskMode,
      contextManagementMode: policy.managementMode,
      isReadOnlyTurn,
    });
    const hasToolSearch =
      deps.toolRegistry.get(TOOL_SEARCH_TOOL_NAME) !== undefined &&
      !globalDisabled.has(TOOL_SEARCH_TOOL_NAME);
    const deferredModeRaw = toolsCfg.deferredLoadingMode as string;
    const deferredLoadingMode: "off" | "auto" | "always" =
      deferredModeRaw === "auto" || deferredModeRaw === "always" ? deferredModeRaw : "off";
    const thresholdRaw = Number(toolsCfg.deferredToolThreshold);
    const deferredToolThreshold =
      Number.isFinite(thresholdRaw) && thresholdRaw >= 1 ? Math.round(thresholdRaw) : 20;
    const exposure = resolveToolExposure({
      tools: registeredTools,
      disabledNames: globalDisabled,
      baseHidden,
      hasToolSearch,
      deferredLoadingMode,
      deferredToolThreshold,
    });

    const deferredForPrompt = exposure.shouldDefer
      ? exposure.deferrable.map((t: HarnessTool) => ({
          name: t.name,
          description: t.description,
          ...(t.catalogSummary ? { catalogSummary: t.catalogSummary } : {}),
        }))
      : [];

    // UI 交互说明块的裁剪输入与 agent-loop 同源（visible 含延迟工具：目录可见即计入）
    const hasVisibleUiTools = exposure.visible.some(
      (t: HarnessTool) => t.category === "ui" || t.name.startsWith("ui_")
    );
    const uiInteractionCapabilities = {
      hasL1: exposure.visible.some(
        (t: HarnessTool) => t.interaction?.level === "L1" || t.requiresApproval === true
      ),
      hasL2: exposure.visible.some((t: HarnessTool) => t.interaction?.level === "L2"),
      hasL3: exposure.visible.some((t: HarnessTool) => t.interaction?.level === "L3"),
    };

    // 提示词块：只透传 agent-loop 实际使用的 promptConfig 键（includeDisciplineBlock /
    // disciplineStyle 在 agent-loop 侧从未接线，属未生效的配置项——审视面若跟着展示，
    // 会出现「这里显示已关闭、模型那边其实还在注入」的假象）
    const splitRuntime = promptCfg.includeRuntimeContext !== false;
    const securityCfg = splitRuntime
      ? await namespace("security", getNamespaceSchema("security")!)
      : undefined;
    const promptBlocks = buildSystemPromptBlocks({
      workspace,
      effectiveMode,
      sessionSystemContext: session.systemContext,
      skillCatalog,
      skillsRestricted: modeRefs.skills !== undefined,
      references,
      projectInstructions,
      // 工作区记忆摘要（TASK-179）：与 agent-loop 同源（会话期快照优先），缺省 undefined 不注入
      memoryDigest,
      visibleToolNames: exposure.visible.map((t: HarnessTool) => t.name),
      deferredTools: deferredForPrompt,
      promptConfig: {
        customInstructions: promptCfg.customInstructions as string,
        includeEnvironmentBlock: promptCfg.includeEnvironmentBlock as boolean,
        includePermissionBlock: promptCfg.includePermissionBlock as boolean,
        includeRuntimeContext: promptCfg.includeRuntimeContext as boolean,
        finishTaskEnforced: policy.finishTaskMode === "enforced",
        contextManagementMode:
          policy.managementMode === "harness" ? undefined : policy.managementMode,
        includeUiInteractionBlock: hasVisibleUiTools || uiInteractionCapabilities.hasL1,
        uiInteractionCapabilities,
      },
    });
    if (splitRuntime) {
      promptBlocks.push({
        id: "runtime-context",
        label: "动态运行时状态",
        source: "builtin",
        text: buildRuntimeContextSnapshot({
          workspace,
          effectiveMode,
          env: collectRuntimeEnv(workspace.rootPath),
          sandboxProvider: securityCfg?.sandboxProvider as SandboxEnforcement | undefined,
          sandboxNetworkProfile: securityCfg?.sandboxNetworkProfile as "allowlist" | "open" | undefined,
          includePermissionBlock: promptCfg.includePermissionBlock as boolean,
        }),
      });
    }

    // 「下一轮开局」会下发的工具定义：延迟工具未激活 → 只有目录没有 schema
    const hideForDefinitions = new Set(baseHidden);
    if (exposure.shouldDefer) for (const t of exposure.deferrable) hideForDefinitions.add(t.name);
    const definitions = deps.toolRegistry.toModelToolDefinitions({
      disabledNames: globalDisabled,
      hideTools: hideForDefinitions,
    });
    const deferredDefinitions = exposure.shouldDefer
      ? deps.toolRegistry
          .toModelToolDefinitions({ disabledNames: globalDisabled, hideTools: baseHidden })
          .filter((def) => exposure.deferrable.some((t: HarnessTool) => t.name === def.function.name))
      : [];

    return {
      promptBlocks,
      definitions,
      deferredDefinitions,
      sentTools: definitions.map((def) => ({ name: def.function.name, tokens: toolTokens(def) })),
      deferredTools: deferredDefinitions.map((def) => ({
        name: def.function.name,
        tokens: toolTokens(def),
      })),
      toolDefinitionTokens: compactor.estimateToolDefinitionsTokens(definitions),
    };
  }

  /** 最近一轮上报的窗口占用（历史水合同源：telemetry.contextTokens） */
  function lastReportedTokens(session: SessionEntity): number | undefined {
    for (let i = session.turns.length - 1; i >= 0; i--) {
      const value = session.turns[i].telemetry?.contextTokens;
      if (typeof value === "number" && value > 0) return value;
    }
    return undefined;
  }

  /** 全量快照（/context 专用：三级全走） */
  async function fullSnapshot(session: SessionEntity): Promise<SessionContextSnapshot | null> {
    const env = await resolveEnv(session);
    if (!env) return null;
    const prompt = await buildPromptView(env);
    const latest = await resolveLatestSnapshot(deps.checkpointsRepo, session);
    return buildSessionContextSnapshot({
      sessionId: session.id,
      messages: latest ? latest.messages : null,
      samplingStep: latest?.checkpoint?.stepIndex ?? null,
      running: deps.executionHub.isRunning(session.id),
      capacity: env.capacity,
      budget: env.budget,
      lastReportedContextTokens: lastReportedTokens(session),
      promptBlocks: prompt.promptBlocks,
      sentTools: prompt.sentTools,
      toolDefinitionTokens: prompt.toolDefinitionTokens,
      deferredTools: prompt.deferredTools,
      turnPrompts: session.turns.map((t) => t.prompt),
      archives: session.archives ?? [],
      compactedTurnCount: session.compaction?.compactedTurnCount ?? 0,
      compactor,
    });
  }

  /** 完整系统提示（与模型收到的字节一致：同序块 join） */
  async function fullSystemPrompt(
    session: SessionEntity
  ): Promise<{ text: string; tokens: number; blocks: number } | null> {
    const env = await resolveEnv(session);
    if (!env) return null;
    const prompt = await buildPromptView(env);
    const injected = prompt.promptBlocks.filter((b) => b.text.length > 0);
    const text = injected.map((b) => b.text).join("\n\n");
    return { text, tokens: compactor.countTextTokens(text), blocks: injected.length };
  }

  /** 明细：系统提示块（只要二级，不读快照） */
  async function systemBlockItem(
    session: SessionEntity,
    blockId: string
  ): Promise<(ContextItemDetail & { enabled: boolean }) | null> {
    const env = await resolveEnv(session);
    if (!env) return null;
    const prompt = await buildPromptView(env);
    const block = prompt.promptBlocks.find((b) => b.id === blockId);
    if (!block) return null;
    const text = block.text
      ? block.text
      : `（本轮未注入：${block.omittedReason === "config-off" ? "配置已关闭" : "依赖为空"}）`;
    return {
      id: `system:${block.id}`,
      label: block.label,
      enabled: block.text.length > 0,
      tokens: compactor.countTextTokens(block.text),
      ...clip(text),
    };
  }

  /** 明细：工具 schema（只要二级，不读快照） */
  async function toolItem(
    session: SessionEntity,
    name: string
  ): Promise<(ContextItemDetail & { description: string; sent: boolean }) | null> {
    const env = await resolveEnv(session);
    if (!env) return null;
    const prompt = await buildPromptView(env);
    const def =
      prompt.definitions.find((d) => d.function.name === name) ??
      prompt.deferredDefinitions.find((d) => d.function.name === name);
    if (!def) return null;
    return {
      id: `tool:${name}`,
      label: name,
      tokens: toolTokens(def),
      description: def.function.description,
      sent: prompt.definitions.some((d) => d.function.name === name),
      ...clip(JSON.stringify(def.function.parameters, null, 2)),
    };
  }

  /** 明细：历史轮次块（只要三级，不组装提示词/工具） */
  async function historyItem(
    session: SessionEntity,
    index: number
  ): Promise<
    (ContextItemDetail & { roles: string; anchorable: boolean; turnLabel: string }) | null
  > {
    const latest = await resolveLatestSnapshot(deps.checkpointsRepo, session);
    if (!latest) return null;
    const messages = latest.messages;
    // 与清单同一划分口径（同一模块），块编号才对得上用户看到的行
    const blocks = listTurnBlocks(messages, {
      turnPrompts: session.turns.map((t) => t.prompt),
      estimateTokens: (msgs) => compactor.estimateTokens(msgs),
    });
    const block = blocks[index];
    if (!block) return null;
    return {
      id: `history:${index}`,
      label: turnLabelOf(block.turnIndex, block.index),
      turnLabel: turnLabelOf(block.turnIndex, block.index),
      tokens: block.tokens,
      roles: block.roles,
      anchorable: block.anchorable,
      ...clip(formatBlockMessages(messages.slice(block.startMsgIndex, block.endMsgIndex + 1))),
    };
  }

  return { fullSnapshot, fullSystemPrompt, systemBlockItem, toolItem, historyItem };
}

export type ContextMaterialBuilder = ReturnType<typeof createContextMaterialBuilder>;
