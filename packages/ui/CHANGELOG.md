# @vuagent/ui

## 0.24.0

### Minor Changes

- bcb7cd0: 审批收件箱条目标明归属「工作区-会话」（跨会话面板消歧义）：
  
  - **@vuagent/ui**：`Decision` 增可选 `source` 字段——VaDecisionInbox 将来源渲染为**独占一行、与标题/详情左对齐**的中性软 chip（折叠态内联在单行标题后），`fit-content` 贴内容 + 超宽省略；缺省不渲染，纯增可选字段，既有宿主零影响。
  - **@vuagent/console**：审批收件箱（跨会话轮询 `/api/action/suspended`）为每条挂起标注来源——server 数据本就携带 `sessionId`（`SuspendedActionInfo`），此前 UI 丢弃未用，用户误以为所有条目都属于当前会话。`mapSuspendedToDecisions` 增 `sessionTitleOf` 解析器参数，Console 组装「工作区名-会话名」（会话无归属工作区时退会话名，会话已删回退 id 前 8 位），L1 决策与 L2/L3 指引条目统一携带。
- 8abc0ff: 多主题前置收敛（4 主题换肤准备，圆角档位 + accent 换肤不变式）：
  
  - **补圆角刻度缺口**：新增 `--va-radius-2xs`(2px) / `--va-radius-xs`(4px)——此前 2-5px 无档可依，组件只能裸写字面值。全仓 **83 处**字面圆角就近吸附至令牌（数据点/细杆/装饰 → 2xs，交互控件 → xs，6px→xs，12px→m；`0` 直角与 `50%` 圆形是几何意图不令牌化），亮暗渲染不变（吸附差 ≤2px）。
  - **新增 accent 派生令牌**：`--va-accent-border`（accent 面 hairline，此前 VaEmptyHero 引用了未定义令牌恒走 fallback）、`--va-shadow-accent` / `--va-shadow-accent-hover`（accent 染色投影，原 VaEmptyHero 两条 Calm 橙字面阴影收敛为令牌，暗色随 accent 派生）。VaEmptyHero 徽标阴影随之令牌化。
  - **console.css 审批徽章令牌化**：`.va-settings__approval-badge` 原浅橙三件套字面（#fff7ed/#c2410c/#ffedd5）暗色下不翻转，改为 accent-soft / accent / accent-border 三令牌（亮色近似原值，暗色翻转为深底浅字）。
  - **tokens:check 新增两条门禁**：① 圆角字面量——border-radius 系长度必须经 `--va-radius-*`（var/calc 派生）给出，豁免 0/百分数/var fallback；② accent 家族字面色——accent 系令牌色值禁止在 var() fallback 之外出现，令牌定义文件与深色锁定面（终端 ANSI 色板）豁免。两规则均 fail-closed，行号经 lineAtRaw 精确回映射。
  - **审计纠错**：VaTerminalLog 的 `#e8925e` 非泄漏——该组件是深色锁定面（终端惯例深底，ANSI 色板按深底校准），已以注释 + 门禁豁免显式化。
  
  新增 7 例单测（圆角字面量命中/豁免/注释不误报、accent 字面色命中/fallback 豁免/大小写归一）。
- 17e5f78: Console 多主题上线（模式 × 主题两维正交，设置弹窗「外观」页切换）：
  
  - **主题（skin）= 完整视觉性格**：新增 4 主题——Calm 暖纸墨橙（默认 = tokens.css 现值）、Porcelain 冷白瓷蓝（玻璃拟态 + 瓷蓝 accent）、Ink 报纸黑白（直角微圆 2/2/3、边框代阴影、accent 墨色亮暗反转——单色系压力测试）、Sakura 奶油粉（大圆角 12/16/22、宽幅软影、低饱和玫瑰）。每主题覆盖 L1 性格令牌（色板/圆角档/阴影与边框/光影氛围/stage/glass），与亮/暗模式自由组合；刻意不覆盖间距/字号/动效/状态色（密度、排版与语义可辨识性是另外的轴）。
  - **`@vuagent/ui/skins.css`**：皮肤令牌覆盖层（选择器方案见文件头注释——亮覆盖 (0,3,0) 仅亮模式命中、暗覆盖 (0,2,0) 压过 tokens 暗块，且**不锚 html**，任意子树可挂 `data-skin` + `data-theme` 做活体预览）。Calm 不写 `data-skin` 属性（tokens.css 即 Calm，默认 DOM 与历史一致）。exports 新增 `./skins.css`；registry `tokens` 条目补 `va-skins.css`。
  - **`SKINS` 元数据导出**（id + 亮暗 accent/bg 色板）：宿主渲染主题选择器用；`packages/ui/tests/skins-metadata.test.ts` 守卫其与 skins.css 逐字同步，并校验每皮肤块的性格令牌完整性。
  - **`useTheme` 扩展主题维**：`skin` + `setSkin`（storage `vuagent:skin`、白名单校验、坏值回退 calm），apply 写/删 `data-skin` 属性；`theme-color` meta 跟随 skin × mode 的 accent。两宿主壳 index.html FOUC 内联脚本同步扩展（守卫测试锁逐字一致；calm 不写属性）。
  - **设置弹窗「外观」tab**（models 之后第 2 位）：模式三态分段（VaSegmentedControl 复用）+ SKINS 表驱动主题卡网格；卡片活体预览 = 容器挂 `data-skin`/`data-theme` 令牌级联真实换肤，零贴图。外观页样式全部走 `--va-*` 令牌（圆角/accent 门禁同样管辖）。SettingsModal 外壳零改动（TASK-017 插槽分发设计验证通过）。
  - **i18n 双语**：`console.settings.appearance.*`（模式/主题标题、四主题名称与性格一句话、色板亮暗标签）。
  - **评审顺手修（同一健康度主题）**：①外观域样式拆分独立 `styles/appearance.css`（console.css 3300+ 行按域拆分第一步，经 Console.vue 入口聚合进产物，`check:console-css` 按聚合产物校验不受影响）；②设置弹窗左导航补滚动链（`min-height:0 + overflow-y:auto`，10 个 tab 超弹窗高度时不再被截断）；③主题卡选中徽标移入卡内右上角；④裸按钮 focus-visible 令牌化补齐 6 类（侧栏 icon-btn / 设置 switch / 设置 nav-item / ws-guide-btn / seat-btn / btn-add-profile，此前键盘聚焦落浏览器默认蓝环）；⑤删除全仓无引用死样式 `.va-console__rollback-btn` / `.va-console__thought-toggle-btn`；⑥`InteractionPanel` 语言分段 options 改 computed（setup 期快照在 locale 切换后过期，与 AppearancePanel 同款修复）。
  
  主题候选色值与对比度（accent-contrast ≥ 4.5:1）来自 2026-12 设计稿定稿（claude-design 画布《Vuagent Console 四主题》）。
- 026edd0: VaSessionTree 两处体验优化：
  
  - **工作区分组默认折叠态**（collapsible 模式）：无会话的空工作区组默认**收起**（有会话的组保持默认展开），空组获得首个会话（如组头「＋」新建）时自动展开一次；手动折叠不再被 props 刷新强制展开（此前任何工作区列表变更都会重置为全展开）。平铺模式（collapsible=false）行为不变。
  - **「特使活跃」徽标视觉降噪**：硬描边紫药丸（游离于主题外的冷色裸值）改为**主题中性软药丸**（`--va-bg-subtle` 底 + `--va-ink-2` 字，明暗主题自动适配）+ 内嵌绿色呼吸点表达「存活」（`--va-success`，与 running 琥珀点同节奏、`prefers-reduced-motion` 同步降级）。层级语义：中性软药丸=环境状态、红描边=需处理、琥珀点=运行中；playground session-tree demo 补充特使活跃样例。
  
  新增 4 例默认折叠态回归测试。

### Patch Changes

- Updated dependencies [3105d5d]
  - @vuagent/protocol@0.24.0

## 0.23.1

### Patch Changes

- @vuagent/protocol@0.23.1

## 0.23.0

### Minor Changes

- 1efa067: **统一订阅架构 + 观测面与样式**（私有包 @vuagent/stream-domain / @vuagent/console-app
  不参与 changesets 版本管理，版本随 workspace 依赖自动跟随，改动随本批次入库）
  
  - stream-domain：聊天 = 会话实时视图（打开即挂持久 GET 流，POST 仅发起）；stop 不再杀死订阅（区分 detach/stop）；turn_start 按 turnId 重放去重；卸载 onScopeDispose 兜底；`isRunning`/`envoyAlive` 双真值；
  - console：特使页签实时详情（事件流触发器，监听 `turn_end`/终态报告行——`turn_finish` 是 ops 遥测平面名字）、EnvoyReplayDialog 完整执行回放弹窗、侧栏「特使活跃」徽标、无选中自动选中第一个；
  - ui：流式指示器/思考框/中止徽标紧凑化样式；`sessionTree.envoyAlive` 文案（特使活跃）。

### Patch Changes

- Updated dependencies [1efa067]
  - @vuagent/protocol@0.23.0

## 0.22.0

### Minor Changes

- c734973: 会话树搜索过滤优化：搜索关键词下**无匹配会话的工作区分组整体隐藏**（此前渲染组头 + 「无匹配会话」占位，多工作区时噪音大）；全无命中直接落搜索空态文案。非搜索态行为不变（全部组保留——组头承载建会话/删工作区入口）。清理因此不可达的孤儿键 `sessionTree.noMatchInGroup`（zh/en parity 同步），新增 3 例搜索过滤行为回归测试。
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

- b757462: 本地优先交互（local-first interactions）——纯展示交互与编辑增量留在客户端，终态一次回传（设计：docs/design/local-first-interactions.md；用户反馈：拖滑块看效果这类纯展示交互不该一个来回）：
  
  - **protocol**：`UIComponentInteraction` 增 `local?: "view-only" | "edits-until-submit"` 正交声明（不进模型上下文，0 token）——view-only 仅合法于 L0（纯展示交互正名，永不出口）；edits-until-submit 仅合法于 L3（编辑增量本地累积、submit 一次全量）；`assertValidInteraction` 定义期把关组合（view-only⟺L0 / edits-until-submit⟺L3 / 互斥 / 拼写防护）。
  - **server**：`ui_agent_plan` 声明 flip 为 `edits-until-submit`——该组件 patch 通道关闭，收到 patch 返回 422 `PATCH_LOCAL_MODE`（声明层拒绝，优先于挂起态诊断；落账后经 prior 恢复 toolName 同样命中）。未声明 local 的 L3 组件 patch 暂存语义（PatchStash/合并/幂等重放/多副本 409）不变。**模型可见文本变更**：① ui_agent_plan 工具描述协作纪律句由「避免频繁全量重发（patch 时代口径）」改为「挂起等待用户编辑/确认，不要轮询或重复调用」；② 「UI 交互结果说明」L3 句由「返回值是合并用户增量编辑后的输入数据」改为「返回值是用户编辑后的输入数据」——editedFields 保真后，编辑过步骤的计划摘要将如实含「步骤为用户亲自修改」口径（修复 patch 时代编辑信号丢失）。
  - **ui**：agent_plan 注册层四通道改造——`update:steps` 只写本地镜像（零信封零网络来回）；confirm/retry 终态按镜像 dirty 位全量携带 steps 并如实上报 `meta.editedFields`（未编辑时与现状逐字节一致）；cancel 不变。runtime 增 `actionTransport` 注入缝（宿主接管提交通道，零 fetch；本地预校验/在途去重/乐观更新照常）——无后端宿主与 playground 演示的注入点，与 console CardRenderer 的 onSubmitAction prop 注入同一条设计硬边界。**样式修正**：`VaAgentRenderer.css` 根节点补 `padding: 14px 16px`——此前卡片内容（标题/步骤行/按钮）直接贴着状态边框渲染，自绘框组件（审批卡）也缺外圈空气；经 VaAgentRenderer 渲染的所有 agent 卡（playground/VaAgentChat 宿主/registry 分发）视觉更新。playground hooks 演示页新增 ui_preview_slider（L0 + view-only 拖滑块本地即时估算，零回传样板）与协作计划场景（actionTransport 信封日志面板即网络请求台账）。

### Patch Changes

- Updated dependencies [b757462]
  - @vuagent/protocol@0.21.0

## 0.20.0

### Patch Changes

- @vuagent/protocol@0.20.0

## 0.19.0

### Minor Changes

- 4118526: 终端执行卡（VaTerminalLog / ui_terminal_log）支持折叠：完成即收起（error 保持展开供诊断），标题栏点击/键盘切换，行数徽标常显；引擎投影的结构化卡自动启用，历史 { title, lines } 形态保持静态不折叠。
- 73727fc: 思考过程按工具边界分段交错展示：思考₁ → 工具₁ → 思考₂ 按真实时序穿插，不再全部堆在轮次开头。首段仍由顶部思考框承载，后续分段以可折叠内联框渲染（流式活跃段自动展开，完成默认收起）；块模型新增 per-message streaming 字段（多轮宿主按轮携带，runtime 未携带时回落全局契约）；宿主过程折叠口径经 hideInlineThoughtBlocks 统一——「已完成」摘要条收起时思考分段与工具卡一并隐藏。已知取舍：服务端持久化 thought 为平铺字符串，刷新后恢复顶部平铺样式（段落边界持久化留作后续增强）。
- f26906f: 统一引擎卡片投影与动态 UI 卡渲染：
  
  - `@vuagent/protocol` 新增 `card-projectors.ts`：`registerToolProjector` / `projectToolCard` 纯函数注册表，内置 `bash_run → ui_terminal_log` 与 `fs_edit → ui_code_diff`，支持宿主为自定义工具（如 `ui_deploy_status`）注册投影器。
  - `@vuagent/ui` 默认注册表新增 `ui_terminal_log` 组件适配器（含结构化字段→本地化状态行/输出组装与旧 `{title, lines}` 兼容）。
  - 服务端执行器与前端 reducer 共用同一投影器，产出卡片统一为 `type: "ui"`；`bash_run` 成功时仅保留终端卡（单卡治理），失败/沙箱拒绝时保留调用链卡供展开诊断。
  - `CardRenderer.vue` 移除冗余的 `diff`/`terminal`/`metric` 硬编码分支，旧 checkpoint 中的这三类卡片经只读兼容映射走同一 `AgentUIRegistry` 渲染，宿主覆盖内置组件时新旧卡片一并生效。

### Patch Changes

- 686f93a: 模型重试/降级状态实时可见 + 韧性参数可配置：
  - `agent-loop` 在模型请求退避重试（`onRetry`）与降级切换备用档案（`onFallback`）时，即时下发带 `noticeKind` 的 `traj` 事件；前端轮尾流式指示器显示具体状态（如「模型请求异常，1.4s 后重试（第 1/2 次）」），正文/思考/工具事件到达或出错时自动清除，避免终端卡渲染后静默等待看似卡死。
  - 配置中心「执行」新增 `execution.modelRequestTimeoutMs`（默认 60000，范围 5000–300000）与 `execution.modelMaxRetries`（默认 2，范围 0–5），同时透传至 OpenAI 兼容与 Anthropic 驱动。
- Updated dependencies [a18593b]
- Updated dependencies [3440562]
- Updated dependencies [686f93a]
- Updated dependencies [f26906f]
  - @vuagent/protocol@0.19.0

## 0.18.2

### Patch Changes

- @vuagent/protocol@0.18.2

## 0.18.1

### Patch Changes

- 修复 0.18.0 的发布缺陷：`dist/types/runtime/{sse,useDeltaBuffer}.d.ts` 仍用 re-export 指向 private 包 `@vuagent/stream-domain`，消费者 typecheck 撞 TS2307（`Cannot find module '@vuagent/stream-domain/stream/sse'`）。改为薄委托包装——d.ts 生成本地签名（类型自 `@vuagent/protocol`）、产物自包含，JS 侧仍由打包内联同一实现（单轨共享不变）。同时给 `check-pack` 加发布前红线：任何发布产物（d.ts/js）引用 private 工作区包即失败。
- @vuagent/protocol@0.18.1

## 0.18.0

### Patch Changes

- b2aa616: protocol 新增流消费件类型契约（SSEParseResult / SSEConsumeOptions / SSEConsumeResult / DeltaBuffer*），ui 的 sse 与 useDeltaBuffer 改为从其引用类型（实现仍在 ui 内联，导出面不变）——console 能力下沉 P1 的类型真源归位，消除 ui 已发布类型面对 private 包的悬空引用。
- Updated dependencies [b2aa616]
  - @vuagent/protocol@0.18.0

## 0.17.0

### Minor Changes

- 6fe0ae6: M1 硬底线（命令沙箱与硬底线机制规划，docs/design/sandbox-hardfloor-plan.md）：`bash_run` 危险命令与 `fs_write`/`fs_edit` 敏感路径命中时强制挂起人工审批——语义为 escalate-to-human，任何权限模式（含 auto）不可跳过，审批超时仍走既有 fail-closed deny。覆盖递归删除大盘（`rm -rf /` 等）、管道执行远程脚本（`curl | sh`、`iex (iwr …)`）、磁盘/引导破坏（`mkfs`/`dd of=/dev/…`/`Format-Volume`）、权限/账户破坏、关闭安全软件、凭据目录触碰（`~/.ssh`/`~/.aws`）与 shell rc / `.git` 写入。配套：`bash_run` 工具描述如实化（移除不成立的路径围栏承诺）、`sandbox-demo.ts` 更名 `demo-turn.ts`（澄清与沙箱机制无关）、审批卡人话警告标题与 `data.floor` 附加标记（协议非严格校验，零协议改动）。
  
  M2 macOS Seatbelt 沙箱：新增 `SandboxProvider` 抽象（`direct` 兜底 = 现状零回归）与 `SeatbeltSandboxProvider`——`sandbox-exec -f <profile>` 包装 bash 命令（macOS 自带零安装），SBPL profile 按 policy 哈希渲染落盘；三道 fail-closed 闸：probe（seatbelt 可用性 + 沙箱不可嵌套检测）→ 墙体验证（会话首个 bash 前真墙内四项断言：工作区可读/凭据目录不可读/直连外网失败/env 无密钥，按 policy 哈希缓存）→ 内核强制。墙立不起来 = 结构化拒绝（多行诊断 + `sandboxRefused` 标记），绝不降级直跑。配置中心新增 4 项（`sandboxProvider`/`sandboxNetworkProfile`/`sandboxNetworkHosts`/`sandboxExtraReadPaths`，全带 envLock，服务器级、工作区不可覆盖）；`sandboxProvider ≠ direct` 时 `bashEnvPolicy=inherit` 强制降 `safe`。CLI 新增 `vuagent sandbox status`（对齐 paths 风格）与 doctor sandbox 检查项。
  
  M3 出口 allowlist 代理：服务进程内本地 HTTP 代理（`node:http` + CONNECT 隧道，零新依赖），按 `sandboxNetworkHosts`（`host:port` 精确 / `host` 全端口 / IPv6 字面量）校验；拒绝时 403 响应体**报出主机名与放行指引**（curl/git 经 stderr 喂回模型）并写 `EGRESS_DENIED` 运维事件；allowlist 支持运行中热更新（无需重启代理/沙箱）。allowlist 档下 seatbelt wrap 自动注入 `HTTP_PROXY/HTTPS_PROXY/NO_PROXY`（三键已在 env 白名单）并在 SBPL 放行本地代理端口——走代理与不走代理的程序均被墙覆盖；Windows 无 OS 网络墙，代理为软约束（残余风险按 §6/§9 文档披露）。
  
  M5 审计与自主权阶梯：工具调用事件（`suspended` / `tool_call_result`）与审批卡新增 `enforcement`（direct / seatbelt / windows-account）与 `floor`（硬底线命中标记）字段——逐调用记录隔离强度与强制挂起原因，protocol 附加字段向后兼容。审批卡新增第三选项「本会话总是允许」：批准本次并写会话级 allowlist（`SessionEntity.approvalAllowlist`），后续同类调用免挂起；**硬底线永不进白名单**——守卫链 floor 优先于阶梯，且审批路由写前用 `evaluateHardFloor` 复判（客户端伪造 scope=session 也无效，纵深防御）；UI 对硬底线卡不渲染该入口。

## 0.16.0

### Minor Changes

- a73f3d3: 组件库 i18n 基建：新增零依赖文案目录机制（zh-CN 默认 / en-US 内置），全部用户可见文案改走 `useVaCopy().t(key, params)`。
  
  - 新导出：`VaLocaleProvider`（renderless Provider）、`useVaCopy`、`provideVaLocale`、`tDefault`、目录 `zhCN` / `enUS` 与类型 `VaMessageKey` / `VaMessages` / `VaMessagesOverride` / `VaCopyFn`；
  - 键目录 574 条（`组.条目` 点路径），`{name}` 命名占位符插值；缺失键回退 zh-CN 默认值，零配置开箱即中文；
  - 宿主切换英文：树根挂 `<VaLocaleProvider :messages="enUS">`（传部分键即局部覆盖，浅合并）；
  - `propAdapter` ctx 新增可选 `t`（由 `VaAgentRenderer` 透传），registry 默认标题/提交按钮文案跟随语言；
  - 本地预校验（`validateValuesLocally` / `UIActionLocalValidationError`）与 `postAgentAction` 增加可选尾参 `t`，向后兼容；
  - registry 新增 `locale` 独立条目（shadcn-vue 单文件拷贝通道按 `registryDependencies` 拉取）；
  - 新门禁 `pnpm locale:check`：目录键集合/占位符一致 + ui 源码裸中文守卫；
  - `DEFAULT_MODELS` 内置推荐项的 tag 哨兵值由 `"推荐"` 改为键名 `"modelPicker.recommended"`（消费时经 `t` 翻译，改 zh 文案不再使翻译失效）。
  
  行为零变化：zh-CN 默认值与迁移前字面量逐字一致（763 项既有测试零改动通过）。

## 0.15.0

### Minor Changes

- 3186a20: feat(ui): FilterMenu align 属性与左视口越界自动翻转
  
  新增 `align?: "left" | "right"`：显式声明时面板按指定方向对齐；
  缺省右对齐，打开时实测触发器位置贴左视口自动翻转，弹层不再溢出
  视口。面板宽度首开后缓存，后续开合渲染前同步定对齐，消除翻转帧。
- 3186a20: feat(ui): VaForm 终态回执 settledStatus 与 form-outcome 单一事实源
  
  - L2 表单新增 `settledStatus`（submitted/cancelled/timeout）终态
    回执：隐藏操作按钮、默认折叠表单细节（grid-rows 平滑收展 +
    inert/aria-hidden），点击表头可展开回看；settled 态隐含只读。
  - registry 适配器对 executing 态的 L2 交互卡不再叠加「处理中」
    悬浮角标，避免压盖表头控件。
  - 表单终态判定收敛为纯函数 `form-outcome`（对齐 approval-outcome
    单一事实源模式）：resumed 载荷与 submitAction 乐观信封两族形状
    逐形状单测，cancel / timeout / submitted 判定优先级可测。
- 3186a20: refactor(ui)!: 图标依赖迁移 lucide-vue-next → @lucide/vue
  
  全仓 ~65 处 import 位点机械替换；@vuagent/ui 运行时依赖更名至
  @lucide/vue@^1.88.0，lib 构建同步把 @lucide/vue（含子路径）加入
  rollup external——发布物不再内联图标源码。「零运行时依赖」叙事
  更新为「精简依赖」（运行时依赖 @lucide/vue 与 markdown-it）。
  
  BREAKING CHANGE：直接依赖 lucide-vue-next 的宿主需同步替换依赖
  声明与 import；经 @vuagent/ui 间接消费的宿主无感（依赖由包声明
  自动带入）。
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
- 3186a20: feat(ui): registry tokens 条目与 @vuagent/ui/base.css 画布基准导出
  
  shadcn 通道新增 `registry:style` 条目 tokens：`npx shadcn-vue add
  @vuagent/tokens` 落亮暗双主题令牌与可选画布基准；npm 通道开放
  `./base.css` 子路径导出（color-scheme + body 底色/字色/字体），
  防止仅引入 tokens.css 时暗色主题下白底浅字。

## 0.14.0

### Minor Changes

- f0b8bf4: feat(ui)!: 注册即渲染——挂起物化为组件块 + VaAgentChat v2 一站式挂载
  
  **挂起块统一（B）**：`suspended` 事件不再产生独立的宿主渲染义务——runtime 在当前
  助手消息**就地物化组件块**（actionId 即 toolCallId；审批闸工具无 registry 声明时
  转化为通用审批卡 + args 增形），审批/表单卡与工具卡走完全相同的渲染与提交通路
  （registry 查表 + submitAction 信封/预校验/422 回显/终态乐观翻转）。`resumed` 翻块
  终态；其后到场的 tool_call_result 不得覆盖审批卡呈现（suspensionBlockIds 保护）。
  `suspensions` 数组降级为程序化状态面（渲染不再消费）。
  
  **VaAgentChat v2（Breaking）**：内联 runtime 的一站式对话挂载点——宿主接入 =
  注册组件/工具 + 一个挂载点，渲染零处理。
  - 全块类型渲染内建：markdown / 思考框 / 组件块（registry 查表）/ 挂起卡 / composer / 钉底 / 中止徽标
  - 场景切换内建：`session-id` 响应式变更 → 清屏 + 问候种子
  - 接入策略闸（per-instance）：`components.allow/deny + onBlocked`（能力目录与策略分离，
    不动全局注册表）；`features.*` 内建特性开关；`showUnregistered` 控制普通工具过程块呈现
  - 提交胶水内化：组件 onSubmitAction → runtime submitAction；`ask` 能力下沉
    （propAdapter ctx + renderer props——L0 卡片经 ask 驱动下一轮，宿主零接线）
  
  **新增组件 `VaScrollFollow`**：滚动跟随容器（贴底跟随 / 上翻暂停 / 回底收敛）——
  `useStickToBottom` 仍是无头引擎，组件承担 DOM 适配、`wheel/touchmove/keydown` 意图绑定、
  `ResizeObserver` 内容增长跟随与 expose/emit 契约；`VaMessageStream` 与 `VaTerminalLog`
  收敛到同一实现（终端此前是第二套自写贴底逻辑）。不内置「回到底部」按钮：以插槽作用域
  `v-slot="{ isPinned, scrollToBottom }"` 交给宿主。
  
  **其他**：MessageBlock 新增 thought 块；审批卡新增 `cancelled` 终态（cancel 一等公民的
  诚实呈现）+ 倒计时墙钟换算 + 终态映射；`registerCardComponent` 自动包装器合并
  ask/onSubmitAction 标准回调；`formFieldErrors` 升为包公开导出。
  
  **新增组件 `VaMessageStream`**：消息流渲染面（块模型进 → 完整消息流出）——
  用户气泡/思考框/markdown/组件块（registry 查表 + 策略闸 + 提交胶水）/流式指示器/
  中止徽标/钉底跟随。自建数据域宿主（console 等）按同形视图模型喂入即可复用；
  `VaAgentChat` 内部重构为薄组合（runtime + composer + 本组件）——**v2 自身 API 稳定**；
  v1→v2 为 BREAKING（props / 事件 / 消息类型变更，见末段），不提供旧 props 兼容垫片。
  
  BREAKING CHANGE：VaAgentChat props（messages/thinking 形态移除，改为内联 runtime 的
  配置面）；AgentRendererProps 新增可选 ask/allowComponent；ChatThreadMessage 类型退役。
  场景卡自定义 `quick` emit 改用 propAdapter ctx 的 `ask` 回调。
  
  **v0.14 评审修复（同批）**：
  - `components.deny / allow` 此前只闭锁提交、被排除组件仍完整渲染——现按声明真正拦截
    渲染（降级卡 / 不渲染），`ask` 通道同步闭锁；
  - L1/L2 内建交互卡（`ui_approval_card` / `ui_form` 等）**豁免**策略闸：挂起的唯一
    人工出口不可被前端策略关闭（否则悬挂至服务端超时）；
  - `clearMessages()` 升级为「终止在途轮 + 清屏」（新增 `abort()` 导出）：会话切换不再
    出现旧流事件写入新会话、新会话首轮发送被流式态静默拒绝；
  - 钉底跟随覆盖流式正文原地增长（此前仅消息数变化触发，长文本流式不跟随）；
  - **回底收敛修复**：`force` 语义改为「逐帧校正直到内容高度稳定且贴底」（收敛期**只由 force 开启**，
    流式跟随保持单帧，否则流式中用户上翻会被逐帧拽回、滚动发卡）——
    历史加载/切会话时 DOM patch 与 `content-visibility` 行物化晚于调用，单帧写入会被钳在 0，
    表现为「消息渲染完成后停在最上面」；并以 `wheel/touchmove/keydown` 作为用户上翻的
    权威信号（关注期内滚动锚定造成的偏移不再被误判为用户滚动）。
  
  迁移示例（v1 → v2）：
  
  ```vue
  <!-- v1：宿主喂纯文本消息 + 自行接线 composer 与卡片分发 -->
  <script setup>
  const { messages, isStreaming, sendMessage, suspensions } = useAgentChat({ apiBaseUrl });
  </script>
  <template>
    <VaAgentChat :messages="threadViewOf(messages)" :thinking="isStreaming" />
    <VaComposer @send="(t) => sendMessage(t)" />
    <!-- 挂起卡/表单卡/块循环/钉底由宿主手写（~200 行胶水） -->
  </template>
  
  <!-- v2：内联 runtime，注册 + 一个挂载点，渲染零处理 -->
  <template>
    <VaAgentChat
      api-base-url="http://localhost:6880"
      :send-options="{ permission: 'review' }"
      :components="{ deny: ['ui_code_diff'], onBlocked: 'fallback' }"
      @event="(e) => onAgentEvent(e)"
    />
  </template>
  ```
  
  `ChatThreadMessage`（id/role/text/tools）退役：块模型消息经 `useAgentChat().messages`
  或 `VaMessageStream` 的 `messages` prop 获取。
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
- d7dafc7: feat(ui)!: useAgentChat 迁移 HarnessStreamEvent 词表 + thought 思考链 + 挂起面
  
  事件词表从已退役的 UIStreamEvent 切换至 server SSE 直发的 HarnessStreamEvent
  （TASK-056 退役计划条件 1）——此前 runtime 消费的 component_* 事件 server 已不
  再直发，本迁移让 runtime 与真实管线重新对齐，宿主接入零转换。
  
  - runtime：消费 18 事件词表。tool_call_start/args_delta/executing/result 驱动
    组件块四态生命周期；tool_call_result 携带 UiComponentRenderResult（rendered）
    时组件名替换为 render 结果、props 落 result（对齐 console reducer 口径）
  - thought 思考链：thought_delta → 独立 thought 块（MessageBlock 新成员），
    专属 rAF 合帧缓冲，与正文交错到达各归各位（VaAssistantTurn 既有 thought
    props 直连数据通路）
  - 挂起面 suspensions：suspended/resumed 事件收敛为响应式列表（pending/
    submitted/approved/denied/cancelled/timeout），审批/表单卡宿主渲染数据源；
    submitAction 终态信封乐观推进（resumed 随后确认）；新增 `kind` 归类字段
    （approval/form/collab，按 agent registry 交互声明归一）——宿主渲染分轨
    不再各自按 toolName 猜（L3 协作挂起此前会被误渲染成审批卡）；
    error/aborted/流异常收尾路径复位当前助手消息引用（跨轮 delta 不再串写到
    上一轮终结消息）
  - aborted 归因落值（abortedReason）/ usage 计量（lastUsage + onUsage 回调）
  - SendMessageOptions 新增 permission 透传；formFieldErrors（422 就地回显
    store）升为包公开导出（宿主直读渲染）
  - MessageBlock 新增 thought 块成员（同步 protocol lifecycle.ts 契约）
  
  BREAKING CHANGE：`UIStreamEvent` 类型移除（改用 `HarnessStreamEvent`）；
  handleStreamEvent/playMockEvents 入参随之切换。mock 序列的 turn_end 需补
  stepCount/durationMs 必填字段

## 0.13.0

### Minor Changes

- 12f3f0a: feat(ui,console): 排队列表新增「立即发送」——中止当前运行并立即下发该条
  
  VaQueueDock 原有 Zap 按钮是插队语义(移到队首等 run 结束),但 aria-label 写作
  「立即发送第 N 条」,语义拧巴易误导。本次:
  
  - ui:归正插队按钮的 aria/title(明确「不打断当前运行」);新增 danger 变体的
    「立即发送」按钮(`sendImmediately` 事件,Send 图标,hover 用 `--va-danger`
    + `color-mix` 10%,对齐 va-act--danger 惯例)
  - console:`onQueueSendImmediately` 编排——空闲时等同直发;运行中把目标项插回
    队首后 `stopExecution()`,下发复用既有 isRunning 结束沿 watch(队首=目标项
    自动发出),不手动补发以规避微任务竞态双发;服务端中止失败时降级为插队语义
    并 toast 说明

## 0.12.1

### Patch Changes

- eb5721d: 修复 `@vuagent/ui` 的共享样式在消费方构建产物中被消除（按钮无样式）
  
  `packages/ui/package.json` 只声明了 `"sideEffects": ["**/*.css"]`，而 `src/index.ts` 用裸
  import 引入了三份**全库共享**样式（`styles/button.css` / `motion.css` / `surface.css`）。
  Rollup 判定入口文件本身「无副作用」，于是**消费方构建**把这些 import 整体消掉：dev
  （Vite 不 tree-shake）一切正常，构建产物里 `.va-act--primary/--ghost/--danger/--sm/--lg`
  与 `.va-spotlight`、`.va-glass` 全部缺失——包能装、服务能起、页面能开，只有按钮退化成
  浏览器默认样式。0.9.0 起四个版本的 CLI console 都受影响（`pnpm console` 看不出来）。
  
  - `sideEffects` 增补入口文件：`["**/*.css", "./src/index.ts"]`（其余模块仍参与 tree-shaking）
  - 新增门禁 `pnpm check:console-css`（CI 构建后执行）与发布后冒烟同口径：逐条比对 console
    产物 CSS 里的真实规则（令牌 / shell / 按钮变体 / 动效类 / 表面类），缺失即失败并指向
    本根因；`scripts/lib/console-css-markers.mjs` 为两处共用的单一标记表
  - 实测：修复前 `apps/console` 产物 CSS 234KB 且无 `.va-act--*`，修复后 241KB 且全命中；
    同一探针元素的 computed style 从「浏览器默认」恢复为 accent 底 + 8px 圆角 + 6px 间距
  
  同一轮审查还补掉了 registry 单文件拷贝通道的同类缺口（`shadcn-vue add` 拷出去的组件同样是
  「dev 正常、拷走没样式」）：
  
  - `data-table` 的 SFC 是 `<style scoped>`（既无 `src` 也无裸 `<style>`），生成器的两条正则都
    匹配不上，`.va-act` 基类与变体从未被内联——拷进宿主后「加一行」按钮是无样式裸按钮；
  - 生成器改为**追加独立非 scoped `<style>` 块**（兼容 `<style scoped>` / 带属性 / 无 style 块），
    并补上此前完全缺失的 surface 族（`.va-glass` / `.va-noise`）；
  - 共享族检测保持**全文件扫描**（不缩小到模板）：`spotlight-card` 的 `.va-spotlight` 由
    `useSpotlight` 运行期拼出，模板里没有——缩到模板会静默漏掉；
  - `pnpm registry:check` 增加 CSS 覆盖断言（模板真实使用共享类 → 拷贝必须有定义），
    反向验证：裁掉补块即 exit 1；
  - 重生成 50 个 registry 条目，逐条比对选择器集合**零丢失**。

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

## 0.11.0

### Minor Changes

- f14403e: `VaTurnRail` 视觉打磨 + 多轮次高度上限（新增 `maxHeight` prop）
  
  多轮次能力：
  
  - 新增 `maxHeight`（默认 `min(52vh, 320px)`）：轮次过多时列表封顶、轨内上下滚动；
  - 上下缘渐隐遮罩提示「这一侧还有轮次」（不拦截点击）；
  - 当前轮滚出视野时轨自动跟随回来；手动滚轨后 1.2s 冷却内不抢控制权，
    冷却结束由 trailing 定时器补一次跟随；
  - 胶囊受父级高度约束时列表经 flex 同步收缩，标记不再溢出胶囊外；
  - 挂载期用 ResizeObserver 校正可滚状态（CSS 未应用时的首帧误判）。
  
  视觉打磨（无 API 变更）：
  
  - 整条轨收进卡片胶囊容器（描边 + 阴影 + hover 浮起）；
  - 进度轨填充改为 accent → info 渐变；
  - 标记点常态色弱化为 muted 混卡片色，hover 光环底 + 弹性放大（`--va-ease-spring`），
    按压回缩反馈，命中区域扩大至 20px；
  - 当前轮 accent 竖条外增加 `--va-accent-soft` 柔和光晕；streaming 呼吸点改用 accent 色；
  - 预览卡：序号改为 accent 软底胶囊 chip（等宽数字）、圆角升至 `--va-radius-m`、
    新增指向轨道的尾巴、入场对齐浮层协议；
  - `prefers-reduced-motion` 下新增的 transform 交互一并降级。

### Patch Changes

- 9d90a85: `VaCodeDiff` 修复头部「全部展开 / 折叠上下文」开关无效
  
  两处问题：
  
  1. `context` 只从 `defaultExpandAll` **prop**（初始化值）派生，运行时切换
     `expandAll` ref 不影响渲染——按钮文案翻转了但 diff 纹丝不动。
     修复：context 纳入 `expandAll` 响应（折叠态 ↔ ∞ 实时生效）。
  2. 开关按钮有 `v-if="hasCollapsed"`，而「全部展开」后折叠段归零 →
     按钮自己消失，「折叠上下文」无从点击。修复：`hasCollapsed` 语义改为
     「开关相关」（有折叠段 **或** 处于全展开态），全展开态下按钮保持可见。
  
  回归测试：code-diff-expand.dom.test.ts（默认折叠、头部开关往返、
  单折叠段独立展开、defaultExpandAll 初始态，4 用例）。
- f627013: `VaDateRangePicker` 触发按钮图标替换：裸文本字形 `▤` → lucide `Calendar`
  
  `▤` 字形墨迹在字身框内偏沉、基线不居中，与文案（等宽字体日期区间）视觉错位，
  且语义上不像日历。换成库内既有的 lucide `Calendar`（`size=14`），按钮本就是
  inline-flex + gap，图标与文案严格居中对齐。
- f627013: `VaFileTree` 文件节点图标：统一圆点 → 按扩展名分类的类型图标
  
  - lucide 图标映射：代码类（ts/js/vue/py/go/…）`FileCode`、配置数据类
    （json/yaml/toml/env/lock…）`FileJson`、文档类（md/txt/pdf…）`FileText`、
    图片类 `Image`、压缩包 `FileArchive`、默认 `File`；
  - 图标颜色走既有令牌不发明新色相：code=info / config=warning / media=success /
    其余 muted，暗色主题自动跟随；
  - 图标槽与目录 caret 槽统一为 14px，文件/目录名起始列严格对齐；
  - 移除原 `.va-ftree__dot`（4px 方点）样式。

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
- e33af51: 导出 `VaOptionPicker` / `VaDataTable`：这两个 L2 结构化采集组件此前只能经 runtime registry 内部挂载，现在与其它组件一样可直接 import 使用（组件展示壳与业务方都需要）。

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

## 0.8.0

No changes in this release.

## 0.7.1

No changes in this release.

## 0.7.0

### Minor Changes

- 9525047: 新增 `VaTurnRail` 多轮快速跳转轨（turn rail + scroll-spy）：右侧一列轮次标记，点击/键盘（↑↓/Home/End）平滑定位到 `[data-turn-id]` 锚点，滚动跟随高亮当前轮并填充进度轨，悬停/聚焦出「#N + 文案」预览卡；支持受控 `v-model:active-id`、`minItems` 自动隐藏、`streaming`/`error` 状态点、`prefers-reduced-motion` 降级，以及 `container` 缺席（SSR）时的静态降级。

## 0.7.0-next.0

### Minor Changes

- 9525047: 新增 `VaTurnRail` 多轮快速跳转轨（turn rail + scroll-spy）：右侧一列轮次标记，点击/键盘（↑↓/Home/End）平滑定位到 `[data-turn-id]` 锚点，滚动跟随高亮当前轮并填充进度轨，悬停/聚焦出「#N + 文案」预览卡；支持受控 `v-model:active-id`、`minItems` 自动隐藏、`streaming`/`error` 状态点、`prefers-reduced-motion` 降级，以及 `container` 缺席（SSR）时的静态降级。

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

### Major Changes

- fbe79f5: 移除 VaEmailDraft 组件（产品判定 agent 控制台场景无邮件起草需求）：删除组件目录、index 导出、registry 条目与文档收录。0.2.0 起使用的宿主需迁移；同批移除配套 ui_email_draft 契约工具（协议与服务端，未随版本发布）

### Minor Changes

- a115c00: 新增 Overlay 组件族（6 个组件）：
  
  - **VaPopover**（+ `useFloating`）：浮层定位原语——手写零依赖定位引擎（top/bottom 自动翻转 + 8px 视口边距 shift + matchAnchorWidth），Teleport 到 body，外部点击 / Esc（仅栈顶）关闭，trigger 插槽或外部 anchor（含 VirtualAnchor）双模式
  - **VaDialog**：模态弹窗原语——焦点陷阱 + 焦点还原 + 堆叠栈 + body 滚动锁，`role=dialog/alertdialog`，完整 ARIA 关联
  - **VaSelect**：纯选择型下拉（单选/多选/可搜索/可清除/分组），完整键盘导航，基于 VaPopover
  - **VaConfirm**：命令式确认框 `await vaConfirm()` 返回 Promise，宿主 `<VaConfirmHost />`，tone/requireText/checkbox，队列串行
  - **VaDropdown**：动作菜单（三点菜单）——shortcut/danger/checked/divider/group + 一层子菜单，click/contextmenu/manual 三触发
  - **VaTooltip**：轻量文字提示——hover/focus 延迟显示 + Esc 关闭 + 触发器 aria-describedby 自动回填，role=tooltip 且 pointer-events:none
- 99c3a3e: 新增 L2 语义令牌与动效编排令牌（纯增量，向后兼容；换肤只改 tokens.css）：
  
  - **排版**：字号 scale `--va-fs-2xs`~`-2xl`（10–20px 七档）+ 行高 `--va-lh-tight/normal`、字重 `--va-fw-medium/semibold/bold`、字距 `--va-tracking-wide/wider`
  - **尺寸**：控件高度三档 `--va-h-sm/md/lg`（30/36/44px）、图标三档 `--va-icon-sm/md/lg`、z-index 阶梯 `--va-z-base`~`-toast`（浮层互斥顺序）
  - **间距半步**：`--va-s3h`（6px）/ `--va-s4h`（10px）
  - **语义对照色**：`--va-accent/success/warning/danger/info-contrast` 五组——实底色上的文字/图标色（`background: var(--va-accent); color: var(--va-accent-contrast)`），暗色主题实底换浅橙后用深墨字保对比度（实测 ≈7.3:1）
  - **遮罩**：`--va-scrim`（dialog/popover 页面压暗，亮 .45 / 暗 .6）；补齐骨架屏亮色定义 `--va-skel-bg/-hl`
  - **动效编排**：入场 `--va-dur-in` + `--va-ease-out-quart`、离场 `--va-dur-out` + `--va-ease-in-quad`、弹性 `--va-ease-spring`、位移 `--va-dist-s/m`、循环底速 `--va-dur-loop`；组件库全量 spinner 归一、浮层进出对称过渡、reduced-motion 分频策略（装饰动画全关、功能动画降级纯 opacity）
  - 全库组件 CSS 排版/尺寸/字重/字距收敛到语义令牌（内联 fallback 保留，单文件拷贝分发自包含性不破坏）

## 0.2.0

### Patch Changes

- 发布自包含修复：`@vuagent/protocol` 类型内联进 runtime（此前 `workspace:*` 依赖发布后无法解析）、`lucide-vue-next` 随构建内联移入 devDependencies——npm 包零运行时依赖（peer 仅 vue）；新增 LICENSE 随包分发

### Minor Changes

- M5-M7 交付：全库 60 项（43 组件 + Screens/Blocks/插画精选 + Motion 补齐）
  
  - M5 Agent 客户端刚需 9 件：差异化 CodeDiff / FileTree / TerminalLog / CheckpointList + CommentThread / EmailDraft / UsageMeter / CommandMenu / Dropzone；新增 lineDiff / ANSI 解析 / sparkline utils
  - M6 输入·表单·导航·反馈 16 件：Combobox / FilterMenu / OtpInput / ProfileMenu / StepperForm / ProgressTracker / SetupGuide / SmartRecommendation / PromptLibrary / DateRangePicker / IntegrationPicker+Settings / NotificationStack / TipsPanel / ReactionBar / ChangeSummary
  - M7 收官 20 件：手写 SVG 图表 5（KpiChart / Breakdown / Compact / Experiment / AiAnswer）、Motion 4、Screens 5、Blocks 3、插画 3
  - 按钮样式收敛为全局 .va-act 基类（registry 拷贝自动内联）；修复 VaButton loading 对齐、ToolCall 圆环、布尔 cast 回归
  - 测试 95 个（含 46 个 SSR smoke）；shadcn registry 60 条 + llms.txt 全量
