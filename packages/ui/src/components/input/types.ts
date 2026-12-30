/** VaInput 的类型定义 */

export type InputSize = "sm" | "md";

export interface InputProps {
  /** 受控值 */
  modelValue?: string;
  type?: "text" | "password" | "email" | "search";
  placeholder?: string;
  disabled?: boolean;
  /** 只读（可聚焦可选中，不可改） */
  readonly?: boolean;
  /** 校验失败态（描边转危险色） */
  invalid?: boolean;
  size?: InputSize;
  /** 原生 maxlength */
  maxlength?: number;
  clearable?: boolean;
  ariaLabel?: string;
}

export interface InputEvents {
  "update:modelValue": [value: string];
  input: [value: string];
  change: [value: string];
}
