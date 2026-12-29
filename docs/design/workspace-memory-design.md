# 工作区记忆 · 设计方案

> 状态：**已拍板（2026-12-29），拍板结论见 §10，可建单实施**。
> 实施偏差记录（TASK-178~180 落地后回写）：① activeDigest 返回 `{ text, matched, truncated }`
> （初稿为 string）——matched 供 touch 归属、truncated 供提示行；② 尾行提示**计入** digest 限额，
> 极小预算下保留提示行作为下限（matched=0）；③ memory 三件的启停唯一来源是 memory 命名空间
> （评审拍板「分组 + 真值投影」），tool_configs 对其不生效，工具页以分组 + 组级开关同源投影。
> 前置调研：Codex Memories 机制调研（官方文档 + openai/codex 仓库解读）；上下文管理跨框架调研
> （结论已并入 [model-managed-context-implementation-plan.md](./model-managed-context-implementation-plan.md)，
> 其非目标中预留的「记忆跨会话持久化」正是本方案）。
> 本文是设计文档，不含实现；实现拆分建议见 §9。

## 0. 一句话方案

在 server 侧新增 workspace 作用域的记忆存储（`memory_items` collection）与 `memory.*` 系统工具族
（save / recall / forget），记忆摘要作为稳定提示词块挂进现有上下文注入链（不碰 agent-loop 主干），
VaMemoryPanel 从假数据接真数据；写入默认走模型自主工具（Anthropic memory 工具轨道），后台
consolidate（Codex 式空闲批量抽取）列为 P1，向量检索不做（量级不需要，且与「检索增强四件套」的
既有结论一致——向量外置 MCP）。

## 1. 定位与边界：记忆不是第五个知识层

vuagent 现有承载知识的机制已经不少，先划清边界再动手：

| 机制 | 承载什么 | 与记忆的关系 |
|---|---|---|
| 代码 | 系统是什么（唯一真理源） | 可推导的事实永不进记忆 |
| AGENTS.md / project instructions | 团队必须永远生效的约定（`resolveProjectInstructions` 注入） | 记忆是**个人观察所得**，AGENTS.md 是**用户手写真理**；观察固化后应被用户誊进 AGENTS.md，记忆条目标记 superseded |
| skills（`<workspace>/.vuagent/skills`） | 可复用的操作规程（作者声明） | 记忆是事实与经验，不是规程；两者可在记忆正文里互相引用（"详见 skill X"） |
| references（TASK-096） | 外部知识源的指针 | 记忆存指针不存内容，大段内容一律给 reference |
| session 存档 + context.archive/recall | 发生过什么（证据层，append-only） | 记忆是**蒸馏**不是录像；context.* 管会话内折叠，记忆管跨会话经验，互不替代 |
| task board | 任务状态追踪 | 记忆只做总结性沉淀，不做进度管理 |

**一句话口径**：代码记「是」什么，文档记「必须」知道什么，记忆记「我学到」什么，存档记「发生过」什么。

## 2. 取舍准则：什么进记忆，什么不进

三问判断法（按序问，任一命中即分流）：

1. 需要**每个人、每次会话**都生效吗？→ 是 → AGENTS.md / 入库文档
2. 已拍板且长期稳定吗？→ 是 → 代码 / ADR / design docs
3. 能从代码或构建产物**直接推导**吗？→ 是 → 都不存（现场推导永远新鲜）

三问全否 → 记忆。

### 适合进记忆的

| 类型 | 例子 | 为什么不进 doc |
|---|---|---|
| 环境特定 Gotcha | 本机 rg 不可用需 grep 兜底、npm 缓存 root 属主、某网关 SSE 下发 quirk | 机器相关，入库会污染队友 |
| 未拍板的决策过程 | 被否掉的尝试及原因、正在权衡的方案 | ADR 只记结论；记忆是 pre-ADR 暂存区，拍板后升格并 supersede |
| 观察到的偏好 | "测试用 pnpm 不是 npm"、"报告先给结论再展开" | AGENTS.md 是手写约定，偏好是观察所得、未固化 |
| 项目瞬态状态 | 重构进行到一半、某分支是实验分支别合并 | 有 TTL 的临时事实，到期老化 |
| 溯源线索 | "这个 bug 的完整讨论在会话 X / issue #123" | 记忆存指针，原文在会话存档 |
| 跨会话个人约定 | "commit message 用中文" | 个人维度，非团队共识 |

### 不该进记忆的

| 类型 | 去哪 | 原因 |
|---|---|---|
| 团队规范、必须永远生效的规则 | AGENTS.md / docs | 记忆 per-workspace × per-user，新环境记忆为零 |
| 已拍板的架构决策 | design docs（权威版本唯一） | 记忆最多做召回索引，不可成为权威 |
| 可从代码推导的事实（依赖版本、目录结构、命令清单） | 不存 | 存了必然过时，**过时的记忆比没有更糟** |
| 会话原文 | session 存档 | 记忆是蒸馏不是录像 |
| 任务状态 | task board | 看板管追踪，记忆只总结 |
| 密钥/凭据 | secretStore | 生成态永不存密钥，写入口 + 注入口双侧脱敏 |
| 大段文档内容 | reference 机制 | 记忆存指针不存内容 |

## 3. 目标与非目标

**目标（P0）**
1. 模型能在会话中用 `memory_save / memory_recall / memory_forget` 沉淀与检索 workspace 级经验；
2. 会话启动注入记忆摘要块（限额可控、内容确定），模型可经 memory_recall 按需取详情；
3. VaMemoryPanel 接真数据：分类浏览、暂停/恢复、遗忘/撤销、全局开关；
4. 写入口与注入口双侧 secret 脱敏；
5. 全程挂上下文注入链，agent-loop 主干行为不变（不传记忆服务时逐字节不变，对齐 budgetGate 先例）。

**非目标**
- 后台 consolidate（空闲批量抽取 + 合并子代理）→ P1；
- 语义去重 / 向量检索 → 不做（量级不需要；需要时外置 MCP，对齐检索 P0 结论）；
- 跨 workspace 全局用户记忆层 → P2；
- 跨会话原文检索工具（session_search）→ P2，本文不设计；
- EEA 类合规分区、多机同步 → 不适用（本地优先架构，天然单机）。

## 4. 总体架构

```
 写入（模型自主，P0）                      读取（三级瀑布）
 ┌─────────────┐   execute(ctx)     ┌────────────────────────────┐
 │ memory_save  │ ─────────────────▶│ ① digest 注入：session 启动  │
 │ memory_forget│  MemoryRepository │    构建系统提示时取 active   │
 └─────────────┐│   (脱敏→upsert)   │    记忆拼 digest 块（限额）   │
                │                   │ ② memory_recall 工具按需检索 │
   会话结束      │                   │    (LIKE + category + topK) │
   （P1 预留）   │                   │ ③ 兜底：把 session 存档路径   │
   idle 抽取 ────┘                   │    告知模型，Read 即 recall  │
                                   └────────────────────────────┘
 VaMemoryPanel ── REST/ActionHub ──▶ MemoryRepository
 （list/pause/forget/restore/edit + 全局开关）
```

**核心机制决策**

1. **存储用 server SQLite（K-V collection），不用 workspace 内文件**。理由：VaMemoryPanel 契约
   本就是结构化条目（id/text/category/paused），repo + 驱动抽象 + 沙箱路径体系全是现成模式；
   skills 走文件是因为它是**用户手写的配置态**，记忆是**生成态**，两者性质不同（Codex 也是
   "配置=AGENTS.md 文件，生成=memories 目录"的分法）。可另提供导出命令生成
   `<workspace>/.vuagent/memory/MEMORY.md` 视图供人审（P2，本期不做）。
2. **记忆工具走通用 ToolRegistry 执行链**（对齐 context.* 先例），repo 经工厂闭包注入
   （`createMemoryTools(repo, cfg)`，对齐 `createSkillTool(skillRegistry)`）。
3. **digest 注入是确定性前缀的一部分**：块位置固定、内容按稳定排序（lastUsedAt desc + id 次序）、
   限额截断——不许每轮动态改写中间内容（KV-cache 硬约束，见跨框架调研 §Manus 10× 价差）。
   记忆工具全程注册、不延迟加载（动态增删工具表同样碎缓存）。
4. **读写开关分离**：`memory.generate`（memory_save 是否注册）与 `memory.use`（digest 是否注入、
   recall 是否可用）独立；均在 session 启动时评估，会话内不切换。

## 5. 数据结构设计

### 5.1 protocol：工具入参 Schema（`packages/protocol/src/system-tools.ts` 追加）

编号顺延（当前至 tool_search）。三个 schema 均进 protocol（对齐"系统工具 schema 集中分表"架构）：

```ts
// N+1. memory_save
export const MemorySaveParamsSchema = Type.Object(
  {
    title: Type.String({
      minLength: 4,
      maxLength: 200,
      description: "一句话事实（原子化：一条记忆只说一件事，禁止多件事合并）",
    }),
    detail: Type.Optional(Type.String({
      maxLength: 2000,
      description: "可选补充说明；大段内容不要放这里，改用 references 或文件",
    })),
    category: Type.String({
      description: "分类：环境（机器/工具限制）| 偏好（用户/项目习惯）| 项目（状态/决策过程）| 流程（操作经验）| 其他",
    }),
    supersedeId: Type.Optional(Type.String({
      description: "本条修正/取代的既有记忆 id（演进链；提供时旧条目标记 superseded）",
    })),
  },
  { $id: "memory_save" },
);

// N+2. memory_recall
export const MemoryRecallParamsSchema = Type.Object(
  {
    query: Type.String({ minLength: 1, maxLength: 200, description: "关键词（标题/详情 LIKE 匹配）" }),
    category: Type.Optional(Type.String({ description: "限定分类" })),
  },
  { $id: "memory_recall" },
);

// N+3. memory_forget
export const MemoryForgetParamsSchema = Type.Object(
  { id: Type.String({ description: "要遗忘的记忆 id（软删，可由用户在面板恢复）" }) },
  { $id: "memory_forget" },
);
```

工具定义要点（`packages/server/src/tools/system/memory-tools.ts`，新建）：
`riskLevel: "low"`、`requiresApproval: false`、`writesWorkspace: false`、`category: "control"`、
`deferrable: false`。description 中写明行为契约：只存"学到的事实"不存任务进度；写前自查该事实
是否可从代码推导、是否属于团队规范（是则建议用户改 AGENTS.md 而非存记忆）。

### 5.2 server：实体与仓储（`storage/repositories/memory.repository.ts`，新建）

```ts
const COLLECTION = "memory_items";

export interface MemoryItemEntity {
  id: string;               // randomUUID()，存储键（对齐 repo 内 id 生成惯例，无 nanoid 依赖）
  workspaceRoot: string;    // 作用域硬过滤（对齐 session-hub「cwd 是硬过滤」口径）
  title: string;
  detail?: string;
  category: string;
  status: "active" | "paused" | "archived"; // 面板 paused / 遗忘(软删) 复用 status
  confidence: number;       // P0 模型自主写固定 80；P1 后台 consolidate 起用
  sourceSessionId?: string; // 溯源：经 ToolExecutionContext 可得（session 上下文）
  createdAt: number;
  updatedAt: number;
  lastUsedAt?: number;      // digest 注入或 recall 命中时刷新；老化依据
  supersededById?: string;
}
```

仓储方法（全部经 `IStorageDriver`，list + 内存过滤，对齐 base.driver 回落口径；
量级预期数百条，SQLite 下推优化后置）：

```ts
listByWorkspace(root, opts?): Promise<MemoryItemEntity[]>   // status !== "archived"；最近使用优先排序
activeDigest(root, { maxChars, ttlDays, now, touch }): Promise<MemoryDigestResult>
    // 排序→限额（尾行提示计入预算，见偏差记录②）→拼块文本；touch=注入即消费
search(root, query, { category?, topK? }): Promise<MemoryItemEntity[]>   // LIKE + 最近使用优先，命中即 touch
save(input) / replace(id, patch) / setPaused(id, paused) / forget(id) / restore(id)
touchMany(root, ids, now?)   // 批量刷新 lastUsedAt（digest/recall 的消费痕迹）
```

- `forget` = status → archived + 记 archivedAt 于 updatedAt 审计；`restore` 翻回 active（面板
  撤销托盘语义，undoMs 由前端持有）。
- `save` 去重：P0 只做 title 精确 + 去空白前缀匹配查重，命中即拒绝并提示改用 supersedeId；
  语义去重属 P1。
- 脱敏：secret-store 现状是 ref 制存取 + `maskSecretValue` 脱值（`core/secret-store.ts` /
  `core/result-digest.ts`），**没有任意文本扫描器**——因此写入口 P0 用保守高置信规则
  （sk-/Bearer/token/私钥块等模式）扫描 title/detail，命中即**拒绝写入并返回原因**（不静默吞、
  不自动改写）；读出口（digest / recall 返回）过 `maskSecretValue` 兜底。规则集实现期与
  secret-store 对齐收敛，避免两套口径。

### 5.3 config：`memory` namespace（config-schema 追加）

对齐"config 中心平铺标量字段"约束（TASK-096 教训：数组用 text 存 JSON，本 namespace 无数组）。
四个可调键（use / digestMaxChars / recallTopK / ttlDays）随 TASK-180 在设置页暴露可配置
（对齐 TASK-097 技能设置页先例；默认值即 §10 拍板结论 2/3）：

| 字段 | 默认 | 语义 |
|---|---|---|
| `memory.use` | `false` | digest 注入 + recall 可用（**P0 默认关，opt-in**，对齐 Codex 默认关的保守取向） |
| `memory.generate` | `true` | memory_save / memory_forget 是否注册（use=false 时写入仍可发生——记忆先攒着，用户想读了再开 use） |
| `memory.digestMaxChars` | `1200` | digest 块字符限额（**尾行提示计入预算**；超限按最近使用优先截断，极小预算下保留提示行为下限） |
| `memory.recallTopK` | `5` | 单次 recall 返回上限 |
| `memory.ttlDays` | `30` | lastUsedAt 超龄条目在注入时跳过（不物理删，面板可看到"已过期"） |

老化的物理删除不做（生成态可整体 Delete 重置，对齐 Codex「Delete memories」按钮语义——面板已有
enable/disable 开关，重置 = 全量 archived）。

### 5.4 面板契约映射（VaMemoryPanel 不改结构）

| MemoryPanel | server |
|---|---|
| `MemoryItem.text` | title（+ detail 折叠展示） |
| `MemoryItem.category` | category 原样 |
| `MemoryItem.paused` | status === "paused" |
| `edit` 事件 | `replace(id, patch)` |
| `pause/forget/restore` | `setPaused / forget / restore` |
| enable/disable 开关 | `memory.use` + `memory.generate` |
| 「已暂停」分区 | status === "paused" 列表 |

API 面走现有 ActionHub/REST 惯例，schema 进 protocol（对齐 ui-registry 工具先例），本文不展开路由细节。

## 6. 注入链落点（不碰主干）

1. **digest 块**：`buildSystemPromptBlocks` 新增可选入参 `memoryDigest?: string`
   （`packages/server/src/core/system-prompt.ts`）——为空则整个块不出现，系统提示其余部分逐字节
   不变。取数在**两处同源**（对齐 skillCatalog 先例）：
   - `agent-loop.ts` 构建系统提示处（`buildSystemPrompt` 调用点）；
   - `context-material.ts` 的 `buildPromptView`（仪表明细里的 system 分段与实跑一致）。
   块模板：`## 工作区记忆（跨会话经验，可用 memory_recall 检索全文）` + 条目列表
   （`[category] title`，detail 不进 digest）+ 截断提示行。内容仅由 active 且未过 TTL 的条目构成。
2. **工具注册**：`server.ts` 在 skills 注册点旁追加
   `registerBuiltIn(...createMemoryTools(memoryRepo, cfg))`——`memory.generate=false` 时只注册
   recall（若 use=true）或全部不注册（use=false 且 generate=false = 记忆整体关闭）。
3. **lastUsedAt 刷新**：digest 命中（条目进入本次注入）与 recall 返回时批量刷新，写操作走
   batch 通道（storage 已有 persistence batching）。
4. **fail-open 原则**：repo 异常时 digest 置空、recall 返回错误信封，绝不阻塞会话
   （对齐 references 读路径 fail-open 先例）。

## 7. 写入管线与护栏

**P0（模型自主工具，本期交付）**
- 写入即时生效，无后台任务、无额外模型调用成本；
- 护栏：原子化（schema maxLength + description 约束）、写前查重、双侧脱敏、supersede 链、
  sourceSessionId 溯源。

**P1（后台 consolidate，已拍板立项；开工前先用 agent-evals 造「跨会话经验复用」场景验证收益）**，
护栏清单先行记录：
- 触发条件：会话空闲 ≥ 阈值（建议 6h）才 eligible；短会话（< N 轮）排除；活跃会话永不触发；
- 配额感知：剩余 rate-limit 低于阈值时跳过本轮（对齐 Codex `min_rate_limit_remaining_percent`）；
- 合并：取最近 W 条 rollout 摘要 → 抽取子调用 → 与存量合并（supersede 而非并行堆积）；
- 全程 ops 事件可观测，失败静默退化（下次再试）。

## 8. 测试要点

- 不传 memoryRepo 时 agent-loop 输出与现状逐字节一致（对齐 budgetGate「不传 gate 行为不变」门禁）；
- digest：空库不产块 / 限额截断 / TTL 跳过 / paused-archived 不出现 / 排序稳定（同 lastUsedAt 按 id）；
- save：查重拒绝、supersede 链、脱敏命中拒写（返回原因，不静默吞）；
- recall：LIKE 大小写、category 过滤、topK、lastUsedAt 刷新；
- 面板链路：pause/forget/restore 往返、undo 托盘恢复；
- locale 门禁：工具 description 与面板文案双语言入 locale 文件。

## 9. 任务拆分建议（待拍板后建单）

| 任务 | 内容 | 优先级 |
|---|---|---|
| TASK-178 | 记忆存储层：MemoryItemEntity + MemoryRepository + config namespace + 单测（driver 三态：memory/sqlite 往返一致） | P0 |
| TASK-179 | 工具与注入链：protocol schema + memory-tools + server 注册 + digest 块（agent-loop / context-material 同源）+ 脱敏 + 单测 | P0 |
| TASK-180 | 面板接线：API 面 + VaMemoryPanel 接真数据 + 双开关 + locale + 门禁全绿 | P0 |
| TASK-181 | 后台 consolidate 立项（§7 护栏清单为准；开工前先跑 evals 验证收益） | P1 |

依赖：TASK-179 dependsOn TASK-178；TASK-180 dependsOn TASK-179；TASK-181 dependsOn TASK-178~180。

## 10. 拍板记录（2026-12-29）

| # | 问题 | 结论 |
|---|---|---|
| 1 | 作用域键 | **workspaceRoot**（字符串自足、导出 MEMORY.md 视图可读；代价：workspace 换路径视为新作用域） |
| 2 | `memory.use` 默认值 | **false**（opt-in，对齐 Codex 保守取向）；设置页可配置 |
| 3 | digest 限额 | **1200 字符**；设置页可配置（`memory.digestMaxChars`） |
| 4 | P1 consolidate | **立项**（TASK-181）；开工前先用 agent-evals 造「跨会话经验复用」场景验证收益 |
