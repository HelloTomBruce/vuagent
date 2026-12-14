/**
 * ui 导出面钉住测试：useDeltaBuffer 实现已迁 @vuagent/stream-domain/stream/delta-buffer
 * （P1-S6 单轨反转），本文件只断言 ui 反向 re-export 与实现同一（发布导出面不变）。
 */
import { describe, expect, it } from "vitest";
import { createDeltaBuffer } from "../src/runtime/useDeltaBuffer";
// eslint-disable-next-line import/no-duplicates
import { createDeltaBuffer as createDeltaBufferImpl } from "@vuagent/stream-domain/stream/delta-buffer";

describe("runtime/useDeltaBuffer 反向 re-export（P1-S6）", () => {
  it("createDeltaBuffer 与 stream-domain 实现为同一引用（导出面逐字节不变）", () => {
    expect(createDeltaBuffer).toBe(createDeltaBufferImpl);
  });

  it("经 ui 入口创建的缓冲行为正常（冒烟）", () => {
    const seen: string[] = [];
    const buffer = createDeltaBuffer({ commit: (t) => seen.push(t) });
    buffer.push("a");
    buffer.flush();
    expect(seen).toEqual(["a"]);
  });
});
