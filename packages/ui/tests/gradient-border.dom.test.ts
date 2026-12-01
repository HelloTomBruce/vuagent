// @vitest-environment happy-dom
/**
 * VaGradientBorder dom 测试（TASK-109）：static/running 变体类、from/to/width/speed
 * 变量绑定（数字 ms 归一）、slot 渲染；running 光环 keyframes 命名
 * （va-<组件>-<动作>）与 reduced-motion 静止分支的 CSS 静态断言。
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { mount } from "@vue/test-utils";
import VaGradientBorder from "../src/components/gradient-border/VaGradientBorder.vue";

// happy-dom 环境的全局 URL 实现会劫持 new URL 相对解析（fs 拒绝非 file 协议），
// 统一走 fileURLToPath + path.resolve（对齐 agent-renderer.dom.test.ts 口径）
const here = path.dirname(fileURLToPath(import.meta.url));
const css = fs.readFileSync(path.resolve(here, "../src/components/gradient-border/VaGradientBorder.css"), "utf8");

describe("VaGradientBorder（dom 挂载）", () => {
  it("默认 static：变体类 + 边宽/端点色缺省（accent 渐变 token），slot 渲染", () => {
    const w = mount(VaGradientBorder, { slots: { default: "<span>运行日志</span>" } });
    expect(w.classes()).toEqual(["va-gborder", "va-gborder--static"]);
    expect(w.text()).toContain("运行日志");
    const style = w.attributes("style") ?? "";
    expect(style).toContain("--va-gb-w: 1px");
    expect(style).toContain("--va-gb-from: var(--va-grad-accent-from, #c2410c)");
    expect(style).toContain("--va-gb-to: var(--va-grad-accent-to, #2563eb)");
    expect(style).not.toContain("--va-gb-speed");
  });

  it("running：变体类；speed 字符串原样、数字归一为 ms", () => {
    const sec = mount(VaGradientBorder, { props: { variant: "running", speed: "2.4s" } });
    expect(sec.classes()).toContain("va-gborder--running");
    expect(sec.attributes("style")).toContain("--va-gb-speed: 2.4s");

    const ms = mount(VaGradientBorder, { props: { variant: "running", speed: 2200 } });
    expect(ms.attributes("style")).toContain("--va-gb-speed: 2200ms");
  });

  it("width / from / to 覆盖绑定", () => {
    const w = mount(VaGradientBorder, { props: { width: 2, from: "#111111", to: "#eeeeee" } });
    const style = w.attributes("style") ?? "";
    expect(style).toContain("--va-gb-w: 2px");
    expect(style).toContain("--va-gb-from: #111111");
    expect(style).toContain("--va-gb-to: #eeeeee");
  });
});

describe("VaGradientBorder.css 静态断言", () => {
  it("双背景手法：fill 图像层在 top（padding-box）+ 渐变在 border-box", () => {
    // 回归守卫（修复「边框完全不可见」与「内区被渐变铺满」两个 bug 后的口径）：
    // 1. background 简写里 <color> 只能出现在最后一层——「<color> padding-box, …」
    //    是无效语法，整条声明被浏览器静默丢弃（旧写法，边框从未画出来过）；
    // 2. 颜色挪到最后一层会变成 background-color（画在最底）→ 内区被渐变铺满。
    //    正确解：fill 转「自身到自身」的图像层放第一层（最顶）遮内区。
    const staticBlock = css.match(/\.va-gborder--static\s*\{[^}]*\}/)?.[0] ?? "";
    const fillLayer = staticBlock.indexOf("linear-gradient(var(--va-gb-fill");
    const gradLayer = staticBlock.indexOf("linear-gradient(var(--va-gb-angle");
    expect(fillLayer).toBeGreaterThan(-1);
    expect(gradLayer).toBeGreaterThan(fillLayer); // 图像 fill 在前（顶层），渐变在后
    expect(staticBlock).toMatch(/padding-box,\s*$/m); // fill 层 clip 是 padding-box
    expect(staticBlock).toContain("border-box;"); // 渐变层 clip 是 border-box
    // 不允许回退成「裸颜色当背景层」的旧写法
    expect(staticBlock).not.toMatch(/var\(--va-gb-fill[^)]*\)\s+padding-box/);
  });

  it("running 同口径：fill 图像层在 top，conic 光环在 border-box", () => {
    const runBlock = css.match(/\.va-gborder--running\s*\{[^}]*\}/)?.[0] ?? "";
    const fillLayer = runBlock.indexOf("linear-gradient(var(--va-gb-fill");
    const conicLayer = runBlock.indexOf("conic-gradient(from var(--va-gb-spin");
    expect(fillLayer).toBeGreaterThan(-1);
    expect(conicLayer).toBeGreaterThan(fillLayer);
    expect(runBlock).not.toMatch(/var\(--va-gb-fill[^)]*\)\s+padding-box/);
  });

  it("running：conic 光环 + @property 注册角度 + keyframes 命名 va-gradient-border-spin", () => {
    expect(css).toMatch(/\.va-gborder--running\s*\{[^}]*conic-gradient\(from var\(--va-gb-spin/);
    expect(css).toContain("@property --va-gb-spin");
    // 命名约定 va-<组件>-<动作>
    expect(css).toContain("@keyframes va-gradient-border-spin");
    expect(css).toMatch(/animation:\s*va-gradient-border-spin[^;]*--va-dur-loop, 1\.8s/);
    expect(css).toMatch(/@keyframes va-gradient-border-spin\s*\{[^}]*--va-gb-spin:\s*360deg/);
  });

  it("reduced-motion：光环静止（animation: none → 停在静态 conic 渐变）", () => {
    const idx = css.indexOf("@media (prefers-reduced-motion: reduce)");
    expect(idx).toBeGreaterThan(-1);
    const block = css.slice(idx);
    expect(block).toMatch(/\.va-gborder--running\s*\{\s*animation:\s*none/);
  });
});
