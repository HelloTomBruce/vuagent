# 快速接入现有 Vue 项目

> 本文将指导你如何在现有的 Vue 3 业务系统（后台管理系统、SaaS 平台、业务门户等）中，快速增加一个智能 Agent 聊天与交互界面。

Vuagent 的界面层设计遵循 **轻量、无侵入、强类型** 的原则，peer 依赖仅需要 `vue ^3.5`。它不会污染你现有的全局样式，并且可以和 Element Plus、Ant Design Vue、Tailwind CSS 等主流前端生态无缝共存。

---

## 1. 安装与全局样式引入

提供两种安装分发方式，根据团队工程规范选择：

::: code-group

```bash [方式 A：npm 整包安装 (推荐)]
# 安装界面层核心包
npm i @vuagent/ui
# 或使用 pnpm
pnpm add @vuagent/ui
```

```bash [方式 B：shadcn-vue 单文件源码拷贝]
# 在项目的 components.json 中配置 @vuagent registry
# 文件将直接生成到 components/ui/<name>/，你可以自由修改源码
npx shadcn-vue add @vuagent/agent-chat
```

:::

### 引入全局设计令牌与组件样式

在现有项目的入口文件（如 `main.ts`）中引入样式：

```ts
// main.ts
import { createApp } from "vue";
import App from "./App.vue";

// 1. 引入设计令牌（包含亮暗双主题变量）
import "@vuagent/ui/tokens.css";
// 2. 引入组件全局样式（若采用 shadcn 源码拷贝则无需此行）
import "@vuagent/ui/styles.css";

const app = createApp(App);
app.mount("#app");
```

> [!NOTE] 样式只有两条通道，行为都已收敛
> - **整包安装**：`tokens.css`（令牌）+ `styles.css`（全量组件样式，含 `.va-act` 按钮基类、`.va-enter-*`/`.va-spotlight` 动效类、`.va-glass` 表面类）。只要按上面两行显式引入就不会缺样式。
> - **registry 单文件拷贝**（`npx shadcn-vue add @vuagent/<name>`）：组件自身的 CSS 与上列共享基类都会**自动内联**进拷贝文件，无需再引 `styles.css`。
>
> 不要依赖「只 import 组件 JS、让入口顺带注册样式」——那是库内部实现，构建器的 tree-shaking 与 `sideEffects` 声明会改变结果（0.12.1 修过一次这类失效）。

> [!TIP] 主题切换
> 设计令牌默认跟随 `:root`。若现有项目支持暗黑模式，只需在 `<html>` 或容器节点加上 `class="dark"` 或 `data-theme="dark"`，所有 Vuagent 组件将自动平滑换肤。

---

## 2. 嵌入 Agent 界面（两种形态）

你可以根据业务布局需要，选择「**全页面级嵌入**」或「**侧边抽屉/弹窗嵌入**」。

### 形态 A：使用开箱即用的 `VaAgentChat`（页面级）

如果需要在现有系统中增加一个独立的 Agent 页面（例如 `/agent-workbench`）：

```vue
<!-- views/AgentView.vue -->
<script setup lang="ts">
import { ref } from "vue";
import { VaAgentChat } from "@vuagent/ui";

// 连接的后端 Harness 服务地址（官方 server 或自定义后端）
const apiBaseUrl = "http://localhost:6880";
const currentSessionId = ref("session_demo_01");

function handleMessageSent(content: string) {
  console.log("用户发送消息:", content);
}
</script>

<template>
  <div class="agent-page-container">
    <VaAgentChat
      :api-base-url="apiBaseUrl"
      :session-id="currentSessionId"
      title="业务智能助手"
      placeholder="输入需求，例如：查询今日待审核退款单..."
      @send="handleMessageSent"
    />
  </div>
</template>

<style scoped>
.agent-page-container {
  height: calc(100vh - 64px); /* 适配现有系统的顶栏高度 */
  display: flex;
  flex-direction: column;
}
</style>
```

---

### 形态 B：底层灵活编排（在抽屉/弹窗中嵌入）

如果你希望将 Agent 作为现有业务界面的**侧边智能助手（Drawer / Copilot）**，可以使用 Vuagent 提供的核心流式状态机 Composable `useAgentChat` 自定义渲染：

> 只想自建消息模型 / 复用底层消费件（SSE 消费循环、帧合批）而不引入状态机？见 [流式消费 Hooks](/guide/streaming-hooks)。

```vue
<!-- components/CopilotDrawer.vue -->
<script setup lang="ts">
import { ref } from "vue";
import { useAgentChat, VaAgentRenderer } from "@vuagent/ui";

const props = defineProps<{
  visible: boolean;
}>();

const emit = defineEmits(["update:visible"]);

const inputPrompt = ref("");

// 初始化流式状态机（消费 server 直发的 HarnessStreamEvent 词表：
// 文本/思考链/卡片生命周期/HITL 挂起面全部内建）
const { messages, isStreaming, suspensions, sendMessage, submitAction } = useAgentChat({
  apiBaseUrl: "http://localhost:6880",
  sessionId: "copilot_drawer_session",
  onError: (err) => {
    console.error("Agent 交互异常:", err);
  },
});

// 发送用户指令（permission: "review" 开启高危操作阻断审批）
async function handleSend() {
  if (!inputPrompt.value.trim() || isStreaming.value) return;
  const prompt = inputPrompt.value;
  inputPrompt.value = "";

  await sendMessage(prompt, {
    mode: "ask",
    permission: "review",
  });
}

// HITL 回传：审批（L1）/ 表单（L2）统一走交互信封
async function decide(actionId: string, approved: boolean) {
  await submitAction(actionId, {
    kind: "submit",
    values: { approved, reason: approved ? "确认放行" : "已驳回" },
  });
}
async function cancelForm(actionId: string) {
  await submitAction(actionId, { kind: "cancel", reason: "放弃填写" });
}
</script>

<template>
  <div v-if="visible" class="copilot-drawer">
    <div class="drawer-header">
      <h3>AI 业务副驾驶</h3>
      <button @click="emit('update:visible', false)">关闭</button>
    </div>

    <!-- 消息对话列表 -->
    <div class="drawer-body">
      <div v-for="msg in messages" :key="msg.id" :class="['message-row', msg.role]">
        <div class="avatar">{{ msg.role === 'user' ? '👤' : '🤖' }}</div>
        
        <div class="message-content">
          <!-- 0. 用户消息：runtime 在 content 上携带原文（无 blocks） -->
          <div v-if="msg.role === 'user' && msg.content" class="text-bubble">{{ msg.content }}</div>

          <!-- 1. 助手消息：思考链（thought 独立块）与正文（text 块）按块序渲染 -->
          <template v-if="msg.role !== 'user'" v-for="block in msg.blocks ?? []" :key="block.id">
            <details v-if="block.kind === 'thought'" class="thought">{{ block.content }}</details>
            <div v-else-if="block.kind === 'text'" class="text-bubble">{{ block.content }}</div>

            <!-- 2. 结构化混排块（计划、审批门、业务卡片） -->
            <VaAgentRenderer
              v-else-if="block.kind === 'component'"
              :component-name="block.componentName"
              :tool-call-id="block.toolCallId"
              :args="block.args"
              :status="block.status"
              :result="block.result"
              api-base-url="http://localhost:6880"
            />
          </template>
        </div>
      </div>
    </div>

    <!-- 3. HITL 挂起面（suspended/resumed）：按 runtime 归类的 kind 分轨渲染——
         approval（审批闸）/ form（表单，L2）/ collab（协作，L3）。
         kind 由 runtime 按 agent registry 的交互声明归一，宿主无需自行按 toolName 猜 -->
    <div v-if="suspensions.length" class="suspensions">
      <VaApprovalCard
        v-for="s in suspensions.filter(x => x.kind === 'approval')"
        :key="s.actionId"
        :title="`高危操作审批：${s.toolName}`"
        :detail="JSON.stringify(s.args, null, 2)"
        risk="high"
        :decided="s.status === 'submitted' || s.status === 'approved' ? 'approved' : s.status === 'denied' ? 'denied' : undefined"
        @approve="decide(s.actionId, true)"
        @deny="decide(s.actionId, false)"
      />
      <!-- 表单/协作挂起：s.kind === 'form' 渲染表单卡（VaForm + formFieldErrors 回填）；
           s.kind === 'collab' 渲染协作计划卡（确认/放弃走 submitAction 信封），此处从略 -->
    </div>

    <!-- 底部输入框 -->
    <div class="drawer-footer">
      <input
        v-model="inputPrompt"
        :disabled="isStreaming"
        placeholder="向 Copilot 提问或指派任务..."
        @keydown.enter="handleSend"
      />
      <button :disabled="isStreaming" @click="handleSend">
        {{ isStreaming ? "执行中..." : "发送" }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.copilot-drawer {
  position: fixed;
  right: 0;
  top: 0;
  bottom: 0;
  width: 480px;
  background: var(--va-color-surface, #ffffff);
  box-shadow: -4px 0 24px rgba(0, 0, 0, 0.1);
  display: flex;
  flex-direction: column;
  z-index: 1000;
}
.drawer-header {
  padding: 16px;
  border-bottom: 1px solid var(--va-color-border, #e5e7eb);
  display: flex;
  justify-content: space-between;
  align-items: center;
}
.drawer-body {
  flex: 1;
  overflow-y: auto;
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.drawer-footer {
  padding: 16px;
  border-top: 1px solid var(--va-color-border, #e5e7eb);
  display: flex;
  gap: 8px;
}
.drawer-footer input {
  flex: 1;
  padding: 8px 12px;
  border: 1px solid var(--va-color-border, #d1d5db);
  border-radius: 6px;
}
</style>
```

---

## 3. 连接后端 Harness

`VaAgentChat` 和 `useAgentChat` 均需要指定 `apiBaseUrl`。你有两个选择：
1. **使用官方成熟的 `@vuagent/server`**：参考 [官方 Harness Server 指南](/server/overview)，本地一键拉起或 Docker 部署；
2. **连接公司既有的 Python / Go / Java 后端**：参考 [对接自定义后端指南](/protocol/custom-backend)，只需后端按照 `@vuagent/protocol` 输出标准 SSE 事件流即可。

---

## 4. 下一步：接入业务特有能力

仅仅展示普通的对话还只是起点。AI Agent 真正的生产力在于**结合业务系统的特定工具与页面**。
请继续阅读：
👉 [接入项目特有工具与自定义 UI](/guide/custom-tools-and-ui)
