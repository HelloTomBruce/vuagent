---
"@vuagent/server": patch
---

系统提示词运行环境块补 cwd 显式披露：新增「命令执行目录: <工作区根>（bash_run 在此目录启动命令，无需在命令前手动 cd）」一行，对齐 Codex ## Environment / Claude Code <env> 的 Working directory 行。此前环境块未披露命令执行目录（实现与头部注释漂移），模型只能从 bash_run 工具描述间接推断 cwd，会回落到「每条命令先 cd 到绝对路径」的防御性习惯（每次调用都是新 shell，cd 无法省略，白白拉长每条命令前缀）。bash_run 被 builtInTools 裁剪时该行保留但不出现工具名（词汇表级消失纪律）。golden 快照按预期更新。
