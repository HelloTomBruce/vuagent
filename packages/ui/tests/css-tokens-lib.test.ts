/**
 * css-tokens-lib（tokens 门禁共享解析库）单元测试
 * 覆盖 TASK-006 评审修复的解析器边界行为：归一化、注释剥离与行号映射、
 * 亮暗解析（头注释含 dark 字样不污染）、同名令牌取后值、嵌套 var 链、
 * 未配对括号不中断扫描（R4 回归守卫）、L2 裸引用识别、.vue style 块提取、
 * @keyframes 花括号配对与跨文件一致性原材料。
 */
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import {
  DECORATIVE_ANIMATIONS,
  extractKeyframes,
  extractStyleBlocks,
  extractVarRefs,
  findBareL2Refs,
  findBareRadiusLiterals,
  findBareTimeLiterals,
  findAccentColorLiterals,
  isL2Token,
  lineAtRaw,
  normalize,
  parseTokens,
  stripComments,
// @ts-expect-error scripts/lib 为 .mjs（无类型声明，运行时由 vitest 直接加载）
} from "../../scripts/lib/css-tokens-lib.mjs";

/** 真实 tokens.css 原文（动效/光影 token 亮暗取值的回归锁定，TASK-102） */
const tokensCss = fs.readFileSync(new URL("../src/styles/tokens.css", import.meta.url), "utf8");

describe("normalize", () => {
  it("空白/大小写归一", () => {
    expect(normalize("RGBA( 26, 25, 23, 0.12 )")).toBe("rgba(26,25,23,0.12)");
  });

  it("#abc 三位简写等价展开为 #aabbcc", () => {
    expect(normalize("#abc")).toBe(normalize("#aabbcc"));
  });

  it("前导零补齐：.5 与 0.5 等价（含括号/冒号/逗号前）", () => {
    expect(normalize("rgba(1,2,.5)")).toBe(normalize("rgba(1,2,0.5)"));
    expect(normalize("translateY(-.5px)")).toBe(normalize("translateY(-0.5px)"));
  });

  it("负号前导零同样归一（N2 回归：-.5 不再误报漂移）", () => {
    expect(normalize("-.5px")).toBe(normalize("-0.5px"));
  });
});

describe("stripComments", () => {
  it("剥离注释且保留词法分隔；映射回原始行号（注释内换行随注释折叠）", () => {
    const css = '/* 头部说明\ndark 字样不应污染 */\n:root { --va-a: 1; }';
    const { text, map } = stripComments(css);
    expect(text).not.toContain("不应污染");
    expect(text).toContain(":root");
    // :root 在原始文件第 3 行（注释跨 1-2 行，内部换行随注释一起折叠）
    const idx = text.indexOf(":root");
    expect(lineAtRaw(css, map, idx)).toBe(3);
  });
});

describe("parseTokens", () => {
  it("亮色 :root 与暗色块分组；头注释含 dark 不污染选择器判定", () => {
    const css = `
      /* 说明文字里出现 dark 这个词，甚至单独一行 dark */
      :root { --va-accent: #c2410c; }
      [data-theme="dark"], .dark { --va-accent: #e8925e; }
    `;
    const { light, dark } = parseTokens(css);
    expect(light["--va-accent"]).toBe("#c2410c");
    expect(dark["--va-accent"]).toBe("#e8925e");
  });

  it("同一令牌重复定义取后值（与 CSS 级联一致）", () => {
    const css = ":root { --va-a: 1px; --va-a: 2px; }";
    expect(parseTokens(css).light["--va-a"]).toBe("2px");
  });
});

describe("extractVarRefs", () => {
  it("嵌套 var 链：内外层各自命中，fallback 正确切分", () => {
    const { refs } = extractVarRefs("color: var(--va-x, var(--va-y, #fff));");
    expect(refs).toHaveLength(2);
    expect(refs[0]).toMatchObject({ name: "--va-x", fallback: "var(--va-y, #fff)" });
    expect(refs[1]).toMatchObject({ name: "--va-y", fallback: "#fff" });
  });

  it("未配对括号只跳过该引用，不中断后续扫描（R4 回归守卫）", () => {
    const css = "/* 注释残句 var(--va-typo, */ a { font-size: var(--va-fs-md, 13px); }";
    const { refs, unmatched } = extractVarRefs(css);
    expect(unmatched).toHaveLength(1);
    expect(refs.map((r: { name: string }) => r.name)).toContain("--va-fs-md");
  });
});

describe("findBareL2Refs / isL2Token", () => {
  it("L2 裸引用命中并给出正确行号；带 fallback 与 L1 裸引用不误报", () => {
    const css = `:root {\n  color: var(--va-accent);\n  font-size: var(--va-fs-md);\n  gap: var(--va-s3h);\n  padding: var(--va-fs-sm, 12px);\n}`;
    const bare = findBareL2Refs(css);
    expect(bare.map((b: { name: string }) => b.name)).toEqual(["--va-fs-md", "--va-s3h"]);
    expect(bare[0].line).toBe(3);
    expect(bare[1].line).toBe(4);
  });

  it("L2 家族判定：语义档位族全部命中", () => {
    for (const name of [
      "--va-fs-md", "--va-lh-tight", "--va-fw-bold", "--va-tracking-wide",
      "--va-h-sm", "--va-icon-md", "--va-z-toast", "--va-dur-loop",
      "--va-dist-m", "--va-ease", "--va-ease-out-quart", "--va-skel-bg",
      "--va-s3h", "--va-s4h", "--va-scrim", "--va-accent-contrast",
    ]) {
      expect(isL2Token(name)).toBe(true);
    }
  });

  it("L1/L3 令牌不属 L2 门禁（存量裸引用为登记债务，非本门禁范围）", () => {
    for (const name of ["--va-accent", "--va-bg", "--va-edge", "--va-s3", "--va-s4", "--va-radius-m", "--va-shadow-1", "--va-font", "--va-btn-ink"]) {
      expect(isL2Token(name)).toBe(false);
    }
  });

  it("注释里的裸引用不误报（扫描前剥注释）", () => {
    const css = "/* 示例：var(--va-fs-md) */ a { color: var(--va-ink); }";
    expect(findBareL2Refs(css)).toHaveLength(0);
  });
});

describe("extractStyleBlocks", () => {
  it("提取块内容与起始行号；无 style 块返回空", () => {
    const vue = `<template><div/></template>\n\n<style>\n.a {\n  color: red;\n}\n</style>\n<style scoped>\n.b {}\n</style>\n`;
    const blocks = extractStyleBlocks(vue);
    expect(blocks).toHaveLength(2);
    expect(blocks[0].css).toContain(".a");
    expect(blocks[0].startLine).toBe(3);
    expect(blocks[1].startLine).toBe(8);
    expect(extractStyleBlocks("<template/>")).toEqual([]);
  });
});

describe("extractKeyframes", () => {
  it("花括号配对解析嵌套帧块；同名定义取后值；仅空白差异归一相等", () => {
    const css = `
      @keyframes va-spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
      @keyframes va-spin { to { transform: rotate(360deg); } }
    `;
    const kf = extractKeyframes(css);
    expect(kf["va-spin"]).toBe(normalize(" to { transform: rotate(360deg); } "));
  });
});

describe("tokens.css 动效/光影 token（TASK-102 回归锁定）", () => {
  const { light, dark } = parseTokens(tokensCss);

  it("blur 档位与 stagger 存在且取值正确（亮暗同值，仅 :root 定义）", () => {
    expect(light["--va-blur-1"]).toBe("2px");
    expect(light["--va-blur-2"]).toBe("8px");
    expect(light["--va-blur-3"]).toBe("16px");
    expect(light["--va-blur-4"]).toBe("48px");
    expect(light["--va-stagger"]).toBe("40ms");
  });

  it("shadow-4 舞台级深投影亮暗独立取值", () => {
    expect(normalize(light["--va-shadow-4"]!)).toBe(normalize("0 30px 80px rgba(26, 25, 23, 0.16)"));
    expect(normalize(dark["--va-shadow-4"]!)).toBe(normalize("0 30px 80px rgba(0, 0, 0, 0.45)"));
  });

  it("glow 族亮暗双段：accent 从既有 accent 派生 alpha（追光手法 .35/.22）", () => {
    expect(normalize(light["--va-glow-accent"]!)).toBe(
      normalize("0 0 0 1px rgba(194, 65, 12, 0.35), 0 8px 32px rgba(194, 65, 12, 0.22)"),
    );
    expect(normalize(dark["--va-glow-accent"]!)).toBe(
      normalize("0 0 0 1px rgba(232, 146, 94, 0.35), 0 8px 32px rgba(232, 146, 94, 0.22)"),
    );
    expect(normalize(light["--va-glow-soft"]!)).toBe(normalize("0 0 32px rgba(26, 25, 23, 0.08)"));
    expect(normalize(dark["--va-glow-soft"]!)).toBe(normalize("0 0 32px rgba(240, 238, 233, 0.06)"));
  });

  it("grad 渐变端点：accent 族 = accent→info（GradientText 现用组合），info 族 = info→success", () => {
    expect(light["--va-grad-accent-from"]).toBe("#c2410c");
    expect(light["--va-grad-accent-to"]).toBe("#2563eb");
    expect(light["--va-grad-info-from"]).toBe("#2563eb");
    expect(light["--va-grad-info-to"]).toBe("#1a7f4b");
    expect(dark["--va-grad-accent-from"]).toBe("#e8925e");
    expect(dark["--va-grad-accent-to"]).toBe("#7ab0f5");
    expect(dark["--va-grad-info-from"]).toBe("#7ab0f5");
    expect(dark["--va-grad-info-to"]).toBe("#4cc38a");
  });

  it("stage 舞台表面对：暗色取落地页层级，亮色 = bg-subtle/card 同值", () => {
    expect(light["--va-stage"]).toBe("#efede7");
    expect(light["--va-stage-raised"]).toBe("#ffffff");
    expect(dark["--va-stage"]).toBe("#141311");
    expect(dark["--va-stage-raised"]).toBe("#1c1a17");
  });
});

describe("findBareTimeLiterals（动效档位纪律：时长须经令牌给出）", () => {
  it("裸时长字面量命中：transition/animation 简写与 duration 长手", () => {
    const css = [
      ".a { transition: opacity 0.7s ease; }",
      ".b { animation: va-pulse 1.2s infinite; }",
      ".c { animation-duration: 2s; }",
      ".d { transition-duration: 300ms; }",
    ].join("\n");
    const hits = findBareTimeLiterals(css);
    expect(hits.map((h: { literal: string }) => h.literal)).toEqual(["0.7s", "1.2s", "2s", "300ms"]);
    expect(hits.map((h: { prop: string }) => h.prop)).toEqual([
      "transition",
      "animation",
      "animation-duration",
      "transition-duration",
    ]);
  });

  it("var() fallback 与 calc 派生豁免（时长经令牌给出）", () => {
    const css = [
      ".a { transition: opacity var(--va-dur-1, 120ms) linear; }",
      ".b { animation: va-shake calc(var(--va-dur-2, 200ms) * 2) ease; }",
      ".c { animation-duration: calc(var(--va-dur-loop, 1.8s) * 10 / 9); }",
    ].join("\n");
    expect(findBareTimeLiterals(css)).toEqual([]);
  });

  it("零时长与亚毫秒豁免（visibility 翻转 / reduced-motion 秒杀块）", () => {
    const css = [
      ".o { transition: opacity var(--va-dur-2, 200ms) ease, visibility 0s; }",
      ".o2 { transition: opacity var(--va-dur-2, 200ms) ease, visibility 0s var(--va-dur-2, 200ms); }",
      ".k { animation-duration: 0.01ms !important; }",
    ].join("\n");
    expect(findBareTimeLiterals(css)).toEqual([]);
    // 秒单位的非零小值仍是真实时长，必须命中
    expect(findBareTimeLiterals(".x { transition: opacity 0.01s linear; }")).toHaveLength(1);
  });

  it("插画装饰白名单：animation 简写首词命中即整条豁免", () => {
    expect(DECORATIVE_ANIMATIONS.has("va-wheel-spin")).toBe(true);
    const css = ".w { animation: va-wheel-spin 36s linear infinite; }";
    expect(findBareTimeLiterals(css)).toEqual([]);
    // 同时长但非白名单动画：命中
    expect(findBareTimeLiterals(".v { animation: va-spin 36s linear infinite; }")).toHaveLength(1);
  });

  it("delay 长手与 animation-name/property 不在扫描范围", () => {
    const css = [
      ".a { transition-delay: 50ms; }",
      ".b { animation-delay: 0.15s; }",
      ".c { transition-property: opacity; }",
      ".d { animation-name: va-motion-fade-in; }",
      ".e { animation-iteration-count: infinite; }",
      ".f { transition: none; }",
    ].join("\n");
    expect(findBareTimeLiterals(css)).toEqual([]);
  });

  it("注释内字面量不误报（先剥注释再扫描）", () => {
    const css = "/* transition: opacity 120ms ease; */ .a { transition: none; }";
    expect(findBareTimeLiterals(css)).toEqual([]);
  });
});

describe("findBareRadiusLiterals（圆角档位纪律）", () => {
  it("裸长度字面量命中（px/rem/em，含多角简写只报一处）", () => {
    expect(findBareRadiusLiterals(".a { border-radius: 8px; }")).toHaveLength(1);
    expect(findBareRadiusLiterals(".a { border-radius: 3px 3px 0 0; }")).toHaveLength(1);
    expect(findBareRadiusLiterals(".a { border-top-left-radius: 0.5rem; }")).toHaveLength(1);
    expect(findBareRadiusLiterals(".a { border-radius: 1em; }")).toHaveLength(1);
  });

  it("豁免：0 直角、百分数圆形几何、var() fallback、var+0 混排", () => {
    expect(findBareRadiusLiterals(".a { border-radius: 0; }")).toEqual([]);
    expect(findBareRadiusLiterals(".a { border-radius: 50%; }")).toEqual([]);
    expect(findBareRadiusLiterals(".a { border-radius: var(--va-radius-xs, 4px); }")).toEqual([]);
    expect(
      findBareRadiusLiterals(
        ".a { border-radius: var(--va-radius-2xs, 2px) var(--va-radius-2xs, 2px) 0 0; }"
      )
    ).toEqual([]);
  });

  it("注释与无关属性里的长度不误报", () => {
    const css = "/* 原值 3px */ .a { padding: 4px 8px; border-radius: var(--va-radius-s, 8px); }";
    expect(findBareRadiusLiterals(css)).toEqual([]);
  });
});

describe("findAccentColorLiterals（换肤不变式）", () => {
  const accents = new Set(["#c2410c", "#e8925e"]);

  it("var() 之外的 accent 字面值命中（大小写不敏感）", () => {
    expect(findAccentColorLiterals(".a { color: #c2410c; }", accents)).toHaveLength(1);
    expect(findAccentColorLiterals(".a { color: #E8925E; }", accents)).toHaveLength(1);
  });

  it("var() fallback 内的字面值豁免（分发口径合法存在）", () => {
    expect(findAccentColorLiterals(".a { color: var(--va-accent, #c2410c); }", accents)).toEqual([]);
    expect(
      findAccentColorLiterals(
        ".a { border-color: color-mix(in srgb, var(--va-accent, #c2410c) 45%, #fff); }",
        accents
      )
    ).toEqual([]);
  });

  it("非 accent 色相与注释不受影响", () => {
    expect(findAccentColorLiterals(".a { color: #2563eb; }", accents)).toEqual([]);
    expect(findAccentColorLiterals("/* #c2410c 是亮色 accent */ .a { color: #111; }", accents)).toEqual([]);
  });
});
