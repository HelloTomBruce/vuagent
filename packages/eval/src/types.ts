
/** 单条评分器结果（明细可进报告，轨迹分同时是归因素材）——assertion/trajectory/judge 共用 */
export interface ScorerOutcome {
  scorer: string;
  passed: boolean;
  /** 违反/命中明细（人读，进报告） */
  details: string[];
  /** judge 专用：1~5 分（输出无法解析或模型不可用时空缺）——基线对比与报告消费 */
  score?: number;
}

/** 单场景裁决（agent-evals-p0-design.md §5.3） */
export interface ScenarioVerdict {
  id: string;
  title: string;
  pass: boolean;
  /** 失败主因：budget-timeout / truncated / error / scorer（明细见 scorerOutcomes） */
  failReason?: "budget-timeout" | "truncated" | "error" | "scorer";
  finishReason?: string;
  stepCount: number;
  totalTokens?: number;
  durationMs?: number;
  /** 模型正文（截断 4KB 进报告） */
  content?: string;
  /** judge 评分（场景带 judge scorer 且模型可用时存在）；不影响 pass（判定纪律） */
  judgeScore?: number;
  scorerOutcomes: ScorerOutcome[];
  /** trajectory scorer 的归因明细（与 scorerOutcomes 同源，方便报告直读） */
  trajectoryDetails: string[];
  autoApprovals: number;
}

/** 预算标注（P0：maxRunTokens 已请求级生效；maxRunTokens=0 不限） */
export interface ScenarioBudgetEcho {
  maxSteps: number;
  turnTimeoutMs: number;
  maxRunTokens: number;
}

