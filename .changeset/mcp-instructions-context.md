---
"@vuagent/server": minor
---

MCP server 全貌注入 system prompt：连接握手时缓存 InitializeResult 的官方 instructions 字段（server 作者撰写的使用说明）与 serverInfo，经 `mcp-servers` 提示块注入模型上下文——模型开局即知各 MCP server 是谁、官方建议怎么用、命名空间工具如何配合，不再只靠零散的工具 description 猜测。仅 instructions 非空的 server 成节（不截断，完整交付）；server 级开关关闭的 server 自然不在投影中（无连接），工具级开关不影响全貌注入（instructions 描述 server 整体，与个别工具启停正交）。
