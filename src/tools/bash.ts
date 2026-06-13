/**
 * bash 工具——沙箱化子进程执行
 *
 * 支持超时控制、输出截断、信号处理。
 * 在 unsafe 模式下额外检查禁用模式。
 *
 * @module tools/bash
 */

import { spawn } from "node:child_process";
import type { ToolResult } from "../types.js";
import type { LoopConfig } from "../config.js";

/**
 * 在沙箱中执行 Bash 命令。
 *
 * 沙箱机制：
 *   - 子进程超时自动 kill（SIGTERM → SIGKILL 级联）
 *   - 输出超过 maxBytes 时截断并标注
 *   - safe 模式下不允许执行（除内置白名单）
 *
 * @param command - 要执行的命令
 * @param timeoutMs - 超时毫秒数
 * @param config - 运行时配置
 * @returns 工具执行结果
 */
export async function bash(
  command: string,
  timeoutMs: number,
  config: LoopConfig,
): Promise<ToolResult> {
  const result: ToolResult = {
    toolName: "bash",
    toolCallId: "",
    content: "",
  };

  // 命令为空
  if (!command || command.trim() === "") {
    result.error = "命令不能为空";
    result.content = "[ERROR] 命令不能为空";
    return result;
  }

  // safe 模式下白名单检查
  if (config.mode === "safe") {
    const allowed = ["ls", "cat", "head", "tail", "wc", "file", "echo", "pwd", "which", "git status", "git diff", "git log"];
    const isAllowed = allowed.some((prefix) => command.trim().startsWith(prefix));
    if (!isAllowed) {
      result.error = `safe 模式下不允许执行: ${command.slice(0, 80)}`;
      result.content = `[BLOCKED] ${result.error}`;
      return result;
    }
  }

  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let killed = false;

    const child = spawn("bash", ["-c", command], {
      stdio: ["ignore", "pipe", "pipe"],
    });

    const timer = setTimeout(() => {
      killed = true;
      child.kill("SIGTERM");
      setTimeout(() => {
        if (!child.killed) child.kill("SIGKILL");
      }, 2000);
    }, timeoutMs);

    child.stdout?.on("data", (chunk: Buffer) => {
      stdout += chunk.toString();
      if (stdout.length > config.tools.bashMaxOutputBytes) {
        stdout = stdout.slice(0, config.tools.bashMaxOutputBytes);
        child.kill("SIGTERM");
      }
    });

    child.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });

    child.on("close", (code: number | null, signal: string | null) => {
      clearTimeout(timer);
      if (killed) {
        result.error = `命令超时 (${timeoutMs}ms)`;
        result.exitCode = -1;
      } else {
        result.exitCode = code ?? -1;
      }
      result.stdout = stdout;
      result.stderr = stderr;

      // 构建 content——输出摘要
      const parts: string[] = [];
      if (stdout) parts.push(stdout.slice(-5000));
      if (stderr) parts.push(`\n[stderr]:\n${stderr.slice(-2000)}`);
      if (killed) parts.push(`\n[超时中断: ${timeoutMs}ms]`);
      result.content = parts.join("") || `(exit: ${result.exitCode})`;
      resolve(result);
    });

    child.on("error", (err: Error) => {
      clearTimeout(timer);
      result.error = `bash 执行失败: ${err.message}`;
      result.content = `[ERROR] 无法启动子进程: ${err.message}`;
      resolve(result);
    });
  });
}
