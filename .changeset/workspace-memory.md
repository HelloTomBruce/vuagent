---
"@vuagent/protocol": minor
"@vuagent/server": minor
"@vuagent/stream-domain": minor
"@vuagent/console": minor
---

工作区跨会话记忆（生成态，opt-in）：

- 系统工具新增 `memory_save` / `memory_recall` / `memory_forget`（注册表 13→16，`VuagentMemoryToolNames` 名单上收 protocol）；启停唯一来源是 config `memory` 命名空间（`use` 注入 / `generate` 写入，读写分离、默认 use=false），tool_configs 对三件不生效
- 记忆仓储：K-V collection（原子化条目 / 归一化标题查重 / supersede 演进链 / lastUsedAt 保鲜与 30 天 TTL / 最近使用优先稳定排序），server 新增 `/api/memory` 管理面（读侧打码 + 写入口凭据拒绝式脱敏）
- agent-loop：会话启动注入记忆摘要（会话期快照守 KV-cache 前缀稳定，细节经 memory_recall 按需检索，不走向量）
- Console：设置弹窗新增「记忆」tab（注入开关 / 限额 / 保鲜期配置 + VaMemoryPanel 清单管理，遗忘 6s 撤销托盘）；工具页新增「记忆工具」分组（组级开关与设置页同源投影，per-tool 独立开关收编）

设计文档 docs/design/workspace-memory-design.md（含拍板记录与实施偏差）；后台 consolidate（空闲批量抽取）为 P1 另立。
