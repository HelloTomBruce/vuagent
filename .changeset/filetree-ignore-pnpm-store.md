---
"@vuagent/server": patch
---

工作区文件树忽略目录补 `.pnpm-store`

pnpm 在工作区内落 content-addressable store（`workspace-file:.pnpm-store`）时，
文件树接口此前只过滤 `node_modules`，store 的海量内容寻址文件会占满
`DEFAULT_MAX_NODES`（2000）上限并把正常源码挤出截断边界。现与 `node_modules`
同级加入 `IGNORED_DIRS`。
