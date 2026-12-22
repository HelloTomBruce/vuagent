---
"@vuagent/server": minor
"@vuagent/ui": minor
---

工作区体验三连修（去重 / 装配 / 布局）+ hero 布局调整：

- **工作区目录去重**（用户需求：目录已在列表时选中既有项，不重复建卡）：`pick-directory` 与 `POST /api/workspaces` 两条创建路径按 `path.resolve` 规范化路径去重——命中返回既有实体（200）而非新建（201）；console 手动路径分支客户端预检 + info toast「已为你选中」。**契约变化**：重复路径创建的响应由 201 变 200（body 为既有实体）——直接调 REST 的消费方请注意。已知局限：path.resolve 不解析符号链接、不折叠大小写。
- **交互装配补齐**（console 漏接，全部静默失效）：Console.vue 给 `useWorkspaces` 补 `toaster`/`confirm`/`inputText` 注入——重复选中提示、选择框忙提示、创建失败提示恢复；**删除工作区的二次确认模态从静默失效恢复为真的会删**（行为恢复，注意）；`pickDirectory` 结果带 `existed` 标志，系统选目录命中重复也弹提示。
- **VaEmptyHero**：工作区卡行改单行 flex 横向滚动（多卡不再换行挤压 hero）；**移除行尾「新建工作区」虚线卡与 `createWorkspace` 事件**（创建入口收敛到侧栏菜单/空态引导条/⌘K；0.x 移除事件属 API 面收窄，消费方若依赖请改用侧栏入口）；清理孤儿 locale 键 `emptyHero.newWorkspace(Hint)`。
- **VaSessionTree**：工具条（新建会话/新建工作区/搜索）固定不动，工作区列表区 `flex:1 1 auto` 独立滚动（basis auto：有界宿主 grow 填满、无界宿主按内容取基不塌缩）；归档 toggle 固定底部、展开列表 max-height 200px 自滚动；console 侧栏宿主滚动权下放内部（`overflow:hidden`）。

验证：8 包 2714 例 / typecheck 12 包 / locale parity（579 键）/ tokens / registry 自包含全绿；独立评审（1 Required flex 塌缩 + 4 项打磨）全部修复。
