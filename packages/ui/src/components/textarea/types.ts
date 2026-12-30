/** VaTextarea 的类型定义 */

export interface TextareaProps {
  modelValue?: string;
  placeholder?: string;
  disabled?: boolean;
  readonly?: boolean;
  invalid?: boolean;
  /** 可见行数（原生 rows） */
  rows?: number;
  maxlength?: number;
  /** 原生 resize 属性（none/vertical/both） */
  resize?: "none" | "vertical" | "both";
  ariaLabel?: string;
}

export interface TextareaEvents {
  "update:modelValue": [value: string];
  input: [value: string];
  change: [value: string];
}
