/**
 * convergence 单元测试
 *
 * 测试 shouldTerminate() 的 5+2 停止条件。
 */

import { describe, it, expect } from "bun:test";
import { shouldTerminate } from "../src/convergence.js";
import type { LoopState } from "../src/types.js";
import type { LoopConfig } from "../src/config.js";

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

function makeState(overrides: Partial<LoopState> = {}): LoopState {
  return {
    turn: 1, maxTurns: 50,
    budget: { promptTokens: 0, completionTokens: 0, reasoningTokens: 0, maxContext: 128000, used: 0 },
    messages: [], interrupted: false, idleRoundsCounter: 0,
    consecutiveBashErrors: 0, recentOutputHashes: [], lastFinishReason: null,
    toolCallStatsThisTurn: { total: 0, blocked: 0, succeeded: 0 },
    ...overrides,
  };
}

describe("convergence", () => {
  it("should stop as task_completed when finish_reason=stop and no tool calls", () => {
    const state = makeState({ lastFinishReason: "stop" });
    const result = shouldTerminate(state, makeConfig());
    expect(result.shouldStop).toBe(true);
    expect(result.reason).toBe("task_completed");
  });

  it("should prefer task_completed over max_turns on the final allowed turn", () => {
    const state = makeState({
      turn: 5,
      maxTurns: 5,
      lastFinishReason: "stop",
    });
    const result = shouldTerminate(state, makeConfig({ maxTurns: 5 }));
    expect(result.reason).toBe("task_completed");
  });

  it("should not report task_completed when the turn made tool calls", () => {
    const state = makeState({
      lastFinishReason: "stop",
      toolCallStatsThisTurn: { total: 2, blocked: 0, succeeded: 2 },
    });
    const result = shouldTerminate(state, makeConfig());
    expect(result.shouldStop).toBe(false);
  });

  it("should stop when max turns reached", () => {
    const state = makeState({ turn: 50, maxTurns: 5 });
    const result = shouldTerminate(state, makeConfig());
    expect(result.shouldStop).toBe(true);
    expect(result.reason).toBe("max_turns_reached");
  });

  it("should not stop in early turns", () => {
    const state = makeState({ turn: 1, maxTurns: 50 });
    const result = shouldTerminate(state, makeConfig());
    expect(result.shouldStop).toBe(false);
  });

  it("should stop on budget exhausted (98%)", () => {
    const state = makeState({
      budget: { promptTokens: 0, completionTokens: 0, reasoningTokens: 0, maxContext: 128000, used: 126000 },
    });
    const result = shouldTerminate(state, makeConfig());
    expect(result.shouldStop).toBe(true);
    expect(result.reason).toBe("budget_exhausted");
  });

  it("should stop on idle rounds", () => {
    const state = makeState({ idleRoundsCounter: 3, maxTurns: 50 });
    const config = makeConfig();
    config.convergence.idleRoundsThreshold = 3;
    const result = shouldTerminate(state, config);
    expect(result.shouldStop).toBe(true);
    expect(result.reason).toBe("no_progress");
  });

  it("should stop on stagnant output hash", () => {
    const state = makeState({
      maxTurns: 50,
      recentOutputHashes: ["abc", "abc", "abc"],
    });
    const config = makeConfig();
    config.convergence.stagnantOutputHashWindow = 3;
    const result = shouldTerminate(state, config);
    expect(result.shouldStop).toBe(true);
  });
});
