/**
 * channel 独立管理进程（dev 链路专用）：pnpm console 双进程模式下 server(6881)
 * 不经 CLI serve，/api/channel/* 无处落——本进程用 node:http 裸起管理面
 * （默认 6882），vite 代理把 /api/channel 分流到这里。生产/CLI 路径不经此文件。
 */
import { createServer } from "node:http";
import { bootFeishuChannel } from "./index.js";

const port = Number(process.env.CHANNEL_MGMT_PORT || 6882);

const mgmt = await bootFeishuChannel({
  env: process.env, // VUAGENT_CHANNELS_FILE 隔离 dev/CLI 通道状态（console-dev 注入）
  log: (m) => console.log(`[channel-mgmt] ${m}`),
});

const server = createServer(async (req, res) => {
  const url = `http://localhost:${port}${req.url ?? "/"}`;
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers ?? {})) {
    if (typeof v === "string") headers.set(k, v);
    else if (Array.isArray(v)) headers.set(k, v.join(","));
  }
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const body = chunks.length > 0 ? Buffer.concat(chunks) : undefined;
  const request = new Request(url, {
    method: req.method,
    headers,
    ...(body ? { body } : {}),
  });
  try {
    const out = (await mgmt.handle(request)) ?? new Response("not found", { status: 404 });
    const buf = Buffer.from(await out.arrayBuffer());
    res.writeHead(out.status, { "content-type": out.headers.get("content-type") ?? "application/json" });
    res.end(buf);
  } catch (err) {
    res.writeHead(500, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
  }
});

server.listen(port, "127.0.0.1", () => {
  console.log(`[channel-mgmt] management API=http://localhost:${port}/api/channel/feishu`);
});

for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 2000).unref();
  });
}
