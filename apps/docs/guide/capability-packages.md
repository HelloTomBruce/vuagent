# 能力下沉子包：stream-domain 与 workbench-ui

> console 能力下沉（console-capability-packages-design.md）的落地产物：console 级「自建数据域」能力成为可安装的子包。两包当前 **private**（console 反向消费验证期），API 面已稳定，公开化随外部需求启动。

## 两条合法接入路径（连续谱）

| 路径 | 组成 | 适合 |
|---|---|---|
| **一站式开箱**（ui 包） | `VaAgentChat` / `VaMessageStream` + 内联 runtime | 快速接入，标准形态 |
| **自建数据域**（本页） | `@vuagent/stream-domain`（数据域）+ `@vuagent/workbench-ui`（组合组件）+ ui 渲染原语 | 多会话工作台、自定义布局、需要数据层控制权 |

两条路径共享同一流事件契约（`HarnessStreamEvent`）与归约测试语料；`sse` / `delta-buffer` 纯函数单轨（实现住 stream-domain，ui 反向 re-export——导出面不变）。

## 安装与导入（private 期）

```bash
# workspace 内直接声明依赖
pnpm add @vuagent/stream-domain @vuagent/workbench-ui
```

```ts
// 构件级导入（推荐：自由组装）
import { applyStreamEvent, parseSSEChunk, useSessions, TurnView } from "@vuagent/stream-domain";
import { CardRenderer, UsagePanel } from "@vuagent/workbench-ui";

// 注入点（stream-domain 不感知宿主 locale/交互实现）
import { setClientCopy, setAcceptLanguageProvider } from "@vuagent/stream-domain";
import { defaultConsoleCopy, useLocaleStore } from "<your-locale>";

setClientCopy(defaultConsoleCopy);                          // 文案缺省取词
setAcceptLanguageProvider(() => useLocaleStore().preference.value); // Accept-Language 头
```

## 核心概念

### TurnView（轮次视图模型）

reducer 增量归约的目标形态——文本与卡片按输出时序混排（`blocks`）、卡片全生命周期（`cards`）、思考流、轨迹事件、seq 游标。宿主渲染层直接消费 `TurnView`，不需要理解流事件协议。

### 注入点（stream-domain 不感知宿主）

| 注入 | 用途 | 缺省 |
|---|---|---|
| `copy` / `setClientCopy` | 文案取词 | `identityCopy`（键名回显，开发期可见） |
| `setAcceptLanguageProvider` | `Accept-Language` 请求头 | 不下发 |
| `interactionLevelOf`（reducer deps） | form 卡分发按组件声明的交互级别 | 不检测（console 装配传 ui registry 查表） |
| `confirm` / `toaster` / `inputText` | 危险操作确认 / 通知 / 文本输入 | no-op（fail-closed） |
| `fetch`（client 内部） | 传输层 | `globalThis.fetch`（同源 `/api`） |

## 最小集成示例（自建数据域）

```ts
import {
  applyStreamEvent, recordSeq, rebuildBlocksFromHistory,
  openChatStream, consumeSSEStream, parseSSEChunk,
} from "@vuagent/stream-domain";

async function runTurn(turn: TurnView, prompt: string) {
  await consumeSSEStream({
    open: () => fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId, message: prompt }),
    }),
    onEvent: (event) => {
      recordSeq(turn, event);
      applyStreamEvent(turn, event, { isActiveSession: true }, sink, t, {
        interactionLevelOf: (toolName) => registry.interaction?.level, // 宿主查表
      });
    },
    onDone: () => finalize(turn),
  });
}
```

历史恢复（断线重连/刷新）用 `rebuildBlocksFromHistory(content, cards)` 按 `contentOffset` 重建时序块。多会话运行态（`useSessionRunRegistry`）、会话 CRUD（`useSessions`）、中止编排（`useTurnAbort`）、上下文仪表（`useContextGauge`）见各 composable 的 JSDoc。

## workbench-ui 组件

全部 **props 驱动消费 `TurnView`**，零 fetch（动作经回调 props 上抛）：

| 组件 | 输入 | 回调 |
|---|---|---|
| `CardRenderer` | `card: ActionCard` + `settings` + `copy` | `onSubmitAction(actionId, envelope)` |
| `UsagePanel` | `WbUsageState`（分段/窗口/计费） | — |
| `DockedPlanBar` | `planSteps: PlanStep[]` + streaming 态 | 折叠/展开 |

## 依赖红线（CI dependency-cruiser 断言）

- stream-domain **禁止** `@vuagent/ui` 运行时依赖（type-only 豁免）；
- workbench-ui 只准依赖 ui + stream-domain + protocol（单向）；
- ui 禁止依赖 stream-domain 的 Vue/composables 层（`sse`/`delta-buffer` 零依赖纯函数反向消费允许）。

## 与 ui 路径的对照

| | ui 一站式 | stream-domain 自建 |
|---|---|---|
| 数据域 | 内联 runtime（不可见） | 显式 TurnView + reducer（可组合可单测） |
| 多会话 | 单会话流 | 会话运行态注册表 + 后台流 |
| 渲染 | VaAgentChat 一挂载 | workbench-ui 组件 + 宿主布局 |
| 定制深度 | tokens/slots/registry 覆盖 | 全量（数据层即你的代码） |

## 参考

- 设计：仓库内 `docs/design/console-capability-packages-p1-design.md`（总纲 + 详细设计）
- 流式三件套（轻量场景）：[streaming-hooks](./streaming-hooks)
