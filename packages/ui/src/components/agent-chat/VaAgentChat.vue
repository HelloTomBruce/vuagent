<script setup lang="ts">
/**
 * VaAgentChat v2（注册即渲染 B+）：内联 runtime 的一站式对话挂载点。
 *
 * 宿主接入 = 注册组件/工具 + 本组件一个挂载点；渲染零处理——
 * text/thought → markdown/思考框；L0 卡 → registry 查表（ask 驱动对话）；
 * L1-L3 交互（含挂起块）→ registry + 提交胶水内化（submitAction 全管线：
 * 本地预校验 / 在途去重 / 422 就地回显 / 终态乐观翻转）；composer/钉底/流式/中止徽标 → 内建。
 *
 * 「特殊调整」的合法入口：注册表覆盖 / tokens+slots / components+features 策略
 * （设计文档 suspension-renderer-design.md §2.5-2.6）。
 */
import { ref, watch } from "vue";
import { useAgentChat } from "../../runtime/useAgentChat.js";
import { VaComposer } from "../composer/index.js";
import VaMessageStream from "../message-stream/VaMessageStream.vue";
import type { HarnessStreamEvent } from "../../runtime/types.js";
import type { AgentChatProps, AgentChatEvents } from "./types";
import { useVaCopy } from "../../locale";

const { t } = useVaCopy();

const props = withDefaults(defineProps<AgentChatProps>(), {
  composerless: false,
  placeholder: undefined,
  composerPlaceholder: undefined,
});

const emit = defineEmits<AgentChatEvents>();

const text = ref("");

/**
 * 流式期间的驱动意图（评审 O5）：单槽排队，轮末自动下发——
 * 此前 isStreaming 时 ask 静默返回，chips 点击「点了没反应」。
 * 单槽 = 最新意图优先（连续点击只保留最后一次，避免无上限堆积）。
 */
let pendingAsk: string | null = null;

// ---- 内联 runtime（事件透传 = 宿主联动/遥测唯一挂钩）----
const chat = useAgentChat({
  apiBaseUrl: props.apiBaseUrl,
  sessionId: props.sessionId,
  onEvent: (event: HarnessStreamEvent) => {
    emit("event", event);
    if (event.type === "turn_end") emit("turn-end");
    if (event.type === "error") emit("error", new Error(event.message));
  },
  // 轮末（isStreaming 已复位）才下发排队意图：直接投递会被流式态拒绝
  onTurnEnd: () => {
    const next = pendingAsk;
    pendingAsk = null;
    if (next) ask(next);
  },
});
watch(
  () => chat.suspensions.value.length,
  () => {
    const last = chat.suspensions.value[chat.suspensions.value.length - 1];
    if (last) emit("suspension", last);
  },
);

// ---- 问候语种子（首挂载 + 会话切换）----
function seedGreeting(text?: string) {
  if (!text) return;
  chat.setMessages([
    {
      id: "msg-greeting",
      role: "assistant",
      blocks: [{ id: "blk-greeting", kind: "text", content: text }],
      createdAt: Date.now(),
    },
  ]);
}
seedGreeting(props.greeting);
watch(
  () => props.sessionId,
  (next, prev) => {
    if (next === prev) return;
    pendingAsk = null; // 排队意图属于旧会话，随切换作废
    chat.clearMessages();
    seedGreeting(props.greeting);
  },
);

// ---- 发送（sessionId 每轮随 props 解析——会话切换即时生效）----
function ask(prompt: string): void {
  const trimmed = prompt.trim();
  if (!trimmed) return;
  if (chat.isStreaming.value) {
    pendingAsk = trimmed; // 单槽：最新意图优先
    emit("ask-queued", trimmed);
    return;
  }
  void chat.sendMessage(trimmed, { ...props.sendOptions, sessionId: props.sessionId });
}
function onComposerSend(): void {
  const prompt = text.value;
  text.value = "";
  ask(prompt);
}

/** 交互提交胶水（挂起块/组件块共用）：透传 runtime submitAction 全管线 */
const submitGlue = (toolCallId: string, payload: unknown): void => {
  void chat.submitAction(toolCallId, payload as Parameters<typeof chat.submitAction>[1]);
};

defineExpose({
  /** 发起一轮（chips 等外部驱动） */
  ask,
  submitAction: chat.submitAction,
  clear: chat.clearMessages,
  /** 完整 runtime 实例（逃逸舱） */
  chat,
});
</script>

<template>
  <div class="va-chat">
    <header v-if="props.title" class="va-chat__head">{{ props.title }}</header>

    <VaMessageStream
      :messages="chat.messages.value"
      :is-streaming="chat.isStreaming.value"
      :aborted-reason="chat.abortedReason.value"
      :placeholder="props.placeholder ?? t('agentChat.placeholder')"
      :max-height="props.maxHeight"
      :components="props.components"
      :features="props.features"
      :show-unregistered="props.showUnregistered"
      :on-submit-action="submitGlue"
      :ask="ask"
      @scroll-to-bottom="emit('scroll-to-bottom')"
    >
      <template v-if="$slots.empty" #empty><slot name="empty" /></template>
      <!-- 流尾部插槽转发（meta/llms 声明为对外插槽：必须真的转发，否则宿主传了静默无效） -->
      <template v-if="$slots['stream-foot']" #stream-foot><slot name="stream-foot" /></template>
    </VaMessageStream>

    <footer v-if="!props.composerless" class="va-chat__composer">
      <slot name="composer">
        <VaComposer
          v-model:text="text"
          :placeholder="props.composerPlaceholder ?? t('agentChat.composerPlaceholder')"
          :disabled="chat.isStreaming.value"
          :busy="chat.isStreaming.value"
          @send="onComposerSend"
        />
      </slot>
    </footer>
  </div>
</template>

<style src="./VaAgentChat.css"></style>
