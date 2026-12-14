/**
 * 完成后自动折叠判定已上移 @vuagent/stream-domain（P1-S6 / 设计 §1.1）：
 * console 反向消费桥（re-export 单轨；InteractionSettings 类型随迁上移，
 * console useInteractionSettings 反向 re-export）。
 */
export {
  shouldCollapseThoughtOnFinish,
  shouldCollapseProcessOnFinish,
  toolCardDefaultOpen,
} from "@vuagent/stream-domain";
export type { ToolCardOpenContext } from "@vuagent/stream-domain";
