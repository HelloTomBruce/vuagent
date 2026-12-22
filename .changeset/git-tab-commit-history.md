---
"@vuagent/server": minor
"@vuagent/console": minor
---

Git tab 新增「历史提交」折叠区（用户反馈：Git 面板看不到历史提交记录）：

- **server**：`GET /api/workspaces/:id/git-log`（只读 `git log`，最近 100 条 + truncated 标记；固定 argv / 5s 超时 / 优雅降级，与 git-status 同款安全纪律）。空仓库（init 后 0 提交）返回 `supported:true + commits:[]`——git log 的 exit 128 按空数据而非「非仓库」处理。
- **console**：Git tab 底部「历史提交」折叠条——惰性拉取（首次展开才请求）、短哈希 + subject + author + 本地化时间、截断提示、双语键。顶部刷新按钮联动：历史区展开中并发重取（提交代码后历史不陈旧）；切换 workspace 时历史区状态重置不残留。
- **布局**：Git tab 转弹性列——改动区 `flex:1` 独立滚动，历史区展开给固定 240px 默认高度独立滚动，两区高度互不影响（外层 rtab-body 经 `:has(.va-gittab)` 切不滚动，复用终端 tab 先例）。
- **配套**：stream-domain 增 `fetchWorkspaceGitLog` 公开 API（导出快照已评审入列）；新增 `parseGitLog`/`readGitLog` 守卫测试 7 例（分隔符碰撞坏行丢弃 / 空仓库 / 非仓库降级 / 恰 100 条不误报截断）。

已知边界：MCP 外部数据与用户数据（会话标题等）不随界面语言；工具描述 reason 文案沿用同文件 zh 硬编码既有模式。
