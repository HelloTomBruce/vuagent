#!/usr/bin/env node
/**
 * Gallery runtime smoke（v0.14 接入面收敛门禁）：
 * 把「接入三步」从口号变成可执行断言——装包（dist 入口导入）→ 注册卡片 →
 * useAgentChat 挂业务页（Harness 词表全事件链）。
 *
 * 与 cli:smoke（用户视角冒烟）对称：gallery:smoke 是「宿主集成视角」冒烟——
 * 只走 @vuagent/ui 公开导出面（dist 入口），runtime 行为断言覆盖：
 * 文本/思考链块 → 组件块四态（含 rendered 组件名替换）→ suspended/resumed
 * 挂起面 → submitAction 信封回传 → turn_end 收尾。
 * 任何导出面破坏 / 词表漂移 / 挂起面回归，在此红灯。
 *
 * 用法：node scripts/gallery-smoke.mjs（或 pnpm gallery:smoke；依赖 ui 已 build）
 */
import { performance } from "node:perf_hooks";
import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);

/** 定位 workspace 内 @vuagent/ui 的 dist 入口（monorepo 直接指向包目录） */
const uiPkgPath = path.join(root, "packages/ui/package.json");
if (!existsSync(uiPkgPath)) {
  console.error("✗ gallery:smoke 失败: 未找到 packages/ui/package.json（请在仓库根运行）");
  process.exit(1);
}
const uiPkg = JSON.parse(readFileSync(uiPkgPath, "utf-8"));
// npm 消费者视角：publishConfig.main（dist 产物）优先——smoke 验证的正是发布面
const distEntry = uiPkg.publishConfig?.main ?? uiPkg.main ?? "dist/index.js";
if (!existsSync(path.join(root, "packages/ui", distEntry))) {
  console.error(
    `✗ gallery:smoke 失败: ui dist 未构建（${distEntry} 缺失）——先 pnpm build（对齐门禁链顺序）`
  );
  process.exit(1);
}
const uiEntryUrl = pathToFileURL(path.join(root, "packages/ui", distEntry)).href;

const startedAt = performance.now();
const ui = await import(uiEntryUrl);
const importMs = Math.round(performance.now() - startedAt);

const fail = (msg) => {
  console.error(`✗ gallery:smoke 失败: ${msg}`);
  process.exit(1);
};
const assert = (cond, msg) => {
  if (!cond) fail(msg);
};

// ---- 第 1 步：公开导出面（装包即得的能力面）----
for (const name of [
  "useAgentChat",
  "registerAgentComponent",
  "unregisterAgentComponent",
  "getAgentComponent",
  "setupDefaultAgentRegistry",
  "submitAction" /* 不存在也应报清晰缺失 */,
  "formFieldErrors",
  "VaApprovalCard",
  "VaForm",
  "VaComposer",
  "VaAssistantTurn",
  "VaUserBubble",
]) {
  if (name === "submitAction") continue; // runtime 方法在实例上，不在包面
  assert(ui[name] !== undefined, `公开导出缺失: ${name}`);
}

// ---- 第 2 步：注册卡片（agent registry 通道）----
const FakeCard = { render: () => null };
ui.registerAgentComponent("smoke_scene_card", { component: FakeCard });
assert(ui.getAgentComponent("smoke_scene_card")?.component === FakeCard, "agent registry 注册/读取失败");

// ---- 第 3 步：useAgentChat 挂接（Harness 词表全事件链，playMockEvents 驱动）----
/** submitAction 的 fetch 断言桩：记录信封并返回 200 */
let capturedEnvelope = null;
globalThis.fetch = async (_url, init) => {
  capturedEnvelope = JSON.parse(init?.body ?? "{}");
  return { ok: true, status: 200, json: async () => ({ delivered: true }) };
};

const chat = ui.useAgentChat();
await chat.playMockEvents(
  [
    { type: "turn_start", turnId: "smoke-turn", startedAt: Date.now() },
    { type: "thought_delta", delta: "先查水位" },
    { type: "thought_delta", delta: "，再决定扩容" },
    { type: "text_delta", messageId: "m1", delta: "发现内存超限，" },
    { type: "text_delta", messageId: "m1", delta: "建议扩容。" },
    {
      type: "tool_call_start",
      messageId: "m1",
      toolCallId: "call-smoke-1",
      toolName: "smoke_ui_tool",
    },
    { type: "tool_call_args_delta", toolCallId: "call-smoke-1", partialArgs: { target: 5 } },
    {
      type: "tool_call_executing",
      toolCallId: "call-smoke-1",
      toolName: "smoke_ui_tool",
      args: { target: 5, reason: "OOM 风险" },
    },
    {
      type: "tool_call_result",
      toolCallId: "call-smoke-1",
      toolName: "smoke_ui_tool",
      status: "done",
      data: {
        rendered: true,
        component: "smoke_scene_card",
        props: { title: "扩容建议", target: 5 },
      },
    },
    {
      type: "suspended",
      actionId: "act-smoke-1",
      toolName: "smoke_risky_tool",
      args: { command: "scale --replicas 5" },
      timeoutMs: 60000,
    },
    { type: "turn_end", stepCount: 2, durationMs: 120 },
  ],
  0
);

const msg = chat.messages.value[0];
const kinds = (msg.blocks ?? []).map((b) => b.kind);
assert(kinds[0] === "thought", `thought 块缺失（块序: ${kinds}）`);
assert(kinds.includes("text"), "text 块缺失");
assert(kinds.includes("component"), "component 块缺失");
const thoughtText = (msg.blocks ?? [])
  .filter((b) => b.kind === "thought")
  .map((b) => b.content)
  .join("");
assert(thoughtText === "先查水位，再决定扩容", `思考链聚合异常: ${thoughtText}`);
const cardBlock = (msg.blocks ?? []).find((b) => b.kind === "component");
assert(cardBlock.componentName === "smoke_scene_card", `rendered 组件名替换失败: ${cardBlock.componentName}`);
assert(cardBlock.status === "done", `组件块终态异常: ${cardBlock.status}`);
assert(cardBlock.result?.title === "扩容建议", "rendered props 未落 result");
assert(chat.isStreaming.value === false, "turn_end 后流式态未复位");

// ---- 挂起面 + 信封回传 ----
assert(chat.suspensions.value.length === 1, "suspensions 挂起面缺失");
assert(chat.suspensions.value[0].status === "pending", "挂起初态应为 pending");
await chat.submitAction("act-smoke-1", {
  kind: "submit",
  values: { approved: true, reason: "smoke 放行" },
});
assert(chat.suspensions.value[0].status === "submitted", `信封乐观推进失败: ${chat.suspensions.value[0].status}`);
assert(capturedEnvelope?.kind === "submit" && capturedEnvelope?.values?.approved === true, "信封回传形态异常");

// resumed 事件确认覆盖乐观态
chat.handleStreamEvent({ type: "resumed", actionId: "act-smoke-1", payload: { approved: true } });
assert(chat.suspensions.value[0].status === "approved", "resumed 归因失败");

// 清理注册表（进程级全局，避免影响同进程其他消费）
ui.unregisterAgentComponent("smoke_scene_card");

const elapsed = Math.round(performance.now() - startedAt);
console.log(
  [
    `✓ gallery:smoke 通过（${elapsed}ms）`,
    `  · 公开导出面 11 项齐全（dist 入口导入 ${importMs}ms）`,
    `  · agent registry 注册/读取 ✓`,
    `  · Harness 全事件链：thought 块 ✓ text 块 ✓ 组件四态+rendered 替换 ✓`,
    `  · 挂起面：suspended → submitAction 信封 → resumed 归因 ✓`,
  ].join("\n")
);
