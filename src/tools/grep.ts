/**
 * grep 工具——ripgrep 内容搜索
 *
 * 使用 Bun 子进程调用 ripgrep (rg) 进行正则搜索。
 * 若 rg 未安装，返回安装指引。支持 glob 文件名过滤。
 *
 * @module tools/grep
 */

import { $ } from "bun";
import type { ToolResult } from "../types.js";
import type { LoopConfig } from "../config.js";

/**
 * 使用 ripgrep 搜索文件内容。
 *
 * 行为：
 *   - 调用系统 rg 命令，若未安装则返回安装指引
 *   - 支持 --glob 文件名过滤
 *   - 默认输出 files_with_matches 模式
 *   - 结果数量受 config.tools.grepMaxResults 限制
 *
 * @param pattern - 正则表达式
 * @param path - 搜索路径（文件或目录）
 * @param globFilter - 文件名过滤（可选，如 *.ts）
 * @param config - 运行时配置
 * @returns 工具执行结果
 */
export async function grep(
  pattern: string,
  path: string = ".",
  globFilter: string = "",
  config?: LoopConfig,
): Promise<ToolResult> {
  const result: ToolResult = {
    toolName: "grep",
    toolCallId: "",
    content: "",
  };

  if (!pattern || pattern.trim() === "") {
    result.error = "pattern 不能为空";
    result.content = "[ERROR] pattern 不能为空";
    return result;
  }

  const maxResults = config?.tools.grepMaxResults ?? 250;

  try {
    // 构建 rg 命令参数
    const args: string[] = ["--files-with-matches", "--no-heading"];

    if (globFilter) {
      args.push("--glob", globFilter);
    }

    args.push("--", pattern, path);

    // 使用 Bun.$ shell 执行
    const output = await $`rg ${args}`.nothrow().quiet();
    const stdout = output.stdout.toString().trim();
    const stderr = output.stderr.toString().trim();

    // 先判断 rg 是否缺失：Bun 的 shell 在可执行文件不存在时返回 exitCode=1
    // 且 stderr 为 "bun: command not found: rg"，不能误报成“无匹配”。
    if (
      stderr.includes("not found") ||
      stderr.includes("command not found")
    ) {
      result.error = "ripgrep (rg) 未安装";
      result.content =
        "[ERROR] ripgrep (rg) 未安装。\n" +
        "安装指南：\n" +
        "  Windows: winget install BurntSushi.ripgrep.MSVC\n" +
        "  macOS:   brew install ripgrep\n" +
        "  Linux:   apt install ripgrep";
    } else if (output.exitCode === 0 && stdout) {
      const lines = stdout.split("\n");
      if (lines.length > maxResults) {
        result.content = lines.slice(0, maxResults).join("\n") +
          `\n\n[已截断：共 ${lines.length} 个结果，显示前 ${maxResults}]`;
      } else {
        result.content = stdout;
      }
    } else if (output.exitCode === 1 && !stdout) {
      // rg exit 1 = 无匹配（正常）
      result.content = "(无匹配)";
    } else if (stderr) {
      result.error = stderr.slice(0, 500);
      result.content = `[ERROR] rg 执行错误: ${stderr.slice(0, 500)}`;
    } else {
      result.content = "(无匹配)";
    }

    return result;
  } catch (err) {
    const msg = (err as Error).message;
    // 检测是否为 rg 不存在
    if (msg.includes("not found") || msg.includes("failed to spawn")) {
      result.error = "ripgrep (rg) 未安装";
      result.content =
        "[ERROR] ripgrep (rg) 未安装。\n" +
        "安装指南：winget install BurntSushi.ripgrep.MSVC / brew install ripgrep / apt install ripgrep";
    } else {
      result.error = `grep 失败: ${msg}`;
      result.content = `[ERROR] ${msg}`;
    }
    return result;
  }
}
