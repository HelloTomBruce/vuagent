# 注册即渲染总设计：挂起块统一（B）+ 一站式对话挂载（B+）

> 状态：**已实现（v0.14）**——B（挂起物化为块）与 B+（VaAgentChat v2 一站式挂载）+ VaMessageStream 均落地；
> 本文档 §待拍板已转为决议记录，实现偏差见各节「实现注记」。
> 方向：宿主接入 = 注册工具 + 注册组件 + 一个挂载点；渲染零处理，特殊调整仅剩「注册表覆盖 + tokens/slots」两个合法入口。
> 演进：v1（VaSuspensionRenderer 组件）经架构复审推翻 → v2（B：挂起物化为块）→ **v3（+B+：VaAgentChat 重构为内联 runtime 的一站式挂载点）**
> 定位对齐：本设计是「接入面收敛到官方 runtime」的完成态——宿主不写渲染逻辑，正如宿主不需要知道有几种工具卡。

## 0. 为什么 v1（宿主渲染组件）是错误层级

| 维度 | v1（宿主渲染组件） | B（块统一） | B+（一站式挂载） |
|---|---|---|---|
| 归轮问题 | 宿主手工映射 | **结构性消失**（块长在触发消息里） | 同 B |
| 提交通路 | 新设计注入契约 + 三分流提炼 | **零新面**（块路径 `submitAction` 现成） | 同 B，且胶水内化到组件 |
| 宿主渲染代码 | 减分支但保留块循环 | 减挂起 UI，块循环仍在 | **塌缩到 ~30 行**（chrome + 注册声明） |
| 渲染路径数 | 两条 | 一条（块），宿主仍手写循环 | 一条（块），**循环也在组件内** |
| `s.kind` | 渲染器分发输入 | 状态记录/遥测（渲染不消费） | 同 B |
| console | 需适配 | 零改动（自建数据域是其合法定位） | 零改动 |
| 工作量 | 1-2 人日 | 2-3 人日 | +3-4 人日 |

**关键洞察**：防重、预校验（`deriveResultSchema`）、422 回显、终态翻转——这些在块路径的 `submitAction` 管线里全部现成。挂起绕开块管线走独立数组，导致同样的事在挂起面重做一遍。v1 是在给重复实现提炼抽象；B 消灭重复本身；B+ 消灭「宿主手写渲染循环」这最后一处重复。

---

## 第一部分：B——挂起物化为组件块（B+ 的前置）

### 1.1 核心机制

`suspended` 事件到达时，runtime 在当前助手消息**物化一个组件块**，此后挂起就是普通的块：

```
suspended 事件（runtime useAgentChat）
  → resolveMaterialization(toolName)：
      registry 命中（L1/L2）→ componentName = toolName（ui_approval_card / ui_form / 声明组件）
      registry 未命中（审批闸工具如 bash_run）→ componentName = "ui_approval_card"
        + args 增形：{ title: `工具 [${toolName}] 申请权限`, detail: JSON.stringify(args), timeoutMs }
  → 当前助手消息 blocks.push({
      id: actionId,            // ★ 块 id = actionId → submitAction(actionId) 直通 /api/action/:id
      kind: "component",
      toolCallId: actionId,
      componentName,           // 渲染时派生（registry 单一事实源），不消费存储的 kind
      status: "executing",     // executing = 挂起中（VaAgentRenderer 仅 executing 放行提交——现成守卫）
      args: 增形后 args,
    })
  → suspensions 数组照旧记录（程序化状态面；渲染不再消费）

resumed 事件 → 块 status → done + result = payload（终态呈现走 propAdapter）
```

**提交通路零新增**：块提交 = 组件 `onSubmitAction(payload)` → 宿主（B+ 后为 VaAgentChat 内部）`submitAction(toolCallId, payload)` → 既有信封/本地预校验/在途去重/422 fieldErrors 就地回显/终态乐观翻转。

### 1.2 注册表增强（唯一的新面）

| 条目 | 增强 | 目的 |
|---|---|---|
| `ui_approval_card` propAdapter | ① `args.timeoutMs` → `countdown`（墙钟换算）② `ctx.result`（resumed 载荷）→ `status: approved/denied/done` 终态呈现 | 通用审批卡在块路径达到 console 卡片同等呈现 |
| L2 声明组件 | 零改动（args 即挂起参数，天然支持） | — |

### 1.3 风险与对策

| 风险 | 对策 |
|---|---|
| 审批闸通用卡呈现质量依赖 args 增形 | 增形规则单测钉死；propAdapter 增强同 PR |
| 挂起块与工具过程卡视觉重复 | 同 toolCallId 块已存在则跳过（幂等）；ui_form 直挂起无过程卡——真机确认 |
| L3 提示条消失 | `ui_agent_plan` propAdapter 已按 `args.collaborative + executing` 呈现协作态——计划卡自身即挂起呈现；真机确认后接受 |
| suspensions 数组与块双状态 | 数组降级为程序化状态面（测试/遥测/编程访问），渲染唯一事实源 = 块；resumed 双写同步由单测钉死 |
| 历史/刷新恢复 | 块随消息落库（checkpoint 快照），恢复后原样重现且归轮天然正确 |

---

## 第二部分：B+——VaAgentChat v2 一站式挂载

### 2.1 现状判词

`VaAgentChat` 现状是**纯展示壳**：宿主 props 喂纯文本 messages、composer 靠插槽自行接线；不内联 runtime、不渲染组件块、无 HITL/流式文本/思考框。这导致每个宿主手写 ~200 行胶水（runtime composable + blocks 循环 + 卡片分发 + HITL UI + composer 接线）。B+ 将其重构为**内联 runtime 的一站式挂载点**。

### 2.2 组件 API（v2）

```ts
// props
interface VaAgentChatProps {
  apiBaseUrl?: string;
  /** 响应式：变更时 clearMessages + 换会话（画廊 switchScene 的内建化） */
  sessionId?: string;
  title?: string;
  maxHeight?: number;
  /** 每轮随请求透传（permission / mode / safety / workspaceId…） */
  sendOptions?: Omit<SendMessageOptions, "apiBaseUrl" | "sessionId">;
  /** 首挂载 / 会话切换时的问候种子（种子助手消息） */
  greeting?: string;
  placeholder?: string;          // 空态文案（缺省「给 agent 一个任务开始对话。」）
  /** 输入区占位文案 */
  composerPlaceholder?: string;
  composerless?: boolean;        // 纯展示态（无输入区）
  /** 渲染 registry 未注册的普通工具过程块（降级卡，诊断用）；缺省 false = 静默 */
  showUnregistered?: boolean;
  /** 内置组件接入控制（per-instance 渲染闸，见 §2.5；不动全局注册表） */
  components?: {
    /** 允许渲染的内置组件名集合；缺省 = 全部（allow / deny 二选一，同时给出以 deny 优先） */
    allow?: string[];
    deny?: string[];
    /** 非允许组件的呈现：fallback 降级卡（缺省，信息可见）/ hidden 整块不渲染 */
    onBlocked?: "fallback" | "hidden";
  };
  /** 内建渲染特性开关（非组件类轻量特性，缺省全开） */
  features?: {
    thought?: boolean;             // 思考折叠框
    abortedBadge?: boolean;        // 中止归因徽标
    streamingIndicator?: boolean;  // 流式指示器
  };
}
// emits（runtime 事件透传——宿主联动/遥测的唯一挂钩，如画廊 activity 下行）
(e: "event", event: HarnessStreamEvent): void;
(e: "turn-end"): void;
(e: "error", err: unknown): void;
(e: "suspension", s: AgentSuspension): void;   // 挂起出现（宿主通知等）
(e: "ask-queued", prompt: string): void;       // 流式期间的驱动意图已入队（轮末下发）
(e: "scroll-to-bottom"): void;                 // 钉底跟随触发（宿主埋点/联动）
// slots
#composer   // 覆盖默认 VaComposer（自定义输入形态）
#empty      // 覆盖空态
// expose（编程访问；chips 等外部驱动用）
{
  ask(prompt: string): void;          // 发起一轮（= sendMessage(prompt, sendOptions)）
  submitAction(id, envelope): void;   // 高级宿主直用
  clear(): void;
  chat: UseAgentChatReturn;           // 完整 runtime 实例（逃逸舱）
}
```

### 2.3 渲染循环（组件内部，宿主不可见）

```
messages 循环：
  user → 用户气泡
  assistant →
    thought 块（合并为单组）→ VaThoughtBox（流式展开/完成后可折叠）
    text 块 → VaMarkdown（末块 streaming 态）
    component 块 → 接入策略闸（§2.5）：allow/deny 未命中 → fallback 降级卡 / hidden
               ↓ 通过
               VaAgentRenderer：
        componentName → registry 查表（挂起块 = B 物化块，同一路径）
        onSubmitAction → 内部 submitAction(toolCallId, payload)   ★ 交互胶水内化
        ask → 内部 ask                                            ★ L0 卡驱动对话内化
        未注册组件 → 缺省静默（普通工具过程块不属渲染面）；
                     仅 showUnregistered=true 时降级卡呈现（诊断用）
        已注册但被策略闸拦截 → fallback 降级卡（args 可见、交互闭锁；
                     L1/L2 内建交互卡豁免策略闸——挂起的唯一人工出口不可被关掉）
composer → 默认 VaComposer（v-model 接 runtime.sendMessage；#composer slot 覆盖）
钉底 → useStickToBottom（上翻不拽回）
 aborted 徽标 / streaming 指示器 → 内建
```

### 2.4 `ask` 能力下沉（L0 卡驱动对话的去接线化）

- `VaAgentRenderer` 新增 prop `ask?: (prompt: string) => void`，透传进 `propAdapter` ctx：`{ toolCallId, status, result?, onSubmitAction?, ask? }`
- `registerCardComponent` 自动包装器在 sanitize 之外**无条件合并标准回调**（`onSubmitAction` + `ask`；拍板 #3）——组件未声明对应 prop 时 Vue 静默丢弃，无副作用；⚠️ 合入会覆盖 adapter 返回的同名键
- 场景卡迁移：`emit("quick", p)` → `ask?.(p)`（实际 **2 张**卡有交互按钮：AnalysisReportCard / ClusterHealthCard，其余纯展示）；`@quick` 宿主接线删除
- 实现注记：流式期间 `ask` 不再静默丢弃——单槽排队、轮末自动下发，并 emit `ask-queued`
- 设计含义：**卡片驱动对话从「宿主接线」变成「协议能力」**——注册表中的任何组件天然可请求用户确认后继续（对齐 L0/L1-3 边界：L0 也能发起，但渲染与提交仍零宿主代码）

### 2.5 内置组件接入控制（per-instance 渲染闸）

**问题**：注册表是全局单例，`useAgentChat` 兜底自动注册全部内置组件——并非所有场景都需要全部内置能力（轻量客服场景不需要 diff/终端卡；嵌入式场景可能只要表单+审批），而 `unregisterAgentComponent` 是全局操作，会误伤同页其他实例。

**设计：能力目录与策略分离（capability catalog vs per-instance policy）**

| 层 | 职责 | 作用域 |
|---|---|---|
| **注册表**（全局） | 能力目录：组件 + propAdapter + 交互声明。注册 ≠ 渲染许可 | 全页共享，`setupDefaultAgentRegistry` 幂等全量 |
| **接入策略**（per-instance） | 本实例渲染/交互许可：`components.allow/deny` + `onBlocked` | 仅该 VaAgentChat 实例 |

- 过滤闸位于**渲染决策处**（VaAgentChat 块循环；`VaAgentRenderer` 同步新增 `allowComponent?: (name) => boolean` prop 供独立使用的宿主），同一闸门同时守卫**提交**（被排除组件的交互通道闭锁——防「块能渲染却能提交」的策略漏洞）
- 不动全局注册表：同页多实例可各有策略；server 侧工具启停（disabledTools）仍是第一道闸（模型调不了），前端过滤是第二道（历史恢复块 + 前端自主策略 + 不信任 server 配置的场景）
- 语义后果（文档明示）：被排除的审批/表单块不可交互——挂起将由服务端超时裁决收口（诚实语义，前端策略不伪造终态）
- `features.*` 开关覆盖非组件类内建特性（思考框/徽标/指示器），同样 per-instance

### 2.6 「特殊调整」的入口矩阵（设计原则 / 审查函数）

1. **注册表覆盖**：`registerAgentComponent(name, entry)` 换组件/加组件/同名覆盖内置（propAdapter 定制 props 整形）
2. **tokens + slots**：设计令牌换肤；composer/empty slot 换形态
3. **接入策略**：`components.allow/deny` + `features.*`（per-instance 能力门控，见 §2.5）——策略属于配置，不属于渲染代码

> 任何需要宿主编写渲染逻辑（块循环/分支/事件接线）的场景，都是架构漏洞——此原则作为后续 UI 层评审的 fitness function。

### 2.7 兼容性

| 层 | 变更 | 兼容性 |
|---|---|---|
| ui | VaAgentChat 重写（props/emits/expose 全新）；VaAgentRenderer +ask +allowComponent；注册表自动包装器合并标准回调；propAdapter ctx 类型扩展 | **Breaking**（0.x minor + changeset BREAKING 注明；旧 props 形态几乎无真实消费者——docs 演示随本设计更新） |
| gallery | drawer 塌缩为 VaAgentChat 挂载 + 场景卡注册；activity 下行改走 `@event` 透传 | 净删 ~150 行 |
| console | 零改动 | — |
| docs | getting-started 形态 A/B 全部重写为「注册 + 挂载」；chat.md VaAgentChat 文档更新 | — |

---

## 第三部分：落点矩阵与交付

| 阶段 | 内容 | 验收 |
|---|---|---|
| **Phase 1 = B** | 挂起物化为块（runtime）+ ui_approval_card propAdapter 增强 + 单测 | 真机部署链路：表单/审批卡在触发轮内自动呈现、提交走信封、刷新恢复归位；console 零回归 |
| **Phase 2 = B+** | VaAgentChat v2 + ask 下沉 + 场景卡迁移 + gallery 塌缩 + docs 重写 | 真机：注册 2 行 + 挂载 1 行跑通三场景全功能（卡片/审批/表单/思考/续跑徽标数据面）；净删行数达标 |
| 门禁 | 全量门禁链 + gallery:smoke（导出面更新后同步 smoke 断言） | 全绿 |

**测试面**：runtime 物化规则（命中/增形/幂等/resumed 翻块/数组同步）· ui_approval_card propAdapter · VaAgentChat 挂载测试（块类型渲染/提交胶水/ask 透传/composerless）· **接入策略闸**（allow/deny 互斥、onBlocked 两形态、被排除组件提交闭锁、多实例策略隔离）· 场景卡迁移后真机走查 · console 零触碰确认。

---

## 第四部分：server 工具面裁剪（bootstrap 级内置工具注册选项）

> 与前端 `components.allow/deny` 同构的 server 侧缺口：工具启停已有运行期与请求级两层，缺「部署形态决定工具面」的 bootstrap 裁剪——轻量场景（客服/嵌入式）不应让 fs_write/bash_run/终端出现在模型词汇表里。

### 4.1 工具控制的四层全景（既有三层 + 本设计新增一层）

| 层 | 机制 | 语义 | 时机 |
|---|---|---|---|
| **① bootstrap 裁剪（本设计新增）** | `ServerOptions.builtInTools: { include?, exclude? }` | 部署形态裁剪：裁掉的内置工具**不进 registry、不进系统提示词工具目录（省 token 且模型不会尝试调用）、/api/tools 不可见** | 启动前（重启换形） |
| ② 运行期启停（已有） | `toolConfigRepo` 持久 enabled + `PATCH /api/tools/:name` + console 工具页 | 运维启停：注册但禁用（可见、可随时恢复） | 运行期，持久 |
| ③ 请求级约束（已有） | `AgentTurnRequest.allowedTools`（交集）/ `disabledTools`（并集） | 每轮任务约束 | 每轮 |
| ④ 前端渲染策略（B+ §2.5，已有设计） | `components.allow/deny` + `features` | 渲染/交互许可（历史恢复块 + 前端自主策略） | per-instance |

分层判据：**①决定「存在」（词汇表级），②决定「可用」，③决定「本轮可用」，④决定「呈现与可交互」**。四层各自正交、语义不重叠。

### 4.2 选项设计

```ts
// ServerOptions 增补
interface ServerOptions {
  /**
   * 内置系统工具注册裁剪（bootstrap 级，部署形态决定）：
   * - include 缺省 = 全部内置（向后兼容：不传零差异）；
   * - include / exclude 互斥，同时给出 → 启动报错（部署形态是显式决定，拒绝歧义）；
   * - 未知名（include/exclude 含不存在的工具名）→ 启动 fail-fast，报错附合法名清单
   *   （防拼写漂移静默漏注册——对齐「诚实」哲学）；
   * - 裁剪发生在注册前：被裁工具不进 registry / 系统提示词目录 / /api/tools；
   *   运行期 PATCH 对其 404（部署决定 vs 运行期启停的边界清晰）；
   * - 作用域仅内置系统工具（CoreSystemTools / bash_run / glob / grep / skill /
   *   finish_task / context.* 等）；customTools / MCP / ui_* 契约工具是宿主自有面，
   *   不受此选项影响。
   */
  builtInTools?: { include?: string[]; exclude?: string[] };
}
```

### 4.3 与前端的同构对照

| server（工具面） | 前端（组件面） | 共同心智 |
|---|---|---|
| `builtInTools.include/exclude`（注册裁剪） | `components.allow/deny`（渲染策略） | 「我要哪些能力」的集合声明，缺省全量 |
| `toolConfigRepo` 运行期启停 | —（前端无对应：组件注册不可运行期撤） | 运维临时性 |
| `allowedTools/disabledTools` 请求级 | — | 每轮约束 |

### 4.4 落点与测试面

- 落点：`ServerOptions`（server.ts L220 区）+ 内置注册块改造（server.ts L533-568：CoreSystemTools 循环 / bash_run 工厂 / Glob/Grep / skill / finish / context.* 各注册点过同一「是否被裁」谓词；bash_run 的配置中心工厂注册同样受闸）。
- 测试面：include 全量零差异（基线对照）/ exclude 裁剪后 registry 与 /api/tools 均不可见 / 未知名 fail-fast（附清单断言）/ include+exclude 同给报错 / 裁剪后系统提示词目录不含该工具（agent-loop 侧断言）/ customTools 与 MCP 不受影响。
- 兼容性：缺省不传 = 零差异；纯增选项，无破坏面。

---

## 决议记录（原「待拍板」，均按建议实施）

| # | 决策点 | 决议 |
|---|---|---|
| 1 | B+ 是否与 B 同窗交付 | 同窗交付（B 与 B+ 一并实现，console 迁移即验证） |
| 2 | VaAgentChat 旧 API 就地演进 vs 新组件 | **就地演进**（旧形态几乎无真实消费者；避免双组件并存的认知负担） |
| 3 | `ask` 自动合并策略 | **注册时无条件注入**（已实现；覆盖 adapter 同名键为有意契约） |
| 4 | usage/aborted/续跑徽标的内建程度 | Phase 2 最小内建（aborted 徽标 + streaming 指示器）；usage/续跑徽标经 `@event` 留给宿主（console 级仪表不进通用组件） |
| 5 | 内置组件接入控制的形态：per-instance 渲染闸（本设计 §2.5） vs 注册表实例化（每实例独立 registry，重构大） | **渲染闸**（策略属于配置；registry 全局目录保持简单，多实例策略隔离由闸门保证） |
| 6 | server `builtInTools` include/exclude 同给时的语义：报错 vs exclude 优先 | **报错**（部署形态是显式决定，静默兜底会掩盖配置错误） |
| 7 | 裁剪与 toolConfigRepo 的边界文案：裁剪工具的运行期 PATCH 404 是否足够 | **足够**（404 + 报错文案指引「该工具已被部署裁剪」，与「禁用可恢复」明确区分） |

## 参考

- 既有资产：`submitAction`（TASK-090/092）· `form-errors` 通道 · `useStickToBottom` · `VaAgentRenderer`（查表/守卫/降级卡）· `resolveSuspensionKind`（registry 归一）
- console 参照：CardRenderer 的 registry 查表挂起渲染（B 方案把该模式从宿主下沉到 runtime；console 自身不动）
- 前序：git 历史中的 v1 组件方案（已推翻）· v0.14-plan §3（接入面收敛）
