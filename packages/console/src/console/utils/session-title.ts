/**
 * 会话标题解析（主区 tab 行展示）：
 * 活跃会话取其标题；新会话（无 activeId）回落「新建会话」，空标题回落「未命名会话」。
 * 纯数据域函数——标题来源与兜底语义集中一处，Console.vue 与测试共用。
 * 会话列表异步加载期间（activeId 已确定但列表尚空）返回空串而非兜底文案，
 * 调用方据此不渲染，避免「未命名会话」闪现一帧后切真标题。
 */
import type { SessionItem } from "@vuagent/stream-domain";
import type { VaCopyFn } from "@vuagent/ui";

export function sessionTitleOf(
  sessions: Pick<SessionItem, "id" | "title">[],
  activeSessionId: string,
  t: VaCopyFn
): string {
  if (!activeSessionId) return t("console.root.cmdNewChat");
  // 加载窗口：activeId 已定但列表未到——此时判「未命名」必错，返回空串待列表到达
  if (sessions.length === 0) return "";
  const title = sessions.find((s) => s.id === activeSessionId)?.title?.trim();
  return title || t("console.sessions.untitledSession");
}
