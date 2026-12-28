---
"@vuagent/server": patch
---

fix: envoy CLI 入口解析重构为单机制——Node 模块解析定位包根，删除全部目录形状假设（0.23.0 事故修复）

npm 全局安装 `@vuagent/cli` 时可能把 `@vuagent/*` 依赖嵌套装进 `cli/node_modules/@vuagent/`（非 hoist 布局）。旧实现用 `new URL("../../../cli", import.meta.url)` 硬编码向上 3 级找兄弟 cli 目录，嵌套布局下落在内层作用域 → 派发特使任务即报 `找不到 envoy CLI 入口`（ENTRY_NOT_FOUND）。

重构（2026-12-28）：

- **唯一入口定位机制 = Node 模块解析**（`createRequire(import.meta.url).resolve("@vuagent/cli/package.json")`，exports 收紧时退 bare 入口向上找最近 package.json）——monorepo workspace 链接 / npm hoist / npm 嵌套 / pnpm store 四种布局天然通吃，代码中不存在任何 `"../../../pkg"` 式走查；
- monorepo dev 形态由 server **devDependencies 声明 `@vuagent/cli: workspace:*`** 支撑（dev 循环仅反向，发布产物不含 devDeps 零影响）；
- tsx 定位同机制：解析 tsx 包根 + 它自声明的 `bin` 字段，不再探测任何 `.bin` 目录；dev 分支仍优先于 dist（workspace source-face 发布风格下 node 直跑 dist 会崩，历史约束保留）；
- `resolveEnvoyLaunch` 新增 `resolveFrom` 注入点；布局 monorepo / hoist / nested / pnpm-store / dev-fixture 参数化单测覆盖。

优先级不变：显式 entry（`envoyEntry` 选项 / `VUAGENT_ENVOY_ENTRY` env）> dev tsx 源码 > dist 编译产物 > fail-closed 报错。配套：安装树冒烟门禁（smoke-runtime 断言 7）与部署布局矩阵设计文档（envoy-design.md §5.3）。
