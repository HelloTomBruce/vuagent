import fs from "node:fs";
import { resolveDataPaths, type DataPaths } from "@vuagent/server";
import { runMission, type RunMissionOptions } from "@vuagent/envoy";

/**
 * `vuagent envoy run` —— agent 派发任务的子命令（envoy-design.md §3/§5）。
 *
 * 自含参数面（--spec / --data-dir），不经顶层 parseArgs——exit code 即 mission
 * 语义（0/1/2/3/4/130，见 @vuagent/envoy exit-codes），与顶层 `3=实例锁` 作用域
 * 隔离；编排器只看退出码做粗路由。envelope 从 --spec 文件或 stdin 传入。
 */

const ENVOY_HELP = `vuagent envoy —— agent 派发任务执行器（headless harness）

用法:
  vuagent envoy run --spec <mission.json> [--data-dir <dir>]
  cat mission.json | vuagent envoy run

参数:
  --spec <file>      mission envelope JSON 文件（缺省读 stdin）
  --data-dir <dir>   数据目录（缺省按 VUAGENT_HOME/平台默认解析）
  -h, --help         显示本帮助

退出码: 0 completed | 1 failed | 2 budget_exhausted | 3 approval_denied | 4 invalid_spec | 130 cancelled
契约: stdout 复行为 NDJSON（progress 事件流 + 末行 EnvoyReport）；stdin 接收
{"type":"approval-response","actionId":"...","decision":"approve|deny"} 裁决回写。
`;

function readStdin(): Promise<string> {
  return new Promise((resolve) => {
    let text = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk: string | Buffer) => {
      text += typeof chunk === "string" ? chunk : chunk.toString("utf8");
    });
    process.stdin.on("end", () => resolve(text));
  });
}

/**
 * runMission 选项装配（唯一入口——runEnvoyCommand 与测试共用）：
 * **stdin 必须透传 process.stdin**——StdioChannel 的裁决回写通道（派发方
 * answer_mission → supervisor → 子进程 stdin → PolicyActionHub）。漏传时
 * attach() 早退，裁决写进管道无人读，特使无限挂起（2026-12-25 用户实测缺陷：
 * 父已放行、子进程静默等待，「半天没反应」）。
 */
export function buildRunMissionOptions(args: {
  specText: string;
  paths: DataPaths;
  signal: AbortSignal;
}): RunMissionOptions {
  return {
    specText: args.specText,
    dataDir: args.paths.dataDir.path,
    mainDbPath: args.paths.dbPath.path,
    mcpConfigPath: args.paths.mcpConfigPath?.path,
    signal: args.signal,
    stdin: process.stdin,
  };
}

export async function runEnvoyCommand(argv: string[]): Promise<number> {
  if (argv.includes("-h") || argv.includes("--help")) {
    console.log(ENVOY_HELP);
    return 0;
  }
  if (argv[0] !== "run" && argv[0]?.startsWith("-") !== true) {
    console.error(`未知子命令: ${argv[0]}（当前仅支持 run）`);
    console.log(ENVOY_HELP);
    return 2;
  }

  let specPath: string | undefined;
  let dataDir: string | undefined;
  for (let i = argv[0] === "run" ? 1 : 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === "--spec") specPath = argv[++i];
    else if (token.startsWith("--spec=")) specPath = token.slice("--spec=".length);
    else if (token === "--data-dir") dataDir = argv[++i];
    else if (token.startsWith("--data-dir=")) dataDir = token.slice("--data-dir=".length);
    else {
      console.error(`未知参数: ${token}`);
      console.log(ENVOY_HELP);
      return 2;
    }
  }

  let specText: string | undefined;
  try {
    if (specPath) {
      specText = fs.readFileSync(specPath, "utf8");
    } else if (!process.stdin.isTTY) {
      specText = await readStdin();
    }
  } catch (err) {
    console.error(`envoy: spec 不可读: ${(err as Error).message}`);
    return 4;
  }
  if (!specText || !specText.trim()) {
    console.error("envoy: 缺少 mission envelope（--spec <file> 或 stdin 传入）");
    return 4;
  }

  const paths = resolveDataPaths({ dataDir });
  const controller = new AbortController();
  const onSignal = () => controller.abort();
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);
  try {
    const result = await runMission(
      buildRunMissionOptions({ specText, paths, signal: controller.signal }),
    );
    for (const message of result.errors) {
      console.error(`envoy: ${message}`);
    }
    return result.exitCode;
  } finally {
    process.removeListener("SIGINT", onSignal);
    process.removeListener("SIGTERM", onSignal);
  }
}
