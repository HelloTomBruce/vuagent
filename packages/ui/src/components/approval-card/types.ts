/** VaApprovalCard 的类型定义 */

export type ApprovalRisk = "low" | "medium" | "high";
/**
 * 审批终态：
 * - cancelled = 用户主动放弃（cancel 信封）——一等公民而非拒绝（设计文档 §3）；
 * - error = 审批通过但工具执行失败（v0.14 评审修复）——不是用户决策，
 *   此前被误映射为 denied，会诱导「用户拒绝了什么」的错误复盘。
 */
export type ApprovalResult = "approved" | "denied" | "cancelled" | "error";
export type DenyReason = "manual" | "timeout";

export interface ApprovalCardProps {
  /** 请求文案；缺省时由 toolName 派生默认标题（文案归组件层） */
  title?: string;
  /** 被挂起的工具名（title 缺省时的默认标题来源） */
  toolName?: string;
  /** 补充说明；审批闸兜底挂起缺省时由 originalArgs 渲染 JSON 视图 */
  detail?: string;
  risk?: ApprovalRisk;
  /** 命令 / 代码预览（等宽块） */
  preview?: string;
  confirmLabel?: string;
  denyLabel?: string;
  /** 倒计时秒数，到 0 自动拒绝；0 或不传则不限时 */
  countdown?: number;
  /** 显示快捷键提示（缺省 Enter/Esc 均为拒绝；开启 approveShortcut 后 Enter=批准） */
  shortcuts?: boolean;
  /**
   * 危险操作放行开关（安全默认关闭）：
   * 缺省时 Enter 与 Esc 都触发拒绝，避免误触一键放行高危操作；
   * 仅当宿主显式传 true 时，Enter 才映射为批准。
   */
  approveShortcut?: boolean;
  /** 外部传入状态持久化支持："approved" | "denied" | "pending" */
  status?: ApprovalResult | "pending";
  /** 外部传入决策原因，例如超时或用户驳回说明 */
  reason?: string;
  /** 是否支持折叠展开，默认 true */
  collapsible?: boolean;
  /** 默认是否折叠，不传时若已决策默认折叠，未决策默认展开 */
  defaultCollapsed?: boolean;
  /**
   * 是否提供「本会话总是允许」第三按钮（M5 自主权阶梯）：
   * 仅在宿主确认该挂起来自工具审批闸、且**非硬底线**时开启——
   * 硬底线命中恒不提供此入口（服务端也会拒绝写入 allowlist，纵深防御）。
   */
  allowSessionApprove?: boolean;
  /** 「本会话总是允许」按钮文案；缺省走 locale */
  sessionApproveLabel?: string;
}

export interface ApprovalCardEvents {
  approve: [];
  deny: [reason?: DenyReason];
  /** 本会话总是允许（M5 阶梯）：批准本次并写会话级 allowlist */
  approveSession: [];
}
