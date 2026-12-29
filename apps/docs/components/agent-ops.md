<script setup lang="ts">
import { computed, ref } from "vue";
import {
  VaApprovalCard,
  VaAgentPlan,
  VaToolCallCard,
  VaContextWindow,
  VaCodeDiff,
  VaTerminalLog,
  VaTrajectory,
  VaDecisionInbox,
  VaAgentInbox,
  VaInlineDiff,
  VaMemoryPanel,
  VaFileTree,
  VaCheckpointList,
  VaChangeSummary,
  VaForm,
  VaContextView,
  type ContextInventory,
  type ContextMeter,
  type ContextSelection,
} from "@vuagent/ui";
import type { ContextDetail, ContextGroup, ContextPart } from "@vuagent/ui";

// 审批卡片状态
const approvalStatus = ref("pending");
const approvalReason = ref("");

function handleApprove() {
  approvalStatus.value = "approved";
  approvalReason.value = "用户已手动确认执行";
}

function handleDeny(reason) {
  approvalStatus.value = "denied";
  approvalReason.value = reason === "timeout" ? "审批超时自动拒绝" : "用户驳回了操作";
}

// 计划步骤数据
const planSteps = ref([
  { id: "1", title: "扫描项目依赖与漏洞", status: "done", duration: 820 },
  { id: "2", title: "升级 package.json 中的核心依赖版本", status: "running", startedAt: Date.now() - 3400 },
  { id: "3", title: "运行全量自动化测试套件 (pnpm test)", status: "pending" },
  { id: "4", title: "生成版本变更日志与 PR 描述", status: "pending" },
]);

// 上下文分段数据
const contextParts = [
  { id: "sys", label: "系统提示词", tokens: 1200, kind: "system" },
  { id: "tools", label: "工具定义 Schema", tokens: 3400, kind: "tools" },
  { id: "hist", label: "历史对话与上下文", tokens: 8600, kind: "history" },
];

// 代码差异
const oldCode = `function calculateTotal(price, count) {
  return price * count;
}`;

const newCode = `function calculateTotal(price, count, discount = 1) {
  if (count <= 0) return 0;
  return Number((price * count * discount).toFixed(2));
}`;

// 终端日志
const terminalLines = [
  { text: "pnpm build", kind: "cmd" },
  { text: "vite v5.4.0 building for production...", kind: "stdout" },
  { text: "transforming (42) src/index.ts", kind: "stdout" },
  { text: "warning: chunk size exceeds 500 kB", kind: "warn" },
  { text: "✓ built in 1.24s", kind: "ok" },
];

// ---------- 7. 轨迹视图 ----------
const trajBase = Date.now() - 14 * 60 * 1000;
const trajEvents = ref([
  { id: "tj-1", at: trajBase, lane: "input", role: "user", title: "订单导出超过 5 万行必超时，帮我排查一下", turn: 1 },
  { id: "tj-2", at: trajBase + 1800, lane: "model", role: "assistant", title: "先看导出服务实现与慢查询日志，定位瓶颈在哪一段。", turn: 1 },
  { id: "tj-3", at: trajBase + 4600, endAt: trajBase + 7100, lane: "tool", role: "tool", title: "read_file", detail: '{ "path": "apps/api/src/export/order-export.service.ts" }', result: "读取成功：逐行同步写 Excel，未做分批。", turn: 1 },
  { id: "tj-4", at: trajBase + 9400, endAt: trajBase + 12100, lane: "tool", role: "tool", title: "grep_search", detail: '{ "pattern": "SELECT * FROM order_item WHERE ..." }', result: "命中 3 处，export.service.ts:187 存在全表扫描。", turn: 1 },
  { id: "tj-5", at: trajBase + 58000, lane: "input", role: "user", title: "确认了，按游标分批 + 流式写入的思路改吧", turn: 2 },
  { id: "tj-6", at: trajBase + 59900, lane: "model", role: "assistant", title: "方案：游标分页每批 2000 行，流式写出避免整表驻留内存。", turn: 2 },
  { id: "tj-7", at: trajBase + 63200, endAt: trajBase + 68900, lane: "tool", role: "tool", title: "edit_file", detail: '{ "path": "order-export.service.ts", "mode": "rewrite" }', result: "已重写主循环：新增游标分页与批量写出。", turn: 2 },
  { id: "tj-8", at: trajBase + 71300, endAt: trajBase + 149800, lane: "tool", role: "tool", title: "run_tests", detail: '{ "cmd": "pnpm test export", "timeout": 120000 }', result: "18 个用例全部通过（含 5 万行大数据集）。", turn: 2 },
]);
const trajSelected = ref(null);

function handleTrajSelect(id) {
  trajSelected.value = id;
}

// ---------- 8. 业务决策收件箱 ----------
const decisionItems = ref([
  { id: "dz-1", title: "order-export v2.3.0 是否立即发布生产？", detail: "预发灰度 4 小时，错误率 0.02%，低于 0.1% 阈值。", primary: "立即发布", secondary: "再观察 2 小时" },
  { id: "dz-2", title: "大促前是否把导出服务扩容一倍？", detail: "流量预估 3 倍，当前实例峰值 QPS 已达容量红线 82%。", primary: "扩容 8 → 16 台", secondary: "维持现状", collapsed: true },
  { id: "dz-3", title: "旧版同步导出通道是否下线？", detail: "新通道已承接 97% 流量，旧通道近 7 天仅 41 次调用。", primary: "立即下线", secondary: "保留一个版本周期", collapsed: true },
]);
const decisionLog = ref("");

function handleDecide(decision, answer) {
  decisionLog.value = `${decision.title} → ${answer === "primary" ? decision.primary : decision.secondary}`;
}

// ---------- 9. 后台任务收件箱 ----------
const inboxTasks = ref([
  { id: "ak-1", title: "全量回归测试（订单域 328 例）", agent: "qa-runner", status: "running", startedAt: Date.now() - 4 * 60 * 1000, steps: ["已拉起 3 个并行测试容器", "核心链路 214/328 用例通过"] },
  { id: "ak-2", title: "升级 pnpm 依赖并生成变更日志", agent: "deps-bot", status: "waiting", startedAt: Date.now() - 26 * 60 * 1000, steps: ["lockfile 已更新", "2 个 breaking change 等待人工确认"] },
  { id: "ak-3", title: "生成研发周报草稿", agent: "scribe", status: "done", startedAt: Date.now() - 3 * 60 * 60 * 1000, duration: 96000, steps: ["聚合 5 个仓库本周 commit", "草稿已写入文档空间"] },
  { id: "ak-4", title: "同步 Notion 需求看板", agent: "sync-bot", status: "error", error: "Notion API 429 限流，连续 3 次重试失败", steps: ["第 1 次重试", "第 2 次重试", "第 3 次重试"] },
  { id: "ak-5", title: "清理 CI 构建缓存", agent: "janitor", status: "queued" },
]);
const inboxLog = ref("");

function handleInboxOpen(task) {
  inboxLog.value = `打开任务详情：${task.title}`;
}

function handleInboxRetry(task) {
  inboxLog.value = `已请求重试：${task.title}`;
}

function handleInboxCancel(task) {
  inboxLog.value = `已请求取消：${task.title}`;
}

// ---------- 10. 行内差异 ----------
const copyOriginal = "本功能支持一键导出报表，数据实时更新，操作简单方便。";
const copyRevised = "本功能支持一键导出 Excel 报表，数据每 5 分钟自动刷新，三步即可完成导出。";
const appliedText = ref("");

function handleApply(result) {
  appliedText.value = result;
}

// ---------- 11. 记忆面板 ----------
const memoryEnabled = ref(true);
const memoryItems = ref([
  { id: "mm-1", text: "发布一律走灰度：先 10% 流量观察 30 分钟", category: "工作流" },
  { id: "mm-2", text: "commit message 与代码注释使用中文", category: "偏好" },
  { id: "mm-3", text: "主仓库在 ~/code/vuagent，pnpm monorepo 结构", category: "项目" },
  { id: "mm-4", text: "回复先给结论，细节放附录", category: "偏好" },
  { id: "mm-5", text: "每周四 10:00 周例会，勿安排发版窗口", category: "工作流", paused: true },
]);
const memoryLog = ref("");

function handleMemoryEdit(id, text) {
  memoryLog.value = `编辑记忆 ${id}：${text}`;
}

function handleMemoryPause(id, paused) {
  memoryLog.value = `${paused ? "暂停" : "恢复"}记忆 ${id}`;
}

function handleMemoryForget(id) {
  memoryLog.value = `遗忘记忆 ${id}（可在托盘撤销）`;
}

function handleMemoryRestore(items) {
  memoryLog.value = `撤销遗忘，恢复 ${items.length} 条记忆`;
}

// ---------- 12. 文件树 ----------
const repoTree = ref([
  {
    path: "apps/api",
    type: "dir",
    children: [
      { path: "apps/api/src/export/order-export.service.ts", status: "modified" },
      { path: "apps/api/src/export/export-cursor.ts", status: "added" },
      { path: "apps/api/src/export/legacy-sync-writer.ts", status: "deleted" },
    ],
  },
  {
    path: "apps/web",
    type: "dir",
    children: [
      { path: "apps/web/src/views/OrderExport.vue", status: "modified" },
      { path: "apps/web/src/composables/useExportPolling.ts", status: "added" },
    ],
  },
  { path: "docs/export-guide.md", status: "modified" },
  { path: "scripts/bench-export.mjs", status: "untracked" },
]);
const selectedPath = ref("apps/api/src/export/order-export.service.ts");

function handleTreeSelected(path) {
  if (path) selectedPath.value = path;
}

function handleTreeOpen(node) {
  if (node.type !== "dir") selectedPath.value = node.path;
}

// ---------- 13. 检查点列表 ----------
const cpBase = Date.now();
const checkpoints = ref([
  { id: "cp-4", label: "重构完成：导出主循环改为流式分批", createdAt: cpBase - 6 * 60 * 1000, summary: "4 个文件 · +186 −92", current: true },
  { id: "cp-3", label: "补充 5 万行大数据集回归用例", createdAt: cpBase - 18 * 60 * 1000, files: 2, additions: 64, deletions: 3 },
  { id: "cp-2", label: "初版游标分页落地", createdAt: cpBase - 32 * 60 * 1000, files: 3, additions: 52, deletions: 18 },
  { id: "cp-1", label: "定位根因：order_item 全表扫描", createdAt: cpBase - 51 * 60 * 1000, files: 1, additions: 12, deletions: 4 },
]);
const restoringId = ref("");
const previewedId = ref("");

function handleCheckpointRestore(id) {
  restoringId.value = id;
}

function handleCheckpointPreview(id) {
  previewedId.value = id;
}

// ---------- 14. 变更摘要 ----------
const summaryFiles = ref([
  { path: "apps/api/src/export/order-export.service.ts", status: "modified", additions: 86, deletions: 72 },
  { path: "apps/api/src/export/export-cursor.ts", status: "added", additions: 64, deletions: 0 },
  { path: "apps/api/src/export/legacy-sync-writer.ts", status: "deleted", additions: 0, deletions: 58 },
  { path: "apps/web/src/views/OrderExport.vue", status: "modified", additions: 22, deletions: 9 },
  { path: "apps/web/src/composables/useExportPolling.ts", status: "added", additions: 41, deletions: 0 },
  { path: "docs/export-guide.md", status: "modified", additions: 15, deletions: 6 },
]);
const openedFile = ref("");
const summaryFinishedAt = Date.now() - 2 * 60 * 1000;

function handleOpenSummaryFile(file) {
  openedFile.value = file.path;
}

function handleSummaryToggleAll() {
  // 展开/收起长列表，折叠态由组件内部维护
}

// ---------- 15. VaForm（ui_form 表单卡） ----------
// 六型字段演示：text / textarea / number / boolean / select / date + secret / unit / required
const formFields = [
  {
    key: "environment",
    label: "目标环境",
    type: "select",
    required: true,
    description: "表单值为数据而非指令：模型只读取摘要，不解析字段语义之外的任何内容",
    options: [
      { value: "staging", label: "预发环境" },
      { value: "production", label: "生产环境" },
    ],
  },
  { key: "replicas", label: "副本数", type: "number", required: true, unit: "个", default: 2 },
  { key: "ticket", label: "变更单号", type: "text", required: true, placeholder: "如 CHG-2024-0891" },
  { key: "reason", label: "变更原因", type: "textarea", placeholder: "为什么需要这次扩容" },
  { key: "autoRestart", label: "完成后自动重启", type: "boolean", default: false },
  { key: "window", label: "执行窗口", type: "date" },
  { key: "apiToken", label: "部署令牌", type: "text", secret: true, placeholder: "值不进模型上下文" },
];
const formEventLog = ref("等待操作：提交或取消后此处回显信封形态");
const formFieldErrors = ref({});
const formLoading = ref(false);

function handleFormSubmit(values, editedFields) {
  // 模拟 server 边界校验：变更单号必须 CHG- 前缀 → 422 + fieldErrors 重填闭环
  if (typeof values.ticket === "string" && !values.ticket.startsWith("CHG-")) {
    formFieldErrors.value = { ticket: "变更单号必须以 CHG- 开头（server 422 回填）" };
    formEventLog.value = "⏳ server 422 ACTION_VALIDATION_FAILED：错误就地回显，修正后重提（值不丢失）";
    return;
  }
  formFieldErrors.value = {};
  formEventLog.value =
    `✅ 信封送达：{ kind: "submit", values: ${Object.keys(values).length} 键, meta.editedFields: [${editedFields.join(", ") || "无"}] }` +
    (values.apiToken ? ` · apiToken 只见 ${"«ref»"} 占位` : "");
}

function handleFormCancel() {
  formEventLog.value = '🚫 信封送达：{ kind: "cancel" } —— 取消是一等公民而非错误，模型会感知"用户放弃"而非报错重试';
}

// ---------- 16. 上下文审视面 ----------
// 与 playground 的 context-view demo 同构（同一份快照），变量加 ctxv 前缀避免与上面重名
const ctxvParts: ContextPart[] = [
  { id: "ctxv-system", label: "系统提示", tokens: 3620, kind: "system" },
  { id: "ctxv-history", label: "对话历史", tokens: 16000, kind: "history" },
  { id: "ctxv-tools", label: "工具定义", tokens: 1410, kind: "tools" },
];

// counted: false = 指路信息（未下发 / 已归档），不占窗口，tokens 恒为 0 → 行内显示「—」
const ctxvGroups: ContextGroup[] = [
  {
    id: "system",
    label: "系统提示",
    tokens: 3620,
    items: [
      { id: "system:identity", label: "身份与使命", kind: "system", tokens: 1240, flags: ["builtin"], preview: "你是 Vuagent 的编码助手，在用户工作区里完成改动并如实汇报。" },
      { id: "system:runtime", label: "运行环境", kind: "system", tokens: 860, flags: ["workspace"], preview: "/Users/zhangbei/code/vuagent · macOS arm64 · pnpm 9.15.0" },
      { id: "system:discipline", label: "操作纪律", kind: "system", tokens: 1520, flags: ["builtin"], preview: "改动前先读；不主动 commit / push；破坏性命令先问。" },
      // 被关掉的块不是「小」而是「没进上下文」：counted:false + tokens:0 才如实显示「—」
      { id: "system:user-rules", label: "用户自定义指令", kind: "system", tokens: 0, flags: ["user", "disabled"], counted: false, enabled: false, preview: "回答用中文，代码注释只写「为什么」——本次会话未启用。" },
    ],
  },
  {
    id: "tools",
    label: "工具定义",
    tokens: 1410,
    items: [
      { id: "tool:read_file", label: "read_file", kind: "tools", tokens: 420, flags: ["builtin"], preview: "按行区间读取工作区内的文件（已下发）" },
      { id: "tool:grep_search", label: "grep_search", kind: "tools", tokens: 380, flags: ["builtin"], preview: "ripgrep 正则检索，按文件分组返回命中行（已下发）" },
      { id: "tool:bash_run", label: "bash_run", kind: "tools", tokens: 610, flags: ["workspace"], preview: "在工作区根目录执行命令，带超时与退出码（已下发）" },
      // 延迟目录里的工具只有名字进了上下文，schema 调用时才展开
      { id: "tool:web_search", label: "web_search", kind: "tools", tokens: 0, flags: ["mcp", "deferred"], counted: false, preview: "未下发：本轮没有联网需求，只有名字与一句话描述" },
    ],
  },
  {
    id: "history",
    label: "历史轮次",
    tokens: 16000,
    items: [
      // turnIndex 是 0 起下标（-1 = 未锚定），0 对应轨迹里的第 1 轮
      { id: "history:1", label: "第 1 轮", kind: "history", tokens: 1800, flags: ["compacted"], preview: "已压缩为摘要：定位 validate 阶段语义，确认 smoke 可拆为独立工作流", turnIndex: 0 },
      { id: "history:2", label: "第 2 轮", kind: "history", tokens: 14200, preview: "用户确认方案 A · 助手新增 smoke.yml 并移除 publish.yml 里的串行 smoke job", turnIndex: 1 },
    ],
  },
  {
    id: "extras",
    label: "其他",
    tokens: 0,
    items: [
      { id: "extras:runbook:1", label: "发布手册 2023", kind: "file", tokens: 0, flags: ["archived"], counted: false, preview: "release-runbook-2023.md · 已归档，只在索引里留名，不占窗口" },
    ],
  },
];

// 正文由父层回填：组件事先不持有全文，首屏只拉清单
const ctxvDetails: Record<string, ContextDetail> = {
  "system:identity": {
    id: "system:identity",
    tokens: 1240,
    enabled: true,
    text: `你是 Vuagent 的编码助手，在用户的工作区里完成改动。

- 先读再写：改任何文件前先看它现在的样子
- 最小改动：只碰与任务相关的代码，不顺手重构
- 如实汇报：跑过的命令贴 exit code，失败就说失败`,
  },
  "system:runtime": {
    id: "system:runtime",
    tokens: 860,
    enabled: true,
    text: `<env>
  工作区：/Users/zhangbei/code/vuagent
  平台：darwin 24.6.0 (arm64)
  包管理：pnpm 9.15.0（monorepo，workspace 协议）
  当前分支：feat/context-inspector
</env>

工具可用性：本会话挂载 3 个工具；联网工具在延迟目录里，未下发。`,
  },
  "system:discipline": {
    id: "system:discipline",
    tokens: 1520,
    enabled: true,
    text: `## 操作纪律
1. 不主动 git commit / push，改完停在「未提交」等指令
2. 破坏性命令（rm -rf、drop table）先问
3. 大文件读片段，不整仓扫
4. 改公共组件前先 grep 它的使用点`,
  },
  "system:user-rules": {
    id: "system:user-rules",
    tokens: 0,
    enabled: false,
    text: `## 用户自定义指令（本次已关闭）
- 回答用中文，代码注释只写「为什么」
- 方案先给结论再给细节`,
  },
  "tool:read_file": {
    id: "tool:read_file",
    tokens: 420,
    sent: true,
    description: "按行区间读取工作区内的文件；缺省读整文件（上限 2000 行）",
    text: `{
  "name": "read_file",
  "description": "按行区间读取工作区内的文件",
  "parameters": {
    "type": "object",
    "properties": {
      "path": { "type": "string", "description": "相对工作区根的路径" },
      "offset": { "type": "number", "description": "起始行（1 起）" },
      "limit": { "type": "number", "description": "最多读取行数，缺省 2000" }
    },
    "required": ["path"]
  }
}`,
  },
  "tool:grep_search": {
    id: "tool:grep_search",
    tokens: 380,
    sent: true,
    description: "ripgrep 正则检索，按文件分组返回命中行",
    text: `{
  "name": "grep_search",
  "description": "在工作区里做正则检索",
  "parameters": {
    "type": "object",
    "properties": {
      "pattern": { "type": "string", "description": "ripgrep 语法正则" },
      "include": { "type": "string", "description": "文件 glob，如 *.ts" },
      "maxMatches": { "type": "number", "description": "命中条数上限，缺省 250" }
    },
    "required": ["pattern"]
  }
}`,
  },
  "tool:bash_run": {
    id: "tool:bash_run",
    tokens: 610,
    sent: true,
    description: "在工作区根目录执行命令，返回 stdout / stderr 与退出码",
    text: `{
  "name": "bash_run",
  "description": "在工作区根目录执行命令",
  "parameters": {
    "type": "object",
    "properties": {
      "cmd": { "type": "string", "description": "要执行的命令" },
      "timeout": { "type": "number", "description": "超时毫秒，缺省 120000" },
      "cwd": { "type": "string", "description": "相对工作区根的子目录" }
    },
    "required": ["cmd"]
  },
  "annotations": { "destructiveHint": true, "requiresApproval": "high-risk" }
}`,
  },
  "tool:web_search": {
    id: "tool:web_search",
    tokens: 0,
    // sent:false 会让详情区自动补「延迟」徽标，不靠文案硬写
    sent: false,
    description: "外部搜索；deferrable 工具，未下发时不占窗口",
    text: `（未下发）

延迟目录里只进上下文「名字 + 一句话描述」；模型第一次调用时才展开完整 schema。
本次会话没有联网需求，所以这里没有 schema 正文。`,
  },
  "history:1": {
    id: "history:1",
    tokens: 1800,
    roles: "user → assistant",
    text: `用户：pnpm publish 的 validate 阶段到底在等什么？发布冒烟能不能拆出去？

助手：validate 要等 npm registry 的可达性窗口，最长可达数小时；smoke 拆成独立工作流、用 workflow_run 在 validate 结束后触发即可。

工具 read_file(.github/workflows/publish.yml)：读到 243 行，validate job 在 publish 之前串行。
工具 grep_search("workflow_run")：命中 2 处，smoke.yml 里已声明 workflow_run 监听。

（本轮的原始消息已被压缩成上面这段摘要，摘要仍计入窗口）`,
  },
  "history:2": {
    id: "history:2",
    tokens: 14200,
    roles: "user → assistant",
    truncated: true,
    text: `用户：确认了，按方案 A 落地——smoke 独立、validate 只做门禁。

助手：分三步：新增 .github/workflows/smoke.yml；publish.yml 去掉 smoke job；在 validate 末尾加 workflow_run 触发。

工具 edit_file(.github/workflows/smoke.yml)：新增 68 行。
工具 edit_file(.github/workflows/publish.yml)：删掉 41 行 smoke job。
工具 bash_run("node scripts/cli-local-smoke.mjs")：✅ 12 项检查通过。

……（正文超过 8k 字符上限，此处截断；完整工具输出见轨迹）`,
  },
  "extras:runbook:1": {
    id: "extras:runbook:1",
    tokens: 0,
    text: `release-runbook-2023.md（已归档）

旧版发布流程：手工打 tag → npm dist-tag 回滚 → 通知值班。
归档后不再进入上下文，只在「其他」里留一条索引，需要时按 id 重新取回。`,
  },
};

const ctxvSelectedId = ref<string | null>(null);
const ctxvDetail = ref<ContextDetail | null>(null);

// 视图契约三组：水位（meter）/ 清单（inventory）/ 选中态（selection）
const ctxvMeter = computed<ContextMeter>(() => ({
  parts: ctxvParts,
  capacity: 128000,
  used: 21030,
  budget: 96000,
  usedSource: "reported",
}));
const ctxvInventory = computed<ContextInventory>(() => ({
  groups: ctxvGroups,
  systemDrift: { snapshotTokens: 3480, assembledTokens: 3620, diverged: false },
}));
const ctxvSelection = computed<ContextSelection>(() => ({
  selectedId: ctxvSelectedId.value,
  detail: ctxvDetail.value,
  detailLoading: false,
}));
const ctxvNotice = ref("点击左侧任一行，右侧展示该块的完整正文；分组头可折叠");

function handleCtxvSelect(id: string | null) {
  ctxvSelectedId.value = id;
  ctxvDetail.value = id ? (ctxvDetails[id] ?? null) : null;
  ctxvNotice.value = id ? `已选中 ${id}，正文从映射回填（真实宿主按需拉取）` : "已清空选中";
}

function handleCtxvCompact() {
  ctxvNotice.value = "compaction 已排队：压缩完成后水位带与历史分组一起刷新";
}

function handleCtxvCopyItem(id: string) {
  ctxvNotice.value = `已复制 ${id} 的正文`;
}

function handleCtxvCopySystemPrompt() {
  ctxvNotice.value = "复制完整系统提示：真实宿主走 /context/system-prompt 取全文";
}

function handleCtxvExport() {
  ctxvNotice.value = "已导出上下文快照 JSON";
}

function handleCtxvLocateTurn(turnIndex: number) {
  ctxvNotice.value = `在轨迹中定位第 ${turnIndex + 1} 轮（turnIndex 从 0 起）`;
}
</script>

# Agent-Ops 旗舰操作组件

> Agent Ops 组件是 Vuagent 的核心灵魂。它们为大模型的自主运行过程赋予了清晰的可视化掌控力：计划追踪、风险审批门、工具调用链、代码差异与上下文水位。

---

## 1. VaApprovalCard — 人机协同审批门

当 Agent 触发高风险工具（如执行 Shell、写文件、线上退款）时，通过挂起协程向前端下发审批卡片。支持倒计时熔断、风险等级标识、快捷键提示与审批结果回执；终态含 `approved / denied / cancelled / error`（用户主动放弃是一等终态——呈现「已放弃」而非混为「已拒绝」；`error` 表示「已批准但工具执行失败」，不属于用户决策）。当挂起来自工具审批闸且未命中硬底线时，还可提供「本会话总是允许」第三选项。

### 交互效果预览

<div class="demo-preview vp-raw">
  <div class="demo-title">实时交互预览（点击【批准】或【拒绝】查看效果）</div>
  <VaApprovalCard
    title="Agent 申请执行系统级 Shell 命令"
    detail="检测到潜在高危操作：准备清理 /tmp 缓存并重启守护进程。"
    preview="rm -rf /tmp/cache/* && systemctl restart app-worker"
    risk="high"
    :countdown="120"
    shortcuts
    :status="approvalStatus"
    :reason="approvalReason"
    @approve="handleApprove"
    @deny="handleDeny"
  />
</div>

### 代码示例

```vue
<script setup lang="ts">
import { ref } from "vue";
import { VaApprovalCard } from "@vuagent/ui";

const status = ref<"pending" | "approved" | "denied">("pending");

function onApprove() {
  status.value = "approved";
  // 提交 POST /api/action/:id 唤醒服务端
}

function onDeny(reason?: string) {
  status.value = "denied";
}
</script>

<template>
  <VaApprovalCard
    title="Agent 申请执行系统级 Shell 命令"
    detail="检测到潜在高危操作：准备清理 /tmp 缓存并重启守护进程。"
    preview="rm -rf /tmp/cache/* && systemctl restart app-worker"
    risk="high"
    :countdown="120"
    :status="status"
    @approve="onApprove"
    @deny="onDeny"
  />
</template>
```

### Props

| Prop | 类型 | 默认 | 说明 |
|---|---|---|---|
| `title` | `string` | `-` | 请求文案；缺省由 `toolName` 派生默认标题 |
| `toolName` | `string` | `-` | 被挂起的工具名（默认标题来源） |
| `detail` | `string` | `-` | 补充说明（审批闸兜底挂起时缺省渲染原始参数 JSON） |
| `risk` | `'low' \| 'medium' \| 'high'` | `'medium'` | 风险等级，决定卡片配色 |
| `preview` | `string` | `-` | 命令 / 代码预览（等宽块） |
| `confirmLabel` / `denyLabel` | `string` | locale | 覆盖按钮文案 |
| `countdown` | `number` | `-` | 倒计时秒数，到 0 自动拒绝；`0` 或不传 = 不限时 |
| `shortcuts` | `boolean` | `true` | 是否显示快捷键提示 |
| `approveShortcut` | `boolean` | `false` | 安全默认关闭：仅显式 `true` 时 Enter 映射为批准 |
| `status` | `'pending' \| ApprovalResult` | `-` | 外部状态回灌（重连 / 刷新后恢复终态） |
| `reason` | `string` | `-` | 外部决策原因（如 `timeout`） |
| `collapsible` | `boolean` | `true` | 是否支持折叠展开 |
| `defaultCollapsed` | `boolean` | 已决策时 `true` | 初始折叠态 |
| `allowSessionApprove` | `boolean` | `false` | 是否渲染「本会话总是允许」第三按钮；**硬底线卡恒为 `false`** |
| `sessionApproveLabel` | `string` | locale | 覆盖第三按钮文案 |

### 事件

| 事件 | 载荷 | 说明 |
|---|---|---|
| `approve` | `[]` | 仅本次批准 → `POST /api/action/:id`，载荷 `values` 不带 `scope` |
| `deny` | `[reason?: 'manual' \| 'timeout']` | 拒绝 / 超时自动拒绝 |
| `approveSession` | `[]` | 「本会话总是允许」→ 回传 `values: { approved: true, scope: 'session' }`；服务端复判硬底线后写入会话白名单，终态显示「已批准，并加入本会话白名单」 |

::: tip 为什么 `approve` 与 `approveSession` 是两个事件
二者只能发一个：早期实现先发 `approve` 再补发 `approveSession`，服务端在途去重会拦下第二次，结果是「白名单写不进去 + 用户看到报错」。组件内部已按作用域分流，宿主分别处理即可。
:::

---

## 2. VaAgentPlan — 任务执行计划卡片

展示多步骤任务的拆解执行状态，各步骤支持 `pending`（等待）、`running`（进行中实时计时）、`done`（完成耗时）与 `error`（失败）。

### 交互效果预览

<div class="demo-preview vp-raw">
  <div class="demo-title">实时执行中效果预览</div>
  <VaAgentPlan
    title="依赖升级与自动化发版流水线"
    :steps="planSteps"
  />
</div>

### 代码示例

```vue
<script setup lang="ts">
import { ref } from "vue";
import { VaAgentPlan } from "@vuagent/ui";

const steps = ref([
  { id: "1", title: "扫描项目依赖与漏洞", status: "done", duration: 820 },
  { id: "2", title: "升级 package.json 中的核心依赖版本", status: "running", startedAt: Date.now() - 3400 },
  { id: "3", title: "运行全量自动化测试套件 (pnpm test)", status: "pending" },
]);
</script>

<template>
  <VaAgentPlan title="发版计划" :steps="steps" />
</template>
```

---

## 3. VaToolCallCard — 工具调用卡片

展示工具调用的参数与返回结果，支持成功、错误、执行中三种状态，自带折叠展开与计时测量。

### 交互效果预览

<div class="demo-preview vp-raw">
  <div class="demo-title">工具调用执行成功卡片</div>
  <VaToolCallCard
    name="search_web"
    summary="查询 Vue 3.5 响应式系统更新日志"
    status="success"
    :args="{ query: 'Vue 3.5 changelog reactive memory optimization', maxResults: 5 }"
    :result="{ matched: 12, topUrl: 'https://blog.vuejs.org/posts/vue-3-5' }"
    :duration="760"
    default-open
  />
</div>

### 代码示例

```vue
<template>
  <VaToolCallCard
    name="search_web"
    summary="查询 Vue 3.5 响应式更新"
    status="success"
    :args="{ query: 'Vue 3.5' }"
    :duration="760"
    default-open
  />
</template>
```

---

## 4. VaContextWindow — 上下文仪表

实时呈现当前 Agent 的 Token 上下文水位，支持按系统提示、历史会话、工具定义三段彩色分段展示。

### 交互效果预览

<div class="demo-preview vp-raw">
  <div class="demo-title">Token 水位进度仪表</div>
  <VaContextWindow
    :prompt-tokens="13200"
    :completion-tokens="1800"
    :context-window="32768"
    :parts="contextParts"
  />
</div>

---

## 5. VaCodeDiff — 代码差异比对

大模型生成代码修改建议时，以红绿两色直观呈现修改前后的对比差异。

### 交互效果预览

<div class="demo-preview vp-raw">
  <div class="demo-title">代码 Diff 差异高亮效果</div>
  <VaCodeDiff
    file-name="src/utils/calculator.ts"
    :old-text="oldCode"
    :new-text="newCode"
  />
</div>

---

## 6. VaTerminalLog — 终端控制台日志

展示 Agent 执行 Shell 命令或构建过程中的标准输出流，支持命令高亮、错误染色与成功标识。

滚动行为与消息流同源（内部为 [`VaScrollFollow`](/components/overlays#_20-vascrollfollow-—-滚动跟随容器)）：`autoScroll` 开启时新行到达自动贴底，用户上翻后暂停，滚回底部恢复；`maxHeight` 设定后内容区滚动，终端输出用平滑滚动（尊重 `prefers-reduced-motion`）。

**折叠模式**（`collapsible`）：开启后标题栏可点击收起/展开（Enter/Space 同效，`aria-expanded`）——`status` 转为 `done` 时自动收起，`error` 保持展开供诊断；`defaultExpanded` 可显式指定初始态（缺省按 status 推导）。非折叠模式下内容恒可见。

### 交互效果预览

<div class="demo-preview vp-raw">
  <div class="demo-title">终端命令行日志效果</div>
  <VaTerminalLog
    title="pnpm build 执行日志"
    :lines="terminalLines"
  />
</div>

---

## 7. VaTrajectory — 轨迹视图

对齐 dsh 形态的轨迹视图：输入 / 模型 / 工具三泳道时间线，外加扁平事件台账。`splitDetail` 开启主从模式，点击台账行即可在右侧详情区查看完整参数与结果。

### 交互效果预览

<div class="demo-preview vp-raw">
  <div class="demo-title">两轮排查修复会话：点击台账行查看右侧完整详情</div>
  <VaTrajectory
    :events="trajEvents"
    :ledger-max-height="300"
    split-detail
    @select="handleTrajSelect"
  />
</div>

---

## 8. VaDecisionInbox — 业务决策收件箱

需要人拍板的业务决策列表：每条决策给出主 / 次两个答案，选定后确认并折叠离开列表，`@decide` 回调携带决策对象与所选答案。

### 交互效果预览

<div class="demo-preview vp-raw">
  <div class="demo-title">三条待拍板决策：点击「立即发布」或「再观察」查看选定反馈</div>
  <VaDecisionInbox
    :decisions="decisionItems"
    @decide="handleDecide"
  />
</div>

---

## 9. VaAgentInbox — 后台任务收件箱

后台 Agent 任务收件箱：过滤 tab 带计数、进行中任务实时计时、行展开查看最近步骤，失败任务可直接重试，排队任务可取消。

### 交互效果预览

<div class="demo-preview vp-raw">
  <div class="demo-title">五种状态并存的任务列表：展开行查看步骤，失败任务可重试</div>
  <VaAgentInbox
    :tasks="inboxTasks"
    @open="handleInboxOpen"
    @retry="handleInboxRetry"
    @cancel="handleInboxCancel"
  />
</div>

---

## 10. VaInlineDiff — 行内差异

AI 文案修改的逐词接受 / 拒绝视图：基于 CJK 逐字分词的零依赖 diff，支持撤销栈，全部决断后通过 `@apply` 回调携带合成后的最终文本。

### 交互效果预览

<div class="demo-preview vp-raw">
  <div class="demo-title">AI 润色产品文案：逐词点选接受或拒绝，全部决断后应用</div>
  <VaInlineDiff
    title="营销落地页文案润色建议"
    :original="copyOriginal"
    :revised="copyRevised"
    @apply="handleApply"
  />
</div>

---

## 11. VaMemoryPanel — 记忆面板

助手长期记忆的管理面板：按分类过滤、就地编辑、暂停 / 遗忘（遗忘进入可撤销托盘），`undoMs` 控制撤销窗口时长。

> Console 已接真数据：设置弹窗「记忆」tab 的清单管理走 `GET /api/memory` 管理面，面板总开关即 `memory.use` 注入开关（opt-in）；组件本身不持数据源，宿主按 `MemoryPanelEvents` 自行对接（参考 `Console.vue` 的 `useConsoleMemory`）。跨会话记忆整体机制见 👉 [跨会话记忆](/server/memory)。

### 交互效果预览

<div class="demo-preview vp-raw">
  <div class="demo-title">五条长期记忆：可编辑、暂停或遗忘，遗忘后 6 秒内可撤销</div>
  <VaMemoryPanel
    v-model:enabled="memoryEnabled"
    :memories="memoryItems"
    :undo-ms="6000"
    @edit="handleMemoryEdit"
    @pause="handleMemoryPause"
    @forget="handleMemoryForget"
    @restore="handleMemoryRestore"
  />
</div>

---

## 12. VaFileTree — 文件树

带变更标记的文件树：M / A / D / U 徽章、目录折叠与变更计数、方向键导航。受控 `selected` 配合 `@update:selected` 即可实现 `v-model:selected`。

### 交互效果预览

<div class="demo-preview vp-raw">
  <div class="demo-title">本轮导出重构的 6 处变更：点选文件行查看选中反馈</div>
  <VaFileTree
    :tree="repoTree"
    :selected="selectedPath"
    :max-height="300"
    title="本轮变更：6 个文件"
    @update:selected="handleTreeSelected"
    @open="handleTreeOpen"
  />
</div>

---

## 13. VaCheckpointList — 检查点列表

检查点 / 回滚时间线：每步快照的变更摘要与相对时间、当前位标记、diff 预览入口，恢复按钮带二次确认，`restoring` 对应项显示进行态。

### 交互效果预览

<div class="demo-preview vp-raw">
  <div class="demo-title">四个回滚检查点：点击「预览」看差异入口，恢复需二次确认</div>
  <VaCheckpointList
    :checkpoints="checkpoints"
    :restoring="restoringId"
    :max-height="300"
    confirm-label="确认回滚到此检查点？"
    @restore="handleCheckpointRestore"
    @preview="handleCheckpointPreview"
  />
</div>

---

## 14. VaChangeSummary — 变更摘要

Agent 一轮工作的变更摘要卡：文件数与增删行数统计、耗时与工具调用次数、逐文件行（状态徽章 + 增删计数），超过 `maxFiles` 的长列表自动折叠。

### 交互效果预览

<div class="demo-preview vp-raw">
  <div class="demo-title">一轮导出重构的收尾摘要：点击文件行联动预览，长列表可展开</div>
  <VaChangeSummary
    title="订单导出接口流式重构"
    :files="summaryFiles"
    :duration="214000"
    :tool-calls="23"
    :finished-at="summaryFinishedAt"
    :max-files="4"
    @open-file="handleOpenSummaryFile"
    @toggle-all="handleSummaryToggleAll"
  />
</div>

---

## 15. VaForm — Agent 表单卡（ui_form）

L2 值采集表单卡：Agent 需要用户补充结构化信息（参数、配置、凭证）时，服务端调用 `ui_form` 工具渲染表单并**挂起等待填写**（无审批流程，`L2 挂起 ≠ 审批`）。提交/取消以 **UIActionEnvelope 信封**回传服务端，模型收到的是语义摘要而非裸 JSON。

### 交互效果预览

<div class="demo-preview vp-raw">
  <div class="demo-title">七字段表单：故意填一个非 CHG- 开头的单号提交，体验 server 422 fieldErrors 重填闭环；secret 字段值不进模型上下文</div>
  <VaForm
    title="生产环境扩容确认单"
    description="请补充本次扩容的目标环境与变更单号，敏感令牌走 secret 通道。"
    :fields="formFields"
    :field-errors="formFieldErrors"
    :loading="formLoading"
    submit-label="确认提交"
    @submit="handleFormSubmit"
    @cancel="handleFormCancel"
  />
  <p style="margin-top:12px;font-size:13px;color:var(--vp-c-text-2)">{{ formEventLog }}</p>
</div>

### 代码示例

```vue
<script setup lang="ts">
import { ref } from "vue";
import { VaForm } from "@vuagent/ui";
import type { FormFieldItem } from "@vuagent/ui";

// 字段定义与服务端 ui_form 工具入参同源（FormToolSchema）
const fields: FormFieldItem[] = [
  { key: "environment", label: "目标环境", type: "select", required: true,
    options: [{ value: "staging", label: "预发环境" }, { value: "production", label: "生产环境" }] },
  { key: "replicas", label: "副本数", type: "number", required: true, unit: "个", default: 2 },
  { key: "ticket", label: "变更单号", type: "text", required: true },
  { key: "apiToken", label: "部署令牌", type: "text", secret: true },
];

// 宿主把事件桥接为信封提交（useAgentChat 场景由 propAdapter 自动完成，见自定义交互组件指南）
const toolCallId = "call_abc123";
const serverFieldErrors = ref<Record<string, string>>({});

async function onSubmit(values: Record<string, unknown>, editedFields: string[]) {
  const res = await fetch(`/api/action/${toolCallId}`, {
    method: "POST",
    body: JSON.stringify({ kind: "submit", values, meta: { editedFields } }),
  });
  // 422：值非法不唤醒模型——回填 fieldErrors 让用户就地重填
  if (res.status === 422) {
    const { fieldErrors } = await res.json();
    serverFieldErrors.value = fieldErrors;
  }
}

function onCancel() {
  void fetch(`/api/action/${toolCallId}`, {
    method: "POST",
    body: JSON.stringify({ kind: "cancel" }),
  });
}
</script>

<template>
  <VaForm
    title="生产环境扩容确认单"
    description="请补充目标环境与变更单号。"
    :fields="fields"
    :field-errors="serverFieldErrors"
    @submit="onSubmit"
    @cancel="onCancel"
  />
</template>
```

### Props

| Prop | 类型 | 默认 | 说明 |
|---|---|---|---|
| `title` | `string` | `-` | 表单标题（缺省不渲染头部） |
| `description` | `string` | `-` | 为什么需要这些信息（模型给用户的说明） |
| `fields` | `FormFieldItem[]` | `-` | 字段定义列表（六型，见下表；与 `ui_form` 工具入参 `FormToolSchema` 同源） |
| `submitLabel` | `string` | `"提交"` | 提交按钮文案 |
| `cancelLabel` | `string` | `"取消"` | 取消按钮文案 |
| `disabled` | `boolean` | `false` | 非 `executing` 态禁用整表（渲染层守卫的双保险视觉位） |
| `loading` | `boolean` | `false` | 提交进行中（禁用提交按钮） |
| `fieldErrors` | `Record<string, string>` | `-` | server 422 / 本地预校验回填的逐字段错误（`form-errors` 响应式通道） |

### 事件

| 事件 | 载荷 | 对应信封 |
|---|---|---|
| `submit` | `(values: Record<string, unknown>, editedFields: string[])` | `{ kind: "submit", values, meta: { editedFields } }` |
| `cancel` | - | `{ kind: "cancel" }` |

`editedFields` 是用户**亲自修改过**的字段 key（预填默认值透传不计入）——进入信封 `meta.editedFields`，模型据此区分「用户确认过」与「默认值照抄」。

### 六型字段（FormFieldItem）

| `type` | 控件 | 回传类型 | 字段特有属性 |
|---|---|---|---|
| `text` | 单行输入 | `string` | `placeholder` |
| `textarea` | 多行输入 | `string` | `placeholder` |
| `number` | 数字输入 | `number` | `unit`（单位后缀） |
| `boolean` | 开关 | `boolean` | - |
| `select` | 下拉选择 | `string`（枚举机器值） | `options: [{ value, label }]` |
| `date` | 日期选择 | `string`（ISO） | - |

全部字段通用属性：`key`（回传 values 的键）、`label`、`description`（同时进入摘要词汇表）、`required`（必填星标 + 顶层 required 约束）、`default`（预填默认值）、`secret`（敏感字段）、`placeholder`。

`resultSchema` **由 `fields` 派生**（`deriveFormResultSchema`），模型不允许自行声明——字段是输入、校验规则是推导结果，防止模型通过自定义 Schema 放宽服务端校验。

### fieldErrors 重填闭环（§4.2）

服务端边界校验（TypeBox `Value.Check`）失败时返回 **422 + 结构化 `fieldErrors`**（不唤醒模型、不落账）；错误经 `form-errors` 响应式通道回填到 `fieldErrors` prop，对应字段就地显示错误，**已填值保留**。用户修正后重提：用户改过的字段其旧错误自动失效隐藏（`editedSinceSubmit`），直至校验通过才唤醒挂起的协程。本地预校验（required/类型收敛）失败不发请求，直接走同一错误通道。

### secret 通道（§5 敏感值通道）

`secret: true` 字段以密码态输入并带「敏感」徽章与显隐切换；提交后在**服务端路由边界剥离入库 secret store**，模型上下文 / 工具轨迹台账 / 会话落库只见 `{ ref, masked }` 占位——模型只知道「用户已提供凭证（引用 ref）」，永远拿不到明文。摘要与 JSON 附录中同样内置打码。

### 协议要点

- `ui_form` 服务端声明 `interaction: { level: "L2", timeoutMeaning: "cancel" }`：无审批挂起（`requiresApproval=false`），任何权限模式直接等待填写；**超时 = 用户放弃**（cancel 语义，绝不映射为 submit——半成品值不得当作用户意图）。
- `kind: "patch"`（L3 增量编辑）：仅对「声明 L3 且挂起仍存活」的协作组件生效（如 `ui_agent_plan collaborative`）——增量值写入服务端 PatchStash 并返回 `200 {accepted:true}`（不唤醒协程）；挂起已终结返回 422 `PATCH_UNSUPPORTED`，诚实告知「增量值未生效」。
- 自定义你自己的交互组件（L1/L2/L3 声明、`onSubmitAction` 信封通道）见指南[「自定义交互组件」](/guide/custom-interactive-components)。

---

## 16. VaContextView — 上下文审视面

上下文审视面：水位带 + 系统提示 / 工具定义 / 历史轮次 / 其他四组清单 + 主从详情，回答「窗口里到底装了什么」。行分两类口径——`counted: true` 是真占窗口的块（着色 + 真实 tokens），`counted: false` 是指路信息（未下发的延迟工具、已归档轮次），行内转灰、tokens 显示 `—`；`enabled: false` 的提示词块带删除线；分组头可折叠，选中行在右侧展示父层回填的 `detail.text` 全文。

### 交互效果预览

<div class="demo-preview vp-raw">
  <div class="demo-title">同一份快照的两种口径：上方水位带是估算，下面四组清单告诉你是谁占了窗口；点击任一行看右侧全文</div>
  <div style="height: 560px">
    <VaContextView
      :meter="ctxvMeter"
      :inventory="ctxvInventory"
      :selection="ctxvSelection"
      running
      :sampling-step="3"
      @select="handleCtxvSelect"
      @compact="handleCtxvCompact"
      @copy-system-prompt="handleCtxvCopySystemPrompt"
      @copy-item="handleCtxvCopyItem"
      @export="handleCtxvExport"
      @locate-turn="handleCtxvLocateTurn"
    />
  </div>
  <p style="margin-top:12px;font-size:13px;color:var(--vp-c-text-2)">{{ ctxvNotice }}</p>
</div>

### 代码示例

```vue
<script setup lang="ts">
import { ref } from "vue";
import { VaContextView } from "@vuagent/ui";
import type { ContextDetail, ContextGroup, ContextPart } from "@vuagent/ui";

// 水位带分段与清单同源：都用服务端上报的 usage.parts
const parts: ContextPart[] = [
  { id: "sys", label: "系统提示", tokens: 3620, kind: "system" },
  { id: "hist", label: "对话历史", tokens: 16000, kind: "history" },
  { id: "tools", label: "工具定义", tokens: 1410, kind: "tools" },
];

const groups: ContextGroup[] = [
  {
    id: "system",
    label: "系统提示",
    tokens: 3620,
    items: [
      { id: "system:identity", label: "身份与使命", kind: "system", tokens: 1240, flags: ["builtin"] },
      // 关闭的块不进上下文：counted:false + tokens:0 → 行内显示「—」
      { id: "system:user-rules", label: "用户自定义指令", kind: "system", tokens: 0, flags: ["user", "disabled"], counted: false, enabled: false },
    ],
  },
  // tools / history / extras 组同构
];

const selectedId = ref<string | null>(null);
const detail = ref<ContextDetail | null>(null);

// 组件不发请求：选中后由宿主按 id 拉正文，再经 detail 回填
async function onSelect(id: string | null) {
  selectedId.value = id;
  detail.value = id ? await fetchDetail(id) : null;
}

// fetchDetail / onCompact / onCopyItem / onCopySystemPrompt / onExport / onLocateTurn 都是宿主实现，此处省略
</script>

<template>
  <div style="height: 560px">
    <VaContextView
      :meter="meter"
      :inventory="inventory"
      :selection="selection"
      @select="onSelect"
      @compact="onCompact"
      @copy-item="onCopyItem"
      @copy-system-prompt="onCopySystemPrompt"
      @export="onExport"
      @locate-turn="onLocateTurn"
    />
  </div>
</template>
```

### Props

| Prop | 类型 | 默认 | 说明 |
|---|---|---|---|
| `meter` | `ContextMeter` | `-` | 水位组：`parts` / `capacity` / `used?` / `budget?` / `remaining?` / `usedSource?` |
| `inventory` | `ContextInventory` | `-` | 清单组：`groups`（四组）/ `truncated?` / `systemDrift?` |
| `selection` | `ContextSelection` | `{}` | 选中组：`selectedId` / `detail` / `detailLoading`（正文由父层按需拉取回填） |
| `loading` | `boolean` | `false` | 读取中占位 |
| `error` | `string \| null` | `null` | 读取失败原因；**优先于空态渲染**（不把 404/500 显示成「没有历史」） |
| `emptyReason` | `"no_history" \| "no_session"` | `-` | 空态成因（无历史快照 / 未选会话），文案分开说 |
| `running` | `boolean` | `false` | 执行中：头部水位脉冲 |
| `samplingStep` | `number \| null` | `null` | 采样所在步；执行中快照落后于 in-flight 时如实标注「采样自第 N 步」 |
| `compacting` | `boolean` | `false` | 压缩中：透传给水位带的历史格子收缩动画 |

`meter.usedSource` 是「主数字出处」：`reported`（服务端最近一轮上报）/ `estimate`（按快照估算）。
长会话里两个口径会差几个百分点，头部据此标注，避免让人怀疑其中一边在撒谎。


---
