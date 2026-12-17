import path from "node:path";

/**
 * 轻量 .gitignore 解析与匹配（零第三方依赖）：
 * - 支持注释（#）、空行、转义（\# / \! / \ ）、* / ? / ** / [abc] 通配；
 * - 支持尾部 /（仅目录）、开头 / 或中间含 /（锚定 .gitignore 所在目录）、! 取反；
 * - 子目录 .gitignore 以规则链追加，后加载/后出现的规则优先（与 git 一致）。
 */

export interface GitignoreRule {
  /** .gitignore 所在目录（path.resolve 归一化） */
  baseDir: string;
  negated: boolean;
  dirOnly: boolean;
  regex: RegExp;
}

const escapeRegExp = (ch: string): string =>
  /[.+()|[\]{}^$\\]/.test(ch) ? `\\${ch}` : ch;

/** 将 gitignore glob 主体编译为正则源码（不含 ^ $ 锚点） */
function compileGlobSource(pattern: string): string {
  let out = "";
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (ch === "\\") {
      if (i + 1 < pattern.length) out += escapeRegExp(pattern[++i]);
      continue;
    }
    if (ch === "*") {
      if (pattern[i + 1] === "*") {
        const prev = i > 0 ? pattern[i - 1] : undefined;
        while (pattern[i + 1] === "*") i++;
        const next = pattern[i + 1];
        if (prev === undefined && next === "/") {
          // 开头 "**/"：匹配零或多层目录
          i++;
          out += "(?:.*/)?";
        } else if (prev === "/" && next === "/") {
          // 中间 "/**/"：前一个 / 已写入，吞掉后一个 /，匹配零或多层目录
          i++;
          out += "(?:.*/)?";
        } else {
          // 尾部 "/**"（前一个 / 已写入）或连续 **：匹配任意字符
          out += ".*";
        }
      } else {
        out += "[^/]*";
      }
      continue;
    }
    if (ch === "?") {
      out += "[^/]";
      continue;
    }
    if (ch === "[") {
      // fnmatch 语义：`]` 紧跟 `[` 或 `[^` 时是字面量成员（如 `[]]` 匹配 `]`、`[^]]` 匹配非 `]`）。
      // 找真正的闭合 `]`；找不到时按字面 `[` 处理——绝不让坏规则抛 SyntaxError 拖垮整个规则集。
      let i2 = i + 1;
      let cls = "";
      // fnmatch 取反前缀支持 ! 与 ^ 两种写法（git 文档：prefix ! or ^ negates）
      if (pattern[i2] === "!" || pattern[i2] === "^") {
        cls += "^";
        i2++;
      }
      if (pattern[i2] === "]") {
        cls += "\\]";
        i2++;
      }
      let closed = false;
      while (i2 < pattern.length) {
        const c2 = pattern[i2];
        if (c2 === "]") {
          closed = true;
          break;
        }
        cls += /[\\\]]/.test(c2) ? `\\${c2}` : c2;
        i2++;
      }
      if (closed && cls) {
        out += `[${cls}]`;
        i = i2;
        continue;
      }
      // 未闭合（如 `[a\]`）：`[` 按字面量处理
      out += "\\[";
      continue;
    }
    out += escapeRegExp(ch);
  }
  return out;
}

/** 解析单个 .gitignore 文件内容；IO 内容由调用方读取，本函数纯计算 */
export function parseGitignore(content: string, baseDir: string): GitignoreRule[] {
  const rules: GitignoreRule[] = [];
  for (const rawLine of content.split(/\r?\n/)) {
    // 去掉未转义的行尾空格；空行与注释跳过
    const line = rawLine.replace(/(?<!\\)\s+$/g, "");
    if (!line || line.startsWith("#")) continue;

    let pattern = line;
    let negated = false;
    if (pattern.startsWith("!")) {
      negated = true;
      pattern = pattern.slice(1);
    } else if (pattern.startsWith("\\!") || pattern.startsWith("\\#")) {
      pattern = pattern.slice(1);
    }

    let anchored = false;
    if (pattern.startsWith("/")) {
      anchored = true;
      pattern = pattern.slice(1);
    }

    let dirOnly = false;
    if (pattern.endsWith("/") && !pattern.endsWith("\\/")) {
      dirOnly = true;
      pattern = pattern.slice(0, -1);
    }
    if (!pattern) continue;

    // 含 /（除尾部已剥离的目录斜杠）或以 / 开头 → 锚定到该 .gitignore 所在目录；
    // 否则匹配该目录下任意深度的同名文件/目录
    if (pattern.includes("/")) anchored = true;
    let regex: RegExp;
    try {
      regex = new RegExp(anchored ? `^${compileGlobSource(pattern)}$` : `^(?:.*/)?${compileGlobSource(pattern)}$`);
    } catch (err) {
      // git 本身接受的规则编译失败（理论上方括号修复后不可达）：跳过该条，
      // 绝不因单条坏规则静默丢弃整个 .gitignore 的其余规则
      console.warn(`[gitignore] 无法编译规则 "${line}"，已跳过:`, err instanceof Error ? err.message : err);
      continue;
    }
    rules.push({ baseDir: path.resolve(baseDir), negated, dirOnly, regex });
  }
  return rules;
}

/** 判断绝对路径是否被规则链忽略（按顺序求值，! 取反可重新包含；目录被剪枝后不深入） */
export function isGitignored(
  absPath: string,
  isDir: boolean,
  rules: readonly GitignoreRule[]
): boolean {
  let ignored = false;
  for (const rule of rules) {
    if (rule.dirOnly && !isDir) continue;
    const rel = path.relative(rule.baseDir, absPath).split(path.sep).join("/");
    if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) continue;
    if (rule.regex.test(rel)) ignored = !rule.negated;
  }
  return ignored;
}
