/**
 * read 工具——文件内容读取
 *
 * 支持行范围限制（offset / limit）。
 * 大文件自动截断，目录列出条目。
 * 二进制文件输出 hex dump。
 *
 * @module tools/read
 */

import { readFileSync, statSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import type { ToolResult } from "../types.js";

/** 读取文件的最大行数上限 */
const ABSOLUTE_MAX_LINES = 5000;

/**
 * 读取文件内容。
 *
 * 行为：
 *   - 若路径为目录 → 列出目录条目
 *   - 若检测到二进制内容 → 输出 hex dump（首 512 字节）
 *   - 文本文件 → 返回 cat -n 风格的行号内容
 *
 * @param filePath - 文件绝对路径
 * @param offset - 起始行号（0 表示从头开始）
 * @param limit - 读取行数（0 表示全部，上限 ABSOLUTE_MAX_LINES）
 * @returns 工具执行结果
 */
export async function read(
  filePath: string,
  offset: number = 0,
  limit: number = 0,
): Promise<ToolResult> {
  const result: ToolResult = {
    toolName: "read",
    toolCallId: "",
    content: "",
  };

  try {
    const absPath = resolve(filePath);

    // 路径不存在
    try {
      statSync(absPath);
    } catch {
      result.error = `文件不存在: ${absPath}`;
      result.content = `[ERROR] 文件不存在: ${absPath}`;
      return result;
    }

    const st = statSync(absPath);

    // 目录——列出条目
    if (st.isDirectory()) {
      const entries = readdirSync(absPath);
      result.content = entries
        .map((e, i) => `${String(i + 1).padStart(4)}\t${e}`)
        .join("\n");
      if (entries.length === 0) result.content = "(空目录)";
      return result;
    }

    // 读取文件
    const buf = readFileSync(absPath);

    // 二进制检测——前 1024 字节中 null 字节占比 > 10%
    const sample = buf.slice(0, 1024);
    const nullCount = Array.from(sample).filter((b) => b === 0).length;
    if (nullCount > sample.length * 0.1 && buf.length > 512) {
      result.content = `[二进制文件: ${buf.length} bytes]\n${hexDump(buf.slice(0, 512))}`;
      return result;
    }

    // 文本文件——按行读取
    const text = buf.toString("utf-8");
    const lines = text.split("\n");
    const effectiveLimit = limit > 0 ? Math.min(limit, ABSOLUTE_MAX_LINES) : ABSOLUTE_MAX_LINES;

    // 截取行范围
    const startLine = Math.max(0, offset);
    const endLine = Math.min(lines.length, startLine + effectiveLimit);
    const slice = lines.slice(startLine, endLine);

    // cat -n 风格输出
    result.content = slice
      .map((line, i) => `${String(i + 1 + startLine).padStart(6)}\t${line}`)
      .join("\n");

    if (slice.length < lines.length - startLine) {
      result.content += `\n\n[已截断：共 ${lines.length} 行，已显示 ${startLine + 1}-${endLine}]`;
    }

    return result;
  } catch (err) {
    const msg = (err as Error).message;
    result.error = `读取失败: ${msg}`;
    result.content = `[ERROR] ${msg}`;
    return result;
  }
}

/**
 * 将二进制缓冲区转换为十六进制 dump 字符串。
 *
 * 输出格式为标准 hexdump：每行包含偏移量（8 位十六进制）、
 * 最多 16 字节的十六进制表示（空格分隔），以及对应的 ASCII 可打印字符。
 * 不可打印字符显示为 "."。
 *
 * 用途：当 read 工具检测到二进制文件时，输出首 512 字节的 hex dump
 *       供用户或 LLM 判断文件类型。
 *
 * @param buf - 要转换的二进制缓冲区
 * @returns 格式化的 hex dump 字符串，每行格式为 "OOOOOOOO  HH HH ...  ASCII..."
 */
function hexDump(buf: Buffer): string {
  const lines: string[] = [];
  for (let i = 0; i < buf.length; i += 16) {
    const chunk = buf.slice(i, i + 16);
    const hex = Array.from(chunk)
      .map((b) => b.toString(16).padStart(2, "0"))
      .join(" ");
    const ascii = Array.from(chunk)
      .map((b) => (b >= 32 && b <= 126 ? String.fromCharCode(b) : "."))
      .join("");
    lines.push(`${i.toString(16).padStart(8, "0")}  ${hex.padEnd(48)}  ${ascii}`);
  }
  return lines.join("\n");
}
