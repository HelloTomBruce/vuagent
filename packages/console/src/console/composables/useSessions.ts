/**
 * 会话数据域已上移 @vuagent/stream-domain（P1-S6/S7 / 设计 §1.1）：
 * console 反向消费桥 + 包装层——包内实现改为 copy/confirm 注入
 * （缺省 identityCopy / no-op fail-closed），本桥透传 console 真实实现
 * （defaultConsoleCopy + vaConfirm，中文文案与模态确认行为与上移前一致），
 * console 现有调用点零改动；S7 全量切换后本文件删除。
 */
import { vaConfirm } from "@vuagent/ui";
import { defaultConsoleCopy } from "../locale";
import { useSessions as _useSessions, type SessionsOptions } from "@vuagent/stream-domain";

export function useSessions(options: SessionsOptions) {
  return _useSessions(
    { ...options, confirm: options.confirm ?? ((o) => vaConfirm(o)) },
    defaultConsoleCopy
  );
}

export type { SessionsApi, SessionsOptions } from "@vuagent/stream-domain";
