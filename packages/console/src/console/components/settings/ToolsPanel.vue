<script setup lang="ts">
/**
 * 「工具与场景组件」设置面板（TASK-020）
 * - 单一根滚动区（.va-settings__section）：保证长列表顺畅纵向滚动，杜绝嵌套截断
 * - 支持分类筛选切换：全部 / 内置系统工具 / 业务扩展工具 / 场景组件工具
 * - 覆盖三类工具：内置底层工具、非 UI 业务动作工具、Generative UI 场景组件
 * - 启停配置提交与乐观更新回滚由父级编排，修改即时生效并由服务端持久化
 */
import { ref, computed } from "vue";
import { useConsoleCopy } from "../../locale";
import { Brain, Wrench, Layers, Briefcase, ShieldAlert, Plug, Send } from "@lucide/vue";
import { VuagentMemoryToolNames } from "@vuagent/protocol";
import { getCardComponent } from "@vuagent/ui";
import { toolRiskMetaOf } from "./types";
import type { ToolItem } from "../../api/client";

const props = defineProps<{
  /** 工具清单（父级经 /api/tools 拉取） */
  tools: ToolItem[];
  /** 首次拉取中 */
  loading: boolean;
  /** 拉取失败提示（服务端不可达等） */
  loadError: string;
  /** 记忆写入开关（config memory.generate，TASK-180 评审拍板：唯一真理源在 设置→记忆） */
  memoryGenerate?: boolean;
  /** 记忆检索/注入开关（config memory.use） */
  memoryUse?: boolean;
}>();

const emit = defineEmits<{
  (e: "toggle", tool: ToolItem): void;
  (e: "toggle-memory", key: "generate" | "use", value: boolean): void;
}>();

const { t } = useConsoleCopy();

/** 分类过滤：all=全部，builtin=内置系统工具，envoy=派发特使工具，memory=工作区记忆工具，mcp=MCP工具，custom=业务动作工具，scene=场景组件工具 */
const currentFilter = ref<"all" | "builtin" | "envoy" | "memory" | "mcp" | "custom" | "scene">("all");

/** 特使编排工具名单（从内置区块分离的独立分区；工具改名需同步此名单） */
const ENVOY_TOOL_NAMES = new Set([
  "dispatch_mission",
  "check_missions",
  "get_missions",
  "answer_mission",
  "get_mission_report",
  "pause_mission",
  "resume_mission",
  "cancel_mission",
]);

/** 派发特使工具列表 */
const envoyTools = computed(() => props.tools.filter((tool) => ENVOY_TOOL_NAMES.has(tool.name)));
/** 工作区记忆三件（TASK-180 评审拍板：开关统一由 设置→记忆 管理，此处与该页同源投影） */
const MEMORY_TOOL_NAMES: ReadonlySet<string> = new Set(VuagentMemoryToolNames);
/** 记忆工具列表（不渲染 per-tool 开关，组级开关直接映射 memory 配置） */
const memoryTools = computed(() => props.tools.filter((tool) => MEMORY_TOOL_NAMES.has(tool.name)));
/** 内置系统工具列表（排除特使编排工具与记忆三件） */
const builtinTools = computed(() =>
  props.tools.filter(
    (tool) =>
      (tool.source === "builtin" || !tool.source) &&
      !ENVOY_TOOL_NAMES.has(tool.name) &&
      !MEMORY_TOOL_NAMES.has(tool.name)
  )
);
/** MCP 外部工具列表 */
const mcpTools = computed(() => props.tools.filter((tool) => tool.source === "mcp"));
/** 业务动作工具列表 (非 UI 扩展工具) */
const customTools = computed(() => props.tools.filter((tool) => tool.source === "custom"));
/** 场景 UI 组件列表 (Generative UI) */
const sceneTools = computed(() => props.tools.filter((tool) => tool.source === "ui_component"));

function mcpServerOf(toolName: string): string {
  const m = /^mcp__(.+?)__/.exec(toolName);
  return m ? m[1] : "mcp";
}

/** 判定前端是否已通过 registerCardComponent 注册该场景组件 */
function isFrontendBound(toolName: string): boolean {
  return !!getCardComponent(toolName);
}
</script>

<template>
  <div class="va-settings__panel va-settings__panel--tools">
    <!-- 拉取失败态 -->
    <p v-if="loadError" class="va-settings__tools-error">{{ loadError }}</p>

    <!-- 加载态 -->
    <p v-else-if="loading" class="va-settings__tools-loading">{{ t('console.toolsPanel.loading') }}</p>

    <!-- 空态 -->
    <p v-else-if="tools.length === 0" class="va-settings__tools-loading">
      {{ t('console.toolsPanel.empty') }}
    </p>

    <!-- 唯一的统一滚动区域，确保内容超出时顺畅纵向滚动 -->
    <div v-else class="va-settings__section">
      <!-- 顶部轻量分类筛选，方便快速查看与切换 -->
      <div class="va-settings__tool-filter-tabs">
        <button
          type="button"
          class="va-settings__tool-tab-btn"
          :class="{ 'va-settings__tool-tab-btn--active': currentFilter === 'all' }"
          @click="currentFilter = 'all'"
        >
          {{ t('console.toolsPanel.filterAll', { count: tools.length }) }}
        </button>
        <button
          type="button"
          class="va-settings__tool-tab-btn"
          :class="{ 'va-settings__tool-tab-btn--active': currentFilter === 'builtin' }"
          @click="currentFilter = 'builtin'"
        >
          <Wrench :size="12" style="vertical-align: -1px; margin-right: 3px" />
          {{ t('console.toolsPanel.filterBuiltin', { count: builtinTools.length }) }}
        </button>
        <button
          v-if="memoryTools.length > 0"
          type="button"
          class="va-settings__tool-tab-btn"
          :class="{ 'va-settings__tool-tab-btn--active': currentFilter === 'memory' }"
          @click="currentFilter = 'memory'"
        >
          <Brain :size="12" style="vertical-align: -1px; margin-right: 3px; color: #7c3aed" />
          {{ t('console.toolsPanel.filterMemory', { count: memoryTools.length }) }}
        </button>
        <button
          v-if="envoyTools.length > 0"
          type="button"
          class="va-settings__tool-tab-btn"
          :class="{ 'va-settings__tool-tab-btn--active': currentFilter === 'envoy' }"
          @click="currentFilter = 'envoy'"
        >
          <Send :size="12" style="vertical-align: -1px; margin-right: 3px; color: var(--va-accent, #c2410c)" />
          {{ t('console.toolsPanel.filterEnvoy', { count: envoyTools.length }) }}
        </button>
        <button
          v-if="mcpTools.length > 0"
          type="button"
          class="va-settings__tool-tab-btn"
          :class="{ 'va-settings__tool-tab-btn--active': currentFilter === 'mcp' }"
          @click="currentFilter = 'mcp'"
        >
          <Plug :size="12" style="vertical-align: -1px; margin-right: 3px; color: #059669" />
          {{ t('console.toolsPanel.filterMcp', { count: mcpTools.length }) }}
        </button>
        <button
          v-if="customTools.length > 0"
          type="button"
          class="va-settings__tool-tab-btn"
          :class="{ 'va-settings__tool-tab-btn--active': currentFilter === 'custom' }"
          @click="currentFilter = 'custom'"
        >
          <Briefcase :size="12" style="vertical-align: -1px; margin-right: 3px; color: #0284c7" />
          {{ t('console.toolsPanel.filterCustom', { count: customTools.length }) }}
        </button>
        <button
          v-if="sceneTools.length > 0"
          type="button"
          class="va-settings__tool-tab-btn"
          :class="{ 'va-settings__tool-tab-btn--active': currentFilter === 'scene' }"
          @click="currentFilter = 'scene'"
        >
          <Layers :size="12" style="vertical-align: -1px; margin-right: 3px; color: #7e22ce" />
          {{ t('console.toolsPanel.filterScene', { count: sceneTools.length }) }}
        </button>
      </div>

      <!-- 分组 ①：内置系统基础工具 (System Core Tools) -->
      <div v-if="currentFilter === 'all' || currentFilter === 'builtin'" class="va-settings__group-block">
        <div>
          <div class="va-settings__section-title">
            <Wrench :size="14" style="vertical-align: -2px; margin-right: 4px" />
            {{ t('console.toolsPanel.builtinTitle') }}
          </div>
          <p class="va-console__modal-sub" style="margin-top: 2px">
            {{ t('console.toolsPanel.builtinDesc') }}
          </p>
        </div>

        <div class="va-settings__toggle-list" style="margin-top: 8px;">
          <div v-for="tool in builtinTools" :key="tool.name" class="va-settings__toggle-row">
            <div class="va-settings__toggle-text">
              <div class="va-settings__tool-headline">
                <span class="va-settings__toggle-title">{{ tool.name }}</span>
                <span
                  class="va-settings__tool-badge"
                  :class="toolRiskMetaOf(tool.riskLevel).className"
                >
                  {{ t(toolRiskMetaOf(tool.riskLevel).label) }}
                </span>
                <span v-if="tool.writesWorkspace" class="va-settings__tool-write">{{ t('console.toolsPanel.writeBadge') }}</span>
              </div>
              <span class="va-settings__toggle-desc" :title="tool.description">{{ tool.description }}</span>
            </div>
            <button
              class="va-settings__switch"
              :class="{ 'va-settings__switch--on': tool.enabled }"
              type="button"
              role="switch"
              :aria-checked="tool.enabled"
              :aria-label="t('console.toolsPanel.enableAria', { name: tool.name })"
              @click="emit('toggle', tool)"
            >
              <span class="va-settings__switch-knob" />
            </button>
          </div>
        </div>
      </div>

      <!-- 分组 ②：派发特使工具（从内置区块分离的编排工具） -->
      <div
        v-if="(currentFilter === 'all' || currentFilter === 'envoy') && envoyTools.length > 0"
        class="va-settings__group-block"
        style="margin-top: 14px;"
      >
        <div>
          <div class="va-settings__section-title">
            <Send :size="14" style="vertical-align: -2px; margin-right: 4px; color: var(--va-accent, #c2410c)" />
            {{ t('console.toolsPanel.envoyTitle') }}
          </div>
          <p class="va-console__modal-sub" style="margin-top: 2px">
            {{ t('console.toolsPanel.envoyDesc') }}
          </p>
        </div>

        <div class="va-settings__toggle-list" style="margin-top: 8px;">
          <div v-for="tool in envoyTools" :key="tool.name" class="va-settings__toggle-row">
            <div class="va-settings__toggle-text">
              <div class="va-settings__tool-headline">
                <span class="va-settings__toggle-title">{{ tool.name }}</span>
                <span
                  class="va-settings__tool-badge"
                  :class="toolRiskMetaOf(tool.riskLevel).className"
                >
                  {{ t(toolRiskMetaOf(tool.riskLevel).label) }}
                </span>
              </div>
              <span class="va-settings__toggle-desc" :title="tool.description">{{ tool.description }}</span>
            </div>
            <button
              class="va-settings__switch"
              :class="{ 'va-settings__switch--on': tool.enabled }"
              type="button"
              role="switch"
              :aria-checked="tool.enabled"
              :aria-label="t('console.toolsPanel.enableAria', { name: tool.name })"
              @click="emit('toggle', tool)"
            >
              <span class="va-settings__switch-knob" />
            </button>
          </div>
        </div>
      </div>

      <!-- 分组 ③：工作区记忆工具（开关唯一来源是 设置→记忆，此处同源投影，评审拍板） -->
      <div
        v-if="(currentFilter === 'all' || currentFilter === 'memory') && memoryTools.length > 0"
        class="va-settings__group-block"
        style="margin-top: 14px;"
      >
        <div>
          <div class="va-settings__section-title">
            <Brain :size="14" style="vertical-align: -2px; margin-right: 4px; color: #7c3aed" />
            {{ t('console.toolsPanel.memoryTitle') }}
          </div>
          <p class="va-console__modal-sub" style="margin-top: 2px">
            {{ t('console.toolsPanel.memoryDesc') }}
          </p>
        </div>

        <div class="va-settings__toggle-list" style="margin-top: 8px;">
          <div class="va-settings__toggle-row">
            <div class="va-settings__toggle-text">
              <div class="va-settings__tool-headline">
                <span class="va-settings__toggle-title">{{ t('console.toolsPanel.memoryWriteTitle') }}</span>
                <span class="va-settings__tool-badge va-settings__tool-badge--low">
                  {{ t('console.toolsPanel.memoryScope') }}
                </span>
              </div>
              <span class="va-settings__toggle-desc">{{ t('console.toolsPanel.memoryWriteDesc') }}</span>
            </div>
            <button
              class="va-settings__switch"
              :class="{ 'va-settings__switch--on': props.memoryGenerate }"
              type="button"
              role="switch"
              :aria-checked="props.memoryGenerate"
              :aria-label="t('console.toolsPanel.memoryWriteAria')"
              @click="emit('toggle-memory', 'generate', !props.memoryGenerate)"
            >
              <span class="va-settings__switch-knob" />
            </button>
          </div>
          <div class="va-settings__toggle-row">
            <div class="va-settings__toggle-text">
              <div class="va-settings__tool-headline">
                <span class="va-settings__toggle-title">{{ t('console.toolsPanel.memoryRetrieveTitle') }}</span>
                <span class="va-settings__tool-badge va-settings__tool-badge--low">
                  {{ t('console.toolsPanel.memoryScope') }}
                </span>
              </div>
              <span class="va-settings__toggle-desc">{{ t('console.toolsPanel.memoryRetrieveDesc') }}</span>
            </div>
            <button
              class="va-settings__switch"
              :class="{ 'va-settings__switch--on': props.memoryUse }"
              type="button"
              role="switch"
              :aria-checked="props.memoryUse"
              :aria-label="t('console.toolsPanel.memoryRetrieveAria')"
              @click="emit('toggle-memory', 'use', !props.memoryUse)"
            >
              <span class="va-settings__switch-knob" />
            </button>
          </div>
          <div v-for="tool in memoryTools" :key="tool.name" class="va-settings__toggle-row">
            <div class="va-settings__toggle-text">
              <div class="va-settings__tool-headline">
                <span class="va-settings__toggle-title">{{ tool.name }}</span>
                <span
                  class="va-settings__tool-badge"
                  :class="toolRiskMetaOf(tool.riskLevel).className"
                >
                  {{ t(toolRiskMetaOf(tool.riskLevel).label) }}
                </span>
                <!-- 受管标识用标题行徽标（nowrap 胶囊），不放右列文本——右列槽窄会逐字换行 -->
                <span class="va-settings__tool-badge va-settings__tool-badge--low">
                  {{ t('console.toolsPanel.memoryScope') }}
                </span>
              </div>
              <span class="va-settings__toggle-desc" :title="tool.description">{{ tool.description }}</span>
            </div>
          </div>
        </div>
      </div>

      <!-- 分组 ④：MCP 外部工具 -->
      <div
        v-if="(currentFilter === 'all' || currentFilter === 'mcp') && mcpTools.length > 0"
        class="va-settings__group-block"
        style="margin-top: 14px;"
      >
        <div>
          <div class="va-settings__section-title">
            <Plug :size="14" style="vertical-align: -2px; margin-right: 4px; color: #059669" />
            {{ t('console.toolsPanel.mcpTitle') }}
          </div>
          <p class="va-console__modal-sub" style="margin-top: 2px">
            {{ t('console.toolsPanel.mcpDesc') }}
          </p>
        </div>

        <div class="va-settings__toggle-list" style="margin-top: 8px;">
          <div v-for="tool in mcpTools" :key="tool.name" class="va-settings__toggle-row">
            <div class="va-settings__toggle-text">
              <div class="va-settings__tool-headline">
                <span class="va-settings__toggle-title" style="font-family: var(--va-font-mono, monospace);">{{ tool.name }}</span>
                <span class="va-settings__mcp-source-badge">{{ t('console.toolsPanel.mcpSource', { server: mcpServerOf(tool.name) }) }}</span>
                <span
                  class="va-settings__tool-badge"
                  :class="toolRiskMetaOf(tool.riskLevel).className"
                >
                  {{ t(toolRiskMetaOf(tool.riskLevel).label) }}
                </span>
                <span
                  v-if="tool.requiresApproval"
                  class="va-settings__approval-badge"
                  :title="t('console.toolsPanel.approvalBadgeTitle')"
                >
                  <ShieldAlert :size="10" style="vertical-align: -1px; margin-right: 2px" />
                  {{ t('console.toolsPanel.approvalBadge') }}
                </span>
              </div>
              <span class="va-settings__toggle-desc" :title="tool.description">{{ tool.description }}</span>
            </div>
            <button
              class="va-settings__switch"
              :class="{ 'va-settings__switch--on': tool.enabled }"
              type="button"
              role="switch"
              :aria-checked="tool.enabled"
              :aria-label="t('console.toolsPanel.enableAria', { name: tool.name })"
              @click="emit('toggle', tool)"
            >
              <span class="va-settings__switch-knob" />
            </button>
          </div>
        </div>
      </div>

      <!-- 分组 ⑤：自定义业务动作工具 (Custom Action Tools) —— 无 UI 契约的函数与动作工具 -->
      <div
        v-if="(currentFilter === 'all' || currentFilter === 'custom') && customTools.length > 0"
        class="va-settings__group-block"
        style="margin-top: 14px;"
      >
        <div>
          <div class="va-settings__section-title">
            <Briefcase :size="14" style="vertical-align: -2px; margin-right: 4px; color: #0284c7" />
            {{ t('console.toolsPanel.customTitle') }}
          </div>
          <p class="va-console__modal-sub" style="margin-top: 2px">
            {{ t('console.toolsPanel.customDesc') }}
          </p>
        </div>

        <div class="va-settings__toggle-list" style="margin-top: 8px;">
          <div v-for="tool in customTools" :key="tool.name" class="va-settings__toggle-row">
            <div class="va-settings__toggle-text">
              <div class="va-settings__tool-headline">
                <span class="va-settings__toggle-title" style="font-family: var(--va-font-mono, monospace);">{{ tool.name }}</span>
                <span class="va-settings__custom-badge">{{ t('console.toolsPanel.customBadge') }}</span>
                <span
                  class="va-settings__tool-badge"
                  :class="toolRiskMetaOf(tool.riskLevel).className"
                >
                  {{ t(toolRiskMetaOf(tool.riskLevel).label) }}
                </span>
                <span
                  v-if="tool.requiresApproval"
                  class="va-settings__approval-badge"
                  :title="t('console.toolsPanel.approvalBadgeTitle')"
                >
                  <ShieldAlert :size="10" style="vertical-align: -1px; margin-right: 2px" />
                  {{ t('console.toolsPanel.approvalBadge') }}
                </span>
              </div>
              <span class="va-settings__toggle-desc" :title="tool.description">{{ tool.description }}</span>
            </div>
            <button
              class="va-settings__switch"
              :class="{ 'va-settings__switch--on': tool.enabled }"
              type="button"
              role="switch"
              :aria-checked="tool.enabled"
              :aria-label="t('console.toolsPanel.enableAria', { name: tool.name })"
              @click="emit('toggle', tool)"
            >
              <span class="va-settings__switch-knob" />
            </button>
          </div>
        </div>
      </div>

      <!-- 分组 ⑥：场景 UI 组件工具 (Generative UI) -->
      <div
        v-if="(currentFilter === 'all' || currentFilter === 'scene') && sceneTools.length > 0"
        class="va-settings__group-block"
        style="margin-top: 14px;"
      >
        <div>
          <div class="va-settings__section-title">
            <Layers :size="14" style="vertical-align: -2px; margin-right: 4px; color: #7e22ce" />
            {{ t('console.toolsPanel.sceneTitle') }}
          </div>
          <p class="va-console__modal-sub" style="margin-top: 2px">
            {{ t('console.toolsPanel.sceneDesc') }}
          </p>
        </div>

        <div class="va-settings__toggle-list" style="margin-top: 8px;">
          <div v-for="tool in sceneTools" :key="tool.name" class="va-settings__toggle-row">
            <div class="va-settings__toggle-text">
              <div class="va-settings__tool-headline">
                <span class="va-settings__toggle-title" style="font-family: var(--va-font-mono, monospace);">{{ tool.name }}</span>
                <span class="va-settings__scene-badge">{{ t('console.toolsPanel.sceneBadge') }}</span>
                <span
                  v-if="isFrontendBound(tool.name)"
                  class="va-settings__scene-ready"
                  :title="t('console.toolsPanel.sceneReadyTitle')"
                >
                  {{ t('console.toolsPanel.sceneReady') }}
                </span>
                <span
                  v-else
                  class="va-settings__scene-unbound"
                  :title="t('console.toolsPanel.sceneUnboundTitle')"
                >
                  {{ t('console.toolsPanel.sceneUnbound') }}
                </span>
              </div>
              <span class="va-settings__toggle-desc" :title="tool.description">{{ tool.description }}</span>
            </div>
            <button
              class="va-settings__switch"
              :class="{ 'va-settings__switch--on': tool.enabled }"
              type="button"
              role="switch"
              :aria-checked="tool.enabled"
              :aria-label="t('console.toolsPanel.enableAria', { name: tool.name })"
              @click="emit('toggle', tool)"
            >
              <span class="va-settings__switch-knob" />
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
