<script setup lang="ts">
import { computed, ref, watch } from "vue";
import type { AgentRendererProps } from "./types.js";
import { getAgentComponent } from "./registry.js";
import { postAgentAction } from "./actionClient.js";
import { useVaCopy } from "../locale";

const props = withDefaults(defineProps<AgentRendererProps>(), {
  readonly: false,
});

const { t } = useVaCopy();

const emit = defineEmits<{
  (e: "submitAction", payload: unknown): void;
  /** 动作提交失败（网络异常 / HTTP 非 2xx / 宿主回调抛错） */
  (e: "error", error: Error): void;
}>();

const entry = computed(() => getAgentComponent(props.componentName));

// 接入策略闸（B+）：不在许可集合的组件渲染降级卡且交互闭锁（信息可见缺省）
const blocked = computed(() => props.allowComponent ? !props.allowComponent(props.componentName) : false);

/** 状态徽标标签（done 不显示）：streaming / executing / error */
const statusLabel = computed(() => {
  switch (props.status) {
    case "streaming": return t("agentRenderer.streaming");
    case "executing": return t("agentRenderer.executing");
    case "error": return t("agentRenderer.error");
    default: return "";
  }
});
/** L1/L2/L3 交互卡自身在 executing 态已有倒计时/按钮等明确交互态，避免悬浮「处理中」角标压盖头部控件 */
const hideExecutingBadge = computed(() => props.status === "executing" && Boolean(entry.value?.interaction));

const toError = (err: unknown): Error => (err instanceof Error ? err : new Error(String(err)));

// 统一封装交互回传
const handleAction = async (payload: unknown) => {
  if (props.apiBaseUrl) {
    try {
      await postAgentAction(props.apiBaseUrl, props.toolCallId, payload, t);
    } catch (err) {
      // 提交失败：emit error 并中止，不再走成功回传（避免宿主把失败误记为已决策）
      const error = toError(err);
      console.error("[VaAgentRenderer] Failed to submit action to API:", error);
      emit("error", error);
      return;
    }
  }

  // 避免同时触发 prop 回调与 emit 导致重复执行（Vue 3 中 @submit-action 会被识别为 onSubmitAction）
  try {
    if (props.onSubmitAction) {
      await props.onSubmitAction(payload);
    } else {
      emit("submitAction", payload);
    }
  } catch (err) {
    console.error("[VaAgentRenderer] onSubmitAction handler threw:", err);
    emit("error", toError(err));
  }
};

// ---- 渲染层统一守卫（TASK-090，设计文档 §6）----
// 交互权限从「各组件自查 ctx.status」上收到渲染层统一截断：
// 仅 executing（挂起等待人工交互）态把真实提交回调透传给 propAdapter；
// 其余状态（streaming 半截参数 / done 已决策 / error）透传 no-op 拦截桩——
// 半截 JSON 渲染出的表单不允许提交，已决策卡片不允许重复决策。
// 组件内（如 approval_card）的 status 自查保留为双保险，但不再是唯一防线。
const guardedAction = (payload: unknown) => {
  if (import.meta.env?.DEV) {
    console.warn(
      `[VaAgentRenderer] 组件 ${props.componentName}（${props.toolCallId}）在 status="${props.status}" 下的交互提交被渲染层守卫拦截：仅 executing 态允许提交`,
      payload
    );
  }
};
const submittable = computed(() => props.status === "executing" && !blocked.value);
const submitActionHandler = computed(() => (submittable.value ? handleAction : guardedAction));

// 当前应该渲染的组件：根据状态、是否支持渐进渲染决定
// 骨架判定：streaming 且不支持渐进渲染且有骨架 → 渲染 skeleton（TASK-103 切换点）
const showSkeleton = computed(() => {
  if (!entry.value) return false;
  return props.status === "streaming" && !entry.value.progressive && Boolean(entry.value.skeleton);
});

const activeComponent = computed(() => {
  // 策略闸（v0.14 修复）：已注册但被 allow/deny 拦截的组件不得渲染真身——
  // 落入下方 fallback（args JSON 可见、交互已由 submittable 闭锁）。
  // 此前只看「是否注册」，blocked 仅参与提交闭锁，导致 deny 形同虚设。
  if (!entry.value || blocked.value) return null;
  return showSkeleton.value ? entry.value.skeleton : entry.value.component;
});

/** ask 与 submit 同闸：被策略拦截的卡片不得驱动下一轮对话 */
const askHandler = computed(() => (blocked.value ? undefined : props.ask));

// 骨架 → 内容交叉过渡标记（motion.css「类切换重挂载」协议）：
// 仅当「渲染过骨架后切换到内容」时给内容节点挂 .va-crossfade（纯淡入，无位移），
// 历史回放等未经骨架直接渲染实体组件的场景不重复入场。
// watch 默认 pre flush：标记先于新节点渲染就位。skeleton 自身不接入场
// （其 shimmer 已是动效，避免双动画并发）；reduced-motion 由 motion.css 媒体块兜底。
const crossfadeContent = ref(false);
watch(showSkeleton, (now, before) => {
  crossfadeContent.value = Boolean(before && !now);
});

// 计算组件透传 Props
const activeProps = computed(() => {
  if (!entry.value) return {};
  // args 源自模型输出，运行时可能为 null/非对象，统一兜底为空对象再交给 propAdapter
  const args = props.args && typeof props.args === "object" ? props.args : {};
  if (entry.value.propAdapter) {
    return entry.value.propAdapter(args, {
      toolCallId: props.toolCallId,
      status: props.status,
      result: props.result,
      // 统一守卫：非 executing 态透传 no-op 拦截桩而非真实回调
      onSubmitAction: submitActionHandler.value,
      // 驱动对话回调（B+）：L0 卡经此发起下一轮（策略闸拦截时为 undefined）
      ask: askHandler.value,
      // i18n 文案插值器（i18n-plan §3.1）：propAdapter 默认值经 ctx.t 取目录
      t,
    });
  }
  return {
    toolCallId: props.toolCallId,
    componentName: props.componentName,
    status: props.status,
    args,
    result: props.result,
    error: props.error,
    readonly: props.readonly,
    onSubmitAction: submitActionHandler.value,
    ask: askHandler.value,
  };
});
</script>

<template>
  <div class="va-agent-renderer" :data-status="status">
    <!-- 状态指示徽章：done 不显示，L1/L2/L3 交互卡 executing 态由卡片自身承接（避免角标压盖头部按钮） -->
    <div v-if="status !== 'done' && !hideExecutingBadge" :class="['va-agent-renderer-badge', status]">
      {{ statusLabel }}
    </div>

    <!-- 匹配已注册组件 / 骨架屏（骨架→内容换节点时内容节点挂 .va-crossfade 纯淡入） -->
    <component
      :is="activeComponent"
      v-if="activeComponent"
      v-bind="activeProps"
      :class="crossfadeContent ? 'va-crossfade' : undefined"
    />

    <!-- 兜底：未注册组件 / 策略闸拦截（信息可见缺省，交互已闭锁） -->
    <div v-else class="va-agent-fallback" :data-blocked="blocked ? 'true' : 'false'">
      <div class="va-agent-fallback-head">
        <span>{{ blocked ? t("agentRenderer.blocked") : t("agentRenderer.unknown") }}{{ componentName }}</span>
        <span>({{ status }})</span>
      </div>
      <pre class="va-agent-fallback-code">{{ JSON.stringify(args, null, 2) }}</pre>
    </div>
  </div>
</template>

<style src="./VaAgentRenderer.css"></style>
