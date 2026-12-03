---
"@vuagent/server": minor
---

工作区 Git 状态与交互终端（控制台右栏新 tab 的服务端能力）

- `GET /api/workspaces/:id/git-status`（只读）：`git status --porcelain=v1 -b`
  解析为分支 + ahead/behind + 变更条目（M/A/D/?? 映射，T/R/C 近似归 modified），
  条目上限 500；git 缺失 / 非仓库 / 超时优雅降级 `supported:false`；
  固定 argv 无注入面，`core.quotepath=false` 保证非 ASCII 路径原样输出。
- `GET /api/workspaces/:id/git-file-diff?path=`（只读）：单文件 HEAD vs 工作区
  双版本文本（untracked 旧版空 / deleted 新版空），相对路径越界/NUL 校验，
  512KB 上限 + NUL 嗅探标记 `binary:true`；供 Git tab 点击变更文件的 diff 弹窗。
- 工作区终端（node-pty + SSE）：
  - `POST /api/workspaces/:id/terminal`（shell/argv 固定，cwd 锁定 rootPath，
    最小环境集不透传进程环境，全局上限 4 个 → 409）；
  - `GET /api/terminals/:id/output`（SSE：环形缓冲回放先行 + 实况 base64 数据帧
    + `event:exit` 带退出码 + 15s 心跳）；
  - `POST /api/terminals/:id/input`（≤8192 字符校验）、
    `POST /api/terminals/:id/resize`（2..500/2..200 钳制）、
    `DELETE /api/terminals/:id`；宿主 `close()` 统一回收子进程树。
- 依赖：`node-pty` pin **1.2.0-beta.12**——1.1.0（latest）tarball 的 darwin
  `spawn-helper` 缺执行位且在 macOS 26/27 上崩溃（上游 #850/#919，修复仅发了
  beta 通道）；beta.12 tarball 已验证含正确权限的 helper。
