import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    passWithNoTests: true, // S1 骨架期空包放行；测试随迁后自然移除
    environment: "happy-dom",
  },
});
