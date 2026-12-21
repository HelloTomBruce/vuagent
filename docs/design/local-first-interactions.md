# 本地优先交互（Local-first Interactions）设计

> 状态：**已落地（TASK-148~151，2026-12-21）**——协议声明 / agent_plan 本地模式 / PATCH_LOCAL_MODE 边界 / playground 演示（view-only 预览卡 + 协作计划信封日志）全部上线。验证：protocol 182 / ui 780 / workbench-ui 33 / console-app 153 / server 1299 例全绿；真机走查（playground hooks 页 + actionTransport 信封日志）：编辑步骤 0 回传、确认 1 次全量、拖滑块本地即时更新且 0 回传。
> 来源：用户真实反馈——「交互每次都要走服务端：纯展示型交互（拖滑块看效果）也要一个来回，体验和成本都不划算」。
> 适用范围：`packages/protocol`（契约）、`packages/ui`（runtime/registry）、`packages/server`（边界校验）、playground 示例与接入文档。
> 上位契约：[ui-llm-interaction-contract.md](./ui-llm-interaction-contract.md)——本文是其 §2 分级体系的正交扩展，不改动信封、生命周期、校验与摘要语义。

## 1. 问题与诊断

### 1.1 现状：交互契约把「交互」与「回传服务端」划了等号

现行分级（上位契约 §2）实际语义是二元的：

| 现行等级 | 实际语义 | 用户反馈落点 |
|---|---|---|
| L0 presentational | **无任何受契约认可的交互通道**——纯展示。组件内私搭本地交互是法外之地：契约不认、文档不覆盖、词汇表不提 | 「拖滑块看效果」没有正名通道 |
| L1/L2/L3 | 一律走 `POST /api/action/:actionId`，接入方照契约接线，每个交互天然一个来回 | 「交互每次都要走服务端」 |
| L3 增量编辑 | [registry.ts](../../packages/ui/src/runtime/registry.ts) 每次 `update:steps` 发 patch → 每次一轮 HTTP + resultSchema 边界校验 + 多副本形态下一次 Redis 外部挂起查询（[server.ts](../../packages/server/src/server.ts) patch 路由） | 「体验和成本都不划算」 |

### 1.2 三个已核实的关键事实（决定了修法可以很轻）

1. **模型侧成本已防住**：patch 不唤醒协程、不进上下文（[patch-stash.ts](../../packages/server/src/core/patch-stash.ts)），模型只在 submit 唤醒一次。本次省的是**交互延迟与基础设施成本**，不是 token。
2. **submit 合并语义天然支持全量提交**：`values = {...stash.values, ...submit.values}`，stash 为空时合并值逐字节等于 submit 原值——「编辑全留本地、submit 一次带全量」**服务端今天就能跑通，零协议破坏**。
3. **超时本来就不保编辑**：超时裁决不消费 stash（终态钩子直接清空），「编辑留本地」在崩溃/超时场景不比现状丢更多东西。

### 1.3 附带发现：patch 模式丢失用户意图信号

现状 `confirm` 发 `submit values:{} + editedFields:[]`，server 合并 stash 后落账 `values.steps` 存在但 `meta.editedFields=[]`——**用户明明编辑过步骤，摘要却按「默认值透传」口径生成**（上位契约 §4.1：editedFields 是区分「用户确认」与「默认值透传」的最重要意图信号）。本地模式下编辑在客户端发生，`editedFields` 可以如实上报，属行为改进。

## 2. 目标与非目标

**目标**：
- 给「客户端可自决的交互」一个正名的契约词汇：声明后纯视图交互零出口、L3 编辑增量零来回；
- agent_plan 编辑从「每次编辑一个来回」降为「0 个来回」，终态 submit 一次全量；
- `editedFields` 在计划编辑场景从恒空变为如实上报（模型意图信号改进）；
- server 对声明了本地模式的组件收到 patch 时给出专用 422 错误码，把接线错误挡在边界上。

**非目标（本轮明确不做）**：
- 不改信封三 kind、幂等契约、超时裁决、secret 通道（上位契约 §3/§5/§6 原样）；
- 不引入「交互中向服务端取数」的查询通道——「看效果」若需要服务端计算/新数据，那是真实的服务端参与，属未来提案；
- 不改 L2 表单行为——VaForm 的字段值本来就是本地态、submit 才回传，L2 天然就是 edits-until-submit 语义，无需声明；
- 不给模型上下文增加任何 token：本地性声明不进系统提示、不进工具 schema（interaction 本就不对模型透出）。

## 3. 契约设计（protocol/interaction.ts）

`UIComponentInteraction` 增加与 `level` 正交的本地性声明：

```ts
/** 本地交互模式：与 level 正交，声明交互的「裁决地点」 */
export type UILocalInteractionMode = "view-only" | "edits-until-submit";

export interface UIComponentInteraction {
  level: UIInteractionLevel;
  /**
   * 本地性声明（缺省 undefined = 行为完全同现状）：
   * - view-only：交互只改客户端视图态（滑块预览/tab/折叠/排序），永不出口。
   * - edits-until-submit：L3 编辑增量先本地累积，submit 终态一次全量回传
   *   （patch 通道对该组件关闭）。
   */
  local?: UILocalInteractionMode;
  resultSchema?: TSchema;
  deriveResultSchema?: ...;
  timeoutMeaning?: "cancel" | "deny";
}
```

### 3.1 定义期校验规则（assertValidInteraction 扩展）

| 组合 | 裁决 | 理由 |
|---|---|---|
| `view-only` + L0 | ✅ | 正名：纯展示组件的本地交互自由 |
| `view-only` + L1/L2/L3 | ❌ 定义期报错 | 声明了回传通道又声明永不出口，自相矛盾 |
| `edits-until-submit` + L3 | ✅ | 主场景：编辑增量本地化 |
| `edits-until-submit` + L0/L1/L2 | ❌ 定义期报错 | L0 无通道；L1 是枚举决策无「编辑」；L2 天然本地态（声明属冗余误信号） |
| 两者同时声明 | ❌ 定义期报错 | 互斥 |

`interactionLevelOf` 与等级语义**不变**——挂起、deferrable、系统提示裁剪（hasL1/L2/L3）全部继续按 level 驱动。

### 3.2 各端语义矩阵

| 交互性质 | 声明 | 通道 | 来回数 | 服务端参与 |
|---|---|---|---|---|
| 纯视图预览（滑块看效果/tab/折叠/排序） | L0 + view-only | 无（组件本地态） | **0** | 无 |
| L3 计划编辑（终态才需要模型知道） | L3 + edits-until-submit | submit 一次全量 | **1**（终态） | 仅终态校验/摘要 |
| L3 编辑增量需服务端持有（未来场景，缺省） | L3（无 local） | patch 暂存 + submit | 1 + N | PatchStash |
| 决策（批准/拒绝） | L1 | submit | 1 | 校验/摘要/落账 |
| 结构化采集 | L2 | submit | 1 | 校验/摘要/落账 |

## 4. Runtime 设计（packages/ui）

### 4.1 agent_plan 切换 edits-until-submit（registry.ts）

四条通道的改造（对照 [registry.ts](../../packages/ui/src/runtime/registry.ts) 现状）：

| 通道 | 现状 | 本地模式 | 来回 |
|---|---|---|---|
| `update:steps` | patch `{steps}`（每次编辑一个来回）+ 镜像 | **只写本地镜像**（sanitizePlanSteps 收敛不变），不发射任何信封 | **0** |
| `onRetry` | submit `{retryStepId}` | submit `{steps, retryStepId}`——编辑过的步骤随终态一次带走 | 1 |
| `onConfirm` | submit `{}`（靠 server 合并 stash） | submit `{steps}`（用户编辑过时；未编辑发 `{}` 同现状）+ `editedFields` 如实上报 | 1 |
| `onCancel` | cancel | cancel 不变 | 1 |

要点：
- **镜像机制复用**：现 `plan-steps-mirror`（props 驱动纯净性与本地草稿的和解层）原样承担本地累积，`useLocalDraft` 通用化视实施时爆炸半径决定——最小改动是保留现有 mirror、仅摘除 patch 发射；
- **`editedFields` 保真**：镜像记录 dirty 状态，confirm/retry 时 steps 编辑过才报 `["steps"]`（修复 §1.3 的信号丢失）；
- **声明 flip**：ui registry `ui_agent_plan.interaction` 增加 `local: "edits-until-submit"`；
- **乐观更新/在途去重/422 fieldErrors 回显管线全部不变**——submit/cancel 语义未动。

### 4.2 view-only 出口约定

view-only 组件**不需要新 runtime API**——组件本地状态从来就是 Vue 的自由；契约价值在「正名 + 定义期校验 + 决策表词汇」。runtime 侧仅两件事：
- onSubmitAction no-op 拦截桩对 view-only 组件保持（误接线即拦截）；
- 渲染层 `ctx.status` 守卫纪律照旧（progressive 流式渲染与交互互斥，上位契约 §6）。

## 5. Server 设计

1. **声明 flip**：[protocol-tools.ts](../../packages/server/src/tools/ui/protocol-tools.ts) `ui_agent_plan.interaction` 增加 `local: "edits-until-submit"`（与 ui registry 同步）。
2. **patch 边界加固**：patch 路由在「L3 + 声明 edits-until-submit」时返回 `422 { code: "PATCH_LOCAL_MODE" }`（区别于既有 `PATCH_UNSUPPORTED`——前者是契约声明拒绝，后者是等级/挂起态不符），附双语 locale 键。诚实边界：锁步发布（fixed 组）使新 server + 旧 ui 的窗口极小，且旧 ui 的 patch 被 422 会走既有 fieldErrors 回显通道可见报错，优于静默吞掉。
3. **stash 路径原样保留**：未声明 local 的 L3 组件（未来接入者）patch 语义零变化——PatchStash、合并、幂等重放、多副本 409 全部照旧（行为保持的缺省）。
4. **摘要生成器零改动**：`editedFields` 改进纯由客户端 meta 上报驱动，digest 纯函数按既有规则工作。

## 6. 演示与文档

1. **playground 示例卡**：`ui_preview_slider`（L0 + view-only）——模型 args 给 `{title, unitPrice, maxReplicas, ...}`，卡片渲染滑块，拖动本地即时算出预估费用（纯客户端算术），零信封、零来回。把「正确姿势」变成可抄样板，配 playground 场景脚本触发。另注册 **view-only 探针三连**（验证纯展示组件的注册使用，覆盖三种交互类型）：`ui_preview_segment`（VaSegmentedControl 本地切换数据视图）/ `ui_preview_toggle`（本地开关效果预览）/ `ui_preview_sort`（本地重排，与计划卡同形态但零回传对照）——一条 mock 流全家桶回放，信封日志面板即零回传判定台账。探针卡组件本体已下沉 **workbench-ui `PreviewProbes.ts`**（playground 与 console 共用同一份视觉）。
1b. **console 内置场景卡**（已落地）：四张探针的 schema 契约进 server `defaultSceneComponents`（与 ui_deploy_status 同先例，模型词汇表默认可见、可经 builtInTools 裁剪）；视觉由 console 装配层 `registerBuiltinCardComponents()` 经 card registry 注册（card registry 合成 passthrough adapter）。真机已验证：真模型调用 → 探针卡渲染 → 本地切换视图零 `/api/action` 请求 → 历史恢复重渲染。
2. **契约文档更新**：上位契约 §2 分级表补 local 列与本文档互链；§3 patch 语义补「声明 local 后 patch 关闭」；落地记录追加。
3. **接入决策表**：§3.2 矩阵原样进「自定义交互组件」指南，回答接入方第一问「这个交互该本地还是回传」。
4. **changeset**：protocol minor（新声明字段）+ ui minor（agent_plan 本地模式与 registry flip）+ server minor（新错误码 + 声明 flip）；**显式列出模型可见文本变更**：编辑过步骤的计划，摘要新增「其中『步骤』为用户亲自修改」口径（editedFields 保真）。

## 7. 实施分期与验收

| # | 任务 | 依赖 | 验收口径 |
|---|---|---|---|
| TASK-A | 协议层：local 声明 + assertValidInteraction 规则 + vendored 副本同步 | - | `pnpm protocol:sync-check`；契约测试（合法/非法组合全矩阵） |
| TASK-B | ui runtime：agent_plan 本地模式四通道改造 + 声明 flip + 测试 | TASK-A | ui 测试（update:steps 零发射/confirm 全量+editedFields/retry 携带 steps/终态镜像清理）；真机编辑零网络请求（network 面板取证） |
| TASK-C | server：声明 flip + PATCH_LOCAL_MODE 422 + locale 双语键 + 测试 | TASK-A | server 测试（local 声明 patch 422；未声明 L3 stash 路径回归零变化；幂等重放）；`pnpm locale:check` |
| TASK-D | playground 示例卡 + 文档 + changeset | TASK-B、C | 全量门禁：typecheck/test/build/`check:console-css`/`gallery:smoke`/`locale:check`/`docs:build`/`registry`+`llms` 后 `git diff` 工件新鲜度（REDIRECTED_SOURCES 纪律：interaction.ts 与 registry.ts 变更必须重跑 registry）/`registry:check` |

## 8. 威胁与边界

| 边界 | 处置 |
|---|---|
| 本地编辑声称「用户改过」但实际没有 | editedFields 由镜像 dirty 位驱动，客户端伪造属既有「UI 回传不可信」边界（服务端复核 schema，不复核真伪——与现状同一信任级别，摘要长度截断兜底） |
| 旧 ui + 新 server | patch 422 PATCH_LOCAL_MODE，旧 ui 走 fieldErrors 回显可见报错（诚实优于静默）；fixed 锁步发布使窗口极小 |
| 编辑中途页面崩溃 | 本地草稿丢失——与现状等价（stash 在超时/abort 路径同样不进裁决） |
| 本地模式被滥用为「绕过校验」 | submit 仍过 resultSchema 边界校验，422 重填闭环不变 |
| view-only 声明形同虚设（无运行时强制） | 有意为之：声明是契约词汇与定义期校验，运行时零强制是零成本的前提；误用 onSubmitAction 有 no-op 桩兜底 |
