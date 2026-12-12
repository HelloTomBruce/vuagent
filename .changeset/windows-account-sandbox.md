---
"@vuagent/server": minor
"@vuagent/cli": minor
---

M4-W2 Windows 账户沙箱（docs/design/sandbox-hardfloor-plan.md §7）：`sandboxProvider` 新增 `windows-account` 档——`bash_run` 命令以低权隐藏本地账户（`vua_sbx`，仅 Users 组）执行，对其他用户 profile（`~/.ssh` 等）默认零 NTFS 权限，工作区经 icacls 授予 Modify、凭据目录显式 Deny。机制要点：一次性 provisioning（管理员，密码就地生成 + DPAPI 落盘 + 登录 UI 隐藏）→ ACL 同步免管理员（属主 WriteDAC）→ runner 通道 `Start-Process -Credential` 执行（执行期免管理员、密码不上命令行）→ 三道 fail-closed 闸（probe / 墙体验证 / NTFS 内核强制），墙体验证缓存含凭据目录存在位图（验证后新建目录自动补种 Deny 重验）。Windows 软网络墙补闸：allowlist 档代理未就绪 = 拒绝执行（macOS 仍有 SBPL 物理断网兜底）。配套：`vuagent sandbox status` 与 doctor 识别新档位（doctor 增 win32 沙箱检查项），enforcement 审计字段接入真值，`bashEnvPolicy=inherit` 在任一档沙箱下强制降 safe；新增 windows.yml CI（windows-latest 真机跑集成测试：建户/立墙/越界断言/变异验证，CLI Windows 冒烟一并覆盖 T19）。
