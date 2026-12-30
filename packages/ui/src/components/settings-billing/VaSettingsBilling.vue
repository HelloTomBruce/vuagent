<script setup lang="ts">
import { VaButton } from "../button";
import { computed, ref } from "vue";
import { useStagger } from "../../composables/useStagger";
import type { SettingsBillingEvents, SettingsBillingProps } from "./types";
import type { BillingPlan } from "./types";
import { useVaCopy } from "../../locale";

const { t } = useVaCopy();

const props = defineProps<SettingsBillingProps>();

const emit = defineEmits<SettingsBillingEvents>();

/* 设置导航（哨兵受控） */
const touched = ref(false);
const innerActive = ref(props.defaultActive ?? props.nav?.[0]?.id);
const activeId = computed(() =>
  props.active !== undefined || touched.value ? props.active : innerActive.value,
);

function pickNav(id: string) {
  touched.value = true;
  innerActive.value = id;
  emit("update:active", id);
}

/**
 * 套餐卡错峰（TASK-108）：统一消费 useStagger（animation-delay 轴，配合 .va-enter-*
 * 动画类使用；默认档位对齐 --va-stagger 40ms 步长、8 档钳制、reduced-motion 归零；
 * SSR 无 window 按正常分支输出，服务端与客户端首帧一致）。
 */
const { delayStyle } = useStagger();
</script>

<template>
  <div class="va-bill">
    <aside v-if="props.nav?.length" class="va-bill__nav" :aria-label="t('settingsBilling.navLabel')">
      <h3 v-if="props.title" class="va-bill__title">{{ props.title }}</h3>
      <button
        v-for="n in props.nav"
        :key="n.id"
        class="va-bill__item"
        type="button"
        :data-active="n.id === activeId"
        @click="pickNav(n.id)"
      >
        {{ n.label }}
        <span v-if="n.badge" class="va-bill__badge">{{ n.badge }}</span>
      </button>
    </aside>

    <main class="va-bill__main">
      <slot name="usage" />

      <section class="va-bill__plans" :aria-label="t('settingsBilling.plansLabel')">
        <h3 class="va-bill__section-title">{{ t('settingsBilling.plansTitle') }}</h3>
        <slot name="plans">
          <div v-if="props.plans?.length" class="va-bill__grid">
            <article
              v-for="(p, i) in props.plans"
              :key="p.id"
              class="va-bill__plan va-enter-up"
              :style="delayStyle(i)"
              :data-current="p.current ?? false"
              :data-recommended="p.recommended ?? false"
            >
              <header class="va-bill__plan-head">
                <span class="va-bill__plan-name">{{ p.name }}</span>
                <span v-if="p.recommended && !p.current" class="va-bill__flag">{{ t('settingsBilling.recommended') }}</span>
                <span v-if="p.current" class="va-bill__flag va-bill__flag--current">{{ t('settingsBilling.current') }}</span>
              </header>
              <strong class="va-bill__price">{{ p.price }}</strong>
              <ul class="va-bill__features">
                <li v-for="f in p.features" :key="f">{{ f }}</li>
              </ul>
              <VaButton class="va-bill__choose"
                :variant="p.current ? 'secondary' : 'accent'"
                type="button"
                :disabled="p.current"
                @click="emit('choosePlan', p as BillingPlan)"
              >{{ p.current ? t('settingsBilling.currentPlan') : t('settingsBilling.switchPlan') }}</VaButton>
            </article>
          </div>
        </slot>
      </section>

      <slot />
    </main>
  </div>
</template>

<style src="./VaSettingsBilling.css"></style>
