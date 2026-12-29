/**
 * 审批收件箱条目分流（mapSuspendedToDecisions）：
 * /api/action/suspended 返回 actionHub 的【全部】挂起（L1 审批 + L2 交互 + L3 协作），
 * 收件箱必须按注册表交互级别分流——只有 L1 / 无 interaction 声明的 requiresApproval
 * 工具渲染批准/驳回按钮；L2/L3 只做会话内指引（经此入口发 approved payload 是
 * 语义错误：server 兼容映射为空值 submit，L2 必然 422、协作计划绕过编辑合并）。
 */
import { describe, expect, it } from "vitest";
import { mapSuspendedToDecisions } from "../composables/useApprovals";
import { setupDefaultAgentRegistry } from "@vuagent/ui";

// 分流依赖 AgentUIRegistry 的 interaction.level 声明（真实应用由 useChatStream 初始化）
setupDefaultAgentRegistry();

const base = { createdAt: 1, timeoutMs: 60_000, expiresAt: Date.now() + 60_000 };

function item(toolName: string, args: Record<string, unknown> = {}, actionId = `act-${toolName}`) {
  return { actionId, toolName, args, ...base };
}

describe("mapSuspendedToDecisions 交互级别分流", () => {
  it("L1 审批工具（ui_approval_card）与非 UI 高风险工具（bash_run）渲染批准/驳回按钮", () => {
    const [approval] = mapSuspendedToDecisions([item("ui_approval_card", { title: "删除数据库" })]);
    expect(approval.primary).toBe("批准执行");
    expect(approval.secondary).toBe("驳回");
    expect(approval.title).toBe("ui_approval_card 请求执行");

    const [bash] = mapSuspendedToDecisions([item("bash_run", { command: "rm -rf /" })]);
    expect(bash.primary).toBe("批准执行");
    expect(bash.secondary).toBe("驳回");
    expect(bash.detail).toContain("command");
  });

  it("L2 交互挂起只做指引（无按钮）：ui_form 保留『表单待填写』文案，其余组件『交互待完成』", () => {
    const [form] = mapSuspendedToDecisions([item("ui_form", { title: "部署配置" })]);
    expect(form.primary).toBeUndefined();
    expect(form.secondary).toBeUndefined();
    expect(form.title).toBe("表单待填写：部署配置");
    expect(form.detail).toContain("请在对应会话中完成并提交");

    const [picker] = mapSuspendedToDecisions([item("ui_option_picker", { title: "技术选型" })]);
    expect(picker.primary).toBeUndefined();
    expect(picker.title).toBe("交互待完成：技术选型");

    const [table] = mapSuspendedToDecisions([item("ui_data_table", {})]);
    expect(table.primary).toBeUndefined();
    expect(table.title).toBe("交互待完成");
  });

  it("L3 协作挂起只做指引（无按钮）：『协作计划待确认』+ 确认/放弃指引", () => {
    const [plan] = mapSuspendedToDecisions([
      item("ui_agent_plan", { title: "重构计划", collaborative: true }),
    ]);
    expect(plan.primary).toBeUndefined();
    expect(plan.secondary).toBeUndefined();
    expect(plan.title).toBe("协作计划待确认：重构计划");
    expect(plan.detail).toContain("确认计划/放弃");
  });

  it("L1 详情超长截断至 120 字符；空列表返回空数组", () => {
    const longArgs = { data: "x".repeat(300) };
    const [entry] = mapSuspendedToDecisions([item("custom_heavy_tool", longArgs)]);
    expect(entry.detail!.length).toBeLessThanOrEqual(121);
    expect(entry.detail).toMatch(/…$/);
    expect(mapSuspendedToDecisions(null)).toEqual([]);
    expect(mapSuspendedToDecisions([])).toEqual([]);
  });

  it("多条混合挂起：L1 与 L2/L3 同列时各自正确分流（collapsed 交错规则不变）", () => {
    const decisions = mapSuspendedToDecisions([
      item("bash_run", { command: "deploy" }, "act-1"),
      item("ui_form", { title: "信息补全" }, "act-2"),
      item("ui_agent_plan", { collaborative: true }, "act-3"),
    ]);
    expect(decisions).toHaveLength(3);
    expect(decisions[0].primary).toBe("批准执行");
    expect(decisions[1].primary).toBeUndefined();
    expect(decisions[2].primary).toBeUndefined();
    expect(decisions.map((d) => d.id)).toEqual(["act-1", "act-2", "act-3"]);
  });

  it("归属来源标签：解析器返回「工作区-会话」；无解析器回退 id 前 8 位；缺 sessionId 无标签", () => {
    const withSession = { ...item("bash_run", { command: "deploy" }, "act-s"), sessionId: "sess-long-identifier-xyz" };
    const [resolved] = mapSuspendedToDecisions([withSession], undefined, undefined, (sid) =>
      sid === "sess-long-identifier-xyz" ? "vuagent-重构发布冒烟链路" : undefined
    );
    expect(resolved.source).toBe("vuagent-重构发布冒烟链路");

    // 解析器未命中（会话已删）：回退短 id，标签仍在
    const [fallback] = mapSuspendedToDecisions([{ ...withSession, actionId: "act-f" }], undefined, undefined, () => undefined);
    expect(fallback.source).toBe("sess-lon");

    // L2 指引条目同样携带标签
    const [l2] = mapSuspendedToDecisions(
      [{ ...item("ui_form", { title: "信息补全" }, "act-l2"), sessionId: "sess-long-identifier-xyz" }],
      undefined,
      undefined,
      () => "vuagent-重构发布冒烟链路"
    );
    expect(l2.source).toBe("vuagent-重构发布冒烟链路");

    // 无 sessionId（旧数据兼容）：无标签
    const [noSession] = mapSuspendedToDecisions([item("bash_run", { command: "deploy" }, "act-n")]);
    expect(noSession.source).toBeUndefined();
  });
});
