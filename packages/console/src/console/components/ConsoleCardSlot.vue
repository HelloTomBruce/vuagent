<script setup lang="ts">
/**
 * Console 卡片块插槽内容（B2 迁移）：
 * 经 useProcessCollapse（按轮记忆化共享）与思考摘要条联动——
 * 过程收起（summaryMode）时卡片整体隐藏，只留摘要条（与旧 AssistantTurn 行为一致）。
 * CardRenderer 本体零改动：整卡分发契约（:card + :turn-streaming + approve/deny）原样透传。
 */
import { computed } from "vue";
import CardRenderer from "./CardRenderer.vue";
import { useProcessCollapse } from "../composables/useProcessCollapse";
import type { ActionCard, MessageTurn } from "../types";

const props = defineProps<{
  turn: MessageTurn;
  card: ActionCard;
  turnStreaming?: boolean;
}>();

const emit = defineEmits<{
  (e: "approve", actionId: string): void;
  (e: "deny", actionId: string, reason?: string): void;
}>();

const { processCollapsed } = useProcessCollapse(props.turn);

const actionId = computed(
  () => String((props.card.data as { actionId?: string } | undefined)?.actionId || props.card.id)
);
</script>

<template>
  <div v-if="!processCollapsed" class="va-console__action-cards">
    <CardRenderer
      :card="card"
      :turn-streaming="turnStreaming"
      @approve="emit('approve', actionId)"
      @deny="(reason) => emit('deny', actionId, reason)"
    />
  </div>
</template>
