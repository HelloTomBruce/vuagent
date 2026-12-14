/**
 * 聊天流编排层桥（P1-S6/S7 / 设计 §1.1）——**宿主装配层（永久形态，非待删脚手架）**：
 * console 作为受信宿主在此完成数据域的三类装配——
 * ① copy = defaultConsoleCopy（包内缺省 identityCopy 键名回显）；
 * ② interactionLevelOf = ui registry 查表（评审 C2：缺省 undefined 会把 L2/L3
 *    交互挂起退化成 approval 卡——装配遗漏即行为回归，此桥是唯一装配点）；
 * ③ setupDefaultAgentRegistry 副作用（数据域零 @vuagent/ui 运行时依赖的边界，
 *    registry 初始化归宿主装配层）。
 */
import { getAgentComponent, setupDefaultAgentRegistry } from "@vuagent/ui";
import { defaultConsoleCopy } from "../locale";
import {
  useChatStream as _useChatStream,
  type ChatStreamOptions,
} from "@vuagent/stream-domain";

// reducer 的 L2 挂起分发按 registry 声明判定（0.9.0 W3）——console 应用不走
// useAgentChat（其内有兜底注册）。原 useChatStream 模块加载即幂等初始化。
setupDefaultAgentRegistry();

export function useChatStream(options: ChatStreamOptions) {
  return _useChatStream(
    {
      ...options,
      interactionLevelOf: options.interactionLevelOf ??
        ((toolName) => {
          const level = getAgentComponent(toolName)?.interaction?.level;
          return level === "L2" || level === "L3" ? level : undefined;
        }),
    },
    defaultConsoleCopy,
  );
}

export type {
  ChatStreamApi,
  ChatStreamOptions,
  SendPromptOptions,
} from "@vuagent/stream-domain";
