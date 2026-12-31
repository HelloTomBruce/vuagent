<script setup lang="ts">
/**
 * VaTransfer 穿梭选择框（对齐成熟 Transfer 交互范式，树形选项组织）：
 * - 左栏 = 可选集（全集 − 已选），右栏 = 已选；
 * - 面板内勾选（父节点三态/子节点复选）只产生「待移动」批量集，不直接改选中集；
 * - 中间 »/« 按钮执行移动（左勾选 → 右，右勾选 → 左），移动后清空勾选；
 * - 树形：group 聚合为父节点（三态勾选 = 整组勾选，▸ 展开/折叠），子节点单项勾选；
 * - 左栏搜索过滤。纯受控：选中集由 modelValue 持有。
 */
import { computed, ref } from "vue";
import { VaButton } from "../button";
import type { SelectOption } from "../select";
import type { TransferProps } from "./types";
import { useVaCopy } from "../../locale";

const props = withDefaults(defineProps<TransferProps>(), {
  disabled: false,
  searchable: true,
  sourceTitle: undefined,
  targetTitle: undefined,
  options: () => [],
  modelValue: () => [],
});
const emit = defineEmits<{ "update:modelValue": [value: string[]] }>();

const { t } = useVaCopy();

const keyword = ref("");
const sourceChecked = ref<Set<string>>(new Set());
const targetChecked = ref<Set<string>>(new Set());
const collapsed = ref<Set<string>>(new Set());

const selectedSet = computed(() => new Set(props.modelValue));

function matchesKeyword(o: SelectOption): boolean {
  return !keyword.value || o.label.toLowerCase().includes(keyword.value.toLowerCase());
}

interface TransferGroup {
  group: string | null;
  options: SelectOption[];
  allChecked: boolean;
  someChecked: boolean;
}

/** 面板树：给定面板可见的选项按 group 聚合 + 勾选三态（checkedSet 为该面板的待移动集） */
function buildGroups(options: SelectOption[], checkedSet: Set<string>): TransferGroup[] {
  const order: Array<string | null> = [];
  const map = new Map<string | null, SelectOption[]>();
  for (const o of options) {
    const g = o.group ?? null;
    if (!map.has(g)) {
      map.set(g, []);
      order.push(g);
    }
    map.get(g)!.push(o);
  }
  return order.map((g) => {
    const items = map.get(g)!;
    const checkedCount = items.filter((o) => checkedSet.has(o.value)).length;
    return {
      group: g,
      options: items,
      allChecked: checkedCount === items.length && items.length > 0,
      someChecked: checkedCount > 0 && checkedCount < items.length,
    };
  });
}

const sourceOptions = computed(() => props.options.filter((o) => !selectedSet.value.has(o.value) && matchesKeyword(o)));
const targetOptions = computed(() =>
  props.modelValue.map((v) => props.options.find((o) => o.value === v)).filter((o): o is SelectOption => Boolean(o))
);
const sourceGroups = computed(() => buildGroups(sourceOptions.value, sourceChecked.value));
const targetGroups = computed(() => buildGroups(targetOptions.value, targetChecked.value));

function toggleCheck(side: "source" | "target", value: string): void {
  if (props.disabled) return;
  const set = side === "source" ? sourceChecked.value : targetChecked.value;
  if (set.has(value)) set.delete(value);
  else set.add(value);
  if (side === "source") sourceChecked.value = new Set(set);
  else targetChecked.value = new Set(set);
}

/** 父节点三态：全勾 → 全取消；未勾/部分 → 全勾（整组批量勾选） */
function toggleGroupCheck(side: "source" | "target", g: TransferGroup): void {
  if (props.disabled) return;
  const values = g.options.map((o) => o.value);
  const set = side === "source" ? sourceChecked.value : targetChecked.value;
  const next = g.allChecked ? new Set([...set].filter((v) => !values.includes(v))) : new Set([...set, ...values]);
  if (side === "source") sourceChecked.value = next;
  else targetChecked.value = next;
}

function move(from: "source" | "target"): void {
  if (props.disabled) return;
  const checked = from === "source" ? sourceChecked.value : targetChecked.value;
  if (checked.size === 0) return;
  const values = [...checked];
  const next =
    from === "source"
      ? [...props.modelValue, ...values.filter((v) => !selectedSet.value.has(v))]
      : props.modelValue.filter((v) => !values.includes(v));
  sourceChecked.value = new Set();
  targetChecked.value = new Set();
  emit("update:modelValue", next);
}

function isCollapsed(group: string | null): boolean {
  return collapsed.value.has(group ?? "__ungrouped__");
}
function toggleCollapse(group: string | null): void {
  const key = group ?? "__ungrouped__";
  if (collapsed.value.has(key)) collapsed.value.delete(key);
  else collapsed.value.add(key);
  collapsed.value = new Set(collapsed.value);
}
</script>

<template>
  <div class="va-transfer" :class="{ 'va-transfer--disabled': disabled }">
    <!-- 左栏：可选集 -->
    <div class="va-transfer__panel">
      <div class="va-transfer__head">
        <span class="va-transfer__title">{{ sourceTitle ?? t("transfer.sourceTitle") }}</span>
        <span class="va-transfer__count">{{ sourceChecked.size }}/{{ sourceOptions.length }}</span>
      </div>
      <input
        v-if="searchable"
        v-model="keyword"
        class="va-transfer__search"
        type="text"
        :placeholder="t('transfer.searchPlaceholder')"
        :disabled="disabled"
      />
      <ul class="va-transfer__tree" role="tree" :aria-label="t('transfer.sourceTitle')" aria-multiselectable="true">
        <li v-for="g in sourceGroups" :key="g.group ?? '__ungrouped__'" class="va-transfer__group" role="treeitem" :aria-expanded="!isCollapsed(g.group)">
          <div v-if="g.group !== null" class="va-transfer__node va-transfer__node--parent">
            <button
              type="button"
              class="va-transfer__chevron"
              :class="{ 'va-transfer__chevron--open': !isCollapsed(g.group) }"
              :aria-label="isCollapsed(g.group) ? t('transfer.expand') : t('transfer.collapse')"
              :disabled="disabled"
              tabindex="-1"
              @click="toggleCollapse(g.group)"
            >
              ▸
            </button>
            <input
              type="checkbox"
              class="va-transfer__checkbox"
              :checked="g.allChecked"
              :indeterminate="g.someChecked"
              :disabled="disabled"
              :aria-label="g.group"
              @change="toggleGroupCheck('source', g)"
            />
            <span class="va-transfer__group-name">{{ g.group }}</span>
          </div>
          <ul v-show="g.group === null || !isCollapsed(g.group)" class="va-transfer__children" role="group">
            <li
              v-for="opt in g.options"
              :key="opt.value"
              class="va-transfer__node va-transfer__node--child"
            >
              <label class="va-transfer__label">
                <input
                  type="checkbox"
                  class="va-transfer__checkbox"
                  :checked="sourceChecked.has(opt.value)"
                  :disabled="disabled"
                  :aria-label="opt.label"
                  @change="toggleCheck('source', opt.value)"
                />
                <span class="va-transfer__label-text">{{ opt.label }}</span>
              </label>
            </li>
          </ul>
        </li>
        <li v-if="sourceOptions.length === 0" class="va-transfer__empty">{{ t("transfer.empty") }}</li>
      </ul>
    </div>

    <!-- 中间移动按钮（VaButton ghost：图标型中性动作，与其余组件库按钮同源） -->
    <div class="va-transfer__mid">
      <VaButton
        variant="ghost"
        size="sm"
        :disabled="disabled || sourceChecked.size === 0"
        :aria-label="t('transfer.moveToTarget')"
        @click="move('source')"
      >
        »
      </VaButton>
      <VaButton
        variant="ghost"
        size="sm"
        :disabled="disabled || targetChecked.size === 0"
        :aria-label="t('transfer.moveToSource')"
        @click="move('target')"
      >
        «
      </VaButton>
    </div>

    <!-- 右栏：已选集 -->
    <div class="va-transfer__panel">
      <div class="va-transfer__head">
        <span class="va-transfer__title">{{ targetTitle ?? t("transfer.targetTitle") }}</span>
        <span class="va-transfer__count">{{ targetChecked.size }}/{{ targetOptions.length }}</span>
      </div>
      <ul class="va-transfer__tree" role="tree" :aria-label="t('transfer.targetTitle')" aria-multiselectable="true">
        <li v-for="g in targetGroups" :key="g.group ?? '__ungrouped__'" class="va-transfer__group" role="treeitem" :aria-expanded="!isCollapsed(g.group)">
          <div v-if="g.group !== null" class="va-transfer__node va-transfer__node--parent">
            <button
              type="button"
              class="va-transfer__chevron"
              :class="{ 'va-transfer__chevron--open': !isCollapsed(g.group) }"
              :aria-label="isCollapsed(g.group) ? t('transfer.expand') : t('transfer.collapse')"
              :disabled="disabled"
              tabindex="-1"
              @click="toggleCollapse(g.group)"
            >
              ▸
            </button>
            <input
              type="checkbox"
              class="va-transfer__checkbox"
              :checked="g.allChecked"
              :indeterminate="g.someChecked"
              :disabled="disabled"
              :aria-label="g.group"
              @change="toggleGroupCheck('target', g)"
            />
            <span class="va-transfer__group-name">{{ g.group }}</span>
          </div>
          <ul v-show="g.group === null || !isCollapsed(g.group)" class="va-transfer__children" role="group">
            <li
              v-for="opt in g.options"
              :key="opt.value"
              class="va-transfer__node va-transfer__node--child"
            >
              <label class="va-transfer__label">
                <input
                  type="checkbox"
                  class="va-transfer__checkbox"
                  :checked="targetChecked.has(opt.value)"
                  :disabled="disabled"
                  :aria-label="opt.label"
                  @change="toggleCheck('target', opt.value)"
                />
                <span class="va-transfer__label-text">{{ opt.label }}</span>
              </label>
            </li>
          </ul>
        </li>
        <li v-if="targetOptions.length === 0" class="va-transfer__empty">{{ t("transfer.empty") }}</li>
      </ul>
    </div>
  </div>
</template>

<style src="./VaTransfer.css"></style>
