---
"@vuagent/server": patch
"@vuagent/cli": patch
---

seatbelt 沙箱 macOS 27 兼容：双形态自适应（修复 macOS 27.2 上开启沙箱后所有 bash_run 被拒）。

根因（本机实证）：macOS 27.2 内核进程启动链路（ignition）在 `(deny default)` 起步的 SBPL profile 下直接 SIGABRT 子进程（stdout/stderr 全空、~14ms）——经典 deny-default 形态在新系统整体不可用，probe 失败 → bash_run 全部被拒（fail-closed）。另发现 M3 代理放行子句旧语法 `to ip "127.0.0.1:P"` 在 27.2 编译报错（要求 `localhost`）。

修复：probe 先试经典 deny-default 形态（旧 macOS 字节不变），失败自动回落 **allow-deny 写隔离墙**——`(allow default)` + `(deny file-write*)` + 可写根放行（形态与 DSH 生产实现 @deepseek-ai/dsh-sandbox-local 同构，真机实证可用）；墙形态进 policy 哈希（profile 文件/墙验缓存互不串用）；墙体验证断言集随形态分流（allow-deny 验「工作区内可写 + 工作区外不可写 + env 净化」，凭据/断网断言不适用）；两种形态均不可用才合并诊断 fail-closed。语义取舍如实披露：allow-deny 形态只保证写墙，读与网络不受系统级限制（读侧由 env 净化与 fs 工具应用层围栏承担）。配套：probe 失败诊断不再吞空 stderr（`??` 短路 bug），SIGABRT/SIGKILL 等信号终止形态可归因；server README 与 docs 双语更新；macOS 27.2 真机集成测试端到端通过。
