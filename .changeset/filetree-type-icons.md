---
"@vuagent/ui": patch
---

`VaFileTree` 文件节点图标：统一圆点 → 按扩展名分类的类型图标

- lucide 图标映射：代码类（ts/js/vue/py/go/…）`FileCode`、配置数据类
  （json/yaml/toml/env/lock…）`FileJson`、文档类（md/txt/pdf…）`FileText`、
  图片类 `Image`、压缩包 `FileArchive`、默认 `File`；
- 图标颜色走既有令牌不发明新色相：code=info / config=warning / media=success /
  其余 muted，暗色主题自动跟随；
- 图标槽与目录 caret 槽统一为 14px，文件/目录名起始列严格对齐；
- 移除原 `.va-ftree__dot`（4px 方点）样式。
