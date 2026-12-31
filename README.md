# Vuagent

[![npm](https://img.shields.io/npm/v/@vuagent/ui)](https://www.npmjs.com/package/@vuagent/ui)
[![docs](https://img.shields.io/badge/docs-hellotombruce.github.io%2Fvuagent-c2410c)](https://hellotombruce.github.io/vuagent/)
[![license](https://img.shields.io/badge/license-MIT-green)](./LICENSE)

> Vue 生态第一个 Agent Ops 工具箱：共享契约层 + 自研 Agent Harness 服务端 + 90 个运行时操作组件（计划 / 审批 / 表单 / 工具调用 / 上下文审视 / 收件箱）。

## 一条命令跑起来（0.7.0）

```bash
npm i -g @vuagent/cli
vuagent                      # harness 服务 + web console，同端口 6880
```

状态全部落在 `~/.vuagent`（`vuagent paths` 打印每条路径及来源），第二次启动会明确拒绝（单实例锁，退出码 3）。运维命令：`vuagent doctor`（体检：库完整性/WAL 体积/最大 turn 行/锁/端口/凭据）、`vuagent sandbox status`（沙箱体检：是否开启 / 平台支持 / 系统沙箱自检）、`vuagent backup`（VACUUM INTO 安全快照）、`vuagent migrate --checkpoints`（0.6 数据拆行迁移）、`vuagent prune --older-than 30d`（显式清理）。

细节见文档：[CLI 一条命令跑起来](https://hellotombruce.github.io/vuagent/guide/cli) ｜ [部署与生产运维](https://hellotombruce.github.io/vuagent/server/deployment)。

## Envoy：agent 派发任务的执行器（P0，`@vuagent/envoy`）

console 之外的第二张脸——**面向 agent 的 headless harness**：编排器 / CI / 父会话以子进程派发任务，不经过用户界面。同一内核（ReAct 循环 / 工具沙箱 / 配置中心），控制平面从"人"换成"策略引擎"：**agent 在环内执行，人在 console 环外观测**（mission 轨迹落 `missions.db`，不进工作区会话列表）。

```bash
cat mission.json | vuagent envoy run        # exit code 即 mission 语义：0/1/2/3/4/130
```

envelope（启动契约）声明的每项预算**必填**（无预算不启动）；审批走策略 DSL（默认 deny，`escalate` 经双向 stdio 回写派发方裁决）；LLM 配置三级来源（信封 BYO > 数据目录档案引用 > env 兜底），console 配置的模型档案与安全地板全部继承且 mission 只能收紧。设计契约详见 [docs/design/envoy-design.md](./docs/design/envoy-design.md)。

**编排（P1）**：console 会话内的 agent 持有九件编排工具（`dispatch_mission` / `check_missions` / `get_missions` / `list_models` / `get_mission_report` / `answer_mission` / `pause·resume·cancel_mission`）——任务拆解后可并行派发多个特使（`modelProfileId` 缺省继承父会话模型；429/限流失败可 `resumeOf` 换模型从 checkpoint 续跑，已完成工作不重做）、对特使询问**主动答复**（指导语顺管道进入子任务上下文，裁决回执闭环）；特使事件由 server 自动以 prose 通知开新轮次送达主 agent（无需轮询）。人在会话「特使」页签观测全部特使状态与结果（实时详情 + 完整回放），并可暂停/取消/删除；侧栏「特使活跃」徽标与主轮次运行态分维度呈现。子进程工具面白名单起步（技能/MCP 缺省关闭、编排工具不注册——禁止嵌套派发）。设计详见 [docs/design/envoy-orchestration-p1-design.md](./docs/design/envoy-orchestration-p1-design.md)。

## IM 通道 + 管家模式（P0/P1，`packages/channel-feishu`）

第三张脸——**面向人的移动端入口**：飞书长连接（无公网回调要求，内网可用）作为大管家通道。IM 里查看全部工作区/会话状态、发消息驱动 agent、交互卡片审批挂起动作；开口即对话自动落管家模式（`steward`：白名单管理工具面——建会话/派任务/盯进展/回看轮详情，无 shell 无文件写）。单一消费者 owner 锁防双实例串台，独立私有包零侵入主线（server 依赖树零新增）。接入与命令面见文档站「IM 通道」页；契约设计见 [docs/design/im-channel-reliability-plan.md](./docs/design/im-channel-reliability-plan.md)。

## 定位

AI agent 产品缺的不是又一个聊天壳，而是完整的**运行时操作层**：agent 的执行计划怎么展示？危险操作谁来审批？工具调用链、上下文水位、后台任务收件箱、跨会话经验沉淀长什么样？Vuagent 把这一层沉淀为三个包：**协议契约（@vuagent/protocol）→ 执行引擎（@vuagent/server）→ 操作界面（@vuagent/ui）**，关系见下节。

组件库本身坚持四件事：

- **薄模板 + 独立样式 + 强类型 + composable 逻辑**——每个组件一个目录，可整包安装也可单文件拷贝；
- **精简依赖**——peer 仅需 `vue ^3.5`，运行时仅依赖 `@lucide/vue` 与 `markdown-it`（产物已 external 化，不重复内联打包）；
- **亮暗双主题**——`:root` 上的 `--va-*` 设计令牌一键换肤，跟随 `[data-theme="dark"]` / `.dark`；
- **动效尊重系统**——全部动效尊重 `prefers-reduced-motion`。

## 架构：三包一条链路

```text
                    @vuagent/protocol — 单一事实契约层（TypeBox Schema 即唯一来源）
                   /                                            \
      工具 Schema + 18 事件流契约                    组件生命周期模型（vendored 副本随包分发，
      一份 Schema 同时充当模型 parameters、             CI 卡口机械同步，任何漂移即失败）
      前端 Props 类型与序列化运行时校验                              │
                   │                                               ▼
                   ▼                                               │
   @vuagent/server ──────────── SSE 事件流 ───────────────▶ @vuagent/ui
   Agent Harness 服务端                                     Agent Ops 组件库（Vue 3）
   ReAct 循环 · HITL 审批挂起 · 硬底线与命令沙箱                      90 个强类型组件
   会话检查点 · 断线重连 · 双轨可观测                         useAgentChat 流式状态机
                   ▲                                       注册表 + 动态渲染分发器
                   └────────── POST /api/action/:id ◀─────────┘
                 HITL 交互回传（统一信封 submit · cancel · patch：
                 审批决策 / 表单值采集 / 协作计划增量，唤醒挂起协程）
```

| 包 | 层 | 一句话 |
|---|---|---|
| [@vuagent/protocol](./packages/protocol/README.md) | 契约层 | TypeBox Schema 单一事实来源：18 事件流、11 个 ui_* 工具 Schema（含 ui_form 表单）、交互契约（回传信封 submit/cancel/patch + 组件交互分级声明 L0–L3）、组件四态生命周期；schema 单向推导类型，杜绝双事实来源漂移 |
| [@vuagent/server](./packages/server/README.md) | 执行层 | 自研 Agent Harness：执行与 HTTP 连接解耦（断线重连/多端订阅）、权限交集 + deny-wins 审批、危险命令硬底线（任何模式强制人工确认）与命令沙箱（opt-in，macOS 系统沙箱 / Windows 账户沙箱，含出口白名单）、静态/动态拆分的提示词组装（自动加载 AGENTS.md）与 token 口径上下文压缩、诚实崩溃恢复、供应商 1:N 模型分层 |
| [@vuagent/ui](./packages/ui/README.md) | 界面层 | 90 个组件 + Agent Runtime 子系统（流式状态机 / 渲染分发器 / 交互信封回传），npm 整包与 shadcn-vue 单文件拷贝双通道分发 |

> 仓库内另有 **private 验证期子包**（不发布 npm）：`packages/stream-domain`（数据域层——流归约/Harness API 客户端/多会话 hooks）与 `packages/workbench-ui`（console 级组合组件）。console 产品包反向消费它们；公开化随外部宿主需求启动，设计见文档站「能力下沉子包」页。

**一次对话的数据流**：宿主应用经 ui 的流式状态机发起请求 → server 的 ReAct 循环驱动模型与工具，执行过程以 `HarnessStreamEvent`（18 事件）经 SSE 推送 → ui 的渲染分发器把事件收敛为「文本块 + 组件块」混排流渐进渲染；高风险工具挂起等待审批，L2 交互家族（表单 / 选项拍板 / 向导 / 表格）与协作计划（ui_agent_plan `collaborative`）挂起等待人工输入（挂起卡按真实组件落库，刷新/恢复后原样续作），用户的决策与值以统一交互信封（`submit` / `cancel` / `patch`）经 `/api/action` 回传唤醒执行链路。链路上的每一个字段都出自 protocol——三端永远对着同一份 Schema 说话。

[`apps/playground`](./apps/playground) 有两个身份：

1. **组件展示壳**（`pnpm dev`，端口 6995）：按分类展示全部 90 组件 + 17 hooks 的可交互 demo（`/` 总览 · `/c/<分类>` 分类页 · `/hooks`），完整性由 `pnpm showcase:check` 门禁守住；
2. **三包集成参考宿主**：以 ui 组件 + protocol 契约构建，运行时经 HTTP/SSE 与 server 进程通信（本地 `pnpm console` 同时拉起两进程）——「界面与执行解耦」架构的活示例。

参考宿主内置的模型设置面板演示**供应商 1:N 模型分层**：端点与凭证在供应商层配置一次，其下挂载任意多模型；内置 43 条供应商预设（覆盖 OpenAI 兼容与 Anthropic 原生协议，区分按量网关与 Kimi For Coding / GLM Coding Plan / 千问 Coding Plan 等编程订阅专属网关及国内外双站），同域双协议按协议自动选择鉴权头；`/models/discover` 从供应商端点拉取模型列表并自动探测能力元数据（上下文窗口 / 输入模态 / 推理档位）。能力声明同时驱动运行时行为（保守策略，未声明不发）：推理档位选择器 → `reasoning_effort` / thinking budget、图片附件 → 多模态 content parts、输出上限 → `max_tokens`，推理与缓存 token 分档计价。

## 组件速览

| 分类 | 一句话 | 代表组件 |
|---|---|---|
| [Agent-Ops](https://hellotombruce.github.io/vuagent/components/trajectory) | 轨迹 / 上下文审视 / 计划 / 审批 / 表单 / 收件箱 / 代码变更 / 记忆面板 | VaTrajectory · VaContextView · VaContextWindow · VaAgentPlan · VaApprovalCard · VaForm · VaCodeDiff · VaMemoryPanel |
| [Chat](https://hellotombruce.github.io/vuagent/components/agent-chat) | 一站式对话挂载点 / 输入 / 会话管理 / 流式回答 / 轮次跳转轨 | VaAgentChat · VaComposer · VaSessionTree · VaStreamAnswer · VaTurnRail |
| [基础](https://hellotombruce.github.io/vuagent/components/button) | 按钮 / 分段控件 / 全局通知 / 骨架 / 命令面板 / 滚动跟随容器 | VaButton · VaSegmentedControl · VaToaster · VaCommandMenu · VaScrollFollow |
| [动效](https://hellotombruce.github.io/vuagent/components/text-reveal) | 入场 / 背景 / 3D 倾斜 / 模糊过渡 | VaTextReveal · VaGridBackground · VaTiltCard |
| [表单](https://hellotombruce.github.io/vuagent/components/stepper-form) | 分步表单 / 引导清单 / 日期范围 / 集成配置 | VaStepperForm · VaSetupGuide · VaDateRangePicker |
| [反馈](https://hellotombruce.github.io/vuagent/components/notification-stack) | 建议卡 / 通知中心 / 反应条 | VaSmartRecommendation · VaNotificationStack |
| [图表](https://hellotombruce.github.io/vuagent/components/kpi-chart) | 零依赖手写 SVG 指标 / 分布 / 实验 / 引用回答 | VaKpiChart · VaBreakdownChart · VaAiAnswer |
| [Screens](https://hellotombruce.github.io/vuagent/components/app-shell) | 页面级骨架：外壳 / 对话页 / 消息流 / 运行页 / 引导页 | VaAppShell · VaAgentChat · VaMessageStream · VaAgentRun · VaOnboarding |
| [Blocks](https://hellotombruce.github.io/vuagent/components/task-board) | 组合块：任务看板 / 定价卡 / AI 工作区 | VaTaskBoard · VaPricingPlans |
| [Illustrations](https://hellotombruce.github.io/vuagent/components/illustrations) | 纯装饰插画：语音球 / 团队环 / 模型轮盘 | VaVoiceOrb · VaAgentTeam · VaModelWheel |

全部组件的 props 明细见[文档站](https://hellotombruce.github.io/vuagent/)或 [`llms-full.txt`](https://hellotombruce.github.io/vuagent/llms-full.txt)。

## 安装（三条通道）

### ① npm 整包

```bash
npm i @vuagent/ui
```

```ts
// main.ts
import { createApp } from "vue";
import "@vuagent/ui/tokens.css"; // 设计令牌（亮暗双主题变量）
import "@vuagent/ui/base.css";   // 可选：宿主画布基准（body 底色/字色与 color-scheme，防止暗色白底浅字）
import "@vuagent/ui/styles.css"; // 全部组件样式
import App from "./App.vue";

createApp(App).mount("#app");
```

> 若宿主已有全局样式框架而未引入 `@vuagent/ui/base.css`，请在根节点（如 `body`）绑定 `background: var(--va-bg); color: var(--va-ink);`，以确保 `[data-theme="dark"]` / `.dark` 切换时页面画布同步反色。

**Runtime 流式最小闭环（`useAgentChat` + `VaAgentRenderer`）**：

```vue
<script setup lang="ts">
import { VaAgentRenderer, VaButton, VaMarkdown, useAgentChat } from "@vuagent/ui";
import type { HarnessStreamEvent } from "@vuagent/protocol";

const chat = useAgentChat();

async function replayDemo() {
  chat.clearMessages();
  const events: HarnessStreamEvent[] = [
    { type: "turn_start", turnId: "t1", startedAt: Date.now() },
    { type: "text_delta", messageId: "m1", delta: "已完成检查，执行计划如下：" },
    { type: "tool_call_start", messageId: "m1", toolCallId: "tc-1", toolName: "ui_agent_plan" },
    {
      type: "tool_call_args_delta",
      toolCallId: "tc-1",
      partialArgs: { title: "发布检查", steps: [{ id: "1", title: "依赖审计", status: "done" }] },
    },
    {
      type: "tool_call_result",
      toolCallId: "tc-1",
      toolName: "ui_agent_plan",
      status: "done",
      data: { title: "发布检查", steps: [{ id: "1", title: "依赖审计", status: "done" }] },
    },
    { type: "turn_end", stepCount: 1, durationMs: 60 },
  ];
  await chat.playMockEvents(events, 20);
}
</script>

<template>
  <VaButton size="sm" @click="replayDemo">回放流式事件</VaButton>
  <div v-for="m in chat.messages.value" :key="m.id">
    <template v-for="b in m.blocks" :key="b.id">
      <VaMarkdown v-if="b.kind === 'text'" :content="b.content" />
      <VaAgentRenderer
        v-else-if="b.kind === 'component'"
        :tool-call-id="b.toolCallId"
        :component-name="b.componentName"
        :status="b.status"
        :args="b.args"
        :result="b.result"
      />
    </template>
  </div>
</template>
```

```vue
<script setup lang="ts">
import { VaButton, VaToolCallCard } from "@vuagent/ui";
</script>

<template>
  <VaButton variant="primary" size="md">开始任务</VaButton>
  <VaToolCallCard name="search_web" status="success" :args="{ query: 'vue3' }" :duration="830" />
</template>
```

### ② shadcn-vue registry（单文件拷贝）

不想引入整包？在宿主项目 `components.json` 注册 registry，按名安装后文件直接落到 `components/ui/<name>/`，样式随文件内联、可自由改造：

```json
{
  "registries": {
    "@vuagent": "https://hellotombruce.github.io/vuagent/r/{name}.json"
  }
}
```

```bash
npx shadcn-vue add @vuagent/tokens        # 先拉取亮暗双主题设计令牌（--va-*）与基础画布样式
npx shadcn-vue add @vuagent/approval-card # 按需安装具体组件
```

每个条目自包含：依赖的共享 composables/utils 已内联进文件，组件间依赖经 `registryDependencies` 自动携带；在应用入口引入 `styles/va-tokens.css`（及可选 `styles/va-base.css`）即可完整响应 `[data-theme="dark"]` / `.dark`。

### ③ llms.txt（给 AI 编码工具）

把 [llms.txt](https://hellotombruce.github.io/vuagent/llms.txt) / [llms-full.txt](https://hellotombruce.github.io/vuagent/llms-full.txt) 挂在站点根路径，Claude Code / Cursor 等 AI 编码工具即可自主检索组件能力清单并选择安装通道；也可直接把这两个文件喂给任何 agent。

## 本地开发

```bash
pnpm install

pnpm dev            # 组件展示壳（playground，6995）：/ 总览、/c/<分类>、/hooks（90 组件 + 17 hooks 全量 demo）
pnpm console        # 本地 Agent 控制台（server 6880 + apps/console 6996 双进程）
pnpm eval           # Agent 行为评测（真实模型跑任务套件 + 确定性评分出报告；需模型凭据，见 packages/eval/README.md）
pnpm eval --record-out evals/replays/core.json   # 录制真实轨迹为回放脚本（见上）
pnpm eval --replay evals/replays/core.json       # 离线回放已录制场景（$0，CI 回归）
pnpm registry       # 重新生成 shadcn registry 工件（packages/ui/registry/）
pnpm registry:check # registry 自包含校验（悬空相对引用扫描）
pnpm llms           # 重新生成 llms.txt / llms-full.txt
pnpm docs:dev       # 文档站本地开发
pnpm test           # 全仓测试
pnpm typecheck      # 全仓类型检查
pnpm build          # 全仓编译构建（protocol / server / ui / playground）
```

## NPM 发布流程

本项目采用 Monorepo 架构开发，面向 npm 发布的包包括 `@vuagent/protocol`、`@vuagent/server` 和 `@vuagent/ui`。

> [!TIP]
> **推荐走 Actions（门禁最全，也是唯一常规路径）**：`Release`（`action=version`）生成 Version Packages PR → 人工合并 → 打 tag `v<version>`（push 即自动触发）或 Actions → `Publish`（`channel=auto`）。
> dist-tag 规则：版本串含 `-`（`0.7.0-alpha.1` / `rc`）自动发 `next`，正式版发 `latest`，**预发布禁止发 latest**。
> 发布链自动执行：版本一致性 → typecheck/test/build → registry+llms 新鲜度 → registry 自包含 → 包内容审查（`scripts/check-pack.mjs`）→ 发布 → 推包级 tag。
> **产物冒烟不在发布链里等**：npm 发布成功后版本要过 registry 的 validate 阶段（可能数小时，期间 `npm view`/安装都解析不到）。validate 结束后触发 `Smoke`（Actions → Smoke，或 `gh workflow run smoke.yml -f version=<v>`；本地同一把尺：`pnpm smoke:published --version <v>`），验安装、`/api/health`、console 首屏与样式自足、单实例锁退出码 3。
> 只想校验不想发：Actions → `Publish` → `dry_run=true`。
> 下面手工流程**仅作应急**，应急时请显式指定 `--tag next|latest`，避免误推 `latest`。

> [!IMPORTANT]
> 由于包间存在 `workspace:*` 协议依赖，**必须使用 `pnpm publish` 或 `changeset` 发布**，pnpm 会在打包上传前自动将 `workspace:*` 动态置换为真实的发布版本号。切勿使用原生 `npm publish` 直发，否则会导致外部安装时报依赖解析错误。

### 1. 发布前全量校验

执行统一卡口流水线（依次运行类型检查、全量单元测试与全包构建）：

```bash
pnpm prepublish:check
```

### 2. 执行发布

#### 方式 A：使用 Changeset 标准化发布（应急；常规请用 Actions → Publish）

```bash
# 登录 npm
npm login

# 按照 changeset 配置发布所有更新包（已自动配置 access: public 与 apps/ 过滤）
pnpm changeset publish
```

#### 方式 B：使用 pnpm 逐包发布

若需手动控制发布顺序，请严格按照**依赖拓扑顺序**依次执行：

```bash
# 1. 发布协议契约层（底层基础包）
pnpm --filter @vuagent/protocol publish --no-git-checks

# 2. 发布服务端执行引擎
pnpm --filter @vuagent/server publish --no-git-checks

# 3. 发布前端操作组件库
pnpm --filter @vuagent/ui publish --no-git-checks
```

### 3. 验证发布状态

```bash
npm view @vuagent/protocol version
npm view @vuagent/server version
npm view @vuagent/ui version
```

各包的架构、设计与业务逻辑详见对应 README：[protocol](./packages/protocol/README.md) · [server](./packages/server/README.md) · [ui](./packages/ui/README.md)。早期方案推演存档于 [`tasks/plan.md`](./tasks/plan.md)，文档站源码在 `apps/docs`（含 DESIGN.md）。

## License

[MIT](./LICENSE)
