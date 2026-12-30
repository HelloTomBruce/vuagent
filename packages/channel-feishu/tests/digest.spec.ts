import { describe, expect, it } from "vitest";
import { ReplyDigester } from "../src/digest.js";

describe("ReplyDigester", () => {
  it("不足阈值不产出", () => {
    const d = new ReplyDigester(200);
    expect(d.add("短文本")).toBeNull();
    expect(d.flush()).toBe("短文本");
  });

  it("超过阈值在句号处切分，余量留给 flush", () => {
    const d = new ReplyDigester(50);
    // 「第一句。」4 字 + 50 x = 54 ≥ 50；最后一个句号在第 4 字处（x 无标点）
    const a = d.add("第一句。" + "x".repeat(50));
    expect(a).toContain("第一句。");
    expect(a?.length).toBeLessThanOrEqual(5);
    // buffer 残留 50 个 x；追加「第二句。」+45y 后共 99 ≥ 50 → 在「第二句。」处切
    const b = d.add("第二句。" + "y".repeat(45));
    expect(b?.endsWith("第二句。")).toBe(true);
    expect(d.flush()).toContain("y".repeat(10)); // 余量是纯 y 段
  });

  it("段落边界优先于句末标点（段落在后半段时）", () => {
    const d = new ReplyDigester(40);
    const out = d.add("x".repeat(34) + "\n\n段落内容。");
    // 总长 41 ≥ 40；para 在 34 ≥ 20（阈值半数）→ 在段落处切
    expect(out).toBe("x".repeat(34));
    expect(d.flush()).toBe("段落内容。");
  });

  it("无断点且双倍阈值时硬切（防无界增长）", () => {
    const d = new ReplyDigester(10);
    const out = d.add("x".repeat(25));
    expect(out).toHaveLength(25); // <20? no: 25>=20 → 硬切
    expect(d.pending).toBe("");
  });

  it("空 chunk 安全", () => {
    const d = new ReplyDigester(10);
    expect(d.add("")).toBeNull();
    expect(d.flush()).toBeNull();
  });
});
