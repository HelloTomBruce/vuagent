<script setup lang="ts">
import { VaButton } from "../button";
import { useTemplateRef, computed } from "vue";
import { Calendar } from "@lucide/vue";
import type { DateRangePickerEvents, DateRangePickerProps } from "./types";
import { useDateRange } from "./useDateRange";
import { useVaCopy } from "../../locale";

const { t } = useVaCopy();

const props = defineProps<DateRangePickerProps>();

const emit = defineEmits<DateRangePickerEvents>();

const rootEl = useTemplateRef<HTMLElement>("root");

const emitter = {
  start: (v: number) => emit("update:start", v),
  end: (v: number) => emit("update:end", v),
  change: (r: { start: number; end: number }) => emit("change", r),
};

const {
  open,
  presets,
  leftGrid,
  rightGrid,
  monthLabel,
  summary,
  shiftMonth,
  onPick,
  applyPreset,
  hoverTs,
  cellState,
} = useDateRange(props, rootEl);

/** 周标题（周一起始）；目录值以英文逗号分隔的 7 段缩写 */
const WEEKDAYS = computed(() => t("dateRangePicker.weekdays").split(","));
const today = new Date();
const todayTs = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
</script>

<template>
  <div ref="root" class="va-drp">
    <button
      class="va-drp__trigger"
      type="button"
      :aria-expanded="open"
      aria-haspopup="dialog"
      @click="open = !open"
    >
      <Calendar :size="14" aria-hidden="true" />
      <span>{{ summary }}</span>
    </button>

    <div v-if="open" class="va-drp__panel" role="dialog" :aria-label="t('dateRangePicker.placeholder')">
      <div class="va-drp__presets">
        <VaButton size="sm" class="va-drp__preset"
          v-for="p in presets"
          :key="p.id"
         
          type="button"
          @click="applyPreset(p, emitter)"
        >{{ p.label }}</VaButton>
      </div>

      <div class="va-drp__calendars">
        <div class="va-drp__cal">
          <header class="va-drp__month">
            <button class="va-drp__nav" type="button" :aria-label="t('dateRangePicker.prevMonth')" @click="shiftMonth(-1)">‹</button>
            <span>{{ monthLabel(0) }}</span>
          </header>
          <div class="va-drp__grid" role="grid" :aria-label="monthLabel(0)">
            <span v-for="w in WEEKDAYS" :key="w" class="va-drp__wd" aria-hidden="true">{{ w }}</span>
            <button
              v-for="c in leftGrid"
              :key="c.ts"
              class="va-drp__day"
              type="button"
              :data-state="cellState(c.ts)"
              :data-out="!c.inMonth"
              :data-today="c.ts === todayTs"
              :aria-label="new Date(c.ts).toLocaleDateString()"
              @click="onPick(c.ts, emitter)"
              @mouseenter="hoverTs = c.ts"
              @mouseleave="hoverTs = null"
            >{{ c.day }}</button>
          </div>
        </div>

        <div v-if="props.months !== 1" class="va-drp__cal">
          <header class="va-drp__month">
            <span>{{ monthLabel(1) }}</span>
            <button class="va-drp__nav" type="button" :aria-label="t('dateRangePicker.nextMonth')" @click="shiftMonth(1)">›</button>
          </header>
          <div class="va-drp__grid" role="grid" :aria-label="monthLabel(1)">
            <span v-for="w in WEEKDAYS" :key="w" class="va-drp__wd" aria-hidden="true">{{ w }}</span>
            <button
              v-for="c in rightGrid"
              :key="c.ts"
              class="va-drp__day"
              type="button"
              :data-state="cellState(c.ts)"
              :data-out="!c.inMonth"
              :data-today="c.ts === todayTs"
              :aria-label="new Date(c.ts).toLocaleDateString()"
              @click="onPick(c.ts, emitter)"
              @mouseenter="hoverTs = c.ts"
              @mouseleave="hoverTs = null"
            >{{ c.day }}</button>
          </div>
        </div>
      </div>

      <footer class="va-drp__foot">
        <span class="va-drp__hint">{{ t('dateRangePicker.hint') }}</span>
        <button
          class="va-drp__clear"
          type="button"
          @click="emitter.start(Date.now()); emitter.end(Date.now()); open = false"
        >{{ t('dateRangePicker.jumpToToday') }}</button>
      </footer>
    </div>
  </div>
</template>

<style src="./VaDateRangePicker.css"></style>
