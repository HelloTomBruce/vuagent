# IM 通道：飞书作为移动端大管家入口

> `packages/channel-feishu`（private 验证期包）把飞书长连接接入 vuagent：在 IM 里掌控所有工作区的会话——查看状态/进展/产出、发消息驱动 agent、审批挂起动作（交互卡片）。独立私有包 + feature-detect 动态加载，`packages/server` 依赖树零新增，不装不影响任何主流程。

---

## 接入形态：长连接，不走 Webhook

飞书 `@larksuiteoapi/node-sdk` WSClient 客户端主动外连——**无公网回调地址要求**，server 在家庭/公司内网即可用。卡片按钮回调与文本消息走同一条长连接（v2 事件键 `card.action.trigger`）。

## 启用（console 设置 → IM 通道）

填写 App ID / App Secret（飞书开放平台自建应用，需开通机器人能力与 im 消息收发权限）→ 选择 **IM 工作区**（会话落点目录）→ 填用户白名单（飞书 open_id，fail-closed：空名单全拒）→ 启用。状态持久化 `channels.json`（路径见下），热启热停无需重启进程。

环境变量兜底：`VUAGENT_FEISHU_APP_ID` / `VUAGENT_FEISHU_APP_SECRET` / `VUAGENT_TOKEN` / `VUAGENT_CHANNELS_FILE`（通道状态文件路径，dev 与 CLI 各持一份）。

## 安全基线

| 层 | 机制 |
|---|---|
| 用户 | `allowedUserIds` 白名单，名单外静默拒收（不暴露通道存在）|
| 管理面 | 配置 token 时全部端点强制 Bearer（本地基线模式放行）；`enable` 字段白名单 + baseUrl 限 http(s) |
| 审批卡 | 只推**单聊**（群聊不学为目标）；卡片按钮只认回调 value，文本不构成审批 |
| 凭据 | appSecret/server token 掩码回显，不明文多出网络可读端点 |
| 单一消费者 | owner 锁（全局锁目录按 appId 键控，90s 心跳 TTL + pid 探活）——同凭据第二实例拒绝消费并显式报冲突，杜绝飞书随机路由导致的双回复/串台 |

## 命令面（斜杠与中文等价；自然语式如「看第 2 轮的结论」也可）

`帮助` `工作区` `会话 [名称]` `进入 <序号>` `新建 [标题]` `进展` `产出` `结论 [轮]` `挂起` `任务` `停` `解绑`；其他任意文本发给聚焦会话（无聚焦时自动在配置的落点工作区建会话，管家模式）。

会话落点解析顺序：配置的 IM 工作区按 id / 名称 / rootPath（`~` 展开）匹配；未配置或匹配不到**显式报错并列出可用清单**，绝不静默落第一个。

## 反馈模型

- 开 turn 即 ack（「已收到，会话开跑中」），长任务不再沉默；
- `进展`/`产出`/`结论` 数据源：SSE 订阅 + `fromSeq=0` 全量回放，冷会话兜底直读持久轮次——重启后查老会话仍有数据；
- 审批：轮询 suspended（3s）→ 推交互卡片 → 点击处置 → 卡片置灰（处置失败可重试，条目幂等）。

## 运行形态与可靠性

- **CLI serve**：`~/.vuagent/channels.json` enabled 即随进程拉起；
- **dev 栈**（`pnpm console`）：channel 独立管理进程（6882），`VUAGENT_CHANNELS_FILE` 指向 dev 数据目录，与 CLI 互不干扰；
- disable/enable 热启热停：stop = 逻辑死亡（事件入口短路）+ SDK `close({force})` 真断连；
- 回复渲染：多行走卡片 markdown（失败降级纯文本），短回执纯文本。

---

设计细节：仓库 `docs/design/im-channel-design.md`（架构决策 D1–D4）与 `docs/design/im-channel-reliability-plan.md`（运行时契约：单一消费者/投递语义/落点唯一化/生命周期/P0 反馈模型，含验收清单）。
