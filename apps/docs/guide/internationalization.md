# 国际化（i18n）

Vuagent 的 i18n 是**零依赖的键目录方案**——不引入 vue-i18n，组件库通过 `provide/inject` 注入文案目录，默认 zh-CN，宿主可整体切换或按键覆盖。

## 核心概念

- **文案目录（catalog）**：`{ "键": "文案" }` 的扁平映射，键为 `组.条目` 点路径（如 `composer.send`）；
- **回退语义**：缺失键回退 zh-CN 默认值；未知键原样返回键名（开发期可见，不静默空串）；
- **插值**：`{name}` 命名占位符（不支持复数/ICU 语法，现文案无此需求）。

## 组件用法（@vuagent/ui）

组件内通过 `useVaCopy()` 取词，**零配置即为中文**（回退内置 zh-CN 目录）：

```vue
<script setup lang="ts">
import { useVaCopy } from "@vuagent/ui";

const { t } = useVaCopy();
// t("composer.send")                    → "发送"
// t("common.details", { name: "报告" })  → "报告 详情"
</script>
```

## 宿主切换语言

两种接法：

**① 组件树挂 Provider（renderless，适合 `<Console />` 组件用法）：**

```vue
<script setup lang="ts">
import { VaLocaleProvider, enUS } from "@vuagent/ui";
</script>

<template>
  <VaLocaleProvider :messages="enUS">
    <Console />
  </VaLocaleProvider>
</template>
```

传**部分键**即局部覆盖（浅合并 zh-CN），未覆盖键保持默认。

**② `mountConsole` 选项（适合生产薄壳独立挂载）：**

```ts
import { mountConsole } from "@vuagent/console-app";

mountConsole("#app", { locale: "en-US" }); // 默认 "zh-CN"
```

## 目录覆盖（自定义文案）

宿主可提供任意键的覆盖值——换措辞、接自有翻译平台都行：

```ts
import { VaLocaleProvider } from "@vuagent/ui";

// 只覆盖两条，其余保持 zh-CN
const myMessages = {
  "composer.send": "Send it",
  "conversationHeader.untitled": "New chat",
};
```

```vue
<VaLocaleProvider :messages="myMessages">
  <App />
</VaLocaleProvider>
```

## 服务端与 CLI

`@vuagent/server` 与 `@vuagent/cli` 共享同一套键目录模式（各自零依赖就地实现，不跨包 import）：

**服务端（Accept-Language 协商）**

- 取词器 `resolveServerCopy(acceptLanguage)`：按标签顺序首个命中 `zh`/`en` 前缀者获胜，缺省/不可识别回退 zh-CN；
- `GET /api/config` 的 schema 元数据（字段标题/描述/下拉选项）随请求头本地化——前端 Console 已自动携带当前 UI 语言，宿主自建客户端按需传头即可；
- 已结构化错误响应附带稳定 `code` 字段（如 `probe-failed`、`provider-has-bound-models`），客户端可编程判断而不解析文案；
- 导出：`resolveServerCopy` / `defaultServerCopy` / `ServerCopyFn` / 目录 `serverZhCN` / `serverEnUS`。

**CLI（flag 与环境变量）**

```bash
vuagent --lang en doctor     # flag 优先
VUAGENT_LANG=en vuagent doctor   # 环境变量次之（lib/lock 等深层模块走此通道）
vuagent doctor               # 缺省 zh-CN
```

非法 `--lang` 值以当前语言输出报错并退出码 2；`--json` 机器可读输出的键值不受语言影响。

## console 宿主目录

`@vuagent/console-app` 自带 `console.*` 键空间的目录（582 键，与 ui 键空间无重叠）：

- 挂载路径：`mountConsole(el, { locale })` 内部合并 `ui 目录 + console 目录` 后 provide；
- 组件路径：console 组件用 `useConsoleCopy()`（console/locale 导出），无 Provider 时回退合并 zh 目录——单组件挂载/测试无需包 Provider；
- 模块级纯函数（api/reducer）默认 `defaultConsoleCopy`，运行时由调用方注入 `t` 跟随语言。

## 类型与 API 一览

| 导出 | 说明 |
|---|---|
| `VaLocaleProvider` | renderless Provider，props.messages 为部分覆盖 |
| `useVaCopy()` | 返回 `{ t }`；ui 目录回退 zh-CN |
| `provideVaLocale(messages)` | 编程式 provide（等价 Provider） |
| `zhCN` / `enUS` | 内置目录（574 键，键集合编译期对齐） |
| `tDefault` | 脱离组件上下文的 zh 插值器（非 setup 模块兜底） |
| `VaMessageKey` / `VaMessages` / `VaMessagesOverride` | 目录类型（en 声明为 `Record<VaMessageKey, string>`，键漂移编译期报错） |

## 守卫

`pnpm locale:check`（已纳入门禁链）校验：zh/en 键集合一致、占位符一致、en 值无中文、ui 源码无裸中文字面量（注释与 `va-i18n-allow` 显式豁免除外）。新增文案必须走目录，否则门禁拦截。

设计细节与决策链见 [docs/design/i18n-plan.md](https://github.com/HelloTomBruce/vuagent/blob/main/docs/design/i18n-plan.md)。
