/**
 * 模型重试/降级状态即时下发 + 可配置韧性参数透传
 */
import { describe, it, expect, vi } from "vitest";
import { buildDriverForProfile } from "../src/core/driver-factory.js";
import { FallbackChainDriver } from "../src/core/fallback-driver.js";
import { ClassifiedModelError } from "../src/adapters/resilience.js";
import { MemoryStorageDriver } from "../src/storage/drivers/memory.driver.js";
import { WorkspaceRepository } from "../src/storage/repositories/workspace.repository.js";
import { SessionRepository } from "../src/storage/repositories/session.repository.js";
import { SettingsRepository } from "../src/storage/repositories/settings.repository.js";
import { ToolConfigRepository } from "../src/storage/repositories/tool-config.repository.js";
import { ToolRegistry } from "../src/core/tool-registry.js";
import { ActionHub } from "../src/core/action-hub.js";
import { AgentLoop } from "../src/core/agent-loop.js";
import type { ModelProfileEntity } from "../src/storage/interfaces.js";
import type { HarnessStreamEvent } from "../src/core/types.js";

const profile = (over: Partial<ModelProfileEntity> = {}): ModelProfileEntity =>
  ({
    id: "mp-1",
    name: "test",
    provider: "openai",
    model: "m",
    apiKey: "sk-test",
    createdAt: 1,
    updatedAt: 1,
    ...over,
  }) as ModelProfileEntity;

describe("buildDriverForProfile · 韧性参数与重试回调", () => {
  it("网络失败一次后成功：按 resilience.maxRetries 重试并触发 onRetry（OpenAI 与 Anthropic 驱动同口径）", async () => {
    for (const provider of ["openai", "anthropic"] as const) {
      const retries: Array<{ attempt: number; errorClass: string }> = [];
      let calls = 0;
      const sse =
        provider === "openai"
          ? 'data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n'
          : 'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"ok"}}\n\nevent: message_stop\ndata: {"type":"message_stop"}\n\n';
      const fetchImpl = (async () => {
        calls++;
        if (calls === 1) {
          throw new TypeError("fetch failed", { cause: { code: "UND_ERR_HEADERS_TIMEOUT" } });
        }
        return new Response(sse, { status: 200, headers: { "content-type": "text/event-stream" } });
      }) as typeof fetch;

      const driver = buildDriverForProfile(profile({ provider }), {
        fetchImpl,
        resilience: { maxRetries: 1, backoffBaseMs: 0, requestTimeoutMs: 10_000 },
        onRetry: (info) => retries.push(info),
      });
      const chunks: unknown[] = [];
      for await (const c of driver.generateStream({ model: "m", messages: [] })) chunks.push(c);

      expect(calls).toBe(2);
      expect(retries).toHaveLength(1);
      expect(retries[0]).toMatchObject({ attempt: 1, errorClass: "network" });
    }
  });

  it("maxRetries=0：不重试直接抛出", async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls++;
      throw new Error("network down");
    }) as typeof fetch;
    const driver = buildDriverForProfile(profile(), {
      fetchImpl,
      resilience: { maxRetries: 0, backoffBaseMs: 0 },
    });
    await expect(async () => {
      for await (const _ of driver.generateStream({ model: "m", messages: [] })) void _;
    }).rejects.toThrow();
    expect(calls).toBe(1);
  });

  it("FallbackChainDriver：主档案网络失败后切换备用档案并回调 onFallback", async () => {
    const failDriver = {
      async *generateStream() {
        throw new ClassifiedModelError("This operation was aborted", "network");
      },
    };
    const okDriver = {
      async *generateStream() {
        yield { type: "text_delta" as const, text: "ok" };
      },
    };
    const notices: Array<{ from: string; to: string }> = [];
    const chain = new FallbackChainDriver(
      [
        { name: "主模型", model: "m1", driver: failDriver },
        { name: "备用模型", model: "m2", driver: okDriver },
      ],
      (n) => notices.push(n)
    );
    const out: string[] = [];
    for await (const c of chain.generateStream({ model: "m1", messages: [] })) {
      if (c.type === "text_delta") out.push(c.text ?? "");
    }
    expect(out).toEqual(["ok"]);
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({ from: "主模型", to: "备用模型", errorClass: "network" });
  });

  it("AgentLoop 端到端：模型请求重试时向模型流下发 noticeKind=retry 的 traj 事件（评审 Required 补钉）", async () => {
    let calls = 0;
    const sse = 'data: {"choices":[{"delta":{"content":"恢复输出"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n';
    const fakeFetch = (async () => {
      calls++;
      if (calls === 1) {
        throw new TypeError("fetch failed", { cause: { code: "UND_ERR_HEADERS_TIMEOUT" } });
      }
      return new Response(sse, { status: 200, headers: { "Content-Type": "text/event-stream" } });
    }) as typeof fetch;
    vi.stubGlobal("fetch", fakeFetch);
    try {
      const driver = new MemoryStorageDriver();
      const workspaceRepo = new WorkspaceRepository(driver);
      const sessionRepo = new SessionRepository(driver);
      const settingsRepo = new SettingsRepository(driver);
      const ws = await workspaceRepo.create({ name: "ws", rootPath: "/tmp", permission: "read-write" });
      const session = await sessionRepo.create({ workspaceId: ws.id, title: "s" });
      await settingsRepo.createProfile({ id: "m", name: "M", provider: "openai", model: "m", apiKey: "sk", isDefault: true });

      const loop = new AgentLoop({
        workspaceRepo,
        sessionRepo,
        settingsRepo,
        toolConfigRepo: new ToolConfigRepository(driver),
        toolRegistry: new ToolRegistry(),
        actionHub: new ActionHub(),
      });

      const events: HarnessStreamEvent[] = [];
      for await (const evt of loop.runTurn({ workspaceId: ws.id, sessionId: session.id, prompt: "hi" })) {
        events.push(evt);
      }

      const retryTraj = events.find(
        (e) => e.type === "traj" && (e.event as { noticeKind?: string }).noticeKind === "retry"
      );
      expect(retryTraj).toBeDefined();
      expect((retryTraj as { event: { title: string } }).event.title).toContain("重试");
      expect(events.some((e) => e.type === "text_delta")).toBe(true);
      expect(calls).toBe(2);
    } finally {
      vi.unstubAllGlobals();
    }
  }, 15_000);
});
