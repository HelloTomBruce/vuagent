# System Prompt 对齐 DSH 实施规划

> 状态：已实施（任务 `TASK-140` ~ `TASK-144`，2026-12-17 全部落地）
> 日期：2026-12-17
> 范围：`packages/server`（提示词组装、工作区指令发现、工具投影与沙箱反馈）+ 配置面 + 文档/changeset
> 关联背景：模型在开启 Bash 沙箱后频繁用 `bash_run`（`cat`/`sed`/`echo`）替代 `fs_read`/`fs_edit`，进而对照 DSH 做的系统性差距复盘。

## 1. 背景与目标

vuagent 当前的系统提示词由 `packages/server/src/core/system-prompt.ts` 的 `buildSystemPromptBlocks` 组装，共 13 个块（5 个默认核心块 + 8 个条件块）。对照 DSH（`@deepseek-ai/dsh-system-prompt`、`dsh-agent-instructions`、`dsh-tool-fs`、`dsh-sandbox-policy`），存在 6 项差距：

1. 缺少「专用文件工具优先于 Shell」的显式强指令，模型倾向用 `cat`/`sed`/`echo` 替代 `fs_read`/`fs_edit`。
2. 秒级时间戳、权限模式等动态状态直接拼进 `role: "system"`，跨轮次/切档位时改变静态前缀，损害 Prompt Cache 命中率；且模型对当前沙箱策略无感知。
3. 不会自动读取工作区现成的 `AGENTS.md` / `CLAUDE.md`，只能手动维护 `workspace.systemInstruction`。
4. 沙箱策略与拒绝后的应对口径对模型不透明。
5. 提示词块硬编码在大函数中，缺少按 `order`/`when` 扩展的轻量注册机制。
6. 工具列表顺序依赖注册顺序，缺少跨机器稳定的排序契约。

**目标**：在保持 vuagent「无重型插件框架、容错降级、配置中心单一事实源」原则的前提下，逐项补齐上述能力，并保证每一步可独立测试、可配置回退。

## 2. 已拍板决策

- **执行会话**：全部子任务固定在当前会话执行（`runTarget: "session"`）。
- **静态/动态拆分兼容性**：默认启用新行为，同时新增配置开关 `prompt.includeRuntimeContext`（默认 `true`）。置为 `false` 时恢复旧版「时间戳 + 权限模式内联进 system 消息」的形态，便于异常回退与对照。
- **指令文件优先级**：同一目录下 `AGENTS.md` 优先于 `CLAUDE.md`（本仓 `CLAUDE.md` 本身即指向 `AGENTS.md` 的指针，避免重复注入）；`*.local.md` 覆盖同目录同名基础文件。
- **提交纪律**：遵循 AGENTS.md，实现与验证完成后停在未提交状态，等用户明确指令再提交。

## 3. 任务拆解与依赖

```text
TASK-140 (T1, P0) ──┬──> TASK-142 (T3, P1) ──> TASK-143 (T4, P2) ──┐
                    │                                              ├──> TASK-144 (T5, P2)
TASK-141 (T2, P0) ──┴──────────────────────────────────────────────┘
```

### T1（TASK-140，P0）：按工具可见性注入文件工具强指令

- **DSH 参照**：DSH 由 `dsh-tool-fs` / `dsh-tool-fs-search` / `dsh-tool-bash` 各自注册独立 section（`tool:read` / `tool:write` / `tool:edit` / `tool:glob` / `tool:grep` / `tool:bash`），渲染时按 `ctx.tools.get(name, scope)` 判空；「不要用 shell 替代」的禁令挂在文件工具条目上，`bash` 条目只讲退出码检查；跨工具引用（`write`→`edit`、`grep`→`read`）同时对被引用工具做可见性门控。vuagent 在 T5 注册表落地前，先以「独立引导块 + 逐行可见性门控」过渡。
- **改动点**：
  - `system-prompt.ts`：新增按 `visibleToolNames` 裁剪的工具使用引导块（放在「操作纪律」之后）。每行仅在对应工具可见时注入，且**跨工具引用要求双方均可见**，被 `builtInTools` 裁剪的工具名绝不出现在文本中：
    - `fs_read`：读文件用 `fs_read`，不用 `cat`/`sed`/`head`/`tail`。
    - `glob`：按路径模式找文件用 `glob`，不用 shell `find`。
    - `grep`：搜文件内容用 `grep`，不用 shell `grep`/`rg`；仅当 `fs_read` 同时可见时追加「需要上下文时用 `fs_read` 读取命中文件」。
    - `fs_edit`：编辑既有文件前先用 `fs_read`（仅当 `fs_read` 可见时点名；本轮刚创建/编辑除外）。
    - `fs_write`：覆写既有文件前先读取；仅当 `fs_edit` 同时可见时追加「局部修改优先用 `fs_edit`」。
    - `bash_run`：每次调用检查退出码（`exitCode`），失败先排查原因再继续（对齐 DSH `TOOL_BASH`，不堆砌文件工具禁令）。
  - `bash-tool.ts` / `buildReferenceBlock`：保留 `direct` 模式下「bash 不受工作区路径限制」的事实准确性，但补充「工作区内文件优先使用 `fs_read`/`fs_edit` 等专用工具；开启沙箱后越界访问或断网属于策略拒绝（fail-closed），不要换路径或换工具重试绕过」。
- **验收**：单工具/组合裁剪单测（含跨工具引用门控）+ 更新后的 golden 测试通过；`pnpm typecheck` 绿。

### T2（TASK-141，P0）：自动发现并分层加载 `AGENTS.md` / `CLAUDE.md`

- **改动点**：
  - 新建 `packages/server/src/core/workspace-instructions.ts`：
    - 从 `workspace.rootPath` 向上按 `.git` 定位项目根（找不到则以 `rootPath` 为界），自根向工作区逐层收集 `AGENTS.md` / `CLAUDE.md` 与 `*.local.md`。
    - 支持全局指令文件（数据目录下的 `AGENTS.md`）。
    - 总字节预算（默认 32KB）截断并标注来源路径；读取失败/非 UTF-8 静默跳过。
  - 配置面：`prompt.instructionFiles`（开关与预算）。
  - `system-prompt.ts` 注入独立「项目指令文件」块，置于 `workspace.systemInstruction` 之前；接入 `PromptBlockId` 与 Context Inspector。
- **验收**：层级优先级、`.local` 覆盖、预算截断、无 `.git` 边界、缺失容错单测全绿；在 vuagent 根目录实测注入根 `AGENTS.md`。

### T3（TASK-142，P1）：静态 System Prompt 与动态运行时上下文分离

- **改动点**：
  - `buildEnvironmentBlock` 仅保留跨轮次稳定的实测信息（平台、架构、Shell、Node、HOME、工作区路径、Git 标记）；`now`（含时区）、`effectiveMode`、`workspace.permission` 移入动态快照。
  - 新增 `buildRuntimeContextSnapshot()`：
    - 头部声明「当前运行时状态（每轮刷新，覆盖此前快照）」。
    - 注入当前时间、本轮权限模式，以及沙箱策略（`direct` / `seatbelt` / `windows-account`、网络档位 `allowlist`/`open`、fail-closed 拒绝不降级直跑、被拦截后应向用户说明而非盲目重试）。
  - `agent-loop.ts`：将动态快照作为独立上下文投影注入，不写入每轮静态 `system` 串；切换权限/沙箱档位不重写历史。
  - `context-inspector.ts`：动态快照单列展示，与静态块区分。
  - 配置开关 `prompt.includeRuntimeContext`（默认 `true`；`false` 时走旧内联路径）。
- **验收**：相邻两轮或切换权限/沙箱档位时，静态 `system` 字符串逐字节相等；开关关闭时与旧 golden 等价；checkpoint 续跑与上下文压缩无回归。

### T4（TASK-143，P2）：确定性工具排序 + 沙箱拒绝可理解反馈

- **改动点**：
  - 工具投影统一排序：核心内置工具优先（支持显式顺序），其余工具按 `name` 的 code-unit 字典序排列（不使用受系统 locale 影响的 `localeCompare`）。
  - `bash_run` 返回 `sandboxRefused: true` 时，诊断文本补充模型可读的下一步指引（说明未在宿主机直跑，建议检查越界路径/网络白名单，禁止原样换参重试）。
- **验收**：工具顺序快照稳定；沙箱拒绝诊断包含明确指引；server 测试绿。

### T5（TASK-144，P2）：轻量提示词块注册表重构 + 文档/changeset 收尾

- **改动点**：
  - 将 `buildSystemPromptBlocks` 提炼为轻量 `PromptSectionRegistry`（`registerSection({ id, order, source, when, render })`），内置块迁移为注册项，重复 id 抛错、顺序稳定；不引入 Cordis 等外部插件框架。
  - 更新 `apps/docs` 配置说明与本设计文档实施状态。
  - 新增 `@vuagent/server` minor changeset；跑全量门禁（`typecheck` / `test` / `locale:check` / `docs:build`）。
- **验收**：全量门禁 exit 0；注册表单测覆盖顺序与冲突；文档与实现一致。

## 4. 风险与边界

- **Golden 测试漂移**：T1/T3 会改变默认提示词字节，属有意行为变更，需同步更新 `system-prompt.test.ts` 并在 changeset 中说明；`includeRuntimeContext=false` 保留旧形态作为对照锚。
- **历史重建兼容**：T3 引入动态上下文投影时，不得破坏旧会话（无快照历史）的恢复与压缩逻辑；缺省按无快照降级处理。
- **指令文件体积**：多层级 `AGENTS.md` 叠加可能膨胀，必须受总字节预算约束，并在审视面可见。
