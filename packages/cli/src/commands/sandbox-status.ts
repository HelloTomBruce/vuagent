/**
 * vuagent sandbox status —— 沙箱可用性体检（sandbox-hardfloor-plan §5.4）。
 * 对齐 `vuagent paths` 风格：只读探测，不改任何状态。
 *
 * 配置来源三级回退（评审 O5）：环境变量（部署级锁定）> 库内配置（设置页改过的值）
 * > 内置默认。早期只读环境变量，用户在设置里开了沙箱、CLI 却仍显示「未开启」——
 * 而这条命令正是用来验证沙箱的，会直接误导。
 */
import { SeatbeltSandboxProvider } from "@vuagent/server";
import { openDbReadonly, type SqliteDb } from "../lib/db.js";
import type { CliCopyFn } from "../locale/index.js";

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
  const provider = raw === "seatbelt" ? "seatbelt" : "direct";
  const platformSupported = process.platform === "darwin";

  let probe: { ok: boolean; reason?: string } = { ok: true };
  if (provider === "seatbelt") {
    probe = await new SeatbeltSandboxProvider().probe();
  }

  if (opts.json) {
    console.log(
      JSON.stringify(
        {
          provider,
          label: provider === "seatbelt" ? "on" : "off",
          source,
          envLocked: source === "env",
          platform: process.platform,
          platformSupported,
          probe:
            provider === "seatbelt"
              ? probe
              : { ok: true, reason: "sandbox off: self-check skipped" },
        },
        null,
        2
      )
    );
  } else {
    // 面向使用者：先说「开/关」，技术值放次行（排查时仍可见）
    const label = provider === "seatbelt" ? t("c.sandbox.labelOn") : t("c.sandbox.labelOff");
    console.log(t("c.sandbox.title"));
    console.log(t("c.sandbox.state", { label }));
    if (provider === "seatbelt") {
      console.log(t("c.sandbox.impl", { provider }));
    }
    console.log(
      source === "env"
        ? t("c.sandbox.sourceEnv")
        : source === "db"
          ? t("c.sandbox.sourceDb")
          : t("c.sandbox.sourceDefault")
    );
    if (provider === "seatbelt" && !platformSupported) {
      console.log(t("c.sandbox.platformUnsupported", { platform: process.platform }));
    }
    if (provider === "seatbelt") {
      // 多行自检原因按状态行缩进，避免续行顶格
      const reason = (probe.reason ?? "").split("\n").join("\n  ");
      console.log(probe.ok ? t("c.sandbox.probeOk") : t("c.sandbox.probeFail", { reason }));
    } else {
      console.log(t("c.sandbox.directHint"));
    }
    if (platformSupported && provider === "direct") {
      console.log(t("c.sandbox.darwinEnableHint"));
    }
    if (!platformSupported) {
      // 平台能力边界只在非 macOS 上提示，macOS 用户不必看
      console.log(t("c.sandbox.platformNote"));
    }
  }
  return provider === "seatbelt" && !probe.ok ? 1 : 0;
}
