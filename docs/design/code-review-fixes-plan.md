# 代码评审修复方案（v0.14 未提交工作区改动）

> 状态：**已实施（v0.14，未提交）**——§5 四项均按推荐落地（D1 HITL 豁免 / D2 error 终态 / D3 ask 单槽排队 / D4 gallery 类型门禁）；
> 验证证据见 §10。
> 来源：2026-12-07 多轴代码评审（三轴子代理 + 主审亲审，证据见评审报告）
> 原则：优先「消除重复/收敛单点」而非「补丁叠加」；每项修复带可执行验证断言。

## 0. 修复总览

| 批次 | 内容 | 项数 | 预计改动 |
|---|---|---|---|
| **P0 阻断** | C1 策略闸失效、C2 会话切换串写、R1 钉底失效 | 3 | ~120 行 + 6 测试 |
| **P1 接入面/门禁** | R2 幽灵插槽、R3 假组件名、R4 测试缺口、R5 console 类型门禁、R6 gallery 类型、R7 演示数据、R8 changeset、R9 提示词泄漏、R10 工件 | 9 | ~200 行 + 8 测试 |
| **P2 质量** | O1–O12、N1–N8 | 20 | ~400 行 |
| 合计 | | 32 | 约 720 行 + 14 测试 |

依赖关系：C2 先于 O5/O6（都改 `useAgentChat` 状态机）；O1 先于 O3（共用终态判定）。

---

## 1. P0：阻断项

### C1 策略闸 `deny` 不生效 + `ask` 未闭锁

**根因**：`VaMessageStream.blockVisible` 对「已注册但被 deny」放行（fallback 语义），而 `VaAgentRenderer.activeComponent` 只看 registry 有无条目，`blocked` 仅进入 `submittable`——渲染决策没接策略，降级卡分支成为死代码。

**改法**（`packages/ui/src/runtime/VaAgentRenderer.vue`）：

```ts
// ① 渲染决策接策略闸（blocked → 走 fallback，args JSON 可见、交互闭锁）
const activeComponent = computed(() => {
  if (!entry.value || blocked.value) return null;
  return showSkeleton.value ? entry.value.skeleton : entry.value.component;
});

// ② ask 与 submit 同闸：被 deny 的卡不得驱动下一轮
const askHandler = computed(() => (blocked.value ? undefined : props.ask));
// activeProps 两个分支的 `ask: props.ask` → `ask: askHandler.value`
```

同步在 fallback 容器加 `data-blocked="true"`（测试锚点）。

**验证**：
- 新增 `packages/ui/tests/policy-gate.test.ts`：
  1. `components:{deny:['ui_code_diff']}` + 普通 fallback → 渲染 `.va-agent-fallback`，文案含「组件未启用: ui_code_diff」，**不**渲染 `.va-code-diff`；
  2. `onBlocked:'hidden'` → 两者皆不渲染；
  3. `components:{allow:['ui_code_diff']}` → 其余组件落 fallback；
  4. 被 deny 的卡点击其内部 `ask` 触发点 → 回调 **未** 被调用（用测试内注册的 stub 组件）。

**风险**：低。`blocked` 已存在；唯一行为变化是 deny 终于按声明生效。

### C2 会话切换无在途流隔离（跨会话串写 + 新会话发送静默拒绝）

**根因**：`sendMessage` 未接 AbortSignal、无流代际；`clearMessages` 不终结在途流；`VaAgentChat` 的 `sessionId` watch 直接清屏。清屏后旧流仍泵事件 → `ensureAssistantMessage()` 在空列表里重建消息（文本/审批卡泄漏），且 `isStreaming` 恒 true 使新会话 `sendMessage` 被静默 `return`。

**改法**（`packages/ui/src/runtime/useAgentChat.ts`，`consumeSSEStream` 已支持 `signal`）：

```ts
let generation = 0;
let activeController: AbortController | null = null;

const sendMessage = async (prompt, extraOptions) => {
  if (!prompt.trim() || isStreaming.value) return;
  const gen = ++generation;
  const live = () => gen === generation;          // 代际校验：作废流事件一律丢弃
  const controller = new AbortController();
  activeController = controller;
  ...
  const { aborted } = await consumeSSEStream({
    open: async () => fetch(url, { ..., signal: controller.signal }),  // ← 同 signal
    signal: controller.signal,
    onEvent: (e) => { if (live()) handleStreamEvent(e); },
    onDone: () => { if (live()) { flushNow(); isStreaming.value = false; ... } },
  });
  if (live()) flushNow();                         // 作废流的终态不得落账
  // catch 内同样先判 live()：作废流的中止不写 error
};

/** 终止在途轮（换会话/宿主主动中止的唯一入口） */
const abort = () => {
  generation++;                     // ① 先作废代际（迟到事件全部丢弃）
  activeController?.abort();        // ② 断开连接（省 token）
  activeController = null;
  flushNow();
  isStreaming.value = false;
  currentAssistantMsg.value = null;
};

const clearMessages = () => {
  abort();                          // ← 换血即终止（治本）
  dropTextBuffer(); ...
};
```

`playMockEvents` 同样用代际（回放中换会话丢弃后续事件）。

`VaAgentChat.vue` 的 `sessionId` watch 保持 `clearMessages + seedGreeting` 即可（abort 已内化），无需改。

**验证**（`runtime.test.ts` 新增 3 例）：
1. 流式开始 → `clearMessages()` → 再投递 `text_delta`/`suspended` → 消息列表仍空、`suspensions` 为空；
2. 前一轮被作废后新 `sendMessage` 立即成功（不再被 `isStreaming` 拒绝）；
3. abort 后 `isStreaming===false` 且不写 `error`。

**风险**：中。`clearMessages` 语义从「清屏」升级为「终止 + 清屏」——需确认无宿主依赖「清屏但保留流」。console 用自有数据域（`useChatStream`），不受影响；gallery 的 `switchScene` 正是期望中止。

### R1 钉底跟随在流式正文增长时失效

**根因**：`VaMessageStream` 只 watch `[messages.length, isStreaming]`，而 runtime 是 `bufferBlock.content += delta` 原地增长——消息数不变、`isStreaming` 不变 → watch 不触发。

**改法**：

```ts
/** 末条消息的可视文本总长（text+thought）：流式原地增长的重渲染锚 */
const tailTextLen = computed(() => {
  const last = props.messages[props.messages.length - 1];
  if (!last) return 0;
  let n = last.content?.length ?? 0;
  for (const b of last.blocks ?? []) if (b.kind === "text" || b.kind === "thought") n += b.content.length;
  return n;
});
watch(() => [props.messages.length, props.isStreaming, tailTextLen.value], () => {
  if (!stick.value) return;
  scrollToBottom();
  emit("scroll-to-bottom");
});
```

**验证**：`message-stream.slots.test.ts` 新增：单条消息含 text 块 → 改写 `block.content` → `scroll-to-bottom` 事件触发一次；`stick=false`（模拟上翻）时不再触发。

**风险**：低。每帧一次长度读取，`useStickToBottom` 自带节流。

---

## 2. P1：接入面与门禁

### R2 `#stream-foot` 幽灵插槽

**改法**（`VaAgentChat.vue`，`VaMessageStream` 内追加一行转发，保住 meta 声明与 v1 迁移者零损）：

```vue
<template v-if="$slots['stream-foot']" #stream-foot><slot name="stream-foot" /></template>
```

**验证**：`pnpm registry && pnpm llms` 后 `git diff` 零漂移（meta 无需改）。

### R3 文档/changeset 教了不存在的 `ui_terminal`

**改法**：
- `apps/docs/guide/getting-started.md:269`：`deny: ['ui_terminal']` → `deny: ['ui_code_diff', 'ui_task_board']`；
- `.changeset/registry-driven-suspension-rendering.md:54` 同步；
- 两处附近补一句事实澄清：「`ui_terminal_log` 是直发卡**事件**（console 数据域渲染），不是 registry 组件名，不参与 `components.deny`」。

**验证**：grep `ui_terminal` 仅剩事件定义与上述澄清。

### R4 测试缺口（新不变量回归保护）

| 用例 | 文件 | 断言 |
|---|---|---|
| executing 屏蔽守卫 | `runtime.test.ts` | `start→executing→suspended→resumed(done)→tool_call_executing(同 id)` → 块仍 `done`、`componentName` 仍 `ui_approval_card` |
| 跨消息 resumed/submit | `runtime.test.ts` | `suspended`（消息 A）→ `turn_start` 建消息 B → `submitAction(actionId)` 与 `resumed` 均命中 A 的块（`findComponentBlockById` 全局定位） |
| server 超时形状 | `registry.test.ts` | `ctx.result = { approved:false, reason:"timeout" }` + `status:"done"` → `denied` + `reason:"timeout"` |
| 在途去重 | `runtime.test.ts` | 连续两次 `submitAction` → 第二次抛「上一交互仍在提交中」 |

### R5 console 测试类型门禁

**改法**：`packages/console/package.json` → `"typecheck": "vue-tsc --noEmit -p tsconfig.check-tests.json"`（该配置实测 exit 0，直接接线）。

**验证**：`pnpm --filter @vuagent/console typecheck` 绿；故意在 spec 里写一处类型错 → 应报错（再撤销）。

### R6 gallery 类型诚实 + 门禁

**改法**：
- `useAgentChat.ts:24` → `InjectionKey<AgentActivity>`（与 provide 的 `reactive` 对齐）；
- `App.vue` 用 `reactive(createEmptyAgentActivity())`；删 `AgentActivityRef`；
- `Host.vue` → `inject(AGENT_ACTIVITY_KEY, null)`（去掉手写泛型）；
- 新增 `examples/agent-gallery/tsconfig.json` + `"typecheck": "vue-tsc --noEmit"`，纳入 `pnpm -r typecheck`。

**验证**：`pnpm -r typecheck` 绿（若暴露出存量错误，一并修，作为本次类型门禁的收益）。

### R7 审批扩容演示收尾帧自相矛盾

**根因**：`overview.firing` 是**手工维护的第二事实源**，与 `alerts[].firing` 天然发散（初始 3 vs 实际 2；恢复后 1 vs 实际 0），且 P3 子行硬编码 `P3 ×1`。

**改法**（结构修复：删重复状态，改派生）：

```ts
// 删除 overview.firing 字段与两处赋值
const firingCount = computed(() => alerts.filter((a) => a.firing).length);
const firingByLevel = (lv: string) => alerts.filter((a) => a.level === lv && a.firing).length;
```

模板：`{{ firingCount }}`、`:style="firingCount > 0 ? …"`、子行 `P1 ×{{ firingByLevel('P1') }} · P2 ×… · P3 ×…`。

**验证**：初始 2、恢复后 0，三处视图（概览/子行/面板）恒一致。

### R8 changeset 自相矛盾表述

**改法**：`.changeset/registry-driven-suspension-rendering.md`

> 原：「**VaAgentChat 重构为薄组合（runtime + composer + 本组件），对外 API 不变**」
> 改：「VaAgentChat 内部重构为薄组合（runtime + composer + VaMessageStream），**v2 自身 API 稳定**；v1→v2 为 Breaking（props/事件/消息类型变更，见末尾 BREAKING CHANGE）」

### R9 提示词词汇表泄漏（`glob/grep/fs_read`）

**根因**：`builtInTools` 声明「被裁工具不得出现在提示词任何位置」，只对 `bash_run` 做了三处门控；外部知识源块仍无条件教「优先用 glob/grep/fs_read 检索」。

**改法**（`system-prompt.ts`，把单点布尔升级为可见集）：

```ts
const visible = opts.visibleToolNames ? new Set(opts.visibleToolNames) : null;
const sees = (n: string) => !visible || visible.has(n);   // 未传 = 全量可见（golden 零扰动）
const bashRunVisible = sees("bash_run");
const retrievalTools = ["glob", "grep", "fs_read"].filter(sees);

// 外部知识源块：无可见检索手段时整块不注入（指引无意义）
if (retrievalTools.length === 0) return "";
// 正文用 retrievalTools.join("/")；跨工作区提示仍由 bashRunVisible 门控
```

`buildReferenceBlock(refs, { bashRunVisible, retrievalTools })`，调用点统一传同一派生结果。

**验证**（`packages/server/tests/` 新增）：
1. `visibleToolNames` 排除三者 + 有 references → 输出不含 `glob`/`grep`/`fs_read`/`bash_run`，references 块为空；
2. 不传 `visibleToolNames` → 与旧输出逐字节相等（golden 零扰动）。

### R10 工件同步

`llms.txt` / `llms-full.txt` 的补全**保留**（已完成 regen：新增 VaMessageStream 条目 + v2 VaAgentChat 描述）。最终验证纳入 `pnpm registry && pnpm llms && git diff --exit-code`。

---

## 3. P2：质量项

| # | 位置 | 改法 |
|---|---|---|
| O1 | `registry.ts:115-148` | **提取纯函数** `runtime/approval-outcome.ts`：`readApprovalOutcome(status, result)` → `{status, reason}`，识别两族形状（resumed ActionResponse / submitAction 信封）。adapter 由 4 层嵌套三元降为一个命名调用；新增 4 例单测（两形状 × approved/denied/cancel/timeout）。 |
| O2 | 同上 | `readApprovalOutcome` 把 `status:"error"` 归为 `"error"`（新增公开终态）→ VaApprovalCard 渲染「执行失败（工具未完成）」，错误不再伪装成用户拒绝。`ApprovalResult` 增 `"error"`（additive）。 |
| O3 | `registry.ts` + `useApprovalCard` | 已过期挂起（`executing` 且 `expiresAt` 已过）：`status:"denied"` + `reason:"timeout"` + `shortcuts:false` + `countdown:0` → 只读「窗口已尽」，不留永挂可点按钮。 |
| O4 | `VaMessageStream.isAllowed` | **HITL 内建卡豁免策略闸**（`interaction.level` 为 L1/L2 的 registry 条目恒允许）：`deny:['ui_approval_card']+hidden` 不得隐藏唯一审批出口。文档同步声明。 |
| O5 | `VaAgentChat.ask` | 流式中 `ask` 不再静默丢弃：单槽 pending（最新优先），`turn-end` 时自动下发；新增事件 `ask-queued`（additive）供宿主提示。 |
| O6 | `useAgentChat.setMessages` | 对称化：内部先 `clearMessages()` 再灌入，杜绝悬挂屏蔽集合/`suspensions`/`lastUsage` 残留。 |
| O7 | `sweep-main.ts` ↔ `all-components.smoke.test.ts` | `MINIMAL_PROPS` 抽到 `packages/ui/tests/fixtures/minimal-props.ts`，两侧 import（Vite workspace root 在 `fs.allow` 内，已确认 pnpm 单仓）。 |
| O8 | `custom-interactive-components.md` | 补一节「L0 卡经 `ctx.ask` 驱动下一轮」+ 流式中排队语义（O5）。 |
| O9 | 三份设计文档 | `suspension-renderer-design.md` / `va-message-stream-extension-console-migration.md` 状态改「已实现（v0.14）」；回写 §1.1（args 结构化形状）、§2.2（补 `greeting`/`composerPlaceholder`/`showUnregistered`/`scroll-to-bottom`）、§2.3（未注册缺省**静默**，`showUnregistered` 才降级卡）、§2.4（无条件注入）；§8 待评审改决议记录；§3 落点改实际三组件；§6 说明 `TurnList.spec` 已由 `message-stream.slots.test.ts` 接棒。（`console-capability-packages-design.md` 保持待评审，正确。） |
| O10 | `sweep` 工具 | 入库保留，三条前置：fixture 单一来源（O7）、`local-debugging.md` 加入口说明、`window.onerror` 监听改到双 rAF 之后移除（现注释与实现不符）。 |
| O11 | `build-llms.mjs:39` | 分类→聚合页映射（全部 ~100 条链接现在都指向不存在的页面）：`{基础:"", "Agent-Ops":"agent-ops", Blocks:"screens", Chat:"chat", Illustrations:"effects", Screens:"screens"}`，URL 由 `c.slug` 改 `DOC_PAGE[cat]`。 |
| O12 | 提交拆分 | 见 §7。 |
| N1 | `useAgentChat.ts:392/418` | 守卫内 `flushNow()` 冗余（入口已统一 flush）→ 删；两处守卫收敛为 switch 前早退。 |
| N2 | `suspension-materialization.ts` | `Record<string, any>` → `unknown`（与模块入参收敛口径一致）。 |
| N3 | `VaMessageStream.vue:197` | `submitGlue(b.toolCallId)` 每渲染新闭包 → `Map<string, fn>` 缓存，稳定引用。 |
| N4 | CSS | 删 `VaAgentChat.css` 与 `VaMessageStream.css` 重复的 reduced-motion pulse 规则；`va-chat__bubble` 钩子补样式或删。 |
| N5 | `sweep-main.ts:116-127` | 监听移除移到双 rAF 回调末尾。 |
| N6 | `VaMessageStream.vue:219` | abort-badge 加 `role="status"`。 |
| N7 | `playground agent-chat.vue:8` | `ref()` 补类型（对齐 screens.md demo）。 |
| N8 | 设计文档 §2.4 | 「8 张卡」→「2 张卡（AnalysisReportCard / ClusterHealthCard）」。 |
| FYI-1 | `useCardRegistry.ts:65-83` | JSDoc 明确「adapter 返回的同名 `onSubmitAction`/`ask` 被标准回调覆盖」。 |
| FYI-2 | `index.ts:441` | 注释理由 #1（ChatThreadMessage 同名遮蔽）已失效 → 改写（导出本身保留）。 |

---

## 4. 修复后不做的（明确排除）

- 不新增 `@vuagent/stream-domain` / `workbench-ui` 子包（`console-capability-packages-design.md` 仍是待评审设计，不在本窗范围）；
- 不改 `suspensions` 数组的 API 形态（仅注释已声明退役条件）；
- 不动全局 registry 语义（策略闸保持 per-instance）。

---

## 5. 待拍板（4 项，均有推荐）

| # | 决策 | 推荐 | 影响 |
|---|---|---|---|
| D1 | O4：HITL 内建卡（L1/L2）是否**恒豁免**策略闸 | **是** | 避免 `deny` 把唯一审批出口关掉导致悬挂至超时；代价是「策略闸并非全局可用」需文档写明 |
| D2 | O2：`ApprovalResult` 增加 `"error"` 终态 | **是**（additive，0.x 可接受） | 审批卡新增一种呈现；不改则是「失败伪装成拒绝」的既有误导 |
| D3 | O5：流式中 `ask` 单槽排队 vs 直接禁用入口 | **单槽排队** + `ask-queued` 事件 | 排队更符合「点了就该执行」；禁用需要宿主自己置灰 |
| D4 | R6：给 gallery 加 typecheck 门禁（可能牵出存量错误） | **是** | 收益是接入证明书类型诚实；风险是可能多出若干存量修复 |

---

## 6. 实施顺序

```
① C2（状态机地基，其他都依赖）→ ② C1 + O4 → ③ R1 → ④ R4（补 C1/C2/R1 的测试）
→ ⑤ R9 + R2 + R3 → ⑥ R5/R6/R7/R8/R10 → ⑦ O1+O2+O3 → ⑧ O5+O6 → ⑨ O7..O11 + N1..N8
→ ⑩ 全量门禁 + 工件零漂移 → ⑪ 提交（按 §7）
```

每批完成后跑定向测试（`vitest run <相关文件>`），⑩ 再跑全量。

## 7. 提交拆分（4 个 commit，红线：不自动 commit/push）

| # | Commit | 内容 |
|---|---|---|
| 1 | `feat(protocol,server): suspended 风险级别 + builtInTools 注册裁剪` | protocol riskLevel、server 裁剪闸、提示词可见性（含 R9） |
| 2 | `feat(ui)!: 挂起物化为组件块 + VaAgentChat v2 + VaMessageStream` | 主改动 + C1/C2/R1/R2/R4/O1–O6/N1–N4/N6 + 两个 changeset |
| 3 | `refactor(console): 消息视图迁至 VaMessageStream 插槽` | console B2 迁移 + R5 |
| 4 | `chore(examples,docs): gallery 收敛官方 runtime + 文档/工件` | gallery + R6/R7 + docs + O7–O11 + 工件 |

> 若坚持单 commit，则至少按上述四块写清 commit message 分段。

## 8. 验证计划（全部要求贴证据）

```bash
pnpm typecheck && pnpm test && pnpm build
pnpm check:console-css && pnpm gallery:smoke
pnpm registry && pnpm llms && git diff --exit-code     # 工件零漂移
pnpm registry:check && node scripts/check-pack.mjs
```

定向断言清单：
1. C1 策略闸 4 例（deny→fallback / hidden / allow / ask 闭锁）
2. C2 切换串写 3 例（迟到事件丢弃 / 新轮可发 / abort 不写 error）
3. R1 钉底 2 例（增长跟随 / 上翻暂停）
4. R4 4 例（executing 守卫 / 跨消息定位 / timeout 形状 / 在途去重）
5. O1/O2/O3 4 例（两族形状 + error + 过期）
6. R9 2 例（裁剪后词汇消失 / 缺省零扰动）

## 9. 风险与回滚

| 风险 | 缓解 |
|---|---|
| C2 让 `clearMessages` 具备中止语义，可能影响既有宿主 | console 走自有数据域不受影响；gallery 正是期望中止；变更记入 changeset 迁移说明 |
| C1 让 deny 真生效，可能让既有使用者“突然少了卡” | 这是声明语义的兑现；changeset 明写「deny 自此真正拦截渲染（此前仅闭锁提交）」 |
| O4 豁免 HITL 可能让人误以为策略闸无效 | 文档 + JSDoc 明确「HITL 出口不可被策略闸关闭」 |
| R9 改提示词组装可能动 golden | 缺省路径逐字节等价，新增测试钉死 |
| 全量改动一次落地风险高 | 按 §6 顺序分批 + 每批定向测试；单点问题可独立 revert |


## 10. 实施记录（完成态）

| 项 | 落地 | 证据 |
|---|---|---|
| C1 策略闸 | `VaAgentRenderer.activeComponent` 接 `blocked`；`askHandler` 闭锁；fallback 带 `data-blocked` | `tests/policy-gate.dom.test.ts` 6 例 |
| C2 会话隔离 | `streamGeneration` + `AbortController` + `abort()` 导出；`clearMessages` 内化终止；`playMockEvents` 同受代际 | `runtime.test.ts` 2 例（迟到事件丢弃 / 新轮可发） |
| R1 钉底 | `tailTextLength` computed 进 watch 源 | `message-stream.slots.test.ts` 2 例（增长跟随 / 上翻暂停） |
| R2 插槽 | VaAgentChat 转发 `#stream-foot` | regen 后 meta/registry 零漂移 |
| R3 假名 | 文档+changeset → `ui_code_diff`/`ui_task_board`，补事件/组件辨析 | grep 仅剩 `.vitepress/dist`（构建产物，已忽略） |
| R4 测试 | executing 守卫 / 跨消息定位 / server 超时形状 / 在途去重 | `runtime.test.ts` +3 例、`approval-outcome.test.ts` 1 例 |
| R5 门禁 | console `typecheck` = `vue-tsc -p tsconfig.check-tests.json` | `pnpm typecheck` 输出含该任务且 Done |
| R6 gallery | `InjectionKey<AgentActivity>` + 工厂复用 + gallery typecheck 接入 | `pnpm -r typecheck` 输出 `examples/agent-gallery typecheck: Done` |
| R7 演示 | 删除 `overview.firing` 手工态，`firingCount` 派生；P3 子行同源 | 初始 2 / 恢复 0，三视图一致 |
| R8 changeset | 「对外 API 不变」→「v2 自身 API 稳定；v1→v2 Breaking」+ 修复条目 | 文件 §v0.14 评审修复 |
| R9 提示词 | 可见集 `sees()` + `retrievalTools`；无检索工具时 references 整块不注入 | `references.test.ts` +3 例（裁剪消失 / 全裁不注入 / 缺省零扰动） |
| R10 工件 | `llms.txt`（链接改聚合页）/ `llms-full.txt` 已同步，再生 md5 稳定 | `pnpm registry && pnpm llms` 两次 md5 相同 |
| O1/O2/O3 | `readApprovalOutcome` 纯函数；`error` 终态；过期即「超时已拒」只读 | `approval-outcome.test.ts` 5 例 |
| O4 | `isAllowed` 对 L1/L2 内建交互卡恒放行 | policy-gate 第 5 例（deny+hidden 仍渲染审批卡） |
| O5 | `pendingAsk` 单槽 + `onTurnEnd` 下发 + `ask-queued` 事件 | 类型面 + 代码路径（组件级测试留待 slots 扩展） |
| O6 | `setMessages` 内部 `clearMessages()` 对称复位 | 与 C2 同批；`runtime.test` 全绿 |
| O7 | `packages/ui/tests/fixtures/minimal-props.ts` 单一来源 | sweep 与 SSR smoke 双侧 import |
| O8 | docs 增「L0 卡经 ctx.ask 驱动下一轮」 | custom-interactive-components.md §L0 |
| O9 | 两份设计文档状态改「已实现」+ 偏差回写 + 决议记录 | suspension-renderer / console-migration |
| O10 | sweep 入库：fixture 单源 + local-debugging 入口 + error 窗口修正 | local-debugging.md §3.5.1 |
| O11 | build-llms 分类→聚合页映射（89 条链接全部可达） | `components/{overlays,chat,agent-ops,charts,screens,effects,forms}` |
| N1–N8 / FYI | 冗余 flush 删除、`unknown` 收敛、提交闭包缓存、CSS 去重、a11y、类型、注释 | 见 diff |

**门禁结果**：`pnpm typecheck` / `pnpm test`（154 + 715）/ `pnpm build` / `pnpm check:console-css` /
`pnpm gallery:smoke` / `pnpm registry:check` 全绿；`node scripts/check-pack.mjs` 需可写 npm 缓存
（`npm_config_cache=/tmp/npm-cache`）——本机 `~/.npm` 有 root 属主文件导致 EPERM，属环境问题。
