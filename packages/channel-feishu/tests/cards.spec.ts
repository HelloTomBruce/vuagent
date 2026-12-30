import { describe, expect, it } from "vitest";
import { approvalCardJson, resolvedCardJson } from "../src/feishu/cards.js";
import type { ApprovalCardData } from "../src/types.js";

const CARD: ApprovalCardData = {
  actionId: "a1",
  sessionId: "s1",
  sessionTitle: "修 bug",
  toolName: "bash_run",
  summary: "pnpm test",
  createdAt: Date.now(),
};

describe("feishu cards", () => {
  it("审批卡含 allow/deny 按钮且 value 携带 actionId", () => {
    const card = JSON.parse(approvalCardJson(CARD)) as {
      elements: Array<{ tag: string; actions?: Array<{ value: Record<string, unknown> }> }>;
      header: { template: string };
    };
    expect(card.header.template).toBe("orange");
    const actionEl = card.elements.find((e) => e.tag === "action");
    const buttons = actionEl?.actions ?? [];
    expect(buttons).toHaveLength(2);
    expect(buttons[0].value).toMatchObject({ kind: "approval", actionId: "a1", approved: true });
    expect(buttons[1].value).toMatchObject({ kind: "approval", actionId: "a1", approved: false });
  });

  it("置灰卡：批准绿、拒绝红、失效灰，且无按钮", () => {
    const ok = JSON.parse(resolvedCardJson(CARD, { actionId: "a1", approved: true })) as { header: { template: string }; elements: unknown[] };
    expect(ok.header.template).toBe("green");
    expect(JSON.stringify(ok.elements)).not.toContain('"action"');

    const denied = JSON.parse(resolvedCardJson(CARD, { actionId: "a1", approved: false, message: "已拒绝" })) as { header: { template: string } };
    expect(denied.header.template).toBe("red");

    const expired = JSON.parse(resolvedCardJson(CARD, { actionId: "a1", approved: false, message: "已失效（在其他入口处置或超时）" })) as { header: { template: string } };
    expect(expired.header.template).toBe("grey");
  });
});
