/**
 * skins.css ↔ SKINS 元数据同步守卫
 *
 * SKINS 的 accent/bg 取值被宿主用于主题选择器色板圆点与 theme-color meta；
 * 必须与 styles/skins.css 各皮肤块的令牌值逐字一致——任一侧单改，选择器色板
 * 就会与实际主题分叉。calm 无皮肤块（tokens.css 即 Calm），对 tokens.css 断言。
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SKINS } from "../src/skins";

const skinsCss = readFileSync(new URL("../src/styles/skins.css", import.meta.url), "utf8");
const tokensCss = readFileSync(new URL("../src/styles/tokens.css", import.meta.url), "utf8");

/** 提取一段 CSS 块内的 --va-* 令牌值表（块内无嵌套花括号） */
function blockOf(source: string, selector: string): Record<string, string> {
  const idx = source.indexOf(selector);
  expect(idx, `找不到选择器块：${selector}`).toBeGreaterThanOrEqual(0);
  const open = source.indexOf("{", idx);
  const close = source.indexOf("}", open);
  expect(open).toBeGreaterThan(idx);
  expect(close).toBeGreaterThan(open);
  const out: Record<string, string> = {};
  for (const m of source.slice(open + 1, close).matchAll(/(--va-[\w-]+)\s*:\s*([^;]+);/g)) {
    out[m[1]] = m[2].trim();
  }
  return out;
}

describe("skins.css ↔ SKINS 同步", () => {
  it("每主题的 accent/bg 亮暗取值与样式块逐字一致", () => {
    for (const skin of SKINS) {
      if (skin.id === "calm") {
        // calm = tokens.css 默认：亮 :root、暗 [data-theme="dark"]（最后一次出现为真选择器）
        const light = blockOf(tokensCss, ":root {");
        const dark = blockOf(tokensCss, '[data-theme="dark"],');
        expect(light["--va-accent"], "calm 亮 accent").toBe(skin.accentLight);
        expect(dark["--va-accent"], "calm 暗 accent").toBe(skin.accentDark);
        expect(light["--va-bg"], "calm 亮 bg").toBe(skin.bgLight);
        expect(dark["--va-bg"], "calm 暗 bg").toBe(skin.bgDark);
        continue;
      }
      const light = blockOf(
        skinsCss,
        `[data-skin="${skin.id}"]:not([data-theme="dark"]):not(.dark) {`
      );
      const dark = blockOf(skinsCss, `[data-theme="dark"][data-skin="${skin.id}"],`);
      expect(light["--va-accent"], `${skin.id} 亮 accent`).toBe(skin.accentLight);
      expect(light["--va-accent-contrast"], `${skin.id} 亮 accent-contrast 存在`).toBeTruthy();
      expect(light["--va-bg"], `${skin.id} 亮 bg`).toBe(skin.bgLight);
      expect(dark["--va-accent"], `${skin.id} 暗 accent`).toBe(skin.accentDark);
      expect(dark["--va-accent-contrast"], `${skin.id} 暗 accent-contrast 存在`).toBeTruthy();
      expect(dark["--va-bg"], `${skin.id} 暗 bg`).toBe(skin.bgDark);
    }
  });

  it("skins.css 中的皮肤 id 集合 == SKINS 非默认子集（防css加皮肤未登记）", () => {
    // 行首锚定：头注释里的选择器方案示例（[data-skin="x"]）不得混入
    const declared = new Set(
      [...skinsCss.matchAll(/^\[data-skin="([a-z]+)"\]/gm)].map((m) => m[1])
    );
    const registered = new Set(SKINS.filter((s) => s.id !== "calm").map((s) => s.id));
    expect([...declared].sort()).toEqual([...registered].sort());
  });

  it("每皮肤 × 模式块完整覆盖性格令牌（阴影/glass/stage 不可缺项）", () => {
    const chromaticRequired = [
      "--va-shadow-1",
      "--va-shadow-4",
      "--va-shadow-accent",
      "--va-glow-accent",
      "--va-grad-accent-from",
      "--va-stage",
      "--va-stage-raised",
      "--va-surface-glass",
      "--va-surface-raised",
    ];
    // 圆角性格仅在皮肤半径 ≠ Calm 默认时覆盖（porcelain 与默认同档，不写即继承）
    const radiusRequired = [
      "--va-radius-2xs",
      "--va-radius-xs",
      "--va-radius-s",
      "--va-radius-m",
      "--va-radius-l",
    ];
    for (const id of ["porcelain", "ink", "sakura"]) {
      const withRadius = id !== "porcelain";
      for (const [label, selector] of [
        ["亮", `[data-skin="${id}"]:not([data-theme="dark"]):not(.dark) {`],
        ["暗", `[data-theme="dark"][data-skin="${id}"],`],
      ] as const) {
        const block = blockOf(skinsCss, selector);
        for (const token of chromaticRequired) {
          expect(block[token], `${id} ${label} 缺 ${token}`).toBeTruthy();
        }
        if (withRadius) {
          for (const token of radiusRequired) {
            expect(block[token], `${id} ${label} 缺 ${token}`).toBeTruthy();
          }
        }
      }
    }
  });
});
