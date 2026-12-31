# IM Channel 可靠性契约：通道边界契设计（可靠性补维）

> 状态：已评审待实施
> 日期：2026-12-31
> 关联：`docs/design/im-channel-design.md`（原设计，本文件是其可靠性补维，不推翻 D2 三重隔离）
> 来源：最近 10 次提交（1bd3832…90835f7）多轴代码评审 + 实际使用反馈
> （IM 会话乱落工作区 / 消费延迟体感 / 重复消费）

## 0. 为什么补这份设计

原设计（im-channel-design.md）的硬约束「不影响主线」被落实为**结构性隔离**
（包隔离 / 依赖方向 / diff 门），这部分经受住了考验。但它没有定义 channel 与
运行环境之间的**运行时契约**：谁有资格消费事件、消息按什么语义被消费一次、
stop 意味着什么、会话落点由谁决定。实测暴露的三类症状全部落在这些空白区：

| 症状 | 根因（原设计空白） |
|---|---|
| 会话乱落其他工作区 | 落点策略不唯一（`/new` 的 `lastWorkspace`、chat 的 steward workspace、`ws[0]` 兜底三处各自为政）；双实例事件随机路由到不同 server |
| IM 消息消费延迟体感 | 回复链路 = 整个 agent turn（digest 未接线）；无排队回执、无 ack |
| 重复消费 / 重复会话 | stop 是 no-op → enable 双实例双回复；无 messageId 去重；chat() 建会话竞态（连发两条建两个会话）；无单一消费者约束 |

**设计修正原则**：隔离保障「坏了不连累主线」，契约保障「自己不坏」。二者并行。
另将 D4 的「不发明新存储」修正为「**不发明第二个存储引擎**」——channels.json
本来就是 channel 自有存储，跨进程需要一致的事实（落点 / 聚焦 / owner）应住
在那里；内存只放可丢的派生缓存。

## 1. 契约 1：单一消费者（owner 锁 + 统一实例上下文）

同一飞书应用凭据（appId）在任一时刻**只允许一个实例消费事件**。飞书服务端
在多条 WS 长连接并存时会随机路由事件，因此唯一性必须由客户端自证。

### channels.json owner 段

```jsonc
{
  "owner": {
    "instanceId": "cli-6880-abc123",   // <启动形态>-<port>-<随机短 id>
    "pid": 12345,
    "apiBaseUrl": "http://127.0.0.1:6880",
    "heartbeatAt": 1767153600000       // epoch ms，每 30s 刷新
  }
}
```

- **启动时**：读锁 → 若存在且 `now - heartbeatAt < 90s`（3 个心跳周期）且 pid
  存活 → 拒绝消费（事件入口短路），管理面 `/status` 返回显式冲突：
  「实例 X（pid Y → server Z）正在消费此应用，本实例已挂起」；
- 心跳过期或 pid 已死 → 允许接管（写自己的锁）；
- 正常 stop → 清锁释放。
- 吸收原 `VUAGENT_NO_CHANNEL=1` 的「文档式嘱咐」为运行时强制。

### 统一实例上下文（InstanceContext）

`dataDir + apiBaseUrl + channelsFile` 三者一体的启动参数对象，
console-dev 与 CLI 各构造一份传给 channel。合并吸收现在散落的
`VUAGENT_CHANNELS_FILE` / `CHANNEL_MGMT_PORT` / `PORT` 三个 env 开关
（env 保留为显式覆盖，不再是唯一喂值通道）。

## 2. 契约 2：投递语义（恰好一次的口径）

事件入口（transport）到 router 之间定义四条规则，全部 channel 包内实现：

1. **per-chatId 串行**：同一会话（chatId）的消息顺序处理；不同会话并发。
   排队中的第二条消息**立即回执**「⏳ 前一条还在处理，已排队」；
2. **messageId LRU 去重**（容量 2000）：WS 重连 / SDK 重投场景同一条
   事件只处理一次；
3. **建会话 in-flight 锁**：chat() 无聚焦自动建会话时，focus 先置
   `pending` 再 `await createSession`——并发第二条消息看到 pending 即复用
   等待，不再各建一个会话；
4. **异常兜底回执**：transport 事件入口 try/catch，handler 抛出（如
   server 5xx 的 ApiError）时向原 chatId 回「⚠️ 处理失败：…」，
   IM 用户不再静默失联。

## 3. 契约 3：落点策略唯一化 + 聚焦持久化

- **`resolveStewardWorkspace()` 唯一落点函数**：`/new` 与「开口即对话」
  共用；解析顺序 = 配置的管家工作区按 id / name / rootPath（~ 展开）匹配；
  未配置或匹配不到 → 显式报错并列出可用工作区（沿用 23284b8 已拍板语义，
  绝不静默 `ws[0]`）；
- **删除 `lastWorkspace` 概念**：无参「会话」命令不再隐式改写新建落点；
  只有显式 `会话 <名称>` 才是查看语义，不产生副作用；
- **聚焦持久化接线修复**：冷启动路径传 `initialFocus`；
  `onFocusPersist` 赋值移出 `onFocusChange` 回调（首次聚焦不再丢失）；
- **steward.mode 接线**：`ChannelsFile.feishu` 补 `mode` 字段，
  `resolveChannelConfig` 组装 `steward: { workspace, mode: f.mode ?? "steward" }`
  ——修复「IM 会话拿全量工具」的安全级断线；router 测试改走
  `resolveChannelConfig` 装配而非手拼配置。

## 4. 契约 4：生命周期按 SDK 现实降级

SDK 现实（`@larksuiteoapi/node-sdk` 1.78）：WSClient **无 close API**。
因此 stop 的语义定义为**逻辑死亡**，不依赖连接关闭：

- `stop()`：置 `closed = true` + `handler = null`；
  `handleMessageEvent` / `handleCardActionEvent` 入口检查 `closed` 短路返回
  ——旧实例即便连接仍收事件也不再应答；
- `enable` 前：管理面校验 owner 锁无存活持有者（见契约 1），
  杜绝「旧实例连接未死 + 新实例连接」并存；
- SDK 后续版本若提供真 close，则升级为真断连，逻辑死亡作为兜底保留；
- 钉钉 adapter（P1）自第一天按此模式实现。

## 5. 契约 5：P0 最小反馈模型

不等 P1 的完整 digest 流式推送，P0 先消除「失联体感」：

- `chat()` 发出即回 ack：「✅ 已收到，会话开跑中…（完成后自动回复）」；
- turn 结束回结论 + 成本（现状已有）；
- 冷启动 / 热启两条路径统一 `buildRuntime` 组装（消除接线不一致）。

流式 digest（节流聚合、消息编辑式更新）仍留 P1。

## 6. 验收护栏（D3b 补一条：通道自身正确性）

原 D3b 的三道门（diff 范围 / 关停一致 / 独立测试）全部保留。新增
**通道自身验收用例**（channel 包内 mock 测试，`pnpm test` 核心部分不受影响）：

- [ ] disable 后事件无应答（closed 短路生效）
- [ ] disable → enable 后无重复回复（双实例不并存）
- [ ] 双实例同凭据启动：第二实例拒绝消费 + 管理面显式冲突
- [ ] owner 心跳过期后可接管；正常 stop 清锁
- [ ] 同 chatId 并发两条消息只建一个会话（in-flight 锁）
- [ ] 重复 messageId 只处理一次（LRU 去重）
- [ ] 无聚焦时第一条消息落点 = 配置的管家工作区；未配置/不匹配 → 显式报错
- [ ] 重启后 IM 聚焦恢复（initialFocus 接线）
- [ ] handler 抛异常时用户收到失败回执
- [ ] IM 建会话带 steward.mode（管家模式生效，白名单工具面）

## 7. 主线零影响论证

- 全部改动位于：`packages/channel-feishu`（代码 + 测试）、channels.json 格式
  （channel 自有文件）、本设计文档、console 面板一条 owner 冲突错误文案；
- **server / protocol / cli 的 diff 门继续成立**（cli 仅实例上下文构造处
  小幅调整接线参数，depcruise 方向规则不变）；
- 「不传 channel 时行为与现状一致」的关停验证保留；
- 实例上下文统一是**删 env 开关的净简化**（3 个 env → 1 个参数对象）。

## 8. 实施顺序（对应工作区任务 TASK-194…201）

1. 本设计文档（TASK-194）；
2. 清当前 HEAD 两个门禁红灯（TS6133 / stream-domain 词表漂移，TASK-195）；
3. 契约 1 owner 锁 + 实例上下文（TASK-196）；
4. 契约 4 stop 逻辑死亡（TASK-197，依赖契约 1 的 enable 校验）；
5. 契约 2 投递语义（TASK-198）；
6. 契约 3 落点 + 聚焦 + steward.mode（TASK-199）；
7. 契约 5 ack 反馈（TASK-200）；
8. 通道验收套件 + 全门禁回归（TASK-201）。

完成后停在工作区，不提交（AGENTS.md 红线：commit 需用户明确指令）。
