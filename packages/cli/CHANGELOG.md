# @vuagent/cli

## 0.24.0

### Patch Changes

- Updated dependencies [bcb7cd0]
- Updated dependencies [7f3d211]
- Updated dependencies [8abc0ff]
- Updated dependencies [17e5f78]
- Updated dependencies [3105d5d]
  - @vuagent/console@0.24.0
  - @vuagent/server@0.24.0
  - @vuagent/envoy@0.24.0

## 0.23.1

### Patch Changes

- Updated dependencies [263cb32]
  - @vuagent/server@0.23.1
  - @vuagent/envoy@0.23.1
  - @vuagent/console@0.23.1

## 0.23.0

### Minor Changes

- 1efa067: **envoy 子进程：续跑、工具面白名单、管道契约强化**
  
  - `resumeOf`：换 `llm.profileId` 引用原 missionId，复用子会话最新 checkpoint 断点继续执行（已完成工作不重做）；工作区不一致/无 checkpoint/缺 workspacePath 快照 → fail-closed 拒绝；
  - 工具面白名单起步：技能/MCP 缺省关闭（envelope.tools 显式 opt-in），编排工具不注册（嵌套派发结构性禁止）；
  - 管道契约：出站事件统一 pv 协议 stamp；消费裁决行后回 `action_ack` 回执（送达闭环，消除「父已放行、子静默等待」盲区）；
  - cli：`envoy run` 强制透传 process.stdin——漏传即裁决回写通道断，「父已放行、子静默等待」挂死（用户实测缺陷，附回归测试）。

### Patch Changes

- Updated dependencies [1efa067]
- Updated dependencies [1efa067]
  - @vuagent/server@0.23.0
  - @vuagent/envoy@0.23.0
  - @vuagent/console@0.23.0

## 0.22.0

### Patch Changes

- Updated dependencies [0b8b09e]
  - @vuagent/server@0.22.0
  - @vuagent/console@0.22.0

## 0.21.0

### Patch Changes

- Updated dependencies [d65ba97]
- Updated dependencies [b757462]
- Updated dependencies [b757462]
- Updated dependencies [b757462]
  - @vuagent/server@0.21.0
  - @vuagent/console@0.21.0

## 0.20.0

### Patch Changes

- Updated dependencies [f146587]
- Updated dependencies [782f3ee]
- Updated dependencies [8456f18]
- Updated dependencies [b216064]
- Updated dependencies [9a045de]
- Updated dependencies [05aa6f1]
- Updated dependencies [c7db7e1]
  - @vuagent/console@0.20.0
  - @vuagent/server@0.20.0

## 0.19.0

### Patch Changes

- Updated dependencies [4799034]
- Updated dependencies [a18593b]
- Updated dependencies [3440562]
- Updated dependencies [686f93a]
- Updated dependencies [70f3e29]
- Updated dependencies [f57cf2f]
- Updated dependencies [e28406c]
- Updated dependencies [7a69f95]
- Updated dependencies [73727fc]
- Updated dependencies [f26906f]
  - @vuagent/server@0.19.0
  - @vuagent/console@0.19.0

## 0.18.2

### Patch Changes

- 11478d6: seatbelt 沙箱 macOS 27 兼容：双形态自适应（修复 macOS 27.2 上开启沙箱后所有 bash_run 被拒）。
  
  根因（本机实证）：macOS 27.2 内核进程启动链路（ignition）在 `(deny default)` 起步的 SBPL profile 下直接 SIGABRT 子进程（stdout/stderr 全空、~14ms）——经典 deny-default 形态在新系统整体不可用，probe 失败 → bash_run 全部被拒（fail-closed）。另发现 M3 代理放行子句旧语法 `to ip "127.0.0.1:P"` 在 27.2 编译报错（要求 `localhost`）。
  
  修复：probe 先试经典 deny-default 形态（旧 macOS 字节不变），失败自动回落 **allow-deny 写隔离墙**——`(allow default)` + `(deny file-write*)` + 可写根放行（形态与 DSH 生产实现 @deepseek-ai/dsh-sandbox-local 同构，真机实证可用）；墙形态进 policy 哈希（profile 文件/墙验缓存互不串用）；墙体验证断言集随形态分流（allow-deny 验「工作区内可写 + 工作区外不可写 + env 净化」，凭据/断网断言不适用）；两种形态均不可用才合并诊断 fail-closed。语义取舍如实披露：allow-deny 形态只保证写墙，读与网络不受系统级限制（读侧由 env 净化与 fs 工具应用层围栏承担）。配套：probe 失败诊断不再吞空 stderr（`??` 短路 bug），SIGABRT/SIGKILL 等信号终止形态可归因；server README 与 docs 双语更新；macOS 27.2 真机集成测试端到端通过。
- Updated dependencies [b7db7cd]
- Updated dependencies [ae6d28f]
- Updated dependencies [11478d6]
- Updated dependencies [c9d4993]
  - @vuagent/server@0.18.2
  - @vuagent/console@0.18.2

## 0.18.1

### Patch Changes

- @vuagent/console@0.18.1
  - @vuagent/server@0.18.1

## 0.18.0

### Patch Changes

- @vuagent/server@0.18.0
  - @vuagent/console@0.18.0

## 0.17.0

### Minor Changes

- 6fe0ae6: M1 硬底线（命令沙箱与硬底线机制规划，docs/design/sandbox-hardfloor-plan.md）：`bash_run` 危险命令与 `fs_write`/`fs_edit` 敏感路径命中时强制挂起人工审批——语义为 escalate-to-human，任何权限模式（含 auto）不可跳过，审批超时仍走既有 fail-closed deny。覆盖递归删除大盘（`rm -rf /` 等）、管道执行远程脚本（`curl | sh`、`iex (iwr …)`）、磁盘/引导破坏（`mkfs`/`dd of=/dev/…`/`Format-Volume`）、权限/账户破坏、关闭安全软件、凭据目录触碰（`~/.ssh`/`~/.aws`）与 shell rc / `.git` 写入。配套：`bash_run` 工具描述如实化（移除不成立的路径围栏承诺）、`sandbox-demo.ts` 更名 `demo-turn.ts`（澄清与沙箱机制无关）、审批卡人话警告标题与 `data.floor` 附加标记（协议非严格校验，零协议改动）。
  
  M2 macOS Seatbelt 沙箱：新增 `SandboxProvider` 抽象（`direct` 兜底 = 现状零回归）与 `SeatbeltSandboxProvider`——`sandbox-exec -f <profile>` 包装 bash 命令（macOS 自带零安装），SBPL profile 按 policy 哈希渲染落盘；三道 fail-closed 闸：probe（seatbelt 可用性 + 沙箱不可嵌套检测）→ 墙体验证（会话首个 bash 前真墙内四项断言：工作区可读/凭据目录不可读/直连外网失败/env 无密钥，按 policy 哈希缓存）→ 内核强制。墙立不起来 = 结构化拒绝（多行诊断 + `sandboxRefused` 标记），绝不降级直跑。配置中心新增 4 项（`sandboxProvider`/`sandboxNetworkProfile`/`sandboxNetworkHosts`/`sandboxExtraReadPaths`，全带 envLock，服务器级、工作区不可覆盖）；`sandboxProvider ≠ direct` 时 `bashEnvPolicy=inherit` 强制降 `safe`。CLI 新增 `vuagent sandbox status`（对齐 paths 风格）与 doctor sandbox 检查项。
  
  M3 出口 allowlist 代理：服务进程内本地 HTTP 代理（`node:http` + CONNECT 隧道，零新依赖），按 `sandboxNetworkHosts`（`host:port` 精确 / `host` 全端口 / IPv6 字面量）校验；拒绝时 403 响应体**报出主机名与放行指引**（curl/git 经 stderr 喂回模型）并写 `EGRESS_DENIED` 运维事件；allowlist 支持运行中热更新（无需重启代理/沙箱）。allowlist 档下 seatbelt wrap 自动注入 `HTTP_PROXY/HTTPS_PROXY/NO_PROXY`（三键已在 env 白名单）并在 SBPL 放行本地代理端口——走代理与不走代理的程序均被墙覆盖；Windows 无 OS 网络墙，代理为软约束（残余风险按 §6/§9 文档披露）。
  
  M5 审计与自主权阶梯：工具调用事件（`suspended` / `tool_call_result`）与审批卡新增 `enforcement`（direct / seatbelt / windows-account）与 `floor`（硬底线命中标记）字段——逐调用记录隔离强度与强制挂起原因，protocol 附加字段向后兼容。审批卡新增第三选项「本会话总是允许」：批准本次并写会话级 allowlist（`SessionEntity.approvalAllowlist`），后续同类调用免挂起；**硬底线永不进白名单**——守卫链 floor 优先于阶梯，且审批路由写前用 `evaluateHardFloor` 复判（客户端伪造 scope=session 也无效，纵深防御）；UI 对硬底线卡不渲染该入口。
- 75a1f0a: M4-W2 Windows 账户沙箱（docs/design/sandbox-hardfloor-plan.md §7）：`sandboxProvider` 新增 `windows-account` 档——`bash_run` 命令以低权隐藏本地账户（`vua_sbx`，仅 Users 组）执行，对其他用户 profile（`~/.ssh` 等）默认零 NTFS 权限，工作区经 icacls 授予 Modify、凭据目录显式 Deny。机制要点：一次性 provisioning（管理员，密码就地生成 + DPAPI 落盘 + 登录 UI 隐藏）→ ACL 同步免管理员（属主 WriteDAC）→ runner 通道 `Start-Process -Credential` 执行（执行期免管理员、密码不上命令行）→ 三道 fail-closed 闸（probe / 墙体验证 / NTFS 内核强制），墙体验证缓存含凭据目录存在位图（验证后新建目录自动补种 Deny 重验）。Windows 软网络墙补闸：allowlist 档代理未就绪 = 拒绝执行（macOS 仍有 SBPL 物理断网兜底）。配套：`vuagent sandbox status` 与 doctor 识别新档位（doctor 增 win32 沙箱检查项），enforcement 审计字段接入真值，`bashEnvPolicy=inherit` 在任一档沙箱下强制降 safe；新增 windows.yml CI（windows-latest 真机跑集成测试：建户/立墙/越界断言/变异验证，CLI Windows 冒烟一并覆盖 T19）。

### Patch Changes

- Updated dependencies [6fe0ae6]
- Updated dependencies [75a1f0a]
  - @vuagent/server@0.17.0
  - @vuagent/console@0.17.0

## 0.16.0

### Minor Changes

- c0a3aac: CLI i18n（Phase 3）：命令输出文案迁移至键目录（115 键），支持语言切换。
  
  - 新增 `--lang zh|en` 命令行 flag 与 `VUAGENT_LANG` 环境变量（flag > env > 默认 zh）；
  - 新增 `packages/cli/src/locale/`（零跨包 locale import），导出 `resolveCliCopy(lang)` / `normalizeLang` / `CliCopyFn`；
  - 覆盖 main/doctor/backup/export-import/migrate/prune 的全部用户可见输出（含 help 文本与报错）；`--json` 机器可读输出的键值不变；
  - zh-CN 默认输出与迁移前逐字一致（既有 30 项测试零改动通过）。

### Patch Changes

- Updated dependencies [5ccb821]
- Updated dependencies [c0a3aac]
  - @vuagent/console@0.16.0
  - @vuagent/server@0.16.0

## 0.15.0

### Patch Changes

- Updated dependencies [3186a20]
- Updated dependencies [3186a20]
  - @vuagent/console@0.15.0
  - @vuagent/server@0.15.0

## 0.14.0

### Patch Changes

- Updated dependencies [bb3e154]
- Updated dependencies [79a3a56]
  - @vuagent/server@0.14.0
  - @vuagent/console@0.14.0

## 0.13.0

### Patch Changes

- Updated dependencies [dfce342]
- Updated dependencies [12f3f0a]
  - @vuagent/console@0.13.0
  - @vuagent/server@0.13.0

## 0.12.1

### Patch Changes

- Updated dependencies [eb5721d]
  - @vuagent/console@0.12.1
  - @vuagent/server@0.12.1

## 0.12.0

### Patch Changes

- Updated dependencies [078486b]
- Updated dependencies [4e33e7a]
  - @vuagent/server@0.12.0
  - @vuagent/console@0.12.0

## 0.11.0

### Patch Changes

- Updated dependencies [9af683f]
- Updated dependencies [998f4ec]
- Updated dependencies [3201bd7]
  - @vuagent/server@0.11.0
  - @vuagent/console@0.11.0

## 0.10.0

### Patch Changes

- Updated dependencies [89c1091]
  - @vuagent/server@0.10.0
  - @vuagent/console@0.10.0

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

- Updated dependencies [0f18245]
- Updated dependencies [270d5a2]
  - @vuagent/server@0.9.0
  - @vuagent/console@0.9.0

## 0.8.0

### Patch Changes

- Updated dependencies [5cc76ab]
- Updated dependencies [eb3bc5a]
- Updated dependencies [180d4bf]
  - @vuagent/console@0.8.0
  - @vuagent/server@0.8.0

## 0.7.1

### Patch Changes

- Updated dependencies [938186f]
  - @vuagent/console@0.7.1
  - @vuagent/server@0.7.1

## 0.7.0

### Minor Changes

- d484f41: CLI 与 Console 首发：`npm i -g @vuagent/cli` 后 `vuagent` 一条命令起 harness 服务 + console（同端口同源）。数据目录规范：默认 `~/.vuagent`（`--data-dir` / `VUAGENT_HOME` 可覆盖，`--db` 只覆盖库文件），`vuagent paths` 打印每条路径及来源；同一数据目录第二实例默认拒绝（退出码 3）；`--port 0` 随机端口、`--workspace` 免选目录、`--no-open` / CI 下自动不开浏览器；优雅停机先关库后删锁。

### Patch Changes

- Updated dependencies [e9353b9]
- Updated dependencies [d484f41]
  - @vuagent/console@0.7.0
  - @vuagent/server@0.7.0

## 0.7.0-next.0

### Minor Changes

- d484f41: CLI 与 Console 首发：`npm i -g @vuagent/cli` 后 `vuagent` 一条命令起 harness 服务 + console（同端口同源）。数据目录规范：默认 `~/.vuagent`（`--data-dir` / `VUAGENT_HOME` 可覆盖，`--db` 只覆盖库文件），`vuagent paths` 打印每条路径及来源；同一数据目录第二实例默认拒绝（退出码 3）；`--port 0` 随机端口、`--workspace` 免选目录、`--no-open` / CI 下自动不开浏览器；优雅停机先关库后删锁。

### Patch Changes

- Updated dependencies [d484f41]
  - @vuagent/console@0.7.0-next.0
  - @vuagent/server@0.7.0-next.0
