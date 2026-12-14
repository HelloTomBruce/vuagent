/**
 * 上下文水位仪表已上移 @vuagent/stream-domain（P1-S6 / 设计 §1.1）：
 * console 反向消费桥 + 包装层——包内实现改为 copy 注入（缺省 identityCopy），
 * 本桥透传 console 取词器（defaultConsoleCopy，中文文案行为与上移前一致），
 * console 现有调用点零改动；S7 全量切换后本文件删除。
 */
import { defaultConsoleCopy } from "../../locale";
import { useContextGauge as _useContextGauge } from "@vuagent/stream-domain";

export function useContextGauge(getActiveSessionId: () => string) {
  return _useContextGauge(getActiveSessionId, defaultConsoleCopy);
}
