<script setup lang="ts">
/**
 * Console 卡片块插槽内容（B2 迁移）：
 * 经 useProcessCollapse（按轮记忆化共享）与思考摘要条联动——
 * 过程收起（summaryMode）时卡片整体隐藏，只留摘要条（与旧 AssistantTurn 行为一致）。
 * CardRenderer（P2 起由 @vuagent/workbench-ui 提供）：整卡分发契约
 * （:card + :turn-streaming + approve/deny）原样透传；信封提交/设置/取词经 props 注入。
 */
import { computed } from "vue";
import { CardRenderer, useProcessCollapse } from "@vuagent/workbench-ui";
import { submitActionEnvelope } from "@vuagent/stream-domain";
import { useInteractionSettings } from "../composables/useInteractionSettings";
import { wbConsoleCopy } from "../locale";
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

const { settings } = useInteractionSettings();
const wbT = wbConsoleCopy();

const { processCollapsed } = useProcessCollapse(props.turn, { settings });

const actionId = computed(
  () => String((props.card.data as { actionId?: string } | undefined)?.actionId || props.card.id)
);
</script>

<template>
  <div v-if="!processCollapsed" class="va-console__action-cards">
    <CardRenderer
      :card="card"
      :turn-streaming="turnStreaming"
      :on-submit-action="submitActionEnvelope"
      :settings="settings"
      :copy="wbT"
      @approve="emit('approve', actionId)"
      @deny="(reason) => emit('deny', actionId, reason)"
    />
  </div>
</template>
