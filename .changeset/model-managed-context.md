---
"@vuagent/protocol": minor
"@vuagent/server": minor
---

模型自管上下文：`context_status` / `context_archive` / `context_recall` 三件套

- 新增三个系统工具（protocol TypeBox 收口，系统工具 9 → 12）：
  - `context_status`：上下文占用读数（`requestTokens` 为模型实际收到的请求口径、
    `totalTokens` 为含自动滑窗已裁内容的完整历史）+ 轮次块列表 + 归档库存；
  - `context_archive`：模型选块区间 + 自写摘要 + kebab-case 标签，服务端 V1–V7 硬校验
    （连续前缀扩展、末尾保护、锚定完整性、省量阈值、原文体积上限、写库先于投影）
    → 落库 `session.archives` → in-flight 原地投影为 stub；归档原文永久保留；
  - `context_recall`：按 tag 精确 / keyword 模糊检索，`full=true` 分页取回原文。
- 新增 `execution` 配置：`contextManagementMode`（hybrid 默认 / model / harness）、
  `contextHybridCompactRatio`（hybrid 滑窗水位，默认 0.95）、`contextPressureWarnRatio`、
  `contextPressureWarnCooldownSteps`、`contextArchiveMinFreedTokens`、
  `contextArchiveKeepRecentTurns`、`contextArchiveMaxOriginalBytes`。
- 投影契约：`session.archives` 记录是事实源，checkpoint 快照仅作加速缓存——
  写库成功后即使下一步 checkpoint 前 abort，重启恢复仍按记录重算投影；
  历史重建两条回放路径（单快照 / 逐轮）均支持。
- 校准三件套：系统提示词「上下文自管」教学块（与工具可见性同源推导）、
  压力警告注入（marker 持久化 + 回放透传 + 冷却/每轮封顶）、status 读数。
- `archiveRange` 串行队列：同一步并行工具调用不会用过期下标 splice 造成数据丢失。
- 运维事件：`CONTEXT_ARCHIVED` / `CONTEXT_RECALL` / `CONTEXT_ARCHIVE_REJECTED`。
- 仪表：归档 stub 计入 history 段，label 标注归档摘要占用。
- 一并暴露 `harnessConfigRepo`（评测按臂 patch execution 命名空间所需）。
