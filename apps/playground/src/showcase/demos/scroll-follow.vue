<script setup lang="ts">
import { ref } from "vue";
import { VaButton, VaScrollFollow } from "@vuagent/ui";

const lines = ref<string[]>(
  Array.from({ length: 12 }, (_, i) => `第 ${i + 1} 行输出：pnpm test --filter @vuagent/ui`),
);

/** 钉底状态经 update:pinned 回传（宿主「回到底部」按钮的显隐依据） */
const pinned = ref(true);

/** 编程回底：暴露面契约（无需关心容器内部实现） */
const followRef = ref<{
  scrollToBottom: (options?: { force?: boolean }) => void;
} | null>(null);

function append() {
  lines.value.push(`第 ${lines.value.length + 1} 行输出：追加内容（钉底态下应自动跟随）`);
}
</script>

<template>
  <div class="wrap">
    <VaScrollFollow
      ref="followRef"
      class="demo-scroll"
      :max-height="220"
      :threshold="32"
      @update:pinned="pinned = $event"
    >
      <p v-for="(line, i) in lines" :key="i" class="demo-line">{{ line }}</p>
    </VaScrollFollow>

    <div class="bar">
      <VaButton size="sm" @click="append">追加一行</VaButton>
      <span class="hint">{{ pinned ? "钉底中（自动跟随）" : "已上翻（暂停跟随）" }}</span>
      <VaButton size="sm" variant="ghost" @click="followRef?.scrollToBottom({ force: true })">
        回到底部
      </VaButton>
    </div>
  </div>
</template>

<style scoped>
.wrap { display: grid; gap: 10px; }
.demo-scroll { border: 1px solid var(--va-edge, rgba(26, 25, 23, 0.12)); border-radius: var(--va-radius-s, 8px); padding: 10px; }
.demo-line { margin: 0 0 6px; font: 12px/1.6 var(--va-font-mono, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace); color: var(--va-muted, #6f6d66); }
.bar { display: flex; align-items: center; gap: 10px; }
.hint { font-size: 12px; color: var(--va-muted, #6f6d66); }
</style>
