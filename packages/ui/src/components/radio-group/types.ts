/** VaRadioGroup 的类型定义（options 与 VaSelect 同形） */
import type { SelectOption } from "../select";

export interface RadioGroupProps {
  /** 受控值（单选） */
  modelValue?: string;
  options: SelectOption[];
  disabled?: boolean;
  /** 纵向排列（默认）| 横向 */
  direction?: "vertical" | "horizontal";
  ariaLabel?: string;
}

export interface RadioGroupEvents {
  "update:modelValue": [value: string];
  change: [value: string];
}
