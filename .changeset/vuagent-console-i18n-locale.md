---
"@vuagent/console": minor
---

Console 宿主 i18n：全部用户可见文案迁移至键目录（`console.*` 键空间 582 键，zh-CN 默认 / en-US 内置），复用 `@vuagent/ui` 的零依赖 locale 基建（不引入 vue-i18n）。

- `mountConsole(el, options)` 新增 `locale: "zh-CN" | "en-US"` 选项（默认 zh-CN），挂载时合并 `ui 目录 + console 目录` 后 app 级 provide；
- 组件用法（`<Console />`）下 console 组件经 `useConsoleCopy` 取词：跟随 Provider 注入，无 Provider 时回退合并 zh 目录（单组件挂载/测试无需包 Provider）；
- 模块级纯函数（api 客户端 / stream reducer / 审批分流等）默认 `defaultConsoleCopy`，调用方可注入 `t` 跟随语言；
- 设置中心描述表（SETTINGS_TABS / TOOL_RISK_META 等）改为存 i18n 键、消费方解析。

行为零变化：默认 zh-CN 目录值与迁移前字面量逐字一致（console-app 226 项测试通过）。
