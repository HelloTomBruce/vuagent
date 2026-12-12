# 权限模型与 HITL 审批挂起

> 安全性是企业级 Agent 落地的命门。`@vuagent/server` 采用“同源声明、交集裁决、真·协程挂起”的三重防线，确保敏感操作处于完全受控状态。

---

## 权限模型：交集解析与 Fail-Closed 原则

系统支持三种安全模式：
1. `auto`：全自动模式（仅用于纯只读、无破坏性工具，极少全局开启）；
2. `review`：人机协同审批模式（遇中高风险工具必须人工点击授权）；
3. `read-only`：只读防护模式（拦截一切写工具与命令行工具）。

### 1. 严格交集求值
每次请求的最终生效模式，取 **请求级配置 ∩ 会话级配置**，并且始终由**更严格的一方生效**：
```text
           请求级: auto   ∩   会话级: review   ──▶ 生效: review
           请求级: review ∩   会话级: read-only──▶ 生效: read-only
```
如果请求未声明权限，服务端默认采用 `review` 模式；如果传入了未识别的模式字符串，系统强制降级为 `review`——**安全语义绝对 Fail-Closed，绝不默认放行**。

### 2. Deny-Wins 审批覆盖
在配置工具审批策略时，遵循 **Deny-Wins（拒绝优先）** 准则：
* 配置文件可以为低风险工具追加人工审批；
* 但配置文件**绝不能**私自豁免已被引擎标记为高风险的系统工具（如 `bash`、`fs_write`）。安全项只能升，不能降。

### 3. 同源提示词声明
告诉大模型的规则，与服务端工具守卫执行的规则，出自**同一个纯函数计算**。
这从根本上杜绝了“提示词里说可以做，结果调用被拦截”，或者“提示词说要审批，结果工具直接执行了”的模型-代码认知漂移。

### 4. 硬底线：任何模式都不可跳过

交集与 deny-wins 决定「要不要审批」，硬底线决定「**有些操作永远必须审批**」——它不信任权限模式，也不信任配置：

* **危险命令**（POSIX / Windows 双表）：递归删除大盘（`rm -rf /`；按命令段逐段判定，`rm foo && rm -rf /` 同样命中）、管道执行远程脚本（`curl … | sh`）、磁盘/引导破坏（`mkfs`、`dd of=/dev/…`）、权限/账户破坏、关闭安全软件、触碰凭据目录（`~/.ssh`、`$HOME/.aws`、`/Users/x/.ssh` 同等对待）；
* **敏感路径**：`fs_write` / `fs_edit` 写向 `.ssh` / `.aws` / `.gnupg` / `.vuagent` / `.git` 或 shell rc 文件；
* 命中即在**任何权限模式（含 `auto`）**下强制挂起审批，`requiresApproval=false` 放行不了；无人应答走既有超时 fail-closed 拒绝；
* 只匹配高置信模式（`rm -rf node_modules`、无管道的 `curl` 不命中）——误报成本是一次人工放行，漏报由下面的命令沙箱兜底。

---

## 命令沙箱与出口白名单（opt-in，当前仅 macOS）

`security.sandboxProvider = seatbelt` 时，`bash_run` 的每条命令都在 macOS 系统沙箱（`sandbox-exec`）内执行；默认 `direct` 保持零回归。

四项配置都在 `security` 命名空间、均为**服务器级**（工作区 / 会话不可覆盖，防被 clone 的仓库自降围栏），并各带一个部署级 env 锁：

| 配置项 | env 锁 | 取值 | 说明 |
|---|---|---|---|
| `security.sandboxProvider` | `VUAGENT_SANDBOX_PROVIDER` | `direct`（默认）/ `seatbelt` | 关（直接执行）/ 开（macOS 系统沙箱） |
| `security.sandboxNetworkProfile` | `VUAGENT_SANDBOX_NETWORK_PROFILE` | `allowlist`（默认）/ `open` | 受限：只放行白名单；放开：网络全通，但文件限制仍然生效 |
| `security.sandboxNetworkHosts` | `VUAGENT_SANDBOX_NETWORK_HOSTS` | 逗号分隔 `host:port` | 留空＝完全断网；改完下一条命令即生效 |
| `security.sandboxExtraReadPaths` | `VUAGENT_SANDBOX_EXTRA_READ_PATHS` | 逗号分隔绝对路径 | 沙箱内**可读不可写**；`~/.nvm`、`~/.cargo` 不开，node / git 这类工具链会被自己挡在门外 |

开启后 `bashEnvPolicy = inherit` 会被强制降为 `safe`——否则父进程环境本身就是一条越狱通道。

* **三道 fail-closed 闸**：probe（可用性 + 嵌套检测）→ 墙体验证（首个命令前四项断言：工作区可读 / 凭据目录不可读 / 直连外网失败 / 环境无密钥）→ 内核强制；
* **立不起来就拒绝**：诊断多行返回（含 `sandboxRefused` 标记），绝不降级为无沙箱执行；
* **只包 bash**：`fs_*` 的路径围栏仍是应用层；
* **出口**：allowlist 档下网络只经本地代理，按 `security.sandboxNetworkHosts` 逐主机放行（热更新），拒绝时报出主机名并写 `EGRESS_DENIED` 运维事件。

**平台支持**：macOS（`sandbox-exec`）已实现；Linux / Windows 尚未接入 OS 级沙箱。Windows 没有系统级网络墙这一残余风险如实披露——在该平台请依赖「硬底线 + 人工审批 + 审计」三层。`vuagent sandbox status` 可现场体检（配置来源 `env > 库内设置 > 默认`、平台支持、系统沙箱自检）。

---

## 自主权阶梯：会话级白名单

审批卡除「拒绝 / 批准」外提供第三选项「**本会话总是允许**」：批准本次并把工具名写入会话的 `approvalAllowlist`，后续同类调用免挂起，会话结束即失效。

**硬底线永不进白名单**：守卫链 floor 优先 → 审批路由写前复判（伪造 `scope=session` 无效）→ UI 对硬底线卡不渲染该入口。此外只有未声明 `interaction` 的执行类工具可入表。


---

## HITL 审批：真·协程挂起（Promise 语义）

市面上许多实现采用“写入数据库等待位 ➔ 前端定时 1 秒轮询数据库 ➔ 命中后再触发回调”的低效做法，这会导致高延迟和大量无谓的数据库 IO。

Vuagent 采用现代异步的 **协程挂起机制**：

```text
1. 执行段命中高风险工具
   │
   ▼
2. 创建异步挂起 Promise，句柄注册到 SessionPendingActionManager
   │
   ▼
3. 下发 suspended 事件，协程暂停在内存中（完全不占 CPU 计算）
   │
   ▼
4. 用户在前端点击审批，回调 POST /api/action/:id
   │
   ▼
5. 句柄立即 resolve()，挂起协程零延迟被唤醒，继续后续工具调用
```

---

## 检查点落库与崩溃自愈

如果服务端在协程挂起等待用户审批的这几分钟里，机器遭遇突发重启，会发生什么？

* **挂起即快照**：在协程挂起的瞬间，当前轮次的完整上下文快照、待决工具参数和 `actionId` 会同步落入持久化仓储（SQLite/Redis）；
* **重启恢复**：服务重新启动后，恢复扫描器会把挂起的任务诚实地还原为等待态；用户在前端重新连接后，依然能看到审批卡片并正常点击唤醒，**绝不会把任务吞掉或变成死锁状态**。

---

## 超时看门狗

每个挂起动作均绑定看门狗定时器：
* 默认超时（如 60 秒）未收到决策，看门狗自动触发 `reject(new TimeoutError())`；
* 协程被自动唤醒并安全终止该操作，向前端广播 `aborted` 事件；
* 彻底杜绝协程在内存中无限期泄漏。
