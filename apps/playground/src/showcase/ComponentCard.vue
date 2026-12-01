<script setup lang="ts">
import { computed, defineAsyncComponent } from "vue";
import type { ComponentMeta } from "../../../../meta/components.mjs";
import type { DemoLoader } from "./registry";
import PropsTable from "./PropsTable.vue";

const props = defineProps<{ item: ComponentMeta; loader?: DemoLoader }>();

const demo = computed(() => (props.loader ? defineAsyncComponent(props.loader) : null));
</script>

<template>
  <article :id="item.slug" class="sc-card">
    <header class="sc-card__head">
      <h3 class="sc-card__title">{{ item.title }}</h3>
      <code class="sc-chip">@vuagent/{{ item.slug }}</code>
    </header>
    <p class="card__names">
      <code v-for="name in item.components" :key="name">{{ name }}</code>
    </p>
    <p class="card__desc">{{ item.desc }}</p>

    <div class="sc-demo">
      <Suspense v-if="demo">
        <component :is="demo" />
        <template #fallback><p class="sc-note">demo 加载中…</p></template>
      </Suspense>
      <p v-else class="sc-note">demo 待补（scripts/check-showcase.mjs 会拦住）</p>
    </div>

    <details class="card__api">
      <summary>API（{{ item.props.length }} 项）</summary>
      <PropsTable :props="item.props" />
    </details>

    <footer class="card__foot">
      <code>npx shadcn-vue add @vuagent/{{ item.slug }}</code>
    </footer>
  </article>
</template>

<style scoped>
.card__names {
  margin: 6px 0 0;
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}

.card__names code {
  font-size: 11.5px;
  color: var(--va-accent, #c2410c);
}

.card__desc {
  margin: 8px 0 14px;
  color: var(--va-ink-2, #43413c);
  font-size: var(--va-fs-sm, 12px);
  line-height: 1.6;
}

.card__api {
  margin-top: 12px;
  font-size: var(--va-fs-xs, 11px);
}

.card__api summary {
  cursor: pointer;
  color: var(--va-muted, #6f6d66);
  padding: 4px 0;
}

.card__foot {
  margin-top: 10px;
  padding-top: 10px;
  border-top: 1px solid var(--va-edge-soft, rgba(26, 25, 23, 0.07));
}

.card__foot code {
  font-size: 11.5px;
  color: var(--va-muted, #6f6d66);
}
</style>
