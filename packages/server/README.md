# @vuagent/server

Vuagent Agent Harness 服务端：以 ReAct 循环驱动模型与工具的协作，内建 HITL 审批中断、危险命令硬底线、macOS 命令沙箱、会话级检查点、渐进式 SSE 流与双轨可观测。

## 快速开始

```bash
pnpm install

pnpm --filter @vuagent/server dev          # 开发热载（tsx watch），默认 http://127.0.0.1:6880
pnpm --filter @vuagent/server start        # 直跑（tsx，免构建），部署用此入口 + 环境变量
pnpm --filter @vuagent/server test         # 全量测试
pnpm --filter @vuagent/server verify:redis redis://127.0.0.1:6379  # Redis 形态部署验证
```

无模型凭据时服务照常启动：内置无密钥沙箱演示分支（固定脚本渲染计划/差异/终端卡片）引导配置真实模型；配置凭据后即走真实执行路径。进程管理与容器化按部署方惯例包装 `start` 入口即可（服务自身无守护语义）。

## 总体架构

服务端是一条「HTTP 准入 → 执行枢纽 → ReAct 循环 → 工具沙箱 → 模型驱动」的分层链路，横切四块基础设施（存储 / 配置中心 / 安全基线 / 可观测）：

```
 HTTP 层（Hono 路由 + 安全基线）
 │  Origin 白名单 / Bearer 鉴权 / apiKey 脱敏 / providerConfig 边界
 │  轮次准入洋葱管线：并发门禁 → 配额门禁（core/admission.ts，可组合中间件）
 ▼
 会话执行枢纽（SessionExecutionHub）
 │  执行与 HTTP 连接解耦：后台执行 · 事件重放 · 多端订阅 · 并发仲裁
 ▼
 ReAct 主循环（AgentLoop）
 │  配置解析 → 上下文组装 → [模型流式响应 → 卡片收敛 → 工具执行段 → 结果喂回] × N → 终态收尾
 │      │                                   │
 │      │ 上下文压缩器                        │ 工具执行段（守卫链 core/tool-guards.ts）
 │      │ (token 预算 / 滑动窗口)            │ 启停仲裁 → 工作区闸门 → 权限交集
 ▼      │                                   │ → HITL 审批 → 沙箱执行 → 结果入上下文
 模型驱动层（IModelDriver）
    OpenAI 兼容 + Anthropic 原生驱动 + 韧性层（错误分类 / 指数退避 / 降级链）；可注入测试替身

 横切：存储（SQLite / Memory 仓库层）· 配置中心（schema 驱动 + env 强制锁）
       安全基线 · 可观测双轨（运维 sink + UI 轨迹台账）
```

### 一次对话的完整生命周期

1. **准入**：安全基线校验（Origin / 鉴权 / providerConfig 边界）→ 并发仲裁（同会话已有运行则拒绝或顶替）；
2. **落 running 行**：轮次记录即时入库，进程崩溃后可被诚实恢复（见下）；
3. **ReAct 回环**：每轮先按请求 ∩ 全局配置解析执行参数（maxSteps / 审批超时 / 上下文预算），再进入「模型流式响应 → 工具执行段」循环，直至模型不再发起工具调用、触及步数上限或看门狗超时；
4. **工具执行段**（每步）：启停仲裁（禁用即移出模型可见定义 + 调用侧兜底报错）→ 工作区闸门（read-only 工作区拦截写工具）→ 硬底线标记（危险命令 / 敏感路径）→ 权限交集判定 → 高风险工具转 HITL 挂起 → TypeBox 入参校验 + 超时竞速执行 → ui_* 卡片原地收敛 → 结果就地喂回上下文；
5. **终态收尾**：done/error 幂等替换 running 行、token 用量与成本记账、轨迹台账落库、`turn_end` 广播。

所有落库路径均为 best-effort / fail-open：持久化故障不阻断主链路，但会以运维事件显式告警。

## 核心设计决策

### 执行与 HTTP 连接解耦

这是全服务端最重要的架构决策。若 Agent 执行生命周期绑定在单一 SSE 连接上，用户切换会话、断网刷新都会杀死执行中的任务。会话执行枢纽把两者拆开：

- **后台持续执行**：Agent 循环在枢纽内运行，事件进缓冲区；HTTP 连接只是缓冲区的订阅者，断了重连即可；
- **事件重放缓冲**：重连或切回会话时按序重放全部事件，`seq` 广播序号支持增量去重；
- **多端订阅**：多个 SSE 连接（多标签页 / 多设备）可同时监听同一运行中的会话；
- **并发语义**：同会话同时只允许一轮执行（冲突返回 409）；新请求可「顶替」旧轮——旧轮标记中止后**继续抽干事件流直至落库完成**，保证不丢已产生的进度。

### 权限模型：交集解析 + 同源声明

- 生效权限模式 = **请求级 ∩ 会话级，更严者生效**（auto < review < read-only）；请求未声明默认 `review`，未识别值按 `review` 降级——安全语义 fail-closed，绝不放行；
- 系统提示词中声明的模式与工具仲裁强制执行的模式**来自同一个纯函数**：模型被告知的规则与引擎执行的规则同源，口径漂移在结构上不可能；
- 审批覆盖是 **deny-wins**：配置可以为低风险工具追加审批，但不会放宽既有的高风险推导——安全项只能升不能降。

### HITL 交互：挂起协程而非轮询

高风险工具调用时，工具执行协程整体挂起（Promise 语义），审批决策经 HTTP 回调直达唤醒；超时自动拒绝（`reason: "timeout"`），用户中止同理。挂起记录按会话索引，跨会话审批收件箱凭此跳转。审批是**恢复点也是检查点**：决策连同上下文快照落库，崩溃后恢复不丢审批现场。

交互回传统一走 **UIActionEnvelope 信封**（protocol `interaction.ts`）：`submit`（审批决策 / 表单值）/ `cancel`（用户放弃——非 Error 语义唤醒，模型明确「放弃≠失败」不重试轰炸）/ `patch`（L3 协作增量，服务端暂存不唤醒）。三条挂起链路：

- **L1 审批**（高风险工具 / ui_approval_card）：批准放行执行，驳回/超时以非错误信封摘要进模型上下文（`isError=false`，不诱导重试）；
- **L2 交互采集**（ui_form / ui_option_picker / ui_wizard / ui_data_table）：无审批挂起，值经派生 resultSchema 边界校验（失败 422 + fieldErrors 由前端就地回显重填，不唤醒）；ui_form 的 secret 字段剥离入 secret store，模型只见 `{ref, masked}` 占位；校验通过以「语义摘要 + JSON 附录」双层消息进上下文（enum 回映 label、secret 打码、默认值与用户修改分别标注）；
- **L3 协作计划**（ui_agent_plan `collaborative: true`，缺省纯展示不变）：patch 增量编辑服务端暂存（不唤醒、不落账），显式确认/取消/超时才唤醒，落账为合并值信封。

挂起期间执行器落 **pending 交互卡**（真实组件名 + `interactionLevel`，与唤醒载荷同 id），完成后**原位收敛**为 done / cancelled / timeout——刷新页面、事件缓冲裁剪或崩溃恢复后，交互卡按原组件恢复且全生命周期不重复落卡；L3 协作挂起同样落卡（`turn.plan` 只承载步骤列表，确认/放弃出口必须随卡恢复）。历史旧库中硬编码为 `ui_form` 的挂起卡读取时兼容归一（真实组件名已丢失，按表单渲染）。

**一事一卡**：纯展示 UI 工具（无 `interaction` 声明）成功产出业务卡后，伴生的技术向调用链卡不再持久化（前端 reducer 同口径移除，两端一致）；L1/L2/L3 交互工具保留调用链卡作审计轨迹（时长/信封摘要可追溯），执行失败保留报错详情。

决策落账与重放幂等：同 actionId 同体重放返回 `200 delivered:false`（不重复处理），异体重放 422 `ACTION_PAYLOAD_MISMATCH`。决策持久化随存储形态：Redis 外置（24h TTL）、SQLite `decisions` 表（行永驻，`created_at` 备清理策略）；单机内存形态不注入，送达后重放维持诚实 404。

### 上下文管理：按 token 而非按轮次

- 预算以 token 为口径（tokenizer 计数）：自动滑动窗口保留最近轮次 + 摘要折叠更早历史。按轮次保留不可控——轮次间的 token 差异可达两个数量级；
- 手动压缩注入摘要占位消息，被折叠轮次彻底退出上下文；历史重建按逐轮 checkpoint 快照回放**本提问之后**的消息，避免逐轮全量重放导致内容成倍重复；
- 单条工具结果超长截断分两层：**喂回时即时剪枝**（超 `execution.maxToolResultChars` 按 head+tail 剪枝进上下文，`TOOL_RESULT_PRUNED` info 事件可 grep）与压缩期历史截断互补；`usage` 事件按「系统提示 / 历史 / 工具」三段下发水位估算，前端上下文仪表直接消费。
- **提示词按需注入**：UI 交互说明块按本轮可见交互级别裁剪（`hasL1/hasL2/hasL3`——仅 L0 展示工具可见时整块省略；L2 才注入 secret 占位句、L3 才注入协作增量句；`hasL1` 覆盖 ui_approval_card 与任意 requiresApproval 工具，口径与挂起仲裁同源）。延迟工具目录（deferred tools block）摘要优先取工具的 `catalogSummary`（一句话触发条件），未声明时回退 description 首行、截断 120 字符——`UIComponentDefinition` 与 `HarnessTool` 均支持该可选字段。
- **静态/动态拆分与工具引导（对齐 DSH）**：内置提示词块由轻量 `PromptSectionRegistry`（`systemPromptRegistry`）按显式 order 组装；当前时间、本轮权限模式与 Bash 沙箱策略作为独立的第二条 `system` 消息快照注入（`prompt.includeRuntimeContext`，默认开，置 `false` 回退旧内联形态），保持静态 `system` 前缀跨轮字节稳定以命中 Prompt Cache，历史回放自动跳过旧快照。按本轮可见工具投影注入「文件读写与检索优先用 `fs_read`/`fs_edit`/`glob`/`grep` 而非 shell 命令」的强指引（跨工具引用双向门控）；`bash_run` 沙箱拒绝（`sandboxRefused: true`）附带模型可执行的行动指引，文件工具越界报错亦明确禁止换用 shell 绕过边界。

### 上下文审视：把「窗口里装了什么」做成只读事实出口

上面两节讲的是**怎么改**上下文（压缩/注入）；这一节讲**怎么看见**它。Console 的「上下文」tab
背后是三个只读端点，全部无副作用、不碰 in-flight 数组，一切从最近 checkpoint 快照重建：

| 端点 | 内容 | 取数成本 |
|---|---|---|
| `GET /api/sessions/:id/context` | 水位（容量/预算/占用/剩余）+ 协议分段 `parts` + 四组块级清单 + `samplingStep` / `systemDrift` | 三级全走（约 190ms） |
| `GET /api/sessions/:id/context/items/:itemId` | 单项正文：`system:<blockId>` / `tool:<name>` / `history:<index>`（上限 256KB，超出标 `truncated`） | 按 id 前缀分级，system/tool 不读历史快照（约 70ms） |
| `GET /api/sessions/:id/context/system-prompt` | 完整系统提示（与模型收到的字节一致：同序块 join） | 不读快照 |

口径上刻意「不说谎」：

- `used` 优先取服务端最近一轮上报的 `prompt+completion`（`usedSource: "reported"`），缺失才回落到快照重算（`"estimate"`）；分段永远是本地分词估算，图例标注；
- 执行中的会话读到的是**最近 checkpoint**，落后于 in-flight 若干步——由 `samplingStep` 如实标注，不做假实时；
- 清单里的系统提示按**当前配置**组装，而快照里的 system 消息是**当时注入**的：两者显著不一致（技能装/卸、指令改动、版本升级）时上报 `systemDrift`，前端头部提示「系统提示与快照不一致（快照 N）」，不让用户对着两个数字猜；
- 工具定义的逐项合计与总量差**一个列表头**（8 token，属于 `tools` 数组而非任何工具）：由 `estimateToolDefinitionTokens`（单工具边际成本）与 `estimateToolDefinitionsTokens`（列表头 + Σ 单项）同一份实现保证自洽。

**共享事实源**（避免「模型看到的」与「用户看到的」分叉，都是同层模块、不新增层）：
`system-prompt.ts` 的 `systemPromptRegistry` / `buildSystemPromptBlocks`（唯一组装路径，`buildSystemPrompt` 只做滤空 join），
`context-blocks.ts` 的 `listTurnBlocks`（与模型 `context_status` 同一份块划分）、
`tool-exposure.ts`（finish_task/context.*/只读隐藏 + 延迟加载决策，与 agent-loop 同源）、
`context-policy.ts`（终结协议/自管模式/预算比例及钳制，预算条不靠手抄同源）、
`context-material.ts`（按 env / promptView / snapshot 三级取数）。

### 检索增强：技能与外部知识源

上下文工程的「加法」半（对照上节压缩的「减法」）——决定把哪些外部知识补进模型上下文：

- **技能（Skill，知识按需注入）**：`SKILL.md` 打包的操作知识，分层发现——project（`<工作区>/.vuagent/skills` > 生态通用的 `.agents/skills`）> user（`~/.vuagent/skills` > `~/.agents/skills`，`VUAGENT_USER_SKILLS_DIR` 显式设置 = 唯一根）> bundled；同名前者胜、按名排序，目录快照按 mtime 签名缓存（命中零文件读取）。系统提示词只注入 name+description 摘要目录（空不注入），正文经 `skill` 工具按名加载；提示词以 `/name` 开头时服务端直接注入正文（确定性生效，不依赖模型主动调工具）。双层禁用并存：文件级 `disable-model-invocation`（遮蔽更低层同名）+ 设置页运行时开关（`skill_configs` 持久化，`GET/PATCH /api/skills`，拨动下一轮生效），任一生效即从目录剔除、斜杠通道同样拒绝。
- **外部知识源（Reference，声明式）**：配置中心 `references` 命名空间声明 `{"alias","path","description"}`（env 锁 `VUAGENT_REFERENCES`，上限 32 条），description 进系统提示词引导「何时检索」；检索复用已有 glob/grep/fs_read——零新工具、零向量；path 指向工作区外不额外授权，损坏声明/缺失目录降级跳过不阻断。
- **项目指令文件（AGENTS.md / CLAUDE.md，自动发现）**：`workspace-instructions.ts` 自动加载全局数据目录（`~/.vuagent/AGENTS.md`）及按 `.git` 定位项目根后自根向工作区逐层收集的 `AGENTS.md` / `CLAUDE.md`（同目录 `AGENTS.md` 优先，`*.local.md` 覆盖层追加在后）。带 realpath 边界校验（防克隆仓库软链读取宿主密钥）与文件句柄限量读取（默认总预算 32KB，超限截断并标注省略文件）；`prompt.includeInstructionFiles` / `prompt.instructionFilesMaxBytes` 控制开关与预算，非 git 工作区以自身根目录为界。
- **设计边界**：确定性检索 + 按需注入是 harness 本体能力；重向量检索（embedding/BM25/Rerank）留给宿主经 MCP 外接（对齐 DSH/OpenCode 的分层），该方向的分层判断见 harness 上下文/工具面设计注记。

### 模型配置：供应商 1:N 模型分层

模型配置是两层结构：**ProviderEntity**（端点 / 凭证 / 协议，配一次）──1:N──**ModelProfileEntity**（模型标识 / 能力元数据）。凭证唯一事实源在供应商层——设置页改一次 Key，其下所有模型立即生效；模型自身不落 baseUrl/apiKey。

- **级联解析**：`resolveEffectiveSettings` 经 `hydrateProfile` 把供应商的端点 / 凭证 / 默认参数合并进模型（供应商字段优先、参数模型级覆盖），下游 ReAct 循环拿到的仍是自洽的扁平配置，无需感知分层；
- **存量迁移**：旧单层配置按（provider 类型 + baseUrl + apiKey）三元组惰性归组（幂等 + 进程内锁），自动收敛成「1 个供应商 + N 个模型」，迁移保留模型上的原值以便回滚；
- **模型发现与能力探测**：`GET /api/settings/providers/:id/models/discover` 由服务端代发 `{baseUrl}/models`（端点取自已存配置，凭证明文不出服务端），把 OpenAI / Kimi / OpenRouter / models.dev / Ollama 五种方言统一归一化为 `ModelCapabilities`（上下文窗口 / 输入模态 / 推理档位 / 支持参数）——**保守探测**，取不到就留空，绝不按模型名猜能力；
- **供应商预设与协议路由**：内置 43 条预设的事实源在 `@vuagent/protocol` 的 `PROVIDER_PRESETS`（`packages/protocol/src/providers.ts`），`core/provider-defaults.ts` 只做 id → 预设解析；覆盖 OpenAI 兼容与 Anthropic 原生双驱动，按量计费与编程订阅专属网关（Kimi For Coding、GLM Coding Plan、千问 Coding/Token Plan、豆包 Ark Coding Plan）及国内外双站（MiniMax `.com`/`.io`、Moonshot `.cn`/`.ai`）拆分为独立预设——订阅 Key 与按量 Key 不通用。鉴权头按协议族判定（`anthropic` → `x-api-key`，其余 → `Bearer`；Azure 按域名规则切 `api-key`），同一主机双协议（如 `api.kimi.com`）不会发错头；`AnthropicDriver` 自动归一 baseUrl 尾部 `/v1`，避免拼出 `/v1/v1/messages`；
- **默认档案播种**：全新数据库首次读取时播种 4 条演示档案（一次性，`settings_meta` 打标记）；用户删空配置后不会复活。

### 能力驱动运行时：声明 → 真实请求行为

模型档案的 `capabilities`（探测或人工声明）不止用于展示——运行时按**保守策略**消费：一切能力驱动行为仅在明确声明时启用，未声明 = 与历史行为逐字节一致，绝不按模型名猜能力。

- **推理档位**：`/api/chat` 顶层可选字段 `reasoningEffort`；仅当档案声明 `reasoning.supported` 且档位在 `supportedEfforts` 集合内时生效——OpenAI 兼容端点经参数展开自然到达 `reasoning_effort`，Anthropic 原生驱动映射为 `thinking.budget_tokens`（内置换算表 low 4K / medium 16K / high 32K，未知名回落 medium；thinking 启用时自动剔除互斥的 `temperature` 并保证 `max_tokens > budget`）。校验不通过静默忽略，不产生错误轮次；
- **视觉通道**：`/api/chat` 可选 `images[]`（base64 无前缀；单张 ≤5MB、单轮 ≤4 张、png/jpeg/webp/gif 白名单，路由层硬校验）。未声明 `inputModalities` 含 `image` 的模型直接 400 带指引文案。声明的模型：本轮 user 消息升级为 `ChatMessage` content parts（内部规范取 OpenAI 风格，Anthropic 驱动转换为 image base64 source 块）；纯文本消息恒为 string，零改动。上下文压缩按每图 1K token 估值计量，折叠后降级为 `[图片]` 文本占位；原始 parts 保留在逐轮检查点，历史重建经 parts 感知的轮次锚点回放不重复；
- **输出上限**：声明 `maxOutputTokens` 时注入请求 `max_tokens`（只发此一个字段——OpenAI 官方不允许与 `max_completion_tokens` 同发），Anthropic 经参数展开覆盖默认值；
- **分档计价**：驱动解析 usage 明细（OpenAI `cached_tokens`/`reasoning_tokens`、Anthropic `cache_read_input_tokens`），经 `usage` 事件可选分段字段（`reasoningTokens`/`cachedTokens`）透出，成本台账按计价表 `cacheRead`/`reasoning` 分档单价折算；端点不提供明细时分段缺省，按整段单价回落。

### 模型层：诚实重试边界 + 按序降级链

韧性层对请求失败分类（鉴权 / 限流 / 服务端 / 网络 / 上下文溢出等）并按分类决定指数退避重试（尊重 `Retry-After`）。关键边界：**只重试「HTTP 响应返回之前」的失败**——流已开始吐字后的中断不做透明重跑，因为调用方已消费增量，重跑会重复输出。这类失败按已分类错误上抛，由上层决定策略。

在重试耗尽之上，主档案可配置**按序降级链**（`execution.modelFallbackIds`）：仅流开始前的限流 / 服务端 / 网络类失败触发切换备用档案（凭证错、请求非法、窗口溢出换档案无意义，不降级），切换经轨迹事件与 `model_fallback` 运维事件双轨可见。

### 执行预算：三维熔断

单轮执行受三道预算闸约束，超限自动中止并保留已完成进度：

- **步数**：`maxSteps`（模型-工具往返上限）；
- **墙钟**：`turnTimeoutMs` 整轮看门狗；
- **token**：`maxRunTokens` 单轮累计消耗（输入+输出计费口径跨步求和）——防单轮跑飞，与跨请求的滚动窗口配额（finops 准入）互补。

三维均支持**请求级覆盖**（`req.maxSteps` / `req.timeoutMs` / `req.maxRunTokens`，解析链：请求 > 配置中心 > 内置默认）——评测 runner（`packages/eval`）经此把套件契约的 budget 硬闸随轮传入。

### 上下文窗口动态解析

生效窗口 = 档案显式值 > 模型名前缀查表（保守档位，宁小勿大）> 未知模型回落 128k，最终钳制在 [8k, 2M]——修正档案漏填/错填导致的过早压缩或滑动窗口失效，`usage` 事件与前端仪表使用同一解析结果。

### 显式终态协议：finish_task + 交付断言

`execution.finishTaskMode` 提供两档语义：

- **off（默认）**：自然停机——模型不再调用工具即完成，finish_task 对模型不可见（引擎侧条件过滤，不进 `/api/tools` 启停语义）；
- **enforced**：finish_task 进入模型可见 definitions，系统提示词同源声明「完成必须显式宣告」；宣告经**交付断言**裁决（可插拔 `deliverableAssertion`，默认非空正文/卡片守卫）——通过 → 轮次以 `finishReason: "explicit"` 收尾；未通过 → 结构化驳回文案回喂模型继续产出。自然停机同样过断言：空跑不放行，注入纠偏指令继续执行。

防的是「模型说做完就做完」的空跑闭环；三种收尾形态（explicit / natural / truncated）落库为 `turn.finishReason`，运维事件与轨迹同步可见。

### 配置中心：schema 驱动 + env 强制锁

- 全部配置项由一份 schema 声明（字段类型 / 默认值 / 边界 / 风险等级 / env 锁），服务端持 schema，前端设置页表驱动渲染——**新增配置项零组件改动**；
- 读路径容错（损坏值回落默认），写路径严格（未知字段 / 类型不符 → 400），数值越界钳制；
- **env 是部署级强制锁**：环境变量一旦显式设置，对应字段生效值由 env 决定、API 一律拒绝改写；env 值不可解析时 fail-closed 回落字段默认——管理员的拼写错误不会静默放行存储层配置；
- 配置无缓存、逐次读库：PATCH 后下一轮执行、下一次工具调用即生效。

### 可观测双轨 + Prometheus / OTLP 出口

面向两类读者，刻意分离：

- **运维轨**：类型化事件出口（NDJSON），带可 grep 的错误分类码（模型面 / 工具面 / 轮次生命周期 / 准入恢复），供日志采集器结构化摄取；同一事件流并行驱动 **Prometheus 指标注册表**（`GET /metrics` 文本格式拉取，配置 `VUAGENT_TOKEN` 后同样要求 Bearer；TASK-097 起 含 HTTP 请求计数/时延直方图（route 模板归一防基数爆炸）、SSE 连接与事件计数、事件循环延迟、进程内存）与**可选 OTLP 推送**（`OTEL_EXPORTER_OTLP_ENDPOINT` = Logs JSON；`OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` = Traces JSON，span 树 turn→step→tool_call，W3C traceparent 入站透传/出站注入，均 fail-open）；不落库，随进程注入；`@hono/otel` 官方中间件经评估暂不引入——其全量 instrumentation 与本包「事件流即可观测面」的零依赖架构重叠，待真实需求再议；
- **产品轨**：轨迹台账（lane × role 时间线、TTFT、步数、token、成本）落库，前端执行轨迹回放直接消费。

进程重启时的恢复策略是**诚实标记**：扫描遗留的 running 轮次，标记为 `error/process_restart`——不做「假装可续跑」，崩溃前已完成的 checkpoint 与内容原样保留可查。

### 工作区探测：文件树 / Git 状态 / 交互终端

控制台右栏「文件 / Git / 终端」三个 tab 的服务端能力，全部**只读或有界**，失败一律优雅降级：

- **文件树**（`GET /api/workspaces/:id/files`）：`buildFileTree` 只读遍历（深度 4 / 节点 2000 双上限，超限截断标记），忽略依赖与构建产物目录（`node_modules` / `.pnpm-store` / `.git` 等）及所有以 `.` 开头的目录，并自动应用各层 `.gitignore`（支持通配符、根锚定、目录后缀与 `!` 取反，被忽略项在计入节点配额前剪枝；点文件如 `.gitignore` 保留展示）；
- **Git 状态**（`GET /api/workspaces/:id/git-status`）：`git status --porcelain=v1 -b` 解析为分支 + ahead/behind + 变更条目（M/A/D/?? 映射，条目上限 500）；固定 argv 无注入面，`core.quotepath=false` 保证非 ASCII 路径原样输出；git 缺失 / 非仓库 / 超时降级 `supported:false`。工作区是仓库子目录时经 `git rev-parse --show-prefix` 剥离前缀，只展示区内变更；
- **单文件 diff**（`GET /api/workspaces/:id/git-file-diff?path=`）：HEAD vs 工作区双版本文本（untracked 旧版空 / deleted 新版空），供右栏 Git tab 的 diff 弹窗。路径归一化校验（拒绝绝对路径 / `..` / NUL / 反斜杠）+ `fs.realpath` 符号链接逃逸拒绝；512KB 单侧上限 + NUL 嗅探标记 `binary:true`；
- **交互终端**（node-pty + SSE，见「安全模型 → 终端 PTY」）：创建 `POST /api/workspaces/:id/terminal` → 输出 `GET /api/terminals/:id/output`（SSE：环形缓冲回放先行 + base64 数据帧 + `event:exit` 带退出码 + 15s 心跳）→ 输入 `POST /api/terminals/:id/input` → 尺寸 `POST /api/terminals/:id/resize`（钳制 2..500 × 2..200）→ 关闭 `DELETE /api/terminals/:id`。SSE 断连不杀终端（刷新可回放），显式关闭 / 宿主停机才回收。

依赖说明：终端能力依赖 `node-pty`（原生模块），当前 pin **1.2.0-beta.12**——1.1.0（latest）tarball 的 darwin `spawn-helper` 缺执行位且在 macOS 26/27 上崩溃（上游 [microsoft/node-pty#850](https://github.com/microsoft/node-pty/issues/850) / [#919](https://github.com/microsoft/node-pty/issues/919)，修复仅发布于 beta 通道）；上游出稳定修复版后可解除 pin。

### 演示轮次（无凭据分支）

无模型凭据时的演示轮次（固定脚本渲染计划/差异/终端卡片）与 ReAct 主流程完全隔离，演示内容不进入主循环，主流程保持纯净。

> 该分支与「安全模型 → 命令沙箱」无关：它只是无 Key 时的脚本化演示（`core/demo-turn.ts`，原名 `sandbox-demo` 已更名以免与真实沙箱混淆）。

## 安全模型

**定位：默认形态是「本地单用户开发工具」，不是多租户服务。** 服务端具备执行任意本地命令的能力（bash 工具 + 工作区 rootPath），因此默认把信任边界收紧到本机。

### 威胁模型

两个方向：①恶意网页驱动 localhost 服务（跨站请求 / DNS rebinding）：携带任意工作区路径 → 自动执行档 → 任意命令，形成 RCE 链，同机其他端口上被攻陷的开发服务同属此威胁面；②非浏览器客户端直接访问（curl / 网络可达的本机或内网进程）：无 Origin 头的请求不在白名单语义覆盖内——由绑定闸门把这一面收窄到「本机进程」（默认回环绑定）。

### 默认边界（零配置即安全）

| 防线 | 行为 |
| --- | --- |
| 绑定闸门 | 默认仅监听 `127.0.0.1`；对外绑定需显式 `VUAGENT_HOST`，且未配置 `VUAGENT_TOKEN` 时**拒绝启动**（`VUAGENT_ALLOW_UNSAFE_NETWORK=1` 显式豁免 + 横幅警告）——无 Origin 头请求恒放行的语义因此只暴露给本机进程 |
| Origin 白名单 | 仅放行本地前端 Origin；其余 Origin 的请求服务端直接 403（不只是不下发 CORS 头）；无 Origin 头的请求（同源 / 非浏览器客户端）放行；`/metrics` 同口径（防无令牌模式下 DNS-rebinding 同源读取运维指标） |
| Bearer 鉴权 | 默认关闭（本地白名单已够用）；设置 `VUAGENT_TOKEN` 后 `/api/*` 与 `/metrics` 全部要求令牌（健康检查免检）；启用后 CORS 放开，访问由令牌把守 |
| HTTP 限流 | 全局 240 次/分钟、探测类端点（discover / verify-capabilities / models/test，每次真实外呼）独立 12 次/分钟；**注册在鉴权之前**——鉴权失败请求同样计数，令牌爆破被窗口硬顶约束（无效/缺失令牌共享 IP 桶，仅有效令牌进指纹分桶）；直连部署不采信 `X-Forwarded-For`（可伪造），反代形态设 `VUAGENT_TRUST_PROXY=1` 后取 XFF 末段 |
| 请求体上限 | `/api/*` 全局 1MB、`/api/chat` 32MB（视觉通道载荷），解析前拦截、全路由覆盖（413 `PAYLOAD_TOO_LARGE`）——无界请求体不再能全量进内存 |
| apiKey 脱敏 | 模型与供应商配置的一切响应不含明文密钥，只回显掩码（末 4 位）；明文仅存服务端；PATCH 掩码值或空值视为「保持原密钥」 |
| providerConfig 边界 | 默认拒绝前端自带供应商配置（任意 baseUrl 转发 = SSRF + 凭据外带面），仅允许切换服务端已登记的模型档案；显式开启 BYO 模式后风险自担 |
| 私网访问 | web_fetch 默认拒绝私网 / 本机地址（SSRF 防护，含 IPv4-mapped IPv6 形态与重定向逐跳复检），env 显式放行且锁定配置项 |
| 终端 PTY | 工作区交互终端（右栏终端 tab）：shell 与 argv **固定**（不接受客户端传参），cwd 锁定工作区 rootPath；环境变量取最小集（PATH/HOME/USER/SHELL/TERM 等，不透传完整进程环境）；全局终端数上限 4（超出 409），输入帧 ≤8192 字符；宿主关闭时统一回收子进程树。与 bash 工具同属本地执行面，同样受绑定闸门 + Origin 白名单约束 |
| 硬底线 | 危险命令与敏感路径在**任何权限模式（含 auto）**下强制人工审批，配置无法放行；审批超时走既有 fail-closed deny（无人值守永不自批） |
| 命令沙箱 | opt-in（`sandboxProvider=seatbelt`，仅 macOS）：bash 在系统沙箱内执行——工作区可写、`~/.ssh` 等不可读、网络按白名单；沙箱立不起来时**拒绝执行**而非降级直跑 |
| 出口白名单 | 沙箱 allowlist 档下 bash 的网络只经本地代理，按 `sandboxNetworkHosts` 逐主机放行（运行中热更新）；拒绝时报出主机名并写 `EGRESS_DENIED` 运维事件 |
| 会话级白名单 | 审批卡「本会话总是允许」可豁免同类工具的后续审批，**硬底线不可豁免**；白名单随会话存续、会话结束即失效 |

风险声明：开启远端访问等于把本机执行权暴露给令牌持有者；生产部署需要 TLS + 完整多租户隔离（另行规划）。

### 硬底线：危险命令强制人工审批

审批闸门管的是「这条命令要不要人点一下」，硬底线管的是「**有些命令永远必须人点**」——它不信任权限模式、也不信任配置。

- **匹配器**（`core/dangerous-commands.ts`，纯函数、POSIX / Windows 双表）：递归删除大盘（`rm -rf /`、`~`、通配；**按命令段逐段判定**——`rm foo && rm -rf /` 同样命中）、管道执行远程脚本（`curl … | sh`、`iex (iwr …)`）、磁盘/引导破坏（`mkfs`、`dd of=/dev/…`、`Format-Volume`、`bcdedit`）、权限/账户破坏、关闭安全软件、凭据目录触碰（路径段口径：`~/.ssh`、`$HOME/.aws`、`/Users/x/.ssh` 一视同仁）；
- **敏感路径**：`fs_write` / `fs_edit` 的目标落在 `.ssh` / `.aws` / `.gnupg` / `.vuagent` / `.git` 或 shell rc（`.zshrc` 等）时同样命中；
- **语义是 escalate-to-human 而非静默拦截**：命中即强制挂起审批（`auto` 也不例外），`toolCfg.requiresApproval=false` 放行不了；无人应答则走既有 180s fail-closed deny；
- **只收高置信模式**：宁可漏、不可误伤日常命令（`rm -rf node_modules`、无管道的 `curl` 不命中）。误报成本是一次人工放行，漏报由下面的命令沙箱兜底——两层互为保险；
- 审计面：`suspended` / `tool_call_result` 事件与审批卡携带 `floor: "hard-floor"`，审批卡标题换成 `[硬底线] …` 的人话警告。

### 命令沙箱：macOS Seatbelt

`security.sandboxProvider = seatbelt` 时，`bash_run` 的每条命令都经 `sandbox-exec` 在系统沙箱内执行（macOS 自带，零安装）。默认 `direct`（无沙箱）——**零回归**是默认值。

**macOS 27+ 双形态自适应**：macOS 27.2 起，`(deny default)` 起步的经典 SBPL profile 会被内核进程启动链路 SIGABRT（stderr 全空，业界 deny-default 形态整体失效）。probe 先试经典形态、失败自动回落 **allow-deny 写隔离墙**（`(allow default)` + 定向写拒绝，与 DSH 生产实现同构，真机实证可用）：

- 经典形态（旧 macOS）：完整四墙——工作区可写、凭据目录不可读、网络按白名单、env 净化；
- allow-deny 形态（macOS 27+）：**只保证写墙**（工作区外不可写），读与网络不受系统级限制（读侧隔离由 env 净化与 fs 工具应用层围栏承担）；
- 墙体验证断言集随形态分流，三道 fail-closed 闸语义不变（墙立不起来 = 拒绝执行，绝不降级直跑）。

三道 **fail-closed** 闸，任一不过即拒绝该次调用并返回多行诊断，**绝不降级为无沙箱执行**：

1. **probe**：`sandbox-exec` 可用性 + 嵌套检测（macOS 沙箱不可嵌套；服务本身跑在另一沙箱内时如实拒绝，结果实例级缓存）；
2. **墙体验证**（会话首个 bash 调用前，在真墙内跑四项断言，按策略哈希缓存）：工作区可读 / 凭据目录不可读 / 直连外网失败 / `printenv` 无密钥类变量——第四项跑在**真实命令将看到的环境**（净化后的子进程 env）里，而不是服务进程 env；
3. **内核强制**：SBPL profile 按策略渲染（工作区与私有 tmp 可写、系统目录只读、`deny default` 起步），policy 变化即新 profile。

边界说明：

- **只包 `bash_run`**：`fs_read` / `fs_write` / `fs_edit` 的路径围栏仍是应用层的 `resolveInWorkspace`，不经 OS 墙；
- 工具链（`node` / `git`）跑不起来时用 `security.sandboxExtraReadPaths` 补只读目录（如 `~/.nvm`、`~/.cargo`）；
- `sandboxProvider ≠ direct` 时 `bashEnvPolicy=inherit` 会被强制降为 `safe`——否则密钥被显式传进墙内；
- 沙箱是**服务器级配置**，工作区/会话无权覆盖（防被 clone 的仓库自降围栏）。

### 出口白名单：沙箱内的网络

allowlist 档（默认）下，沙箱内命令的**物理**网络出口只有本地代理端口：

- 服务进程内起一个本地 HTTP 代理（`node:http` + CONNECT 隧道，零新依赖），按 `security.sandboxNetworkHosts`（`host:port`，支持只写 `host` 表示全端口）逐主机校验；
- 代理变量（`HTTP_PROXY` / `HTTPS_PROXY` / `NO_PROXY`）由沙箱层注入，curl / git / npm 等代理感知程序自动走它；**不走代理变量的程序由 SBPL 只放行代理端口兜底**（macOS 物理无路）；
- 被拒时 403 响应体**报出主机名与放行指引**（curl/git 会把它带进 stderr，模型据此转告用户），并写 `EGRESS_DENIED` 运维事件；
- 白名单运行中热更新，无需重启代理或沙箱；
- **Windows 无 OS 网络墙**：该档位在 Windows 上只是「软约束」（依赖程序遵守代理变量），残余风险如实披露。

### 自主权阶梯：会话级白名单

审批卡除「拒绝 / 批准」外提供第三选项「**本会话总是允许**」：批准本次并把这个工具名写入 `SessionEntity.approvalAllowlist`，后续同类调用免挂起（`approvalDecision` 守卫查表）。会话结束即失效。

硬底线**永不进白名单**，三层防御：守卫链 floor 优先于白名单 → 审批路由写前用 `evaluateHardFloor` 复判（客户端伪造 `scope=session` 无效）→ UI 对硬底线卡不渲染该入口。此外只有**未声明 `interaction` 的执行类工具**可入表——模型自声明的 `ui_approval_card` 这类 UI 契约工具被排除。


## 启动与部署

### 运行环境变量（运维面）

| 变量 | 作用 | 缺省 |
| --- | --- | --- |
| `PORT` | HTTP 监听端口 | `6880` |
| `VUAGENT_HOST` | HTTP 监听网卡；对外部署显式设置（如 `0.0.0.0` 或内网 IP），并遵从绑定闸门（见「安全模型」） | `127.0.0.1` |
| `DB_PATH` | SQLite 数据库文件路径 | `.vuagent/harness.db` |
| `REDIS_URL` | Redis 分布式形态开关（见下节），如 `redis://:password@host:6379/0` | 不设 = 单副本 |
| `VUAGENT_INSTANCE_ID` | 本副本实例标识（租约归属与清扫目标）；建议取 pod 名等部署侧稳定标识 | `os.hostname()` |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | OTLP Logs 推送端点，设置即启用运维事件推送 | 不设 = 仅本地双轨 |
| `VUAGENT_COST_RETENTION_DAYS` | 成本台账保留天数，启动时周期修剪（0 = 不清理） | `30` |
| `LOG_LEVEL` | 日志可见度门控（`error`/`warn`/`info`/`debug`）：运维 NDJSON 事件与请求日志共用同一 `shouldLog` 口径；未设或非法值回落 info（fail-safe） | `info` |
| `VUAGENT_USER_SKILLS_DIR` | 用户级技能根目录；显式设置则只扫描该目录（部署共享技能库 / 测试隔离旋钮），不设 = 扫描 `~/.vuagent/skills` 与生态通用的 `~/.agents/skills` 双根 | 不设 = 双根 |
| `OPENAI_API_KEY` / `OPENAI_BASE_URL` / `DEFAULT_MODEL` | 兜底模型凭据（未登记任何档案时使用） | — |

安全相关环境变量（`VUAGENT_TOKEN` / `VUAGENT_ALLOW_UNSAFE_NETWORK` / `VUAGENT_ALLOW_BYO_PROVIDER` / `VUAGENT_ALLOW_PRIVATE_FETCH` / `VUAGENT_CORS_ORIGINS`）见「安全模型」一节；沙箱相关（`VUAGENT_SANDBOX_PROVIDER` / `VUAGENT_SANDBOX_NETWORK_PROFILE` / `VUAGENT_SANDBOX_NETWORK_HOSTS` / `VUAGENT_SANDBOX_EXTRA_READ_PATHS`）同为部署级 env 锁。限流相关（`VUAGENT_RATE_LIMIT_GLOBAL` / `VUAGENT_RATE_LIMIT_PROBE` / `VUAGENT_TRUST_PROXY`）见 `.env.example` 注释——`VUAGENT_TRUST_PROXY=1` 仅限反代部署（客户端 IP 取 XFF 末段），直连保持默认。

### 存储形态

| | 单副本默认 | Redis 分布式形态 |
|---|---|---|
| 存储驱动 | SQLite（`DB_PATH`）/ 内存（测试） | `RedisStorageDriver` |
| 共享范围 | 进程内 | 全部持久化实体（工作区 / 会话与轮次历史 / 模型档案 / 工具配置 / 服务端配置 / 成本台账） |
| 轮次互斥 | 进程内（running → 409 / preempt 顶替） | 进程内裁决 + 跨副本租约（`vuagent:lease:<sessionId>`，SET NX PX） |
| 事件重放 / HITL 挂起 | 进程内；**决策落 `decisions` 表**（送达后重放幂等） | 事件重放**仍为进程内**；挂起进程内 + **决策外置**（24h TTL）——挂起协程跨副本唤醒仍见「已知边界」 |
| 启用方式 | 不设 `REDIS_URL` | 设置 `REDIS_URL`（ioredis 为 optional peer，自动安装；未装时启动给出可读指引） |

**`REDIS_URL` 在哪里配置**：直跑入口（`start` / `dev`）从**启动时的 shell 环境**读取——

```bash
export REDIS_URL=redis://127.0.0.1:6379      # 或带密码：redis://:password@redis-host:6379/0
pnpm --filter @vuagent/server start
```

仓库不自动加载 `.env` 文件（无 dotenv 依赖）；全量变量模板见根目录 [`.env.example`](../../.env.example)。编程式集成（宿主 import `createHarnessServer`）不走该环境变量，改经 `ServerOptions.redisClient` 注入客户端实例——客户端创建是异步的，必须发生在服务装配之前。`pnpm console` 同样继承父 shell 环境。

租约语义：`acquire` = SET NX PX 原子互斥；`heartbeat`/`release` 为原子 Lua，按 instanceId+turnId 语义匹配（不为他副本续命/误删）；运行期按 `ttl/3` 心跳，连续失败达阈值**中止本副本轮次**（TTL 过期后他副本可重取，防双主）；抽干落库后释放；启动时 `sweepOrphans` 清理本实例崩溃遗留。全程 fail-closed：Redis 不可达时拒绝开轮，绝不无锁双跑。键空间与一致性边界详见「存储方案」。

**部署验证**：`pnpm --filter @vuagent/server verify:redis "$REDIS_URL"` 一键执行等价检查（驱动往返 / SCAN / EVAL / 跨副本互斥与释放 / 心跳保活 / 启动清扫 / fail-closed），已于 Redis 8.10.1 实测 11/11 通过。人工排查单点时按序核对：PING → SET/GET/TTL → `SCAN 0 MATCH vuagent:* COUNT 100` 未被禁用 → `EVAL "return 1" 0` 可用（托管 Redis 需开通）→ 双副本互斥与释放。

### 可观测部署

- **Prometheus 拉取**：`GET /metrics`（文本格式 v0.0.4）；配置 `VUAGENT_TOKEN` 后同样要求 Bearer（scrape 配置带 `bearer_token`）；指标 series 数量内置 500 上限保险丝（未知路径标签不撑爆注册表，溢出计入 `vuagent_metric_series_overflow_total`）；
- **健康探测**：`GET /api/health` 存活浅探；`?deep=1` 深探 db/redis 连通性（degraded → 503）——组件错误原因只进服务端日志（`HEALTH_PROBE_FAILED`，带 requestId 对账），响应体只给泛化 detail（该端点免鉴权，不回显驱动层原文）；
- **OTLP 推送**：`OTEL_EXPORTER_OTLP_ENDPOINT`（Logs JSON）与 `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT`（Traces JSON，TASK-098：turn 根 span + step/tool_call 子 span，入站 traceparent 关联根上下文、出站 LLM 请求注入子 traceparent）分别设置即启用，fail-open 不影响主链路；traces flush 内置并发上限（默认 8）防批量收尾打满出站连接；
- **本地日志**：console NDJSON 带可 grep 错误分类码；可见度由 `LOG_LEVEL` 门控（事件→级别映射见 `core/event-sink.ts` `levelForEvent`，缺省 info 不改变既有输出）。

### Docker 运行

仓库自带容器化部署样例（[`deploy/`](../../deploy/)）：node:22-alpine 多阶段镜像（non-root + HEALTHCHECK 探测 `/api/health`）与 docker-compose 编排（server + 可选 Redis profile + named volume 数据卷）。

```bash
cd deploy
VUAGENT_TOKEN=$(openssl rand -hex 32) docker compose up -d --build   # 令牌必填（见下）
docker compose ps                                                    # STATUS 应为 healthy
docker compose down                                                  # 停机（保留数据卷）
```

- **绑定闸门语义**：容器内监听 `VUAGENT_HOST=0.0.0.0`（端口映射的前提），按「安全模型」一节的绑定闸门，未配置 `VUAGENT_TOKEN` 时服务拒绝启动——compose 已把该变量设为必填（缺省即拒绝起容器）。对外暴露建议宿主侧收口到 `127.0.0.1:6880:6880` 并前置反代 TLS。
- **数据持久化**：SQLite 落 named volume `vuagent-data`（容器内 `/app/.vuagent`）；可选 Redis 分布式形态经 `--profile redis` 启用（语义与已知边界见「存储形态」）。
- **镜像细节**：容器内以 node 直跑（`--import tsx` 装载 TS，node 作 PID1 原生接收 SIGTERM，优雅停机链路在容器中真实生效）、tsc 编译自检闸门与构建上下文裁剪见 `deploy/Dockerfile` 头部注释；起停与安全注意见 [`deploy/README.md`](../../deploy/README.md)。

### Redis 分布式形态的已知边界

1. **ActionHub（HITL 审批等待/唤醒）仍是进程内**：跨副本时审批中断可能落在 A 副本、回调打到 B 副本唤醒不到。挂起记录现携带发起副本 `instanceId`：非持有副本收到决策回调时**诚实拒绝**（409 `PENDING_OWNED_BY_OTHER_INSTANCE`，不伪造「已随重启中断」的孤儿落账），客户端应重试路由到持有副本；跨副本唤醒仍需 pub/sub 通道（后续任务）；
2. **事件缓冲重放仍是进程内**：跨副本 SSE 重连无法从其他副本重放（后续任务：事件流外置）；
3. **session 文档读-改-写非原子**：轮次租约保证主执行路径互斥后冲突面大幅缩小，但管理类接口（重命名 / 置顶 / 并发改配置）跨副本并发仍需注意；
4. **list/clear 是全域 SCAN**：集合大时为 O(keyspace) 扫描，数据量大后可引入分页或二级索引；
5. **无跨键事务**：仅租约两段 Lua 是原子的，依赖多键一致性的场景需仓储层自行设计；
6. **apiKey 明文入 Redis**：与 SQLite 形态同等存储明文密钥，Redis 的访问控制与加密（TLS/ACL/静态加密）是部署方责任。

## 存储方案

### 分层：领域仓库 → 可替换驱动

服务端的数据访问统一收敛在**领域仓库层**（七个 Repository：工作区 / 会话 / 模型档案 / 供应商 / 工具配置 / 服务端配置 / 成本记录），仓储层之上是引擎与路由，之下是 `IStorageDriver` 可替换驱动——引擎与路由**只经仓储说话**，不感知物理介质：

```
 引擎 / 路由（AgentLoop · Hub · ActionHub · Hono）
    │  只依赖仓储接口（fail-open，落库失败不阻断主链路）
    ▼
 领域仓库层（7 个 Repository，读写唯一入口；get→mutate→set 域语义）
    │  get / set / list / delete（collection + id 抽象）
    ▼
 IStorageDriver 可替换驱动
    ├── SQLiteStorageDriver   默认单副本（单文件，落 DB_PATH）
    ├── RedisStorageDriver    分布式形态（REDIS_URL 启用，跨副本共享）
    └── MemoryStorageDriver   测试 / 临时形态
```

### 存了什么：持久化实体与派生数据

七个 collection（Redis 形态下即 `vuagent:<collection>:<id>` 键空间）：

| collection | 实体 | 说明 |
|---|---|---|
| `workspaces` | 工作区 | rootPath / 权限档 / 忽略规则 / 工作区级指令 |
| `sessions` | 会话 + 轮次 + 检查点 | 主文档含会话元数据（内嵌 turns 字段留空），轮次拆独立行存储（TASK-092，消除写放大）；旧版单文档内联格式读时自动迁移 |

> ⚠️ **会话拆表迁移不支持降级**（TASK-092）：迁移后的库（主文档 `turns: []` + 独立轮次行）**不能**被旧版本代码打开——旧版会把会话读成空、写入的内联轮次与行存储互相覆盖造成数据错乱。升级前请备份 `DB_PATH`；回滚版本必须连数据文件一起回退到备份点。
| `providers` | 供应商 | 端点 / apiKey / 协议类型 / 供应商级默认参数（一切对外响应只回显掩码） |
| `model_profiles` | 模型档案 | 模型标识 / 能力元数据 / 模型级参数；凭证经 `providerId` 继承供应商（遗留内联配置由迁移归并） |
| `tool_configs` | 工具策略 | 启停 / 超时覆盖 / 审批覆盖（deny-wins） |
| `decisions` | HITL 决策落账 | actionId 主键 / 信封与组件上下文全量 JSON；送达后重放幂等（同体 200 delivered:false / 异体 422）的数据源 |
| `harness_config` | 服务端配置 | 配置中心各命名空间的存储覆盖集（env 锁定项不受存储影响） |
| `cost_records` | 成本台账 | 每轮 token 与 USD 记账，滚动窗口配额的数据源 |

两类**派生数据**值得单独说明：① 逐步 checkpoint（`messagesSnapshot`）——每步工具执行后保存完整消息快照，是历史重建（按快照回放而非重跑模型）、上下文压缩折叠与崩溃恢复的基石；② 轨迹台账——lane×role 事件明细随轮次落库，前端执行轨迹回放直接消费。

**进程内状态**（刻意不持久化）：Hub 的活跃执行与事件重放缓冲、ActionHub 的挂起协程、准入计数器。**HITL 决策已外置**（Redis 24h TTL / SQLite `decisions` 表），送达后的重放幂等不依赖进程存活；挂起协程仍留在进程内——这是「已知边界」中跨副本审批唤醒与事件重放两项的根源。

### 一次轮次的数据写入时序

```
开轮 → running 行即时落库（中途崩溃留痕）
  ↓ 每步
增量进度落盘（正文/思考/卡片/步数/checkpoint/上下文水位，best-effort）
  ↓ 终态
幂等 upsert（done/error 替换 running 行，含 finishReason/abortedReason 徽标）
  ↓ 收尾
成本记账（按定价表折算 USD，fail-open）+ 历史会话的轨迹明细恢复可用
```

落库全路径 fail-open：持久化故障不阻断执行链路，二次失败以 `TURN_PERSIST_FAILED` 运维事件显式告警。进程重启时的恢复策略是**诚实标记**：遗留 running 轮次标为 `error/process_restart`，崩溃前已完成 checkpoint 原样可查，不做「假装可续跑」。

### 驱动形态与键空间（Redis）

Redis 驱动统一键名 `vuagent:<collection>:<id>`（id 经 URL 编码，`*` 补编码防 SCAN glob 污染）；租约使用独立键空间 `vuagent:lease:<sessionId>`（值 = `{instanceId, turnId, acquiredAt}` JSON）。TTL 语义：仅租约带 TTL（心跳续期），持久化实体不过期（与 SQLite 形态对齐）；`list/clear` 基于 SCAN 游标（不用 KEYS）。一致性边界：单键操作原子，仓储层读-改-写非原子（轮次租约互斥后主执行路径无竞态，管理类接口跨副本需注意），无跨键事务；`providers` / `model_profiles` 明文入 Redis 的访问控制与加密是部署方责任。

驱动替换不改任何上层代码：宿主经 `ServerOptions.storageDriver` 注入，或生产直跑时设 `REDIS_URL` 自动启用（形态对比与部署验证见「启动与部署」）。

## 测试

```bash
pnpm --filter @vuagent/server test   # vitest：安全基线 / 权限矩阵 / 并发语义 / 崩溃恢复 / 契约回归 / 成本记账 等 37 个套件
```
