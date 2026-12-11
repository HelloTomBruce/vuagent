<script setup lang="ts">
/**
 * 用量面板（TASK-075）：右侧栏「用量」tab
 * - 窗口切换：预设滚动窗口（VaSegmentedControl）+ 自定义日期区间（VaDateRangePicker）
 * - KPI：token / 费用大数（VaNumberTicker 滚动动效）；按模型成本分解（VaBreakdownChart）
 * - 配额水位：finops.windowTokenLimit / windowUsdLimit 生效值 > 0 时渲染（VaUsageMeter）
 * - 加载态：VaSkeleton（语义性加载占位）
 * - 数据域由 Console 单实例持有经 prop 下发（与消息区迷你占比条共享）
 */
import { computed } from "vue";
import { useConsoleCopy } from "../locale";
import { VaBreakdownChart, VaDateRangePicker, VaNumberTicker, VaSegmentedControl, VaSkeleton, VaUsageMeter, formatTokens } from "@vuagent/ui";
import type { UsageState, UsageWindowPreset } from "../composables/useUsage";

const props = defineProps<{ usage: UsageState }>();

const { t } = useConsoleCopy();

const presetOptions = computed<Array<{ value: string; label: string }>>(() => [
  { value: "24h", label: t("console.usagePanel.preset24h") },
  { value: "7d", label: t("console.usagePanel.preset7d") },
  { value: "30d", label: t("console.usagePanel.preset30d") },
]);

const activeSegment = computed(() => (props.usage.isCustom.value ? "" : props.usage.preset.value));

function onPreset(value: string | number) {
  props.usage.setPreset(String(value) as UsageWindowPreset);
}

function onCustomRange(range: { start: number; end: number }) {
  props.usage.setCustomRange(range.start, range.end);
}

/** 当前会话成本（TASK-056）：有记账才显示（无计价配置时隐藏，不误导 0 美元） */
const sessionCost = computed(() => {
  const c = props.usage.currentSessionCost.value;
  return c && c.costUsd > 0 ? c : null;
});

const tokensTotal = computed(() => props.usage.summary.value?.tokens ?? 0);
const costTotal = computed(() => props.usage.summary.value?.costUsd ?? 0);
const recordCount = computed(() => props.usage.summary.value?.recordCount ?? 0);

/** 按模型成本分解（USD，降序，4 位小数防浮点尾差） */
const costByModel = computed(() =>
  Object.entries(props.usage.summary.value?.byModel ?? {})
    .map(([label, u]) => ({ label, value: Number(u.costUsd.toFixed(4)) }))
    .sort((a, b) => b.value - a.value)
);

/** 配额水位（limit=0 不限则隐藏）：used 取准入口径（config.windowMs 窗口），非分析窗口 */
function humanWindow(ms: number): string {
  if (ms < 3_600_000) return t("console.usagePanel.unitMinutes", { n: Math.round(ms / 60_000) });
  if (ms < 86_400_000) return t("console.usagePanel.unitHours", { n: Math.round(ms / 3_600_000) });
  return t("console.usagePanel.unitDays", { n: Math.round(ms / 86_400_000) });
}
const quotaPeriod = computed(() => t("console.usagePanel.quotaPeriod", { window: humanWindow(props.usage.limits.value.windowMs) }));
const tokenQuota = computed(() => {
  const limit = props.usage.limits.value.windowTokenLimit;
  return limit > 0 ? { limit, used: props.usage.quotaUsage.value?.tokens ?? 0 } : null;
});
const usdQuota = computed(() => {
  const limit = props.usage.limits.value.windowUsdLimit;
  return limit > 0 ? { limit, used: props.usage.quotaUsage.value?.costUsd ?? 0 } : null;
});
</script>

<template>
  <div class="va-usage">
    <!-- 窗口切换：预设 + 自定义日期 -->
    <div class="va-usage__window">
      <VaSegmentedControl
        size="sm"
        full-width
        :aria-label="t('console.usagePanel.windowAria')"
        :options="presetOptions"
        :model-value="activeSegment"
        @update:model-value="onPreset"
      />
      <VaDateRangePicker :months="1" @change="onCustomRange" />
    </div>
    <p class="va-usage__hint">
      {{ usage.isCustom.value ? t('console.usagePanel.customRange') : t('console.usagePanel.rollingWindow') }}
      <template v-if="recordCount > 0">{{ t('console.usagePanel.recordCount', { count: recordCount }) }}</template>
    </p>

    <!-- 加载骨架（首次加载无数据时） -->
    <div v-if="usage.loading.value && !usage.summary.value" class="va-usage__loading" :aria-label="t('console.usagePanel.loadingAria')">
      <VaSkeleton :height="44" radius="8px" />
      <VaSkeleton :height="44" radius="8px" />
      <VaSkeleton :height="72" radius="8px" />
    </div>

    <template v-else>
      <!-- 当前会话成本（TASK-056；近 30 天窗口内该会话累计，无记账时隐藏） -->
      <p v-if="sessionCost" class="va-usage__session-cost" :title="t('console.usagePanel.sessionCostTitle', { count: sessionCost.recordCount })">
        {{ t('console.usagePanel.sessionCost', { tokens: formatTokens(sessionCost.tokens), cost: sessionCost.costUsd.toFixed(4) }) }}
      </p>

      <!-- KPI：token / 费用 -->
      <div class="va-usage__kpis">
        <div class="va-usage__kpi">
          <span class="va-usage__kpi-label">Tokens</span>
          <VaNumberTicker
            class="va-usage__kpi-value"
            :value="tokensTotal"
            :format="{ notation: 'compact', maximumFractionDigits: 1 }"
          />
          <span class="va-usage__kpi-sub">{{ formatTokens(tokensTotal) }}</span>
        </div>
        <div class="va-usage__kpi">
          <span class="va-usage__kpi-label">Cost</span>
          <VaNumberTicker
            class="va-usage__kpi-value"
            :value="costTotal"
            :format="{ style: 'currency', currency: 'USD' }"
          />
          <span class="va-usage__kpi-sub">{{ t('console.usagePanel.costNote') }}</span>
        </div>
      </div>

      <!-- 配额水位 -->
      <div v-if="tokenQuota" class="va-usage__quota">
        <VaUsageMeter
          :segments="[{ label: 'Tokens', used: tokenQuota.used }]"
          :limit="tokenQuota.limit"
          unit="tokens"
          :period="quotaPeriod"
        />
      </div>
      <div v-if="usdQuota" class="va-usage__quota">
        <VaUsageMeter
          :segments="[{ label: 'Cost', used: usdQuota.used }]"
          :limit="usdQuota.limit"
          unit="USD"
          :period="quotaPeriod"
        />
      </div>
      <p v-if="!tokenQuota && !usdQuota" class="va-usage__hint">
        {{ t('console.usagePanel.noQuota') }}
      </p>

      <!-- 按模型成本分解 -->
      <div v-if="costByModel.length > 0" class="va-usage__breakdown">
        <VaBreakdownChart :items="costByModel" unit="USD" bar-scale="max" :max-rows="5" />
      </div>
      <div v-else class="va-console__rtab-empty">
        <p>{{ t('console.usagePanel.empty') }}</p>
      </div>
    </template>
  </div>
</template>

<style>
/* TASK-075 用量面板（左栏 footer 弹层宽度约束下的紧凑布局） */
.va-usage {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 10px 12px;
}
.va-usage__window {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.va-usage__hint {
  margin: 0;
  font-size: 11px;
  color: var(--va-text-muted, #6b7280);
}
.va-usage__loading {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.va-usage__session-cost {
  margin: 0 0 10px;
  padding: 6px 10px;
  border-radius: var(--va-radius-s, 8px);
  background: var(--va-bg-2, #f5f5f4);
  color: var(--va-ink-2, #43413c);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.va-usage__kpis {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}
.va-usage__kpi {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 8px 10px;
  border: 1px solid var(--va-border, #e5e7eb);
  border-radius: 8px;
  min-width: 0;
}
.va-usage__kpi-label {
  font-size: 11px;
  color: var(--va-text-muted, #6b7280);
}
.va-usage__kpi-value {
  font-size: 20px;
  font-weight: 600;
  line-height: 1.2;
}
.va-usage__kpi-sub {
  font-size: 10px;
  color: var(--va-text-muted, #6b7280);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.va-usage__quota {
  min-width: 0;
}
.va-usage__breakdown {
  min-width: 0;
}
</style>
