# @vuagent/server

## 0.24.0

### Minor Changes

- 3105d5d: 工作区跨会话记忆（生成态，opt-in）：
  
  - 系统工具新增 `memory_save` / `memory_recall` / `memory_forget`（注册表 13→16，`VuagentMemoryToolNames` 名单上收 protocol）；启停唯一来源是 config `memory` 命名空间（`use` 注入 / `generate` 写入，读写分离、默认 use=false），tool_configs 对三件不生效
  - 记忆仓储：K-V collection（原子化条目 / 归一化标题查重 / supersede 演进链 / lastUsedAt 保鲜与 30 天 TTL / 最近使用优先稳定排序），server 新增 `/api/memory` 管理面（读侧打码 + 写入口凭据拒绝式脱敏）
  - agent-loop：会话启动注入记忆摘要（会话期快照守 KV-cache 前缀稳定，细节经 memory_recall 按需检索，不走向量）
  - Console：设置弹窗新增「记忆」tab（注入开关 / 限额 / 保鲜期配置 + VaMemoryPanel 清单管理，遗忘 6s 撤销托盘）；工具页新增「记忆工具」分组（组级开关与设置页同源投影，per-tool 独立开关收编）
  
  设计文档 docs/design/workspace-memory-design.md（含拍板记录与实施偏差）；后台 consolidate（空闲批量抽取）为 P1 另立。

### Patch Changes

- Updated dependencies [3105d5d]
  - @vuagent/protocol@0.24.0

## 0.23.1

### Patch Changes

- 263cb32: fix: envoy CLI 入口解析重构为单机制——Node 模块解析定位包根，删除全部目录形状假设（0.23.0 事故修复）
  
  npm 全局安装 `@vuagent/cli` 时可能把 `@vuagent/*` 依赖嵌套装进 `cli/node_modules/@vuagent/`（非 hoist 布局）。旧实现用 `new URL("../../../cli", import.meta.url)` 硬编码向上 3 级找兄弟 cli 目录，嵌套布局下落在内层作用域 → 派发特使任务即报 `找不到 envoy CLI 入口`（ENTRY_NOT_FOUND）。
  
  重构（2026-12-28）：
  
  - **唯一入口定位机制 = Node 模块解析**（`createRequire(import.meta.url).resolve("@vuagent/cli/package.json")`，exports 收紧时退 bare 入口向上找最近 package.json）——monorepo workspace 链接 / npm hoist / npm 嵌套 / pnpm store 四种布局天然通吃，代码中不存在任何 `"../../../pkg"` 式走查；
  - monorepo dev 形态由 server **devDependencies 声明 `@vuagent/cli: workspace:*`** 支撑（dev 循环仅反向，发布产物不含 devDeps 零影响）；
  - tsx 定位同机制：解析 tsx 包根 + 它自声明的 `bin` 字段，不再探测任何 `.bin` 目录；dev 分支仍优先于 dist（workspace source-face 发布风格下 node 直跑 dist 会崩，历史约束保留）；
  - `resolveEnvoyLaunch` 新增 `resolveFrom` 注入点；布局 monorepo / hoist / nested / pnpm-store / dev-fixture 参数化单测覆盖。
  
  优先级不变：显式 entry（`envoyEntry` 选项 / `VUAGENT_ENVOY_ENTRY` env）> dev tsx 源码 > dist 编译产物 > fail-closed 报错。配套：安装树冒烟门禁（smoke-runtime 断言 7）与部署布局矩阵设计文档（envoy-design.md §5.3）。
- @vuagent/protocol@0.23.1

## 0.23.0

### Minor Changes

- 1efa067: **特使事件通知解耦（TASK-166 拍板修订）——协议面收敛 + prose 通信**（BREAKING：`mission_notification` 流事件、`MissionNotificationItem`、`AgentTurnRequest.notifications`、`TurnEntity.notifications`、`TurnStartEvent.source` 字段链全部移除）
  
  - 特使 ↔ 主 agent 唯一通信载体 = auto-turn prompt prose 行（`[系统：特使事件通知]`），settled 行附 429/限流 → `resumeOf` 换模型续跑行动提示；auto-turn 轮不出用户气泡（`[系统：` 前缀数据层跳过）；
  - **会话权限档位语义修正**：req 未声明 = 继承会话信任档（旧语义 req 缺省 review 导致会话改档 auto 死键）；双声明仍取更严者，fail-closed 保留；
  - **编排工具九件**：`wait_mission` → `check_missions`（事件自动推送），新增 `list_models`（apiKey 脱敏）、`get_mission_report`；`dispatch_mission` 增 `modelProfileId`（缺省继承父会话模型）与 `resumeOf` 续跑引用；
  - **监督面强化与拆分**：MissionSupervisor 拆分四模块（events/process/mailbox/persistence，公开 API 不变）；裁决 `action_ack` 送达闭环；escalation 悬挂一次性提醒（防「等人」静默死锁）；事件缓冲有界（控制面永不淘汰）；管道事件统一 pv stamp；
  - **缺陷修复**：广播 seq 会话级跨 run 单调（修复心跳全量重放致消息重复）；`/api/sessions` 的 `isRunning`/`envoyAlive` 分维度；done run 内存缓冲回放（429 快速失败轮不再静默丢失）；`role: "envoy"` 工具面白名单起步。

### Patch Changes

- Updated dependencies [1efa067]
  - @vuagent/protocol@0.23.0

## 0.22.0

### Minor Changes

- 0b8b09e: 工作区体验三连修（去重 / 装配 / 布局）+ hero 布局调整：
  
  - **工作区目录去重**（用户需求：目录已在列表时选中既有项，不重复建卡）：`pick-directory` 与 `POST /api/workspaces` 两条创建路径按 `path.resolve` 规范化路径去重——命中返回既有实体（200）而非新建（201）；console 手动路径分支客户端预检 + info toast「已为你选中」。**契约变化**：重复路径创建的响应由 201 变 200（body 为既有实体）——直接调 REST 的消费方请注意。已知局限：path.resolve 不解析符号链接、不折叠大小写。
  - **交互装配补齐**（console 漏接，全部静默失效）：Console.vue 给 `useWorkspaces` 补 `toaster`/`confirm`/`inputText` 注入——重复选中提示、选择框忙提示、创建失败提示恢复；**删除工作区的二次确认模态从静默失效恢复为真的会删**（行为恢复，注意）；`pickDirectory` 结果带 `existed` 标志，系统选目录命中重复也弹提示。
  - **VaEmptyHero**：工作区卡行改单行 flex 横向滚动（多卡不再换行挤压 hero）；**移除行尾「新建工作区」虚线卡与 `createWorkspace` 事件**（创建入口收敛到侧栏菜单/空态引导条/⌘K；0.x 移除事件属 API 面收窄，消费方若依赖请改用侧栏入口）；清理孤儿 locale 键 `emptyHero.newWorkspace(Hint)`。
  - **VaSessionTree**：工具条（新建会话/新建工作区/搜索）固定不动，工作区列表区 `flex:1 1 auto` 独立滚动（basis auto：有界宿主 grow 填满、无界宿主按内容取基不塌缩）；归档 toggle 固定底部、展开列表 max-height 200px 自滚动；console 侧栏宿主滚动权下放内部（`overflow:hidden`）。
  
  验证：8 包 2714 例 / typecheck 12 包 / locale parity（579 键）/ tokens / registry 自包含全绿；独立评审（1 Required flex 塌缩 + 4 项打磨）全部修复。

### Patch Changes

- @vuagent/protocol@0.22.0

## 0.21.0

### Minor Changes

- d65ba97: Git tab 新增「历史提交」折叠区（用户反馈：Git 面板看不到历史提交记录）：
  
  - **server**：`GET /api/workspaces/:id/git-log`（只读 `git log`，最近 100 条 + truncated 标记；固定 argv / 5s 超时 / 优雅降级，与 git-status 同款安全纪律）。空仓库（init 后 0 提交）返回 `supported:true + commits:[]`——git log 的 exit 128 按空数据而非「非仓库」处理。
  - **console**：Git tab 底部「历史提交」折叠条——惰性拉取（首次展开才请求）、短哈希 + subject + author + 本地化时间、截断提示、双语键。顶部刷新按钮联动：历史区展开中并发重取（提交代码后历史不陈旧）；切换 workspace 时历史区状态重置不残留。
  - **布局**：Git tab 转弹性列——改动区 `flex:1` 独立滚动，历史区展开给固定 240px 默认高度独立滚动，两区高度互不影响（外层 rtab-body 经 `:has(.va-gittab)` 切不滚动，复用终端 tab 先例）。
  - **配套**：stream-domain 增 `fetchWorkspaceGitLog` 公开 API（导出快照已评审入列）；新增 `parseGitLog`/`readGitLog` 守卫测试 7 例（分隔符碰撞坏行丢弃 / 空仓库 / 非仓库降级 / 恰 100 条不误报截断）。
  
  已知边界：MCP 外部数据与用户数据（会话标题等）不随界面语言；工具描述 reason 文案沿用同文件 zh 硬编码既有模式。
- b757462: 本地优先交互（local-first interactions）——纯展示交互与编辑增量留在客户端，终态一次回传（设计：docs/design/local-first-interactions.md；用户反馈：拖滑块看效果这类纯展示交互不该一个来回）：
  
  - **protocol**：`UIComponentInteraction` 增 `local?: "view-only" | "edits-until-submit"` 正交声明（不进模型上下文，0 token）——view-only 仅合法于 L0（纯展示交互正名，永不出口）；edits-until-submit 仅合法于 L3（编辑增量本地累积、submit 一次全量）；`assertValidInteraction` 定义期把关组合（view-only⟺L0 / edits-until-submit⟺L3 / 互斥 / 拼写防护）。
  - **server**：`ui_agent_plan` 声明 flip 为 `edits-until-submit`——该组件 patch 通道关闭，收到 patch 返回 422 `PATCH_LOCAL_MODE`（声明层拒绝，优先于挂起态诊断；落账后经 prior 恢复 toolName 同样命中）。未声明 local 的 L3 组件 patch 暂存语义（PatchStash/合并/幂等重放/多副本 409）不变。**模型可见文本变更**：① ui_agent_plan 工具描述协作纪律句由「避免频繁全量重发（patch 时代口径）」改为「挂起等待用户编辑/确认，不要轮询或重复调用」；② 「UI 交互结果说明」L3 句由「返回值是合并用户增量编辑后的输入数据」改为「返回值是用户编辑后的输入数据」——editedFields 保真后，编辑过步骤的计划摘要将如实含「步骤为用户亲自修改」口径（修复 patch 时代编辑信号丢失）。
  - **ui**：agent_plan 注册层四通道改造——`update:steps` 只写本地镜像（零信封零网络来回）；confirm/retry 终态按镜像 dirty 位全量携带 steps 并如实上报 `meta.editedFields`（未编辑时与现状逐字节一致）；cancel 不变。runtime 增 `actionTransport` 注入缝（宿主接管提交通道，零 fetch；本地预校验/在途去重/乐观更新照常）——无后端宿主与 playground 演示的注入点，与 console CardRenderer 的 onSubmitAction prop 注入同一条设计硬边界。**样式修正**：`VaAgentRenderer.css` 根节点补 `padding: 14px 16px`——此前卡片内容（标题/步骤行/按钮）直接贴着状态边框渲染，自绘框组件（审批卡）也缺外圈空气；经 VaAgentRenderer 渲染的所有 agent 卡（playground/VaAgentChat 宿主/registry 分发）视觉更新。playground hooks 演示页新增 ui_preview_slider（L0 + view-only 拖滑块本地即时估算，零回传样板）与协作计划场景（actionTransport 信封日志面板即网络请求台账）。
- b757462: 新增 4 个 view-only 探针场景卡进内置 `defaultSceneComponents`（本地优先交互样板，docs/design/local-first-interactions.md §6；验证纯展示组件的注册使用）：
  
  - `ui_preview_slider`（滑块本地估算费用）/ `ui_preview_segment`（分段切换数据视图）/ `ui_preview_toggle`（开关效果预览）/ `ui_preview_sort`（列表本地重排）。
  - 全部声明 `interaction: { level: "L0", local: "view-only" }`——纯展示交互样板：交互只在客户端本地裁决、零回传；`deferrable` 语义随 interaction 声明为 false（L0 无挂起路径，行为不受影响）。
  - **模型可见文本变更**：默认部署的工具词汇表新增上述 4 个工具的 name/description/schema（约 300-400 token 常驻）——不需要该词汇面的部署可用 `builtInTools` 裁剪（场景卡派生工具可裁）。
  - 视觉组件由宿主注册（workbench-ui `previewProbeCards` / playground 演示页）；未注册视觉的宿主走既有 fallback 卡。
- b757462: 工具描述展示层 i18n（设置弹窗 → Tools tab 缺口补齐）：
  
  - `/api/tools` 按 `Accept-Language` 返回工具描述：命中 en 且目录已迁移时返回英文，否则原文（zh 原文同时是模型词汇表单一事实来源，**模型侧零变化**）。未迁移工具（MCP/自定义等外部描述）两态都回原文。
  - 内置 32 个第一方工具描述全量双语化：zh 镜像入 `s.tools.<name>.description` 目录（与定义处逐字一致，漂移由新增守卫测试 `tool-descriptions.test.ts` 钉住）+ EN 译文入 en-US 目录。
  - 配套：`@vuagent/stream-domain` client 的 `httpGet`/`httpSend` 默认挂载 `Accept-Language` 头（此前仅 config 拉取显式传——listTools 等未传导致 EN 界面下工具描述恒中文；未装配 Provider 时为空头零行为变化。stream-domain 为 private 包不随发）。
  - 已知边界：MCP 外部工具描述与用户数据（会话标题等）不随界面语言；EN 覆盖面 = 32 个第一方工具。

### Patch Changes

- Updated dependencies [b757462]
  - @vuagent/protocol@0.21.0

## 0.20.0

### Minor Changes

- 782f3ee: 文件树新增文件内容查看（只读预览）：点击右栏文件树文件 → 弹窗按格式分发渲染（markdown 复用 VaMarkdown、图片 base64 data URL 预览、文本行号等宽、二进制不回内容），文本超 512KB 截断标记，二进制/图片/超大文件提供下载兜底（attachment 直链，20MB 封顶）。安全链复用 git-file-diff 三件套（越界/NUL/软链逃逸拒绝），并独立加固 dot 段与敏感目录（.ssh/.aws/.gnupg/.vuagent）拒绝——隐藏/敏感文件不可经此端点读取。已知差异：git-file-diff（GitPanel 变更 diff）沿用其自身范围（由 git 变更列表主导），与终端同级权限。
- 8456f18: 模型输出截断诚实标记（finish_reason=length）：OpenAI 兼容与 Anthropic 双驱动解析并归一完成原因（done chunk 携带 finish: stop/length/tool_calls）。此前「length」（输出被 max_tokens/推理预算耗尽截断）与正常「stop」不可区分——推理模型在长上下文下思考预算大量消耗后只吐出少量正文即被截断，会被静默标记为自然完成（finishReason=natural），任务看似 done 实则中断。
  
  现在 length 截断会：turn 以 finishReason=truncated 诚实落库、正文追加可操作的截断说明（调大 maxTokens / 降低推理档位）、轨迹时间线记录截断告警。正常 stop 行为零变化。
  
  补充（第二刀）：SSE **静默断流**同样覆盖——流在无 `[DONE]`（OpenAI）或 `message_stop`（Anthropic）完成标记时直接关闭（代理/网关掐断长响应或 provider 侧超时的典型形态，与正常完成此前完全无法区分，一样被标成 natural），现在归为 `finish=eof` → 同样 truncated 落库 + 断流说明（重试/降档/缩上下文指引）。
- 9a045de: MCP 支持 http（Streamable HTTP）transport 与懒重连容错：
  
  - 配置新增 `type`（stdio 缺省 | http）、`url`、`headers`（静态鉴权头，如 Bearer token；明文存 mcp.json 与 env 同级）——存量配置零迁移；
  - http 走 SDK StreamableHTTPClientTransport，SSE 断流自动重连内置（500ms 起步指数退避，maxRetries 3）；
  - 懒重连容错（stdio/http 统一）：工具调用时若连接已死亡自动重连一次再执行，disabled 状态不复活，重连失败落工具错误通道；
  - console MCP 面板：连接类型选择（本地进程 / 远程 HTTP）字段联动、编辑回显、导入 JSON 支持 http 形态、列表行展示服务地址；
  - serverBriefs 握手全貌投影对 http server 自动生效（instructions 与 transport 无关）。
- 05aa6f1: MCP server 全貌注入 system prompt：连接握手时缓存 InitializeResult 的官方 instructions 字段（server 作者撰写的使用说明）与 serverInfo，经 `mcp-servers` 提示块注入模型上下文——模型开局即知各 MCP server 是谁、官方建议怎么用、命名空间工具如何配合，不再只靠零散的工具 description 猜测。仅 instructions 非空的 server 成节（不截断，完整交付）；server 级开关关闭的 server 自然不在投影中（无连接），工具级开关不影响全貌注入（instructions 描述 server 整体，与个别工具启停正交）。

### Patch Changes

- c7db7e1: 任务计划（ui_agent_plan）终态兜底：模型收尾步忘调最后一次计划更新时，agent-loop 在轮次终态归一 running 步骤——正常完成置 done、异常/中止/截断置 error，归一有变化时即时补发计划事件（实时计划条不再停在 running），并将计划终态落库到 turn.plan（修复真实轮次刷新后计划条整体消失的缺口）。
- @vuagent/protocol@0.20.0

## 0.19.0

### Minor Changes

- 686f93a: 模型重试/降级状态实时可见 + 韧性参数可配置：
  - `agent-loop` 在模型请求退避重试（`onRetry`）与降级切换备用档案（`onFallback`）时，即时下发带 `noticeKind` 的 `traj` 事件；前端轮尾流式指示器显示具体状态（如「模型请求异常，1.4s 后重试（第 1/2 次）」），正文/思考/工具事件到达或出错时自动清除，避免终端卡渲染后静默等待看似卡死。
  - 配置中心「执行」新增 `execution.modelRequestTimeoutMs`（默认 60000，范围 5000–300000）与 `execution.modelMaxRetries`（默认 2，范围 0–5），同时透传至 OpenAI 兼容与 Anthropic 驱动。
- 7a69f95: 系统提示词对齐 DSH 缓存与工具引导实践：
  
  - 新增「工具使用引导」块：按工具真实可见性注入 `fs_read`/`fs_edit`/`glob`/`grep` 优先于 shell 命令的强指令（跨工具引用双向门控），修正 `bash_run` 中鼓励绕过工作区边界的表述，并为文件工具越界报错补充「向用户确认、勿用 bash_run 绕过」指引。
  - 自动发现并分层加载项目指令文件：全局数据目录 `~/.vuagent/AGENTS.md` + 按 `.git` 定位项目根逐层加载 `AGENTS.md` / `CLAUDE.md`（含 `.local.md` 覆盖与 32KB 预算截断），新增 `prompt.includeInstructionFiles` / `prompt.instructionFilesMaxBytes` 配置。
  - 静态 System Prompt 与动态运行时上下文分离：时间戳、权限模式与 Bash 沙箱策略作为独立 `system` 快照注入，保持静态前缀跨轮字节稳定以命中 Prompt Cache；新增 `prompt.includeRuntimeContext` 回退开关。
  - 统一 code-unit 工具名排序比较器，沙箱拒绝（`sandboxRefused: true`）附带模型可执行的 `hint` 指引。
  - 内部将系统提示块组装提炼为轻量 `PromptSectionRegistry`（显式 order 排序、重复 id 校验）。
  - 修复评审发现的问题：checkpoint 续跑过滤旧 system 快照；项目指令文件增加 realpath 边界校验（防软链读取工作区外密钥）与限量读取；`AnthropicDriver` 归一化尾部 `/v1`，避免拼出 `/v1/v1/messages`。
- f26906f: 统一引擎卡片投影与动态 UI 卡渲染：
  
  - `@vuagent/protocol` 新增 `card-projectors.ts`：`registerToolProjector` / `projectToolCard` 纯函数注册表，内置 `bash_run → ui_terminal_log` 与 `fs_edit → ui_code_diff`，支持宿主为自定义工具（如 `ui_deploy_status`）注册投影器。
  - `@vuagent/ui` 默认注册表新增 `ui_terminal_log` 组件适配器（含结构化字段→本地化状态行/输出组装与旧 `{title, lines}` 兼容）。
  - 服务端执行器与前端 reducer 共用同一投影器，产出卡片统一为 `type: "ui"`；`bash_run` 成功时仅保留终端卡（单卡治理），失败/沙箱拒绝时保留调用链卡供展开诊断。
  - `CardRenderer.vue` 移除冗余的 `diff`/`terminal`/`metric` 硬编码分支，旧 checkpoint 中的这三类卡片经只读兼容映射走同一 `AgentUIRegistry` 渲染，宿主覆盖内置组件时新旧卡片一并生效。

### Patch Changes

- 4799034: 强化工作区文件树（`GET /api/workspaces/:id/files`）过滤：所有以 `.` 开头的目录一律隐藏；新增零依赖 `.gitignore` 解析匹配（支持通配符、`**`、根锚定、目录后缀 `/`、`!` 取反与子目录嵌套规则），被忽略的文件与目录在占用节点上限前剪枝，避免大目录挤占正常源码展示配额。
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
- 70f3e29: 任务计划卡（ui_agent_plan）更新纪律：开始执行前声明步骤清单，每完成一步立即重发更新状态（done/running 推进、单一 running、失败置 error），不再攒到全部完成才一次性刷新；collaborative 协作模式下避免频繁全量重发覆盖用户编辑。
- f57cf2f: 移除模型温度（temperature）配置：
  - 新建/编辑模型不再展示温度滑块，也不再有默认 `0.2`——请求不带 `temperature`，由各模型使用官方默认采样参数（部分推理模型如 Kimi K3 固定温度，传入其他值会报错）；
  - 供应商默认参数不再预填 `temperature`；无档案时的服务端兜底档案同样不再携带默认温度。
- Updated dependencies [a18593b]
- Updated dependencies [3440562]
- Updated dependencies [686f93a]
- Updated dependencies [f26906f]
  - @vuagent/protocol@0.19.0

## 0.18.2

### Patch Changes

- b7db7cd: 系统提示词运行环境块补 cwd 显式披露：新增「命令执行目录: <工作区根>（bash_run 在此目录启动命令，无需在命令前手动 cd）」一行，对齐 Codex ## Environment / Claude Code <env> 的 Working directory 行。此前环境块未披露命令执行目录（实现与头部注释漂移），模型只能从 bash_run 工具描述间接推断 cwd，会回落到「每条命令先 cd 到绝对路径」的防御性习惯（每次调用都是新 shell，cd 无法省略，白白拉长每条命令前缀）。bash_run 被 builtInTools 裁剪时该行保留但不出现工具名（词汇表级消失纪律）。golden 快照按预期更新。
- ae6d28f: seatbelt probe 失败诊断修复：旧实现 `e.stderr ?? e.message ?? …` 在 stderr 为【空字符串】时 `??` 短路返回空串，「内核输出」诊断行被静默丢弃，用户只能看到「不可用或嵌套」的泛化文案，无法区分真因（嵌套冲突的典型签名是 stderr 带出 `sandbox_apply: Operation not permitted` + 退出码 71，而超时/安全软件 SIGKILL 表现为空 stderr 静默退出——三者肉眼不可分）。改为非空才取的降级链 + 超时被杀（killed/signal）与退出码/错误码一并进诊断，全空时明示「无 stderr 输出（进程静默退出）」。
- 11478d6: seatbelt 沙箱 macOS 27 兼容：双形态自适应（修复 macOS 27.2 上开启沙箱后所有 bash_run 被拒）。
  
  根因（本机实证）：macOS 27.2 内核进程启动链路（ignition）在 `(deny default)` 起步的 SBPL profile 下直接 SIGABRT 子进程（stdout/stderr 全空、~14ms）——经典 deny-default 形态在新系统整体不可用，probe 失败 → bash_run 全部被拒（fail-closed）。另发现 M3 代理放行子句旧语法 `to ip "127.0.0.1:P"` 在 27.2 编译报错（要求 `localhost`）。
  
  修复：probe 先试经典 deny-default 形态（旧 macOS 字节不变），失败自动回落 **allow-deny 写隔离墙**——`(allow default)` + `(deny file-write*)` + 可写根放行（形态与 DSH 生产实现 @deepseek-ai/dsh-sandbox-local 同构，真机实证可用）；墙形态进 policy 哈希（profile 文件/墙验缓存互不串用）；墙体验证断言集随形态分流（allow-deny 验「工作区内可写 + 工作区外不可写 + env 净化」，凭据/断网断言不适用）；两种形态均不可用才合并诊断 fail-closed。语义取舍如实披露：allow-deny 形态只保证写墙，读与网络不受系统级限制（读侧由 env 净化与 fs 工具应用层围栏承担）。配套：probe 失败诊断不再吞空 stderr（`??` 短路 bug），SIGABRT/SIGKILL 等信号终止形态可归因；server README 与 docs 双语更新；macOS 27.2 真机集成测试端到端通过。
- c9d4993: 终端卡状态行标注执行环境级别（M5 审计面可见化）：bash_run 终端卡状态行从 `$ [状态: done]` 扩展为 `$ [状态: done · 执行环境: macOS 系统沙箱]`，用户扫一眼即知本次命令是否在沙箱内执行，无需翻流事件或查配置。server 持久化卡经 `s.toolStep.terminalStatusLine` + `s.toolStep.enforcement.*` 取词；客户端实时卡（stream-domain reducer）经 `console.reducer.terminalStatusLabel` + `console.reducer.enforcement.*` 取词，两端口径一致；`tool_call_result.enforcement` 缺省（旧 server）按协议注释回退 direct 呈现。非 bash_run 工具无终端卡，不受影响。
- @vuagent/protocol@0.18.2

## 0.18.1

### Patch Changes

- @vuagent/protocol@0.18.1

## 0.18.0

### Patch Changes

- Updated dependencies [b2aa616]
  - @vuagent/protocol@0.18.0

## 0.17.0

### Minor Changes

- 6fe0ae6: M1 硬底线（命令沙箱与硬底线机制规划，docs/design/sandbox-hardfloor-plan.md）：`bash_run` 危险命令与 `fs_write`/`fs_edit` 敏感路径命中时强制挂起人工审批——语义为 escalate-to-human，任何权限模式（含 auto）不可跳过，审批超时仍走既有 fail-closed deny。覆盖递归删除大盘（`rm -rf /` 等）、管道执行远程脚本（`curl | sh`、`iex (iwr …)`）、磁盘/引导破坏（`mkfs`/`dd of=/dev/…`/`Format-Volume`）、权限/账户破坏、关闭安全软件、凭据目录触碰（`~/.ssh`/`~/.aws`）与 shell rc / `.git` 写入。配套：`bash_run` 工具描述如实化（移除不成立的路径围栏承诺）、`sandbox-demo.ts` 更名 `demo-turn.ts`（澄清与沙箱机制无关）、审批卡人话警告标题与 `data.floor` 附加标记（协议非严格校验，零协议改动）。
  
  M2 macOS Seatbelt 沙箱：新增 `SandboxProvider` 抽象（`direct` 兜底 = 现状零回归）与 `SeatbeltSandboxProvider`——`sandbox-exec -f <profile>` 包装 bash 命令（macOS 自带零安装），SBPL profile 按 policy 哈希渲染落盘；三道 fail-closed 闸：probe（seatbelt 可用性 + 沙箱不可嵌套检测）→ 墙体验证（会话首个 bash 前真墙内四项断言：工作区可读/凭据目录不可读/直连外网失败/env 无密钥，按 policy 哈希缓存）→ 内核强制。墙立不起来 = 结构化拒绝（多行诊断 + `sandboxRefused` 标记），绝不降级直跑。配置中心新增 4 项（`sandboxProvider`/`sandboxNetworkProfile`/`sandboxNetworkHosts`/`sandboxExtraReadPaths`，全带 envLock，服务器级、工作区不可覆盖）；`sandboxProvider ≠ direct` 时 `bashEnvPolicy=inherit` 强制降 `safe`。CLI 新增 `vuagent sandbox status`（对齐 paths 风格）与 doctor sandbox 检查项。
  
  M3 出口 allowlist 代理：服务进程内本地 HTTP 代理（`node:http` + CONNECT 隧道，零新依赖），按 `sandboxNetworkHosts`（`host:port` 精确 / `host` 全端口 / IPv6 字面量）校验；拒绝时 403 响应体**报出主机名与放行指引**（curl/git 经 stderr 喂回模型）并写 `EGRESS_DENIED` 运维事件；allowlist 支持运行中热更新（无需重启代理/沙箱）。allowlist 档下 seatbelt wrap 自动注入 `HTTP_PROXY/HTTPS_PROXY/NO_PROXY`（三键已在 env 白名单）并在 SBPL 放行本地代理端口——走代理与不走代理的程序均被墙覆盖；Windows 无 OS 网络墙，代理为软约束（残余风险按 §6/§9 文档披露）。
  
  M5 审计与自主权阶梯：工具调用事件（`suspended` / `tool_call_result`）与审批卡新增 `enforcement`（direct / seatbelt / windows-account）与 `floor`（硬底线命中标记）字段——逐调用记录隔离强度与强制挂起原因，protocol 附加字段向后兼容。审批卡新增第三选项「本会话总是允许」：批准本次并写会话级 allowlist（`SessionEntity.approvalAllowlist`），后续同类调用免挂起；**硬底线永不进白名单**——守卫链 floor 优先于阶梯，且审批路由写前用 `evaluateHardFloor` 复判（客户端伪造 scope=session 也无效，纵深防御）；UI 对硬底线卡不渲染该入口。
- 75a1f0a: M4-W2 Windows 账户沙箱（docs/design/sandbox-hardfloor-plan.md §7）：`sandboxProvider` 新增 `windows-account` 档——`bash_run` 命令以低权隐藏本地账户（`vua_sbx`，仅 Users 组）执行，对其他用户 profile（`~/.ssh` 等）默认零 NTFS 权限，工作区经 icacls 授予 Modify、凭据目录显式 Deny。机制要点：一次性 provisioning（管理员，密码就地生成 + DPAPI 落盘 + 登录 UI 隐藏）→ ACL 同步免管理员（属主 WriteDAC）→ runner 通道 `Start-Process -Credential` 执行（执行期免管理员、密码不上命令行）→ 三道 fail-closed 闸（probe / 墙体验证 / NTFS 内核强制），墙体验证缓存含凭据目录存在位图（验证后新建目录自动补种 Deny 重验）。Windows 软网络墙补闸：allowlist 档代理未就绪 = 拒绝执行（macOS 仍有 SBPL 物理断网兜底）。配套：`vuagent sandbox status` 与 doctor 识别新档位（doctor 增 win32 沙箱检查项），enforcement 审计字段接入真值，`bashEnvPolicy=inherit` 在任一档沙箱下强制降 safe；新增 windows.yml CI（windows-latest 真机跑集成测试：建户/立墙/越界断言/变异验证，CLI Windows 冒烟一并覆盖 T19）。

### Patch Changes

- Updated dependencies [6fe0ae6]
  - @vuagent/protocol@0.17.0

## 0.16.0

### Minor Changes

- c0a3aac: 服务端 i18n（Phase 3）：用户可见错误/提示文案迁移至键目录（134 + 96 键），按请求协商语言。
  
  - 新增 `packages/server/src/locale/`（零运行时依赖），导出 `resolveServerCopy(acceptLanguage)` / `defaultServerCopy` / `ServerCopyFn`：按 Accept-Language 头协商（按标签顺序首个命中 zh/en 前缀者获胜；缺省 zh）；
  - 取词链全量可选尾参透传：chat handler → admission 准入 → `claimTurn` → `runTurn` → 工具执行 ctx，缺省回退 zh 目录（未透传路径字节级不变）；
  - `GET /api/config` 的 schema 元数据（namespace/字段 title/description/select label，96 条）按 Accept-Language 本地化（`localizeConfigSchema`），键覆盖由 `tests/config-schema-locale.test.ts` 钉死；
  - 已结构化错误响应补稳定 `code` 字段（`probe-failed` / `invalid-base-url` / `capability-rejected` / `capability-undetermined` / `model-id-required` / `provider-has-bound-models`）；既有 code 原样保留；
  - 模型侧契约文案（工具 description、schema description、语义摘要）有意不翻译——配置值契约与语言无关。
  
  zh-CN 为默认目录且与迁移前字面量逐字一致（既有 1098 项测试零改动通过）。

### Patch Changes

- @vuagent/protocol@0.16.0

## 0.15.0

### Patch Changes

- 3186a20: fix(ui): 消息流 ref 收口 / StreamAnswer content 别名 / 发布守卫升级 / sqlite 惰性加载
  
  - VaMessageStream：滚动跟随容器改函数 ref + 局部接口，避免 .d.ts
    泄露子组件 GlobalComponents（skipLibCheck:false 宿主编译报错）。
  - VaStreamAnswer：`source` 改可选并新增 `content` 别名（source
    优先），对齐 VaMarkdown 的 :content 习惯；向后兼容。
  - VaApprovalCard 标题溢出省略 + 倒计时 nowrap；VaTaskBoard 列宽
    最小值提取为 `--va-board-col-min` 组件令牌。
  - check-pack 守卫三项收紧：入口扫描覆盖全部子路径导出；sideEffects
    必须含 **/*.css 且不得标记 JS 入口（保护消费方 tree-shaking）；
    打包 .d.ts 扫描 GlobalComponents 泄露。
  - @vuagent/server：node:sqlite 惰性加载，Memory / Redis 形态不再
    打印实验性告警。
- @vuagent/protocol@0.15.0

## 0.14.0

### Minor Changes

- bb3e154: feat(server): builtInTools 注册裁剪——bootstrap 级部署形态工具面
  
  `ServerOptions.builtInTools: { include?, exclude? }`：部署形态决定内置工具面。
  裁掉的内置工具不进 registry、不进系统提示词工具目录（省 token 且模型不会尝试
  调用）、/api/tools 不可见、运行期 PATCH 404。
  
  - include 缺省全量（不传零差异）；include/exclude 互斥（同给启动报错）；include
    空数组同样报错（显式传入不得静默回退缺省）；未知名 fail-fast（报错附可裁清单——
    CoreSystemTools/bash_run/glob/grep/web_fetch/web_search/skill/finish_task/
    context.*/tool_search + AllBuiltinTools(ui_* 契约) + 默认场景组件）。
    注意：可裁清单在注册过程中收集——**条件注册的缺席者不在列**（如未配置搜索 key
    时的 web_search），此时 include/exclude 写 web_search 会按未知名 fail-fast 报错
    （报错清单自洽，指引改配置而非静默忽略）
  - 作用域 = 内置系统工具 + 内置 ui_* 契约工具；customTools / customUIComponents /
    MCP 为宿主自有面，不受影响
  - 与运行期启停（toolConfigRepo/PATCH）正交：那层管「注册但禁用」，本层管「存在」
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

### Patch Changes

- Updated dependencies [79a3a56]
- Updated dependencies [1e43792]
  - @vuagent/protocol@0.14.0

## 0.13.0

### Patch Changes

- @vuagent/protocol@0.13.0

## 0.12.1

### Patch Changes

- @vuagent/protocol@0.12.1

## 0.12.0

### Minor Changes

- 078486b: 上下文审视面（Context Inspector）：回答「当前会话的上下文里到底装了什么」
  
  Console 主区新增第三个视图 tab（对话 · 轨迹 · 上下文），宽幅呈现水位带 + 分区清单 + 主从详情。
  
  新组件 `VaContextView`（Agent-Ops）：
  
  - 水位带复用 `VaContextWindow`（分段格 + 压缩入口），头部补剩余 / 预算占比 / 采样滞后 / 口径漂移提示；
  - 四组清单：系统提示（逐块：身份 / 环境 / 权限 / 纪律 / UI 交互 / 技能目录 / 延迟工具 / 参考源 /
    完成协议 / 上下文自管 / 工作区·会话·用户指令，未注入块标「已关闭/未使用」并说明原因）、
    工具定义（已下发 schema 逐个计 token，延迟候选标「仅目录可见」且不计入合计）、
    历史轮次（块口径与模型 `context_status` 同源：形态 / tokens / 预览 / 已归档 / 已压缩）、
    其他（图片占位、归档库存、压缩摘要，均作指路信息不重复计数）；
  - 首屏行预算：超过 12 行时折叠成「目录」，一屏看到四组占比，配合「展开全部/折叠全部」；
  - 主从详情按需拉正文（系统提示原文 / 工具 schema JSON / 轮次消息原文），支持复制与「在轨迹中定位」；
  - 右栏空态直接列「最占空间」前 5 项，回答「谁在吃窗口」；键盘树内漫游（↑↓←→）、`prefers-reduced-motion` 降级。
  
  服务端（只读、无副作用）：
  
  - `GET /api/sessions/:id/context`：从最近 checkpoint 快照重建（取数口径与压缩端点同源），
    返回 capacity/budget/used/remaining、三段 parts、四组清单、`samplingStep`（执行中如实标注滞后）
    与 `systemDrift`（清单按当前配置组装 vs 快照当时注入，显著不一致时上报，不让数字对不上账）；
  - `GET /api/sessions/:id/context/items/:itemId`：明细正文按需拉（上限 256KB，超出标截断）；
  - `GET /api/sessions/:id/context/system-prompt`：完整系统提示（「复制完整系统提示」的单一取数口，
    与模型收到的字节一致）。
  
  重构（行为不变，逐字节等价由 golden 测试与既有 1087 条服务端用例钉住）：
  
  - `buildSystemPrompt` 拆出 `buildSystemPromptBlocks`：块化是审视面的唯一事实源，
    `buildSystemPrompt` 只做「滤空 + 双换行 join」；
  - `LiveContextHandle.listBlocks` 的划分逻辑抽为纯函数 `listTurnBlocks`（`context-blocks.ts`），
    模型 `context_status` 与审视面共用，杜绝两处口径分叉；
  - 工具曝光度（finish_task/context.*/只读隐藏 + 延迟加载决策）抽为 `tool-exposure.ts`，
    agent-loop 与审视面同源，避免「视图报的工具 ≠ 实际下发的工具」；
  - 上下文策略（终结协议 / 自管模式 / 预算比例及其钳制）抽为 `context-policy.ts`，
    agent-loop 与审视面共用一份——预算条不再靠「手抄同源」；
  - 事实组装抽为 `context-material.ts`（`createContextMaterialBuilder`）+ `context-snapshot.ts`：
    按「env / promptView / snapshot」三级取数，明细端点不再为看一个提示词块去读整份历史
    （实测 220–480ms → 70ms），`server.ts` 仅 +49 行（构造器 + 3 个薄路由）。
  
  已知边界（已在设计文档与界面注明）：分段/块均为本地分词估算（主数字优先取服务端上报）；
  执行中的清单读到的是最近 checkpoint（滞后经 `samplingStep` 标注）；新会话无快照时给空态，
  「下一轮将携带什么」的 dry-run 预览留待后续。

### Patch Changes

- 4e33e7a: 环境块时间按**传入时区**换算，不再随进程时区漂移
  
  `formatLocalTime` 旧实现用进程本地时间取年月日时分秒、却打印 `env.timezone` 的时区名。
  宿主正常配置下两者一致（`collectRuntimeEnv` 的 timezone 就取自进程 TZ），但容器 TZ 与
  业务时区不同、或测试注入固定时区时，会输出「UTC 的小时 + Asia/Shanghai 的标签」——
  等于给模型一条自相矛盾的时间；同时让 `buildSystemPrompt` 的 golden 快照绑上机器时区
  （CI=UTC 下 11:56:42 变 03:56:42，导致 0.12.0 版本 PR 的 CI 失败）。
  
  改为 `Intl.DateTimeFormat(timeZone)` 按目标时区取时间与偏移（`longOffset` 的
  "GMT+08:00" 归一为 "UTC+8"，午夜 24 归 00）；时区不可解析时回退进程本地时间且不抛错，
  不打断一轮对话。新增两条回归：同一时刻在 Asia/Shanghai 恒为 11:56:42（与进程 TZ 无关）、
  非法时区名不抛错。系统提示其余字节不变。
- @vuagent/protocol@0.12.0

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
- 3201bd7: 工作区 Git 状态与交互终端（控制台右栏新 tab 的服务端能力）
  
  - `GET /api/workspaces/:id/git-status`（只读）：`git status --porcelain=v1 -b`
    解析为分支 + ahead/behind + 变更条目（M/A/D/?? 映射，T/R/C 近似归 modified），
    条目上限 500；git 缺失 / 非仓库 / 超时优雅降级 `supported:false`；
    固定 argv 无注入面，`core.quotepath=false` 保证非 ASCII 路径原样输出。
  - `GET /api/workspaces/:id/git-file-diff?path=`（只读）：单文件 HEAD vs 工作区
    双版本文本（untracked 旧版空 / deleted 新版空），相对路径越界/NUL 校验，
    512KB 上限 + NUL 嗅探标记 `binary:true`；供 Git tab 点击变更文件的 diff 弹窗。
  - 工作区终端（node-pty + SSE）：
    - `POST /api/workspaces/:id/terminal`（shell/argv 固定，cwd 锁定 rootPath，
      最小环境集不透传进程环境，全局上限 4 个 → 409）；
    - `GET /api/terminals/:id/output`（SSE：环形缓冲回放先行 + 实况 base64 数据帧
      + `event:exit` 带退出码 + 15s 心跳）；
    - `POST /api/terminals/:id/input`（≤8192 字符校验）、
      `POST /api/terminals/:id/resize`（2..500/2..200 钳制）、
      `DELETE /api/terminals/:id`；宿主 `close()` 统一回收子进程树。
  - 依赖：`node-pty` pin **1.2.0-beta.12**——1.1.0（latest）tarball 的 darwin
    `spawn-helper` 缺执行位且在 macOS 26/27 上崩溃（上游 #850/#919，修复仅发了
    beta 通道）；beta.12 tarball 已验证含正确权限的 helper。

### Patch Changes

- 9af683f: 工作区文件树忽略目录补 `.pnpm-store`
  
  pnpm 在工作区内落 content-addressable store（`workspace-file:.pnpm-store`）时，
  文件树接口此前只过滤 `node_modules`，store 的海量内容寻址文件会占满
  `DEFAULT_MAX_NODES`（2000）上限并把正常源码挤出截断边界。现与 `node_modules`
  同级加入 `IGNORED_DIRS`。
- Updated dependencies [998f4ec]
  - @vuagent/protocol@0.11.0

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

### Patch Changes

- Updated dependencies [89c1091]
  - @vuagent/protocol@0.10.0

## 0.9.0

### Minor Changes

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

### Patch Changes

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
- Updated dependencies [0f18245]
- Updated dependencies [270d5a2]
  - @vuagent/protocol@0.9.0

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

### Patch Changes

- eb3bc5a: 修复「点新建工作区却让我手打路径」的两个根因：
  
  1. **取消被当成失败**：原生框点取消时 osascript 以 `用户已取消 (-128)` 非零退出，旧实现一律回 500，前端于是「降级」成手动输入路径。现在接口区分三态——`200 {cancelled:true}`（静默）、`201 workspace`（选中）、`503 PICKER_UNAVAILABLE`（带可执行 hint：装 zenity / 从图形终端启动）、`409 PICKER_BUSY`（已有一个框在等，不叠框）；原生框改用 execFile 传参（免 shell 引号问题）并有 10 分钟上限。
  2. **自托管 console 的写请求全部 403**（更严重）：Origin 白名单只有 dev 端口（5173/4173/6991/6995），而 CLI 把 console 托管在 `127.0.0.1:6880`，浏览器对 POST/PATCH/DELETE 会带 `Origin: http://127.0.0.1:6880` → 新建工作区/新建会话/发消息/审批全部被拒（GET 无 Origin 所以列表能看，容易误判「后端正常」）。现在放行「Origin 的 host == 请求 Host 且为回环地址」的同源请求；DNS rebinding 仍被挡（攻击者域名重绑时 Host/Origin 同为该域名，非回环）。
- Updated dependencies [180d4bf]
  - @vuagent/protocol@0.8.0

## 0.7.1

### Patch Changes

- @vuagent/protocol@0.7.1

## 0.7.0

### Patch Changes

- @vuagent/protocol@0.7.0

## 0.7.0-next.0

### Patch Changes

- @vuagent/protocol@0.7.0-next.0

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

### Patch Changes

- Updated dependencies [82a35fd]
  - @vuagent/protocol@0.6.0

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

### Patch Changes

- Updated dependencies
  - @vuagent/protocol@0.5.0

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

### Patch Changes

- Updated dependencies [596f461]
  - @vuagent/protocol@0.4.0

## 0.3.0

### Minor Changes

- ee5e855: 协议契约成熟化（TASK-053~056）：HarnessStreamEvent TypeBox 运行时化（schema 唯一事实来源 + validateHarnessStreamEvent）；新增 turn_start/aborted 控制事件与全事件 seq 寻址；7 个系统工具入参 schema 收口（AllToolSchemas 全量聚合 + VuagentAllToolName）；UiComponentRenderResult.component 收口为 VuagentToolName 联合类型；子路径导出 ./stream ./tools ./system-tools ./lifecycle；README（消费矩阵/变更纪律/校验语义约定）。

### Patch Changes

- Updated dependencies [ee5e855]
- Updated dependencies [135f11e]
- Updated dependencies [135f11e]
  - @vuagent/protocol@0.3.0
