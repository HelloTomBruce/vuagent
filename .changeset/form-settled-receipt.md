---
"@vuagent/ui": minor
---

feat(ui): VaForm 终态回执 settledStatus 与 form-outcome 单一事实源

- L2 表单新增 `settledStatus`（submitted/cancelled/timeout）终态
  回执：隐藏操作按钮、默认折叠表单细节（grid-rows 平滑收展 +
  inert/aria-hidden），点击表头可展开回看；settled 态隐含只读。
- registry 适配器对 executing 态的 L2 交互卡不再叠加「处理中」
  悬浮角标，避免压盖表头控件。
- 表单终态判定收敛为纯函数 `form-outcome`（对齐 approval-outcome
  单一事实源模式）：resumed 载荷与 submitAction 乐观信封两族形状
  逐形状单测，cancel / timeout / submitted 判定优先级可测。
