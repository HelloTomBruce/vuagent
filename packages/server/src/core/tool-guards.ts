import type { HarnessTool } from "./types.js";
import type { EffectivePermissionMode } from "./permissions.js";
import type { WorkspacePermission } from "../storage/interfaces.js";
import type { ToolConfigEntity } from "../storage/repositories/tool-config.repository.js";
import { runGuards, type Guard, type GuardVerdict } from "./pipeline.js";
import {
  matchDangerousCommand,
  matchDangerousPath,
  type DangerousCategory,
} from "./dangerous-commands.js";
import { defaultServerCopy, type ServerCopyFn } from "../locale/index.js";

/**
 * 工具调用守卫链（自 tool-step-executor 的固定裁决序列提取为可组合切面）：
 *
 *   硬底线标记 → 启停仲裁 → 工作区级硬闸门 → 只读模式闸门 → 审批判定（deny-wins）→ 入参闸门 → 超时策略
 *
 * 与原内联实现逐字节等价：
 * - 裁决顺序不变，首个失败短路（原 else-if / !isError 守卫的隐式顺序显式化）；
 * - 文案不变（喂回模型的错误文案是契约面，改动会破坏测试与前端提示对齐）；
 * - 审批判定与超时策略是非失败守卫：只向共享 state 写派生值，不参与短路。
 *
 * M1 硬底线（sandbox-hardfloor-plan §4.2）：hardFloorGuard 插在数组头部——
 * 非失败守卫，先于一切短路守卫写标记（read-only 闸门短路时硬底线标记已就位，
 * 诊断语义完整）；它是全链唯一能把 requiresApproval 在 auto 模式下置 true 的守卫。
 *
 * HITL 挂起与沙箱执行是流耦合副作用（需 yield SSE 事件），留在 tool-step-executor
 * 生成器壳内消费本链的裁决结果——守卫链管「能不能跑」，生成器管「怎么跑」。
 */

export interface ToolGuardContext {
  call: { id: string; name: string; argumentsStr: string };
  /** 工具定义（registry.get，可能不存在） */
  toolDef: HarnessTool | undefined;
  /** 全局工具配置（toolConfigRepo.get，可能无记录） */
  toolCfg: ToolConfigEntity | null;
  /** 轮次级附加禁用集（来自请求级 allowedTools / disabledTools） */
  turnDisabledNames?: Set<string>;
  workspacePermission: WorkspacePermission;
  /** 生效权限模式（轮次起点交集 ∩ 运行中会话最新档） */
  mode: EffectivePermissionMode;
  /** 已解析的入参（JSON 容错解析后） */
  parsedArgs: Record<string, unknown>;
  /** 入参闸门注入（registry.validateParams） */
  validateParams: (toolName: string, args: unknown) => { ok: boolean; error?: string };
  /** bash 超时全局封顶（tools.bashTimeoutCeilingMs） */
  bashTimeoutCeilingMs: number;
  /**
   * 会话级审批白名单（M5 自主权阶梯 / sandbox-hardfloor-plan §8）：
   * 用户在审批卡上显式「本会话总是允许此工具」授予的工具名集合。
   * 只放行非硬底线调用——硬底线恒挂起（阶梯止步于第 1 层之上）。
   */
  sessionAllowlist?: Set<string>;
  /** 请求语言取词器（i18n Phase 3，executor 从 deps 透传）；缺省回退 zh-CN 默认目录 */
  t?: ServerCopyFn;
}

export interface ToolGuardState {
  isError: boolean;
  errorMessage?: string;
  executionResult?: unknown;
  /** HITL 判定结果（approvalDecision 守卫写入；review 模式 + 高风险/覆盖为 true 时挂起） */
  requiresApproval: boolean;
  /**
   * 硬底线命中标记（hardFloorGuard 写入；sandbox-hardfloor-plan §4.2）：
   * escalate-to-human——任何权限模式（含 auto）强制挂起人工审批，
   * category 供审批卡人话文案（locale 键后缀）与 data.floor 审计。
   */
  hardFloor?: { category: DangerousCategory; reason: string };
  /** 实际执行入参（timeoutPolicy 守卫写入：bash 超时钳制后覆盖） */
  effectiveParsedArgs: Record<string, unknown>;
  /** 执行器超时（timeoutPolicy 守卫写入） */
  executorTimeoutMs?: number;
}

/**
 * 硬底线判定（M5 起独立导出：守卫链与审批路由「会话白名单写入」共用同一口径）。
 * 纯函数——路由侧在写 allowlist 前复判，防客户端伪造 scope=session 把危险命令
 * 塞进白名单（纵深防御：UI 不给硬底线卡第三按钮，服务端也不信客户端）。
 */
export function evaluateHardFloor(
  toolName: string,
  args: Record<string, unknown>,
  platform: NodeJS.Platform = process.platform
): { category: DangerousCategory; reason: string } | undefined {
  if (toolName === "bash_run") {
    const cmd = typeof args.command === "string" ? args.command : "";
    const verdict = matchDangerousCommand(cmd, platform);
    return verdict.floor ? { category: verdict.category, reason: verdict.reason } : undefined;
  }
  if (toolName === "fs_write" || toolName === "fs_edit") {
    const filePath = typeof args.filePath === "string" ? args.filePath : "";
    const verdict = matchDangerousPath(filePath);
    return verdict.floor ? { category: verdict.category, reason: verdict.reason } : undefined;
  }
  return undefined;
}

/**
 * 守卫 0：硬底线标记（非失败守卫；M1 / sandbox-hardfloor-plan §4.1-4.2）——
 * `bash_run` 命中危险命令、`fs_write` / `fs_edit` 目标路径敏感时，无视 mode（含 auto）
 * 强制 `requiresApproval = true` 并写 hardFloor 标记。
 * 语义是 escalate-to-human 而非静默拦截：本守卫不短路、不拒跑，由后续 HITL 挂起
 * 路径强制人工裁决（审批超时仍走既有 fail-closed deny——无人值守永不自批）。
 * approvalDecision 在 review 模式保留本标记（floor 不可被覆盖，见该守卫注释）。
 * 导出供 tool-guards.test.ts 断言数组头部契约。
 */
export const hardFloorGuard: Guard<ToolGuardContext, ToolGuardState> = (ctx, state): GuardVerdict => {
  const hit = evaluateHardFloor(ctx.call.name, ctx.parsedArgs);
  if (hit) {
    state.hardFloor = hit;
    state.requiresApproval = true;
  }
  return { ok: true };
};

/** 守卫 1：启停仲裁——禁用（全局或轮次级）即最终裁决，不进入权限链与执行 */
const disabledGuard: Guard<ToolGuardContext, ToolGuardState> = (ctx, state): GuardVerdict => {
  if (
    (ctx.toolCfg && ctx.toolCfg.enabled === false) ||
    ctx.turnDisabledNames?.has(ctx.call.name)
  ) {
    const t = ctx.t ?? defaultServerCopy;
    const message = ctx.turnDisabledNames?.has(ctx.call.name) && !(ctx.toolCfg && ctx.toolCfg.enabled === false)
      ? t("s.toolGuards.disabledByTurnPolicy", { name: ctx.call.name })
      : t("s.toolGuards.disabledGlobal", { name: ctx.call.name });
    state.isError = true;
    state.errorMessage = message;
    state.executionResult = { disabled: true, reason: message };
    return { ok: false, errorMessage: message, executionResult: state.executionResult };
  }
  return { ok: true };
};

/** 守卫 2：工作区级硬闸门——read-only 工作区在任何模式（含 auto）下拦截写工具 */
const workspaceReadOnlyGate: Guard<ToolGuardContext, ToolGuardState> = (ctx, state): GuardVerdict => {
  const writesWorkspace = ctx.toolDef?.writesWorkspace === true;
  if (writesWorkspace && ctx.workspacePermission === "read-only") {
    const message = (ctx.t ?? defaultServerCopy)("s.toolGuards.workspaceReadOnly", { name: ctx.call.name });
    state.isError = true;
    state.errorMessage = message;
    state.executionResult = { approved: false, reason: message };
    return { ok: false, errorMessage: message };
  }
  return { ok: true };
};

/** 守卫 3：只读模式闸门——按工具元数据拦截一切写工作区工具 */
const readOnlyModeGate: Guard<ToolGuardContext, ToolGuardState> = (ctx, state): GuardVerdict => {
  const writesWorkspace = ctx.toolDef?.writesWorkspace === true;
  if (ctx.mode === "read-only" && writesWorkspace) {
    const message = (ctx.t ?? defaultServerCopy)("s.toolGuards.readOnlyMode", { name: ctx.call.name });
    state.isError = true;
    state.errorMessage = message;
    state.executionResult = { approved: false, reason: message };
    return { ok: false, errorMessage: message };
  }
  return { ok: true };
};

/**
 * 守卫 4：审批判定（非失败守卫）——review 模式下高风险或需审批的工具进入 HITL；
 * deny-wins：toolCfg.requiresApproval=true 可追加，false 不放宽既有推导
 * （安全项只能升不能降，存储的 false 视为无效）。
 * floor 优先：hardFloorGuard 已写标记时不得被本推导覆盖——fs_write 等低门槛
 * 工具的 requiresApproval=false，否则 review 模式下硬底线会被静默放行
 * （sandbox-hardfloor-plan §4.2 实现要点）。
 * M5 自主权阶梯：会话级 allowlist（用户显式「本会话总是允许」）命中则免挂起——
 * 但硬底线永不进 allowlist：`state.hardFloor !== undefined` 时该分支不生效，
 * 阶梯止步于第 1 层之上。
 */
const approvalDecision: Guard<ToolGuardContext, ToolGuardState> = (ctx, state): GuardVerdict => {
  if (state.hardFloor === undefined && ctx.sessionAllowlist?.has(ctx.call.name)) {
    state.requiresApproval = false;
    return { ok: true };
  }
  if (ctx.mode === "review") {
    state.requiresApproval =
      state.hardFloor !== undefined ||
      ctx.toolDef?.requiresApproval === true ||
      ctx.toolDef?.riskLevel === "high" ||
      ctx.toolCfg?.requiresApproval === true;
  }
  return { ok: true };
};

/** 守卫 5：入参闸门——非法入参在 HITL 挂起判断前拦截（不产生审批卡、不占人工注意力） */
const paramGate: Guard<ToolGuardContext, ToolGuardState> = (ctx, state): GuardVerdict => {
  const validation = ctx.validateParams(ctx.call.name, ctx.parsedArgs);
  if (!validation.ok) {
    state.isError = true;
    state.errorMessage = validation.error;
    return { ok: false, errorMessage: validation.error };
  }
  return { ok: true };
};

/**
 * 守卫 6：超时策略（非失败守卫）——
 * bash_run：生效命令超时 = per-tool 覆盖 > 模型请求 timeoutMs > 默认 30s，再按全局封顶；
 * 其他工具：per-tool 覆盖执行器 60s 超时上限。
 */
const timeoutPolicy: Guard<ToolGuardContext, ToolGuardState> = (ctx, state): GuardVerdict => {
  state.effectiveParsedArgs = ctx.parsedArgs;
  if (ctx.call.name === "bash_run") {
    const argTimeout =
      typeof ctx.parsedArgs.timeoutMs === "number" && Number.isFinite(ctx.parsedArgs.timeoutMs)
        ? ctx.parsedArgs.timeoutMs
        : undefined;
    const requested = ctx.toolCfg?.timeoutMs ?? argTimeout ?? 30_000;
    const effective = Math.min(Math.max(1, requested), ctx.bashTimeoutCeilingMs);
    state.effectiveParsedArgs = { ...ctx.parsedArgs, timeoutMs: effective };
    state.executorTimeoutMs = effective + 10_000;
  } else if (
    typeof ctx.toolCfg?.timeoutMs === "number" &&
    Number.isFinite(ctx.toolCfg.timeoutMs) &&
    ctx.toolCfg.timeoutMs > 0
  ) {
    state.executorTimeoutMs = ctx.toolCfg.timeoutMs;
  }
  return { ok: true };
};

/** 守卫链（顺序即裁决顺序，勿重排——文案与短路行为是契约面；硬底线恒居首） */
export const TOOL_GUARDS: readonly Guard<ToolGuardContext, ToolGuardState>[] = [
  hardFloorGuard,
  disabledGuard,
  workspaceReadOnlyGate,
  readOnlyModeGate,
  approvalDecision,
  paramGate,
  timeoutPolicy,
];

export async function runToolGuards(ctx: ToolGuardContext, state: ToolGuardState): Promise<GuardVerdict> {
  return runGuards(TOOL_GUARDS, ctx, state);
}

export function createToolGuardState(): ToolGuardState {
  return {
    isError: false,
    errorMessage: undefined,
    executionResult: undefined,
    requiresApproval: false,
    effectiveParsedArgs: {},
    executorTimeoutMs: undefined,
  };
}
