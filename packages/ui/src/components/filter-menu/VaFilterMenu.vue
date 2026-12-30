<script setup lang="ts">
import { VaButton } from "../button";
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from "vue";
import type { FilterMenuEvents, FilterMenuProps, FilterValue } from "./types";
import { useVaCopy } from "../../locale";

const { t } = useVaCopy();

const props = defineProps<FilterMenuProps>();

const emit = defineEmits<FilterMenuEvents>();

/* 受控优先，哨兵回落 defaultValue */
const touched = ref(false);
const inner = ref<FilterValue>(props.defaultValue ?? {});
const value = computed<FilterValue>(() =>
  props.modelValue !== undefined || touched.value ? (props.modelValue ?? {}) : inner.value,
);

const open = ref(false);
const rootEl = useTemplateRef<HTMLElement>("root");
const panelEl = useTemplateRef<HTMLElement>("panel");
const resolvedAlign = ref<"left" | "right">(props.align ?? "right");
/** 上一次实测的面板宽度：缓存后开合可在渲染前同步定对齐，避免「先右后左」的一帧跳动 */
let lastPanelWidth = 0;
watch(
  () => props.align,
  (next) => {
    if (next) resolvedAlign.value = next;
  },
);

const activeCount = computed(() => {
  let n = 0;
  for (const g of props.groups) {
    const v = value.value[g.id];
    if (Array.isArray(v)) n += v.length;
    else if (v !== undefined && v !== "") n++;
  }
  return n;
});

function toggleCheckbox(groupId: string, opt: string) {
  const cur = Array.isArray(value.value[groupId]) ? ([...value.value[groupId]] as string[]) : [];
  const idx = cur.indexOf(opt);
  if (idx >= 0) cur.splice(idx, 1);
  else cur.push(opt);
  set(groupId, cur);
}

function setRadio(groupId: string, opt: string, current: string | string[] | undefined) {
  set(groupId, current === opt ? "" : opt);
}

function set(groupId: string, v: string[] | string) {
  const next = { ...value.value, [groupId]: v };
  touched.value = true;
  inner.value = next;
  emit("update:modelValue", next);
}

function clearAll() {
  touched.value = true;
  inner.value = {};
  emit("update:modelValue", {});
  emit("clear");
}

async function toggle() {
  open.value = !open.value;
  if (!open.value) return;
  if (props.align) {
    resolvedAlign.value = props.align;
    return;
  }
  if (typeof window === "undefined") return;
  const triggerRight = rootEl.value?.getBoundingClientRect().right ?? 0;
  // 已有实测宽度：渲染前同步定对齐（无翻转帧）；首开才需要等面板进 DOM 实测
  if (lastPanelWidth > 0) {
    resolvedAlign.value = triggerRight - lastPanelWidth < 8 ? "left" : "right";
    return;
  }
  await nextTick();
  lastPanelWidth = panelEl.value?.offsetWidth || 240;
  resolvedAlign.value = triggerRight - lastPanelWidth < 8 ? "left" : "right";
}

const onDocMousedown = (e: MouseEvent) => {
  if (open.value && rootEl.value && !rootEl.value.contains(e.target as Node)) open.value = false;
};
onMounted(() => {
  if (typeof document !== "undefined") document.addEventListener("mousedown", onDocMousedown);
});
onBeforeUnmount(() => {
  if (typeof document !== "undefined") document.removeEventListener("mousedown", onDocMousedown);
});

const checked = (groupId: string, opt: string) => {
  const v = value.value[groupId];
  return Array.isArray(v) ? v.includes(opt) : v === opt;
};
</script>

<template>
  <div ref="root" class="va-fm">
    <button
      class="va-fm__trigger"
      type="button"
      :aria-expanded="open"
      aria-haspopup="true"
      @click="toggle"
      @keydown.escape.prevent="open = false"
    >
      {{ props.triggerLabel ?? t('filterMenu.trigger') }}
      <span v-if="activeCount" class="va-fm__count">{{ activeCount }}</span>
    </button>

    <Transition name="va-fm-pop">
      <div v-if="open" ref="panel" class="va-fm__panel" :data-align="resolvedAlign" role="group" :aria-label="props.triggerLabel ?? t('filterMenu.trigger')">
      <section v-for="g in props.groups" :key="g.id" class="va-fm__group">
        <h4 class="va-fm__label">{{ g.label }}</h4>
        <div class="va-fm__opts">
          <label v-for="opt in g.options" :key="opt.value" class="va-fm__opt">
            <input
              class="va-fm__box"
              :type="g.type === 'radio' ? 'radio' : 'checkbox'"
              :name="`va-fm-${g.id}`"
              :checked="checked(g.id, opt.value)"
              @change="g.type === 'radio' ? setRadio(g.id, opt.value, value[g.id]) : toggleCheckbox(g.id, opt.value)"
            >
            <span>{{ opt.label }}</span>
          </label>
        </div>
      </section>
      <footer class="va-fm__foot">
        <VaButton variant="ghost" size="sm" class="va-fm__clear" type="button" :disabled="!activeCount" @click="clearAll">{{ t('filterMenu.clearAll') }}</VaButton>
      </footer>
    </div>
    </Transition>
  </div>
</template>

<style src="./VaFilterMenu.css"></style>
