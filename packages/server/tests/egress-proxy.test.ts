import { describe, it, expect, afterAll } from "vitest";
import http from "node:http";
import net from "node:net";
import { EgressProxy, parseAllowEntry } from "../src/core/sandbox/egress-proxy.js";

/**
 * M3 出口代理回归（sandbox-hardfloor-plan §6 / §10「代理 allowlist（真实 http + CONNECT）」）：
 * 真实流量验证——明文 HTTP 绝对 URI 转发、CONNECT 隧道、allowlist 拒绝（响应体报
 * 主机名，喂回模型 stderr 的诊断通道）、setAllowlist 热更新、host-only 条目。
 */

const proxies: EgressProxy[] = [];
const httpServers: http.Server[] = [];
const netServers: net.Server[] = [];

afterAll(async () => {
  await Promise.all(proxies.map((p) => p.stop()));
  for (const s of httpServers) await new Promise<void>((r) => s.close(() => r()));
  for (const s of netServers) s.close();
});

/** 本地目标 HTTP 服务（返回 marker，供转发断言） */
async function startTargetHttp(): Promise<number> {
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/plain" });
    res.end("target-ok");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  httpServers.push(server);
  return (server.address() as net.AddressInfo).port;
}

/** 本地 TCP echo 服务（CONNECT 隧道的数据面） */
async function startTargetTcp(): Promise<number> {
  const server = net.createServer((socket) => {
    socket.on("data", (d) => socket.write(d)); // echo
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  netServers.push(server);
  return (server.address() as net.AddressInfo).port;
}

/** 经代理发明文 GET（绝对 URI 形态——HTTP 代理协议） */
function proxyGet(proxyPort: number, targetHost: string, targetPort: number): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: "127.0.0.1",
        port: proxyPort,
        path: `http://${targetHost}:${targetPort}/`,
        method: "GET",
        headers: { host: `${targetHost}:${targetPort}` },
      },
      (res) => {
        let body = "";
        res.on("data", (d) => (body += d));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
      }
    );
    req.on("error", reject);
    req.end();
  });
}

/** 经代理发 CONNECT 并收隧道数据（200 后只写一次 payload——防回声放大自激） */
function proxyConnect(proxyPort: number, targetHost: string, targetPort: number, payload: string): Promise<{ statusLine: string; echoed: string }> {
  return new Promise((resolve, reject) => {
    const sock = net.connect(proxyPort, "127.0.0.1");
    let buf = "";
    let payloadSent = false;
    const fail = (e: unknown) => reject(e);
    sock.on("error", fail);
    sock.on("data", (d) => {
      buf += d.toString("utf8");
      if (!buf.includes("\r\n\r\n")) return;
      const [head, rest] = buf.split("\r\n\r\n");
      if (head.startsWith("HTTP/1.1 200")) {
        if (!payloadSent) {
          payloadSent = true; // 只写一次：echo 回来不再重发（否则回声放大 → OOM）
          sock.write(payload);
          const wait = setInterval(() => {
            const idx = buf.indexOf(payload);
            if (idx >= 0) {
              clearInterval(wait);
              resolve({ statusLine: head.split("\r\n")[0], echoed: payload });
              sock.destroy();
            }
          }, 20);
          setTimeout(() => {
            clearInterval(wait);
            reject(new Error(`tunnel echo timeout; got: ${buf.slice(0, 200)}`));
          }, 3000);
        }
      } else {
        // 403 等：响应即终态
        sock.destroy();
        resolve({ statusLine: head.split("\r\n")[0], echoed: rest ?? "" });
      }
    });
    sock.on("connect", () => {
      sock.write(`CONNECT ${targetHost}:${targetPort} HTTP/1.1\r\nHost: ${targetHost}:${targetPort}\r\n\r\n`);
    });
  });
}

describe("EgressProxy（M3 出口 allowlist 代理）", () => {
  it("明文 HTTP：allowlist 内转发（绝对 URI → 目标 200）", async () => {
    const targetPort = await startTargetHttp();
    const proxy = new EgressProxy();
    proxies.push(proxy);
    const port = await proxy.ensureStarted();
    proxy.setAllowlist([`127.0.0.1:${targetPort}`]);
    const r = await proxyGet(port, "127.0.0.1", targetPort);
    expect(r.status).toBe(200);
    expect(r.body).toBe("target-ok");
  });

  it("明文 HTTP：allowlist 外拒绝 403，响应体报出主机名与放行指引（喂回模型通道）", async () => {
    const targetPort = await startTargetHttp();
    const denied: string[] = [];
    // 换一个 allowlist（不含目标）模拟白名单外
    const p2 = new EgressProxy({ onDenied: (t) => denied.push(`${t.host}:${t.port}`) });
    proxies.push(p2);
    const port2 = await p2.ensureStarted();
    p2.setAllowlist(["example.org:443"]);
    const r = await proxyGet(port2, "127.0.0.1", targetPort);
    expect(r.status).toBe(403);
    expect(r.body).toContain(`127.0.0.1:${targetPort}`);
    expect(r.body).toContain("sandboxNetworkHosts");
    expect(denied).toEqual([`127.0.0.1:${targetPort}`]); // onDenied 回调（eventSink 接线点）
  });

  it("CONNECT：allowlist 内隧道建立、数据双向通", async () => {
    const tcpPort = await startTargetTcp();
    const proxy = new EgressProxy();
    proxies.push(proxy);
    const port = await proxy.ensureStarted();
    proxy.setAllowlist([`127.0.0.1:${tcpPort}`]);
    const r = await proxyConnect(port, "127.0.0.1", tcpPort, "tunnel-ping");
    expect(r.statusLine).toBe("HTTP/1.1 200 Connection Established");
    expect(r.echoed).toBe("tunnel-ping");
  });

  it("CONNECT：allowlist 外拒绝 403 + 主机名（curl --proxy 诊断面）", async () => {
    const tcpPort = await startTargetTcp();
    const proxy = new EgressProxy();
    proxies.push(proxy);
    const port = await proxy.ensureStarted();
    proxy.setAllowlist(["github.com:443"]);
    const r = await proxyConnect(port, "127.0.0.1", tcpPort, "x");
    expect(r.statusLine).toBe("HTTP/1.1 403 Forbidden");
    expect(r.echoed).toContain(`127.0.0.1:${tcpPort}`);
  });

  it("setAllowlist 热更新：先拒后放，复用同一代理实例", async () => {
    const targetPort = await startTargetHttp();
    const proxy = new EgressProxy();
    proxies.push(proxy);
    const port = await proxy.ensureStarted();
    proxy.setAllowlist(["other.host:443"]);
    const denied = await proxyGet(port, "127.0.0.1", targetPort);
    expect(denied.status).toBe(403);
    proxy.setAllowlist([`127.0.0.1:${targetPort}`]); // 热更新（无需重启代理）
    const ok = await proxyGet(port, "127.0.0.1", targetPort);
    expect(ok.status).toBe(200);
    expect(ok.body).toBe("target-ok");
  });

  it("条目解析归一：host-only / host:port / IPv6 字面量 / 大小写与尾点", () => {
    expect(parseAllowEntry("GitHub.COM")).toEqual({ host: "github.com", port: "*" });
    expect(parseAllowEntry("github.com:443")).toEqual({ host: "github.com", port: "443" });
    expect(parseAllowEntry("github.com.")).toEqual({ host: "github.com", port: "*" });
    expect(parseAllowEntry("[::1]:8443")).toEqual({ host: "::1", port: "8443" });
    expect(parseAllowEntry("")).toBeUndefined();
  });

  it("host-only 条目（无端口）放行该 host 任意端口", async () => {
    const targetPort = await startTargetHttp();
    const proxy = new EgressProxy();
    proxies.push(proxy);
    const port = await proxy.ensureStarted();
    proxy.setAllowlist(["LOCALHOST"]); // 大小写归一 + 全端口
    const r = await proxyGet(port, "localhost", targetPort);
    expect(r.status).toBe(200);
    expect(r.body).toBe("target-ok");
  });

  it("坏请求：非绝对 URI 返回 400", async () => {
    const proxy = new EgressProxy();
    proxies.push(proxy);
    const port = await proxy.ensureStarted();
    const raw = await new Promise<string>((resolve) => {
      const sock = net.connect(port, "127.0.0.1");
      let buf = "";
      sock.on("data", (d) => {
        buf += d.toString("utf8");
        sock.destroy();
        resolve(buf);
      });
      sock.on("connect", () => sock.write("GET /relative HTTP/1.1\r\nHost: x\r\n\r\n"));
      sock.on("error", () => resolve(buf));
    });
    expect(raw.startsWith("HTTP/1.1 400")).toBe(true);
  });
});
