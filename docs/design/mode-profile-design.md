# 模式（Mode）设计：会话可选的场景预设包

> 状态：草案（待评审）
> 日期：2026-12-30
> 关联：`docs/design/steward-mode-design.md`（管家模式降级为模式体系的一个内置实例）

## 1. 问题与目标

现状：所有会话共享一套配置（工具/技能/MCP/安全档…），只能进设置弹窗全局改。
不同场景（编码 / 只读调研 / 管家操控 / 钉钉轻量入口…）需要的工具面完全不同。

目标：抽象出**模式（Mode）**——一套预先配置好的场景预设包，**会话创建时选用某个
模式执行**。模式是数据（可 CRUD 的实体），不是代码分支；管家模式、只读模式都是
模式表里的行。

## 2. 模式包含什么（v1 字段集）

```ts
interface ModeEntity {
  id: string;
  name: string;                    // 「管家」「编码」「只读调研」
  description?: string;
  builtin?: true;                  // 内置模式不可删（seed：default / readonly / steward）
  /** 工具面：enabled 白名单优先；disabled 黑名单兜底（两字段互斥语义见 §4） */
  tools?: { enabled?: string[]; disabled?: string[]; stewardToolset?: true };
  skills?: { enabled?: string[]; disabled?: string[] };
  /** MCP 面：MCP 工具名（mcp__<server>__<tool>）白名单/黑名单，同上语义；
   *  兼容旧数据里的 server 名（匹配该 server 的全部工具） */
  mcp?: { enabled?: string[]; disabled?: string[] };
  /** 缺省模型档案（会话未显式指定时用） */
  modelProfileId?: string;
  /** 缺省权限档（review | auto | readonly） */
  permission?: "review" | "auto" | "readonly";
  /** 附加 systemContext（模式指令，如管家的「你是 vuagent 大管家…」） */
  systemContext?: string;
  /** 执行档微调（v1 只收口两个高频项，其余仍走全局） */
  execution?: { bashEnvPolicy?: "safe" | "strict" | "inherit"; sandboxNetworkProfile?: "allowlist" | "open" };
  createdAt: number;
  updatedAt: number;
}
```

不进模式的：外观/交互偏好（纯前端）、审批白名单（会话运行时产物）、供应商 API key
（归 ModelProfile）。

## 3. 存储：settingsRepo 新增 modes 实体族

与 ModelProfile 同层（`settingsRepo.listModes/saveMode/deleteMode`），SQLite 落盘，
零迁移成本（新表）。**全局配置命名空间原样保留**，作为兜底层——没有模式的会话行为
与今天逐字节一致（独立性验收门）。

## 4. 生效解析链（核心）

会话带 `modeId?`（可选字段，加法演进；协议三处同步纪律 + check-protocol-sync 卡口）。
chat 时解析生效配置：

```
会话显式覆盖（activeModelProfileId / permission / systemContext…）
  > 模式（modeId 解析出的预设）
    > 全局配置命名空间（现状兜底）
```

工具面判定顺序：

1. `mode.tools.stewardToolset === true` → 注入管家工具集（steward-mode-design §D2
   的工具表），并**裁剪** bash_run/fs_write（管家禁手）；
2. 否则 `enabled` 白名单非空 → 取交集；`disabled` 黑名单非空 → 取差集；
3. 都未设置 → 现状全局口径。

工具面与 MCP 面分治：`mode.tools` 只裁剪非 MCP 工具（`mcp__` 前缀之外的注册工具），
MCP 工具（`mcp__<server>__<tool>`）由 `mode.mcp` 独立门控；`mode.mcp` 值为 MCP 工具名
（兼容旧数据里的 server 名，等价于勾选该 server 全部工具）。系统提示词的 MCP server
全貌块按同一引用面裁剪（server 条目或其任一工具命中白名单才注入，工具清单同步裁剪）。
**旧数据兼容**：无 `mcpToolRefs` 标记的存量模式一律按旧口径解析——`mode.tools`
白名单同时门控 MCP 工具（未列入 = 禁用，含「白名单里没写任何 mcp__ 工具」的情况），
`mode.mcp`（server 名）只用于服务端 brief 过滤；`mode.tools` 里的 `mcp__` 条目也按
旧口径生效（与 `mode.mcp` 同时存在时以工具面为准）。新编辑器保存时写入
`mcpToolRefs: true` 标记并迁移到 MCP 面，此后按新口径解析；窗口期内已写入 MCP 工具名
`mcp` 引用的模式（旧数据 mcp 只可能是 server 名）也识别为新口径。
技能维不变（skill loader 过滤 enabled 集）。
硬底线判定（evaluateHardFloor）**永远先于**任何模式裁剪——模式不能把危险工具洗白成
auto 档。

## 5. API（server 加法路由）

```
GET    /api/modes              # 列表（含 builtin seed）
POST   /api/modes              # 新建（body 白名单校验，对齐 http-body-guards 惯例）
PATCH  /api/modes/:id          # 部分更新
DELETE /api/modes/:id          # builtin 拒删（409）
POST   /api/sessions           # body 增加 modeId（可选）
PATCH  /api/sessions/:id       # 可切模式（仅未运行时；运行中改 → 409 提示）
```

`GET /api/sessions` 列表瘦身字段带 `modeId`，console 侧栏显示模式徽标。

## 6. Console UI（加法）

1. 设置弹窗新增「模式」tab：模式列表 + 编辑器（工具/技能/MCP/权限/模型/附加指令，
   分区表单，复用 ConfigPanel 的分区视觉）；
2. 会话入口：新建会话对话框加模式选择（默认「默认模式」）；侧栏会话条目显示模式
   徽标；会话详情可切模式（未运行时）。

## 7. 内置模式 seed（启动时懒播种，对齐 profile 惯例）

| id | name | 语义 | 会话可选 |
|---|---|---|---|
| `global` | 全局 | 空预设 = 现状全局口径的显式锚点（防「没选=隐式默认」歧义） | ✅ |
| `steward` | 管家 | tools.stewardToolset=true，systemContext=管家指令，禁手裁剪（见 steward-mode-design） | ❌ **仅系统内部使用**（IM 通道落点），`POST/PATCH /api/sessions` 带 modeId=steward → 400；console 模式选择器不展示，模式管理页只读展示 |

（已拍板：不做 readonly 内置——用户可用全局配置自建；同理不自带「编码」。）

## 7.5 模式引用的失效与全局同步（已拍板补充设计）

模式里引用的工具/技能/MCP 名，其本体在全局侧是**活的**（技能可被删、工具可演进、
MCP server 可被移除）。同步策略三层，原则是**模式存意图、解析时不猜**：

1. **解析时动态过滤（权威口径）**：解析链只认全局此刻真实存在的资源——技能已删 →
   该引用自然不生效（不报错、不阻塞会话）；全局新增的工具不受模式限制之外的影响。
   模式永远不会因为全局变化而让会话起不来；
2. **读接口附失效清单（可观测）**：`GET /api/modes` 每个模式附 `staleRefs: {
   tools: string[], skills: string[], mcp: string[] }`（与全局注册表比对得出），
   console 模式列表显示「⚠ 2 个引用已失效」徽标，编辑器内失效项标灰并提示；
3. **保存时归一化剔除（写路径收敛）**：PATCH/POST 保存时把 staleRefs 从预设中剔除
   （响应带回 `normalized: true` 提示），模式数据不累积死引用。

**不做的**：不做引用校验锁死删除（全局删技能时不去检查哪些模式引用它——那是反向
耦合，违背「模式存意图」）；不做自动改写全局。

MCP 面的引用是 MCP 工具名（`mcp__<server>__<tool>`）时，staleRefs 的已知集 = 已注册
MCP 工具名 ∪ 配置在册的 server 名；server 仍在册但暂未连接（工具清单未知）不算失效，
避免离线抖动误报。

## 7.8 架构影响面（独立性红线）

- **纯加法**：新实体族 + 新路由 + 会话可选字段；不改任何既有路由/配置行为；
- **解析链单点**：模式生效逻辑收敛在 `core/mode-resolver.ts` 一个纯函数
  （输入：modeId + 会话覆盖 + 全局命名空间快照；输出：生效配置）。chat 接线只在
  既有 configResolver 之后追加一步，后续迭代改全局配置体系不经过这层；
- **全局命名空间是兜底层，永不删除**——模式体系是叠加层，不是替代层；未来新增的
  配置维度（新工具/新命名空间）默认对模式透明（未在模式中声明的维度 = 走全局）；
- **管家不可选**由 API 校验器强制（非 UI 约定），模式表自身加 `selectable: false`
  语义位（builtin 派生），后续加别的系统模式有现成挂点；
- 验收门沿用：无模式会话行为与现状逐字节一致；protocol 加字段走三处同步 +
  check-protocol-sync；depcruise 不新增跨包方向。

## 8. 分期

- **P0-a**：ModeEntity + settingsRepo CRUD + API 路由 + 解析链接入 chat（工具/权限/
  模型/附加指令四维生效）+ 内置 seed（global/steward）+ 会话 PATCH 切模式 +
  失效清单（staleRefs）与保存归一化。
- **P0-b**：console「模式」tab（列表/编辑器/失效徽标）+ 新建会话选模式（steward
  不出现）+ 侧栏徽标。
- **P0-c**：skills/MCP 两维接入解析链（涉及 skill loader 与 mcp-host 过滤，改动面
  稍大，独立验证）。
- **P1**：管家工具集（steward-mode-design D2）+ IM 落点联动（channel 配置
  mode=steward + workspace 落点 + 开口即对话）。

## 9. 拍板记录（2026-12-30）

1. 工具/技能/MCP 面白名单与黑名单**互斥**（校验器拒收双填）；
2. 运行中切模式：**拒绝（409）**，未运行才可切；
3. 内置模式：**global（全局，会话可选）+ steward（管家，内置、会话不可选——仅
   IM 通道等系统面使用，API 校验器强制拒绝 sessions 带 modeId=steward）**；不做
   readonly/编码内置（用户可自建）；
4. 删除被引用的模式：**拒删**（409，提示引用中的会话数）；
5. 引用失效同步：解析时动态过滤（权威口径）+ 读接口 staleRefs 清单 + 保存归一化
   剔除（§7.5）；
6. 架构影响面承诺：纯加法、解析链单点（core/mode-resolver.ts 纯函数）、全局配置
   永久兜底、验收门「无模式会话逐字节一致」（§7.8）。
7. （2026-12-31 调整）MCP 面升级为 MCP 工具级：MCP 工具从「工具面」穿梭框迁到
   「MCP 面」穿梭框，按 server 分组树形展示（父节点三态整组、子节点逐工具）；
   `mode.mcp` 存 MCP 工具名（兼容旧 server 名），`mode.tools` 只门控非 MCP 工具。
8. （2026-12-31 隔离修复）管家工具仅管家模式可见：`STEWARD_TOOLSET` 只在
   `tools.stewardToolset === true` 时放行，其余会话（global/未绑定/自定义模式，
   即使白名单里写了管家工具）由 `resolveModeOverlay` 强制禁用；`/api/tools`
   不向用户侧管理面暴露管家工具（避免在设置→工具/模式编辑器被误选）。
9. （2026-12-31 隔离修复）技能面运行期硬门控：系统提示词技能目录按模式过滤；
   `skill` 工具执行期拒绝技能面之外的技能；斜杠 `/skill` 注入同门控；模式声明
   技能面时提示词明示「仅以上技能可用，不要通过文件/命令工具读取技能目录」。
   已知边界：bash/文件工具对技能目录的读取不在模式沙箱内（模式不是安全边界，
   授予 bash/fs 的会话仍可读宿主文件；需硬隔离时用工具面收窄命令/文件工具）。
10. （2026-12-31 澄清）全局禁用是硬边界：`globalDisabled ∪ modeDisabled`，模式
   只能收紧、不能放开全局禁用。模式编辑器的工具/技能/MCP 面不再列出全局已禁用的
   资源，并提示数量与去哪个设置页启用（避免「模式里选了却永不生效」的假配置）。
11. （2026-12-31 评审修复）面语义显式版本化：`mcpToolRefs: true` 标记新口径（工具面
   只管非 MCP、MCP 面管 MCP 工具），无标记按旧口径（工具面白名单兼管 MCP，避免存量
   模式被静默放宽）；编辑器保留离线/未连接 server 的 MCP 引用（工具名与旧 server 名
   原样保留，不因注册表不完整而丢引用）；`enabled: []` 统一为「白名单为空 = 全禁」；
   编辑保存保留 `tools.stewardToolset`。
