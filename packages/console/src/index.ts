/**
 * @vuagent/console-app —— Vuagent Console 应用源码库（T16 结构抽取）。
 *
 * 两个宿主共用同一份实现：
 * - `apps/console`（生产壳，发布为 `@vuagent/console` 静态包，CLI 内置托管）；
 * - `apps/playground`（开发/演示壳，含 /m1 /gallery 等 demo 路由）。
 *
 * 消费者两种接法：
 * - 组件：`<Console />`（由宿主自己的路由/布局承载）；
 * - 独立挂载：`mountConsole(el)`（生产壳用，自带组件注册与清理）。
 */
// 设计令牌与页面基础样式放在库入口：任何宿主（生产壳/开发壳/第三方）只要 import
// 本包就自动带上，避免「某个壳忘了引 tokens.css → 全部留白」这类漂移。
// （0.7.0 首发事故：生产壳只调 mountConsole，未引 tokens/shell → --va-* 全空、
//  body margin 8px、100% 高度链断裂。）
import "@vuagent/ui/tokens.css";
// 主题（skin）覆盖层：必须在 tokens.css 之后（亮色覆盖依赖同特异性后来居上，
// 见 skins.css 头注释的选择器方案）
import "@vuagent/ui/skins.css";
import "./styles/shell.css";
import { createApp, computed, type App as VueApp } from "vue";
import { registerCardComponent, VA_LOCALE_KEY, zhCN as uiZhCN, enUS as uiEnUS } from "@vuagent/ui";
import ConsoleRoot from "./Console.vue";
import DeployStatusCard from "./console/custom-components/DeployStatusCard.vue";
import { previewProbeCards } from "@vuagent/workbench-ui";
import { consoleZhCN, consoleEnUS } from "./console/locale";
import { initLocalePreference, useLocaleStore } from "./console/composables/useLocale";
import { setClientCopy, setAcceptLanguageProvider } from "@vuagent/stream-domain";
import { defaultConsoleCopy } from "./console/locale";

export { default as Console } from "./Console.vue";
/** 主题状态（dev 壳 apps/playground 的主题切换复用；生产壳由 console 内部自用） */
export { useTheme, SKIN_STORAGE_KEY } from "./console/composables/useTheme";
export type { ThemePreference, SkinId } from "./console/composables/useTheme";

/**
 * 业务场景组件注册（Generative UI）：模型输出对应 component 时由 CardRenderer
 * 动态分发挂载。两个宿主都走这里，保证「开发看到什么 = 生产看到什么」。
 * 幂等：重复调用覆盖同名注册，无副作用。
 */
export function registerBuiltinCardComponents(): void {
  registerCardComponent("ui_deploy_status", DeployStatusCard);
  // view-only 探针家族视觉（本地优先交互样板，workbench-ui PreviewProbes）：
  // 模型词汇表由 server 场景卡契约驱动，未调用即不渲染——注册是惰性、无副作用
  for (const [name, component] of Object.entries(previewProbeCards)) {
    registerCardComponent(name, component);
  }
}

export interface MountConsoleOptions {
  /** 挂载前是否注册内置业务卡片（默认 true） */
  registerBuiltins?: boolean;
  /** 界面语言（宿主默认值；用户上次选择存 localStorage 且优先于本项）。
   *  挂载后可在设置弹窗「交互」tab 切换，即时生效并持久化。 */
  locale?: "zh-CN" | "en-US";
}

/** 独立挂载 console（生产薄壳入口）；返回 Vue app 便于宿主卸载/扩展 */
export function mountConsole(el: string | Element, options: MountConsoleOptions = {}): VueApp {
  if (options.registerBuiltins !== false) registerBuiltinCardComponents();
  // 语言偏好初始化：storage（用户上次选择）> options.locale（宿主默认）> zh-CN
  initLocalePreference(options.locale);
  // stream-domain 装配（评审 C3/R4 修复）：必须在首次请求前完成——
  // ① copy 缺省 identityCopy（键名回显），不装配 = 用户看到裸键名；
  // ② Accept-Language 缺省不下发，不装配 = 服务端 schema 文案语言静默回退。
  // 进程级装配（后写覆盖），console 单例场景无碍；JSDoc 已标注。
  setClientCopy(defaultConsoleCopy);
  setAcceptLanguageProvider(() => useLocaleStore().preference.value);
  const app = createApp(ConsoleRoot);
  // i18n（i18n-plan §3.2）：app 级 provide **响应式**目录（读语言偏好 store）——
  // 设置弹窗切换即时全树生效（含 Console.vue 自身模板与 ui 组件内部文案）。
  // Console 组件的 useConsoleCopy 在无 inject 时也读同一 store，双路径同源。
  const localeStore = useLocaleStore();
  app.provide(
    VA_LOCALE_KEY,
    computed(() => (localeStore.preference.value === "en-US" ? { ...uiEnUS, ...consoleEnUS } : { ...uiZhCN, ...consoleZhCN }))
  );
  app.mount(el);
  return app;
}
