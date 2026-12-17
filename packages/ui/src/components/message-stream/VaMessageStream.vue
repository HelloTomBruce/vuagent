<script setup lang="ts">
/**
 * VaMessageStream：块模型 → 消息流渲染面（B+ 提炼，B2 评估后插槽化扩展）
 *
 * 职责：用户气泡 / 思考折叠框 / markdown 正文 / 组件块（registry 查表 + 策略闸 +
 * 提交胶水）/ 挂起卡 / 流式指示器 / 中止徽标 / 空态 / 钉底跟随。
 * 不含 runtime 与输入区——一站式场景用 VaAgentChat；自建数据域宿主
 * （console 等）按同形视图模型喂入 messages 即可复用整条渲染面。
 *
 * 插槽化扩展（B2 迁移设计，DEC-1796539647132）：全部可选，缺省渲染 = 基础行为
 * （VaAgentChat 零影响）——
 * - `#user-bubble`：覆盖用户气泡（宿主附件回显/头像）
 * - `#thought`：覆盖思考框（宿主富模式：摘要条/耗时/工具数；**完全接管**，含出现与否）
 * - `#component`：覆盖组件块渲染（**宿主全权接管**：绕过 registry 查表、blockVisible
 *   门控与 allowComponent 策略闸、onSubmitAction 胶水——宿主卡不进 ui registry 的合法入口）
 * - `#actions`：消息尾部操作区（缺省无）
 * - `#abort-badge` / `#streaming-indicator`：覆盖默认徽标/指示器
 * 行锚点：每条消息行根节点原生渲染 `data-turn-id = message.id`（跳转轨/测试锚点契约）。
 */
import { computed, reactive, ref, watch } from "vue";
import VaAgentRenderer from "../../runtime/VaAgentRenderer.vue";
import { getAgentComponent } from "../../runtime/registry.js";
import { VaScrollFollow } from "../scroll-follow/index.js";
import { VaMarkdown } from "../markdown/index.js";
import { VaThoughtBox } from "../thought-box/index.js";
import { VaUserBubble } from "../user-bubble/index.js";
import type {
  MessageStreamEvents,
  MessageStreamProps,
} from "./types";
import type { ChatMessage } from "../../runtime/useAgentChat.js";
import type { MessageBlock } from "../../runtime/types.js";
import type { UIActionEnvelope } from "../../runtime/protocol-types.js";
import { useVaCopy } from "../../locale";

const { t } = useVaCopy();

const props = withDefaults(defineProps<MessageStreamProps>(), {
  isStreaming: false,
  abortedReason: null,
  placeholder: undefined,
});

const emit = defineEmits<MessageStreamEvents>();

const slots = defineSlots<{
  "user-bubble"?: (scope: { message: ChatMessage }) => unknown;
  thought?: (scope: {
    message: ChatMessage;
    thought: string;
    expanded: boolean;
    streaming: boolean;
    updateExpanded: (value: boolean) => void;
  }) => unknown;
  component?: (scope: {
    block: Extract<MessageBlock, { kind: "component" }>;
    isStreaming: boolean;
  }) => unknown;
  actions?: (scope: { message: ChatMessage; text: string; isStreaming: boolean }) => unknown;
  "abort-badge"?: (scope: { reason: string | null }) => unknown;
  "streaming-indicator"?: () => unknown;
  empty?: () => unknown;
  "stream-foot"?: () => unknown;
}>();

const thoughtExpanded = reactive<Record<string, boolean>>({});

/** 滚动跟随容器（钉底状态机与事件绑定都在容器内，见 VaScrollFollow；用函数 ref 避免 .d.ts 泄露子组件 GlobalComponents） */
interface FollowHandle {
  scrollToBottom: (options?: { force?: boolean }) => void;
  isPinned: boolean;
  el: HTMLElement | null;
}
const followRef = ref<FollowHandle | null>(null);
function setFollowRef(inst: unknown) {
  followRef.value = (inst as FollowHandle | null) ?? null;
}

/**
 * 钉底跟随的重渲染锚（v0.14 修复）：
 * 流式正文是**原地增长**（`block.content += delta`）——消息数与 isStreaming 都不变，
 * 仅 watch 这两者会让长文本流式期间完全失去跟随。末条消息的可视文本总长是
 * 唯一随 delta 单调变化的廉价信号（text + thought 两类流均覆盖）。
 */
const tailTextLength = computed(() => {
  const last = props.messages[props.messages.length - 1];
  if (!last) return 0;
  let length = last.content?.length ?? 0;
  for (const block of last.blocks ?? []) {
    if (block.kind === "text" || block.kind === "thought") length += block.content.length;
  }
  return length;
});

/**
 * 内容增长由 VaScrollFollow 的 ResizeObserver 负责跟随；这里只补两件事：
 * ① 会话身份变化（首条消息 id 变）→ 强制回底，不受「用户上翻」门控；
 * ② 对外 emit `scroll-to-bottom`（宿主联动/埋点的既有契约）。
 */
const lastHeadId = ref<string | undefined>(undefined);
watch(
  () => [
    props.messages.length,
    props.messages[0]?.id,
    props.messages[props.messages.length - 1]?.id,
    props.isStreaming,
    tailTextLength.value,
  ],
  () => {
    const follow = followRef.value;
    const headId = props.messages[0]?.id;
    const sessionChanged = headId !== lastHeadId.value;
    lastHeadId.value = headId;
    if (!follow) return;
    if (!follow.isPinned && !sessionChanged) return;
    follow.scrollToBottom({ force: sessionChanged });
    emit("scroll-to-bottom");
  },
  // 立即执行：挂载时消息可能已就位（历史直喂 / 长度相同的会话切换不会改变 length）
  { immediate: true },
);

// ---- 接入策略闸（per-instance；能力目录=注册表，策略=本实例配置）----
const isAllowed = (name: string): boolean => {
  // HITL 出口豁免（决策 D1，v0.14）：L1/L2 内建交互卡是挂起的唯一人工出口，
  // 被策略闸隐藏/降级会让挂起悬挂直到服务端超时——策略闸不承担「关闭交互出口」语义。
  const level = getAgentComponent(name)?.interaction?.level;
  if (level === "L1" || level === "L2") return true;
  const policy = props.components;
  if (!policy) return true;
  if (policy.deny?.length) return !policy.deny.includes(name);
  if (policy.allow?.length) return policy.allow.includes(name);
  return true;
};

/**
 * 默认组件块渲染的门控（仅在未提供 #component 插槽时生效——宿主接管即托管责任，
 * 绕过 registry 查表与策略闸，见组件头注释）。
 */
const blockVisible = (b: MessageBlock): boolean => {
  if (b.kind !== "component") return true;
  // 普通工具调用过程块（registry 无条目，如 bash_run/ops_*）默认不渲染——
  // 过程噪音不属于消息渲染面；showUnregistered 开启后以降级卡呈现（诊断用）
  const registered = Boolean(getAgentComponent(b.componentName));
  if (!registered) return Boolean(props.showUnregistered);
  return isAllowed(b.componentName) || props.components?.onBlocked !== "hidden";
};

// ---- 视图模型辅助 ----
const isEmpty = computed(() => props.messages.length === 0 && !props.isStreaming);
/**
 * 思考段视图模型（分段交错）：
 * - blocks 开头的**连续前导** thought 段 = 顶部承载（turn.thought 首段 / ui runtime
 *   开场思考）——判定按位置（首个非思考块之前），而非「找到的第一个 thought」，
 *   否则工具优先轮的首个分段会被错误提升到卡片之上（评审 Required 回归）；
 * - 其余 thought 块在 blocks 循环中内联渲染（默认收起，流式活跃段展开）。
 */
const leadingThoughtBlocksOf = (m: ChatMessage): Array<Extract<MessageBlock, { kind: "thought" }>> => {
  const leading: Array<Extract<MessageBlock, { kind: "thought" }>> = [];
  for (const b of m.blocks ?? []) {
    if (b.kind !== "thought") break;
    leading.push(b);
  }
  return leading;
};
const thoughtOf = (m: ChatMessage): string =>
  leadingThoughtBlocksOf(m)
    .map((b) => b.content)
    .join("");
const textOf = (m: ChatMessage): string =>
  m.content ??
  (m.blocks ?? [])
    .filter((b): b is Extract<MessageBlock, { kind: "text" }> => b.kind === "text")
    .map((b) => b.content)
    .join("");
const expandedOf = (m: ChatMessage): boolean => thoughtExpanded[m.id] ?? true;
const updateThoughtExpanded = (m: ChatMessage) => (value: boolean) => {
  thoughtExpanded[m.id] = value;
};
/** 内联思考段（首段之外）的展开态：缺省 = 该消息流式中的最后一个思考段展开，其余收起。
 *  流式判定：streaming 字段优先（多轮宿主按轮携带）；未携带时回落「全局 isStreaming
 *  且为最后一条消息」（ui runtime 单活跃轮契约）——全局 isRunning 直接判定会让
 *  旧轮的分段被误标「正在思考中」。 */
const inlineThoughtExpanded = reactive<Record<string, boolean>>({});
const inlineThoughtOf = (m: ChatMessage): Array<Extract<MessageBlock, { kind: "thought" }>> => {
  const leadingCount = leadingThoughtBlocksOf(m).length;
  const all = (m.blocks ?? []).filter((b): b is Extract<MessageBlock, { kind: "thought" }> => b.kind === "thought");
  return all.slice(leadingCount);
};
const messageStreamingOf = (m: ChatMessage): boolean =>
  m.streaming ?? (props.isStreaming === true && props.messages[props.messages.length - 1] === m);
const inlineExpandedOf = (m: ChatMessage, b: MessageBlock): boolean => {
  if (inlineThoughtExpanded[b.id] !== undefined) return inlineThoughtExpanded[b.id];
  const segs = inlineThoughtOf(m);
  return messageStreamingOf(m) && segs.length > 0 && segs[segs.length - 1].id === b.id;
};
const updateInlineThoughtExpanded = (b: MessageBlock, value: boolean) => {
  inlineThoughtExpanded[b.id] = value;
};
/** 提交胶水缓存：同一块 id 复用同一函数引用（避免每次渲染新建闭包导致子组件 prop 抖动） */
const submitGlueCache = new Map<string, (payload: unknown) => void>();
const submitGlue = (toolCallId: string) => {
  let glue = submitGlueCache.get(toolCallId);
  if (!glue) {
    glue = (payload: unknown) => {
      void props.onSubmitAction?.(toolCallId, payload as UIActionEnvelope);
    };
    submitGlueCache.set(toolCallId, glue);
  }
  return glue;
};

defineExpose({
  scrollToBottom: (options?: { force?: boolean }) => followRef.value?.scrollToBottom(options),
  /** 滚动容器元素（VaTurnRail 定位容器） */
  streamEl: computed(() => followRef.value?.el ?? null),
  /** 钉底状态（false = 用户上翻脱离跟随；宿主「回到底部」按钮显隐用） */
  isPinned: computed(() => followRef.value?.isPinned ?? true),
});
</script>

<template>
  <VaScrollFollow :ref="setFollowRef" class="va-chat__stream" :threshold="40" :max-height="props.maxHeight">
    <slot v-if="isEmpty" name="empty">
      <p class="va-chat__empty va-fade-in">{{ props.placeholder ?? t('messageStream.placeholder') }}</p>
    </slot>

    <template v-for="m in props.messages" :key="m.id">
      <div
        v-if="m.role === 'user'"
        class="va-chat__msg"
        data-role="user"
        :data-turn-id="m.id"
        v-bind="props.messageAttrs?.(m)"
      >
        <slot name="user-bubble" :message="m">
          <VaUserBubble :content="textOf(m)" :avatar="t('messageStream.you')" />
        </slot>
      </div>

      <div
        v-else
        class="va-chat__msg"
        data-role="agent"
        :data-turn-id="m.id"
        v-bind="props.messageAttrs?.(m)"
      >
        <slot
          name="thought"
          :message="m"
          :thought="thoughtOf(m)"
          :expanded="expandedOf(m)"
          :streaming="messageStreamingOf(m) && !textOf(m)"
          :update-expanded="updateThoughtExpanded(m)"
        >
          <VaThoughtBox
            v-if="props.features?.thought !== false && thoughtOf(m)"
            :thought="thoughtOf(m)"
            :expanded="expandedOf(m)"
            :streaming="props.isStreaming && !textOf(m)"
            @update:expanded="(val) => (thoughtExpanded[m.id] = val)"
          />
        </slot>
        <div class="va-chat__blocks">
          <template v-for="b in m.blocks ?? []" :key="b.id">
            <div
              v-if="b.kind === 'text' && b.content"
              class="va-chat__markdown"
              :data-streaming="props.isStreaming && b === (m.blocks ?? [])[(m.blocks ?? []).length - 1]"
            >
              <VaMarkdown :content="b.content" />
            </div>
            <!-- 分段思考（前导段之外的后续段）：内联折叠框，默认收起、流式活跃段展开；
                 宿主过程折叠（hideInlineThoughtBlocks）在场时随过程一并隐藏 -->
            <VaThoughtBox
              v-else-if="b.kind === 'thought' && !leadingThoughtBlocksOf(m).includes(b) && !(props.hideInlineThoughtBlocks?.(m) ?? false)"
              class="va-chat__inline-thought"
              :thought="b.content"
              :expanded="inlineExpandedOf(m, b)"
              :streaming="messageStreamingOf(m) && inlineExpandedOf(m, b)"
              @update:expanded="(val) => updateInlineThoughtExpanded(b, val)"
            />
            <slot
              v-else-if="b.kind === 'component'"
              name="component"
              :block="b"
              :is-streaming="props.isStreaming"
            >
              <VaAgentRenderer
                v-if="blockVisible(b)"
                :component-name="b.componentName"
                :tool-call-id="b.toolCallId"
                :status="b.status"
                :args="b.args"
                :result="b.result"
                :error="b.error"
                :on-submit-action="submitGlue(b.toolCallId)"
                :ask="props.ask"
                :allow-component="isAllowed"
              />
            </slot>
          </template>
        </div>
        <slot name="actions" :message="m" :text="textOf(m)" :is-streaming="props.isStreaming" />
      </div>
    </template>

    <slot name="streaming-indicator">
      <div
        v-if="props.features?.streamingIndicator !== false && props.isStreaming"
        class="va-chat__msg va-chat__bubble va-chat__bubble--thinking"
        data-role="agent"
      >
        <span class="va-chat__pulse" aria-hidden="true" /><span class="va-chat__pulse" aria-hidden="true" /><span class="va-chat__pulse" aria-hidden="true" />
        <span class="va-chat__sr">{{ t('messageStream.analyzing') }}</span>
      </div>
    </slot>

    <slot name="abort-badge" :reason="props.abortedReason">
      <div
        v-if="props.features?.abortedBadge !== false && props.abortedReason"
        class="va-chat__abort-badge"
        role="status"
      >
        {{ t('messageStream.aborted', { reason: props.abortedReason ?? '' }) }}
      </div>
    </slot>
    <slot name="stream-foot" />
  </VaScrollFollow>
</template>

<style src="./VaMessageStream.css"></style>
