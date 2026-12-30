# 管家模式设计：IM 驱动的 console 操控 agent

> 状态：草案（待评审）
> 日期：2026-12-30
> 前置：`docs/design/im-channel-design.md`（P0 已落地：飞书通道/审批桥/管理面）

## 1. 目标

IM 聊天接入的不是一个死板的命令路由器，而是一个**跑真实 LLM 的管家 agent**：

- 所有 IM 发起的会话归属一个**特定工作区（管家工作区）**；
- 该工作区内的会话获得一套**管家工具集**——不是 fs_read/bash_run，而是操控
  console 所需的管理工具（工作区/会话/任务的全生命周期操控）；
- 用户用自然语言说「帮我在 fastech-web 里起个会话跑测试」「把那个卡住的会话停掉」，
  管家自己调工具完成，而不是逐条敲命令。

## 2. 核心架构决策

### D1：管家工作区 = workspace 实体上加 `steward` 标记

`WorkspaceEntity` 增加**可选**字段 `steward?: true`（加法演进，向后兼容；协议字段
三处同步纪律：protocol schema / ui vendored 拷贝 / server emit——check-protocol-sync
卡口把关）。通道配置 `channels.json.feishu.stewardWorkspace` 显式指定管家工作区
（name 或 id）；IM 新建会话默认落这里，兜底链：显式配置 > 第一个 steward 工作区 >
第一个工作区。

### D2：管家工具集——**server 进程内新工具**，直调内部仓储，不走 REST 自调用

IM 通道（channel 包）继续只走公开 HTTP 面；但**工具**是 server 概念，必须实现为
server 工具（TypeBox schema、挂 approval 阶梯、受硬底线约束），在会话的 agent loop
里被 LLM 调用。新增 `packages/server/src/tools/steward/`：

| 工具 | 能力 | 风险档 |
|---|---|---|
| `workspace_list` | 列出工作区 + 会话概览 | auto（只读） |
| `workspace_create` | 新建工作区（name + rootPath，走既有 rootPath 白名单校验） | review |
| `session_list` | 列某工作区的会话及状态（running/waiting/envoyAlive） | auto（只读） |
| `session_detail` | 单会话详情：最近 turn、成本、挂起项 | auto（只读） |
| `session_create` | 在指定工作区新建会话（带标题/初始 systemContext） | review |
| `session_send` | 向目标会话发送用户消息（驱动其 agent 续跑；SSE 等终态返回结论摘要） | review |
| `session_abort` | 中止目标会话 | review |
| `mission_dispatch` | 已有 dispatch_mission 的管家语境薄封装（见 D3） | 复用现有档位 |

实现要点：直调 `workspaceRepo` / `sessionRepo` / `executionHub`（进程内，与 REST
路由同一层），**不是** channel 那种 fetch 自调用——工具在 agent loop 内执行，没有
HTTP 往返，天然受工具守卫链/硬底线/审批闸约束。

### D3：「跨工作区干活」复用 envoy 派发，不重造编排

管家不要自己 `session_send` 去驱动别的 agent 干重活——那是和 envoy 重复的编排轮子。
设计取向：

- **操控类**（看状态/建会话/停会话/建工作区）→ 管家自己用上面工具直接干；
- **干活类**（在目标工作区跑测试/改代码）→ 管家 `dispatch_mission` 派特使，
  **envoy 增加 `workspaceId` 参数**（加法：mission 从管家所在工作区派发、落地在
  目标工作区跑 fs/bash），特使的审批事件回流管家会话 → 经既有 approval-bridge
  推到 IM 卡片。

这一步是 server 的**加法改动**（mission schema + envoy 启动时解析 workspaceId 并
切换工作区根），需要单独立项评审（涉及沙箱 rootPath 切换）。

### D4：工具面挂载——workspace 级注入，复用既有「请求级工具白名单」机制

server 已有请求级工具白名单（core/types.ts）。挂载规则：

- 会话所属 workspace `steward === true` → 注入管家工具集（追加，不裁剪普通工具？
  **裁剪**：管家工作区禁 bash_run/fs_write——管家的手是管理工具，不是 shell，
  攻击面更小）；
- 非 steward 工作区会话完全不受影响（独立性红线不变）。

## 3. IM 侧联动（channel 包，纯加法）

- `channels.json.feishu.stewardWorkspace` 字段 + 面板加「管家工作区」选择
  （下拉列 server 工作区）；
- router `新建` 落点改为 stewardWorkspace 兜底链（解决「第一个工作区」误落）；
- 聚焦指针持久化（channels.json 记 chatId→sessionId），重启不再要求重新「进入」；
- 无聚焦时直接发文本 → 不再回引导语，而是**自动在管家工作区建会话并转交**
  （管家模式的自然语义：开口即对话）。

## 4. 分期

- **P0-a**：D1 工作区标记 + D2 管家工具集（先只读 + workspace_create + session_create/
  abort）+ D4 挂载裁剪 + channel 落点联动（stewardWorkspace + 持久聚焦 + 开口即对话）。
- **P0-b**：`session_send`（驱动目标会话）。
- **P1**：D3 envoy workspaceId 落地（跨工作区干活）——单独设计评审沙箱切换。
- **P2**：钉钉 adapter 复用管家模式。

## 5. 安全红线复判

- 管家工具全部走 server 工具守卫链：workspace_create 的 rootPath 受
  `VUAGENT_WORKSPACE_ROOTS` 白名单约束；session_send/abort 属非硬底线执行类，
  默认 review 档 → 挂起时照常经 approval-bridge 推 IM 卡片；
- 管家会话自身禁 fs_write/bash_run → 管家无法绕过工具直接碰文件系统；
- 硬底线（dangerous bash 等）在特使/目标会话侧照常生效，管家没有任何旁路。

## 6. 待拍板

1. P0-a/P0-b/P1 分期确认（推荐按上文顺序）；
2. 管家工作区文件系统是否完全只读（推荐：禁 fs_write/bash_run，只留 fs_read 供看状态）；
3. `session_send` 驱动别的 agent 是否进 P0-b（涉及并发与体验设计，稍重）；
4. envoy workspaceId（P1 跨工作区干活）是否如上复用 envoy 而非新造编排。
