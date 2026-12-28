# Envoy 设计：面向 Agent 的 Headless Harness

> 状态：**已评审 / P0 实施完成**（TASK-152~156，2026-12-24）
> 定位：server 现为 console harness（人机、SSE、HITL 面板）；envoy 是**同一内核的第二张脸**——控制平面从"人"换成"agent"，供编排器 / CI / 父会话以子进程方式派发任务。
> 前置洞察：eval runner（packages/eval）已用 `createHarnessServer + MemoryStorageDriver + EvalAutoApproveHub` 验证"无 UI 直连内核"可行——envoy 本质是把该调用模式产品化。
> 非本设计：多租户、A2A 协议、任务市场（P3）、递归编排细节（P2 另立文档）。
>
> **P0 落地注记（实施中的契约演进，均已在 §正文更新）：**
> - 命名定稿 envoy（词族 mission/envelope/report），包 `packages/envoy`，CLI `vuagent envoy run`（前置拦截自含参数面）；
> - 数据落库**改拍分库**（§5.1/§5.2）：`missions.db` + RoutingStorageDriver（配置/档案路由主库、`harness_config` 写即抛=安全地板机械强制），server 主库零改动；
> - 审批**不设 console 代批**（§6）：escalate 只有派发方一条裁决通路（stdio 回写），`tools:["*"]` 通配规则为 eval 全自动批准的合法表达；
> - `finishTaskMode=enforced` 经 tighten-only 配置 overlay 读路径强制（§8），交付断言无 ServerOptions 注入位，P0 用构造后 services 回填（server 正式注入位是后续契约增量）；
> - 自举验收（§9 P0）：eval runner 场景经 `scenarioToEnvelope` 编译回环、轮次预算从 envelope 契约取用（runner 的 mock 注入/事件保真路径保留，envelope resume 字段随 P1）；真实模型 eval 需 OPENAI_API_KEY（本机未设，$0 自测全绿）。

---

## 0. 改动点总览（落点矩阵）

| 改动点 | 新增 | 改动（既有包增量） | 风险 |
|---|---|---|---|
| **A. envoy 包骨架** | `packages/envoy/`（envelope/report schema、policy hub、进程组装） | 无 | 低 |
| **B. Mission Envelope 契约** | `src/envelope.ts`（TypeBox，specVersion 协商） | 无 | 低 |
| **C. PolicyActionHub** | `src/policy-hub.ts`（策略 DSL → ActionHub 包装，EvalAutoApproveHub 先例） | 复用既有 `ServerOptions.actionHub` 注入位（eval P0 已确立），零改动 | 中（策略默认值） |
| **D. CLI `envoy` 子命令** | `packages/cli/src/commands/envoy.ts`（薄壳：解析 spec → 调 A） | cli/main.ts 命令表 +1 | 低 |
| **E. stdio 双向通道** | `src/channel-stdio.ts`（NDJSON 事件出 / 裁决行入） | 无 | 中 |
| **F. 配置继承接线** | `src/config-inherit.ts`（数据目录仓储 → configResolver 同链解析） | 无（复用 config-resolver 全部逻辑） | 低 |
| **G. Report 落库与观测** | mission 会话/轮次/裁决落 `missions.db`（envoy 自有 schema，§5.1） | server 主库零改动；P1 观测面经 `@vuagent/envoy` 导出仓储跨库只读 | 低 |
| **H. serve 常驻模式（P1）** | `src/serve.ts`（dispatch API + MCP 适配器） | 无 | 中 |
| **I. console 任务观测面（P1）** | — | console 增"mission"只读列表 | 低 |

共性：全部改动点只消费既有包公开导出，**server 主库零改动**。

---

## 1. 定位与命名

### 1.1 词族

| 词汇 | 含义 |
|---|---|
| **envoy** | 特使——被派出去执行使命的执行单元（进程） |
| **mission** | 使命——一次派发的任务实体 |
| **envelope** | 国书——启动规范信封（§4） |
| **envoy report** | 复命——结构化结果报告（§5） |

落点：包 `@vuagent/envoy`｜CLI `vuagent envoy run`｜P1 API 前缀 `/api/v1/envoy/*`。
备注：与 Lyft Envoy Proxy（服务网格）同名但领域不同，scoped 包名无 npm 冲突，文档首现时点明定位即可。

### 1.2 交互契约对比（为什么是第二张脸，不是新 harness）

| 维度 | Console harness（现状） | Envoy |
|---|---|---|
| 调用方 | 人（浏览器） | agent / 编排器 / CI |
| 入口 | `POST /api/chat` + SSE | 子进程 spawn（P0）/ dispatch API（P1） |
| 交互节奏 | 多轮增量，人随时插话 | 单 mission 发射后收集，无中途插话 |
| 审批裁决 | 人点挂起面板 | 策略引擎：auto / deny / escalate→派发方 |
| 完成信号 | 人认为"够好了" | 预算耗尽 / deliverable 断言 / finish_task |
| 返回物 | 消息流 + 卡片 | exit code + EnvoyReport JSON |
| 会话 | 人长期持有 | mission 作用域临时会话 + lineage 归因 |

守住的性质：**agent 在环内执行，人在环外观测**。mission 的会话照常落库（打 `envoy` 标签），console 依然可只读回放轨迹；人随时可接管。

---

## 2. 内核复用分析（零重复实现清单）

| 内核资产 | 位置 | envoy 消费方式 |
|---|---|---|
| ReAct 循环 | `server/core/agent-loop.ts` | 原样复用 |
| 工具注册 / 沙箱 / MCP | tool-registry / sandbox / mcp-host | 原样复用 |
| HITL 挂起与裁决 | `server/core/action-hub.ts`（`resolveAction` 按 actionId 回调） | 接口不变，裁决者换为 PolicyActionHub |
| 显式终态协议 | `server/core/finish-task.ts`（`finish_task` + 可插拔 `DeliverableAssertion`） | EnvoyReport 的语义雏形；P0 建议 `finishTaskMode=enforced` 口径 |
| 并发租约 | `server/core/turn-lease.ts` | serve 模式任务级并发的基础 |
| 准入 / 限流 / 安全基线 | admission / security.ts | 机器 token 场景复用 |
| 配置中心 | config-schema / config-resolver | §9：同链解析，envoy 全量继承 |
| 存储 / 检查点 / 遥测 | storage / telemetry / otlp | 仓储类复用 + 独立驱动实例落 `missions.db`（§5.1） |
| 数据目录 | `resolveDataPaths` / `ensureDataDirs`（CLI 已导出） | envoy 进程复用同一数据目录解析 |

---

## 3. 启动规范：Mission Envelope（§4 契约）

三条立死的原则：

1. **argv 不带载荷**——prompt 等长文本不进命令行（`ps` 可见、转义地狱）；
2. **env 只带密钥**——`VUAGENT_ENVOY_PROVIDER_KEY` 等；
3. **一切信息进 envelope**——程序化调用方永不受 flag 解析漂移影响。

```jsonc
// cat mission.json | vuagent envoy run    （或 vuagent envoy run --spec mission.json）
{
  "specVersion": "1",                      // 契约版本；主版本不兼容 → 启动即失败并打印支持版本（对齐 server 426 协商思路）

  "mission": {
    "prompt": "...",                       // 或 promptFile: 绝对路径
    "workspace": "/abs/path/to/repo",      // 必填，工作目录即边界
    "title": "fix-login-retry",            // 可选，观测面显示
    "budget": {                            // ★ 必填——无预算不启动（红线，见 §11）
      "maxSteps": 40, "maxRunTokens": 200000, "timeoutMs": 1800000, "maxCostUsd": 1.0
    },
    "deliverables": { ... }                // 可选，喂给 DeliverableAssertion 的场景断言
  },

  "llm":     { "profileId": "glm-main" },  // 按引用，来源三级链见 §8
  "policy":  { "ref": "ci-safe" },         // 或 { "inline": {...} }，DSL 见 §6.2
  "tools":   { "mcp": ["github"], "skills": ["*"], "deny": ["terminal"] },

  "channel": { "report": "stdout-json", "progress": "stdio-ndjson" },  // §6
  "lineage": { "parentSessionId": "...", "traceId": "..." }            // 可选，归因派发方
}
```

### 3.1 envelope 覆盖白名单（对配置中心的唯一写通道）

envelope 能覆盖配置中心的键**仅限**：`budget`（min-merge，§9）、escalation 超时、`tools.deny` / `skills` 白名单（tighten-only）。白名单之外的键写了忽略——覆盖面小而可审计。先例：eval runner 的 `executionPatch` 就是"开轮前 patch 配置中心"的既有通道。

---

## 4. 出口契约：Exit Code + EnvoyReport

### 4.1 Exit Code 表（子命令作用域；顶层 CLI 既有 `3=实例锁` 语义不受影响）

| code | 语义 | 粗路由用途 |
|---|---|---|
| 0 | completed（deliverable 断言通过） | 成功 |
| 1 | failed（模型 / 基础设施错误） | 重试候选 |
| 2 | budget_exhausted | 换更大预算重试 |
| 3 | approval_denied（策略拒绝关键动作且不可绕过） | 权限问题，人工介入 |
| 4 | invalid_spec（envelope 校验失败，含 specVersion 不兼容） | 调用方 bug |
| 130 | cancelled（SIGINT / 派发方 kill） | 主动取消 |

### 4.2 EnvoyReport（结束前向 stdout 输出一行 JSON）

```jsonc
{
  "reportVersion": "1",
  "mission": { "title": "...", "workspace": "..." },
  "status": "completed | failed | budget_exhausted | approval_denied | cancelled",
  "finishReason": "explicit | natural | truncated | cancelled",   // 复用 finish-task 口径
  "summary": "模型自述（finish_task args 透传）",
  "deliverables": [ ... ],                                        // finish_task 交付物
  "artifacts": [{ "path": "...", "kind": "file" }],
  "sessionId": "...",                                              // 观测面回放入口
  "metrics": { "steps": 23, "tokensIn": 84000, "tokensOut": 5100, "costUsd": 0.31, "wallMs": 612000, "toolCalls": 41 },
  "policyDecisions": [{ "actionId": "...", "tool": "bash", "decision": "auto", "ruleId": "..." }],
  "error": { "code": "...", "message": "..." }                     // 仅 failed 时
}
```

红线：密钥永不出现于 argv、envelope、report；report 中模型侧只出现 provider/model 名 + token 数 + 成本。

---

## 5. 进程模型：P0 单开进程，P1 常驻 serve

**P0（主形态）**：每个 mission spawn 一个 `vuagent envoy run` 子进程。进程内**不起 Hono HTTP 层**（零端口零监听），直接内存组装 harness 内核（agent-loop + 工具 + 沙箱），组装口径与 eval runner 同款。崩溃隔离、资源隔离、进程退出即任务结束；任何语言任何编排器都会 spawn 子进程，是编排生态的最大公约数。

**P1（第二入口）**：`vuagent envoy serve` 起本地 dispatch API（`POST /api/v1/envoy/missions` 立即返回 missionId + 轮询 report；含 MCP stdio/HTTP 适配器），供高频派发、复用 MCP 连接与模型探测的编排器。两形态同包同内核同 envelope 契约，区别只是入口。冷启动开销 P0 接受，P1 由 serve 模式消化。

### 5.1 数据落库：`missions.db` 分库（2026-12-23 改拍）

决策演进：初拍"同库直写 + origin 字段过滤"。核实确认写面本身无竞态（驱动已带 `WAL + busy_timeout=5000`，实例锁防的是双 server"双主"UX 竞态，envoy 无交互面不受影响），但**查询面泄漏有四处**（会话列表 / 挂起面板 orphan 误判 / finops 明细 / isRunning），且"每个读出口都要记得过滤"是永久性纪律成本，未来新增端点极易漏。改拍**分库**：泄漏类问题整体消除，server 主库回归零改动。

布局：数据目录下第二个 well-known 文件 `missions.db`（数据目录规范随附条目）；envoy 进程**只读** server 主库（model profiles / secret-store / config 中心，§7 三级链不变），读写 `missions.db`。两库同在单一数据目录，CLI 数据目录故事不变。

写面清单（全部落 missions.db，envoy 自有 schema、自治迁移）：

| 数据 | 说明 |
|---|---|
| mission 会话主文档 / 轮次行 / checkpoint / 上下文归档 | 复用 server 仓储类 + 独立驱动实例，schema 版本由 envoy 包管理 |
| 策略裁决持久化（action persist 同构表） | 挂起 / resolve 全在自有库，orphan 误判无从发生 |
| finops 用量台账（mission 维度） | 唯一跨库语义，见下 |

保留条件（缩水版，P0 验收项）：
1. `missions.db` 用同款驱动与 PRAGMA（WAL + busy_timeout=5000）——多 envoy 并发写同一库仍需要；
2. 短事务纪律同前（按步持久化现状即满足）；
3. envoy 不取 server 实例锁，server 也不感知 missions.db；
4. 两库均须本地文件系统（WAL 约束）。

**唯一跨库语义：finops 全局窗口。** 有意共享的护栏只剩成本一处，两种口径：
- **P0**：语义重定义——全局窗口只计交互面；envoy 的护栏 = mission 必填预算（本就更紧、逐 mission 硬闸）。简单诚实，无共享写面。
- **P1（可选）**：极小 append-only 共享 cost ledger，两进程追加，恢复全局统一口径；append-only 短事务无泄漏面。

### 5.2 查询面隔离与观测（分库后）

四个泄漏点在分库下**自动消失**，无需 origin 字段与任何过滤代码：

| 泄漏点 | 同库方案的代价 | 分库后 |
|---|---|---|
| 工作区会话列表 `/api/sessions` | 谓词过滤 | ✅ 天然隔离（envoy 会话不在主库） |
| 挂起面板 `/api/action/suspended` | orphan 排除 | ✅ 裁决记录全在 missions.db |
| finops 明细视图 | 过滤 + opt-in | ✅ 天然隔离（窗口口径见 §5.1） |
| isRunning 假象 | 持久化 status 推导 | ✅ 观测面读 missions.db 自有状态 |

**workspace 软引用**：mission 记录存 workspace 路径 + 可选已注册 workspaceId 快照（软引用，悬挂可接受）——server 工作区表完全不动，原待拍板项"注册策略"随之消解：CI 临时路径天然可用，console 工作区列表零污染。

**观测面分期**：P0 = exit code + EnvoyReport + stdio NDJSON（派发方主通道，已够用）；P1 console mission 视图**跨库只读** missions.db——经 `@vuagent/envoy` 包导出的仓储读，schema 兼容由 envoy 包负责，server 只挂路由不碰库，"agent 在环内执行、人在环外观测"由此恢复。

**ops 命令**：backup 按数据目录整体备份，天然覆盖两文件；prune 增加 mission 保留策略（envoy 自治）；export-import 不涉及 missions.db（envoy 侧导入导出留 P2）。

### 5.3 部署布局矩阵与入口解析契约（2026-12-28 增补，0.23.0 事故复盘）

`resolveEnvoyLaunch`（server 侧 spawn envoy 子进程的入口解析）必须在**所有发布形态**下成立。唯一采用机制：**Node 模块解析定位包根**（`createRequire(import.meta.url).resolve("@vuagent/cli/package.json")`；子路径被 exports 收紧时退 bare 入口向上找最近 package.json——通用原语，非布局假设）。monorepo workspace 链接 / npm hoist / npm 嵌套 / pnpm store 对解析链是同一个问题；0.23.0 事故根因正是 `"../../../cli"` 式硬编码走查在嵌套布局下落空，重构后代码中不存在任何目录形状假设。

| 布局 | 形态 | @vuagent/cli 如何进入解析链 |
|---|---|---|
| A | monorepo dev | server devDependencies 声明 `@vuagent/cli: workspace:*` → pnpm 链接进 server/node_modules（dev 循环：cli 运行时依赖 server，仅 devDep 反向；发布产物不含 devDeps，零影响） |
| B | hoist 安装 | 解析链向上命中顶层兄弟 `@vuagent/cli` |
| C | **嵌套安装**（0.23.0 事故形态） | 解析链向上命中 `<prefix>/lib/node_modules/@vuagent/cli` |
| D | pnpm store | 解析链沿 store 链向上命中 `node_modules/@vuagent/cli` 符号链接 |

**解析链优先级（契约定案）**：

1. 显式 entry（`envoyEntry` 选项 / `VUAGENT_ENVOY_ENTRY` env）——部署方最后一句话权；
2. cli 包根内 `src/main.ts` 存在且 tsx 可解析 → **dev 形态 tsx 直跑源码**。tsx 的定位同机制：模块解析 tsx 包根 + 它**自声明的 `bin` 字段**（零 `.bin` 目录探测）。dev 分支优先级必须高于 dist：workspace 的 source-face 发布风格下 node 直跑 dist 会因 server main 指向 src/index.ts 而崩（ERR_MODULE_NOT_FOUND，真实环境复现过——特使秒 failed 无 report 的根因）；
3. 否则 cli 包根 `dist/main.js` → 编译产物形态；
4. 全落空 → fail-closed `ENTRY_NOT_FOUND`（错误信息附三条恢复路径）。

**验证面（与布局矩阵一一对应，缺一格即门禁缺口）**：布局 A（真实 monorepo）/ B / C / D（tmp fixture）/ dev 形态 fixture / hollow 包根（fail-closed 分支）参数化单测；`smoke-runtime.mjs` 断言 7 在**装出来的**安装树里真调 `resolveEnvoyLaunch()` 并拉子进程跑 `envoy --help`——两条冒烟以 `npm i -g --install-strategy=nested` 各自钉死一种真实布局（已实测）：`smoke:published` 单根安装 → **布局 C（事故形态）**；`cli:smoke` 六包多根安装 → 布局 B。覆盖边界如实声明：布局 D 的真实安装形态仅由单测 fixture 覆盖（两条门禁都用 npm 安装，pnpm store 布局 D 不会被任何门禁装出来）。教训：发布形态的解析逻辑 typecheck/单测全绿也可能从未被执行过，必须在安装树上真跑；门禁自身的输入（env 变量、安装策略）也要钉死，否则测的是运气。

---

## 6. 双向 stdio 通道（机器在环审批）

`channel.progress = "stdio-ndjson"` 时，stdout 变为 NDJSON 事件流：

```jsonc
// envoy → 派发方（stdout，逐行 NDJSON）
{ "type": "progress",  "step": 5, "tool": "bash", "ts": "..." }
{ "type": "suspended", "actionId": "a-1", "tool": "bash", "args": {...}, "reason": "policy:escalate" }
{ "type": "report",    ...EnvoyReport }          // 终态，最后一行

// 派发方 → envoy（stdin，逐行 NDJSON）
{ "type": "approval-response", "actionId": "a-1", "decision": "approve" | "deny" }
```

要点：
- 这是 MCP stdio 的同款模式——**单进程形态下"审批升级给派发方"不需要任何端口或回调**；
- 升级等待超时沿用 `execution.approvalTimeoutMs` 默认（policy 可收紧），超时按 policy `onTimeout`（默认 deny）裁决；
- 派发方不回写（管道关闭）→ 按超时口径 fail-closed；
- escalate 的裁决通路**只有派发方一条**（已拍板：不设 console 代批）：P0 为 stdio 回写，P1 serve 模式为 dispatch API 轮询/回调；人若要兜底，由派发方（编排 agent）自行实现，envoy 不感知。

### 6.2 策略 DSL（policy，inline 或 ref 预注册）

```yaml
default: deny            # 未声明的危险动作一律拒绝，保守默认
rules:
  - { id: read-only, tools: [read_file, grep, web_search], decision: auto }
  - { id: build,     tools: [bash], commandPrefix: ["pnpm ", "npm run ", "node "], decision: auto }
  - { id: risky,     tools: [bash], decision: escalate }
escalation: { onTimeout: deny }
```

合成次序（三道门串联）：per-tool `requiresApproval`（console 第零道门）→ `defaultPermissionMode`（第一道门）→ policy rules（第二道门裁决 auto/deny/escalate）。PolicyActionHub 实现 ActionHub 同接口，先例 `EvalAutoApproveHub`；每条裁决记入 `policyDecisions` 审计。

---

## 7. LLM 配置：三级来源，按引用优先

```
① envelope 内联 BYO（baseUrl/model/headers；密钥走 env VUAGENT_ENVOY_PROVIDER_KEY 注入）
        ↓ 未提供
② profileId 引用数据目录 —— 复用 CLI 单一数据目录（--data-dir 可覆盖），
   读 server 同款 ModelProfile 仓储 + secret-store；console 配好的档案直接可用
        ↓ 未提供
③ 纯 env 兜底 —— PROVIDER_API_KEY + model 名，与 driver-factory fallbackApiKeyEnv 同口径
```

场景覆盖：单机个人（②引用）、CI / 临时沙箱（①③显式注入）、编排器托管（编排器统一管理 profile，spec 只给 id）。密钥流向全程 env → secret-store → driver 一条路。

---

## 8. 配置继承：配置中心是唯一事实源

设置弹窗只是 config-schema 的表驱动视图，生效值永远走 `configResolver.resolve(ns)`。envoy 用数据目录仓储构造同一 resolver，**零成本继承全部 6 命名空间 26 项**。继承不是一刀切，按语义三类合成：

| 类别 | 字段 | 规则 |
|---|---|---|
| 🔒 安全地板 | security 全部（permissionMode / sandbox* / allowPrivateFetch / allowByoProvider）、tools.`bashEnvPolicy` | 继承且 mission 不可放宽；policy/tools 只能收紧 |
| ➖ 预算类 | execution.`maxSteps` / `maxRunTokens` / `turnTimeoutMs` / `maxConcurrentTurns` | min-merge：envelope 必填预算与存储值取更严者 |
| ✅ 行为类 | execution 行为键（retries / context* / parallelTools / modelFallbackIds / promptCaching / finishTaskMode）、tools 其余、prompt 全部、finops 成本窗口、references | 原样继承（同一个调教出来的人格） |

解析链：**env 锁（envLock 已有）> 安全地板 > envelope 白名单覆盖 > console 存储 > schema 默认值**。读口径保持逐轮实时（与 agent-loop 逐工具实时读 requiresApproval 一致），长任务响应中途改配置。

两个映射：`defaultPermissionMode` 是第一道门（§6.2）；`approvalTimeoutMs` 映射为等派发方回写的超时。`finishTaskMode` 建议 envoy 默认 enforced 口径（交付断言把关，防空跑收尾）。

**CI 裸奔模式**（无共享数据目录）：链条坍缩为 schema 默认值 + envLock + envelope 必填预算。安全类默认值本身 fail-safe（sandbox 默认开、allowPrivateFetch 默认关）；`maxSteps=0`（无上限）的宽松默认被"预算必填"红线兜住——**envoy 永不接受无预算 mission**。

---

## 9. 分期路线

- **P0 单进程薄层**：A~G 落点 + CLI 子命令 + stdio 通道 + 配置继承。验收：eval runner 改走 envelope 契约跑通全量套件（自举，无需新 e2e）。
- **P1 生态入口**：serve 常驻 dispatch API；MCP 适配器（dispatch / poll / cancel 暴露为 MCP 工具）；console mission 只读观测面（跨库只读 missions.db，§5.2）；escalate→派发方裁决通路（serve 模式为轮询/回调）。
- **P2 递归编排**：harness 会话内 `dispatch_task` 系统工具——父会话向另一 workspace 的 envoy 派发子任务（父挂起等子 report，对齐既有 suspension 机制）；profile/skill 预绑定；小规模 DAG。
- **P3 生态化**：A2A 协议、多租户、任务模板市场。

---

## 10. 安全红线汇总

1. envelope `budget` **必填**（maxSteps / timeoutMs / maxCostUsd；缺任一项启动即失败 exit 4）；
   `maxRunTokens` 可缺省（2026-12-24 语义定案）：未传 = 不设模型侧上限，走设置链
   execution.maxRunTokens（0 = 不限）——token 控制权归部署方设置，传入则 min-merge 只能收紧；
2. 策略默认 `deny`——未声明的危险动作一律拒绝；
3. 安全地板不可被 envelope / policy 放宽，只能收紧；
4. 密钥不进 argv / envelope / report / 日志；
5. sandbox 硬地板与 dangerous-commands 守卫原样生效，envoy 不设绕过位；
6. 每次 policy 裁决留审计（`policyDecisions`）。

---

## 11. 拍板记录与待拍板项

**已拍板：**
- ~~数据落库~~（2026-12-23，改拍）：初拍同库直写 + origin 过滤；复审发现四个查询面泄漏与永久性过滤纪律成本，改拍 **missions.db 分库**——决策演进与条件见 §5.1，泄漏消解见 §5.2。
- ~~escalate 人代批~~（2026-12-23）：不设 console 代批，审批完全由调用者承担——P0 stdio 回写，P1 serve 模式轮询/回调；人兜底由编排 agent 自行实现。
- ~~workspace 注册策略~~（2026-12-23，随分库消解）：mission 对 workspace 为软引用（路径 + 可选 id 快照），server 工作区表不动。

**待拍板：**
1. **envelope 覆盖白名单键集**：§3.1 为建议集，评审定稿后冻结为契约。
2. **包形态**：独立 `packages/envoy`（建议，对齐能力包下沉路径）vs CLI 内联。
3. **失败重试语义**：编排器侧重试（envoy 无状态，建议）vs envoy 内部重试。
4. **跨进程并发上限**：advisory 槽位锁 vs 文档化为部署关注点（P0 建议后者）。
5. **finops 全局口径**：P0 窗口只计交互面（envoy 由 mission 必填预算兜底）是否可接受；P1 要不要 append-only 共享 ledger 统一（§5.1）。
6. **编排工具组层次归位**（2026-12-28 立项）：dispatch 工具组 + supervisor 住 server 但 spawn 依赖图上层的 cli 入口，运行时控制流成环（server→spawn→cli→import→envoy→import→server）；上移 envoy 包 / 契约加固 / server 内置入口三方向的取舍与建议见 envoy-orchestration-p1-design.md §0.1。

---

## 修订记录（2026-12-25）

- **resumeOf 已落地**（§9 P0 时标注「随 P1」）：换 modelProfileId 引用原
  missionId，复用子会话最新 checkpoint 断点继续执行；工作区不一致 / 无
  checkpoint / 旧行缺 workspacePath 快照 → fail-closed 拒绝。
- **工具面白名单起步（TASK-165）**：role=envoy 的子 harness 技能/MCP 缺省
  关闭（envelope.tools 显式 opt-in）、编排工具不注册（嵌套派发禁止）。
- **stdio 通道（§6 增补）**：出站事件统一 pv 协议 stamp（server 侧版本漂移
  stderr 留痕）；子进程消费裁决行后回 `action_ack` 回执——「父已放行、子
  静默等待」从此可检测；stdin 必须构造期传入（attach 对缺省早退即挂死，
  cli 侧已有回归测试锁定）。
- **通知载体**：escalate/settled 送达派发方的形态改为 auto-turn prompt
  prose 行（结构化通知链删除）——见 envoy-event-queue-design.md §5。
- **监督面**：MissionSupervisor 拆分四模块 + 裁决 ack/悬挂提醒/缓冲裁剪，
  详见 envoy-orchestration-p1-design.md 修订记录。
- **入口解析契约定案（2026-12-28，0.23.0 事故复盘）**：§5.3 新增部署布局
  矩阵（monorepo / hoist / 嵌套 / pnpm store）与解析链优先级——Node 模块
  解析成为唯一入口定位机制（零目录形状假设）；验证面 = 五形态参数化单测 +
  hollow 包根 fail-closed 分支 + smoke-runtime 断言 7 安装树真跑
  （`--install-strategy=nested` 钉死事故布局，断言前强制清除
  `VUAGENT_ENVOY_ENTRY` 防门禁架空）。层次归位待拍板项见 §11 第 6 条。
