<script setup lang="ts">
/**
 * Console 轮尾（自 AssistantTurn.vue 平移，B2 迁移）：
 * 顺序与旧实现一致——消息操作（复制/重发/反馈）→ 流式光标 → 中止成因徽标。
 * 经 VaMessageStream 的 #actions 插槽注入（每消息一条，随轮存活）。
 */
import { computed } from "vue";
import { useConsoleCopy } from "../locale";
import { VaMessageActions } from "@vuagent/ui";
import { abortReasonLabelOf } from "@vuagent/workbench-ui";
import { wbConsoleCopy } from "../locale";
import type { MessageTurn } from "../types";

const props = defineProps<{ turn: MessageTurn }>();

const emit = defineEmits<{
  (e: "regenerate", turnId: string): void;
  (e: "feedback", kind: "up" | "down" | null, reason?: string): void;
}>();

const { t } = useConsoleCopy();
const wbT = wbConsoleCopy();

// 中止事件流中到达（abortedReason 在轮存活期内变化）——必须 computed 保持响应
const abortLabel = computed(() => abortReasonLabelOf(props.turn.abortedReason, wbT));
</script>

<template>
  <!-- 消息操作：复制 / 重发 / 反馈（输出结束后可操作）；过程折叠由顶部摘要条承担 -->
  <VaMessageActions
    v-if="!turn.isStreaming && turn.content"
    :text="turn.content"
    quiet
    class="va-console__message-actions"
    @regenerate="emit('regenerate', turn.id)"
    @feedback="(kind, reason) => emit('feedback', kind, reason)"
  />

  <!-- 流式输出光标（模型重试/降级时优先展示具体状态，避免看似卡死） -->
  <div v-if="turn.isStreaming" class="va-console__streaming-indicator">
    <span class="va-console__cursor-dot" />
    <span>{{ turn.statusNotice || t('console.turnFoot.analyzing') }}</span>
  </div>

  <!-- TASK-054：中止控制事件徽标（轮级：历史中止轮保留成因呈现） -->
  <div
    v-if="turn.abortedReason"
    class="va-console__abort-badge"
    :title="t('console.turnFoot.abortReasonTitle', { reason: abortLabel })"
  >
    {{ t('console.turnFoot.aborted') }}<template v-if="abortLabel">{{ t('console.turnFoot.abortReasonSuffix', { reason: abortLabel }) }}</template>
  </div>
</template>
