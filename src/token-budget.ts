/**
 * loop-deepseek Token 预算管理
 *
 * 分离计数 reasoning_tokens / completion_tokens / prompt_tokens。
 * 双阈值策略：90% pacing 压缩提示 → 98% 硬停止。
 *
 * @module token-budget
 */

import type { TokenBudget, ApiUsage } from "./types.js";
import type { LoopConfig } from "./config.js";

// ============================================================================
// §1 — 预算更新
// ============================================================================

/**
 * 将单次 API 调用的 token 用量累加到预算追踪器中。
 *
 * @param budget - 当前预算状态（原地修改）
 * @param usage - 本次 API 调用用量
 */
export function updateBudget(
  budget: TokenBudget,
  usage: ApiUsage,
): void {
  budget.promptTokens += usage.promptTokens;
  budget.completionTokens += usage.completionTokens;
  budget.reasoningTokens += usage.reasoningTokens;
  budget.used = budget.promptTokens + budget.completionTokens + budget.reasoningTokens;
}

// ============================================================================
// §2 — 阈值检查
// ============================================================================

/**
 * 检查当前 token 使用量是否达到各阈值。
 *
 * @param budget - 当前预算状态
 * @param config - 运行时配置（含 compactionThreshold / hardStopThreshold）
 * @returns { compaction: boolean, hardStop: boolean, usageRatio: number }
 */
export function checkThresholds(
  budget: TokenBudget,
  config: LoopConfig,
): { compaction: boolean; hardStop: boolean; usageRatio: number } {
  const usageRatio = budget.maxContext > 0
    ? budget.used / budget.maxContext
    : 0;

  return {
    compaction: usageRatio >= config.budget.compactionThreshold,
    hardStop: usageRatio >= config.budget.hardStopThreshold,
    usageRatio,
  };
}

// ============================================================================
// §3 — 成本估算
// ============================================================================

/**
 * 估算当前消耗的总成本（美元）。
 *
 * DeepSeek V4 标准定价：
 *   - 输入：$0.14 / 1M tokens（命中缓存 $0.014）
 *   - 输出：$0.28 / 1M tokens
 *   - reasoning：$0.55 / 1M tokens
 *
 * @param budget - 当前预算状态
 * @param cacheHitRate - reasoning 缓存命中率（0-1）
 * @returns 估算成本（美元）
 */
export function estimateCost(
  budget: TokenBudget,
  cacheHitRate: number = 0,
): { input: number; output: number; reasoning: number; total: number } {
  const inputCost = (budget.promptTokens / 1_000_000) * 0.14;
  const outputCost = (budget.completionTokens / 1_000_000) * 0.28;
  // reasoning 缓存命中时成本降低 90%
  const reasoningCost = (budget.reasoningTokens / 1_000_000)
    * (0.55 * (1 - cacheHitRate) + 0.055 * cacheHitRate);

  return {
    input: inputCost,
    output: outputCost,
    reasoning: reasoningCost,
    total: inputCost + outputCost + reasoningCost,
  };
}

// ============================================================================
// §4 — Compaction 建议
// ============================================================================

/**
 * 当 token 用量超过 compaction 阈值时，计算需要修剪的 token 数量。
 *
 * 修剪策略建议（按优先级）：
 *   1. 保留 system prompt 不变
 *   2. 摘要较早轮次的 observation 内容
 *   3. 移除 reasoning_content 历史（已在 reasoning-manager 中处理）
 *
 * @param budget - 当前预算状态
 * @param config - 运行时配置
 * @returns 需要释放的 token 数量（0 表示无需压缩）
 */
export function compactionTarget(
  budget: TokenBudget,
  config: LoopConfig,
): { needed: number; threshold: number } {
  const target = Math.floor(
    budget.maxContext * config.budget.compactionThreshold * 0.7,
  );
  const needed = Math.max(0, budget.used - target);
  return { needed, threshold: target };
}

// ============================================================================
// §5 — 预算限制检查（美元硬上限）
// ============================================================================

/**
 * 检查是否超过美元预算上限。
 *
 * @param budget - 当前预算状态
 * @param config - 运行时配置
 * @returns true 如果已超限
 */
export function isBudgetExhausted(
  budget: TokenBudget,
  config: LoopConfig,
): boolean {
  if (config.budget.budgetLimit === null) return false;
  const { total } = estimateCost(budget);
  return total >= config.budget.budgetLimit;
}
