---
"@vuagent/server": minor
---

新增 4 个 view-only 探针场景卡进内置 `defaultSceneComponents`（本地优先交互样板，docs/design/local-first-interactions.md §6；验证纯展示组件的注册使用）：

- `ui_preview_slider`（滑块本地估算费用）/ `ui_preview_segment`（分段切换数据视图）/ `ui_preview_toggle`（开关效果预览）/ `ui_preview_sort`（列表本地重排）。
- 全部声明 `interaction: { level: "L0", local: "view-only" }`——纯展示交互样板：交互只在客户端本地裁决、零回传；`deferrable` 语义随 interaction 声明为 false（L0 无挂起路径，行为不受影响）。
- **模型可见文本变更**：默认部署的工具词汇表新增上述 4 个工具的 name/description/schema（约 300-400 token 常驻）——不需要该词汇面的部署可用 `builtInTools` 裁剪（场景卡派生工具可裁）。
- 视觉组件由宿主注册（workbench-ui `previewProbeCards` / playground 演示页）；未注册视觉的宿主走既有 fallback 卡。
