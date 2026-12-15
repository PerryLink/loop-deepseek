/**
 * loop-deepseek 工具注册表
 *
 * 注册 6 个内置工具（bash, read, write, edit, glob, grep），
 * 提供工具定义导出和运行时调度执行。
 *
 * @module tool-registry
 */

import type { ToolDefinition, ToolResult } from "./types.js";
import type { LoopConfig } from "./config.js";
import { bash } from "./tools/bash.js";
import { read } from "./tools/read.js";
import { write } from "./tools/write.js";
import { edit } from "./tools/edit.js";
import { glob } from "./tools/glob.js";
import { grep } from "./tools/grep.js";

// ============================================================================
// §1 — 工具定义（发送给 API 的 tools 数组）
// ============================================================================

/** 6 个内置工具的完整定义——OpenAI function-calling 格式 */
export const TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    type: "function",
    function: {
      name: "bash",
      description: "在沙箱环境中执行 Bash 命令，返回 stdout/stderr/exit code",
      parameters: {
        type: "object",
        properties: {
          command: { type: "string", description: "要执行的命令" },
          timeout: { type: "integer", description: "超时毫秒数，默认 60000" },
        },
        required: ["command"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "read",
      description: "读取文件内容，支持行范围限制",
      parameters: {
        type: "object",
        properties: {
          file_path: { type: "string", description: "文件绝对路径" },
          offset: { type: "integer", description: "起始行号（可选）" },
          limit: { type: "integer", description: "读取行数（可选）" },
        },
        required: ["file_path"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "write",
      description: "创建或覆写文件，自动创建父目录",
      parameters: {
        type: "object",
        properties: {
          file_path: { type: "string", description: "文件绝对路径" },
          content: { type: "string", description: "文件内容" },
        },
        required: ["file_path", "content"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "edit",
      description: "精确字符串替换——old_string 必须在文件中唯一匹配",
      parameters: {
        type: "object",
        properties: {
          file_path: { type: "string", description: "文件绝对路径" },
          old_string: { type: "string", description: "要替换的原字符串" },
          new_string: { type: "string", description: "替换后的新字符串" },
        },
        required: ["file_path", "old_string", "new_string"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "glob",
      description: "按 glob 模式匹配文件列表，按修改时间降序排列",
      parameters: {
        type: "object",
        properties: {
          pattern: { type: "string", description: "Glob 模式（如 **/*.ts）" },
          path: { type: "string", description: "搜索起始目录（可选）" },
        },
        required: ["pattern"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "grep",
      description: "使用 ripgrep 在文件内容中搜索正则表达式（regex）匹配",
      parameters: {
        type: "object",
        properties: {
          pattern: { type: "string", description: "正则表达式" },
          path: { type: "string", description: "搜索路径（可选）" },
          glob: { type: "string", description: "文件名过滤（可选，如 *.ts）" },
        },
        required: ["pattern"],
      },
    },
  },
];

// ============================================================================
// §2 — 工具调度器
// ============================================================================

/** 工具实现函数类型 */
type ToolFn = (args: Record<string, unknown>, config: LoopConfig) => Promise<ToolResult>;

/** 工具名 → 实现函数 映射表 */
const TOOL_MAP: Record<string, ToolFn> = {
  bash: async (args, config) => {
    const cmd = (args.command as string) ?? "";
    const timeout = (args.timeout as number) ?? config.tools.bashTimeoutMs;
    return bash(cmd, timeout, config);
  },
  read: async (args, config) => read(
    (args.file_path as string) ?? "",
    (args.offset as number) ?? 0,
    (args.limit as number) ?? config.tools.readMaxLines,
  ),
  write: async (args, _config) => write(
    (args.file_path as string) ?? "",
    (args.content as string) ?? "",
  ),
  edit: async (args, _config) => edit(
    (args.file_path as string) ?? "",
    (args.old_string as string) ?? "",
    (args.new_string as string) ?? "",
  ),
  glob: async (args, config) => glob(
    (args.pattern as string) ?? "",
    (args.path as string) ?? ".",
    config,
  ),
  grep: async (args, config) => grep(
    (args.pattern as string) ?? "",
    (args.path as string) ?? ".",
    (args.glob as string) ?? "",
    config,
  ),
};

/**
 * 根据工具名和 JSON 参数字符串执行工具。
 *
 * @param name - 工具名称
 * @param argsJson - JSON 格式的参数字符串
 * @param config - 运行时配置
 * @returns 工具执行结果
 * @throws 未知工具名时抛出错误
 */
export async function executeTool(
  name: string,
  argsJson: string,
  config: LoopConfig,
): Promise<ToolResult> {
  const fn = TOOL_MAP[name];
  if (!fn) {
    throw new Error(`未知工具: "${name}"（已注册: ${Object.keys(TOOL_MAP).join(", ")}）`);
  }
  let args: Record<string, unknown>;
  try {
    args = JSON.parse(argsJson);
  } catch {
    throw new Error(`工具 "${name}" 的参数 JSON 解析失败: ${argsJson.slice(0, 200)}`);
  }
  return fn(args, config);
}

/**
 * 获取已注册工具名称列表。
 */
export function getToolNames(): string[] {
  return Object.keys(TOOL_MAP);
}
