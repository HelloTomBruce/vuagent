<script setup lang="ts">
/**
 * Console 轮尾（自 AssistantTurn.vue 平移，B2 迁移）：
 * 顺序与旧实现一致——消息操作（复制/重发/反馈）→ 流式光标 → 中止成因徽标。
 * 经 VaMessageStream 的 #actions 插槽注入（每消息一条，随轮存活）。
 */
import { computed } from "vue";
import { ChevronsDownUp } from "@lucide/vue";
import { useConsoleCopy } from "../locale";
import { VaMessageActions } from "@vuagent/ui";
import { abortReasonLabelOf, useProcessCollapse } from "@vuagent/workbench-ui";
import { useInteractionSettings } from "../composables/useInteractionSettings";
import { wbConsoleCopy } from "../locale";
import type { MessageTurn } from "../types";

const props = defineProps<{ turn: MessageTurn }>();

const emit = defineEmits<{
  (e: "regenerate", turnId: string): void;
  (e: "feedback", kind: "up" | "down" | null, reason?: string): void;
}>();

const { t } = useConsoleCopy();
const wbT = wbConsoleCopy();

// 过程折叠状态（与思考框/卡片插槽共享同一 memoized 状态）：
// 摘要条展开后在此提供「折叠过程」入口，免去滚回顶部找摘要条
const { settings } = useInteractionSettings();
const { processCollapsed, hasHideableProcess } = useProcessCollapse(props.turn, { settings });

// 中止事件流中到达（abortedReason 在轮存活期内变化）——必须 computed 保持响应
const abortLabel = computed(() => abortReasonLabelOf(props.turn.abortedReason, wbT));
</script>

<template>
  <!-- 消息操作行：折叠过程（纯图标，渲染完成后且处于展开态时显示）+ 复制 / 重发 / 反馈 -->
  <div v-if="(!turn.isStreaming && turn.content) || (!turn.isStreaming && hasHideableProcess && !processCollapsed)" class="va-console__foot-actions">
    <button
      v-if="!turn.isStreaming && hasHideableProcess && !processCollapsed"
      class="va-console__collapse-process"
      type="button"
      data-test="collapse-process"
      :aria-label="t('console.turnFoot.collapseProcess')"
      :title="t('console.turnFoot.collapseProcess')"
      @click="processCollapsed = true"
    >
      <ChevronsDownUp :size="15" aria-hidden="true" />
    </button>

    <VaMessageActions
      v-if="!turn.isStreaming && turn.content"
      :text="turn.content"
      quiet
      class="va-console__message-actions"
      @regenerate="emit('regenerate', turn.id)"
      @feedback="(kind, reason) => emit('feedback', kind, reason)"
    />
  </div>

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
