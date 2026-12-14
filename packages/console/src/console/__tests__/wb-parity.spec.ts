import { describe, expect, it } from "vitest";
import { wbZhCN } from "@vuagent/workbench-ui";
import { consoleZhCN, consoleEnUS } from "../locale";

/**
 * wbConsoleCopy 桥 parity 卡口（评审 R5）：wbConsoleCopy 把 wb.* 键映射到
 * console.*——workbench-ui 新增键而 console 目录漏配时用户会看到裸键名
 * （静默不崩溃），本测试是唯一报红点。
 */
describe("wbConsoleCopy parity", () => {
  it("wb.* 全键在 console zh/en 目录均有镜像", () => {
    const missing = Object.keys(wbZhCN)
      .map((k) => k.replace(/^wb\./, "console."))
      .filter((k) => !(k in consoleZhCN) || !(k in consoleEnUS));
    expect(missing).toEqual([]);
  });
});
