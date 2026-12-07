import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { createHarnessServer } from "@vuagent/server";
import { opsTools } from "./tools/ops-tools.js";
import { analysisTools } from "./tools/analysis-tools.js";
import { taskTools } from "./tools/task-tools.js";

const port = Number(process.env.PORT) || 6881;

// 默认定位并复用 Console 服务端在 packages/server/.vuagent/harness.db 的数据库
// 使得在 Console 中配置好的模型 Profile、API Key、供应商配置全部开箱即用，无需重新配置！
const defaultSharedDbPath = fileURLToPath(
  new URL("../../../packages/server/.vuagent/harness.db", import.meta.url)
);
const dbPath = process.env.DB_PATH || defaultSharedDbPath;

// 收集所有案例所需的自定义场景工具
const exampleSceneTools = [
  ...opsTools, // 场景① 云运维 Copilot
  ...analysisTools, // 场景② 数据分析副驾
  ...taskTools, // 场景③ 后台任务管家
];

const { app } = createHarnessServer({
  dbPath,
  customTools: exampleSceneTools,
  // 场景演示 = 封闭仿真世界（v0.14 builtInTools 注册裁剪的真实消费者）：
  // 真实机器/网络工具面从模型词汇表中整体裁掉——演示 agent 无法对本机执行真实
  // 命令（此前全面体检曾自作主张跑 kubectl → 127）、无法读写真实文件系统；
  // 场景数据一律经 ops_*/analysis_*/task_* 仿真工具与 ui_* 契约工具提供。
  // web_search 为条件注册（无搜索 key 时不注册），不列入 exclude（写了会按
  // 未知名 fail-fast——清单自洽语义，见 ServerOptions.builtInTools 注释）。
  builtInTools: {
    exclude: [
      "bash_run", // 真实 shell（kubectl 等本机命令）
      "glob", "grep", "fs_read", "fs_write", // 真实文件系统
      "web_fetch", // 真实网络
      "skill", // 技能加载（演示场景无技能资产）
      "finish_task", "tool_search", // 显式终态/延迟加载（演示未启用）
      "context_status", "context_archive", "context_recall", // 模型自管上下文（harness 模式专属）
    ],
  },
  security: {
    // 允许前端覆盖或者自备模型
    allowByoProvider: true,
    extraOrigins: [
      "http://localhost:6992",
      "http://127.0.0.1:6992",
      "http://localhost:6995",
      "http://127.0.0.1:6995",
    ],
  },
});

console.log(`[Vuagent Examples Server] 启动中... http://localhost:${port}`);
console.log(`[Vuagent Examples Server] 共享模型配置数据库: ${dbPath}`);
console.log(`[Vuagent Examples Server] 场景自定义工具已就绪: ${exampleSceneTools.map((t) => t.name).join(", ")}`);
console.log(
  `[Vuagent Examples Server] builtInTools 已裁剪真实机器/网络工具面（bash_run/glob/grep/fs_*/web_fetch/skill/finish_task/tool_search/context.*）——演示为封闭仿真世界`
);

serve({
  fetch: app.fetch,
  port,
});
