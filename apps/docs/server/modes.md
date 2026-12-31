# 模式体系：会话可选的场景预设包

> 模式（Mode）是**服务端权威的场景预设**：一个模式 = 权限档缺省 + 工具面裁剪（白名单/黑名单）+ 技能白名单 + MCP server 面 + 附加系统指令。会话绑定模式后，每轮执行时解析层生成 overlay 叠加到全局基线——console 设置里可视化编辑，API 面可编程管理。

---

## 核心概念

```text
全局基线（settings + 注册工具全集）
        │
会话绑定 modeId ──▶ resolveModeOverlay()（服务端权威解析）
        │              ├─ 权限档缺省（mode.permission）
        │              ├─ 工具裁剪（enabled 白名单 / disabled 黑名单，取并集）
        │              ├─ 技能面（skills.enabled 白名单）
        │              └─ MCP 面（mcp disabled server → 提示词声明块消失）
        ▼
每轮执行的生效配置（请求显式 > 模式缺省 > 全局缺省）
```

关键语义：

* **服务端权威**：客户端 `disabledTools` 只能叠加不能移除——模式裁剪不可被前端绕过；
* **硬底线豁免**：`MODE_PROTECTED_TOOLS`（如审批面工具）在所有裁剪之后兜底放行，任何模式都禁不掉安全件；
* **内置模式**：`global`（空预设，显式锚点）与 `steward`（管家，见下）——builtin 行归代码管，repository 层拒改拒删，启动时 seed 内容漂移自愈（保留 createdAt）。

## 内置管家模式（steward）

steward 是**不可被会话直接选择**（`selectable: false`）的系统面模式：IM 通道（见 [IM 通道](/server/im-channel)）自动建会话时经 `x-vuagent-channel` 头携带 `modeId=steward`。它的工具面是**白名单反转**——注册集减去 `STEWARD_TOOLSET` 全部禁用（管家的手是管理工具不是 shell）：

| 工具 | 作用 |
|---|---|
| `workspace_list` / `workspace_create` | 工作区概览 / 新建（requiresApproval）|
| `session_list` / `session_detail` / `session_turn_detail` | 会话与轮级详情（只读）|
| `session_create` / `session_send` / `session_abort` | 派发任务 / 中止（requiresApproval）|

## API 面

| 端点 | 作用 |
|---|---|
| `GET /api/modes` | 列表（含 builtin 标记与 selectable）|
| `POST /api/modes` | 新建（name 必填；permission/skills/mcp/tools/systemContext 可选）|
| `PATCH /api/modes/:id` | 更新（builtin 行拒改）|
| `DELETE /api/modes/:id` | 删除（builtin 行拒删）|
| `POST /api/sessions` | 建会话带 `modeId`（非 selectable 模式须 `x-vuagent-channel` 头）|

console：设置 → 模式管理面板（可视化编辑各裁剪面，穿梭组件选工具）。

## 持久化与自愈

模式存 SQLite `modes` 集合。builtin seed（global/steward）在启动后首次读写时幂等播种；**内容比较剔除时间戳**——内容未变零写入，漂移（如升级长出新字段）自动覆盖且保留 `createdAt`。用户自建模式不受 seed 影响。

---

设计细节见仓库 `docs/design/mode-profile-design.md` 与 `docs/design/steward-mode-design.md`。
