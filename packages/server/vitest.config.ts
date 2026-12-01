import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    // 评审 F2：把用户级技能根目录隔离到一次性空目录（见 vitest.setup.ts），
    // 保证 system prompt 相关测试不随开发机 ~/.vuagent/skills 状态漂移
    setupFiles: ["./vitest.setup.ts"],
  },
});
