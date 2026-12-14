/**
 * Harness API 客户端已上移 @vuagent/stream-domain（P1-S5 / 设计 §4.2）：
 * 本文件为 console 反向消费桥（re-export 单轨）——console 内部 import 路径
 * 零变化；S7 全量切换后本文件删除。
 */
export * from "@vuagent/stream-domain";
