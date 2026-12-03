---
"@vuagent/ui": patch
---

`VaCodeDiff` 修复头部「全部展开 / 折叠上下文」开关无效

两处问题：

1. `context` 只从 `defaultExpandAll` **prop**（初始化值）派生，运行时切换
   `expandAll` ref 不影响渲染——按钮文案翻转了但 diff 纹丝不动。
   修复：context 纳入 `expandAll` 响应（折叠态 ↔ ∞ 实时生效）。
2. 开关按钮有 `v-if="hasCollapsed"`，而「全部展开」后折叠段归零 →
   按钮自己消失，「折叠上下文」无从点击。修复：`hasCollapsed` 语义改为
   「开关相关」（有折叠段 **或** 处于全展开态），全展开态下按钮保持可见。

回归测试：code-diff-expand.dom.test.ts（默认折叠、头部开关往返、
单折叠段独立展开、defaultExpandAll 初始态，4 用例）。
