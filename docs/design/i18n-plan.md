# i18n 落地计划（终态：ui + console 已落地，server/cli 待做）

> 状态：Phase 1/2 已落地（2026-12-10），Phase 3（server/cli）待做。本文档记录决策链与最终形态。

## 1. 背景与现状（实证）

- 全仓无 i18n 基建：无 vue-i18n / i18next 依赖，无 locale 目录，无消息目录，无 `useI18n` / `$t()` 调用，docs 中无相关规划。
- 中文文案硬编码分布（排除测试与注释后）：
  - `packages/ui/src`：**366 条**去重中文文案（aria-label、tooltip、空态、默认值），分布在 **81 个 .vue** 组件中；含大量模板插值字符串（如 `` `${props.name} 详情` ``）。
  - `packages/console/src`：60 个文件（设置中心 tab 文案、审批卡等；`settings-descriptors.spec.ts` 以中文文案为测试契约）。
  - `packages/server/src`：94 个文件（报错/hint 文案）。
  - `packages/cli/src`：10 个文件。
- 组件库无全局配置机制：`packages/ui/src/index.ts` 纯导出组件，无 `install(app)` 插件入口；现有 provide/inject 仅用于 `tool-call` 组内共享。

## 2. 目标与非目标

### 目标

- `@vuagent/ui` 组件库所有用户可见文案可通过统一机制切换语言；内置 `zh-CN`（默认，向后兼容）与 `en-US` 两份目录。
- 宿主（console / playground / examples）不改业务代码即可获得英文 UI。
- 组件库对 npm 消费者**不新增运行时依赖**（待定，见待拍板 2）。

### 非目标（本期不做）

- 文案复数/性别等完整 ICU MessageFormat（现文案无复数需求，占位符插值足够）。
- 文档站（apps/docs）与 README 双语。
- examples / playground 演示数据的翻译。
- RTL 语言布局适配。

## 3. 方案

### 3.1 `@vuagent/ui`（Phase 1 核心）

新增 `packages/ui/src/locale/`：

```
locale/
  index.ts          # 导出 LocaleProvider、useVaLocale、内置目录
  types.ts          # VaMessages 接口（键即为现状中文文案的稳定 id）
  zh-CN.ts          # 默认目录（值 = 现状中文文案，保证零行为变化）
  en-US.ts          # 英文目录
```

机制（推荐方案 A，详见待拍板 2）：

- 新增 **`VaLocaleProvider`** 组件（或 `provideVaLocale(messages)` API），内部 `provide(VA_LOCALE_KEY, computed(messages))`。
- 新增 **`useVaCopy()`** composable：从 inject 取 messages，缺失键回退到 zh-CN 默认值（**回退而非报错**，保证局部覆盖与新增键的向前兼容）。
- 消息格式：`{name}` 命名占位符，如 `"移除 {name}"`；`useVaCopy` 返回 `t(key, params?)`。不支持复数。
- 组件内改造：字面量 → `copy.xxx` / `t(...)`。默认值逻辑（如 `title || "未命名会话"`）改为读 copy。
- 键命名：按组件分组的点路径，如 `composer.send`、`conversationHeader.untitled`；键的 zh-CN 值与现字面量**逐字一致**，用脚本 diff 校验（防抄写漂移）。

### 3.2 `packages/console`（Phase 2）

console 是应用但**不引入 vue-i18n**：直接复用 `@vuagent/ui` 导出的 VaLocaleProvider / useVaCopy 基建，console 自有目录放 `packages/console/src/locale/`（zh-CN 默认 + en-US），在 console 根组件 provide 合并后的 messages。设置中心 tab 文案、审批卡、空态等逐步迁移。`settings-descriptors.spec.ts` 等以中文为契约的测试：默认目录即 zh-CN，断言不变；新增 en-US 键一致性测试。

### 3.3 `packages/server` / `packages/cli`（Phase 3，可选）

- server：用户可见报错/hint 先补**错误码**字段（code + message 分离），message 语言按 `Accept-Language` 选择；CLI 输出走同一份目录，按 `--lang` / `VUAGENT_LANG` 选择。
- 优先级最低：服务端文案主要出现在日志与 dev 场景。

### 3.4 门禁与工件影响（重要）

- `packages/ui/registry/*.json` 内嵌组件源码全文（content 字段），改组件后必须重新生成：`pnpm registry` → `git diff` 检查 → `pnpm registry:check`。
- 全套门禁需过：`pnpm typecheck && pnpm test && pnpm build && pnpm check:console-css && pnpm gallery:smoke`。
- 新增守卫：建议加 `scripts/check-locale.mjs`（或并入 tokens:check 体系），校验① zh-CN/en-US 键集合一致 ② 源码无新增裸中文字面量（白名单豁免注释/测试）。

## 4. 测试策略

- 目录级：zh-CN 与 en-US 键集合一致性快照测试；en-US 值不含中文字符测试。
- 组件级：挂载 VaLocaleProvider(en-US) 后断言英文渲染（每组件 1-2 条代表文案即可，不逐条）。
- 回归：现有中文断言的测试保留（默认目录即 zh-CN，行为不变）。

## 5. 已拍板（2026-12-10）

| # | 问题 | 决策 |
|---|---|---|
| 1 | 首期范围 | **全部**（ui + console + server + cli），分 P0/P1/P2 分期执行 |
| 2 | ui 机制 | **VaLocaleProvider 零依赖**（inject 缺失键回退 zh-CN） |
| 3 | 默认语言 | **zh-CN 默认**（零行为变化） |
| 4 | 键的形式 | 点路径 id（composer.send），zh-CN 值与现字面量逐字一致 |
| 5 | console 机制 | **复用 ui 的 VaLocaleProvider 基建**（不引入 vue-i18n），console 自有目录放 `packages/console/src/locale/`；保持单机制全仓一致 |
| 6 | 执行方式 | 钉在规划会话执行（runTarget: session） |

## 6. 任务拆解草案（对应 workspace 任务板）

1. TASK: ui locale 基建（locale/ 目录 + VaLocaleProvider + useVaCopy + 目录一致性测试）— P0
2. TASK: ui 组件文案迁移（81 组件，366 条，按目录分批）— P0，依赖 1
3. TASK: registry 工件重建 + 裸中文守卫脚本 — P1，依赖 2
4. TASK: console 引入 vue-i18n 与文案迁移 — P1，依赖 1（可并行）
5. TASK: server/cli 错误码化与目录 — P2，可选
6. TASK: docs 更新（components 文档 i18n 章节 + changeset）— P1

## 7. 落地实况（终态补充）

### ui（已落地）

- `packages/ui/src/locale/`：zh-CN.ts（574 键基准目录，`as const`）+ en-US.ts（`Record<VaMessageKey,string>` 类型强制键对齐）+ useVaCopy.ts（含 `tDefault`）+ VaLocaleProvider.ts；
- 90 文件迁移（4 个并行子代理批次 A-D + 主代理 runtime 批次），全部用户可见文案走 `t()` / `ctx.t` / `tDefault`；
- runtime 非 setup 模块取词通道：propAdapter ctx 新增可选 `t`（VaAgentRenderer 透传）；registry/校验器/actionClient 用 `tDefault` + 可选尾参注入；
- registry：locale 独立条目（`components/ui/locale/`，5 文件），组件/runtime 的 import 说明符由生成器按目标布局改写并自动并入 `registryDependencies`——否决了每组件内联（会膨胀 ~2.5MB）；
- 守卫 `scripts/check-locale.mjs`（`pnpm locale:check`，已入门禁链）：目录键/占位符/en 无中文 + 字符级块注释剥离后的裸中文扫描（`console.*` 跨行豁免、`va-i18n-allow` 行级豁免、vendored 文件级豁免）。

### console（已落地）

- `packages/console/src/console/locale/`：582 键（`console.*` 前缀与 ui 键空间隔离），两个并行子代理批次合并；
- 三层取词：组件/composable 用 `useConsoleCopy`（inject 优先、无 Provider 回退合并 zh 目录）；模块级纯函数默认 `defaultConsoleCopy`（读合并目录）；运行时调用方注入 `t` 跟随语言；
- `mountConsole(el, { locale: "zh-CN" | "en-US" })`：app.provide 注入**响应式**目录（store 驱动，设置弹窗切换即时生效）；语言偏好持久化 `localStorage("vuagent:locale")`（useLocale.ts），设置弹窗「交互」tab 有界面语言控件；
- settings 描述表（SETTINGS_TABS 等）改存 i18n 键、消费方解析；对应 spec 的中文值断言改为经 zh 目录解析后断言。

### 踩坑记录

- `withDefaults` 默认值引用 `t()` 会报 defineProps 提升编译错——默认值置 undefined + 消费处 `props.x ?? t(key)`；
- 模板 `v-for` 循环变量名 `t` 遮蔽翻译函数（TS2349）——改名 task/tip/toast 等；
- 批量 sed 的词边界陷阱：`tDefault` 是 `preventDefault` 的子串，盲替换毁掉 `e.preventDefault()`——批量改写后必须 typecheck + review diff。

### server/cli（Phase 3，待做）

见任务 TASK-122：server 报错 code+message 分离、message 按 Accept-Language；CLI `--lang` / `VUAGENT_LANG`。
