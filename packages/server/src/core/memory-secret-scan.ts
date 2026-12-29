import { maskSecretValue } from "./result-digest.js";

/**
 * 工作区记忆 · secret 扫描（TASK-179，设计 workspace-memory-design.md §5.2/§7）。
 *
 * secret-store 现状是 ref 制存取 + maskSecretValue 脱值，没有任意文本扫描器——
 * 因此记忆写入口用「高置信规则 + 命中即拒绝」口径（不静默改写、不自动降级保存），
 * 读出口（recall 返回 / digest 注入）做同规则替换打码兜底（防历史脏数据）。
 * 只收高置信模式（误杀会伤记忆可用性）；规则集实现期与 secret-store 口径收敛。
 */
const SECRET_PATTERNS: Array<{ label: string; re: RegExp }> = [
  { label: "私钥块", re: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/ },
  { label: "OpenAI 风格 API Key", re: /\bsk-[A-Za-z0-9_-]{20,}\b/ },
  { label: "Stripe Key", re: /\b[sp]k_(?:live|test)_[0-9a-zA-Z]{16,}\b/ },
  { label: "GitHub Token", re: /\bgh[pousr]_[A-Za-z0-9]{30,}\b/ },
  { label: "Slack Token", re: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/ },
  { label: "AWS AccessKeyId", re: /\bAKIA[0-9A-Z]{16}\b/ },
  { label: "JWT", re: /\beyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/ },
  { label: "Bearer 凭据", re: /\bBearer\s+[A-Za-z0-9._~+/=-]{20,}/i },
];

/** 扫描结果：命中标签 + 打码后的样例（错误信息只出示打码形态，不回显原文） */
export interface SecretScanHit {
  label: string;
  maskedSample: string;
}

/** 写入口径：命中即拒绝（抛错方由调用方承担——错误信息含打码样例与 secretStore 指引） */
export function scanSecretHit(...texts: Array<string | undefined>): SecretScanHit | null {
  for (const text of texts) {
    if (!text) continue;
    for (const { label, re } of SECRET_PATTERNS) {
      const m = re.exec(text);
      if (m) return { label, maskedSample: maskSecretValue(m[0]) };
    }
  }
  return null;
}

/** 读出口径：同规则替换打码（防历史脏数据流出到模型上下文） */
export function redactSecrets(text: string): string {
  let out = text;
  for (const { re } of SECRET_PATTERNS) {
    out = out.replace(re, (m) => maskSecretValue(m));
  }
  return out;
}
