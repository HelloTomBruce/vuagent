import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createManagement, resolveChannelConfig } from "../src/management.js";

let dir: string;
let file: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "ch-feishu-"));
  file = join(dir, "channels.json");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const ENV = { VUAGENT_TOKEN: "tok", VUAGENT_FEISHU_APP_ID: "cli_x", VUAGENT_FEISHU_APP_SECRET: "sec" };

function writeFeishu(partial: Record<string, unknown>): void {
  writeFileSync(file, JSON.stringify({ feishu: { enabled: true, appId: "cli_x", appSecret: "sec", ...partial } }));
}

describe("createManagement", () => {
  it("非 /api/channel/* 路径返回 null（透传 harness）", async () => {
    const mgmt = createManagement({ file, env: ENV, locksDir: join(dir, "locks") });
    expect(await mgmt.handle(new Request("http://x/api/sessions"))).toBeNull();
    expect(await mgmt.handle(new Request("http://x/api/channel/other"))).toBeNull();
  });

  it("status 免鉴权返回概览", async () => {
    writeFeishu({ allowedUserIds: ["u1"] });
    const mgmt = createManagement({ file, env: ENV, locksDir: join(dir, "locks") });
    const res = (await mgmt.handle(new Request("http://x/api/channel/feishu/status")))!;
    const body = (await res.json()) as { enabled: boolean; configured: boolean };
    expect(body.enabled).toBe(true);
    expect(body.configured).toBe(true);
  });

  it("enable/disable 需 Bearer token；enable 热启 runtime、disable 热停", async () => {
    writeFileSync(file, "{}");
    const log: string[] = [];
    const mgmt = createManagement({ file, env: ENV, locksDir: join(dir, "locks"), log: (m) => log.push(m) });
    let started = 0;
    let stopped = 0;
    mgmt.setRuntime({
      start: async () => void started++,
      stop: async () => void stopped++,
    });

    // 无 token → 401
    const noAuth = await mgmt.handle(
      new Request("http://x/api/channel/feishu/enable", {
        method: "POST",
        body: JSON.stringify({}),
      })
    );
    expect(noAuth?.status).toBe(401);

    // 带 token enable → 200 + runtime 启动 + 文件落盘
    const ok = await mgmt.handle(
      new Request("http://x/api/channel/feishu/enable", {
        method: "POST",
        headers: { authorization: "Bearer tok" },
        body: JSON.stringify({ appId: "cli_x", appSecret: "sec", allowedUserIds: ["u1"] }),
      })
    );
    expect((await ok!.json()) as { ok: boolean }).toMatchObject({ ok: true });
    expect(started).toBe(1);
    const saved = JSON.parse(readFileSync(file, "utf8")) as { feishu?: { enabled: boolean } };
    expect(saved.feishu?.enabled).toBe(true);
    expect(mgmt.isEnabled()).toBe(true);

    // disable → 热停 + 文件 enabled=false
    const off = await mgmt.handle(
      new Request("http://x/api/channel/feishu/disable", {
        method: "POST",
        headers: { authorization: "Bearer tok" },
      })
    );
    expect((await off!.json()) as { enabled: boolean }).toMatchObject({ enabled: false });
    expect(stopped).toBe(1);
    expect(mgmt.isEnabled()).toBe(false);
  });

  it("enable 携带掩码标记 secret → 沿用已存明文不覆盖", async () => {
    writeFeishu({ appSecret: "real-secret", allowedUserIds: [] });
    const mgmt = createManagement({ file, env: ENV, locksDir: join(dir, "locks") });
    mgmt.setRuntime({ start: async () => {}, stop: async () => {} });
    const res = await mgmt.handle(
      new Request("http://x/api/channel/feishu/enable", {
        method: "POST",
        headers: { authorization: "Bearer tok" },
        body: JSON.stringify({ appSecret: "****cret" }),
      })
    );
    expect(res?.status).toBe(200);
    const saved = JSON.parse(readFileSync(file, "utf8")) as { feishu?: { appSecret?: string } };
    expect(saved.feishu?.appSecret).toBe("real-secret");
  });

  it("未配置 token 时为本地基线模式：enable 放行（否则本地开发永远无法启用）", async () => {
    writeFileSync(file, "{}");
    const mgmt = createManagement({
      file,
      env: { VUAGENT_FEISHU_APP_ID: "cli_x", VUAGENT_FEISHU_APP_SECRET: "sec" }, // 无 VUAGENT_TOKEN
      locksDir: join(dir, "locks"),
    });
    mgmt.setRuntime({ start: async () => {}, stop: async () => {} });
    const res = await mgmt.handle(
      new Request("http://x/api/channel/feishu/enable", {
        method: "POST",
        body: JSON.stringify({ appId: "cli_x", appSecret: "sec", allowedUserIds: ["u1"] }),
      })
    );
    expect(res?.status).toBe(200);
    expect(mgmt.isEnabled()).toBe(true);
  });

  it("config 回读需鉴权（配 token 时）；返回已存凭据供面板回填", async () => {
    writeFeishu({ allowedUserIds: ["u1"] });
    const mgmt = createManagement({ file, env: ENV, locksDir: join(dir, "locks") });

    // 无 token → 401
    const noAuth = await mgmt.handle(new Request("http://x/api/channel/feishu/config"));
    expect(noAuth?.status).toBe(401);

    // 带 token → 返回已存 appId/secret/allowlist
    const res = await mgmt.handle(
      new Request("http://x/api/channel/feishu/config", {
        headers: { authorization: "Bearer tok" },
      })
    );
    const body = (await res!.json()) as { appId: string; appSecret: string; token: string; allowedUserIds: string[]; workspace?: string };
    expect(body).toMatchObject({ appId: "cli_x", appSecret: "****" + "sec".slice(-4), allowedUserIds: ["u1"], workspace: "" });
    // server token 也掩码回显（评审 R5：不再明文）
    writeFeishu({ token: "server-tok-1234" });
    const resTok = (await mgmt.handle(
      new Request("http://x/api/channel/feishu/config", { headers: { authorization: "Bearer tok" } })
    ))!;
    const bodyTok = (await resTok.json()) as { token: string };
    expect(bodyTok.token).toBe("****" + "server-tok-1234".slice(-4));

    // 本地基线模式（无 token 配置）→ 免鉴权可读
    writeFileSync(file, JSON.stringify({ feishu: { enabled: true, appId: "a", appSecret: "s", allowedUserIds: [] } }));
    const mgmt2 = createManagement({ file, env: {} });
    const res2 = await mgmt2.handle(new Request("http://x/api/channel/feishu/config"));
    expect(res2?.status).toBe(200);
  });

  it("未配置完整凭据时 getConfig 返回 null", () => {
    writeFileSync(file, JSON.stringify({ feishu: { enabled: true } })); // 缺 appId/secret，env 也不给
    const mgmt = createManagement({ file, env: {} });
    expect(mgmt.getConfig()).toBeNull();
    expect(mgmt.isEnabled()).toBe(false);
  });
});

describe("VUAGENT_CHANNELS_FILE 隔离", () => {
  it("env 指定独立通道文件：dev 与 CLI 的 enable 状态互不影响", async () => {
    const devFile = join(dir, "dev-channels.json");
    const cliFile = join(dir, "cli-channels.json");
    writeFileSync(devFile, JSON.stringify({ feishu: { enabled: true, appId: "dev", appSecret: "d" } }));
    writeFileSync(cliFile, "{}");
    const dev = createManagement({ env: { VUAGENT_CHANNELS_FILE: devFile } });
    const cli = createManagement({ env: { VUAGENT_CHANNELS_FILE: cliFile } });
    expect(dev.isEnabled()).toBe(true); // 各读各的 channels 文件
    expect(cli.isEnabled()).toBe(false);
    const { channelsFileFor } = await import("../src/management.js");
    expect(channelsFileFor({ VUAGENT_CHANNELS_FILE: devFile })).toBe(devFile);
    expect(channelsFileFor({})).toContain(".vuagent");
  });
});

describe("owner 锁门禁（契约 1：单一消费者）", () => {
  it("双实例同 appId：先者 enable 启动，后者 enable → 409 冲突 + runtime 不启动", async () => {
    const locksDir = join(dir, "locks");
    const fileA = join(dir, "a-channels.json");
    const fileB = join(dir, "b-channels.json");
    for (const f of [fileA, fileB]) {
      writeFileSync(f, JSON.stringify({ feishu: { enabled: true, appId: "cli_x", appSecret: "sec", allowedUserIds: ["u1"] } }));
    }
    const startedA: number[] = [];
    const startedB: number[] = [];
    const mgA = createManagement({ file: fileA, env: ENV, locksDir, instanceId: "inst-a" });
    mgA.setRuntime({ start: async () => void startedA.push(1), stop: async () => {} });
    const mgB = createManagement({ file: fileB, env: ENV, locksDir, instanceId: "inst-b" });
    mgB.setRuntime({ start: async () => void startedB.push(1), stop: async () => {} });

    // A 冷启动 → 抢锁成功
    const rA = await mgA.startRuntime();
    expect(rA.ok).toBe(true);
    expect(startedA.length).toBe(1);

    // B enable → 409 冲突（锁跨 channels 文件可见——同一 appId 同一把全局锁）
    const res = (await mgB.handle(
      new Request("http://x/api/channel/feishu/enable", {
        method: "POST",
        headers: { authorization: "Bearer tok" },
        body: JSON.stringify({}),
      })
    ))!;
    expect(res.status).toBe(409);
    const body = (await res.json()) as { ok: boolean; conflict?: { instanceId: string; apiBaseUrl: string } };
    expect(body.ok).toBe(false);
    expect(body.conflict?.instanceId).toBe("inst-a");
    expect(startedB.length).toBe(0); // B 不启动消费

    // B 的 status 暴露冲突方（诊断口径）
    const status = (await mgB.handle(new Request("http://x/api/channel/feishu/status")))!;
    const sb = (await status.json()) as { conflict?: { instanceId: string } };
    expect(sb.conflict?.instanceId).toBe("inst-a");
    expect(mgB.getConflict()?.instanceId).toBe("inst-a");

    // A disable（释放锁）→ B 重试 enable 成功（走真实 API：C4 回滚后 enabled=false，
    // 必须重新 enable 才恢复消费——「面板已启用」等价于「本实例在消费」）
    const off = (await mgA.handle(
      new Request("http://x/api/channel/feishu/disable", {
        method: "POST",
        headers: { authorization: "Bearer tok" },
      })
    ))!;
    expect(off.status).toBe(200);
    const retry = (await mgB.handle(
      new Request("http://x/api/channel/feishu/enable", {
        method: "POST",
        headers: { authorization: "Bearer tok" },
        body: JSON.stringify({}),
      })
    ))!;
    expect(retry.status).toBe(200);
    expect(startedB.length).toBe(1);
    expect(mgB.getConflict()).toBeNull();
  });

  it("同实例 disable→enable 复持同一把锁（不算冲突）", async () => {
    const locksDir = join(dir, "locks2");
    writeFeishu({});
    const started: number[] = [];
    const mgmt = createManagement({ file, env: ENV, locksDir, instanceId: "inst-same" });
    mgmt.setRuntime({ start: async () => void started.push(1), stop: async () => {} });
    const on = await mgmt.handle(
      new Request("http://x/api/channel/feishu/enable", {
        method: "POST",
        headers: { authorization: "Bearer tok" },
        body: JSON.stringify({}),
      })
    );
    expect(on?.status).toBe(200);
    const off = await mgmt.handle(
      new Request("http://x/api/channel/feishu/disable", {
        method: "POST",
        headers: { authorization: "Bearer tok" },
      })
    );
    expect(off?.status).toBe(200);
    const on2 = await mgmt.handle(
      new Request("http://x/api/channel/feishu/enable", {
        method: "POST",
        headers: { authorization: "Bearer tok" },
        body: JSON.stringify({}),
      })
    );
    expect(on2?.status).toBe(200);
    expect(started.length).toBe(2);
  });

  it("dispose 释放锁：后续实例可直接接管", async () => {
    const locksDir = join(dir, "locks3");
    const fileA = join(dir, "a2-channels.json");
    const fileB = join(dir, "b2-channels.json");
    for (const f of [fileA, fileB]) {
      writeFileSync(f, JSON.stringify({ feishu: { enabled: true, appId: "cli_x", appSecret: "sec", allowedUserIds: ["u1"] } }));
    }
    const mgA = createManagement({ file: fileA, env: ENV, locksDir, instanceId: "inst-a2" });
    mgA.setRuntime({ start: async () => {}, stop: async () => {} });
    expect((await mgA.startRuntime()).ok).toBe(true);
    await mgA.dispose();
    const mgB = createManagement({ file: fileB, env: ENV, locksDir, instanceId: "inst-b2" });
    mgB.setRuntime({ start: async () => {}, stop: async () => {} });
    expect((await mgB.startRuntime()).ok).toBe(true); // 无冲突
    expect(mgB.getConflict()).toBeNull();
  });
});

describe("resolveChannelConfig", () => {
  it("env 兜底 baseUrl 默认 PORT 或 6880", () => {
    const cfg = resolveChannelConfig({ feishu: { enabled: true } }, { VUAGENT_FEISHU_APP_ID: "a", VUAGENT_FEISHU_APP_SECRET: "s", VUAGENT_TOKEN: "t" });
    expect(cfg?.baseUrl).toBe("http://127.0.0.1:6880");
    expect(cfg?.token).toBe("t");
    expect(cfg?.allowedUserIds).toEqual([]);
  });
});

describe("steward.mode 接线（契约 3）", () => {
  it("resolveChannelConfig 组装 steward.mode：文件有值用文件值，缺省兜底 steward", () => {
    const cfgA = resolveChannelConfig(
      { feishu: { enabled: true, appId: "a", appSecret: "s", workspace: "w" } },
      {},
    );
    expect(cfgA?.steward).toEqual({ workspace: "w", mode: "steward" });
    const cfgB = resolveChannelConfig(
      { feishu: { enabled: true, appId: "a", appSecret: "s", workspace: "w", mode: "custom" } },
      {},
    );
    expect(cfgB?.steward).toEqual({ workspace: "w", mode: "custom" });
  });
});

describe("管理面安全（评审 R6/R7：status 精简 + enable 字段白名单）", () => {
  it("status 免鉴权只回布尔：不泄露 allowedUserIds/targetChatId", async () => {
    writeFeishu({ allowedUserIds: ["admin-open-id"], targetChatId: "oc_secret" });
    const mgmt = createManagement({ file, env: ENV });
    const res = (await mgmt.handle(new Request("http://x/api/channel/feishu/status")))!;
    const body = (await res.json()) as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(["configured", "enabled"]);
  });

  it("enable 未知字段/内部字段不落盘（focus 不可注入）", async () => {
    writeFileSync(file, "{}");
    const mgmt = createManagement({ file, env: ENV, locksDir: join(dir, "locks") });
    mgmt.setRuntime({ start: async () => {}, stop: async () => {} });
    const res = (await mgmt.handle(
      new Request("http://x/api/channel/feishu/enable", {
        method: "POST",
        headers: { authorization: "Bearer tok" },
        body: JSON.stringify({
          appId: "cli_x", appSecret: "sec",
          focus: { "c1": "s-fake" },           // 内部字段：注入无效
          evilField: "x",                        // 未知字段：丢弃
        }),
      })
    ))!;
    expect(res.status).toBe(200);
    const saved = JSON.parse(readFileSync(file, "utf8")) as { feishu?: Record<string, unknown> };
    expect(saved.feishu?.focus).toBeUndefined();
    expect(saved.feishu?.evilField).toBeUndefined();
    expect(saved.feishu?.appId).toBe("cli_x");
  });

  it("enable baseUrl 只接受 http(s)：外站注入被拒", async () => {
    writeFileSync(file, "{}");
    const mgmt = createManagement({ file, env: ENV, locksDir: join(dir, "locks") });
    mgmt.setRuntime({ start: async () => {}, stop: async () => {} });
    for (const bad of ["ftp://evil.example", "not-a-url"]) {
      const res = (await mgmt.handle(
        new Request("http://x/api/channel/feishu/enable", {
          method: "POST",
          headers: { authorization: "Bearer tok" },
          body: JSON.stringify({ appId: "cli_x", appSecret: "sec", baseUrl: bad }),
        })
      ))!;
      expect(res.status).toBe(400);
    }
  });

  it("enable allowedUserIds 类型校验：非字符串数组 400", async () => {
    writeFileSync(file, "{}");
    const mgmt = createManagement({ file, env: ENV, locksDir: join(dir, "locks") });
    const res = (await mgmt.handle(
      new Request("http://x/api/channel/feishu/enable", {
        method: "POST",
        headers: { authorization: "Bearer tok" },
        body: JSON.stringify({ appId: "cli_x", appSecret: "sec", allowedUserIds: "admin" }),
      })
    ))!;
    expect(res.status).toBe(400);
  });

  it("enable 掩码 token = 未修改（沿用已存明文，不覆盖成掩码串）", async () => {
    writeFeishu({ token: "server-tok-1234" });
    const mgmt = createManagement({ file, env: ENV, locksDir: join(dir, "locks") });
    mgmt.setRuntime({ start: async () => {}, stop: async () => {} });
    const res = (await mgmt.handle(
      new Request("http://x/api/channel/feishu/enable", {
        method: "POST",
        headers: { authorization: "Bearer tok" },
        body: JSON.stringify({ token: "****1234" }),
      })
    ))!;
    expect(res.status).toBe(200);
    const saved = JSON.parse(readFileSync(file, "utf8")) as { feishu?: { token?: string } };
    expect(saved.feishu?.token).toBe("server-tok-1234");
  });
});

describe("M1/M3 对抗性补测（独立评审发现）", () => {
  it("M1: 同实例 enable→enable（不 disable）不自冲突 409，runtime 幂等重启", async () => {
    writeFeishu({});
    const started: number[] = [];
    const mgmt = createManagement({ file, env: ENV, locksDir: join(dir, "locks-m1") }); // 不传 instanceId（生产路径）
    mgmt.setRuntime({ start: async () => void started.push(1), stop: async () => {} });
    const on1 = (await mgmt.handle(
      new Request("http://x/api/channel/feishu/enable", {
        method: "POST",
        headers: { authorization: "Bearer tok" },
        body: JSON.stringify({ appId: "cli_x", appSecret: "sec" }),
      })
    ))!;
    expect(on1.status).toBe(200);
    // 不 disable，直接再次 enable（面板重复保存场景）
    const on2 = (await mgmt.handle(
      new Request("http://x/api/channel/feishu/enable", {
        method: "POST",
        headers: { authorization: "Bearer tok" },
        body: JSON.stringify({ appId: "cli_x", appSecret: "sec" }),
      })
    ))!;
    expect(on2.status).toBe(200); // 不 409（instanceId 实例内稳定）
    expect(started.length).toBe(2);
  });

  it("M3: 持有者被接管后心跳回调停止本实例 runtime（双消费者防线）", async () => {
    vi.useFakeTimers();
    try {
      writeFeishu({});
      const started: number[] = [];
      const stopped: number[] = [];
      const mgmt = createManagement({ file, env: ENV, locksDir: join(dir, "locks-m3"), instanceId: "inst-a" });
      mgmt.setRuntime({ start: async () => void started.push(1), stop: async () => void stopped.push(1) });
      expect((await mgmt.startRuntime()).ok).toBe(true);
      expect(started).toHaveLength(1);
      // 模拟他人接管：改写锁文件（心跳周期内被覆盖）
      const { readOwnerLock } = await import("../src/owner-lock.js");
      const { readdirSync } = await import("node:fs");
      const lockDir = join(dir, "locks-m3");
      const lockFile = join(lockDir, readdirSync(lockDir).find((f) => f.endsWith(".json"))!);
      const orig = readOwnerLock(lockFile)!;
      writeFileSync(
        lockFile,
        JSON.stringify({ ...orig, instanceId: "inst-b", heartbeatAt: Date.now() })
      );
      // 快进一个心跳周期：回调检测到易主 → 停本实例 runtime + 记录冲突方
      await vi.advanceTimersByTimeAsync(30_000);
      expect(stopped).toHaveLength(1); // 本实例 runtime 已停（不再双消费）
      expect(mgmt.getConflict()?.instanceId).toBe("inst-b");
    } finally {
      vi.useRealTimers();
    }
  });
});
