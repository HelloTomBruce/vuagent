import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";

/**
 * 技能注册中心（TASK-095）：分层发现 + 按需加载。
 *
 * 对齐 DSH `ctx.skills` / Claude Code Skills：知识打包成 SKILL.md（frontmatter 含
 * description），会话目录只注入 name+description，正文经 skill 工具按需加载——
 * 避免把全部技能正文塞进每轮上下文。
 *
 * 分层（rank：project > user > bundled，同名前者胜出；对齐 DSH 的 dsh/agents 双根）：
 * - project：<workspaceRoot>/.vuagent/skills > <workspaceRoot>/.agents/skills
 *   （后者是跨 agent 生态的通用约定，技能互通零成本）
 * - user：VUAGENT_USER_SKILLS_DIR（显式唯一根，评审 F2 部署/测试旋钮）>
 *   ~/.vuagent/skills > ~/.agents/skills（生态互通，低优先级）
 * - bundled：构造时注入（P0 可选）
 *
 * 性能（评审 C2）：目录快照按「候选文件路径+mtimeMs+size」签名缓存——list() 命中
 * 即零文件读取；文件编辑必然推 mtime，签名失配自动重扫。get() 每次现读正文
 * （对齐 DSH「不缓存完整定义」）。
 *
 * 禁用语义（两层并存，任一为禁用即禁用）：
 * - 文件级：SKILL.md frontmatter `disable-model-invocation: true`（作者声明）；
 *   遮蔽语义——该名字在本层被「认领且关闭」，目录不出现、get 不穿透到下层同名（评审 N2）。
 * - 运行时：setDisabledNames 注入的持久化禁用名单（TASK-097 设置页开关），
 *   按名字全局生效（不分层），list() 过滤、get() 拒绝。
 *
 * 设置页视图：catalog(workspaceRoot) 返回含文件级禁用标记的合并目录
 * （运行时禁用由路由层与仓储合并，注册中心不感知持久化）。
 */

/** 技能名 kebab-case（与 protocol SkillToolParamsSchema 的 pattern 同源） */
const SKILL_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** 目录注入的 description 截断上限（对齐 DSH catalogDescriptionMaxLength 语义） */
const DESCRIPTION_MAX_LENGTH = 500;

/** 目录快照缓存条目上限（超限整体清空重扫；本地单用户形态工作区数量有限） */
const CATALOG_CACHE_MAX_ENTRIES = 64;

export type SkillSource = "project" | "user" | "bundled";

export interface SkillSummary {
  name: string;
  description: string;
  source: SkillSource;
}

/** 设置页目录条目（TASK-097）：文件级禁用带标记返回，运行时禁用由路由层合并 */
export interface SkillCatalogEntry {
  name: string;
  description: string;
  source: SkillSource;
  /** SKILL.md frontmatter `disable-model-invocation: true`（作者声明，UI 锁定态展示） */
  fileDisabled: boolean;
}

export interface SkillRegistryOptions {
  /**
   * 显式用户级技能根目录（唯一根，覆盖默认双根 ~/.vuagent/skills 与 ~/.agents/skills）。
   * 测试隔离与部署旋钮双语义：设置后不再扫描生态目录。
   */
  userSkillsDir?: string;
  /** 内置技能根目录（P0 可选） */
  bundledSkillsDir?: string;
}

interface ParsedFrontmatter {
  data: Record<string, string>;
  body: string;
}

/**
 * 极简 frontmatter 解析：`---` 包裹的 `key: value` 行。
 * 不引入 YAML 库——P0 只解析 description（字符串）/ whenToUse（可选）/
 * disable-model-invocation（布尔，true 跳过）三个平铺键。
 */
function parseFrontmatter(content: string): ParsedFrontmatter {
  const m = content.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!m) return { data: {}, body: content };
  const data: Record<string, string> = {};
  for (const line of m[1].split(/\r?\n/)) {
    const idx = line.indexOf(":");
    if (idx < 0) continue;
    const key = line.slice(0, idx).trim();
    const value = line.slice(idx + 1).trim();
    if (key) data[key] = value;
  }
  return { data, body: m[2] };
}

/** 按 rank 顺序返回分层根目录（先 project 后 user 后 bundled，同名前者胜出） */
interface SkillRoot {
  source: SkillSource;
  dir: string;
}

/** 目录扫描候选：一个可解析为技能的文件（含身份签名所需的 stat 元数据） */
interface SkillCandidate {
  name: string;
  filePath: string;
  /** 目录包形态（<name>/SKILL.md）；false = 平铺 <name>.md——同名裁决时目录包优先（与 get 一致） */
  pkg: boolean;
  mtimeMs: number;
  size: number;
}

/** 评审 N2：get() 读取三态——正文 / 该层已声明但被禁用（遮蔽下层）/ 未找到（继续下层） */
type SkillBodyResult = string | "disabled" | undefined;

async function statOrNull(p: string): Promise<{ mtimeMs: number; size: number } | null> {
  try {
    const st = await fs.stat(p);
    return { mtimeMs: st.mtimeMs, size: st.size };
  } catch {
    return null;
  }
}

export class SkillRegistry {
  /** 显式用户级根（构造参数 / VUAGENT_USER_SKILLS_DIR）；缺省扫默认双根（见 roots） */
  private readonly userSkillsDir: string | undefined;
  private readonly bundledSkillsDir?: string;
  /** 目录快照缓存（key=根目录绝对路径）：签名命中即零文件读取（评审 C2） */
  private readonly catalogCache = new Map<
    string,
    { signature: string; entries: SkillCatalogEntry[] }
  >();
  /** 运行时禁用名单（TASK-097 设置页）：按名字全局生效，setDisabledNames 全量替换 */
  private readonly runtimeDisabled = new Set<string>();

  constructor(options: SkillRegistryOptions = {}) {
    // 显式覆盖 = 唯一用户级根（测试隔离：vitest.setup 指到空目录时不泄入生态目录）
    this.userSkillsDir = options.userSkillsDir ?? process.env.VUAGENT_USER_SKILLS_DIR;
    this.bundledSkillsDir = options.bundledSkillsDir;
  }

  /** 全量替换运行时禁用名单（boot 加载持久化 + PATCH 路由重算后注入） */
  setDisabledNames(names: Iterable<string>): void {
    this.runtimeDisabled.clear();
    for (const name of names) this.runtimeDisabled.add(name);
  }

  private roots(workspaceRoot: string | null): SkillRoot[] {
    const roots: SkillRoot[] = [];
    // 评审 R3：workspaceRoot=null = 显式全局层——跳过 project 根（空串 join 会产出
    // 相对路径，按进程 CWD 解析，把服务进程工作目录下的技能误标为 project 层）
    if (workspaceRoot !== null) {
      roots.push(
        { source: "project", dir: path.join(workspaceRoot, ".vuagent", "skills") },
        { source: "project", dir: path.join(workspaceRoot, ".agents", "skills") }
      );
    }
    if (this.userSkillsDir) {
      // 显式指定 = 唯一用户级根（env/构造参数/测试隔离语义）
      roots.push({ source: "user", dir: this.userSkillsDir });
    } else {
      // user 层双根：vuagent 专属根（优先）+ .agents 生态根
      roots.push(
        { source: "user", dir: path.join(os.homedir(), ".vuagent", "skills") },
        { source: "user", dir: path.join(os.homedir(), ".agents", "skills") }
      );
    }
    if (this.bundledSkillsDir) roots.push({ source: "bundled", dir: this.bundledSkillsDir });
    return roots;
  }

  /**
   * 模型可见目录：只注入 name+description，且排除两级禁用
   * （文件级遮蔽 + 运行时禁用名单）。
   * 分层裁决（单遍、按层序，评审「重复过滤」）：每个名字由**最高优先层**一次裁决——
   * 该层启用即认领（更低层同名不再出现），该层禁用即关闭（遮蔽更低层同名）；
   * 低优先层的禁用**不**回溯遮蔽高优先层已认领的技能。
   * 层内同名重复（目录包 + 平铺并存）按确定性序裁决（目录包优先，与 get 一致）。
   * 输出按名排序（对齐 DSH sorted catalog）。
   * 快照按（路径+mtime+size）签名缓存：签名未变的目录零文件读取（评审 C2）。
   */
  async list(workspaceRoot: string): Promise<SkillSummary[]> {
    const byName = new Map<string, SkillSummary>();
    const shadowed = new Set<string>();
    for (const root of this.roots(workspaceRoot)) {
      const { entries } = await this.catalogSnapshot(root.dir, root.source);
      for (const entry of entries) {
        // 同名已被更高层（或本层更优先候选）裁决：认领过或关闭过 → 跳过
        if (byName.has(entry.name) || shadowed.has(entry.name)) continue;
        if (entry.fileDisabled) {
          shadowed.add(entry.name);
        } else {
          byName.set(entry.name, {
            name: entry.name,
            description: entry.description,
            source: entry.source,
          });
        }
      }
    }
    return Array.from(byName.values())
      .filter((s) => !this.runtimeDisabled.has(s.name))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  /**
   * 设置页目录（TASK-097）：含文件级禁用条目的合并视图（同名取最近层，
   * 被遮蔽的下层条目不重复出现）。运行时禁用不在此裁剪——路由层与仓储合并出 enabled。
   * workspaceRoot=null = 显式全局层（仅 user/bundled；评审 R3——不解析相对 project 根）。
   */
  async catalog(workspaceRoot: string | null): Promise<SkillCatalogEntry[]> {
    const byName = new Map<string, SkillCatalogEntry>();
    for (const root of this.roots(workspaceRoot)) {
      const { entries } = await this.catalogSnapshot(root.dir, root.source);
      for (const entry of entries) {
        if (!byName.has(entry.name)) byName.set(entry.name, entry);
      }
    }
    return Array.from(byName.values()).sort((a, b) => a.name.localeCompare(b.name));
  }

  /**
   * 按名加载完整正文（每次现读，不缓存——对齐 DSH"不缓存完整定义"）。
   * 返回 frontmatter 剥离后的 Markdown 正文；未知技能或运行时禁用返回 undefined。
   * 遮蔽语义（评审 N2）：某层技能被 disable-model-invocation 显式禁用时立即返回
   * undefined——禁用是"该名字在本层被认领且关闭"，不穿透到更低层同名技能。
   */
  async get(name: string, workspaceRoot: string): Promise<string | undefined> {
    if (this.runtimeDisabled.has(name)) return undefined; // 运行时禁用（TASK-097）
    for (const root of this.roots(workspaceRoot)) {
      const body = await this.readSkill(root.dir, name);
      if (body === "disabled") return undefined;
      if (typeof body === "string") return body;
    }
    return undefined;
  }

  /** 扫描一层目录候选：平铺 <name>.md 与目录包 <name>/SKILL.md（含 stat 身份） */
  private async readCandidates(dir: string): Promise<SkillCandidate[]> {
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return []; // 根目录不存在，忽略
    }
    const candidates: SkillCandidate[] = [];
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (!SKILL_NAME_PATTERN.test(entry.name)) continue;
        const filePath = path.join(dir, entry.name, "SKILL.md");
        const st = await statOrNull(filePath);
        if (st) candidates.push({ name: entry.name, filePath, pkg: true, ...st });
      } else if (entry.isFile() && entry.name.endsWith(".md")) {
        const name = entry.name.slice(0, -3);
        if (!SKILL_NAME_PATTERN.test(name)) continue;
        const filePath = path.join(dir, entry.name);
        const st = await statOrNull(filePath);
        if (st) candidates.push({ name, filePath, pkg: false, ...st });
      }
    }
    // 确定性裁决序（评审「重复过滤」）：按名分组、组内目录包优先——消除 readdir
    // 平台差异，保证 list()/catalog() 展示的条目与 get() 实际加载的正文同源
    candidates.sort((a, b) => {
      if (a.name !== b.name) return a.name.localeCompare(b.name);
      if (a.pkg !== b.pkg) return a.pkg ? -1 : 1;
      return a.filePath.localeCompare(b.filePath);
    });
    return candidates;
  }

  /** 目录快照（缓存）：签名 = 候选（路径+mtime+size）序列；失配即重扫并回填 */
  private async catalogSnapshot(dir: string, source: SkillSource) {
    const candidates = await this.readCandidates(dir);
    const signature = JSON.stringify(candidates.map((c) => [c.filePath, c.mtimeMs, c.size]));
    const cached = this.catalogCache.get(dir);
    if (cached && cached.signature === signature) return cached;

    const entries: SkillCatalogEntry[] = [];
    for (const candidate of candidates) {
      const entry = await this.readEntry(candidate.filePath, candidate.name, source);
      if (entry) entries.push(entry);
    }
    const snapshot = { signature, entries };
    if (this.catalogCache.size >= CATALOG_CACHE_MAX_ENTRIES) this.catalogCache.clear();
    this.catalogCache.set(dir, snapshot);
    return snapshot;
  }

  /**
   * 读单个技能文件的元数据。文件级禁用（disable-model-invocation）的条目
   * 照常返回（带 fileDisabled 标记）——设置页锁定态展示需要它；
   * 缺 description 或不可读的条目跳过（description 必填规则不变）。
   */
  private async readEntry(
    filePath: string,
    name: string,
    source: SkillSource
  ): Promise<SkillCatalogEntry | undefined> {
    let content: string;
    try {
      content = await fs.readFile(filePath, "utf-8");
    } catch {
      return undefined; // 文件不存在/不可读，跳过
    }
    const { data } = parseFrontmatter(content);
    const fileDisabled = data["disable-model-invocation"] === "true";
    const rawDescription = data.description?.trim();
    if (!fileDisabled && !rawDescription) return undefined; // description 必填（非禁用条目）
    const description =
      rawDescription && rawDescription.length > DESCRIPTION_MAX_LENGTH
        ? rawDescription.slice(0, DESCRIPTION_MAX_LENGTH)
        : (rawDescription ?? "");
    return { name, description, source, fileDisabled };
  }

  /** 按名读正文（目录包优先于平铺，对齐 readCandidates 发现顺序）；禁用返回 sentinel */
  private async readSkill(dir: string, name: string): Promise<SkillBodyResult> {
    const candidates = [
      path.join(dir, name, "SKILL.md"), // 目录包
      path.join(dir, `${name}.md`), // 平铺
    ];
    for (const filePath of candidates) {
      let content: string;
      try {
        content = await fs.readFile(filePath, "utf-8");
      } catch {
        continue;
      }
      const { data, body } = parseFrontmatter(content);
      if (data["disable-model-invocation"] === "true") return "disabled";
      return body;
    }
    return undefined;
  }
}
