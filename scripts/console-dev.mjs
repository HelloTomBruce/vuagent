#!/usr/bin/env node
/**
 * 本地跑 console（HMR 双进程，源码态不经发布）：改 `packages/server|console|console-app` 的代码立刻看到效果。
 *
 * 用法：
 *   pnpm console                          # server API 6881 + console web 6996
 *   CONSOLE_API_PORT=6882 pnpm console    # 自定义 API 端口（vite 代理自动跟随）
 *
 * 端口策略：
 * - server API 默认 **6881**——与 CLI 启动的实例（默认 6880）错开，两边可同时跑；
 *   server 本体默认值不动（CLI/文档口径 6880 不变），仅 dev 注入 PORT env；
 * - console web 仍 6996（server 安全基线的本地前端 Origin 白名单已含）；
 * - vite 代理经 CONSOLE_API_PORT 对齐 server；单独 `pnpm console:web`（不经过本
 *   脚本）时回落 6880——对接 CLI 启动的实例。
 * - mission 继承 console 配置的测试姿势：envoy run --data-dir 指向 server dev 的
 *   数据目录（packages/server/.vuagent），见 docs/design/envoy-design.md §5.1。
 */
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const API_PORT = process.env.CONSOLE_API_PORT ?? "6881";
const API_DIR = "packages/server/.vuagent";
const CHANNEL_PORT = process.env.CHANNEL_MGMT_PORT ?? "6882";

const useShell = process.platform === "win32";
const procs = [
  { name: "server", args: ["--filter", "@vuagent/server", "dev"], env: { PORT: API_PORT } },
  // channel 独立管理进程（im-channel-design.md D2b dev 链路）：/api/channel/*
  // 不落在 server（6881），由本进程裸起管理面供 vite 代理分流；进程挂了不影响
  // server/web——面板会显示「无法读取通道状态」而不是崩整个 dev
  {
    name: "channel",
    args: ["--filter", "@vuagent/channel-feishu", "dev"],
    // PORT=API_PORT：resolveChannelConfig 的 baseUrl 取 PORT||6880——channel 进程
    // 建会话须指向本栈 dev server（6881），否则静默落到 CLI 服务（数据目录不同）
    env: {
      CHANNEL_MGMT_PORT: CHANNEL_PORT,
      PORT: API_PORT,
      // 通道状态按实例隔离：dev 用 dev server 数据目录旁的 channels.json，
      // 与 CLI 的 ~/.vuagent/channels.json 互不干扰（enable 状态/凭据/聚焦独立）
      VUAGENT_CHANNELS_FILE: `${API_DIR}/channels.json`,
    },
  },
  { name: "web", args: ["--filter", "@vuagent/console", "dev"], env: { CONSOLE_API_PORT: API_PORT } },
];

console.log(`[console:dev] server API=http://localhost:${API_PORT}（与 CLI 默认 6880 错开）`);
console.log(`[console:dev] channel 管理面=http://localhost:${CHANNEL_PORT}/api/channel/feishu`);
console.log(`[console:dev] console web=http://localhost:6996\n`);

let exiting = false;
const children = procs.map(({ name, args, env }) => {
  const child = spawn("pnpm", args, {
    cwd: ROOT,
    stdio: "inherit",
    shell: useShell,
    env: { ...process.env, ...env },
  });
  child.on("error", (err) => {
    console.error(`[console:dev] ${name} 启动失败：${err.message}`);
    shutdown(1);
  });
  // 任一进程退出即收尾（对齐 concurrently -k），避免半套服务挂着
  child.on("exit", (code) => {
    if (!exiting) {
      console.error(`[console:dev] ${name} 退出（code=${code ?? "?"}），收起另一进程`);
      shutdown(code ?? 1);
    }
  });
  return { name, child };
});

function shutdown(code) {
  if (exiting) return;
  exiting = true;
  for (const { child } of children) {
    try {
      child.kill("SIGTERM");
    } catch {
      // 已退出的子进程 kill 报错忽略
    }
  }
  process.exit(code);
}

const forward = (sig) => () => {
  for (const { child } of children) child.kill(sig);
  shutdown(0);
};
process.on("SIGINT", forward("SIGINT"));
process.on("SIGTERM", forward("SIGTERM"));
