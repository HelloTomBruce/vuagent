# 上下文审视面（Context Inspector）设计

> 状态：**设计待评审**（入口位置已定：console 主区「轨迹」右侧新增「上下文」tab；本文件给展示形态、数据契约与分期）
> 目标版本：**待定**（0.12.0 加塞 / 0.13.0，见 §11）
> 关联：TASK-113（上下文水位仪表抽取）、[model-managed-context-implementation-plan.md](./model-managed-context-implementation-plan.md)、[ui-llm-interaction-contract.md](./ui-llm-interaction-contract.md)

---

## 0. 一屏结论

| 项 | 结论 |
|---|---|
| 入口 | 主区视图 tab 第三项：**对话 · 轨迹 · 上下文**（`VaSegmentedControl` 加一项，`mainViewTab` 扩为三值） |
| 形态 | **宽幅三级结构**：顶部 sticky 水位带 → 左「分区清单」+ 右「详情」主从双栏 → 底部操作条 |
| 信息粒度 | 不只 tokens：**系统提示拆到块**、工具定义逐个、历史拆到轮次块、附件/摘要/归档单列 |
| 数据源 | 实时段复用 SSE `usage.parts`；历史与内容清单走**新增只读接口** `GET /api/sessions/:id/context` |
| 后端硬活 | `buildSystemPrompt` 拆块（保持逐字节等价）+ `listTurnBlocks` 从 `LiveContextHandle` 抽纯函数 + 复用 checkpoint 取数路径 |
| 组件归属 | 建议**公共组件 `VaContextView`**（Agent-Ops 与 `VaTrajectory` 同族），console 只做接线 |
| 工作量 | P1 ≈1.5 人日 · P2 ≈2 人日 · P3 ≈1.5 人日（见 §9） |

---

## 1. 现状与缺口（带证据）

### 1.1 已有：三个数字、一块彩色条

- composer 座位区胶囊：`Context: 12.4k / 128k · Session: 88.2k`，点击弹 `VaPopover` + `VaContextWindow`（彩色分段格）。
  两处 composer 各一份：`packages/console/src/Console.vue:1308-1326`（首页）与 `:1491-1509`（会话内）。
- 分段数据：`usage` 事件的 `parts`（`packages/protocol/src/stream-schema.ts:163-185`），服务端由 `compactor.estimateParts(messages, { toolDefinitionTokens })` 产出（`packages/server/src/core/context-compactor.ts:360-390`），**工具定义 tokens 被并入 system 段**。
- 无 `parts`（旧服务端/沙箱演示）时前端降级单段「对话历史」：`Console.vue:475-479`、`hooks/useContextGauge.ts:56-58`。
- 手动压缩后由压缩端点回填 `parts`：`Console.vue:856-860`、`packages/server/src/server.ts:2239`。

### 1.2 缺口：数字在，内容不在

| 用户疑问 | 现在能回答吗 | 缺什么 |
|---|---|---|
| 窗口被什么占满了？ | 只能看到「系统提示 / 历史 / 工具结果」三段 | 系统提示是个黑盒：里面到底装了哪几块（身份、环境、权限、纪律、技能目录、延迟工具目录、参考源、完成协议、上下文自管、工作区/会话/用户指令），每块多大，哪块被配置关掉了 |
| 那 2.1k 工具定义是哪些工具？ | 不能 | 常驻 schema 逐个、延迟目录（deferred）几个、MCP 来源几个 |
| 历史 3.4k 是哪几轮？ | 不能（只能去轨迹看「发生了什么」） | 轮次块清单：第 N 轮、形态（`user→assistant+tool×3`）、tokens、预览、是否已归档/已压缩 |
| 模型自己归档了什么？ | 不能 | `session.archives` 归档库存 + 归档 stub 行（模型自管上下文模式下这是主要事实） |
| 我发的附件/参考源进窗口了吗？ | 不能 | 图片块、文本附件、参考源命中 |

**关键事实**：`telemetry.contextTokens` 落库了（`packages/server/src/storage/interfaces.ts:176-182`），但 **`parts` 不落库**——历史会话打开这个视图，分段必须按最近 checkpoint 快照重算，这是新增接口存在的主要理由。

### 1.3 为什么它和轨迹不是一回事

轨迹回答「**发生了什么**」（事件时间线：输入/模型/工具三泳道）。上下文回答「**此刻模型眼前是什么**」（窗口快照：块 + 大小 + 来源）。两者正交，缺一个，用户对 agent 的心智模型就断一半：看得到搜索了 3 个文件，却不知道那 3 个文件在窗口里占了 40%。

---

## 2. 目标 / 非目标

**目标**

1. 一句话回答「当前会话上下文里有什么」：块级清单 + 每块 tokens + 来源 + 开关状态。
2. 实时：运行中随 `usage` 事件更新水位；切历史会话按快照重建，不空白。
3. 可下钻：任一行点开看全文/JSON（系统提示块原文、工具 schema、轮次消息原文）。
4. 可操作：复制完整系统提示、导出快照 JSON、压缩对话、跳转轨迹定位轮次。

**非目标（本期不做）**

- 编辑上下文（改系统提示块内容 → 属于 PromptAssemblyConfig 设置页的职责）。
- 在视图里增删文件/工具（工具启停仍在设置页与 `/api/tools`）。
- 展示 secret 明文：上下文里只有 `{ ref, masked }` 占位（`packages/server/src/core/secret-store.ts`），视图不得绕过。
- 把完整系统提示塞进 SSE：体积与泄露面都不划算，一律 HTTP 按需拉。

---

## 3. 入口与信息架构

### 3.1 三个面，一个事实源

| 面 | 位置 | 职责 | 密度 |
|---|---|---|---|
| 胶囊（已有） | composer 座位区 | 一眼水位：`Context: X / Y` + 分段彩条 + 压缩按钮 | 极简，**加一个「打开完整上下文 →」** |
| **审视面（新增）** | 主区 tab「上下文」 | 块级清单 + 详情 + 操作 | 宽幅全量 |
| 联动（P3） | 轨迹台账行 | 事件行 →「查看该步上下文」跳转审视面并选中对应轮次块 | 一行 |

胶囊里那个 `→` 是本次唯一改动点：把「看数字」自然导向「看内容」，不再让人以为彩色条就是全部。

### 3.2 tab 细节

- 顺序：`对话 · 轨迹 · 上下文`（用户指定在轨迹右侧）。
- 标签用纯文本 `上下文`（`SegmentOption` 只支持 `label: string`，不为此改组件库；实时百分比放在视图内 sticky 水位带，不抖动 tab 布局）。
- **发送时不自动切回对话**（与轨迹相反，有意为之）：轨迹是「跟随输出」，上下文是「观测态」——用户停在这里，就是想在运行中看数字往上爬。轨迹仍按现状在 `Console.vue:1136-1138` 切回；上下文视图保留。切换会话/新建会话时统一回落 `chat`（沿用 `:1016/:1028`）。
- 键盘：`Ctrl/⌘ + Alt + C`? **不做全局快捷键**（与现有 tab 无快捷键的约定一致，且易与浏览器冲突）；tab 本身由 `VaSegmentedControl` 的 radiogroup 键盘导航覆盖。

---

## 4. 宽幅视图形态

### 4.1 线框

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ 12.4k / 128k             ███████████░░░░░░░░░░░░░░░░  10%   剩余 103.6k · 预算 85% │  ← 水位带（sticky）
│ ██ 系统提示 6.2k  ██ 工具定义 2.1k  ██ 历史 3.4k  ██ 工具结果 0.7k   （图例即分段）  │
├───────────────────────────────────┬──────────────────────────────────────────┤
│ 分区清单                          │ 详情（选中项）                             │
│                                   │                                          │
│ ▾ 系统提示            6 块 · 6.2k │ 操作纪律                    320 tokens     │
│   身份与角色                   320 │ 来源：内置 · 4 条 · 已启用                 │
│   运行环境                     410 │ ────────────────────────────────────────  │
│   权限与审批                   260 │ ## 操作纪律                               │
│   操作纪律                     320 │ 1. 同一命令或操作连续失败 2~3 次后停止重试… │
│   技能目录                     980 │ 2. 绝不谎称执行过命令…                      │
│   用户自定义指令             〔关闭〕│                                          │
│                                   │                          [复制全文]        │
│ ▾ 工具定义        18 个 · 2.1k    │                                          │
│   bash_run                     410 │                                          │
│   fs_read                      220 │                                          │
│   延迟目录（6）                300 │                                          │
│   mcp__fs__read_file           180 │                                          │
│                                   │                                          │
│ ▾ 历史              5 轮 · 3.4k   │                                          │
│   第 1 轮  user→asst+tool×2    820 │                                          │
│   第 2 轮  user→asst           640 │                                          │
│   第 3 轮  〔已压缩〕摘要       310 │                                          │
│                                   │                                          │
│ ▾ 其他             3 项 · 0.9k    │                                          │
│   附件 · image.png             220 │                                          │
│   归档 · 「重构 auth」         680 │                                          │
├───────────────────────────────────┴──────────────────────────────────────────┤
│ 复制完整系统提示 · 导出快照 JSON · 压缩对话 · 在轨迹中定位第 3 轮                  │  ← 操作条
└──────────────────────────────────────────────────────────────────────────────┘
```

### 4.2 布局实现

沿用轨迹视图的既有骨架（`packages/console/src/console/styles/console.css:1216-1231`）：

```css
.va-console__ctx-view { flex: 1; min-height: 0; display: flex; overflow: hidden; padding: 0; }
```

组件内部 `display: grid; grid-template-rows: auto minmax(0,1fr) auto;`，中段再 `grid-template-columns: minmax(320px, 380px) minmax(0,1fr)`；左清单自己滚，右详情自己滚，互不牵动（与 `VaTrajectory` `splitDetail` 的主从约定一致）。视口 < 900px 时降为单列（清单在上、详情折叠成抽屉）。

### 4.3 分区与行规格

| 分区 | 行 | tokens 来源 | 状态徽标 | 期 |
|---|---|---|---|---|
| 系统提示 | 每个 prompt 块一行 | `buildSystemPromptBlocks` 分块计量 | `内置` / `工作区` / `会话` / `用户` · `〔关闭〕` | P2 |
| 工具定义 | 常驻工具逐个 + 「延迟目录（N）」汇总行 + MCP 分组 | `estimateToolDefinitionsTokens` 按 `toModelToolDefinitions` 单条计 | `内置` / `自定义` / `MCP` / `延迟` / `〔已禁用〕` | P2 |
| 历史 | 每个轮次块一行 | `listTurnBlocks`（含既有归档 stub 块） | `〔已压缩〕` / `〔已归档〕` / `第 N 轮` | **P1** |
| 其他 | 附件 / 图片 / 参考源命中 / 归档库存 | 消息内容识别 + `session.archives` | `附件` / `图片` / `来源` / `归档` | P2 |
| 水位带 | 分段格（复用 `VaContextWindow`，`removable=false`、`compacting` 透传） | SSE `parts` / 接口 `parts` | — | **P1** |

**行基线规范**

- 高 30px，左 12px 缩进对齐，名称 13px/500，tokens 13px `font-variant-numeric: tabular-nums` 右对齐，徽标 10px 描边 pill。
- 分组头 34px：可折叠（`aria-expanded`）、右侧汇总 `N 块 · X k`。
- 选中态：左侧 2px accent 竖条 + 底色 `--va-bg-2`；不使用阴影（与轨迹台账同语言）。
- 百分比 < 3% 的行不参与视觉比例（水位带最小宽度 2% 由 `useContextWindow` 兜底，见 `packages/ui/src/components/context-window/useContextWindow.ts:16-19`）。

### 4.4 空态与降级（三形态，别混成一个）

| 形态 | 触发 | 呈现 |
|---|---|---|
| 空 | 新会话、未发过消息 | 图标 + 「还没有上下文记录」+ 副文案「发出第一条指令后，这里会显示窗口里装了什么」 |
| 无历史 | 老会话无 checkpoint 快照 | 「该会话早于快照机制，无历史可重建」+ 仍在跑则只显示实时水位（若正在运行） |
| 降级 | 服务端未返回 `parts`（旧版本） | 水位带只保留单段「对话历史」+ 一行说明「服务端未提供分段估算」——**不假装是完整分段** |

### 4.5 可访问性

- 左清单 `role="tree"`（组 = `treeitem` + `group`，行 = `treeitem`），`aria-selected` 标记选中，`↑↓←→` 在树内移动，`Enter` 聚焦详情。
- 右详情 `role="region"` + `aria-labelledby` 指向选中行名称；不设 `aria-live`（跟随选择播报会吵）。
- 水位带 `role="img"` + `aria-label="上下文已用 12.4k / 128k（10%）"`（沿用 `VaContextWindow` 既有声明）。
- 折叠/选中状态切换尊重 `prefers-reduced-motion`（复用 `--va-dur-*`）。

---

## 5. 数据契约

### 5.1 新接口：`GET /api/sessions/:id/context`

只读、无副作用、幂等。取数路径与压缩端点同源（`packages/server/src/server.ts:2188-2215`）：`checkpointsRepo.latestWithSnapshot` → 回退 turn 内联快照 → 无则 `no_history`。

```ts
/** 与 SSE usage.parts 同形状，可直接喂 VaContextWindow */
interface ContextPartEstimate { id: string; label: string; tokens: number; kind: "system" | "file" | "history" | "tools" }

type ContextItemFlag =
  | "builtin" | "workspace" | "session" | "user"   // 来源
  | "deferred" | "mcp" | "custom"                  // 工具形态
  | "archived" | "compacted" | "attachment" | "image" | "reference"
  | "disabled" | "added";                          // 状态

interface ContextItem {
  /** 稳定 id：`system:<blockId>` / `tool:<name>` / `history:<index>` / `archive:<id>` / `extras:<kind>:<n>` */
  id: string;
  label: string;
  kind: "system" | "file" | "history" | "tools";
  tokens: number;
  /** 行内一行摘要（块首行 / 轮次 roles / 附件名） */
  preview?: string;
  flags?: ContextItemFlag[];
  /** 全文体积；详情按需拉（> fullTextThreshold 时只给 preview） */
  bytes?: number;
  /** 已关闭的块（配置显式关闭） */
  enabled?: boolean;
  /** 轮次块专用 */
  turnIndex?: number;
  roles?: string;
}

interface ContextGroup {
  id: "system" | "tools" | "history" | "extras";
  label: string;
  tokens: number;
  items: ContextItem[];
}

interface SessionContextSnapshot {
  sessionId: string;
  sampledAt: number;
  /** 采样自哪一步 checkpoint（无则 null）；执行中会话会落后 in-flight 若干步 */
  samplingStep: number | null;
  running: boolean;
  /** 有效窗口 / 预算 / 占用 / 剩余（预算 = capacity × contextBudgetRatio，hybrid 用 hybridCompactRatio） */
  capacity: number;
  budget: number;
  used: number;
  remaining: number;
  /** used 的口径：reported（服务端最近一轮真实 prompt+completion）| estimate（快照重算） */
  usedSource: "reported" | "estimate";
  /** 服务端最近一轮上报的窗口占用（telemetry.contextTokens），用于和 used 对账 */
  lastReportedContextTokens?: number;
  parts: ContextPartEstimate[];
  groups: ContextGroup[];
  /** 总载荷超阈值时的截断标记 */
  truncated?: boolean;
  reason?: "no_history";
}
```

### 5.2 详情按需拉

`GET /api/sessions/:id/context/items/:itemId` → `{ id, label, tokens, bytes, text, truncated? }`

正文上限 256KB/项（超出截断并标 `truncated`），`text/plain; charset=utf-8`。系统提示块返回原文 Markdown；工具项返回 `JSON.stringify(function schema, null, 2)`；轮次块返回该块消息的归一化文本（role 分段 + tool 片段，单条 > 4KB 折叠）。

### 5.3 数字对账（必须诚实）

三个数天然不等：SSE `promptTokens`（供应商计费口径）、`estimateParts` 求和（本地分词估算）、`telemetry.contextTokens`（上一轮上报）。视图规则：

- 水位带主数字优先 `reported`（有实时/历史上报值就用它），旁注 `估算 Σ parts` 差 > 8% 时显示 `±` 提示。
- 分段格永远用估算（供应商不给分段），在图例末尾标 `估算`。
- 统一措辞：**「估算」二字出现在图例，不出现在主数字上**，主数字只说「占用」。

---

## 6. 后端改造清单

| # | 改造 | 文件 | 说明 |
|---|---|---|---|
| B1 | 抽 `buildSystemPromptBlocks(opts): PromptBlock[]` | `packages/server/src/core/system-prompt.ts` | 现有 `buildSystemPrompt` 拆成「逐块构造 + join」，**输出逐字节等价**（golden 快照测试守）；每块带 `id/label/source/enabled/tokens` |
| B2 | 抽 `listTurnBlocks(messages, turns?)` | `packages/server/src/core/context-handle.ts` → 建议落到 `context-compactor.ts` 旁的纯模块 | 现逻辑内嵌 `LiveContextHandle.listBlocks`（`context-handle.ts:30-66` 的 `ContextBlockInfo`），抽成纯函数后 handle 与新接口共用 |
| B3 | 抽 `resolveLatestSnapshot(sessionId)` | `packages/server/src/server.ts` 或 `core/session-snapshot.ts` | 压缩端点的 40 行取数（`:2188-2215`）平移到 helper，两处共用 |
| B4 | 新端点 `GET /api/sessions/:id/context` | `server.ts` | `estimateParts` 需先按当前工具配置重算 tool defs tokens：`toolRegistry.toModelToolDefinitions({disabledNames, hideTools})` → `compactor.estimateToolDefinitionsTokens` |
| B5 | 新端点 `GET .../context/items/:itemId` | `server.ts` | 按 id 从快照派生全文；id 解析白名单，未知 id 404 |
| B6 | 归档库存透出 | 同上 | `session.archives` 元数据（`ArchiveMeta`）直接进 `extras` 组，不返回原文 |
| B7 | 类型下沉 | `packages/console/src/console/api/client.ts` | P1 先放 client（与 `CompactSessionResult` 同风格）；等 CLI/其他客户端也要消费再提 `@vuagent/protocol` |

**不做的事**：不改 SSE 事件、不改 `usage` 契约、不落库新字段（快照每次现算，成本 = 一次 `estimateParts` + 一次 `toModelToolDefinitions`，与压缩端点同级）。

---

## 7. 前端改造清单

| # | 改造 | 文件 |
|---|---|---|
| F1 | 新组件 `VaContextView`（Agent-Ops，slug `context-view`） | `packages/ui/src/components/context-view/*` |
| F2 | 注册 + 文档 + 展示壳 demo + 工件 | `meta/components.mjs`、`apps/playground/src/showcase/demos/context-view.vue`、`apps/docs/components/agent-ops.md` §4 之后插入、`pnpm registry` / `pnpm llms` |
| F3 | console 接线：tab 三值 + 视图容器 + 数据 composable | `packages/console/src/Console.vue`（`:66`、`:1387-1390`、`:1435` 之后并列）、新 `composables/useSessionContext.ts` |
| F4 | 胶囊加「打开完整上下文 →」 | `Console.vue:1318-1325`、`:1502-1509` 两处 popover 内容尾部 |
| F5 | 与压缩联动：`compact` 成功后接口重拉 + 水位带断崖动画 | `useSessionContext` |
| F6 | 死代码清理：`.va-console__mtabs/.va-console__mtab*`（迁移到 `VaSegmentedControl` 后遗留，`console.css:1185-1214` 无任何引用） | `console.css` |

`VaContextView` 的 props / emits（纯展示，不做 IO）。**三组契约**把来源不同的东西分开传，
宿主不会把「实时水位」与「快照清单」的字段搅在一起：

```ts
interface ContextViewProps {
  meter: ContextMeter;      // parts / capacity / used? / budget? / remaining? / usedSource?
  inventory: ContextInventory; // groups / truncated? / systemDrift?
  selection?: ContextSelection; // selectedId / detail / detailLoading
  running?: boolean;        // 头部脉冲 + 「采样自第 N 步」
  compacting?: boolean;
  loading?: boolean;
  emptyReason?: "no_history" | "no_session";
  samplingStep?: number | null;
  error?: string | null;    // 失败原因：优先于空态渲染
}
interface ContextViewEvents {
  select: [id: string | null];
  retry: [];
  compact: [];
  copySystemPrompt: [];
  copyItem: [id: string];
  export: [];
  locateTurn: [turnIndex: number];
}
```

---

## 8. 边界与风险

| 风险 | 现状事实 | 处置 |
|---|---|---|
| 快照滞后于 in-flight | 执行中只读最近 checkpoint，本轮已跑的步数不在快照里 | `samplingStep` + 顶部「采样自第 N 步 · 运行中实时值见水位」；水位用 SSE 实时覆盖，清单标滞后 |
| 估算非权威 | `estimateTokens` 用 `gpt-tokenizer`(cl100k) 实分词（`context-compactor.ts:1`），对非 OpenAI 分词器有 ±偏差 | 图例标 `估算`，主数字与 `lastReportedContextTokens` 对账 |
| 载荷过大 | 系统提示数十 KB、工具 schema 数 KB | 列表只给 `preview` + `bytes`，全文走详情端点；接口总载荷超 256KB 截断并标 `truncated` |
| 无快照的老会话 | 早于 0.7 拆行的会话可能无 `messagesSnapshot` | `reason: "no_history"` 空态，不猜 |
| 并发/竞态 | 拉详情期间用户切会话 | 请求携带 sessionId 比对，回包丢弃不匹配的 |
| secret 泄露 | 上下文内已是 `{ref, masked}` 占位 | 视图只读展示，不做任何反查；导出 JSON 前跑一遍既有 masked 断言测试 |
| prompt 拆块改变行为 | `buildSystemPrompt` 是黄金路径 | B1 要求「逐字节等价」，用现有 system-prompt 测试 + 新增 golden 文件钉住 |

---

## 9. 分期与工作量

| 期 | 内容 | 估算 |
|---|---|---|
| **P1 骨架** | tab + 水位带（实时）+ 历史轮次块 + 压缩摘要行 + 三形态空态 + 新接口（parts/历史块/预算）+ 历史会话重建 | 1.5 人日 |
| **P2 内容** | 系统提示拆块（B1）+ 工具定义清单（B4 的 tool defs 计量）+ 附件/图片/参考源/归档 + 详情全文端点 + 复制/导出 | 2 人日 |
| **P3 好用** | 新会话「下一轮将携带什么」预览、跨轮 diff（+/- token）、轨迹行联动定位、清单搜索、tab 水位微标 | 1.5 人日 |

**P2 才是这个功能的价值兑现点**（P1 解决"有地方看"，P2 解决"看得懂"）。若想一次到位，P1+P2 合并交付 ≈3.5 人日，风险集中在 B1 的逐字节等价改造。

---

## 10. 测试与交付物

**测试**

- 后端：`system-prompt.blocks` golden（拆块前后 `join` 逐字节等价 + 每块 tokens 单调性）；`listTurnBlocks` 单测（锚定/归档 stub/无 turns 兜底，从现有 handle 测试平移）；`GET /context` 集成（有快照/无快照/running/工具禁用重算）；详情端点 404 与截断。
- 前端：`VaContextView` SSR 测试（空态三形态 + 分组渲染 + 选中态 + 徽标词表）；console `useSessionContext` 单测（sessionId 竞态丢弃、compact 后重拉）。
- 手工：`pnpm console` 跑一轮真实任务，切 tab 看水位随步数变化；历史会话回看；长会话（>20 轮）滚动性能。

**交付物（收尾三件套）**

代码 + 测试 + `apps/docs/components/agent-ops.md` 新章节 + `meta/components.mjs` 条目 + `pnpm registry` / `pnpm llms` 工件 + changeset（ui/console 各一条，patch 或 minor 视是否新增公共组件而定）。

**门禁顺序**：`pnpm typecheck` → `pnpm test` → `pnpm build` → `pnpm registry` / `pnpm llms` → `git diff` 工件新鲜度 → `pnpm registry:check`。

---

## 11. 待拍板

1. **组件归属**：公共 `VaContextView`（+registry/docs/showcase/changeset 一整套工件，≈+0.5 人日）还是 console 私有组件（快，但 Agent-Ops 旗舰叙事里上下文只有一块彩色条）。
   *建议：公共组件。理由：`VaTrajectory` 已确立「宽幅视图即组件」的先例，console 里再手写一套主从视图会与轨迹的交互语言分叉。*
2. **分期取舍**：先 P1 看骨架（1.5d）还是一次做到 P2（3.5d）。
   *建议：P1 先合，拿到真实观感再决定 P2 细节（尤其系统提示拆块的块粒度）。*
3. **运行中口径**：水位走实时 SSE + 清单走快照（标滞后，推荐）／全部走快照（简单但数字会跳）／`running` 时禁用清单只留水位。
4. **版本归属**：0.12.0 加塞，还是进 0.13.0 排期（当前 `main` 上 0.11.0 已发，4 个 feat 提交在途）。

另有两个小项顺带确认：发送任务时**上下文视图不自动切回对话**（与轨迹相反）是否可接受；tab 标签是否就写「上下文」（备选「上下文窗口」「Context」）。

---

## 12. 实施记录（0.12.0）

### 12.1 拍板与落地

| 待拍板项 | 结论 |
|---|---|
| 组件归属 | 公共组件 `VaContextView`（Agent-Ops，`registryDependencies: context-window`） |
| 分期 | 一次做到 P2（P1 骨架 + P2 内容合并交付） |
| 运行中口径 | 水位走实时 SSE、清单走快照并标「采样自第 N 步」 |
| 版本归属 | 0.12.0 |

### 12.2 实施中的四处修正（设计阶段没预见到）

1. **系统提示口径漂移**：真实会话里清单按当前配置组装是 5.7k tokens，而快照里的 system 消息只有
   719 tokens（技能目录是后来装的）。两边都真，但不能让用户对不上账——新增 `systemDrift`
   （差值 >10% 且 >64 token 时上报），头部如实标注「系统提示与快照不一致（快照 719）」，
   并在 tooltip 里给全两个数字。
2. **同轮多块同名**：一个 turn 可能产生多个块（斜杠注入块 + 提问块），只写「第 N 轮」会出现多行同名。
   改为同名时补块编号（`第 6 轮 · 块 9`），「最占空间」列表同时显示形态摘要（`user→assistant×22+tool×15`）。
3. **首屏被清单淹没**：54 个工具 + 19 个轮次让首屏完全被系统提示占满。改为**行预算 12 行**：
   超出则折叠成「目录」——一屏看到四组占比，配「展开全部/折叠全部」；用户手动操作后策略不再改写。
4. **右栏空态浪费**：空态改为直接给「最占空间」前 5 项（只算 counted 行），回答「谁在吃窗口」，
   点击自动展开所属分组并把行滚进视野。

### 12.3 与设计稿的差异

- 底部操作条去掉了「压缩对话」（`VaContextWindow` 头部已自带压缩按钮，避免同屏两个入口）。
- 「复制完整系统提示」走新增端点 `GET /context/system-prompt`，而不是前端拼 N 个块（字节一致 + 一次请求）。
- 「在轨迹中定位」P2 只切视图并提示轮次标号——轨迹台账没有程序化滚动锚点，不假装精准滚动。
- 清掉了 `.va-console__mtabs / .va-console__mtab*` 死 CSS（tab 迁到 `VaSegmentedControl` 后的遗留）。

### 12.4 未做：P3 暂缓（0.12.0 不做，2026-12-04 决定）

P3 四项在实现完成后重新评估过，**不在 0.12.0 交付**，方案见 §13：

- 新会话「下一轮将携带什么」的 dry-run 预览；
- 分步回看（读指定 checkpoint）+ 增量对比；
- 清单内搜索；
- tab 上的实时水位微标。
- 轨迹行 →「查看该步上下文」的精确联动：评估后**改为在审视面内做步选择器**（见 §13），
  不再走「给 TrajEvent 加 step」的协议改动路线。

### 12.5 代码评审驱动的重构（同一轮内完成）

评审对首版提了 4 条 Required + 4 条 Optional + 5 条 Nit，全部修复：

| 项 | 处理 |
|---|---|
| 340 行编排挤在 2922 行的 `server.ts` | 抽出 `core/context-material.ts`（`createContextMaterialBuilder`）+ `core/context-snapshot.ts`；server.ts 只余 +49 行（构造器 + 3 个薄路由） |
| 明细端点每次点击全量重算（实测 220–480ms） | 按「本次请求需要什么」三级取数（env / promptView / snapshot）：`system:*`、`tool:*` 不读快照。实测 **220–480ms → 70ms**（history 项 164–180ms） |
| 预算钳制在 agent-loop / server 各抄一份 | 新增 `core/context-policy.ts` 的 `resolveContextPolicy`，两边共用（顺带删掉 server 侧多出来的 0.85 兜底口径分歧） |
| `error` 设了但从不渲染（失败伪装成空态） | 组件新增 `error` prop + `retry` 事件，**失败态优先于空态**；SSR 测试钉住「不出现『还没有可重建的上下文快照』」 |
| `ToolExposure.sent` 死字段 | 删除（server 另有 `definitions` 可用） |
| `usedSource` / `lastReportedContextTokens` / `detail.roles` / `detail.enabled` 返回但没接线 | 兑现：头部标「主数字：服务端上报 / 按快照估算」，详情头标轮次形态，未注入块在详情里带「已关闭」徽标 |
| `Console.vue` 1865 行 | 抽出 `components/ConsoleContextTab.vue`（数据域 + 剪贴板/下载 + 刷新时机），Console.vue 回落到 1753 行 |
| 组件 16 props | 收成三组契约（9 props / 7 emits） |
| Nit 若干 | 去掉二次 `decodeURIComponent`；删死分支；首屏折叠不吞含选中项的分组；导出链接挂 DOM 再点；`DETAIL_TEXT_LIMIT` 等常量收进模块 |

顺带发现并修掉评审没看到的一处缺陷：**docs 的 §16 章节写了两遍**（子代理重试导致），
重复段的预览仍绑旧 props——docs 构建时报 `undefined.groups`，删掉重复段后通过。

---

## 13. P3 草案（暂缓，留 0.13 决策）

| 项 | 解决什么 | 关键设计 | 估算 |
|---|---|---|---|
| P3-1 首轮预览 | 新会话打开 tab 是死路 | `buildPromptView` 本就不依赖历史；无快照时仍返回 system+tools 两组 + `nextTurnPreview: true`（`context-inspector.ts:308` 的早退改成分支） | 0.5 人日 |
| P3-2 分步回看 + 增量对比 | 「第 N 步模型看到什么」+「这轮涨了多少」 | `GET /context?turnId=&step=`（checkpoint 本就每步一条：`CheckpointEntity{turnId,stepIndex,snapshotAt}`，仓储有 `listByTurn`/`getById`）；头部步选择器 + 「历史快照·只读」徽标；diff 以「上一步」为基线，逐项按 id 比 tokens（`+320` / `新增` / `已移除`），会话内 30s 缓存 | 1.0–1.5 人日 |
| P3-3 清单内搜索 | 54 工具 / 19 轮靠滚 | 清单头搜索框，匹配 label+preview；**搜索时忽略折叠状态但不改用户折叠偏好**；选中项被过滤时详情保留 + 提示 | 0.5 人日 |
| P3-4 tab 水位微标 | 不切 tab 也能感到占用 | 推荐**不改组件库**：tab 下方 2px 细条（width=percent，只更新 CSS 变量）；备选给 `SegmentOption` 加 `hint?`（+0.5 人日，未来可复用） | 0.2 / 0.7 人日 |
| P3-5 轨迹联动 | 从轨迹跳到该步上下文 | 需给 `TrajEvent`（现只有 `turn`）加 `step`，牵动 protocol/落库/回放 → 1.5 人日；被 P3-2 覆盖 90% 价值。替代：轨迹详情加「在上下文审视面查看第 N 轮」（0.2 人日） | 不做 / 0.2 人日 |

合计 ≈ 2.9 人日（不含 P3-5 精确联动）。排序建议：P3-1 → P3-3 → P3-4(c) → P3-2 → 轨迹详情替代入口。

待拍板（做之前需要确认）：① 版本（仍 0.12.x 还是 0.13）；② P3-2 是否含增量对比；③ P3-4 走细条还是扩展 `SegmentOption`；④ P3-5 砍掉还是只做轮次入口。
