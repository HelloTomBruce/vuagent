# 组件展示壳（apps/playground）设计

> 目标：**所有组件与 hooks 都能看到真实效果，且按分类可发现**。取代此前按开发批次
> （`/m1` `/m3` `/m5` `/m6` `/m7` `/run` `/overlay`）组织的 demo 页——那套结构只有作者
> 看得懂，读者无法从导航知道"有什么、在哪"。

## 分层

| 层 | 位置 | 职责 |
|---|---|---|
| 数据 | `meta/components.mjs`（86 组件 + `categories`）、`meta/hooks.mjs`（17 hooks） | **唯一分类与元数据源**，docs 站与本展示壳共用 |
| 路由 | `apps/playground/src/router.ts` | `/` 总览、`/c/:category` 分类页、`/hooks` |
| 展示 | `apps/playground/src/showcase/*.vue` | 总览/分类页/卡片/API 表/搜索 |
| 演示 | `showcase/demos/<slug>.vue`、`showcase/hooks/<name>.vue` | 一组件一 demo、一 hook 一 demo，`import.meta.glob` 自动收集 |
| 门禁 | `scripts/check-showcase.mjs`（`pnpm showcase:check`，进 CI） | manifest ↔ 文件**双向**校验，缺一个即红 |

## 关键取舍

- **文件即覆盖**：不维护手写 slug→组件映射表（手写表必然漂移）。新增组件时放一个
  `demos/<slug>.vue` 即可出现在分类页；漏写则 `showcase:check` 失败，不会静默消失。
- **分类口径只有一份**：分类 id/label 来自 manifest，docs 站与展示壳同源，避免第三套分类。
- **demo 独立性**：每个 demo 是一个独立异步组件，单个 demo 出错不拖垮整页（Suspense 兜底）。
- **hooks 分三类**：`shared`（通用 composables）、`component`（随组件导出的逻辑层，
  以组件行为作为效果载体）、`runtime`（`useAgentChat` 用 `playMockEvents` 回放 mock 流，
  `createDeltaBuffer` 演示按帧合并）。

## 新增一个组件的完整动作

1. `packages/ui/src/components/<dir>/` 写组件 + 在 `packages/ui/src/index.ts` 导出；
2. `meta/components.mjs` 加条目（含 `category` 与 `props`）；
3. `apps/playground/src/showcase/demos/<slug>.vue` 写 demo；
4. `pnpm registry && pnpm llms`（工件新鲜度门禁）；
5. `pnpm showcase:check`（完整性门禁）+ `pnpm --filter @vuagent/playground typecheck`。
