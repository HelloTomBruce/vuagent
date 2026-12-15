---
"@vuagent/server": patch
---

seatbelt probe 失败诊断修复：旧实现 `e.stderr ?? e.message ?? …` 在 stderr 为【空字符串】时 `??` 短路返回空串，「内核输出」诊断行被静默丢弃，用户只能看到「不可用或嵌套」的泛化文案，无法区分真因（嵌套冲突的典型签名是 stderr 带出 `sandbox_apply: Operation not permitted` + 退出码 71，而超时/安全软件 SIGKILL 表现为空 stderr 静默退出——三者肉眼不可分）。改为非空才取的降级链 + 超时被杀（killed/signal）与退出码/错误码一并进诊断，全空时明示「无 stderr 输出（进程静默退出）」。
