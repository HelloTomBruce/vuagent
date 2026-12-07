# 10 分钟全栈联调（Server + HITL）

本文串联 `@vuagent/protocol`、`@vuagent/server` 与 `@vuagent/ui`，用最短路径跑通「Vue 前端 + 真实 Node 服务端 + L1/L2 人机交互（HITL）+ 422 服务端表单校验」。

> [!TIP]
> 如果你只是先接通纯前端展示，请先看 [快速接入现有 Vue 项目](/guide/getting-started)；如果你只需要本地 CLI 快速体验，请看 [CLI 一条命令跑起来](/guide/cli)。

## 1. 架构与包职责

| 包名 | 运行环境 | 职责 |
| --- | --- | --- |
| `@vuagent/protocol` | 前后端共享 | `HarnessStreamEvent`、HITL interaction 契约、TypeScript 类型定义 |
| `@vuagent/server` | Node.js >= 20 | `createHarnessServer`、Hono HTTP/SSE 路由、ReAct 循环与 HITL 挂起/唤醒、存储驱动（`MemoryStorageDriver` / `SQLiteStorageDriver` / Redis） |
| `@vuagent/ui` | Vue 3.5+ | `<VaAgentChat>`、L0–L3 组件自动渲染、样式系统与 Design Tokens |

## 2. 服务端接入（Node + `@vuagent/server`）

安装服务端依赖：

```bash
pnpm add @vuagent/server @vuagent/protocol @hono/node-server @sinclair/typebox
```

使用 `createHarnessServer` 创建 Hono 实例 `app`。本地开发或纯内存联调推荐直接传 `MemoryStorageDriver`（按需才加载 `node:sqlite`，使用内存/Redis 驱动不会触发 SQLite 实验性警告）：

```ts
// server.mjs
import { serve } from "@hono/node-server";
import { Type } from "@sinclair/typebox";
import { createHarnessServer, MemoryStorageDriver } from "@vuagent/server";

const deployTool = {
  name: "ops_deploy_scale",
  description: "执行高危生产扩容（requiresApproval: true 将自动挂起并向前端发送 L1 审批卡片）",
  parameters: Type.Object({
    service: Type.String(),
    targetReplicas: Type.Number(),
    note: Type.Optional(Type.String()),
  }),
  riskLevel: "high",
  requiresApproval: true,
  writesWorkspace: false,
  execute: async (ctx) => ({
    deployed: true,
    service: ctx.args?.service,
    targetReplicas: ctx.args?.targetReplicas,
  }),
};

const { app } = createHarnessServer({
  storageDriver: new MemoryStorageDriver(),
  // 真实业务接入模型可不传 modelDriver（使用配置好的 OpenAI/Anthropic Provider），或传入自定义驱动
  customTools: [deployTool],
  security: {
    allowByoProvider: true,
    extraOrigins: ["http://127.0.0.1:5173"],
  },
});

// 可选：在 /api/action/:toolCallId 外层拦截做 L2 ui_form 422 服务端业务校验
async function fetchWithValidation(req: Request) {
  const url = new URL(req.url);
  if (req.method === "POST" && url.pathname.startsWith("/api/action/tc-form-")) {
    const body = await req.clone().json().catch(() => null);
    if (body?.kind === "submit" && !/CHG-\d+/i.test(String(body?.values?.note ?? ""))) {
      return new Response(
        JSON.stringify({
          success: false,
          error: "服务端校验失败：变更说明缺少工单号",
          code: "ENVELOPE_VALUES_INVALID",
          fieldErrors: [{ path: "note", message: "变更说明须包含工单号（示例：CHG-1001）" }],
        }),
        { status: 422, headers: { "Content-Type": "application/json; charset=utf-8" } },
      );
    }
  }
  return app.fetch(req);
}

serve({ fetch: fetchWithValidation, port: 6889, hostname: "127.0.0.1" });
```

### 422 表单服务端校验闭环

当 `POST /api/action/:toolCallId` 返回 HTTP `422` 且响应体包含 `{ error, fieldErrors: [{ path, message }] }` 时：
- `@vuagent/ui` 内的 `VaForm` 不会清空已填数据，也不会结束当前 HITL 等待；
- `fieldErrors` 会自动映射到对应表单字段并就地高亮报错；
- 用户修改后再次点击提交，同一 `toolCallId` 会重新发起提交并唤醒服务端挂起的 ReAct 协程。

## 3. 前端样式与组件接入（`@vuagent/ui`）

在 `main.ts` 按推荐顺序引入样式（`@vuagent/ui/base.css` 放在 `@vuagent/ui/style.css` 之前，避免覆盖组件默认样式）并注册默认 L0–L3 组件映射：

```ts
import { createApp } from "vue";
import "@vuagent/ui/base.css";
import "@vuagent/ui/style.css";
import { setupDefaultAgentRegistry } from "@vuagent/ui";
import App from "./App.vue";

setupDefaultAgentRegistry();
createApp(App).mount("#app");
```

在页面中挂载 `<VaAgentChat>`，并通过 `@event` 把 `suspended` / `resumed` / `tool_call_result` / `usage` 等 `HarnessStreamEvent` 同步到右侧任务看板或业务仪表盘：

```vue
<script setup lang="ts">
import { ref } from "vue";
import {
  VaAgentChat,
  VaTaskBoard,
  type BoardColumn,
  type BoardTask,
} from "@vuagent/ui";
import type { HarnessStreamEvent } from "@vuagent/protocol";

const cols: BoardColumn[] = [
  { id: "todo", title: "待排查" },
  { id: "hitl", title: "人工阻塞" },
  { id: "done", title: "已恢复" },
];
const tasks = ref<BoardTask[]>([
  { id: "ops-1", title: "order-service 扩容审批", columnId: "todo", priority: "high" },
]);

function onChatEvent(ev: HarnessStreamEvent) {
  if (ev.type === "suspended") {
    tasks.value = [{ id: "ops-1", title: "order-service 扩容审批", columnId: "hitl", priority: "high", meta: ev.toolName }];
  } else if (ev.type === "tool_call_result" && ev.toolName === "ops_deploy_scale" && ev.status === "done") {
    tasks.value = [{ id: "ops-1", title: "order-service 扩容审批", columnId: "done", priority: "low", meta: "Ready" }];
  }
}
</script>

<template>
  <div class="layout">
    <main class="chat-pane">
      <VaAgentChat
        api-base-url="http://127.0.0.1:6889"
        session-id="s-ops-live-1"
        @event="onChatEvent"
      />
    </main>
    <aside class="side-pane">
      <VaTaskBoard :columns="cols" :tasks="tasks" />
    </aside>
  </div>
</template>
```

## 4. 窄栏看板列宽微调（L3 Token Hook）

`VaTaskBoard` 默认每列最小宽度为 `220px`（`grid-auto-columns: minmax(var(--va-board-col-min, 220px), 1fr)`）。当侧栏宽度较窄（例如 `340px–420px`）希望多列并排时不产生横向溢出，直接通过 L3 Token Hook 覆盖即可：

```css
.side-pane .va-board {
  --va-board-col-min: 145px;
}
```

更多组件级与全局级 Token 用法见 [主题化与样式定制](/guide/theming)。
