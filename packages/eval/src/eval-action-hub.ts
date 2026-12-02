import { ActionHub, type ActionResponse } from "@vuagent/server";

/**
 * 评测自动批准枢纽（agent-evals-p0-design.md §4）：
 * 覆写 waitForAction——super 调用保留完整的挂起生命周期（pending 注册 /
 * 持久化落账 / 超时兜底 / settle），决策在微任务里瞬间到达（approved +
 * note 留痕可 grep）。不经配置覆盖侵蚀 deny-wins 权限语义；只在评测
 * runner 显式注入本实现的进程内生效。
 */
export class EvalAutoApproveHub extends ActionHub {
  /** 本次进程内自动批准次数（审批频率本身是行为信号，进报告） */
  autoApprovals = 0;

  override waitForAction(
    actionId: string,
    metadata: Parameters<ActionHub["waitForAction"]>[1]
  ): Promise<ActionResponse> {
    const promise = super.waitForAction(actionId, metadata);
    this.autoApprovals += 1;
    queueMicrotask(() => {
      this.resolveAction(actionId, {
        approved: true,
        reason: "manual",
        note: "eval-auto-approve",
      });
    });
    return promise;
  }
}
