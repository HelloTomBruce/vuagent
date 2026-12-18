---
"@vuagent/server": patch
---

任务计划（ui_agent_plan）终态兜底：模型收尾步忘调最后一次计划更新时，agent-loop 在轮次终态归一 running 步骤——正常完成置 done、异常/中止/截断置 error，归一有变化时即时补发计划事件（实时计划条不再停在 running），并将计划终态落库到 turn.plan（修复真实轮次刷新后计划条整体消失的缺口）。
