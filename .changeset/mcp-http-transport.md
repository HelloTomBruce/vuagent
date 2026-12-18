---
"@vuagent/server": minor
"@vuagent/console": patch
"@vuagent/stream-domain": patch
---

MCP 支持 http（Streamable HTTP）transport 与懒重连容错：

- 配置新增 `type`（stdio 缺省 | http）、`url`、`headers`（静态鉴权头，如 Bearer token；明文存 mcp.json 与 env 同级）——存量配置零迁移；
- http 走 SDK StreamableHTTPClientTransport，SSE 断流自动重连内置（500ms 起步指数退避，maxRetries 3）；
- 懒重连容错（stdio/http 统一）：工具调用时若连接已死亡自动重连一次再执行，disabled 状态不复活，重连失败落工具错误通道；
- console MCP 面板：连接类型选择（本地进程 / 远程 HTTP）字段联动、编辑回显、导入 JSON 支持 http 形态、列表行展示服务地址；
- serverBriefs 握手全貌投影对 http server 自动生效（instructions 与 transport 无关）。
