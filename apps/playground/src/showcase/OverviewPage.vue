<script setup lang="ts">
import { computed, ref } from "vue";
import { categories, components } from "../../../../meta/components.mjs";
import { hooks } from "../../../../meta/hooks.mjs";
import { demoLoaders } from "./registry";

const q = ref("");

const catIdOf = (label: string): string => categories.find((c) => c.label === label)?.id ?? "";
const countOf = (label: string): number => components.filter((c) => c.category === label).length;
const demoNames = Object.keys(demoLoaders);

const results = computed(() => {
  const k = q.value.trim().toLowerCase();
  if (!k) return [];
  return components
    .filter((c) => [c.title, c.slug, c.desc, ...c.components].join(" ").toLowerCase().includes(k))
    .slice(0, 40);
});
</script>

<template>
  <section class="ov">
    <header class="ov__hero">
      <h1>组件展示</h1>
      <p class="ov__lead">
        {{ components.length }} 个组件 · {{ categories.length }} 个分类 · {{ hooks.length }} 个 hooks ·
        demo 覆盖 {{ demoNames.length }}/{{ components.length }}
      </p>
      <input v-model="q" class="ov__search" type="search" placeholder="搜索组件名 / 描述 / VaXxx…" />
    </header>

    <div v-if="q" class="ov__results">
      <p v-if="!results.length" class="ov__empty">没有匹配的组件</p>
      <RouterLink
        v-for="c in results"
        :key="c.slug"
        class="ov__hit"
        :to="`/c/${catIdOf(c.category)}#${c.slug}`"
      >
        <strong>{{ c.title }}</strong>
        <code>{{ c.components.join(" · ") }}</code>
        <span class="ov__hit-cat">{{ c.category }}</span>
      </RouterLink>
    </div>

    <div v-else class="ov__grid">
      <RouterLink v-for="cat in categories" :key="cat.id" class="ov__card" :to="`/c/${cat.id}`">
        <h2>{{ cat.label }}<span class="ov__count">{{ countOf(cat.label) }}</span></h2>
        <p>{{ cat.hint }}</p>
      </RouterLink>
    </div>
  </section>
</template>

<style scoped>
.ov__hero {
  margin-bottom: 22px;
}

.ov__hero h1 {
  margin: 0 0 6px;
  font-size: 26px;
}

.ov__lead {
  margin: 0 0 14px;
  color: var(--va-muted, #6f6d66);
  font-size: var(--va-fs-sm, 12px);
}

.ov__search {
  width: 100%;
  max-width: 420px;
  padding: 8px 12px;
  border: 1px solid var(--va-edge, rgba(26, 25, 23, 0.12));
  border-radius: var(--va-radius-s, 8px);
  background: var(--va-card, #fff);
  font: inherit;
  font-size: var(--va-fs-sm, 12px);
  color: inherit;
}

.ov__grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
  gap: 14px;
}

.ov__card {
  display: block;
  border: 1px solid var(--va-edge, rgba(26, 25, 23, 0.12));
  border-radius: var(--va-radius-m, 10px);
  background: var(--va-card, #fff);
  padding: 16px 18px;
  text-decoration: none;
  color: inherit;
}

.ov__card:hover {
  border-color: var(--va-accent, #c2410c);
}

.ov__card h2 {
  margin: 0 0 6px;
  font-size: 16px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.ov__count {
  font-size: 12px;
  color: var(--va-muted, #6f6d66);
  background: var(--va-bg-subtle, #efede7);
  border-radius: var(--va-radius-pill, 999px);
  padding: 1px 8px;
}

.ov__card p {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.6;
  color: var(--va-ink-2, #43413c);
}

.ov__results {
  display: grid;
  gap: 6px;
}

.ov__hit {
  display: flex;
  align-items: baseline;
  gap: 10px;
  padding: 8px 12px;
  border-radius: var(--va-radius-s, 8px);
  text-decoration: none;
  color: inherit;
  border: 1px solid var(--va-edge-soft, rgba(26, 25, 23, 0.08));
}

.ov__hit:hover {
  background: var(--va-bg-subtle, #efede7);
}

.ov__hit code {
  font-size: 11.5px;
  color: var(--va-accent, #c2410c);
}

.ov__hit-cat {
  margin-left: auto;
  font-size: 11.5px;
  color: var(--va-muted, #6f6d66);
}

.ov__empty {
  color: var(--va-muted, #6f6d66);
}
</style>
