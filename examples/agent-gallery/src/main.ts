import { createApp, type Component } from "vue";
import "@vuagent/ui/tokens.css";
import "./styles/app.css";
import App from "./App.vue";
import { registerAgentComponent, registerCardComponent } from "@vuagent/ui";

import ClusterHealthCard from "./scenes/cloudops/ClusterHealthCard.vue";
import CanaryDeployCard from "./scenes/cloudops/CanaryDeployCard.vue";
import IncidentTimelineCard from "./scenes/cloudops/IncidentTimelineCard.vue";
import AnalysisPlanCard from "./scenes/analysis/AnalysisPlanCard.vue";
import AnalysisReportCard from "./scenes/analysis/AnalysisReportCard.vue";
import AnalysisTableCard from "./scenes/analysis/AnalysisTableCard.vue";
import TaskInboxCard from "./scenes/tasks/TaskInboxCard.vue";
import TaskLogCard from "./scenes/tasks/TaskLogCard.vue";

/**
 * 场景卡片双注册（v0.14 接入面收敛）：
 * - card registry（registerCardComponent）：纯展示分发——画廊消息流经 getCardComponent 挂载；
 * - agent registry（registerAgentComponent）：runtime 生命周期通道——卡片可被
 *   VaAgentRenderer / useAgentChat 生态发现（interaction 缺省 L0 纯展示）。
 * 两轨道职责边界：agent registry 管「agent 组件生命周期 + 交互声明」，
 * card registry 管「宿主自定义卡片展示分发」——接入文档（docs 指南）据此选轨。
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
  registerAgentComponent(name, { component });
}

createApp(App).mount("#app");
