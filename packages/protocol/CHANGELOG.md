# @vuagent/protocol

## 0.24.0

### Minor Changes

- 3105d5d: 工作区跨会话记忆（生成态，opt-in）：
  
  - 系统工具新增 `memory_save` / `memory_recall` / `memory_forget`（注册表 13→16，`VuagentMemoryToolNames` 名单上收 protocol）；启停唯一来源是 config `memory` 命名空间（`use` 注入 / `generate` 写入，读写分离、默认 use=false），tool_configs 对三件不生效
  - 记忆仓储：K-V collection（原子化条目 / 归一化标题查重 / supersede 演进链 / lastUsedAt 保鲜与 30 天 TTL / 最近使用优先稳定排序），server 新增 `/api/memory` 管理面（读侧打码 + 写入口凭据拒绝式脱敏）
  - agent-loop：会话启动注入记忆摘要（会话期快照守 KV-cache 前缀稳定，细节经 memory_recall 按需检索，不走向量）
  - Console：设置弹窗新增「记忆」tab（注入开关 / 限额 / 保鲜期配置 + VaMemoryPanel 清单管理，遗忘 6s 撤销托盘）；工具页新增「记忆工具」分组（组级开关与设置页同源投影，per-tool 独立开关收编）
  
  设计文档 docs/design/workspace-memory-design.md（含拍板记录与实施偏差）；后台 consolidate（空闲批量抽取）为 P1 另立。

## 0.23.1

No changes in this release.

## 0.23.0

### Minor Changes

- 1efa067: **特使事件通知解耦（TASK-166 拍板修订）——协议面收敛 + prose 通信**（BREAKING：`mission_notification` 流事件、`MissionNotificationItem`、`AgentTurnRequest.notifications`、`TurnEntity.notifications`、`TurnStartEvent.source` 字段链全部移除）
  
  - 特使 ↔ 主 agent 唯一通信载体 = auto-turn prompt prose 行（`[系统：特使事件通知]`），settled 行附 429/限流 → `resumeOf` 换模型续跑行动提示；auto-turn 轮不出用户气泡（`[系统：` 前缀数据层跳过）；
  - **会话权限档位语义修正**：req 未声明 = 继承会话信任档（旧语义 req 缺省 review 导致会话改档 auto 死键）；双声明仍取更严者，fail-closed 保留；
  - **编排工具九件**：`wait_mission` → `check_missions`（事件自动推送），新增 `list_models`（apiKey 脱敏）、`get_mission_report`；`dispatch_mission` 增 `modelProfileId`（缺省继承父会话模型）与 `resumeOf` 续跑引用；
  - **监督面强化与拆分**：MissionSupervisor 拆分四模块（events/process/mailbox/persistence，公开 API 不变）；裁决 `action_ack` 送达闭环；escalation 悬挂一次性提醒（防「等人」静默死锁）；事件缓冲有界（控制面永不淘汰）；管道事件统一 pv stamp；
  - **缺陷修复**：广播 seq 会话级跨 run 单调（修复心跳全量重放致消息重复）；`/api/sessions` 的 `isRunning`/`envoyAlive` 分维度；done run 内存缓冲回放（429 快速失败轮不再静默丢失）；`role: "envoy"` 工具面白名单起步。

## 0.22.0

No changes in this release.

## 0.21.0

### Minor Changes

- b757462: 本地优先交互（local-first interactions）——纯展示交互与编辑增量留在客户端，终态一次回传（设计：docs/design/local-first-interactions.md；用户反馈：拖滑块看效果这类纯展示交互不该一个来回）：
  
  - **protocol**：`UIComponentInteraction` 增 `local?: "view-only" | "edits-until-submit"` 正交声明（不进模型上下文，0 token）——view-only 仅合法于 L0（纯展示交互正名，永不出口）；edits-until-submit 仅合法于 L3（编辑增量本地累积、submit 一次全量）；`assertValidInteraction` 定义期把关组合（view-only⟺L0 / edits-until-submit⟺L3 / 互斥 / 拼写防护）。
  - **server**：`ui_agent_plan` 声明 flip 为 `edits-until-submit`——该组件 patch 通道关闭，收到 patch 返回 422 `PATCH_LOCAL_MODE`（声明层拒绝，优先于挂起态诊断；落账后经 prior 恢复 toolName 同样命中）。未声明 local 的 L3 组件 patch 暂存语义（PatchStash/合并/幂等重放/多副本 409）不变。**模型可见文本变更**：① ui_agent_plan 工具描述协作纪律句由「避免频繁全量重发（patch 时代口径）」改为「挂起等待用户编辑/确认，不要轮询或重复调用」；② 「UI 交互结果说明」L3 句由「返回值是合并用户增量编辑后的输入数据」改为「返回值是用户编辑后的输入数据」——editedFields 保真后，编辑过步骤的计划摘要将如实含「步骤为用户亲自修改」口径（修复 patch 时代编辑信号丢失）。
  - **ui**：agent_plan 注册层四通道改造——`update:steps` 只写本地镜像（零信封零网络来回）；confirm/retry 终态按镜像 dirty 位全量携带 steps 并如实上报 `meta.editedFields`（未编辑时与现状逐字节一致）；cancel 不变。runtime 增 `actionTransport` 注入缝（宿主接管提交通道，零 fetch；本地预校验/在途去重/乐观更新照常）——无后端宿主与 playground 演示的注入点，与 console CardRenderer 的 onSubmitAction prop 注入同一条设计硬边界。**样式修正**：`VaAgentRenderer.css` 根节点补 `padding: 14px 16px`——此前卡片内容（标题/步骤行/按钮）直接贴着状态边框渲染，自绘框组件（审批卡）也缺外圈空气；经 VaAgentRenderer 渲染的所有 agent 卡（playground/VaAgentChat 宿主/registry 分发）视觉更新。playground hooks 演示页新增 ui_preview_slider（L0 + view-only 拖滑块本地即时估算，零回传样板）与协作计划场景（actionTransport 信封日志面板即网络请求台账）。

## 0.20.0

No changes in this release.

## 0.19.0

### Minor Changes

- f26906f: 统一引擎卡片投影与动态 UI 卡渲染：
  
  - `@vuagent/protocol` 新增 `card-projectors.ts`：`registerToolProjector` / `projectToolCard` 纯函数注册表，内置 `bash_run → ui_terminal_log` 与 `fs_edit → ui_code_diff`，支持宿主为自定义工具（如 `ui_deploy_status`）注册投影器。
  - `@vuagent/ui` 默认注册表新增 `ui_terminal_log` 组件适配器（含结构化字段→本地化状态行/输出组装与旧 `{title, lines}` 兼容）。
  - 服务端执行器与前端 reducer 共用同一投影器，产出卡片统一为 `type: "ui"`；`bash_run` 成功时仅保留终端卡（单卡治理），失败/沙箱拒绝时保留调用链卡供展开诊断。
  - `CardRenderer.vue` 移除冗余的 `diff`/`terminal`/`metric` 硬编码分支，旧 checkpoint 中的这三类卡片经只读兼容映射走同一 `AgentUIRegistry` 渲染，宿主覆盖内置组件时新旧卡片一并生效。

### Patch Changes

- a18593b: 补全主流供应商的编程订阅、区域双站与 Anthropic 兼容端点预设：
  
  - **Kimi / Moonshot**：新增编程订阅 `kimi-coding`（`https://api.kimi.com/coding/v1`，`KIMI_API_KEY`）及 Anthropic 变体 `kimi-coding-anthropic`，并补开放平台 `moonshot-anthropic`。
  - **智谱 GLM / Z.ai**：新增 GLM Coding Plan（`zhipu-coding` / `zhipu-coding-anthropic`）与国际站 Z.ai（`zai` / `zai-coding` / `zai-coding-anthropic`）。
  - **通义千问 / 百炼**：新增 Coding Plan（`qwen-coding` / `qwen-coding-anthropic`，`coding.dashscope.aliyuncs.com`）与 Token Plan 国内/国际网关（`qwen-token-plan` / `qwen-token-plan-intl`）。
  - **MiniMax**：新增国内站 OpenAI 协议 `minimax-openai`、国际站 `minimax-global`（Anthropic）与 `minimax-global-openai`。
  - **豆包 / 火山方舟**：新增 Coding Plan `doubao-coding` 与 `doubao-coding-anthropic`（`ark-code-latest`）。
  - **DeepSeek**：新增 `deepseek-anthropic`（`https://api.deepseek.com/anthropic`）。
  
  同时修复同域双协议（如 `api.kimi.com`、`open.bigmodel.cn`）在拉取模型列表与能力验证时的鉴权头判定：优先按供应商协议选择 `x-api-key` 或 `Authorization: Bearer`，避免同主机下 OpenAI 网关误发 Anthropic 头。
  
  预设表新增 `category` 分组字段并按「国内厂商 → 国际厂商 → 聚合与编程订阅网关 → 本地部署 → 自定义」重排，同厂商家族变体相邻；Console 供应商下拉启用 `VaSelect` 分组标题与「预填模型 · 协议」辅助描述，并在表单下方展示预设 `note` 提醒。
- 3440562: 对齐 Kimi K3 官方 API 契约，修复思考过程卡空白与请求参数冲突：
  - `openai-driver` 对 Kimi K3 / 思考模型清洗固定参数（剔除冲突的 `temperature: 0.2`、`top_p`、惩罚项与 K3 不支持的 `thinking` 字段），`reasoning_effort` 将 OpenAI 风格的 `minimal`/`medium` 映射为 K3 支持的 `low`/`high`；
  - 内联 `<think>...</think>` 解析升级为跨 chunk 缓冲状态机，标签被流式拆分时不再泄漏到正文或丢失思考内容，并兼容 `reasoning_details` / `thinking` 字段；
  - `agent-loop` 在多轮工具调用的 assistant 历史消息中保留 `reasoning_content`（满足 K3 保留式思考要求）；
  - `moonshot` / `moonshot-global` 预设默认模型更新为 `kimi-k3`（上下文窗口 1M）。
- 686f93a: 模型重试/降级状态实时可见 + 韧性参数可配置：
  - `agent-loop` 在模型请求退避重试（`onRetry`）与降级切换备用档案（`onFallback`）时，即时下发带 `noticeKind` 的 `traj` 事件；前端轮尾流式指示器显示具体状态（如「模型请求异常，1.4s 后重试（第 1/2 次）」），正文/思考/工具事件到达或出错时自动清除，避免终端卡渲染后静默等待看似卡死。
  - 配置中心「执行」新增 `execution.modelRequestTimeoutMs`（默认 60000，范围 5000–300000）与 `execution.modelMaxRetries`（默认 2，范围 0–5），同时透传至 OpenAI 兼容与 Anthropic 驱动。

## 0.18.2

No changes in this release.

## 0.18.1

No changes in this release.

## 0.18.0

### Minor Changes

- b2aa616: protocol 新增流消费件类型契约（SSEParseResult / SSEConsumeOptions / SSEConsumeResult / DeltaBuffer*），ui 的 sse 与 useDeltaBuffer 改为从其引用类型（实现仍在 ui 内联，导出面不变）——console 能力下沉 P1 的类型真源归位，消除 ui 已发布类型面对 private 包的悬空引用。

## 0.17.0

### Minor Changes

- 6fe0ae6: M1 硬底线（命令沙箱与硬底线机制规划，docs/design/sandbox-hardfloor-plan.md）：`bash_run` 危险命令与 `fs_write`/`fs_edit` 敏感路径命中时强制挂起人工审批——语义为 escalate-to-human，任何权限模式（含 auto）不可跳过，审批超时仍走既有 fail-closed deny。覆盖递归删除大盘（`rm -rf /` 等）、管道执行远程脚本（`curl | sh`、`iex (iwr …)`）、磁盘/引导破坏（`mkfs`/`dd of=/dev/…`/`Format-Volume`）、权限/账户破坏、关闭安全软件、凭据目录触碰（`~/.ssh`/`~/.aws`）与 shell rc / `.git` 写入。配套：`bash_run` 工具描述如实化（移除不成立的路径围栏承诺）、`sandbox-demo.ts` 更名 `demo-turn.ts`（澄清与沙箱机制无关）、审批卡人话警告标题与 `data.floor` 附加标记（协议非严格校验，零协议改动）。
  
  M2 macOS Seatbelt 沙箱：新增 `SandboxProvider` 抽象（`direct` 兜底 = 现状零回归）与 `SeatbeltSandboxProvider`——`sandbox-exec -f <profile>` 包装 bash 命令（macOS 自带零安装），SBPL profile 按 policy 哈希渲染落盘；三道 fail-closed 闸：probe（seatbelt 可用性 + 沙箱不可嵌套检测）→ 墙体验证（会话首个 bash 前真墙内四项断言：工作区可读/凭据目录不可读/直连外网失败/env 无密钥，按 policy 哈希缓存）→ 内核强制。墙立不起来 = 结构化拒绝（多行诊断 + `sandboxRefused` 标记），绝不降级直跑。配置中心新增 4 项（`sandboxProvider`/`sandboxNetworkProfile`/`sandboxNetworkHosts`/`sandboxExtraReadPaths`，全带 envLock，服务器级、工作区不可覆盖）；`sandboxProvider ≠ direct` 时 `bashEnvPolicy=inherit` 强制降 `safe`。CLI 新增 `vuagent sandbox status`（对齐 paths 风格）与 doctor sandbox 检查项。
  
  M3 出口 allowlist 代理：服务进程内本地 HTTP 代理（`node:http` + CONNECT 隧道，零新依赖），按 `sandboxNetworkHosts`（`host:port` 精确 / `host` 全端口 / IPv6 字面量）校验；拒绝时 403 响应体**报出主机名与放行指引**（curl/git 经 stderr 喂回模型）并写 `EGRESS_DENIED` 运维事件；allowlist 支持运行中热更新（无需重启代理/沙箱）。allowlist 档下 seatbelt wrap 自动注入 `HTTP_PROXY/HTTPS_PROXY/NO_PROXY`（三键已在 env 白名单）并在 SBPL 放行本地代理端口——走代理与不走代理的程序均被墙覆盖；Windows 无 OS 网络墙，代理为软约束（残余风险按 §6/§9 文档披露）。
  
  M5 审计与自主权阶梯：工具调用事件（`suspended` / `tool_call_result`）与审批卡新增 `enforcement`（direct / seatbelt / windows-account）与 `floor`（硬底线命中标记）字段——逐调用记录隔离强度与强制挂起原因，protocol 附加字段向后兼容。审批卡新增第三选项「本会话总是允许」：批准本次并写会话级 allowlist（`SessionEntity.approvalAllowlist`），后续同类调用免挂起；**硬底线永不进白名单**——守卫链 floor 优先于阶梯，且审批路由写前用 `evaluateHardFloor` 复判（客户端伪造 scope=session 也无效，纵深防御）；UI 对硬底线卡不渲染该入口。

## 0.16.0

No changes in this release.

## 0.15.0

No changes in this release.

## 0.14.0

### Minor Changes

- 79a3a56: feat(server,protocol,ui): mid-turn resume 转正——checkpoint 续跑 + 声明式副作用豁免 + 归因面（TASK-101）
  
  `VUAGENT_EXPERIMENT_RESUME` 门控移除，续跑成为一等请求能力（诚实语义不变：
  续跑永远是叠加选项，缺省路径行为逐字节不变）。
  
  - server：`/api/chat` 接受 `resumeFromCheckpointId` / `resumeSideEffectFreeTools`
    （程序化字段同步保留）；快照命中 → 快照重建续跑 + ops `TURN_RESUMED` +
    turn_start `resumed` 归因字段 + 诚实续跑注释注入上下文；快照缺失回落常规口径
  - 副作用豁免（重放策略声明化）：豁免清单内工具在续跑中被重发且 (name, args)
    与快照一致时，回放快照原值、不重发执行器（`toolReplayKey` 规范化键构建与
    查询两端共用）；缺省空 = 全部真实重发（保守默认）
  - protocol：turn_start 事件新增可选 `resumed` / `resumedCheckpointId`（向后兼容）
  - ui：runtime 新增 `resumedFromCheckpointId` 续跑归因数据面（宿主徽标数据源）；
    `SendMessageOptions` 新增 `resumeFromCheckpointId` / `resumeSideEffectFreeTools`
    透传（官方 runtime 可直接发起续跑，此前仅 HTTP 裸调可用）
  - eval：Scenario 契约新增 `resume` 字段（priming 轮 → checkpoint 续跑两阶段
    编排 + 内建确定性归因断言）；种子套件 `evals/suites/resume.yaml`；
    runner 支持 `customTools` 透传
- 1e43792: feat(protocol)!: 退役 UIStreamEvent 词表（TASK-056 退役计划兑现）
  
  events.ts（UIStreamEvent，FROZEN）删除，事件契约全链路收敛至
  HarnessStreamEvent（stream-schema.ts 单一事实来源）。退役条件 1 兑现：
  @vuagent/ui runtime 已迁移至本词表。
  
  - lifecycle.ts：MessageBlock 新增 `thought` 独立块成员（思考链承载，
    与 text/component 并列，块序语义统一）
  - stream.ts：头注释更新退役事实；守卫函数不变（isToolCallEvent/isUsageEvent）
  - 迁移指引：消费 UIStreamEvent 的宿主改用 HarnessStreamEvent——
    text_delta/turn_end/error 同名兼容；component_* 对应 tool_call_*；
    suspended/resumed/aborted/usage 为新增可消费事件
  
  BREAKING CHANGE：`UIStreamEvent` / `isTextDeltaEvent` / `isComponentEvent`
  从 @vuagent/protocol 移除（0.x minor 按 breaking 处理，随版本注释迁移）

## 0.13.0

No changes in this release.

## 0.12.1

No changes in this release.

## 0.12.0

No changes in this release.

## 0.11.0

### Minor Changes

- 998f4ec: 模型自管上下文：`context_status` / `context_archive` / `context_recall` 三件套
  
  - 新增三个系统工具（protocol TypeBox 收口，系统工具 9 → 12）：
    - `context_status`：上下文占用读数（`requestTokens` 为模型实际收到的请求口径、
      `totalTokens` 为含自动滑窗已裁内容的完整历史）+ 轮次块列表 + 归档库存；
    - `context_archive`：模型选块区间 + 自写摘要 + kebab-case 标签，服务端 V1–V7 硬校验
      （连续前缀扩展、末尾保护、锚定完整性、省量阈值、原文体积上限、写库先于投影）
      → 落库 `session.archives` → in-flight 原地投影为 stub；归档原文永久保留；
    - `context_recall`：按 tag 精确 / keyword 模糊检索，`full=true` 分页取回原文。
  - 新增 `execution` 配置：`contextManagementMode`（hybrid 默认 / model / harness）、
    `contextHybridCompactRatio`（hybrid 滑窗水位，默认 0.95）、`contextPressureWarnRatio`、
    `contextPressureWarnCooldownSteps`、`contextArchiveMinFreedTokens`、
    `contextArchiveKeepRecentTurns`、`contextArchiveMaxOriginalBytes`。
  - 投影契约：`session.archives` 记录是事实源，checkpoint 快照仅作加速缓存——
    写库成功后即使下一步 checkpoint 前 abort，重启恢复仍按记录重算投影；
    历史重建两条回放路径（单快照 / 逐轮）均支持。
  - 校准三件套：系统提示词「上下文自管」教学块（与工具可见性同源推导）、
    压力警告注入（marker 持久化 + 回放透传 + 冷却/每轮封顶）、status 读数。
  - `archiveRange` 串行队列：同一步并行工具调用不会用过期下标 splice 造成数据丢失。
  - 运维事件：`CONTEXT_ARCHIVED` / `CONTEXT_RECALL` / `CONTEXT_ARCHIVE_REJECTED`。
  - 仪表：归档 stub 计入 history 段，label 标注归档摘要占用。
  - 一并暴露 `harnessConfigRepo`（评测按臂 patch execution 命名空间所需）。

## 0.10.0

### Minor Changes

- 89c1091: ## 检索增强：技能与外部知识源
  
  - **Skill 知识按需注入**：SKILL.md 分层发现（project `.vuagent/skills` > 生态通用的 `.agents/skills` > user `~/.vuagent/skills` > `~/.agents/skills`），系统提示词只注入 name+description 摘要目录，正文经 `skill` 工具按名加载；新增 `skill` 系统工具与 `SkillToolParamsSchema`
  - **技能设置页**：console 设置弹窗新增「技能」tab（来源徽标 / 搜索过滤 / 运行时启停，`GET/PATCH /api/skills`，`skill_configs` 持久化重启保持）；文件级 `disable-model-invocation` 锁定态展示，双层禁用并存
  - **/ 斜杠调用**：输入框 `/` 唤出技能列表（镜像 `@` 文件提及交互），选中后服务端在历史之后、提问之前确定性注入技能正文；支持连续多令牌（`/a /b 任务`）；设置页停用对斜杠通道同样生效
  - **Reference 声明式知识源**：`references` 配置命名空间（env 锁 `VUAGENT_REFERENCES`），description 进提示词引导检索，复用 glob/grep/fs_read，零新工具零向量
  - **外部知识源设置**：`ui` 新增 `VaSkillsPanel` 组件（第 87 个，Blocks 域）——受控展示、来源徽标、搜索过滤、文件禁用锁定态
  
  ## Agent 行为评测闭环（新增 @vuagent/eval 包）
  
  - `pnpm eval`：真实模型跑任务套件 + 确定性评分出报告（assertion 命令/文件断言 + trajectory 错误率/同参重试/禁用工具），定位是回归门禁；种子套件 3 场景（定位修复/从零实现/防幻觉）
  - server 新增 `actionHub` 注入位（评测自动批准，不经配置覆盖侵蚀 deny-wins）与 `maxRunTokens` 请求级覆盖（对齐 maxSteps/timeoutMs 先例）
  
  ## 工具结果即时剪枝
  
  - 超长工具结果喂回上下文时 head+tail 剪枝（`execution.maxToolResultChars` 口径），缓解注意力涣散；`TOOL_RESULT_PRUNED` info 事件可 grep；剪枝后落库与压缩期截断口径一致

## 0.9.0

### Minor Changes

- 0f18245: OpenCode Go 订阅网关支持 + 连通性探测对会话路由网关放行（真实订阅实测发现）。
  
  - **新增 `opencode-go` 预设**（`https://opencode.ai/inference/go/openai/v1`）：Go 订阅
    （`oc_sk_` key，$10/月起）有专属网关，走原 Zen 预设的按量计费通道会报
    `402 Insufficient balance` 或「模型不在订阅内」。预设表加条目即全链路生效
    （`PROVIDER_KINDS` / server 枚举闸门 / 前端下拉都从单一事实源派生）。
    不写 `domain` 字段——「每域名至多一条预设」约束；`x-opencode-session` 域名规则
    按规则表独立命中，Go 网关同域自动生效。
  - **探测请求带占位会话**（`sessionId: "connectivity-probe"`）：OpenCode Go 网关对
    缺 `x-opencode-session` 的请求直接 400 `MissingSessionID`，而「测试连通性」是
    孤立请求没有会话上下文 → 对该网关必红。占位值让路由检查放行（仅 opencode.ai
    域名的规则会消费此头，其他网关无感）；真实会话仍带真实 sessionId 不受影响。
- 270d5a2: 0.9.0 主体：工具生态（MCP + web_search）+ L2 组件家族 + 到期技术债（docs/design/v0.9-plan.md）。
  
  - **MCP 客户端（W1）**：`~/.vuagent/config/mcp.json` 配置 stdio MCP server，工具以
    `mcp__<server>__<tool>` 命名空间注册进 ToolRegistry——参数校验/超时/HITL 审批/启停/
    台账与内置工具同一执行链路（Adapter 而非平行体系，结构上无逃生舱）。per-server
    `trust: "confirm"(缺省，每次审批) | "trusted"`（免审批）；懒连接 + 指数退避 +
    listChanged 增量刷新；停机回收 stdio 子进程；`doctor` 新增 MCP 配置检查段。
    v0.9 只做 tools（resources/prompts 不做）与 stdio transport（HTTP 留 0.10）。
  - **web_search（W2）**：Tavily / Brave 双 provider（REST 直连），key 走
    `TAVILY_API_KEY` / `BRAVE_API_KEY` env；**无 key = 不注册**（模型 definitions 与
    工具启停页均不出现）。结果只回 snippet+URL 不自动抓取——fetch 一律走 web_fetch
    的既有 SSRF 防线，职责分离。
  - **L2 组件家族（W3）**：`ui_option_picker`（方案拍板，selected 恒为 id 数组）/
    `ui_wizard`（多步表单——「一个 L2」单次挂起单次回传，回传校验复用 form 派生器）/
    `ui_data_table`（结构化行采集，values=行对象数组）。resultSchema 一律由服务端从
    模型入参派生（不允许模型自定义）；派生器 vendored 副本经 check-protocol-sync
    函数级比对锁死。ui_wizard 渲染 v0.9 为分步分组的单表单（分步交互 UI 留 0.10）。
  - **inline 回退开关移除（W4，兑现 v0.7-plan §13「保留一个版本」承诺）**：
    `VUAGENT_CHECKPOINT_STORE` env 不再被读取，写路径恒为拆行；0.6 老库 inline
    形态数据的读取兼容与惰性迁移不受影响。
  - **UX 修复（W4，0.8.0 真实供应商走查发现）**：
    1. 无工作区时点「发送」此前静默失败——现在取消选目录后明确提示「任务未发送、
       输入已保留」，composer 上方新增工作区引导条；
    2. 连通性探测结果此前只有易逝 toast——现在内联落在模型行（✓ 首响应 Xms /
       ⚠ 错误摘要，悬浮看全量），toast 保留。
  - **工具注册中心**：ToolRegistry 新增 `remove(name)`（MCP listChanged 增量下架）。

## 0.8.0

### Minor Changes

- 180d4bf: 供应商体系重做：内置清单从 6 家扩到 **24 家**，并按 **API 域名**自动注入厂商要求的请求头。
  
  - **单一事实源**：供应商（端点 / 协议 / 鉴权形态 / 建议模型 / 上下文窗口）收敛到
    `protocol/providers.ts` 的一张预设表。此前这份知识散在三处（服务端 `provider-defaults.ts`、
    前端 `PROVIDER_OPTIONS`、`PROVIDER_PRESETS`），漂移的后果是「下拉里没有某家」或
    「选了它却预填到错的端点」。现在加供应商只改一处，服务端默认端点与前端下拉自动跟上。
  - **新增内置**：智谱 GLM、Moonshot/Kimi（国内 + 国际）、MiniMax（Anthropic 兼容）、
    豆包/火山方舟、硅基流动、OpenRouter、OpenCode Zen、Azure OpenAI、Google Gemini、
    Groq、Mistral、xAI、Together、Fireworks、Cerebras、阿里云百炼国际站、LM Studio。
  - **域名规则**（不开放用户自定义头，按端点域名自动匹配）：OpenCode Zen 注入
    `x-opencode-session`（会话路由）；Azure OpenAI 用 `api-key` **接管**鉴权（不再发
    `Authorization`）；OpenRouter 带来源头。规则外网关用 `custom` 预设。
  - **归属头**：所有供应商请求带 `vuagent/<version> (+repo)`；可用 `VUAGENT_USER_AGENT`
    整串覆盖（部分网关按 UA 白名单放行）或 `VUAGENT_USER_AGENT_SUFFIX` 追加后缀。
  - **诊断**：`vuagent doctor` 打印每个供应商的解析端点与命中/待上下文的规则。

## 0.7.1

No changes in this release.

## 0.7.0

No changes in this release.

## 0.7.0-next.0

No changes in this release.

## 0.6.0

### Minor Changes

- 82a35fd: UI↔LLM 交互契约落地（Phase 1/2/3，docs/design/ui-llm-interaction-contract.md）：组件回传从自由 payload 升级为契约化信封，新增 L2 值采集与 L3 协作编辑能力。
  
  **新增交互契约面**
  
  - `@vuagent/protocol`：新增 `interaction.ts`——`UIActionEnvelope`（submit/cancel/patch 判别联合）+ `ActionMeta`（editedFields/durationMs/clientValidated）+ `UIComponentInteraction` 能力声明（level/resultSchema/deriveResultSchema/timeoutMeaning，`assertValidInteraction` 定义期校验）+ `parseUIActionPayload` 规范化解析器（旧审批形态 `{approved, reason, note}` 兼容映射为 L1 submit 信封）；`UIComponentDefinition` 增加可选 `interaction` 字段；`ApprovalActionPayloadSchema` 标注 `@deprecated`。新增 `form.ts`——`FormToolSchema` 六型字段（text/textarea/number/boolean/select/date）+ `deriveFormResultSchema`（resultSchema 由 fields 派生，模型不允许自行声明）+ `liftFormResultSchema`（机械提升为 TypeBox）+ `coerceFormFields`（入参防御解析）。
  - `@vuagent/server`：`HarnessTool` 增加可选 `interaction` 扩展字段（ui-registry 注册期透传并校验）；新增 `ui_form` 工具——首个 L2 组件，无审批挂起（`requiresApproval=false`，挂起由 L2 声明驱动），secret 字段值路由边界剥离入 secret store、模型只见 `{ ref, masked }` 占位；system-prompt 新增「UI 交互结果说明」块。
  - `@vuagent/ui`：新增 `VaForm` 六型字段表单卡与 `ui_form` 注册条目（422 fieldErrors 经 form-errors 响应式通道就地回显，重填闭环）；`useAgentChat.submitAction` 签名改为 `(toolCallId, envelope: UIActionEnvelope)`，声明 resultSchema 的组件提交前本地预校验（失败不发请求），通过则标记 `meta.clientValidated`；渲染层对 streaming/done/error 态透传 no-op 拦截桩守卫；信封/交互类型 vendor 进 `runtime/protocol-types.ts`（npm 自包含约束不变，peer 仅 vue）。
  
  **Phase 3：L3 协作运行时（同批落地）**
  
  - `@vuagent/protocol`：`AgentPlanToolSchema` 增加可选 `collaborative` 布尔（模型显式声明才进入协作挂起，缺省纯展示行为不变）；新增 `PlanCollabResultSchema`。
  - `@vuagent/server`：新增 `core/patch-stash.ts`（内存增量暂存：按键合并 / 容量 500 逐出 / 终态清理钩子）；路由 patch 分支——对「声明 L3 且挂起仍存活」的组件 `200 {accepted:true, patchKeys}`（不唤醒协程、不落账、不触发幂等哈希），挂起终结 422 `PATCH_UNSUPPORTED`，多副本归属不符 409 `PENDING_OWNED_BY_OTHER_INSTANCE`；L3 submit 终态合并 `{...patchBase, ...submit.values}` 后校验/摘要/落账，patchBase 随决策持久化保证同体重放幂等重算；`ui_agent_plan` 声明 L3（`timeoutMeaning:"cancel"`）；执行器挂起条件扩展为 `L2 || (L3 && collaborative)`；system-prompt 补协作语义说明。
  - `@vuagent/ui`：VaAgentPlan 新增协作态（编辑步骤发 patch、失败步骤重试发 `submit{retryStepId}`、「确认计划」发空 submit、「放弃」发 cancel，三层守卫）；registry `ui_agent_plan` 声明 `interaction {level:"L3"}`。
  - **决策落账持久化扩展**：新增 SQLite 形态 `decisions` 表（`storage/sqlite-action-persist.ts`，复用存储驱动连接）——送达后的重复提交在单机形态同样幂等（同体 200 delivered:false / 异体 422）；Redis 形态维持 24h TTL 决策外置。
  
  **模型可见文本行为变更**（依赖旧文本的宿主提示词需注意）
  
  - 审批**驳回**从错误通道（`Error: 操作被用户驳回...`）迁移为非错误信封语义摘要（`isError=false`，含「这是用户的明确决定而非系统错误，不要换汤不换药重试」引导语）；
  - 审批**批准**的工具结果从裸 JSON dump 变为「批准摘要 + ```json 附录」双层 content；
  - 回传体非法（既非信封也非旧形态）返回 `400 ACTION_PAYLOAD_INVALID`；
  - `kind: "patch"`：对 L3 协作组件（挂起存活）返回 `200 {accepted:true}`（不唤醒模型）；发往非 L3 组件或已终结挂起返回 `422 PATCH_UNSUPPORTED`；
  - 同 actionId **异体**重放返回 `422 ACTION_PAYLOAD_MISMATCH`（键序无关哈希比对）；
  - 送达路径幂等落账：Redis 形态（24h TTL）与 SQLite 形态（`decisions` 表）下重复同体提交从 404 谎报改为 `200 delivered:false` 返回已落账决策；
  - 审批卡回写文案统一为 note 优先、reason 兜底（与执行器同口径；reason 不从 note 反推，防止人工驳回被误分类为服务端超时裁决）。

## 0.5.0

### Minor Changes

- 动效体系强化轮（五维审视落地：触发打断 / 时间物理 / 空间连续 / 反馈容错 / 性能无障碍）。
  
  **@vuagent/ui（本轮唯一功能性变更包；protocol/server 无接口变化，随 fixed 三包联动升版）**
  
  - **错误反馈标准 `.va-shake`**：校验失败横向微振 ±3px（`--va-dur-2` × 2），reduced-motion 降级为不播（可感知性由错误样式承担）；配套 `useShake()` composable，`VaStepperForm` / `VaOtpInput` 经 `defineExpose({ shake })` 暴露给宿主，宿主自绘表单可直接挂类。错误语义仍需宿主以文案/aria 披露
  - **行级按压反馈分轨口径**：file-tree / notification-stack / session-manager 行与 command-menu / dropdown / select 选项补 `:active`——表面朝 `--va-ink` 混 15% 加深（主题自适应方向），选中/高亮行保持 accent 色相不跳灰
  - **动效档位 `--va-dur-4: 600ms`**：慢速状态条档（ContextWindow 收缩条迁入）；全量 transition/animation 时长字面量清零，循环动画统一 `calc(--va-dur-loop)` 倍率（时长精确不变）；VaButton transition 补 opacity（hover/disabled 变暗由瞬跳改过渡）
  - **ThinkingLoader**：shine 动画移入内层 span，阶段切换时长回归 CSS（`--va-dur-1`）驱动，移除 `:duration` 硬编码
  - **registry 自包含修复**：组件使用 motion 工具类时拷贝自动附带 motion.css（修复 terminal-log 等 10 个组件缺 `.va-copy`/`.va-enter-*` 规则的存量缺口）；共享模块 `import type` 整句导入会被内联器剥 type 语义，已改内联 `import { type X }` 形式
  - **性能**：VaSegmentedControl 滑块 `will-change` 去除 width（无合成收益）
  
  **配套门禁与宿主（仓库层，不入包）**
  
  - `tokens:check` 新增第 4 项检查：transition/animation 裸时长字面量一律红灯（豁免 0s/亚毫秒、var fallback、delay 长手、插画装饰白名单）
  - playground（不发布）：修复发送消息出现双份思考过程（sendPrompt 双 push 回归，R8）
  
  **视觉微调说明**：循环动画时长全部经精确分数换算（1.2s=×2/3、1.6s=×8/9、2s=×10/9、0.9s=×0.5、1.1s=×11/18），仅 playground 侧 vaSpin 对齐库内底速由 1.2s 收敛至 0.9s。

## 0.4.0

### Minor Changes

- 596f461: ## ⚠️ 升级注意（审查修复轮补记）
  
  - **会话拆表迁移不支持降级**：TASK-092 迁移后的库（主文档 `turns: []` + 独立轮次行）不能被旧版本代码打开（旧版读成空会话并可能交错覆盖）。升级前备份 `DB_PATH`；回滚版本必须连数据文件一起回退（详见 packages/server/README「存储布局」）。
  - 限流装配顺序变更：限流中间件现注册在鉴权**之前**（鉴权失败路径计入限流，防令牌爆破）；无效令牌共享 IP 桶，仅有效令牌进指纹分桶。反代部署需设 `VUAGENT_TRUST_PROXY=1` 才采信 X-Forwarded-For（取末段）。
  - `/api/health?deep=1` 的 `checks.*.detail` 不再回显驱动层错误原文（免鉴权端点信息收口），原因明细改落服务端日志（`HEALTH_PROBE_FAILED`）。
  - `PATCH /api/sessions/:id` 响应不再内嵌 `turns` 数组（迁移修复后写路径返回 raw 形状，列表接口本就 meta-only）；依赖该字段的宿主请改走会话详情端点。
  
  三轮体系化强化（TASK-085~111）：
  
  **Server 安全（迭代 1）**
  - 默认安全绑定：仅监听 127.0.0.1，对外绑定需显式 VUAGENT_HOST + VUAGENT_TOKEN（否则拒绝启动，VUAGENT_ALLOW_UNSAFE_NETWORK 豁免）
  - 路由输入校验全覆盖（workspaces rootPath 策略 + VUAGENT_WORKSPACE_ROOTS 白名单 / sessions 元数据白名单 / models provider 枚举闸门）
  - web_fetch SSRF 重定向逐跳复检；/api/* 全局 1MB 请求体上限（chat 保留 32MB）
  - HTTP 限流（默认 240/min，探测端点独立 12/min）；bash 子进程环境净化（bashEnvPolicy=safe 白名单，密钥类变量剥离）
  - 全局错误收口（err.message 不外泄）+ x-request-id + secureHeaders + 日志脱敏
  
  **Server 性能与部署（迭代 2）**
  - SSE 心跳注释帧 + 按 seq 增量重连（Last-Event-ID/fromSeq，缺口诚实回退全量）
  - turn 落盘防抖批处理 + session 拆表迁移（turns 独立行存储，写放大消除，旧库读时合并兼容）
  - compactor 增量计数 / 成本聚合 SQL 下推 / 会话列表瘦身 / 工具并行执行（parallelTools 可关）
  - Dockerfile + compose + SIGTERM 优雅停机 + release workflow + health deep 探测 + LOG_LEVEL
  
  **Server 监控与 Harness（迭代 3）**
  - HTTP/SSE/进程指标扩展（时延直方图、route 模板归一）；OTLP traces 可选推送（traceparent 透传）
  - prompt caching 控制（Anthropic cache_control 断点，execution.promptCaching）
  - HITL 挂起 + 事件缓冲 Redis 外置（审批跨重启落账，孤儿决策诚实 delivered:false）
  - mid-turn resume 门控原型 + partial JSON 修复可观测 + 协议版本协商（426）
  
  **UI 动效体系（迭代 1~3）**
  - 动效/光影 token 扩展族（blur 四档/glow/渐变/stagger/shadow-4/stage 表面）+ motion.css 共享进出场协议 + useStagger
  - 消息流动效（user-bubble/assistant-turn 入场 + skeleton 交叉过渡）+ 流式渲染 rAF 合帧
  - 统一按压反馈/光斑基类/复制反馈标准 + 空状态动效化；16 个零动效组件清零
  - 新组件：VaSpotlightCard / VaScrimEdge / VaGradientBorder（running 态 conic 光环）；glass/noise 克制体系
  - runtime 共享流式消费件导出：consumeSSEStream / parseSSEChunk / createDeltaBuffer（TASK-114 双轨归一——useAgentChat 内部迁移至同一实现，SSE 解析升级支持跨 chunk 半包/CRLF/多行 data 合并；consumeSSEStream 泛型事件类型 + onParseError 钩子，createDeltaBuffer 帧调度器可注入，传输/调度均为扩展点）

## 0.3.0

### Minor Changes

- ee5e855: 协议契约成熟化（TASK-053~056）：HarnessStreamEvent TypeBox 运行时化（schema 唯一事实来源 + validateHarnessStreamEvent）；新增 turn_start/aborted 控制事件与全事件 seq 寻址；7 个系统工具入参 schema 收口（AllToolSchemas 全量聚合 + VuagentAllToolName）；UiComponentRenderResult.component 收口为 VuagentToolName 联合类型；子路径导出 ./stream ./tools ./system-tools ./lifecycle；README（消费矩阵/变更纪律/校验语义约定）。

### Patch Changes

- 135f11e: system-tools 新增 `finish_task` 显式终态声明 Schema（summary + 可选 deliverables 交付物清单）：`VuagentSystemToolSchemas` 注册表扩至 8 项，`VuagentSystemToolName` 联合同步扩展。配套 server 侧 `execution.finishTaskMode` 开关（off 时工具对模型不可见，契约对旧消费方前向兼容）。
- 135f11e: aborted 事件 reason 联合新增 `token_budget` 字面量：单轮累计 token 预算熔断（execution.maxRunTokens）触发的中止成因，非严格校验下对旧消费方前向兼容。
