---
"@vuagent/protocol": minor
"@vuagent/server": minor
"@vuagent/ui": minor
---

本地优先交互（local-first interactions）——纯展示交互与编辑增量留在客户端，终态一次回传（设计：docs/design/local-first-interactions.md；用户反馈：拖滑块看效果这类纯展示交互不该一个来回）：

- **protocol**：`UIComponentInteraction` 增 `local?: "view-only" | "edits-until-submit"` 正交声明（不进模型上下文，0 token）——view-only 仅合法于 L0（纯展示交互正名，永不出口）；edits-until-submit 仅合法于 L3（编辑增量本地累积、submit 一次全量）；`assertValidInteraction` 定义期把关组合（view-only⟺L0 / edits-until-submit⟺L3 / 互斥 / 拼写防护）。
- **server**：`ui_agent_plan` 声明 flip 为 `edits-until-submit`——该组件 patch 通道关闭，收到 patch 返回 422 `PATCH_LOCAL_MODE`（声明层拒绝，优先于挂起态诊断；落账后经 prior 恢复 toolName 同样命中）。未声明 local 的 L3 组件 patch 暂存语义（PatchStash/合并/幂等重放/多副本 409）不变。**模型可见文本变更**：① ui_agent_plan 工具描述协作纪律句由「避免频繁全量重发（patch 时代口径）」改为「挂起等待用户编辑/确认，不要轮询或重复调用」；② 「UI 交互结果说明」L3 句由「返回值是合并用户增量编辑后的输入数据」改为「返回值是用户编辑后的输入数据」——editedFields 保真后，编辑过步骤的计划摘要将如实含「步骤为用户亲自修改」口径（修复 patch 时代编辑信号丢失）。
- **ui**：agent_plan 注册层四通道改造——`update:steps` 只写本地镜像（零信封零网络来回）；confirm/retry 终态按镜像 dirty 位全量携带 steps 并如实上报 `meta.editedFields`（未编辑时与现状逐字节一致）；cancel 不变。runtime 增 `actionTransport` 注入缝（宿主接管提交通道，零 fetch；本地预校验/在途去重/乐观更新照常）——无后端宿主与 playground 演示的注入点，与 console CardRenderer 的 onSubmitAction prop 注入同一条设计硬边界。**样式修正**：`VaAgentRenderer.css` 根节点补 `padding: 14px 16px`——此前卡片内容（标题/步骤行/按钮）直接贴着状态边框渲染，自绘框组件（审批卡）也缺外圈空气；经 VaAgentRenderer 渲染的所有 agent 卡（playground/VaAgentChat 宿主/registry 分发）视觉更新。playground hooks 演示页新增 ui_preview_slider（L0 + view-only 拖滑块本地即时估算，零回传样板）与协作计划场景（actionTransport 信封日志面板即网络请求台账）。
