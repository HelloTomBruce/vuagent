/**
 * Composer 附件状态机（TASK-076 F2 + 视觉通道 P2，自 Console.vue 内联段抽离）：
 * 文件选择 → 类型/大小/数量预检（与服务端 /api/chat 同口径）→ 文本内联（48KB 截断）
 * / 图片 base64（随请求 images 字段发送）；来源快照供队列项随迁（一次性消费语义）。
 * 依赖的低层工具（readImageToBase64/disposeAttachments）来自 ../attachments 模块。
 */
import { ref, type Ref } from "vue";
import { useConsoleCopy } from "../../locale";
import { vaToaster } from "@vuagent/ui";
import { disposeAttachments, readImageToBase64 } from "../attachments";
import type { AttachmentSource } from "../attachments";
import type { ComposerAttachment } from "@vuagent/ui";

/** 与服务端 /api/chat 校验同口径：类型白名单 / 单张 5MB / 单轮 4 张 */
const IMAGE_MEDIA_WHITELIST = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);
const IMAGE_MAX_BYTES = 5 * 1024 * 1024;
const IMAGE_MAX_PER_TURN = 4;
const ATTACH_INLINE_CAP = 48 * 1024;

export interface AttachmentsDeps {
  /** 能力联动（P0）：模型未声明支持图片时拒绝图片附件并说明原因 */
  supportsImageInput: Ref<boolean>;
}

export function useAttachments(deps: AttachmentsDeps) {
  const { t } = useConsoleCopy();
  const { supportsImageInput } = deps;

  const attachments = ref<ComposerAttachment[]>([]);
  /** 附件文本缓存（filesSelected 时即读；发送时内联进 prompt） */
  const attachmentTexts = new Map<string, string>();
  /** 图片附件 base64 缓存（能力运行时 P2 视觉通道；发送时经 images 字段进 content parts） */
  const imageDatas = new Map<string, { name: string; mediaType: string; data: string }>();
  /** 尚未读完 base64 的图片 File 引用：发送瞬间补读，杜绝「chip 清了、图没发」的静默丢失 */
  const imageFiles = new Map<string, File>();
  /** 队列项附件快照（QueueItem 类型属 @vuagent/ui 仅 id/text 不可扩展，宿主侧以 id 侧车存储） */
  const queuedAttachmentSnapshots = new Map<string, AttachmentSource>();

  /** composer 实时附件来源（TASK-082 抽象：与队列项快照同一访问层） */
  function composerAttachmentSource(): AttachmentSource {
    return { atts: attachments.value, texts: attachmentTexts, images: imageDatas, files: imageFiles };
  }

  /** 入队时快照附件来源（供宿主 handleSend 入队分支落存） */
  function snapshotForQueue(id: string, src: AttachmentSource): void {
    queuedAttachmentSnapshots.set(id, src);
  }

  /** 取出并摘除队列项的附件快照（一次性消费语义；供宿主 useMessageQueue 消费） */
  function takeQueuedAttachments(id: string): AttachmentSource | undefined {
    const snap = queuedAttachmentSnapshots.get(id);
    if (snap) queuedAttachmentSnapshots.delete(id);
    return snap;
  }

  function onFilesSelected(files: File[]) {
    for (const f of files.slice(0, 6)) {
      const id = `att-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const isImage = f.type.startsWith("image/");

      // 能力联动（P0）：模型未声明支持图片时拒绝图片附件并说明原因，
      // 而不是静默丢弃或等 provider 返回 400。
      if (isImage && !supportsImageInput.value) {
        vaToaster.add({
          title: t("console.attachments.imageNotSupportedTitle"),
          description: t("console.attachments.imageNotSupportedDesc"),
          kind: "warning",
        });
        continue;
      }

      // 视觉通道（P2）：类型/大小预检与服务端同口径，服务端兜底校验
      if (isImage) {
        if (!IMAGE_MEDIA_WHITELIST.has(f.type)) {
          vaToaster.add({
            title: t("console.attachments.unsupportedImageType", { type: f.type || t("console.attachments.unknownType") }),
            description: t("console.attachments.supportedImageTypes"),
            kind: "warning",
          });
          continue;
        }
        if (f.size > IMAGE_MAX_BYTES) {
          vaToaster.add({ title: t("console.attachments.imageTooLarge", { name: f.name }), kind: "warning" });
          continue;
        }
        if (attachments.value.filter((a: ComposerAttachment) => a.kind === "image").length >= IMAGE_MAX_PER_TURN) {
          vaToaster.add({ title: t("console.attachments.tooManyImages", { max: IMAGE_MAX_PER_TURN }), kind: "warning" });
          continue;
        }
      }

      attachments.value.push({
        id,
        name: f.name,
        size: f.size,
        kind: isImage ? "image" : "file",
        previewUrl: isImage ? URL.createObjectURL(f) : undefined,
      });
      if (isImage) {
        // 读为 base64（视觉通道：随请求 images 字段发送）；发送时若仍未读完会补读
        imageFiles.set(id, f);
        void readImageToBase64(id, f, imageDatas, imageFiles);
        continue;
      }
      const reader = new FileReader();
      reader.onload = () => {
        // chip 已移除 / 所有权已转移（入队快照）时不写回，防陈旧缓存
        if (!attachments.value.some((a: ComposerAttachment) => a.id === id)) return;
        let content = String(reader.result ?? "");
        if (content.length > ATTACH_INLINE_CAP) {
          content = `${content.slice(0, ATTACH_INLINE_CAP)}\n${t("console.attachments.inlineTruncated")}`;
        }
        attachmentTexts.set(id, content);
      };
      reader.readAsText(f);
    }
  }

  function clearAttachments() {
    disposeAttachments(composerAttachmentSource());
    attachments.value = [];
  }

  function onRemoveAttachment(id: string) {
    const a = attachments.value.find((x) => x.id === id);
    if (a?.previewUrl) URL.revokeObjectURL(a.previewUrl);
    attachmentTexts.delete(id);
    imageDatas.delete(id);
    imageFiles.delete(id);
    attachments.value = attachments.value.filter((x: ComposerAttachment) => x.id !== id);
  }

  return {
    attachments,
    composerAttachmentSource,
    snapshotForQueue,
    takeQueuedAttachments,
    clearAttachments,
    onRemoveAttachment,
    onFilesSelected,
  };
}
