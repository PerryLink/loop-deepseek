/**
 * loop-deepseek ReAct Loop 主引擎
 *
 * 实现完整的 Thought→Action→Observation 循环。
 * 每轮调用 DeepSeek API → 解析 tool calls → 执行工具 → 观察结果 → 下一轮。
 * 硬 turn limit 兜底，集成 Guard Layer + Token Budget + 收敛判断。
 *
 * @module loop-engine
 */

import type { LoopConfig } from "./config.js";
import type {
  Message,
  LoopState,
  ExitSummary,
  ToolResult,
  ApiResponse,
} from "./types.js";
import { executeTool } from "./tool-registry.js";
import { guardCheckAll } from "./guard-layer.js";
import { updateBudget, checkThresholds } from "./token-budget.js";
import { shouldTerminate } from "./convergence.js";
import {
  appendToolResult,
  appendAssistant,
  computeHash,
} from "./message-builder.js";
import {
  injectReasoning,
  selectStrategy,
  compactReasoningCache,
  shouldDisableThinking,
  collectReasoningStats,
} from "./reasoning-manager.js";

// ============================================================================
// §1 — 核心函数：执行单轮 ReAct
// ============================================================================

/**
 * 执行一次完整的 ReAct 轮次：think → act → observe。
 *
 * 流程：
 *   1. 调用 DeepSeek API（think 阶段）
 *   2. 解析 tool_calls（act 阶段）
 *   3. 对每个 tool_call 执行 Guard 检查
 *   4. 执行通过检查的工具，收集结果（observe 阶段）
 *   5. 更新 Token Budget
 *
 * @param messages - 当前消息历史
 * @param state  - 循环运行时状态
 * @param config - 运行时配置
 * @param chatFn - DeepSeek API 调用函数（依赖注入，便于测试）
 * @returns 更新后的消息历史和本轮的 tool 执行结果
 */
export async function runTurn(
  messages: Message[],
  state: LoopState,
  config: LoopConfig,
  chatFn: (
    msgs: Message[],
    config: LoopConfig
  ) => Promise<ApiResponse>,
): Promise<{
  messages: Message[];
  toolResults: ToolResult[];
  response: ApiResponse;
  terminate: boolean;
  reason: string;
}> {
  // 1. Think —— 调用 API
  const response = await chatFn(messages, config);

  // 追加 assistant 消息
  appendAssistant(response, messages);

  // ★ reasoning-manager: 注入 reasoning_content 到最新 assistant 消息
  const lastMsg = messages[messages.length - 1];
  if (lastMsg && lastMsg.role === "assistant") {
    injectReasoning(lastMsg, response.reasoningContent);
  }

  state.lastFinishReason = response.finishReason;

  // 更新 token 预算
  updateBudget(state.budget, response.usage);

  // ★ reasoning-manager: 检查是否需要关闭 thinking
  if (shouldDisableThinking(state.budget, config)) {
    config.thinking.enabled = false;
    console.log("[loop] thinking 已自动关闭——token 预算超过阈值");
  }

  // ★ reasoning-manager: 选择当前策略并处理压缩
  const strategy = selectStrategy(state.budget, config);
  if (strategy === 2 /* CACHE_INJECTION */) {
    const { cacheSummary } = compactReasoningCache(messages, 3);
    console.log(`[loop] reasoning 缓存压缩: ${cacheSummary}`);
  }

  // 2. 若无 tool_call 则直接返回文本响应
  if (response.toolCalls.length === 0) {
    // 无工具调用的回合仍需更新统计，否则连续 bash 错误不会清零、
    // 输出哈希停滞检测也看不到纯文本回答（见 P2-1）。
    state.toolCallStatsThisTurn = { total: 0, blocked: 0, succeeded: 0 };
    state.consecutiveBashErrors = 0;
    state.recentOutputHashes.push(computeHash(response.content ?? "", []));
    state.idleRoundsCounter++;
    return {
      messages,
      toolResults: [],
      response,
      terminate: false,
      reason: "no_tool_calls",
    };
  }

  // 3. 执行所有 tool_call
  const toolResults: ToolResult[] = [];
  let blockedCount = 0;
  let successCount = 0;

  for (const tc of response.toolCalls) {
    // Guard 检查
    const guardResult = guardCheckAll(
      tc.function.name,
      tc.function.arguments,
      config.mode,
      config,
    );

    if (!guardResult.allow) {
      blockedCount++;
      toolResults.push({
        toolName: tc.function.name,
        toolCallId: tc.id,
        content: `[BLOCKED] ${guardResult.reason}`,
        error: guardResult.reason,
      });
      continue;
    }

    // 执行工具
    try {
      const result = await executeTool(
        tc.function.name,
        tc.function.arguments,
        config,
      );
      toolResults.push(result);
      successCount++;
    } catch (err) {
      const msg = (err as Error).message;
      toolResults.push({
        toolName: tc.function.name,
        toolCallId: tc.id,
        content: `[ERROR] ${msg}`,
        error: msg,
      });
    }
  }

  // 4. 将 tool 结果追加到 messages
  for (const tr of toolResults) {
    appendToolResult(tr.toolCallId, tr.toolName, tr.content, messages);
  }

  // 5. 更新 state 统计
  state.toolCallStatsThisTurn = {
    total: response.toolCalls.length,
    blocked: blockedCount,
    succeeded: successCount,
  };

  // 检测 bash 连续错误
  if (toolResults.some((r) => r.toolName === "bash" && r.error)) {
    state.consecutiveBashErrors++;
  } else {
    state.consecutiveBashErrors = 0;
  }

  // 6. 计算输出哈希（用于停滞检测）
  const hashResult = computeHash(response.content ?? "", toolResults);
  state.recentOutputHashes.push(hashResult);

  return {
    messages,
    toolResults,
    response,
    terminate: false,
    reason: "",
  };
}

// ============================================================================
// §2 — 主循环
// ============================================================================

/**
 * ReAct 主循环——驱动整个 agent 从初始化到终止。
 *
 * 循环流程：
 *   while (turn < maxTurns) {
 *     runTurn()        // think → act → observe
 *     shouldTerminate() // 5+2 停止条件检查
 *   }
 *   buildExitSummary() // 产出退出摘要
 *
 * @param initialMessages - 初始消息（含 system + user）
 * @param config - 运行时配置
 * @param chatFn - API 调用函数
 * @returns 退出摘要
 */
export async function runLoop(
  initialMessages: Message[],
  config: LoopConfig,
  chatFn: (
    msgs: Message[],
    config: LoopConfig
  ) => Promise<ApiResponse>,
): Promise<ExitSummary> {
  // 初始化状态
  const state: LoopState = {
    turn: 0,
    maxTurns: config.maxTurns,
    budget: {
      promptTokens: 0,
      completionTokens: 0,
      reasoningTokens: 0,
      maxContext: 128_000,
      used: 0,
    },
    messages: [...initialMessages],
    interrupted: false,
    idleRoundsCounter: 0,
    consecutiveBashErrors: 0,
    recentOutputHashes: [],
    lastFinishReason: null,
    toolCallStatsThisTurn: { total: 0, blocked: 0, succeeded: 0 },
  };

  let guardBlockCount = 0;

  // 主循环
  while (state.turn < state.maxTurns) {
    state.turn++;

    // 检查用户中断（signal）
    if (state.interrupted) {
      return buildExitSummary(state, "user_interrupt", guardBlockCount);
    }

    const { toolResults, terminate, reason } = await runTurn(
      state.messages,
      state,
      config,
      chatFn,
    );

    // 统计 guard 拦截
    guardBlockCount += toolResults.filter(
      (r) => r.content?.startsWith("[BLOCKED]"),
    ).length;

    // 收敛判断
    const termination = shouldTerminate(state, config);

    if (termination.shouldStop) {
      return buildExitSummary(
        state,
        termination.reason ?? "task_completed",
        guardBlockCount,
      );
    }

    if (terminate) {
      // runTurn 的 terminate=true 表示模型正常交付（reason 仅供日志），
      // 退出状态统一映射为 task_completed。
      void reason;
      return buildExitSummary(state, "task_completed", guardBlockCount);
    }
  }

  // 达到 max_turns
  return buildExitSummary(state, "max_turns", guardBlockCount);
}

// ============================================================================
// §3 — 退出摘要构建
// ============================================================================

/**
 * 构建循环退出摘要。
 *
 * 汇总整个 ReAct 循环的最终状态，包括：
 *   - 总轮次数
 *   - 退出状态（completed / max_turns / budget_exhausted / no_progress / user_interrupt / guard_blocked）
 *   - 三种 token 的消耗量（prompt / completion / reasoning）
 *   - 成本估算（基于 DeepSeek V4 标准定价）
 *   - Guard 拦截次数
 *   - reasoning 缓存命中率
 *   - 退出码（0=正常完成，1=非零退出）
 *
 * @param state - 循环终止时的运行时状态
 * @param status - 退出状态（TerminationReason / 兜底 max_turns / completed）
 * @param guardBlocks - Guard Layer 累计拦截次数
 * @returns 结构化退出摘要
 */
function buildExitSummary(
  state: LoopState,
  status: ExitSummary["status"],
  guardBlocks: number,
): ExitSummary {
  const { budget } = state;
  const prompt = budget.promptTokens;
  const completion = budget.completionTokens;
  const reasoning = budget.reasoningTokens;
  const totalTokens = prompt + completion + reasoning;

  // 成本估算（DeepSeek V4 定价：$0.14/$0.28/$0.55 per 1M tokens）
  const inputCost = (prompt / 1_000_000) * 0.14;
  const outputCost = (completion / 1_000_000) * 0.28;
  const reasoningCost = (reasoning / 1_000_000) * 0.55;

  // ★ reasoning-manager: 收集 reasoning 统计
  const reasoningStats = collectReasoningStats(state.messages as unknown as import("./types.js").DeepSeekApiMessage[]);

  return {
    totalTurns: state.turn,
    status,
    tokens: { prompt, completion, reasoning, total: totalTokens },
    cost: {
      input: inputCost,
      output: outputCost,
      reasoning: reasoningCost,
      total: inputCost + outputCost + reasoningCost,
    },
    guardBlocks,
    reasoningCacheHitRate: reasoningStats.cacheHitRate,
    exitCode: status === "task_completed" || status === "completed" ? 0 : 1,
  };
}
