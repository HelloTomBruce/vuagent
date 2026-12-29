---
"@vuagent/ui": minor
"@vuagent/console": minor
---

Console 多主题上线（模式 × 主题两维正交，设置弹窗「外观」页切换）：

- **主题（skin）= 完整视觉性格**：新增 4 主题——Calm 暖纸墨橙（默认 = tokens.css 现值）、Porcelain 冷白瓷蓝（玻璃拟态 + 瓷蓝 accent）、Ink 报纸黑白（直角微圆 2/2/3、边框代阴影、accent 墨色亮暗反转——单色系压力测试）、Sakura 奶油粉（大圆角 12/16/22、宽幅软影、低饱和玫瑰）。每主题覆盖 L1 性格令牌（色板/圆角档/阴影与边框/光影氛围/stage/glass），与亮/暗模式自由组合；刻意不覆盖间距/字号/动效/状态色（密度、排版与语义可辨识性是另外的轴）。
- **`@vuagent/ui/skins.css`**：皮肤令牌覆盖层（选择器方案见文件头注释——亮覆盖 (0,3,0) 仅亮模式命中、暗覆盖 (0,2,0) 压过 tokens 暗块，且**不锚 html**，任意子树可挂 `data-skin` + `data-theme` 做活体预览）。Calm 不写 `data-skin` 属性（tokens.css 即 Calm，默认 DOM 与历史一致）。exports 新增 `./skins.css`；registry `tokens` 条目补 `va-skins.css`。
- **`SKINS` 元数据导出**（id + 亮暗 accent/bg 色板）：宿主渲染主题选择器用；`packages/ui/tests/skins-metadata.test.ts` 守卫其与 skins.css 逐字同步，并校验每皮肤块的性格令牌完整性。
- **`useTheme` 扩展主题维**：`skin` + `setSkin`（storage `vuagent:skin`、白名单校验、坏值回退 calm），apply 写/删 `data-skin` 属性；`theme-color` meta 跟随 skin × mode 的 accent。两宿主壳 index.html FOUC 内联脚本同步扩展（守卫测试锁逐字一致；calm 不写属性）。
- **设置弹窗「外观」tab**（models 之后第 2 位）：模式三态分段（VaSegmentedControl 复用）+ SKINS 表驱动主题卡网格；卡片活体预览 = 容器挂 `data-skin`/`data-theme` 令牌级联真实换肤，零贴图。外观页样式全部走 `--va-*` 令牌（圆角/accent 门禁同样管辖）。SettingsModal 外壳零改动（TASK-017 插槽分发设计验证通过）。
- **i18n 双语**：`console.settings.appearance.*`（模式/主题标题、四主题名称与性格一句话、色板亮暗标签）。
- **评审顺手修（同一健康度主题）**：①外观域样式拆分独立 `styles/appearance.css`（console.css 3300+ 行按域拆分第一步，经 Console.vue 入口聚合进产物，`check:console-css` 按聚合产物校验不受影响）；②设置弹窗左导航补滚动链（`min-height:0 + overflow-y:auto`，10 个 tab 超弹窗高度时不再被截断）；③主题卡选中徽标移入卡内右上角；④裸按钮 focus-visible 令牌化补齐 6 类（侧栏 icon-btn / 设置 switch / 设置 nav-item / ws-guide-btn / seat-btn / btn-add-profile，此前键盘聚焦落浏览器默认蓝环）；⑤删除全仓无引用死样式 `.va-console__rollback-btn` / `.va-console__thought-toggle-btn`；⑥`InteractionPanel` 语言分段 options 改 computed（setup 期快照在 locale 切换后过期，与 AppearancePanel 同款修复）。

主题候选色值与对比度（accent-contrast ≥ 4.5:1）来自 2026-12 设计稿定稿（claude-design 画布《Vuagent Console 四主题》）。
