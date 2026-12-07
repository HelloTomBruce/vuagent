---
"@vuagent/ui": minor
---

feat(ui)!: 注册即渲染——挂起物化为组件块 + VaAgentChat v2 一站式挂载

**挂起块统一（B）**：`suspended` 事件不再产生独立的宿主渲染义务——runtime 在当前
助手消息**就地物化组件块**（actionId 即 toolCallId；审批闸工具无 registry 声明时
转化为通用审批卡 + args 增形），审批/表单卡与工具卡走完全相同的渲染与提交通路
（registry 查表 + submitAction 信封/预校验/422 回显/终态乐观翻转）。`resumed` 翻块
终态；其后到场的 tool_call_result 不得覆盖审批卡呈现（suspensionBlockIds 保护）。
`suspensions` 数组降级为程序化状态面（渲染不再消费）。

**VaAgentChat v2（Breaking）**：内联 runtime 的一站式对话挂载点——宿主接入 =
注册组件/工具 + 一个挂载点，渲染零处理。
- 全块类型渲染内建：markdown / 思考框 / 组件块（registry 查表）/ 挂起卡 / composer / 钉底 / 中止徽标
- 场景切换内建：`session-id` 响应式变更 → 清屏 + 问候种子
- 接入策略闸（per-instance）：`components.allow/deny + onBlocked`（能力目录与策略分离，
  不动全局注册表）；`features.*` 内建特性开关；`showUnregistered` 控制普通工具过程块呈现
- 提交胶水内化：组件 onSubmitAction → runtime submitAction；`ask` 能力下沉
  （propAdapter ctx + renderer props——L0 卡片经 ask 驱动下一轮，宿主零接线）

**新增组件 `VaScrollFollow`**：滚动跟随容器（贴底跟随 / 上翻暂停 / 回底收敛）——
`useStickToBottom` 仍是无头引擎，组件承担 DOM 适配、`wheel/touchmove/keydown` 意图绑定、
`ResizeObserver` 内容增长跟随与 expose/emit 契约；`VaMessageStream` 与 `VaTerminalLog`
收敛到同一实现（终端此前是第二套自写贴底逻辑）。不内置「回到底部」按钮：以插槽作用域
`v-slot="{ isPinned, scrollToBottom }"` 交给宿主。

**其他**：MessageBlock 新增 thought 块；审批卡新增 `cancelled` 终态（cancel 一等公民的
诚实呈现）+ 倒计时墙钟换算 + 终态映射；`registerCardComponent` 自动包装器合并
ask/onSubmitAction 标准回调；`formFieldErrors` 升为包公开导出。

**新增组件 `VaMessageStream`**：消息流渲染面（块模型进 → 完整消息流出）——
用户气泡/思考框/markdown/组件块（registry 查表 + 策略闸 + 提交胶水）/流式指示器/
中止徽标/钉底跟随。自建数据域宿主（console 等）按同形视图模型喂入即可复用；
`VaAgentChat` 内部重构为薄组合（runtime + composer + 本组件）——**v2 自身 API 稳定**；
v1→v2 为 BREAKING（props / 事件 / 消息类型变更，见末段），不提供旧 props 兼容垫片。

BREAKING CHANGE：VaAgentChat props（messages/thinking 形态移除，改为内联 runtime 的
配置面）；AgentRendererProps 新增可选 ask/allowComponent；ChatThreadMessage 类型退役。
场景卡自定义 `quick` emit 改用 propAdapter ctx 的 `ask` 回调。

**v0.14 评审修复（同批）**：
- `components.deny / allow` 此前只闭锁提交、被排除组件仍完整渲染——现按声明真正拦截
  渲染（降级卡 / 不渲染），`ask` 通道同步闭锁；
- L1/L2 内建交互卡（`ui_approval_card` / `ui_form` 等）**豁免**策略闸：挂起的唯一
  人工出口不可被前端策略关闭（否则悬挂至服务端超时）；
- `clearMessages()` 升级为「终止在途轮 + 清屏」（新增 `abort()` 导出）：会话切换不再
  出现旧流事件写入新会话、新会话首轮发送被流式态静默拒绝；
- 钉底跟随覆盖流式正文原地增长（此前仅消息数变化触发，长文本流式不跟随）；
- **回底收敛修复**：`force` 语义改为「逐帧校正直到内容高度稳定且贴底」（收敛期**只由 force 开启**，
  流式跟随保持单帧，否则流式中用户上翻会被逐帧拽回、滚动发卡）——
  历史加载/切会话时 DOM patch 与 `content-visibility` 行物化晚于调用，单帧写入会被钳在 0，
  表现为「消息渲染完成后停在最上面」；并以 `wheel/touchmove/keydown` 作为用户上翻的
  权威信号（关注期内滚动锚定造成的偏移不再被误判为用户滚动）。

迁移示例（v1 → v2）：

```vue
<!-- v1：宿主喂纯文本消息 + 自行接线 composer 与卡片分发 -->
<script setup>
const { messages, isStreaming, sendMessage, suspensions } = useAgentChat({ apiBaseUrl });
</script>
<template>
  <VaAgentChat :messages="threadViewOf(messages)" :thinking="isStreaming" />
  <VaComposer @send="(t) => sendMessage(t)" />
  <!-- 挂起卡/表单卡/块循环/钉底由宿主手写（~200 行胶水） -->
</template>

<!-- v2：内联 runtime，注册 + 一个挂载点，渲染零处理 -->
<template>
  <VaAgentChat
    api-base-url="http://localhost:6880"
    :send-options="{ permission: 'review' }"
    :components="{ deny: ['ui_code_diff'], onBlocked: 'fallback' }"
    @event="(e) => onAgentEvent(e)"
  />
</template>
```

`ChatThreadMessage`（id/role/text/tools）退役：块模型消息经 `useAgentChat().messages`
或 `VaMessageStream` 的 `messages` prop 获取。
