---
"@vuagent/ui": minor
---

组件库 i18n 基建：新增零依赖文案目录机制（zh-CN 默认 / en-US 内置），全部用户可见文案改走 `useVaCopy().t(key, params)`。

- 新导出：`VaLocaleProvider`（renderless Provider）、`useVaCopy`、`provideVaLocale`、`tDefault`、目录 `zhCN` / `enUS` 与类型 `VaMessageKey` / `VaMessages` / `VaMessagesOverride` / `VaCopyFn`；
- 键目录 574 条（`组.条目` 点路径），`{name}` 命名占位符插值；缺失键回退 zh-CN 默认值，零配置开箱即中文；
- 宿主切换英文：树根挂 `<VaLocaleProvider :messages="enUS">`（传部分键即局部覆盖，浅合并）；
- `propAdapter` ctx 新增可选 `t`（由 `VaAgentRenderer` 透传），registry 默认标题/提交按钮文案跟随语言；
- 本地预校验（`validateValuesLocally` / `UIActionLocalValidationError`）与 `postAgentAction` 增加可选尾参 `t`，向后兼容；
- registry 新增 `locale` 独立条目（shadcn-vue 单文件拷贝通道按 `registryDependencies` 拉取）；
- 新门禁 `pnpm locale:check`：目录键集合/占位符一致 + ui 源码裸中文守卫；
- `DEFAULT_MODELS` 内置推荐项的 tag 哨兵值由 `"推荐"` 改为键名 `"modelPicker.recommended"`（消费时经 `t` 翻译，改 zh 文案不再使翻译失效）。

行为零变化：zh-CN 默认值与迁移前字面量逐字一致（763 项既有测试零改动通过）。
