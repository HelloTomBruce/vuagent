---
"@vuagent/server": minor
---

feat(server): builtInTools 注册裁剪——bootstrap 级部署形态工具面

`ServerOptions.builtInTools: { include?, exclude? }`：部署形态决定内置工具面。
裁掉的内置工具不进 registry、不进系统提示词工具目录（省 token 且模型不会尝试
调用）、/api/tools 不可见、运行期 PATCH 404。

- include 缺省全量（不传零差异）；include/exclude 互斥（同给启动报错）；include
  空数组同样报错（显式传入不得静默回退缺省）；未知名 fail-fast（报错附可裁清单——
  CoreSystemTools/bash_run/glob/grep/web_fetch/web_search/skill/finish_task/
  context.*/tool_search + AllBuiltinTools(ui_* 契约) + 默认场景组件）。
  注意：可裁清单在注册过程中收集——**条件注册的缺席者不在列**（如未配置搜索 key
  时的 web_search），此时 include/exclude 写 web_search 会按未知名 fail-fast 报错
  （报错清单自洽，指引改配置而非静默忽略）
- 作用域 = 内置系统工具 + 内置 ui_* 契约工具；customTools / customUIComponents /
  MCP 为宿主自有面，不受影响
- 与运行期启停（toolConfigRepo/PATCH）正交：那层管「注册但禁用」，本层管「存在」
