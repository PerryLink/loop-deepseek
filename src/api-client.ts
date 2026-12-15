/**
 * DeepSeek API 客户端——HTTP 请求 + SSE streaming 解析
 *
 * 职责：
 *   - HTTP POST 到 DeepSeek API（原生端点 / OpenAI 兼容端点）
 *   - 逐行解析 SSE streaming 响应
 *   - 正确累积 content / reasoning_content / tool_calls / usage
 *   - 错误重试（429 / 5xx 指数退避，4xx 非 429 直接失败）
 *
 * ★ 关键：reasoning_content 使用 !== undefined 检测而非 truthy
 *
 * @module api-client
 */

import type {
  DeepSeekApiMessage,
  ToolCall,
  ToolDefinition,
  ApiResponse,
  ApiUsage,
} from "./types.js";
import type { LoopConfig } from "./config.js";

// ============================================================================
// §1 — 公开接口
// ============================================================================

/**
 * 发送 chat completion 请求到 DeepSeek API，返回解析后的响应。
 *
 * @param messages - 消息数组（含 reasoning_content 回传）
 * @param tools    - 工具定义数组（传给 API 的 tools 参数）
 * @param config   - 运行时配置（端点、超时、重试策略）
 * @returns 解析后的 ApiResponse（content + reasoningContent + toolCalls + usage）
 */
export async function chat(
  messages: DeepSeekApiMessage[],
  tools: ToolDefinition[],
  config: LoopConfig
): Promise<ApiResponse> {
  const url = buildUrl(config);
  const body = buildRequestBody(messages, tools, config);

  let lastError: Error | null = null;

  // 重试循环
  for (let attempt = 0; attempt <= config.api.maxRetries; attempt++) {
    try {
      return await doRequest(url, body, config);
    } catch (err) {
      lastError = err as Error;
      // 4xx 非 429 错误不重试
      if (isNonRetryable(err)) {
        throw err;
      }
      // 最后一次尝试不再等待
      if (attempt < config.api.maxRetries) {
        const delay = config.api.retryDelayMs * Math.pow(2, attempt);
        console.error(
          `[loop-deepseek] API error (attempt ${attempt + 1}/${config.api.maxRetries + 1}), retrying in ${delay}ms...`
        );
        await sleep(delay);
      }
    }
  }

  throw new Error(
    `[loop-deepseek] API request failed after ${config.api.maxRetries + 1} attempts: ${lastError?.message}`
  );
}

// ============================================================================
// §2 — 请求构建
// ============================================================================

/**
 * 根据端点类型构建 API URL。
 *
 * OpenAI 兼容端点：{baseUrl}/v1/chat/completions
 * 原生 DeepSeek 端点：{baseUrl}/chat/completions
 *
 * @param config - 运行时配置（含 endpoint 和 baseUrl）
 * @returns 完整的 API chat completion URL
 */
function buildUrl(config: LoopConfig): string {
  if (config.endpoint === "openai-compat") {
    return `${config.api.baseUrl}/v1/chat/completions`;
  }
  return `${config.api.baseUrl}/chat/completions`;
}

/**
 * 构建 DeepSeek API 的 POST 请求体。
 *
 * 请求体字段：
 *   - model：模型名称
 *   - messages：消息数组（含 reasoning_content 回传）
 *   - stream：始终为 true（SSE 流式响应）
 *   - tools：工具定义数组（仅在非空时添加）
 *   - thinking：仅在原生端点时添加；
 *     { type: "enabled" } 或 { type: "disabled" }
 *
 * @param messages - API 消息数组
 * @param tools - 工具定义数组
 * @param config - 运行时配置
 * @returns POST 请求体 JSON 对象
 */
function buildRequestBody(
  messages: DeepSeekApiMessage[],
  tools: ToolDefinition[],
  config: LoopConfig
): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model: config.model,
    messages,
    stream: true,
  };

  // tools 参数——仅在数组非空时添加
  if (tools.length > 0) {
    body.tools = tools;
  }

  // thinking 参数——仅原生端点支持
  if (config.endpoint === "native") {
    if (config.thinking.enabled) {
      body.thinking = { type: "enabled" };
    } else {
      body.thinking = { type: "disabled" };
    }
  }

  return body;
}

// ============================================================================
// §3 — SSE streaming 解析核心
// ============================================================================

/**
 * 执行单次 HTTP 请求并解析 SSE streaming 响应。
 *
 * 流程：
 *   1. 校验 DEEPSEEK_API_KEY 环境变量
 *   2. 发送 POST 请求（带 Authorization header 和超时控制）
 *   3. 非 2xx 响应抛出错误（含 HTTP 状态码，供外层重试逻辑判断）
 *   4. 将响应体的 ReadableStream 传入 parseSSEStream 逐行解析
 *   5. finally 中清除超时定时器
 *
 * @param url - API 端点 URL
 * @param body - POST 请求体
 * @param config - 运行时配置（含超时设置）
 * @returns 解析后的 ApiResponse
 * @throws HTTP 非 2xx 或网络错误
 */
async function doRequest(
  url: string,
  body: Record<string, unknown>,
  config: LoopConfig
): Promise<ApiResponse> {
  const apiKey = Bun.env.DEEPSEEK_API_KEY;
  if (!apiKey) {
    throw new Error("DEEPSEEK_API_KEY is not set");
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), config.api.timeoutMs);

  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
        Accept: "text/event-stream",
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    // 非 2xx 响应——抛出错误（由外层重试逻辑处理）
    if (!response.ok) {
      const errorText = await response.text().catch(() => "");
      const err = new Error(`HTTP ${response.status}: ${errorText}`);
      (err as unknown as Record<string, unknown>).status = response.status;
      throw err;
    }

    const bodyStream = response.body;
    if (!bodyStream) {
      throw new Error("Response body is null");
    }

    return await parseSSEStream(bodyStream);
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * 逐行解析 SSE (Server-Sent Events) streaming 响应体。
 *
 * SSE 数据格式：
 *   data: {"choices":[{"delta":{"reasoning_content":"..."}}]}
 *   data: {"choices":[{"delta":{"content":"..."}}]}
 *   data: {"choices":[{"delta":{"tool_calls":[...]}}]}
 *   data: {"choices":[{"finish_reason":"stop"}],"usage":{...}}
 *   data: [DONE]
 *
 * ★ 关键解析逻辑：
 *   1. delta.reasoning_content → 累积到 reasoningContent（!== undefined 检查，
 *      确保空字符串 "" 也被正确处理）
 *   2. delta.content → 累积到 content
 *   3. delta.tool_calls → 按 index 合并到 toolCallsMap，支持跨 chunk 拼接
 *      （同一 tool call 的参数可能分多个 chunk 传输）
 *   4. 最后一个 chunk 的 usage → ApiUsage（含 reasoning_tokens）
 *   5. finish_reason → 停止原因
 *
 * @param body - fetch 响应的 ReadableStream
 * @returns 完整解析的 ApiResponse（content + reasoningContent + toolCalls + usage + finishReason）
 */
async function parseSSEStream(
  body: ReadableStream<Uint8Array>
): Promise<ApiResponse> {
  let currentContent = "";
  let currentReasoning = "";
  const toolCallsMap = new Map<number, ToolCall>();

  let usage: ApiUsage = {
    promptTokens: 0,
    completionTokens: 0,
    reasoningTokens: 0,
  };
  let finishReason = "stop";

  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    // 最后一个可能是不完整的行，保留到下次循环
    buffer = lines.pop() ?? "";

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith("data: ")) continue;
      if (trimmed === "data: [DONE]") break;

      try {
        const chunk = JSON.parse(trimmed.slice(6));
        const delta = chunk.choices?.[0]?.delta;

        if (delta) {
          // ★ reasoning_content 累积——使用 !== undefined 而非 truthy
          if (delta.reasoning_content !== undefined) {
            currentReasoning += delta.reasoning_content;
          }

          // content 累积
          if (delta.content) {
            currentContent += delta.content;
          }

          // tool_calls 累积——按 index 合并
          if (delta.tool_calls) {
            for (const tc of delta.tool_calls) {
              const existing = toolCallsMap.get(tc.index);
              if (existing) {
                // 合并到已有的 tool call
                if (tc.id) existing.id = tc.id;
                if (tc.function?.name)
                  existing.function.name += tc.function.name;
                if (tc.function?.arguments)
                  existing.function.arguments += tc.function.arguments;
              } else {
                // 新建 tool call 条目
                toolCallsMap.set(tc.index, {
                  id: tc.id ?? "",
                  type: "function",
                  index: tc.index,
                  function: {
                    name: tc.function?.name ?? "",
                    arguments: tc.function?.arguments ?? "",
                  },
                });
              }
            }
          }
        }

        // finish_reason
        if (chunk.choices?.[0]?.finish_reason) {
          finishReason = chunk.choices[0].finish_reason;
        }

        // ★ usage 提取——最后一个 chunk 含完整 usage
        if (chunk.usage) {
          usage = {
            promptTokens: chunk.usage.prompt_tokens ?? 0,
            completionTokens: chunk.usage.completion_tokens ?? 0,
            reasoningTokens:
              chunk.usage.completion_tokens_details?.reasoning_tokens ?? 0,
          };
        }
      } catch {
        // 忽略无法解析的行
      }
    }
  }

  // 按 index 排序 toolCalls
  const toolCalls = Array.from(toolCallsMap.values()).sort(
    (a, b) => a.index - b.index
  );

  return {
    content: currentContent || null,
    reasoningContent: currentReasoning, // "" 是合法值
    toolCalls,
    finishReason,
    usage,
  };
}

// ============================================================================
// §4 — 错误处理辅助
// ============================================================================

/**
 * 判断 API 错误是否属于不可重试类型。
 *
 * 不可重试：HTTP 4xx 且状态码不是 429（Rate Limit）。
 * 429 和所有 5xx 属于可重试错误。
 *
 * @param err - catch 到的错误对象，需含 status 属性
 * @returns true 表示不应重试（4xx 非 429）
 */
function isNonRetryable(err: unknown): boolean {
  const status = (err as Record<string, unknown>)?.status;
  if (typeof status === "number" && status >= 400 && status < 500 && status !== 429) {
    return true;
  }
  return false;
}

/**
 * Promise 风格的延时等待。
 *
 * 用于 API 错误重试的指数退避等待，
 * 在 setTimeout 基础上封装为 awaitable Promise。
 *
 * @param ms - 等待毫秒数
 * @returns 在指定毫秒后 resolve 的 Promise
 */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
