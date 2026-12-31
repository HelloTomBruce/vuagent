/**
 * 管理面（design D2b）：channel 自托管的 enable/disable/status HTTP handler，
 * 状态持久化 ~/.vuagent/channels.json。console 设置卡经 CLI fetch 组合层调它——
 * 不进 server 路由表，核心零改动。enable 即热启 channel 实例（进程不重启）。
 */

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { homedir } from "node:os";
import type { ChannelConfig } from "./types.js";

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
    // 管家落点（steward-mode-design P1-b）
    channelTag: "feishu",
    steward: { ...(f.workspace ? { workspace: f.workspace } : {}) },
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
  /** 热启/热停 runtime（由 start.ts 注入；enable/disable 即调） */
  setRuntime(runtime: { start(): Promise<void>; stop(): Promise<void> }): void;
}

export function createManagement(opts?: {
  file?: string;
  env?: NodeJS.ProcessEnv;
  log?: (msg: string) => void;
}): ManagementHandle {
  // file 延迟解析（env 在下方解构；显式 file 参数优先于 env 覆盖）
  const fileOf = () => opts?.file ?? channelsFileFor(env);
  const env = opts?.env ?? process.env;
  const log = opts?.log ?? (() => {});
  let runtime: { start(): Promise<void>; stop(): Promise<void> } | null = null;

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

    async handle(req): Promise<Response | null> {
      const url = new URL(req.url);
      const base = "/api/channel/feishu";
      const sub = url.pathname.startsWith(base) ? url.pathname.slice(base.length).replace(/^\/+|\/+$/g, "") : null;
      if (sub === null) return null;

      if (req.method === "GET" && (sub === "" || sub === "status")) {
        const state = readState(fileOf());
        return json({
          enabled: state.feishu?.enabled === true,
          configured: Boolean(state.feishu?.appId || env.VUAGENT_FEISHU_APP_ID),
          allowedUserIds: state.feishu?.allowedUserIds ?? [],
          targetChatId: state.feishu?.targetChatId,
        });
      }

      if (req.method === "GET" && sub === "config") {
        // 凭据回读（设置面板回填）：与 enable 同级鉴权（配置了 token 必须 Bearer
        // 匹配；本地基线模式放行）。appSecret 走掩码回显（评审 Required：避免
        // 明文密钥多出一个网络可读端点）——带掩码标记的值提交时被视为未修改。
        if (!authorized(req)) return json({ error: "unauthorized" }, 401);
        const f = readState(fileOf()).feishu;
        const secret = f?.appSecret ?? "";
        return json({
          appId: f?.appId ?? "",
          appSecret: secret ? SECRET_MASK_PREFIX + secret.slice(-4) : "",
          allowedUserIds: f?.allowedUserIds ?? [],
          workspace: f?.workspace ?? "",
          ...(f?.baseUrl ? { baseUrl: f.baseUrl } : {}),
          ...(f?.token ? { token: f.token } : {}),
        });
      }

      if (req.method === "POST" && !authorized(req)) {
        return json({ error: "unauthorized" }, 401);
      }

      if (req.method === "POST" && url.pathname === "/api/channel/feishu/enable") {
        const body = (await req.json().catch(() => ({}))) as Partial<NonNullable<ChannelsFile["feishu"]>>;
        const state = readState(fileOf());
        const merged: NonNullable<ChannelsFile["feishu"]> = {
          ...state.feishu,
          ...body,
          enabled: true,
        };
        // 掩码回显未被修改 → 不覆盖已存明文（保留旧 secret）
        if (merged.appSecret?.startsWith(SECRET_MASK_PREFIX)) {
          merged.appSecret = state.feishu?.appSecret;
        }
        writeState(fileOf(), { ...state, feishu: merged });
        const cfg = resolveChannelConfig(readState(fileOf()), env);
        if (cfg && runtime) {
          await runtime.start().catch((err) => log(`channel start failed: ${err}`));
        }
        return json({ ok: true, enabled: true });
      }

      if (req.method === "POST" && url.pathname === "/api/channel/feishu/disable") {
        const state = readState(fileOf());
        if (state.feishu) state.feishu.enabled = false;
        writeState(fileOf(), state);
        await runtime?.stop().catch(() => {});
        return json({ ok: true, enabled: false });
      }

      return json({ error: "not found" }, 404);
    },
  };
}
