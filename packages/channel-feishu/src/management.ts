/**
 * 管理面（design D2b）：channel 自托管的 enable/disable/status HTTP handler，
 * 状态持久化 ~/.vuagent/channels.json。console 设置卡经 CLI fetch 组合层调它——
 * 不进 server 路由表，核心零改动。enable 即热启 channel 实例（进程不重启）。
 */

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { homedir } from "node:os";
import type { ChannelConfig } from "./types.js";
import {
  acquireOwnerLock,
  channelLockFile,
  DEFAULT_LOCKS_DIR,
  heartbeatOwnerLock,
  ownerLockUsable,
  readOwnerLock,
  releaseOwnerLock,
  OWNER_HEARTBEAT_MS,
  type ChannelOwner,
} from "./owner-lock.js";

export const DEFAULT_CHANNELS_FILE = join(homedir(), ".vuagent", "channels.json");

/**
 * 每实例通道状态隔离（VUAGENT_CHANNELS_FILE）：dev 栈（pnpm console）与 CLI
 * serve 数据目录不同，通道的 enable 状态/凭据/聚焦指针也应各持一份——dev 用
 * <data-dir>/channels.json，CLI 用 ~/.vuagent/channels.json，互不干扰。
 */
export function channelsFileFor(env: NodeJS.ProcessEnv): string {
  return env.VUAGENT_CHANNELS_FILE?.trim() || DEFAULT_CHANNELS_FILE;
}

/** 掩码标记前缀：带此前缀的值 = 服务端已存值的脱敏回显，保存时视为未修改 */
export const SECRET_MASK_PREFIX = "****";

export interface ChannelsFile {
  feishu?: {
    enabled: boolean;
    baseUrl?: string;
    token?: string;
    allowedUserIds?: string[];
    appId?: string;
    appSecret?: string;
    /** 审批卡推送目标 chatId（管理员单聊；enable 后首次私聊自动记录） */
    targetChatId?: string;
    /** 管家落点：IM 新建会话归属的工作区（id 或名称） */
    workspace?: string;
    /** 管家模式（IM 建会话携带的 modeId；缺省兜底 "steward"，见 resolveChannelConfig） */
    mode?: string;
    /** 聚焦指针（chatId → sessionId；重启恢复 IM 聚焦） */
    focus?: Record<string, string>;
  };
}

function readState(file: string): ChannelsFile {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as ChannelsFile;
  } catch {
    return {};
  }
}

function writeState(file: string, state: ChannelsFile): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(state, null, 2));
}

/** 组装生效配置：文件为主、env 兜底（VUAGENT_FEISHU_APP_ID/SECRET/TOKEN） */
export function resolveChannelConfig(
  state: ChannelsFile,
  env: NodeJS.ProcessEnv = process.env
): ChannelConfig | null {
  const f = state.feishu;
  const appId = f?.appId || env.VUAGENT_FEISHU_APP_ID;
  const appSecret = f?.appSecret || env.VUAGENT_FEISHU_APP_SECRET;
  const baseUrl = f?.baseUrl || `http://127.0.0.1:${env.PORT || 6880}`;
  const token = f?.token || env.VUAGENT_TOKEN;
  const allowedUserIds = f?.allowedUserIds ?? [];
  if (!f?.enabled || !appId || !appSecret) return null;
  return {
    baseUrl,
    ...(token ? { token } : {}),
    allowedUserIds,
    feishu: { appId, appSecret },
    // 管家落点（steward-mode-design P1-b）；mode 兜底 "steward"（契约 3：
    // 修复「steward.mode 从未接线 → IM 会话拿全量工具」的安全级断线）
    channelTag: "feishu",
    steward: {
      ...(f.workspace ? { workspace: f.workspace } : {}),
      mode: f.mode || "steward",
    },
  };
}

export interface ManagementHandle {
  /** CLI fetch 组合层调用：命中 /api/channel/* 返回 Response，否则 null（透传 harness） */
  handle(req: Request): Promise<Response | null>;
  /** 聚焦指针持久化（P1-b：重启后 IM 聚焦不丢） */
  readFocus(): Record<string, string>;
  saveFocus(chatId: string, sessionId: string): void;
  /** 当前是否处于启用状态（CLI 启动时据此决定是否拉起 runtime） */
  isEnabled(): boolean;
  getConfig(): ChannelConfig | null;
  /**
   * 热启/热停 runtime（由 start.ts 注入；enable/disable 即调）。
   * start 之前会先过 owner 锁（契约 1：单一消费者）——他人持有未过期锁时
   * 拒绝启动并返回冲突方信息。
   */
  setRuntime(runtime: { start(): Promise<void>; stop(): Promise<void> }): void;
  /** 冷启动/enable 统一入口：带 owner 锁门禁的 runtime 启动（幂等：无配置/无 runtime 为 no-op） */
  startRuntime(): Promise<{ ok: boolean; conflict: ChannelOwner | null }>;
  /** owner 锁冲突方（当前实例因此未消费事件时非空；供 status/诊断） */
  getConflict(): ChannelOwner | null;
  /** 优雅退出：停 runtime + 释放 owner 锁（SIGINT/SIGTERM 用；enable/disable 内部同路径） */
  dispose(): Promise<void>;
}

export function createManagement(opts?: {
  file?: string;
  env?: NodeJS.ProcessEnv;
  log?: (msg: string) => void;
  /** owner 锁目录（契约 1；测试注入用，缺省 ~/.vuagent/channel-locks 或 env 覆盖） */
  locksDir?: string;
  /** 实例标识（缺省按 baseUrl 端口 + 随机短 id 生成；测试注入用） */
  instanceId?: string;
}): ManagementHandle {
  // file 延迟解析（env 在下方解构；显式 file 参数优先于 env 覆盖）
  const fileOf = () => opts?.file ?? channelsFileFor(env);
  const env = opts?.env ?? process.env;
  const log = opts?.log ?? (() => {});
  let runtime: { start(): Promise<void>; stop(): Promise<void> } | null = null;
  let conflictOwner: ChannelOwner | null = null;
  let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  let heldLockFile: string | null = null;
  let heldInstanceId = "";
  // 实例身份生成一次（M1：此前在 currentOwner 内每次重新随机——同实例
  // enable→enable 时锁里的旧 id ≠ 新 id，pid 又是自己存活 → 自己和自己 409）
  let instanceId: string | null = null;
  const instanceIdOf = (): string => {
    if (!instanceId) {
      let port = "";
      try {
        port = new URL(resolveChannelConfig(readState(fileOf()), env)?.baseUrl ?? "").port || "";
      } catch {
        port = "";
      }
      instanceId = opts?.instanceId ?? `feishu-${port || "x"}-${Math.random().toString(36).slice(2, 8)}`;
    }
    return instanceId;
  };

  const locksDirOf = () =>
    opts?.locksDir ?? (env.VUAGENT_CHANNEL_LOCKS_DIR?.trim() || DEFAULT_LOCKS_DIR);

  /** 本实例持有者身份（instanceId 实例生命周期内稳定，冲突报错一眼看出是谁） */
  function currentOwner(cfg: ChannelConfig): ChannelOwner {
    return {
      instanceId: instanceIdOf(),
      pid: process.pid,
      apiBaseUrl: cfg.baseUrl,
      channelsFile: fileOf(),
      heartbeatAt: 0,
    };
  }

  function stopHeartbeat(): void {
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }

  /** runtime 停止 + 锁释放（disable / 优雅退出 / 被接管）。
   *  不清 conflictOwner：被接管路径需要在 status 保留冲突方信息，
   *  disable 路径显式清（正常关停不存在冲突）。 */
  async function stopRuntime(): Promise<void> {
    stopHeartbeat();
    if (heldLockFile) {
      releaseOwnerLock(heldLockFile, heldInstanceId);
      heldLockFile = null;
    }
    await runtime?.stop().catch(() => {});
  }

  /**
   * 带锁门禁的 runtime 启动（enable 与冷启动统一入口，契约 1）：
   * 他人持有未过期锁 → 不启动消费，记录冲突方并在 status 暴露；
   * 抢到/续持 → 启动 runtime + 30s 心跳。
   */
  async function startRuntime(): Promise<{ ok: boolean; conflict: ChannelOwner | null }> {
    const cfg = resolveChannelConfig(readState(fileOf()), env);
    if (!cfg || !runtime) return { ok: true, conflict: null };
    const lockFile = channelLockFile(locksDirOf(), "feishu", cfg.feishu.appId);
    const owner = currentOwner(cfg);
    const r = acquireOwnerLock(lockFile, owner);
    if (!r.acquired) {
      if (!r.conflict) return { ok: false, conflict: null };
      conflictOwner = r.conflict;
      const c = r.conflict;
      log(
        `[channel] owner 锁冲突：实例 ${c.instanceId}（pid ${c.pid} → ${c.apiBaseUrl}）` +
          ` 正在消费此应用，本实例不启动消费（心跳过期或其退出后可重试 enable）`,
      );
      return { ok: false, conflict: c };
    }
    conflictOwner = null;
    heldLockFile = lockFile;
    heldInstanceId = owner.instanceId;
    stopHeartbeat();
    heartbeatTimer = setInterval(() => {
      if (!heldLockFile) return;
      // 被接管检测（M3）：锁已易主（本实例事件循环曾卡死 >90s，他人接管）——
      // 只静默停写不够：本实例 WS 长连接还活着，会与接管者双消费。
      // 必须停掉本实例 runtime（transport closed 逻辑死亡兜底），并记录冲突方。
      const lock = readOwnerLock(heldLockFile);
      if (lock && lock.instanceId !== heldInstanceId) {
        const takeover = lock;
        log(
          `[channel] owner 锁已被实例 ${takeover.instanceId}（pid ${takeover.pid}）接管——` +
            `本实例停止消费（事件循环曾长时间停顿？）`,
        );
        conflictOwner = takeover;
        void stopRuntime();
        return;
      }
      heartbeatOwnerLock(heldLockFile, heldInstanceId);
    }, OWNER_HEARTBEAT_MS);
    heartbeatTimer.unref?.();
    try {
      await runtime.start();
    } catch (err) {
      // 启动失败（如凭据/网络）：不留锁占位——释放后可重试 enable
      log(`[channel] runtime 启动失败（检查 appId/secret 与网络）: ${err}`);
      stopHeartbeat();
      if (heldLockFile) {
        releaseOwnerLock(heldLockFile, heldInstanceId);
        heldLockFile = null;
      }
      return { ok: false, conflict: null };
    }
    return { ok: true, conflict: null };
  }

  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });

  /**
   * 管理面鉴权：配置了 token（env 或文件）则必须 Bearer 匹配；未配置 token =
   * 本地基线模式（与 server 无 token 档的本地白名单口径一致）放行——否则本地
   * 开发环境永远无法启用 channel。
   */
  function authorized(req: Request): boolean {
    const expected = env.VUAGENT_TOKEN || readState(fileOf()).feishu?.token;
    if (!expected) return true; // 本地基线模式
    const got = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
    return got === expected;
  }

  return {
    setRuntime(r) {
      runtime = r;
    },

    isEnabled() {
      return resolveChannelConfig(readState(fileOf()), env) !== null;
    },

    readFocus() {
      return readState(fileOf()).feishu?.focus ?? {};
    },

    saveFocus(chatId, sessionId) {
      const state = readState(fileOf());
      const focus = { ...(state.feishu?.focus ?? {}), [chatId]: sessionId };
      writeState(fileOf(), { ...state, feishu: { ...state.feishu, focus, enabled: state.feishu?.enabled === true } });
    },

    getConfig() {
      return resolveChannelConfig(readState(fileOf()), env);
    },

    startRuntime,

    getConflict(): ChannelOwner | null {
      return conflictOwner;
    },

    dispose: stopRuntime,

    async handle(req): Promise<Response | null> {
      const url = new URL(req.url);
      const base = "/api/channel/feishu";
      const sub = url.pathname.startsWith(base) ? url.pathname.slice(base.length).replace(/^\/+|\/+$/g, "") : null;
      if (sub === null) return null;

      if (req.method === "GET" && (sub === "" || sub === "status")) {
        const state = readState(fileOf());
        // conflictOwner 陈旧复检：对方释放/心跳过期后不再误报冲突
        if (conflictOwner && heldLockFile) {
          const lock = readOwnerLock(heldLockFile);
          if (!lock || lock.instanceId === heldInstanceId || !ownerLockUsable(lock, Date.now())) {
            conflictOwner = null;
          }
        }
        // 安全口径（评审 R6）：status 免鉴权，只回面板所需布尔——
        // allowedUserIds/targetChatId（管理员身份情报）不在此暴露
        return json({
          enabled: state.feishu?.enabled === true,
          configured: Boolean(state.feishu?.appId || env.VUAGENT_FEISHU_APP_ID),
          // owner 锁冲突（契约 1）：本实例未消费事件的原因与持有方
          ...(conflictOwner
            ? {
                conflict: {
                  instanceId: conflictOwner.instanceId,
                  pid: conflictOwner.pid,
                  apiBaseUrl: conflictOwner.apiBaseUrl,
                },
              }
            : {}),
        });
      }

      if (req.method === "GET" && sub === "config") {
        // 凭据回读（设置面板回填）：与 enable 同级鉴权（配置了 token 必须 Bearer
        // 匹配；本地基线模式放行）。appSecret/server token 均走掩码回显（评审
        // R5：token 等同 server 全权凭据，不得明文多一个网络可读端点）——
        // 带掩码标记的值提交时被视为未修改。
        if (!authorized(req)) return json({ error: "unauthorized" }, 401);
        const f = readState(fileOf()).feishu;
        const secret = f?.appSecret ?? "";
        const token = f?.token ?? "";
        return json({
          appId: f?.appId ?? "",
          appSecret: secret ? SECRET_MASK_PREFIX + secret.slice(-4) : "",
          token: token ? SECRET_MASK_PREFIX + token.slice(-4) : "",
          allowedUserIds: f?.allowedUserIds ?? [],
          workspace: f?.workspace ?? "",
          mode: f?.mode ?? "",
          ...(f?.baseUrl ? { baseUrl: f.baseUrl } : {}),
        });
      }

      if (req.method === "POST" && !authorized(req)) {
        return json({ error: "unauthorized" }, 401);
      }

      if (req.method === "POST" && url.pathname === "/api/channel/feishu/enable") {
        const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
        const state = readState(fileOf());
        // 安全口径（评审 R7）：字段白名单 + 逐项类型校验——未知字段/敏感内部字段
        // （focus 等）不落盘；baseUrl 限 http(s)，防注入外站让 channel 带 Bearer
        // token 自调用外发
        const STRING_FIELDS = ["appId", "appSecret", "token", "baseUrl", "workspace", "mode", "targetChatId"] as const;
        const merged: Record<string, unknown> = { ...state.feishu };
        for (const key of STRING_FIELDS) {
          const v = body[key];
          if (typeof v !== "string" || !v) continue;
          if (key === "baseUrl") {
            try {
              const u = new URL(v);
              if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("protocol");
            } catch {
              return json({ ok: false, error: `baseUrl 仅支持 http(s)：${v}` }, 400);
            }
          }
          merged[key] = v;
        }
        if (body.allowedUserIds !== undefined) {
          if (!Array.isArray(body.allowedUserIds) || body.allowedUserIds.some((u) => typeof u !== "string")) {
            return json({ ok: false, error: "allowedUserIds 必须是字符串数组" }, 400);
          }
          merged.allowedUserIds = body.allowedUserIds;
        }
        merged.enabled = true;
        // 掩码回显未被修改 → 不覆盖已存明文（保留旧 secret/token）
        if (typeof merged.appSecret === "string" && merged.appSecret.startsWith(SECRET_MASK_PREFIX)) {
          merged.appSecret = state.feishu?.appSecret;
        }
        if (typeof merged.token === "string" && merged.token.startsWith(SECRET_MASK_PREFIX)) {
          merged.token = state.feishu?.token;
        }
        writeState(fileOf(), { ...state, feishu: merged as NonNullable<ChannelsFile["feishu"]> });
        // 统一走带 owner 锁门禁的启动（契约 1）：他人持有锁 → 409 + 冲突方信息；
        // 启动失败（凭据/网络）→ 500。两种失败都回滚 enabled=false——
        // 面板「已启用」必须等价于「本实例在消费」
        const r = await startRuntime();
        if (!r.ok) {
          const st = readState(fileOf());
          if (st.feishu) st.feishu.enabled = false;
          writeState(fileOf(), st);
          if (r.conflict) {
            return json(
              {
                ok: false,
                enabled: true,
                conflict: {
                  instanceId: r.conflict.instanceId,
                  pid: r.conflict.pid,
                  apiBaseUrl: r.conflict.apiBaseUrl,
                },
              },
              409,
            );
          }
          return json({ ok: false, enabled: true, error: "channel start failed" }, 500);
        }
        return json({ ok: true, enabled: true });
      }

      if (req.method === "POST" && url.pathname === "/api/channel/feishu/disable") {
        const state = readState(fileOf());
        if (state.feishu) state.feishu.enabled = false;
        writeState(fileOf(), state);
        await stopRuntime();
        conflictOwner = null; // 正常关停无冲突（takeover 路径不经此处）
        return json({ ok: true, enabled: false });
      }

      return json({ error: "not found" }, 404);
    },
  };
}
