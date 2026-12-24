/**
 * @vuagent/envoy —— 面向 agent 的 headless harness 契约层。
 * 设计：docs/design/envoy-design.md（P0 = TASK-152~156）。
 *
 * 契约三件套：
 * - envelope：Mission Envelope 启动规范（argv 不带载荷 / env 只带密钥 / 一切进信封）
 * - report：EnvoyReport 终态复命（exit code 表 + 单行 JSON）
 * - policy：审批策略 DSL（default deny，三道门串联的第二道）
 */
export * from "./envelope.js";
export * from "./policy.js";
export * from "./policy-hub.js";
export * from "./report.js";
export * from "./exit-codes.js";
export * from "./mission-store.js";
export * from "./config-inherit.js";
export * from "./llm-source.js";
export * from "./routing-driver.js";
export * from "./channel-stdio.js";
export * from "./executor.js";
