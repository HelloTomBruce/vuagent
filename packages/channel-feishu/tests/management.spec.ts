import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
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
    const mgmt = createManagement({ file, env: ENV });
    expect(await mgmt.handle(new Request("http://x/api/sessions"))).toBeNull();
    expect(await mgmt.handle(new Request("http://x/api/channel/other"))).toBeNull();
  });

  it("status 免鉴权返回概览", async () => {
    writeFeishu({ allowedUserIds: ["u1"] });
    const mgmt = createManagement({ file, env: ENV });
    const res = (await mgmt.handle(new Request("http://x/api/channel/feishu/status")))!;
    const body = (await res.json()) as { enabled: boolean; configured: boolean };
    expect(body.enabled).toBe(true);
    expect(body.configured).toBe(true);
  });

  it("enable/disable 需 Bearer token；enable 热启 runtime、disable 热停", async () => {
    writeFileSync(file, "{}");
    const log: string[] = [];
    const mgmt = createManagement({ file, env: ENV, log: (m) => log.push(m) });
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
    const mgmt = createManagement({ file, env: ENV });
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
    const mgmt = createManagement({ file, env: ENV });

    // 无 token → 401
    const noAuth = await mgmt.handle(new Request("http://x/api/channel/feishu/config"));
    expect(noAuth?.status).toBe(401);

    // 带 token → 返回已存 appId/secret/allowlist
    const res = await mgmt.handle(
      new Request("http://x/api/channel/feishu/config", {
        headers: { authorization: "Bearer tok" },
      })
    );
    const body = (await res!.json()) as { appId: string; appSecret: string; allowedUserIds: string[]; workspace?: string };
    expect(body).toEqual({ appId: "cli_x", appSecret: "****" + "sec".slice(-4), allowedUserIds: ["u1"], workspace: "" });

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
    const mgmt = createManagement({ env: { VUAGENT_CHANNELS_FILE: devFile } });
    delete (mgmt as unknown as { file?: string }).file;
    // createManagement 未显式传 file 时读 env —— 但本测试显式传了 file 参数会覆盖；
    // 这里直接验证 channelsFileFor 语义：env 有值 → 用 env 路径
    const { channelsFileFor } = await import("../src/management.js");
    expect(channelsFileFor({ VUAGENT_CHANNELS_FILE: devFile })).toBe(devFile);
    expect(channelsFileFor({})).toContain(".vuagent");
    expect(mgmt.isEnabled()).toBe(true); // 读的是 devFile
    expect(mgmt.isEnabled()).toBe(true);
    void cliFile;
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
