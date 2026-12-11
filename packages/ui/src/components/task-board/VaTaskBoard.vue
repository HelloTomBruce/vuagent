<script setup lang="ts">
import { computed, ref, useTemplateRef, watch } from "vue";
import { useFlipList } from "../../composables/useFlipList";
import type { TaskBoardEvents, TaskBoardProps } from "./types";
import type { BoardTask } from "./types";
import { useVaCopy } from "../../locale";

const { t } = useVaCopy();

const props = defineProps<TaskBoardProps>();

const emit = defineEmits<TaskBoardEvents>();

const boardEl = useTemplateRef<HTMLElement>("board");
const { capture, play } = useFlipList(boardEl);

watch(
  () => props.tasks.map((t) => `${t.id}:${t.columnId}`).join("|"),
  () => capture(),
  { flush: "pre" },
);
watch(
  () => props.tasks.map((t) => `${t.id}:${t.columnId}`).join("|"),
  () => {
    void play();
  },
  { flush: "post" },
);

const touched = ref(false);
const inner = ref<string | undefined>(props.defaultSelected);
const selectedId = computed(() =>
  props.selected !== undefined || touched.value ? props.selected : inner.value,
);

const byColumn = (colId: string) => props.tasks.filter((t) => t.columnId === colId);

function open(task: BoardTask) {
  touched.value = true;
  inner.value = task.id;
  emit("update:selected", task.id);
  emit("open", task);
}
</script>

<template>
  <div ref="board" class="va-board" role="list" :aria-label="t('taskBoard.label')">
    <section v-for="col in props.columns" :key="col.id" class="va-board__col" :aria-label="col.title">
      <header class="va-board__col-head">
        <span class="va-board__col-title">{{ col.title }}</span>
        <span class="va-board__count">{{ col.hint ?? byColumn(col.id).length }}</span>
      </header>
      <div class="va-board__cards">
        <p v-if="!byColumn(col.id).length" class="va-board__none">{{ t('taskBoard.empty') }}</p>
        <button
          v-for="task in byColumn(col.id)"
          :key="task.id"
          :data-flip-key="task.id"
          class="va-board__card"
          type="button"
          :data-selected="task.id === selectedId"
          @click="open(task)"
        >
          <span class="va-board__card-title">{{ task.title }}</span>
          <span class="va-board__card-foot">
            <span v-if="task.priority" class="va-board__prio" :data-priority="task.priority" :aria-label="t('taskBoard.priority', { priority: task.priority })" />
            <span v-if="task.meta" class="va-board__meta">{{ task.meta }}</span>
            <span v-if="task.assignee" class="va-board__assignee" :aria-label="t('taskBoard.assignee', { name: task.assignee })">{{ task.assignee.slice(0, 1) }}</span>
          </span>
        </button>
      </div>
    </section>
  </div>
</template>

<style src="./VaTaskBoard.css"></style>
