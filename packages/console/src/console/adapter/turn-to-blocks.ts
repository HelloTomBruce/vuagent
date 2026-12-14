/**
 * TurnView → ui ChatMessage 块模型适配层已上移 @vuagent/stream-domain（P1-S6 / 设计 §1.1）：
 * console 反向消费桥（re-export 单轨）——console 内部 import 路径零变化。
 */
export {
  cardTurnIndex,
  displayBlocksOf,
  turnIndexById,
  turnToChatMessage,
  turnsToChatMessages,
} from "@vuagent/stream-domain";
