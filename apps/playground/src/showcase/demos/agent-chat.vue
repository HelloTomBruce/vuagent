<script setup lang="ts">
import { onMounted, ref } from "vue";
import { VaAgentChat } from "@vuagent/ui";
import type { HarnessStreamEvent } from "@vuagent/ui";

/**
 * v2（内联 runtime）演示：playMockEvents 驱动一段离线流，
 * 展示流式正文 + 思考框 + 卡片块的自动渲染（零宿主接线）。
 */
/** 组件实例：expose.chat 为 runtime 实例（离线回放驱动）；可选链防未挂载 */
const chatComp = ref<{
  chat: { playMockEvents: (events: HarnessStreamEvent[], delayMs?: number) => Promise<void> };
}>();

onMounted(async () => {
  await chatComp.value?.chat.playMockEvents(
    [
      { type: "turn_start", turnId: "demo-1", startedAt: Date.now() },
      { type: "thought_delta", delta: "先梳理发布链路：上传与冒烟验证的职责边界…" },
      { type: "text_delta", messageId: "m1", delta: "已拆分：Publish 只对上传负责，" },
      { type: "text_delta", messageId: "m1", delta: "冒烟由 Smoke 工作流验证。" },
      { type: "turn_end", stepCount: 2, durationMs: 1500 },
    ],
    140,
  );
});
</script>

<template>
  <VaAgentChat
    ref="chatComp"
    title="重构发布冒烟"
    :max-height="320"
    composerless
  />
</template>
