/**
 * token-budget 单元测试
 *
 * 测试 Token 预算追踪的分离计数、阈值检查、成本估算。
 */

import { describe, it, expect } from "bun:test";
import { updateBudget, checkThresholds, estimateCost, isBudgetExhausted, compactionTarget } from "../src/token-budget.js";
import type { TokenBudget, ApiUsage } from "../src/types.js";
import type { LoopConfig } from "../src/config.js";

function makeBudget(overrides: Partial<TokenBudget> = {}): TokenBudget {
  return {
    promptTokens: 0, completionTokens: 0, reasoningTokens: 0,
    maxContext: 128000, used: 0,
    ...overrides,
  };
}

function makeConfig(overrides: Partial<LoopConfig> = {}): LoopConfig {
  return {
    model: "deepseek-chat", maxTurns: 50, mode: "auto", endpoint: "native",
    api: { baseUrl: "...", timeoutMs: 120000, maxRetries: 3, retryDelayMs: 1000 },
    thinking: { enabled: true, autoDisableThreshold: 0.95 },
    budget: { compactionThreshold: 0.90, hardStopThreshold: 0.98, budgetLimit: null },
    tools: { bashTimeoutMs: 60000, bashMaxOutputBytes: 51200, bashDeadlineMs: 2000, readMaxLines: 2000, globMaxResults: 500, grepMaxResults: 250 },
    guard: { enabled: true },
    convergence: { idleRoundsThreshold: 3, consecutiveErrorThreshold: 4, stagnantOutputHashWindow: 3, taskCompletionMinConfidence: 0.8 },
    output: { color: false, progressIntervalMs: 5000, summaryOnExit: true },
    ...overrides,
  };
}

describe("token-budget", () => {
  describe("updateBudget", () => {
    it("should accumulate all three token types", () => {
      const budget = makeBudget();
      const usage: ApiUsage = { promptTokens: 1000, completionTokens: 500, reasoningTokens: 2000 };
      updateBudget(budget, usage);
      expect(budget.promptTokens).toBe(1000);
      expect(budget.completionTokens).toBe(500);
      expect(budget.reasoningTokens).toBe(2000);
      expect(budget.used).toBe(3500);
    });

    it("should accumulate across multiple calls", () => {
      const budget = makeBudget();
      updateBudget(budget, { promptTokens: 100, completionTokens: 50, reasoningTokens: 200 });
      updateBudget(budget, { promptTokens: 200, completionTokens: 100, reasoningTokens: 400 });
      expect(budget.used).toBe(1050);
    });
  });

  describe("checkThresholds", () => {
    it("should detect compaction threshold at 90%", () => {
      const budget = makeBudget({ used: 117000, maxContext: 128000 });
      const { compaction, hardStop } = checkThresholds(budget, makeConfig());
      expect(compaction).toBe(true);
      expect(hardStop).toBe(false);
    });

    it("should detect hard stop at 98%", () => {
      const budget = makeBudget({ used: 126000, maxContext: 128000 });
      const { hardStop } = checkThresholds(budget, makeConfig());
      expect(hardStop).toBe(true);
    });
  });

  describe("estimateCost", () => {
    it("should calculate cost with DeepSeek V4 pricing", () => {
      const budget = makeBudget({ promptTokens: 1000000, completionTokens: 1000000, reasoningTokens: 1000000 });
      const cost = estimateCost(budget, 0);
      expect(cost.input).toBeCloseTo(0.14, 4);
      expect(cost.output).toBeCloseTo(0.28, 4);
      expect(cost.reasoning).toBeCloseTo(0.55, 4);
    });
  });
});
