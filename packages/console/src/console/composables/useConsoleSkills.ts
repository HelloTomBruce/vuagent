/**
 * 技能设置面板数据域（TASK-097，镜像 useConsoleToolsConfig 的工具启停域）：
 * - skills：/api/skills 拉取（传 workspaceId 含 project 层）+ 行内启停
 *   （乐观翻转，PATCH 失败回滚并 toast，服务端为真值来源）
 * - 文件级禁用（disable-model-invocation）的技能开关在面板锁定，不发起 PATCH
 */
import { ref } from "vue";
import { useConsoleCopy } from "../locale";
import { listSkills, patchSkillEnabled } from "../api/client";
import type { SkillItem } from "../api/client";
import { vaToaster } from "@vuagent/ui";

export function useConsoleSkills() {
  const { t } = useConsoleCopy();
  const skills = ref<SkillItem[]>([]);
  const skillsLoading = ref(false);
  const skillsError = ref("");

  /** 拉取合并目录；workspaceId 缺省 = 仅全局层（user/bundled） */
  async function fetchSkills(workspaceId?: string) {
    skillsLoading.value = true;
    skillsError.value = "";
    try {
      const list = await listSkills(workspaceId);
      if (list === null) {
        skillsError.value = t("console.skills.loadFailed");
        return;
      }
      skills.value = list;
    } catch (e) {
      console.error("拉取技能目录失败:", e);
      skillsError.value = t("console.skills.loadFailed");
    } finally {
      skillsLoading.value = false;
    }
  }

  /** 行内启停：乐观翻转 → PATCH 确认；失败按原值回滚并 toast（服务端为真值来源） */
  async function onToggleSkill(skill: SkillItem) {
    if (skill.fileDisabled) return; // 文件级禁用锁定态，面板不发起请求
    const next = !skill.enabled;
    const prev = skill.enabled;
    skill.enabled = next;
    try {
      const confirmed = await patchSkillEnabled(skill.name, next);
      if (!confirmed) {
        skill.enabled = prev;
        vaToaster.add({
          title: t("console.skills.saveFailedTitle"),
          description: t("console.skills.saveFailedPersistDesc", { name: skill.name }),
          kind: "danger",
        });
        return;
      }
      // 以服务端确认结果为准（防并发写覆盖）
      skill.enabled = confirmed.enabled;
      vaToaster.add({
        title: confirmed.enabled
          ? t("console.skills.enabledTitle", { name: skill.name })
          : t("console.skills.disabledTitle", { name: skill.name }),
        description: t("console.skills.nextTurnEffective"),
        kind: "success",
      });
    } catch (e) {
      skill.enabled = prev;
      console.error("技能启停提交失败:", e);
      vaToaster.add({
        title: t("console.skills.saveFailedTitle"),
        description: e instanceof Error ? e.message : String(e),
        kind: "danger",
      });
    }
  }

  return { skills, skillsLoading, skillsError, fetchSkills, onToggleSkill };
}
