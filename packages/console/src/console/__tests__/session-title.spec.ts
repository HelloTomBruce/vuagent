/**
 * 主区 tab 行会话标题（session-title）：三态回落语义
 * ——活跃会话取标题；无活跃 id 回落「新建会话」；空/纯空白标题回落「未命名会话」。
 */
import { describe, expect, it } from "vitest";
import { sessionTitleOf } from "../utils/session-title";
import { consoleZhCN, consoleEnUS } from "../locale";

const zh = (key: string) => (consoleZhCN as Record<string, string>)[key] ?? key;
const en = (key: string) => (consoleEnUS as Record<string, string>)[key] ?? key;

describe("sessionTitleOf（主区 tab 行会话标题）", () => {
  const sessions = [
    { id: "s1", title: "修复登录回归" },
    { id: "s2", title: "  带空白标题  " },
    { id: "s3", title: "   " },
  ];

  it("活跃会话：取其标题（去除首尾空白）", () => {
    expect(sessionTitleOf(sessions, "s1", zh)).toBe("修复登录回归");
    expect(sessionTitleOf(sessions, "s2", zh)).toBe("带空白标题");
  });

  it("无活跃会话 id（新会话态）：回落「新建会话」", () => {
    expect(sessionTitleOf(sessions, "", zh)).toBe(consoleZhCN["console.root.cmdNewChat"]);
    expect(sessionTitleOf(sessions, "", en)).toBe(consoleEnUS["console.root.cmdNewChat"]);
  });

  it("标题缺失/纯空白或会话未找到：回落「未命名会话」", () => {
    expect(sessionTitleOf(sessions, "s3", zh)).toBe(consoleZhCN["console.sessions.untitledSession"]);
    expect(sessionTitleOf(sessions, "not-exist", zh)).toBe(consoleZhCN["console.sessions.untitledSession"]);
  });
});
