import type { Component } from "vue";

/**
 * 展示壳的 demo 装载器：**文件即覆盖**。
 *
 * demos/<slug>.vue 与 hooks/<name>.vue 由 import.meta.glob 自动收集——新增一个
 * 组件 demo 只需放一个同名文件，不需要再维护一张手写映射表（手写表一定会漂移）。
 * 完整性由 scripts/check-showcase.mjs 双向校验（manifest ↔ 文件），进 CI 卡口。
 */
export type DemoLoader = () => Promise<{ default: Component }>;

const modules = import.meta.glob("./demos/*.vue") as Record<string, DemoLoader>;
const hookModules = import.meta.glob("./hooks/*.vue") as Record<string, DemoLoader>;

const bySlug = (mods: Record<string, DemoLoader>): Record<string, DemoLoader> =>
  Object.fromEntries(
    Object.entries(mods).map(([file, load]) => [
      file.slice(file.lastIndexOf("/") + 1).replace(/\.vue$/, ""),
      load,
    ]),
  );

/** slug → demo 组件（如 agent-plan → demos/agent-plan.vue） */
export const demoLoaders = bySlug(modules);
/** hook 名 → demo 组件（如 useNow → hooks/useNow.vue） */
export const hookLoaders = bySlug(hookModules);
