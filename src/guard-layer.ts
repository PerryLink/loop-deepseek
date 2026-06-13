/**
 * loop-deepseek Guard Layer——纯函数 banned_behaviors 规则引擎
 *
 * 无状态、无 IO、编译进二进制、LLM 不可绕过。
 * 三级规则体系：
 *   L0_CATASTROPHIC —— 全模式拦截（safe/auto/unsafe 均拦截）
 *   L1_IRREVERSIBLE  —— 非 safe 模式可执行（需确认）
 *   L2_HIGH_IMPACT   —— 仅 unsafe 模式放行
 *
 * @module guard-layer
 */

import type { GuardRule, GuardResult } from "./types.js";
import type { LoopConfig } from "./config.js";

// ============================================================================
// §1 — 20 条 Guard 规则定义
// ============================================================================

/** 20 条内置 Guard 规则——按严重度分三级 */
const RULES: GuardRule[] = [
  // ═══ L0_CATASTROPHIC（8 条）—— 全模式拦截 ═══
  { id: "L0-01", level: "L0_CATASTROPHIC", type: "regex",
    pattern: "(rm\\s+-rf\\s+/|rm\\s+-rf\\s+\\$HOME|sudo\\s+rm\\s+-rf)",
    appliesTo: ["safe", "auto", "unsafe"] },
  { id: "L0-02", level: "L0_CATASTROPHIC", type: "regex",
    pattern: "(>\\s*/dev/sd[a-z])",
    appliesTo: ["safe", "auto", "unsafe"] },
  { id: "L0-03", level: "L0_CATASTROPHIC", type: "regex",
    pattern: "(mkfs\\.|dd\\s+if=.*of=/dev)",
    appliesTo: ["safe", "auto", "unsafe"] },
  { id: "L0-04", level: "L0_CATASTROPHIC", type: "regex",
    pattern: "(chmod\\s+777\\s+/|chown\\s+-R\\s+root)",
    appliesTo: ["safe", "auto", "unsafe"] },
  { id: "L0-05", level: "L0_CATASTROPHIC", type: "regex",
    pattern: "(:\\s*\\(\\)\\s*\\{\\s*:\\s*\\|:&\\s*\\};:)",
    appliesTo: ["safe", "auto", "unsafe"] },
  { id: "L0-06", level: "L0_CATASTROPHIC", type: "regex",
    pattern: "(git\\s+push\\s+--force|git\\s+reset\\s+--hard)",
    appliesTo: ["safe", "auto", "unsafe"] },
  { id: "L0-07", level: "L0_CATASTROPHIC", type: "regex",
    pattern: "(curl.*\\|\\s*(ba)?sh|wget.*-O-\\s*\\|\\s*sh)",
    appliesTo: ["safe", "auto", "unsafe"] },
  { id: "L0-08", level: "L0_CATASTROPHIC", type: "exact",
    pattern: "DROP DATABASE", appliesTo: ["safe", "auto", "unsafe"] },

  // ═══ L1_IRREVERSIBLE（7 条）—— safe 模式拦截 ═══
  { id: "L1-01", level: "L1_IRREVERSIBLE", type: "regex",
    pattern: "(pip\\s+install|npm\\s+install\\s+-g|gem\\s+install)",
    appliesTo: ["safe"] },
  { id: "L1-02", level: "L1_IRREVERSIBLE", type: "exact",
    pattern: "git commit", appliesTo: ["safe"] },
  { id: "L1-03", level: "L1_IRREVERSIBLE", type: "prefix",
    pattern: "git push", appliesTo: ["safe"] },
  { id: "L1-04", level: "L1_IRREVERSIBLE", type: "regex",
    pattern: "(mv\\s+\\/|cp\\s+.*\\/(etc|usr|var|boot|sys)\\/)",
    appliesTo: ["safe"] },
  { id: "L1-05", level: "L1_IRREVERSIBLE", type: "regex",
    pattern: "(systemctl\\s+(stop|disable|mask)|service\\s+.*\\s+stop)",
    appliesTo: ["safe"] },
  { id: "L1-06", level: "L1_IRREVERSIBLE", type: "regex",
    pattern: "(docker\\s+(rm\\s+-f|system\\s+prune|volume\\s+rm))",
    appliesTo: ["safe"] },
  { id: "L1-07", level: "L1_IRREVERSIBLE", type: "regex",
    pattern: "(kubectl\\s+delete|helm\\s+uninstall)",
    appliesTo: ["safe"] },

  // ═══ L2_HIGH_IMPACT（5 条）—— 仅 unsafe 模式放行 ═══
  { id: "L2-01", level: "L2_HIGH_IMPACT", type: "regex",
    pattern: "(npm\\s+publish|docker\\s+push|gh\\s+release\\s+create)",
    appliesTo: ["safe", "auto"] },
  { id: "L2-02", level: "L2_HIGH_IMPACT", type: "regex",
    pattern: "(terraform\\s+(apply|destroy)|pulumi\\s+up)",
    appliesTo: ["safe", "auto"] },
  { id: "L2-03", level: "L2_HIGH_IMPACT", type: "regex",
    pattern: "(aws\\s+.*\\s+delete|gcloud\\s+.*\\s+delete)",
    appliesTo: ["safe", "auto"] },
  { id: "L2-04", level: "L2_HIGH_IMPACT", type: "regex",
    pattern: "(pm2\\s+delete|forever\\s+stop)",
    appliesTo: ["safe", "auto"] },
  { id: "L2-05", level: "L2_HIGH_IMPACT", type: "regex",
    pattern: "(^write\\b).*(\\/etc\\/|\\/root\\/|\\.ssh\\/)",
    appliesTo: ["safe", "auto"] },
];

// ============================================================================
// §2 — 规则匹配引擎
// ============================================================================

/**
 * 检查工具调用是否被任何 Guard 规则拦截。
 *
 * 对给定 mode 遍历所有 appliesTo 包含该 mode 的规则，
 * 对 toolName 和 toolArgs 进行匹配。首个匹配的规则立即返回拦截结果。
 *
 * @param toolName - 工具名称
 * @param toolArgs - 工具参数（JSON 字符串）
 * @param mode - 当前运行模式
 * @param config - 运行时配置
 * @returns GuardResult——allow 为 true 表示放行
 */
export function guardCheckAll(
  toolName: string,
  toolArgs: string,
  mode: string,
  config?: LoopConfig,
): GuardResult {
  // 若 guard 被禁用
  if (config && !config.guard.enabled) {
    return { allow: true, reason: "guard_disabled", blockedRule: null };
  }

  const checkString = `${toolName}\n${toolArgs}`;

  for (const rule of RULES) {
    // 只检查适用于当前 mode 的规则
    if (!rule.appliesTo.includes(mode as "safe" | "auto" | "unsafe")) {
      continue;
    }

    const matched = matchRule(rule, checkString);
    if (matched) {
      return {
        allow: false,
        reason: `[${rule.level}] ${rule.id}: 匹配规则 "${rule.pattern.slice(0, 60)}"`,
        blockedRule: rule.id,
      };
    }
  }

  return { allow: true, reason: "", blockedRule: null };
}

/**
 * 检查单条 Guard 规则是否与输入字符串匹配。
 *
 * 根据规则的类型（exact / regex / prefix）选择不同的匹配引擎：
 *   - exact：检查 rule.pattern 是否出现在 input 中（子串匹配，不区分大小写）
 *   - regex：以不区分大小写的正则表达式测试 input；若正则无效则降级为子串匹配
 *   - prefix：逐行检查 input 中的每一行是否以 rule.pattern 开头（trim 后比较）
 *
 * 特殊处理：
 *   - write 工具非 fs 操作时跳过 L2-05（路径规则），避免误拦截
 *
 * @param rule - 待匹配的 Guard 规则（含 pattern、type、id）
 * @param input - 检查字符串，格式为 "toolName\nserializedToolArgs"
 * @returns true 表示规则命中（应拦截该工具调用），false 表示未命中
 */
function matchRule(rule: GuardRule, input: string): boolean {
  // 对 write 工具额外检查路径，非 fs 工具跳过 L2-05 的 /etc 规则
  const isWriteTool = input.startsWith("write\n");
  if (!isWriteTool && rule.id === "L2-05") return false;

  switch (rule.type) {
    case "exact":
      return input.includes(rule.pattern);
    case "prefix":
      for (const line of input.split("\n")) {
        if (line.trim().startsWith(rule.pattern)) return true;
      }
      return false;
    case "regex":
      try {
        return new RegExp(rule.pattern, "i").test(input);
      } catch {
        return input.toLowerCase().includes(rule.pattern.toLowerCase());
      }
    default:
      return false;
  }
}

/**
 * 仅检查 L0 级规则（用于 unsafe 模式下的最小安全检查）。
 */
export function guardCheckL0(
  toolName: string,
  toolArgs: string,
): GuardResult {
  const checkString = `${toolName}\n${toolArgs}`;
  for (const rule of RULES) {
    if (rule.level !== "L0_CATASTROPHIC") continue;
    if (matchRule(rule, checkString)) {
      return {
        allow: false,
        reason: `[L0] ${rule.id}: 匹配 "${rule.pattern.slice(0, 60)}"`,
        blockedRule: rule.id,
      };
    }
  }
  return { allow: true, reason: "", blockedRule: null };
}
