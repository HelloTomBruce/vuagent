/** VaSkillsPanel 的类型定义（技能管理面板，TASK-099 自 console 设置面板晋升） */

export type SkillSource = "project" | "user" | "bundled";

export interface SkillItem {
  name: string;
  description: string;
  /** 来源分层：project（当前工作区）/ user（用户级）/ bundled（内置） */
  source: SkillSource;
  /** SKILL.md disable-model-invocation 声明禁用（锁定态，开关禁用展示） */
  fileDisabled: boolean;
  /** 运行时启停态；文件级禁用恒为 false */
  enabled: boolean;
}

export interface SkillsPanelProps {
  /** 技能合并目录（宿主经管理 API 拉取；顺序即展示序） */
  skills: SkillItem[];
  /** 首次拉取中 */
  loading?: boolean;
  /** 拉取失败提示（服务端不可达等）；空串 = 无错误 */
  loadError?: string;
  /** 当前工作区名（目录作用域提示；空 = 仅全局层） */
  workspaceName?: string;
}

export interface SkillsPanelEvents {
  /** 切换启停（乐观更新与持久化由宿主编排；fileDisabled 条目组件内部不触发） */
  toggle: [skill: SkillItem];
}

/** 来源徽标展示元数据：徽标文案与样式修饰类 */
export interface SkillSourceMeta {
  label: string;
  /** 附加在 .va-skp__badge 上的修饰类 */
  className: string;
}
