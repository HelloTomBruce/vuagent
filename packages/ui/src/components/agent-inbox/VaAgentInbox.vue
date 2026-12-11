<script setup lang="ts">
import type { AgentInboxProps, AgentTask, AgentTaskStatus } from "./types";
import { useAgentInbox } from "./useAgentInbox";
import { formatMs } from "../../utils/format";
import { useVaCopy } from "../../locale";

const { t } = useVaCopy();

const props = defineProps<AgentInboxProps>();

const emit = defineEmits<{
  open: [task: AgentTask];
  retry: [task: AgentTask];
  cancel: [task: AgentTask];
}>();

const { filter, tabs, counts, visible, elapsedOf, expandedId, toggle } = useAgentInbox(props);

/** 状态标签（组件内走 t()；types.ts 的 AGENT_STATUS_LABEL 为公开导出，保留兼容） */
const statusLabel = (status: AgentTaskStatus) =>
  ({
    queued: t("agentInbox.statusQueued"),
    running: t("agentInbox.statusRunning"),
    waiting: t("agentInbox.statusWaiting"),
    done: t("agentInbox.statusDone"),
    error: t("agentInbox.statusError"),
  })[status];
</script>

<template>
  <div class="va-inb" role="list">
    <div class="va-inb__tabs" role="tablist" :aria-label="t('agentInbox.filterLabel')">
      <button
        v-for="tab in tabs"
        :key="tab.key"
        class="va-inb__tab"
        :class="{ 'va-inb__tab--on': filter === tab.key }"
        type="button"
        role="tab"
        :aria-selected="filter === tab.key"
        @click="filter = tab.key"
      >
        {{ tab.label }}
        <span class="va-inb__count">{{ counts[tab.key] }}</span>
      </button>
    </div>

    <TransitionGroup tag="div" class="va-inb__list" name="va-inb">
      <article
        v-for="task in visible"
        :key="task.id"
        class="va-inb__row"
        role="listitem"
        :class="{ 'va-inb__row--open': expandedId === task.id }"
        :data-status="task.status"
      >
        <button class="va-inb__main" type="button" :aria-expanded="expandedId === task.id" @click="toggle(task)">
          <span class="va-inb__dot" aria-hidden="true" />
          <span class="va-inb__text">
            <span class="va-inb__title">{{ task.title }}</span>
            <span class="va-inb__sub">
              <span v-if="task.agent" class="va-inb__agent">{{ task.agent }}</span>
              <span class="va-inb__status">{{ statusLabel(task.status) }}</span>
              <span v-if="elapsedOf(task) !== undefined" class="va-inb__time">{{ formatMs(elapsedOf(task)!) }}</span>
            </span>
          </span>
          <svg class="va-inb__chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
            <path d="m9.5 7 5 5-5 5" />
          </svg>
        </button>

        <div v-if="expandedId === task.id" class="va-inb__detail">
          <p v-if="task.error" class="va-inb__error">{{ task.error }}</p>
          <ol v-if="task.steps?.length" class="va-inb__steps">
            <li v-for="(s, i) in task.steps" :key="i">{{ s }}</li>
          </ol>
          <div class="va-inb__actions">
            <button class="va-inb__act" type="button" @click="emit('open', task)">{{ t("agentInbox.open") }}</button>
            <button v-if="task.status === 'error' || task.status === 'done'" class="va-inb__act" type="button" @click="emit('retry', task)">{{ t("agentInbox.retry") }}</button>
            <button
              v-if="task.status === 'queued' || task.status === 'running' || task.status === 'waiting'"
              class="va-inb__act va-inb__act--danger"
              type="button"
              @click="emit('cancel', task)"
            >{{ t("agentInbox.cancel") }}</button>
          </div>
        </div>
      </article>
    </TransitionGroup>

    <p v-if="!visible.length" class="va-inb__empty va-fade-in">{{ t("agentInbox.empty") }}</p>
  </div>
</template>

<style src="./VaAgentInbox.css"></style>
