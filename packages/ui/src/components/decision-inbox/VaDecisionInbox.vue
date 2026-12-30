<script setup lang="ts">
import { VaButton } from "../button";
import type { Decision, DecisionAnswer, DecisionInboxProps } from "./types";
import { useDecisionInbox } from "./useDecisionInbox";
import { useVaCopy } from "../../locale";

const { t } = useVaCopy();

const props = defineProps<DecisionInboxProps>();
const emit = defineEmits<{ decide: [decision: Decision, answer: DecisionAnswer] }>();

const { states, answer, visible, pending } = useDecisionInbox(props);

function choose(d: Decision, which: DecisionAnswer) {
  if (answer(d, which)) emit("decide", d, which);
}
</script>

<template>
  <div class="va-dib" :data-empty="!visible.length || undefined">
    <p v-if="visible.length" class="va-dib__head" role="status">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
        <path d="M12 9v4M12 16.5h.01M10.3 3.9 2.8 17a2 2 0 0 0 1.7 3h15a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" />
      </svg>
      {{ pending.length ? t('decisionInbox.pending', { count: pending.length }) : t('decisionInbox.allDone') }}
    </p>

    <TransitionGroup v-else name="va-dib-fade" tag="div">
      <p key="empty" class="va-dib__empty va-fade-in">{{ t('decisionInbox.empty') }}</p>
    </TransitionGroup>

    <TransitionGroup name="va-dib" tag="div" class="va-dib__list">
      <article
        v-for="d in visible"
        :key="d.id"
        class="va-dib__item"
        :class="{ 'va-dib__item--folded': !states[d.id]?.open, 'va-dib__item--answered': states[d.id]?.answered }"
      >
        <button
          v-if="!states[d.id]?.open && !states[d.id]?.answered"
          class="va-dib__fold"
          type="button"
          @click="states[d.id]!.open = true"
        >
          <span class="va-dib__fold-title">{{ d.title }}</span>
          <span v-if="d.source" class="va-dib__source">{{ d.source }}</span>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
            <path d="m9.5 7 5 5-5 5" />
          </svg>
        </button>

        <template v-else>
          <h4 class="va-dib__title">{{ d.title }}</h4>
          <!-- 来源（工作区-会话）：独占一行与标题/详情左对齐，超长省略 -->
          <p v-if="d.source" class="va-dib__source">{{ d.source }}</p>
          <p v-if="d.detail" class="va-dib__detail">{{ d.detail }}</p>

          <div v-if="states[d.id]?.answered" class="va-dib__confirm" role="status">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true">
              <path d="M5.5 12.5l4 4L18.5 8" />
            </svg>
            {{ t('decisionInbox.chosen', { choice: states[d.id]?.answered === "primary" ? (d.primary ?? "") : (d.secondary ?? "") }) }}
          </div>
          <!-- 无按钮形态（primary/secondary 均缺省）：非决策型挂起（如 L2 表单待填写），detail 承载指引 -->
          <p v-else-if="!d.primary && !d.secondary && d.detail" class="va-dib__detail">{{ d.detail }}</p>
          <div v-else-if="d.primary || d.secondary" class="va-dib__actions">
            <VaButton variant="primary" class="va-dib__btn" v-if="d.primary" type="button" @click="choose(d, 'primary')">{{ d.primary }}</VaButton>
            <VaButton class="va-dib__btn" v-if="d.secondary" type="button" @click="choose(d, 'secondary')">{{ d.secondary }}</VaButton>
          </div>
        </template>
      </article>
    </TransitionGroup>
  </div>
</template>

<style src="./VaDecisionInbox.css"></style>
