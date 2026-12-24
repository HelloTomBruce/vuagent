import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SettingsRepository, SQLiteStorageDriver } from "@vuagent/server";
import { resolveEffectiveLlm, ENVOY_PROVIDER_KEY_ENV } from "../src/llm-source.js";

let dir: string;
let db: SQLiteStorageDriver;
let settings: SettingsRepository;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "envoy-llm-"));
  db = new SQLiteStorageDriver(path.join(dir, "harness.db"));
  settings = new SettingsRepository(db);
});

afterEach(async () => {
  db.close();
  await rm(dir, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

describe("LLM 三级来源（envoy-design.md §7）", () => {
  it("空库自动播种语义：③ 无声明 → 播种默认档案，source=profile（播种是档案，不是 env）", async () => {
    const result = await resolveEffectiveLlm(undefined, settings);
    expect(result.source).toBe("profile");
    expect(result.profile.isDefault).toBe(true);
  });

  it("① BYO：档案字段来自信封、密钥走 env 注入（红线：信封无密钥字段）", async () => {
    vi.stubEnv(ENVOY_PROVIDER_KEY_ENV, "sk-envoy-test");
    const result = await resolveEffectiveLlm(
      { byo: { baseUrl: "https://gate.example.com/v1", model: "glm-4.5" } },
      settings
    );
    expect(result.source).toBe("byo");
    expect(result.profile.baseUrl).toBe("https://gate.example.com/v1");
    expect(result.profile.model).toBe("glm-4.5");
    expect(result.profile.apiKey).toBe("sk-envoy-test");
    expect(result.profile.name).toContain("envoy-byo");
  });

  it("① BYO：env 密钥缺失时诚实回落主库档案 key，两者皆无则 apiKey 缺省（不发明密钥）", async () => {
    const result = await resolveEffectiveLlm(
      { byo: { baseUrl: "https://gate.example.com/v1", model: "glm-4.5" } },
      settings
    );
    // 播种档案无 apiKey（默认播种只有元数据）→ env 也未设置 → apiKey 缺省
    expect(result.profile.apiKey).toBeUndefined();
  });

  it("② profileId 引用主库档案（console 配好的档案直接可用）", async () => {
    await settings.createProfile({
      id: "glm-main",
      name: "GLM Main",
      provider: "openai",
      model: "glm-4.5-flash",
      baseUrl: "https://open.bigmodel.cn/api/paas/v4",
      isDefault: false,
    });
    const result = await resolveEffectiveLlm({ profileId: "glm-main" }, settings);
    expect(result.source).toBe("profile");
    expect(result.profile.model).toBe("glm-4.5-flash");
    expect(result.profile.baseUrl).toBe("https://open.bigmodel.cn/api/paas/v4");
  });

  it("② profileId 不存在 → 回落 default 档案，source 仍诚实为 profile（回落的是档案不是 env）", async () => {
    const result = await resolveEffectiveLlm({ profileId: "no-such-profile" }, settings);
    expect(result.source).toBe("profile");
    expect(result.profile.id).not.toBe("no-such-profile");
  });

  it("③ 主库档案被删空（播种标记已在）→ env 兜底，source=env", async () => {
    await settings.listProfiles(); // 触发播种 + 打标记
    for (const p of await settings.listProfiles()) {
      await settings.deleteProfile(p.id);
    }
    const result = await resolveEffectiveLlm(undefined, settings);
    expect(result.source).toBe("env");
    expect(result.profile.id).toBe("fallback-default");
    expect(result.profile.model).toBe(process.env.DEFAULT_MODEL || "gpt-4o");
  });

  it("三级优先级：BYO > profileId 同时声明时 BYO 胜出", async () => {
    await settings.createProfile({
      id: "glm-main",
      name: "GLM Main",
      provider: "openai",
      model: "glm-4.5-flash",
      isDefault: true,
    });
    vi.stubEnv(ENVOY_PROVIDER_KEY_ENV, "sk-envoy-test");
    const result = await resolveEffectiveLlm(
      {
        profileId: "glm-main",
        byo: { baseUrl: "https://gate.example.com/v1", model: "glm-4.5" },
      },
      settings
    );
    expect(result.source).toBe("byo");
    expect(result.profile.model).toBe("glm-4.5");
  });
});
