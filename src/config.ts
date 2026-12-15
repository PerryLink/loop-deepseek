/**
 * loop-deepseek 配置管理器
 *
 * 职责：加载 & 校验 loop-deepseek.config.json，合并 CLI 参数。
 * 优先级：CLI 参数 > 配置文件 > 内置默认值。
 *
 * @module config
 */

import { readFileSync, existsSync } from "node:fs";
import type { CliArgs } from "./types.js";

// ============================================================================
// §1 — 完整配置接口定义
// ============================================================================

/** loop-deepseek 完整运行时配置 */
export interface LoopConfig {
  model: string;
  maxTurns: number;
  mode: "safe" | "auto" | "unsafe";
  endpoint: "native" | "openai-compat";
  api: {
    baseUrl: string;
    timeoutMs: number;
    maxRetries: number;
    retryDelayMs: number;
  };
  thinking: {
    enabled: boolean;
    /** budget.used >= maxContext * autoDisableThreshold 时自动关闭 thinking */
    autoDisableThreshold: number;
  };
  budget: {
    compactionThreshold: number;
    hardStopThreshold: number;
    /** 美元硬上限，null 表示无限制 */
    budgetLimit: number | null;
  };
  tools: {
    bashTimeoutMs: number;
    bashMaxOutputBytes: number;
    bashDeadlineMs: number;
    readMaxLines: number;
    globMaxResults: number;
    grepMaxResults: number;
  };
  guard: {
    enabled: boolean;
  };
  convergence: {
    idleRoundsThreshold: number;
    consecutiveErrorThreshold: number;
    stagnantOutputHashWindow: number;
    taskCompletionMinConfidence: number;
  };
  output: {
    color: boolean;
    progressIntervalMs: number;
    summaryOnExit: boolean;
  };
}

// ============================================================================
// §2 — 内置默认值
// ============================================================================

/** 硬编码内置默认配置——所有字段均提供 fallback */
const DEFAULTS: LoopConfig = {
  model: "deepseek-chat",
  maxTurns: 50,
  mode: "auto",
  endpoint: "native",
  api: {
    baseUrl: "https://api.deepseek.com",
    timeoutMs: 120000,
    maxRetries: 3,
    retryDelayMs: 1000,
  },
  thinking: {
    enabled: true,
    autoDisableThreshold: 0.95,
  },
  budget: {
    compactionThreshold: 0.90,
    hardStopThreshold: 0.98,
    budgetLimit: null,
  },
  tools: {
    bashTimeoutMs: 60000,
    bashMaxOutputBytes: 51200,
    bashDeadlineMs: 2000,
    readMaxLines: 2000,
    globMaxResults: 500,
    grepMaxResults: 250,
  },
  guard: {
    enabled: true,
  },
  convergence: {
    idleRoundsThreshold: 3,
    consecutiveErrorThreshold: 4,
    stagnantOutputHashWindow: 3,
    taskCompletionMinConfidence: 0.8,
  },
  output: {
    color: true,
    progressIntervalMs: 5000,
    summaryOnExit: true,
  },
};

// ============================================================================
// §3 — 配置加载与合并
// ============================================================================

/**
 * 加载配置文件并合并 CLI 参数。
 *
 * 合并优先级：CLI 参数 > JSON 配置文件 > 内置默认值。
 * 若 JSON 文件不存在或解析失败，使用默认值并输出 warning。
 *
 * @param cliArgs - 已解析的 CLI 参数
 * @returns 合并后的完整运行时配置
 */
export function loadConfig(cliArgs: CliArgs): LoopConfig {
  // 1. 从内置默认值开始
  const config = structuredClone(DEFAULTS);

  // 2. 加载 JSON 配置文件（覆盖默认值）
  const fileOverrides = loadConfigFile();
  if (fileOverrides) {
    deepMerge(config, fileOverrides);
  }

  // 3. CLI 参数覆盖（最高优先级）
  applyCliOverrides(config, cliArgs);

  // 4. 校验最终配置
  validate(config);

  return config;
}

// ============================================================================
// §4 — 辅助函数
// ============================================================================

/**
 * 从 loop-deepseek.config.json 文件读取并解析配置。
 *
 * 读取流程：
 *   1. 检查文件是否存在（同步，启动阶段无需异步）
 *   2. 读取文件原始内容（UTF-8）
 *   3. JSON.parse 解析
 *   4. 递归转换所有 snake_case key 为 camelCase
 *
 * 错误处理：
 *   - 文件不存在 → 输出 WARNING 到 stderr，返回 null（使用默认值）
 *   - JSON 解析失败 → 输出 WARNING，返回 null
 *   - 所有异常被静默捕获，确保程序始终能以降级配置启动
 *
 * @returns 解析后的配置对象（仅含 JSON 文件中的字段），或 null（文件不存在/解析失败）
 */
function loadConfigFile(): Partial<LoopConfig> | null {
  const configPath = "./loop-deepseek.config.json";
  try {
    // 同步检查文件存在性——启动阶段无需异步
    if (!existsSync(configPath)) {
      console.error(
        `[loop-deepseek] WARNING: Config file not found at ${configPath}. Using defaults.`
      );
      return null;
    }
    const text = readFileSync(configPath, "utf-8");
    const raw = JSON.parse(text);
    // 将 JSON 文件中的 snake_case key 转换为 camelCase，匹配 LoopConfig 接口
    const converted = convertSnakeKeysToCamel(raw);
    return converted as Partial<LoopConfig>;
  } catch (err) {
    console.error(
      `[loop-deepseek] WARNING: Failed to parse ${configPath}: ${String(err)}. Using defaults.`
    );
    return null;
  }
}

/**
 * 递归将对象中所有 key 从 snake_case 转换为 camelCase。
 *
 * 此函数是配置加载流程的核心——loop-deepseek.config.json 允许使用
 * snake_case 书写以提升可读性（如 bash_timeout_ms），加载后自动转换为
 * TypeScript 接口使用的 camelCase（如 bashTimeoutMs）。
 *
 * 特殊处理：
 *   - null 和非对象类型：原样返回
 *   - 数组：对每个元素递归调用本函数
 *   - 以下划线开头的 key（如 _comment）：作为 JSON 伪注释直接跳过，
 *     不会出现在结果对象中
 *   - 嵌套对象：递归转换所有层级的 key
 *
 * @param obj - 从 JSON 文件解析出的原始配置对象（含 snake_case key）
 * @returns key 已全部转为 camelCase 的新对象，结构与原始一致
 */
function convertSnakeKeysToCamel(obj: unknown): unknown {
  if (obj === null || typeof obj !== "object") return obj;
  if (Array.isArray(obj)) return obj.map(convertSnakeKeysToCamel);

  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj as Record<string, unknown>)) {
    // 跳过以下划线开头的 JSON 伪注释 key（如 _comment）
    if (key.startsWith("_")) continue;
    const camelKey = snakeToCamel(key);
    result[camelKey] = convertSnakeKeysToCamel(value);
  }
  return result;
}

/**
 * 将 snake_case 字符串转换为 camelCase。
 *
 * 转换规则：匹配下划线后跟一个字母/数字，将该字母转为大写并去除下划线。
 * 例如 "bash_timeout_ms" → "bashTimeoutMs"，
 *      "max_turns" → "maxTurns"。
 *
 * 连续多个下划线仅处理第一个匹配的下划线后字符。
 *
 * @param str - snake_case 格式的原始字符串
 * @returns camelCase 格式的转换结果
 */
function snakeToCamel(str: string): string {
  return str.replace(/_([a-z0-9])/g, (_, char: string) => char.toUpperCase());
}

/**
 * 将 CLI 命令行参数覆盖到配置对象上。
 *
 * 合并策略：仅覆盖用户显式提供的参数（值不为 undefined），
 * 未在 CLI 中指定的参数保留文件配置值或内置默认值。
 *
 * 特殊处理：
 *   - thinkingDisabled 为 true 时，将 thinking.enabled 设为 false
 *     （因为 CLI 使用"禁用"语义，而配置使用"启用"语义）
 *   - model / maxTurns / mode / endpoint / budgetLimit 直接覆盖对应字段
 *
 * @param config - 运行时配置对象（原地修改）
 * @param cliArgs - 已解析的 CLI 参数
 */
function applyCliOverrides(config: LoopConfig, cliArgs: CliArgs): void {
  if (cliArgs.model !== undefined) {
    config.model = cliArgs.model;
  }
  if (cliArgs.maxTurns !== undefined) {
    config.maxTurns = cliArgs.maxTurns;
  }
  if (cliArgs.mode !== undefined) {
    config.mode = cliArgs.mode;
  }
  if (cliArgs.endpoint !== undefined) {
    config.endpoint = cliArgs.endpoint;
  }
  if (cliArgs.thinkingDisabled === true) {
    config.thinking.enabled = false;
  }
  if (cliArgs.budgetLimit !== undefined) {
    config.budget.budgetLimit = cliArgs.budgetLimit;
  }
}

/**
 * 深度合并源对象的字段到目标对象中。
 *
 * 合并规则：
 *   - 若源字段和目标字段均为普通对象（非数组、非 null），
 *     则递归合并子字段
 *   - 否则（基本类型、数组、null），源字段直接覆盖目标字段
 *   - 源字段为 undefined 时跳过，保留目标字段的现有值
 *
 * 使用场景：将 JSON 配置文件（source）的字段合并到默认配置（target）上，
 *          配置文件仅需包含要覆盖的字段，其余使用默认值。
 *
 * 注意：此函数直接修改 target 对象（原地合并），不创建新对象。
 *
 * @param target - 默认配置对象（原地修改）
 * @param source - 要合并的覆盖值（可只包含部分字段）
 * @typeParam T - 目标对象的类型（至少包含一层嵌套配置区块）
 */
function deepMerge<T extends object>(
  target: T,
  source: Partial<T>
): void {
  for (const key of Object.keys(source) as Array<keyof T>) {
    const srcVal = source[key];
    if (srcVal === undefined) continue;
    const targetRecord = target as Record<string, unknown>;
    const tgtVal = targetRecord[key as string];
    if (
      typeof srcVal === "object" &&
      srcVal !== null &&
      !Array.isArray(srcVal) &&
      typeof tgtVal === "object" &&
      tgtVal !== null &&
      !Array.isArray(tgtVal)
    ) {
      // 嵌套对象——递归合并
      deepMerge(
        tgtVal as Record<string, unknown>,
        srcVal as Record<string, unknown>
      );
    } else {
      // 基本类型或数组——直接覆盖
      targetRecord[key as string] = srcVal;
    }
  }
}

/**
 * 校验配置对象中所有字段的合法性。
 *
 * 校验项（按顺序执行）：
 *   1. model —— 不能为空或纯空白，无效时回退到 DEFAULTS.model
 *   2. maxTurns —— 至少为 1，过小时回退到 DEFAULTS.maxTurns
 *   3. mode —— 必须是 "safe" / "auto" / "unsafe" 之一，
 *      无效时回退到 "auto"
 *   4. endpoint —— 必须是 "native" / "openai-compat" 之一，
 *      无效时回退到 "native"
 *   5. 阈值合法性 —— thinking.autoDisableThreshold、
 *      budget.compactionThreshold、budget.hardStopThreshold
 *      必须在 [0, 1] 范围内，否则回退到默认值
 *
 * 所有校验失败项会输出 WARNING 日志，然后静默回退到默认值，
 * 不会抛出异常——确保程序始终能以降级配置启动。
 *
 * @param config - 待校验的运行时配置对象（原地修改）
 */
function validate(config: LoopConfig): void {
  // model 不能为空
  if (!config.model || config.model.trim() === "") {
    console.error(
      `[loop-deepseek] WARNING: Invalid model "${config.model}". Using default "${DEFAULTS.model}".`
    );
    config.model = DEFAULTS.model;
  }

  // maxTurns 至少为 1
  if (config.maxTurns < 1) {
    console.error(
      `[loop-deepseek] WARNING: maxTurns=${config.maxTurns} is too small. Using ${DEFAULTS.maxTurns}.`
    );
    config.maxTurns = DEFAULTS.maxTurns;
  }

  // mode 校验
  if (!["safe", "auto", "unsafe"].includes(config.mode)) {
    console.error(
      `[loop-deepseek] WARNING: Invalid mode "${config.mode}". Using "auto".`
    );
    config.mode = "auto";
  }

  // endpoint 校验
  if (!["native", "openai-compat"].includes(config.endpoint)) {
    console.error(
      `[loop-deepseek] WARNING: Invalid endpoint "${config.endpoint}". Using "native".`
    );
    config.endpoint = "native";
  }

  // 阈值合理性校验
  if (config.thinking.autoDisableThreshold < 0 || config.thinking.autoDisableThreshold > 1) {
    config.thinking.autoDisableThreshold = DEFAULTS.thinking.autoDisableThreshold;
  }
  if (config.budget.compactionThreshold < 0 || config.budget.compactionThreshold > 1) {
    config.budget.compactionThreshold = DEFAULTS.budget.compactionThreshold;
  }
  if (config.budget.hardStopThreshold < 0 || config.budget.hardStopThreshold > 1) {
    config.budget.hardStopThreshold = DEFAULTS.budget.hardStopThreshold;
  }
}
