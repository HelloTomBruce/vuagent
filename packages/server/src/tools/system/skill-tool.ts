import type { HarnessTool, ToolExecutionContext } from "../../core/types.js";
import type { SkillRegistry } from "../../core/skill-registry.js";
import { SkillToolParamsSchema } from "@vuagent/protocol";

export interface SkillToolOptions {
  /** 模式技能面门控：返回该会话是否允许加载此技能（缺省 = 全放行） */
  isSkillAllowed?: (ctx: ToolExecutionContext, name: string) => Promise<boolean> | boolean;
}

/**
 * skill 工具（TASK-095）：按名加载「可用技能」目录中的技能正文。
 *
 * 知识按需注入通道：系统提示词只注入 name+description 目录，模型在需要执行
 * 该技能封装的特定任务时调用本工具加载完整正文——避免全部技能正文进每轮上下文。
 * 工厂函数闭包捕获 registry（对齐 createBashRunTool / createWebSearchTool 的依赖注入模式）。
 */
export function createSkillTool(registry: SkillRegistry, options: SkillToolOptions = {}): HarnessTool {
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
      if (options.isSkillAllowed && !(await options.isSkillAllowed(ctx, name))) {
        throw new Error(`技能 [${name}] 不在当前模式的可用技能范围内。`);
      }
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
