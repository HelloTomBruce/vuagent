# 模型自管上下文 · 实施方案

> 前置调研：[model-managed-context-survey.md](./model-managed-context-survey.md)（12 个 harness 的源码级调研，
> 本方案的设计约束与依据均出自该报告）。
> 状态：**已实施（TASK-104~106 完成，TASK-107 收尾）**。落地情况：
> - P0（TASK-104）：context_status + 教学块 + 压力警告 + 配置 ✅
> - P1a（TASK-105）：archives 存储 + archive/recall + V1–V7 ✅
> - P1b（TASK-106）：双路径投影 + abort 竞态恢复 + ops 事件 ✅
> - P1c（TASK-107）：仪表归档占用 label + 工件刷新 + 全链门禁 ✅
> - P2（TASK-108）：evals R1 mini 矩阵已跑（弱模型 × 三臂 × 8K）——观察通道获实证
>   （弱模型主动调用 context_status），归档零触发系场景压力未到位（bash 聚合捷径 +
>   pruner 剪枝），详见 evals/runs/2026-12-02T08-46-49-993Z-context-arms/summary.md；
>   全量 8 格（强模型 + 32K 阴性对照 + 压力到位的场景重设计）待配额恢复后续跑
> 实施期落定（对应 §9）：默认模式 hybrid（用户拍板）；recall 直接返回原文（行内存储）；
> stub 为 role:user + ARCHIVE_STUB_PREFIX（【已归档）marker 且含 tags；压力警告为 user + marker。
> 实施偏差记录：① manualCompact 未改为消费 splitTurnBlocks（避免行为回归风险，annotationAware
> 参数化已就位，后续可安全切换）；② pin 未做模型工具（V2 末尾保护 + isProtectedMessage 兜底替代）。
>
> **代码评审（五轴，22 项发现）修复记录**：
> - Critical C-1 并行 archiveRange 用过期下标 splice 导致未归档轮次数据丢失 → handle 内
>   `#archiveChain` 串行队列（含回归测试）；
> - Required R-1 删除 ContextHandleBroker 单槽（并发轮次跨会话串扰；句柄本就经
>   ToolExecutionContext 逐调用穿线）；R-2 归档区间内压力警告泄漏（斜杠注入保持透传）；
>   R-3 status 增 requestTokens 投影口径（读数不再高报）；
> - Optional R-4 压力检查按冷却步频（省每步 BPE）；R-5 archiveStubText 迁回 context-compactor
>   （消除 history-builder 反向依赖）；
> - **O-1 已拍板并实施：hybrid 抬高滑窗水位**——新增配置 `contextHybridCompactRatio`（默认 0.95），
>   harness 维持 0.85；读数预算与压缩水位经 `resolveEffectiveBudgetRatio` 同源推导，
>   避免 remainingTokens 系统性偏低。

## 0. 一句话方案

在 vuagent 现有工具体系中新增 `context.*` 系统工具族，让模型获得「观察（status）→ 折叠（archive）→ 找回（recall）」
的上下文自主权；harness 保留时机校准（提示词指令 + 压力警告）与确定性兜底（现有 `compact()` 滑窗），
投影事实源为 append-only 的归档记录，原文永不删除。

## 1. 目标与非目标

**目标**
1. 长会话中模型能主动、正确地折叠早期历史（使用率、时机合理），总 token 占用可控；
2. 被折叠内容 100% 可找回（recall），原文永不丢失；
3. 归档操作不破坏请求前缀稳定性（只扩展已归档头部连续区间）；
4. 弱模型/模型不作为时，现有 `ContextCompactor` 兜底链路行为完全不变（hybrid 模式安全性）；
5. 全程可观测：ops 事件 + 上下文仪表可见归档状态。

**非目标（本期不做）**
- 推理引擎侧 suffix-KV 复用（收益上限取决于 provider，harness 层无法单方面实现）；
- 记忆跨会话持久化（session 内归档即止，跨会话记忆是另一个特性）；
- OpenCode 式后台预计算摘要调度（P2 择机，见 §6）；
- 把「清理工具结果」（Anthropic clear_tool_uses 语义）做成模型工具——已有 `maxToolResultChars`
  自动截断，暂不开放模型侧细粒度清理。

## 2. 总体架构

```
                              ┌──────────────────────────────────────────┐
                              │                agent-loop                │
                              │  每轮构造 ContextHandle(活 messages 引用) │
                              └───────┬──────────────────────┬───────────┘
                              ctx.contextHandle │      │ 压力警告注入
                                        │       │   (ratio > warnRatio 时,
                        模型 (function calling)  │    user 消息 + 固定 marker)
                              │       │
                    ┌─────────▼───────▼─────────┐
                    │  context_status / archive │   ← 普通系统工具，走通用
                    │        / recall           │     ToolRegistry 执行链
                    └─────────┬─────────────────┘
                              │ execute 内调 handle
                    ┌─────────▼──────────────────┐     ┌─────────────────────┐
                    │       ContextHandle        │────▶│ ContextCompactor     │
                    │ listBlocks/estimate/       │     │ (estimateTokens/     │
                    │ archiveRange/recallArchive │     │  estimateParts 复用) │
                    └───┬───────────────┬────────┘     └─────────────────────┘
              校验+写库  │               │ 原地 splice 投影
                        ▼               ▼
        ┌───────────────────────┐  ┌──────────────────────────┐
        │ session repo           │  │ in-flight messages 数组   │
        │ SessionEntity.archives │  │ [system][stub…][活跃块…]  │
        │ (元数据) + 原文         │  └──────────┬───────────────┘
        └───────────┬───────────┘             │ 每步 checkpoint
                    │        ┌────────────────▼──────────────┐
                    └───────▶│ history-builder 重建时：        │
              下一轮/重启恢复  │ archives 记录是投影事实源，     │
                             │ 快照只是加速缓存（DSH 思路）    │
                             └───────────────────────────────┘
```

**核心机制决策（相对此前讨论的三个落定）**

1. **投影事实源 = archives 记录，快照只是缓存**。`archiveRange` 的顺序是
   `校验 → 写库（archives 记录）→ 原地 splice in-flight messages`。若 archive 与下一步
   checkpoint 之间发生 abort，历史重建仍按 archives 记录重算投影——状态始终一致。
   （对齐 DSH 事件溯源 + pi-mono append-only 共识，见调研报告 §二.3）
2. **archive 不需要 agent-loop 特判执行**。工具经通用 `ToolRegistry.execute` 链执行，
   历史改写通过 `ToolExecutionContext.contextHandle`（本轮新增的可选成员）完成——
   handle 由 agent-loop 每轮构造，闭包持有当前 messages 活引用。区别于 `finish_task`
   的「执行前拦截裁决」模式，context 工具是「执行中通过句柄操作」模式。
3. **stub 不合并**。每次 archive 在已归档头部追加自己的 stub，旧 stub 逐字不动——
   合并摘要会重写前缀、打碎 KV cache（调研 §四 Manus 10× 价差）。

## 3. 数据结构设计

### 3.1 protocol：工具入参 Schema（`packages/protocol/src/system-tools.ts` 追加）

沿用 TASK-055 收口模式，三把工具的 TypeBox schema 全部进 protocol：

```ts
// 10. context_status（P0）
export const ContextStatusParamsSchema = Type.Object({}, { $id: "context_status" });

// 11. context_archive（P1）
export const ContextArchiveParamsSchema = Type.Object(
  {
    startBlock: Type.Number({ description: "起始轮次块编号（来自 context_status 的块列表）" }),
    endBlock: Type.Number({ description: "结束轮次块编号（含）；必须与 startBlock 连续" }),
    summary: Type.String({
      minLength: 1,
      maxLength: 8000,
      description: "你亲自撰写的该段历史摘要：保留任务目标、关键决策、重要数据与未完成事项",
    }),
    tags: Type.Array(Type.String({ pattern: "^[a-z0-9]+(?:-[a-z0-9]+)*$" }), {
      maxItems: 5,
      description: "归档标签（kebab-case），供后续 recall 检索，如 [\"auth-refactor\", \"decisions\"]",
    }),
  },
  { $id: "context_archive" }
);

// 12. context_recall（P1）
export const ContextRecallParamsSchema = Type.Object(
  {
    tag: Type.Optional(Type.String({ description: "按标签精确匹配" })),
    keyword: Type.Optional(Type.String({ description: "按摘要与原文内容关键词模糊匹配" })),
    full: Type.Optional(
      Type.Boolean({ description: "true 返回归档原文全文（分页）；缺省仅返回摘要与元数据" })
    ),
    offset: Type.Optional(Type.Number({ description: "原文分页起始条目（仅 full=true 时生效）" })),
    limit: Type.Optional(Type.Number({ description: "原文分页条数（仅 full=true 时，缺省 50）" })),
  },
  { $id: "context_recall" }
);
```

`VuagentSystemToolSchemas` 汇总表同步追加；`VuagentAllToolName` 联合类型随之扩展。

### 3.2 server：归档实体与存储（`storage/interfaces.ts` + repo）

```ts
/** 单条模型自管归档记录（投影事实源） */
export interface ContextArchiveEntity {
  id: string;
  /** 覆盖的 session.turns 轮次区间（闭区间，供 history-builder 跳轮） */
  fromTurn: number;
  toTurn: number;
  /** 模型自写的摘要（stub 正文的组成之一） */
  summary: string;
  tags: string[];
  /** 归档时刻的原文消息（已过 sanitizeMessagesForCheckpoint 降级，图片为占位） */
  originalMessages: ChatMessage[];
  /** 归档前/后上下文占用估算（tokens），审计与 UI 展示用 */
  beforeTokens: number;
  afterTokens: number;
  createdAt: number;
}
```

`SessionEntity` 追加可选字段 `archives?: ContextArchiveEntity[]`（旧数据无此字段即无归档，
零迁移成本；与 `compaction?: SessionCompactionEntity` 并存、互不干扰——`/compact` 与
模型归档是两条独立通道）。

**体积控制（P1 从简）**：原文行内存储于 session 文档，单条 archive 原文序列化后超过
200KB 时拒绝归档并提示模型缩小范围。P2 视实际会话体积决定是否对齐
`checkpoint-store-split.md` 的拆行模式（新集合 `session_archives` + 元数据行内）。

### 3.3 server：ContextHandle（新文件 `core/context-handle.ts`）

```ts
export interface ContextBlockInfo {
  index: number;          // 块编号（0 起，暴露给模型）
  roles: string;          // 如 "user→assistant+tool×3"
  tokens: number;
  preview: string;        // 首 user 消息前 80 字符
  archived: boolean;      // 已归档块恒 false（已归档块不进列表）
}

export interface ContextHandle {
  /** 块列表（块划分复用 manualCompact 的轮次块逻辑：user 起、下一条 user 前） */
  listBlocks(): ContextBlockInfo[];
  /** 总占用 + 分段 + 剩余预算（remaining = effectiveWindow×budgetRatio − total） */
  estimate(): { totalTokens: number; parts: ContextPartEstimate[]; remainingTokens: number };
  /** 归档：校验 → 写库 → splice 投影。返回 stub 文本与审计信息；校验失败 throw（转工具错误回喂） */
  archiveRange(req: {
    startBlock: number; endBlock: number; summary: string; tags: string[];
  }): Promise<{ archiveId: string; stubText: string; freedTokens: number }>;
  /** 归档库存（元数据 + 摘要，不含原文） */
  listArchives(): Array<Pick<ContextArchiveEntity, "id" | "tags" | "summary" | "fromTurn" | "toTurn" | "createdAt">>;
  /** 取回原文（full 分页） */
  recallArchive(req: { tag?: string; keyword?: string; full?: boolean; offset?: number; limit?: number }): Promise<unknown>;
}
```

agent-loop 每轮开始时构造并挂到每个 `ToolExecutionContext.contextHandle`；
`core/types.ts` 的 `ToolExecutionContext` 追加可选成员 `contextHandle?: ContextHandle`
（缺省 undefined 时 context 工具 execute 直接 throw「上下文句柄不可用」，向后兼容）。

**轮次块 ↔ session.turns 映射**：块首 user 消息与 `session.turns[].prompt` 锚定比对
（复用 history-builder 的 `matchesPrompt` 逻辑，抽为共享函数），得到 `fromTurn/toTurn`；
锚定失败（附件内联、斜杠技能注入消息等）→ 该块标记 `unanchorable`，archive 校验拒绝
覆盖它并回报模型「该块无法归档，请缩小范围」。斜杠技能注入消息
（`SLASH_SKILL_INJECTION_PREFIX` 开头）所在块一律不可归档。

### 3.4 三把工具实现（新文件 `tools/system/context-tools.ts`）

工厂模式对齐 `createSkillTool`：`createContextTools(deps: { handleBroker: () => ContextHandle | undefined })`。
工具 execute 只调 handleBroker() 取当前轮句柄，自身无状态——同一注册实例跨会话/跨轮复用。

| 工具 | riskLevel | writesWorkspace | requiresApproval | 语义 |
|---|---|---|---|---|
| `context_status` | low | false | false | 读数 + 块列表 + 归档库存 + 使用指引回显 |
| `context_archive` | low | false | false | 折叠（写 session，但不写工作区文件） |
| `context_recall` | low | false | false | 找回 |

`context_status` 返回结构（关键：让模型不需要数原消息就能选块）：

```jsonc
{
  "totalTokens": 58210,
  "remainingTokens": 23790,        // effectiveWindow × contextBudgetRatio − total
  "parts": [{ "label": "系统提示", "tokens": 3100 }, …],
  "archiveGuidance": "剩余预算低于 15% 时应考虑归档早期块",
  "blocks": [{ "index": 0, "roles": "user→assistant+tool×2", "tokens": 8400,
               "preview": "修复登录超时的 bug，先复现…", }],
  "archives": [{ "id": "arc_01…", "tags": ["setup"], "summary": "…前 120 字…" }]
}
```

## 4. 服务端校验清单（archive 硬闸门，逐条对应调研依据）

| # | 规则 | 依据 |
|---|---|---|
| V1 | `startBlock` 必须 = 第一个未归档块（归档只能连续扩展头部） | 前缀稳定（Manus 10× 价差） |
| V2 | `endBlock` 不得覆盖最后 `preserveRecentTurns`（配置，默认 2）个块 | 当前上下文不可折叠（NOOA §3 基线口径） |
| V3 | 块内不得含斜杠技能注入消息 / 不可锚定块 | TASK-098 先例；投影一致性 |
| V4 | `summary` 非空 ≤8000 字符；`tags` kebab-case ≤5 个 | schema 层 + 二次防御 |
| V5 | 归档后 total tokens 下降 ≥1000，否则拒绝 | Gemini INFLATED_TOKEN_COUNT 教训 |
| V6 | 单条原文 ≤200KB（序列化后） | session 文档体积（TASK-083 前车之鉴） |
| V7 | 写库成功后才 splice 投影；写库失败回报模型稍后重试 | 投影事实源一致性（§2 决策 1） |

校验失败统一走现有参数校验文案模式（`validateParams` 的「请修正入参后重试」风格），
让模型能自愈修正。

## 5. 时机校准三件套（NOOA context anxiety 的直接对策）

1. **提示词教学块**：`system-prompt.ts` 新增 `buildContextManagementBlock(mode)`，
   仅在 `contextManagementMode ∈ {hybrid, model}` 时拼入。内容要点（对齐 NOOA §3 指令与
   Letta 的明文教学风格）：
   - context_status 的存在与「85% 预算水位以下不必归档」的锚定指令；
   - archive 的正确用法（选完整任务段落、自写摘要要保留决策与未完成事项）；
   - recall 的存在（「归档不等于丢失」——这是模型敢归档的前提）；
   - 反面警告：不要归档仍被当前任务依赖的细节。
2. **压力警告注入**：agent-loop 每步调用模型前，`estimate.total > effectiveWindow × contextPressureWarnRatio`
   （新配置，默认 0.75）且距上次警告 > N 步（默认 3）时，注入一条 user 消息
   （固定 marker 前缀 `CONTEXT_PRESSURE_PREFIX = "【上下文压力提示】"`，复用
   TASK-098 斜杠注入的「marker 前缀 + history-builder 原序透传」模式），
   文案：「当前上下文占用 X%（预算 Y tokens），若早期历史对当前任务已无直接依赖，
   建议调用 context_archive 折叠。不强制。」
3. **读数工具**：`context_status`（P0 即有）。

## 6. 分期详设

### P0 — 观察与校准（验证「模型会不会用」）

改动面（预计 ~6 文件）：
- `protocol/system-tools.ts`：`ContextStatusParamsSchema` + 汇总表；
- `server/core/context-handle.ts`：新建，P0 只实现 `listBlocks/estimate`（archive 系方法
  throw not-implemented）；
- `server/core/types.ts`：`ToolExecutionContext.contextHandle?`；
- `server/core/agent-loop.ts`：每轮构造 handle 并传入工具执行 ctx；压力警告注入逻辑；
- `server/core/system-prompt.ts`：`buildContextManagementBlock` + 装配接入；
- `server/core/config-schema.ts`：`contextManagementMode`（`"hybrid" | "model" | "harness"`，
  默认 `hybrid`）、`contextPressureWarnRatio`（0.75）、`contextPressureWarnCooldownSteps`（3）；
- `server/server.ts`：注册 `createContextTools(...)`；`hideTools` 过滤沿用
  finish_task 模式（mode=harness 时对模型隐藏三把工具）。

**验收**：
- 单测：块划分与 `manualCompact` 轮次块口径一致；`estimate` 与 `estimateTokens/estimateParts`
  数值一致；mode=harness 时 `toModelToolDefinitions` 不含 context 工具；
- 实测（evals 冒烟）：长会话中模型至少调用一次 `context_status`，且压力警告注入后
  观察到模型行为变化（调用 archive 或明确忽略）。

### P1 — 折叠与找回（核心能力）

改动面（预计 ~8 文件 + repo 层）：
- `storage/interfaces.ts`：`ContextArchiveEntity` + `SessionEntity.archives?`；
- `server/core/context-handle.ts`：补全 `archiveRange/listArchives/recallArchive`；
- `server/core/context-compactor.ts`：抽块划分与 user 锚定函数为导出纯函数
  （`splitTurnBlocks` / `matchTurnAnchor`），`manualCompact` 与 handle 共用；
- `server/tools/system/context-tools.ts`：三把工具完整实现；
- `server/core/agent-loop.ts`：archive 后的下一步模型调用自然看到 stub
  （splice 即生效，无需额外接线）；ops 事件 `CONTEXT_ARCHIVED` / `CONTEXT_RECALL` /
  `CONTEXT_ARCHIVE_REJECTED`（code/at/sessionId/turnId/detail 对齐现有 ops 事件形状）；
- `server/core/history-builder.ts`：投影感知 archives——按 `fromTurn..toTurn` 跳轮 + 按序
  注入各 archive 的 stub（在 `compaction.summary` 之后、按 createdAt 排序）；单快照重放
  与逐轮回放两条路径都要覆盖；
- `server/core/config-schema.ts`：`contextArchiveMinFreedTokens`（1000）、
  `contextArchiveKeepRecentTurns`（2）、`contextArchiveMaxOriginalBytes`（200KB）；
- `packages/ui` / console：上下文仪表 hover 文案含归档占用（usage parts 不新增 kind，
  stub 计入 history 段）；会话详情/日志可见 archives 列表（最小实现）。

**验收**：
- 单测：V1–V7 逐条（含跨 session 隔离、abort 竞态下投影一致性——写库后 abort，
  重启恢复后历史仍按 archives 正确投影）；
- 单测：history-builder 对 archives 的两条回放路径（inline / 拆行快照）逐字快照对比；
- 实测：归档 → 重启会话 → recall 拿回原文，端到端一致。

### P2 — 缓存感知调度与评测（工程收益 + 数据闭环）

- 摘要调用前缀复用（DSH 手法）：若未来 harness 兜底压缩改用 LLM 摘要
  （替换现在的规则拼接），摘要指令追加为重放对话最后一条 user 消息，使命中主请求前缀缓存；
  P1 的模型自写摘要天然无此问题（归档发生在模型自己的推理轮内，无额外调用）；
- 预计算调度（OpenCode 手法）**暂缓**：它是「框架自动压缩」的优化，与模型自管路线正交，
  待 P1 实测数据决定是否值得引入；
- evals 对标 NOOA 口径（`evals/` 目录，方案见 [agent-evals-plan.md](./agent-evals-plan.md)
  的基建）：预算逐档（8K/32K/128K，受限于各模型真实窗口）、多模型（至少一强一弱）、
  记录四指标——archive 使用率（多少任务至少一次）、首次归档时机分布（% 窗口）、
  token 节省率、归档后 recall 回取率。对照三臂：`harness`（现状）/ `hybrid` / `model`。

## 7. 风险与回滚

| 风险 | 缓解 | 回滚 |
|---|---|---|
| 弱模型乱归档（早压/归档错内容） | 三件套校准 + V2 最小保留 + recall 可逆 + compact() 兜底不动 | 配置切回 `harness`，工具对模型隐藏，archives 投影仍正确（数据不丢） |
| archive 写库与投影竞态 | §2 决策 1 顺序（先库后投影）；单轮内 handle 串行（工具执行本就串行） | — |
| session 文档膨胀 | V6 原文上限；P2 拆行预案 | — |
| 提示词教学块挤占 system prompt | 块体积控制（<400 tokens）；mode 可关 | mode=harness |
| 前缀缓存失效（stub 变动） | stub 不合并（§2 决策 3）+ V1 连续扩展 | — |

## 8. 任务拆分（建议上板）

| 任务 | 依赖 | 内容 | 优先级 |
|---|---|---|---|
| TASK-CTX-A | — | P0：schema + ContextHandle(观察) + 状态工具 + 教学块 + 压力警告 + 配置 + 单测 | P0 |
| TASK-CTX-B | A | P1a：archives 存储实体 + handle 补全（archive/recall）+ V1–V7 校验 + 块锚定抽取 | P0 |
| TASK-CTX-C | B | P1b：agent-loop 接线 + history-builder archives 投影（两条回放路径）+ ops 事件 + 单测 | P0 |
| TASK-CTX-D | C | P1c：UI/仪表透出 + 会话详情 archives 展示 + llms/registry 工件刷新 + 文档 | P1 |
| TASK-CTX-E | C | P2：evals 三臂对比基建 + 长会话基准跑测 + 报告 | P1 |

门禁口径沿用仓库既有链：`pnpm typecheck` → `pnpm test` → `pnpm build` → 工件新鲜度 →
`pnpm registry:check` → `pnpm cli:smoke`（TASK-CTX-D 完成时全链跑）。

## 9. 待拍板项

1. **`contextManagementMode` 默认值**：建议 `hybrid`（模型工具可见 + 兜底不动）。
   若希望首版更保守，可默认 `harness`、由配置中心逐工作区开启（灰度路径）。
2. **recall 返回形态**：MVP 直接返回原文文本（行内存储前提下最简单）；
   备选是 Claude Code 式「告知路径 + 模型用 fs_read 读」（需先把原文落工作区临时文件，
   引入文件生命周期问题，不推荐本期做）。
3. **归档 stub 的角色与措辞**：建议 `role:user` + 固定 marker（对齐 `COMPACT_SUMMARY_MARKER`
   模式，二次处理可识别）；是否需要在 stub 中附 tags 列表（利于模型主动 recall）——建议附上。
4. **压力警告的注入角色**：`user`（借 TASK-098 先例，实现最省）vs `system`（语义更准确，
   但中段 system 消息在部分兼容端点行为不一，需驱动层验证）。建议 MVP 用 user + marker。
