# @vuagent/ui

Vue 生态的 Agent Ops 组件库：为 AI agent 产品的运行时操作界面（计划 / 审批 / 表单 / 工具调用 / 上下文 / 收件箱 / 轨迹）而生的 90 个强类型 Vue 3 组件。

## 定位

AI agent 产品的前端缺的不是通用 UI 库，而是**运行时操作界面**：agent 的执行计划怎么展示？危险操作谁来审批？工具调用链、上下文水位、后台任务收件箱长什么样？本包把这一层沉淀为可整包安装、也可单文件拷贝的组件集：

- **薄模板 + 独立样式 + 强类型 + composable 逻辑**——每个组件一个目录，逻辑与视图分离；
- **精简依赖**——peer 仅 `vue ^3.5`，运行时依赖 `@lucide/vue` 与 `markdown-it`（lib 构建已 external 化，不重复内联打包）；
- **亮暗双主题**——`:root` 上的 `--va-*` 设计令牌一键换肤；
- **动效尊重系统**——全部动效尊重 `prefers-reduced-motion`。

## 架构

### 双子系统：静态组件 × Agent Runtime

包由两个语义层级构成：

1. **静态组件层**（90 个组件条目）：不依赖任何运行时上下文的独立组件，按 Agent-Ops / Chat / 基础 / 动效 / 表单 / 反馈 / 图表 / Screens / Blocks / Illustrations 十个域组织；
2. **Agent Runtime 子系统**：让静态组件「活起来」的装配层——组件注册表（含交互能力声明 L0–L3：展示 / 决策 / 表单 / 协作）、流式状态机、动态渲染分发器（渲染层统一提交守卫：仅 executing 态透传回传回调）、动作回传（统一交互信封 `submit` / `cancel` / `patch` + resultSchema 本地预校验，权威校验在 server 边界）。

```
宿主应用
   │ useAgentChat()          ← 前端流式状态机（SSE → MessageBlock 混排流）
   ▼
VaAgentRenderer             ← 动态分发器（注册表查表 → 骨架/渐进决策 → 入参守卫 → 动作回传）
   │  查表 ▼
组件注册表（registry）       ← 组件名 → { 组件, 骨架屏, 渐进渲染开关, propAdapter, 交互级别 }
   │  回传 ▼
actionClient                ← POST /api/action/:actionId → 服务端唤醒挂起协程
form-errors（响应式通道）     ← 422 fieldErrors 就地回显（toFieldErrorRecord / toFieldErrorArray 归一）
```

**单轨注册**：`registerAgentComponent` 与业务侧惯用的 `registerCardComponent` 共用同一张表——后者是前者的薄桥接（保留 `(name, Component, options?)` 签名），未显式给 `propAdapter` 时自动包一层透传入参清洗（非对象降级为空、剔除 `__proto__` 等危险键）。因此业务自定义组件与内置组件走完全相同的查找与渲染路径，也支持同名覆盖内置；声明 `interaction` 的自定义组件同样能接入 L1/L2/L3 交互链路。`customCardComponents` 仅作为「业务方注册过哪些名字」的响应式镜像保留。

### 组件单元：逻辑与视图分离

每个组件遵循同一单元结构：模板保持薄（只做布局与语义绑定），交互逻辑收敛进独立 composable，样式独立成文件随构建聚合或随 registry 拷贝分发，类型独立导出。这个结构的直接收益：

- **逻辑可脱离挂载测试**——审批倒计时、diff 算法、吸底滚动等纯逻辑用 vitest 直测，不需要渲染 Vue 组件；
- **单文件拷贝可行**——registry 通道分发时，composable 与 utils 已内联进组件文件，拷走即可用。

### 设计令牌的三层模型

```
L1 基础令牌   色彩/间距原始值（换肤只改这一层）
   └→ L2 语义令牌   排版/尺寸/层级/动效档位（从 L1 派生的规范档位，组件不得绕过裸写）
        └→ L3 组件钩子   --va-<组件>-*（各组件自定义的局部可调项）
```

亮色为 `:root` 默认，暗色由 `[data-theme="dark"]` / `.dark` 双选择器承载，切换职责在宿主。三层结构保证：换一个主题 = 改一层变量；改一个组件的局部样式 = 只碰自己的钩子。

### 双分发通道

| 通道 | 形态 | 自包含策略 |
|---|---|---|
| npm 整包 | vite lib 构建（ES + dts），样式聚合成单一 CSS，`vue` / `@lucide/vue` / `markdown-it` external | 契约类型以 vendored 副本随包分发（见下） |
| shadcn-vue registry | 90 组件 + `tokens` 单文件 JSON 条目，`npx shadcn-vue add` 直接落文件 | 同目录引用随条目携带；组件间引用声明为 `registryDependencies`；共享 composables/utils 由生成器**内联**进文件 |

registry 的自包含性是机械校验的不变量而非约定：CI 扫描每条目的全部相对 import，任何悬空引用即失败。这保证了「单文件拷贝」通道永远不会交付一个跑不起来的半成品。

### 共享样式只在一个地方注册（改这里前先读）

`styles/button.css`（`.va-act` 基类与变体）、`styles/motion.css`（动效工具类）、
`styles/surface.css`（`.va-glass` / `.va-noise`）是**全库共享**样式，唯一的注册点是
`src/index.ts` 里三条裸 `import "./styles/*.css"`。两条分发通道各自依赖它：

- **整包安装**：`styles.css`（构建产物聚合）与库入口都覆盖；但包 `sideEffects` **必须**
  包含 `./src/index.ts`，否则消费方构建会把入口里的裸 import 当成纯副作用消除——dev 正常、
  打包后按钮没样式（0.12.1 事故，`pnpm check:console-css` 门禁已兜住）。
- **registry 单文件拷贝**：`scripts/build-registry.mjs` 检测到组件用到对应族时，会追加
  **独立、非 scoped** 的 `<style>` 块（放进 scoped 块会被编译成 `.va-act[data-v-x]`，语义就变了）。
  检测按**全文件**扫描而非只看模板：`spotlight-card` 的 `.va-spotlight` 是 `useSpotlight`
  运行期拼出来的，缩到模板会静默漏掉。

### 契约副本与 CI 同步

npm 发布物内零 workspace 依赖（仅含 `vue` peer 与 `@lucide/vue`、`markdown-it` 标准依赖），因此与 `@vuagent/protocol` 共享的组件生命周期类型以 vendored 副本随包分发。副本**不由人工编辑**：改协议 → 改 protocol 包 → 同步脚本按提示更新副本，CI 卡口机械对比两侧（类型名集合、生命周期字面量、逐名声明文本），漂移即失败。

## 核心设计决策

### Tree-shaking 是结构属性，不是配置项

组件注册表**刻意不携带任何模块顶层副作用**（不在模块作用域初始化内置组件），否则只 import 一个 VaButton 的宿主也会被打入全部组件。注册初始化改为运行时显式调用（状态机内部兜底幂等触发），CSS 以 `sideEffects` 声明保留。这让「用多少、装多少」在打包器层面成立。

### 模型输出 = 不可信输入

流式阶段到达的组件参数可能为 null、非对象、字段类型错乱——它来自大模型的自由生成。渲染分发器在参数进入组件前统一做空值与类型守卫（对象兜底、字符串/数字/布尔/数组/枚举逐类收窄），由各组件的 propAdapter 消费。裸取 `args.xxx` 导致的渲染崩溃与脏值透出，在入口被结构性排除。

### 渐进渲染 + 骨架屏降级

注册条目统一承载 `{ 组件, 骨架屏, progressive, propAdapter, interaction }`，宿主消费方无需区分「内置 / 业务自定义」。每个注册条目可声明 `progressive` 开关与专属骨架屏。策略按业务语义分档：表单/审批类组件的参数可随模型逐行输出**渐进出现**（用户提前看到表单轮廓）；图表/diff 类组件数据残缺时渲染无意义，流式阶段显示骨架屏、数据完整后切换实体。分发器集中裁决，组件自身无感知。

### 大内容的渲染预算

长会话的瓶颈不在分发（查表 + computed 缓存），在**单个大 payload 组件的 DOM 规模**。`VaCodeDiff` 内置渲染行预算（`maxRenderRows`，默认 400）：超出时只挂载前 N 行且跳过词级配对，底部「展开全部」按需加载——3000 行 diff 实测 DOM 节点从 16.5k 降到 2.0k（−88%），挂载耗时 199ms → 35ms。宿主侧配合 `content-visibility: auto` 让屏外历史轮次跳过布局与绘制。

### 动效分频

`prefers-reduced-motion: reduce` 时不做一刀切，而是按动效性质分频：装饰性循环动画（微光/呼吸/漂浮）全部关闭；功能性动画（浮层进出/按压反馈/数字滚动）降级为纯 opacity 过渡——**保留状态可感知性**，只去掉位移。

### 危险操作默认拒绝

审批类组件的键盘语义以安全为默认：Enter 与 Esc 均映射**拒绝**，避免误触一键放行高危操作；仅当宿主显式开启批准快捷键时 Enter 才映射批准。倒计时归零自动拒绝——挂起的审批不会无限期阻塞执行链路。

## 业务逻辑

### 前端流式状态机

`useAgentChat` 把一次 SSE 轮次收敛为 **MessageBlock 混排流**：一条助手消息是「文本块 + 组件块」的有序序列，支持模型「先说一段 → 插入图表 → 再总结 → 插入审批单」的任意混排。收敛规则：

- 文本增量：与末尾文本块合并，否则新开文本块；
- 组件四段事件（参数流式生成 → 执行中 → 结果）：按 `toolCallId` 寻址对应组件块原地更新状态与载荷；
- HITL 挂起/恢复事件：驱动组件块的 `executing ⇄ done` 迁移与决策回写。

### 共享流式消费件（宿主可复用）

状态机底座的三个公共件已独立导出，宿主自建流式数据域时可复用同一实现（与 `useAgentChat` 内部零差异）：

- **`consumeSSEStream<T>`**：SSE 消费循环——泛型事件类型、跨 chunk 半包/CRLF/多行 data 合并、`[DONE]`/本地中止分类、`onParseError` 解析失败钩子（单块损坏不拖垮整条流）。传输完全由 `open()` 扩展点掌控（POST 发起 / GET 重连 / 鉴权 / 代理）。
- **`parseSSEChunk`**：纯函数块解析（增量 chunk + 残余 buffer 线程），供需要自定义消费循环的场景。
- **`createDeltaBuffer`**：文本增量 rAF 合帧缓冲（`push`/`flush`/`drop` 纪律 + 陈旧帧防御）；`scheduler` 可注入（worker / 节流 / 测试手动跑帧），无 rAF 环境同步降级。

```ts
import { consumeSSEStream, createDeltaBuffer } from "@vuagent/ui";

const buffer = createDeltaBuffer({ commit: (text) => (block.content += text) });
await consumeSSEStream<UIStreamEvent>({
  open: () => fetch("/api/chat", { method: "POST", body }),
  onEvent: (e) => (e.type === "text_delta" ? buffer.push(e.delta) : reduce(e)),
  onDone: () => buffer.flush(),
});
```

### 滚动跟随容器（贴底 / 上翻暂停 / 回底收敛）

长列表的「贴底跟随」被收敛成**一个容器组件 + 一个无头引擎**，消息流与终端日志共用同一实现：

- **`VaScrollFollow`（组件）**：滚动容器本体——`threshold` / `maxHeight` / `autoFollow` / `behavior` 四个配置，
  `@update:pinned` 回传钉底状态，插槽作用域与 `expose` 暴露 `scrollToBottom`；
  **不内置「回到底部」按钮**（产品 chrome 归宿主，用插槽作用域自行渲染）；
- **`useStickToBottom`（无头 composable）**：状态机本体，虚拟列表等自定义 DOM 可直接复用。

两个不变量值得记住：

1. **用户意图 > 几何量**：`wheel / touchmove / keydown` 才是「上翻」的权威信号——流式渲染时
   `content-visibility` 行物化与滚动锚定会改写 `scrollTop`，只看几何量会把用户的滚动误判成「还在底部」并被逐帧拽回；
2. **回底收敛只由 `force` 开启**：`force`（发送消息 / 切会话 / 历史直喂）在内容高度稳定前逐帧校正
   （DOM patch、行物化、字体图片都可能晚于调用时刻），普通流式跟随保持「一次调用一帧」。

```vue
<VaScrollFollow
  ref="followRef"
  :max-height="420"
  :threshold="32"
  @update:pinned="pinned = $event"
>
  <p v-for="line in lines" :key="line.id">{{ line.text }}</p>
</VaScrollFollow>

<!-- 缺省插槽同时提供作用域 { isPinned, scrollToBottom }，可按需取用 -->
```

宿主据此渲染产品化控件（组件本身不做）：

```vue
<button v-if="!pinned" @click="followRef?.scrollToBottom({ force: true })">回到底部</button>
```

### HITL 动作回传链路

审批卡 / 表单的提交经统一回传通道：分发器封装了 API 直发（`POST /api/action/:actionId`）与宿主回调两条路径，失败语义显式（提交失败即上报 error 并中止，宿主不会把网络故障误记为已决策）。服务端唤醒挂起协程后，执行链路带着用户决策继续走，前端组件块随之收敛为只读回执态。

服务端 422 校验失败不是终态而是重填的新输入：fieldErrors（`{path,message}[]`）统一经 `form-errors` 响应式通道按组件口径分发——表单 / 向导 / 协作计划取 Record（根路径归一为 `_root`），选项 / 表格等数组口径组件由 propAdapter 转换透传（通道为空不落键）——错误就地回显在卡片上供重填，不唤醒 agent。

### 组件承载的业务语义

Agent-Ops 旗舰组件各自内聚一段业务逻辑：执行轨迹按 lane（输入/模型/工具）× role 分道回放；上下文仪表按系统提示/历史/工具三段渲染水位与 tooltip；上下文审视面把同一个窗口拆成**块级清单**（系统提示逐块 / 工具 schema 逐个 / 历史逐轮）配主从详情，回答「窗口里到底装了什么」——与模型 `context_status` 共用同一份块划分口径；决策收件箱聚合跨会话挂起并按交互级别分流（L1 渲染批准/驳回决策，L2/L3 交互挂起仅做会话内指引、不提供越级决策入口）并支持跳转；工具调用卡按四段状态渐进收敛（含半截参数的容错展示）；终端日志卡内建 ANSI 解析。

## 安装

三条通道详见根 [README](../../README.md#安装三条通道)：npm 整包（`@vuagent/ui`）、shadcn-vue registry 单文件拷贝、llms.txt 供 AI 编码工具检索。组件 Props 明细见[文档站](https://hellotombruce.github.io/vuagent/)。

**看效果**：仓库展示壳（`pnpm dev`，端口 6995）按分类展示全部 90 个组件与 17 个 hooks 的可交互 demo——每张卡片带描述、实时效果、API 表与安装命令，分类口径与 docs 站同源（`meta/components.mjs`）。

## 组件用法注意（都真踩过）

| 组件 | 约定 | 不遵守的后果 |
|---|---|---|
| `VaGridBackground` | 宿主给组件一个有高度的容器（本体无高度，网格线是 `absolute inset:0`） | 网格完全不可见 |
| `VaTurnRail`（floating） | 父级容器 `position: relative`；轮次行挂 `data-turn-id` 并把滚动容器经 `:container` 传入；轮次很多时轨内自动滚动（`maxHeight` 可调，默认 `min(52vh, 320px)`） | 轨飘到别的定位祖先上；标记点了没反应 |
| `VaCodeDiff`（unified） | 「全部展开」是运行时开关（与 `defaultExpandAll` 初始态独立）；上下文折叠只作用于 unified 布局，side 并排布局恒全量 | 误以为 prop 能控制开关态 |
| `VaTiltCard` | `glare` 是 Boolean prop 且**缺省 false**，要高光必须显式传 | 倾斜有效但高光永不出现 |
| `VaSpotlightCard` | 光斑是白色径向光，浅色卡片上对比度≈0；深色卡 + `--va-spot-size/--va-spot-color` 钩子最清晰 | 「没效果」 |
| `VaScrimEdge` | 缺省色 `--va-scrim` 是深色遮罩——深底浅字才看得见；四向各自独立挂 | 亮底上「没效果」 |
| `background` 简写（自定义皮肤时） | 颜色只能出现在**最后一层**；要做「颜色遮内区 + 渐变露边环」必须把颜色转成图像层（如 `linear-gradient(c, c)`）放**第一层** | 整条声明被浏览器静默丢弃（Gradient Border 0.9.0 事故） |

## 测试与构建

```bash
pnpm --filter @vuagent/ui test        # vitest：逻辑单测 + SSR 快照 + DOM 行为测试
pnpm --filter @vuagent/ui build       # vite lib 构建（ES + 类型 + 聚合 CSS）
pnpm registry && pnpm registry:check  # 重新生成 registry 工件 + 自包含校验
```
