/**
 * 工作区数据域已上移 @vuagent/stream-domain（P1-S6/S7 / 设计 §1.1）：
 * console 反向消费桥 + 包装层——包内实现改为 copy/toaster/confirm/askText 注入
 * （缺省 identityCopy / no-op fail-closed），本桥透传 console 真实实现
 * （defaultConsoleCopy + vaToaster + vaConfirm + askText，交互行为与上移前一致），
 * console 现有调用点零改动；S7 全量切换后本文件删除。
 */
import { vaConfirm, vaToaster } from "@vuagent/ui";
import { askText } from "./useTextPrompt";
import { defaultConsoleCopy } from "../locale";
import { useWorkspaces as _useWorkspaces, type WorkspacesOptions } from "@vuagent/stream-domain";

export function useWorkspaces(options: WorkspacesOptions = {}) {
  return _useWorkspaces(
    {
      ...options,
      toaster: options.toaster ?? { add: (n) => vaToaster.add(n) },
      confirm: options.confirm ?? ((o) => vaConfirm(o)),
      inputText: options.inputText ?? ((o) => askText(o)),
    },
    defaultConsoleCopy
  );
}

export type { WorkspacesOptions } from "@vuagent/stream-domain";
