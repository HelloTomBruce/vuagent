/**
 * 全组件 SSR 渲染冒烟 sweep（与 apps/playground/src/sweep-main.ts 浏览器 sweep 同源 fixture）：
 * ① 无 props 渲染（防御性组件直接通过）；
 * ② 抛错组件以「最小可行 props」重试（必需数据 props by design 的组件，如 charts/forms，
 *    传空数组/空串渲染空态）——两态都失败才判定为渲染缺陷。
 *
 * 附带产出（B2 期测试缺口盘点）：89 组件中 49 个无 props 即渲染（防御性），
 * 40 个需要最小数据 props（清单见 MINIMAL_PROPS）。
 */
import { describe, expect, it } from "vitest";
import { renderToString } from "@vue/server-renderer";
import { h } from "vue";
import * as UI from "../src/index";
import { MINIMAL_PROPS } from "./fixtures/minimal-props";

const componentNames = Object.keys(UI)
  .filter((k) => /^Va[A-Z]/.test(k))
  .sort();

;

async function renderOnce(name: string, props: Record<string, unknown>): Promise<string> {
  const component = (UI as Record<string, unknown>)[name] as Parameters<typeof h>[0];
  return renderToString(h(component, props));
}

describe("全组件清单完整性", () => {
  it(`导出 ${componentNames.length} 个 Va* 组件（≥88，对齐 registry 89 条目）`, () => {
    expect(componentNames.length).toBeGreaterThanOrEqual(88);
    for (const key of ["VaButton", "VaAgentChat", "VaMessageStream", "VaComposer", "VaApprovalCard"]) {
      expect(componentNames).toContain(key);
    }
  });
});

describe.each(componentNames.map((name) => [name]))("%s SSR 渲染冒烟", (name) => {
  it("可渲染（无 props 或最小 props）", async () => {
    expect((UI as Record<string, unknown>)[name]).toBeTruthy();
    let firstError: unknown = null;
    try {
      await renderOnce(name, {});
    } catch (err) {
      firstError = err;
    }
    if (firstError === null) return; // 防御性组件：无 props 直接过

    // 需要数据 props 的组件：以最小可行 props 重试
    const minimal = MINIMAL_PROPS[name];
    try {
      const html = await renderOnce(name, minimal ?? {});
      expect(typeof html).toBe("string");
    } catch {
      // 双败 = 渲染缺陷（如实抛出首个错误便于定位）
      throw firstError;
    }
  });
});
