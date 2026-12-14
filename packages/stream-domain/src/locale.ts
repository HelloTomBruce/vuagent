/**
 * stream-domain 文案取词通道（评审设计 §4.2）：
 * stream-domain 不携带 locale 目录——文案由宿主经 ChatDomainOptions.copy /
 * 函数尾参注入（console 装配经桥包装层传入 console 取词器，结构类型天然兼容）。
 * 缺省 identityCopy = 键名回显：未装配宿主可见键名而非静默空串（开发期可见）。
 */
export interface VaCopyFn {
  (key: string, params?: Record<string, string | number>): string;
}

/** 缺省取词器：键名 + 插值参数无损回显（未装配宿主的开发期可见口径——只回显键名会丢 params 数据） */
export const identityCopy: VaCopyFn = (key, params) =>
  params && Object.keys(params).length > 0 ? `${key} ${JSON.stringify(params)}` : key;
