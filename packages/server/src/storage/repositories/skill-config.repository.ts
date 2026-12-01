import type { IStorageDriver } from "../drivers/base.driver.js";

const COLLECTION = "skill_configs";

/**
 * 技能配置实体（TASK-097 技能设置页）：运行时启停的持久化层。
 * 语义与 tool_configs 一致：缺记录 = 启用（默认全启）；
 * 与文件级 `disable-model-invocation`（作者声明）并存——任一为禁用即禁用。
 */
export interface SkillConfigEntity {
  /** 与 SkillSummary.name 一致，作为存储键 */
  name: string;
  enabled: boolean;
  updatedAt: number;
}

export class SkillConfigRepository {
  constructor(private driver: IStorageDriver) {}

  async get(name: string): Promise<SkillConfigEntity | null> {
    return this.driver.get<SkillConfigEntity>(COLLECTION, name);
  }

  async list(): Promise<SkillConfigEntity[]> {
    return this.driver.list<SkillConfigEntity>(COLLECTION);
  }

  /**
   * 被禁用的技能名集合：仅 enabled === false 的记录构成。
   * 未配置过（缺记录）与显式 enabled=true 的技能均视为启用；
   * 已删除技能的残留记录无害（目录里不出现即不可见）。
   */
  async disabledNames(): Promise<Set<string>> {
    const all = await this.list();
    return new Set(all.filter((c) => c.enabled === false).map((c) => c.name));
  }

  /** 设置启停（upsert）。禁用写记录；重新启用覆盖为 enabled=true（保留 updatedAt 审计痕迹）。 */
  async setEnabled(name: string, enabled: boolean): Promise<SkillConfigEntity> {
    const entity: SkillConfigEntity = { name, enabled, updatedAt: Date.now() };
    await this.driver.set(COLLECTION, name, entity);
    return entity;
  }
}
