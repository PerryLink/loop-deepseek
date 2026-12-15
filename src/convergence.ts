/**
 * loop-deepseek 收敛判断器
 *
 * 实现 shouldTerminate() 含 5 个停止条件 + 2 个附加条件。
 * 每轮结束后调用，返回结构化终止结果。
 *
 * @module convergence
 */

import type {
  LoopState,
  TerminationResult,
  TerminationDiagnostics,
} from "./types.js";
import type { LoopConfig } from "./config.js";
import { checkThresholds, isBudgetExhausted } from "./token-budget.js";

// ============================================================================
// §1 — 收敛判断主函数
// ============================================================================

/**
 * 综合 5+2 个条件判断是否应终止循环。
 *
 * 停止条件（按优先级排序）：
 *   1. task_completed       —— finish_reason="stop" 且无 tool_call（模型已交付）
 *   2. max_turns_reached    —— 达到最大轮次上限
 *   3. budget_exhausted     —— Token 预算或美元预算耗尽
 *   4. guard_blocked_all    —— 本回合所有 tool 被 Guard 拦截
 *   5. no_progress          —— 连续停滞（输出 hash 重复 × N）
 *   6. api_error_unrecoverable —— 连续 bash 错误
 *   user_interrupt 由主循环在每轮开始前检查 state.interrupted。
 *
 * @param state - 循环运行时状态
 * @param config - 运行时配置
 * @returns 结构化终止结果
 */
export function shouldTerminate(
  state: LoopState,
  config: LoopConfig,
): TerminationResult {
  // 0. 生成诊断快照
  const diag = diagnostics(state, config);

  // 1. task_completed —— API 正常结束（finish_reason="stop"）且本回合无 tool_call。
  //    这是“模型明确交付答案”的信号；即使恰好用尽 maxTurns，也应报告完成
  //    而不是 max_turns_reached（否则用户会把成功任务误读为失败）。
  if (
    state.lastFinishReason === "stop" &&
    state.toolCallStatsThisTurn.total === 0
  ) {
    return {
      shouldStop: true,
      reason: "task_completed",
      summary: "模型返回 finish_reason=stop 且未请求工具调用，任务完成",
      priority: 1,
      confidence: 1.0,
    };
  }

  // 2. max_turns_reached（硬限制）
  if (diag.turn >= state.maxTurns) {
    return {
      shouldStop: true,
      reason: "max_turns_reached",
      summary: `已达最大轮次 ${state.maxTurns}`,
      priority: 1,
      confidence: 0.5,
    };
  }

  // 3. budget_exhausted —— token 硬停止 98% + 美元预算
  if (diag.budgetSnapshot.usageRatio >= config.budget.hardStopThreshold) {
    return {
      shouldStop: true,
      reason: "budget_exhausted",
      summary: `Token 用量 ${(diag.budgetSnapshot.usageRatio * 100).toFixed(0)}% >= 硬停止 ${(config.budget.hardStopThreshold * 100).toFixed(0)}%`,
      priority: 2,
      confidence: 1.0,
    };
  }
  if (isBudgetExhausted(state.budget, config)) {
    return {
      shouldStop: true,
      reason: "budget_exhausted",
      summary: `已达美元预算上限 $${config.budget.budgetLimit}`,
      priority: 2,
      confidence: 1.0,
    };
  }

  // 4. guard_blocked_all —— 所有 tool 被拦截且非首轮
  if (
    diag.turn > 1 &&
    diag.toolCallStats.total > 0 &&
    diag.toolCallStats.blocked === diag.toolCallStats.total
  ) {
    return {
      shouldStop: true,
      reason: "guard_blocked_all",
      summary: `本回合 ${diag.toolCallStats.total} 个 tool 全部被 Guard 拦截`,
      priority: 3,
      confidence: 0.9,
    };
  }

  // 5. no_progress —— 停滞检测
  if (state.idleRoundsCounter >= config.convergence.idleRoundsThreshold) {
    return {
      shouldStop: true,
      reason: "no_progress",
      summary: `连续 ${state.idleRoundsCounter} 轮无 tool_call（idle 阈值: ${config.convergence.idleRoundsThreshold}）`,
      priority: 4,
      confidence: 0.85,
    };
  }

  // 停滞输出哈希检测
  if (
    state.recentOutputHashes.length >=
    config.convergence.stagnantOutputHashWindow
  ) {
    const recent = state.recentOutputHashes.slice(
      -config.convergence.stagnantOutputHashWindow,
    );
    if (new Set(recent).size === 1) {
      return {
        shouldStop: true,
        reason: "no_progress",
        summary: `输出停滞——连续 ${config.convergence.stagnantOutputHashWindow} 轮输出相同`,
        priority: 4,
        confidence: 0.9,
      };
    }
  }

  // 6. 连续 bash 错误检测
  if (
    state.consecutiveBashErrors >=
    config.convergence.consecutiveErrorThreshold
  ) {
    return {
      shouldStop: true,
      reason: "api_error_unrecoverable",
      summary: `连续 bash 错误 ${state.consecutiveBashErrors} >= 阈值 ${config.convergence.consecutiveErrorThreshold}`,
      priority: 5,
      confidence: 0.8,
    };
  }

  // 默认继续
  return {
    shouldStop: false,
    reason: null,
    summary: "继续执行",
    priority: 99,
    confidence: 0,
  };
}

// ============================================================================
// §2 — 诊断信息生成
// ============================================================================

/**
 * 生成当前循环状态的诊断快照。
 *
 * 收集以下信息供 shouldTerminate() 综合判断：
 *   - 当前轮次号、空闲轮次计数、连续错误计数
 *   - 最近 N 轮输出哈希值（快照副本，避免外部修改）
 *   - Token 预算快照（使用量、上限、使用率）
 *   - 上一轮 finish_reason
 *   - 本轮 tool 调用统计（总数、拦截数、成功数）
 *
 * @param state - 循环运行时状态
 * @param config - 运行时配置
 * @returns 结构化诊断信息快照
 */
function diagnostics(
  state: LoopState,
  config: LoopConfig,
): TerminationDiagnostics {
  const { compaction, hardStop, usageRatio } = checkThresholds(
    state.budget,
    config,
  );

  return {
    turn: state.turn,
    idleRounds: state.idleRoundsCounter,
    consecutiveErrors: state.consecutiveBashErrors,
    recentOutputHashes: [...state.recentOutputHashes],
    budgetSnapshot: {
      used: state.budget.used,
      maxContext: state.budget.maxContext,
      usageRatio,
    },
    lastFinishReason: state.lastFinishReason,
    toolCallStats: { ...state.toolCallStatsThisTurn },
  };
}
