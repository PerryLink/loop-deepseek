/**
 * loop-deepseek CLI 入口——完整 ReAct 循环引擎
 *
 * 职责：
 *   - 解析命令行参数（Bun.argv）
 *   - 校验环境变量（DEEPSEEK_API_KEY）
 *   - 加载配置（config.loadConfig）
 *   - 默认模式：完整 ReAct 循环（loop-engine.runLoop）
 *   - --single-step 模式：单次 API 调用验证（M1 保留）
 *   - 输出 EXIT 摘要（token 消耗 + 成本估算）
 *
 * 用法示例：
 *   bun run src/index.ts "say hello in 3 languages"
 *   bun run src/index.ts "Build a Python CLI tool" --max-turns 50 --mode auto
 *   bun run src/index.ts "test" --single-step  # M1 验证模式
 *
 * @module main
 */

import { loadConfig } from "./config.js";
import { chat } from "./api-client.js";
import { buildInitialMessages, toApiMessages } from "./message-builder.js";
import { runLoop } from "./loop-engine.js";
import { TOOL_DEFINITIONS } from "./tool-registry.js";
import type { CliArgs, Message } from "./types.js";

// ============================================================================
// §1 — CLI 参数解析
// ============================================================================

/**
 * 从 Bun.argv 解析命令行参数。
 *
 * 支持格式：
 *   bun run src/index.ts "task description" --model deepseek-chat --max-turns 10
 *
 * 命名参数（--flag value 或 --flag=value）：
 *   --model, --max-turns, --mode, --endpoint,
 *   --thinking-disabled, --budget-limit
 *
 * 位置参数：第一个非 -- 开头的参数为任务描述
 */
function parseArgs(): CliArgs {
  const args = Bun.argv.slice(2); // 跳过 bun 和脚本路径
  const cliArgs: CliArgs = {
    task: "",
  };

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];

    if (arg === "--model" || arg === "--model=") {
      cliArgs.model = arg.includes("=") ? arg.split("=")[1] : args[++i];
    } else if (arg.startsWith("--model=")) {
      cliArgs.model = arg.split("=")[1];
    } else if (arg === "--max-turns" || arg === "--max-turns=") {
      const val = arg.includes("=") ? arg.split("=")[1] : args[++i];
      cliArgs.maxTurns = parseInt(val, 10);
    } else if (arg.startsWith("--max-turns=")) {
      cliArgs.maxTurns = parseInt(arg.split("=")[1], 10);
    } else if (arg === "--mode" || arg === "--mode=") {
      const val = (arg.includes("=") ? arg.split("=")[1] : args[++i]) as
        | "safe"
        | "auto"
        | "unsafe";
      cliArgs.mode = val;
    } else if (arg.startsWith("--mode=")) {
      cliArgs.mode = arg.split("=")[1] as "safe" | "auto" | "unsafe";
    } else if (arg === "--endpoint" || arg === "--endpoint=") {
      const val = (arg.includes("=") ? arg.split("=")[1] : args[++i]) as
        | "native"
        | "openai-compat";
      cliArgs.endpoint = val;
    } else if (arg.startsWith("--endpoint=")) {
      cliArgs.endpoint = arg.split("=")[1] as "native" | "openai-compat";
    } else if (arg === "--thinking-disabled") {
      cliArgs.thinkingDisabled = true;
    } else if (arg === "--budget-limit" || arg === "--budget-limit=") {
      const val = arg.includes("=") ? arg.split("=")[1] : args[++i];
      cliArgs.budgetLimit = parseFloat(val);
    } else if (arg.startsWith("--budget-limit=")) {
      cliArgs.budgetLimit = parseFloat(arg.split("=")[1]);
    } else if (arg === "--single-step") {
      cliArgs.singleStep = true;
    } else if (!arg.startsWith("-")) {
      // 位置参数——任务描述
      cliArgs.task = arg;
    }
  }

  return cliArgs;
}

// ============================================================================
// §2 — 入口函数
// ============================================================================

async function main(): Promise<void> {
  // 1. 解析参数
  const cliArgs = parseArgs();

  if (!cliArgs.task) {
    console.error(
      "[loop-deepseek] ERROR: No task provided.\n" +
        "  Usage: bun run src/index.ts \"your task description\" [options]\n" +
        "  Options: --model, --max-turns, --mode, --endpoint, --thinking-disabled, --budget-limit, --single-step"
    );
    process.exit(1);
  }

  // 2. 加载配置并打印启动参数（在 API key 校验之前，
  //    这样即使缺 key，用户也能从日志确认命令行参数已被正确解析）
  const config = loadConfig(cliArgs);

  console.error(
    `[loop-deepseek] Starting with model=${config.model}, maxTurns=${config.maxTurns}, mode=${config.mode}, endpoint=${config.endpoint}${cliArgs.singleStep ? ", single-step" : ""}`
  );
  console.error(`[loop-deepseek] Task: ${cliArgs.task}`);

  // 3. 校验 API Key
  const apiKey = Bun.env.DEEPSEEK_API_KEY;
  if (!apiKey) {
    console.error(
      "[loop-deepseek] ERROR: DEEPSEEK_API_KEY is not set.\n" +
        "  Set it via: export DEEPSEEK_API_KEY=\"sk-your-key\"\n" +
        "  Or in PowerShell: $env:DEEPSEEK_API_KEY=\"sk-your-key\""
    );
    process.exit(1);
  }

  // 4. 构建初始消息
  const messages = buildInitialMessages(cliArgs.task);

  // ★ chatFn 适配器——桥接 Message[] → DeepSeekApiMessage[] 并注入工具定义
  //   runLoop 内部期望 (Message[], LoopConfig) => Promise<ApiResponse>
  //   实际 chat() 签名为 (DeepSeekApiMessage[], ToolDefinition[], LoopConfig) => Promise<ApiResponse>
  const chatFn = (msgs: Message[], cfg: typeof config) => {
    const apiMsgs = toApiMessages(msgs);
    return chat(apiMsgs, TOOL_DEFINITIONS, cfg);
  };

  // 5. 根据模式选择执行路径
  if (cliArgs.singleStep) {
    // --single-step 模式：单次 API 调用验证（M1 行为保留）
    console.error(`[loop-deepseek] (--single-step mode: single-shot API call)`);

    try {
      const apiMessages = toApiMessages(messages);
      const response = await chat(apiMessages, [], config);

      console.error(`\n[loop-deepseek] API call successful`);
      console.error(`[loop-deepseek] Content length: ${response.content?.length ?? 0} chars`);
      console.error(`[loop-deepseek] Reasoning length: ${response.reasoningContent.length} chars`);
      console.error(`[loop-deepseek] Tool calls: ${response.toolCalls.length}`);
      console.error(`[loop-deepseek] Finish reason: ${response.finishReason}`);

      if (response.content) {
        console.log(response.content);
      }

      if (response.reasoningContent) {
        console.error(`\n[loop-deepseek] --- Reasoning (stderr) ---`);
        console.error(response.reasoningContent);
      }

      if (response.reasoningContent === "") {
        console.error(
          `[loop-deepseek] NOTE: reasoning_content is empty string (""). ` +
            `This is valid — model chose not to think. !== undefined check passed.`
        );
      }

      const u = response.usage;
      const totalTokens = u.promptTokens + u.completionTokens + u.reasoningTokens;
      console.error(`\n[loop-deepseek] === Token Summary ===`);
      console.error(`[loop-deepseek]   Prompt:      ${u.promptTokens.toLocaleString()} tokens`);
      console.error(`[loop-deepseek]   Completion:  ${u.completionTokens.toLocaleString()} tokens`);
      console.error(`[loop-deepseek]   Reasoning:   ${u.reasoningTokens.toLocaleString()} tokens`);
      console.error(`[loop-deepseek]   Total:       ${totalTokens.toLocaleString()} tokens`);

      const inputCost = (u.promptTokens / 1_000_000) * 0.14;
      const outputCost = (u.completionTokens / 1_000_000) * 0.28;
      const reasoningCost = (u.reasoningTokens / 1_000_000) * 0.55;
      const totalCost = inputCost + outputCost + reasoningCost;
      console.error(`[loop-deepseek]   Est. cost:   ~$${totalCost.toFixed(6)}`);
      console.error(`[loop-deepseek] === --single-step complete ===`);
    } catch (err) {
      console.error(`[loop-deepseek] ERROR: ${(err as Error).message}`);
      process.exit(2);
    }
  } else {
    // 默认模式：完整 ReAct 循环
    console.error(`[loop-deepseek] (Full ReAct loop mode)`);

    const summary = await runLoop(messages, config, chatFn);

    // 6. 输出退出摘要
    console.error(`\n[loop-deepseek] === Loop Exit Summary ===`);
    console.error(`[loop-deepseek]   Total turns:  ${summary.totalTurns}`);
    console.error(`[loop-deepseek]   Status:       ${summary.status}`);
    console.error(`[loop-deepseek]   Tokens:       prompt=${summary.tokens.prompt.toLocaleString()}, completion=${summary.tokens.completion.toLocaleString()}, reasoning=${summary.tokens.reasoning.toLocaleString()}, total=${summary.tokens.total.toLocaleString()}`);
    console.error(`[loop-deepseek]   Est. cost:    ~$${summary.cost.total.toFixed(6)}`);
    console.error(`[loop-deepseek]   Guard blocks: ${summary.guardBlocks}`);
    console.error(`[loop-deepseek] === loop complete, exit code: ${summary.exitCode} ===`);

    process.exit(summary.exitCode);
  }
}

// ============================================================================
// §3 — 启动
// ============================================================================

main().catch((err) => {
  console.error(`[loop-deepseek] FATAL: ${(err as Error).message}`);
  process.exit(2);
});
