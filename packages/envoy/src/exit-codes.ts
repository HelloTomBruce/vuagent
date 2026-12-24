/**
 * envoy 进程 exit code 语义表（envoy-design.md §4.1）。
 *
 * 作用域说明：本表是 `vuagent envoy run` 子命令的退出码，与顶层 CLI
 * `vuagent start` 的既有语义（如 3=实例锁被占，见 packages/cli/src/lib/lock.ts
 * EXIT_LOCK_HELD）是**不同作用域**，互不影响；编排器按本表做粗路由。
 */

export const ENVOY_EXIT_CODES = {
  /** completed：deliverable 断言通过 */
  COMPLETED: 0,
  /** failed：模型 / 基础设施错误（重试候选） */
  FAILED: 1,
  /** budget_exhausted：步数 / token / 超时 / 成本任一预算耗尽 */
  BUDGET_EXHAUSTED: 2,
  /** approval_denied：策略拒绝关键动作且不可绕过（权限问题，人工介入） */
  APPROVAL_DENIED: 3,
  /** invalid_spec：envelope 校验失败（含 specVersion 不兼容）——调用方 bug */
  INVALID_SPEC: 4,
  /** cancelled：SIGINT / 派发方 kill */
  CANCELLED: 130,
} as const;

export type EnvoyExitCode = (typeof ENVOY_EXIT_CODES)[keyof typeof ENVOY_EXIT_CODES];

/** exit code → 报告状态粗映射（编排器只看 exit code 的兜底路由；细粒度以 EnvoyReport.status 为准） */
export function statusForExitCode(exitCode: number): ReportStatusLike | null {
  switch (exitCode) {
    case ENVOY_EXIT_CODES.COMPLETED:
      return "completed";
    case ENVOY_EXIT_CODES.FAILED:
      return "failed";
    case ENVOY_EXIT_CODES.BUDGET_EXHAUSTED:
      return "budget_exhausted";
    case ENVOY_EXIT_CODES.APPROVAL_DENIED:
      return "approval_denied";
    case ENVOY_EXIT_CODES.INVALID_SPEC:
      return "failed";
    case ENVOY_EXIT_CODES.CANCELLED:
      return "cancelled";
    default:
      return null;
  }
}

type ReportStatusLike = "completed" | "failed" | "budget_exhausted" | "approval_denied" | "cancelled";
