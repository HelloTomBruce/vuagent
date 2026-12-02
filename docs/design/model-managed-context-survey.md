# Harness 上下文管理机制调研报告（模型自管上下文 · 前期调研）

> 调研日期：2026-12-02。
> 目的：为 vuagent 设计「模型自管上下文」内置工具（模型通过工具调用主动归档/召回自己的历史，
> 参见 NVIDIA 论文《Letting Models Manage Their Own Context》，arXiv:2611.34147）做技术尽调。
> 方法：**源码优先**——开源框架 `git clone --depth 1` 至 `.tmp/harness-research/`（gitignore 内）
> 逐行 grep 实现与调用链；闭源（Claude Code、DSH）grep 分发包字符串常量与未混淆源码；
> 纯文档型（Manus、NOOA 论文）读一手博客 / arXiv 全文。四个并行子调研分别覆盖：
> Anthropic 生态、开源 CLI、框架库、产品级 agent。
>
> **证据声明**：file:line 出自克隆 HEAD（OpenCode `81e5d488` / pi-mono `cf8c2dc` / Codex `7f7a1aa` /
> Claude Code `2.1.334`）；Claude Code 官方 prose 因区域屏蔽未直取，以 SDK 类型定义
> （@anthropic-ai/sdk@1.16.0 `resources/beta/messages/messages.d.ts`）+ 二进制字符串旁证；
> NOOA 官方仓库 404（未公开），以 arXiv HTML 全文为准。Letta 经典实现取自 `archive` 分支
> （新源码已迁 letta-code）。未尽事项见 §6。

## 一、横向对比（12 个目标）

| 框架 | 触发 | 保留策略 | 摘要谁写 | 历史可变性 | 可逆性 | KV-cache | 模型自管度 |
|---|---|---|---|---|---|---|---|
| **Claude Code** | 窗口−summary buffer，轮次间；reactive 兜底（prompt-too-long 再压） | 9 节模板摘要 + 尾部原文 | 主模型 | stub 原位替换 + persist 引用 | 高：transcript 落盘且**把路径告诉模型**，Read 即找回 | 预计算摘要，swap 等 cache 过期后执行 | L0（只写摘要文本） |
| **Anthropic API** | 服务端声明式（clear_tool_uses trigger/clear_at_least） | keep 最近 N 个 tool_uses，exclude_tools 豁免 | 服务端（compact_20260112，签名块） | 服务端编辑 + `applied_edits` 回报 | compact 块逐字回传；memory tool 文件永久 | memory 工具定义自带 cache_control 断点 | 双轨：清理=声明式 API（不经模型），记忆=模型自主六命令工具 |
| **OpenCode** | ceiling=窗口−max(15%,16k)，逐步估算；溢出 SHRINK_STEPS 逐级收缩 | keep 默认 15k tokens 原文尾（vuagent 口径来源） | 主模型（结构化模板+NUDGE，可路由专用 agent） | DB 不动，请求时投影为单条 user 消息 | 高：原消息留库 + fork | **最强**：预计算摘要（提前 60k）复用刚处理过的前缀 cache，查 TTL；缓冲区保证压缩前整段直发 | L0 |
| **pi-mono** | 窗口−reserveTokens(16k)；溢出恢复；/compact | keepRecentTokens 20k，只在 user/assistant 处切 | 主模型（UPDATE 合并旧摘要） | **append-only JSONL**，投影只读 | **最好**：全量留痕 + forkFrom + /tree | 摘要请求 `cacheRetention:"none"` 不污染缓存 | L0（哲学：context engineering 用户全权掌控） |
| **Codex CLI** | pre-turn 溢出 + post-turn 阈值百分比 + 后台异步预压缩 | 新窗=[retain_across_windows 固定项][≤20k 近期 user][摘要][重注入环境状态] | 主模型（handoff 模板） | live history 原地替换，rollout 追加 CompactedItem | 中：rollout 文件回放 | 压缩请求超窗时从头裁剪保前缀；prompt_cache_ttl | **L1+L2**：模型有 `get_context_remaining`（读）与 `new_context_window`（换窗）两个工具 |
| **Gemini CLI** | 窗口 50%（实测非传闻的 70%） | 最近 30% + 最近 3 工具轮全保真；检索类工具豁免 64KB | 专用压缩模型 + XML state_snapshot + Probe 自校验 | **原地改写**（反面教材） | 无 | 几乎无显式设计 | L0 |
| **Cline** | 90% 有效预算（provider 实报下修估算偏差） | agentic：近 20k 原样 + 增量折叠；basic：确定性丢旧 + 本地活动摘要 | 主模型（≤800 词）或本地规则 | **sidecar**：canonical transcript 永不改，前缀 hash 测漂移 | 高：原始消息全保留 | 无专门设计 | L0 |
| **Manus**（闭源博客） | 框架硬编码（未公开细节） | **可恢复丢弃**：网页留 URL、文档留路径、正文落文件系统；todo.md recitation | —（外部化记忆为主） | **append-only + 稳定前缀** | 高：外部文件系统即归档 | **一等指标**：IO 比 100:1，缓存价差 10× →「命中率是唯一最重要指标」 | L0（压缩策略硬编码；模型自由读写文件=外部记忆） |
| **LangChain** | before_model 钩子，trigger fraction/tokens/messages | keep 最近 20 条；安全切点回溯找配对 AIMessage | 主模型（可配 summary_model） | **整体替换**（REMOVE_ALL_MESSAGES），原文弃 | 无 | 无 | L0（ClearToolUsesEdit 对齐 Anthropic，100K 触发保 3 条） |
| **Letta/MemGPT** | 记忆维护全靠模型；溢出硬兜底：GPT-5 系 90%、其余 100% → 强制压缩 | core memory blocks 编译进 system prompt（字符上限）；recall/archival 无限 | 主模型（100 词第一人称摘要） | core memory 编辑直接覆盖 block（无撤销）；对话原文在 recall 库 | recall/archival 可检索；core 编辑不可逆 | 弱：改 core memory 即打碎 system 前缀缓存 | **L3**：core_memory_append/replace、memory_rethink、request_heartbeat 全模型决策；**溢出压缩仍是 harness 职责** |
| **NOOA**（论文） | **模型自主**：用量指示器 + 「85% 才考虑压缩」提示词指令 + 接近上限注入警告 | 模型选事件区间；超限 fallback 删最旧重试 | **模型自写**（collapse 入参自带 summary_text） | 替换式编辑 + **tag 归档池**，`self.events["9"]` 取回 | 高：原文按 tag 永久归档 | suffix-KV 复用原型（SGLang），prefill 省 4–15%，精度无可测变化 | **L4**：何时压、压哪段、写什么摘要全由模型 |
| **DSH** | 80% 窗口−completion 保留−65536 headroom；pressure/溢出双触发 | 保留最近 16% 原文尾 | 主模型（Markdown checkpoint 模板，旧摘要合并演进） | **事件溯源**：compaction 仅入不可变 log，surfaceOp replace 遮蔽投影，shadowedSeqs 留痕 | **最高**：全量事件可回放；崩溃孤儿检测 + summary-error waterfall | **一等设计**：摘要指令追加为重放对话最后一条 user 消息→辅助调用成主请求真前缀直接复用 cache | L0 |

## 二、收敛共识（跨框架模式）

1. **触发双通道**：阈值估算 + 溢出自愈是标配。阈值口径不一（Gemini 50% / DSH 80% / OpenCode 窗口−max(15%,16k) / Cline 90% / Letta GPT-5 系 90% 其余 100% / NOOA 提示词指令 85%），但没有一家只靠模型自觉——**连最激进的 NOOA 也保留了超限 fallback（删最旧重试）**。
2. **摘要 = 主模型生成 + 结构化任务模板**。成熟框架无一用规则拼接摘要（模板共性：primary request / decisions / files / next steps / errors）。vuagent 现状 `manualCompact` 的规则拼接要点行是全部调研对象里的例外，信息损失最大。
3. **底层 append-only + 请求时投影**是主流底座：pi-mono（JSONL）、Cline（canonical transcript + sidecar）、DSH（事件溯源 + surface 投影）、OpenCode（DB 不动 + 投影）、Claude Code（transcript 落盘）。反面教材是 Gemini CLI 的原地改写（不可逆、失败后只能退化截断）。
4. **切点安全**：绝不拆 `tool_calls↔tool` 配对。LangChain `_find_safe_cutoff_point` 回溯配对、pi-mono 只在 user/assistant 处切、DSH `toolPairingBalanced`。vuagent 的 sanitize/轮次块约束与之同构。
5. **KV-cache 是一等工程约束**，四种落地手法：① 缓冲区设计保证压缩前整段直发（OpenCode 以此为第一性依据）；② 后台预计算摘要 + swap 延迟到 cache 过期（OpenCode PRECOMPUTE_LEAD + Claude Code `triedOnCacheExpiry`）；③ 辅助调用做成主请求真前缀（DSH：摘要指令追加为重放对话最后一条 user 消息）；④ 压缩请求超窗时从头裁剪保前缀（Codex）。
6. **可找回性的最优形态 =「原文在不可变存储 + 模型知道去哪读」**：Claude Code 压缩后注入消息明说 "read the full transcript at: <路径>"，模型用现成 Read 工具即可找回——不需要专用 recall 工具也成立；结构化 tag 检索是增强而非必需。
7. **失败兜底链**：确定性降级（Cline agentic→basic，「恢复不得依赖再次成功的 LLM 调用」）、产出校验（Gemini：空摘要 / INFLATED_TOKEN_COUNT 即放弃，失败过则此后只截断）、逐级收缩重试（OpenCode SHRINK_STEPS）。

## 三、模型自管程度光谱

```
L0 纯框架规则            LangChain / Gemini / OpenCode / pi / Cline / DSH / Claude Code / Manus
   （模型最多写摘要文本）      ← 目前全部生产 harness 的收敛点
L1 模型有读数工具         Codex get_context_remaining
L2 模型有粗粒度动作       Codex new_context_window（整窗换，不细编辑）
L3 记忆内容自管+溢出兜底  Letta（core_memory_* 自编辑 + harness 硬阈值）
                         Anthropic memory tool（模型自主六命令，客户端执行）
L4 历史编辑全自管         NOOA collapse（区间折叠 + tag 归档 + 检索）
                         ← 仅论文实证，无生产 harness 落地
平台双轨（Anthropic）    清理 = 服务端声明式 API（不经模型决策）
                         记忆 = 模型自主客户端工具 —— 工业界把两件事分开做
```

关键判断：**「模型写摘要」已是行业标配，「模型决定何时/如何编辑历史」仍是前沿**，且 NOOA 自己的数据说明它强依赖模型能力（GPT/Kimi 在 42–53% 任务中使用 collapse，**Opus 仅 4%**；压力下 Opus 倾向直接交卷而非压缩）。Anthropic 把「清理」做成服务端 API 而「记忆」做成模型工具的分轨选择，是对「哪些决策该给模型」的最好注脚。

## 四、关键数字（决策依据）

- **Manus KV-cache 经济学**：IO 比 ≈ 100:1；cached $0.30 vs uncached $3.00/MTok = **10× 价差** → 前缀稳定是硬约束，任何打破前缀的操作都要用「省下的 token × 价差」偿还。
- **NOOA 收益**：GPT-6.1 32K OfficeQA Pro v2 **21%→56%**；Kimi 32K 累计输入 **36M vs 62M（−41%）**；suffix-KV 复用 prefill 省 **4–15%**（SGLang+Qwen3.6-27B 单引擎验证）——纯 harness 层做不到 suffix 复用，**收益上限取决于 provider**。
- **NOOA context anxiety**：去掉「85% 才压缩」指令后 Kimi 首压中位 **84%→29%**（128K）、DeepSeek 83%→40%；≥128K 无指令变体比 harness 基线**低约 8 分** → 只给读数不给校准会适得其反。
- **NOOA 回取率**：压缩后回去取原文 GPT 19% / Kimi 7% / DeepSeek 3% → recall 是真实需求。
- **Claude Code microcompact**：预计节省 <20k token 不动手（避免为小钱碎缓存）。
- **OpenCode 常量**：keep 默认 15k、PRECOMPUTE_LEAD 60k、SHRINK_STEPS [0.85,0.7,0.5,0.35]。

## 五、对 vuagent 的设计建议（修订版）

### 5.1 被调研强化的原方案

- **archive/recall 建立在 append-only checkpoint 快照上**——pi/Cline/DSH/Claude Code 四家互证「不可变存储 + 投影」是正确底座；vuagent 的 `session_checkpoints` 累积快照天然满足。
- **archive 扩展 `session.compaction` 单槽结构为多记录**——DSH 的 `surfaceOp/shadowedSeqs` 与 OpenCode 的 keepID/投影提供了成熟参照。
- **recall 可从最简形态起步**——Claude Code 证明「路径指引 + 现成 Read」即成立；tag 检索是增强。

### 5.2 需要修正的原方案

1. **`context_pin` 不做成模型工具**，改为 harness 侧保护规则（扩展现有 `isProtectedMessage` 钩子）。依据：NOOA 中 Opus 仅 4% 使用率说明弱模型不会善用细粒度工具；且模型可能钉死自产内容令压缩形同虚设；Letta 教训——溢出兜底必须是 harness 职责。
2. **`context_status` 必须三件套配套**：读数 + 系统提示词时机指令（如「85% 才考虑归档」）+ 接近上限时 harness 主动注入警告。NOOA 证明只有读数没有校准会诱发 context anxiety（早压丢分）。
3. **KV-cache 收益预期下调**：suffix 复用需要推理引擎支持（SGLang 原型），OpenAI 兼容端点上 harness 能做的是「不破坏前缀」+「预计算 + cache 过期后 swap」+「摘要调用做成真前缀」（DSH 手法）。
4. **`context.*` 工具全程暴露而非水位注入**（修正上轮讨论倾向）：Manus 的 mask-not-remove 逻辑同样适用于工具表——工具定义在上下文前部，动态增删会打碎其后全部缓存。
5. **失败兜底链必备**：模型 archive 不作为/失败 → 现有 `compact()` 滑窗兜底不撤；归档 stub 落地后校验 token 确有下降，否则放弃并回报模型。

### 5.3 修订后的工具面

| 工具 | 语义 | 服务端校验 |
|---|---|---|
| `context_status` | token 分段读数 + 归档库存 + 剩余预算（配套时机指令与压力警告） | — |
| `context_archive` | 模型选轮次块 + 自写摘要 + tag → 原位留 stub，原文在 checkpoint 快照 | 块边界完整（tool_calls↔tool 配对）；仅头部连续区间；system 与当前轮不可归档；落地后 token 必须下降 |
| `context_recall` | tag/关键词检索归档记录，返回原文或引用 | — |
| （pin 移除） | 改为 `isProtectedMessage` 规则扩展 | harness 侧 |

### 5.4 分期建议

- **P0（最小验证）**：`context_status` + 系统提示词教学段 + 现有 compactor 作唯一兜底。验证核心不确定性——模型到底会不会用、什么时候用（对标 NOOA 使用率口径）。
- **P1（核心能力）**：`context_archive/recall`（tag 归档 + 检索），复用轮次块划分与 sanitize 约束。
- **P2（工程收益）**：预计算摘要 + cache 感知调度（OpenCode/Claude Code/DSH 三种手法择一或组合）；evals 对比对标 NOOA 口径（预算逐档、多模型、记录使用率与回取率）。

## 六、未尽事项

- Anthropic 官方 prose（memory tool `/memories` 语义细节、context editing 与缓存的交互）因区域屏蔽未直取，仅有 SDK 类型旁证；落地前建议换网络环境补读 docs。
- NOOA 仓库未公开，collapse 的服务端实现细节（事件区间 ↔ 消息序列映射）只能从论文 §2 推断。
- Codex `model_post_turn_compact_threshold_percent` 各模型家族默认值未在 config 中找到（疑为服务端下发）。
- OpenCode 旧版 `packages/opencode` 布局下的历史实现差异未验证。
- 原始产物可复查：`.tmp/harness-research/`（含 Claude Code 二进制、SDK 类型、各框架克隆）。
