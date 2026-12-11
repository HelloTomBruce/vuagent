<script setup lang="ts">
import { FolderClosed, Plus, Sparkles } from "@lucide/vue";
import type { EmptyHeroEvents, EmptyHeroProps } from "./types";
import { useVaCopy } from "../../locale";

const { t } = useVaCopy();

const props = withDefaults(defineProps<EmptyHeroProps>(), {
  workspaces: () => [],
  creating: false,
  title: undefined,
  description: undefined,
});

const emit = defineEmits<EmptyHeroEvents>();
</script>

<template>
  <!-- .va-enter-up（motion.css，180ms 上浮+fade）：空态 hero 挂载即一次性入场；
       reduced-motion 由 motion.css 媒体块降级为纯 fade。 -->
  <div class="va-hero va-enter-up">
    <div class="va-hero__badge" aria-hidden="true">
      <slot name="icon">
        <Sparkles :size="20" class="va-hero__icon" />
      </slot>
    </div>
    <h3 class="va-hero__title">{{ props.title ?? t('emptyHero.title') }}</h3>
    <p class="va-hero__desc">{{ props.description ?? t('emptyHero.description') }}</p>
    <div class="va-hero__cards">
      <button
        v-for="w in props.workspaces"
        :key="w.id"
        class="va-hero__card"
        type="button"
        :disabled="props.creating"
        :title="w.path || w.name"
        @click="emit('createSession', w.id)"
      >
        <FolderClosed :size="18" aria-hidden="true" />
        <span class="va-hero__card-name">{{ w.name }}</span>
        <span v-if="w.path" class="va-hero__card-path">{{ w.path }}</span>
      </button>
      <button class="va-hero__card va-hero__card--new" type="button" :disabled="props.creating" @click="emit('createWorkspace')">
        <Plus :size="18" aria-hidden="true" />
        <span class="va-hero__card-name">{{ t('emptyHero.newWorkspace') }}</span>
        <span class="va-hero__card-path">{{ t('emptyHero.newWorkspaceHint') }}</span>
      </button>
    </div>
  </div>
</template>

<style src="./VaEmptyHero.css"></style>
