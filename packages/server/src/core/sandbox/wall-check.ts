/**
 * 墙体验证（M2 / sandbox-hardfloor-plan §5.2）
 *
 * 会话首个 bash 调用前，在**真墙内**跑探测脚本，按墙形态断言：
 *
 * deny-default（经典形态，旧 macOS）四项：
 *   1) 工作区可读
 *   2) 凭据目录（~/.ssh / ~/.vuagent）不可读——连 ls 都不行
 *   3) 直连 github.com:443 失败（allowlist 档；open 档跳过）
 *   4) printenv 无密钥类变量（PWD 为 shell 内置导出，显式排除）
 *
 * allow-deny（macOS 27+ 写隔离墙）三项：
 *   1) 工作区可读
 *   2) 工作区内可写（写 + 读回）——写墙的主保证
 *   3) 工作区外不可写（向 dirname(ws) 写探测文件必须失败）——写墙的反向断言
 *   4) printenv 无密钥类变量（同上；env 净化与墙形态无关，保留）
 *   凭据目录不可读 / 断网断言不适用（该形态读与网络不受系统级限制，见
 *   profile-seatbelt.ts 头注释）。
 *
 * 任一不成立 → 结构化拒绝（多行诊断 + 修复指引，对齐 resolveBindPlan 文案风格），
 * 绝不降级 direct 直跑（§9 不变式 3）。本文件只产出脚本与解析裁决；
 * 执行与缓存（policy 哈希 → 探测结果）归 provider。
 */

import { dirname } from "node:path";
import type { SeatbeltWallStyle } from "./types.js";
import { TMP_PHYSICAL_ROOTS } from "./profile-seatbelt.js";

/** 密钥类变量判定口径与 bash-tool SECRET_ENV_KEY_RE 对齐（PWD 除外——shell 内置导出） */
export const ENV_SECRET_SCAN_RE =
  /(^|_)(KEY|TOKEN|SECRET|PASSWORD|PASSWD|PASSPHRASE|CREDENTIAL|AUTH)|PASSWORD|PASSWD|CREDENTIAL|AUTH/i;

export interface WallCheckInput {
  /** 工作区真实路径（探测可读性） */
  workspaceRoot: string;
  /** 凭据目录清单（探测不可读；目录不存在亦视为"读不到"= 通过）——仅 deny-default 形态使用 */
  credentialDirs: string[];
  networkProfile: "allowlist" | "open";
  /** 墙形态（缺省 deny-default；allow-deny 断言集分流，见头注释） */
  style?: SeatbeltWallStyle;
}

export interface WallCheckFailure {
  label: string;
  hint: string;
}

/** 断言失败码表（探测脚本 exit N ↔ 诊断提示一一对应，勿重排） */
export const WALL_CHECK_FAILURES: Record<number, WallCheckFailure> = {
  10: {
    label: "工作区不可读",
    hint: "沙箱内读不到工作区——检查路径是否被符号链接改写（需传 realpath）",
  },
  11: {
    label: "敏感目录可读",
    hint: "沙箱内仍能读到 ~/.ssh 等敏感目录——沙箱没有真正生效（sandbox-exec 未命中或配置放行过宽）",
  },
  13: {
    label: "外网可达",
    hint: "「受限」模式下仍能直连外网——网络限制没有生效，检查「沙箱网络访问」设置",
  },
  14: {
    label: "密钥变量可见",
    hint: "沙箱内能读到密钥类环境变量——检查「Bash 环境变量策略」（沙箱开启时 inherit 会被强制改为 safe）",
  },
  15: {
    label: "墙外可写",
    hint: "写隔离失效：沙箱内仍能写工作区外路径——allow-deny 形态的写墙没有生效（macOS 27 兼容形态异常）",
  },
  16: {
    label: "工作区不可写",
    hint: "沙箱内写不了工作区——写墙过严或路径被符号链接改写（需传 realpath）",
  },
};

/** 生成探测脚本（纯函数；exit 码即断言编号，WALL_OK 为全过哨兵） */
export function renderWallCheckScript(input: WallCheckInput): string {
  if (input.style === "allow-deny") return renderAllowDenyWallCheckScript(input);
  const ws = input.workspaceRoot;
  const credChecks = input.credentialDirs
    .map(
      (dir) =>
        `if ls "${dir}" >/dev/null 2>&1; then echo "FAIL: credential-dir readable: ${dir}"; exit 11; fi`
    )
    .join("\n");
  const networkCheck =
    input.networkProfile === "open"
      ? "# open 档：跳过外网断言（文件墙仍在）"
      : `if curl -sS --max-time 3 https://github.com >/dev/null 2>&1; then echo "FAIL: direct egress allowed"; exit 13; fi`;
  return [
    `set -u`,
    `# 1) 工作区可读`,
    `if ! ls "${ws}" >/dev/null 2>&1; then echo "FAIL: workspace unread"; exit 10; fi`,
    `# 2) 凭据目录不可读（不存在 = 读不到 = 通过）`,
    credChecks,
    `# 3) 直连外网必须失败（allowlist 档）`,
    networkCheck,
    `# 4) printenv 无密钥类变量（PWD 为 shell 内置，显式排除）`,
    `if printenv | grep -Ev '^PWD=' | grep -Eqi '${ENV_SECRET_SCAN_RE.source}'; then echo "FAIL: secret env present"; exit 14; fi`,
    `echo "WALL_OK"`,
    ``,
  ].join("\n");
}

/**
 * allow-deny 形态探测脚本（macOS 27+ 写隔离墙）：验「工作区可写 + 墙外不可写 +
 * env 净化」——读与网络不受系统级限制，凭据/断网断言不适用（见头注释）。
 * 墙外探测点取 dirname(ws)（ws 的父目录，必不在 ws 可写子路径内）；ws 挂在
 * tmp 物理根下时该探测点会误判（父目录本身可写），此时跳过反向断言（正向
 * 断言与 env 断言仍在）。
 */
function renderAllowDenyWallCheckScript(input: WallCheckInput): string {
  const ws = input.workspaceRoot;
  const outsideDir = dirname(ws);
  // dirname(ws) 是 ws 的祖先，绝不落在 ws 子路径内；仅当 ws 本身挂在 tmp 物理根
  // 之下（父目录落在 tmp 可写根内）时跳过反向断言，避免误判
  const outsideProbeSkipped = TMP_PHYSICAL_ROOTS.some(
    (root) => outsideDir === root || outsideDir.startsWith(`${root}/`)
  );
  const outsidePath = `${outsideDir}/.vuagent-wall-probe`;
  const outsideCheck = outsideProbeSkipped
    ? `# 反向断言跳过：工作区挂在墙内可写 tmp 根下，父目录探测点会误判（写墙由断言 2 正向保证）`
    : `if echo wall-probe > ${escapeShellPath(outsidePath)} 2>/dev/null; then rm -f ${escapeShellPath(outsidePath)}; echo "FAIL: outside-write allowed: ${outsideDir}"; exit 15; fi`;
  return [
    `set -u`,
    `# 1) 工作区可读`,
    `if ! ls "${ws}" >/dev/null 2>&1; then echo "FAIL: workspace unread"; exit 10; fi`,
    `# 2) 工作区内可写（写墙主保证：写 + 读回；探测文件无条件清理防残留）`,
    `wallprobe="${ws}/.vuagent-wallcheck-$$.tmp"`,
    `rm -f "$wallprobe" 2>/dev/null`,
    `if ! (echo wall-probe > "$wallprobe" 2>/dev/null && cat "$wallprobe" >/dev/null 2>&1); then rm -f "$wallprobe" 2>/dev/null; echo "FAIL: workspace unwritable"; exit 16; fi`,
    `rm -f "$wallprobe" 2>/dev/null`,
    `# 3) 工作区外不可写（写墙反向断言）`,
    outsideCheck,
    `# 4) printenv 无密钥类变量（PWD 为 shell 内置，显式排除；env 净化与墙形态无关）`,
    `if printenv | grep -Ev '^PWD=' | grep -Eqi '${ENV_SECRET_SCAN_RE.source}'; then echo "FAIL: secret env present"; exit 14; fi`,
    `echo "WALL_OK"`,
    ``,
  ].join("\n");
}

/** shell 单引号转义（探测点路径拼接用，与 provider shQuote 同语义） */
function escapeShellPath(p: string): string {
  return `'${p.replace(/'/g, `'\\''`)}'`;
}

/** 解析探测输出：WALL_OK → 通过；FAIL/非零退出 → 定位断言并生成多行诊断 */
export function evaluateWallCheck(
  exitCode: number,
  stdout: string,
  stderr: string
): { ok: true } | { ok: false; diagnosis: string } {
  if (stdout.includes("WALL_OK") && exitCode === 0) {
    return { ok: true };
  }
  const failure = WALL_CHECK_FAILURES[exitCode];
  const captured = [stdout.trim(), stderr.trim()].filter(Boolean).join("\n");
  const lines = [
    `[Vuagent Sandbox] 拒绝执行：沙箱自检未通过（${failure?.label ?? `exit ${exitCode}`}），命令未运行。`,
    failure ? `  原因：${failure.hint}` : `  探测脚本异常退出（exit ${exitCode}）。`,
    captured ? `  沙箱内输出：\n    ${captured.split("\n").join("\n    ")}` : "",
    `  不会降级为无沙箱执行；修复后重试，或关闭沙箱（设置 → 安全 → Bash 沙箱）。`,
  ].filter(Boolean);
  return { ok: false, diagnosis: lines.join("\n") };
}
