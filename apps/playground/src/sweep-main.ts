/**
 * 全组件浏览器渲染 sweep 驱动（B2 全组件测试）：
 * 真实浏览器逐个挂载 @vuagent/ui 全部 Va* 组件，采集
 * ① 挂载异常 ② Vue warnHandler 警告 ③ console.error ④ window.onerror ⑤ DOM 产出。
 * 驱动 API：window.__SWEEP__.list() / mountOne(name) / runAll() / results
 * fixture：MINIMAL_PROPS 来自 packages/ui/tests/fixtures/minimal-props.ts（单一事实源，与 SSR 冒烟共用）。
 */
import { createApp, h, type App } from "vue";
import "@vuagent/ui/tokens.css";
import "./showcase/showcase.css";
import * as UI from "@vuagent/ui";
import { MINIMAL_PROPS } from "../../../packages/ui/tests/fixtures/minimal-props";

;

const componentNames = Object.keys(UI)
  .filter((k) => /^Va[A-Z]/.test(k))
  .sort();

const stage = document.getElementById("stage")!;
const progressEl = document.getElementById("progress")!;

/** 噪音采集器：每次挂载重置 */
function makeCapture() {
  const warnings: string[] = [];
  const errors: string[] = [];
  const origError = console.error;
  const origWarn = console.warn;
  console.error = (...args: unknown[]) => {
    errors.push(args.map((a) => (typeof a === "string" ? a : String(a))).join(" ").slice(0, 200));
  };
  console.warn = (...args: unknown[]) => {
    warnings.push(args.map((a) => (typeof a === "string" ? a : String(a))).join(" ").slice(0, 200));
  };
  return {
    warnings,
    errors,
    restore() {
      console.error = origError;
      console.warn = origWarn;
    },
  };
}

async function mountOne(name: string): Promise<SweepResult> {
  const component = (UI as Record<string, unknown>)[name];
  if (!component) return { name, ok: false, warnings: [], errors: ["导出值为空"], htmlLen: 0, domNodes: 0 };
  const capture = makeCapture();
  stage.innerHTML = "";
  let app: App | null = null;
  let windowError: string | null = null;
  const onErr = (e: ErrorEvent) => {
    if (e.message && !e.message.includes("ResizeObserver")) windowError = e.message.slice(0, 200);
  };
  window.addEventListener("error", onErr);
  try {
    app = createApp({ render: () => h(component as never, MINIMAL_PROPS[name] ?? {}) });
    app.config.warnHandler = (msg) => capture.warnings.push(String(msg).slice(0, 200));
    app.mount(stage);
  } catch (err) {
    capture.errors.push(`mount throw: ${String(err).slice(0, 200)}`);
  }
  // 两个 rAF：让挂载后的异步渲染（ResizeObserver/定时器首帧）暴露错误。
  // 监听必须在异步窗口结束后才移除（此前在 finally 里同步移除，窗口期的
  // window.onerror 无人捕获——注释与实现不符，评审 N5）。
  return new Promise<SweepResult>((resolve) => {
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        window.removeEventListener("error", onErr);
        const htmlLen = stage.innerHTML.length;
        const domNodes = stage.querySelectorAll("*").length;
        app?.unmount();
        stage.innerHTML = "";
        capture.restore();
        const errors = [...capture.errors];
        if (windowError) errors.push(`window.onerror: ${windowError}`);
        resolve({
          name,
          ok: errors.length === 0,
          warnings: capture.warnings.slice(0, 3),
          errors: errors.slice(0, 3),
          htmlLen,
          domNodes,
        });
      }),
    );
  });
}

interface SweepResult {
  name: string;
  ok: boolean;
  warnings: string[];
  errors: string[];
  htmlLen: number;
  domNodes: number;
}

const results: SweepResult[] = [];
let running = false;

async function runAll(): Promise<{ summary: unknown; failures: SweepResult[]; warningHeads: Array<{ name: string; head: string }> }> {
  if (running) return { summary: { state: "已在运行" }, failures: [], warningHeads: [] };
  running = true;
  results.length = 0;
  for (let i = 0; i < componentNames.length; i++) {
    const name = componentNames[i];
    progressEl.textContent = `sweep ${i + 1}/${componentNames.length}：${name}`;
    const r = await mountOne(name);
    results.push(r);
    progressEl.textContent = `sweep ${i + 1}/${componentNames.length}：${name} ${r.ok ? "✅" : "❌ " + (r.errors[0] || "")}`;
  }
  running = false;
  const failures = results.filter((r) => !r.ok);
  const warningHeads = results
    .filter((r) => r.warnings.length > 0)
    .map((r) => ({ name: r.name, head: r.warnings[0] }));
  const summary = {
    total: results.length,
    ok: results.filter((r) => r.ok).length,
    failed: failures.length,
    withWarnings: warningHeads.length,
    zeroDom: results.filter((r) => r.domNodes === 0).length,
  };
  progressEl.textContent = `sweep 完成：${summary.ok}/${summary.total} 通过，${summary.failed} 失败，${summary.withWarnings} 有警告，${summary.zeroDom} 零 DOM`;
  return { summary, failures, warningHeads };
}

window.__SWEEP__ = {
  names: componentNames,
  list: () => componentNames,
  mountOne,
  runAll,
  get results() {
    return results;
  },
};

progressEl.textContent = `就绪：${componentNames.length} 个组件。调用 window.__SWEEP__.runAll() 开始`;

declare global {
  interface Window {
    __SWEEP__: {
      names: string[];
      list: () => string[];
      mountOne: (name: string) => Promise<SweepResult>;
      runAll: () => Promise<{ summary: unknown; failures: SweepResult[]; warningHeads: Array<{ name: string; head: string }> }>;
      results: SweepResult[];
    };
  }
}
