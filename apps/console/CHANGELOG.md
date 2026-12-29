# @vuagent/console

## 0.24.0

### Minor Changes

- bcb7cd0: 审批收件箱条目标明归属「工作区-会话」（跨会话面板消歧义）：
  
  - **@vuagent/ui**：`Decision` 增可选 `source` 字段——VaDecisionInbox 将来源渲染为**独占一行、与标题/详情左对齐**的中性软 chip（折叠态内联在单行标题后），`fit-content` 贴内容 + 超宽省略；缺省不渲染，纯增可选字段，既有宿主零影响。
  - **@vuagent/console**：审批收件箱（跨会话轮询 `/api/action/suspended`）为每条挂起标注来源——server 数据本就携带 `sessionId`（`SuspendedActionInfo`），此前 UI 丢弃未用，用户误以为所有条目都属于当前会话。`mapSuspendedToDecisions` 增 `sessionTitleOf` 解析器参数，Console 组装「工作区名-会话名」（会话无归属工作区时退会话名，会话已删回退 id 前 8 位），L1 决策与 L2/L3 指引条目统一携带。
- 7f3d211: console 接入桌面通知（Web Notifications API，P0 基础面）：
  
  - **设置中心「交互」新增「桌面通知」开关**：开启即在用户手势上下文申请浏览器通知权限；denied / unsupported 时 toast 引导且不翻转开关（权限被浏览器拒绝后程序无法恢复，需引导去站点设置）。默认关闭。
  - **事件镜像走 pushNotification 单一咽喉**：审批到达与后台会话完成两类事件，在标签页隐藏/失焦（`document.hidden || !hasFocus()`）时镜像为系统通知——页面可见时应用内通知栈已覆盖，双发即噪音。
  - **去重与交互**：`tag` 复用应用内通知 id（`approval-xx` / `done-xx`），重复事件替换不堆叠；点击通知 = 关闭 + 聚焦窗口 + 复用应用内通知跳转语义（审批开右栏 / 完成跳会话）；8s 自动关闭。
  - **实现**：`useDesktopNotifications` 纯函数 + 注入式（Notification 构造器 / 可见性 / 权限均可注入），桌面自托管场景裸 API 不引入 Service Worker；`InteractionSettings` 增 `desktopNotifications` 字段（stream-domain 类型 + console 默认 false + workbench-ui 默认字面量同步）。
  
  新增 9 例单测（四重门跳过 / 构造参数 / 点击行为 / 自动关闭 / 权限申请含旧版回调签名与不支持环境）。
- 17e5f78: Console 多主题上线（模式 × 主题两维正交，设置弹窗「外观」页切换）：
  
  - **主题（skin）= 完整视觉性格**：新增 4 主题——Calm 暖纸墨橙（默认 = tokens.css 现值）、Porcelain 冷白瓷蓝（玻璃拟态 + 瓷蓝 accent）、Ink 报纸黑白（直角微圆 2/2/3、边框代阴影、accent 墨色亮暗反转——单色系压力测试）、Sakura 奶油粉（大圆角 12/16/22、宽幅软影、低饱和玫瑰）。每主题覆盖 L1 性格令牌（色板/圆角档/阴影与边框/光影氛围/stage/glass），与亮/暗模式自由组合；刻意不覆盖间距/字号/动效/状态色（密度、排版与语义可辨识性是另外的轴）。
  - **`@vuagent/ui/skins.css`**：皮肤令牌覆盖层（选择器方案见文件头注释——亮覆盖 (0,3,0) 仅亮模式命中、暗覆盖 (0,2,0) 压过 tokens 暗块，且**不锚 html**，任意子树可挂 `data-skin` + `data-theme` 做活体预览）。Calm 不写 `data-skin` 属性（tokens.css 即 Calm，默认 DOM 与历史一致）。exports 新增 `./skins.css`；registry `tokens` 条目补 `va-skins.css`。
  - **`SKINS` 元数据导出**（id + 亮暗 accent/bg 色板）：宿主渲染主题选择器用；`packages/ui/tests/skins-metadata.test.ts` 守卫其与 skins.css 逐字同步，并校验每皮肤块的性格令牌完整性。
  - **`useTheme` 扩展主题维**：`skin` + `setSkin`（storage `vuagent:skin`、白名单校验、坏值回退 calm），apply 写/删 `data-skin` 属性；`theme-color` meta 跟随 skin × mode 的 accent。两宿主壳 index.html FOUC 内联脚本同步扩展（守卫测试锁逐字一致；calm 不写属性）。
  - **设置弹窗「外观」tab**（models 之后第 2 位）：模式三态分段（VaSegmentedControl 复用）+ SKINS 表驱动主题卡网格；卡片活体预览 = 容器挂 `data-skin`/`data-theme` 令牌级联真实换肤，零贴图。外观页样式全部走 `--va-*` 令牌（圆角/accent 门禁同样管辖）。SettingsModal 外壳零改动（TASK-017 插槽分发设计验证通过）。
  - **i18n 双语**：`console.settings.appearance.*`（模式/主题标题、四主题名称与性格一句话、色板亮暗标签）。
  - **评审顺手修（同一健康度主题）**：①外观域样式拆分独立 `styles/appearance.css`（console.css 3300+ 行按域拆分第一步，经 Console.vue 入口聚合进产物，`check:console-css` 按聚合产物校验不受影响）；②设置弹窗左导航补滚动链（`min-height:0 + overflow-y:auto`，10 个 tab 超弹窗高度时不再被截断）；③主题卡选中徽标移入卡内右上角；④裸按钮 focus-visible 令牌化补齐 6 类（侧栏 icon-btn / 设置 switch / 设置 nav-item / ws-guide-btn / seat-btn / btn-add-profile，此前键盘聚焦落浏览器默认蓝环）；⑤删除全仓无引用死样式 `.va-console__rollback-btn` / `.va-console__thought-toggle-btn`；⑥`InteractionPanel` 语言分段 options 改 computed（setup 期快照在 locale 切换后过期，与 AppearancePanel 同款修复）。
  
  主题候选色值与对比度（accent-contrast ≥ 4.5:1）来自 2026-12 设计稿定稿（claude-design 画布《Vuagent Console 四主题》）。
- 3105d5d: 工作区跨会话记忆（生成态，opt-in）：
  
  - 系统工具新增 `memory_save` / `memory_recall` / `memory_forget`（注册表 13→16，`VuagentMemoryToolNames` 名单上收 protocol）；启停唯一来源是 config `memory` 命名空间（`use` 注入 / `generate` 写入，读写分离、默认 use=false），tool_configs 对三件不生效
  - 记忆仓储：K-V collection（原子化条目 / 归一化标题查重 / supersede 演进链 / lastUsedAt 保鲜与 30 天 TTL / 最近使用优先稳定排序），server 新增 `/api/memory` 管理面（读侧打码 + 写入口凭据拒绝式脱敏）
  - agent-loop：会话启动注入记忆摘要（会话期快照守 KV-cache 前缀稳定，细节经 memory_recall 按需检索，不走向量）
  - Console：设置弹窗新增「记忆」tab（注入开关 / 限额 / 保鲜期配置 + VaMemoryPanel 清单管理，遗忘 6s 撤销托盘）；工具页新增「记忆工具」分组（组级开关与设置页同源投影，per-tool 独立开关收编）
  
  设计文档 docs/design/workspace-memory-design.md（含拍板记录与实施偏差）；后台 consolidate（空闲批量抽取）为 P1 另立。

### Patch Changes

- 8abc0ff: 多主题前置收敛（4 主题换肤准备，圆角档位 + accent 换肤不变式）：
  
  - **补圆角刻度缺口**：新增 `--va-radius-2xs`(2px) / `--va-radius-xs`(4px)——此前 2-5px 无档可依，组件只能裸写字面值。全仓 **83 处**字面圆角就近吸附至令牌（数据点/细杆/装饰 → 2xs，交互控件 → xs，6px→xs，12px→m；`0` 直角与 `50%` 圆形是几何意图不令牌化），亮暗渲染不变（吸附差 ≤2px）。
  - **新增 accent 派生令牌**：`--va-accent-border`（accent 面 hairline，此前 VaEmptyHero 引用了未定义令牌恒走 fallback）、`--va-shadow-accent` / `--va-shadow-accent-hover`（accent 染色投影，原 VaEmptyHero 两条 Calm 橙字面阴影收敛为令牌，暗色随 accent 派生）。VaEmptyHero 徽标阴影随之令牌化。
  - **console.css 审批徽章令牌化**：`.va-settings__approval-badge` 原浅橙三件套字面（#fff7ed/#c2410c/#ffedd5）暗色下不翻转，改为 accent-soft / accent / accent-border 三令牌（亮色近似原值，暗色翻转为深底浅字）。
  - **tokens:check 新增两条门禁**：① 圆角字面量——border-radius 系长度必须经 `--va-radius-*`（var/calc 派生）给出，豁免 0/百分数/var fallback；② accent 家族字面色——accent 系令牌色值禁止在 var() fallback 之外出现，令牌定义文件与深色锁定面（终端 ANSI 色板）豁免。两规则均 fail-closed，行号经 lineAtRaw 精确回映射。
  - **审计纠错**：VaTerminalLog 的 `#e8925e` 非泄漏——该组件是深色锁定面（终端惯例深底，ANSI 色板按深底校准），已以注释 + 门禁豁免显式化。
  
  新增 7 例单测（圆角字面量命中/豁免/注释不误报、accent 字面色命中/fallback 豁免/大小写归一）。

## 0.23.1

No changes in this release.

## 0.23.0

No changes in this release.

## 0.22.0

No changes in this release.

## 0.21.0

### Minor Changes

- d65ba97: Git tab 新增「历史提交」折叠区（用户反馈：Git 面板看不到历史提交记录）：
  
  - **server**：`GET /api/workspaces/:id/git-log`（只读 `git log`，最近 100 条 + truncated 标记；固定 argv / 5s 超时 / 优雅降级，与 git-status 同款安全纪律）。空仓库（init 后 0 提交）返回 `supported:true + commits:[]`——git log 的 exit 128 按空数据而非「非仓库」处理。
  - **console**：Git tab 底部「历史提交」折叠条——惰性拉取（首次展开才请求）、短哈希 + subject + author + 本地化时间、截断提示、双语键。顶部刷新按钮联动：历史区展开中并发重取（提交代码后历史不陈旧）；切换 workspace 时历史区状态重置不残留。
  - **布局**：Git tab 转弹性列——改动区 `flex:1` 独立滚动，历史区展开给固定 240px 默认高度独立滚动，两区高度互不影响（外层 rtab-body 经 `:has(.va-gittab)` 切不滚动，复用终端 tab 先例）。
  - **配套**：stream-domain 增 `fetchWorkspaceGitLog` 公开 API（导出快照已评审入列）；新增 `parseGitLog`/`readGitLog` 守卫测试 7 例（分隔符碰撞坏行丢弃 / 空仓库 / 非仓库降级 / 恰 100 条不误报截断）。
  
  已知边界：MCP 外部数据与用户数据（会话标题等）不随界面语言；工具描述 reason 文案沿用同文件 zh 硬编码既有模式。

## 0.20.0

### Patch Changes

- f146587: 消息下方操作行恢复「折叠过程」入口：渲染完成且过程处于展开态时，在复制/重发按钮前显示纯图标按钮（ChevronsDownUp，淡显口径与消息操作图标一致），点击收回到「已完成」摘要条；流式渲染中与已折叠状态不显示。图标色彩走双主题令牌（--va-muted/--va-ink-2），修复暗色下不可见的问题。
- 782f3ee: 文件树新增文件内容查看（只读预览）：点击右栏文件树文件 → 弹窗按格式分发渲染（markdown 复用 VaMarkdown、图片 base64 data URL 预览、文本行号等宽、二进制不回内容），文本超 512KB 截断标记，二进制/图片/超大文件提供下载兜底（attachment 直链，20MB 封顶）。安全链复用 git-file-diff 三件套（越界/NUL/软链逃逸拒绝），并独立加固 dot 段与敏感目录（.ssh/.aws/.gnupg/.vuagent）拒绝——隐藏/敏感文件不可经此端点读取。已知差异：git-file-diff（GitPanel 变更 diff）沿用其自身范围（由 git 变更列表主导），与终端同级权限。
- b216064: 主区新增会话标题栏：当前会话标题居左作为主标识（14px 半粗、底部分隔线构成页头），视图切换（对话/轨迹/上下文）靠右；长标题截断、悬浮见全名，新会话回落「新建会话」、空标题回落「未命名会话」，恢复中间区的会话上下文辨识度。
- 9a045de: MCP 支持 http（Streamable HTTP）transport 与懒重连容错：
  
  - 配置新增 `type`（stdio 缺省 | http）、`url`、`headers`（静态鉴权头，如 Bearer token；明文存 mcp.json 与 env 同级）——存量配置零迁移；
  - http 走 SDK StreamableHTTPClientTransport，SSE 断流自动重连内置（500ms 起步指数退避，maxRetries 3）；
  - 懒重连容错（stdio/http 统一）：工具调用时若连接已死亡自动重连一次再执行，disabled 状态不复活，重连失败落工具错误通道；
  - console MCP 面板：连接类型选择（本地进程 / 远程 HTTP）字段联动、编辑回显、导入 JSON 支持 http 形态、列表行展示服务地址；
  - serverBriefs 握手全貌投影对 http server 自动生效（instructions 与 transport 无关）。

## 0.19.0

### Patch Changes

- f57cf2f: 移除模型温度（temperature）配置：
  - 新建/编辑模型不再展示温度滑块，也不再有默认 `0.2`——请求不带 `temperature`，由各模型使用官方默认采样参数（部分推理模型如 Kimi K3 固定温度，传入其他值会报错）；
  - 供应商默认参数不再预填 `temperature`；无档案时的服务端兜底档案同样不再携带默认温度。
- e28406c: 修复刷新页面/服务重启后的会话状态恢复：
  - 数据库残留 `status: "running"` 但服务端无活跃轮次时，诚实呈现「此轮执行已中断」，不再误报为「已完成」，并恢复「服务重启中断」徽标与重发入口；
  - 服务重启导致的中断错误轮次展示专属提示（`process_restart`），明确已完成的步骤与产物已保留；
  - 修复历史轮次恢复中止徽标时误读取词函数导致 `abortedReason` 丢失的问题；
  - `selectSession` 增加请求序号守卫，防止快速切换会话时旧会话迟到的详情响应覆盖当前视图。
- 73727fc: 思考过程按工具边界分段交错展示：思考₁ → 工具₁ → 思考₂ 按真实时序穿插，不再全部堆在轮次开头。首段仍由顶部思考框承载，后续分段以可折叠内联框渲染（流式活跃段自动展开，完成默认收起）；块模型新增 per-message streaming 字段（多轮宿主按轮携带，runtime 未携带时回落全局契约）；宿主过程折叠口径经 hideInlineThoughtBlocks 统一——「已完成」摘要条收起时思考分段与工具卡一并隐藏。已知取舍：服务端持久化 thought 为平铺字符串，刷新后恢复顶部平铺样式（段落边界持久化留作后续增强）。

## 0.18.2

### Patch Changes

- c9d4993: 终端卡状态行标注执行环境级别（M5 审计面可见化）：bash_run 终端卡状态行从 `$ [状态: done]` 扩展为 `$ [状态: done · 执行环境: macOS 系统沙箱]`，用户扫一眼即知本次命令是否在沙箱内执行，无需翻流事件或查配置。server 持久化卡经 `s.toolStep.terminalStatusLine` + `s.toolStep.enforcement.*` 取词；客户端实时卡（stream-domain reducer）经 `console.reducer.terminalStatusLabel` + `console.reducer.enforcement.*` 取词，两端口径一致；`tool_call_result.enforcement` 缺省（旧 server）按协议注释回退 direct 呈现。非 bash_run 工具无终端卡，不受影响。

## 0.18.1

No changes in this release.

## 0.18.0

No changes in this release.

## 0.17.0

### Minor Changes

- 6fe0ae6: M1 硬底线（命令沙箱与硬底线机制规划，docs/design/sandbox-hardfloor-plan.md）：`bash_run` 危险命令与 `fs_write`/`fs_edit` 敏感路径命中时强制挂起人工审批——语义为 escalate-to-human，任何权限模式（含 auto）不可跳过，审批超时仍走既有 fail-closed deny。覆盖递归删除大盘（`rm -rf /` 等）、管道执行远程脚本（`curl | sh`、`iex (iwr …)`）、磁盘/引导破坏（`mkfs`/`dd of=/dev/…`/`Format-Volume`）、权限/账户破坏、关闭安全软件、凭据目录触碰（`~/.ssh`/`~/.aws`）与 shell rc / `.git` 写入。配套：`bash_run` 工具描述如实化（移除不成立的路径围栏承诺）、`sandbox-demo.ts` 更名 `demo-turn.ts`（澄清与沙箱机制无关）、审批卡人话警告标题与 `data.floor` 附加标记（协议非严格校验，零协议改动）。
  
  M2 macOS Seatbelt 沙箱：新增 `SandboxProvider` 抽象（`direct` 兜底 = 现状零回归）与 `SeatbeltSandboxProvider`——`sandbox-exec -f <profile>` 包装 bash 命令（macOS 自带零安装），SBPL profile 按 policy 哈希渲染落盘；三道 fail-closed 闸：probe（seatbelt 可用性 + 沙箱不可嵌套检测）→ 墙体验证（会话首个 bash 前真墙内四项断言：工作区可读/凭据目录不可读/直连外网失败/env 无密钥，按 policy 哈希缓存）→ 内核强制。墙立不起来 = 结构化拒绝（多行诊断 + `sandboxRefused` 标记），绝不降级直跑。配置中心新增 4 项（`sandboxProvider`/`sandboxNetworkProfile`/`sandboxNetworkHosts`/`sandboxExtraReadPaths`，全带 envLock，服务器级、工作区不可覆盖）；`sandboxProvider ≠ direct` 时 `bashEnvPolicy=inherit` 强制降 `safe`。CLI 新增 `vuagent sandbox status`（对齐 paths 风格）与 doctor sandbox 检查项。
  
  M3 出口 allowlist 代理：服务进程内本地 HTTP 代理（`node:http` + CONNECT 隧道，零新依赖），按 `sandboxNetworkHosts`（`host:port` 精确 / `host` 全端口 / IPv6 字面量）校验；拒绝时 403 响应体**报出主机名与放行指引**（curl/git 经 stderr 喂回模型）并写 `EGRESS_DENIED` 运维事件；allowlist 支持运行中热更新（无需重启代理/沙箱）。allowlist 档下 seatbelt wrap 自动注入 `HTTP_PROXY/HTTPS_PROXY/NO_PROXY`（三键已在 env 白名单）并在 SBPL 放行本地代理端口——走代理与不走代理的程序均被墙覆盖；Windows 无 OS 网络墙，代理为软约束（残余风险按 §6/§9 文档披露）。
  
  M5 审计与自主权阶梯：工具调用事件（`suspended` / `tool_call_result`）与审批卡新增 `enforcement`（direct / seatbelt / windows-account）与 `floor`（硬底线命中标记）字段——逐调用记录隔离强度与强制挂起原因，protocol 附加字段向后兼容。审批卡新增第三选项「本会话总是允许」：批准本次并写会话级 allowlist（`SessionEntity.approvalAllowlist`），后续同类调用免挂起；**硬底线永不进白名单**——守卫链 floor 优先于阶梯，且审批路由写前用 `evaluateHardFloor` 复判（客户端伪造 scope=session 也无效，纵深防御）；UI 对硬底线卡不渲染该入口。

## 0.16.0

### Minor Changes

- 5ccb821: Console 宿主 i18n：全部用户可见文案迁移至键目录（`console.*` 键空间 582 键，zh-CN 默认 / en-US 内置），复用 `@vuagent/ui` 的零依赖 locale 基建（不引入 vue-i18n）。
  
  - `mountConsole(el, options)` 新增 `locale: "zh-CN" | "en-US"` 选项（默认 zh-CN），挂载时合并 `ui 目录 + console 目录` 后 app 级 provide；
  - 组件用法（`<Console />`）下 console 组件经 `useConsoleCopy` 取词：跟随 Provider 注入，无 Provider 时回退合并 zh 目录（单组件挂载/测试无需包 Provider）；
  - 模块级纯函数（api 客户端 / stream reducer / 审批分流等）默认 `defaultConsoleCopy`，调用方可注入 `t` 跟随语言；
  - 设置中心描述表（SETTINGS_TABS / TOOL_RISK_META 等）改为存 i18n 键、消费方解析。
  
  行为零变化：默认 zh-CN 目录值与迁移前字面量逐字一致（console-app 226 项测试通过）。

## 0.15.0

### Patch Changes

- 3186a20: refactor(ui)!: 图标依赖迁移 lucide-vue-next → @lucide/vue
  
  全仓 ~65 处 import 位点机械替换；@vuagent/ui 运行时依赖更名至
  @lucide/vue@^1.88.0，lib 构建同步把 @lucide/vue（含子路径）加入
  rollup external——发布物不再内联图标源码。「零运行时依赖」叙事
  更新为「精简依赖」（运行时依赖 @lucide/vue 与 markdown-it）。
  
  BREAKING CHANGE：直接依赖 lucide-vue-next 的宿主需同步替换依赖
  声明与 import；经 @vuagent/ui 间接消费的宿主无感（依赖由包声明
  自动带入）。

## 0.14.0

No changes in this release.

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

### Patch Changes

- dfce342: fix(console): 流式输出中点「新建会话」后输入框无法输入
  
  `isRunning` 曾是「当前正查看会话」的手工镜像 ref,进入查看态的三个入口中
  `startNewChat()` 漏同步——上一会话流式期间点「新建会话」,残留的
  `isRunning=true` 使欢迎页 Composer 被整体禁用无法输入;且后台流结束时镜像仅在
  「目标=当前查看」时复位(此时 activeSessionId 已置空),永不复位,输入框锁死
  直到手动切回某个会话。连带影响:handleSend 误入队、「压缩当前会话」菜单误禁用。
  
  根治:删除镜像 ref,`isRunning` 改为从 `sessionRunningMap + activeSessionId`
  computed 派生(registry 单一事实源),切换会话/新建会话/后台流收尾均自动跟随,
  消灭「多入口镜像失同步」这一类问题;一并移除零读消费者的 `activeAbortController`
  镜像(useTurnAbort 的 onStopped 回写钩子随之删除)。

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

No changes in this release.

## 0.10.0

No changes in this release.

## 0.9.0

No changes in this release.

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

- 5cc76ab: 新建供应商时可直接「添加模型」，不必先点「创建供应商」：面板在「新建中」态放行模型表单，
  点「添加模型」会先落库供应商（名称/类型/端点/密钥），再进入添加模型流程；
  空表单提交有明确校验提示（「请填写模型名称与模型标识」）。空供应商态的引导文案同步更新。
- eb3bc5a: 修复「点新建工作区却让我手打路径」的两个根因：
  
  1. **取消被当成失败**：原生框点取消时 osascript 以 `用户已取消 (-128)` 非零退出，旧实现一律回 500，前端于是「降级」成手动输入路径。现在接口区分三态——`200 {cancelled:true}`（静默）、`201 workspace`（选中）、`503 PICKER_UNAVAILABLE`（带可执行 hint：装 zenity / 从图形终端启动）、`409 PICKER_BUSY`（已有一个框在等，不叠框）；原生框改用 execFile 传参（免 shell 引号问题）并有 10 分钟上限。
  2. **自托管 console 的写请求全部 403**（更严重）：Origin 白名单只有 dev 端口（5173/4173/6991/6995），而 CLI 把 console 托管在 `127.0.0.1:6880`，浏览器对 POST/PATCH/DELETE 会带 `Origin: http://127.0.0.1:6880` → 新建工作区/新建会话/发消息/审批全部被拒（GET 无 Origin 所以列表能看，容易误判「后端正常」）。现在放行「Origin 的 host == 请求 Host 且为回环地址」的同源请求；DNS rebinding 仍被挡（攻击者域名重绑时 Host/Origin 同为该域名，非回环）。

## 0.7.1

### Patch Changes

- 938186f: 修复 0.7.0 生产 console 样式崩坏：结构抽取后 `apps/console` 薄壳只调 `mountConsole()`，漏了 `@vuagent/ui/tokens.css` 与 `shell.css` 的引入——发布产物里没有 `--va-*` 设计令牌（全部样式留白）、`body` 带 8px 默认外边距、`html/body/#app` 满高链断裂（控制台被压成半屏）。
  
  修法：把令牌与页面基础样式的引入下沉到 `@vuagent/console-app` 入口，任何宿主（生产壳 / 开发壳 / 第三方）import 即自动带上，杜绝「某个壳忘了引」的漂移。同时给 `scripts/check-pack.mjs` 增加**产物样式自足性**门禁：console 包必须自带 `--va-bg` / `--va-ink` 令牌、`.va-console` 组件样式与满高布局，否则发布前直接失败（这类缺陷此前能一路发到 npm）。

## 0.7.0

### Minor Changes

- e9353b9: Console 结构抽取（T16）：`@vuagent/console` 的生产产物改由新的 `apps/console` 薄壳产出（一句 `mountConsole` 挂载），源码库 `@vuagent/console-app`（私有）由生产壳与开发壳 `apps/playground` 共用——「开发看到什么 = 生产看到什么」。产物仍为纯静态包（`dist/index.html` + assets、零运行时依赖），`@vuagent/cli` 的包内解析路径不变。
- d484f41: CLI 与 Console 首发：`npm i -g @vuagent/cli` 后 `vuagent` 一条命令起 harness 服务 + console（同端口同源）。数据目录规范：默认 `~/.vuagent`（`--data-dir` / `VUAGENT_HOME` 可覆盖，`--db` 只覆盖库文件），`vuagent paths` 打印每条路径及来源；同一数据目录第二实例默认拒绝（退出码 3）；`--port 0` 随机端口、`--workspace` 免选目录、`--no-open` / CI 下自动不开浏览器；优雅停机先关库后删锁。
