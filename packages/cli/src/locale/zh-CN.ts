/**
 * CLI 中文（简体）默认文案目录。
 *
 * 所有用户可见 stdout/stderr 输出的默认值；键为点路径 id，按命令分组
 * （`c.<command>.<item>`：main.ts → c.main.*、commands/doctor.ts → c.doctor.* …，
 * lib/ 深层模块按模块分组：c.db.*、c.lock.*）。
 * 值与迁移前源码内的字面量逐字一致（zh-CN 是向后兼容基线，默认零行为变化）。
 *
 * 新增键规则：
 * - 键名：`c.<command>.<item>` 点路径，纯小写驼峰分组；
 * - 插值：用 `{name}` 命名占位符（不支持复数/性别等 ICU 语法）；
 * - en-US.ts 必须保持键集合与本文档一致（类型层 Record<CliMessageKey, string> 强制）。
 */
export const cliZhCN = {
  // ---------------------------------------------------------------- main.ts
  "c.main.help": `vuagent {version} —— 一条命令起 harness 服务 + console

用法：
  vuagent [start] [选项]     启动服务（默认命令）
  vuagent paths              打印数据路径解析结果（含来源）
  vuagent doctor [--fix-lock] [--json]
                             数据目录体检：库完整性/体积、WAL 阈值、最大 turn 行与
                             top sessions（W2 指标）、锁、端口、凭据、console 资源
  vuagent sandbox status [--json]
                             沙箱可用性体检：是否开启、平台是否支持、系统沙箱自检结果
  vuagent backup [--out <path>] [--json]
                             VACUUM INTO 安全快照（写中可执行）→ exports/，产物自证 integrity
  vuagent export [--out <path>] [--json]
                             逻辑导出（schemaVersion JSON，可人工检视/跨机迁移）
  vuagent import <file> [--strategy skip|overwrite] [--json]
                             回灌导出文件（skip=冲突跳过默认 / overwrite=覆盖）
  vuagent migrate --from <db> [--dry-run] [--overwrite]
                             旧散落库（CWD 时代 .vuagent/harness.db）→ 当前数据目录
  vuagent migrate --checkpoints [--dry-run] [--no-backup] [--vacuum] [--session <id>]
                             W2 拆行迁移：legacy turn 内联快照 → session_checkpoints
                             （强制先备份；content 为空的轮次从最后快照物化 content）
  vuagent prune --older-than <dur> [--keep <id>…] [--vacuum] [--dry-run] [--json]
                             显式清理（必须给口径）：级联删会话/turn/checkpoint 行 +
                             成本台账；--vacuum 顺带紧凑化库文件
  vuagent --version          打印版本
  vuagent --help             本帮助

选项：
  --port <n>          监听端口（默认 6880；0 = 随机可用端口，启动后打印实际值）
  --host <host>       绑定地址（默认 127.0.0.1；对外绑定需 VUAGENT_TOKEN）
  --data-dir <path>   数据目录（默认 ~/.vuagent；也可用 VUAGENT_HOME）
  --db <path>         只覆盖 SQLite 库文件位置（":memory:" = 纯内存试跑）
  --console-dir <p>   console 静态资源目录（默认随包内置；开发期指向 apps/playground/dist）
  --workspace <path>  确保存在以该路径为根的工作区（headless 环境免「选文件夹」）
  --open / --no-open  启动后打开浏览器（默认开；CI/无 TTY 自动关）
  --lang <zh|en>      输出语言（默认 zh；也可用 VUAGENT_LANG）

环境变量：
  VUAGENT_HOME / DB_PATH / VUAGENT_CONSOLE_DIR / VUAGENT_TOKEN / VUAGENT_ALLOW_SHARED
`,
  "c.main.errFlagMissingValue": "选项 {flag} 缺参数",
  "c.main.errStrategyInvalid": "--strategy 只支持 skip | overwrite（收到 {value}）",
  "c.main.errUnknownFlag": "未知选项 {flag}",
  "c.main.errUnknownCommand": "未知命令 {command}",
  "c.main.errImportNeedsFile": "import 需要输入文件：vuagent import <file>",
  "c.main.errPortInvalid": "--port 非法：{port}",
  "c.main.errLangInvalid": "--lang 只支持 zh | en（收到 {value}）",
  "c.main.errStartupFailed": "✗ 启动失败：{message}",
  "c.main.errLockHeld": "✗ 该数据目录已有实例在运行：pid {pid}, 端口 {port}, 数据目录 {dataDir}",
  "c.main.lockHeldReuse": "  复用： open http://{host}:{port}/console",
  "c.main.lockHeldAlt": "  另起： vuagent --data-dir ~/.vuagent-alt",
  "c.main.lockHeldClear": "  清残留： vuagent doctor --fix-lock   （仅在确认进程已死时使用）",
  "c.main.errLockAcquireFailed": "✗ 抢锁失败：{error}",
  "c.main.shutdownSignal": "\n[vuagent] 收到 {signal}：停受理新请求，等待在途轮次抽干（上限 20s）...",
  "c.main.errPortInUse": "✗ 端口 {port} 已被占用——可能已有实例在跑；换端口用 --port，或先 vuagent doctor 体检",
  "c.main.errListenFailed": "✗ 监听失败：{message}",
  "c.main.bannerConsoleMissing": "  console  （未找到 console 资源，API-only；--console-dir 或安装 @vuagent/console）",
  "c.main.bannerNoCredentials": "  hint     未检测到模型凭据：设置 OPENAI_API_KEY / ANTHROPIC_API_KEY，或在 console → 设置 中添加供应商",

  // ---------------------------------------------------------- commands/doctor.ts
  "c.doctor.sqliteOk": "可用（SQLite {version}，node {node}）",
  "c.doctor.sqliteUnavailable": "不可用：{message}",
  "c.doctor.sqliteUpgradeHint": "升级 Node ≥ 22.13（或 23.4+）",
  "c.doctor.dataDirMissing": "不存在：{path}（{source}）",
  "c.doctor.dataDirAutoCreateHint": "首次 vuagent start 时自动创建",
  "c.doctor.dataDirPermsTooWide": "权限过宽：{path}（{mode}）",
  "c.doctor.dataDirPermsHint": "建议 chmod 700（doctor 不自动改用户目录权限）",
  "c.doctor.dataDirOk0700": "{path}（0700）",
  "c.doctor.dbInMemory": "内存库（--db :memory:）——重启即失忆，不落盘",
  "c.doctor.dbMissing": "库不存在：{path}",
  "c.doctor.dbOk": "{path}（{size}，integrity ok）",
  "c.doctor.dbIntegrityBad": "完整性异常：{result}",
  "c.doctor.dbIntegrityHint": "从最近 backup 恢复，或联系维护者",
  "c.doctor.topSession": "最大会话 {sessionId}…：{bytes} / {turns} turns（最大单 turn 行 {maxTurn}）",
  "c.doctor.topSessionHint": "瘦身：vuagent prune --older-than 30d --vacuum",
  "c.doctor.turnRowLarge": "最大单 turn 行 {size}（>3MB 多为拆行前的 legacy 数据）",
  "c.doctor.turnRowHint": "迁移：vuagent migrate --checkpoints --dry-run",
  "c.doctor.ruleApplied": "注入 {rules}",
  "c.doctor.ruleSkipped": "待上下文 {rules}",
  "c.doctor.ruleJoin": "；",
  "c.doctor.ruleRow": "{name} → {detail}",
  "c.doctor.unnamedProvider": "(未命名)",
  "c.doctor.providerRuleNote": "{name}：{note}",
  "c.doctor.providerRulesSummary": "{count} 个供应商命中域名规则：{rows}",
  "c.doctor.providerRulesMore": " 等 {count} 个",
  "c.doctor.dbOpenFailed": "无法打开：{message}",
  "c.doctor.walLarge": "WAL {size}（>32MB）",
  "c.doctor.walHint": "执行 vuagent backup（顺带 checkpoint 回收空间）",
  "c.doctor.lockCleared": "残留锁已清除",
  "c.doctor.lockNothingToClear": "无锁可清（--fix-lock 空操作）",
  "c.doctor.lockHeld": "持有中：pid {pid}（端口 {port}，版本 {version}）",
  "c.doctor.lockHeldHint": "确认进程已死后清理：vuagent doctor --fix-lock",
  "c.doctor.lockStale": "残留锁（持有进程已死或文件损坏）",
  "c.doctor.lockStaleHint": "清理：vuagent doctor --fix-lock",
  "c.doctor.lockNone": "无锁",
  "c.doctor.portBusy": "端口 {port} 已被占用",
  "c.doctor.portBusyHint": "换端口：vuagent --port 0（随机）；或排查占用者",
  "c.doctor.portFree": "{port} 可用",
  "c.doctor.credentialsOk": "环境变量含模型凭据（OPENAI/ANTHROPIC）",
  "c.doctor.credentialsMissing": "未检测到 OPENAI_API_KEY / ANTHROPIC_API_KEY",
  "c.doctor.credentialsHint": "设置后重启；或在 console → 设置 中添加供应商（存于库内）",
  "c.doctor.consoleOk": "{path}（{source}）",
  "c.doctor.consoleMissing": "未找到 console 静态资源（API-only）",
  "c.doctor.consoleHint": "安装 @vuagent/console（随 @vuagent/cli 依赖自动带上）；开发期 --console-dir apps/playground/dist",
  "c.doctor.mcpNone": "无 MCP 配置（mcp.json 不存在或为空——MCP 不启用）",
  "c.doctor.mcpSummary": "mcp.json：{enabled} 个启用{extra}（{names}）；连接状态在服务运行时经日志查看",
  "c.doctor.mcpDisabledPart": " / {count} 个禁用",
  "c.doctor.mcpParseFailed": "mcp.json 解析失败：{message}",
  "c.doctor.mcpParseHint": "修复 JSON 语法或暂时移走该文件（服务会跳过 MCP 初始化）",
  "c.doctor.reportHasError": "\n✗ 存在 error 项",
  // ⑪ sandbox 检查项（M2 / sandbox-hardfloor-plan §5.3）
  "c.doctor.sandboxNonDarwin": "非 macOS（{platform}）——暂无系统级沙箱；危险命令仍需人工审批，密钥环境变量仍会剥离",
  "c.doctor.sandboxSeatbeltEnabled": "沙箱已开启，自检通过（可用、未嵌套）",
  "c.doctor.sandboxSeatbeltAvailable": "系统沙箱可用（当前未开启，自检通过）",
  "c.doctor.sandboxEnableHint": "可开启：设置 → 安全 → Bash 沙箱",
  "c.doctor.sandboxProbeFailed": "沙箱已开启但自检失败：{reason}（每次 bash 调用都会被拒绝，不会降级直跑）",
  "c.doctor.sandboxProbeDegraded": "系统沙箱自检未通过（不可用或处于嵌套环境）；未开启沙箱时不受影响",
  "c.doctor.sandboxWinEnabled": "Windows 账户沙箱已开启，自检通过（账户已建置、凭据可解密）",
  "c.doctor.sandboxWinAvailable": "Windows 账户沙箱可用（账户已建置，当前未开启）",
  "c.doctor.sandboxWinProbeFailed": "Windows 账户沙箱已开启但自检失败：{reason}（每次 bash 调用都会被拒绝，不会降级直跑）",
  "c.doctor.sandboxWinProbeDegraded": "Windows 账户沙箱账户尚未建置或凭据不可解密；未开启沙箱时不受影响（开启前需以运行服务的账户提升执行 provisioning）",
  "c.doctor.reportNoError": "\n✓ 无 error 项（warn 为建议项）",

  // ---------------------------------------------------------- commands/sandbox-status.ts
  // 沙箱体检（sandbox-hardfloor-plan §5.4）：面向使用者的表述，不出现里程碑编号
  "c.sandbox.title": "Bash 沙箱状态",
  "c.sandbox.labelOn": "已开启",
  "c.sandbox.labelOff": "未开启",
  "c.sandbox.state": "  状态：{label}",
  "c.sandbox.impl": "  实现：macOS 系统沙箱（{provider}）",
  "c.sandbox.implWindows": "  实现：Windows 账户沙箱（{provider}，低权账户文件墙；网络为代理软约束）",
  "c.sandbox.sourceEnv": "  来源：环境变量 VUAGENT_SANDBOX_PROVIDER",
  "c.sandbox.sourceDefault": "  来源：默认设置（可在 设置 → 安全 → Bash 沙箱 中修改）",
  "c.sandbox.sourceDb": "  来源：设置页（已保存到本地库）",
  "c.sandbox.platformUnsupported": "  ⚠ 当前平台 {platform} 不支持系统级沙箱——若开启，每次 bash 调用都会被拒绝（不会降级直跑）",
  "c.sandbox.probeOk": "  自检：✓ 系统沙箱可用（未处于嵌套环境）",
  "c.sandbox.probeFail": "  自检：✗ {reason}",
  "c.sandbox.directHint": "  当前未开启沙箱：命令可访问任意文件与网络（密钥环境变量仍会剥离，危险命令仍会强制人工审批）",
  "c.sandbox.styleDenyDefault": "  墙形态：完整墙（工作区外不可写；凭据目录不可读；网络按白名单；env 净化）",
  "c.sandbox.styleAllowDeny": "  墙形态：写隔离（macOS 27+）——仅保证工作区外不可写；读与网络不受系统级限制，「网络白名单」在此形态下不生效",
  "c.sandbox.darwinEnableHint": "  提示：开启后命令在系统沙箱内执行；macOS 27+ 自动选用写隔离形态（仅保证工作区外不可写），旧系统为完整墙（读不到 ~/.ssh 等）——详情见 `vuagent sandbox status`",
  "c.sandbox.winEnableHint": "  提示：开启 Windows 账户沙箱后，命令以低权账户运行，读不到 ~/.ssh 等敏感目录（网络为代理软约束）",
  "c.sandbox.platformNote": "  当前平台暂无系统级沙箱支持；危险命令仍需人工审批，密钥环境变量仍会剥离",

  // ---------------------------------------------------------- commands/backup.ts
  "c.backup.errDbMissing": "✗ 库不存在：{path}（先 vuagent start 创建）",
  "c.backup.errIntegrity": "✗ 备份完整性异常：{integrity}（产物 {out}）",
  "c.backup.done": "✓ 备份完成：{out}",
  "c.backup.summary": "  源 {source} + WAL {wal} → 产物 {out}（{rows} 行，integrity ok）",
  "c.backup.restoreHint": "  恢复：停服后把产物拷回 {path}（覆盖前先备份当前文件）",

  // ---------------------------------------------------------- commands/export-import.ts（export）
  "c.export.errDbMissing": "✗ 库不存在：{path}（先 vuagent start 创建）",
  "c.export.done": "✓ 导出完成：{out}",
  "c.export.summary": "  {rows} 行 / {collections} 个集合",

  // ---------------------------------------------------------- commands/export-import.ts（import）
  "c.import.errDbMissing": "✗ 库不存在：{path}（先 vuagent start 创建，或直接空目录起一次服务）",
  "c.import.errParse": "✗ 读取/解析失败：{message}",
  "c.import.errSchemaVersion": "✗ schemaVersion 不兼容：文件 {file}，本 CLI 支持 {supported}（跨大版本请先升级 CLI）",
  "c.import.errNoRows": "✗ 文件缺少 rows 数组",
  "c.import.done": "✓ 导入完成（策略 {strategy}）：写入 {written}，跳过 {skipped}",
  "c.import.perCollection": "    {collection}: 写 {written} / 跳 {skipped}",

  // ---------------------------------------------------------- commands/migrate.ts
  "c.migrate.errSourceMissing": "✗ 源库不存在：{path}",
  "c.migrate.dryRunSummary": "[dry-run] 源 {rows} 行：将拷贝 {copied}，冲突跳过 {conflicts}",
  "c.migrate.perCollection": "    {collection}: 拷 {copied} / 冲突 {conflicts}",
  "c.migrate.done": "✓ 迁移完成：源 {scanned} 行 → 拷贝 {copied} / 冲突跳过 {conflicts}{vacuum}",
  "c.migrate.vacuumDoneSuffix": "（VACUUM 已执行）",
  "c.migrate.sourceKept": "  源库保留未动：{path}（确认无误后手动删除）",
  "c.migrate.errDbMissing": "✗ 库不存在：{path}",
  "c.migrate.checkpointDryRun": "[dry-run] legacy turn {turns} 个 / checkpoint {checkpoints} 条 / 快照 {kb} KB 将移入 session_checkpoints",
  "c.migrate.dryRunMaterialize": "  content 物化轮次：{count}",
  "c.migrate.dryRunExecHint": "  执行（不带 --dry-run）将先 VACUUM 备份到 exports/，turn 行转为元数据（原始数据在备份中保留）",
  "c.migrate.backedUp": "✓ 已备份：{path}（{kb} KB）",
  "c.migrate.checkpointDone": "✓ 迁移完成：turn {turns} 个 / checkpoint {checkpoints} 条 / 物化 content {materialized} 轮",
  "c.migrate.checkpointDoneNote": "  快照已移入 session_checkpoints；turn 行只剩元数据（详情接口即刻瘦身）",
  "c.migrate.vacuumDone": "  ✓ VACUUM 完成（库文件紧凑化：{kb} KB）",
  "c.migrate.vacuumHint": "  空间回收：重跑加 --vacuum 立即紧凑化（删除页先留给自然写入复用）",
  "c.migrate.warnInstanceRunning": "⚠ 检测到运行中的实例（pid {pid}）——写类迁移建议先停服再执行",
  "c.migrate.errNoTarget": "✗ 缺迁移目标：--from <db>（散落库搬迁）或 --checkpoints（W2 拆行迁移）",

  // ---------------------------------------------------------- commands/prune.ts
  "c.prune.errDbMissing": "✗ 库不存在：{path}",
  "c.prune.errMissingOlderThan": "✗ 缺 --older-than <duration>（如 30d）——prune 必须显式给删除口径",
  "c.prune.errInvalidDuration": "✗ --older-than 格式非法：{value}（示例 30d / 12h / 45m）",
  "c.prune.dryRunHeader": "[dry-run] 截止 {cutoff} 之前更新的会话将删除（{count} 个）：",
  "c.prune.untitled": "（无标题）",
  "c.prune.dryRunNone": "    （无）",
  "c.prune.dryRunExecHint": "  执行（去掉 --dry-run）级联删除 turn 行与 checkpoint 行；--vacuum 回收空间",
  "c.prune.nothingToDelete": "✓ 无符合口径的会话，未删除任何数据",
  "c.prune.vacuumDone": "✓ VACUUM 完成（库文件已紧凑化）",
  "c.prune.done": "✓ 已删除 {sessions} 个会话（级联 turn/checkpoint 行）+ {cost} 条成本记录",
  "c.prune.vacuumHint": "  空间回收：加 --vacuum 立即紧凑化（或留给后续写入复用）",

  // ---------------------------------------------------------- lib/db.ts（深层模块兜底）
  "c.db.sqliteUnavailable":
    "当前 Node {version} 不提供可用的 node:sqlite。请升级到 Node ≥ 22.13（或 23.4+）后重试；也可用 `vuagent doctor` 复查环境。",

  // ---------------------------------------------------------- lib/lock.ts（深层模块兜底）
  "c.lock.errStaleRenameFailed": "清理残留锁失败: {message}",
  "c.lock.errConcurrentCreate": "锁文件被并发创建，抢锁失败",
} as const;

/** zh-CN 基准目录的键集合类型（en-US 用 Record 强制对齐）。 */
export type CliMessageKey = keyof typeof cliZhCN;
