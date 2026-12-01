import { createRouter, createWebHistory } from "vue-router";
import CatalogPage from "./showcase/CatalogPage.vue";
import HooksPage from "./showcase/HooksPage.vue";
import OverviewPage from "./showcase/OverviewPage.vue";

/**
 * 展示壳路由（私有开发/演示壳，不发布）：按**分类**组织，不再按开发批次。
 *
 *   /            总览（分类卡片 + 搜索 + 覆盖率）
 *   /c/:category 分类页（该分类全部组件，每组件一张卡：描述 + 实时 demo + API）
 *   /hooks       hooks（composables / 组件级逻辑 / runtime）
 *
 * 分类 id 与 meta/components.mjs 的 categories 一一对应（唯一数据源）。
 * console 的预览/调试走 `pnpm console`（server 6880 + apps/console 6996）。
 */
export const router = createRouter({
  history: createWebHistory(),
  scrollBehavior(to, _from, saved) {
    if (saved) return saved;
    if (to.hash) return { el: to.hash, top: 16 };
    return { top: 0 };
  },
  routes: [
    { path: "/", name: "overview", component: OverviewPage, meta: { title: "组件总览" } },
    { path: "/c/:category", name: "category", component: CatalogPage, meta: { title: "分类" } },
    { path: "/hooks", name: "hooks", component: HooksPage, meta: { title: "Hooks" } },
    { path: "/:pathMatch(.*)*", redirect: "/" },
  ],
});
