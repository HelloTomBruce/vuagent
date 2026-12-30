# IM Channel 设计：把飞书/钉钉作为 vuagent 的移动端大管家入口

> 状态：草案（待评审）
> 日期：2026-12-30
> 关联：`docs/design/envoy-design.md`（mission 事件推送）、`docs/design/sandbox-hardfloor-plan.md`（审批闸）

## 1. 目标与非目标

### 目标

用户在飞书/钉钉里与 vuagent server 交互，**掌控所有工作区的所有会话**：

- 看全局：列出工作区、列出某工作区下的会话及运行状态（running / waiting-approval / idle / error）；
- 发起：进入某工作区发起会话、发消息（IM 消息 → `/api/chat`）；
- 审批：任何会话出现工具挂起（HITL）时推送 IM 交互卡片，用户在 IM 里 approve/deny（`/api/action/:actionId`）；
- 干预：中止会话（`/api/sessions/:id/abort`）、查看 envoy mission 状态。

### 非目标（MVP 明确不做）

- ❌ 不在 IM 里渲染富卡片流（协议卡片/envelope 的完整投影）——文本摘要 + 审批卡即可；
- ❌ 不做多租户/多人权限体系——单一管理员账号绑定（IM 侧校验发消息人 userId）；
- ❌ 不替代 console——console 仍是深度操作面（上下文检查器、成本观测等），IM 是轻管控面。

## 2. 关键架构决策

### D1：接入模式——长连接，不走 Webhook

飞书（`@larksuiteoapi/node-sdk` WSClient）与钉钉（Stream Mode）都支持客户端主动外连的
长通道。**无公网回调地址要求**——server 在家庭/公司内网即可用，这是选 IM 而非「公网开端口」
的根本原因。

### D2：通道层放哪——独立私有包 `packages/channel-feishu`（硬约束：不影响核心）

**独立性是本功能的硬约束**：主流程迭代不得被它影响。落地为三重隔离：

1. **包隔离**：新建私有 workspace 包 `packages/channel-feishu`（不发布，对齐
   stream-domain/workbench-ui 的 private 验证期模式）。飞书 SDK（`@larksuiteoapi/node-sdk`）
   等外部依赖**只进这个包**，`@vuagent/server` 的依赖树零新增；
2. **接线隔离（动态开关）**：serve 进程启动时 feature-detect——若 `@vuagent/channel-feishu`
   已安装且 `~/.vuagent/channels.json` 中 enabled=true 则动态 `import()` 启动；运行中可通过
   **管理面**动态开/关，无需重启（见 D2b）。CLI `--channel feishu / --no-channel` 仅作
   启动级覆盖（高级用法），不是唯一入口；
3. **依赖方向隔离**：depcruise 增加 forbidden 规则——`packages/server/src` 禁止 import
   `channel-*`；channel 只允许 import `@vuagent/protocol` 与 `@vuagent/server` 的
   **公开 HTTP/SSE 面**（自调用 REST，而非内部模块）。

### D2b：管理面——设置弹窗动态开关，不经 server 核心

console 设置卡与 channel 之间没有直连通道（console 只能说 HTTP）。方案：**channel 自托管
管理 API，CLI 只做 fetch 组合挂载**：

```
console「IM 通道」设置卡 ─▶ POST /api/channel/feishu/enable|disable|GET .../status
                              │
                    CLI serve 的 fetch 组合层（CLI 侧 ~15 行包装，非 server 路由）
                              │
                    channel 包自带的管理 handler（状态落 ~/.vuagent/channels.json）
```

- `/api/channel/*` 不进 harness 路由表——server 核心零改动；CLI 包装只拦这一个前缀，
  其余请求原样透传 `harness.app.fetch`；
- enable/disable 即改 `channels.json` + 热启/热停 channel 实例（进程不重启）；
- 管理面复用同一 Bearer token 鉴权（console 已持有 token，安全基线不豁免）；
- console 侧改动仅限 console-app 组合层新增一张设置卡（加法，不动既有卡）。

CLI flag 保留语义：`--no-channel` 强制禁用（环境变量同权）；
启动时未显式指定则按 feature-detect + `channels.json` 决定。

### D3：事件面——P0 零侵入，不扩展核心 EventSink

~~原方案：给 `HarnessOpsEvent` 增加 `suspended` 类型~~ **推翻**。已核实：`suspended`
本来就是协议流事件（`packages/protocol/src/stream-schema.ts:209`），且
`GET /api/action/suspended` 端点已存在（console 通知中心同款数据源）。

P0 channel 的全部数据获取走**公开接口，核心零改动**：

- 审批发现：轮询 `GET /api/action/suspended`（3s 间隔；console 通知中心已是此模式）；
- 会话进展：按需 `GET /api/sessions/:id/stream`（SSE）消费 `suspended`/`turn_finish` 等事件；
- 状态/成本/产出：`/api/sessions/:id`、`/api/finops/by-session`、`/api/workspaces/:id/git-status`；
- 指令执行：`/api/chat`、`/api/action/:actionId`、`/api/sessions/:id/abort`（channel 自带
  Bearer token 自调用，复用 server 安全基线，不豁免）。

代价是审批发现延迟从实时降到 ≤3s——对手机审批场景完全可接受。
（P2 可选优化：给核心**加法式**增加 `suspended` sink 事件类型， additive 不破坏，
届时再议；P0 坚决不动 core。）

### D3b：验证护栏——「独立性」必须可证明

- **diff 范围门**：P0 实现的验收标准之一——`packages/server/src`、`packages/protocol/src`、
  `packages/cli/src`（除 CLI 接线处 <20 行）的 git diff 为空或仅新增；
- **关停验证**：不传 `--channel` 时，行为与现状逐字节一致（现有全部测试不改一行通过）；
- channel 包自带独立测试套件（命令路由/审批桥/聚合器纯逻辑单测 + 飞书 SDK mock），
  核心测试门禁 `pnpm test` 的 server/protocol 部分不受影响。

### D4：会话模型——「大管家」不新建会话语义，全部复用现有 REST

IM 侧不发明新实体。IM 消息只是 REST 的另一种输入；IM 状态只有一个「当前聚焦会话」指针
（per IM 单聊/群 维度，存 channel 本地，不进主库）。

## 3. 交互设计（IM 侧命令面）

以飞书单聊为例（钉钉同构）：

| 用户输入 | 行为 |
|---|---|
| `帮助` / `/help` | 命令清单 |
| `工作区` / `/ws` | 列出所有工作区及会话概览（running/waiting 数） |
| `会话 <ws名>` / `/list` | 列出该工作区下会话及状态 |
| `进入 <会话摘要>` / `/use <n>` | 切换当前聚焦会话 |
| `新建 [标题]` / `/new` | 在聚焦工作区新建会话 |
| 直接发文本 | 发到聚焦会话（`/api/chat`），回复聚合后回推 |
| `停` / `/stop` | 中止聚焦会话 |
| `进展` / `/status` | 聚焦会话当前进展（见 §3.1） |
| `产出` / `/diff` | 聚焦会话成果产出（见 §3.1） |
| `任务` / `/missions` | envoy mission 列表与状态 |
| （无输入，被动） | 审批卡被动推送 → 点卡片按钮 approve/deny |

### 3.1 进展与产出查看（`进展` / `产出`）

「大管家」必须能回答两个问题：**它现在干到哪了** 和 **它到底改了什么**。

**`进展`** —— 数据源全部已有：

- 会话元信息与当前 turn 状态：`GET /api/sessions/:id`（running / waiting-approval / idle）；
- 正在做什么：channel 作为 eventSink 订阅者天然持有实时事件流
  （`turn_start` / `step_finish` / `tool_result`），展示「当前 turn 第 N 步、
  最近一次工具调用（如 `fs_edit docs/xx.md`）、已运行时长、token/成本
  （`GET /api/finops/by-session`）；
- 待审批/待答复：`GET /api/action/suspended` 过滤本会话。

输出形态（文本摘要，非全量转播）：

```
📊 「重构审批链路」 · 已运行 12 分钟 · 第 3 个 turn
  ▸ 正在执行：fs_edit packages/server/src/security.ts
  ▸ 已完成 7 步（4 读 / 2 改 / 1 测试）
  ▸ 成本 ¥0.41 · tokens 38k
  ⚠️ 无待审批
```

**`产出`** —— 三层递进，默认只给第 1 层：

1. **摘要层**（默认）：最近 1-2 个 turn 的 assistant 结论文本（已存库，按 turn 取尾段）
   + 本次会话累计改动文件清单（从 `tool_result` 事件累积 `fs_write/fs_edit/bash` 目标路径）；
2. **差异层**（回复 `diff`）：工作区 git 维度——`GET /api/workspaces/:id/git-status`
   + `git-file-diff`，展示「相对基线的变更文件 + 统计行数」；
3. **原文层**：IM 不适合贴大段 diff，回复「已生成摘要 + 深链」——P1 起卡片内附
   console 深链（`http://<host>:<port>/console?session=<id>`，需网络可达时才有意义），
   或按需发送单个文件的 diff 截断文本（≤IM 消息上限）。

设计约束：**IM 侧只做「读视角投影」，不发明新存储**。所有数据来自事件流累积 +
既有 REST，channel 内存里只保留轻量聚合状态（每会话的改动文件集合与最近摘要），
重启后靠「回放最近 turn + git-status」重建，不落盘。

**审批卡**：飞书 interactive card（按钮 approve/deny + 工具名/命令摘要 + 所属会话）；
点击 → 飞书回调（卡片回调走长连接 SDK 同通道）→ `/api/action/:actionId` → emit `resumed`
→ 更新卡片状态（防重复点击，卡片置灰并标注结论）。

**回复聚合**：agent 流式输出在 IM 里做节流合并（段落/句边界，≥2s 或 ≥200 字触发一次更新，
编辑同一条消息而非刷屏；飞书支持消息更新，钉钉用卡片刷新）。

## 4. 模块结构（独立包）

```
packages/channel-feishu/            # 私有包，不发布
  src/
    types.ts          # ChannelAdapter 接口: start/stop/onImMessage/...
    api-client.ts     # server REST/SSE 自调用封装（唯一触达 server 的层）
    router.ts         # IM 消息 → 命令解析 → api-client → 回复
    approval-bridge.ts# 轮询 suspended → 卡片 → 回调 → /api/action/:actionId
    digest.ts         # agent 输出聚合器（节流/段落边界）
    session-state.ts  # 聚焦指针 + 进展/产出聚合（内存态，见 §3.1）
    feishu/           # 飞书传输壳（长连接 SDK、卡片模板、回调验签）
  package.json        # deps: @larksuiteoapi/node-sdk, @vuagent/protocol
```

**管理面**（channel 包内）：`management.ts` 暴露 enable/disable/status HTTP handler，
状态持久化 `~/.vuagent/channels.json`；CLI fetch 组合层挂载 `/api/channel/*`。

router / approval-bridge / digest / session-state 是平台无关共享逻辑，
钉钉包（P1）复用它们，只换 `feishu/` 传输壳为 `dingtalk/`。

CLI 接线（`packages/cli/src`，改动控制在 <20 行）：fetch 组合挂载 `/api/channel/*`
到 channel 管理 handler + 启动时 feature-detect 动态加载：

```ts
const channelMgmt = await loadChannelManagement(); // feature-detect，包未装返回 null
const fetch = channelMgmt
  ? (req) => channelMgmt.handleIfMatch(req) ?? harness.app.fetch(req)
  : harness.app.fetch;
serve({ fetch, port, hostname }, ...);
if (channelMgmt?.isEnabled()) channelMgmt.start(); // 不影响 serve 主进程
```

## 5. 安全

- **绑定**：channel 配置 `allowedUserIds`（IM 侧用户白名单），非白名单发消息直接忽略；
- **复用 server 安全基线**：channel 内部走 REST 等价路径，Bearer token 校验不豁免；
  server 若已配 `VUAGENT_TOKEN`，channel 用同一 token 自调用；
- **审批卡防伪造**：卡片回调验签（飞书 token 校验/钉钉 sign），approve 只认回调不认文本；
- **红线复判**：approve/deny 语义完全等同 console 点击——服务端硬底线复判逻辑不变，
  IM 不引入新的旁路。

## 6. 分期（已拍板：先飞书，审批卡进 P0）

- **P0**：`packages/channel-feishu` 包框架 + 管理面（enable/disable/status +
  `channels.json` 持久化）+ 飞书长连接 + 命令面
  （工作区/会话/进入/新建/文本/停/进展/产出）+ suspended 轮询审批卡（approve/deny）
  + CLI fetch 组合接线 + console「IM 通道」设置卡（动态开关，不重启）。
- **P1**：钉钉 adapter（复用共享逻辑）；envoy mission 命令；回复聚合打磨（消息编辑式更新）。
- **P2**：多群/多会话指针；finops 日报推送；console 深链；可选的加法式核心
  `suspended` sink 事件（届时单独评审）。

## 7. 已拍板记录

1. P0 平台：**飞书**（卡片 SDK 成熟）；
2. 审批卡：**进 P0**（IM 入口的核心价值）；
3. 部署形态：随 serve 常驻；**设置弹窗动态开关为主入口**（D2b 管理面），
   CLI flag 仅作启动级覆盖；
4. 独立性（用户硬约束）：独立私有包 + feature-detect 动态加载 + depcruise 方向规则 +
   「核心零改动」diff 门——见 D2/D2b/D3/D3b。
