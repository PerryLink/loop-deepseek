/**
 * 消息构建器——messages[] 数组的全生命周期管理
 *
 * 职责：
 *   - 构建初始 messages（system prompt + user task）
 *   - 将 API 响应追加为 assistant 消息
 *   - 将 tool 执行结果追加为 tool 消息
 *   - 将内部 Message[] 转换为 API 请求格式（★ reasoning_content 回传核心）
 *
 * ★ 关键：reasoning_content 回传使用 !== undefined 检测而非 truthy
 *        空字符串 "" 是合法值——表示"模型选择不思考"
 *
 * @module message-builder
 */

import { createHash } from "node:crypto";
import type {
  Message,
  DeepSeekApiMessage,
  ApiResponse,
} from "./types.js";

// ============================================================================
// §1 — System Prompt 模板
// ============================================================================

/** 内置 system prompt——发送给 DeepSeek 模型的系统指令 */
export const SYSTEM_PROMPT = `You are an autonomous AI agent running in a ReAct loop.
You have access to tools (bash, read, write, edit, glob, grep) to interact
with the file system and execute commands.

Core rules:
1. THINK before you act. Use the thinking/reasoning block to plan.
2. You can call MULTIPLE tools in one response—they will be executed sequentially.
3. NEVER guess file contents. Use read/grep/glob to examine files first.
4. When done with ALL tasks and NO further tool calls are needed, respond with
   a summary of what was accomplished. Do NOT call tools in your final message.
5. If you encounter an error, reason about it and try an alternative approach.
6. Write COMPLETE, PRODUCTION-QUALITY code. No placeholders, no "TODO", no stubs.
7. After each file write, verify by reading the file back.`;

// ============================================================================
// §2 — 公开函数
// ============================================================================

/**
 * 构建初始 messages 数组。
 *
 * 顺序：system message → user message（任务描述）
 *
 * @param task - 用户自然语言任务描述
 * @returns 包含 system + user 两条消息的数组
 */
export function buildInitialMessages(task: string): Message[] {
  return [
    {
      role: "system",
      content: SYSTEM_PROMPT,
    },
    {
      role: "user",
      content: task,
    },
  ];
}

/**
 * 将 API 响应追加为 assistant 消息。
 *
 * ★ 关键行为：
 *   - reasoning_content !== undefined 时始终携带（包括空字符串 ""）
 *   - content 可能为 null（纯 thinking 轮次）
 *   - tool_calls 仅在数组非空时携带
 *
 * @param response - API 调用返回的解析结果
 * @param messages - 目标 messages 数组（原地修改）
 */
export function appendAssistant(
  response: ApiResponse,
  messages: Message[]
): void {
  const msg: Message = {
    role: "assistant",
    content: response.content,
  };

  // ★ 核心：reasoning_content 使用 !== undefined 检测
  // 空字符串 "" 是合法值——表示模型选择不思考，仍需回传
  if (response.reasoningContent !== undefined) {
    msg.reasoning_content = response.reasoningContent;
  }

  // tool_calls——仅在数组非空时添加
  if (response.toolCalls.length > 0) {
    msg.tool_calls = response.toolCalls;
  }

  messages.push(msg);
}

/**
 * 将 tool 执行结果追加为 tool 消息。
 *
 * @param toolCallId - 对应 tool call 的 id
 * @param toolName   - 工具名称
 * @param result     - 工具执行结果文本（stdout + stderr 合并，或 error 信息）
 * @param messages   - 目标 messages 数组（原地修改）
 */
export function appendToolResult(
  toolCallId: string,
  toolName: string,
  result: string,
  messages: Message[]
): void {
  messages.push({
    role: "tool",
    content: result,
    tool_call_id: toolCallId,
  });
}

/**
 * 将内部 Message[] 转换为 API 请求格式。
 *
 * ★ 这是 reasoning_content round-trip 的核心实现：
 *   1. 对每个 assistant 消息检查 reasoning_content !== undefined
 *   2. 若存在则携带（包括空字符串 ""）
 *   3. tool 角色消息携带 tool_call_id
 *   4. tool_calls 回传
 *
 * @param messages - 内部消息数组
 * @returns API 请求就绪的消息数组
 */
export function toApiMessages(messages: Message[]): DeepSeekApiMessage[] {
  return messages.map((msg) => {
    const apiMsg: DeepSeekApiMessage = {
      role: msg.role,
      content: msg.content ?? null,
    };

    // ★ 核心：reasoning_content 回传
    // 使用 !== undefined 而非 truthy——
    // 空字符串 "" 是合法值（模型选择不思考）
    if (msg.reasoning_content !== undefined) {
      apiMsg.reasoning_content = msg.reasoning_content;
    }

    // tool_calls 回传
    if (msg.tool_calls && msg.tool_calls.length > 0) {
      apiMsg.tool_calls = msg.tool_calls;
    }

    // tool 角色：携带 tool_call_id
    if (msg.role === "tool" && msg.tool_call_id) {
      apiMsg.tool_call_id = msg.tool_call_id;
    }

    return apiMsg;
  });
}

/**
 * 计算本轮输出的哈希值，用于停滞检测。
 *
 * 将响应内容和所有 tool 结果拼接后取 SHA256 前 16 字符。
 * 若连续 N 轮哈希重复，则判定为停滞（no_progress）。
 *
 * @param content - 模型文本响应（可能为 null）
 * @param toolResults - 本轮所有 tool 执行结果
 * @returns 16 字符十六进制哈希
 */
export function computeHash(
  content: string | null,
  toolResults: { toolName: string; toolCallId: string; content: string }[],
): string {
  const parts: string[] = [];
  parts.push(content ?? "[no_content]");
  for (const tr of toolResults) {
    parts.push(`${tr.toolName}:${tr.content.slice(0, 256)}`);
  }
  return createHash("sha256").update(parts.join("|")).digest("hex").slice(0, 16);
}

/**
 * 查找 messages 数组中最后一个 role="assistant" 的消息。
 *
 * @param messages - 消息数组
 * @returns 最后一个 assistant 消息，若无则返回 null
 */
export function findLastAssistantMessage(
  messages: Message[]
): Message | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === "assistant") return messages[i];
  }
  return null;
}
