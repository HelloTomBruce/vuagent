---
"@vuagent/server": patch
---

任务计划卡（ui_agent_plan）更新纪律：开始执行前声明步骤清单，每完成一步立即重发更新状态（done/running 推进、单一 running、失败置 error），不再攒到全部完成才一次性刷新；collaborative 协作模式下避免频繁全量重发覆盖用户编辑。
