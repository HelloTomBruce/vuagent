// @vitest-environment node
/**
 * wb 内置目录一致性（验证期补测，新类型）：zh-CN / en-US 键镜像 + 占位符 parity。
 * console 侧的 wbConsoleCopy 桥已有镜像断言（键漏配静默回显无报红点教训），
 * wb 包自身的目录 parity 在此收口——漏键/漏占位符在包内测试即报红。
 */
import { describe, it, expect } from "vitest";
import { wbZhCN } from "../src/locale/zh-CN";
import { wbEnUS } from "../src/locale/en-US";

// 目录是 as const 字面量类型——parity 断言按宽表（Record<string,string）索引
const zhTable = wbZhCN as Record<string, string>;
const enTable = wbEnUS as Record<string, string>;

/** 抽取目录值里的占位符集合：{name} 形态 */
function placeholdersOf(value: string): Set<string> {
  return new Set(value.match(/\{[a-zA-Z]+\}/g) ?? []);
}

describe("wb 内置目录 zh/en parity", () => {
  it("键集合完全一致（双向无漏键）", () => {
    const zhKeys = Object.keys(zhTable).sort();
    const enKeys = Object.keys(enTable).sort();
    const zhOnly = zhKeys.filter((k) => !(k in enTable));
    const enOnly = enKeys.filter((k) => !(k in zhTable));
    expect(zhOnly, `en-US 缺键（zh 有 en 无）: ${zhOnly.join(", ")}`).toEqual([]);
    expect(enOnly, `zh-CN 缺键（en 有 zh 无）: ${enOnly.join(", ")}`).toEqual([]);
    expect(zhKeys).toEqual(enKeys);
  });

  it("占位符 parity：同键的插值参数集合一致（漏 {n} 会在运行时渲染 undefined）", () => {
    const mismatches: string[] = [];
    for (const key of Object.keys(zhTable)) {
      const zh = placeholdersOf(zhTable[key]);
      const en = placeholdersOf(enTable[key] ?? "");
      const same = zh.size === en.size && [...zh].every((p) => en.has(p));
      if (!same) mismatches.push(`${key}: zh={[${[...zh].join(",")}]} en={[${[...en].join(",")}]}`);
    }
    expect(mismatches, `占位符不一致:\n${mismatches.join("\n")}`).toEqual([]);
  });

  it("空值防线：任一目录不得有空字符串文案（空串会渲染成隐形按钮/空提示）", () => {
    const empties = Object.entries({ ...zhTable, ...enTable })
      .filter(([, v]) => typeof v !== "string" || v.trim() === "")
      .map(([k]) => k);
    expect(empties, `空文案键: ${empties.join(", ")}`).toEqual([]);
  });
});
