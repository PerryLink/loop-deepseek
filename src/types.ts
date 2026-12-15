/**
 * loop-deepseek 全项目共享类型定义
 *
 * 所有核心模块依赖的类型集中于此。采用 TypeScript strict 模式，
 * 禁用 any（工具输入等少数例外需显式标注）。
 *
 * @module types
 */

// ============================================================================
// §1 — API 通信相关类型
// ============================================================================

/** DeepSeek API 请求/响应中的消息结构 */
export interface DeepSeekApiMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  /** ★ DeepSeek 专属——reasoning_content 回传核心字段 */
  reasoning_content?: string;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
}

/** API streaming 响应中解析出的单个工具调用 */
export interface ToolCall {
  id: string;
  type: "function";
  /** tool_calls 数组中的位置索引 */
  index: number;
  function: {
    name: string;
    arguments: string; // JSON 字符串，执行时反序列化
  };
}

/** 工具定义——发送给 API 的 tools 参数（OpenAI function-calling 格式） */
export interface ToolDefinition {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>; // JSON Schema
  };
}

/** API 返回的 token 用量 */
export interface ApiUsage {
  promptTokens: number;
  completionTokens: number;
  /** ★ DeepSeek 专属——reasoning_tokens 分离计数 */
  reasoningTokens: number;
}

/** 一次 API 调用完成后的解析结果 */
export interface ApiResponse {
  content: string | null;
  /** "" 是合法值——表示模型选择不思考 */
  reasoningContent: string;
  toolCalls: ToolCall[];
  finishReason: string;
  usage: ApiUsage;
}

// ============================================================================
// §2 — 内部消息类型
// ============================================================================

/** 内部 messages[] 数组中的消息——比 DeepSeekApiMessage 更宽松 */
export interface Message {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  /** ★ 始终保留——reasoning_content 跨轮次回传 */
  reasoning_content?: string;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
}

// ============================================================================
// §3 — CLI 参数类型
// ============================================================================

/** 命令行参数——由 main.ts 解析 */
export interface CliArgs {
  task: string;
  model?: string;
  maxTurns?: number;
  mode?: "safe" | "auto" | "unsafe";
  endpoint?: "native" | "openai-compat";
  thinkingDisabled?: boolean;
  budgetLimit?: number;
  /** 仅执行单次 API 调用（M1 验证模式），不进入完整 ReAct 循环 */
  singleStep?: boolean;
}

// ============================================================================
// §4 — TokenBudget 类型
// ============================================================================

/** Token 预算追踪——分离计数三种 token */
export interface TokenBudget {
  promptTokens: number;
  completionTokens: number;
  reasoningTokens: number;
  maxContext: number;
  /** promptTokens + completionTokens + reasoningTokens */
  used: number;
}

// ============================================================================
// §5 — Tool 执行结果类型
// ============================================================================

/** 单个工具执行的结果 */
export interface ToolResult {
  toolName: string;
  toolCallId: string;
  content: string;
  error?: string;
  exitCode?: number;
  stdout?: string;
  stderr?: string;
}

// ============================================================================
// §6 — 停止条件 / 收敛判断类型
// ============================================================================

/** 停止原因枚举——覆盖全部 5 个停止条件 + 2 个附加条件 */
export type TerminationReason =
  | "max_turns_reached"
  | "task_completed"
  | "budget_exhausted"
  | "no_progress"
  | "user_interrupt"
  | "guard_blocked_all"
  | "api_error_unrecoverable";

/** 结构化终止结果 */
export interface TerminationResult {
  shouldStop: boolean;
  reason: TerminationReason | null;
  summary: string;
  priority: number;
  /** 0-1 完成置信度 */
  confidence: number;
}

/** 终止诊断信息快照 */
export interface TerminationDiagnostics {
  turn: number;
  idleRounds: number;
  consecutiveErrors: number;
  recentOutputHashes: string[];
  budgetSnapshot: {
    used: number;
    maxContext: number;
    usageRatio: number;
  };
  lastFinishReason: string | null;
  toolCallStats: {
    total: number;
    blocked: number;
    succeeded: number;
  };
}

// ============================================================================
// §7 — Guard Layer 类型
// ============================================================================

/** Guard 校验结果 */
export interface GuardResult {
  allow: boolean;
  reason: string;
  blockedRule: string | null;
}

/** Guard 规则定义 */
export interface GuardRule {
  id: string;
  level: "L0_CATASTROPHIC" | "L1_IRREVERSIBLE" | "L2_HIGH_IMPACT";
  pattern: string;
  type: "exact" | "regex" | "prefix";
  appliesTo: Array<"safe" | "auto" | "unsafe">;
}

// ============================================================================
// §8 — Reasoning 管理类型
// ============================================================================

/** reasoning_content 三策略枚举 */
export enum ReasoningStrategy {
  /** 策略1：全消息保留——主导策略，99% 场景 */
  FULL_RETENTION = 1,
  /** 策略2：缓存注入——compaction 恢复时 */
  CACHE_INJECTION = 2,
  /** 策略3：关闭 thinking——极端兜底 */
  THINKING_DISABLED = 3,
}

/** reasoning_content 管理统计 */
export interface ReasoningStats {
  totalReasoningTokensConsumed: number;
  totalReasoningTokensSaved: number;
  cacheHitRate: number;
  currentStrategy: ReasoningStrategy;
}

// ============================================================================
// §9 — Loop 引擎类型
// ============================================================================

/** Loop 引擎运行时状态 */
export interface LoopState {
  turn: number;
  maxTurns: number;
  budget: TokenBudget;
  messages: Message[];
  interrupted: boolean;
  idleRoundsCounter: number;
  consecutiveBashErrors: number;
  recentOutputHashes: string[];
  lastFinishReason: string | null;
  toolCallStatsThisTurn: {
    total: number;
    blocked: number;
    succeeded: number;
  };
}

/** Loop 退出摘要 */
export interface ExitSummary {
  totalTurns: number;
  /**
   * 退出状态。收敛判断产生 TerminationReason，直接透传到这里；
   * `max_turns` 是循环耗尽兜底路径，`completed` 保留给调用方/旧版本兼容。
   */
  status:
    | TerminationReason
    | "max_turns"
    | "completed";
  tokens: { prompt: number; completion: number; reasoning: number; total: number };
  cost: { input: number; output: number; reasoning: number; total: number };
  guardBlocks: number;
  reasoningCacheHitRate: number;
  exitCode: number;
}
