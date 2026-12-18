import type { IModelDriver, ModelDriverRequest, ModelStreamChunk } from "./model-driver.js";
import { attributionHeadersForRequest, resolveEndpointHeaders } from "../core/endpoint-headers.js";
import { childTraceparent } from "../core/trace-context.js";
import {
  ClassifiedModelError,
  classifyHttpError,
  classifyModelError,
  createResilientFetch,
  formatModelErrorDetail,
  resolveResiliencePolicy,
  type ResiliencePolicy,
  type ResilientFetchHooks,
} from "./resilience.js";

/** driver 级韧性选项：缺省启用默认策略；`resilience: false` 整体关闭（测试直连用） */
export interface OpenAIDriverOptions {
  resilience?: ResiliencePolicy | false;
  /** fetch 注入点（测试 mock SSE 流用）；缺省全局 fetch */
  fetchImpl?: typeof fetch;
  /** 重试遥测接缝（上层埋点用） */
  onRetry?: ResilientFetchHooks["onRetry"];
}

/**
 * Kimi 思考模型请求参数对齐（官方文档 platform.kimi.com/docs/api/models-overview）：
 * - K3 / K2.7-code / K2.6 的 temperature 固定 1.0、top_p 固定 0.95、惩罚项固定 0，传其他值会报 invalid_request_error；
 * - K3 不支持 thinking 字段，reasoning_effort 仅接受 low / high / max（默认 max）。
 * 部分推理/思考模型锁死采样参数，传入其他值直接 400——按官方约束清洗，
 * 避免陈旧档案残留值打挂请求（合法字符串等异常类型一并清除）。
 */
function sanitizeKimiThinkingPayload(payload: Record<string, unknown>, model: string): void {
  const isKimiThinkingModel = /^kimi-k[23]/i.test(model) || model === "kimi-for-coding";
  if (!isKimiThinkingModel) return;
  if (typeof payload.temperature === "number" ? payload.temperature !== 1.0 : payload.temperature !== undefined) {
    delete payload.temperature;
  }
  if (typeof payload.top_p === "number" ? payload.top_p !== 0.95 : payload.top_p !== undefined) {
    delete payload.top_p;
  }
  if (payload.presence_penalty !== undefined && payload.presence_penalty !== 0) {
    delete payload.presence_penalty;
  }
  if (payload.frequency_penalty !== undefined && payload.frequency_penalty !== 0) {
    delete payload.frequency_penalty;
  }
  // K3 系列（含 kimi-for-coding 订阅）：不支持 thinking；reasoning_effort 枚举收敛
  if (/^kimi-k[23]/i.test(model) || model === "kimi-for-coding") {
    delete payload.thinking;
    if (typeof payload.reasoning_effort === "string") {
      const effort = payload.reasoning_effort;
      if (effort === "minimal") payload.reasoning_effort = "low";
      else if (effort === "medium") payload.reasoning_effort = "high";
      else if (effort !== "low" && effort !== "high" && effort !== "max") {
        delete payload.reasoning_effort;
      }
    }
  }
}

/** 若 s 的尾部是 tag 的不完整前缀（如 "</th"），返回需暂扣到下一 chunk 的长度 */
function partialTagSuffixLength(s: string, tag: string): number {
  const max = Math.min(s.length, tag.length - 1);
  for (let len = max; len > 0; len--) {
    if (s.endsWith(tag.slice(0, len))) return len;
  }
  return 0;
}

/**
 * OpenAI 规范兼容模型驱动 (OpenAICompatibleDriver)
 * 支持 OpenAI、DeepSeek、Qwen、Moonshot、Ollama 及各类兼容网关
 *
 * 韧性（TASK-048）：HTTP 请求经 createResilientFetch 包装——指数退避重试 +
 * Retry-After 尊重 + 响应头前超时；失败上抛 ClassifiedModelError（errorClass 供
 * 上层程序化区分）。流已开始吐字后的错误不透明重跑，仅升级为分类错误。
 */
export class OpenAICompatibleDriver implements IModelDriver {
  private readonly fetchImpl: typeof fetch;

  constructor(
    private apiKey?: string,
    private baseUrl: string = "https://api.openai.com/v1",
    options: OpenAIDriverOptions = {}
  ) {
    const baseFetch = options.fetchImpl ?? fetch;
    if (options.resilience === false) {
      this.fetchImpl = baseFetch;
    } else {
      const policy = resolveResiliencePolicy(options.resilience ?? undefined);
      this.fetchImpl = createResilientFetch(
        baseFetch,
        policy,
        options.onRetry ? { onRetry: options.onRetry } : {}
      );
    }
  }

  async *generateStream(req: ModelDriverRequest): AsyncIterable<ModelStreamChunk> {
    const url = `${this.baseUrl.replace(/\/+$/, "")}/chat/completions`;

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    // 域名规则：某些网关要额外头、或改用别的鉴权头（Azure 用 api-key）
    const endpoint = resolveEndpointHeaders({
      baseUrl: this.baseUrl,
      protocol: "openai",
      apiKey: this.apiKey,
      sessionId: req.sessionId,
      turnId: req.turnId,
      model: req.model,
    });
    if (this.apiKey && !endpoint.ownsAuth) {
      headers["Authorization"] = `Bearer ${this.apiKey}`;
    }
    Object.assign(headers, endpoint.headers);
    // 归属头：标明请求来自 vuagent（可用 VUAGENT_USER_AGENT(_SUFFIX) 覆盖）
    Object.assign(headers, attributionHeadersForRequest());
    // TASK-098 出站 trace 传播：入站 traceparent 在 AsyncLocalStorage 中时
    // 注入子 span traceparent（同 traceId + 新 span id）；无上下文不加头，
    // 请求形态与注入前逐字节一致（零开销短路）
    const outboundTraceparent = childTraceparent();
    if (outboundTraceparent) {
      headers["traceparent"] = outboundTraceparent;
    }

    const payload: Record<string, unknown> = {
      model: req.model,
      messages: req.messages,
      stream: true,
      stream_options: { include_usage: true },
      ...req.parameters,
    };
    sanitizeKimiThinkingPayload(payload, req.model);

    if (req.tools && req.tools.length > 0) {
      payload.tools = req.tools;
    }

    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
        signal: req.abortSignal,
      });
    } catch (err: unknown) {
      // 调用方主动中止：原样上抛，保留既有中止语义
      if (req.abortSignal?.aborted) throw err;
      const errorClass = classifyModelError(err);
      const msg = err instanceof Error ? err.message : String(err);
      throw new ClassifiedModelError(
        `连接模型 API [${url}] 失败: ${msg}。请检查 API 基础地址 Base URL 或网络连通性。`,
        errorClass
      );
    }

    if (!res.ok) {
      // R6 修复：先读 errText 再分类——400 "maximum context length…" 依赖
      // message 检测，此前分类在读取正文前执行，context_overflow 永远不可达
      const errText = await res.text().catch(() => "");
      const errorClass = classifyHttpError(res.status, errText);
      const detail = formatModelErrorDetail(errText);
      throw new ClassifiedModelError(
        `模型 API 返回错误 (${res.status} ${res.statusText}): ${detail}`,
        errorClass,
        res.status
      );
    }

    if (!res.body) {
      throw new ClassifiedModelError("No response body received from model API", "network", res.status);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder("utf-8");
    let buffer = "";
    let inThinkTag = false;
    let thinkCarry = "";
    /** 最后一个 choice 的 finish_reason（stop/length/tool_calls）：done 透传给调用方 */
    let finishReason: string | undefined;
    /** 是否收到 [DONE] 终止标记：未收到的流结束 = 静默断流（finish=eof） */
    let sawDoneMarker = false;

    try {
      while (true) {
        let readResult: ReadableStreamReadResult<Uint8Array>;
        try {
          readResult = await reader.read();
        } catch (err: unknown) {
          // 诚实重试边界：流已开始吐字后不做透明重跑，仅升级为分类错误上抛
          if (req.abortSignal?.aborted) throw err;
          const errorClass = classifyModelError(err);
          const msg = err instanceof Error ? err.message : String(err);
          throw new ClassifiedModelError(`模型流读取中断: ${msg}`, errorClass, res.status);
        }
        const { done, value } = readResult;
        if (done) {
          // 冲刷 <think> 状态机暂扣的残缺标签字符：流在此结束、后续不会再来，
          // 不冲刷会静默丢字（如正文恰好以 "<thi" 结尾）
          if (thinkCarry) {
            yield inThinkTag
              ? { type: "thought_delta", text: thinkCarry }
              : { type: "text_delta", text: thinkCarry };
            thinkCarry = "";
          }
          // 静默断流判定：无 [DONE] 标记的连接结束 = 异常中断（代理/网关掐断长响应
          // 或 provider 侧超时），不得与正常完成混淆——finish=eof 交给调用方诚实标记
          if (!sawDoneMarker) {
            yield { type: "done", finish: finishReason ?? "eof" };
          }
          break;
        }

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() || "";

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith("data: ")) continue;
          const dataStr = trimmed.slice(6).trim();

          if (dataStr === "[DONE]") {
            sawDoneMarker = true;
            yield { type: "done", ...(finishReason ? { finish: finishReason } : {}) };
            continue;
          }

          try {
            const parsed = JSON.parse(dataStr);

            // 识别流中嵌入的业务错误（如个别国产模型在 HTTP 200 下首包返回 error_code 或 error 对象）
            if (parsed.error || parsed.error_code || (typeof parsed.code === "number" && parsed.code >= 400)) {
              const errObj = (parsed.error && typeof parsed.error === "object") ? parsed.error : parsed;
              const errMsg = errObj.message ?? errObj.error_msg ?? errObj.msg ?? JSON.stringify(errObj);
              const errStatus = typeof errObj.code === "number" ? errObj.code : (typeof parsed.error_code === "number" ? parsed.error_code : undefined);
              const errorClass = errStatus ? classifyHttpError(errStatus, errMsg) : classifyModelError(errMsg);
              throw new ClassifiedModelError(
                `模型流输出错误${errStatus ? ` (${errStatus})` : ""}: ${errMsg}`,
                errorClass,
                errStatus
              );
            }

            const choice = parsed.choices?.[0];
            if (choice && typeof choice.finish_reason === "string") {
              finishReason = choice.finish_reason;
            }

            if (parsed.usage) {
              // 能力运行时 P1：分档计价数据源——缓存命中与推理 token 明细
              //（较新的 usage 细分字段，旧端点缺省 = 分段缺省，计价回落整段单价）
              const usageDetails = parsed.usage as {
                prompt_tokens?: number;
                completion_tokens?: number;
                total_tokens?: number;
                prompt_tokens_details?: { cached_tokens?: unknown };
                completion_tokens_details?: { reasoning_tokens?: unknown };
              };
              yield {
                type: "usage",
                usage: {
                  promptTokens: usageDetails.prompt_tokens ?? 0,
                  completionTokens: usageDetails.completion_tokens ?? 0,
                  totalTokens: usageDetails.total_tokens ?? 0,
                  ...(typeof usageDetails.prompt_tokens_details?.cached_tokens === "number"
                    ? { cachedTokens: usageDetails.prompt_tokens_details.cached_tokens }
                    : {}),
                  ...(typeof usageDetails.completion_tokens_details?.reasoning_tokens === "number"
                    ? { reasoningTokens: usageDetails.completion_tokens_details.reasoning_tokens }
                    : {}),
                },
              };
            }

            if (!choice) continue;

            const delta = choice.delta;
            if (!delta) continue;

            // 思考过程输出增量 (Kimi/DeepSeek reasoning_content、Qwen thought、OpenRouter reasoning_details)
            const reasoning = delta.reasoning_content || delta.reasoning || delta.thought || delta.thinking;
            if (typeof reasoning === "string" && reasoning) {
              yield {
                type: "thought_delta",
                text: reasoning,
              };
            }
            if (Array.isArray(delta.reasoning_details)) {
              for (const part of delta.reasoning_details) {
                const rec = part as { text?: unknown; thinking?: unknown } | null;
                const piece = typeof rec?.text === "string" ? rec.text : typeof rec?.thinking === "string" ? rec.thinking : "";
                if (piece) yield { type: "thought_delta", text: piece };
              }
            }

            // 文本输出增量（支持跨 chunk 拆分的内联 <think>...</think> 标签）
            if (delta.content) {
              let data = thinkCarry + delta.content;
              thinkCarry = "";
              while (data.length > 0) {
                if (inThinkTag) {
                  const closeIdx = data.indexOf("</think>");
                  if (closeIdx >= 0) {
                    const part = data.slice(0, closeIdx);
                    if (part) yield { type: "thought_delta", text: part };
                    inThinkTag = false;
                    data = data.slice(closeIdx + 8);
                  } else {
                    const hold = partialTagSuffixLength(data, "</think>");
                    const emit = data.slice(0, data.length - hold);
                    thinkCarry = data.slice(data.length - hold);
                    if (emit) yield { type: "thought_delta", text: emit };
                    data = "";
                  }
                } else {
                  // 先查开标签再查孤儿闭合：单 chunk 含完整 "<think>…</think>" 对时
                  // 必须走开标签分支（先查闭合会把思考内容误判为正文，评审 Required 回归）
                  const openIdx = data.indexOf("<think>");
                  if (openIdx >= 0) {
                    const before = data.slice(0, openIdx);
                    if (before) yield { type: "text_delta", text: before };
                    inThinkTag = true;
                    data = data.slice(openIdx + 7);
                    continue;
                  }
                  // 孤儿闭合（无配对开标签）：按字面文本透传（不静默删字，与旧行为一致）
                  const closeIdx = data.indexOf("</think>");
                  if (closeIdx >= 0) {
                    const literal = data.slice(0, closeIdx + 8);
                    yield { type: "text_delta", text: literal };
                    data = data.slice(closeIdx + 8);
                    continue;
                  }
                  const hold = partialTagSuffixLength(data, "<think>");
                  const emit = data.slice(0, data.length - hold);
                  thinkCarry = data.slice(data.length - hold);
                  if (emit) yield { type: "text_delta", text: emit };
                  data = "";
                }
              }
            }

            // 工具调用输出增量
            if (delta.tool_calls) {
              for (const tc of delta.tool_calls) {
                yield {
                  type: "tool_call_delta",
                  toolCall: {
                    index: tc.index ?? 0,
                    id: tc.id,
                    name: tc.function?.name,
                    argumentsDelta: tc.function?.arguments,
                  },
                };
              }
            }
          } catch {
            // 忽略非合法 JSON 行
          }
        }
      }
    } finally {
      reader.releaseLock();
    }
  }
}
