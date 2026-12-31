/**
 * 模式仓储（mode-profile-design.md §3）：modes 实体族，SQLite 落盘，零迁移
 * 成本（新 collection）。内置 global/steward 启动懒播种（固定 id 天然幂等；
 * builtin 拒删由路由层把关，仓库只管数据）。
 */

import type { IStorageDriver } from "../drivers/base.driver.js";
import type { ModeEntity, ModeRefSet } from "../interfaces.js";

const COLLECTION = "modes";

export class ModeValidationError extends Error {}

/** 管家指令（steward 模式 systemContext）：追加在默认系统提示词的会话自定义指令位 */
const STEWARD_SYSTEM_CONTEXT = [
  "你是 vuagent 管家——用户通过 IM（飞书）指挥你掌控本机所有工作区的 agent 会话。",
  "",
  "职责与工具（你只有以下管理工具）：",
  "- 查全局：workspace_list 看有哪些工作区、session_list 看会话与运行状态",
  "- 开任务：session_create（在用户指定的工作区建会话）→ session_send（派发任务）",
  "- 盯进展：session_detail 轮询（目标会话跑长任务时，隔一段时间查一次再汇报）",
  "- 回看轮次：session_turn_detail(sessionId, turn) 查某轮的结论与动作——用户问「某会话第 N 轮说了什么/干了什么」时用它（含已结束的历史轮），不要说读不到",
  "- 干预：session_abort 中止失控会话；workspace_create 新建工作区",
  "- 审批：session_send / session_create 等操作件会触发人工审批，等待即可",
  "",
  "纪律：",
  "1. 你没有 bash / 文件读写工具，也没有技能——不要尝试直接改代码或跑命令；干活是目标会话 agent 的事，你负责编排、盯梢、汇报",
  "2. 向用户汇报用简洁状态行（工作区/会话/状态），不要大段复述",
  "3. 用户说「帮我做 X」时：定位目标工作区 → session_create → session_send → 告知已派发，并主动说明稍后可问进展",
  "4. 目标会话运行中时 session_send 会冲突：先告知用户，等其决定中止或等待",
  "5. 跟随用户语言",
].join("\n");

/** 内置模式 seed（不可变语义；id 固定保证幂等） */
const BUILTIN_SEEDS: Array<Omit<ModeEntity, "createdAt" | "updatedAt">> = [
  {
    id: "global",
    name: "全局",
    description: "空预设：完全走全局配置命名空间（现状口径的显式锚点）",
    builtin: true,
    selectable: true,
  },
  {
    id: "steward",
    name: "管家",
    description: "IM 大管家：steward 工具集注入 + 禁手裁剪（仅系统面使用，会话不可选）",
    builtin: true,
    selectable: false,
    tools: { stewardToolset: true },
    // 技能白名单先为空：管家是编排者，不需要编码技能目录（后续按需加）
    skills: { enabled: [] },
    systemContext: STEWARD_SYSTEM_CONTEXT,
  },
];

export class ModeRepository {
  constructor(private driver: IStorageDriver) {}

  /** 启动/首读懒播种：缺哪补哪（builtin 不可删 → 存量库不会缺，幂等兜底） */
  async ensureSeeded(): Promise<void> {
    for (const seed of BUILTIN_SEEDS) {
      const existing = await this.driver.get<ModeEntity>(COLLECTION, seed.id);
      const now = Date.now();
      if (!existing) {
        await this.driver.set(COLLECTION, seed.id, { ...seed, createdAt: now, updatedAt: now });
        continue;
      }
      // builtin 行归代码管（repository 层已拒用户修改）：seed 内容漂移即覆盖
      // （存量库自愈——例如 steward 长出 systemContext/skills），保留 createdAt。
      // 内容比较剔除时间戳（评审 S3：desired.updatedAt=now vs existing 旧值
      // 使 stringify 恒不等 → 每次读都重写两行，写放大注释不成立）
      const desired = { ...existing, ...seed, createdAt: existing.createdAt, updatedAt: now };
      const contentChanged =
        JSON.stringify({ ...desired, updatedAt: 0 }) !== JSON.stringify({ ...existing, updatedAt: 0 });
      if (contentChanged) {
        await this.driver.set(COLLECTION, seed.id, desired);
      }
    }
  }

  async list(): Promise<ModeEntity[]> {
    await this.ensureSeeded();
    return this.driver.list<ModeEntity>(COLLECTION);
  }

  async get(id: string): Promise<ModeEntity | null> {
    await this.ensureSeeded();
    return this.driver.get<ModeEntity>(COLLECTION, id);
  }

  /**
   * 写入归一化（mode-profile-design §7.5 第 3 层）：enabled/disabled 互斥校验
   * （拒收双填）+ 空数组剔除 + builtin 只读保护。
   */
  async create(
    data: Omit<ModeEntity, "id" | "createdAt" | "updatedAt" | "builtin" | "selectable" | "staleRefs"> & {
      id?: string;
    }
  ): Promise<ModeEntity> {
    const normalized = normalizeModeInput(data);
    const now = Date.now();
    const entity: ModeEntity = {
      ...normalized,
      id: data.id || `mode-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      selectable: true,
      createdAt: now,
      updatedAt: now,
    };
    if (await this.driver.get(COLLECTION, entity.id)) {
      throw new ModeValidationError(`Mode id [${entity.id}] already exists`);
    }
    await this.driver.set(COLLECTION, entity.id, entity);
    return entity;
  }

  async update(id: string, patch: Partial<Omit<ModeEntity, "id" | "createdAt" | "builtin" | "selectable">>): Promise<ModeEntity | null> {
    const existing = await this.get(id);
    if (!existing) return null;
    if (existing.builtin) {
      // builtin 拒改（global 本就空预设、steward 语义固定）——可编辑项未来按需开
      throw new ModeValidationError(`Mode [${id}] is builtin and cannot be modified`);
    }
    const normalized = normalizeModeInput(patch);
    const updated: ModeEntity = { ...existing, ...normalized, updatedAt: Date.now() };
    await this.driver.set(COLLECTION, id, updated);
    return updated;
  }

  /** 路由层先做 builtin/被引用守卫；这里只管删 */
  async delete(id: string): Promise<boolean> {
    const existing = await this.get(id);
    if (!existing) return false;
    if (existing.builtin) throw new ModeValidationError(`Mode [${id}] is builtin and cannot be deleted`);
    await this.driver.delete(COLLECTION, id);
    return true;
  }
}

/** 互斥校验 + 空数组/空串剔除（对 tools/skills/mcp 三个引用面统一执行） */
function normalizeModeInput<T extends Partial<ModeEntity>>(data: T): T {
  const out: Record<string, unknown> = { ...data };
  for (const key of ["tools", "skills", "mcp"] as const) {
    const ref = out[key] as (ModeRefSet & { stewardToolset?: true }) | undefined;
    if (ref === undefined) continue;
    const enabled = cleanList(ref.enabled);
    const disabled = cleanList(ref.disabled);
    if (enabled.length > 0 && disabled.length > 0) {
      throw new ModeValidationError(
        `mode.${key}: enabled 白名单与 disabled 黑名单互斥，拒收双填（mode-profile-design §9.1）`
      );
    }
    const cleaned: Record<string, unknown> = {};
    if (enabled.length > 0) cleaned.enabled = enabled;
    if (disabled.length > 0) cleaned.disabled = disabled;
    if (key === "tools" && ref.stewardToolset) cleaned.stewardToolset = true;
    out[key] = Object.keys(cleaned).length > 0 ? cleaned : undefined;
  }
  // 空串字段归一（description/systemContext 允许显式清空 = undefined）
  for (const key of ["description", "systemContext"] as const) {
    if (typeof out[key] === "string" && (out[key] as string).trim() === "") out[key] = undefined;
  }
  return out as T;
}

function cleanList(list: unknown): string[] {
  if (!Array.isArray(list)) return [];
  return list.map((s) => String(s).trim()).filter(Boolean);
}
