# 检索增强基础设施设计（Retrieval Augmentation）

> 状态：草案（待评审）
> 关联：专题三「上下文检索与知识增强引擎」、专题二「性能与成本控制引擎」、专题四「工具工程」
> 范围：`@vuagent/server` 执行层 + `@vuagent/protocol` 契约层；`@vuagent/ui` 仅消费新增事件与水位段

---

## 0. 结论先行

1. **成熟 harness（DSH / OpenCode / Codex / Claude Code）的"检索增强"都不是重向量 RAG**，而是「**确定性检索 + 知识按需注入 + 上下文管理 + 缓存保活**」四件套。向量检索在它们那里要么外置（DSH 靠 MCP 知识库）、要么根本不做（OpenCode 靠 references + skills）。
2. 因此 vuagent 的检索增强**主力不是内置一套 embedding + BM25 + Rerank 的 RAG 引擎**，而是补齐上面四件套中当前缺失的三块：**知识按需注入（skills / references）**、**观察结果剪枝（tool result pruning）**、**缓存保活（warming）**。
3. 传统文档 RAG（专题三）**降级为可选后端**，通过统一的检索后端抽象接入，服务"私有文档知识库"这一特定宿主场景，而不是 harness 的默认能力。

---

## 1. 背景：为什么检索增强属于 harness 核心

vuagent 的 6 大运行时操作组件是「计划 / 审批 / 表单 / 工具调用 / **上下文** / 收件箱」。「上下文」是一等公民，而 harness 对它的工程只做了一半：

```
上下文工程（harness 已声明并持续投入的职责）
├── 减法（已做）：context-compactor —— 折叠 / 滑动窗口 / usage 三段水位
└── 加法（缺失）：检索增强 —— 决定"该把什么外部知识补进上下文"
```

- 现状佐证：`tools/web/` 已有 `web_search`/`web_fetch`（外部检索），但 `tools/system/` 只有 `glob`/`grep`/`fs_*`（代码库检索），**没有"知识按需注入"通道**（skill / instruction / reference），也没有"本地/私有文档检索"通道。
- 结论：检索是 harness 已有的"工具 + 上下文"两条职责链上**都缺了一半**的能力，不是宿主专属职责。

---

## 2. 成熟 harness 对照调研

### 2.1 DSH（DeepSeek Harness）—— 一手源码/文档

DSH 把"知识/上下文"拆成四个正交子系统（均属可选能力 seam，不侵入 agent loop 主干）：

| 子系统 | 机制 | 对应专题 |
|---|---|---|
| **文件检索** | `glob` + `grep`（打包 `@vscode/ripgrep`，经 `ctx.subprocess` 前台执行），超限结果经 `ctx.spillStore` 落盘完整列表 | 四 4.5（确定性替代向量） |
| **skill 注入** | 分层 skill registry（project/user/bundled 六层 rank），会话目录只注入 `name + description`，正文经 `skill({name})` **按需加载**；`<system-reminder>` 机制 | 五（知识指令化） |
| **上下文管理** | `compaction`（LLM 摘要 + `user/message` replace）+ `toolResultPruner`（确定性 head/middle/tail 剪枝工具结果） | 二 2.4（观察结果裁剪） |
| **长期上下文** | `workspace`（稳定 id + 会话账本）+ `goal`（Ralph loop：每轮新 agent + 共享工作区 + 结构化报告） | 一（编排外的记忆） |
| **外部知识** | **不内置**，靠 MCP 挂接（如 kb 知识库、session-hub 记忆，BM25+向量混合检索） | 三（RAG 外置） |

**关键洞察**：DSH 把"重向量检索"（BM25+embedding）放在 MCP 层（kb / session-hub），而 harness 本体只做"确定性检索 + 知识按需注入 + 上下文剪枝"。

### 2.2 OpenCode —— 一手文档

OpenCode 的检索/上下文能力清单（`opencode.ai/docs`）：

| 能力 | 机制 | 对应 |
|---|---|---|
| **References** | 给目录/远程仓库起别名，`description`（如 "Use for product behavior and terminology"）**进入 agent instructions** 引导"何时用"；挂载时只给根目录非递归文件列表，agent 按需 `inspect` 具体路径 | 三（声明式知识源，非向量） |
| **Skills / Instructions** | 与 DSH 同构：知识打包成指令，按需加载 | 五 |
| **Compaction** | 上下文压缩 | 二 2.4 |
| **Warming** | session warming：在 prompt cache 到期前（`90% * cache.ttl` 或每 4 分钟）发 keep-alive 请求保活缓存，默认关闭 | 二 2.3（投机预热） |
| **Web search** | 外部检索 | 三 |

**关键洞察**：OpenCode 明确实现了专题二 2.3 的"缓存保活（Warming）"——这是 vuagent 和 DSH 都缺的，也是"性能成本引擎"里可量化收益最高的一块。

### 2.3 Codex / Claude Code —— 公开资料佐证

- **Codex**：`AGENTS.md` 分层指令文件（项目级 `.github/AGENTS.md` + 用户级 `~/.codex/AGENTS.md`）作为"记忆/约定"注入；代码检索靠内置 grep/glob；`/compact` 压缩。无内置向量 RAG。
- **Claude Code**：`CLAUDE.md` 分层指令 + **Skills**（Anthropic 官方知识打包机制，DSH 的 skill 即借鉴此）+ `memory`（跨会话记忆，经 MCP）+ `web search` + `/compact`。同样无内置向量 RAG。

### 2.4 共性结论

```
成熟 harness 的"检索增强" = 确定性工具检索（glob/grep/read）
                        + 知识按需注入（skill / instruction / AGENTS.md / reference）
                        + 上下文管理（compaction 摘要 + 工具结果剪枝）
                        + 缓存保活（warming）
                        + 重向量 RAG 外置到 MCP（只有 DSH 这么接，且是可选）
```

**核心校准**：专题三讲的是"面向私有文档知识库"的 Contextual Retrieval + 混合检索 + Rerank，这没错，但它是**一个后端**，不是 harness 的**默认能力**。成熟 harness 的默认形态是"确定性检索 + 按需注入"，向量检索留给"文档知识库"这一可选后端或 MCP。

---

## 3. 目标架构

### 3.1 分层视图

```
                     ┌──────────────────────────────────────────────┐
                     │  上下文注入层（agent-loop / history-builder）   │
                     │  · 检索结果以「检索来源段」进上下文              │
                     │  · 复用 context-compactor 的 token 预算         │
                     └──────────────────┬───────────────────────────┘
                                        │ 统一入口：IRetrievalBackend
                     ┌──────────────────┴───────────────────────────┐
                     │        检索编排层（Retrieval Orchestrator）     │
                     │  · 按意图分发到后端 · 结果合并/去重 · 预算裁剪  │
                     └──────┬──────────────┬──────────────┬─────────┘
                 ┌──────────┘        ┌─────┘        ┌─────┘
          ┌──────▼─────┐      ┌──────▼─────┐  ┌─────▼──────┐
          │ 后端A：     │      │ 后端B：     │  │ 后端C：     │
          │ 确定性检索  │      │ 知识注入    │  │ 文档 RAG    │（可选）
          │ glob/grep/  │      │ skill/      │  │ embedding/  │
          │ read（已有）│      │ reference   │  │ BM25/rerank │
          └────────────┘      └────────────┘  └────────────┘
                                另外：外部检索（web_search/web_fetch，已有）独立成后端D
```

### 3.2 统一检索后端抽象（IRetrievalBackend）

所有后端实现同一接口，宿主/配置可插拔（对齐 DSH 的"capability seam"哲学：检索是可选能力，不在 ReAct 主干硬编码）：

```ts
interface IRetrievalBackend {
  readonly id: string;
  /** 声明式描述：进入系统提示词，引导模型"何时该用这个知识源"（对齐 OpenCode reference.description） */
  readonly guidance: string;
  /**
   * 检索入口。返回统一 RetrievalHit[]，由编排层统一裁剪/去重/注入。
   * 空结果不报错；后端不可用抛 TypedRetrievalError（fail-open，不阻断主链路）。
   */
  retrieve(query: RetrievalQuery, ctx: RetrievalContext): Promise<RetrievalHit[]>;
}

interface RetrievalHit {
  /** 来源后端 id + 稳定引用（路径 / chunkId / 引用别名） */
  source: { backend: string; ref: string };
  /** 注入上下文的文本（已裁剪） */
  content: string;
  /** 相关度评分（仅 RAG 后端有；确定性后端可省略） */
  score?: number;
  /** 元数据：文件行号 / chunk 序号 / 标题等，供 UI 轨迹与引用渲染 */
  meta?: Record<string, unknown>;
}
```

---

## 4. 设计细节（按补齐优先级）

### 4.1 知识按需注入：Skills + References（最高优先）

这是成熟 harness 一致的做法，也是 vuagent 缺得最干净的一块。分两步：

**(a) Skill 机制**（对齐 DSH `ctx.skills` / Claude Code Skills）

- 知识打包成 `SKILL.md`（frontmatter 含 `description` + `whenToUse` + `disable-model-invocation`），分层发现（project `.vuagent/skills` > user `~/.vuagent/skills` > bundled）。
- 会话目录**只注入 `name + description`**（经 `<system-reminder>` 或系统提示词块），正文**按需加载**（`skill({name})` 工具），避免把全部技能正文塞进每轮上下文。
- 收益：直接把"操作层 6 大能力之『上下文』"扩展到"能力知识"的注入，且 token 成本可控（目录是 name+description 摘要级）。

**(b) Reference 机制**（对齐 OpenCode references）

- 宿主声明"命名知识源"：本地目录或远程仓库 + 一段 `description`（何时用）。
- 挂载时只给根目录非递归清单，agent 按需用 `glob`/`grep`/`read` 深入——**复用已有确定性检索工具**，不新增向量层。
- 收益：解决"私有文档/其他仓库"的知识可达性，零向量基础设施，纯声明 + 确定性检索。

### 4.2 观察结果剪枝：Tool Result Pruner（对齐 DSH `ctx.toolResultPruner`）

`context-compactor.ts` 现有的是"整轮摘要折叠 + 单条截断"，缺 DSH 的**确定性 head/middle/tail 剪枝**：

- 对超预算的工具结果，保留头部（结论）+ 尾部（关键行），中间长日志按 Unicode code point 安全截断，**不破坏 tool call/result 配对**。
- 每条替换记录 `{originalSeq, replacementSeq, callId, charsBefore, charsAfter}`，可回放恢复。
- 收益：直接缓解专题二 2.4 的"Lost in the Middle"——工具日志占满上下文导致注意力涣散，是当前 harness 治理最粗的一块。

### 4.3 缓存保活：Warming（对齐 OpenCode，对应专题二 2.3）

`anthropic-driver.ts` 已实现 prompt caching 写侧（3 断点），但**无保活**——5 分钟 TTL 到期即冷启动。补齐：

- 会话空闲时，在 `90% * cache.ttl`（或固定 4 分钟）发一条 keep-alive 请求（transient user message："Do not perform any work. Reply: OK"），响应丢弃、不入历史。
- 成本/命中率双闸：`cache_read > cache_write` 才继续，否则停暖（对齐 OpenCode 的 miss 即停）；默认关闭，显式配置开启。
- 收益：把多轮对话间隙的 TTFT 峰值压下去，是"性能成本引擎"里单位投入产出比最高的一项。

### 4.4 文档 RAG 后端（可选，对齐专题三）

**定位为可选后端，不默认内置**（理由见 §2.4）。当宿主场景是"私有文档知识库"时启用：

```
ingest（离线）：文档 → 语义切块 → 上下文前缀注入 → embedding 入库 + BM25 索引
query（在线）：query → (embedding + BM25) 混合检索 → RRF 融合 → Reranker 精排 → top-k 注入
```

- 复用专题三的结论：Contextual Embedding + BM25 + Rerank 把失败率从 5.7% 压到 1.9%。
- 接口形态：作为 `IRetrievalBackend` 的一个实现 + 一个 `knowledge_ingest` / `knowledge_search` 工具（或复用 `retrieve` 工具 + 后端分发）。
- 不内置向量库：embedding 模型与向量存储经配置/注入，harness 只持有"切块、混合检索、融合、重排"的编排逻辑。

### 4.5 与 usage 水位仪表的衔接

现有 `usage` 事件按「系统提示 / 历史 / 工具」三段下发水位。检索增强后新增第四段：

```
usage.segments = { system, history, tools, retrieval }
```

- 检索命中进上下文的 token 计入 `retrieval` 段，前端"上下文仪表"直接展示"检索注入了多少"，可观测闭环与专题二 2.6 的监控看板对齐。
- 检索来源段的引用（`RetrievalHit.source.ref`）进入轨迹台账，前端可渲染"这段内容来自哪个知识源"。

---

## 5. 协议契约设计（@vuagent/protocol，TypeBox）

对齐现有 `tools.ts` / `events.ts` 风格：

```ts
// 工具：skill 加载（知识注入）
const SkillToolSchema = Type.Object({
  name: Type.String({ description: "kebab-case 技能名" }),
});

// 工具：知识检索（统一入口，后端分发）
const RetrieveToolSchema = Type.Object({
  query: Type.String({ description: "自然语言检索意图" }),
  backend: Type.Optional(Type.String({ description: "指定后端 id，省略则编排层分发" })),
  topK: Type.Optional(Type.Number({ minimum: 1, maximum: 20 })),
});

// 事件：检索来源段水位（扩展 usage 事件）
const UsageSegmentsSchema = Type.Object({
  system: Type.Number(),
  history: Type.Number(),
  tools: Type.Number(),
  retrieval: Type.Optional(Type.Number()),   // 新增
});

// 事件：检索命中轨迹（产品轨，前端引用渲染）
const RetrievalHitEventSchema = Type.Object({
  backend: Type.String(),
  ref: Type.String(),
  score: Type.Optional(Type.Number()),
});
```

---

## 6. 分阶段落地路径

| 阶段 | 内容 | 对齐 | 依赖 |
|---|---|---|---|
| **P0** | Skill 机制 + Reference 机制 + Tool Result Pruner | DSH / OpenCode / Claude Code | protocol 新增 `skill`/`retrieve` 工具与 `retrieval` 水位段；server 新增 `skills/` `references/` 模块 + `tool-result-pruner` |
| **P1** | Warming（缓存保活） | OpenCode | `anthropic-driver` 已有点位；补 idle 保活调度 + 成本/命中双闸 |
| **P2** | 文档 RAG 后端（embedding + BM25 + RRF + Rerank，可选） | 专题三 | `IRetrievalBackend` 的向量实现 + `knowledge_ingest` 离线流水线 |

**P0 是可独立交付的最小闭环**：不引入任何向量基础设施，就能补齐"知识按需注入 + 观察结果剪枝"两块，直接缓解上下文工程的加法半 + Lost-in-the-Middle。

---

## 7. 风险与边界

1. **注入面扩大**：skill / reference 的 `description` 与正文会进模型上下文，与"用户自定义指令"同属 prompt 注入面。沿用现有防线（正文进上下文前视为数据非指令；`disable-model-invocation` 开关；secret 不入上下文）。
2. **warming 是真实请求**：产生 token/成本/限流，必须默认关闭 + 命中率双闸（对齐 OpenCode 的 miss 即停），并计入成本台账。
3. **RAG 后端的评测责任**：RAG 三元组评测（上下文相关性 / 事实一致性 / 答案相关性）与"无 Agent 行为评测闭环"是同一缺口，应作为独立评测项推进，不阻塞 P0。
4. **确定性检索优先**：任何能用 glob/grep/read 解决的检索，不引入向量——避免重演"重向量 RAG 但命中率不如 grep"的弯路（专题三 3.1 的切块灾难教训）。

---

## 参考

- DSH 子系统文档：`compaction` / `filesystem` / `skills` / `workspace`（本地 checkout `docs/subsystems/*.zh.md`）
- OpenCode：<https://opencode.ai/docs/references/> · <https://opencode.ai/docs/warming/>
- Anthropic 专题：Contextual Retrieval、Prompt Caching、Building Effective Agents（`/Users/zhangbei/code/prd/agent/modules/topic_*.md`）
