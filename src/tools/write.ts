/**
 * write 工具——文件覆写
 *
 * 自动创建父目录。写入前不检查文件是否存在（直接覆写）。
 * 外部 Guard Layer 负责路径安全校验。
 *
 * @module tools/write
 */

import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { ToolResult } from "../types.js";

/**
 * 创建或覆写文件。
 *
 * 行为：
 *   - 自动递归创建父目录（mkdirSync recursive）
 *   - 直接覆写文件内容（不保留旧内容）
 *   - 写入后返回字节数确认
 *
 * @param filePath - 文件绝对路径
 * @param content - 要写入的内容
 * @returns 工具执行结果
 */
export async function write(
  filePath: string,
  content: string,
): Promise<ToolResult> {
  const result: ToolResult = {
    toolName: "write",
    toolCallId: "",
    content: "",
  };

  if (!filePath || filePath.trim() === "") {
    result.error = "文件路径不能为空";
    result.content = "[ERROR] 文件路径不能为空";
    return result;
  }

  try {
    const absPath = resolve(filePath);

    // 确保父目录存在
    const parent = dirname(absPath);
    mkdirSync(parent, { recursive: true });

    // 写入文件
    const buf = Buffer.from(content, "utf-8");
    writeFileSync(absPath, buf);

    result.content = `[OK] 已写入 ${absPath}（${buf.length} bytes）`;
    return result;
  } catch (err) {
    const msg = (err as Error).message;
    result.error = `写入失败: ${msg}`;
    result.content = `[ERROR] 写入 ${filePath} 失败: ${msg}`;
    return result;
  }
}
