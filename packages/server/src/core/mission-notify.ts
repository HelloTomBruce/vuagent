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
