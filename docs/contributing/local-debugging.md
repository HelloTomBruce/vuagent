# 本地调试 CLI 与 console（不发布也能看到真实效果）

> 背景：0.7.0 发布后发现「生产 console 样式全崩」——包能装、服务能起，但产物里没有
> `--va-*` 设计令牌。这类缺陷**打包审查看不出、单测看不出**，只有「按用户视角真跑一遍」
> 才暴露。下面的四条路径按「改完到看见」的耗时从短到长排列。

## 1. 改 console 界面：HMR（秒级）

```bash
pnpm console        # = server dev(6881) + channel 管理进程(6882) + apps/console dev(6996)，三进程并起（scripts/console-dev.mjs）
# 浏览器打开 http://localhost:6996/console
```

- 只想看组件效果、不跑控制台：`pnpm dev`（playground 6995）——`/` 总览、`/c/<分类>` 分类页、`/hooks`；
  86 个组件与 17 个 hooks 全部有可交互 demo，完整性由 `pnpm showcase:check` 守住（详见 [docs/design/showcase.md](../design/showcase.md)）；
- `apps/console` 是 Vite dev server，`/api` 代理目标跟随 `CONSOLE_API_PORT`（默认 **6881**，与 CLI 启动实例的
  默认端口 6880 错开，两边可同时跑；单独 `pnpm console:web` 不设该 env 时回落 6880，对接 CLI 实例）；
- 改 `packages/console/src/**`（组件/composable/样式）**热更新即时生效**，不用重建、不用发布；
- 端口冲突时改 `apps/console/vite.config.ts` 的 `server.port`，或用 `CONSOLE_API_PORT=<n> pnpm console` 换 API 端口；
- channel 管理进程（6882）承载 `/api/channel/*`（IM 通道设置面），`VUAGENT_CHANNELS_FILE` 隔离 dev 与 CLI 的通道状态；进程挂了不影响 server/web——面板显示「无法读取通道状态」而已。

## 2. 改 CLI 自身（命令、参数、doctor/backup/migrate…）：源码直跑

```bash
pnpm cli:dev                      # 默认：数据目录 .tmp/cli-dev-home + 用 apps/console/dist
pnpm cli:dev -- --port 6999       # 追加参数原样透传给 vuagent
pnpm cli:dev -- --data-dir ~/.vuagent   # 想用真实数据时（谨慎）
```

- 走 `tsx packages/cli/src/main.ts`，**CLI / server / console-app 的改动都不需要打包**；
- 数据默认落在仓库内 `.tmp/cli-dev-home`（gitignored），不会污染你的 `~/.vuagent`；
- console 产物缺失时会先自动构建一次；**改了 console 源码后要重新构建**（或用路径 1 的 HMR）；
- 断点调试：`node --inspect-brk` 不方便时，直接用编辑器对 `packages/cli/src/main.ts` 下断点跑。

## 3. 发版前「用户视角」冒烟：`pnpm cli:smoke`（发布门禁）

```bash
pnpm cli:smoke          # 约 1 分钟
pnpm cli:smoke --keep   # 保留临时目录（排查用，会打印路径）
```

做的事：`pnpm pack` 五个包 → `npm i -g --prefix <tmp>` → 真跑 `vuagent` → 断言：

| 断言 | 抓什么 |
|---|---|
| `vuagent --version` / `vuagent paths` | 可执行文件缺失 / shebang / 包入口错 / 数据目录解析失败 |
| `/api/health` 200 | 服务起不来、依赖缺失（`workspace:*` 未置换等） |
| `/` 与 `/console` 返回 SPA 入口 | console 资源没随包发布 / 包内解析失败 |
| 引用的 CSS 含 `--va-bg`、`.va-console`、满高布局 | **样式不自足**（0.7.0 事故） |
| 第二实例 exit 3 | 单实例锁失效 |
| SIGINT exit 0 且锁删除 | 优雅停机 / 锁泄漏 |

**反向验证**（做一次就懂它的价值）：把 `packages/console/src/index.ts` 里的
`import "@vuagent/ui/tokens.css"` 删掉 → `pnpm --filter @vuagent/console build` →
`pnpm cli:smoke` 会在「样式不自足」处失败。也就是说 0.7.0 的缺陷现在本地就拦住。

## 3.5 宿主集成视角冒烟：`pnpm gallery:smoke`（v0.14 起进门禁）

```bash
pnpm gallery:smoke       # <1 秒（需 ui 已 build，CI 门禁链排在 build 之后）
```

做的事：以 npm 发布面入口（`publishConfig.main` = dist）导入 `@vuagent/ui`，把
「接入三步」变成可执行断言——公开导出面齐全 → agent registry 注册/读取 →
useAgentChat 跑 Harness 词表全事件链（thought 块 / text 块 / 组件四态 +
rendered 组件名替换 / suspended → submitAction 信封 → resumed 归因）。

抓什么：runtime 导出面被误删、词表迁移漂移、挂起面回归——
npm 通道宿主接入的第一公里由本门禁看护（与 cli:smoke 的 console 通道对称）。

### 3.5.1 全组件真机渲染 sweep（人工，按需）

`pnpm dev`（playground 6995）后打开 `http://localhost:6995/sweep.html`，在 DevTools 里驱动：

```js
await window.__SWEEP__.runAll()   // 逐个挂载 89 个 Va* 组件，采集 mount 异常 / Vue warn / console.error / DOM 产出
window.__SWEEP__.results          // 结果表（ok / warnings / errors / htmlLen / domNodes）
```

与 SSR 冒烟（`packages/ui/tests/all-components.smoke.test.ts`）互补：SSR 抓不到
ResizeObserver、定时器首帧、真实 CSS 布局类问题。两边共用同一份最小 props
（`packages/ui/tests/fixtures/minimal-props.ts`，改动只改这一处）。

## 4. 验证「已发布产物」：`pnpm smoke:published`（发布后门禁）

```bash
pnpm smoke:published --version 0.9.0          # 指定版本
pnpm smoke:published                          # 默认 latest（解析当前 dist-tag）
pnpm smoke:published --version 0.9.0 --keep   # 保留临时目录（排查用）
```

做的事：等 registry 可解析 → `npm i -g --prefix <tmp> @vuagent/cli@<v>` → 与路径 3
**同一套断言**（共用 `scripts/lib/smoke-runtime.mjs`，含 console 样式自足性）。

为什么要「等」：`npm publish` 成功后版本会进入 registry 的 **validate 阶段**，期间
`npm view` / 安装都解析不到（`notarget`），**可能持续数小时**（0.9.0 实证：发布 10 分钟后
仍不可解析）。所以它不在 `Publish` 工作流里等——那是把「上传成功」误判成发布失败；
CI 侧是独立 `Smoke` 工作流（`gh workflow run smoke.yml -f version=0.9.0`）。
本地跑同理：退出码 **2** 表示「等待超时、仍在 validate」，**不是发布失败**，稍后重跑即可。

手动确认单个版本能不能装（最省事的兜底）：

```bash
npm i -g --prefix /tmp/vuagent-test @vuagent/cli@0.9.0
PATH=/tmp/vuagent-test/bin:$PATH VUAGENT_HOME=/tmp/vuagent-test-home vuagent
```

## 验收命令清单（提交前 / 发布后）

```bash
pnpm typecheck && pnpm test          # 单测
pnpm build                           # 全包构建（含 apps/console 产物）
pnpm check:console-css               # 产物样式自足（依赖 build，见下方 0.12.1 坑）
pnpm tokens:check && pnpm registry:check
node scripts/check-pack.mjs          # 包内容审查（文件清单/入口/bin/版本一致性）
pnpm cli:smoke                       # 用户视角冒烟（发布前必跑，含样式自足断言）
pnpm smoke:published --version <刚发布的版本>   # 发布后：验证 registry 产物（可等 validate）
```

## 已知坑（都踩过）

| 现象 | 原因 | 处理 |
|---|---|---|
| `pnpm cli:dev -- --port x` 报「未知选项 --」 | pnpm 把分隔符也传进来 | 脚本已剥掉；自定义脚本注意 |
| console 改完本地没变化 | `cli:dev` 用 `apps/console/dist` 静态产物 | 重跑 `pnpm --filter @vuagent/console build`，或用路径 1 的 HMR |
| 装完 `vuagent` 命令找不到 | npm 全局 bin 不在 PATH | `npm prefix -g` 看路径；或 `--prefix` 版直接用绝对路径 |
| 页面样式全崩、`--va-bg` 为空 | console 产物缺 tokens.css（0.7.0 事故） | 已由库入口引入 + `check:console-css`/`cli:smoke` 双门禁兜住 |
| **按钮/动效类没样式**（其余布局正常），dev 里却正常 | 消费方构建把 `@vuagent/ui` 入口里的裸 CSS import tree-shake 掉了——包 `sideEffects` 未覆盖入口文件（0.9.0–0.12.0 事故，0.12.1 修） | `pnpm check:console-css` 报「缺 按钮基类变体/动效类/表面类」即此因；修法是让 `packages/ui/package.json` 的 `sideEffects` 覆盖 `./src/index.ts`，不要改组件代码 |
| registry 拷出的组件少了共享基类（如 `data-table` 的「加一行」裸按钮） | 生成器旧实现只认裸 `<style>`，`<style scoped>` 的组件补块静默落空（0.12.1 修） | `pnpm registry:check` 已带 CSS 覆盖断言（模板真实使用 → 拷贝必须有定义）；生成器改为追加独立非 scoped `<style>` 块 |
| 发布冒烟「假红」（`notarget`/`ETARGET`） | npm validate 阶段版本尚不可解析，可能数小时（0.9.0） | 已解耦：`Publish` 不再等待；validate 后跑 `Smoke` 工作流 / `pnpm smoke:published` |
| demo「没效果」但门禁全绿 | 常见：floating 组件父级缺 `position:relative`（turn-rail）、Boolean prop 缺省 false 未显式传（tilt `glare`）、白色光斑盖浅色卡（spotlight）、`.va-grid` 本体无高度 | 看组件卡注释与 ui README「组件用法注意」；先真机驱动再下结论 |
