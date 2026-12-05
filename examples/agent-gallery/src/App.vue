<script setup lang="ts">
import { computed, ref } from "vue";
import { Bot, ChevronDown, Sparkles, X } from "lucide-vue-next";
import {
  VaComposer,
  VaApprovalCard,
  VaForm,
  VaUserBubble,
  VaAssistantTurn,
  getCardComponent,
} from "@vuagent/ui";
import { SCENES } from "./scenes";
import { useGalleryChat } from "./composables/useAgentChat";
import type { AgentSuspension } from "@vuagent/ui";

const activeSceneId = ref(SCENES[0].id);
const activeScene = computed(() => SCENES.find((s) => s.id === activeSceneId.value)!);

const chat = useGalleryChat({ greeting: SCENES[0].greeting });

function switchScene(id: string) {
  const scene = SCENES.find((s) => s.id === id);
  if (!scene) return;
  activeSceneId.value = id;
  chat.switchScene(id, scene.greeting);
}

const isDrawerOpen = ref(true);

/** 思考链折叠态（按 turn id 记忆；runtime 思考链来自 thought 独立块） */
const thoughtExpanded = ref<Record<string, boolean>>({});

/** 挂起卡 → VaApprovalCard 的 decided 归一（pending 保持未决展示） */
function decidedOf(s: AgentSuspension): "approved" | "denied" | undefined {
  if (s.status === "submitted" || s.status === "approved") return "approved";
  if (s.status === "denied") return "denied";
  return undefined;
}

/** 表单收尾提示（对齐旧 formStatus 语义：done / cancelled） */
function formNoteOf(s: AgentSuspension): string | undefined {
  if (s.status === "submitted" || s.status === "approved") return "✅ 表单已提交，agent 正在继续执行";
  if (s.status === "cancelled") return "已放弃本次填写";
  if (s.status === "timeout") return "挂起超时已关闭";
  return undefined;
}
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
    <!-- 左侧：场景宿主面板（真实业务页面形态） -->
    <section
      class="gv-stage"
      :class="{ 'gv-stage--pushed': isDrawerOpen }"
    >
      <component
        :is="activeScene.host"
        @quick="(prompt: string) => chat.send(prompt)"
      />
    </section>

    <!-- 右侧：全场景共享 Copilot 抽屉 -->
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

      <!-- 快捷场景 chip -->
      <div class="drawer__chips">
        <span class="drawer__chips-label">演练：</span>
        <button
          v-for="chip in activeScene.chips"
          :key="chip.label"
          type="button"
          class="chip"
          :class="{ 'chip--action': chip.tone === 'action' }"
          :disabled="chat.isStreaming.value"
          @click="chat.send(chip.prompt)"
        >
          {{ chip.label }}
        </button>
      </div>

      <!-- 消息流 -->
      <div ref="chatScrollRef" class="drawer__messages">
        <template v-for="turn in chat.turns.value" :key="turn.id">
          <VaUserBubble v-if="turn.role === 'user'" :content="turn.text" avatar="你" />

          <VaAssistantTurn
            v-else
            :content="turn.text"
            :thought="turn.thought || undefined"
            :thought-expanded="thoughtExpanded[turn.id] ?? true"
            :streaming="chat.isStreaming.value && turn === chat.turns.value[chat.turns.value.length - 1]"
            @update:thought-expanded="(val: boolean) => (thoughtExpanded[turn.id] = val)"
          >
            <div v-if="turn.cards.length" class="drawer__cards">
              <!-- 卡片内交互回传：卡片 emit quick(prompt) 直接驱动下一轮 agent 调用；
                   componentName 来自 runtime 的 tool_call_result render 结果，展示分发走 card registry -->
              <component
                :is="getCardComponent(card.component)"
                v-for="card in turn.cards"
                :key="card.id"
                v-bind="card.props"
                @quick="(prompt: string) => chat.send(prompt)"
              />
            </div>
          </VaAssistantTurn>
        </template>

        <!-- HITL 挂起面（runtime suspensions）：按 runtime 归类的 kind 分轨渲染——
             approval（L1 审批闸）/ form（L2 表单）/ collab（L3 协作，画廊以提示条呈现，
             不误渲染成审批卡）；kind 由 runtime 按 agent registry 交互声明归一 -->
        <div v-if="chat.suspensions.value.length" class="drawer__suspensions">
          <template v-for="s in chat.suspensions.value" :key="s.actionId">
            <div v-if="s.kind === 'form'" class="drawer__approval">
              <!-- L2 表单卡：提交/取消走交互信封；422 fieldErrors 由 runtime store 就地回填 -->
              <VaForm
                :title="(s.args as any).title"
                :description="(s.args as any).description"
                :fields="Array.isArray((s.args as any).fields) ? (s.args as any).fields : []"
                :submit-label="(s.args as any).submitLabel || '提交'"
                :disabled="s.status !== 'pending'"
                :field-errors="chat.formFieldErrors.get(s.actionId)"
                @submit="(values: Record<string, unknown>, edited: string[]) => chat.submitForm(s.actionId, values, edited)"
                @cancel="() => chat.cancelForm(s.actionId)"
              />
              <p v-if="formNoteOf(s)" class="drawer__form-note">{{ formNoteOf(s) }}</p>
            </div>

            <p v-else-if="s.kind === 'collab'" class="drawer__form-note">
              协作计划挂起中（{{ s.toolName }}）：在计划卡上完成确认/放弃后 agent 继续
            </p>

            <div v-else class="drawer__approval">
              <VaApprovalCard
                :title="`高危操作安全审批：${s.toolName} 申请执行`"
                :detail="JSON.stringify(s.args, null, 2)"
                risk="high"
                :decided="decidedOf(s)"
                @approve="() => chat.decide(s.actionId, true)"
                @deny="(reason?: string) => chat.decide(s.actionId, false, reason)"
              />
            </div>
          </template>
        </div>
      </div>

      <!-- 输入区 -->
      <div class="drawer__footer">
        <VaComposer
          v-model:text="chat.composerText.value"
          :placeholder="'输入任务，或点击上方演练按钮…'"
          :disabled="chat.isStreaming.value"
          @send="() => chat.send()"
        />
        <div class="drawer__session">
          <ChevronDown :size="11" />
          <span>session: {{ chat.sessionId.value }}</span>
        </div>
      </div>
    </aside>
  </div>
</template>

<style scoped>
/* ---- Copilot 抽屉 ---- */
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

.drawer__messages {
  flex: 1; overflow-y: auto; overflow-x: hidden; padding: 14px;
  display: flex; flex-direction: column; gap: 14px; background: #fdfdfd;
}
.drawer__cards { display: flex; flex-direction: column; gap: 8px; }
/* 卡片可收缩（flex/grid 子项默认 min-width:auto 不收缩）+ 表格类内容横向滚动兜底 */
.drawer__cards > * { min-width: 0; max-width: 100%; }
.drawer__cards :deep(table),
.drawer__cards :deep(.tbl) { display: block; max-width: 100%; overflow-x: auto; }
.drawer__approval { margin-top: 4px; }
.drawer__suspensions { display: flex; flex-direction: column; gap: 10px; }

.drawer__footer { border-top: 1px solid var(--gv-border); padding: 10px 14px 8px; background: #fff; }
.drawer__session {
  display: flex; align-items: center; gap: 4px;
  font-size: 10px; color: var(--gv-muted); margin-top: 6px;
  font-family: var(--va-font-mono, monospace);
}
</style>
