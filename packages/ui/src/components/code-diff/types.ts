/** VaCodeDiff 的类型定义 */

export interface CodeDiffProps {
  /** 旧版本文本（按行 diff） */
  oldText: string;
  /** 新版本文本 */
  newText: string;
  /** 文件名/路径，头部展示（等宽） */
  fileName?: string;
  /** 变更行前后保留的上下文行数，其余折叠；0 = 只显示变更行 */
  context?: number;
  /** 行内词级高亮（配对的 del/add 行做词级 diff） */
  wordLevel?: boolean;
  /** 初始全部展开（不折叠上下文） */
  defaultExpandAll?: boolean;
  /** 内容区最大高度 px，超出滚动 */
  maxHeight?: number;
  /** 布局：unified 统一行（默认，支持上下文折叠）；side 并排双列（展开全部，无折叠） */
  layout?: "unified" | "side";
  /**
   * 渲染行预算（默认 400）：diff 总行数超出预算时只挂载前 N 行（纯文本、跳过词级配对），
   * 底部提供「展开全部」按钮按需挂载剩余行——大 fs_edit diff 不再一次性渲染数万 DOM 节点。
   * 传 0 / Infinity 关闭预算（总是全量渲染）。
   */
  maxRenderRows?: number;
}

export interface CodeDiffStats {
  additions: number;
  deletions: number;
}

export interface CodeDiffEvents {
  /** 点击复制按钮（携带复制的完整新文本） */
  copy: [text: string];
}
