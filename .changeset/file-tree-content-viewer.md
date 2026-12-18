---
"@vuagent/server": minor
"@vuagent/console": patch
"@vuagent/stream-domain": patch
---

文件树新增文件内容查看（只读预览）：点击右栏文件树文件 → 弹窗按格式分发渲染（markdown 复用 VaMarkdown、图片 base64 data URL 预览、文本行号等宽、二进制不回内容），文本超 512KB 截断标记，二进制/图片/超大文件提供下载兜底（attachment 直链，20MB 封顶）。安全链复用 git-file-diff 三件套（越界/NUL/软链逃逸拒绝），并独立加固 dot 段与敏感目录（.ssh/.aws/.gnupg/.vuagent）拒绝——隐藏/敏感文件不可经此端点读取。已知差异：git-file-diff（GitPanel 变更 diff）沿用其自身范围（由 git 变更列表主导），与终端同级权限。
