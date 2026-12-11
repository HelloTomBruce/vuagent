import { describe, expect, it } from "vitest";
import { resolveServerCopy, defaultServerCopy } from "../src/locale/index.js";

/** 探针键：zh 与 en 值不同、无占位符（协议版本不兼容 vs Protocol version mismatch） */
const KEY = "s.server.payloadTooLarge1MB";

function pick(acceptLanguage?: string | null): "zh" | "en" {
  const out = resolveServerCopy(acceptLanguage)(KEY);
  if (out === serverEnValue) return "en";
  if (out === serverZhValue) return "zh";
  throw new Error(`unexpected copy: ${out}`);
}

const serverEnValue = "Request body too large (1 MB limit)";
const serverZhValue = "请求体过大（上限 1MB）";

describe("resolveServerCopy 语言协商（i18n Phase 3）", () => {
  it("缺省 / null / 不可识别 → zh", () => {
    expect(pick(undefined)).toBe("zh");
    expect(pick(null)).toBe("zh");
    expect(pick("")).toBe("zh");
    expect(pick("fr-FR,de;q=0.9")).toBe("zh");
    expect(pick("garbage-header")).toBe("zh");
  });

  it("单标签前缀匹配", () => {
    expect(pick("zh-CN")).toBe("zh");
    expect(pick("zh")).toBe("zh");
    expect(pick("en-US")).toBe("en");
    expect(pick("en")).toBe("en");
    expect(pick("EN-GB")).toBe("en"); // 大小写不敏感
  });

  it("多段头：首个命中受支持语言的标签获胜（用户偏好序）", () => {
    expect(pick("fr-FR,en;q=0.9")).toBe("en"); // fr 不支持 → 落到 en
    expect(pick("en;q=0.1,zh;q=0.8")).toBe("en"); // 顺序优先：首个命中 en
    expect(pick("zh;q=0.9,en;q=0.8")).toBe("zh"); // zh 首选不被 en 覆盖
    expect(pick("zh-CN,en-US,en")).toBe("zh");
    expect(pick("*")).toBe("zh"); // 通配不算命中，缺省 zh
  });

  it("defaultServerCopy 恒 zh（未透传路径字节不变）", () => {
    expect(defaultServerCopy(KEY)).toBe(serverZhValue);
  });
});
