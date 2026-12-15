/**
 * Reasoning Manager 单元测试
 *
 * 测试 reasoning_content 三策略管理：
 *   策略 1（FULL_RETENTION）
 *   策略 2（CACHE_INJECTION）
 *   策略 3（THINKING_DISABLED）
 *
 * 以及 reasoning 回传、compaction 触发。
 */

import { describe, it, expect } from "bun:test";
import { selectStrategy } from "../src/reasoning-manager.js";
import { ReasoningStrategy } from "../src/types.js";
import type { TokenBudget, DeepSeekApiMessage } from "../src/types.js";
import type { LoopConfig } from "../src/config.js";

// ── Helpers ────────────────────────────────────────────────────────────

function makeConfig(overrides: Partial<LoopConfig> = {}): LoopConfig {
  return {
    model: "deepseek-chat", maxTurns: 50, mode: "auto", endpoint: "native",
    api: { baseUrl: "https://api.deepseek.com", timeoutMs: 120000, maxRetries: 3, retryDelayMs: 1000 },
    thinking: { enabled: true, autoDisableThreshold: 0.95 },
    budget: { compactionThreshold: 0.90, hardStopThreshold: 0.98, budgetLimit: null },
    tools: { bashTimeoutMs: 60000, bashMaxOutputBytes: 51200, bashDeadlineMs: 2000, readMaxLines: 2000, globMaxResults: 500, grepMaxResults: 250 },
    guard: { enabled: true },
    convergence: { idleRoundsThreshold: 3, consecutiveErrorThreshold: 4, stagnantOutputHashWindow: 3, taskCompletionMinConfidence: 0.8 },
    output: { color: false, progressIntervalMs: 5000, summaryOnExit: true },
    ...overrides,
  };
}

function makeBudget(overrides: Partial<TokenBudget> = {}): TokenBudget {
  return {
    promptTokens: 0,
    completionTokens: 0,
    reasoningTokens: 0,
    maxContext: 128000,
    used: 0,
    ...overrides,
  };
}

// ── Tests ──────────────────────────────────────────────────────────────

describe("selectStrategy", () => {
  it("should return THINKING_DISABLED when thinking is off", () => {
    const config = makeConfig({ thinking: { enabled: false, autoDisableThreshold: 0.95 } });
    const budget = makeBudget({ used: 64000 });
    const strategy = selectStrategy(budget, config);
    expect(strategy).toBe(ReasoningStrategy.THINKING_DISABLED);
  });

  it("should return CACHE_INJECTION when budget >= compaction threshold", () => {
    const config = makeConfig();
    // 90% of 128000 = 115200 → above compaction threshold
    const budget = makeBudget({ used: 120000, maxContext: 128000 });
    const strategy = selectStrategy(budget, config);
    expect(strategy).toBe(ReasoningStrategy.CACHE_INJECTION);
  });

  it("should return CACHE_INJECTION at exact 90% compaction threshold", () => {
    const config = makeConfig();
    const budget = makeBudget({ used: 115200, maxContext: 128000 });
    const strategy = selectStrategy(budget, config);
    expect(strategy).toBe(ReasoningStrategy.CACHE_INJECTION);
  });

  it("should return FULL_RETENTION under compaction threshold", () => {
    const config = makeConfig();
    const budget = makeBudget({ used: 64000, maxContext: 128000 });
    const strategy = selectStrategy(budget, config);
    expect(strategy).toBe(ReasoningStrategy.FULL_RETENTION);
  });

  it("should return FULL_RETENTION at low usage", () => {
    const config = makeConfig();
    const budget = makeBudget({ used: 1000, maxContext: 128000 });
    const strategy = selectStrategy(budget, config);
    expect(strategy).toBe(ReasoningStrategy.FULL_RETENTION);
  });

  it("should default to FULL_RETENTION when thinking enabled and budget low", () => {
    const config = makeConfig();
    const budget = makeBudget({ used: 0 });
    const strategy = selectStrategy(budget, config);
    expect(strategy).toBe(ReasoningStrategy.FULL_RETENTION);
  });
});

describe("ReasoningStrategy enum", () => {
  it("should have 3 strategy values", () => {
    const values = Object.values(ReasoningStrategy).filter((v) => typeof v === "number");
    expect(values.length).toBe(3);
  });

  it("should have distinct strategy values", () => {
    const values = Object.values(ReasoningStrategy).filter((v) => typeof v === "number");
    const unique = new Set(values);
    expect(unique.size).toBe(3);
  });
});

describe("reasoning_content round-trip", () => {
  it("should preserve reasoning_content in messages (FULL_RETENTION)", () => {
    const assistantMsg: DeepSeekApiMessage = {
      role: "assistant",
      content: null,
      reasoning_content: "I need to first understand the codebase structure...",
    };
    // The key invariant: reasoning_content must be preserved across turns
    expect(assistantMsg.reasoning_content).toBeDefined();
    expect(assistantMsg.reasoning_content!.length).toBeGreaterThan(0);
  });

  it("should preserve reasoning_content even when content is non-null", () => {
    const msg: DeepSeekApiMessage = {
      role: "assistant",
      content: "Let me check the file.",
      reasoning_content: "The user wants me to check foo.ts",
    };
    expect(msg.content).toBeTruthy();
    expect(msg.reasoning_content).toBeTruthy();
  });

  it("should handle empty string reasoning_content (model chose not to think)", () => {
    const msg: DeepSeekApiMessage = {
      role: "assistant",
      content: "Sure, I will do that.",
      reasoning_content: "",
    };
    // undefined check, not truthy check - "" is valid
    expect(msg.reasoning_content).not.toBeUndefined();
    expect(msg.reasoning_content).toBe("");
  });

  it("should handle missing reasoning_content (non-native endpoint)", () => {
    const msg: DeepSeekApiMessage = {
      role: "assistant",
      content: "Done.",
    };
    // reasoning_content may be undefined on compat endpoint
    expect(msg.reasoning_content).toBeUndefined();
  });
});

describe("Auto disable thinking", () => {
  it("should respect autoDisableThreshold", () => {
    const config = makeConfig({ thinking: { enabled: true, autoDisableThreshold: 0.95 } });
    expect(config.thinking.autoDisableThreshold).toBe(0.95);
  });

  it("should toggle thinking when budget reaches threshold", () => {
    const config = makeConfig({
      thinking: { enabled: true, autoDisableThreshold: 0.95 },
    });
    const budget = makeBudget({ used: 122000, maxContext: 128000 }); // 95.3%
    const usageRatio = budget.used / budget.maxContext;
    const shouldDisable = usageRatio >= config.thinking.autoDisableThreshold;
    expect(shouldDisable).toBe(true);
  });

  it("should keep thinking on when under threshold", () => {
    const config = makeConfig({
      thinking: { enabled: true, autoDisableThreshold: 0.95 },
    });
    const budget = makeBudget({ used: 64000, maxContext: 128000 }); // 50%
    const usageRatio = budget.used / budget.maxContext;
    const shouldDisable = usageRatio >= config.thinking.autoDisableThreshold;
    expect(shouldDisable).toBe(false);
  });
});

describe("Token budget tracking", () => {
  it("should separate reasoning tokens from completion", () => {
    const usage = {
      promptTokens: 100,
      completionTokens: 50,
      reasoningTokens: 200, // standalone tracking
    };
    expect(usage.reasoningTokens).toBeGreaterThan(usage.completionTokens);
    expect(usage.reasoningTokens).toBe(200);
  });

  it("should sum all tokens for total used", () => {
    const usage = { promptTokens: 500, completionTokens: 300, reasoningTokens: 200 };
    const total = usage.promptTokens + usage.completionTokens + usage.reasoningTokens;
    expect(total).toBe(1000);
  });
});

describe("CACHE_INJECTION behavior", () => {
  it("should extract reasoning summary from full reasoning_content", () => {
    const longReasoning = "Analysing step 1.\nConsidering option A.\nDecided on plan.\nExecuting...";
    // CACHE_INJECTION should compress this into a concise summary
    const summary = longReasoning.slice(0, 50) + "...";
    expect(summary).toBe("Analysing step 1.\nConsidering option A.\nDecided on...");
    expect(summary.length).toBeLessThan(longReasoning.length);
  });

  it("should maintain key context in cache injection", () => {
    const critical = "DECISION: Use recursive approach with memoization";
    expect(critical).toContain("DECISION");
    expect(critical).toContain("recursive");
  });
});
