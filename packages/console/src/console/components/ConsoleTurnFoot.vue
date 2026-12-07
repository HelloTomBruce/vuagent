<script setup lang="ts">
/**
 * Console 轮尾（自 AssistantTurn.vue 平移，B2 迁移）：
 * 顺序与旧实现一致——消息操作（复制/重发/反馈）→ 流式光标 → 中止成因徽标。
 * 经 VaMessageStream 的 #actions 插槽注入（每消息一条，随轮存活）。
 */
import { computed } from "vue";
import { VaMessageActions } from "@vuagent/ui";
import { abortReasonLabelOf } from "../composables/useProcessCollapse";
import type { MessageTurn } from "../types";

const props = defineProps<{ turn: MessageTurn }>();

const emit = defineEmits<{
  (e: "regenerate", turnId: string): void;
  (e: "feedback", kind: "up" | "down" | null, reason?: string): void;
}>();

// 中止事件流中到达（abortedReason 在轮存活期内变化）——必须 computed 保持响应
const abortLabel = computed(() => abortReasonLabelOf(props.turn.abortedReason));
</script>

<template>
  <!-- 消息操作：复制 / 重发 / 反馈（输出结束后可操作） -->
  <VaMessageActions
    v-if="!turn.isStreaming && turn.content"
    :text="turn.content"
    quiet
    class="va-console__message-actions"
    @regenerate="emit('regenerate', turn.id)"
    @feedback="(kind, reason) => emit('feedback', kind, reason)"
  />

  <!-- 流式输出光标 -->
  <div v-if="turn.isStreaming" class="va-console__streaming-indicator">
    <span class="va-console__cursor-dot" />
    <span>Agent 正在分析中…</span>
  </div>

  <!-- TASK-054：中止控制事件徽标（轮级：历史中止轮保留成因呈现） -->
  <div
    v-if="turn.abortedReason"
    class="va-console__abort-badge"
    :title="`中止成因：${abortLabel}`"
  >
    ⏹ 任务已中止<template v-if="abortLabel">（{{ abortLabel }}）</template>
  </div>
</template>
