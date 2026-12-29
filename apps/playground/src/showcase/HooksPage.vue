<script setup lang="ts">
import { computed, defineAsyncComponent, type Component } from "vue";
import { hooks } from "../../../../meta/hooks.mjs";
import { hookLoaders } from "./registry";

const KIND_LABEL = {
  shared: "通用 composables（可独立复用）",
  component: "组件级逻辑（随组件导出）",
  runtime: "Agentic Runtime（流式与会话）",
} as const;

const groups = computed(() =>
  (["shared", "component", "runtime"] as const).map((kind) => ({
    kind,
    label: KIND_LABEL[kind],
    items: hooks.filter((h) => h.kind === kind),
  })),
);

/**
 * 一次性构造"名字 → 异步组件"，不要每次渲染都调 defineAsyncComponent：
 * 每次都返回新的组件定义，Vue 会当成不同类型 → 主题切换等重渲染会把 demo 卸载重挂
 * （useNow / useCountdown 这类有状态的 demo 会被重置）。
 */
const demos = computed<Record<string, Component>>(() =>
  Object.fromEntries(
    hooks
      .filter((h) => hookLoaders[h.name])
      .map((h) => [h.name, defineAsyncComponent(hookLoaders[h.name])]),
  ),
);
</script>

<template>
  <section class="hk">
    <header class="hk__head">
      <h1>Hooks</h1>
      <p class="hk__lead">{{ hooks.length }} 个 hooks：通用 composables、组件级逻辑与运行时流式能力，全部可交互。</p>
    </header>

    <div v-for="g in groups" :key="g.kind" class="hk__group">
      <h2>{{ g.label }}<span class="hk__count">{{ g.items.length }}</span></h2>
      <div class="hk__grid">
        <article v-for="h in g.items" :id="h.name" :key="h.name" class="sc-card">
          <h3 class="sc-card__title">{{ h.name }}</h3>
          <code class="hk__sig">{{ h.signature }}</code>
          <p class="hk__desc">{{ h.desc }}</p>
          <div class="sc-demo">
            <Suspense v-if="demos[h.name]">
              <component :is="demos[h.name]" />
              <template #fallback><p class="sc-note">demo 加载中…</p></template>
            </Suspense>
            <p v-else class="sc-note">demo 待补（scripts/check-showcase.mjs 会拦住）</p>
          </div>
        </article>
      </div>
    </div>
  </section>
</template>

<style scoped>
.hk__head h1 {
  margin: 0 0 6px;
  font-size: 24px;
}

.hk__lead {
  margin: 0 0 20px;
  color: var(--va-muted, #6f6d66);
  font-size: var(--va-fs-sm, 12px);
}

.hk__group + .hk__group {
  margin-top: 26px;
}

.hk__group h2 {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 15px;
  margin: 0 0 12px;
}

.hk__count {
  font-size: 12px;
  color: var(--va-muted, #6f6d66);
  background: var(--va-bg-subtle, #efede7);
  border-radius: var(--va-radius-pill, 999px);
  padding: 1px 8px;
}

.hk__grid {
  display: grid;
  gap: 16px;
}

.hk__sig {
  display: block;
  font-size: 11.5px;
  color: var(--va-accent, #c2410c);
  background: var(--va-bg-subtle, #efede7);
  border-radius: var(--va-radius-xs, 4px);
  padding: 4px 8px;
  overflow-x: auto;
  white-space: nowrap;
}

.hk__desc {
  margin: 8px 0 12px;
  font-size: 12.5px;
  line-height: 1.6;
  color: var(--va-ink-2, #43413c);
}

</style>
