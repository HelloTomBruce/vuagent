/**
 * ui 导出面钉住测试：useDeltaBuffer 实现在 @vuagent/stream-domain/stream/delta-buffer
 * （P1-S6 单轨反转）。ui 侧是薄委托包装（不变量：行为等价，而**非**同一引用——
 * 同一引用会让 d.ts 出现对 private 包的 import，0.18.0 发布缺陷根因）。
 */
import { describe, expect, it } from "vitest";
import { createDeltaBuffer } from "../src/runtime/useDeltaBuffer";
// eslint-disable-next-line import/no-duplicates
import { createDeltaBuffer as createDeltaBufferImpl } from "@vuagent/stream-domain/stream/delta-buffer";

describe("runtime/useDeltaBuffer 反向 re-export（P1-S6）", () => {
  it("包装与实现行为等价（非同一引用——引用同一会把私有包 import 写进 d.ts）", () => {
    expect(createDeltaBuffer).not.toBe(createDeltaBufferImpl);
    // 同一输入序列下两侧提交结果逐字一致（不预设帧语义——测试环境无 rAF 时同步降级）
    const run = (target: typeof createDeltaBuffer) => {
      const seen: string[] = [];
      const b = target({ commit: (t) => seen.push(t) });
      b.push("a");
      b.push("b");
      b.flush();
      return seen;
    };
    expect(run(createDeltaBuffer)).toEqual(run(createDeltaBufferImpl));
  });

  it("经 ui 入口创建的缓冲行为正常（冒烟）", () => {
    const seen: string[] = [];
    const buffer = createDeltaBuffer({ commit: (t) => seen.push(t) });
    buffer.push("a");
    buffer.flush();
    expect(seen).toEqual(["a"]);
  });
});
