---
"@vuagent/protocol": minor
"@vuagent/server": minor
"@vuagent/ui": minor
"@vuagent/cli": minor
"@vuagent/console": minor
---

M1 硬底线（命令沙箱与硬底线机制规划，docs/design/sandbox-hardfloor-plan.md）：`bash_run` 危险命令与 `fs_write`/`fs_edit` 敏感路径命中时强制挂起人工审批——语义为 escalate-to-human，任何权限模式（含 auto）不可跳过，审批超时仍走既有 fail-closed deny。覆盖递归删除大盘（`rm -rf /` 等）、管道执行远程脚本（`curl | sh`、`iex (iwr …)`）、磁盘/引导破坏（`mkfs`/`dd of=/dev/…`/`Format-Volume`）、权限/账户破坏、关闭安全软件、凭据目录触碰（`~/.ssh`/`~/.aws`）与 shell rc / `.git` 写入。配套：`bash_run` 工具描述如实化（移除不成立的路径围栏承诺）、`sandbox-demo.ts` 更名 `demo-turn.ts`（澄清与沙箱机制无关）、审批卡人话警告标题与 `data.floor` 附加标记（协议非严格校验，零协议改动）。

M2 macOS Seatbelt 沙箱：新增 `SandboxProvider` 抽象（`direct` 兜底 = 现状零回归）与 `SeatbeltSandboxProvider`——`sandbox-exec -f <profile>` 包装 bash 命令（macOS 自带零安装），SBPL profile 按 policy 哈希渲染落盘；三道 fail-closed 闸：probe（seatbelt 可用性 + 沙箱不可嵌套检测）→ 墙体验证（会话首个 bash 前真墙内四项断言：工作区可读/凭据目录不可读/直连外网失败/env 无密钥，按 policy 哈希缓存）→ 内核强制。墙立不起来 = 结构化拒绝（多行诊断 + `sandboxRefused` 标记），绝不降级直跑。配置中心新增 4 项（`sandboxProvider`/`sandboxNetworkProfile`/`sandboxNetworkHosts`/`sandboxExtraReadPaths`，全带 envLock，服务器级、工作区不可覆盖）；`sandboxProvider ≠ direct` 时 `bashEnvPolicy=inherit` 强制降 `safe`。CLI 新增 `vuagent sandbox status`（对齐 paths 风格）与 doctor sandbox 检查项。

M3 出口 allowlist 代理：服务进程内本地 HTTP 代理（`node:http` + CONNECT 隧道，零新依赖），按 `sandboxNetworkHosts`（`host:port` 精确 / `host` 全端口 / IPv6 字面量）校验；拒绝时 403 响应体**报出主机名与放行指引**（curl/git 经 stderr 喂回模型）并写 `EGRESS_DENIED` 运维事件；allowlist 支持运行中热更新（无需重启代理/沙箱）。allowlist 档下 seatbelt wrap 自动注入 `HTTP_PROXY/HTTPS_PROXY/NO_PROXY`（三键已在 env 白名单）并在 SBPL 放行本地代理端口——走代理与不走代理的程序均被墙覆盖；Windows 无 OS 网络墙，代理为软约束（残余风险按 §6/§9 文档披露）。

M5 审计与自主权阶梯：工具调用事件（`suspended` / `tool_call_result`）与审批卡新增 `enforcement`（direct / seatbelt / windows-account）与 `floor`（硬底线命中标记）字段——逐调用记录隔离强度与强制挂起原因，protocol 附加字段向后兼容。审批卡新增第三选项「本会话总是允许」：批准本次并写会话级 allowlist（`SessionEntity.approvalAllowlist`），后续同类调用免挂起；**硬底线永不进白名单**——守卫链 floor 优先于阶梯，且审批路由写前用 `evaluateHardFloor` 复判（客户端伪造 scope=session 也无效，纵深防御）；UI 对硬底线卡不渲染该入口。
