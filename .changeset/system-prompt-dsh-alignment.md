---
"@vuagent/server": minor
---

系统提示词对齐 DSH 缓存与工具引导实践：

- 新增「工具使用引导」块：按工具真实可见性注入 `fs_read`/`fs_edit`/`glob`/`grep` 优先于 shell 命令的强指令（跨工具引用双向门控），修正 `bash_run` 中鼓励绕过工作区边界的表述，并为文件工具越界报错补充「向用户确认、勿用 bash_run 绕过」指引。
- 自动发现并分层加载项目指令文件：全局数据目录 `~/.vuagent/AGENTS.md` + 按 `.git` 定位项目根逐层加载 `AGENTS.md` / `CLAUDE.md`（含 `.local.md` 覆盖与 32KB 预算截断），新增 `prompt.includeInstructionFiles` / `prompt.instructionFilesMaxBytes` 配置。
- 静态 System Prompt 与动态运行时上下文分离：时间戳、权限模式与 Bash 沙箱策略作为独立 `system` 快照注入，保持静态前缀跨轮字节稳定以命中 Prompt Cache；新增 `prompt.includeRuntimeContext` 回退开关。
- 统一 code-unit 工具名排序比较器，沙箱拒绝（`sandboxRefused: true`）附带模型可执行的 `hint` 指引。
- 内部将系统提示块组装提炼为轻量 `PromptSectionRegistry`（显式 order 排序、重复 id 校验）。
- 修复评审发现的问题：checkpoint 续跑过滤旧 system 快照；项目指令文件增加 realpath 边界校验（防软链读取工作区外密钥）与限量读取；`AnthropicDriver` 归一化尾部 `/v1`，避免拼出 `/v1/v1/messages`。
