---
"@vuagent/cli": minor
---

CLI i18n（Phase 3）：命令输出文案迁移至键目录（115 键），支持语言切换。

- 新增 `--lang zh|en` 命令行 flag 与 `VUAGENT_LANG` 环境变量（flag > env > 默认 zh）；
- 新增 `packages/cli/src/locale/`（零跨包 locale import），导出 `resolveCliCopy(lang)` / `normalizeLang` / `CliCopyFn`；
- 覆盖 main/doctor/backup/export-import/migrate/prune 的全部用户可见输出（含 help 文本与报错）；`--json` 机器可读输出的键值不变；
- zh-CN 默认输出与迁移前逐字一致（既有 30 项测试零改动通过）。
