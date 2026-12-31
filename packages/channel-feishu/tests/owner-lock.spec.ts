import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  acquireOwnerLock,
  channelLockFile,
  heartbeatOwnerLock,
  isProcessAlive,
  ownerLockUsable,
  readOwnerLock,
  releaseOwnerLock,
  type ChannelOwner,
} from "../src/owner-lock.js";

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "ch-lock-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const lockFile = () => channelLockFile(dir, "feishu", "cli_x");

function owner(instanceId: string, heartbeatAt = 0, pid = process.pid): ChannelOwner {
  return {
    instanceId,
    pid,
    apiBaseUrl: `http://127.0.0.1:688${instanceId.length}`,
    channelsFile: `/tmp/${instanceId}.json`,
    heartbeatAt,
  };
}

describe("owner-lock（契约 1：单一消费者）", () => {
  it("首例抢锁成功并落盘完整身份", () => {
    const file = lockFile();
    const r = acquireOwnerLock(file, owner("a"));
    expect(r.acquired).toBe(true);
    expect(r.conflict).toBeNull();
    const saved = readOwnerLock(file);
    expect(saved?.instanceId).toBe("a");
    expect(saved?.pid).toBe(process.pid);
    expect(saved?.apiBaseUrl).toContain("127.0.0.1");
    expect((saved?.heartbeatAt ?? 0)).toBeGreaterThan(0);
  });

  it("他人持有未过期锁 → 拒绝并返回冲突方（同一 appId 跨实例可见）", () => {
    const file = lockFile();
    const t0 = 1_000_000;
    // 先用「a + 注入时钟」占锁
    expect(acquireOwnerLock(file, owner("a"), { now: t0 }).acquired).toBe(true);
    // b 在 TTL 内抢锁 → 拒绝 + conflict 指向 a
    const r = acquireOwnerLock(file, owner("b"), { now: t0 + 30_000 });
    expect(r.acquired).toBe(false);
    expect(r.conflict?.instanceId).toBe("a");
  });

  it("心跳过期（>90s）→ 后来者可接管", () => {
    const file = lockFile();
    const t0 = 1_000_000;
    acquireOwnerLock(file, owner("a"), { now: t0 });
    const r = acquireOwnerLock(file, owner("b"), { now: t0 + 91_000 });
    expect(r.acquired).toBe(true);
    expect(readOwnerLock(file)?.instanceId).toBe("b");
  });

  it("持有者 pid 已死（但心跳未过期）→ 可接管", async () => {
    const file = lockFile();
    // 起一个立刻退出的子进程拿到一个确定已死的 pid
    const child = spawn(process.execPath, ["-e", "process.exit(0)"]);
    await new Promise<void>((resolve) => child.on("exit", () => resolve()));
    const deadPid = child.pid!;
    expect(isProcessAlive(deadPid)).toBe(false);
    const t0 = Date.now();
    acquireOwnerLock(file, owner("a", t0, deadPid));
    expect(ownerLockUsable({ ...owner("a"), heartbeatAt: t0, pid: deadPid }, Date.now())).toBe(false);
    const r = acquireOwnerLock(file, owner("b"));
    expect(r.acquired).toBe(true);
  });

  it("同实例重复 acquire = 续持（幂等，不算冲突）", () => {
    const file = lockFile();
    acquireOwnerLock(file, owner("a"));
    const r = acquireOwnerLock(file, owner("a"));
    expect(r.acquired).toBe(true);
    expect(r.conflict).toBeNull();
  });

  it("心跳只刷新自己的锁；被接管后不回踩", () => {
    const file = lockFile();
    const t0 = 1_000_000;
    acquireOwnerLock(file, owner("a"), { now: t0 });
    // 锁过期，b 接管
    acquireOwnerLock(file, owner("b"), { now: t0 + 91_000 });
    // a 的心跳不再生效
    heartbeatOwnerLock(file, "a");
    expect(readOwnerLock(file)?.instanceId).toBe("b");
    // b 的心跳刷新 heartbeatAt
    const before = readOwnerLock(file)?.heartbeatAt ?? 0;
    heartbeatOwnerLock(file, "b");
    expect(readOwnerLock(file)?.heartbeatAt).toBeGreaterThanOrEqual(before);
  });

  it("release 只删自己的锁；他人锁不动", () => {
    const file = lockFile();
    acquireOwnerLock(file, owner("b"), { now: Date.now() });
    releaseOwnerLock(file, "a"); // a 不是持有者 → 无操作
    expect(readOwnerLock(file)?.instanceId).toBe("b");
    releaseOwnerLock(file, "b");
    expect(readOwnerLock(file)).toBeNull();
  });

  it("锁文件损坏（非法 JSON）→ 视为无锁可抢", () => {
    const file = lockFile();
    writeFileSync(file, "{not json");
    const r = acquireOwnerLock(file, owner("a"));
    expect(r.acquired).toBe(true);
    expect(JSON.parse(readFileSync(file, "utf8")).instanceId).toBe("a");
  });
});
