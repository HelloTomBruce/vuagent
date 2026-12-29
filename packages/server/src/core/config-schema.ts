/**
 * Harness 配置中心 Schema（TASK-024）
 *
 * 配置项的唯一来源：命名空间 → 字段描述表。
 * - 前端设置页表驱动渲染（对齐 TASK-017 描述表模式），新增配置项只需在此追加条目；
 * - resolver 读路径以它为容错准绳（未知 key 忽略 / 类型不符回落默认 / 越界钳制）；
 * - 路由写路径以它为严格校验准绳（未知 key、类型不符、env 锁定 → 400）。
 *
 * 默认值来源：TASK-024 接线时与既有硬编码行为严格等价（maxSteps=15 等）；
 * 后续默认值调整属产品决策，在此处改即全库生效（运行中改配置下一轮生效）。
 * R10（动效审视轮顺带的执行语义决策）：maxSteps 默认 0 = 无硬上限（对齐 Claude Code
 * 交互模式，死循环由整轮看门狗 / token 预算 / 人工中止兜底，truncated 仅显式设限可达）；
 * turnTimeoutMs=600_000 是 TASK-048 新增能力（整轮看门狗，修复 SSE 停滞永久挂起），
 * 非既有硬编码行为的搬移；与 approvalTimeoutMs（审批挂起等待人工）语义正交，勿混淆。
 * turnTimeoutMs=0 表示禁用看门狗（无步数上限跑法的配套开关）。
 * 其余执行层默认：approvalTimeoutMs=180_000（action-hub.ts HITL 挂起）、
 * contextBudgetRatio=0.85（agent-loop.ts）、preserveRecentTurns=4 /
 * maxToolResultChars=2000（context-compactor.ts）、
 * bashTimeoutCeilingMs=60_000（tool-registry.ts 执行器超时上限，bash_run 命令超时的全局封顶）。
 */

/** 字段控件类型：boolean→开关、number→数字输入、string→单行文本、text→多行文本、select→下拉 */
export type ConfigFieldType = "boolean" | "number" | "string" | "text" | "select";

export interface ConfigFieldOption {
  value: string;
  label: string;
}

export interface ConfigFieldSchema {
  key: string;
  title: string;
  description: string;
  type: ConfigFieldType;
  /** 内置默认值（解析链最底层） */
  default: unknown;
  /** number 类型的取值范围（越界钳制） */
  min?: number;
  max?: number;
  /** string/text 类型的长度上限（超长截断） */
  maxLength?: number;
  /** select 类型的可选项 */
  options?: ConfigFieldOption[];
  /** 风险标记：高风险配置项在 UI 展示风险徽标 */
  risk?: "high" | "medium" | "low";
  /**
   * 部署级强制锁：该环境变量显式设置时，字段生效值由 env 决定
   * （读路径 env 优先、写路径 PATCH 拒绝、UI 只读展示锁标记）。
   */
  envLock?: string;
}

export interface ConfigNamespaceSchema {
  id: string;
  title: string;
  description: string;
  fields: ConfigFieldSchema[];
}

/** 配置命名空间描述表（数组顺序即 UI 渲染顺序） */
export const CONFIG_SCHEMA: ConfigNamespaceSchema[] = [
  {
    id: "execution",
    title: "执行",
    description: "ReAct 循环步数、超时与上下文预算",
    fields: [
      {
        key: "maxSteps",
        title: "单轮最大步数",
        description:
          "单轮执行的模型-工具往返上限，达到后强制收尾（finishReason=truncated）；" +
          "0 = 无步数上限（由整轮超时 / token 预算 / 人工中止兜底）",
        type: "number",
        default: 0,
        min: 0,
        max: 100,
      },
      {
        key: "approvalTimeoutMs",
        title: "审批挂起超时（毫秒）",
        description: "HITL 审批挂起等待人工决策的时长，超时自动驳回",
        type: "number",
        default: 180_000,
        min: 10_000,
        max: 600_000,
      },
      {
        key: "modelRequestTimeoutMs",
        title: "模型单次请求超时（毫秒）",
        description: "模型 HTTP 请求首字节返回前的超时上限，超时按网络错误退避重试（慢网关可调大）",
        type: "number",
        default: 60_000,
        min: 5_000,
        max: 300_000,
      },
      {
        key: "modelMaxRetries",
        title: "模型请求最大重试次数",
        description: "网络/限流/服务端错误时的最大退避重试次数（不含首次请求），0 = 不重试",
        type: "number",
        default: 2,
        min: 0,
        max: 5,
      },
      {
        key: "contextBudgetRatio",
        title: "上下文预算比例",
        description: "相对模型上下文窗口的可用预算，超出后触发滑动窗口裁剪",
        type: "number",
        default: 0.85,
        min: 0.5,
        max: 0.95,
      },
      {
        key: "preserveRecentTurns",
        title: "裁剪保留最近轮数",
        description: "滑动窗口裁剪时始终保留的最近对话轮数",
        type: "number",
        default: 4,
        min: 1,
        max: 20,
      },
      {
        key: "maxToolResultChars",
        title: "历史工具结果截断长度",
        description: "上下文压缩裁剪早期历史轮次时，单条历史工具结果保留的最大字符数（默认 2000）",
        type: "number",
        default: 2_000,
        min: 200,
        max: 100_000,
      },
      {
        key: "liveToolResultMaxChars",
        title: "单步工具结果即时上限",
        description:
          "当前步工具执行结果刚进入上下文时的即时 head+tail 剪枝上限（默认 30000，放宽上限至 100000；0 = 不剪枝；早期历史仍按「历史工具结果截断长度」收窄）",
        type: "number",
        default: 30_000,
        min: 0,
        max: 100_000,
      },
      {
        key: "contextManagementMode",
        title: "上下文管理模式",
        description:
          "hybrid = 模型可通过 context_status 等工具自主观察/归档上下文，框架滑窗兜底不变；" +
          "model = 仅模型自管（框架仅在溢出时兜底）；harness = 仅框架规则" +
          "（context.* 工具对模型隐藏）",
        type: "select",
        default: "hybrid",
        options: [
          { value: "hybrid", label: "hybrid（模型自管 + 框架兜底）" },
          { value: "model", label: "model（仅模型自管）" },
          { value: "harness", label: "harness（仅框架规则）" },
        ],
      },
      {
        key: "contextHybridCompactRatio",
        title: "混合模式压缩水位",
        description:
          "hybrid 模式下框架滑动窗口的触发水位（相对模型窗口）：抬高它可给模型更大的自主归档区间，" +
          "避免框架滑窗先把模型想归档的早期块裁掉。harness 模式仍用「上下文预算比例」；" +
          "model 模式不跑滑窗（仅 provider 溢出时自愈）",
        type: "number",
        default: 0.95,
        min: 0.85,
        max: 0.99,
        risk: "medium",
      },
      {
        key: "contextPressureWarnRatio",
        title: "上下文压力警告水位",
        description:
          "相对模型窗口的占用比例，超过后向模型注入一次归档建议提示" +
          "（仅 hybrid/model 模式生效）",
        type: "number",
        default: 0.75,
        min: 0.5,
        max: 0.95,
      },
      {
        key: "contextPressureWarnCooldownSteps",
        title: "压力警告冷却步数",
        description: "两次压力警告注入之间的最小模型-工具步数间隔（防重复刷屏）",
        type: "number",
        default: 3,
        min: 0,
        max: 20,
      },
      {
        key: "contextArchiveMinFreedTokens",
        title: "归档最低释放 token",
        description:
          "归档后整个上下文的 token 下降低于该值时拒绝（过小的归档不值得碎前缀缓存）",
        type: "number",
        default: 1_000,
        min: 0,
        max: 100_000,
      },
      {
        key: "contextArchiveKeepRecentTurns",
        title: "归档末尾保护块数",
        description: "末尾最近 N 个可归档块受保护不可归档（当前上下文不折叠）",
        type: "number",
        default: 2,
        min: 1,
        max: 20,
      },
      {
        key: "contextArchiveMaxOriginalBytes",
        title: "归档原文体积上限",
        description:
          "单次归档原文序列化后的字节上限，超限拒绝（防止单条归档导致会话文档过大）",
        type: "number",
        default: 204_800,
        min: 1_024,
        max: 2_097_152,
      },
      {
        key: "turnTimeoutMs",
        title: "单轮执行超时（毫秒）",
        description:
          "整轮执行的看门狗上限：超时自动中止并保留已完成进度，避免流停滞导致轮次永久挂起。" +
          "请求级 timeoutMs 可逐请求覆盖（同样受钳制）；" +
          "0 = 禁用看门狗（无步数上限的长时间任务配套，流停滞挂起风险自担）",
        type: "number",
        default: 600_000,
        min: 0,
        max: 3_600_000,
      },
      {
        key: "maxConcurrentTurns",
        title: "全局并发轮次上限",
        description:
          "同时处于 running 状态的轮次数上限：0 = 不限；" +
          "超限时新请求 429 拒绝（运行中改档即时生效）",
        type: "number",
        default: 0,
        min: 0,
        max: 64,
        risk: "high",
      },
      {
        key: "maxRunTokens",
        title: "单轮 token 预算熔断",
        description:
          "单轮内累计消耗（输入+输出计费口径跨步求和）达到上限时自动中止并保留已完成进度：" +
          "0 = 不限；防跑飞兜底，与看门狗墙钟上限互补",
        type: "number",
        default: 0,
        min: 0,
        max: 10_000_000,
        risk: "high",
      },
      {
        key: "modelFallbackIds",
        title: "降级模型档案（按序）",
        description:
          "主档案在流开始前失败（限流/服务端/网络类错误）时按序切换的备用档案 id，" +
          "逗号分隔；流已开始吐字后不透明切换（诚实重试边界）",
        type: "text",
        default: "",
        maxLength: 400,
      },
      {
        // TASK-094：并行是新增能力而非旧硬编码行为——默认开，关闭回退旧串行语义
        key: "parallelTools",
        title: "工具并行执行",
        description:
          "同一步骤内不同名工具并行执行（同名工具互斥串行）；关闭后回退逐工具串行的旧行为",
        type: "boolean",
        default: true,
      },
      {
        key: "finishTaskMode",
        title: "显式终态协议（finish_task）",
        description:
          "enforced = 模型必须调用 finish_task 且通过交付断言才能宣告完成，" +
          "无实质产出的空跑收尾会被驳回并引导继续（防空跑护栏）；" +
          "off = 自然停机（模型不再调用工具即完成，默认，向后兼容）",
        type: "select",
        default: "off",
        options: [
          { value: "off", label: "关闭（自然停机）" },
          { value: "enforced", label: "强制（显式终态 + 交付断言）" },
        ],
      },
      {
        // TASK-099：新增能力（本字段不适用头注释「默认值与现行硬编码行为严格等价」
        // 约定）——Anthropic prompt caching 此前只计量（cache_creation/cache_read 落账）
        // 不控制（请求从未设 cache_control），默认 auto 即开启断点注入的新行为；
        // off 才等价旧版请求形态。
        key: "promptCaching",
        title: "Prompt 缓存（Anthropic）",
        description:
          "auto = 在 Anthropic 请求的 system 尾部与倒数第 1/2 条消息边界设 cache_control " +
          "断点（总数 ≤4 上限，Anthropic 约束），命中后大幅降低重复前缀的输入成本；" +
          "off = 不注入断点，请求形态与旧版一致",
        type: "select",
        default: "auto",
        options: [
          { value: "auto", label: "auto（自动断点）" },
          { value: "off", label: "off（不注入）" },
        ],
      },
    ],
  },
  {
    id: "security",
    title: "安全",
    description: "默认权限模式、Bash 沙箱与网络边界；环境变量锁定项不可在此修改",
    fields: [
      {
        key: "defaultPermissionMode",
        title: "默认权限模式",
        description: "新建会话的缺省权限模式（会话内可再单独调整）",
        type: "select",
        default: "review",
        options: [
          { value: "review", label: "严格审批 (Review)" },
          { value: "auto", label: "自动执行 (Auto)" },
          { value: "read-only", label: "只读沙箱 (Read-Only)" },
        ],
      },
      {
        key: "allowPrivateFetch",
        title: "允许抓取私网地址",
        description: "放行 web_fetch 访问内网/本机地址（SSRF 面扩大，仅内网联调时开启）",
        type: "boolean",
        default: false,
        risk: "high",
        envLock: "VUAGENT_ALLOW_PRIVATE_FETCH",
      },
      {
        key: "allowByoProvider",
        title: "允许前端自备供应商配置",
        description: "放行请求自带 baseUrl/apiKey（SSRF 面，默认拒绝）",
        type: "boolean",
        default: false,
        risk: "high",
        envLock: "VUAGENT_ALLOW_BYO_PROVIDER",
      },
      {
        // 沙箱（sandbox-hardfloor-plan §5.4）：服务器级配置（工作区/会话不可覆盖，
        // 防被 clone 的仓库自降围栏）；默认 direct 零回归；墙立不起来=拒绝而非降级
        key: "sandboxProvider",
        title: "Bash 沙箱",
        description:
          "用系统沙箱隔离 bash 命令（支持 macOS 系统沙箱与 Windows 账户沙箱）：命令只能读写工作区，读不到 ~/.ssh 等敏感目录，网络按「沙箱网络访问」放行。沙箱建不起来时命令会被拒绝，不会降级直跑。开启后「Bash 环境变量策略」的 inherit 会被强制改为 safe。",
        type: "select",
        default: "direct",
        options: [
          { value: "direct", label: "关闭（直接执行）" },
          { value: "seatbelt", label: "开启（macOS 系统沙箱）" },
          { value: "windows-account", label: "开启（Windows 账户沙箱）" },
        ],
        risk: "high",
        envLock: "VUAGENT_SANDBOX_PROVIDER",
      },
      {
        key: "sandboxNetworkProfile",
        title: "沙箱网络访问",
        description:
          "沙箱内命令能否访问网络：受限=只能访问白名单里的地址，其余一律不通（默认）；放开=网络全通，但文件限制仍然生效。",
        type: "select",
        default: "allowlist",
        options: [
          { value: "allowlist", label: "受限（只放行白名单）" },
          { value: "open", label: "放开（网络全通）" },
        ],
        envLock: "VUAGENT_SANDBOX_NETWORK_PROFILE",
      },
      {
        key: "sandboxNetworkHosts",
        title: "沙箱网络白名单",
        description:
          "逗号分隔的 host:port（如 registry.npmjs.org:443）；留空表示完全断网。修改后下一次命令即生效。",
        type: "string",
        default: "",
        maxLength: 2000,
        envLock: "VUAGENT_SANDBOX_NETWORK_HOSTS",
      },
      {
        key: "sandboxExtraReadPaths",
        title: "沙箱额外可读目录",
        description:
          "逗号分隔的绝对路径（如 ~/.nvm、~/.cargo）：沙箱内可读不可写，用于让 node、git 等工具链正常工作。修改后下一次命令即生效。",
        type: "string",
        default: "",
        maxLength: 4000,
        envLock: "VUAGENT_SANDBOX_EXTRA_READ_PATHS",
      },
    ],
  },
  {
    id: "tools",
    title: "工具策略",
    description: "全局工具执行与延迟加载策略；单个工具启停请前往「工具」页配置",
    fields: [
      {
        key: "bashTimeoutCeilingMs",
        title: "Bash 超时上限（毫秒）",
        description:
          "bash_run 命令超时的全局封顶：模型请求值与 per-tool timeoutMs 覆盖都不会超过它（执行器超时上限同源）",
        type: "number",
        default: 60_000,
        min: 1_000,
        max: 600_000,
      },
      {
        // TASK-088：默认 safe 相对旧硬编码行为（完整继承）是安全收紧——
        // 防模型 printenv 读出服务进程环境中的 API key / 令牌
        key: "bashEnvPolicy",
        title: "Bash 环境变量策略",
        description:
          "bash_run 子进程环境：safe=安全白名单（默认，密钥类变量一律剥离）；strict=最小集；inherit=完整继承服务进程环境（模型可 printenv 读出 API key 等密钥，风险自担）",
        type: "select",
        default: "safe",
        options: [
          { value: "safe", label: "safe（安全白名单）" },
          { value: "strict", label: "strict（最小集）" },
          { value: "inherit", label: "inherit（完整继承，慎用）" },
        ],
        risk: "high",
        envLock: "VUAGENT_BASH_ENV_POLICY",
      },
      {
        key: "deferredLoadingMode",
        title: "工具延迟加载模式",
        description:
          "减少大量低频 UI/MCP 工具的 Schema Token 占用：" +
          "off=关闭（默认，全量直接注入）；auto=可见工具超过阈值时按需经 tool_search 激活；" +
          "always=始终对可延迟工具启用按需加载",
        type: "select",
        default: "off",
        options: [
          { value: "off", label: "off（关闭，全量注入）" },
          { value: "auto", label: "auto（超阈值按需加载）" },
          { value: "always", label: "always（始终按需加载）" },
        ],
      },
      {
        key: "deferredToolThreshold",
        title: "延迟加载工具数阈值",
        description:
          "deferredLoadingMode=auto 时，过滤后可见工具总数大于该值才触发延迟加载（默认 20）",
        type: "number",
        default: 20,
        min: 1,
        max: 200,
      },
    ],
  },
  {
    id: "prompt",
    title: "提示词",
    description: "系统提示的组装块与全局自定义指令",
    fields: [
      {
        key: "customInstructions",
        title: "全局自定义指令",
        description: "追加到系统提示末尾的用户指令（纯文本，不能覆盖内置安全与工具契约块）",
        type: "text",
        default: "",
        maxLength: 4_000,
      },
      {
        key: "includeRuntimeContext",
        title: "动态运行时上下文分离",
        description:
          "开启后将当前时间、权限模式与 Bash 沙箱策略作为独立快照注入（保持静态系统提示字节稳定以命中缓存）；关闭则回退内联旧形态",
        type: "boolean",
        default: true,
      },
      {
        key: "includeEnvironmentBlock",
        title: "包含运行环境块",
        description: "系统提示中注入操作系统/Shell/时区等运行环境信息",
        type: "boolean",
        default: true,
      },
      {
        key: "includePermissionBlock",
        title: "包含权限说明块",
        description: "系统提示中向模型说明当前权限模式的行为边界",
        type: "boolean",
        default: true,
      },
      {
        key: "includeInstructionFiles",
        title: "自动加载项目指令文件",
        description:
          "自动发现全局数据目录及项目根到工作区路径上的 AGENTS.md / CLAUDE.md（含 .local.md 覆盖层）并注入系统提示",
        type: "boolean",
        default: true,
      },
      {
        key: "instructionFilesMaxBytes",
        title: "项目指令文件总字节上限",
        description: "注入系统提示的项目指令文件总字节预算，超限截断并在提示词中标注省略文件",
        type: "number",
        default: 32768,
        min: 1024,
        max: 1048576,
      },
    ],
  },
  {
    id: "references",
    title: "外部知识源",
    description:
      "声明式知识源：命名的本地目录 + 使用引导；description 进系统提示词引导模型何时检索，检索复用 glob/grep/fs_read",
    fields: [
      {
        key: "declarations",
        title: "知识源声明（JSON）",
        description:
          'JSON 数组，每项 {"alias":"docs","path":"../docs","description":"何时使用"}。' +
          "path 相对工作区根 / 绝对路径 / ~ 展开，须为已存在目录；alias 禁空格/斜杠/反引号；" +
          "description 写「何时使用」（进系统提示词）；上限 32 条。损坏 JSON 或目录缺失的条目降级跳过",
        type: "text",
        default: "[]",
        maxLength: 10_000,
        envLock: "VUAGENT_REFERENCES",
      },
    ],
  },
  {
    id: "memory",
    title: "工作区记忆",
    description:
      "跨会话记忆（生成态）：模型沉淀的工作区经验摘要注入与检索；默认不注入（opt-in），记忆先攒着、想读时再打开",
    fields: [
      {
        key: "use",
        title: "注入记忆摘要",
        description:
          "会话启动把工作区记忆摘要块注入系统提示并启用 memory_recall 检索；关闭后已存记忆保留但不再注入，随时可重新打开",
        type: "boolean",
        default: false,
      },
      {
        key: "generate",
        title: "允许模型保存记忆",
        description:
          "注册 memory_save / memory_forget 工具，允许模型把会话中学到的事实沉淀为工作区记忆；关闭仅停写入，已有记忆不受影响",
        type: "boolean",
        default: true,
      },
      {
        key: "digestMaxChars",
        title: "摘要注入限额（字符）",
        description:
          "系统提示中记忆摘要块的最大字符数，超限按最近使用优先截断，尾行提示模型可用 memory_recall 检索全文（提示行计入限额）",
        type: "number",
        default: 1200,
        min: 200,
        max: 8000,
      },
      {
        key: "recallTopK",
        title: "检索单次返回上限",
        description: "memory_recall 单次返回的记忆条数上限，最近使用优先",
        type: "number",
        default: 5,
        min: 1,
        max: 20,
      },
      {
        key: "ttlDays",
        title: "记忆保鲜期（天）",
        description:
          "超过该天数未被使用（注入或检索命中）的记忆在注入时跳过（不删除，面板可见可恢复）；0 = 永不过期",
        type: "number",
        default: 30,
        min: 0,
        max: 365,
      },
    ],
  },
  {
    id: "finops",
    title: "成本配额",
    description: "滚动窗口 Token/费用配额准入；0 = 不限，缺省全关保持向后兼容",
    fields: [
      {
        key: "windowTokenLimit",
        title: "窗口 Token 上限",
        description:
          "滚动窗口内全租户（本地单用户即全局）累计 token 上限，达到后新请求 429 拒绝；0 = 不限",
        type: "number",
        default: 0,
        min: 0,
        max: 1_000_000_000,
      },
      {
        key: "windowUsdLimit",
        title: "窗口费用上限（USD）",
        description:
          "滚动窗口内累计费用上限（计价表 config/model-pricing.json 命中才记钱）；0 = 不限",
        type: "number",
        default: 0,
        min: 0,
        max: 100_000,
      },
      {
        key: "windowMs",
        title: "配额滚动窗口（毫秒）",
        description: "配额累计的滚动窗口宽度，缺省 24 小时",
        type: "number",
        default: 86_400_000,
        min: 60_000,
        max: 2_592_000_000,
      },
    ],
  },
  {
    id: "envoy",
    title: "特使编排",
    description: "Envoy 特使（headless mission 子进程）派发与并发控制",
    fields: [
      {
        key: "maxConcurrentMissions",
        title: "特使并发上限",
        description:
          "同时运行的 envoy mission 子进程上限（进程级硬闸，" +
          "orchestration-p1-design.md §2）；0 = 不限。运行中修改即时生效",
        type: "number",
        default: 4,
        min: 0,
        max: 32,
      },
      {
        key: "maxPermission",
        title: "特使权限地板",
        description:
          "派发侧 permission 的钳制上限（min_privilege，不可放宽）：auto 允许派发" +
          "自动执行档；review 强制所有派发走审批；read-only 强制只读。缺省 auto = 不限制",
        type: "select",
        default: "auto",
        options: [
          { value: "auto", label: "不限制 (Auto)" },
          { value: "review", label: "强制审批 (Review)" },
          { value: "read-only", label: "强制只读 (Read-Only)" },
        ],
      },
    ],
  },
];

export function getNamespaceSchema(id: string): ConfigNamespaceSchema | undefined {
  return CONFIG_SCHEMA.find((ns) => ns.id === id);
}

/**
 * 按文案目录本地化 CONFIG_SCHEMA（i18n-plan Phase 3）。
 *
 * schema 定义内的 title/description/option label 是「zh 基线文案」，键规则：
 *   s.config.<ns>.__title|__desc、s.config.<ns>.<field>.title|desc、
 *   s.config.<ns>.<field>.opt.<value>
 * （zh-CN 目录值由 scripts 提取自本文件，逐字一致；键覆盖由 tests/config-schema-locale.test.ts 钉死）
 *
 * 仅 UI 输出面使用（/api/config 端点按 Accept-Language 调用）；resolver/agent-loop
 * 等内部消费只读 default 值，不受影响——模型的配置值契约与语言无关。
 */
export function localizeConfigSchema(
  CONFIG_SOURCE: ConfigNamespaceSchema[],
  t: (key: string, params?: Record<string, string | number>) => string
): ConfigNamespaceSchema[] {
  return CONFIG_SOURCE.map((ns) => ({
    ...ns,
    title: t(`s.config.${ns.id}.__title`),
    description: t(`s.config.${ns.id}.__desc`),
    fields: ns.fields.map((f) => ({
      ...f,
      title: t(`s.config.${ns.id}.${f.key}.title`),
      description: t(`s.config.${ns.id}.${f.key}.desc`),
      options: f.options?.map((o) => ({
        value: o.value,
        label: t(`s.config.${ns.id}.${f.key}.opt.${o.value}`),
      })),
    })),
  }));
}

/** 命名空间的全默认值（解析链最底层快照） */
export function defaultNamespaceValues(ns: ConfigNamespaceSchema): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of ns.fields) out[f.key] = f.default;
  return out;
}

/**
 * 沙箱联动的 env 策略裁决（§9 不变式 4）：任一非 direct 沙箱档
 * （seatbelt / windows-account）下 bashEnvPolicy=inherit 强制降 safe——
 * 密钥不能被显式带进墙内，与沙箱语义矛盾；非法值 fail-closed 回落 safe。
 * server.ts 装配闭包的唯一事实源（原内联实现，为可测性抽出）。
 */
export function envPolicyWithSandbox(
  sandboxProvider: unknown,
  envPolicy: unknown
): "inherit" | "strict" | "safe" {
  const sandboxOn = sandboxProvider === "seatbelt" || sandboxProvider === "windows-account";
  if (sandboxOn && envPolicy === "inherit") return "safe";
  return envPolicy === "inherit" || envPolicy === "strict" ? envPolicy : "safe";
}
