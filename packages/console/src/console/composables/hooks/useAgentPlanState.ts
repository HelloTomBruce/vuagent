/**
 * Agent 计划条状态已上移 @vuagent/stream-domain（P1-S6 / 设计 §1.1）：
 * console 反向消费桥（re-export 单轨）——console 内部 import 路径零变化。
 */
export { useAgentPlanState } from "@vuagent/stream-domain";
