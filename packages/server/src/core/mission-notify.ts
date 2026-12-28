/**
 * 特使事件模型侧行文案（2026-12-25 拍板精简）：
 * 通知不做面向人的渲染面，特使 ↔ 主 agent 的唯一通信载体 =
 * auto-turn prompt 的 prose 行（事件到达 → 队列 → 本模块格式化 → 模型上下文）。
 * settled 行含 429/限流 → resumeOf 换模型续跑的行动提示（主 agent 决策，内核不自动切换）。
 * 独立成模块：文案可单测，server.ts 的 maybeAutoTurn 只做编排。
 */

/** settled 终态 → 模型行标签（与断裂3 前的 label 映射逐字节一致） */
function statusLabel(status: string): string {
  return status === "completed"
    ? "已完成"
    : status === "budget_exhausted"
    ? "预算耗尽（任务未完成，产出可能不完整）"
    : status === "failed"
    ? "失败"
    : status === "cancelled"
    ? "已取消"
    : status === "approval_denied"
    ? "审批被拒终止"
    : status;
}

/**
 * budget_request 询问的模型侧行（budget-softlanding-design §8）：
 * usage 明细（steps/tokens/cost/wall 已用与限额）+ 二选一行动指引。
 */
function budgetRequestLine(missionId: string, payload: Record<string, unknown>): string | null {
  const args = payload.args as Record<string, unknown> | undefined;
  // executor 侧 args 即 usage 本体（扁平）；容忍 {usage} 包裹形态
  const usage = (args?.usage as Record<string, unknown> | undefined) ?? args;
  if (!usage) return null;
  /** 数值守卫：畸形/跨版本 payload 不内插 NaN/undefined 进父模型上下文 */
  const num = (v: unknown, fallback: number | null = null): number | null =>
    typeof v === "number" && Number.isFinite(v) ? v : fallback;
  const parts: string[] = [];
  const steps = usage.steps as { used?: unknown; limit?: unknown } | undefined;
  const stepsUsed = num(steps?.used);
  if (stepsUsed !== null) {
    parts.push(`已用 ${stepsUsed}/${num(steps?.limit) ?? "?"} 步`);
  }
  const tokens = usage.runTokens as { used?: unknown; limit?: unknown } | undefined;
  const tokensUsed = num(tokens?.used);
  if (tokensUsed !== null) {
    parts.push(`tokens ${tokensUsed}/${num(tokens?.limit) ?? "不限"}`);
  }
  const cost = usage.costUsd as { used?: unknown; limit?: unknown } | undefined;
  const costUsed = num(cost?.used);
  if (costUsed !== null) {
    parts.push(`$${costUsed.toFixed(2)}/$${(num(cost?.limit) ?? 0).toFixed(2)}`);
  }
  const wall = usage.wallMs as { used?: unknown; limit?: unknown } | undefined;
  const wallUsed = num(wall?.used);
  if (wallUsed !== null) {
    const wallLimit = num(wall?.limit);
    parts.push(
      `wall ${Math.round(wallUsed / 1_000)}s${wallLimit !== null ? `/${Math.round(wallLimit / 1_000)}s` : ""}`
    );
  }
  return (
    `- 特使 ${missionId} 有预算询问待裁决（${parts.join("、")}）：` +
    "用 answer_mission approve 并携带 budget（patch 后的绝对上限，如 {\"maxSteps\":50,\"maxCostUsd\":4}）" +
    "让特使原地续跑（已完成工作零浪费）；或 deny 让它立即优雅收尾（产出 completed + 完整结论摘要）"
  );
}

/** settled 行的行动提示：失败原因若是模型限流 → 指引 resumeOf 续跑；其余错误 → 摘要 */
function settledHintLine(payload: Record<string, unknown>): string {
  const err = payload.error as { code?: string; message?: string } | undefined;
  const errMsg = err?.message ?? "";
  if (errMsg && (err?.code === "MODEL_RATE_LIMIT" || /429|rate.?limit/i.test(errMsg))) {
    return "（模型限流/限额——可用 resumeOf 换 modelProfileId 续跑，已完成工作不重做）";
  }
  if (errMsg) {
    return `（错误：${errMsg.slice(0, 100)}）`;
  }
  // 预算耗尽兜底（软着陆未生效时可达）：给行动指引，不让主 agent 无路可走去查库
  if (payload.status === "budget_exhausted") {
    return "（预算耗尽——可 resumeOf 断点续跑（已完成工作不重做），或 get_mission_report 查看已有产物与摘要；摘要为空说明截断前未收尾，优先续跑）";
  }
  return "";
}

/**
 * supervisor 事件队列原始行 → 模型侧行文案（`- 特使 …` 行，语义与断裂3 前逐字节一致，
 * settled 行额外附加行动提示）。
 */
export function formatMissionEventLines(
  events: Array<Record<string, unknown>>,
): string[] {
  return events.map((e) => {
    const kind = String(e.kind ?? "unknown");
    const missionId = String(e.missionId ?? "");
    const payload = (e.payload as Record<string, unknown> | undefined) ?? {};
    const summary = String(payload.summary ?? payload.tool ?? "");
    if (kind === "escalation") {
      // 预算询问专用行（budget-softlanding-design §8）：usage 明细 + 二选一指引；
      // 非 budget 询问维持既有渲染（summary 缺省回落 tool 名）
      if (payload.tool === "budget_request") {
        try {
          const budgetLine = budgetRequestLine(missionId, payload);
          if (budgetLine) return budgetLine;
        } catch {
          // 畸形 payload：回落通用询问行，不让格式化异常丢掉整批事件通知
        }
      }
      return `- 特使 ${missionId} 有询问待裁决：${summary}（用 answer_mission 裁决）`;
    }
    if (kind === "paused") {
      return `- 特使 ${missionId} 状态变更：paused`;
    }
    if (kind !== "settled") {
      return `- 特使 ${missionId} 状态变更：${kind}`;
    }
    const status = String(payload.status ?? "");
    const arts = Array.isArray(payload.artifacts)
      ? (payload.artifacts as Array<{ path?: string }>).filter((a) => a?.path)
      : [];
    const artLine = arts.length > 0 ? `；产物：${arts.map((a) => a.path).join("、")}` : "";
    return `- 特使 ${missionId} ${statusLabel(status)}：${summary || "（无摘要）"}${artLine}${settledHintLine(payload)}`;
  });
}

/** auto-turn 模型侧 prompt 头（保持既有措辞；该文本只进模型上下文，UI 不消费） */
export function missionNotificationPrompt(lines: string[]): string {
  return (
    `[系统：特使事件通知]\n以下特使有状态变更需要处理：\n${lines.join("\n")}\n` +
    `请处理以上事件（用 answer_mission 答复询问、check_missions 查看详情），完成后正常收尾。`
  );
}
