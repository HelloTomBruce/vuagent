/**
 * MCP 工具命名空间约定（mcp-host 注册 / 模式引用面 / 过期引用解析共用的唯一来源）：
 * 工具名 = mcp__<server>__<tool>；server 名不允许包含 "__"（McpPanel 名称校验）。
 */
export const MCP_TOOL_PREFIX = "mcp__";

export function isMcpToolName(name: string): boolean {
  return name.startsWith(MCP_TOOL_PREFIX);
}

/** MCP 工具名 → server 名；非 MCP 工具名或无法解析返回 undefined */
export function mcpServerOfTool(name: string): string | undefined {
  if (!isMcpToolName(name)) return undefined;
  const rest = name.slice(MCP_TOOL_PREFIX.length);
  const sep = rest.indexOf("__");
  return sep > 0 ? rest.slice(0, sep) : undefined;
}
