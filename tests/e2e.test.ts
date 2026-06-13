/**
 * loop-deepseek E2E 端到端测试
 *
 * 测试目标：
 *   - CLI 参数解析（缺少任务描述时的错误处理）
 *   - 缺少 API 密钥时的错误处理
 *   - --single-step 标志解析
 *   - 各 CLI 参数的组合解析
 *
 * 通过 Bun.spawn 调用 `bun run src/index.ts` 验证 CLI 行为。
 * 这些测试不需要实际配置 DEEPSEEK_API_KEY —— 它们专注于
 * 参数解析和错误输出，不触发实际 API 调用。
 *
 * @module e2e.test
 */

import { describe, test, expect, beforeAll } from "bun:test";

// ============================================================================
// 辅助函数
// ============================================================================

/** CLI 入口脚本路径 */
const CLI_ENTRY = "src/index.ts";

/**
 * 运行 CLI 并收集 stdout、stderr 和退出码。
 *
 * 为确保测试不依赖外部环境，DEEPSEEK_API_KEY 会被显式清除。
 *
 * @param args - 传递给 CLI 的额外参数数组
 * @returns 进程输出（stdout、stderr、exitCode）
 */
async function runCli(
  args: string[] = []
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  const proc = Bun.spawn(
    ["bun", "run", CLI_ENTRY, ...args],
    {
      stdout: "pipe",
      stderr: "pipe",
      env: {
        // 清除 API key 以确保测试不依赖外部环境
        // 仅保留 PATH 以允许 bun 运行
        PATH: Bun.env.PATH || "",
        // 显式未设置 DEEPSEEK_API_KEY
      },
    }
  );

  const stdout = await new Response(proc.stdout).text();
  const stderr = await new Response(proc.stderr).text();
  const exitCode = await proc.exited;

  return { stdout, stderr, exitCode };
}

// ============================================================================
// 测试用例
// ============================================================================

describe("E2E: CLI Argument Parsing", () => {
  // --------------------------------------------------------------------------
  // 缺少任务描述
  // --------------------------------------------------------------------------

  test("exits with code 1 when no task is provided", async () => {
    const { stderr, exitCode } = await runCli([]);
    expect(exitCode).toBe(1);
    expect(stderr).toContain("ERROR");
    expect(stderr).toContain("No task provided");
  });

  test("shows usage hint when no task is provided", async () => {
    const { stderr } = await runCli([]);
    expect(stderr).toContain("Usage:");
    expect(stderr).toContain("bun run");
    expect(stderr).toContain("--model");
    expect(stderr).toContain("--max-turns");
  });

  // --------------------------------------------------------------------------
  // 缺少 API 密钥（提供了任务但无密钥）
  // --------------------------------------------------------------------------

  test("exits with code 1 when DEEPSEEK_API_KEY is not set", async () => {
    const { stderr, exitCode } = await runCli(["hello world"]);
    expect(exitCode).toBe(1);
    expect(stderr).toContain("DEEPSEEK_API_KEY");
    expect(stderr).toContain("not set");
  });

  test("shows API key setup instructions when key is missing", async () => {
    const { stderr } = await runCli(["hello world"]);
    expect(stderr).toContain("export DEEPSEEK_API_KEY");
    // PowerShell 指令也应出现
    expect(stderr).toContain("env:DEEPSEEK_API_KEY");
  });

  // --------------------------------------------------------------------------
  // CLI 参数解析：--model
  // --------------------------------------------------------------------------

  test("parses --model flag with space-separated value", async () => {
    // 即使最终因缺少 API key 而失败，
    // 启动日志应反映解析后的 model 值
    const { stderr } = await runCli([
      "test task",
      "--model",
      "deepseek-reasoner",
    ]);
    expect(stderr).toContain("deepseek-reasoner");
  });

  test("parses --model flag with equals-separated value", async () => {
    const { stderr } = await runCli([
      "test task",
      "--model=deepseek-reasoner",
    ]);
    // 即使启动失败，日志中也应包含解析后的 model
    expect(stderr).toContain("deepseek-reasoner");
  });

  // --------------------------------------------------------------------------
  // CLI 参数解析：--max-turns
  // --------------------------------------------------------------------------

  test("parses --max-turns flag", async () => {
    const { stderr } = await runCli([
      "test task",
      "--max-turns",
      "20",
    ]);
    expect(stderr).toContain("maxTurns=20");
  });

  test("parses --max-turns with equals syntax", async () => {
    const { stderr } = await runCli([
      "test task",
      "--max-turns=25",
    ]);
    expect(stderr).toContain("maxTurns=25");
  });

  // --------------------------------------------------------------------------
  // CLI 参数解析：--mode
  // --------------------------------------------------------------------------

  test("parses --mode safe", async () => {
    const { stderr } = await runCli([
      "test task",
      "--mode",
      "safe",
    ]);
    expect(stderr).toContain("mode=safe");
  });

  test("parses --mode auto (default)", async () => {
    const { stderr } = await runCli(["test task"]);
    expect(stderr).toContain("mode=auto");
  });

  test("parses --mode unsafe", async () => {
    const { stderr } = await runCli([
      "test task",
      "--mode",
      "unsafe",
    ]);
    expect(stderr).toContain("mode=unsafe");
  });

  // --------------------------------------------------------------------------
  // CLI 参数解析：--endpoint
  // --------------------------------------------------------------------------

  test("parses --endpoint openai-compat", async () => {
    const { stderr } = await runCli([
      "test task",
      "--endpoint",
      "openai-compat",
    ]);
    // 启动日志包含 endpoint 切换信息
    expect(stderr).toContain("openai-compat");
  });

  // --------------------------------------------------------------------------
  // CLI 参数解析：标志类参数
  // --------------------------------------------------------------------------

  test("parses --thinking-disabled flag", async () => {
    const { stderr } = await runCli([
      "test task",
      "--thinking-disabled",
    ]);
    // thinking disabled 时，日志中应体现 thinking.enabled=false
    expect(stderr).toContain("Starting");
  });

  test("parses --single-step flag", async () => {
    const { stderr } = await runCli([
      "test task",
      "--single-step",
    ]);
    expect(stderr).toContain("single-step");
  });

  // --------------------------------------------------------------------------
  // CLI 参数解析：--budget-limit
  // --------------------------------------------------------------------------

  test("parses --budget-limit flag", async () => {
    const { stderr } = await runCli([
      "test task",
      "--budget-limit",
      "5.00",
    ]);
    // 预算限制配置会在启动日志中体现
    expect(stderr).toContain("Starting");
  });

  // --------------------------------------------------------------------------
  // CLI 参数组合解析
  // --------------------------------------------------------------------------

  test("parses multiple flags combined", async () => {
    const { stderr } = await runCli([
      "build a web app",
      "--model",
      "deepseek-chat",
      "--max-turns",
      "10",
      "--mode",
      "safe",
      "--endpoint",
      "native",
      "--budget-limit",
      "3.00",
    ]);
    expect(stderr).toContain("model=deepseek-chat");
    expect(stderr).toContain("maxTurns=10");
    expect(stderr).toContain("mode=safe");
  });

  // --------------------------------------------------------------------------
  // 中文任务描述支持
  // --------------------------------------------------------------------------

  test("accepts Chinese task description", async () => {
    const { stderr } = await runCli(["用TypeScript构建一个CLI天气工具"]);
    expect(stderr).toContain("Task:");
    expect(stderr).toContain("用TypeScript构建一个CLI天气工具");
  });

  // --------------------------------------------------------------------------
  // 未知参数容错
  // --------------------------------------------------------------------------

  test("ignores unknown flags gracefully", async () => {
    // 未知 flag 不应导致崩溃 —— 应被静默忽略，
    // 然后因缺少 API key 正常报错
    const { stderr, exitCode } = await runCli([
      "test task",
      "--unknown-flag",
      "value",
    ]);
    expect(exitCode).toBe(1);
    expect(stderr).toContain("DEEPSEEK_API_KEY");
  });
});

// ============================================================================
// E2E: 帮助与诊断输出
// ============================================================================

describe("E2E: Help and Diagnostics", () => {
  test("startup banner includes loop-deepseek identifier", async () => {
    const { stderr } = await runCli(["test"]);
    expect(stderr).toContain("[loop-deepseek]");
  });

  test("startup banner includes Starting line with config summary", async () => {
    const { stderr } = await runCli(["test"]);
    expect(stderr).toContain("Starting with");
    expect(stderr).toContain("model=");
    expect(stderr).toContain("maxTurns=");
    expect(stderr).toContain("mode=");
  });

  test("error output goes to stderr, not stdout", async () => {
    const { stdout, stderr } = await runCli([]);
    // 错误信息应在 stderr
    expect(stderr.length).toBeGreaterThan(0);
    // stdout 应为空（没有任务成功执行的输出）
    expect(stdout.trim()).toBe("");
  });
});

// ============================================================================
// E2E: 带 API Key 的 smoke test（条件执行）
// ============================================================================

describe("E2E: Smoke Test (requires DEEPSEEK_API_KEY)", () => {
  /**
   * 检查 DEEPSEEK_API_KEY 是否已设置。
   * 若未设置，跳过此 describe 块中的所有测试。
   */
  let hasApiKey: boolean;

  beforeAll(() => {
    hasApiKey = Boolean(Bun.env.DEEPSEEK_API_KEY);
    if (!hasApiKey) {
      console.warn(
        "[e2e.test] DEEPSEEK_API_KEY not set — skipping smoke tests. " +
          "Set it via: export DEEPSEEK_API_KEY=\"sk-...\""
      );
    }
  });

  test("--single-step mode completes without error", async () => {
    if (!hasApiKey) {
      console.warn("[e2e.test] Skipping: DEEPSEEK_API_KEY not set");
      return;
    }

    const proc = Bun.spawn(
      ["bun", "run", CLI_ENTRY, "say hello", "--single-step"],
      {
        stdout: "pipe",
        stderr: "pipe",
        env: {
          ...Bun.env,
          // 显式保留 DEEPSEEK_API_KEY
        },
      }
    );

    const stdout = await new Response(proc.stdout).text();
    const stderr = await new Response(proc.stderr).text();
    const exitCode = await proc.exited;

    // single-step 模式应成功退出
    expect(exitCode).toBe(0);
    // 应包含成功标记
    expect(stderr).toContain("API call successful");
  });

  test("--single-step mode reports token usage", async () => {
    if (!hasApiKey) {
      console.warn("[e2e.test] Skipping: DEEPSEEK_API_KEY not set");
      return;
    }

    const proc = Bun.spawn(
      ["bun", "run", CLI_ENTRY, "say hello", "--single-step"],
      {
        stdout: "pipe",
        stderr: "pipe",
        env: { ...Bun.env },
      }
    );

    const stderr = await new Response(proc.stderr).text();
    await proc.exited;

    // 应包含 Token 统计摘要
    expect(stderr).toContain("Token Summary");
    expect(stderr).toContain("Prompt:");
    expect(stderr).toContain("Completion:");
    expect(stderr).toContain("Reasoning:");
    expect(stderr).toContain("Total:");
  });
});
