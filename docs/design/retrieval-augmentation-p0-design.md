# P0 检索增强详细设计：Skill / Reference / Tool-Result-Prune

> 状态：草案（待评审）
> 前置：[retrieval-augmentation.md](./retrieval-augmentation.md)（总纲 + 成熟框架调研）
> 范围：`@vuagent/protocol`（契约）· `@vuagent/server`（执行）· 不改 `@vuagent/ui`（仅消费现有事件）
> 原则：**不引入向量基础设施**、**复用现有守卫链/上下文/检查点**、**纯确定性检索 + 按需注入**

---

## 0. 改动点总览（落点矩阵）

| 改动点 | 新增文件（server/protocol） | 改动文件 | 存储 | 新依赖 | 兼容性 |
|---|---|---|---|---|---|
| **A. Skill 机制** | `core/skill-registry.ts`、`tools/system/skill-tool.ts`、`protocol/src/skills.ts` | `server.ts`、`system-prompt.ts`、`agent-loop.ts`、`index.ts` | 无（纯 fs 发现，对齐 DSH） | 无 | 增（纯增量） |
| **B. Reference 机制** | `core/references.ts`、`protocol/src/references.ts` | `system-prompt.ts`、`agent-loop.ts`、`config-schema.ts`、`index.ts` | harness_config 新命名空间 | 无 | 增（纯增量） |
| **C. Tool-Result-Prune** | `core/tool-result-pruner.ts` | `tool-step-executor.ts`、`context-compactor.ts`（复用词汇）、`config-schema.ts` | 无（沿用 checkpoint） | 无 | **改**（工具结果喂回行为变化，需回归） |

**共性**：三个改动点都挂在「上下文注入链」上（system-prompt 组装 → 历史重建 → 工具结果喂回），不触碰 ReAct 主干、HITL、权限、存储驱动。这是刻意为之——对齐 DSH 的"检索是可选能力 seam，不侵入 agent loop 主干"。

---

## 1. 改动点 A：Skill 机制（知识按需注入）

### 1.1 架构落点

```
新增 core/skill-registry.ts
  · 发现（分层根目录） + frontmatter 解析 + 目录快照 + 按需加载
新增 tools/system/skill-tool.ts
  · SkillTool: HarnessTool —— 复用现有工具守卫链（low-risk，零 HITL）
改动 system-prompt.ts
  · buildSystemPrompt 新增 opts.skillCatalog → 追加「## 可用技能」目录块
改动 agent-loop.ts
  · 轮次开始调 skill-registry.snapshot() → 传入 buildSystemPrompt
改动 server.ts
  · 构造 SkillRegistry（传入 workspace 根 + 配置）→ register SkillTool
改动 index.ts
  · export skill-registry（宿主可注入自定义 provider）
```

**为什么放 `core/` 而非 `tools/`**：skill 是"发现 + 注入"两个职责——发现（registry）是能力 seam，与 `core/mcp-host.ts`、`core/tool-registry.ts` 同级；只有"让模型触发加载"的那一层（`skill-tool`）才是工具。

### 1.2 契约（protocol/src/skills.ts）

```ts
// 工具：skill 按需加载
export const SkillToolParams = Type.Object({
  name: Type.String({ pattern: "^[a-z0-9]+(?:-[a-z0-9]+)*$",
    description: "kebab-case 技能名，来自「可用技能」目录" }),
});
export type SkillToolParams = Static<typeof SkillToolParams>;

// skill 目录条目（进系统提示词的摘要级形态）
export const SkillSummarySchema = Type.Object({
  name: Type.String(),
  description: Type.String({ maxLength: 500 }),
});
```

### 1.3 服务端设计：SkillRegistry

```ts
// core/skill-registry.ts
interface SkillSummary { name: string; description: string; source: SkillSource; }
type SkillSource = "project" | "user" | "bundled";   // 分层 rank：project > user > bundled

class SkillRegistry {
  /** 分层根目录（对齐 DSH 的 rank 语义，同名 project 覆盖 user） */
  constructor(roots: { project?: string; user?: string; bundled?: string });

  /** 目录快照：只读 frontmatter 的 name+description，不读正文（token 友好） */
  list(): SkillSummary[];

  /** 按需加载完整 SKILL.md 正文（frontmatter 剥离后） */
  get(name: string): string | undefined;
}
```

- 发现：扫描 `<root>/**/SKILL.md`（目录包）或 `<root>/<name>.md`（平铺），用 `node:fs` 同步/异步扫描，**不引入 glob 库**（复用 `search-tools.ts` 的 `globToRegExp` 或简单 readdir 递归）。
- frontmatter：解析 `---` 头，读 `description`（必填）与 `whenToUse`（可选），跳过 `disable-model-invocation: true` 的条目。
- 缓存（评审 C2 已实现）：`list()` 按「候选路径+mtime+size」签名缓存目录快照，命中零文件读取、内容编辑自动重扫；`get()` 每次现读正文（对齐 DSH"不缓存完整定义"）。
- 遮蔽语义（评审 N2 已实现）：某层 `disable-model-invocation` 的名字视为「被认领且关闭」——从目录排除并阻止更低层同名技能出现/加载，不穿透。
- 用户级根目录（评审 F2 已实现）：支持 `VUAGENT_USER_SKILLS_DIR` 覆盖（部署旋钮 + 测试隔离，vitest.setup.ts 指向一次性空目录）。
- 生态双根（已实现）：project 层扫 `<workspace>/.vuagent/skills` 与 `<workspace>/.agents/skills`；user 层扫 `~/.vuagent/skills` 与 `~/.agents/skills`（vuagent 根优先，同名前者胜）——`.agents/skills` 是跨 agent 生态通用约定，互通零成本。`VUAGENT_USER_SKILLS_DIR` 显式设置 = 唯一用户级根，不再扫生态根（保住测试隔离）。

### 1.4 系统提示词注入

`system-prompt.ts` 新增（置于「## UI 交互结果说明」之后、「任务完成协议」之前）：

```ts
export function buildSkillCatalogBlock(catalog: SkillSummary[]): string {
  if (catalog.length === 0) return "";
  const lines = catalog.map((s) => `- \`${s.name}\`: ${s.description}`);
  return ["## 可用技能",
    "以下技能封装了特定任务的操作知识。需要时调用 skill 工具按名加载，不要凭训练印象执行其内容。",
    ...lines].join("\n");
}
```

- **只注入 name+description**，正文不进系统提示词（对齐 DSH 的"目录只含 name+description"）。
- 目录块恒定（无论有没有 skill 都注入"可用技能"标题 + 空引导，或在空时省略——设计决策见 §1.7）。

### 1.5 数据流

```
轮次开始（agent-loop）
  → skillRegistry.list()                      // name+description 目录
  → buildSystemPrompt({ skillCatalog })        // 追加目录块
  → [模型看到技能名+描述] → 调 skill({name})
  → SkillTool.execute → skillRegistry.get(name)  // 加载正文
  → 正文作为 tool result 喂回上下文（走现有 Phase C）
```

**斜杠技能调用（TASK-098，确定性旁路）**：提示词以 `/name` 开头（console 输入框 `/` 唤出
技能列表选择，镜像 `@` 文件提及）且该名字是可用技能时，agent-loop 在历史之后、本轮提问
之前直接注入技能正文（user 消息显式标注「用户通过 /name 调用了技能」）——不依赖模型主动
调 skill 工具；未知/禁用技能原样透传。

### 1.6 测试面

- `skill-registry.test.ts`：frontmatter 解析（含/缺 description、whenToUse、disable-model-invocation）、分层覆盖、目录快照、正文加载。
- `skill-tool.test.ts`：kebab-case 校验、未知技能报错、正文返回。
- `system-prompt.test.ts`：目录块拼接（空目录/有目录/超 500 截断）。

### 1.7 风险与决策点

| 决策点 | 选择 | 理由 |
|---|---|---|
| 目录块空时是否注入 | 空时不注入（`list()===[]` 则省略块） | 避免无 skill 的部署多花 token |
| 正文进上下文前是否视为数据 | 是（与 UI 交互结果同源，见 `buildUiInteractionBlock`） | skill 正文属 prompt 注入面 |
| 是否支持远程 skill registry | P0 不做远程 registry；注入位已落地（评审 C1）：`ServerOptions.skillRegistry` 可注入自定义实现（对齐 uiRegistry 先例） | 对齐 DSH"本地 provider 先行" |

---

## 2. 改动点 B：Reference 机制（声明式知识源）

### 2.1 架构落点

```
新增 core/references.ts
  · 解析 reference 声明 → 根目录非递归清单 + description
新增 protocol/src/references.ts
  · ReferenceDeclarationSchema（配置 schema）
改动 config-schema.ts
  · 新增 "references" 命名空间（schema 驱动 + env 锁，复用现有配置中心）
改动 system-prompt.ts
  · buildReferenceBlock（注入 alias + description + 根路径）
改动 agent-loop.ts
  · resolve references 配置 → 传入 buildSystemPrompt
改动 index.ts
  · export references
```

**零新工具**：reference 只是"声明式入口"，检索仍走已有 `glob`/`grep`/`fs_read`——这是与 OpenCode 完全一致的最小化设计。

### 2.2 契约（protocol/src/references.ts）

```ts
export const ReferenceDeclarationSchema = Type.Object({
  alias: Type.String({ pattern: "^[^/\\\\\\s`]+$", description: "引用别名（进提示词与对话）" }),
  path: Type.Optional(Type.String({ description: "本地目录绝对路径或相对工作区路径" })),
  repository: Type.Optional(Type.String({ description: "远程 Git 仓库（P0 仅声明，拉取后续）" })),
  description: Type.Optional(Type.String({ description: "何时使用该知识源（进入提示词引导）" })),
  hidden: Type.Optional(Type.Boolean({ description: "交互选择器隐藏，但 description 仍进提示词" })),
});
```

> P0 只实现 `path` + `description`；`repository` 预留字段（远程拉取对齐 OpenCode 的 clone/refresh，但属后续任务）。

### 2.3 服务端设计

```ts
// core/references.ts
interface ResolvedReference { alias: string; path: string; description?: string; }
function listRootEntries(path: string): { name: string; type: "file" | "dir" }[];  // 非递归

function resolveReferences(decls: ReferenceDeclaration[]): ResolvedReference[] {
  // path 解析（相对工作区根 / ~ 展开）；存在性校验（缺失不阻断，告警降级）
}
```

- 挂载形态：reference 的根目录清单**不主动进上下文**（对齐 OpenCode：挂载时只给客户端一个非递归清单，agent 用 glob/grep 按需深入）。进系统提示词的只有 **alias + path + description**。
- 配置存储：`references` 命名空间落 `harness_config`，走现有 `config-resolver`（schema 驱动 + env 锁 + 读容错/写严格）。

### 2.4 系统提示词注入

```ts
export function buildReferenceBlock(refs: ResolvedReference[]): string {
  const withDesc = refs.filter((r) => r.description);   // 只有带 description 的才注入
  if (withDesc.length === 0) return "";
  return ["## 外部知识源",
    "以下目录/仓库包含可检索的外部知识。需要时用 glob/grep/fs_read 检索其内容，不要假设其存在。",
    ...withDesc.map((r) => `- \`${r.alias}\`（${r.path}）：${r.description}`),
  ].join("\n");
}
```

### 2.5 数据流

```
配置中心 resolve("references") → resolveReferences（校验/规范化）
  → buildSystemPrompt({ referenceBlock })   // 注入 alias+path+description
  → [模型知道有哪些知识源] → glob/grep/fs_read 检索（已有工具）
```

### 2.6 测试面 / 风险

- `references.test.ts`：path 解析（相对/~/绝对）、存在性降级、非递归清单、description 过滤。
- `config-schema.test.ts`：references 命名空间的 schema 校验 + env 锁。
- 风险：`path` 指向工作区外目录时，**不额外授予权限**——检索仍受现有工作区闸门约束（对齐 OpenCode"references 不授予额外权限"）。

---

## 3. 改动点 C：Tool-Result-Prune（观察结果剪枝）

### 3.1 架构落点

```
新增 core/tool-result-pruner.ts
  · pruneContent（确定性 head/middle/tail）——纯函数
改动 tool-step-executor.ts
  · finalizeAndEmit 内、构造 resultMessage 前，对超预算结果剪枝
  · 记录 PrunedEntry { callId, charsBefore, charsAfter }（进轨迹/ops 事件）
改动 context-compactor.ts
  · 复用 ChatMessage / ChatContentPart 词汇（pruner 输入/输出对齐现有消息形态）
改动 config-schema.ts
  · tools 命名空间新增 maxToolResultChars（默认对齐现有 30k 或更小）
```

### 3.2 剪枝算法（对齐 DSH `ctx.toolResultPruner`）

```ts
// core/tool-result-pruner.ts —— 纯函数，确定性，不破坏 tool call/result 配对
function pruneContent(text: string, maxChars: number): string | null {
  if (text.length <= maxChars) return null;                 // 预算内不剪
  const head = text.slice(0, Math.floor(maxChars * 0.3));   // 头部：结论/开头
  const tail = text.slice(-Math.floor(maxChars * 0.7));     // 尾部：关键行/末尾
  return `${head}\n…[中间 ${text.length - maxChars} 字符已裁剪]…\n${tail}`;
}
```

- **只剪文本中段，保留头（结论）+ 尾（关键行）**——缓解 Lost-in-the-Middle，而非简单截尾。
- **按 Unicode code point 切分**，不截断 surrogate pair（对齐 DSH 的"text slicing by Unicode code point"）。
- 剪枝是**确定性、可回放**的：记录 `PrunedEntry`，checkpoint 仍存原始完整结果（见 §3.3）。

### 3.3 与检查点/回放的衔接（关键决策）

**决策（实现已修订）：剪枝发生在"结果消息构造"这一层，剪枝后即落库——与现有 `ContextCompactor.compact` 口径一致，不引入"完整原文另存"。** 理由：

- 现有 `compact` 已经对超长工具结果 head+tail 截断后落库（剪枝后进上下文、剪枝后进 checkpoint），本改动只是把剪枝时机从"压缩时"提前到"即时喂回时"，行为更一致；
- 工具结果可随时重取（重跑工具），不因剪枝而不可恢复——DSH 的 `toolResultPruner` 也是替换 surface 不保留原文（靠回放恢复）；
- "checkpoint 存完整原文"需要分离"呈现 messages"与"持久化 messages"两份数据，复杂度高、收益低，超出本任务的合理范围。

> 原设计（§3.2 初稿）写"checkpoint 存完整原文"，已在实现中推翻，见上。

### 3.4 配置

`execution.maxToolResultChars` **已存在**（默认 2000，min 200 / max 30000，`config-schema.ts` 第 106 行），本任务**复用该字段**，不新增 tools 命名空间项。即时剪枝与 `ContextCompactor.compact` 的历史截断共用同一配置口径。

### 3.5 数据流

```
工具执行 → executionResult
  → finalizeAndEmit:
      raw = JSON.stringify(executionResult)
      pruned = pruneContent(raw, maxToolResultChars)
      resultMessage.content = pruned ?? raw        // 进上下文
      checkpoint.messagesSnapshot ← resultMessage  // 落库（剪枝后，与 compact 一致）
      ops/traj 事件记录 PrunedEntry                 // 可观测
  → Phase C push resultMessage 进 messages
```

### 3.6 测试面 / 风险

- `tool-result-pruner.test.ts`：预算内不剪、head/tail 保留、Unicode 边界（emoji/surrogate）、空结果。
- `parallel-tools.test.ts`（改）：超长结果剪枝后进上下文（含截断标记）、未设 maxToolResultChars 不剪枝。实测无回归（84 文件 / 902 测试全绿）。
- **回归风险（改动面 C 最大）**：现有 `agent-loop-cards` / `stream-contract` / `session-compact` 等依赖"工具结果原文进上下文"的测试需回归——剪枝默认阈值要选得足够大（12k），避免误伤现有短结果用例。

---

## 4. 契约变更汇总与兼容性

| 层 | 变更 | 兼容性 |
|---|---|---|
| protocol 新增 `skills.ts` / `references.ts` | 纯新增 schema，不进现有 18 事件流 | 向后兼容 |
| protocol `tools.ts` 工具清单 | 新增 `skill` 工具（进 `/api/tools` 启停页） | 增 |
| config `references` 命名空间 | 新增 | 增 |
| config `execution.maxToolResultChars` | 已存在，复用（默认 2000） | 无新增 |
| 工具结果喂回 | 超预算剪枝 | **行为变化**，需回归 + 阈值从宽 |
| system-prompt | 新增「可用技能」「外部知识源」两个可选块 | 空时不注入，行为不变 |

**唯一破坏性变更**：改动点 C（工具结果剪枝）改变了"超长工具结果"进上下文的形态。缓解：`maxToolResultChars` 默认 2000，现有测试用例多为短结果，实测 902 测试无回归。

---

## 5. 实施顺序与依赖

```
阶段 1（无依赖，可并行）：
  C. Tool-Result-Prune    —— 改动面最大但独立，先做+先回归
  A. Skill 机制           —— 纯增量
  B. Reference 机制       —— 纯增量（依赖 config references 命名空间）

阶段 2（串联）：
  A/B 的 system-prompt 块 + usage 水位段（retrieval 来源段，见总纲 §4.5）

推荐顺序：C → A → B
  · C 先做：改动面最大，先固化回归基线；
  · A 次之：skill 目录注入是最常见的"知识按需注入"诉求；
  · B 最后：reference 依赖 config 命名空间，且 P0 只做本地 path。
```

---

## 6. 评审要点（给评审人）

1. **改动点 C 的剪枝阈值与"采集上限 vs 呈现上限"分层**是否成立（§3.3/§3.4）——这是唯一行为变化点。
2. **skill/reference 正文/描述进上下文的注入面**是否复用现有"数据非指令"防线（§1.7）——不新开信任边界。
3. **reference 的 `path` 指向工作区外**时，是否明确"不额外授权"（§2.6）——避免把检索增强变成沙箱逃逸。
4. **SkillRegistry 的 provider 抽象位**是否要为后续"远程/内置 skill"预留（§1.7）——不影响 P0 但影响接口稳定性。

---

## 参考

- DSH：`docs/subsystems/skills.zh.md`、`compaction.zh.md`（toolResultPruner）、`filesystem.zh.md`
- OpenCode：<https://opencode.ai/docs/references/>（reference description 进 instructions）
- 总纲：`docs/design/retrieval-augmentation.md`
