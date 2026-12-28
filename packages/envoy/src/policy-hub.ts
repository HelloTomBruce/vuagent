import {
  ActionHub,
  type ActionPersistStore,
  type ActionResponse,
  type SuspendedActionInfo,
} from "@vuagent/server";
import type { PolicyDecisionRecord } from "./report.js";
import type { PolicySpec } from "./policy.js";

/**
 * PolicyActionHub —— 策略引擎（envoy-design.md §6）：ActionHub 同接口子类，
 * 三道门串联中的第二道门。
 *
 * 门链分工（与内核守卫链解耦）：
 * - 第零道 per-tool requiresApproval / 第一道 defaultPermissionMode / 硬底线：
 *   已在 agent-loop 守卫链上游完成（复用内核，此处不重复实现）；
 * - 到达本类 waitForAction 的调用 = 「已判定需要审批」的调用，策略裁决：
 *   auto → 立即批准 ｜ deny → 立即驳回 ｜ escalate → onEscalate 钩子产出
 *   suspended 事件（TASK-155 stdio 通道转发派发方），等待 resolveAction
 *   回写或超时（fail-closed deny）。
 *
 * 先例：packages/eval/src/eval-action-hub.ts（super 调用保留完整挂起生命周期）。
 * 审计：每条裁决记入 policyDecisions（drainPolicyDecisions 供 EnvoyReport 组装）。
 */

export interface PolicyActionHubOptions {
  /** 归一后的策略（parseEnvelope 产出；ref 形态由调用方先解析成 inline 再注入） */
  policy: PolicySpec;
}

/** bash 类工具的命令入参键（commandPrefix 匹配目标） */
const COMMAND_ARG_KEYS = ["command", "cmd"] as const;

function argCommand(args: Record<string, unknown>): string | undefined {
  for (const key of COMMAND_ARG_KEYS) {
    const v = args[key];
    if (typeof v === "string") return v;
  }
  return undefined;
}

/**
 * commandPrefix 分段匹配（管道感知，2026-12-24 实测改进①）：
 * 命令按 `|`、`&&`、`;`、换行 分段，**每段（trim 后）首词命中任一前缀**才整条通过——
 * `find src | wc -l` 需 find 与 wc 都在白名单，`cat f | wc -l`（cat 未列）会被拒。
 *
 * 已知限制（有意从简，fail-closed 安全）：
 * - 重定向（> / >> / 2>）不分段——`find … > out` 前缀命中仍会放行其写出；
 * - 引号内的分隔符（echo "a && b"）会被误分段 → 误拒（安全侧，模型自适应）。
 */
export function commandMatchesPrefixes(cmd: string, prefixes: string[]): boolean {
  const segments = cmd
    .split(/\|\||\||&&|;|\n/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  if (segments.length === 0) return false;
  return segments.every((seg) => prefixes.some((p) => seg.startsWith(p)));
}

export interface PolicyMatch {
  decision: "auto" | "deny" | "escalate";
  /** 命中的规则标识；未命中规则（落 default）时为 undefined */
  ruleId?: string;
}

/** 规则匹配：顺序首个命中生效；tools 支持 "*" 通配全部工具（eval 全自动批准等价表达）；
 *  commandPrefix 管道感知分段匹配（见 commandMatchesPrefixes） */
export function matchPolicy(
  policy: PolicySpec,
  toolName: string,
  args: Record<string, unknown>
): PolicyMatch {
  const rules = policy.rules ?? [];
  for (const [index, rule] of rules.entries()) {
    if (!rule.tools.includes(toolName) && !rule.tools.includes("*")) continue;
    if (rule.commandPrefix) {
      const cmd = argCommand(args);
      if (cmd === undefined) continue;
      if (!commandMatchesPrefixes(cmd, rule.commandPrefix)) continue;
    }
    return { decision: rule.decision, ruleId: rule.id ?? `rule-${index}` };
  }
  return { decision: policy.default };
}

/**
 * escalate 等待上限（2026-12-24 语义定案）：
 * **缺省 0 = 无超时**——无限期等待派发方答复（check_missions/answer_mission 或
 * await 模式审批卡），整轮看门狗 budget.timeoutMs 仍是总闸；
 * policy.escalation.timeoutMs 显式设置时作为上限（无人值守场景的兜底出口）。
 */
export function effectiveEscalationTimeoutMs(policy: PolicySpec): number {
  return policy.escalation?.timeoutMs ?? 0;
}

function escalateOutcomeReason(response: ActionResponse): string {
  if (response.approved) return "escalate:approved";
  if (response.reason === "timeout") return "escalate:timeout";
  if (response.reason === "aborted") return "escalate:aborted";
  return "escalate:denied";
}

export class PolicyActionHub extends ActionHub {
  private audit: PolicyDecisionRecord[] = [];

  /**
   * escalate 挂起钩子：命中 escalate 时（微任务内、pending 注册后）以
   * SuspendedActionInfo 通知通道层（TASK-155 据此向 stdout 写 NDJSON 行）。
   * 单一订阅位；抛异常按 fail-open 吞掉（不阻断挂起生命周期）。
   */
  onEscalate?: (info: SuspendedActionInfo) => void;

  constructor(
    private readonly options: PolicyActionHubOptions,
    persist?: ActionPersistStore
  ) {
    super(persist);
  }

  override waitForAction(
    actionId: string,
    metadata: Parameters<ActionHub["waitForAction"]>[1]
  ): Promise<ActionResponse> {
    const match = matchPolicy(this.options.policy, metadata.toolName, metadata.args);

    if (match.decision === "escalate") {
      // 等待语义（2026-12-24）：缺省无超时——无限期等待派发方答复；
      // policy.escalation.timeoutMs 显式设置时作为上限（无人值守兜底出口）。
      // 挂起生命周期 / settle 钩子 / （有上限时的）超时兜底全部保留
      const timeoutMs = effectiveEscalationTimeoutMs(this.options.policy);
      const promise = super.waitForAction(actionId, { ...metadata, timeoutMs });
      queueMicrotask(() => {
        const info = this.getSuspended(actionId);
        if (info) {
          try {
            this.onEscalate?.(info);
          } catch {
            // 通道层异常不阻断挂起
          }
        }
      });
      // 裁决落账随 settle（ approved / deny / timeout / abort 全路径）
      void promise
        .then((response) => {
          this.audit.push({
            actionId,
            tool: metadata.toolName,
            decision: "escalate",
            ...(match.ruleId !== undefined ? { ruleId: match.ruleId } : {}),
            reason: escalateOutcomeReason(response),
            // 预算追加审计（TASK-177）：budget_request approve 的 patch 值随裁决落账，
            // 随 EnvoyReport.policyDecisions 落盘——可回放「谁在何时加了多少预算」。
            // 仅 approved 记录：deny+patch 的审计行（escalate:denied + patch 值）语义误导
            ...(response.approved && response.budgetPatch
              ? { budgetPatch: response.budgetPatch }
              : {}),
          });
        })
        .catch(() => {
          this.audit.push({
            actionId,
            tool: metadata.toolName,
            decision: "escalate",
            ...(match.ruleId !== undefined ? { ruleId: match.ruleId } : {}),
            reason: "escalate:aborted",
          });
        });
      return promise;
    }

    // auto / deny：立即裁决（决策确定性已知，先落账再微任务 resolve）
    const approved = match.decision === "auto";
    const note = `policy:${match.decision}:${match.ruleId ?? "default"}`;
    const promise = super.waitForAction(actionId, metadata);
    this.audit.push({
      actionId,
      tool: metadata.toolName,
      decision: match.decision,
      ...(match.ruleId !== undefined ? { ruleId: match.ruleId } : {}),
      reason: match.ruleId !== undefined ? `rule:${match.ruleId}` : "default",
    });
    queueMicrotask(() => {
      this.resolveAction(actionId, {
        approved,
        reason: "manual",
        note,
      });
    });
    return promise;
  }

  /** 已落账裁决的只读视图（eval verdict 等非破坏性消费；取走用 drainPolicyDecisions） */
  get policyDecisions(): readonly PolicyDecisionRecord[] {
    return this.audit;
  }

  /** 取走全部裁决记录（EnvoyReport.policyDecisions 数据源；取后清空） */
  drainPolicyDecisions(): PolicyDecisionRecord[] {
    const out = this.audit;
    this.audit = [];
    return out;
  }
}
