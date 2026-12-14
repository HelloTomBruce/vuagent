<script setup lang="ts">
/**
 * Console 思考框（自 AssistantTurn.vue 平移，B2 迁移）：
 * 富模式 VaThoughtBox（耗时 / 摘要条 / 工具数 / 双向折叠）——折叠策略经
 * useProcessCollapse（按轮共享），经 VaMessageStream 的 #thought 插槽注入。
 * 助手头像由 console.css 的行级 ::before 呈现（不占本组件）。
 */
import { VaThoughtBox } from "@vuagent/ui";
import { useProcessCollapse } from "@vuagent/workbench-ui";
import { useInteractionSettings } from "../composables/useInteractionSettings";
import type { MessageTurn } from "../types";

const props = defineProps<{ turn: MessageTurn }>();

const { settings } = useInteractionSettings();

const { processCollapsed, finishDurationSec, hasHideableProcess, processToolCount } =
  useProcessCollapse(props.turn, { settings });
</script>

<template>
  <VaThoughtBox
    v-if="hasHideableProcess || (turn.isStreaming && !turn.content)"
    :thought="turn.thought"
    :expanded="turn.thoughtExpanded"
    :duration="finishDurationSec ?? turn.thoughtDuration"
    :streaming="turn.isStreaming && !turn.content"
    :summary-mode="processCollapsed"
    :tool-count="processToolCount"
    @update:expanded="(val) => (turn.thoughtExpanded = val)"
    @update:summary-mode="(val) => (processCollapsed = val)"
  />
</template>
