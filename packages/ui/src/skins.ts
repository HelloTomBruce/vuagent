/**
 * 主题（Skin）元数据 —— 纯数据模块（不依赖 Vue 运行时，node 环境可单测）
 *
 * 主题模型：模式 × 主题两维正交。
 * - 模式（light/dark/system）：tokens.css 的 :root / [data-theme="dark"] 承载，useTheme 切换
 * - 主题（本文件 + styles/skins.css）：完整视觉性格（色板 + 圆角性格 + 阴影/边框性格 +
 *   光影氛围），经 data-skin 属性切换；Calm 即 tokens.css 默认值，不写属性
 *
 * 同步契约：SKINS 的 accent/bg 取值必须与 styles/skins.css 对应块的令牌值逐字一致
 * （packages/ui/tests/skins-metadata.spec.ts 守卫），供宿主渲染主题选择器的色板圆点。
 * 保持一致的手工成本由守卫兜底：任一侧单改都会红灯。
 */

export type SkinId = "calm" | "porcelain" | "ink" | "sakura";

/** 主题描述条目：宿主渲染选择器卡片所需的最小元数据（详细令牌见 styles/skins.css） */
export interface SkinDescriptor {
  id: SkinId;
  /** 浅色模式 accent（选择器色板圆点 / theme-color meta） */
  accentLight: string;
  /** 暗色模式 accent */
  accentDark: string;
  /** 浅色模式底色（卡片预览底） */
  bgLight: string;
  /** 暗色模式底色 */
  bgDark: string;
}

/** 主题描述表（顺序即选择器卡片顺序；Calm 在首 = 默认） */
export const SKINS: SkinDescriptor[] = [
  { id: "calm", accentLight: "#c2410c", accentDark: "#e8925e", bgLight: "#f7f6f2", bgDark: "#141311" },
  { id: "porcelain", accentLight: "#2563eb", accentDark: "#6d9df6", bgLight: "#f3f5f8", bgDark: "#0f1319" },
  { id: "ink", accentLight: "#111110", accentDark: "#f2f2ef", bgLight: "#fafaf9", bgDark: "#0c0c0b" },
  { id: "sakura", accentLight: "#b04a68", accentDark: "#e79aad", bgLight: "#faf5f1", bgDark: "#1e171a" },
];

/** 默认主题（tokens.css 即 Calm，DOM 不写 data-skin 属性） */
export const DEFAULT_SKIN: SkinId = "calm";

/** 皮肤 id 白名单校验（localStorage 坏值 / FOUC 脚本共用同一口径） */
export function isSkinId(value: unknown): value is SkinId {
  return SKINS.some((s) => s.id === value);
}

/** 按 id 取描述条目（未知 id 回退默认主题） */
export function skinDescriptorOf(id: string): SkinDescriptor {
  return SKINS.find((s) => s.id === id) ?? SKINS[0];
}
