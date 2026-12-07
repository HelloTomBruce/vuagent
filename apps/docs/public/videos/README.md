# 演示视频（已就位，由 promo/ 下 HyperFrames 项目渲染）

| 文件 | 时长 | 来源项目 |
| --- | --- | --- |
| hero.mp4 | 47s | promo/vuagent-hero |
| cloudops.mp4 | 22s | promo/vuagent-scenes（index.html） |
| analysis.mp4 | 20s | promo/vuagent-scenes（compositions/analysis.html） |
| tasks.mp4 | 18s | promo/vuagent-scenes（compositions/tasks.html） |

发布后经 /vuagent/videos/ 访问；落地页 LandingDemo.vue 已接线。
重渲染：在对应项目目录 `npx hyperframes@0.9.87 render --quality high`（scenes 项目 analysis/tasks 用 `-c compositions/<name>.html`）。

## 2026-12-05 重渲（v0.14 画廊更新后）

- 帧来源：`pnpm example:gallery` 真机重截（三场景版 tab 栏；旧 gallery-*.png 两帧是五场景残留）。
  截帧规格 1512×862 @2x = 3024×1724，与旧帧同规格（playwright-core + Chrome headless）。
- 四支全量重渲并覆盖本目录；时长与旧版一致（22s / 20s / 18s / 47s），LandingDemo.vue 零改动。
- 下次画廊可见面变更后的更新路径：截帧替换两个项目的 `assets/frames/`（同名五张）→ 逐支重渲 → 覆盖本目录。
