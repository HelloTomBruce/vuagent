<script setup lang="ts">
import { computed, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import { useTheme, type ThemePreference } from "@vuagent/console-app";
import { categories, components } from "../../../meta/components.mjs";
import { hooks } from "../../../meta/hooks.mjs";
import { demoLoaders } from "./showcase/registry";

const THEME_OPTIONS: Array<{ value: ThemePreference; label: string; icon: string }> = [
  { value: "light", label: "亮色", icon: "☀" },
  { value: "dark", label: "暗色", icon: "🌙" },
  { value: "system", label: "系统", icon: "🖥" },
];

const { preference, resolved, setPreference } = useTheme();

function themeTitle(value: ThemePreference): string {
  if (value !== "system") return value === "light" ? "亮色主题" : "暗色主题";
  return `跟随系统（当前 ${resolved.value === "dark" ? "暗色" : "亮色"}）`;
}

const route = useRoute();
const router = useRouter();

const catIdOf = (label: string): string => categories.find((c) => c.label === label)?.id ?? "";
const countOf = (label: string): number => components.filter((c) => c.category === label).length;
const demoCount = Object.keys(demoLoaders).length;

/** 侧栏搜索：命中即跳分类页对应卡片（不新增搜索结果路由，避免两套索引） */
const q = ref("");
const hits = computed(() => {
  const k = q.value.trim().toLowerCase();
  if (!k) return [];
  return components
    .filter((c) => [c.title, c.slug, c.desc, ...c.components].join(" ").toLowerCase().includes(k))
    .slice(0, 12);
});

function jump(slug: string, category: string): void {
  q.value = "";
  void router.push(`/c/${catIdOf(category)}#${slug}`);
}

router.afterEach((to) => {
  const title = String(to.meta.title ?? "组件展示");
  document.title = `Vuagent · ${title}`;
});
</script>

<template>
  <div class="sc">
    <aside class="sc__side">
      <RouterLink to="/" class="sc__brand">
        Vuagent <small>showcase</small>
      </RouterLink>

      <div class="sc__search">
        <input v-model="q" type="search" placeholder="搜索组件…" aria-label="搜索组件" />
        <ul v-if="q.trim()" class="sc__hits">
          <li v-if="!hits.length" class="sc__no-hit">没有匹配的组件</li>
          <li v-for="h in hits" :key="h.slug">
            <button type="button" @click="jump(h.slug, h.category)">
              {{ h.title }}<span>{{ h.category }}</span>
            </button>
          </li>
        </ul>
      </div>

      <nav class="sc__nav" aria-label="分类导航">
        <RouterLink to="/" class="sc__link">总览<span>{{ components.length }}</span></RouterLink>
        <RouterLink
          v-for="cat in categories"
          :key="cat.id"
          :to="`/c/${cat.id}`"
          class="sc__link"
        >
          {{ cat.label }}<span>{{ countOf(cat.label) }}</span>
        </RouterLink>
        <RouterLink to="/hooks" class="sc__link">Hooks<span>{{ hooks.length }}</span></RouterLink>
      </nav>

      <p class="sc__foot">demo 覆盖 {{ demoCount }}/{{ components.length }}</p>
    </aside>

    <div class="sc__main">
      <header class="sc__top">
        <span class="sc__crumb">{{ route.meta.title }}</span>
        <div class="sc__theme" role="group" aria-label="主题切换">
          <button
            v-for="opt in THEME_OPTIONS"
            :key="opt.value"
            type="button"
            class="sc__theme-opt"
            :class="{ 'sc__theme-opt--on': preference === opt.value }"
            :aria-pressed="preference === opt.value"
            :title="themeTitle(opt.value)"
            @click="setPreference(opt.value)"
          >
            <span aria-hidden="true">{{ opt.icon }}</span>{{ opt.label }}
          </button>
        </div>
      </header>

      <main class="sc__body">
        <RouterView />
      </main>
    </div>
  </div>
</template>

<style scoped>
.sc {
  display: flex;
  min-height: 100vh;
  max-width: 1400px;
  margin: 0 auto;
}

.sc__side {
  position: sticky;
  top: 0;
  align-self: flex-start;
  width: 232px;
  flex: 0 0 232px;
  height: 100vh;
  overflow-y: auto;
  padding: 18px 14px 24px;
  border-right: 1px solid var(--va-edge, rgba(26, 25, 23, 0.12));
}

.sc__brand {
  display: inline-flex;
  align-items: baseline;
  gap: 8px;
  font-weight: 700;
  font-size: 15px;
  text-decoration: none;
  color: var(--va-ink, #1a1917);
  margin: 0 0 14px 4px;
}

.sc__brand small {
  font-weight: 500;
  font-size: 11.5px;
  color: var(--va-muted, #6f6d66);
}

.sc__search {
  position: relative;
  margin-bottom: 12px;
}

.sc__search input {
  width: 100%;
  padding: 7px 10px;
  border: 1px solid var(--va-edge, rgba(26, 25, 23, 0.12));
  border-radius: var(--va-radius-s, 8px);
  background: var(--va-card, #fff);
  font: inherit;
  font-size: 12.5px;
  color: inherit;
}

.sc__hits {
  list-style: none;
  margin: 4px 0 0;
  padding: 4px;
  position: absolute;
  z-index: 20;
  left: 0;
  right: 0;
  background: var(--va-card, #fff);
  border: 1px solid var(--va-edge, rgba(26, 25, 23, 0.12));
  border-radius: var(--va-radius-s, 8px);
  box-shadow: var(--va-shadow-2, 0 4px 12px rgba(26, 25, 23, 0.08));
  max-height: 300px;
  overflow-y: auto;
}

.sc__hits button {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  padding: 6px 8px;
  border: 0;
  border-radius: var(--va-radius-xs, 4px);
  background: transparent;
  font: inherit;
  font-size: 12.5px;
  color: inherit;
  text-align: left;
  cursor: pointer;
}

.sc__hits button:hover {
  background: var(--va-bg-subtle, #efede7);
}

.sc__no-hit {
  padding: 6px 8px;
  font-size: 12.5px;
  color: var(--va-muted, #6f6d66);
}

.sc__hits span {
  color: var(--va-muted, #6f6d66);
  font-size: 11px;
}

.sc__nav {
  display: grid;
  gap: 1px;
}

.sc__link {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 7px 10px;
  border-radius: var(--va-radius-s, 8px);
  text-decoration: none;
  color: var(--va-ink-2, #43413c);
  font-size: 13px;
}

.sc__link span {
  font-size: 11px;
  color: var(--va-muted, #6f6d66);
}

.sc__link:hover {
  background: var(--va-bg-subtle, #efede7);
}

.sc__link.router-link-active {
  background: var(--va-accent-soft, rgba(194, 65, 12, 0.1));
  color: var(--va-accent, #c2410c);
  font-weight: var(--va-fw-semibold, 600);
}

.sc__foot {
  margin: 16px 4px 0;
  font-size: 11.5px;
  color: var(--va-muted, #6f6d66);
}

.sc__main {
  flex: 1;
  min-width: 0;
}

.sc__top {
  position: sticky;
  top: 0;
  z-index: 10;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 24px;
  background: color-mix(in srgb, var(--va-bg, #f7f6f2) 88%, transparent);
  backdrop-filter: blur(10px);
  border-bottom: 1px solid var(--va-edge, rgba(26, 25, 23, 0.12));
}

.sc__crumb {
  font-size: 13px;
  color: var(--va-muted, #6f6d66);
}

.sc__theme {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
  height: 30px;
  padding: 2px;
  border: 1px solid var(--va-edge, rgba(26, 25, 23, 0.12));
  border-radius: var(--va-radius-s, 8px);
  background: var(--va-bg-subtle, #efede7);
}

.sc__theme-opt {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 24px;
  padding: 0 9px;
  border: none;
  border-radius: calc(var(--va-radius-s, 8px) - 2px);
  background: transparent;
  color: var(--va-ink-2, #43413c);
  font-family: inherit;
  font-size: 11px;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
}

.sc__theme-opt--on {
  background: var(--va-card, #fff);
  color: var(--va-ink, #1a1917);
  font-weight: var(--va-fw-semibold, 600);
  box-shadow: var(--va-shadow-1, 0 1px 2px rgba(26, 25, 23, 0.06));
}

.sc__body {
  padding: 22px 24px 72px;
}

@media (max-width: 760px) {
  .sc {
    flex-direction: column;
  }

  .sc__side {
    position: static;
    width: auto;
    flex: none;
    height: auto;
    border-right: 0;
    border-bottom: 1px solid var(--va-edge, rgba(26, 25, 23, 0.12));
  }
}
</style>
