/** 依赖方向红线（console-capability-packages-p1-design.md §8）：CI 断言 */
module.exports = {
  options: { doNotFollow: { path: "\.d\.ts$" } }, // 声明文件不进依赖图（depcruise 内嵌 TS 解析第三方 .d.ts 有 Debug Failure）
  forbidden: [
    {
      // 红线 1：stream-domain 禁 @vuagent/ui 运行时依赖（type-only 豁免，§4.4）
      name: "stream-domain-no-ui-runtime",
      severity: "error",
      from: { path: "^packages/stream-domain" },
      to: {
        path: "^packages/ui",
        dependencyTypesNot: ["type-only", "local"],
      },
    },
    {
      // 红线 2：workbench-ui 方向单向（只准 ui + stream-domain + protocol）
      name: "workbench-ui-direction",
      severity: "error",
      from: { path: "^packages/workbench-ui" },
      to: { path: "^packages/(server|cli)|^apps/(console|playground)" },
    },
    {
      // 红线 3：ui 禁 stream-domain 的 Vue/composables/api 层反向依赖——
      // 零依赖纯函数子模块（stream/sse、stream/delta-buffer）允许（单轨，§4.3）
      name: "ui-no-stream-domain-reactive",
      severity: "error",
      from: { path: "^packages/ui" },
      to: {
        path: "^packages/stream-domain/(src/)?(composables|adapter|api|auto-collapse)",
        dependencyTypesNot: ["type-only", "local"],
      },
    },
    {
      // 红线 4（im-channel-design.md D2）：channel-* 是独立能力包——server/protocol
      // 禁止 import channel（依赖必须单向：channel → protocol/server 公开 HTTP 面），
      // 主流程迭代不得被 channel 影响。CLI 接线（动态 import）不受此约束。
      name: "channel-independence",
      severity: "error",
      from: { path: "^packages/(server|protocol)" },
      to: { path: "^packages/channel-" },
    },
  ],
};
