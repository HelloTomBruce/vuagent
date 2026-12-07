---
"@vuagent/ui": minor
---

feat(ui): registry tokens 条目与 @vuagent/ui/base.css 画布基准导出

shadcn 通道新增 `registry:style` 条目 tokens：`npx shadcn-vue add
@vuagent/tokens` 落亮暗双主题令牌与可选画布基准；npm 通道开放
`./base.css` 子路径导出（color-scheme + body 底色/字色/字体），
防止仅引入 tokens.css 时暗色主题下白底浅字。
