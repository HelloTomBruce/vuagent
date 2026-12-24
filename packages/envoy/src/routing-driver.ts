import type { IStorageDriver } from "@vuagent/server";

/**
 * 路由驱动（envoy-design.md §5.1 分库拍板的进程内落地）：
 * - 配置/档案类集合 → server 主库（只读语义；envoy 不写主库）；
 * - 其余全部（sessions/session_turns/session_checkpoints/cost_records/…）→ missions.db。
 *
 * 🔒 IMMUTABLE_DURING_MISSION：mission 运行期禁写配置中心（§8 安全地板的机械强制
 * ——不是约定，是存储层抛错）。其余主库集合允许写透：唯一现实写路径是
 * SettingsRepository 空库播种（首次 mission 触发 = 与 server 首跑同款幂等行为）。
 *
 * 能力下推：transaction / listByPrefix / aggregateCostRecords 的消费方
 * （checkpoint 原子落库、turn 行装配、成本聚合）全部在 missions 侧集合，
 * 统一转发 missionsDb——duck-type 检测在仓储层自动生效。
 */

/** 路由到 server 主库的集合（读一致；harness_config 额外禁写） */
const MAIN_DB_COLLECTIONS = new Set([
  "harness_config",
  "model_profiles",
  "providers",
  "settings_meta",
  "skill_configs",
  "tool_configs",
  "secrets",
]);

/** mission 运行期不可变集合（写即抛） */
const IMMUTABLE_DURING_MISSION = new Set(["harness_config"]);

function immutableError(collection: string): Error {
  return new Error(
    `envoy: mission 运行期禁止写配置集合 "${collection}"（envoy-design.md §8 安全地板机械强制）`
  );
}

export class RoutingStorageDriver implements IStorageDriver {
  constructor(
    private readonly mainDb: IStorageDriver,
    private readonly missionsDb: IStorageDriver
  ) {}

  private route(collection: string): IStorageDriver {
    return MAIN_DB_COLLECTIONS.has(collection) ? this.mainDb : this.missionsDb;
  }

  async get<T>(collection: string, id: string): Promise<T | null> {
    return this.route(collection).get<T>(collection, id);
  }

  async set<T>(collection: string, id: string, value: T): Promise<void> {
    if (IMMUTABLE_DURING_MISSION.has(collection)) throw immutableError(collection);
    return this.route(collection).set<T>(collection, id, value);
  }

  async delete(collection: string, id: string): Promise<boolean> {
    if (IMMUTABLE_DURING_MISSION.has(collection)) throw immutableError(collection);
    return this.route(collection).delete(collection, id);
  }

  async list<T>(collection: string, filter?: (item: T) => boolean): Promise<T[]> {
    return this.route(collection).list<T>(collection, filter);
  }

  async clear(collection?: string): Promise<void> {
    if (collection === undefined) {
      throw new Error("envoy: routing driver 不支持无集合 clear");
    }
    if (IMMUTABLE_DURING_MISSION.has(collection)) throw immutableError(collection);
    return this.route(collection).clear(collection);
  }

  /** 事务下推：事务消费方（checkpoint 行 + turn 元数据行）全在 missions 侧 */
  transaction<T>(fn: () => T | Promise<T>): Promise<T> {
    const support = this.missionsDb as unknown as { transaction?: TransactionLike };
    if (typeof support.transaction !== "function") return Promise.resolve(fn());
    // 方法调用语法保住 this 绑定与泛型推断（.call 会把 T 丢成 unknown）
    return support.transaction(fn);
  }

  /** 前缀行读取下推：消费方（session_turns / session_checkpoints）在 missions 侧 */
  listByPrefix<T>(collection: string, prefix: string): Promise<T[]> {
    const support = this.missionsDb as unknown as {
      listByPrefix?: (c: string, p: string) => Promise<T[]>;
    };
    if (typeof support.listByPrefix !== "function") {
      return this.missionsDb.list<T>(collection);
    }
    return support.listByPrefix(collection, prefix);
  }

  /** 成本聚合下推：cost_records 在 missions 侧 */
  aggregateCostRecords(query: unknown): Promise<unknown> {
    const support = this.missionsDb as unknown as {
      aggregateCostRecords?: (q: unknown) => Promise<unknown>;
    };
    if (typeof support.aggregateCostRecords !== "function") {
      return Promise.resolve([]);
    }
    return support.aggregateCostRecords.call(this.missionsDb, query);
  }
}

type TransactionLike = <T>(fn: () => T | Promise<T>) => Promise<T>;

/** 判定集合是否路由主库（测试用） */
export function isMainDbCollection(collection: string): boolean {
  return MAIN_DB_COLLECTIONS.has(collection);
}
