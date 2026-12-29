import { randomUUID } from "node:crypto";
import type { IStorageDriver } from "../drivers/base.driver.js";

const COLLECTION = "memory_items";

/** title 的硬上限（工具 schema 已限 200，仓储侧兜底同值） */
const TITLE_MAX_CHARS = 200;

/** P0 模型自主写入的固定置信度（P1 后台 consolidate 起用分级置信度） */
export const MEMORY_CONFIDENCE_MANUAL = 80;

/**
 * 仓储层类型化错误（TASK-180 路由面映射）：400 校验 / 404 不存在 / 409 状态冲突。
 * 消息文本是模型/面板可读的行为指引，与状态码各司其职——改动文案需同步
 * memory.repository.test / memory-tools.test 的正则断言。
 */
export class MemoryRepoError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409 = 400
  ) {
    super(message);
    this.name = "MemoryRepoError";
  }
}

export type MemoryItemStatus = "active" | "paused" | "archived";

/**
 * 工作区记忆条目（workspace-memory-design.md §5.2）。
 * 生成态、per-workspace 作用域；一条记忆只说一件事（原子化），
 * 演进走 supersede 链（旧条目被取代后退出 digest 与检索，不删除）。
 */
export interface MemoryItemEntity {
  /** randomUUID，存储键 */
  id: string;
  /** 作用域键（拍板结论 1：workspaceRoot，字符串自足；换路径视为新作用域） */
  workspaceRoot: string;
  /** 一句话事实（原子化：一条只说一件事） */
  title: string;
  /** 可选补充说明；大段内容不放这里（用 references 或文件） */
  detail?: string;
  /** 分类：环境 | 偏好 | 项目 | 流程 | 其他（模型自填，仓储不枚举强约束） */
  category: string;
  status: MemoryItemStatus;
  confidence: number;
  /** 溯源：写入时的会话 id（ToolExecutionContext.sessionId） */
  sourceSessionId?: string;
  createdAt: number;
  updatedAt: number;
  /** 保鲜依据：digest 注入或 recall 命中时刷新；缺省回退 createdAt 计龄 */
  lastUsedAt?: number;
  /** 被哪条记忆取代（演进链；非空即退出召回） */
  supersededById?: string;
}

export interface MemorySaveInput {
  workspaceRoot: string;
  title: string;
  detail?: string;
  category: string;
  sourceSessionId?: string;
  /** 本条修正/取代的既有记忆 id；目标必须存在且未归档 */
  supersedeId?: string;
}

export interface MemoryPatchInput {
  title?: string;
  detail?: string;
  category?: string;
}

export interface MemoryDigestOptions {
  /** 摘要块字符限额（config memory.digestMaxChars），超限截断 */
  maxChars?: number;
  /** 保鲜期天数（config memory.ttlDays）；0 = 永不过期 */
  ttlDays?: number;
  /** 计龄/刷新基准时钟（测试注入用），缺省 Date.now() */
  now?: number;
  /**
   * 是否刷新命中条目的 lastUsedAt。agent-loop 注入路径为 true（模型真实消费）；
   * context-inspector 等展示路径传 false——「看仪表」不应算「用了记忆」。
   */
  touch?: boolean;
}

export interface MemoryDigestResult {
  /** 条目行文本（`- [分类] 标题`）+ 截断提示行，供 system-prompt 块模板拼接 */
  text: string;
  /** 进入本次摘要的条目 id（touch=true 时已刷新 lastUsedAt） */
  matched: string[];
  /** 因限额未展示的条数 */
  truncated: number;
}

export interface MemorySearchOptions {
  category?: string;
  /** 单次返回上限（config memory.recallTopK） */
  topK?: number;
  now?: number;
}

/** digest/search 的召回资格：active、未被取代、未过保鲜期（age 基准 lastUsedAt ?? createdAt） */
function isRecallable(item: MemoryItemEntity, ttlDays: number, now: number): boolean {
  if (item.status !== "active") return false;
  if (item.supersededById) return false;
  if (ttlDays > 0) {
    const ageRef = item.lastUsedAt ?? item.createdAt;
    if (now - ageRef > ttlDays * 86_400_000) return false;
  }
  return true;
}

/** 标题归一化：去全部空白 + 小写——「精确 + 去空白」查重口径（设计 §5.2） */
function normalizeTitle(title: string): string {
  return title.replace(/\s+/g, "").toLowerCase();
}

/**
 * 工作区记忆仓储（TASK-178）。
 * K-V collection 口径：list + 内存过滤（base.driver 回落语义，量级预期数百条，
 * SQLite 下推优化后置）；全部读写经 IStorageDriver，memory/sqlite 双驱动可互换。
 */
export class MemoryRepository {
  constructor(private driver: IStorageDriver) {}

  async get(id: string): Promise<MemoryItemEntity | null> {
    return this.driver.get<MemoryItemEntity>(COLLECTION, id);
  }

  /** 工作区记忆清单（缺省不含 archived；面板撤销托盘由前端持有，服务端不留 archive 列表） */
  async listByWorkspace(
    workspaceRoot: string,
    opts?: { includeArchived?: boolean }
  ): Promise<MemoryItemEntity[]> {
    const all = await this.driver.list<MemoryItemEntity>(COLLECTION, (m) => {
      if (m.workspaceRoot !== workspaceRoot) return false;
      return opts?.includeArchived ? true : m.status !== "archived";
    });
    return all.sort((a, b) => (b.lastUsedAt ?? b.createdAt) - (a.lastUsedAt ?? a.createdAt));
  }

  /**
   * 保存新记忆。查重：同工作区内归一化标题命中（精确/去空白）即拒绝——
   * 抛错信息携带既有 id 与 supersedeId 指引（调用方转错误信封，不静默改写）。
   * supersedeId 提供时目标旧条目标记 supersededById（演进链，退出召回）。
   */
  async save(input: MemorySaveInput): Promise<MemoryItemEntity> {
    const title = (input.title ?? "").trim();
    const workspaceRoot = (input.workspaceRoot ?? "").trim();
    const category = (input.category ?? "").trim();
    if (!workspaceRoot) throw new MemoryRepoError("memory save：workspaceRoot 不能为空", 400);
    if (!title) throw new MemoryRepoError("memory save：title 不能为空", 400);
    if (title.length > TITLE_MAX_CHARS) {
      throw new MemoryRepoError(
        `memory save：title 超限（${title.length} > ${TITLE_MAX_CHARS} 字符）`,
        400
      );
    }
    if (!category) throw new MemoryRepoError("memory save：category 不能为空", 400);

    const now = Date.now();
    const existing = await this.driver.list<MemoryItemEntity>(COLLECTION, (m) => {
      if (m.workspaceRoot !== workspaceRoot) return false;
      if (m.status === "archived") return false;
      if (input.supersedeId && m.id === input.supersedeId) return false; // 取代目标豁免自身查重
      return normalizeTitle(m.title) === normalizeTitle(title);
    });
    if (existing.length > 0) {
      const hit = existing[0];
      throw new MemoryRepoError(
        `已存在同义记忆（id=${hit.id}）：${hit.title}；如需修正请改用 supersedeId 演进，不要重复保存`,
        409
      );
    }

    let supersedeTarget: MemoryItemEntity | null = null;
    if (input.supersedeId) {
      supersedeTarget = await this.get(input.supersedeId);
      if (!supersedeTarget) {
        throw new MemoryRepoError(`supersedeId 不存在：${input.supersedeId}`, 404);
      }
      if (supersedeTarget.workspaceRoot !== workspaceRoot) {
        throw new MemoryRepoError(`supersedeId 跨工作区：${input.supersedeId} 属于其他工作区`, 409);
      }
      if (supersedeTarget.status === "archived") {
        throw new MemoryRepoError(`supersedeId 已归档，不可被取代：${input.supersedeId}`, 409);
      }
    }

    const entity: MemoryItemEntity = {
      id: randomUUID(),
      workspaceRoot,
      title,
      ...(input.detail?.trim() ? { detail: input.detail.trim() } : {}),
      category,
      status: "active",
      confidence: MEMORY_CONFIDENCE_MANUAL,
      ...(input.sourceSessionId ? { sourceSessionId: input.sourceSessionId } : {}),
      createdAt: now,
      updatedAt: now,
    };
    await this.driver.set(COLLECTION, entity.id, entity);

    if (supersedeTarget) {
      supersedeTarget.supersededById = entity.id;
      supersedeTarget.updatedAt = now;
      await this.driver.set(COLLECTION, supersedeTarget.id, supersedeTarget);
    }
    return entity;
  }

  /** 面板编辑（title/detail/category）；title 变更需过查重（排除自身）；updatedAt 审计刷新 */
  async replace(id: string, patch: MemoryPatchInput): Promise<MemoryItemEntity> {
    const item = await this.get(id);
    if (!item) throw new MemoryRepoError(`memory 不存在：${id}`, 404);

    const next: MemoryItemEntity = { ...item };
    let changed = false;
    if (patch.title !== undefined) {
      const title = patch.title.trim();
      if (!title) throw new MemoryRepoError("memory replace：title 不能为空", 400);
      if (title.length > TITLE_MAX_CHARS) {
        throw new MemoryRepoError(
          `memory replace：title 超限（${title.length} > ${TITLE_MAX_CHARS} 字符）`,
          400
        );
      }
      if (normalizeTitle(title) !== normalizeTitle(item.title)) {
        const conflicts = await this.driver.list<MemoryItemEntity>(COLLECTION, (m) => {
          if (m.id === id) return false;
          if (m.workspaceRoot !== item.workspaceRoot) return false;
          if (m.status === "archived") return false;
          return normalizeTitle(m.title) === normalizeTitle(title);
        });
        if (conflicts.length > 0) {
          throw new MemoryRepoError(
            `已存在同义记忆（id=${conflicts[0].id}）：${conflicts[0].title}`,
            409
          );
        }
      }
      next.title = title;
      changed = true;
    }
    if (patch.detail !== undefined) {
      const detail = patch.detail.trim();
      if (detail) next.detail = detail;
      else delete next.detail;
      changed = true;
    }
    if (patch.category !== undefined) {
      const category = patch.category.trim();
      if (!category) throw new MemoryRepoError("memory replace：category 不能为空", 400);
      next.category = category;
      changed = true;
    }
    if (!changed) return item;

    next.updatedAt = Date.now();
    await this.driver.set(COLLECTION, id, next);
    return next;
  }

  /** 面板暂停/恢复（paused 不进 digest、不被检索，可随时恢复；archived 不可暂停） */
  async setPaused(id: string, paused: boolean): Promise<MemoryItemEntity> {
    const item = await this.get(id);
    if (!item) throw new MemoryRepoError(`memory 不存在：${id}`, 404);
    if (item.status === "archived") {
      throw new MemoryRepoError(`memory 已遗忘（archived），不可暂停：${id}`, 409);
    }
    const nextStatus: MemoryItemStatus = paused ? "paused" : "active";
    if (item.status === nextStatus) return item;
    const next: MemoryItemEntity = { ...item, status: nextStatus, updatedAt: Date.now() };
    await this.driver.set(COLLECTION, id, next);
    return next;
  }

  /** 遗忘（软删：面板撤销托盘窗口内可 restore；幂等于已归档条目） */
  async forget(id: string): Promise<MemoryItemEntity> {
    const item = await this.get(id);
    if (!item) throw new MemoryRepoError(`memory 不存在：${id}`, 404);
    if (item.status === "archived") return item;
    const next: MemoryItemEntity = { ...item, status: "archived", updatedAt: Date.now() };
    await this.driver.set(COLLECTION, id, next);
    return next;
  }

  /** 撤销遗忘（仅 archived → active；paused 的恢复走 setPaused(false)） */
  async restore(id: string): Promise<MemoryItemEntity> {
    const item = await this.get(id);
    if (!item) throw new MemoryRepoError(`memory 不存在：${id}`, 404);
    if (item.status !== "archived") {
      throw new MemoryRepoError(`memory 未被遗忘（status=${item.status}），无需恢复：${id}`, 409);
    }
    const next: MemoryItemEntity = { ...item, status: "active", updatedAt: Date.now() };
    await this.driver.set(COLLECTION, id, next);
    return next;
  }

  /**
   * 会话启动摘要（设计 §5.2 activeDigest）：召回资格过滤 → 最近使用优先排序
   * （lastUsedAt ?? createdAt desc，id 升序破平）→ 限额截断。
   * text 尾行带截断提示（提示模型可 memory_recall 检索全文）；
   * touch=true 时刷新命中条目 lastUsedAt（注入即消费；展示路径传 false）。
   */
  async activeDigest(
    workspaceRoot: string,
    opts?: MemoryDigestOptions
  ): Promise<MemoryDigestResult> {
    const maxChars = opts?.maxChars ?? 1200;
    const ttlDays = opts?.ttlDays ?? 0;
    const now = opts?.now ?? Date.now();

    const eligible = (await this.listByWorkspace(workspaceRoot)).filter((m) =>
      isRecallable(m, ttlDays, now)
    );
    eligible.sort((a, b) => {
      const delta = (b.lastUsedAt ?? b.createdAt) - (a.lastUsedAt ?? a.createdAt);
      return delta !== 0 ? delta : a.id.localeCompare(b.id);
    });

    const lines: string[] = [];
    const matched: string[] = [];
    let used = 0;
    for (const item of eligible) {
      const line = `- [${item.category}] ${item.title}`;
      if (used + line.length + 1 > maxChars) break;
      lines.push(line);
      matched.push(item.id);
      used += line.length + 1;
    }

    // 尾行提示计入限额：连提示一起收敛，产出文本总量 ≤ maxChars；
    // 极小预算下（连一行 + 提示都放不下）保留提示行作为下限——让模型知道仍有存货可 recall。
    // 注意初始逐行累加不含提示，因此「截断 1 条」场景需提示后二次收敛（见下方 pop 循环）
    const hintOf = (n: number): string =>
      n > 0 ? `\n（另有 ${n} 条未展示，可用 memory_recall 按关键词检索全文）` : "";
    let truncated = eligible.length - matched.length;
    let text = lines.join("\n") + hintOf(truncated);
    while (matched.length > 0 && text.length > maxChars) {
      lines.pop();
      matched.pop();
      truncated = eligible.length - matched.length;
      text = lines.join("\n") + hintOf(truncated);
    }
    if (matched.length === 0 && truncated > 0) text = text.replace(/^\n/, "");

    if (opts?.touch !== false && matched.length > 0) {
      await this.touchMany(workspaceRoot, matched, now);
    }
    return { text, matched, truncated };
  }

  /**
   * 按需检索（memory_recall）：title/detail 大小写不敏感子串匹配 + 可选分类过滤，
   * 最近使用优先，topK 截断；命中即刷新 lastUsedAt（检索即消费）。
   */
  async search(
    workspaceRoot: string,
    query: string,
    opts?: MemorySearchOptions
  ): Promise<MemoryItemEntity[]> {
    const topK = opts?.topK ?? 5;
    const now = opts?.now ?? Date.now();
    const needle = query.trim().toLowerCase();
    if (!needle) return [];

    const hits = (await this.listByWorkspace(workspaceRoot))
      .filter((m) => isRecallable(m, 0, now)) // 检索不做 TTL 过滤——明确来找的旧经验也给
      .filter((m) => (opts?.category ? m.category === opts.category : true))
      .filter(
        (m) =>
          m.title.toLowerCase().includes(needle) ||
          (m.detail ?? "").toLowerCase().includes(needle)
      )
      .sort((a, b) => {
        const delta = (b.lastUsedAt ?? b.createdAt) - (a.lastUsedAt ?? a.createdAt);
        return delta !== 0 ? delta : a.id.localeCompare(b.id);
      })
      .slice(0, topK);

    if (hits.length > 0) {
      await this.touchMany(
        workspaceRoot,
        hits.map((m) => m.id),
        now
      );
    }
    return hits;
  }

  /** 批量刷新 lastUsedAt（digest 注入 / recall 命中的消费痕迹；只动 active 条目） */
  async touchMany(workspaceRoot: string, ids: string[], now?: number): Promise<void> {
    if (ids.length === 0) return;
    const stamp = now ?? Date.now();
    const idSet = new Set(ids);
    const items = await this.driver.list<MemoryItemEntity>(COLLECTION, (m) => {
      if (m.workspaceRoot !== workspaceRoot) return false;
      if (!idSet.has(m.id)) return false;
      if (m.status !== "active") return false;
      return true;
    });
    for (const item of items) {
      await this.driver.set(COLLECTION, item.id, {
        ...item,
        lastUsedAt: stamp,
      });
    }
  }
}
