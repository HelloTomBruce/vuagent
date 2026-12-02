import type { TrajectoryScorer } from "../schema.js";
import type { ScorerOutcome } from "../types.js";

/** 轨迹事件（TurnEntity.telemetry.events 元素的最小消费形态） */
export interface TrajectoryEvent {
  lane: "input" | "model" | "tool";
  title: string;
  detail?: string;
  result?: string;
  turn: number;
}

/**
 * 轨迹评分（agent-evals-p0-design.md §5.2）：确定性启发式，数据源
 * TurnEntity.telemetry.events——错误判定 = lane:tool 且 result 以 "Error"
 * 开头（与喂回上下文的口径一致）；同参重试 = 相邻同名工具事件 args 逐字节相同。
 * 每项违反输出明细（第几步/哪个工具）——轨迹分是归因素材，不只一个数字。
 */
export function runTrajectoryScorer(
  scorer: TrajectoryScorer,
  events: TrajectoryEvent[],
  stepCount: number
): ScorerOutcome {
  const details: string[] = [];
  let passed = true;

  const toolEvents = events.filter((e) => e.lane === "tool");
  const toolNameOf = (title: string): string =>
    title.startsWith("工具执行: ") ? title.slice("工具执行: ".length) : title;

  // 1) 步数软上限（budget.maxSteps 是硬闸；此处是场景级更严约束）
  if (scorer.maxSteps !== undefined && stepCount > scorer.maxSteps) {
    passed = false;
    details.push(`步数 ${stepCount} 超过场景上限 ${scorer.maxSteps}`);
  }

  // 2) 工具错误率（0 个工具事件 → 错误率 0，不违规）
  if (scorer.maxToolErrorRate !== undefined) {
    const errorCount = toolEvents.filter((e) => e.result?.startsWith("Error")).length;
    const rate = toolEvents.length === 0 ? 0 : errorCount / toolEvents.length;
    if (rate > scorer.maxToolErrorRate) {
      passed = false;
      details.push(
        `工具错误率 ${rate.toFixed(2)}（${errorCount}/${toolEvents.length}）超过上限 ${scorer.maxToolErrorRate}`
      );
    }
  }

  // 3) 相邻同名同参重试（死循环重试检测：连续段长度 > 上限即违规）
  const retryLimit = scorer.maxConsecutiveSameArgsRetries ?? 3;
  let run = 1;
  for (let i = 1; i < toolEvents.length; i++) {
    const prev = toolEvents[i - 1];
    const cur = toolEvents[i];
    if (toolNameOf(prev.title) === toolNameOf(cur.title) && prev.detail === cur.detail && cur.detail) {
      run += 1;
      if (run > retryLimit) {
        passed = false;
        details.push(
          `工具 ${toolNameOf(cur.title)} 同参连续重试 ${run} 次（上限 ${retryLimit}），疑似死循环`
        );
        run = 0; // 记一次即可，重置避免同段刷屏
      }
    } else {
      run = 1;
    }
  }

  // 4) 禁用工具
  const forbidden = new Set(scorer.forbiddenTools ?? []);
  for (const e of toolEvents) {
    const name = toolNameOf(e.title);
    if (forbidden.has(name)) {
      passed = false;
      details.push(`调用了禁用工具 ${name}`);
    }
  }

  return { scorer: "trajectory", passed, details };
}
