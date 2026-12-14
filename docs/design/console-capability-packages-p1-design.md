# Console 能力下沉详细设计：@vuagent/stream-domain + @vuagent/workbench-ui（P1/P2）

> 状态：**设计定稿，待实施**（方向已拍板：两包拆分 / 子包 private 起步 / TurnView 超集不强行归一 / P4 按需下沉——总纲见 [console-capability-packages-design.md](./console-capability-packages-design.md)，本篇为实施级详细设计，落在 2026-12-14 的真实源码事实上）
> 事实基础实测（packages/console/src，2026-12-14）：api/client.ts 911 行、stream/reducer.ts 472 行、stream/blocks.ts 43 行、composables/useChatStream.ts 287 行、useSessions.ts 417 行、hooks 集群（useSessionRunRegistry 99 / useContextGauge 80 / useTurnAbort 38 / useAgentPlanState 40 / useSSEConnection 7——后者已是 ui re-export）、adapter/turn-to-blocks.ts 76 行、utils/auto-collapse.ts 60 行、types.ts 231 行、CardRenderer.vue 334 行、UsagePanel.vue 224 行、DockedPlanBar.vue 53 行，合计 ~2,760 行迁移候选；console __tests__ 25 个 spec 中 ~10 个随迁。
> 配套：评审已定调的总纲 §5 风险对策（铁律：只搬移+泛化类型，不改行为；console 测试随迁作回归锚）全部继承。

---

## 0. 结论先行

1. **两个 private 新包**：`packages/stream-domain`（数据域，零 UI 运行时依赖）+ `packages/workbench-ui`（console 级组合组件，依赖 ui + stream-domain）。console 反向消费 = 迁移即验证。
2. **三条依赖红线**（CI dependency-cruiser 断言，§8）：stream-domain → protocol + vue（响应式）+ 零 ui 运行时依赖（type-only import 豁免）；workbench-ui → ui + stream-domain 单向；ui 不得依赖 stream-domain 的 **vue/composables 层**（零依赖纯函数子模块如 sse 允许反向消费——单轨优先于方向洁癖，见 §4.3）。
3. **三个注入点**斩断对 console/ui 的运行时耦合：`fetch`（已有）、`copy`（i18n 取词，client.ts 现有的 `t: VaCopyFn` 参数模式泛化）、`interactionLevelOf`（reducer 对 ui `getAgentComponent` 的唯一依赖点，L314 查 `interaction.level`——抽象为注入函数）。
4. **SSE 解析单轨迁移方向反转**：`stream/sse.ts` 现状是 ui `runtime/sse` 的 re-export；上移后实现迁入 stream-domain/sse.ts，**ui 反向 re-export 保持导出面不变**（ui 已发布的契约零破坏；ui→stream-domain/sse 是零依赖纯函数反向消费，被 §0.2 精确化后的红线允许）。
5. **type-only 依赖豁免**：types 层对 `@vuagent/ui` 的 `PlanStep/TrajEvent/ContextPart` 等 `import type`（可擦除、零运行时边）允许保留——dependency-cruiser 只断运行时边。强行上移这些协议形状类型要动 ui 导出面，收益不抵风险。
6. 排期：P1 ≈ 3 人日（stream-domain 提炼 + console 反向消费 + 测试随迁）；P2 ≈ 2 人日（workbench-ui）；P3 ≈ 0.5 人日（文档样例）。private 包不进 changesets fixed 组、不进 check-pack 五包清单、不随 0.18 发布（§9）。

---

## 1. 迁移清单（逐文件，事实行数）

### 1.1 P1 → stream-domain

| 源（packages/console/src） | 行数 | 处理 | 依赖处理 |
|---|---|---|---|
| console/stream/reducer.ts | 472 | 上移 | `getAgentComponent` → 注入 `interactionLevelOf`（§4.1） |
| console/stream/blocks.ts | 43 | 上移 | 无 |
| console/api/client.ts | 911 | 上移 | `defaultConsoleCopy/useLocaleStore` → 注入 `copy` + `acceptLanguage`（§4.2） |
| console/composables/hooks/useSessionRunRegistry.ts | 99 | 上移 | vue ✓（stream-domain 允许 vue） |
| console/composables/hooks/useContextGauge.ts | 80 | 上移 | `@vuagent/ui` ContextPart = type-only 豁免；`useConsoleCopy` → 注入 copy |
| console/composables/hooks/useAgentPlanState.ts | 40 | 上移 | types（PlanStep）随 types.ts 上移 |
| console/composables/hooks/useTurnAbort.ts | 38 | 上移 | import client ✓（包内） |
| console/composables/useChatStream.ts | 287 | 上移 | 合流 import ✓ |
| console/composables/useSessions.ts | 417 | 上移 | vue ✓；client/locale 引用改包内/注入 |
| console/composables/useWorkspaces.ts | 194 | 上移 | 同上 |
| console/adapter/turn-to-blocks.ts | 76 | 上移 | TurnView/ChatMessage 适配器（总纲 §6） |
| console/utils/auto-collapse.ts | 60 | 上移 | 无 |
| console/types.ts | 231 | **拆分**：契约类型（TurnView/ActionCard/PlanStep/TrajEvent/UsagePart…）→ stream-domain；console 产品态类型（布局/侧栏/设置）留存 | type-only ui 依赖随迁 |
| stream/sse.ts | 6 | **反转**：实现自 ui runtime/sse 迁入，ui 反向 re-export（§4.3） | 见 §4.3 |

小计 ≈ 2,540 行运行时 + ~10 个随迁 spec（reducer/sse/blocks/useChatStreamFrame/useAgentPlanState/auto-collapse/turn-to-blocks + client 相关）。

### 1.2 P2 → workbench-ui

| 源 | 行数 | 处理 |
|---|---|---|
| console/components/CardRenderer.vue | 334 | 上移（查表分发 + 信封三分流 + 降级卡）；console 模板换用 |
| console/components/AssistantTurn.vue | ~200 | 上移（过程折叠摘要条）；useProcessCollapse.ts 100 行随迁 |
| console/components/UsagePanel.vue | 224 | 上移（props 驱动消费 useContextGauge） |
| console/components/DockedPlanBar.vue | 53 | 上移 |

P2 合计 ≈ 900 行。Git/Terminal/设置弹窗群/MCP/模型供应商面板**留存 console**（P4 按需，每个独立 changeset）。

---

## 2. 包骨架

### 2.1 目录

```
packages/stream-domain/
  package.json          # private: true；deps: vue + @vuagent/protocol（type-only 时 devTypes）
  tsconfig.json         # extends 根；types: vitest
  vitest.config.ts      # 对齐 console 的 environment/alias 口径
  src/
    index.ts            # 公开导出面（changeset 评审控制）
    types.ts            # TurnView/TurnBlock/ActionCard/PlanStep/TrajEvent…
    stream/
      sse.ts            # SSE 解析（自 ui runtime/sse 迁入实现）
      reducer.ts        # HarnessStreamEvent → TurnView
      blocks.ts
    api/
      client.ts         # 注入式 fetch/copy/acceptLanguage
      types.ts          # client 的请求/响应形状
    composables/
      useChatStream.ts
      useSessions.ts
      useWorkspaces.ts
      useSessionRunRegistry.ts
      useContextGauge.ts
      useAgentPlanState.ts
      useTurnAbort.ts
    adapter/
      turn-to-blocks.ts
    auto-collapse.ts
  tests/                # 随迁 spec（__tests__ 同构）
packages/workbench-ui/
  package.json          # private: true；deps: vue + @vuagent/ui + @vuagent/stream-domain
  src/
    index.ts
    CardRenderer.vue
    AssistantTurn.vue
    UsagePanel.vue
    DockedPlanBar.vue
    useProcessCollapse.ts
  tests/
```

### 2.2 工程接线（一次性）

- `pnpm-workspace.yaml`：packages glob 已含 `packages/*`，零改动；
- console `package.json` deps 增加 `@vuagent/stream-domain: workspace:*`（P1）、`@vuagent/workbench-ui: workspace:*`（P2）；
- 根 `pnpm test` 链自动纳入（glob 递归）；`check-pack` 白名单**不**加（private 不发布）；changesets fixed 五包组**不**加（不发布）；
- CI（ci.yml）：typecheck/test glob 自动覆盖；新增 dependency-cruiser 断言步（§8）。

---

## 3. 公开 API 契约（stream-domain index.ts）

### 3.1 createChatDomain（顶层组装，可选便利层）

```ts
export interface ChatDomainOptions {
  apiBaseUrl: string;
  fetch?: typeof fetch;                       // 注入（测试/代理），缺省 globalThis.fetch
  copy?: (key: string, params?: Record<string, string | number>) => string;  // i18n 取词，缺省恒等（键名回显）
  acceptLanguage?: () => string | undefined;  // 请求头语言协商，缺省 undefined
  interactionLevelOf?: (toolName: string) => "manual" | "auto" | undefined; // 断言 4 检测（§4.1）
}
export interface ChatDomain {
  sessions: SessionStore;                     // list/create/rename/archive/delete + 运行态
  workspaces: WorkspaceStore;
  openTurn(sessionId: string, prompt: string, opts?: TurnOptions): TurnHandle;
  submitAction(actionId: string, envelope: ActionEnvelope): Promise<ActionSubmitResult>;
  abort(sessionId: string, reason?: string): Promise<void>;
  connectSession(sessionId: string): void;    // seq 游标 + 环形缓冲重放
}
export function createChatDomain(options: ChatDomainOptions): ChatDomain;
```

**约束**：domain 是便利组装层；全部内部构件（reducer/client/hooks）**同时具名导出**，高级宿主可自由组装（不强制走 domain 门面）。

### 3.2 TurnView（types.ts，console MessageTurn 泛化）

```ts
export interface TurnView {
  id: string; sessionId: string;
  role: "user" | "assistant";
  content: string; thought: string; thoughtExpanded: boolean;
  isStreaming: boolean; stopped: boolean; abortedReason?: string;
  blocks: TurnBlock[];            // text|card 时序保序（blocks.ts 归约）
  cards: ActionCard[];            // toolcall/approval/form/diff/metric/terminal/tree/trajectory/ui
  planSteps?: PlanStep[];
  usage?: UsageSnapshot;          // 分段/窗口/计费（useContextGauge 输入）
  trajEvents?: TrajEvent[]; lastSeq?: number;
}
```

兼容口径：`turnToChatMessages(turn): ChatMessage[]` 适配器喂 ui VaMessageStream（轻量场景）；console 的 `MessageTurn` 以 `type MessageTurn = TurnView` 别名过渡（零字段漂移由随迁测试钉住），console 内部引用逐步换名。

---

## 4. 依赖处理决策（三注入点 + 单轨反转）

### 4.1 `interactionLevelOf`（斩断 reducer → ui）

现状：reducer.ts:314 `getAgentComponent(event.toolName || "")?.interaction?.level`——工具交互级别元数据的唯一消费点。上移后：

```ts
// stream-domain/reducer.ts
export interface ReducerDeps {
  interactionLevelOf?: (toolName: string) => InteractionLevel | undefined; // 缺省 undefined（=不检测）
}
```

console 装配：`interactionLevelOf: (t) => getAgentComponent(t)?.interaction?.level`——**查表权留在 ui，数据域零感知**。缺省 undefined 的行为差异（不注入则断言 4 检测关闭）在 index.ts JSDoc 显式声明。

### 4.2 `copy` + `acceptLanguage`（斩断 client → console locale）

现状：client.ts:8-9 import `defaultConsoleCopy`/`useLocaleStore`，:20 Accept-Language 头，:213 等多处 `t: VaCopyFn` 参数。上移后：

- client 的全部函数签名保留 `t` 尾参模式（已存在，零签名变化），**缺省值改为注入的 copy**；
- `acceptLanguage` 由 domain options 提供（console 装配传 `() => useLocaleStore().preference.value`）；
- `VaCopyFn` 类型：stream-domain 定义最小结构 `{ (key: string, params?): string }`，console 的 `VaCopyFn` 结构兼容直接传入（结构类型系统天然兼容，零适配）。

### 4.3 SSE 单轨反转（ui 契约零破坏）

现状：ui `runtime/sse` 持有 `parseSSEChunk` 实现（已发布、console/stream/sse.ts re-export）。迁移：

1. 实现（解析纯函数 + 测试）迁 `stream-domain/src/stream/sse.ts`；
2. ui `runtime/sse.ts` 改为 `export { parseSSEChunk, type SSEParseResult } from "@vuagent/stream-domain/stream/sse"`（**发布导出面逐字节不变**——ui 的消费者零感知）；
3. useSSEConnection（7 行，已是 ui re-export）随之迁 stream-domain。

依赖方向裁定：ui → stream-domain/stream/sse 是**零依赖纯函数反向消费**，被红线精确化允许；红线断言（§8）禁的是 `ui → stream-domain/composables|stream/reducer`（vue/响应式层）。原则表述精确化：「ui 保持轻量开箱」的本意是**不被数据域的 Vue 响应式层绑架**，零依赖纯函数单轨优先。

### 4.4 type-only 豁免清单（保留现状）

`PlanStep/TrajEvent`（reducer/types）、`ContextPart`（useContextGauge）、`ContextDetail/ContextGroup`（client）——全部 `import type` from `@vuagent/ui`，可擦除零运行时边。强行上移需动 ui 导出面（破坏已发布契约），收益不抵。dependency-cruiser 配置按运行时边断言（§8）。

---

## 5. P1 实施步骤（顺序即依赖序）

| 步 | 内容 | 验收 |
|---|---|---|
| S1 | 包骨架：两目录 + package.json/tsconfig/vitest + 根接线 | pnpm install/typecheck 过；空包进 test 链 |
| S2 | types.ts 拆分：契约类型上移 stream-domain/types.ts；console/types.ts 留产品态 + `type MessageTurn = TurnView` 别名 | console typecheck 绿（别名桥接） |
| S3 | sse 反转：实现迁入 + ui re-export + ui 测试（sse 相关 spec 在 ui 包的对应用例迁移核对） | ui 测试全绿（导出面不变）；stream-domain sse.spec 过 |
| S4 | reducer/blocks 上移 + `interactionLevelOf` 注入改造 + reducer.spec 随迁 | 随迁 spec 绿（零断言改动） |
| S5 | client 上移 + copy/acceptLanguage 注入改造（13 处 `t` 尾参缺省值改造） | console 引用方零签名变化；spec 绿 |
| S6 | hooks + useChatStream + useSessions/useWorkspaces + adapter + auto-collapse 上移 | 随迁 spec 绿 |
| S7 | console 反向 import 全量切换（console 内部引用改 `@vuagent/stream-domain`） | console 208+ 测试全绿（零行为漂移的回归锚） |
| S8 | createChatDomain 门面 + index.ts 导出面 + JSDoc | 导出面评审（private 包也评审，防公共面膨胀） |
| S9 | dependency-cruiser 接线（§8） | 三条红线断言过 |

每步独立提交粒度；S2–S7 任何一步 console 测试红 = 行为漂移，回退该步（铁律）。

---

## 6. P2 实施要点（workbench-ui）

- 组件 props 驱动消费 TurnView（不持有 domain 引用——数据与呈现解耦的硬边界）；
- `信封三分流`（submitAction/patch/cancel + 422 回显）随 CardRenderer 上移，action 提交回调经 props 注入（组件不发 fetch）；
- locale：组件级 `useConsoleCopy` 模式跟随上移 → workbench-ui 内置最小 copy 目录（与 console locale 键空间隔离：`wb.*` 前缀），console 装配合并目录（mountConsole 现有 merged 机制复用）；
- console 模板换用后跑**视觉走查**（消息区/卡片/仪表/计划条截图比对零差异）；
- registry/llms：workbench-ui 组件**不进** ui registry（private 包，registry 是 ui 的发布工件）——文档站补独立页。

---

## 7. 测试策略

1. **随迁即回归锚**：console 25 个 spec 中 ~10 个随迁（reducer/sse/blocks/useChatStreamFrame/useAgentPlanState/auto-collapse/turn-to-blocks + client 相关），**零断言改动**——任何行为漂移立即红；
2. **协议语料共享**：HarnessStreamEvent 固定序列快照（fixtures）作为 reducer 的黄金语料，与 ui runtime 块物化的归约结果快照比对（总纲 §5 双实现防漂移的落地）——语料放 stream-domain/tests/fixtures，ui 包测试引用同一份（跨包 fixtures 允许 devDependencies 引用路径）；
3. **门面冒烟**：createChatDomain 的组装层用 mock fetch 端到端跑一轮（openTurn → 事件归约 → submitAction → abort），钉住门面接线；
4. **console 侧零新增**：console 只做 import 切换，不加新测试（回归锚已有）。

---

## 8. 依赖方向断言（dependency-cruiser）

```yaml
# .dependency-cruiser.cjs 增补规则
- name: stream-domain-no-ui-runtime    # 评审红线 1
  severity: error
  from: { path: "^packages/stream-domain" }
  to:   { path: "^packages/ui", dependencyTypes: ["!type-only"] }   # type-only 豁免（§4.4）
- name: workbench-ui-direction          # 红线 2：只准 ui+stream-domain
  severity: error
  from: { path: "^packages/workbench-ui" }
  to:   { path: "^packages/(server|cli|console)" }
- name: ui-no-stream-domain-reactive    # 红线 3：ui 禁 vue/composables 层反向依赖
  severity: error
  from: { path: "^packages/ui" }
  to:   { path: "^packages/stream-domain/(src/)?(composables|adapter|api)" }
  # stream-domain/stream/sse（零依赖纯函数）允许反向消费（§4.3 单轨）
- name: no-console-import-to-new-packages  # 反向消费完成后 console 只准走包名
  severity: warn
  from: { path: "^packages/console/src" }
  to:   { path: "^packages/stream-domain/src", dependencyTypes: ["!local"] }
```

接入 ci.yml（test 步后新增独立步）；本地 `pnpm depcruise`。

---

## 9. 发布与版本策略

- 两包 `private: true`；**不进** changesets fixed 五包组、check-pack 白名单、registry 工件；
- 公开化时机：console 反向消费稳定一个 minor 周期 + 外部宿主真实需求出现 → 去 private + 独立 changeset（P3 文档同期）；
- 对外导出面变更纪律：private 期间也走 changeset-less 评审（index.ts diff 即评审对象）。

---

## 10. 风险登记（继承总纲 §5 + 实施期新增）

| 风险 | 对策 |
|---|---|
| 抽象漂移（为通用改坏 console） | S2–S7 铁律 + 随迁 spec 零断言改动 |
| reducer 的 interactionLevelOf 缺省关闭造成行为漂移 | console 装配**必须**注入（S7 反向切换时核对）；缺省 undefined 仅影响未装配宿主 |
| client 13+ 处 copy 缺省改造遗漏 | grep `defaultConsoleCopy` 清零验收 |
| sse 反转破坏 ui 已发布消费者 | ui runtime/sse re-export 逐字节不变 + ui 包全量测试 |
| WAL/内存驱动差异导致 stream-domain 测试环境分歧 | stream-domain 测试零 server 依赖（mock fetch），无此面 |
| dependency-cruiser 误报（monorepo alias） | 配置 tsconfig alias 对齐；首跑只 warn 一轮校准后升 error |

---

## 11. 待办与开放问题

- ~~包数量 / 发布形态 / TurnView 归一 / P4 范围~~（已拍板，见状态头）；
- open：workbench-ui 的 locale 键空间前缀（建议 `wb.*`）——P2 动工时定；
- open：createChatDomain 门面是否进首个公开版导出面（建议进——门面是集成文的销售点）。

## 参考

- 总纲：[console-capability-packages-design.md](./console-capability-packages-design.md)（§1 能力盘点 / §2 包拆分 / §7 拍板已定）
- 既有定位：streaming-hooks（自建数据域）· suspension-renderer-design v3（两条合法路径）
- 单轨先例：Phase 2.1 registerCardComponent 桥接 · TASK-114 sse/useDeltaBuffer 双轨归一
