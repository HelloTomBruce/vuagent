<script setup lang="ts">
import { Inbox } from "lucide-vue-next";
import { VaAgentInbox } from "@vuagent/ui";

export interface TaskInboxProps {
  dataset?: string;
  live?: boolean;
  repairEpoch?: number;
  tasks?: Array<{
    id: string;
    title: string;
    agent?: string;
    status: string;
    startedAt?: number;
    duration?: number;
    steps?: string[];
    error?: string;
  }>;
}

withDefaults(defineProps<TaskInboxProps>(), {
  dataset: "",
  live: false,
  repairEpoch: 0,
  tasks: () => [],
});
</script>

<template>
  <div class="inbox-card">
    <div class="inbox-card__head">
      <Inbox :size="15" />
      <div>
        <div class="inbox-card__title">
          后台任务收件箱<code v-if="dataset" class="inbox-card__code">{{ dataset }}</code>
          <span v-if="live" class="inbox-card__live"><span class="inbox-card__live-dot" />LIVE · 随任务推进演进</span>
        </div>
        <div class="inbox-card__meta">queued / running / waiting / done / error 一屏总览，行展开看步骤摘要——再次查询可看到进度变化</div>
      </div>
    </div>
    <VaAgentInbox :tasks="(tasks || []) as any" />
  </div>
</template>

<style scoped>
.inbox-card {
  border: 1px solid var(--gv-border);
  background: var(--va-card, #ffffff);
  border-radius: var(--va-radius-lg, 12px);
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin: 6px 0;
}
.inbox-card__head { display: flex; align-items: flex-start; gap: 8px; }
.inbox-card__head svg { color: var(--gv-accent); margin-top: 2px; }
.inbox-card__title { font-size: 13px; font-weight: 600; display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.inbox-card__code { font-size: 10px; padding: 1px 6px; border-radius: 4px; background: #f1f5f9; color: #475569; }
.inbox-card__live {
  display: inline-flex; align-items: center; gap: 4px;
  font-size: 9px; font-weight: 600; padding: 1px 7px; border-radius: 999px;
  background: #dcfce7; color: #15803d;
}
.inbox-card__live-dot {
  width: 5px; height: 5px; border-radius: 50%; background: #16a34a;
  animation: live-pulse 1.4s ease-in-out infinite;
}
@keyframes live-pulse { 50% { opacity: 0.3; } }
@media (prefers-reduced-motion: reduce) { .inbox-card__live-dot { animation: none; } }
.inbox-card__meta { font-size: 11px; color: var(--gv-muted); margin-top: 2px; }
</style>
