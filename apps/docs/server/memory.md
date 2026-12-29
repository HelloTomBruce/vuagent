# 跨会话记忆（工作区记忆）

Agent 的经验沉淀分两层，职责互不越界：**配置态**——AGENTS.md / 项目指令 / 技能 / references，人手写、必须永远生效；**生成态**——本页的工作区记忆，agent 从会话中学到、无法从代码推导的事实，默认 opt-in。一句话口径：代码记「是」什么，文档记「必须」知道什么，记忆记「学到」什么，会话存档记「发生过」什么。设计文档见 [`docs/design/workspace-memory-design.md`](https://github.com/HelloTomBruce/vuagent/blob/main/docs/design/workspace-memory-design.md)。

## memory 三件工具

| 工具 | 作用 | 说明 |
|---|---|---|
| `memory_save` | 沉淀事实 | 原子化（一条只说一件事）；修正旧说法传 `supersedeId` 演进，旧条目退出召回；同义标题（去空白/大小写归一）命中即拒绝 |
| `memory_recall` | 按关键词检索全文 | 标题/详情大小写不敏感子串匹配 + 分类过滤，最近使用优先，命中刷新保鲜期；**不走向量**——量级预期数百条，LIKE + 排序足够且零基础设施 |
| `memory_forget` | 遗忘（软删） | 面板撤销窗口内可恢复；事实过时即遗忘并重新沉淀正确版本 |

写入与检索双侧脱敏：疑似凭据（sk- / ghp_ / AKIA / JWT / Bearer / 私钥块等高置信规则）**拒绝写入**，读出侧同规则替换打码；凭据值走 secretStore，记忆只记「哪里要配凭据」这类事实。

## 启停归属：唯一真理源是 `memory` 配置命名空间

`config.toml` / 设置页「工作区记忆」分区的五个键：

| 键 | 默认 | 说明 |
|---|---|---|
| `memory.use` | `false` | 注入开关：会话启动把摘要块注入系统提示并启用 `memory_recall`；**opt-in**，记忆先攒着、想读时再打开 |
| `memory.generate` | `true` | 写入开关：是否注册 `memory_save` / `memory_forget` |
| `memory.digestMaxChars` | `1200` | 摘要块字符限额（尾行提示计入预算；极小预算下保留提示行为下限） |
| `memory.recallTopK` | `5` | `memory_recall` 单次返回上限 |
| `memory.ttlDays` | `30` | 保鲜期：超龄未使用的记忆注入时跳过（不删除，面板可恢复）；0 = 永不过期 |

**工具页不提供这三件的独立开关**：工具页「记忆工具」分组的组级开关（保存与遗忘 / 检索）与设置 → 记忆页是同一真值源的两处投影（都写 `PATCH /api/config/memory`）；`tool_configs` 的 per-tool 记录对三件不生效（轮次快照 / 上下文审视面 / 执行期守卫三处同源剔除，名单见 protocol `VuagentMemoryToolNames`）。

## 注入：会话期快照守 KV-cache 前缀

`memory.use` 开启时，会话启动注入一段摘要（`[分类] 标题` 行 + 截断提示）进系统提示。两条硬约束：

- **逐字节稳定**：摘要按会话快照（`SessionMemoryDigestStore`，LRU 200），本会话内逐轮复用同一文本——系统提示是请求前缀，逐轮变化会打碎 KV-cache；
- **注入即消费**：命中条目刷新 `lastUsedAt`（保鲜期依据）；上下文审视面等展示路径 peek 快照、不计消费。

细节不在摘要里——模型需要时用 `memory_recall` 按关键词检索全文（三级瀑布：摘要 → 工具检索 → 会话存档 Read 兜底）。

## 管理面：设置 → 记忆 与 `/api/memory`

| 端点 | 语义 |
|---|---|
| `GET /api/memory?workspaceId=` | 工作区记忆清单（不含 archived；读侧打码） |
| `PATCH /api/memory/:id` | 编辑 title / detail / category（同义冲突 409；非字符串 400；疑似凭据 400 拒绝） |
| `POST /api/memory/:id/pause\|resume\|forget\|restore` | 暂停 / 恢复 / 软删遗忘 / 撤销遗忘 |

Console 两处入口：设置弹窗「记忆」tab（配置块 + VaMemoryPanel 清单管理，面板开关即 `memory.use`，遗忘 6 秒撤销托盘）与工具页「记忆工具」分组（组级开关同源投影）。

## 边界

- **per-workspace × per-user**：记忆按 `workspace.rootPath` 作用域，无跨机同步、无团队共享——团队共识请写 AGENTS.md / 入库文档；
- **权威性唯一**：已拍板的架构决策进 design docs / ADR，记忆最多做召回索引；可从代码推导的事实不进记忆；
- **P1（未实现）**：后台 consolidate——会话空闲后的批量抽取与合并（先以 agent-evals 验证收益）；当前写入完全由模型在会话中自主触发。
