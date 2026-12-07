import { createApp, type Component } from "vue";
import "@vuagent/ui/tokens.css";
import "./styles/app.css";
import App from "./App.vue";
import { registerCardComponent } from "@vuagent/ui";

import ClusterHealthCard from "./scenes/cloudops/ClusterHealthCard.vue";
import CanaryDeployCard from "./scenes/cloudops/CanaryDeployCard.vue";
import IncidentTimelineCard from "./scenes/cloudops/IncidentTimelineCard.vue";
import AnalysisPlanCard from "./scenes/analysis/AnalysisPlanCard.vue";
import AnalysisReportCard from "./scenes/analysis/AnalysisReportCard.vue";
import AnalysisTableCard from "./scenes/analysis/AnalysisTableCard.vue";
import TaskInboxCard from "./scenes/tasks/TaskInboxCard.vue";
import TaskLogCard from "./scenes/tasks/TaskLogCard.vue";

/**
 * 场景卡片注册（注册即渲染 B+ 单轨）：registerCardComponent 内部桥接
 * AgentUIRegistry（同一张表），自动包装器提供 args 清洗展开 + ask/onSubmitAction
 * 标准回调——卡片声明 ask prop 即可驱动下一轮，宿主零接线。
 * 渲染路径：VaAgentChat → 块循环 → VaAgentRenderer → registry 查表挂载。
 */
const sceneCards: Array<[string, Component]> = [
  ["ui_cluster_health", ClusterHealthCard],
  ["ui_canary_deploy", CanaryDeployCard],
  ["ui_incident_timeline", IncidentTimelineCard],
  ["ui_analysis_plan", AnalysisPlanCard],
  ["ui_analysis_report", AnalysisReportCard],
  ["ui_analysis_table", AnalysisTableCard],
  ["ui_task_inbox", TaskInboxCard],
  ["ui_task_log", TaskLogCard],
];
for (const [name, component] of sceneCards) {
  registerCardComponent(name, component);
}

createApp(App).mount("#app");
