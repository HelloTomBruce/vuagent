<script setup lang="ts">
import { VaButton } from "../button";
import type { PricingPlansEvents, PricingPlansProps } from "./types";
import type { PricingTier } from "./types";
import { useVaCopy } from "../../locale";

/* 模板 v-for 迭代变量名为 t（tier），与之避开：本组件内文案函数命名为 copy */
const { t: copy } = useVaCopy();

const props = defineProps<PricingPlansProps>();

const emit = defineEmits<PricingPlansEvents>();
</script>

<template>
  <section class="va-price" :aria-label="copy('workspaceBlocks.pricingLabel')">
    <h3 v-if="props.title !== ''" class="va-price__title">{{ props.title ?? copy('workspaceBlocks.pricingTitle') }}</h3>
    <div class="va-price__grid">
      <article
        v-for="t in props.tiers"
        :key="t.id"
        class="va-price__tier va-enter-up"
        :data-recommended="t.recommended ?? false"
        :data-current="t.current ?? false"
      >
        <header class="va-price__head">
          <span class="va-price__name">{{ t.name }}</span>
          <span v-if="t.recommended && !t.current" class="va-price__flag">{{ copy('workspaceBlocks.recommended') }}</span>
          <span v-if="t.current" class="va-price__flag va-price__flag--current">{{ copy('workspaceBlocks.current') }}</span>
        </header>
        <p v-if="t.description" class="va-price__desc">{{ t.description }}</p>
        <p class="va-price__price">
          <strong>{{ t.price }}</strong>
          <span v-if="t.period" class="va-price__period">{{ t.period }}</span>
        </p>
        <ul class="va-price__features">
          <li v-for="f in t.features" :key="f">{{ f }}</li>
        </ul>
        <VaButton class="va-price__cta"
          :variant="t.current || t.recommended ? 'accent' : 'secondary'"
          type="button"
          :disabled="t.current"
          @click="emit('choose', t as PricingTier)"
        >{{ t.current ? copy('workspaceBlocks.inUse') : (t.ctaLabel ?? copy('workspaceBlocks.choose')) }}</VaButton>
      </article>
    </div>
  </section>
</template>

<style src="./VaPricingPlans.css"></style>
