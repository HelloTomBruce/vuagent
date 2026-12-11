---
"@vuagent/server": minor
---

服务端 i18n（Phase 3）：用户可见错误/提示文案迁移至键目录（134 + 96 键），按请求协商语言。

- 新增 `packages/server/src/locale/`（零运行时依赖），导出 `resolveServerCopy(acceptLanguage)` / `defaultServerCopy` / `ServerCopyFn`：按 Accept-Language 头协商（按标签顺序首个命中 zh/en 前缀者获胜；缺省 zh）；
- 取词链全量可选尾参透传：chat handler → admission 准入 → `claimTurn` → `runTurn` → 工具执行 ctx，缺省回退 zh 目录（未透传路径字节级不变）；
- `GET /api/config` 的 schema 元数据（namespace/字段 title/description/select label，96 条）按 Accept-Language 本地化（`localizeConfigSchema`），键覆盖由 `tests/config-schema-locale.test.ts` 钉死；
- 已结构化错误响应补稳定 `code` 字段（`probe-failed` / `invalid-base-url` / `capability-rejected` / `capability-undetermined` / `model-id-required` / `provider-has-bound-models`）；既有 code 原样保留；
- 模型侧契约文案（工具 description、schema description、语义摘要）有意不翻译——配置值契约与语言无关。

zh-CN 为默认目录且与迁移前字面量逐字一致（既有 1098 项测试零改动通过）。
