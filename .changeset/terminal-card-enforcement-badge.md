---
"@vuagent/server": patch
"@vuagent/console": patch
"@vuagent/stream-domain": patch
---

终端卡状态行标注执行环境级别（M5 审计面可见化）：bash_run 终端卡状态行从 `$ [状态: done]` 扩展为 `$ [状态: done · 执行环境: macOS 系统沙箱]`，用户扫一眼即知本次命令是否在沙箱内执行，无需翻流事件或查配置。server 持久化卡经 `s.toolStep.terminalStatusLine` + `s.toolStep.enforcement.*` 取词；客户端实时卡（stream-domain reducer）经 `console.reducer.terminalStatusLabel` + `console.reducer.enforcement.*` 取词，两端口径一致；`tool_call_result.enforcement` 缺省（旧 server）按协议注释回退 direct 呈现。非 bash_run 工具无终端卡，不受影响。
