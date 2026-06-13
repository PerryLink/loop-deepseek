/**
 * loop-deepseek reasoning_content 管理器
 *
 * 实现三策略 reasoning 管理——DeepSeek V4 专属：
 *   策略 1（FULL_RETENTION）：全消息保留——主导策略，99% 场景
 *   策略 2（CACHE_INJECTION）：缓存注入——compaction 恢复时
 *   策略 3（THINKING_DISABLED）：关闭 thinking——极端兜底
 *
 * 核心价值：reasoning_content 跨轮次 round-trip 回传，
 *            避免重复推理浪费 token。
 *
 * @module reasoning-manager
 */

import type {
  Message,
  DeepSeekApiMessage,
  ReasoningStats,
} from "./types.js";
import { ReasoningStrategy } from "./types.js";
import type { LoopConfig } from "./config.js";
import { checkThresholds } from "./token-budget.js";
import type { TokenBudget } from "./types.js";

// ============================================================================
// §1 — 策略选择
// ============================================================================

/**
 * 根据当前 token 预算自动选择 reasoning 管理策略。
 *
 * 决策逻辑：
 *   - 若 thinking 被禁用 → THINKING_DISABLED
 *   - 若 budget >= compaction 阈值 → CACHE_INJECTION（触发压缩）
 *   - 否则 → FULL_RETENTION
 *
 * @param budget - 当前 token 预算
 * @param config - 运行时配置
 * @returns 推荐策略
 */
export function selectStrategy(
  budget: TokenBudget,
  config: LoopConfig,
): ReasoningStrategy {
  if (!config.thinking.enabled) {
    return ReasoningStrategy.THINKING_DISABLED;
  }

  const { compaction } = checkThresholds(budget, config);
  if (compaction) {
    return ReasoningStrategy.CACHE_INJECTION;
  }

  return ReasoningStrategy.FULL_RETENTION;
}

// ============================================================================
// §2 — reasoning_content 回传处理
// ============================================================================

/**
 * 将 API 返回的 reasoning_content 注入 assistant 消息。
 *
 * 这是 reasoning_content round-trip 回传的入口——
 * 确保下一轮 API 调用时 reasoning_content 随消息一同发送。
 *
 * 空字符串 "" 是合法值（模型选择不思考），
 * 通过 !== undefined 检查而非 truthy 检查。
 *
 * @param msg - assistant 消息
 * @param reasoningContent - API 返回的 reasoning_content
 * @returns 更新后的消息
 */
export function injectReasoning(
  msg: Message,
  reasoningContent: string | undefined,
): Message {
  // ★ 空字符串是合法值——保留
  if (reasoningContent !== undefined) {
    msg.reasoning_content = reasoningContent;
  }
  return msg;
}

// ============================================================================
// §3 — 压缩时 reasoning 缓存处理
// ============================================================================

/**
 * Compaction 触发时——将历史 reasoning_content 摘要化存储。
 *
 * 策略 2（CACHE_INJECTION）行为：
 *   1. 收集所有历史消息的 reasoning_content
 *   2. 生成摘要缓存（首 200 字符 + 总长度统计）
 *   3. 从消息中移除详细 reasoning_content 以释放 token
 *   4. 保留最近 3 轮（6 条消息）的 reasoning_content 不变
 *
 * @param messages - 消息历史
 * @param keepLastNTurns - 保留最近 N 轮的 reasoning_content（默认 3）
 * @returns { compactedMessages, cacheSummary }
 */
export function compactReasoningCache(
  messages: Message[],
  keepLastNTurns: number = 3,
): { compactedMessages: Message[]; cacheSummary: string } {
  // 计算要保留的消息数量（1 turn = 2 条消息：assistant + tool）
  const keepCount = keepLastNTurns * 2;
  const cutoff = Math.max(0, messages.length - keepCount);

  let totalLen = 0;
  const summaries: string[] = [];

  for (let i = 0; i < cutoff; i++) {
    const msg = messages[i];
    if (msg.role === "assistant" && msg.reasoning_content) {
      const rc = msg.reasoning_content;
      totalLen += rc.length;
      summaries.push(
        `[Turn ${Math.floor(i / 2) + 1}] reasoning: ${rc.slice(0, 200)}...`,
      );
      // 移除详细内容，保留摘要标记
      msg.reasoning_content = `[CACHED: ${rc.length} chars] ${rc.slice(0, 100)}...`;
    }
  }

  const cacheSummary =
    `[REASONING_CACHE] 压缩了 ${cutoff / 2} 轮次，` +
    `共 ${totalLen} 字符，节省约 ${Math.round(totalLen / 4)} tokens`;

  return { compactedMessages: messages, cacheSummary };
}

// ============================================================================
// §4 — thinking 状态控制
// ============================================================================

/**
 * 根据 token 预算自动决定是否关闭 thinking。
 *
 * 阈值：budget.used >= maxContext * autoDisableThreshold 时关闭。
 *
 * @param budget - 当前预算
 * @param config - 运行时配置
 * @returns true 表示应关闭 thinking
 */
export function shouldDisableThinking(
  budget: TokenBudget,
  config: LoopConfig,
): boolean {
  if (!config.thinking.enabled) return true;
  const ratio = budget.maxContext > 0
    ? budget.used / budget.maxContext
    : 0;
  return ratio >= config.thinking.autoDisableThreshold;
}

// ============================================================================
// §5 — 统计收集
// ============================================================================

/**
 * 收集 reasoning_content 的使用统计。
 */
export function collectReasoningStats(
  apiMessages: DeepSeekApiMessage[],
): ReasoningStats {
  let totalConsumed = 0;
  let totalSaved = 0;
  const cacheHitCount = 0;

  for (const msg of apiMessages) {
    if (msg.role === "assistant" && msg.reasoning_content) {
      totalConsumed += msg.reasoning_content.length;
      // 检查是否有缓存标记
      if (msg.reasoning_content.startsWith("[CACHED:")) {
        // 估算节省的 token（从缓存标记中恢复原始长度）
        const match = msg.reasoning_content.match(/\[CACHED: (\d+) chars\]/);
        if (match) {
          totalSaved += parseInt(match[1], 10) - msg.reasoning_content.length;
        }
      }
    }
  }

  return {
    totalReasoningTokensConsumed: Math.round(totalConsumed / 4),
    totalReasoningTokensSaved: Math.round(totalSaved / 4),
    cacheHitRate: totalConsumed > 0 ? totalSaved / (totalConsumed + totalSaved) : 0,
    currentStrategy: ReasoningStrategy.FULL_RETENTION,
  };
}
