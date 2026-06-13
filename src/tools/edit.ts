/**
 * edit 工具——精确字符串替换
 *
 * 在文件中查找 old_string 并替换为 new_string。
 * 规则：old_string 必须唯一匹配（否则报错）。
 *
 * @module tools/edit
 */

import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import type { ToolResult } from "../types.js";

/**
 * 在文件中进行精确字符串替换。
 *
 * 行为：
 *   - old_string 在文件中必须存在且唯一
 *   - 不匹配时报错；多处匹配时报错并给出匹配计数
 *   - 替换后写回文件
 *
 * @param filePath - 文件绝对路径
 * @param oldStr - 要被替换的原字符串
 * @param newStr - 替换后的新字符串
 * @returns 工具执行结果
 */
export async function edit(
  filePath: string,
  oldStr: string,
  newStr: string,
): Promise<ToolResult> {
  const result: ToolResult = {
    toolName: "edit",
    toolCallId: "",
    content: "",
  };

  if (!filePath) {
    result.error = "文件路径不能为空";
    result.content = "[ERROR] 文件路径不能为空";
    return result;
  }
  if (!oldStr) {
    result.error = "old_string 不能为空";
    result.content = "[ERROR] old_string 不能为空";
    return result;
  }

  try {
    const absPath = resolve(filePath);

    // 读取文件
    let text: string;
    try {
      text = readFileSync(absPath, "utf-8");
    } catch {
      result.error = `文件不存在: ${absPath}`;
      result.content = `[ERROR] 文件不存在: ${absPath}`;
      return result;
    }

    // 查找 old_string
    const count = countOccurrences(text, oldStr);
    if (count === 0) {
      // 尝试行首无缩进匹配
      const trimmed = oldStr.replace(/^\s+/, "");
      const trimmedCount = countOccurrences(text, trimmed);
      if (trimmedCount === 1) {
        // 用 trimmed 版本重试
        const newText = text.replace(trimmed, newStr);
        writeFileSync(absPath, newText, "utf-8");
        result.content = `[OK] 在 ${absPath} 中替换了 1 处（使用去缩进匹配）`;
        return result;
      }
      result.error = `未找到匹配 "${oldStr.slice(0, 60)}"`;
      result.content = `[ERROR] ${result.error}`;
      return result;
    }
    if (count > 1) {
      result.error = `找到 ${count} 处匹配，old_string 必须唯一`;
      result.content = `[ERROR] ${result.error}`;
      return result;
    }

    // 替换
    const newText = text.replace(oldStr, newStr);
    writeFileSync(absPath, newText, "utf-8");

    result.content = `[OK] 在 ${absPath} 中替换了 1 处`;
    return result;
  } catch (err) {
    const msg = (err as Error).message;
    result.error = `编辑失败: ${msg}`;
    result.content = `[ERROR] ${msg}`;
    return result;
  }
}

/**
 * 统计子字符串在文本中非重叠出现的次数。
 *
 * 使用 indexOf 循环扫描，每次匹配后指针跳过已匹配片段，
 * 确保不会重复计数同一段文字。
 *
 * 用途：edit 工具在执行替换前必须确认 old_string 在文件中
 *       唯一匹配——若 count > 1 则返回错误（多处匹配），
 *       若 count === 0 则尝试去缩进匹配后再判断。
 *
 * @param text - 要搜索的完整文本内容
 * @param search - 要查找的子字符串（old_string）
 * @returns 非重叠匹配的次数；若 search 为空则返回 0
 */
function countOccurrences(text: string, search: string): number {
  if (!search) return 0;
  let count = 0;
  let pos = 0;
  while ((pos = text.indexOf(search, pos)) !== -1) {
    count++;
    pos += search.length;
  }
  return count;
}
