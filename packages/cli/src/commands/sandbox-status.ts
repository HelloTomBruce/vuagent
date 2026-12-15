/**
 * vuagent sandbox status —— 沙箱可用性体检（sandbox-hardfloor-plan §5.4）。
 * 对齐 `vuagent paths` 风格：只读探测，不改任何状态。
 *
 * 配置来源三级回退（评审 O5）：环境变量（部署级锁定）> 库内配置（设置页改过的值）
 * > 内置默认。早期只读环境变量，用户在设置里开了沙箱、CLI 却仍显示「未开启」——
 * 而这条命令正是用来验证沙箱的，会直接误导。
 */
import { resolveDataPaths, SeatbeltSandboxProvider, WindowsAccountSandboxProvider } from "@vuagent/server";
import { dirname } from "node:path";
import { openDbReadonly, type SqliteDb } from "../lib/db.js";
import type { CliCopyFn } from "../locale/index.js";

/** 受支持的沙箱档位（direct 之外） */
type SandboxProviderName = "seatbelt" | "windows-account";

function normalizeProvider(raw: string): SandboxProviderName | "direct" {
  return raw === "seatbelt" || raw === "windows-account" ? raw : "direct";
}

/** 档位支持的平台（seatbelt=darwin；windows-account=win32） */
function providerPlatform(name: SandboxProviderName): NodeJS.Platform {
  return name === "seatbelt" ? "darwin" : "win32";
}

export interface SandboxStatusOptions {
  json: boolean;
  /** 数据目录里的库文件；缺省/不存在则跳过库内配置读取（fail-open） */
  dbPath?: string;
}

/** 读库内 security 命名空间的 sandboxProvider（读不到一律 undefined，fail-open） */
async function readProviderFromDb(dbPath?: string): Promise<string | undefined> {
  if (!dbPath) return undefined;
  let db: SqliteDb | undefined;
  try {
    db = await openDbReadonly(dbPath);
    const row = db
      .prepare("SELECT data FROM kv_store WHERE collection = ? AND id = ?")
      .get("harness_config", "security") as { data?: string } | undefined;
    if (!row?.data) return undefined;
    const entity = JSON.parse(row.data) as { values?: Record<string, unknown> };
    const value = entity.values?.sandboxProvider;
    return typeof value === "string" ? value : undefined;
  } catch {
    // 库不存在 / 版本过低 / 读锁冲突：静默回落 env 与默认（诊断命令不应因此失败）
    return undefined;
  } finally {
    try {
      db?.close();
    } catch {
      /* close 失败不影响结论 */
    }
  }
}

export async function runSandboxStatus(
  opts: SandboxStatusOptions,
  t: CliCopyFn
): Promise<number> {
  const providerEnv = (process.env.VUAGENT_SANDBOX_PROVIDER || "").trim().toLowerCase();
  const dbProvider = providerEnv === "" ? await readProviderFromDb(opts.dbPath) : undefined;
  const source: "env" | "db" | "default" =
    providerEnv !== "" ? "env" : dbProvider !== undefined ? "db" : "default";
  const raw = providerEnv !== "" ? providerEnv : (dbProvider ?? "");
  const provider = normalizeProvider(raw);
  const on = provider !== "direct";
  // 平台支持按档位判定：seatbelt 仅 darwin；windows-account 仅 win32
  const platformSupported = on && process.platform === providerPlatform(provider);
  const anySandboxPlatform = process.platform === "darwin" || process.platform === "win32";
  // windows-account 的凭据 blob 落「库文件同级 sandbox/」（与 server 接线同口径）
  const sandboxDataDir = opts.dbPath ? dirname(opts.dbPath) : undefined;

  let probe: { ok: boolean; reason?: string; style?: "deny-default" | "allow-deny" } = { ok: true };
  if (provider === "seatbelt") {
    probe = await new SeatbeltSandboxProvider().probe();
  } else if (provider === "windows-account") {
    probe = await new WindowsAccountSandboxProvider({
      // 与 server 接线同口径：无 --db 时回落平台默认数据目录（"." 会导致假探测）
      dataDir: sandboxDataDir ?? resolveDataPaths().dataDir.path,
    }).probe();
  }

  if (opts.json) {
    console.log(
      JSON.stringify(
        {
          provider,
          label: on ? "on" : "off",
          source,
          envLocked: source === "env",
          platform: process.platform,
          platformSupported,
          probe: on ? probe : { ok: true, reason: "sandbox off: self-check skipped" },
        },
        null,
        2
      )
    );
  } else {
    // 面向使用者：先说「开/关」，技术值放次行（排查时仍可见）
    const label = on ? t("c.sandbox.labelOn") : t("c.sandbox.labelOff");
    console.log(t("c.sandbox.title"));
    console.log(t("c.sandbox.state", { label }));
    if (provider === "seatbelt") {
      console.log(t("c.sandbox.impl", { provider }));
    } else if (provider === "windows-account") {
      console.log(t("c.sandbox.implWindows", { provider }));
    }
    console.log(
      source === "env"
        ? t("c.sandbox.sourceEnv")
        : source === "db"
          ? t("c.sandbox.sourceDb")
          : t("c.sandbox.sourceDefault")
    );
    if (on && !platformSupported) {
      console.log(t("c.sandbox.platformUnsupported", { platform: process.platform }));
    }
    if (on) {
      // 多行自检原因按状态行缩进，避免续行顶格
      const reason = (probe.reason ?? "").split("\n").join("\n  ");
      console.log(probe.ok ? t("c.sandbox.probeOk") : t("c.sandbox.probeFail", { reason }));
      // 墙形态如实披露（macOS 27+ probe 自适应选 allow-deny = 写隔离墙，能力弱于经典四墙）
      if (probe.ok && provider === "seatbelt" && probe.style) {
        console.log(
          t(probe.style === "allow-deny" ? "c.sandbox.styleAllowDeny" : "c.sandbox.styleDenyDefault")
        );
      }
    } else {
      console.log(t("c.sandbox.directHint"));
    }
    if (provider === "direct" && process.platform === "darwin") {
      console.log(t("c.sandbox.darwinEnableHint"));
    }
    if (provider === "direct" && process.platform === "win32") {
      console.log(t("c.sandbox.winEnableHint"));
    }
    if (!anySandboxPlatform) {
      // 平台能力边界只在不支持任何档位的平台上提示（macOS/Windows 用户不必看）
      console.log(t("c.sandbox.platformNote"));
    }
  }
  return on && !probe.ok ? 1 : 0;
}
