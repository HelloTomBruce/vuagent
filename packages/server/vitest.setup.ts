import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * 测试环境隔离（评审 F2）：把 SkillRegistry 的用户级技能根目录指到一次性空目录，
 * 避免开发机真实 ~/.vuagent/skills 泄入经 createHarnessServer 启动的测试上下文
 * （system prompt 逐机器漂移）。需要真实 user 层技能的测试可显式传入
 * userSkillsDir 构造参数或自行改写该环境变量。
 */
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vuagent-test-user-skills-"));
process.env.VUAGENT_USER_SKILLS_DIR = dir;
