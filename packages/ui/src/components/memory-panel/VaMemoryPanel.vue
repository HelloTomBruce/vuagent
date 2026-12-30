<script setup lang="ts">
import { VaButton } from "../button";
import type { MemoryItem, MemoryPanelProps } from "./types";
import { useMemoryPanel } from "./useMemoryPanel";
import { useVaCopy } from "../../locale";

const { t } = useVaCopy();

const props = withDefaults(defineProps<MemoryPanelProps>(), {
  title: undefined,
  undoMs: 6000,
});

const enabled = defineModel<boolean>("enabled", { default: true });

const emit = defineEmits<{
  edit: [id: string, text: string];
  pause: [id: string, paused: boolean];
  forget: [id: string];
  restore: [items: MemoryItem[]];
}>();

const {
  filter,
  categories,
  visible,
  editingId,
  draft,
  startEdit,
  saveEdit,
  tray,
  forget,
  undoForget,
  togglePause,
} = useMemoryPanel(props, {
  edit: (id, text) => emit("edit", id, text),
  pause: (id, paused) => emit("pause", id, paused),
  forget: (id) => emit("forget", id),
  restore: (items) => emit("restore", items),
});
</script>

<template>
  <div class="va-mem" :data-off="!enabled || undefined">
    <header class="va-mem__head">
      <h4 class="va-mem__title">{{ props.title ?? t('memoryPanel.title') }}</h4>
      <button
        class="va-mem__switch"
        type="button"
        role="switch"
        :aria-checked="enabled"
        :aria-label="enabled ? t('memoryPanel.disable') : t('memoryPanel.enable')"
        @click="enabled = !enabled"
      >
        <span class="va-mem__knob" />
      </button>
    </header>

    <template v-if="enabled">
      <div v-if="props.memories.length" class="va-mem__filters" role="tablist" :aria-label="t('memoryPanel.filterLabel')">
        <button
          class="va-mem__chip"
          :class="{ 'va-mem__chip--on': filter === '__all' }"
          type="button"
          role="tab"
          :aria-selected="filter === '__all'"
          @click="filter = '__all'"
        >{{ t('memoryPanel.all') }} {{ props.memories.length }}</button>
        <button
          class="va-mem__chip"
          :class="{ 'va-mem__chip--on': filter === '__paused' }"
          type="button"
          role="tab"
          :aria-selected="filter === '__paused'"
          @click="filter = '__paused'"
        >{{ t('memoryPanel.paused') }} {{ props.memories.filter((m) => m.paused).length }}</button>
        <button
          v-for="[cat, n] in categories"
          :key="cat"
          class="va-mem__chip"
          :class="{ 'va-mem__chip--on': filter === cat }"
          type="button"
          role="tab"
          :aria-selected="filter === cat"
          @click="filter = cat"
        >{{ cat }} {{ n }}</button>
      </div>

      <TransitionGroup tag="ul" class="va-mem__list" name="va-mem">
        <li v-for="m in visible" :key="m.id" class="va-mem__row" :data-paused="m.paused || undefined">
          <span class="va-mem__cat">{{ m.category }}</span>

          <input
            v-if="editingId === m.id"
            v-model="draft"
            class="va-mem__input"
            type="text"
            @keydown.enter="saveEdit(m)"
            @keydown.esc="editingId = null"
            @blur="saveEdit(m)"
          />
          <button v-else class="va-mem__text" type="button" :title="t('memoryPanel.editHint')" @click="startEdit(m)">{{ m.text }}</button>

          <span class="va-mem__ops">
            <VaButton variant="ghost" class="va-mem__op"
             
              type="button"
              :aria-label="m.paused ? t('memoryPanel.resume') : t('memoryPanel.pause')"
              :data-on="m.paused || undefined"
              @click="togglePause(m)"
            >{{ m.paused ? "▶" : "⏸" }}</VaButton>
            <VaButton variant="ghost" class="va-mem__op va-mem__op--danger" type="button" :aria-label="t('memoryPanel.forget')" @click="forget(m)">✕</VaButton>
          </span>
        </li>
      </TransitionGroup>

      <p v-if="!visible.length" class="va-mem__empty va-fade-in">{{ t('memoryPanel.empty') }}</p>

      <Transition name="va-mem-tray">
        <div v-if="tray.length" class="va-mem__tray" role="status">
          <span>{{ t('memoryPanel.forgotten', { count: tray.length }) }}</span>
          <button class="va-mem__undo" type="button" @click="undoForget">{{ t('memoryPanel.undo') }}</button>
        </div>
      </Transition>
    </template>

    <p v-else class="va-mem__off-hint">{{ t('memoryPanel.offHint') }}</p>
  </div>
</template>

<style src="./VaMemoryPanel.css"></style>
