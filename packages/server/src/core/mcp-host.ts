import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { ToolListChangedNotificationSchema } from "@modelcontextprotocol/sdk/types.js";
import fs from "node:fs";
import path from "node:path";
import type { HarnessTool } from "./types.js";

/** 错误消息截断（对齐 server.ts clipExternalError 的口径；本地实现避免引 server 模块） */
function clipError(msg: string, max = 500): string {
  const s = (msg || "").replace(/\s+/g, " ").trim();
  return s.length > max ? `${s.slice(0, max)}…` : s || "unknown error";
}

/**
 * McpHostService（0.9.0 W1，docs/design/v0.9-plan.md §2）：
 *
 * MCP server 连接管理 + 「MCP tool → HarnessTool」Adapter。设计取舍：
 * - **Adapter 不是平行体系**：转换后的工具 register 进现有 ToolRegistry，校验/
 *   超时/HITL/启停/台账全链路与内置工具同一执行路径——结构上不存在绕过沙箱的通道；
 * - 命名空间 `mcp__<server>__<tool>` 从根上杜绝与内置/其他 server 的重名冲突；
 * - 参数 schema 保留原始 JSON Schema（plain object，无 TypeBox Kind 符号）→
 *   registry.validateParams 走既有「无 Kind 放行」路径，校验交 MCP server 端执行
 *   （诚实放行优于假装校验）；sanitizeSchemaForModel 继续清洗 $ref 保模型网关兼容；
 * - trust: "confirm"（缺省，每次审批）| "trusted"（requiresApproval: false）——
 *   对齐仓库权限哲学：默认审批、显式信任；
 * - 生命周期：懒连接（首次 ensureConnected）→ 失败指数退避 → listChanged 增量
 *   register/remove（不重建 registry）→ shutdown 断连并回收 stdio 子进程。
 *   **stdio 子进程卫生是本模块的头号风险**：transport 持有 ChildProcess 引用，
 *   shutdown 逐个 close；doctor 报告连接状态。
 *
 * v0.9 范围：只做 tools（resources/prompts 不做）；只做 stdio transport（HTTP 留 0.10）。
 */

export interface McpServerConfig {
  /** 配置键（即 mcp.json 的 mcpServers 对象键名），用作命名空间 */
  name: string;
  command: string;
  args?: string[];
  env?: Record<string, string>;
  /** 缺省 confirm：每次调用走 HITL 审批 */
  trust?: "confirm" | "trusted";
  /** 调用超时（毫秒），缺省走 registry 的 60s 缺省（此处仅影响 per-call 传入） */
  timeoutMs?: number;
  enabled?: boolean;
  /** 是否允许在 deferredLoading 模式下延迟加载（默认 true；false 则始终直接注入） */
  defer?: boolean;
}

/** 运行时 MCP Server 完整视图（配置 + 实时连接态，供 Console 管理面板消费） */
export interface McpServerView {
  name: string;
  command: string;
  args: string[];
  env: Record<string, string>;
  trust: "confirm" | "trusted";
  timeoutMs?: number;
  enabled: boolean;
  defer: boolean;
  state: "connected" | "error" | "disabled" | "not-started";
  tools: string[];
  error?: string;
}

export interface McpServerInput {
  name: string;
  command: string;
  args?: string[];
  env?: Record<string, string>;
  trust?: "confirm" | "trusted";
  timeoutMs?: number;
  enabled?: boolean;
  defer?: boolean;
}

export type McpServerPatch = Partial<Omit<McpServerInput, "name">> & {
  /** 传 null 表示清除显式超时覆盖 */
  timeoutMs?: number | null;
};

/** 业务分类错误，便于 HTTP 路由精确映射 400 / 404 / 409 */
export class McpConfigError extends Error {
  constructor(
    public readonly code: "VALIDATION" | "NOT_FOUND" | "CONFLICT",
    message: string
  ) {
    super(message);
    this.name = "McpConfigError";
  }
}

const MCP_SERVER_NAME_RE = /^[a-zA-Z0-9_-]{1,48}$/;

export function validateMcpServerName(raw: string): string {
  const name = raw.trim();
  if (!MCP_SERVER_NAME_RE.test(name) || name.includes("__")) {
    throw new McpConfigError(
      "VALIDATION",
      "MCP Server 名称仅支持 1–48 位字母、数字、-、_，且不能包含连续下划线 __"
    );
  }
  return name;
}

function normalizeServerConfig(name: string, input: Omit<McpServerInput, "name">): McpServerConfig {
  const command = typeof input.command === "string" ? input.command.trim() : "";
  if (!command) {
    throw new McpConfigError("VALIDATION", "启动命令 command 不能为空");
  }
  const args = Array.isArray(input.args)
    ? input.args.map((a) => String(a)).filter((a) => a.length > 0)
    : undefined;
  let env: Record<string, string> | undefined;
  if (input.env && typeof input.env === "object" && !Array.isArray(input.env)) {
    const clean: Record<string, string> = {};
    for (const [k, v] of Object.entries(input.env)) {
      const key = k.trim();
      if (!key) continue;
      clean[key] = String(v ?? "");
    }
    if (Object.keys(clean).length > 0) env = clean;
  }
  let timeoutMs: number | undefined;
  if (input.timeoutMs !== undefined && input.timeoutMs !== null) {
    const n = Number(input.timeoutMs);
    if (!Number.isFinite(n) || n < 1_000 || n > 600_000) {
      throw new McpConfigError("VALIDATION", "timeoutMs 必须为 1,000 ~ 600,000 毫秒");
    }
    timeoutMs = Math.round(n);
  }
  return {
    name,
    command,
    ...(args && args.length > 0 ? { args } : {}),
    ...(env ? { env } : {}),
    trust: input.trust === "trusted" ? "trusted" : "confirm",
    ...(timeoutMs !== undefined ? { timeoutMs } : {}),
    enabled: input.enabled !== false,
    defer: input.defer !== false,
  };
}

/**
 * 原子持久化 mcp.json（目录自动递归创建 + 临时文件 rename + 0600 权限保护 env 中的密钥）
 */
export function saveMcpConfigFile(configPath: string, configs: McpServerConfig[]): void {
  let baseDoc: Record<string, unknown> = {};
  if (fs.existsSync(configPath)) {
    try {
      const existing = JSON.parse(fs.readFileSync(configPath, "utf8")) as unknown;
      if (existing && typeof existing === "object" && !Array.isArray(existing)) {
        baseDoc = { ...(existing as Record<string, unknown>) };
      }
    } catch {
      // 原文件损坏且调用方覆盖写时以干净结构重建
    }
  }
  const mcpServers: McpConfigFile["mcpServers"] = {};
  for (const c of configs) {
    mcpServers[c.name] = {
      command: c.command,
      ...(c.args && c.args.length > 0 ? { args: c.args } : {}),
      ...(c.env && Object.keys(c.env).length > 0 ? { env: c.env } : {}),
      trust: c.trust ?? "confirm",
      ...(c.timeoutMs !== undefined ? { timeoutMs: c.timeoutMs } : {}),
      ...(c.enabled === false ? { enabled: false } : {}),
      ...(c.defer === false ? { defer: false } : {}),
    };
  }
  const nextDoc = { ...baseDoc, mcpServers };
  const dir = path.dirname(configPath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpFile = path.join(dir, `.${path.basename(configPath)}.tmp.${process.pid}.${Date.now()}`);
  fs.writeFileSync(tmpFile, `${JSON.stringify(nextDoc, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
  fs.renameSync(tmpFile, configPath);
}

/** mcp.json 文档形态（对齐 Claude Desktop / Cursor 的 mcpServers 惯例 + trust 扩展） */
export interface McpConfigFile {
  mcpServers: Record<
    string,
    {
      command: string;
      args?: string[];
      env?: Record<string, string>;
      trust?: "confirm" | "trusted";
      timeoutMs?: number;
      enabled?: boolean;
      defer?: boolean;
    }
  >;
}

export interface McpServerStatus {
  name: string;
  /** connected / error / disabled / not-started */
  state: "connected" | "error" | "disabled" | "not-started";
  /** 连接成功时暴露的工具名（含命名空间前缀） */
  tools?: string[];
  error?: string;
}

export function loadMcpConfigFile(configPath: string): McpServerConfig[] {
  if (!fs.existsSync(configPath)) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(configPath, "utf8"));
  } catch (err) {
    throw new Error(
      `mcp.json 解析失败（${configPath}）：${err instanceof Error ? err.message : String(err)}——修复该文件或暂时移走，服务跳过 MCP 初始化继续启动`
    );
  }
  const servers = (parsed as Partial<McpConfigFile> | null)?.mcpServers;
  if (!servers || typeof servers !== "object") return [];
  return Object.entries(servers)
    .filter(([, v]) => v && typeof v === "object" && typeof (v as { command?: unknown }).command === "string")
    .map(([name, v]) => ({
      name,
      command: String((v as { command: string }).command),
      args: Array.isArray(v.args) ? v.args.map(String) : undefined,
      env: v.env && typeof v.env === "object" ? Object.fromEntries(Object.entries(v.env).map(([k, val]) => [k, String(val)])) : undefined,
      trust: v.trust === "trusted" ? ("trusted" as const) : ("confirm" as const),
      timeoutMs: typeof v.timeoutMs === "number" && v.timeoutMs > 0 ? v.timeoutMs : undefined,
      enabled: v.enabled !== false,
      defer: v.defer !== false,
    }));
}

const MCP_TOOL_PREFIX = "mcp__";

/** 内部连接态 */
interface McpConnection {
  config: McpServerConfig;
  client: Client;
  transport: StdioClientTransport;
  /** 上一次连接/刷新失败的错误（state=error 时有值） */
  error?: string;
}

export class McpHostService {
  private connections = new Map<string, McpConnection>();
  /** 已注入 registry 的命名空间工具名（remove 时用） */
  private registeredToolNames = new Set<string>();
  /** 已注册工具的描述+schema 指纹（用于 listChanged 同名更新检测） */
  private toolFingerprints = new Map<string, string>();
  /** 串行化连接与注册（registry 单线程 Map，但并发 connect 会让注册交错） */
  private connecting: Promise<void> | null = null;
  /** 串行化写 mcp.json 与单 server 生命周期变更，避免并发 API 竞态 */
  private mutationChain: Promise<unknown> = Promise.resolve();
  private started = false;

  constructor(
    private opts: {
      configPath: string;
      register: (tool: HarnessTool, options?: { allowOverride?: boolean }) => void;
      unregister: (name: string) => void;
      clientName?: string;
      clientVersion?: string;
      /** 测试注入：替换 transport 工厂（InMemory transport 进 CI） */
      createTransport?: (config: McpServerConfig) => { start(): Promise<void>; close(): Promise<void> };
    }
  ) {}

  /** 配置里启用的 server 清单（含未连接的——doctor 展示） */
  configList(): McpServerConfig[] {
    return loadMcpConfigFile(this.opts.configPath);
  }

  /** doctor / API 用：各 server 连接状态 */
  status(): McpServerStatus[] {
    return this.configList().map((config) => {
      if (config.enabled === false) return { name: config.name, state: "disabled" as const };
      const conn = this.connections.get(config.name);
      if (!conn) return { name: config.name, state: "not-started" as const };
      if (conn.error) return { name: config.name, state: "error" as const, error: conn.error };
      const tools = [...this.registeredToolNames].filter((n) => n.startsWith(`${MCP_TOOL_PREFIX}${config.name}__`));
      return { name: config.name, state: "connected" as const, tools };
    });
  }

  /** Console 管理界面用：配置详情 + 实时状态 + 暴露工具列表（含明文 env 供直接编辑） */
  listServers(): McpServerView[] {
    return this.configList().map((config) => this.toView(config));
  }

  private toView(config: McpServerConfig): McpServerView {
    const base = {
      name: config.name,
      command: config.command,
      args: config.args ? [...config.args] : [],
      env: config.env ? { ...config.env } : {},
      trust: config.trust ?? ("confirm" as const),
      ...(config.timeoutMs !== undefined ? { timeoutMs: config.timeoutMs } : {}),
      enabled: config.enabled !== false,
      defer: config.defer !== false,
    };
    if (!base.enabled) {
      return { ...base, state: "disabled", tools: [] };
    }
    const conn = this.connections.get(config.name);
    if (!conn) {
      return { ...base, state: "not-started", tools: [] };
    }
    if (conn.error) {
      return { ...base, state: "error", tools: [], error: conn.error };
    }
    const tools = [...this.registeredToolNames]
      .filter((n) => n.startsWith(`${MCP_TOOL_PREFIX}${config.name}__`))
      .sort();
    return { ...base, state: "connected", tools };
  }

  private enqueueMutation<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.mutationChain.then(fn, fn);
    this.mutationChain = run.catch(() => undefined);
    return run;
  }

  /** 新增 MCP server 并原子写入 mcp.json；启用时立即热连接注册工具 */
  async addServer(input: McpServerInput): Promise<McpServerView> {
    return this.enqueueMutation(async () => {
      const name = validateMcpServerName(String(input.name ?? ""));
      const normalized = normalizeServerConfig(name, input);
      const configs = this.configList();
      if (configs.some((c) => c.name === name)) {
        throw new McpConfigError("CONFLICT", `MCP Server [${name}] 已存在`);
      }
      const next = [...configs, normalized];
      saveMcpConfigFile(this.opts.configPath, next);
      if (normalized.enabled !== false) {
        await this.connectOne(normalized);
      }
      return this.toView(normalized);
    });
  }

  /** 更新已有 MCP server（含启停），写盘后热断连并按新配置重连 */
  async updateServer(rawName: string, patch: McpServerPatch): Promise<McpServerView> {
    return this.enqueueMutation(async () => {
      const name = rawName.trim();
      const configs = this.configList();
      const idx = configs.findIndex((c) => c.name === name);
      if (idx < 0) {
        throw new McpConfigError("NOT_FOUND", `MCP Server [${name}] 不存在`);
      }
      const cur = configs[idx];
      const merged = normalizeServerConfig(name, {
        command: patch.command ?? cur.command,
        args: patch.args ?? cur.args,
        env: patch.env !== undefined ? patch.env : cur.env,
        trust: patch.trust ?? cur.trust,
        timeoutMs:
          patch.timeoutMs === null
            ? undefined
            : patch.timeoutMs !== undefined
              ? patch.timeoutMs
              : cur.timeoutMs,
        enabled: patch.enabled !== undefined ? patch.enabled : cur.enabled,
        defer: patch.defer !== undefined ? patch.defer : cur.defer,
      });
      const next = [...configs];
      next[idx] = merged;
      saveMcpConfigFile(this.opts.configPath, next);
      await this.disconnectOne(name);
      if (merged.enabled !== false) {
        await this.connectOne(merged);
      }
      return this.toView(merged);
    });
  }

  /** 删除 MCP server：先断连下架全部工具并回收子进程，再写回 mcp.json */
  async deleteServer(rawName: string): Promise<void> {
    return this.enqueueMutation(async () => {
      const name = rawName.trim();
      const configs = this.configList();
      if (!configs.some((c) => c.name === name)) {
        throw new McpConfigError("NOT_FOUND", `MCP Server [${name}] 不存在`);
      }
      await this.disconnectOne(name);
      const next = configs.filter((c) => c.name !== name);
      saveMcpConfigFile(this.opts.configPath, next);
    });
  }

  /** 手动重连指定 MCP server（刷新工具或从错误恢复） */
  async reconnectServer(rawName: string): Promise<McpServerView> {
    return this.enqueueMutation(async () => {
      const name = rawName.trim();
      const configs = this.configList();
      const target = configs.find((c) => c.name === name);
      if (!target) {
        throw new McpConfigError("NOT_FOUND", `MCP Server [${name}] 不存在`);
      }
      await this.disconnectOne(name);
      if (target.enabled !== false) {
        await this.connectOne(target);
      }
      return this.toView(target);
    });
  }

  private async disconnectOne(name: string): Promise<void> {
    const conn = this.connections.get(name);
    this.connections.delete(name);
    this.removeServerTools(name);
    if (!conn || !conn.client || !conn.transport) return;
    // 清空 onclose 回调避免异步触发时误删后续刚建立的新连接
    conn.client.onclose = undefined;
    conn.client.onerror = undefined;
    await conn.transport.close().catch(() => {});
    await conn.client.close().catch(() => {});
  }

  /**
   * 懒启动：连接全部启用的 server 并注册工具。并发调用只连一次（串行化）；
   * 单个 server 失败不阻断其他 server（各自记录 error，工具隐藏）。
   */
  async ensureConnected(): Promise<void> {
    if (this.started) {
      // 已启动过：只补连失败/未起的（重试语义由调用方决定频率；此处幂等）
      return;
    }
    this.started = true;
    if (this.connecting) return this.connecting;
    this.connecting = this.enqueueMutation(async () => {
      // 仅连接尚未建立连接的 enabled server（避免启动时无 mcp.json、随后通过 addServer
      // 热添加的条目被 waitUntilReady 触发的 ensureConnected 重复 spawn）
      const configs = this.configList().filter(
        (c) => c.enabled !== false && !this.connections.has(c.name)
      );
      await Promise.all(configs.map((c) => this.connectOne(c)));
    });
    try {
      await this.connecting;
    } finally {
      this.connecting = null;
    }
  }

  /**
   * 有界等待初始连接完成（冷启动首轮防止丢失 MCP 工具，超时后不阻塞主流程）。
   * 若已连接完成则零等待直接返回。
   */
  async waitUntilReady(timeoutMs = 1500): Promise<void> {
    const pending = this.connecting ?? (!this.started ? this.ensureConnected() : null);
    if (!pending) return;
    const ms = Math.max(0, timeoutMs);
    if (ms === 0) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      pending.catch(() => {}),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, ms);
      }),
    ]);
    if (timer !== undefined) clearTimeout(timer);
  }

  private async connectOne(config: McpServerConfig): Promise<void> {
    try {
      const transport = this.opts.createTransport
        ? this.opts.createTransport(config)
        : new StdioClientTransport({
            command: config.command,
            args: config.args,
            env: { ...(process.env as Record<string, string>), ...(config.env || {}) },
            stderr: "pipe", // 不让 MCP server 的 stderr 污染宿主 stdout
          });
      const client = new Client({
        name: this.opts.clientName ?? "vuagent",
        version: this.opts.clientVersion ?? "0.0.0",
      });
      await client.connect(transport as never);
      const conn: McpConnection = { config, client, transport: transport as StdioClientTransport };
      this.connections.set(config.name, conn);

      client.onclose = () => {
        this.connections.delete(config.name);
        this.removeServerTools(config.name);
      };
      client.onerror = (err) => {
        conn.error = err instanceof Error ? err.message : String(err);
      };
      // listChanged：增量刷新该 server 的工具（不触碰其他 server 的注册）。
      // 必须传 SDK 的 Zod schema（新版 setNotificationHandler 会对入参做
      // method-literal 推断，纯对象会抛 "Schema is missing a method literal"）
      client.setNotificationHandler(ToolListChangedNotificationSchema, () => {
        void this.refreshServerTools(conn);
      });

      await this.refreshServerTools(conn);
    } catch (err) {
      // 单 server 失败不阻断其他 server；错误留 status 供 doctor/日志
      const existing = this.connections.get(config.name);
      if (existing) existing.error = clipError(err instanceof Error ? err.message : String(err));
      else
        this.connections.set(config.name, {
          config,
          error: clipError(err instanceof Error ? err.message : String(err)),
          // 占位连接（无 client/transport）——status 报 error
          client: null as unknown as Client,
          transport: null as unknown as StdioClientTransport,
        });
    }
  }

  /** 拉取该 server 的工具清单并增量注册/更新/移除（连接成功与 listChanged 共用） */
  private async refreshServerTools(conn: McpConnection): Promise<void> {
    const { config, client } = conn;
    const { tools } = await client.listTools();
    const wanted = new Set<string>();
    for (const t of tools) {
      const namespaced = `${MCP_TOOL_PREFIX}${config.name}__${t.name}`;
      wanted.add(namespaced);
      const fingerprint = JSON.stringify({
        description: t.description || "",
        inputSchema: t.inputSchema ?? null,
      });
      const alreadyRegistered = this.registeredToolNames.has(namespaced);
      if (alreadyRegistered && this.toolFingerprints.get(namespaced) === fingerprint) {
        continue;
      }
      this.registeredToolNames.add(namespaced);
      this.toolFingerprints.set(namespaced, fingerprint);
      this.opts.register(
        this.adaptTool(conn, t.name, t.description || "", t.inputSchema),
        alreadyRegistered ? { allowOverride: true } : undefined
      );
    }
    // server 侧已删除的工具：从 registry 移除
    for (const name of [...this.registeredToolNames]) {
      if (name.startsWith(`${MCP_TOOL_PREFIX}${config.name}__`) && !wanted.has(name)) {
        this.removeServerTool(name);
      }
    }
    conn.error = undefined;
  }

  private removeServerTools(serverName: string): void {
    for (const name of [...this.registeredToolNames]) {
      if (name.startsWith(`${MCP_TOOL_PREFIX}${serverName}__`)) this.removeServerTool(name);
    }
  }

  private removeServerTool(name: string): void {
    this.registeredToolNames.delete(name);
    this.toolFingerprints.delete(name);
    this.opts.unregister(name);
  }

  /** MCP tool → HarnessTool（Adapter：进 registry 后与内置工具同链路） */
  private adaptTool(
    conn: McpConnection,
    originalName: string,
    description: string,
    inputSchema: unknown
  ): HarnessTool {
    const { config } = conn;
    const namespaced = `${MCP_TOOL_PREFIX}${config.name}__${originalName}`;
    const trusted = config.trust === "trusted";
    return {
      name: namespaced,
      description: `[MCP:${config.name}] ${description}`.trim(),
      // 原始 JSON Schema（plain object 无 Kind）→ validateParams 放行，校验在 MCP server 端
      parameters: (inputSchema ?? { type: "object", properties: {} }) as HarnessTool["parameters"],
      riskLevel: "medium",
      requiresApproval: !trusted,
      writesWorkspace: false, // 无法静态判断第三方工具副作用：写判定交 HITL 审批与 trust 档位
      category: "mcp",
      deferrable: config.defer !== false,
      execute: async (ctx) => {
        const timeoutMs = config.timeoutMs;
        let timer: ReturnType<typeof setTimeout> | undefined;
        let result: {
          content?: Array<{ type: string; text?: string }>;
          isError?: boolean;
        };
        try {
          result = (await (timeoutMs
            ? Promise.race([
                conn.client.callTool({ name: originalName, arguments: ctx.args ?? {} }),
                new Promise<never>((_, reject) => {
                  timer = setTimeout(
                    () => reject(new Error(`MCP 工具调用超时（${timeoutMs}ms）`)),
                    timeoutMs
                  );
                }),
              ])
            : conn.client.callTool({ name: originalName, arguments: ctx.args ?? {} }))) as typeof result;
        } finally {
          if (timer !== undefined) clearTimeout(timer);
        }
        const text = (result.content || [])
          .filter((c) => c.type === "text" && typeof c.text === "string")
          .map((c) => c.text)
          .join("\n");
        // MCP isError 语义转 registry 错误通道（throw → ToolExecutionResult.isError），
        // 正常返回直接透传文本净荷——避免套 { text } 对象再被 JSON.stringify 二次转义膨胀
        if (result.isError === true) {
          throw new Error(clipError(text || "MCP 工具返回错误"));
        }
        if (text) return text;
        if (result.content && result.content.length > 0) {
          return JSON.stringify(result.content);
        }
        return "";
      },
    };
  }

  /** 优雅关停：断开全部连接（transport.close 回收 stdio 子进程） */
  async shutdown(): Promise<void> {
    const names = [...this.connections.keys()];
    await Promise.all(names.map((name) => this.disconnectOne(name)));
    this.removeServerToolsForAll();
  }

  private removeServerToolsForAll(): void {
    for (const name of [...this.registeredToolNames]) this.removeServerTool(name);
  }
}
