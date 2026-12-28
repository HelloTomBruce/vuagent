import type {
  BudgetGate,
  BudgetGateDecision,
  BudgetUsageSnapshot,
} from "./types.js";

/**
 * 预算闸门控制器（envoy-budget-softlanding-design §4，TASK-176 自 agent-loop 抽取）：
 * 持有轮次预算影子上限（gate patch 原地放宽 / 软着陆收紧）与步边界检查的全部逻辑——
 * 预警线判定、挂起询问、patch 落地、软着陆收尾窗。agent-loop 只保留调用点与
 * 消息注入/watchdog 句柄的所有权；普通会话（不传 gate）由 NullObject 形态持有
 * 同样的初始影子值，行为与历史逐字节一致。
 *
 * 时序契约（拍板②）：挂起等裁决期间由调用方 hooks 暂停 watchdog（pauseWatchdog
 * 返回剩余毫秒），恢复后顺延；approve 携带 timeoutMs patch 时按新上限开全新窗口
 * （钳制与 kernel watchdog 同边界 30s..1h）。
 */

/** 整轮看门狗超时钳制边界（TASK-048）：请求级覆盖同样受钳 */
export const TURN_TIMEOUT_MIN_MS = 30_000;
export const TURN_TIMEOUT_MAX_MS = 3_600_000;

/** 预警线：任一预算维度用量越线且未问过该维度时挂起询问（每维度整轮至多一次） */
const BUDGET_WARN_RATIO = 0.8;
/** 软着陆收尾窗（步数）：注入 finish_task 收尾提醒后给模型的最少收尾步数 */
const BUDGET_SOFT_LANDING_GRACE_STEPS = 2;

/** 预算维度清单与取值（纯函数，步边界检查用） */
const BUDGET_DIMS = ["steps", "runTokens", "costUsd", "wallMs"] as const;
type BudgetDim = (typeof BUDGET_DIMS)[number];

function budgetDimUsed(usage: BudgetUsageSnapshot, dim: BudgetDim): number | undefined {
  if (dim === "steps") return usage.steps.used;
  if (dim === "runTokens") return usage.runTokens?.used;
  if (dim === "costUsd") return usage.costUsd?.used;
  return usage.wallMs.used;
}

function budgetDimLimit(usage: BudgetUsageSnapshot, dim: BudgetDim): number | undefined {
  if (dim === "steps") return usage.steps.limit;
  if (dim === "runTokens") return usage.runTokens?.limit;
  if (dim === "costUsd") return usage.costUsd?.limit;
  return usage.wallMs.limit;
}

/** 单预算维度越线检查（used/limit 缺省或无效/不限=0/Infinity 时恒 false） */
function budgetDimCrossed(
  used: number | undefined,
  limit: number | undefined,
  ratio: number
): boolean {
  // used 同样需有限：costProvider 返回 NaN 时静默失效不如显式不参与（维度跳过）
  return (
    typeof used === "number" &&
    Number.isFinite(used) &&
    typeof limit === "number" &&
    Number.isFinite(limit) &&
    limit > 0 &&
    used >= limit * ratio
  );
}

/** 用量快照的格式化文本（审计事件 detail / 软着陆提醒共用） */
export function formatBudgetUsage(usage: BudgetUsageSnapshot): string {
  const parts: string[] = [
    `${usage.steps.used}/${Number.isFinite(usage.steps.limit) ? usage.steps.limit : "∞"} 步`,
  ];
  if (usage.runTokens) parts.push(`tokens ${usage.runTokens.used}/${usage.runTokens.limit}`);
  if (usage.costUsd) {
    parts.push(`$${usage.costUsd.used.toFixed(2)}/$${usage.costUsd.limit.toFixed(2)}`);
  }
  if (typeof usage.wallMs.limit === "number") {
    parts.push(
      `wall ${Math.round(usage.wallMs.used / 1_000)}/${Math.round(usage.wallMs.limit / 1_000)}s`
    );
  }
  return parts.join("、");
}

/** 软着陆收尾提醒（deny / 硬线越过后由调用方注入 messages，随 checkpoint 持久化） */
function budgetSoftLandingText(usage: BudgetUsageSnapshot): string {
  return (
    `[系统：预算软着陆] 本轮预算已到顶（${formatBudgetUsage(usage)}），追加预算未获批准：` +
    "立即停止扩展性工作，调用 finish_task——summary 写全已有发现、结论与产物路径，" +
    "deliverables 列出全部产物文件。不要再发起新的工具调用。"
  );
}

/** 步边界检查期间由调用方提供的句柄（watchdog 暂停/顺延与挂起前落进度） */
export interface BudgetGateHooks {
  /** 暂停看门狗（预算询问挂起期间）：返回剩余毫秒（未启用返回 0） */
  pauseWatchdog: () => number;
  /** 重启看门狗：remainingMs>0 按剩余重启；<=0（未启用/异常）按当前预算上限重启 */
  resumeWatchdog: (remainingMs: number) => void;
  /** 挂起前强制落盘缓冲进度（与 HITL 挂起前统一落盘同口径） */
  persistProgress: () => void;
}

export interface BudgetGateControllerOptions {
  /** 预算闸门（缺省 = NullObject 形态：只持有影子值，步边界检查为无操作） */
  gate?: BudgetGate;
  maxSteps: number;
  maxRunTokens: number;
  timeoutMs: number;
  /** 轮次开始时刻（wallMs 用量计算基准） */
  startAt: number;
  sessionId: string;
  turnId: string;
  /** 预算追加批准时的审计事件出口（BUDGET_TOP_UP_APPROVED） */
  emitTopUpApproved: (detail: string) => void;
}

export class BudgetGateController {
  /** 步数影子上限（gate patch 放宽 / 软着陆收紧） */
  maxStepsBudget: number;
  /** 单轮 token 影子上限 */
  runTokensBudget: number;
  /** wall-clock 影子上限（watchdog 新窗口语义） */
  wallBudgetMs: number;
  /** cost 影子上限（USD） */
  costUsdBudget: number;
  /** 各预算维度的询问去重标记（每维度整个轮次至多问一次，防询问轰炸） */
  private readonly asked: Record<BudgetDim, boolean> = {
    steps: false,
    runTokens: false,
    costUsd: false,
    wallMs: false,
  };
  /** 软着陆已注入标记（单轮一次；deny 或硬线越过后进入收尾窗） */
  private softLanded = false;

  constructor(private readonly opts: BudgetGateControllerOptions) {
    this.maxStepsBudget = opts.maxSteps;
    this.runTokensBudget = opts.maxRunTokens;
    this.wallBudgetMs = opts.timeoutMs;
    this.costUsdBudget = opts.gate?.costUsd ?? 0;
  }

  /** 当前用量快照（cost 维度在 costProvider 存在且有上限时才计入） */
  private async snapshotUsage(currentStep: number, runTokensUsed: number): Promise<{
    usage: BudgetUsageSnapshot;
    costUsed: number;
  }> {
    const costProvider = this.opts.gate?.costProvider;
    const costUsed = this.costUsdBudget > 0 && costProvider ? await costProvider() : 0;
    const usage: BudgetUsageSnapshot = {
      steps: { used: currentStep, limit: this.maxStepsBudget },
      ...(this.runTokensBudget > 0
        ? { runTokens: { used: runTokensUsed, limit: this.runTokensBudget } }
        : {}),
      ...(this.costUsdBudget > 0 && costProvider
        ? { costUsd: { used: costUsed, limit: this.costUsdBudget } }
        : {}),
      wallMs: {
        used: Date.now() - this.opts.startAt,
        ...(this.wallBudgetMs > 0 ? { limit: this.wallBudgetMs } : {}),
      },
    };
    return { usage, costUsed };
  }

  /** patch 落地：只放宽不收紧（绝对上限口径，钳制与 dispatch BUDGET_PARAM 同规则） */
  private applyBudgetPatch(patch: BudgetGateDecision["budgetPatch"]): boolean {
    if (!patch) return false;
    let widened = false;
    if (typeof patch.maxSteps === "number" && patch.maxSteps >= 1) {
      const next = Math.max(this.maxStepsBudget, Math.min(Math.round(patch.maxSteps), 1_000));
      widened ||= next !== this.maxStepsBudget;
      this.maxStepsBudget = next;
    }
    if (typeof patch.maxRunTokens === "number" && patch.maxRunTokens >= 1_000) {
      const next = Math.max(this.runTokensBudget, Math.round(patch.maxRunTokens));
      widened ||= next !== this.runTokensBudget;
      this.runTokensBudget = next;
    }
    if (typeof patch.maxCostUsd === "number" && patch.maxCostUsd > 0) {
      widened ||= patch.maxCostUsd !== this.costUsdBudget;
      this.costUsdBudget = Math.max(this.costUsdBudget, patch.maxCostUsd);
    }
    // timeoutMs 在 checkStepBoundary 处理（与 watchdog 顺延联动）
    return widened;
  }

  /**
   * 软着陆：收紧剩余步数窗，返回注入文本（调用方负责 messages.push）。
   * 边界：maxSteps ≤ 4 时 80% 预警线与硬线同步到达（无询问窗口），提醒注入后
   * while 立即判出——模型看不到提醒即 truncated（小预算任务无软着陆，属预期）。
   */
  private land(usage: BudgetUsageSnapshot, currentStep: number): string {
    this.softLanded = true;
    this.maxStepsBudget = Math.min(
      this.maxStepsBudget,
      currentStep + BUDGET_SOFT_LANDING_GRACE_STEPS
    );
    return budgetSoftLandingText(usage);
  }

  /**
   * 步边界预算水位检查（gate 缺省时无操作返回 null）：
   * ①未问过的维度越过 80% 预警线 → 挂起询问（watchdog 暂停，拍板②）；
   *   approve=patch 原地放宽静默续跑；deny=软着陆收尾窗。
   * ②已问过的维度越过硬线（patch 没追上消耗）→ 不再询问，直接软着陆。
   * 返回软着陆注入文本（null = 无动作；调用方负责 messages.push）。
   */
  async checkStepBoundary(args: {
    currentStep: number;
    runTokensUsed: number;
    /** 轮次中止信号（getter：costProvider 异步读期间可能翻转） */
    isAborted: () => boolean;
    hooks: BudgetGateHooks;
  }): Promise<string | null> {
    const gate = this.opts.gate;
    if (!gate || args.isAborted()) return null;

    const { usage, costUsed } = await this.snapshotUsage(args.currentStep, args.runTokensUsed);
    // costProvider 是异步 DB 读：读取期间轮次可能被中止/熔断——
    // 不对已中止的轮次发起挂起等待；中止处理交由流路径与下一圈循环顶
    const canAsk = !args.isAborted() && !this.softLanded;

    const hardCrossed = BUDGET_DIMS.filter((dim) =>
      budgetDimCrossed(budgetDimUsed(usage, dim), budgetDimLimit(usage, dim), 1)
    );
    const warnCrossed =
      hardCrossed.length === 0
        ? BUDGET_DIMS.filter(
            (dim) =>
              !this.asked[dim] &&
              budgetDimCrossed(budgetDimUsed(usage, dim), budgetDimLimit(usage, dim), BUDGET_WARN_RATIO)
          )
        : [];

    if (warnCrossed.length > 0 && canAsk) {
      for (const dim of warnCrossed) this.asked[dim] = true;
      args.hooks.persistProgress();
      // 挂起询问（实现方负责 ActionHub/超时语义）；watchdog 暂停——等答复不算超时
      const remainingMs = args.hooks.pauseWatchdog();
      let decision: BudgetGateDecision | undefined;
      try {
        decision = await gate.onRequestBudgetTopUp(usage);
      } catch {
        decision = { decision: "deny" }; // gate 异常兜底走软着陆（fail 向优雅收尾）
      } finally {
        const patchedTimeout =
          decision?.decision === "approve" ? decision.budgetPatch?.timeoutMs : undefined;
        if (typeof patchedTimeout === "number" && patchedTimeout > 0) {
          this.wallBudgetMs = Math.min(
            Math.max(Math.round(patchedTimeout), TURN_TIMEOUT_MIN_MS),
            TURN_TIMEOUT_MAX_MS
          );
          args.hooks.resumeWatchdog(this.wallBudgetMs); // 批准带 timeoutMs：按新上限全新窗口
        } else {
          args.hooks.resumeWatchdog(remainingMs); // 其余路径：按暂停前剩余顺延
        }
      }
      if (decision?.decision === "approve") {
        const widened = this.applyBudgetPatch(decision.budgetPatch);
        if (widened) {
          // post-patch 快照（costUsed 复用挂起前的读数，不二次查 DB）
          const afterUsage: BudgetUsageSnapshot = {
            steps: { used: args.currentStep, limit: this.maxStepsBudget },
            ...(this.runTokensBudget > 0
              ? { runTokens: { used: args.runTokensUsed, limit: this.runTokensBudget } }
              : {}),
            ...(this.costUsdBudget > 0
              ? { costUsd: { used: costUsed, limit: this.costUsdBudget } }
              : {}),
            wallMs: {
              used: Date.now() - this.opts.startAt,
              ...(this.wallBudgetMs > 0 ? { limit: this.wallBudgetMs } : {}),
            },
          };
          this.opts.emitTopUpApproved(`预算已追加（${formatBudgetUsage(afterUsage)}）`);
        }
        return null; // 静默续跑
      }
      return this.land(usage, args.currentStep);
    }

    if (hardCrossed.length > 0 && canAsk) {
      // 已问过仍越硬线：不再询问，软着陆收尾（硬兜底仍由 while 退出/tokenBudgetFired 兜住）
      return this.land(usage, args.currentStep);
    }
    return null;
  }
}
