# VaMessageStream 插槽化扩展 + Console 全特性迁移设计

> 状态：**已实现（v0.14）**——console 已完成迁移（采用 A 完整迁移 · VaMessageStream 自带滚动容器）；
> 落地偏差与 §8 决议见文末。
> 决策链：B2 spike 判失败 → 降级（DEC-1796539497047）→ **用户推翻：console 特性全保留 + VaMessageStream 做封装与扩展（DEC-1796539647132，supersede）** → 本设计落实
> 定位：VaMessageStream 从「VaAgentChat 内部件」升级为「可承接 console 级宿主的公开消息流组件」——扩展点承接宿主领域 chrome，ui 包不收录任何 console 专属逻辑。

---

## 0. 勘察结论（设计输入）

console 消息区的**全量特性清单**（迁移后必须逐一存活）：

| # | 特性 | 现载体 | 性质 |
|---|---|---|---|
| F1 | 用户气泡 + 附件回显（当日真图/历史占位/附件 chip，TASK-050）+ 用户头像 | TurnList.vue L23-57 | 领域呈现 |
| F2 | 助手头像（Bot）+ 轮行布局（1040px 居中列） | AssistantTurn / console.css L240 | 领域呈现 |
| F3 | 思考富模式：duration / 摘要条 summaryMode / toolCount / 双向折叠 | AssistantTurn → VaThoughtBox 既有 props | 领域呈现 |
| F4 | 统一过程折叠策略：interaction settings + isStreaming 跳变 + 历史恢复落摘要条 | AssistantTurn L43-82 | 领域逻辑 |
| F5 | 时序块流：reducer 构建的 text/card 交错 + 无块回退两段式 | AssistantTurn displayBlocks | 数据形态 |
| F6 | CardRenderer 整卡分发（approval/toolcall 折叠语义/form+L2/L3 patch-pending/422 fieldErrors/ui 契约 done 卡） | CardRenderer.vue 331 行 | **零改动迁移** |
| F7 | VaMessageActions（复制/重发/反馈，消息级） | AssistantTurn L149-156 | 领域呈现 |
| F8 | 中止徽标五类成因可读标签 + tooltip（TASK-054） | AssistantTurn abortReasonLabel | 领域呈现 |
| F9 | 流式光标（console 自有样式） | AssistantTurn L159-162 | 领域呈现 |
| F10 | 长会话渲染预算：非流式轮 `content-visibility: auto`（offscreen 类） | console.css L254 | **性能契约** |
| F11 | 轮锚点契约：行节点 `data-turn-id`（VaTurnRail 定位 + spec 契约测试） | TurnList / TurnList.spec.ts | 结构契约 |
| F12 | 多轮快速跳转轨 VaTurnRail：滚动跟随高亮 + 点击定位 | Console.vue L1464-1467（`:container="chatScrollRef"`） | 领域组件 |
| F13 | 「回到底部」按钮（`!isChatPinned` 时出现，force 回底） | Console.vue L1470-1477 | 领域呈现 |

**关键既有事实**（降低迁移成本的三项）：
- Console.vue 已经使用 `useStickToBottom`（与 VaMessageStream 内部**同一个 composable**）——「自带滚动容器」拍板后，父级退役的只是 DOM ref 持有，钉底语义同源无缝；
- VaTurnRail 只依赖**容器元素引用**（`:container`）+ 行锚点 `data-turn-id`，不依赖容器所有权——VaMessageStream `defineExpose` 已有 `streamEl`，绑给 VaTurnRail 即可；
- CardRenderer 的 ui_* 卡渲染本就委托 agent registry（Phase 2.2）——机制共享不受迁移影响。

---

## 1. 扩展面设计（VaMessageStream）

**缺省契约：所有扩展点均可选，缺省渲染 = 现行为逐字节不变（VaAgentChat 零影响）。** 插槽内容自带宿主类名（`va-console__*`），不经过 `va-chat__` 样式体系——视觉隔离的机制保证。

### 1.1 插槽（7 个）

| 插槽 | scope 参数 | 覆盖的默认渲染 | console 注入物 |
|---|---|---|---|
| `#user-bubble` | `{ message }` | VaUserBubble | F1 附件回显 + 头像 |
| `#thought` | `{ message, thought, expanded, streaming, updateExpanded }` | VaThoughtBox 基础态 | F3+F4 富思考框（含摘要条/耗时/工具数） |
| `#component` | `{ block }` | VaAgentRenderer（registry 查表 + 策略闸 + 提交胶水） | F6 CardRenderer |
| `#actions` | `{ message, isStreaming }` | 无（默认无操作区） | F7 VaMessageActions |
| `#abort-badge` | `{ reason }` | 通用「任务已中止（reason）」 | F8 成因标签 |
| `#streaming-indicator` | 无 | 三点 pulse | F9 console 光标 |
| `#empty` | 无 | placeholder 文案 | （已有）空态 |

语义声明：
- `#thought` 覆盖时默认 VaThoughtBox 完全不渲染（含 `features.thought` 开关失效于该消息——宿主自管）；`thought` scope 为该消息 thought 块聚合文本。
- **`#component` 覆盖时绕过 registry 查表、`blockVisible` 门控与 allowComponent 策略闸**——宿主全权接管组件块渲染（console 的卡不进 ui registry，本槽是其合法入口）；`onSubmitAction` 胶水不注入（CardRenderer 走自己的 approve/deny 事件链）。
- `#actions` 渲染于消息正文之后、中止徽标之前。

### 1.2 Props（2 个）

| prop | 形态 | 用途 |
|---|---|---|
| `messageAttrs?: (message: ChatMessage) => Record<string, unknown>` | 回调 | 轮行节点动态属性：`data-turn-id`（F11）、`class`（F10 offscreen 预算类）等；绑定于每条消息行根节点 |
| `features` | 既有 | 不变；被对应插槽覆盖时该特性开关自然失效 |

### 1.3 defineExpose 增补

现有 `scrollToBottom / streamEl` 之外新增 **`isPinned`**（只读 ref）——console「回到底部」按钮的显隐条件（F13）。`scrollToBottom` 签名核对 `{ force }` 选项（Console.vue 现调用 `scrollToBottom({ force: true })`），不足则 useStickToBottom 侧补齐。

### 1.4 行锚点（F11 的原生化）

VaMessageStream 消息行根节点**原生渲染 `:data-turn-id="message.id"`**——通用契约（任何宿主的跳转轨/测试锚点受益），不再依赖 `messageAttrs` 回调拼写；`messageAttrs` 专供 class/其余属性。

---

## 2. 块模型适配（console 数据 → ui 块）

console 侧新增纯适配器 `console/adapter/turn-to-blocks.ts`（纯函数，可单测）：

```
MessageTurn                          → ChatMessage
  role: user   + content             → { role:"user", content, id }
  role: agent  + thought             → assistant 消息 blocks[0] = { kind:"thought", content: thought }
  displayBlocks（既有交错时序）       → 逐块映射：
    { kind:"text", content }         → { kind:"text", content }
    { kind:"card", cardId }          → { kind:"component", id: card.id, toolCallId: card.id,
                                         componentName: `console/${card.type}`,
                                         status: "done",          // 呈现由 CardRenderer 全权接管
                                         args: {}, result: card } // ActionCard 原引用随块携带
  abortedReason                      → 由 VaMessageStream #abort-badge 槽消费（不入块）
```

要点：
- **component 块仅为承载与排序**：`componentName` 取 `console/<type>` 占位名（不查 ui registry，#component 槽接管后 registry 不参与）；`result` 携带 ActionCard 原引用，CardRenderer 契约（`:card` + `:turn-streaming`）零变化。
- 块 key 稳定性：card.id 作块 id，流式期间重渲染不丢折叠态。
- reducer / auto-collapse / api client **零改动**——适配层只发生在渲染入口。

---

## 3. console 侧落点映射

| 现文件 | 处置 | 去向 |
|---|---|---|
| `TurnList.vue`（75 行） | **删除** | VaMessageStream + 插槽内容直接在 Console.vue 消息区 |
| `AssistantTurn.vue`（173 行） | 拆解 | **实际落点**：F4 折叠策略 → `composables/useProcessCollapse.ts`；F3/F8/F9/F7 → 拆为三个插槽内容组件 `ConsoleThoughtChrome.vue` / `ConsoleTurnFoot.vue` / `ConsoleUserBubble.vue`（未采用单文件 ConsoleMessageChrome）；F2 头像与行级布局经 console.css 覆写 `.va-chat__msg`（见 §4） |
| `CardRenderer.vue`（331 行） | **零改动** | 经 `#component` 槽继续挂载 |
| `TurnList.spec.ts` | 删除 | **实际**：块 id 稳定性与锚点契约由 `packages/ui/tests/message-stream.slots.test.ts` 钉死，turn→blocks 映射由 `adapter/turn-to-blocks.spec.ts` 覆盖；原 spec 的附件回显用例迁至 `ConsoleUserBubble.spec.ts` |
| `Console.vue` 消息区（L1443-1478） | 换装 | `<TurnList>` → `<VaMessageStream :messages="chatBlocks" ...>`；`chatScrollRef` → `streamEl`（exposed）；`isChatPinned` → exposed `isPinned`；VaTurnRail `:container` 绑 exposed `streamEl` |
| `console.css` | 增量覆写 | `.va-chat__msg` 行布局覆写为 1040px 居中列（对齐现 F2）；offscreen 预算类经 messageAttrs 注入类名、样式迁至该类 |
| reducer / auto-collapse / api client | 零改动 | — |

---

## 4. 滚动与跳转轨迁移

| 现状 | 迁移后 |
|---|---|
| 父级持 `chatScrollRef` + `useStickToBottom` + `@scroll.passive="onChatScroll"` | VaMessageStream 自有滚动容器（内部同一 composable）；Console.vue 经 `streamEl` 拿容器引用 |
| `isChatPinned`（「回到底部」显隐） | exposed `isPinned` |
| `scrollToBottom({ force: true })` | exposed `scrollToBottom`（核对 force 选项，同源 composable 预期已支持） |
| VaTurnRail `:container="chatScrollRef"`（滚动跟随高亮 + 点击定位） | `:container="streamEl"`；行锚点 `data-turn-id` 由 VaMessageStream 原生渲染 |
| 长会话渲染预算（offscreen content-visibility） | `messageAttrs` 注入预算类，样式语义不变 |

**行为退役清单**（父级滚动控制退役后需逐一确认无残余依赖）：`onChatScroll` / `chatScrollRef` 的全部引用点（L121/129/1445/1466/1472 已盘）、regenerate/queue 发送后的 scrollToBottom 调用点（L150/159 改走 exposed）。

---

## 5. 视觉回归控制

1. **机制隔离**：插槽内容全部使用既有 `va-console__*` 类与组件（VaThoughtBox/VaMessageActions/CardRenderer 原样），ui 侧新增的仅是空槽骨架——样式体系不相交。
2. **已知主动变更点**（真机走查逐项比对）：行布局容器类从 `va-console__turn-row` 换为 `.va-chat__msg` + console.css 覆写（1040px 列宽对齐）；流式指示器/中止徽标由 console 槽内容呈现（样式不变）；空态走 `#empty`（接 VaEmptyHero，若现行为如此）。
3. **真机走查清单**：全面体检（工具卡折叠/展开）· 扩容审批（倒计时/批准/回执）· 生产部署（表单 422 回显 + L3 patch 保持 pending）· 长会话回看（跳转轨定位 + 渲染预算生效）· 中止（成因标签）· 回到底部（钉底解除/force 回底）· 消息操作（复制/重发/反馈）。

---

## 6. 测试计划

- **ui**：VaMessageStream 插槽单测（每槽覆盖/缺省两态 + #component 绕过 registry 门控断言 + messageAttrs 绑定 + isPinned expose）——新增 `message-stream.slots.test.ts`；现有 588 用例零回归。
- **console**：208 用例全绿；TurnList.spec 锚点契约重写；适配器纯函数单测（turn→blocks 映射表逐格断言）；CardRenderer 既有 spec 零改动零回归。
- **工件**：`pnpm registry` 重生成（VaMessageStream 重新成为公开导出后 message-stream 条目描述同步「含插槽扩展面」）、registry:check、llms 工件新鲜度。

---

## 7. 分阶段落地

| 阶段 | 内容 | 出口 |
|---|---|---|
| P1 | ui：7 插槽 + messageAttrs + isPinned expose + data-turn-id 原生锚点 + 单测（缺省零变化） | ui 测试全绿；VaAgentChat 回归零 |
| P2 | console：适配器 + 消息区换装 + 折叠 composable + spec 重写 | console 208 全绿 |
| P3 | 双侧真机走查（§5 清单）+ docs 恢复 §2（含插槽文档）+ 重新公开导出 + 工件重生成 | 走查清单逐项过；docs build ✅ |

回滚：各阶段独立成提交；P2 回滚 = console 侧恢复 TurnList（文件在 git 历史外，需保留副本于分支——**落地时先建分支**）；P1 独立无回滚风险（缺省零变化由单测钉死）。

---

## 8. 决议记录（原「待评审问题」）

> 以下四项均已在实现中定案，记录供后续参考。

1. **`#component` 绕过策略闸的语义**：宿主接管即托管责任（console 卡不进 ui registry 是合理的），但需确认未来不会出现「想用 registry 门控又要自定义渲染」的第三形态——若出现再议。
2. **`assistant` 消息头像**：VaMessageStream 默认行布局无头像位；console 经 #thought 槽内容自带头像还是 ui 增加通用头像位？本设计取「槽内容自带」（ui 不加通用头像概念）。
3. **块 key 与折叠态**：CardRenderer 内部局部状态（折叠/展开）以 card.id 为 key 的稳定性为前提——适配器保证 card.id 直通块 id，流式重渲染不重建节点。
4. **`chatBlocks` computed 的性能**：console 侧 turn→blocks 适配为 computed 派生，长会话下与现 displayBlocks 同级成本（O(块数)），无新增重算热点。
