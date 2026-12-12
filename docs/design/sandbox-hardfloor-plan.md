# 命令沙箱与硬底线机制规划（Sandbox & Hard Floors）

> 状态：M0/M1/M2/M3/M5 已实施（2026-12-11）；M4-W2 已实施（2026-12-12，账户沙箱 + CI windows-latest 真机验证；W3 仍为可选重型档未实施）。
> M4-W2 实施注记（两处对 §7 原要点的修订，均有据）：①**执行通道弃用 schtasks**（每次注册需管理员 + 密码出现在命令行可被本机任意进程读取），改 PowerShell `Start-Process -Credential`（CreateProcessWithLogonW，执行期免管理员；密码只以 DPAPI blob 落盘——正是原计划的密码存储要求）；②**账户单例化**（`vua_sbx` 不按 policy 哈希派生——避免账户蔓延与 ACL 发散），provisioning 一次性需管理员（建户/隐藏 UI/就地生成密码 DPAPI 落盘），ACL 同步免管理员（icacls 属主 WriteDAC）。评审实证修复：墙体验证缓存键加入凭据目录存在位图（验证后新建的凭据目录自动补种 Deny 并重验）。
> M3 实施注记：HITL 卡"仅本次/总是"自动写 allowlist 的闭环留作后续（需 config 写工具或审批回调接线）——当前闭环为：403 响应体报主机名喂回模型 → 模型转告用户 → 用户经 console 配置 `sandboxNetworkHosts` → 运行中热更新即时生效；`EGRESS_DENIED` 运维事件可 grep。
> M5 实施注记：审计字段为 `enforcement` + `floor`（`suspended` / `tool_call_result` / 审批卡三处）；阶梯为审批卡第三选项「本会话总是允许」→ `SessionEntity.approvalAllowlist`（工具名级，会话结束失效）。**硬底线永不进白名单**：守卫链 floor 优先，且审批路由写前 `evaluateHardFloor` 复判（UI 不渲染入口是第二道防线而非唯一防线）。
> 关联：安全基线 `src/security.ts`（TASK-011/085）、bash 环境净化（TASK-088）、日志脱敏（TASK-089）、敏感值通道 secret store（TASK-092）、守卫链（TASK-071）、权限模式（TASK-014）
> 性质：总纲规划（M0/M1 可评审后先行实施；M2 起按里程碑逐个出详细设计）
> 外部参照：[OpenWorker](https://github.com/andrewyng/openworker)「Governed by design」四层治理模型与 macOS Seatbelt / Windows 隐藏账户沙箱方案（MIT，本文仅借鉴设计思想）

---

## 0. 结论先行

1. **vuagent server 今天是"闸门型"而非"沙箱型" harness**：拦得住 agent 的申请（HITL 审批、deny-wins、权限交集），拦不住被批准的那条命令本身——`bash_run` 是裸 `child_process.exec`，`~/.ssh`、`~/.aws` 照读、网络出口全通。本规划补齐 OS 级沙箱与硬底线，让治理闭环。
2. **四层对照现状**：第 2 层（审批）已完整实现且有亮点（审批超时 fail-closed 到 deny、审批卡落库）；第 1 层（硬底线）只有半条（工作区 read-only 闸门）；第 4 层（OS 沙箱）与网络出口控制完全缺失。本规划补第 1 层与第 4 层。
3. **平台策略分级**：macOS 用系统自带 Seatbelt（`sandbox-exec`，零安装，Claude Code / Codex 同款路径）；Windows 无可从 Node 直接使用的等价物，分三级递进（W1 硬底线+出口代理 → W2 隐藏本地账户 → W3 Windows Sandbox 可选），每级诚实标注残余风险。
4. **默认 `direct` 零回归**：沙箱是显式 opt-in 的服务器级配置；墙立不起来是**拒绝会话**而非降级直跑（对齐 `resolveBindPlan` 的 refuse 语义）；沙箱设置工作区不可覆盖（防被 clone 的仓库自降围栏）。
5. **发布节奏**：M0（描述如实化）+ M1（硬底线）先行独立发布——纯增量、零风险、全平台即得；M2/M3（Seatbelt + 出口代理）为主打特性；M4（Windows 账户方案）与 M5（审计/阶梯）跟进。

---

## 1. 背景与缺口

### 1.1 威胁模型

传统沙箱防"用户主动安装的恶意软件"；Agent 沙箱防"**被信任的助手被它读到的内容劫持**"（confused deputy）：模型执行的命令本质是 LLM 输出，而 LLM 上下文可被污染（恶意仓库文件、网页、issue 评论、邮件正文都是注入入口）。因此：

> **凡是模型能被说服去做的事，都不算安全控制。控制只能放在内核、代理、宿主进程这些 prompt 够不着的地方。**

### 1.2 四层治理对照

| 层 | OpenWorker 定义 | vuagent 现状 | 缺口 |
|---|---|---|---|
| 1. 硬底线 | 危险/不可逆操作永远 human-only，任何模式不可降 | 工作区 read-only 闸门（任何模式含 auto 拦写工具，`tool-guards.ts` 守卫 2） | 危险命令/路径清单 |
| 2. 自主权阶梯 | 审批 → 常设规则 → 白名单，逐步升级可撤销 | 权限交集 + deny-wins + HITL 挂起落库 ✅（无升级路径、无 reviewer 模型/熔断） | 阶梯（M5 可选） |
| 3. 审计链路 | 逐调用记录审批来源与 enforcement 级别 | 审批卡落库（approved/denied + reason + resolvedAt）✅ | enforcement 级别字段 |
| 4. 沙箱 | 墙内是空的（密钥不存在）、出口白名单、墙体验证 fail-closed | ❌ 无（`bash-tool.ts:157` 裸 exec；`sandbox-demo.ts` 是无 Key 演示脚本，非沙箱） | **本规划主体** |

### 1.3 已有资产（本规划的地基大半已在）

| 资产 | 在沙箱机制中的角色 |
|---|---|
| 守卫链 `tool-guards.ts`（固定裁决序，首个失败短路） | 硬底线守卫的插入点——加一个 guard，不动执行器 |
| deny-wins 语义（存储的 `false` 无效，安全项只升不降） | 硬底线天然不可被工具配置放行 |
| `buildChildEnv` 白名单 + 密钥键名剥离（TASK-088） | env 层"密钥不存在而非被拒绝"，已对齐沙箱哲学；proxy 变量已在白名单（出口代理接线是现成的） |
| secret store（TASK-092：明文永不进模型上下文） | 沙箱内凭据分享（远期）的值通道 |
| `resolveBindPlan` fail-closed 拒绝启动 + 多行诊断文案 | 墙体验证的语义与 UX 范式 |
| 配置中心 `config-schema.ts`（`envLock` / `risk:"high"` / 运行中生效） | 沙箱配置的注册方式 |
| 审批卡落库 + 180s 超时 deny（action-hub `reason:"timeout"`） | "无人值守永不自批"已有 |
| `vuagent doctor` 体检 | 沙箱可用性探测的落点 |

---

## 2. 核心抽象：SandboxProvider（M1 前置，随 M2 落地）

```ts
// src/core/sandbox/types.ts
export interface SandboxPolicy {
  writableRoots: string[];        // 会话可写根：workspace.rootPath
  extraReadPaths: string[];       // 用户显式开启的只读路径（工具链等）
  networkProfile: "allowlist" | "open";  // open 时文件墙仍在
  proxyPort: number;              // allowlist 生效时的本地代理端口
}

export interface WrappedCommand {
  command: string;                // 可能被包装（sandbox-exec -f profile …）
  env: Record<string, string>;    // 净化 + 代理变量注入后的子进程环境
  cwd: string;
}

export interface SandboxProvider {
  readonly name: "seatbelt" | "windows-account" | "direct";
  /** 启动前探测：墙能不能立起来？不能则拒绝（fail-closed，缓存结果） */
  probe(): Promise<{ ok: boolean; reason?: string }>;
  /** 包装一条命令；墙立不起来时抛出结构化拒绝（含修复指引） */
  wrap(cmd: string, policy: SandboxPolicy): Promise<WrappedCommand>;
}

// server.ts 宿主注入点，对齐 SecretStore 先例（options.sandboxProvider）：
createHarnessServer({ sandboxProvider: resolveSandboxProvider(config) })
```

- `direct` provider 即现状（裸 exec + env 净化），保证零回归与全平台兜底；
- `bash-tool.ts` 工厂化改造：`createBashRunTool` 增加第二注入参数 `resolveSandbox`（与 `resolveEnvPolicy` 同模式，配置中心驱动、运行中改档逐次生效）。

---

## 3. M0：修"描述 vs 现实"差距（0.5 天，先行合入）

1. **`bash-tool.ts` 描述如实化**：现行描述"读取/写入工作区外路径可能被沙箱策略拒绝"对 bash **不成立**（`resolveInWorkspace` 只挂在 fs_* 三件套上；bash 无路径围栏）——模型会被误导性承诺带偏。改为："bash 命令当前不受工作区路径围栏限制（仅 fs_read/fs_write/fs_edit 受限），越界读写不会被拦截，勿依赖此假设"。沙箱上线后再改回并注明 enforcement 级别。
2. **`sandbox-demo.ts` 更名 `demo-turn.ts`**：它不是沙箱（无 Key 演示分支），名字已造成两次检索误导；注释注明"与 M2 沙箱机制无关"。

---

## 4. M1：硬底线（2-3 天，跨平台，无 OS 依赖，可独立发布）

### 4.1 危险命令匹配器（纯函数）

**新文件 `src/core/dangerous-commands.ts`**：

```ts
export type DangerousVerdict =
  | { floor: true; label: string; reason: string }   // human-only：任何模式（含 auto）强制挂起审批
  | { floor: false };

export function matchDangerousCommand(
  cmd: string,
  platform: NodeJS.Platform
): DangerousVerdict;
```

v1 模式表（POSIX 与 Windows 双套；**语义是 escalate-to-human 而非静默拦截**，对齐 OpenWorker "they always escalate to you"）：

| 类别 | POSIX | Windows（cmd / PowerShell） |
|---|---|---|
| 递归删除大盘 | `rm -rf /`、`rm -rf ~`、`rm -rf .*` | `rd /s /q C:\`、`Remove-Item -Recurse -Force ~`、`del /f /s /q C:\*` |
| 管道执行远程脚本 | `curl … \| sh`、`wget … \| bash` | `iex (iwr …)`、`Invoke-Expression (New-Object Net.WebClient)` |
| 磁盘/引导破坏 | `mkfs`、`dd of=/dev/…`、`diskutil eraseDisk` | `Format-Volume`、`bcdedit`、`vssadmin delete shadows` |
| 权限/账户 | `chmod -R 777 /` | `net user … /delete`、`icacls … /grant` 系统目录 |
| 安全软件 | — | `Set-MpPreference -DisableRealtime…` |
| 凭据目录触碰（沙箱未启用时） | `cat ~/.ssh/*`、`cp ~/.aws …` | 同左 |

匹配器纪律：只匹配**高置信模式**（宁可漏不可误伤日常命令），误报由用户审批卡放行即可、漏报由 M2 沙箱兜底——两层互为保险。

### 4.2 接线：守卫链最前端插入 `hardFloorGuard`

`tool-guards.ts` 的 `TOOL_GUARDS` 数组头部新增（**数组顺序是契约面**，注释同步更新裁决序说明）：

- `bash_run` 命中 → 无视 `mode`（含 auto）强制 `state.requiresApproval = true`，并写 `state.hardFloor = { label, reason }`；
- **不可被 `toolCfg.requiresApproval=false` 放行**——deny-wins 已保证"安全项只升不降"，硬底线复用同一裁决；
- `fs_write` / `fs_edit` 走同函数对目标路径匹配（`.ssh` / `.aws` / `.git` / shell rc 文件，相对 `workspace.rootPath` 与已知 home 绝对路径双口径），与 `resolveInWorkspace` 并联；
- 审批卡 `data.floor = "hard-floor"` + 人话 reason——`@vuagent/protocol` 零改动（附加字段向后兼容，stream-schema 校验策略为非严格、不设 `additionalProperties:false`），UI 无需发版即可忽略未知字段；
- 审批超时（180s）走既有 fail-closed deny 路径——"无人值守永不自批"免费获得。

**⚠️ 实现要点：`approvalDecision` 的覆盖语义必须同步修改（2026-12-11 代码验证发现）**

现有守卫 4 `approvalDecision` 在 review 模式对 `state.requiresApproval` 是**整体覆盖**而非累积
（`tool-guards.ts:105-110`），由此产生硬底线绕过风险：

- `bash_run`（`requiresApproval:true` + `riskLevel:"high"`）被覆盖后仍为 true，无影响；
- 但 `fs_write` / `fs_edit` 的 `requiresApproval=false`——review 模式下 `hardFloorGuard` 置 true 后
  会被守卫 4 覆盖回 false，**硬底线被静默放行**（如 `fs_write` 写 `~/.ssh/authorized_keys`）。

修法二选一：
- **a) 推荐**：`approvalDecision` 推导时保留 floor 标记——`state.requiresApproval = state.hardFloor !== undefined || (既有推导)`；`hardFloorGuard` 维持数组头部，满足 4.3 的守卫顺序契约；
- b) 将 `hardFloorGuard` 移到 `approvalDecision` 之后、`paramGate` 之前——但违反"先于一切短路守卫"契约（read-only 闸门短路时硬底线标记来不及写入，诊断语义受损），不推荐。

> **已按方案 a 落地**（2026-12-11）：`hardFloorGuard`（守卫 0，导出供测试断言头部契约）+ `approvalDecision` floor 保留 + `ToolGuardState.hardFloor` 字段；守卫链 6→7，既有契约测试（`pipeline.test.ts`）同步更新。

附注：auto 模式下 `approvalDecision` 不写 `requiresApproval`（现状仅 review 模式推导），头部守卫写入的 true 自然保留；风险仅在 review 模式的覆盖路径。现状佐证："auto × bash_run 免审批直接执行"是现行行为（`permission-matrix.test.ts:269`），M1 落地后该文件需新增"危险命令在 auto 下仍挂起"用例。

### 4.3 测试

- `dangerous-commands.test.ts`：表驱动（POSIX/Windows 双模式、大小写、引号变体）；
- `permission-matrix.test.ts` 扩展：**auto 模式下硬底线仍挂起**、deny-wins 对 `floor` 的不可放行、**review 模式 `fs_write` 命中 floor（如写 `~/.ssh`）仍挂起**（回归：`approvalDecision` 覆盖不得冲掉 floor 标记，见 4.2 实现要点）；
- `tool-guards.test.ts`（新增）：守卫顺序契约——硬底线守卫先于一切短路守卫。

---

## 5. M2：macOS Seatbelt 沙箱（5-8 天，主战场）

### 5.1 Profile 渲染（纯函数）

**新文件 `src/core/sandbox/profile-seatbelt.ts`**：由 `SandboxPolicy` 渲染 SBPL（模板字符串 + 路径转义单测）：

```lisp
(version 1)
(deny default)
; 系统只读
(allow read (subpath "/usr") (subpath "/bin") (subpath "/System") (subpath "/Library"))
; 会话可写 + 私有 tmp（TMPDIR 通道已有）
(allow write (subpath "{{WORKSPACE}}") (subpath "{{PRIVATE_TMP}}"))
; 额外只读：用户逐项开启的工具链（~/.nvm 等）
(allow read (subpath "{{EXTRA_READ_1}}"))
; 网络：全关，仅放行本地代理端口
(allow network* (local ip "localhost:{{PROXY_PORT}}"))
(allow process-exec) (allow sysctl-read)
```

要点：
- `sandbox-exec` 随 macOS 自带（Apple 未文档化，Claude Code / Codex 同款），**零安装依赖**，Apple Silicon / Intel 通用；子进程自动继承 profile（内核强制）；
- `node` 解释器路径与 dyld 缓存必须在只读白名单，否则 node 起不来——首次调通按"墙内探测报错驱动"逐项补白名单，预留 1 天调参预算；
- profile 进程启动即固定 → 中途加目录 = 重启沙箱（实现上随 M2 直接接受此约束，会话内提示 agent）。

### 5.2 墙体验证 `wall-check.ts`（fail-closed）

会话首个 bash 调用前，在沙箱内跑探测脚本，四项断言：

```text
1) 工作区可读                    2) ~/.vuagent / ~/.ssh 不可读（连 ls 都不行）
3) 直连 github.com:443 失败（仅代理端口通）   4) printenv 无密钥类变量
```

任一不成立 → 拒绝该次调用并返回多行诊断（原因 + 修复指引，对齐 `resolveBindPlan` 文案风格），**绝不降级 direct 直跑**；结果按 policy 哈希缓存在 provider 实例。

### 5.3 嵌套防护

macOS 沙箱不可嵌套：server 自身已在沙箱内时 `probe()` 返回拒绝（"本服务已在另一个沙箱内，拒绝沙箱会话启动"）。`vuagent doctor` 新增 `sandbox` 检查项：seatbelt 可用性、嵌套状态、W2（远期）账户状态。

### 5.4 配置接线（`config-schema.ts` `security` 段，全部带 `envLock`）

| key | 类型 | 默认 | 说明 |
|---|---|---|---|
| `sandboxProvider` | select | `direct` | `direct` / `seatbelt`（仅 macOS 展示该选项）；`risk:"high"`，`envLock: VUAGENT_SANDBOX_PROVIDER` |
| `sandboxNetworkProfile` | select | `allowlist` | `allowlist` / `open`（文件墙仍在） |
| `sandboxNetworkHosts` | string | `""` | 逗号分隔 `host:port`，运行中热更新 |
| `sandboxExtraReadPaths` | string | `""` | 逗号分隔绝对路径 |

配置项归入「安全」设置页（与默认权限模式、网络边界同页；`bashEnvPolicy` 仍留在「工具策略」）。
配套联动校验（config-resolver）：**`sandboxProvider ≠ direct` 时 `bashEnvPolicy=inherit` 强制降为 `safe`**——否则密钥被显式传进墙内，与沙箱语义矛盾。

CLI：`vuagent sandbox status`（对齐 `vuagent paths` 风格）；默认 `direct`，doctor 在 darwin 上提示可开启。

---

## 6. M3：出口 allowlist 代理（3-4 天，跨平台纯 TS）

**新文件 `src/core/sandbox/egress-proxy.ts`**（`node:http` + CONNECT 隧道，零新依赖）：

- 服务进程内起本地 HTTP 代理（随机端口），按 `host:port` allowlist 校验；拒绝时**报出主机名**并写入 event-sink；
- 沙箱 env 注入 `HTTP_PROXY / HTTPS_PROXY / NO_PROXY`——这三个键已在 `BASH_ENV_SAFE_KEYS`（bash-tool.ts:57-62，含大小写共 6 键），**接线现成**；
- 不走代理变量的程序：macOS 由 seatbelt 网络子句兜底（只放行代理端口，物理无路）；Windows 下无 OS 网络墙，此残余风险**写入文档**（OpenWorker 同样依赖 proxy 变量，诚实披露）；
- 反馈闭环：被拒主机诊断喂回模型 → 模型发起 HITL 卡"请求放行 `github.com:443`" → 用户选**仅本次 / 总是 / 拒绝** → `sandboxNetworkHosts` 运行中热更新（config-resolver 已支持），无需重启沙箱；"仅本次"记录在会话 Access 清单，随会话结束失效。

---

## 7. M4：Windows 方案（分级递进，5-8 天，每级标注残余风险）

| 级别 | 机制 | 文件墙 | 网络墙 | 依赖 | 版本 |
|---|---|---|---|---|---|
| W1 | 硬底线 + 出口代理 + env 净化（M1+M3 全平台生效） | ❌ | 代理（软） | 无 | 0.16 即得 |
| W2 | ✅ 已实施（2026-12-12）：隐藏本地账户（OpenWorker 同款） | ✅ 账户无 profile 权限 | 代理（软） | 一次性管理员授权 | 0.17 |
| W3 | Windows Sandbox（.wsb） | ✅ VM 级 | VM NAT | Pro/Enterprise + 虚拟化，启动秒级 | 可选重型档（未实施） |

**W2 实现终稿**（`src/core/sandbox/windows-account.ts`，与上方注记的两处修订为准）：
- 账户 provisioning：`net user vua_sbx <随机密码> /add`（仅 Users 组）+ 登录 UI 隐藏（SpecialAccounts\UserList）+ **密码脚本内 RNG 就地生成**（明文不经过 Node、不上命令行）+ DPAPI 加密落「库文件同级 sandbox/」（`ConvertFrom-SecureString`，绑定本机 + 服务运行账户——必须以运行服务的同一账户提升执行）；一次性执行，doctor / `sandbox status` 检测账户与凭据可解密性；
- 以该账户执行：`powershell -File runner.ps1`（runner 解密凭据 → `Start-Process -Credential -Wait -PassThru` 跑子批处理 → 转发输出 → 透传退出码 → 自清理）；子批处理 = set 净化环境 + 代理变量 + cd 工作区 + 用户命令；
- ACL 同步（每个新「policy 哈希 + 存在位图」一次，免管理员）：工作区 `(OI)(CI)M`、extraReadPaths `(OI)(CI)RX`、凭据目录显式 `(OI)(CI)F` Deny（第二道防线，账户默认无权限是第一道）；
- 软网络墙的 fail-closed 补闸：Windows 无 OS 网络墙，allowlist 档代理未就绪 = **拒绝执行**（macOS 此时仍有 SBPL 物理断网兜底，语义不同）；
- 文档明写残余风险：账户间 IPC、命名管道、已安装服务攻击面仍在；超时强杀可能留沙箱账户孤儿进程——"W2 是文件墙，不是监狱"。

**Windows 特有适配**：`bash_run` 在 Windows 经 `exec` 默认走 `cmd.exe`（工具描述注明"POSIX 为 /bin/sh -c；Windows 为 cmd /c"）；危险命令匹配器 Phase M1 已含双模式表；CI 上纯函数单测全平台跑，W2 集成测试 `describe.skipIf(process.platform !== "win32")` 在 **GitHub 托管 windows-latest**（runneradmin 即本地管理员，满足 net user/icacls 前提，无需自托管 runner）真跑——含建户/立墙/越界断言与两项变异验证（后建凭据目录补种 Deny、密钥变量进墙必拒）。

---

## 8. M5：审计与自主权阶梯（3 天，可选延伸）

1. **审计增强**：每个工具调用事件增加 `enforcement: "direct" | "seatbelt" | "windows-account"` 与硬底线命中标记——审批卡已落库，加字段即可（对齐 OpenWorker"每个结果标注哪个模式产出"）；
2. **阶梯**：审批卡增加第三按钮"本会话总是允许此工具" → 写会话级 allowlist（session 仓库新字段）→ `approvalDecision` 守卫在 HITL 前查表；**硬底线不进 allowlist**（阶梯止步于第 1 层之上）。

---

## 9. 兼容性矩阵与不变式

| 平台 | 机制 | 文件墙 | 网络墙 | 降级行为 |
|---|---|---|---|---|
| macOS 12+（AS/Intel） | Seatbelt | ✅ | seatbelt + 代理 | probe 失败 → 拒绝会话，不裸跑 |
| Windows 10/11 x64（W1） | 硬底线 + 代理 | ❌（审批兜底） | 代理（软） | 文档披露 |
| Windows（W2，opt-in） | 隐藏账户 | ✅ | 代理（软） | 账户/凭据缺失 → 拒绝执行（fail-closed，指引 provisioning）；代理未就绪（allowlist 档）→ 拒绝执行 |
| Windows Pro（W3，opt-in） | VM | ✅ | VM NAT | 不满足 → 回落 W2/W1 |
| Linux（宿主部署，范围外） | 备注 | 后续 bubblewrap/Docker | 代理 ✅ | direct |

全平台不变式（写进设计决策）：
1. 默认 `direct`，升级不改变现有行为（零回归承诺）；
2. 沙箱是**服务器级配置**，工作区/会话无权覆盖（现有配置中心天然满足；决策记录明示"防仓库自降围栏"）；
3. 墙立不起来 ≠ 降级直跑，是拒绝（`resolveBindPlan` 同语义）；
4. `bashEnvPolicy=inherit` 与沙箱互斥（强制降 `safe`）。

---

## 10. 测试计划

- **单测（全平台 CI）**：profile 渲染快照、dangerous-commands 表驱动（POSIX/Windows）、wall-check（mock fs/probe）、代理 allowlist（真实 http + CONNECT）、守卫链顺序契约；
- **集成（`skipIf` 按平台）**：macOS 真 sandbox-exec：`ls /`（拒）+ `ls workspace`（过）+ `curl`（拒）；Windows W2 在 windows-latest job 真跑（托管 runner 即管理员，纠正「仅自托管」的原估计）：建户 → 立墙 → 工作区可读写 / 凭据目录 Access denied / 代理变量就位 + 变异验证（后建目录补 Deny、密钥进墙必拒）；
- **e2e（playground 剧本）**：墙内跑命令 → 触碰白名单外主机 → HITL 卡请求放行 → 热更新成功 → 复跑通过；
- **doctor**：sandbox 段输出 provider / probe 结果 / 嵌套检测 / W2 账户与凭据状态（已实施）。

---

## 11. 里程碑与估时

| 里程碑 | 内容 | 估时 | 发布 |
|---|---|---|---|
| M0 | ✅ 已实施（2026-12-11）：描述如实化 + demo 改名 | 0.5 天 | 随下一个 patch |
| M1 | ✅ 已实施（2026-12-11）：硬底线（跨平台，独立价值） | 2-3 天 | 0.17 |
| M2 | ✅ 已实施（2026-12-11）：Seatbelt + wall-check + 嵌套防护（真墙四项断言在干净 macOS 终端跑；agent/CI 沙箱内运行时嵌套防护按设计拒绝） | 5-8 天 | 0.17 |
| M3 | ✅ 已实施（2026-12-11）：出口代理 + 热更新（HITL 卡自动放行留尾巴，见顶部注记；W1 达成） | 3-4 天 | 0.17 |
| M4 | ✅ 已实施（2026-12-12）：Windows W2（账户方案；通道修订为 Start-Process -Credential，账户单例，CI windows-latest 真机验证） | 5-8 天 | 0.17 |
| M5 | ✅ 已实施（2026-12-11）：审计字段（enforcement/floor）+ 自主权阶梯（会话白名单，硬底线不可进） | 3 天 | 0.18 |

**风险清单**：
- seatbelt profile 首次调通过程琐碎（node/dyld/git 链）——探测驱动逐项补白名单，预留 1 天调参预算；
- Windows addon 引入编译链——已规避（M4-W2 落地未引入任何编译依赖；原生 addon 仅作为远期可选优化）；
- `bashTimeoutCeilingMs` 在沙箱下需复核（沙箱内进程杀干净依赖 executor SIGKILL 路径，现有 `timedOut` 逻辑可复用）；
- 匹配器误报/漏报——只收高置信模式，误报由审批卡人肉放行，漏报由 M2 沙箱兜底。

---

## 12. 开放问题（评审时定）

1. `sandboxProvider` 默认值：坚持 `direct`（零回归优先），还是 darwin 上 `doctor` 通过后建议式开启（不自动）？——建议：默认 `direct`，doctor 仅提示；
2. 硬底线清单是否需要按工作区类型（如 CI 容器内）整体降级关闭？——建议：不支持降级，容器场景用户直接用 `direct` + 自行管边界；
3. M5 阶梯的 allowlist 粒度（工具级 vs 工具+参数指纹级）——建议：v1 工具级，参数指纹留待真实误放案例驱动。
