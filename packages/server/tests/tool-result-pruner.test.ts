import { describe, expect, it } from "vitest";
import { pruneToolResult } from "../src/core/tool-result-pruner.js";

describe("pruneToolResult", () => {
  it("预算内返回 null（不剪）", () => {
    expect(pruneToolResult("short result", 2_000)).toBeNull();
    expect(pruneToolResult("a".repeat(2_000), 2_000)).toBeNull();
  });

  it("超预算时保留 head + tail，中段替换为截断标记", () => {
    const content = "HEAD".repeat(1_000) + "MIDDLE" + "TAIL".repeat(1_000); // > 2000
    const pruned = pruneToolResult(content, 2_000);
    expect(pruned).not.toBeNull();
    expect(pruned!.charsBefore).toBe(content.length);
    expect(pruned!.charsAfter).toBeLessThan(content.length);
    // head 保留开头
    expect(pruned!.content.startsWith("HEAD")).toBe(true);
    // tail 保留结尾
    expect(pruned!.content.endsWith("TAIL")).toBe(true);
    // 中段标记含原长度
    expect(pruned!.content).toContain(`原长度 ${content.length} 字符`);
    // 剪枝后不超过预算 + 标记开销
    expect(pruned!.content.length).toBeLessThanOrEqual(content.length);
  });

  it("空字符串预算内返回 null", () => {
    expect(pruneToolResult("", 2_000)).toBeNull();
  });

  it("非字符串输入（评审 R1 回归）静默跳过，不抛异常", () => {
    // 工具 execute 返回 undefined 时，调用方 JSON.stringify 兜底产出 undefined
    expect(pruneToolResult(undefined as unknown as string, 2_000)).toBeNull();
    expect(pruneToolResult(null as unknown as string, 2_000)).toBeNull();
  });

  it("emoji 边界不产生孤立代理字符（surrogate pair 安全）", () => {
    // 构造 head 边界恰好落在 emoji 中间的字符串：前 2000 个 code unit 里塞满
    // "😀"（每字符 2 code unit），使 40%*maxChars 的 head 边界大概率落在 pair 中间
    const content = "😀".repeat(3_000); // 6000 code unit > maxChars 2000
    const pruned = pruneToolResult(content, 2_000)!;
    // 不存在孤立代理：任一 high surrogate 后必跟 low surrogate，反之亦然
    const codes = Array.from(pruned.content).map((c) => c.codePointAt(0)!);
    for (const cp of codes) {
      expect(cp >= 0xd800 && cp <= 0xdfff).toBe(false);
    }
  });

  it("head/tail 扣除标记后对半，剪枝结果恒 ≤ maxChars（评审 N3）", () => {
    const content = "x".repeat(10_000);
    const pruned = pruneToolResult(content, 2_000)!;
    // 不变式：结果长度不超过预算
    expect(pruned.content.length).toBeLessThanOrEqual(2_000);
    // 确定性：marker 45 + head/tail 各 floor(1955/2)=977 → 1999（奇数预算差 1，不越界）
    expect(pruned.content.length).toBe(1_999);
    // head/tail 等分：标记（含前后 \n\n）前是 head，后是 tail
    const [headPart, tailPart] = pruned.content.split(/\n\n\.\.\. \[Harness[^\]]*\] \.\.\.\n\n/);
    expect(headPart.length).toBe(977);
    expect(tailPart.length).toBe(977);
  });

  it("极小阈值（低于标记长度）保底纯截断，仍 ≤ maxChars", () => {
    const content = "y".repeat(500);
    const pruned = pruneToolResult(content, 10)!;
    expect(pruned.content.length).toBeLessThanOrEqual(10);
    expect(pruned.content).toBe("y".repeat(10));
  });
});
