---
"@vuagent/ui": minor
"@vuagent/console": patch
---

refactor(ui)!: 图标依赖迁移 lucide-vue-next → @lucide/vue

全仓 ~65 处 import 位点机械替换；@vuagent/ui 运行时依赖更名至
@lucide/vue@^1.88.0，lib 构建同步把 @lucide/vue（含子路径）加入
rollup external——发布物不再内联图标源码。「零运行时依赖」叙事
更新为「精简依赖」（运行时依赖 @lucide/vue 与 markdown-it）。

BREAKING CHANGE：直接依赖 lucide-vue-next 的宿主需同步替换依赖
声明与 import；经 @vuagent/ui 间接消费的宿主无感（依赖由包声明
自动带入）。
