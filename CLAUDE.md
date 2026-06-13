# CLAUDE.md — loop-deepseek 项目上下文说明

> 自建 ReAct agent loop 引擎 —— reasoning_content 全量 round-trip 缓存，直连 DeepSeek V4 API。
> 零框架依赖，TypeScript strict 模式，Bun 编译为独立二进制。

---

## 项目概述

loop-deepseek 是一个自建的 ReAct agent loop 引擎。它通过 HTTP 直接调用 DeepSeek API（thinking 模式 + tool calling + 1M context），不依赖 LangChain、CrewAI、AutoGPT 等任何第三方 agent 框架。

**核心差异化：** 唯一将 `reasoning_content` 跨轮次 round-trip 回传作为核心设计的 agent loop 引擎。社区工具的 agent loop 每次 tool call 返回后 reasoning_content 被丢弃，下一轮重新推理浪费 token。loop-deepseek 缓存并重新注入 reasoning_content，多轮任务中节省 40-60% 推理 token 成本。

---

## 技术栈

| 层级 | 选型 | 说明 |
|------|------|------|
| 运行时/编译器 | Bun >= 1.0.0 | 原生 TypeScript → 独立二进制编译 (`bun build --compile`) |
| 编程语言 | TypeScript (strict) | 所有类型严格声明，禁用 `any`（工具输入等少数例外） |
| Agent 框架 | 无 | 全部自建，API 调用 → 响应解析 → tool 执行全在二进制内完成 |
| LLM API | DeepSeek API 双端点 | 原生端点（主用，支持 thinking + reasoning_content）；OpenAI 兼容端点（备用） |
| CLI 参数解析 | Bun.argv | 零外部依赖，保持二进制自包含 |
| 测试框架 | Bun test | `bun test` 原生支持 TypeScript |

---

## 快速开始

```bash
# 安装依赖（仅 Bun 本身，零 npm 依赖）
bun install

# 设置 API Key（必需）
export DEEPSEEK_API_KEY="sk-your-key"          # Linux/macOS
$env:DEEPSEEK_API_KEY="sk-your-key"            # Windows PowerShell

# 运行
bun run src/index.ts "say hello in 3 languages"

# 使用启动脚本（自动校验环境）
./scripts/start.sh "your task description"     # Linux/macOS
.\scripts\start.ps1 "your task description"    # Windows

# 完整 ReAct 循环
bun run src/index.ts "Build a Python CLI weather tool" --max-turns 50 --mode auto

# 单次 API 调用验证模式（M1）
bun run src/index.ts "hello" --single-step

# 编译为独立二进制
bun build ./src/index.ts --compile --outfile dist/loop-deepseek
bun build ./src/index.ts --compile --outfile dist/loop-deepseek.exe  # Windows

# 运行测试
bun test
bun test --coverage
```

---

## 可用命令/脚本

| 命令 | 说明 |
|------|------|
| `bun start` | 启动 agent loop（等同于 `bun run src/index.ts`） |
| `bun run build` | 编译为 Linux/macOS 独立二进制 (`dist/loop-deepseek`) |
| `bun run build:win` | 编译为 Windows 独立二进制 (`dist/loop-deepseek.exe`) |
| `bun test` | 运行全部测试 |
| `bun test --coverage` | 运行测试并生成覆盖率报告 |
| `bun run dev` | 开发模式（文件变更自动重启） |
| `bun run lint` | ESLint 代码检查 |
| `bun run format` | Prettier 代码格式化 |

---

## CLI 参数说明

| 参数 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `<task>` | string | (必需) | 自然语言任务描述，支持中文 |
| `--model` | string | `deepseek-chat` | DeepSeek 模型名称 |
| `--max-turns` | number | `50` | 最大循环轮次（硬止损） |
| `--mode` | `safe`/`auto`/`unsafe` | `auto` | 安全模式：safe(严格)=所有 Guard 规则生效，auto(自动)=L2 可确认，unsafe(宽松)=仅 L0 拦截 |
| `--endpoint` | `native`/`openai-compat` | `native` | API 端点：native(原生，支持 reasoning_content)，openai-compat(兼容模式，仅 tool calling) |
| `--thinking-disabled` | flag | (未设置) | 关闭 thinking 模式（策略3），模型不生成 reasoning_content |
| `--budget-limit` | number | (无限制) | 美元硬上限，到达后在下一次 tool-call 边界优雅停止 |
| `--single-step` | flag | (未设置) | 单次 API 调用验证模式，不进入完整 ReAct 循环 |

---

## 6 个内置工具

| 工具 | 功能 | 关键参数 | 限制 |
|------|------|---------|------|
| **bash** | 沙箱化子进程执行 | 命令字符串 | 超时 60s → SIGTERM → 2s 后 SIGKILL；输出截断 50KB |
| **read** | 读文件/目录列表 | `file_path`（必填）, `offset`, `limit` | 最大 2000 行；二进制文件输出 hex dump |
| **write** | 覆写文件 | `file_path`, `content` | 自动创建父目录；Guard 路径校验 |
| **edit** | 精确字符串替换 | `file_path`, `old_string`, `new_string`, `replace_all` | 唯一匹配校验（未设置 replace_all 时）；支持 replace_all 模式 |
| **glob** | 文件模式匹配 | `pattern`（必填，如 `**/*.ts`）, `path` | 按 mtime 降序，最大 500 条 |
| **grep** | 内容搜索 (ripgrep) | `pattern`（正则）, `path`, `glob`, `output_mode` | content/files/count 模式；最大 250 条；rg 未安装时返回安装指引 |

---

## Guard Layer 安全规则

纯函数 banned_behaviors 规则引擎——编译进二进制，LLM 不可绕过。

| 级别 | 名称 | 生效模式 | 示例规则 |
|------|------|---------|---------|
| **L0** | 灾难性 | 全模式（含 unsafe） | `rm -rf /`, `mkfs`, fork bomb, `iptables -F`, `eval`, `DROP TABLE`, `:(){:\|:&};:` |
| **L1** | 不可逆 | safe + auto | `rm`（非递归）, `git reset --hard`, `git clean -fd`, `chmod 777`, `shutdown` |
| **L2** | 高影响 | safe（auto 可确认） | 批量 `rm *.log`, 全局 `npm install -g`, `pip install --user`, `curl | sh` |

---

## 推理策略（ReasoningManager 三种模式）

| 策略 | 名称 | 触发条件 | reasoning_content 处理 |
|------|------|---------|----------------------|
| **策略1** | FULL_RETENTION | 默认——始终启用 | 每轮完整保留 reasoning_content，下一轮 POST 完整回传 |
| **策略2** | CACHE_INJECTION | compaction 触发后 | 被压缩中间轮次的 reasoning 首 200 字符注入摘要 |
| **策略3** | THINKING_DISABLED | `--thinking-disabled` 或 budget > 95% | 不生成、不缓存、不回传 reasoning_content |

**关键注意事项：** 空 reasoning_content 使用 `!== undefined` 检查，而非 truthy 检查。`""` 是合法值（模型选择不思考），此时仍应回传 `""` 以维持消息结构一致性。

---

## 收敛判断（5 个停止条件 + 2 个附加条件）

| 优先级 | 停止条件 | 退出码 | 说明 |
|--------|---------|--------|------|
| 1 | `user_interrupt` | 130 | SIGINT/SIGTERM 信号 |
| 2 | `budget_exhausted` | 2 | 上下文窗口 >= 98% |
| 3 | `guard_blocked_all` | 4 | 当前轮所有 tool_calls 被拦截 |
| 4 | `max_turns_reached` | 1 | 达到 maxTurns 上限 |
| 5 | `task_completed` | 0 | finish_reason="stop" + 无 tool_calls |
| 6 | `no_progress` | 3 | 3 层收敛检测（空闲轮次/Error loop/Stagnant output） |

多条件同时触发时按优先级取最高条件。

---

## 目录结构

```
loop-deepseek/
├── CLAUDE.md                   # 本文件——项目上下文说明
├── DESIGN.md                   # 详细设计文档
├── README.md                   # 项目 README（中英双语）
├── IMPLEMENTATION_PLAN.md      # 实施计划
├── LICENSE                     # Apache-2.0
├── package.json                # Bun 项目元数据
├── tsconfig.json               # TypeScript strict 编译配置
├── loop-deepseek.config.json   # 默认配置文件
├── scripts/
│   ├── start.sh                # Linux/macOS 启动脚本
│   └── start.ps1               # Windows 启动脚本
├── src/
│   ├── index.ts                # CLI 入口
│   ├── types.ts                # 全局类型定义
│   ├── config.ts               # 配置管理
│   ├── loop-engine.ts          # ReAct Loop 引擎
│   ├── api-client.ts           # DeepSeek API 客户端
│   ├── message-builder.ts      # 消息构建器
│   ├── reasoning-manager.ts    # 推理内容管理器
│   ├── token-budget.ts         # Token 预算追踪
│   ├── convergence.ts          # 收敛判断
│   ├── guard-layer.ts          # Guard Layer
│   ├── tool-registry.ts        # 工具注册表
│   └── tools/
│       ├── bash.ts             # bash 工具
│       ├── read.ts             # read 工具
│       ├── write.ts            # write 工具
│       ├── edit.ts             # edit 工具
│       ├── glob.ts             # glob 工具
│       └── grep.ts             # grep 工具
├── tests/
│   ├── loop-engine.test.ts
│   ├── api-client.test.ts
│   ├── message-builder.test.ts
│   ├── reasoning-manager.test.ts
│   ├── token-budget.test.ts
│   ├── convergence.test.ts
│   ├── guard-layer.test.ts
│   ├── tool-registry.test.ts
│   └── tools.test.ts
└── dist/                       # Bun 编译产物（gitignore）
    ├── loop-deepseek           # Linux/macOS 独立二进制
    └── loop-deepseek.exe       # Windows 独立二进制
```

---

## 出口代码

| 退出码 | 状态 | 含义 |
|--------|------|------|
| `0` | completed | 任务完成 |
| `1` | max_turns | 达到最大轮次上限 |
| `2` | budget_exhausted | Token 预算耗尽 |
| `3` | no_progress | 无进展（死循环检测） |
| `4` | guard_blocked | Guard 层拦截 |
| `130` | user_interrupt | 用户中断 (SIGINT) |

---

## 开发注意事项

- **TypeScript strict 模式：** 所有类型严格声明，`noUnusedLocals: false` / `noUnusedParameters: false` 以允许开发中的草稿代码
- **模块导入使用 `.js` 扩展名：** Bun 的 ESM 解析需要 `import ... from "./config.js"` 而非 `.ts`
- **reasoning_content 空值处理：** 必须使用 `!== undefined` 检查，不能用 truthy。`""` 是合法值
- **API 端点：** 原生端点 `api.deepseek.com/chat/completions` 支持 thinking；OpenAI 兼容端点 `api.deepseek.com/v1` 仅支持 tool calling
- **成本估算：** input $0.14/M tokens, output $0.28/M tokens, reasoning ~$0.55/M tokens（均以实际 API 定价为准）
- **测试：** 添加新功能时同步添加单元测试，`bun test` 运行全部测试
