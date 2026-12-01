<script setup lang="ts">
import { computed, nextTick, watch } from "vue";
import { useRoute } from "vue-router";
import { categories, components } from "../../../../meta/components.mjs";
import { demoLoaders } from "./registry";
import ComponentCard from "./ComponentCard.vue";

const route = useRoute();

const category = computed(() => categories.find((c) => c.id === String(route.params.category)));
const items = computed(() =>
  category.value ? components.filter((c) => c.category === category.value!.label) : [],
);

/**
 * 支持 /c/<id>#<slug> 直接定位到某个组件卡片。
 *
 * demo 是异步组件（Suspense），上方卡片加载完会把目标往下顶——只滚一次会停在半截。
 * 这里在布局稳定前做几次"滚 + 等一帧"，直到目标位置连续两次一致（最多 ~1.2s）。
 */
async function settleScrollToHash(): Promise<void> {
  const slug = String(route.hash || "").replace(/^#/, "");
  if (!slug) return;
  let previous = Number.NaN;
  for (let i = 0; i < 10; i++) {
    await nextTick();
    const el = document.getElementById(slug);
    if (!el) return;
    el.scrollIntoView({ block: "start" });
    const top = el.getBoundingClientRect().top;
    if (Math.abs(top - 16) < 2 && Math.abs(top - previous) < 2) return;
    previous = top;
    await new Promise((resolve) => setTimeout(resolve, 120));
  }
}

watch(() => [route.fullPath, items.value.length], () => void settleScrollToHash(), { immediate: true });
</script>

<template>
  <section v-if="category" class="cat">
    <header class="cat__head">
      <h1>{{ category.label }}</h1>
      <p class="cat__hint">{{ category.hint }} · 共 {{ items.length }} 个条目</p>
    </header>

    <div class="cat__grid">
      <ComponentCard v-for="item in items" :key="item.slug" :item="item" :loader="demoLoaders[item.slug]" />
    </div>
  </section>

  <section v-else class="cat">
    <h1>分类不存在</h1>
    <p><RouterLink to="/">回到总览</RouterLink></p>
  </section>
</template>

<style scoped>
.cat__head {
  margin-bottom: 18px;
}

.cat__head h1 {
  margin: 0 0 4px;
  font-size: 22px;
}

.cat__hint {
  margin: 0;
  color: var(--va-muted, #6f6d66);
  font-size: var(--va-fs-sm, 12px);
}

.cat__grid {
  display: grid;
  gap: 16px;
}
</style>
