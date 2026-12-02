
/** 单条评分器结果（明细可进报告，轨迹分同时是归因素材）——assertion/trajectory 共用 */
export interface ScorerOutcome {
  scorer: string;
  passed: boolean;
  /** 违反/命中明细（人读，进报告） */
  details: string[];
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

