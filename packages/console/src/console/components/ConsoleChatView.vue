<script setup lang="ts">
/**
 * Console 消息视图（B2 迁移后自 Console.vue 抽离，TASK-117 P1）：
 * VaMessageStream（插槽注入领域 chrome）+ VaTurnRail 快速跳转轨 + 「回到底部」。
 * 职责边界：轮 → 块模型适配（chatBlocks/turnById/turnIdByCardId）、轮行属性
 * （渲染预算）、滚动所有权（scrollToBottom/isPinned/streamEl expose，父级经
 * useChatStream/useSessions 的滚动回调委托至此）。领域动作（审批/重发/反馈）
 * emit 上抛，由 Console.vue 编排。
 */
import { computed, useTemplateRef } from "vue";
import { useConsoleCopy } from "../locale";
import { ArrowDown } from "@lucide/vue";
import { VaMessageStream, VaTurnRail } from "@vuagent/ui";
import { isProcessCollapsed } from "@vuagent/workbench-ui";
import ConsoleUserBubble from "./ConsoleUserBubble.vue";
import ConsoleThoughtChrome from "./ConsoleThoughtChrome.vue";
import ConsoleCardSlot from "./ConsoleCardSlot.vue";
import ConsoleTurnFoot from "./ConsoleTurnFoot.vue";
import {
  turnsToChatMessages,
  turnIndexById,
  cardTurnIndex,
} from "../adapter/turn-to-blocks";
import type { ActionCard, MessageTurn } from "../types";

const props = defineProps<{
  turns: MessageTurn[];
  /** 全局流式态（单活跃轮语义：等价于流式轮的 turn.isStreaming） */
  isRunning: boolean;
  /** 所属主视图是否可见（父级 tab 门控，v-show 语义） */
  active: boolean;
}>();

const emit = defineEmits<{
  (e: "approve", actionId: string): void;
  (e: "deny", actionId: string, reason?: string): void;
  (e: "regenerate", turnId: string): void;
  (e: "feedback", kind: "up" | "down" | null, reason?: string): void;
}>();

const { t } = useConsoleCopy();

// ---- 领域轮 → ui 消息块模型 ----
const chatBlocks = computed(() => turnsToChatMessages(props.turns));
const turnById = computed(() => turnIndexById(props.turns));
const turnIdByCardId = computed(() => cardTurnIndex(props.turns));

/** 轮行属性：长会话渲染预算（非流式轮 content-visibility，TASK-016 同期优化原样保留） */
function turnRowAttrs(message: { id: string; role: string }): Record<string, unknown> {
  const turn = turnById.value[message.id];
  return turn && !turn.isStreaming ? { class: "va-console__turn-row--offscreen" } : {};
}

/** 过程折叠口径传给消息流：内联思考段与工具卡同一折叠语义（摘要条收起时一并隐藏） */
function inlineThoughtsHidden(message: { id: string }): boolean {
  const turn = turnById.value[message.id];
  return !!turn && isProcessCollapsed(turn);
}

// ---- 滚动所有权（VaMessageStream 自持容器，expose 委托）----
const chatStreamComp = useTemplateRef<{
  scrollToBottom: (options?: { force?: boolean }) => void;
  isPinned: boolean;
  streamEl: HTMLElement | null;
}>("chatStreamComp");
const chatStreamEl = computed(() => chatStreamComp.value?.streamEl ?? null);

/** 快速跳转轨数据：每轮用户提问一枚标记（助手回复不单列），流式轮挂脉冲态 */
const chatRailItems = computed(() =>
  props.turns.flatMap((turn, index) => {
    if (turn.role !== "user") return [];
    const reply = props.turns[index + 1];
    const text = (turn.content || "").replace(/\s+/g, " ").trim();
    const attachmentCount = turn.attachments?.length ?? 0;
    const label =
      text ||
      (attachmentCount > 0 ? t("console.chatView.attachmentsLabel", { count: attachmentCount }) : t("console.chatView.empty"));
    return [
      {
        id: turn.id,
        label,
        streaming: reply?.role === "assistant" && reply.isStreaming,
      },
    ];
  }),
);

defineExpose({
  scrollToBottom: (options?: { force?: boolean }) => chatStreamComp.value?.scrollToBottom(options),
  isPinned: computed(() => chatStreamComp.value?.isPinned ?? true),
  streamEl: computed(() => chatStreamEl.value),
});
</script>

<template>
  <!-- 对话视图：消息瀑布流（滚动容器由 VaMessageStream 自持；根节点供父级 v-show 门控；
       wrap 仍提供「回到底部」按钮的定位锚点） -->
  <div v-show="props.active" class="va-console__stream-wrap">
    <!-- 成本迷你占比条已移除：全局 24h 按模型 token 份额挂在会话消息流顶部
         语义错位（与 composer 的 Context 上下文占用混淆）、钉底时永远滚出视野、
         top-4 截断重归一失真；完整分解见 UsagePanel（byModel 共用同一数据域） -->
    <VaMessageStream
      ref="chatStreamComp"
      class="va-console__messages-stream"
      :messages="chatBlocks"
      :is-streaming="props.isRunning"
      :message-attrs="turnRowAttrs"
      :hide-inline-thought-blocks="inlineThoughtsHidden"
      :features="{ streamingIndicator: false, abortedBadge: false }"
    >
      <!-- 用户气泡：附件回显 + 头像（TASK-050，ConsoleUserBubble）。
           2026-12-25 拍板：特使事件只进模型上下文（auto-turn prompt），不做面向人的
           通知渲染；auto-turn 轮不出用户气泡（数据层前缀跳过，见 stream-domain
           useSessions），此处无需通知卡分流。 -->
      <template #user-bubble="{ message }">
        <ConsoleUserBubble :turn="turnById[message.id]" />
      </template>

      <!-- 思考框：富模式（耗时/摘要条/工具数）+ 统一过程折叠策略（ConsoleThoughtChrome） -->
      <template #thought="{ message }">
        <ConsoleThoughtChrome :turn="turnById[message.id]" />
      </template>

      <!-- 卡片块：CardRenderer 整卡分发零改动；折叠摘要条收起时随过程区隐藏 -->
      <template #component="{ block, isStreaming: blockStreaming }">
        <ConsoleCardSlot
          :turn="turnById[turnIdByCardId[block.id]]"
          :card="block.result as ActionCard"
          :turn-streaming="blockStreaming"
          @approve="(actionId: string) => emit('approve', actionId)"
          @deny="(actionId: string, reason?: string) => emit('deny', actionId, reason)"
        />
      </template>

      <!-- 轮尾：消息操作 + 流式光标 + 中止成因徽标（顺序与旧 AssistantTurn 一致） -->
      <template #actions="{ message }">
        <ConsoleTurnFoot
          :turn="turnById[message.id]"
          @regenerate="emit('regenerate', message.id)"
          @feedback="(kind, reason) => emit('feedback', kind, reason)"
        />
      </template>
    </VaMessageStream>

    <!-- 多轮快速跳转轨（右侧）：滚动跟随高亮 + 点击定位；轮次 ≤1 自动隐藏 -->
    <VaTurnRail
      :items="chatRailItems"
      :container="chatStreamEl"
      class="va-console__turn-rail"
    />

    <!-- 上翻解除钉底后出现；点击强制回底并恢复流式跟随 -->
    <button
      v-if="chatStreamComp?.isPinned === false"
      class="va-console__scroll-bottom"
      type="button"
      @click="chatStreamComp?.scrollToBottom({ force: true })"
    >
      <ArrowDown :size="13" />
      <span>{{ t('console.chatView.scrollToBottom') }}</span>
    </button>
  </div>
</template>
