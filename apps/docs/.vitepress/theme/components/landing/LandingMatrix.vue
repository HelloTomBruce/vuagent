<script setup lang="ts">
import { computed } from "vue";
import { withBase } from "vitepress";
import { components } from "../../../../../../meta/components.mjs";
import { useDocsLocale, fmt } from "../../composables/useDocsLocale";

const COPY = {
  zh: {
    secTitle: "{n} 个运行时组件，按能力分类",
    secSub1: "与 npm 包、shadcn-vue registry 同源生成（meta 单一数据源），落地页不会出现过期组件清单。",
    secSub2: "每类列出代表组件，全部明细进文档站对应分类页。",
    viewAll: "查看全部 {n} 个 →",
    categoryAgentOps: "运维操作",
    categoryChat: "对话",
    categoryBasic: "基础",
    categoryEffects: "动效",
    categoryForms: "表单",
    categoryFeedback: "反馈",
    categoryCharts: "图表",
    categoryScreens: "页面骨架",
    categoryBlocks: "组合块",
    categoryIllustrations: "插画",
  },
  en: {
    secTitle: "{n} runtime components, grouped by capability",
    secSub1: "Generated from the same source as the npm package and the shadcn-vue registry (meta as the single data source) — the landing page never shows a stale component list.",
    secSub2: "Each category lists representative components; full details live on the corresponding docs category page.",
    viewAll: "View all {n} →",
    categoryAgentOps: "Operations",
    categoryChat: "Chat",
    categoryBasic: "Basics",
    categoryEffects: "Motion",
    categoryForms: "Forms",
    categoryFeedback: "Feedback",
    categoryCharts: "Charts",
    categoryScreens: "Screens",
    categoryBlocks: "Blocks",
    categoryIllustrations: "Illustrations",
  },
} as const;
const { copy: resolveCopy, localePath } = useDocsLocale();
/** copy() 是取词函数、不是对象：漏调即整页文案 undefined（见 useDocsLocale 注释） */
const copy = resolveCopy(COPY);

/** meta 分类 → 展示命名（随页面语言） */
const CATEGORY_LABEL: Record<string, string> = {
  "Agent-Ops": copy.categoryAgentOps,
  Chat: copy.categoryChat,
  "基础": copy.categoryBasic,
  "动效": copy.categoryEffects,
  "表单": copy.categoryForms,
  "反馈": copy.categoryFeedback,
  "图表": copy.categoryCharts,
  Screens: copy.categoryScreens,
  Blocks: copy.categoryBlocks,
  Illustrations: copy.categoryIllustrations,
};

/** meta 分类 → 文档站分类页；未建页分类回退组件总览 */
const CATEGORY_PAGE: Record<string, string> = {
  "Agent-Ops": "/components/agent-ops",
  Chat: "/components/chat",
  "图表": "/components/charts",
  "表单": "/components/forms",
  "动效": "/components/effects",
  Screens: "/components/screens",
  Overlay: "/components/overlays",
};

const REPRESENTATIVE_COUNT = 5;

const byCategory = computed(() => {
  const map = new Map<string, { slug: string; title: string; desc: string }[]>();
  for (const c of components) {
    const list = map.get(c.category) ?? [];
    list.push({ slug: c.slug, title: c.title, desc: c.desc });
    map.set(c.category, list);
  }
  return [...map.entries()].map(([cat, list]) => ({
    cat,
    cn: CATEGORY_LABEL[cat] ?? cat,
    total: list.length,
    reps: list.slice(0, REPRESENTATIVE_COUNT),
    link: localePath(CATEGORY_PAGE[cat] ?? "/components/"),
  }));
});

const total = components.length;
</script>

<template>
  <section class="lh-matrix">
    <div class="lh-matrix__inner">
      <h2 class="lh-sec-title">{{ fmt(copy.secTitle, { n: total }) }}</h2>
      <p class="lh-sec-sub">
        {{ copy.secSub1 }}
        {{ copy.secSub2 }}
      </p>
      <div class="lh-matrix__grid">
        <div v-for="cat in byCategory" :key="cat.cat" class="lh-matrix__card">
          <div class="lh-matrix__card-head">
            <span class="lh-matrix__cat-name">{{ cat.cn }}</span>
            <span class="lh-matrix__cat-count">{{ cat.total }}</span>
          </div>
          <div class="lh-matrix__chips">
            <span v-for="c in cat.reps" :key="c.slug" class="lh-matrix__chip" :title="c.desc">{{ c.title }}</span>
          </div>
          <a class="lh-matrix__more" :href="cat.link">{{ fmt(copy.viewAll, { n: cat.total }) }}</a>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
/* 全页唯一「追光池」：暗色舞台上的亮色段落 */
.lh-matrix {
  background: var(--va-bg, #f7f6f2);
  border-top: 1px solid var(--va-edge, rgba(26, 25, 23, 0.1));
}
.lh-matrix__inner { max-width: 1180px; margin: 0 auto; padding: 72px 32px; }
.lh-sec-title { margin: 0; font-size: 34px; font-weight: 800; color: var(--va-ink, #1a1917); }
.lh-sec-sub { margin: 12px 0 0; font-size: 15px; color: var(--va-muted, #6f6d66); max-width: 780px; line-height: 1.8; }
.lh-matrix__grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
  gap: 14px;
  margin-top: 36px;
}
.lh-matrix__card {
  background: var(--va-card, #ffffff);
  border: 1px solid var(--va-edge, rgba(26, 25, 23, 0.1));
  border-radius: 14px;
  padding: 16px 18px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.lh-matrix__card-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.lh-matrix__cat-name { font-size: 15px; font-weight: 700; color: var(--va-ink, #1a1917); }
.lh-matrix__cat-count {
  font-size: 11px; font-weight: 600; color: var(--va-muted, #6f6d66);
  background: var(--va-bg-subtle, #efede7); border-radius: 999px; padding: 2px 9px;
}
.lh-matrix__chips { display: flex; flex-wrap: wrap; gap: 6px; }
.lh-matrix__chip {
  font-size: 12px;
  color: var(--va-ink-2, #43413c);
  background: var(--va-bg-subtle, #efede7);
  border-radius: 6px;
  padding: 4px 10px;
}
.lh-matrix__more {
  font-size: 12px;
  font-weight: 600;
  color: var(--va-accent, #c2410c);
  text-decoration: none;
  margin-top: auto;
}
.lh-matrix__more:hover { text-decoration: underline; }
</style>
