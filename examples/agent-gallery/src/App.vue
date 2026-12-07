<script setup lang="ts">
/**
 * 场景画廊（注册即渲染 B+ 收口后）：
 * Copilot 抽屉 = VaAgentChat 一个挂载点（runtime/渲染/HITL/composer 全内建）；
 * 本文件只剩：场景 chrome（tab/抽屉头/演练 chips）、场景切换（sessionId 内建化）、
 * Agent 活动下行（@event 透传 → cloudops Host 双向联动）。
 * 此前 ~200 行渲染胶水（blocks 循环/挂起 UI/表单回填/钉底/submitAction 接线）全部内建化。
 */
import { computed, provide, reactive, ref } from "vue";
import { Bot, ChevronDown, Sparkles, X } from "lucide-vue-next";
import { VaAgentChat } from "@vuagent/ui";
import type { HarnessStreamEvent } from "@vuagent/ui";
import {
  AGENT_ACTIVITY_KEY,
  createEmptyAgentActivity,
  type AgentActivity,
} from "./composables/useAgentChat";
import { SCENES } from "./scenes";

const activeSceneId = ref(SCENES[0].id);
const activeScene = computed(() => SCENES.find((s) => s.id === activeSceneId.value)!);
/** 会话换纪 nonce：切场景即新会话（ VaAgentChat sessionId 响应式切换内建清屏+问候） */
const switchNonce = ref(0);
const sessionId = computed(() => `gallery-${activeSceneId.value}-${switchNonce.value}`);

function switchScene(id: string) {
  if (activeSceneId.value === id) return;
  activeSceneId.value = id;
  switchNonce.value += 1;
}

// ---- Agent 活动下行（cloudops Host 双向联动数据源；@event 透传驱动）----
/** provide 的是 reactive 对象（与 AGENT_ACTIVITY_KEY 的 InjectionKey<AgentActivity> 对齐） */
const activity = reactive<AgentActivity>(createEmptyAgentActivity());
/** 最近一次 executing（tool_call_result 事件无 args，回填用） */
let lastExecuting: { toolCallId: string; args: Record<string, unknown> } | null = null;
function onAgentEvent(e: HarnessStreamEvent) {
  if (e.type === "tool_call_executing") {
    activity.runningTool = e.toolName;
    lastExecuting = { toolCallId: e.toolCallId, args: e.args as Record<string, unknown> };
  } else if (e.type === "tool_call_result") {
    activity.runningTool = null;
    activity.lastToolResult = {
      name: e.toolName,
      args: (lastExecuting?.toolCallId === e.toolCallId ? lastExecuting.args : {}) as Record<string, unknown>,
      status: e.status,
    };
  } else if (e.type === "usage") {
    activity.usage.tokens += e.totalTokens;
    activity.usage.steps += 1;
  }
}
provide(AGENT_ACTIVITY_KEY, activity);

// ---- 演练 chips / Host 快捷指令 → 组件 ask（流式期间禁用）----
// 流式态读 expose 的 runtime 逃逸舱（chat.isStreaming）而非手搓事件状态机——
// 事件推导会在 process_restart 等边角流上与 runtime 真值漂移，画廊作为接入证明书
// 示范正确姿势：活动归 @event，状态归 chat。
const chatComp = ref<{
  ask: (p: string) => void;
  chat: { isStreaming: { value: boolean } };
} | null>(null);
const isStreaming = computed(() => chatComp.value?.chat.isStreaming.value ?? false);
const ask = (prompt: string) => chatComp.value?.ask(prompt);

const isDrawerOpen = ref(true);
</script>

<template>
  <div class="gv-topbar">
    <div class="gv-brand">
      <Sparkles :size="16" style="color: var(--gv-accent)" />
      <span>Agent 场景画廊</span>
      <span class="gv-brand__tag">vuagent examples · 3 场景</span>
    </div>
    <div class="gv-tabs">
      <button
        v-for="s in SCENES"
        :key="s.id"
        type="button"
        class="gv-tab"
        :class="{ 'gv-tab--active': s.id === activeSceneId }"
        :title="s.tagline"
        @click="switchScene(s.id)"
      >
        {{ s.label }}
      </button>
    </div>
    <button
      type="button"
      style="margin-left: auto; border: 1px solid var(--gv-border); background: #fff; border-radius: 6px; padding: 4px 10px; font-size: 11px; cursor: pointer; display: inline-flex; align-items: center; gap: 5px;"
      @click="isDrawerOpen = !isDrawerOpen"
    >
      <Bot :size="13" />
      {{ isDrawerOpen ? "收起 Copilot" : "打开 Copilot" }}
    </button>
  </div>

  <div class="gv-main">
    <!-- 左侧：场景宿主面板（真实业务页面形态；@quick 宿主按钮驱动下一轮） -->
    <section class="gv-stage" :class="{ 'gv-stage--pushed': isDrawerOpen }">
      <component :is="activeScene.host" @quick="ask" />
    </section>

    <!-- 右侧：Copilot 抽屉 = 一个一站式挂载点（渲染/HITL/composer 全内建） -->
    <aside v-if="isDrawerOpen" class="drawer">
      <div class="drawer__head">
        <div class="drawer__title">
          <Bot :size="17" style="color: var(--gv-accent)" />
          <span>Gallery Copilot</span>
          <span class="drawer__badge">{{ activeScene.label }}</span>
        </div>
        <button type="button" class="drawer__close" title="收起抽屉" @click="isDrawerOpen = false">
          <X :size="15" />
        </button>
      </div>

      <!-- 快捷演练 chips（流式期间禁用） -->
      <div class="drawer__chips">
        <span class="drawer__chips-label">演练：</span>
        <button
          v-for="chip in activeScene.chips"
          :key="chip.label"
          type="button"
          class="chip"
          :class="{ 'chip--action': chip.tone === 'action' }"
          :disabled="isStreaming"
          @click="ask(chip.prompt)"
        >
          {{ chip.label }}
        </button>
      </div>

      <VaAgentChat
        ref="chatComp"
        class="drawer__chat"
        :session-id="sessionId"
        :greeting="activeScene.greeting"
        :send-options="{ permission: 'review' }"
        composer-placeholder="输入任务，或点击上方演练按钮…"
        @event="onAgentEvent"
      />
    </aside>
  </div>
</template>

<style scoped>
/* Copilot 抽屉：chrome 只管框架，消息流由 VaAgentChat 内建 */
.drawer {
  position: fixed;
  top: 52px;
  right: 0;
  bottom: 0;
  width: 560px;
  max-width: 92vw;
  background: #ffffff;
  border-left: 1px solid var(--gv-border);
  box-shadow: -4px 0 24px rgba(0, 0, 0, 0.06);
  display: flex;
  flex-direction: column;
  z-index: 100;
}

.drawer__head {
  height: 48px;
  padding: 0 14px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  border-bottom: 1px solid var(--gv-border);
}
.drawer__title { display: flex; align-items: center; gap: 8px; font-weight: 600; font-size: 13px; }
.drawer__badge { font-size: 10px; padding: 2px 7px; border-radius: 999px; background: #fff1e7; color: var(--gv-accent); font-weight: 500; }
.drawer__close { background: none; border: none; cursor: pointer; color: var(--gv-muted); display: flex; padding: 4px; border-radius: 4px; }
.drawer__close:hover { background: #f1f5f9; }

.drawer__chips {
  display: flex; align-items: center; gap: 6px; flex-wrap: wrap;
  padding: 8px 14px; background: #fafafa; border-bottom: 1px solid var(--gv-border);
}
.drawer__chips-label { font-size: 11px; color: var(--gv-muted); }
.chip {
  font-size: 11px; padding: 3px 9px; border: 1px solid var(--gv-border);
  background: #fff; border-radius: 999px; cursor: pointer; color: #334155; transition: all 0.15s;
}
.chip:hover:not(:disabled) { border-color: var(--gv-accent); color: var(--gv-accent); background: #fff1e7; }
.chip--action:hover:not(:disabled) { border-color: #ea580c; color: #ea580c; background: #fff7ed; }
.chip:disabled { opacity: 0.5; cursor: not-allowed; }

/* VaAgentChat 填满抽屉剩余高度；嵌卡片边框在抽屉里去除（chrome 已有框架） */
.drawer__chat { flex: 1; min-height: 0; border: none; border-radius: 0; }
</style>
