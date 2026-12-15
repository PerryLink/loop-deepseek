/**
 * glob 工具——文件模式匹配
 *
 * 使用 Bun 内置 Glob 进行文件模式匹配。
 * 支持 ** 递归匹配。结果按修改时间降序排列。
 *
 * @module tools/glob
 */

import { Glob } from "bun";
import { statSync } from "node:fs";
import { resolve, relative } from "node:path";
import type { ToolResult } from "../types.js";
import type { LoopConfig } from "../config.js";

/**
 * 按 glob 模式匹配文件。
 *
 * 行为：
 *   - ** 递归匹配所有子目录
 *   - * 匹配单级任意字符
 *   - 结果按 mtime 降序排列（最近修改的文件在前）
 *   - 结果数量受 config.tools.globMaxResults 限制
 *
 * @param pattern - Glob 模式（例如递归匹配所有 TypeScript 文件）
 * @param basePath - 搜索起始目录
 * @param config - 运行时配置
 * @returns 工具执行结果
 */
export async function glob(
  pattern: string,
  basePath: string = ".",
  config?: LoopConfig,
): Promise<ToolResult> {
  const result: ToolResult = {
    toolName: "glob",
    toolCallId: "",
    content: "",
  };

  if (!pattern || pattern.trim() === "") {
    result.error = "pattern 不能为空";
    result.content = "[ERROR] pattern 不能为空";
    return result;
  }

  try {
    const absBase = resolve(basePath);
    const maxResults = config?.tools.globMaxResults ?? 500;

    const g = new Glob(pattern);
    const matches: Array<{ path: string; mtimeMs: number }> = [];

    const absBaseWithSep = absBase.endsWith("/") ? absBase : absBase + "/";

    for await (const file of g.scan({ cwd: absBase, absolute: true })) {
      let mtimeMs = 0;
      try {
        mtimeMs = statSync(file).mtimeMs;
      } catch {
        // 跳过无法访问的文件
      }
      matches.push({ path: file, mtimeMs });
    }

    // 按 mtime 降序
    matches.sort((a, b) => b.mtimeMs - a.mtimeMs);

    // 转为相对路径显示
    const sliced = matches.slice(0, maxResults);
    const lines = sliced.map(
      (m) => relative(absBase, m.path)
    );

    if (sliced.length < matches.length) {
      lines.push(`\n[已截断：共 ${matches.length} 个结果，显示前 ${maxResults}]`);
    }
    if (lines.length === 0) {
      lines.push("(无匹配)");
    }

    result.content = lines.join("\n");
    return result;
  } catch (err) {
    const msg = (err as Error).message;
    result.error = `glob 失败: ${msg}`;
    result.content = `[ERROR] ${msg}`;
    return result;
  }
}
