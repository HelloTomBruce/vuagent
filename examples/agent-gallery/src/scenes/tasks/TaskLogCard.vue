<script setup lang="ts">
import { TerminalSquare } from "lucide-vue-next";
import { VaTerminalLog } from "@vuagent/ui";

export interface TaskLogProps {
  title?: string;
  verdict?: string;
  lines?: string[];
}

withDefaults(defineProps<TaskLogProps>(), {
  title: "terminal",
  verdict: "",
  lines: () => [],
});
</script>

<template>
  <div class="log-card">
    <div class="log-card__head">
      <TerminalSquare :size="15" />
      <div class="log-card__titlebox">
        <div class="log-card__title">实时日志跟踪<code v-if="verdict" class="log-card__verdict">{{ verdict }}</code></div>
        <div class="log-card__meta">ANSI 着色 · 贴底自动滚动 · 日志随任务真实推进持续增长，间隔数秒再查有新内容</div>
      </div>
    </div>
    <VaTerminalLog :title="title" :lines="(lines || []) as any" :max-lines="200" />
  </div>
</template>

<style scoped>
.log-card {
  border: 1px solid var(--gv-border);
  background: var(--va-card, #ffffff);
  border-radius: var(--va-radius-lg, 12px);
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin: 6px 0;
}
.log-card__head { display: flex; align-items: flex-start; gap: 8px; }
.log-card__head svg { color: var(--gv-accent); margin-top: 2px; }
.log-card__titlebox { flex: 1; min-width: 0; }
.log-card__title { font-size: 13px; font-weight: 600; display: flex; align-items: center; gap: 6px; }
.log-card__verdict {
  font-size: 10px; padding: 1px 7px; border-radius: 999px;
  background: #dcfce7; color: #15803d; font-family: var(--va-font-mono, monospace);
}
.log-card__meta { font-size: 11px; color: var(--gv-muted); margin-top: 2px; }
</style>
