# Console 能力下沉子包设计：让「console 级能力」成为用户可搭配的积木

> 状态：**已拍板，实施级详细设计见 [console-capability-packages-p1-design.md](./console-capability-packages-p1-design.md)**（2026-12-14 拍板：两包拆分 / 子包 private 起步 / TurnView 超集不强行归一 / P4 按需下沉；本文档保留为总纲与能力盘点，实施细节以详细设计为准）
> 事实基础：console 包 10,023 行，其中可复用能力层约 2,864 行（api client 895 / reducer 444 / useSessions 406 / CardRenderer 331 / 运行态 hooks 集群 ~350 / 过程折叠与查表渲染 ~300）——这些是历经 0.7→0.13 十余轮打磨的成熟实现（双卡治理、seq 重连、deny-wins、墙钟倒计时、过程折叠），当前**锁死在 console 包内**，其他宿主用不到。
> 定位主张：**产品包（console）是子包的组装物**——console 瘦身为「布局 + 组网 + 产品化拼装」，能力全部下沉为可独立安装的子包。

## 0. 目标与非目标

**目标**：用户像搭积木一样组合 vuagent 能力——只要消息流用 MessageStream + 数据域用 stream-domain；要会话管理加 sessions；要仪表加 ops-ui。console 自身反向消费这些子包（迁移即验证，不出现「第二个实现」）。

**非目标**：不把 console 的产品布局（三栏/侧栏/设置弹窗）做成可复用组件——那是产品形态，不是能力；不改 harness 服务面；ui 包既有导出面零破坏。

## 1. 能力清单盘点（console 源码事实 → 归属判断）

| 能力 | console 现状 | 通用化判断 |
|---|---|---|
| 流归约（双卡治理/supersede/挂起分流/seq） | stream/reducer.ts 444 行 | **高**——所有 harness 宿主的共同需求，ui runtime 的块物化是它的「轻量版」 |
| 多会话数据域（运行态/缓存/后台流/会话 CRUD） | useSessionRunRegistry + useSessions + useChatStream ~700 行 | **高**——多会话工作台的标配 |
| Harness API 客户端（SSE 开流/信封提交/中止/配置） | api/client.ts 895 行 | **高**——自建数据域宿主最难自写的部分（半包/CRLF/abort/422 分类） |
| 交互提交三分流（submit/patch/cancel + 422 回显） | CardRenderer onSubmitAction ~120 行 | **高**——与 ui form-errors 通道咬合 |
| 上下文仪表（usage→分段/窗口/计费） | useContextGauge + UsagePanel ~300 行 | **中高**——观测刚需 |
| 计划条 / 中止编排 / 过程折叠 | useAgentPlanState + useTurnAbort + auto-collapse ~180 行 | **中** |
| 卡片查表分发（registry 查表 + propAdapter + 降级卡） | CardRenderer 通用段 | **高**——但与 ui VaAgentRenderer/MessageStream 有重叠（见 §2 归一） |
| Git 面板 / 终端面板 / 设置弹窗群 / 模型供应商面板 / MCP 面板 | components/GitPanel 等 | **中低**——产品化组件，Phase 后置（先以「保留在 console」为缺省，按需逐个下沉） |

## 2. 包拆分方案（推荐：两包 + ui 扩展）

```
@vuagent/protocol ────────────── 契约（不动）
@vuagent/server ──────────────── 执行（不动）
@vuagent/ui ──────────────────── 渲染原语 + 开箱路径（runtime/MessageStream/AgentChat）
@vuagent/stream-domain（新增） ── 数据域层：console 能力下沉的主战场
    ├─ reducer（HarnessStreamEvent → TurnView 归约，双卡治理/supersede/seq）
    ├─ api client（SSE 开流/信封提交/中止/工具与会话查询；fetch 可注入）
    ├─ useChatStream（编排：发送/钉底联动/中止/turn 生命周期）
    ├─ useSessionRunRegistry + useSessions（多会话运行态/缓存/CRUD）
    ├─ useTurnAbort / useAgentPlanState
    └─ 视图模型类型（TurnView/TurnBlock/ActionCard——console types.ts 泛化版）
@vuagent/workbench-ui（新增，可后置）── console 级组合组件
    ├─ VaToolCallCard 呈现封装 + CardRenderer（查表分发 + 信封三分流 + 降级卡）
    ├─ AssistantTurn（过程折叠摘要条）
    ├─ ContextGauge 仪表 + UsagePanel
    ├─ DockedPlanBar / TurnList
    └─ 依赖：@vuagent/ui + @vuagent/stream-domain
@vuagent/console ─────────────── 产品壳：布局/组网/设置弹窗群，反向消费上述两包
```

**关键取舍**：
1. **数据域与 UI 分包**——自建数据域宿主（console 定位）只拿 stream-domain + ui 渲染原语即可；一站式宿主继续用 ui 的 VaAgentChat。两条合法路径各自有成熟包支撑。
2. **归一重叠**：stream-domain 的 reducer 与 ui runtime 的块物化是「同一协议的两种消费形态」（console 级多会话/双卡 vs 轻量单流），**有意保留双形态**并在两包文档互链（v3 设计已裁定 console 零改动合法）；但 `sse.ts` 与 `form-errors.ts` 这两个**完全同实现**的文件必须单轨——console 改为消费 ui 导出（已同源，Phase 2 完成的收口延续）。
3. **依赖方向**：stream-domain → protocol（类型）+ 零 UI 依赖；workbench-ui → ui + stream-domain；console → 全部。ui 不反向依赖新包（保持轻量开箱）。

## 3. API 面草案（stream-domain）

```ts
import { createChatDomain } from "@vuagent/stream-domain";

const domain = createChatDomain({
  apiBaseUrl: "...",
  fetch?: ...,                    // 注入（测试/代理）
  onEvent?: (e: HarnessStreamEvent) => void,
});

// 多会话数据域
domain.sessions.list(); domain.sessions.create(wsId);
domain.openTurn(sessionId, prompt, opts);   // 返回响应式 TurnView（blocks/cards/thought/isStreaming）
domain.submitAction(actionId, envelope);    // 信封三分流 + 422 回显（form-errors 通道）
domain.abort(sessionId, reason?);
domain.connectSession(sessionId);           // 断线重连（seq 游标 + 环形缓冲重放）

// TurnView（泛化自 console MessageTurn）
interface TurnView {
  id; role; content; thought; thoughtExpanded; isStreaming;
  blocks: TurnBlock[];               // text|card 时序保序
  cards: ActionCard[];               // toolcall/approval/form/diff/metric/terminal/tree/trajectory/ui
  trajEvents; lastSeq; abortedReason;
}
```

`workbench-ui` 组件全部 props 驱动消费 TurnView（console 的 AssistantTurn/CardRenderer 原样上移，props 类型泛化）。

## 4. 迁移路径（console 反向消费 = 迁移即验证）

| 阶段 | 内容 | 验收 |
|---|---|---|
| P1 提炼 stream-domain | reducer/api-client/hooks 上移（types 泛化）+ console 反向 import | console 208 测试全绿（测试随迁）+ typecheck |
| P2 提炼 workbench-ui | AssistantTurn/CardRenderer/UsagePanel/DockedPlanBar 上移；console 模板换用 | console 视觉走查零差异（截图比对） |
| P3 文档与样例 | stream-domain 的「自建数据域快速上手」进 docs（对标 VaMessageStream 场景 2.1 的 console 级版本） | 一篇可复制的集成文 |
| P4（可选后置） | 产品化组件逐个下沉（Git/终端/模型面板） | 按需 |

## 5. 风险

| 风险 | 对策 |
|---|---|
| 提炼过程「抽象漂移」（为通用而改坏 console 行为） | 铁律：P1/P2 只**搬移+泛化类型**，不改行为；console 测试随迁作回归锚 |
| 双实现回潮（ui runtime vs stream-domain 各自演化） | 两包共享同一协议测试语料（HarnessStreamEvent 固定序列快照，双方归约结果快照比对）；sse/form-errors 单轨已收口 |
| 公共面膨胀 | 子包 private 起步（0.x 按需发布），导出面经 changeset 评审 |
| 循环依赖 | 依赖方向单向（§2），CI 加 dependency-cruiser 断言 |

## 6. 与既有设计的关系

- v3（注册即渲染）落地了 ui runtime 路径的「开箱即用」；本设计补齐**另一条腿**：console 级「自建数据域」的成品化——两条路径从「console 独享 vs ui 独享」变为「用户可搭配的连续谱」。
- VaMessageStream 的输入契约（ChatMessage 块模型）与 stream-domain 的 TurnView 的映射关系在 P1 明确（TurnView 是超集：多 cards/traj/seq；提供 `turnToChatMessages` 适配器供喂入 VaMessageStream 的轻量场景）。

## 7. 待拍板

| # | 决策点 | 建议 |
|---|---|---|
| 1 | 包数量：stream-domain + workbench-ui 两包 vs 合一包 @vuagent/console-core | **两包**（数据域无 UI 依赖，轻量宿主不必装组件） |
| 2 | 发布形态：子包 private 起步 vs 随 0.14 直接 npm 发布 | **private 起步**（console 反向消费验证一个迭代后再发布） |
| 3 | TurnView vs ChatMessage 的模型归一方向 | TurnView 为超集 + 提供适配器（不强行归一，尊重两种消费形态） |
| 4 | P4 产品化组件下沉的范围 | 按需（每下沉一个走独立 changeset） |

## 参考

- 事实来源：packages/console/src/console（10,023 行盘点见 §1）
- 既有定位文档：streaming-hooks（自建数据域）· suspension-renderer-design v3（两条合法路径）
- 单轨先例：Phase 2.1 registerCardComponent 桥接（本设计 §2 取舍 2 的延续）
