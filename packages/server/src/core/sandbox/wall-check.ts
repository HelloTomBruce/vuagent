/**
 * 墙体验证（M2 / sandbox-hardfloor-plan §5.2）
 *
 * 会话首个 bash 调用前，在**真墙内**跑探测脚本，四项断言：
 *   1) 工作区可读
 *   2) 凭据目录（~/.ssh / ~/.vuagent）不可读——连 ls 都不行
 *   3) 直连 github.com:443 失败（allowlist 档；open 档跳过）
 *   4) printenv 无密钥类变量（PWD 为 shell 内置导出，显式排除）
 *
 * 任一不成立 → 结构化拒绝（多行诊断 + 修复指引，对齐 resolveBindPlan 文案风格），
 * 绝不降级 direct 直跑（§9 不变式 3）。本文件只产出脚本与解析裁决；
 * 执行与缓存（policy 哈希 → 探测结果）归 provider。
 */

/** 密钥类变量判定口径与 bash-tool SECRET_ENV_KEY_RE 对齐（PWD 除外——shell 内置导出） */
export const ENV_SECRET_SCAN_RE =
  /(^|_)(KEY|TOKEN|SECRET|PASSWORD|PASSWD|PASSPHRASE|CREDENTIAL|AUTH)|PASSWORD|PASSWD|CREDENTIAL|AUTH/i;

export interface WallCheckInput {
  /** 工作区真实路径（探测可读性） */
  workspaceRoot: string;
  /** 凭据目录清单（探测不可读；目录不存在亦视为"读不到"= 通过） */
  credentialDirs: string[];
  networkProfile: "allowlist" | "open";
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
};

/** 生成探测脚本（纯函数；exit 码即断言编号，WALL_OK 为全过哨兵） */
export function renderWallCheckScript(input: WallCheckInput): string {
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
