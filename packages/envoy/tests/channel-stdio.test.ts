import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { ENVOY_EVENT_PROTOCOL_VERSION } from "@vuagent/server";
import type { ActionHub, ActionResponse } from "@vuagent/server";
import { StdioChannel } from "../src/channel-stdio.js";

/** ActionHub 替身：只记录 resolveAction 调用 */
function makeHub(resolved: Array<{ actionId: string; payload: ActionResponse }>): ActionHub {
  return {
    listSuspended: () => [],
    abortAction: () => {},
    resolveAction: (actionId: string, payload: ActionResponse) => {
      resolved.push({ actionId, payload });
    },
  } as unknown as ActionHub;
}

function makeChannel(): { channel: StdioChannel; chunks: string[] } {
  const chunks: string[] = [];
  const stdout = {
    write: (s: string) => {
      chunks.push(s);
      return true;
    },
  } as unknown as NodeJS.WritableStream;
  return { channel: new StdioChannel({ stdout }), chunks };
}

describe("StdioChannel（管道契约：pv stamp + 裁决 ack）", () => {
  it("writeEvent 统一打 pv 协议 stamp；调用方已带 pv 不覆盖", () => {
    const { channel, chunks } = makeChannel();
    channel.writeEvent({ type: "text_delta", delta: "x" });
    channel.writeEvent({ type: "custom", pv: 99 });
    expect(JSON.parse(chunks[0]!).pv).toBe(ENVOY_EVENT_PROTOCOL_VERSION);
    expect(JSON.parse(chunks[1]!).pv).toBe(99);
  });

  it("裁决行消费后回 action_ack（送达闭环）；非法行计数不 ack", async () => {
    const chunks: string[] = [];
    const stdout = {
      write: (s: string) => {
        chunks.push(s);
        return true;
      },
    } as unknown as NodeJS.WritableStream;
    const resolved: Array<{ actionId: string; payload: ActionResponse }> = [];
    const stdin = new PassThrough();
    // stdin 必须构造期传入（attach 对缺省 stdin 早退——正是 2026-12-25 CLI 挂死缺陷的形态）
    const channel = new StdioChannel({ stdout, stdin });
    channel.attach(makeHub(resolved));
    stdin.write(
      `${JSON.stringify({ type: "approval-response", actionId: "a1", decision: "approve", note: "放行" })}\n`
    );
    stdin.write("not-json\n");
    stdin.end();
    await new Promise((r) => setTimeout(r, 20));

    expect(resolved).toHaveLength(1);
    expect(resolved[0]!.payload).toEqual({
      approved: true,
      reason: "manual",
      note: "放行",
    });
    const events = chunks.map((c) => JSON.parse(c) as Record<string, unknown>);
    const ack = events.find((e) => e.type === "action_ack");
    expect(ack).toEqual({ type: "action_ack", actionId: "a1", pv: ENVOY_EVENT_PROTOCOL_VERSION });
    expect(channel.ignoredLines).toBe(1);
  });
});
