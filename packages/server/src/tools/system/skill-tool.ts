import type { HarnessTool } from "../../core/types.js";
import type { SkillRegistry } from "../../core/skill-registry.js";
import { SkillToolParamsSchema } from "@vuagent/protocol";

/**
 * skill 工具（TASK-095）：按名加载「可用技能」目录中的技能正文。
 *
 * 知识按需注入通道：系统提示词只注入 name+description 目录，模型在需要执行
 * 该技能封装的特定任务时调用本工具加载完整正文——避免全部技能正文进每轮上下文。
 * 工厂函数闭包捕获 registry（对齐 createBashRunTool / createWebSearchTool 的依赖注入模式）。
 */
export function createSkillTool(registry: SkillRegistry): HarnessTool {
  return {
    name: "skill",
    description: [
      "按名加载「可用技能」目录中的技能正文（知识按需注入）。",
      "执行契约：",
      "- name 为 kebab-case 技能名，来自系统提示词中的「可用技能」目录；",
      "- 返回该技能的完整 Markdown 正文（frontmatter 已剥离）；未知技能报错；",
      "- 只在需要执行该技能封装的特定任务时调用，不要凭训练印象臆测技能内容。",
    ].join("\n"),
    parameters: SkillToolParamsSchema,
    riskLevel: "low",
    requiresApproval: false,
    writesWorkspace: false,
    category: "control",
    deferrable: false,
    execute: async (ctx) => {
      const name = String(ctx.args.name ?? "").trim();
      if (!name) throw new Error("name 不能为空");
      const body = await registry.get(name, ctx.workspace.rootPath);
      if (body === undefined) {
        throw new Error(
          `技能 [${name}] 不存在或不可用。可用技能见系统提示词「可用技能」目录。`
        );
      }
      return body;
    },
  };
}
