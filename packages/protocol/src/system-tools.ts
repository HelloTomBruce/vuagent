/**
 * @vuagent/protocol
 * 系统工具入参 Schema（TASK-055 工具契约收口）：
 * fs/bash/search/web 内置工具的 TypeBox 规范从 server tools/*.ts 收口至本包——
 * 兼做大模型 Tool Parameters 与 ToolRegistry 执行前运行时校验的单一事实来源。
 *
 * 与 tools.ts 的 ui_* 工具规范分表：VuagentToolName（ui 子集）保持「UI 组件名」
 * 语义不被系统工具名污染；全量工具聚合见 AllToolSchemas / VuagentAllToolName。
 */

import { Type, type Static } from "@sinclair/typebox";

// ==========================================
// 1. fs_read
// ==========================================
export const FsReadParamsSchema = Type.Object(
  {
    filePath: Type.String({ description: "工作区相对路径或文件名" }),
    offset: Type.Optional(
      Type.Number({ description: "1-based 起始行号；缺省从第 1 行读全量" })
    ),
    limit: Type.Optional(
      Type.Number({ description: "最多读取行数（仅 offset 给出时生效，缺省 2000）" })
    ),
  },
  { $id: "fs_read" }
);

export type FsReadParams = Static<typeof FsReadParamsSchema>;

// ==========================================
// 2. fs_write
// ==========================================
export const FsWriteParamsSchema = Type.Object(
  {
    filePath: Type.String({ description: "工作区相对路径或文件名" }),
    content: Type.String({ description: "要写入的文件完整文本内容" }),
  },
  { $id: "fs_write" }
);

export type FsWriteParams = Static<typeof FsWriteParamsSchema>;

// ==========================================
// 3. fs_edit
// ==========================================
export const FsEditParamsSchema = Type.Object(
  {
    filePath: Type.String({ description: "工作区相对路径（文件必须已存在）" }),
    oldString: Type.String({ description: "要替换的精确原文（字面文本，含缩进换行）" }),
    newString: Type.String({ description: "替换后的文本" }),
    replaceAll: Type.Optional(
      Type.Boolean({ description: "oldString 多次出现时是否全部替换；默认 false（仅唯一匹配可替换）" })
    ),
  },
  { $id: "fs_edit" }
);

export type FsEditParams = Static<typeof FsEditParamsSchema>;

// ==========================================
// 4. bash_run
// ==========================================
export const BashRunParamsSchema = Type.Object(
  {
    command: Type.String({ description: "要执行的 Shell 命令（可用 &&、;、管道组合）" }),
    timeoutMs: Type.Optional(Type.Number({ description: "执行超时毫秒数，默认 30000；超时进程被杀死" })),
  },
  { $id: "bash_run" }
);

export type BashRunParams = Static<typeof BashRunParamsSchema>;

/**
 * 4 把原子核心系统工具（向 Pi coding agent 极简内核对齐）
 * fs_read / fs_write / fs_edit / bash_run
 */
export const VuagentCoreToolNames = [
  "fs_read",
  "fs_write",
  "fs_edit",
  "bash_run",
] as const;

export type VuagentCoreToolName = (typeof VuagentCoreToolNames)[number];

// ==========================================
// 5. glob（文件模式搜索）
// ==========================================
export const GlobParamsSchema = Type.Object(
  {
    pattern: Type.String({ description: "glob 模式，相对工作区根，如 src/**/*.ts" }),
  },
  { $id: "glob" }
);

export type GlobParams = Static<typeof GlobParamsSchema>;

// ==========================================
// 6. grep（内容搜索）
// ==========================================
export const GrepParamsSchema = Type.Object(
  {
    pattern: Type.String({ description: "正则表达式源（不带分隔符），如 function\\s+\\w+" }),
    flags: Type.Optional(Type.String({ description: "正则 flags，如 'i' 忽略大小写；g 自动附加" })),
    include: Type.Optional(Type.String({ description: "文件名 glob 过滤，如 *.ts" })),
  },
  { $id: "grep" }
);

export type GrepParams = Static<typeof GrepParamsSchema>;

// ==========================================
// 7. web_fetch
// ==========================================
export const WebFetchParamsSchema = Type.Object(
  {
    url: Type.String({ description: "要抓取的完整 http(s) URL（含协议）" }),
  },
  { $id: "web_fetch" }
);

export type WebFetchParams = Static<typeof WebFetchParamsSchema>;

// ==========================================
// 8. finish_task（显式终态声明，harness 控制面工具）
// ==========================================
/**
 * 显式终态协议：execution.finishTaskMode=enforced 时模型必须调用本工具宣告完成，
 * 由服务端交付断言（DeliverableAssertion）裁决——未产出实质内容即宣告完成将被
 * 结构化驳回并引导模型继续，防止「空跑闭环」。off 时工具对模型不可见。
 */
export const FinishTaskParamsSchema = Type.Object(
  {
    summary: Type.String({ description: "本轮任务的完成摘要：做了什么、结果是什么" }),
    deliverables: Type.Optional(
      Type.Array(
        Type.Object({
          kind: Type.String({ description: "产物类型，如 text / diff / chart / file" }),
          ref: Type.Optional(Type.String({ description: "产物引用（文件路径 / 卡片 id / 链接）" })),
        }),
        { description: "交付物清单：模型自述的实质性产出" }
      )
    ),
  },
  { $id: "finish_task" }
);

export type FinishTaskParams = Static<typeof FinishTaskParamsSchema>;

// ==========================================
// 9. skill（知识按需注入：按名加载技能正文）
// ==========================================
export const SkillToolParamsSchema = Type.Object(
  {
    name: Type.String({
      pattern: "^[a-z0-9]+(?:-[a-z0-9]+)*$",
      description: "kebab-case 技能名，来自系统提示词中的「可用技能」目录",
    }),
  },
  { $id: "skill" }
);

export type SkillToolParams = Static<typeof SkillToolParamsSchema>;

// ==========================================
// 10. context_status（模型自管上下文：观察通道）
// ==========================================
/**
 * 模型自管上下文协议（详见 docs/design/model-managed-context-implementation-plan.md）：
 * context_status 让模型获得上下文占用读数、轮次块列表与归档库存——它是行为校准器
 * （NOOA context anxiety 对策三件套之一），必须与系统提示词时机指令、压力警告注入配套。
 */
export const ContextStatusParamsSchema = Type.Object({}, { $id: "context_status" });

export type ContextStatusParams = Static<typeof ContextStatusParamsSchema>;

// ==========================================
// 11. context_archive（模型自管上下文：折叠通道）
// ==========================================
/**
 * 模型选段折叠：把 [startBlock, endBlock] 的轮次区间折叠为自己撰写的摘要。
 * 服务端硬校验（V1–V7）：连续前缀扩展、末尾保护、锚定完整性、省量阈值、体积上限——
 * 模型只决定「何时/折叠什么/摘要写什么」，框架守住「不会把上下文改坏」的底线。
 */
export const ContextArchiveParamsSchema = Type.Object(
  {
    startBlock: Type.Number({
      description: "起始轮次块编号（来自 context_status 的 blocks 列表；必须是第一个可归档块）",
    }),
    endBlock: Type.Number({ description: "结束轮次块编号（含）" }),
    summary: Type.String({
      minLength: 1,
      maxLength: 8000,
      description:
        "你亲自撰写的该段历史摘要：保留任务目标、关键决策与理由、重要数据（路径/编号/配置）、未完成事项",
    }),
    tags: Type.Array(Type.String({ pattern: "^[a-z0-9]+(?:-[a-z0-9]+)*$" }), {
      minItems: 1,
      maxItems: 5,
      description: "归档标签（kebab-case，1–5 个），供 context_recall 检索，如 [\"auth-refactor\", \"decisions\"]",
    }),
  },
  { $id: "context_archive" }
);

export type ContextArchiveParams = Static<typeof ContextArchiveParamsSchema>;

// ==========================================
// 12. context_recall（模型自管上下文：找回通道）
// ==========================================
/**
 * 归档不等于丢失：按 tag/keyword 取回归档。full=true 返回原文分页——
 * 这是模型敢归档的前提（NVIDIA NOOA 论文：压缩后回取原文是真实需求）。
 */
export const ContextRecallParamsSchema = Type.Object(
  {
    tag: Type.Optional(Type.String({ description: "按标签精确匹配（来自归档的 tags）" })),
    keyword: Type.Optional(Type.String({ description: "按摘要与原文内容模糊匹配（大小写不敏感）" })),
    full: Type.Optional(
      Type.Boolean({ description: "true 返回归档原文（分页）；缺省仅返回摘要与元数据" })
    ),
    offset: Type.Optional(Type.Number({ description: "原文分页起始条目（仅 full=true 时生效）" })),
    limit: Type.Optional(Type.Number({ description: "原文分页条数（仅 full=true 时，缺省 50，上限 200）" })),
  },
  { $id: "context_recall" }
);

export type ContextRecallParams = Static<typeof ContextRecallParamsSchema>;

/**
 * 模型自管上下文工具族全名集合（visibility 控制用）：
 * contextManagementMode=harness 时整族经 hideTools 对模型隐藏（沿用 finish_task 模式）。
 * P0（TASK-104）仅注册 context_status；archive / recall 随 CTX-B（TASK-105）落地注册。
 */
export const VuagentContextToolNames = [
  "context_status",
  "context_archive",
  "context_recall",
] as const;

export type VuagentContextToolName = (typeof VuagentContextToolNames)[number];

// ==========================================
// 13. tool_search（延迟加载工具按需激活）
// ==========================================
export const TOOL_SEARCH_TOOL_NAME = "tool_search";

export const ToolSearchParamsSchema = Type.Object(
  {
    query: Type.Optional(
      Type.String({ description: "按工具名或功能描述关键词模糊匹配并激活（与 names 可选其一或合用）" })
    ),
    names: Type.Optional(
      Type.Array(Type.String(), {
        description: "按精确工具名列表激活（来自系统提示词中的「可按需加载工具」目录）",
      })
    ),
    limit: Type.Optional(
      Type.Number({
        minimum: 1,
        maximum: 20,
        description: "最多激活返回的工具数量上限（缺省 10，上限 20）",
      })
    ),
  },
  { $id: "tool_search" }
);

export type ToolSearchParams = Static<typeof ToolSearchParamsSchema>;

// ==========================================
// 14. memory_save / memory_recall / memory_forget（工作区记忆，TASK-179）
// ==========================================
export const MEMORY_SAVE_TOOL_NAME = "memory_save";
export const MEMORY_RECALL_TOOL_NAME = "memory_recall";
export const MEMORY_FORGET_TOOL_NAME = "memory_forget";

/**
 * memory 工具族名单（对齐 VuagentContextToolNames 先例）：
 * 启停归属、工具页分组、面板门控等消费方同源引用本名单，勿在手抄副本上扩展——
 * 新增第四件 memory 工具时在此追加即可全链路生效。
 */
export const VuagentMemoryToolNames = [
  "memory_save",
  "memory_recall",
  "memory_forget",
] as const;

export type VuagentMemoryToolName = (typeof VuagentMemoryToolNames)[number];

export const MemorySaveParamsSchema = Type.Object(
  {
    title: Type.String({
      minLength: 4,
      maxLength: 200,
      description:
        "一句话事实（原子化：一条记忆只说一件事，禁止把多件事合并成一条）。" +
        "只存「学到且无法从代码推导」的事实——团队规范应建议用户写 AGENTS.md，可推导事实不要保存",
    }),
    detail: Type.Optional(
      Type.String({
        maxLength: 2000,
        description: "可选补充说明；大段内容不要放这里，改用 references 或文件",
      })
    ),
    category: Type.String({
      minLength: 1,
      maxLength: 20,
      description:
        "分类：环境（机器/工具限制）| 偏好（用户/项目习惯）| 项目（状态/决策过程）| 流程（操作经验）| 其他",
    }),
    supersedeId: Type.Optional(
      Type.String({
        description:
          "本条修正/取代的既有记忆 id（演进链；提供时旧条目退出召回）。修正旧说法时必填，避免同义堆积",
      })
    ),
  },
  { $id: "memory_save" }
);
export type MemorySaveParams = Static<typeof MemorySaveParamsSchema>;

export const MemoryRecallParamsSchema = Type.Object(
  {
    query: Type.String({
      minLength: 1,
      maxLength: 200,
      description: "检索关键词（标题/详情大小写不敏感子串匹配）",
    }),
    category: Type.Optional(Type.String({ description: "限定分类过滤（与系统提示摘要块中的分类一致）" })),
  },
  { $id: "memory_recall" }
);
export type MemoryRecallParams = Static<typeof MemoryRecallParamsSchema>;

export const MemoryForgetParamsSchema = Type.Object(
  {
    id: Type.String({
      description: "要遗忘的记忆 id（软删：用户可在记忆面板撤销恢复；不要遗忘本会话刚保存的条目）",
    }),
  },
  { $id: "memory_forget" }
);
export type MemoryForgetParams = Static<typeof MemoryForgetParamsSchema>;

// ==========================================
// 系统工具 Schema 汇总表
// ==========================================
export const VuagentSystemToolSchemas = {
  fs_read: FsReadParamsSchema,
  fs_write: FsWriteParamsSchema,
  fs_edit: FsEditParamsSchema,
  bash_run: BashRunParamsSchema,
  glob: GlobParamsSchema,
  grep: GrepParamsSchema,
  web_fetch: WebFetchParamsSchema,
  finish_task: FinishTaskParamsSchema,
  skill: SkillToolParamsSchema,
  context_status: ContextStatusParamsSchema,
  context_archive: ContextArchiveParamsSchema,
  context_recall: ContextRecallParamsSchema,
  tool_search: ToolSearchParamsSchema,
  memory_save: MemorySaveParamsSchema,
  memory_recall: MemoryRecallParamsSchema,
  memory_forget: MemoryForgetParamsSchema,
} as const;

export type VuagentSystemToolName = keyof typeof VuagentSystemToolSchemas;
