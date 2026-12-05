import type { ChatMessage, IModelDriver } from "@vuagent/server";
import type { JudgeScorer } from "../schema.js";
import type { ScorerOutcome } from "../types.js";

/**
 * LLM-as-judge 评分（agent-evals-plan.md §3.2 / v0.14-plan.md §2.1）。
 *
 * 判定纪律（总纲 §2）：judge 只对开放式产物给 1~5 分**辅助**分——
 * 输出无法解析、模型不可用都表现为 score 空缺 + passed=false 的明细，
 * 不抛错、不炸场景、不影响 verdict.pass（composeVerdict 按名字豁免 judge）。
 * 评分提取是确定性解析（`SCORE: <1-5>`），不用第二个非确定系统当裁判。
 */

/** judge 提示词的输出契约：首行 SCORE 行 + 随后简短理由 */
const JUDGE_SYSTEM_PROMPT = [
  "你是严格的任务完成质量评审员。根据评审准则对 agent 的实际产出打分。",
  "评分尺度（1~5 整数）：5=超出准则预期；4=完全满足准则；3=基本满足（及格线）；2=有明显缺陷；1=未完成或方向错误。",
  "输出格式（严格遵守）：",
  "第一行：SCORE: <1~5 的整数>",
  "第二行起：一句话理由（引用产出中的具体证据）。",
].join("\n");

/** agent 正文进 judge 提示词的截断上限（控成本；评分依据足够） */
const JUDGE_CONTENT_LIMIT = 8000;

export interface JudgeScorerInput {
  scenarioPrompt: string;
  /** agent 本轮正文（runner 传入 turn.content） */
  agentContent: string;
}

/** 从 judge 输出提取分数：仅认整行 `SCORE: n`（大小写与全半角冒号均容） */
export function parseJudgeScore(output: string): number | undefined {
  const match = output.match(/^\s*SCORE\s*[:：]\s*([1-5])\s*$/im);
  return match ? Number(match[1]) : undefined;
}

export async function runJudgeScorer(
  scorer: JudgeScorer,
  input: JudgeScorerInput,
  driver: IModelDriver,
  model: string
): Promise<ScorerOutcome> {
  const passAt = scorer.passAt ?? 3;
  const messages: ChatMessage[] = [
    { role: "system", content: JUDGE_SYSTEM_PROMPT },
    {
      role: "user",
      content: [
        `## 任务（给 agent 的原始指令）\n${input.scenarioPrompt}`,
        `## agent 实际产出\n${input.agentContent.slice(0, JUDGE_CONTENT_LIMIT) || "（无文本产出）"}`,
        `## 评审准则\n${scorer.rubric}`,
      ].join("\n\n"),
    },
  ];

  let output = "";
  try {
    for await (const chunk of driver.generateStream({ model, messages })) {
      if (chunk.type === "text_delta" && chunk.text) output += chunk.text;
    }
  } catch (err) {
    return {
      scorer: "judge",
      passed: false,
      details: [`judge 模型调用失败: ${err instanceof Error ? err.message : String(err)}`],
    };
  }

  const score = parseJudgeScore(output);
  if (score === undefined) {
    return {
      scorer: "judge",
      passed: false,
      details: [`judge 输出无法解析（缺 SCORE 行）：${output.slice(0, 200) || "（空输出）"}`],
    };
  }
  const reasonLine = output
    .split("\n")
    .filter((l) => l.trim() && !/^\s*SCORE\s*[:：]/i.test(l))
    .join(" ")
    .trim();
  return {
    scorer: "judge",
    passed: score >= passAt,
    score,
    details: [`judge ${score}/5（及格线 ${passAt}）${reasonLine ? `：${reasonLine.slice(0, 300)}` : ""}`],
  };
}

/**
 * judge 模型档位解析（与 runner 的 env 兜底链同源，不私接 API）：
 * env-cheap = EVAL_JUDGE_MODEL ?? DEFAULT_MODEL；env = DEFAULT_MODEL。
 * 仅解析模型名；baseUrl/apiKey 由 CLI 统一从 env 构造 driver。
 */
export function resolveJudgeModel(profileRef: "env" | "env-cheap" | undefined): string {
  if (profileRef === "env-cheap" && process.env.EVAL_JUDGE_MODEL) {
    return process.env.EVAL_JUDGE_MODEL;
  }
  return process.env.DEFAULT_MODEL || "gpt-4o";
}
