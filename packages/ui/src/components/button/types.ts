/** VaButton 的类型定义 */

export type ButtonVariant = "primary" | "accent" | "secondary" | "ghost" | "destructive";
export type ButtonSize = "sm" | "md" | "lg";

export interface ButtonProps {
  /** primary: 墨色实心（终审主操作，显式选用）· accent: 主题强调色实心（常规主操作）· secondary: 卡片+描边（缺省中性动作）· ghost: 纯文字 · destructive: 危险红 */
  variant?: ButtonVariant;
  size?: ButtonSize;
  type?: "button" | "submit" | "reset";
  disabled?: boolean;
  /** 标签进入微光态并阻止点击 */
  loading?: boolean;
  /** 占满一行 */
  block?: boolean;
}

export interface ButtonSlots {
  default?: () => unknown;
  icon?: () => unknown;
  "icon-right"?: () => unknown;
}
