<script setup lang="ts">
import { ref } from "vue";
import { VaButton, useStickToBottom } from "@vuagent/ui";

const el = ref<HTMLElement | null>(null);
const lines = ref<string[]>(Array.from({ length: 12 }, (_, i) => `第 ${i + 1} 行历史内容`));
const { isPinned, onScroll, scrollToBottom } = useStickToBottom(el);

function append() {
  lines.value.push(`流式新增第 ${lines.value.length + 1} 行`);
  scrollToBottom();
}
</script>

<template>
  <div class="col">
    <div ref="el" class="box" @scroll.passive="onScroll">
      <p v-for="(line, i) in lines" :key="i">{{ line }}</p>
    </div>
    <div class="row">
      <span class="state">贴底：{{ isPinned ? "是（自动跟随）" : "否（已上翻）" }}</span>
      <VaButton size="sm" variant="secondary" @click="append">追加一行</VaButton>
      <VaButton size="sm" variant="ghost" @click="scrollToBottom({ force: true })">强制回底</VaButton>
    </div>
  </div>
</template>

<style scoped>
.col { display: grid; gap: 10px; }
.box { height: 160px; overflow-y: auto; padding: 10px 12px; border-radius: var(--va-radius-s, 8px); border: 1px solid var(--va-edge, rgba(26, 25, 23, 0.12)); background: var(--va-card, #fff); font-size: 12.5px; }
.box p { margin: 0 0 6px; }
.row { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
.state { font-size: 12px; color: var(--va-muted, #6f6d66); }
</style>
