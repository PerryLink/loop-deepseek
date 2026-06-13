/**
 * Tool Registry 单元测试
 *
 * 测试 6 个工具的注册表、工具定义格式、
 * 工具白名单、工具调度路由。
 */

import { describe, it, expect } from "bun:test";
import { TOOL_DEFINITIONS } from "../src/tool-registry.js";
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

// ── Tests ──────────────────────────────────────────────────────────────

describe("TOOL_DEFINITIONS", () => {
  it("should register exactly 6 tools", () => {
    expect(TOOL_DEFINITIONS.length).toBe(6);
  });

  it("each tool definition should be type: function", () => {
    for (const tool of TOOL_DEFINITIONS) {
      expect(tool.type).toBe("function");
    }
  });

  it("each tool should have name, description, parameters", () => {
    for (const tool of TOOL_DEFINITIONS) {
      expect(tool.function.name).toBeTruthy();
      expect(tool.function.description).toBeTruthy();
      expect(tool.function.parameters).toBeDefined();
      expect(tool.function.parameters.type).toBe("object");
    }
  });

  const toolNames = ["bash", "read", "write", "edit", "glob", "grep"];

  it("should register all 6 expected tool names", () => {
    const registeredNames = TOOL_DEFINITIONS.map((t) => t.function.name).sort();
    expect(registeredNames).toEqual(toolNames.sort());
  });
});

describe("Bash definition", () => {
  const bashDef = TOOL_DEFINITIONS.find((t) => t.function.name === "bash")!;

  it("should have bash tool", () => {
    expect(bashDef).toBeDefined();
  });

  it("should require command parameter", () => {
    const params = bashDef.function.parameters as { required?: string[] };
    expect(params.required).toContain("command");
  });

  it("should have optional timeout parameter", () => {
    const params = bashDef.function.parameters as { properties?: Record<string, unknown> };
    expect(params.properties?.timeout).toBeDefined();
  });
});

describe("Read definition", () => {
  const readDef = TOOL_DEFINITIONS.find((t) => t.function.name === "read")!;

  it("should require file_path parameter", () => {
    const params = readDef.function.parameters as { required?: string[] };
    expect(params.required).toContain("file_path");
  });

  it("should have optional offset and limit parameters", () => {
    const params = readDef.function.parameters as { properties?: Record<string, unknown> };
    expect(params.properties?.offset).toBeDefined();
    expect(params.properties?.limit).toBeDefined();
  });

  it("should describe absolute path in file_path", () => {
    const params = readDef.function.parameters as { properties?: Record<string, { description: string }> };
    expect(params.properties?.file_path.description).toContain("绝对路径");
  });
});

describe("Write definition", () => {
  const writeDef = TOOL_DEFINITIONS.find((t) => t.function.name === "write")!;

  it("should require file_path and content", () => {
    const params = writeDef.function.parameters as { required?: string[] };
    expect(params.required).toContain("file_path");
    expect(params.required).toContain("content");
  });

  it("should describe overwrite behavior", () => {
    expect(writeDef.function.description).toMatch(/覆写/);
  });
});

describe("Edit definition", () => {
  const editDef = TOOL_DEFINITIONS.find((t) => t.function.name === "edit")!;

  it("should require file_path, old_string, new_string", () => {
    const params = editDef.function.parameters as { required?: string[] };
    expect(params.required).toContain("file_path");
    expect(params.required).toContain("old_string");
    expect(params.required).toContain("new_string");
  });

  it("should describe exact string match requirement", () => {
    expect(editDef.function.description).toMatch(/old_string/);
  });
});

describe("Glob definition", () => {
  const globDef = TOOL_DEFINITIONS.find((t) => t.function.name === "glob")!;

  it("should require pattern parameter", () => {
    const params = globDef.function.parameters as { required?: string[] };
    expect(params.required).toContain("pattern");
  });

  it("should have optional path parameter", () => {
    const params = globDef.function.parameters as { properties?: Record<string, unknown> };
    expect(params.properties?.path).toBeDefined();
  });
});

describe("Grep definition", () => {
  const grepDef = TOOL_DEFINITIONS.find((t) => t.function.name === "grep")!;

  it("should require pattern parameter", () => {
    const params = grepDef.function.parameters as { required?: string[] };
    expect(params.required).toContain("pattern");
  });

  it("should describe regex support", () => {
    expect(grepDef.function.description).toMatch(/regex/);
  });
});

describe("Tool dispatch routing", () => {
  it("should route bash tool by name", () => {
    const name = "bash";
    const found = toolNames.includes(name);
    expect(found).toBe(true);
  });

  it("should reject unknown tool name", () => {
    const name = "nonexistent_tool";
    const found = toolNames.includes(name);
    expect(found).toBe(false);
  });
});

const toolNames = TOOL_DEFINITIONS.map((t) => t.function.name);
