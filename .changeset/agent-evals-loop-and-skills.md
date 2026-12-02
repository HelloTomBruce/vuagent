---
"@vuagent/protocol": minor
"@vuagent/server": minor
"@vuagent/ui": minor
---

## 检索增强：技能与外部知识源

- **Skill 知识按需注入**：SKILL.md 分层发现（project `.vuagent/skills` > 生态通用的 `.agents/skills` > user `~/.vuagent/skills` > `~/.agents/skills`），系统提示词只注入 name+description 摘要目录，正文经 `skill` 工具按名加载；新增 `skill` 系统工具与 `SkillToolParamsSchema`
- **技能设置页**：console 设置弹窗新增「技能」tab（来源徽标 / 搜索过滤 / 运行时启停，`GET/PATCH /api/skills`，`skill_configs` 持久化重启保持）；文件级 `disable-model-invocation` 锁定态展示，双层禁用并存
- **/ 斜杠调用**：输入框 `/` 唤出技能列表（镜像 `@` 文件提及交互），选中后服务端在历史之后、提问之前确定性注入技能正文；支持连续多令牌（`/a /b 任务`）；设置页停用对斜杠通道同样生效
- **Reference 声明式知识源**：`references` 配置命名空间（env 锁 `VUAGENT_REFERENCES`），description 进提示词引导检索，复用 glob/grep/fs_read，零新工具零向量
- **外部知识源设置**：`ui` 新增 `VaSkillsPanel` 组件（第 87 个，Blocks 域）——受控展示、来源徽标、搜索过滤、文件禁用锁定态

## Agent 行为评测闭环（新增 @vuagent/eval 包）

- `pnpm eval`：真实模型跑任务套件 + 确定性评分出报告（assertion 命令/文件断言 + trajectory 错误率/同参重试/禁用工具），定位是回归门禁；种子套件 3 场景（定位修复/从零实现/防幻觉）
- server 新增 `actionHub` 注入位（评测自动批准，不经配置覆盖侵蚀 deny-wins）与 `maxRunTokens` 请求级覆盖（对齐 maxSteps/timeoutMs 先例）

## 工具结果即时剪枝

- 超长工具结果喂回上下文时 head+tail 剪枝（`execution.maxToolResultChars` 口径），缓解注意力涣散；`TOOL_RESULT_PRUNED` info 事件可 grep；剪枝后落库与压缩期截断口径一致
