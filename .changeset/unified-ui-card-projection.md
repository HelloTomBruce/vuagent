---
"@vuagent/protocol": minor
"@vuagent/ui": minor
"@vuagent/stream-domain": minor
"@vuagent/workbench-ui": minor
"@vuagent/server": minor
---

统一引擎卡片投影与动态 UI 卡渲染：

- `@vuagent/protocol` 新增 `card-projectors.ts`：`registerToolProjector` / `projectToolCard` 纯函数注册表，内置 `bash_run → ui_terminal_log` 与 `fs_edit → ui_code_diff`，支持宿主为自定义工具（如 `ui_deploy_status`）注册投影器。
- `@vuagent/ui` 默认注册表新增 `ui_terminal_log` 组件适配器（含结构化字段→本地化状态行/输出组装与旧 `{title, lines}` 兼容）。
- 服务端执行器与前端 reducer 共用同一投影器，产出卡片统一为 `type: "ui"`；`bash_run` 成功时仅保留终端卡（单卡治理），失败/沙箱拒绝时保留调用链卡供展开诊断。
- `CardRenderer.vue` 移除冗余的 `diff`/`terminal`/`metric` 硬编码分支，旧 checkpoint 中的这三类卡片经只读兼容映射走同一 `AgentUIRegistry` 渲染，宿主覆盖内置组件时新旧卡片一并生效。
