# 统一 UI 卡片投影设计（引擎投影器 + 内置动态 UI 卡）

> 状态：已实施（任务 `TASK-145` ~ `TASK-147`，2026-12-17）
> 日期：2026-12-17
> 范围：`@vuagent/protocol`、`@vuagent/ui`、`@vuagent/stream-domain`、`@vuagent/workbench-ui`、`@vuagent/server`
> 前置背景：终端日志卡（`VaTerminalLog`）目前属于引擎派生卡，不在 `/api/tools` 与 `uiRegistry` 体系内；新增派生卡需同时改动类型联合、服务端执行器、前端 reducer 与 `CardRenderer.vue` 四处硬编码。

## 1. 背景与问题

当前消息流卡片存在两条并行的路径：

1. **引擎派生卡（封闭集合）**：`ActionCard.type` 为 `"terminal" | "diff" | "metric" | "toolcall" | "approval" | "form"`。
   - 服务端 `tool-step-executor.ts` 与前端 `stream/reducer.ts` 各写一份 `if (call.name === "bash_run") / "fs_edit"` 投影逻辑，双端容易漂移；
   - `CardRenderer.vue` 维护一长串 `v-else-if="card.type === '...'"` 分支；
   - `bash_run` 同时渲染 `VaToolCallCard`（调用链卡）与 `VaTerminalLog`（终端日志卡），信息重复。
2. **动态 UI 卡（开放扩展）**：`ActionCard.type === "ui"`，载荷为 `{ component: "ui_xxx", props: {...} }`，经 `AgentUIRegistry`（`getAgentComponent` + `propAdapter`）动态分发，宿主可用 `registerCardComponent` 覆盖或新增组件（如 `ui_deploy_status`）。
   - 但即便在 `applyUiComponentResult` 内，`ui_code_diff` 与 `ui_metric_chart` 仍被硬编码转回旧的 `type: "diff"` / `type: "metric"`，未完全收敛。

## 2. 目标与非目标

### 目标
- **一套卡片协议**：内置派生卡（终端日志、代码差异、指标图）与业务自定义卡（如 `ui_deploy_status`）统一为 `{ type: "ui", data: { component, props } }`，复用 `AgentUIRegistry` 查表、`propAdapter`、未注册降级兜底。
- **一个共享投影器**：在 `@vuagent/protocol` 提供纯函数 `projectToolCard(toolName, result, ctx)`，服务端与前端 reducer 共用，消除双端 `if (toolName)` 重复代码。
- **消除双卡重复**：引擎投影出业务卡后，复用 `supersedeCallCard` 语义移除伴生调用链卡（失败诊断场景保留调用链卡）。
- **开放自定义投影**：允许宿主/业务工具注册 `ToolCardProjector`，自定义工具成功后无需模型二次调用 `ui_*` 工具即可出卡。
- **零迁移兼容**：旧会话 checkpoint 中的 `type: "terminal" | "diff" | "metric"` 卡片可正常只读渲染。

### 非目标
- **不让模型代调 `ui_*` 工具**：`bash_run` / `fs_edit` 等业务卡仍由引擎零 token 自动投影，绝不退化为模型执行完后再调一次 `ui_terminal_log`。
- **不合并 HITL 状态机**：`approval`（L1 审批）与 `form`（L2/L3 值采集/协作）绑定挂起协程、超时倒计时与 422 错误回传，保留现有类型与渲染通路。
- **不改 `toolcall` 的流式生命周期**：`streaming → args_delta → executing → result` 仍由 `toolcall` 卡承载（供流式过程展示与 `useProcessCollapse` 计数），仅在终态被业务卡替代。

## 3. 核心架构：触发与渲染解耦

```text
触发层（两种来源，互不替代）
  ├─ A. 引擎投影器（零模型 token）：工具结果 → projectToolCard(toolName, result)
  │     · bash_run   → { component: "ui_terminal_log", props: { title, lines, status, durationMs } }
  │     · fs_edit    → { component: "ui_code_diff",   props: { fileName, oldText, newText, layout } }
  │     · 自定义工具  → { component: "ui_deploy_status", props: ... }（宿主注册）
  │
  └─ B. 模型主动调用 ui_* 工具：模型输出 → { component: "ui_metric_chart", props: ... }

              ↓ 汇合为统一载荷 { rendered: true, component, props }

卡片协议层：ActionCard { type: "ui", data: { component, props, actionId, status } }
              ↓
渲染层：CardRenderer → getAgentComponent(component)
              ├─ 内置注册：ui_terminal_log (VaTerminalLog) / ui_code_diff (VaCodeDiff) / ui_metric_chart ...
              ├─ 业务注册：registerCardComponent("ui_deploy_status", ...)
              └─ 未注册兜底：优雅降级 JSON 预览卡（防白屏）
```

## 4. 包边界与依赖红线

仓库 `dependency-cruiser` 规定 `stream-domain` 运行时禁止依赖 `@vuagent/ui`，`server` 也不依赖 Vue。因此：

| 模块 | 职责 | 依赖 |
|---|---|---|
| `@vuagent/protocol`（新增 `src/card-projectors.ts`） | 定义 `UiComponentRenderResult`、`ToolCardProjector` 类型、`TOOL_CARD_PROJECTORS` 注册表、`registerToolProjector` 与 `projectToolCard` 纯函数 | 零运行时依赖 |
| `@vuagent/server`（`tool-step-executor.ts`） | 删除 `bash_run` / `fs_edit` 的 `if` 硬编码，改为调用 `projectToolCard` 产出 `type: "ui"` 卡；统一单卡治理 | → protocol |
| `@vuagent/stream-domain`（`reducer.ts`） | `tool_call_result` 统一走 `applyUiComponentResult`；`applyUiComponentResult` 删除 `ui_code_diff` / `ui_metric_chart` 特例转换，统一落 `type: "ui"` | → protocol |
| `@vuagent/ui`（`runtime/registry.ts`） | `setupDefaultAgentRegistry()` 中注册 `ui_terminal_log`、`ui_code_diff` 的 `propAdapter`（含不可信输入守卫） | → Vue 组件 |
| `@vuagent/workbench-ui`（`CardRenderer.vue`） | 仅保留 `toolcall` / `approval` / `form` 特殊分支；新增旧 `terminal`/`diff`/`metric` 的**只读兼容映射**（转调对应 `ui_*` 组件） | → ui + stream-domain |

## 5. 详细设计

### 5.1 引擎投影器契约（`@vuagent/protocol`）

```ts
export interface UiComponentRenderResult {
  rendered: true;
  component: string;
  props: Record<string, unknown>;
}

export interface ToolCardProjectContext {
  toolCallId: string;
  args: Record<string, unknown>;
  isError: boolean;
  enforcement?: string;
  durationMs?: number;
}

export type ToolCardProjector = (
  result: unknown,
  ctx: ToolCardProjectContext
) => UiComponentRenderResult | null;

// 内置注册 + 宿主扩展（同名后者覆盖前者，与 AgentUIRegistry 语义一致）
export function registerToolProjector(toolName: string, projector: ToolCardProjector): void;
export function projectToolCard(
  toolName: string,
  result: unknown,
  ctx: ToolCardProjectContext
): UiComponentRenderResult | null;
```

### 5.2 内置投影规则与单卡治理

- **`bash_run` → `ui_terminal_log`**：
  - 从 `BashRunResult` 提取 `command`、`stdout`/`stderr`、`exitCode`、`sandboxRefused`、`enforcement`（沙箱档位），组装终端状态行与输出。
  - 若 `result.rendered === true` 或 `projectToolCard` 命中且**执行成功（`!isError`）**：产出 `ui` 业务卡并移除伴生 `call-<toolCallId>` 卡（对齐现有 `supersedeCallCard`）。
  - **失败/沙箱拒绝时**：保留 `call` 调用链卡（`open-on-error` 展开参数与错误详情）+ 终端错误卡，便于诊断；或按待拍板项决定。
- **`fs_edit` → `ui_code_diff`**：沿用现有字段（`filePath → fileName`、`oldString → oldText`、`newString → newText`、`view → layout`），成功后替代调用链卡。

### 5.3 旧数据只读兼容

`CardRenderer.vue` 对历史快照中的旧类型做纯函数转换（不落库改写）：
- `{ type: "terminal", data }` → 视同 `{ type: "ui", data: { component: "ui_terminal_log", props: data } }`
- `{ type: "diff", data }` → 视同 `ui_code_diff`
- `{ type: "metric", data }` → 视同 `ui_metric_chart`

### 5.4 自定义工具出卡（如 `ui_deploy_status`）

业务方两步接入，无需改框架源码：
1. 前端：`registerCardComponent("ui_deploy_status", DeployStatusCard, { propAdapter })`；
2. 服务端/共享层：`registerToolProjector("deploy_tool", (result) => ({ rendered: true, component: "ui_deploy_status", props: result }))`。

## 6. 待拍板项

1. **`bash_run` 成功后的调用链卡去留**：
   - 方案 A（推荐）：成功后只保留 `VaTerminalLog` 单卡（移除 `VaToolCallCard`，与纯展示 `ui_*` 工具一致）；失败时保留调用链卡用于展开参数排错。
   - 方案 B：保留双卡（维持现状）。
2. **`applyUiComponentResult` 是否同步移除 `ui_code_diff` / `ui_metric_chart` 特例转换**：
   - 推荐同步移除，新旧统一为 `type: "ui"`；`ui_agent_plan` 因需同步 `turn.plan` 侧边栏状态而保留特例。
3. **本期范围**：
   - 推荐本期落地「内置投影器 + 开放 `registerToolProjector` API + 旧卡兼容」，自定义工具出卡文档随附示例。

## 7. 测试与验收计划

- **protocol**：投影器注册/覆盖/未命中返回 `null`；`bash_run`（含 `sandboxRefused` / `exitCode != 0`）与 `fs_edit` 输出 props 快照。
- **stream-domain**：流式 `tool_call_result` 产出 `type: "ui"` 且替代伴生 `toolcall` 卡；`applyUiComponentResult` 对 `ui_code_diff` / `ui_metric_chart` 统一落 `type: "ui"`。
- **server**：`agent-loop-cards.test.ts` 更新为持久化 `type: "ui"` 卡；双端（流式 vs checkpoint 回放）卡片结构一致。
- **workbench-ui / ui**：`CardRenderer` 对旧 `terminal`/`diff`/`metric` 历史卡与 `ui_terminal_log`/`ui_code_diff` 新卡均正常渲染；宿主同名覆盖内置组件生效。
- **门禁**：`pnpm depcruise` 零违规、`pnpm typecheck`、`pnpm test`、`pnpm locale:check`、`pnpm check:console-css`。

## 8. 建议任务拆解（确认后建卡）

1. **P1**：`protocol` 新增 `card-projectors.ts`（内置 `bash_run`/`fs_edit` 投影器 + 注册 API）+ `ui` 注册 `ui_terminal_log` / `ui_code_diff` `propAdapter`。
2. **P1**：`server` 与 `stream-domain` 切换至共享投影器与统一 `type: "ui"`，落地单卡治理与 `applyUiComponentResult` 去特例。
3. **P2**：`workbench-ui` `CardRenderer.vue` 精简与旧卡只读兼容映射，补双端一致性/兼容测试、文档与 changeset。
