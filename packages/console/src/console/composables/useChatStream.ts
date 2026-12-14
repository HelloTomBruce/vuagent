/**
 * 聊天流编排层已上移 @vuagent/stream-domain（P1-S6/S7 / 设计 §1.1）：
 * console 反向消费桥 + 包装层——包内实现改为 copy 注入（缺省 identityCopy），
 * 本桥透传 console 取词器（defaultConsoleCopy，中文文案行为与上移前一致），
 * console 现有调用点零改动；S7 全量切换后本文件删除。
 */
import { setupDefaultAgentRegistry } from "@vuagent/ui";
import { defaultConsoleCopy } from "../locale";
import {
  useChatStream as _useChatStream,
  type ChatStreamOptions,
} from "@vuagent/stream-domain";

// reducer 的 L2 挂起分发按 registry 声明判定（0.9.0 W3）——console 应用不走
// useAgentChat（其内有兜底注册）。原 useChatStream 模块加载即幂等初始化；
// 上移后该副作用移至宿主装配层（数据域零 @vuagent/ui 运行时依赖），本桥承担。
setupDefaultAgentRegistry();

export function useChatStream(options: ChatStreamOptions) {
  return _useChatStream(options, defaultConsoleCopy);
}

export type {
  ChatStreamApi,
  ChatStreamOptions,
  SendPromptOptions,
} from "@vuagent/stream-domain";
