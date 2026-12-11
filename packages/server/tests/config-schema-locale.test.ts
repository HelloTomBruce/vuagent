import { describe, expect, it } from "vitest";
import { CONFIG_SCHEMA, localizeConfigSchema } from "../src/core/config-schema.js";
import { serverZhCN } from "../src/locale/zh-CN.js";
import { serverEnUS } from "../src/locale/en-US.js";
import { defaultServerCopy } from "../src/locale/index.js";

/** 拼 schema 键（与 localizeConfigSchema 同规则） */
function* schemaKeys(): Generator<string> {
  for (const ns of CONFIG_SCHEMA) {
    yield `s.config.${ns.id}.__title`;
    yield `s.config.${ns.id}.__desc`;
    for (const f of ns.fields) {
      yield `s.config.${ns.id}.${f.key}.title`;
      yield `s.config.${ns.id}.${f.key}.desc`;
      for (const o of f.options ?? []) yield `s.config.${ns.id}.${f.key}.opt.${o.value}`;
    }
  }
}

describe("config schema 文案目录覆盖（i18n Phase 3）", () => {
  it("CONFIG_SCHEMA 全部 title/description/option label 均有 zh/en 键", () => {
    let count = 0;
    for (const key of schemaKeys()) {
      expect(serverZhCN[key as keyof typeof serverZhCN], `zh 缺键 ${key}`).toBeDefined();
      expect(serverEnUS[key as keyof typeof serverEnUS], `en 缺键 ${key}`).toBeDefined();
      count++;
    }
    expect(count).toBeGreaterThan(50);
  });

  it("localizeConfigSchema(zh) 与 schema 原文案逐字一致（零行为变化）", () => {
    const localized = localizeConfigSchema(CONFIG_SCHEMA, defaultServerCopy);
    for (const [i, ns] of localized.entries()) {
      const origin = CONFIG_SCHEMA[i];
      expect(ns.title).toBe(origin.title);
      expect(ns.description).toBe(origin.description);
      for (const [j, f] of ns.fields.entries()) {
        expect(f.title).toBe(origin.fields[j].title);
        expect(f.description).toBe(origin.fields[j].description);
        for (const [k, o] of (f.options ?? []).entries()) {
          expect(o.label).toBe(origin.fields[j].options![k].label);
        }
      }
    }
  });

  it("localizeConfigSchema 输出不回写原 schema（深拷贝隔离）", () => {
    const sentinel = CONFIG_SCHEMA[0].title;
    localizeConfigSchema(CONFIG_SCHEMA, () => "X");
    expect(CONFIG_SCHEMA[0].title).toBe(sentinel);
  });
});
