/**
 * useStickToBottom 行为测试（node 环境：stub rAF + 伪造滚动元素）
 * （自 apps/playground console 版平移进库，TASK-044）
 *
 * 回归目标：流式输出期间用户上翻时，自动滚动不得再把视口拽回底部
 * （此前每个 SSE 数据块都无条件 scrollTop = scrollHeight，与用户滚轮打架导致卡顿）。
 */
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { ref } from "vue";
import { useStickToBottom, BOTTOM_THRESHOLD_PX } from "../src/composables/useStickToBottom";

/** 伪造滚动容器（jsdom 之外的 node 环境下直接以对象字面量模拟几何量） */
function fakeScrollEl() {
  // 保持可变对象类型（HTMLElement 的 scrollHeight/clientHeight 是只读属性），
  // 传入 composable 时统一断言为 HTMLElement
  return { scrollTop: 0, scrollHeight: 1000, clientHeight: 400 };
}

function asEl(el: ReturnType<typeof fakeScrollEl>) {
  return ref(el as unknown as HTMLElement);
}

/** 手动执行一帧（rAF 以 setTimeout(0) stub） */
async function flushFrame() {
  await new Promise((r) => setTimeout(r, 0));
}

describe("useStickToBottom", () => {
  beforeEach(() => {
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) =>
      setTimeout(() => cb(performance.now()), 0) as unknown as number
    );
    vi.stubGlobal("cancelAnimationFrame", (id: number) => clearTimeout(id));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("钉底状态下流式调用会滚到底部", async () => {
    const el = fakeScrollEl();
    el.scrollTop = el.scrollHeight - el.clientHeight; // 600，贴底
    const { scrollToBottom, dispose } = useStickToBottom(asEl(el));

    el.scrollHeight = 1200; // 新内容进来
    scrollToBottom();
    await flushFrame();

    expect(el.scrollTop).toBe(1200);
    dispose();
  });

  it("用户上翻超过阈值后，流式调用不再强制滚动", async () => {
    const el = fakeScrollEl();
    el.scrollTop = el.scrollHeight - el.clientHeight;
    const { scrollToBottom, onScroll, isPinned, dispose } = useStickToBottom(asEl(el));

    // 用户上翻：距底远超阈值
    el.scrollTop = 100;
    onScroll();
    expect(isPinned.value).toBe(false);

    el.scrollHeight = 2000; // 流式内容持续增长
    scrollToBottom();
    scrollToBottom();
    await flushFrame();

    expect(el.scrollTop).toBe(100); // 阅读位置保持稳定
    dispose();
  });

  it("用户滚回底部后恢复跟随", async () => {
    const el = fakeScrollEl();
    el.scrollTop = el.scrollHeight - el.clientHeight;
    const { scrollToBottom, onScroll, isPinned, dispose } = useStickToBottom(asEl(el));

    el.scrollTop = 0;
    onScroll();
    expect(isPinned.value).toBe(false);

    // 滚回阈值以内
    el.scrollTop = el.scrollHeight - el.clientHeight - (BOTTOM_THRESHOLD_PX - 1);
    onScroll();
    expect(isPinned.value).toBe(true);

    el.scrollHeight = 1500;
    scrollToBottom();
    await flushFrame();
    expect(el.scrollTop).toBe(1500);
    dispose();
  });

  it("force 通道无视钉底状态（发送消息/切换会话）", async () => {
    const el = fakeScrollEl();
    el.scrollTop = 0; // 用户在很靠上的位置
    const { scrollToBottom, onScroll, isPinned, dispose } = useStickToBottom(asEl(el));
    onScroll();
    expect(isPinned.value).toBe(false);

    scrollToBottom({ force: true });
    await flushFrame();
    expect(el.scrollTop).toBe(el.scrollHeight);
    dispose();
  });

  it("同一帧内多次调用合并为一次滚动执行（只写一次 scrollTop）", async () => {
    const el = fakeScrollEl();
    // 计数写入而非 rAF 次数：收敛期会在后续帧继续校正，但同一帧内必须只执行一次
    let writes = 0;
    const raw = el.scrollTop;
    Object.defineProperty(el, "scrollTop", {
      get: () => raw,
      set: (v: number) => {
        writes += 1;
        (el as any).__raw = v;
      },
    });
    Object.defineProperty(el, "__raw", { value: 0, writable: true, configurable: true });

    const { scrollToBottom, dispose } = useStickToBottom(asEl(el));
    scrollToBottom();
    scrollToBottom();
    scrollToBottom();
    await flushFrame();

    expect(writes).toBe(1);
    dispose();
  });

  it("force 后布局迟到（scrollHeight 晚一帧才长高）仍能真正到底", async () => {
    const el = fakeScrollEl();
    el.scrollHeight = 670;
    el.clientHeight = 670;
    const { scrollToBottom, dispose } = useStickToBottom(asEl(el));

    // 调用时刻内容尚未长高（实测历史加载：写入时 scrollHeight=视口高）
    scrollToBottom({ force: true });
    await flushFrame();
    expect(el.scrollTop).toBe(670);

    // 布局生效后内容变高：校正窗口内应继续贴底
    el.scrollHeight = 2427;
    await flushFrame();
    await flushFrame();
    expect(el.scrollTop).toBe(2427);
    dispose();
  });

  it("关注期内用户输入（wheel/touch）上翻：立即停止跟随（不拽回）", async () => {
    const el = fakeScrollEl();
    const { scrollToBottom, onUserScrollIntent, isPinned, dispose } = useStickToBottom(asEl(el));

    scrollToBottom({ force: true });
    await flushFrame();

    // 用户在关注期内向上滚：只有「输入意图」才是权威信号
    el.scrollTop = 100;
    el.scrollHeight = 2427;
    onUserScrollIntent();
    expect(isPinned.value).toBe(false);

    await flushFrame();
    await flushFrame();
    expect(el.scrollTop).toBe(100);
    dispose();
  });

  it("关注期内的滚动事件（滚动锚定/行物化导致的偏移）不解除跟随", async () => {
    const el = fakeScrollEl();
    const { scrollToBottom, onScroll, isPinned, dispose } = useStickToBottom(asEl(el));

    scrollToBottom({ force: true });
    await flushFrame();

    // 模拟浏览器滚动锚定改写了 scrollTop，且内容长高：几何量看起来「已上翻」
    el.scrollTop = 900;
    el.scrollHeight = 2427;
    onScroll();

    expect(isPinned.value).toBe(true); // 仍是钉底：跟随不应被自身/浏览器调整掐断
    dispose();
  });

  it("force 后用户上翻：后续流式跟随不再写入（防「边渲染边拽回」）", async () => {
    const el = fakeScrollEl();
    const { scrollToBottom, onUserScrollIntent, isPinned, dispose } = useStickToBottom(asEl(el));

    scrollToBottom({ force: true });
    await flushFrame(); // 强制收敛：到底

    // 用户上翻（force 收敛期内也以用户意图为准）
    el.scrollTop = 200;
    el.scrollHeight = 1400;
    onUserScrollIntent();
    expect(isPinned.value).toBe(false);

    const base = el.scrollTop;
    scrollToBottom(); // 流式跟随调用（非 force）
    await flushFrame();
    await flushFrame();

    expect(el.scrollTop).toBe(base); // 一个字节都不许写
    dispose();
  });

  it("非 force 调用不进入收敛期：内容迟到的长高不再被追加写入", async () => {
    const el = fakeScrollEl();
    let writes = 0;
    Object.defineProperty(el, "scrollTop", {
      get: () => 0,
      set: () => {
        writes += 1;
      },
    });
    const { scrollToBottom, dispose } = useStickToBottom(asEl(el));

    scrollToBottom(); // 普通跟随（钉底）
    await flushFrame();
    expect(writes).toBe(1);

    el.scrollHeight = 1800; // 内容随后长高
    await flushFrame();
    await flushFrame();
    expect(writes).toBe(1); // 无收敛 → 不追加写入（下次内容变化会再调用一次）
    dispose();
  });

  it("dispose 取消待执行的滚动", async () => {
    const el = fakeScrollEl();
    const { scrollToBottom, dispose } = useStickToBottom(asEl(el));
    scrollToBottom({ force: true });
    dispose();
    await flushFrame();
    expect(el.scrollTop).toBe(0);
  });
});
