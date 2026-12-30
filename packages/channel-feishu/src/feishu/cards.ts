/**
 * 飞书审批卡片模板（interactive card JSON）。
 * 按钮回调经长连接 `cardAction` 事件回来（card.action.trigger），value 即按钮
 * 自定义载荷——approve/deny 全靠它，文本消息不构成审批（防伪造口径见 design §5）。
 */

import type { ApprovalCardData, ApprovalResolution } from "../types.js";

export function approvalCardJson(card: ApprovalCardData): string {
  return JSON.stringify({
    config: { wide_screen_mode: true },
    header: {
      template: "orange",
      title: { tag: "plain_text", content: "⚠️ 待审批 · vuagent" },
    },
    elements: [
      {
        tag: "div",
        fields: [
          { is_short: true, text: { tag: "lark_md", content: `**工具**\n${card.toolName}` } },
          {
            is_short: true,
            text: {
              tag: "lark_md",
              content: `**会话**\n${card.sessionTitle || (card.sessionId ? card.sessionId.slice(0, 12) + "…" : "未知")}`,
            },
          },
        ],
      },
      {
        tag: "div",
        text: { tag: "lark_md", content: `**内容**\n\`\`\`\n${card.summary}\n\`\`\`` },
      },
      { tag: "hr" },
      {
        tag: "action",
        actions: [
          {
            tag: "button",
            text: { tag: "plain_text", content: "✅ 允许" },
            type: "primary",
            value: { kind: "approval", actionId: card.actionId, approved: true },
          },
          {
            tag: "button",
            text: { tag: "plain_text", content: "❌ 拒绝" },
            type: "danger",
            value: { kind: "approval", actionId: card.actionId, approved: false },
          },
        ],
      },
    ],
  });
}

/** 已决状态卡片（置灰）：替换按钮为结论文案，防重复点击 */
export function resolvedCardJson(card: ApprovalCardData, r: ApprovalResolution): string {
  const ok = r.approved && !r.message?.startsWith("处置失败");
  const tint = ok ? "green" : r.message?.includes("已失效") ? "grey" : "red";
  const title = r.message || (r.approved ? "已批准" : "已拒绝");
  return JSON.stringify({
    config: { wide_screen_mode: true },
    header: {
      template: tint,
      title: { tag: "plain_text", content: `${ok ? "✅" : "🚫"} ${title} · vuagent` },
    },
    elements: [
      {
        tag: "div",
        fields: [
          { is_short: true, text: { tag: "lark_md", content: `**工具**\n${card.toolName}` } },
          { is_short: true, text: { tag: "lark_md", content: `**结论**\n${title}` } },
        ],
      },
      {
        tag: "div",
        text: { tag: "lark_md", content: `**内容**\n\`\`\`\n${card.summary}\n\`\`\`` },
      },
    ],
  });
}
