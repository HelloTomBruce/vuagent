/**
 * SandboxProvider 抽象（M2 / sandbox-hardfloor-plan §2）
 *
 * 职责边界：
 * - provider 管墙（文件墙 + 网络墙）：probe 探测墙能否立起、wrap 包装一条命令；
 * - 墙立不起来 = **结构化拒绝**（fail-closed），绝不降级 direct 直跑——对齐
 *   `resolveBindPlan` 的 refuse 语义（sandbox-hardfloor-plan §9 不变式 3）；
 * - `direct` provider 即现状（裸 exec + env 净化），零回归、全平台兜底；
 * - 沙箱是服务器级配置（工作区/会话不可覆盖，防被 clone 的仓库自降围栏）；
 *   policy 由 server 装配闭包按配置中心 + workspace 逐次构造，env 净化产物
 *   （`buildChildEnv`）在 bash-tool 侧注入 `baseEnv`。
 */

/**
 * Seatbelt 墙形态（macOS 27 兼容，见 profile-seatbelt.ts 头注释）：
 * - deny-default：经典形态，`(deny default)` 起步逐项放行——读/网络/写全墙（旧 macOS）；
 * - allow-deny：反转形态，`(allow default)` + 定向写拒绝——只保证写墙，
 *   读与网络不受系统级限制（macOS 27+ 上 deny-default 形态会被内核启动链路
 *   SIGABRT，实证见 sandbox-hardfloor 诊断记录；形态与 DSH 生产实现同构）。
 */
export type SeatbeltWallStyle = "deny-default" | "allow-deny";

/** 沙箱策略（provider 无关的策略面；baseEnv 由调用方在 wrap 前注入） */
export interface SandboxPolicy {
  /** 会话可写根（[0] 约定为 workspace.rootPath，同时是命令 cwd） */
  writableRoots: string[];
  /** 用户显式开启的额外只读路径（工具链等，如 ~/.nvm） */
  extraReadPaths: string[];
  /** 网络档位：allowlist=仅代理端口（M3 接线，未接代理时=物理断网）；open=全通（文件墙仍在） */
  networkProfile: "allowlist" | "open";
  /** 出口代理端口（M3；M2 阶段恒 0=不生成放行子句） */
  proxyPort: number;
  /**
   * 出口代理启用（M3 / §6）：allowlist 档且代理已就绪时为 true——seatbelt wrap
   * 据此生成端口放行子句并向 env 注入 HTTP(S)_PROXY/NO_PROXY
   */
  proxyEnabled: boolean;
  /** bash-tool 注入的净化后子进程环境（safe/strict 白名单产物，密钥已剥离） */
  baseEnv: Record<string, string>;
}

/** 包装后的命令：bash-tool 以此替换裸 exec 的 cmd/env/cwd */
export interface WrappedCommand {
  /** 可能被包装（如 `sandbox-exec -f <profile> /bin/sh -c <cmd>`）；direct 原样 */
  command: string;
  /** 净化 + provider 附加（代理变量等）后的子进程环境 */
  env: Record<string, string>;
  cwd: string;
}

export interface SandboxProbeResult {
  ok: boolean;
  /** 失败原因（多行诊断的第一行；wall-check 失败时附完整修复指引） */
  reason?: string;
  /** 探测通过时选定的墙形态（wrap 渲染与 wall-check 断言集据此分流） */
  style?: SeatbeltWallStyle;
}

export interface SandboxProvider {
  readonly name: "seatbelt" | "windows-account" | "direct";
  /** 启动前探测：墙能不能立起来？（含嵌套检测；结果按 provider 实例缓存） */
  probe(): Promise<SandboxProbeResult>;
  /**
   * 包装一条命令。墙未验证或验证失败时抛 `SandboxRefusedError`
   * （含多行诊断 + 修复指引）——调用方据此返回结构化失败，不得 fallback。
   */
  wrap(cmd: string, policy: SandboxPolicy): Promise<WrappedCommand>;
}

/** 沙箱拒绝：墙立不起来或墙内自检不通过（fail-closed 语义载体） */
export class SandboxRefusedError extends Error {
  readonly diagnosis: string;
  constructor(diagnosis: string) {
    super(`sandbox refused: ${diagnosis.split("\n")[0]}`);
    this.name = "SandboxRefusedError";
    this.diagnosis = diagnosis;
  }
}

/* ==========================================================================
   direct 兜底 provider：即现状（裸 exec + env 净化），零回归承诺的载体
   ========================================================================== */

/** direct 单例：wrap 原样透传（cwd 取可写根[0]，与现状 bash-tool 行为一致） */
export const DirectSandboxProvider: SandboxProvider = {
  name: "direct",
  async probe() {
    return { ok: true };
  },
  async wrap(cmd: string, policy: SandboxPolicy): Promise<WrappedCommand> {
    return {
      command: cmd,
      env: policy.baseEnv,
      cwd: policy.writableRoots[0] ?? process.cwd(),
    };
  },
};

/** 供调用方便捷构造完整 policy（bash-tool / 测试共用口径） */
export function buildSandboxPolicy(
  partial: Omit<SandboxPolicy, "baseEnv"> & { baseEnv?: Record<string, string> }
): SandboxPolicy {
  return { baseEnv: {}, ...partial };
}
