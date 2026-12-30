import type { SelectOption } from "../select";

export interface TransferProps {
  /** 全部可选项（左栏全集；与 modelValue 的差集即左栏可见项） */
  options: SelectOption[];
  /** 已选值（右栏；受控） */
  modelValue: string[];
  disabled?: boolean;
  /** 左栏搜索框（默认开） */
  searchable?: boolean;
  /** 左/右栏标题；缺省用组件内 i18n（transfer.sourceTitle / transfer.targetTitle） */
  sourceTitle?: string;
  targetTitle?: string;
}

export interface TransferEvents {
  "update:modelValue": [value: string[]];
}

export interface TransferSlots {
  /** 自定义选项行渲染（缺省渲染 label）；slot 参数与 VaSelect option 插槽同形 */
  option?: (props: { option: SelectOption; side: "source" | "target"; highlighted: boolean }) => unknown;
}
