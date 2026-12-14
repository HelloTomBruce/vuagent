<script setup lang="ts">
/**
 * 固定在输入框上方的任务执行计划条 (VaAgentPlan 包装，自 console 平移，P2 workbench-ui)
 * 支持折叠/展开，计划步骤由流事件全量同步
 * P2 注入化改造：useConsoleCopy → copy prop 注入（缺省 wb 内置 zh 目录）
 */
import { ChevronDown, ChevronUp, ListTodo, Loader2 } from "@lucide/vue";
import { useWbCopy } from "./locale";
import type { VaCopyFn } from "@vuagent/ui";
import { VaAgentPlan } from "@vuagent/ui";
import type { PlanStep } from "@vuagent/stream-domain";

const props = defineProps<{
  steps: PlanStep[];
  completed: number;
  running?: PlanStep;
  expanded: boolean;
  /** 取词注入：console 装配传 wbConsoleCopy 桥以跟随宿主语言；缺省 wb 内置 zh 目录 */
  copy?: VaCopyFn;
}>();

defineEmits<{ (e: "toggle"): void }>();

const wbT = useWbCopy().t;
const t: VaCopyFn = (key, params) => (props.copy ?? wbT)(key, params);
</script>

<template>
  <div class="va-console__docked-plan">
    <div class="va-console__plan-bar" @click="$emit('toggle')">
      <div class="va-console__plan-bar-left">
        <ListTodo :size="15" class="va-console__plan-icon" />
        <span class="va-console__plan-title">
          {{ t('wb.dockedPlanBar.title', { done: completed, total: steps.length }) }}
        </span>
        <span v-if="running" class="va-console__plan-active-chip">
          <Loader2 :size="11" class="va-console__spin" />
          {{ t('wb.dockedPlanBar.running', { title: running.title }) }}
        </span>
      </div>

      <div class="va-console__plan-bar-right">
        <span class="va-console__plan-toggle-label">{{ expanded ? t('wb.dockedPlanBar.collapse') : t('wb.dockedPlanBar.expand') }}</span>
        <ChevronDown v-if="expanded" :size="14" />
        <ChevronUp v-else :size="14" />
      </div>
    </div>

    <!-- 计划展开抽屉（grid-rows 高度过渡折叠，clip 层裁剪） -->
    <Transition name="va-drawer-fold">
      <div v-if="expanded" class="va-console__plan-drawer">
        <div class="va-console__plan-drawer-clip">
          <VaAgentPlan :steps="steps" />
        </div>
      </div>
    </Transition>
  </div>
</template>
