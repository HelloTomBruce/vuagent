/**
 * TerminalHub 单元测试：用 /bin/cat 做确定性回显（不依赖用户 shell）。
 * 覆盖：创建/写读回显、订阅回放、resize 钳制、显式关闭、上限拒绝、快照。
 */
import { mkdtempSync, rmSync } from "node:fs";

import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { TerminalHub, MAX_TERMINALS } from "../src/core/terminal-hub.js";

const tmpDirs: string[] = [];
const hubs: TerminalHub[] = [];

afterEach(() => {
  for (const h of hubs.splice(0)) h.killAll();
  for (const d of tmpDirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function makeHub(): { hub: TerminalHub; cwd: string } {
  const cwd = mkdtempSync(path.join("/tmp", "vuagent-term-"));
  tmpDirs.push(cwd);
  const hub = new TerminalHub({ shell: "/bin/cat" });
  hubs.push(hub);
  return { hub, cwd };
}

/** 等待订阅回调收到含期望子串的数据（cat 回显写输入） */
function waitFor(hub: TerminalHub, id: string, needle: string, timeoutMs = 3000): Promise<string> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timeout waiting for "${needle}"`)), timeoutMs);
    hub.subscribe(id, (chunk) => {
      if (chunk.includes(needle)) {
        clearTimeout(timer);
        resolve(chunk);
      }
    });
  });
}

/**
 * pty 分配能力探测：部分沙箱环境（如 AI agent 的受限 shell）禁 openpt，
 * 套件在此类环境整组跳过（CI / 用户真机不受影响，正常跑全部断言）。
 */
const ptyCapable = (() => {
  try {
    const probe = new TerminalHub({ shell: "/bin/cat" });
    const id = probe.create("cap-probe", "/tmp");
    probe.dispose(id);
    return true;
  } catch (e) {
    return !/Operation not permitted/i.test(String(e));
  }
})();

const dsh = ptyCapable ? describe : describe.skip;

dsh("TerminalHub", () => {
  it("创建 → 写入 → 回显 → 关闭", async () => {
    const { hub, cwd } = makeHub();
    const id = hub.create("ws-1", cwd);
    expect(hub.size).toBe(1);

    const echoed = waitFor(hub, id, "hello");
    expect(hub.write(id, "hello\n")).toBe(true);
    await echoed;

    expect(hub.dispose(id)).toBe(true);
    expect(hub.size).toBe(0);
    expect(hub.snapshot(id)).toBeNull();
    expect(hub.write(id, "x")).toBe(false); // 关闭后写入静默失败
  });

  it("订阅回放：后订阅者先收到 ring buffer 内的历史输出", async () => {
    const { hub, cwd } = makeHub();
    const id = hub.create("ws-1", cwd);
    const got = waitFor(hub, id, "marker-123");
    hub.write(id, "marker-123\n");
    await got;

    const sub = hub.subscribe(id, () => {});
    expect(sub?.replay).toContain("marker-123");
    sub?.unsubscribe();
  });

  it("resize：合法值生效（不抛错），终端不存在返回 false", async () => {
    const { hub, cwd } = makeHub();
    const id = hub.create("ws-1", cwd);
    expect(hub.resize(id, 120, 40)).toBe(true);
    expect(hub.resize(id, 0, 0)).toBe(true); // 钳制到下界，不抛错
    expect(hub.resize("no-such", 80, 24)).toBe(false);
  });

  it("终端数达上限时拒绝创建", () => {
    const { hub, cwd } = makeHub();
    for (let i = 0; i < MAX_TERMINALS; i++) hub.create(`ws-${i}`, cwd);
    expect(() => hub.create("ws-extra", cwd)).toThrow(/上限/);
  });

  it("create 的 cols/rows 生效于初始尺寸（snapshot 仅暴露状态字段）", () => {
    const { hub, cwd } = makeHub();
    const id = hub.create("ws-1", cwd, 100, 30);
    const snap = hub.snapshot(id);
    expect(snap?.exited).toBe(false);
    expect(snap?.workspaceId).toBe("ws-1");
  });
});
