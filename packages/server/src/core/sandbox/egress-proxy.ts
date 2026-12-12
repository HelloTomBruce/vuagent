/**
 * 出口 allowlist 代理（M3 / sandbox-hardfloor-plan §6）
 *
 * 服务进程内起的本地 HTTP 代理（node:http + CONNECT 隧道，零新依赖）：
 * - 沙箱 env 注入 HTTP_PROXY/HTTPS_PROXY/NO_PROXY（三键已在 BASH_ENV_SAFE_KEYS
 *   白名单，接线现成）→ curl/git/npm 等代理感知程序的出口全部经本代理；
 * - 按 `host:port` allowlist 校验（`sandboxNetworkHosts` 配置，支持 `host`
 *   全端口条目）；拒绝时响应体**报出主机名**——curl/git 会把它带进 stderr，
 *   诊断自然喂回模型，模型转告用户经配置热更新放行（§6 反馈闭环）；
 * - 不走代理变量的程序：macOS 由 seatbelt 网络子句兜底（只放行本代理端口，
 *   物理无路）；Windows 无 OS 网络墙——残余风险写入文档（OpenWorker 同样依赖
 *   proxy 变量，诚实披露，见 §6/§9 兼容性矩阵）；
 * - 热更新：`setAllowlist` 运行中生效，无需重启代理/沙箱。
 *
 * 生命周期：`ensureStarted()` 惰性启动（首次 seatbelt + allowlist wrap 时），
 * 随机端口；进程退出由 OS 回收（本地无状态监听，无需显式 shutdown 链）。
 */

import http from "node:http";
import net from "node:net";

/** 归一后的 allowlist 条目：host 小写去尾点；port="*" 表示全端口（host-only 条目） */
interface AllowEntry {
  host: string;
  port: string; // 端口十进制串或 "*"
}

/** allowlist 条目解析：`host:port` 精确 / `host` 全端口（IPv6 字面量 `[::1]:443` 兼容） */
export function parseAllowEntry(raw: string): AllowEntry | undefined {
  const trimmed = raw.trim().toLowerCase();
  if (trimmed === "") return undefined;
  // IPv6 字面量形态
  const bracket = /^\[(.+)\]:(\d+|\*)$/.exec(trimmed);
  if (bracket) return { host: bracket[1], port: bracket[2] };
  const lastColon = trimmed.lastIndexOf(":");
  if (lastColon > 0 && /^\d+$/.test(trimmed.slice(lastColon + 1))) {
    return { host: trimmed.slice(0, lastColon), port: trimmed.slice(lastColon + 1) };
  }
  return { host: trimmed.replace(/\.$/, ""), port: "*" };
}

/**
 * 请求目标归一（host 小写去尾点、剥 IPv6 方括号；端口按调用方显式传入）。
 * 剥括号是必需的：CONNECT 的 `[::1]:443` 保留方括号，而 allowlist 解析侧已剥离，
 * 两侧口径不一致会让 IPv6 条目永不命中（评审 O2 实证）。
 */
function normalizeTarget(host: string, port: number | string): AllowEntry {
  return {
    host: host.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, ""),
    port: String(port),
  };
}

function matchesAllow(entries: AllowEntry[], target: AllowEntry): boolean {
  return entries.some((e) => e.host === target.host && (e.port === "*" || e.port === target.port));
}

/** hop-by-hop 头不向上游转发（代理协议卫生） */
const STRIP_HEADERS = new Set(["proxy-authorization", "proxy-connection", "proxy-authenticate"]);

export interface EgressProxyOptions {
  /** 拒绝放行回调（server 侧接 eventSink：可 grep 的运维日志，TASK-051 通道） */
  onDenied?: (target: { host: string; port: string }) => void;
}

export class EgressProxy {
  private server?: http.Server;
  private listenPort = 0;
  private entries: AllowEntry[] = [];
  private readonly onDenied?: EgressProxyOptions["onDenied"];

  constructor(opts: EgressProxyOptions = {}) {
    this.onDenied = opts.onDenied;
  }

  /** 随机端口惰性启动（幂等）；返回实际端口 */
  async ensureStarted(): Promise<number> {
    if (this.server) return this.listenPort;
    const server = http.createServer((req, res) => this.handlePlain(req, res));
    server.on("connect", (req, clientSocket, head) => this.handleConnect(req, clientSocket, head));
    server.on("clientError", (_err, socket) => socket.destroy());
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => resolve());
    });
    this.server = server;
    this.listenPort = (server.address() as net.AddressInfo).port;
    return this.listenPort;
  }

  get port(): number {
    return this.listenPort;
  }

  /** allowlist 热更新（sandboxNetworkHosts 逐次生效，无需重启代理） */
  setAllowlist(rawEntries: string[]): void {
    this.entries = rawEntries.map(parseAllowEntry).filter((e): e is AllowEntry => e !== undefined);
  }

  async stop(): Promise<void> {
    const server = this.server;
    this.server = undefined;
    this.listenPort = 0;
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  private denied(host: string, port: string): { status: number; body: string } {
    this.onDenied?.({ host, port });
    const body = [
      `vuagent sandbox egress denied: ${host}:${port}`,
      `该主机不在沙箱出口白名单（sandboxNetworkHosts）。`,
      `放行方式：设置 → 安全 → 沙箱网络白名单 增加 "${host}:${port}"（运行中热更新，无需重启）；`,
      `或经审批向用户说明用途后由用户添加。`,
    ].join("\n");
    return { status: 403, body };
  }

  /** 明文 HTTP：请求行为绝对 URI（`GET http://host:port/path`） */
  private handlePlain(req: http.IncomingMessage, res: http.ServerResponse): void {
    const parsed = /^https?:\/\/([^/]+)(\/.*)?$/.exec(req.url ?? "");
    if (!parsed) {
      res.writeHead(400, { "content-type": "text/plain; charset=utf-8" });
      res.end(`bad proxy request url: ${req.url}`);
      return;
    }
    const authority = parsed[1];
    const atSign = authority.lastIndexOf("@"); // 剥 user@host 形态
    const hostPort = atSign >= 0 ? authority.slice(atSign + 1) : authority;
    const colon = hostPort.lastIndexOf(":");
    const host = colon > 0 ? hostPort.slice(0, colon) : hostPort;
    const port = colon > 0 ? hostPort.slice(colon + 1) : "80";
    const target = normalizeTarget(host, port);
    if (!matchesAllow(this.entries, target)) {
      const { status, body } = this.denied(target.host, target.port);
      res.writeHead(status, { "content-type": "text/plain; charset=utf-8" });
      res.end(body);
      return;
    }
    const headers = { ...req.headers };
    for (const h of STRIP_HEADERS) delete headers[h];
    delete headers.host;
    const upstream = http.request(
      { host: target.host, port: Number(target.port), path: parsed[2] ?? "/", method: req.method, headers },
      (upRes) => {
        res.writeHead(upRes.statusCode ?? 502, upRes.headers);
        upRes.pipe(res);
      }
    );
    upstream.on("error", (err) => {
      res.writeHead(502, { "content-type": "text/plain; charset=utf-8" });
      res.end(`upstream error (${target.host}:${target.port}): ${err.message}`);
    });
    req.pipe(upstream);
  }

  /** HTTPS：CONNECT 隧道（校验后双向 pipe，数据不落代理层） */
  private handleConnect(
    req: http.IncomingMessage,
    clientSocket: import("node:stream").Duplex,
    head: Buffer
  ): void {
    // req.url 形如 "github.com:443"
    const colon = (req.url ?? "").lastIndexOf(":");
    const host = colon > 0 ? (req.url ?? "").slice(0, colon) : req.url ?? "";
    const port = colon > 0 ? (req.url ?? "").slice(colon + 1) : "443";
    const target = normalizeTarget(host, port);
    if (!matchesAllow(this.entries, target)) {
      const { status, body } = this.denied(target.host, target.port);
      clientSocket.write(
        `HTTP/1.1 ${status} Forbidden\r\ncontent-type: text/plain; charset=utf-8\r\nconnection: close\r\n\r\n${body}\n`
      );
      clientSocket.destroy();
      return;
    }
    const upstream = net.connect(Number(target.port), target.host, () => {
      clientSocket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head.length > 0) upstream.write(head);
      upstream.pipe(clientSocket);
      clientSocket.pipe(upstream);
    });
    const cleanup = () => {
      upstream.destroy();
      clientSocket.destroy();
    };
    upstream.on("error", cleanup);
    clientSocket.on("error", cleanup);
    clientSocket.on("close", () => upstream.destroy());
  }
}
