import type { Scenario } from "./schema.js";
import type { ScorerOutcome, ScenarioVerdict } from "./types.js";

/** 场景裁决合成（P0 从严）：预算内完成 + assertion 全过 + trajectory 无违规 */
export function composeVerdict(input: {
  scenario: Scenario;
  status: "running" | "suspended" | "done" | "error";
  finishReason?: string;
  errorMessage?: string;
  abortedReason?: string;
  stepCount: number;
  totalTokens?: number;
  durationMs?: number;
  content?: string;
  scorerOutcomes: ScorerOutcome[];
  autoApprovals: number;
}): ScenarioVerdict {
  const { scenario, status, finishReason, stepCount } = input;
  let pass = status === "done" && (finishReason === "explicit" || finishReason === "natural");
  let failReason: ScenarioVerdict["failReason"] | undefined;

  if (status === "error") {
    failReason = "error";
  } else if (finishReason === "truncated") {
    failReason = "truncated";
  } else if (!pass && status === "done") {
    failReason = "error";
  }

  const assertionFailed = input.scorerOutcomes.some((o) => o.scorer === "assertion" && !o.passed);
  const trajectoryFailed = input.scorerOutcomes.some((o) => o.scorer === "trajectory" && !o.passed);
  if (pass && (assertionFailed || trajectoryFailed)) {
    pass = false;
    failReason = "scorer";
  }
  if (!pass && !failReason) failReason = "scorer";

  return {
    id: scenario.id,
    title: scenario.title,
    pass,
    failReason,
    finishReason,
    stepCount,
    totalTokens: input.totalTokens,
    durationMs: input.durationMs,
    content: input.content?.slice(0, 4096),
    scorerOutcomes: input.scorerOutcomes,
    trajectoryDetails:
      input.scorerOutcomes.find((o) => o.scorer === "trajectory")?.details ?? [],
    autoApprovals: input.autoApprovals,
  };
}
