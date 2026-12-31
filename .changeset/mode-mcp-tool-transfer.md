---
"@vuagent/console": minor
"@vuagent/server": minor
---

模式编辑器：MCP 工具从「工具面」穿梭框迁到「MCP 面」穿梭框，按 MCP server 分组树形展示（父节点三态整组、子节点逐工具）。

- **@vuagent/console**：工具面选项排除 MCP 工具；MCP 面改为 MCP 工具集（`mcp__<server>__<tool>`，按 server 分组树形）；旧版散落在 `mode.tools` 里的 MCP 工具与 `mode.mcp` 里的 server 名在打开编辑器时迁移/展开（离线/未连接 server 的引用原样保留，不因注册表不完整丢失），保存统一写回 `mcp` 面并写入 `mcpToolRefs: true` 标记（同时保留 `tools.stewardToolset`）。
- **@vuagent/server**：面语义显式版本化——`mcpToolRefs: true`（或 `mcp` 引用已是 MCP 工具名）按新口径解析：`mode.tools` 只裁剪非 MCP 工具、MCP 工具由 `mode.mcp`（MCP 工具名，兼容旧 server 名）门控；无标记的存量模式按旧口径解析（`mode.tools` 白名单同时门控 MCP 工具，`mode.mcp` 只用于 brief），避免存量模式被静默放宽；系统提示词 MCP server 全貌块按 MCP 面同源裁剪；`staleRefs.mcp` 按 MCP 工具名/在册 server 名判定；`enabled: []` 统一为白名单为空 = 全禁。
