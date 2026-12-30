import { readFileSync } from "node:fs";
import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vite";

/** 产品版本注入（控制台横幅等） */
const rootVersion: string = JSON.parse(
  readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
).version as string;

/**
 * 生产 console 构建（发布为 @vuagent/console 静态包，由 CLI 内置托管）：
 * 只含 console 本身——无 demo 路由、无 playground 头栏，产物即 CLI 的 console 资源。
 */
export default defineConfig({
  plugins: [vue()],
  define: {
    __APP_VERSION__: JSON.stringify(rootVersion),
  },
  optimizeDeps: {
    // workspace 源码库（TS/SFC 直出）需由 Vite 自行 transform，不预打包
    exclude: ["@vuagent/ui", "@vuagent/console-app"],
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
  server: {
    port: 6996,
    proxy: {
      // dev API 端口跟随 console-dev 包装注入（pnpm console = 6881，与 CLI 默认
      // 6880 错开）；单独 pnpm console:web 时回落 6880（对接 CLI 启动的实例）。
      // /api/channel 分流到 channel 独立管理进程（6882，im-channel-design D2b
      // dev 链路）：server(6881) 不经 CLI serve，管理面不在其路由表。
      "/api/channel": {
        target: `http://localhost:${process.env.CHANNEL_MGMT_PORT ?? 6882}`,
        changeOrigin: true,
      },
      "/api": {
        target: `http://localhost:${process.env.CONSOLE_API_PORT ?? 6880}`,
        changeOrigin: true,
      },
    },
    watch: { followSymlinks: true },
  },
});
