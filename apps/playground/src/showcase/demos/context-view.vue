<script setup lang="ts">
import { computed, ref } from "vue";
import {
  VaContextView,
  type ContextDetail,
  type ContextGroup,
  type ContextInventory,
  type ContextMeter,
  type ContextPart,
  type ContextSelection,
} from "@vuagent/ui";

// 水位带三段合计 21030（系统 3620 + 历史 16000 + 工具 1410），used 显式写同一个数：
// 组件缺省就按 Σ parts 算，这里写出来是为了让 demo 读者一眼对上「分段 = 总量」的口径
const parts: ContextPart[] = [
  { id: "cv-system", label: "系统提示", tokens: 3620, kind: "system" },
  { id: "cv-history", label: "对话历史", tokens: 16000, kind: "history" },
  { id: "cv-tools", label: "工具定义", tokens: 1410, kind: "tools" },
];

// counted: false 的行是「指路信息」——未下发 / 已归档，不占窗口，tokens 恒为 0 → 行内渲染成「—」
const groups: ContextGroup[] = [
  {
    id: "system",
    label: "系统提示",
    tokens: 3620,
    items: [
      {
        id: "system:identity",
        label: "身份与使命",
        kind: "system",
        tokens: 1240,
        flags: ["builtin"],
        preview: "你是 Vuagent 的编码助手，在用户工作区里完成改动并如实汇报。",
      },
      {
        id: "system:runtime",
        label: "运行环境",
        kind: "system",
        tokens: 860,
        flags: ["workspace"],
        preview: "/Users/zhangbei/code/vuagent · macOS arm64 · pnpm 9.15.0 · feat/context-inspector",
      },
      {
        id: "system:discipline",
        label: "操作纪律",
        kind: "system",
        tokens: 1520,
        flags: ["builtin"],
        preview: "改动前先读；不主动 commit / push；破坏性命令先问。",
      },
      {
        id: "system:user-rules",
        label: "用户自定义指令",
        kind: "system",
        tokens: 0,
        flags: ["user", "disabled"],
        // 本轮被关掉的块不是「小」而是「没进上下文」：counted:false 让它显示「—」而非 0
        counted: false,
        enabled: false,
        preview: "回答用中文，代码注释只写「为什么」——本次会话未启用。",
      },
    ],
  },
  {
    id: "tools",
    label: "工具定义",
    tokens: 1410,
    items: [
      {
        id: "tool:read_file",
        label: "read_file",
        kind: "tools",
        tokens: 420,
        flags: ["builtin"],
        preview: "按行区间读取工作区内的文件（已下发）",
      },
      {
        id: "tool:grep_search",
        label: "grep_search",
        kind: "tools",
        tokens: 380,
        flags: ["builtin"],
        preview: "ripgrep 正则检索，按文件分组返回命中行（已下发）",
      },
      {
        id: "tool:bash_run",
        label: "bash_run",
        kind: "tools",
        tokens: 610,
        flags: ["workspace"],
        preview: "在工作区根目录执行命令，带超时与退出码（已下发）",
      },
      {
        id: "tool:web_search",
        label: "web_search",
        kind: "tools",
        tokens: 0,
        flags: ["mcp", "deferred"],
        // 延迟目录里的工具只有名字进了上下文，schema 调用时才展开
        counted: false,
        preview: "未下发：本轮没有联网需求，只有名字与一句话描述",
      },
    ],
  },
  {
    id: "history",
    label: "历史轮次",
    tokens: 16000,
    items: [
      {
        id: "history:1",
        label: "第 1 轮",
        kind: "history",
        tokens: 1800,
        flags: ["compacted"],
        preview: "已压缩为摘要：定位 validate 阶段语义，确认 smoke 可拆为独立工作流",
        // turnIndex 是 0 起下标（-1 = 未锚定），0 表示轨迹里的第 1 轮
        turnIndex: 0,
      },
      {
        id: "history:2",
        label: "第 2 轮",
        kind: "history",
        tokens: 14200,
        preview: "用户确认方案 A · 助手新增 smoke.yml 并移除 publish.yml 里的串行 smoke job",
        turnIndex: 1,
      },
    ],
  },
  {
    id: "extras",
    label: "其他",
    tokens: 0,
    items: [
      {
        id: "extras:runbook:1",
        label: "发布手册 2023",
        kind: "file",
        tokens: 0,
        flags: ["archived"],
        counted: false,
        preview: "release-runbook-2023.md · 已归档，只在索引里留名，不占窗口",
      },
    ],
  },
];

// 选中项的正文由父层按需拉取后回填：组件事先不持有正文，避免把整份快照灌进首屏
const details: Record<string, ContextDetail> = {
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
    // sent:false 会让详情区自动补一个「延迟」徽标，双层提示不靠文案硬写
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

const selectedId = ref<string | null>(null);
const detail = ref<ContextDetail | null>(null);
const notice = ref("点击左侧任一行，右侧展示该块的完整正文；分组头可折叠");

// 视图契约分三组：水位（meter）/ 清单（inventory）/ 选中态（selection）——
// 三个来源不同的东西分开传，宿主不会把「实时水位」与「快照清单」的字段搅在一起
const meter = computed<ContextMeter>(() => ({
  parts,
  capacity: 128_000,
  used: 21030,
  budget: 96000,
  // 主数字口径要自报出处：长会话里「上报值」与「快照估算」会差几个百分点
  usedSource: "reported",
}));

const inventory = computed<ContextInventory>(() => ({
  groups,
  // 技能装/卸或指令改动会让「清单按当前配置」与「快照当时注入」不一致
  systemDrift: { snapshotTokens: 3480, assembledTokens: 3620, diverged: false },
}));

const selection = computed<ContextSelection>(() => ({
  selectedId: selectedId.value,
  detail: detail.value,
  detailLoading: false,
}));


/** 失败态重试：demo 无真实数据源，这里只演示事件接线 */
function handleRetry() {
  notice.value = "已触发重试（真实宿主会重拉快照）";
}

function handleSelect(id: string | null) {
  selectedId.value = id;
  detail.value = id ? (details[id] ?? null) : null;
  notice.value = id ? `已选中 ${id}，正文从 details 映射回填` : "已清空选中，详情区回到空态";
}

function handleCompact() {
  notice.value = "compaction 已排队：压缩完成后水位带与历史分组会一起刷新（demo 不发起请求）";
}

function handleCopySystemPrompt() {
  notice.value = "复制完整系统提示：真实宿主走 /context/system-prompt 取全文";
}

function handleCopyItem(id: string) {
  notice.value = `已复制 ${id} 的正文`;
}

function handleExport() {
  notice.value = "已导出上下文快照 JSON（demo 不落盘）";
}

function handleLocateTurn(turnIndex: number) {
  notice.value = `在轨迹中定位第 ${turnIndex + 1} 轮（turnIndex 从 0 起）`;
}
</script>

<template>
  <div>
    <!-- 固定高度是必须的：组件内部 list/detail 各自滚动，父层不给高度会塌成内容高 -->
    <div style="height: 560px">
      <VaContextView
        :meter="meter"
        :inventory="inventory"
        :selection="selection"
        running
        :sampling-step="3"
        @select="handleSelect"
        @retry="handleRetry"
        @compact="handleCompact"
        @copy-system-prompt="handleCopySystemPrompt"
        @copy-item="handleCopyItem"
        @export="handleExport"
        @locate-turn="handleLocateTurn"
      />
    </div>
    <p style="margin-top: 12px; font-size: 13px; opacity: 0.72">{{ notice }}</p>
  </div>
</template>
