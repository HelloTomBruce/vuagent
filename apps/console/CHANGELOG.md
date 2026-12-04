# @vuagent/console

## 0.12.0

### Minor Changes

- 078486b: 上下文审视面（Context Inspector）：回答「当前会话的上下文里到底装了什么」
  
  Console 主区新增第三个视图 tab（对话 · 轨迹 · 上下文），宽幅呈现水位带 + 分区清单 + 主从详情。
  
  新组件 `VaContextView`（Agent-Ops）：
  
  - 水位带复用 `VaContextWindow`（分段格 + 压缩入口），头部补剩余 / 预算占比 / 采样滞后 / 口径漂移提示；
  - 四组清单：系统提示（逐块：身份 / 环境 / 权限 / 纪律 / UI 交互 / 技能目录 / 延迟工具 / 参考源 /
    完成协议 / 上下文自管 / 工作区·会话·用户指令，未注入块标「已关闭/未使用」并说明原因）、
    工具定义（已下发 schema 逐个计 token，延迟候选标「仅目录可见」且不计入合计）、
    历史轮次（块口径与模型 `context_status` 同源：形态 / tokens / 预览 / 已归档 / 已压缩）、
    其他（图片占位、归档库存、压缩摘要，均作指路信息不重复计数）；
  - 首屏行预算：超过 12 行时折叠成「目录」，一屏看到四组占比，配合「展开全部/折叠全部」；
  - 主从详情按需拉正文（系统提示原文 / 工具 schema JSON / 轮次消息原文），支持复制与「在轨迹中定位」；
  - 右栏空态直接列「最占空间」前 5 项，回答「谁在吃窗口」；键盘树内漫游（↑↓←→）、`prefers-reduced-motion` 降级。
  
  服务端（只读、无副作用）：
  
  - `GET /api/sessions/:id/context`：从最近 checkpoint 快照重建（取数口径与压缩端点同源），
    返回 capacity/budget/used/remaining、三段 parts、四组清单、`samplingStep`（执行中如实标注滞后）
    与 `systemDrift`（清单按当前配置组装 vs 快照当时注入，显著不一致时上报，不让数字对不上账）；
  - `GET /api/sessions/:id/context/items/:itemId`：明细正文按需拉（上限 256KB，超出标截断）；
  - `GET /api/sessions/:id/context/system-prompt`：完整系统提示（「复制完整系统提示」的单一取数口，
    与模型收到的字节一致）。
  
  重构（行为不变，逐字节等价由 golden 测试与既有 1087 条服务端用例钉住）：
  
  - `buildSystemPrompt` 拆出 `buildSystemPromptBlocks`：块化是审视面的唯一事实源，
    `buildSystemPrompt` 只做「滤空 + 双换行 join」；
  - `LiveContextHandle.listBlocks` 的划分逻辑抽为纯函数 `listTurnBlocks`（`context-blocks.ts`），
    模型 `context_status` 与审视面共用，杜绝两处口径分叉；
  - 工具曝光度（finish_task/context.*/只读隐藏 + 延迟加载决策）抽为 `tool-exposure.ts`，
    agent-loop 与审视面同源，避免「视图报的工具 ≠ 实际下发的工具」；
  - 上下文策略（终结协议 / 自管模式 / 预算比例及其钳制）抽为 `context-policy.ts`，
    agent-loop 与审视面共用一份——预算条不再靠「手抄同源」；
  - 事实组装抽为 `context-material.ts`（`createContextMaterialBuilder`）+ `context-snapshot.ts`：
    按「env / promptView / snapshot」三级取数，明细端点不再为看一个提示词块去读整份历史
    （实测 220–480ms → 70ms），`server.ts` 仅 +49 行（构造器 + 3 个薄路由）。
  
  已知边界（已在设计文档与界面注明）：分段/块均为本地分词估算（主数字优先取服务端上报）；
  执行中的清单读到的是最近 checkpoint（滞后经 `samplingStep` 标注）；新会话无快照时给空态，
  「下一轮将携带什么」的 dry-run 预览留待后续。

## 0.11.0

No changes in this release.

## 0.10.0

No changes in this release.

## 0.9.0

No changes in this release.

## 0.8.0

### Minor Changes

- 180d4bf: 供应商体系重做：内置清单从 6 家扩到 **24 家**，并按 **API 域名**自动注入厂商要求的请求头。
  
  - **单一事实源**：供应商（端点 / 协议 / 鉴权形态 / 建议模型 / 上下文窗口）收敛到
    `protocol/providers.ts` 的一张预设表。此前这份知识散在三处（服务端 `provider-defaults.ts`、
    前端 `PROVIDER_OPTIONS`、`PROVIDER_PRESETS`），漂移的后果是「下拉里没有某家」或
    「选了它却预填到错的端点」。现在加供应商只改一处，服务端默认端点与前端下拉自动跟上。
  - **新增内置**：智谱 GLM、Moonshot/Kimi（国内 + 国际）、MiniMax（Anthropic 兼容）、
    豆包/火山方舟、硅基流动、OpenRouter、OpenCode Zen、Azure OpenAI、Google Gemini、
    Groq、Mistral、xAI、Together、Fireworks、Cerebras、阿里云百炼国际站、LM Studio。
  - **域名规则**（不开放用户自定义头，按端点域名自动匹配）：OpenCode Zen 注入
    `x-opencode-session`（会话路由）；Azure OpenAI 用 `api-key` **接管**鉴权（不再发
    `Authorization`）；OpenRouter 带来源头。规则外网关用 `custom` 预设。
  - **归属头**：所有供应商请求带 `vuagent/<version> (+repo)`；可用 `VUAGENT_USER_AGENT`
    整串覆盖（部分网关按 UA 白名单放行）或 `VUAGENT_USER_AGENT_SUFFIX` 追加后缀。
  - **诊断**：`vuagent doctor` 打印每个供应商的解析端点与命中/待上下文的规则。

### Patch Changes

- 5cc76ab: 新建供应商时可直接「添加模型」，不必先点「创建供应商」：面板在「新建中」态放行模型表单，
  点「添加模型」会先落库供应商（名称/类型/端点/密钥），再进入添加模型流程；
  空表单提交有明确校验提示（「请填写模型名称与模型标识」）。空供应商态的引导文案同步更新。
- eb3bc5a: 修复「点新建工作区却让我手打路径」的两个根因：
  
  1. **取消被当成失败**：原生框点取消时 osascript 以 `用户已取消 (-128)` 非零退出，旧实现一律回 500，前端于是「降级」成手动输入路径。现在接口区分三态——`200 {cancelled:true}`（静默）、`201 workspace`（选中）、`503 PICKER_UNAVAILABLE`（带可执行 hint：装 zenity / 从图形终端启动）、`409 PICKER_BUSY`（已有一个框在等，不叠框）；原生框改用 execFile 传参（免 shell 引号问题）并有 10 分钟上限。
  2. **自托管 console 的写请求全部 403**（更严重）：Origin 白名单只有 dev 端口（5173/4173/6991/6995），而 CLI 把 console 托管在 `127.0.0.1:6880`，浏览器对 POST/PATCH/DELETE 会带 `Origin: http://127.0.0.1:6880` → 新建工作区/新建会话/发消息/审批全部被拒（GET 无 Origin 所以列表能看，容易误判「后端正常」）。现在放行「Origin 的 host == 请求 Host 且为回环地址」的同源请求；DNS rebinding 仍被挡（攻击者域名重绑时 Host/Origin 同为该域名，非回环）。

## 0.7.1

### Patch Changes

- 938186f: 修复 0.7.0 生产 console 样式崩坏：结构抽取后 `apps/console` 薄壳只调 `mountConsole()`，漏了 `@vuagent/ui/tokens.css` 与 `shell.css` 的引入——发布产物里没有 `--va-*` 设计令牌（全部样式留白）、`body` 带 8px 默认外边距、`html/body/#app` 满高链断裂（控制台被压成半屏）。
  
  修法：把令牌与页面基础样式的引入下沉到 `@vuagent/console-app` 入口，任何宿主（生产壳 / 开发壳 / 第三方）import 即自动带上，杜绝「某个壳忘了引」的漂移。同时给 `scripts/check-pack.mjs` 增加**产物样式自足性**门禁：console 包必须自带 `--va-bg` / `--va-ink` 令牌、`.va-console` 组件样式与满高布局，否则发布前直接失败（这类缺陷此前能一路发到 npm）。

## 0.7.0

### Minor Changes

- e9353b9: Console 结构抽取（T16）：`@vuagent/console` 的生产产物改由新的 `apps/console` 薄壳产出（一句 `mountConsole` 挂载），源码库 `@vuagent/console-app`（私有）由生产壳与开发壳 `apps/playground` 共用——「开发看到什么 = 生产看到什么」。产物仍为纯静态包（`dist/index.html` + assets、零运行时依赖），`@vuagent/cli` 的包内解析路径不变。
- d484f41: CLI 与 Console 首发：`npm i -g @vuagent/cli` 后 `vuagent` 一条命令起 harness 服务 + console（同端口同源）。数据目录规范：默认 `~/.vuagent`（`--data-dir` / `VUAGENT_HOME` 可覆盖，`--db` 只覆盖库文件），`vuagent paths` 打印每条路径及来源；同一数据目录第二实例默认拒绝（退出码 3）；`--port 0` 随机端口、`--workspace` 免选目录、`--no-open` / CI 下自动不开浏览器；优雅停机先关库后删锁。
