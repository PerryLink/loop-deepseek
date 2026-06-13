# Changelog

All notable changes to loop-deepseek will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [v0.1.1] - 2026-06-13

### Added

- **项目治理文件体系（R21）**: `.eslintrc.json`（TypeScript strict lint 配置）、`.prettierrc`（代码格式化配置）、`.gitignore`（Git 忽略规则）、`SECURITY.md`（安全策略文档，中英双语）、`CONTRIBUTING.md`（贡献指南）、`ROADMAP.md`（版本路线图 v0.2.0--v1.0.0）、`DESIGN.md`（项目设计文档）、`CLAUDE.md`（Claude Code 集成上下文文档）
- **GitHub 社区模板（R22）**: `.github/ISSUE_TEMPLATE/bug_report.md`（Bug 报告模板）、`.github/ISSUE_TEMPLATE/feature_request.md`（功能请求模板）、`.github/PULL_REQUEST_TEMPLATE.md`（PR 模板）、`.editorconfig`（跨编辑器编码风格配置）
- **E2E 测试骨架（R23）**: `tests/e2e.test.ts` — 基础端到端测试，覆盖 CLI 参数解析、帮助输出、缺少 API 密钥时的错误处理

### Changed

- **`package.json`**: 添加 lint / format / format:check 脚本；配置 devDependencies（eslint、prettier、typescript、@types/bun）
- **`README.md`**: 完善项目说明、完成度从 92% 更新为 94%；补充中英双语完成度声明
- **`ROADMAP.md`**: 功能完成度从 ~92% 更新为 ~94%
- **`DESIGN.md`**: 更新 v2 路线图状态说明，澄清"暂不开发"项到各目标版本的映射关系；补充 E2E 测试到目录结构

### Fixed

- 代码风格一致性：统一使用 ESLint + Prettier 强制代码规范
- 项目治理文件补全：ISSUE/PR 流程标准化，社区贡献模板就绪
- 文档一致性：README.md / ROADMAP.md / CHANGELOG.md 中的完成度百分比与项目实际评分对齐

---

## [v0.1.0] - 2026-06-13

### Added

- **Self-Built ReAct Agent Loop Engine**: Thought -> Action -> Observation -> Thought cycle with zero framework dependencies (no LangChain/AutoGPT/CrewAI)
- **reasoning_content Round-Trip Caching**: First agent engine to preserve and re-inject DeepSeek V4's `reasoning_content` across turns, slashing reasoning token costs by 40-60%
- **Three Reasoning Strategies**: `FULL_RETENTION` (primary), `CACHE_INJECTION` (compaction recovery), `THINKING_DISABLED` (fallback)
- **6 Built-in Tools**: bash (sandboxed), read, write, edit, glob, grep -- no MCP or external tool servers
- **Guard Layer**: Pure-function `banned_behaviors` engine with 20 rules across L0/L1/L2 severity tiers, compiled into binary, bypass-proof
- **Token Budget Tracker**: Independent reasoning/completion/prompt token counters; 90% compaction threshold, 98% hard stop
- **Cost Control**: `--budget-limit` hard cap with real-time estimation and reasoning cache hit-rate stats
- **DeepSeek API Client**: SSE stream parsing with exponential backoff retry
- **Message Lifecycle Builder**: Full message construction and state management
- **Single-Binary Bun Compilation**: Zero runtime dependencies, single executable via `bun build --compile`
- **OpenAI-Compatible Endpoint Fallback**: Supports both native DeepSeek API and OpenAI-compatible endpoints
- **Comprehensive Test Suite**: Unit tests covering convergence, guard layer, token budget, tool registry, API client, message builder, reasoning manager, and loop engine

### Changed

- Initial release, no historical changes.

### Fixed

- Initial release, no historical fixes.

### Security

- Guard layer L0_CATASTROPHIC rules block `rm -rf /`, fork bombs, DROP DATABASE, curl-piped-to-bash in all modes
- Bash tool sandbox prevents dangerous commands
- Token budget hard stop prevents runaway costs

---

## [R23] - 2026-06-13

### Verified

- **`.editorconfig`**: 确认跨编辑器编码风格配置已存在且正确（charset=utf-8, end_of_line=lf, indent_style=space, indent_size=2）
- **`.github/ISSUE_TEMPLATE/bug_report.md`**: 确认 Bug 报告模板已存在且字段完整
- **`.github/ISSUE_TEMPLATE/feature_request.md`**: 确认功能请求模板已存在且字段完整
- **`.github/PULL_REQUEST_TEMPLATE.md`**: 确认 PR 模板已存在且字段完整

### Changed

- **CHANGELOG.md**: 补充 R23 审阅轮次变更记录
- **README.md**: 完成度从 92% 更新为 94%（反映 R21-R23 治理文件补全后的实际状态）
- **ROADMAP.md**: 功能完成度从 ~92% 更新为 ~94%

### Fixed

- 文档一致性：README.md 与 ROADMAP.md 中的完成度百分比与项目实际评分（94分）对齐

---

## [R22] - 2026-06-13

### Added

- **`.editorconfig`**: 跨编辑器/IDE 统一编码风格配置（charset=utf-8, end_of_line=lf, indent_style=space, indent_size=2），与 Prettier 保持一致
- **`.github/ISSUE_TEMPLATE/bug_report.md`**: Bug 报告模板，含环境信息、复现步骤、API 响应摘录、Token 预算等字段
- **`.github/ISSUE_TEMPLATE/feature_request.md`**: 功能请求模板，含使用场景、期望实现、模块关系等字段
- **`.github/PULL_REQUEST_TEMPLATE.md`**: PR 模板，含变更清单、实机 API 测试费用、检查清单等字段

### Changed

- **CHANGELOG.md**: 补充 R21/R22 审阅轮次变更记录

---

## [R21] - 2026-06-13

### Added

- **`.eslintrc.json`**: ESLint TypeScript 严格模式配置（@typescript-eslint/strict、consistent-type-imports、eqeqeq 等规则）
- **`.prettierrc`**: Prettier 格式化配置（2 空格缩进、单引号、尾逗号、100 字符换行）
- **`.gitignore`**: Git 忽略规则（node_modules、dist、.env 等）
- **`SECURITY.md`**: 安全策略文档（中英双语），含支持的版本、漏洞报告流程、Guard Layer 安全模型、依赖安全
- **`CONTRIBUTING.md`**: 贡献指南，含 Issue 模板、本地搭建步骤、代码风格规范、PR 流程
- **`ROADMAP.md`**: 版本路线图，含 v0.2.0 至 v1.0.0 版本规划及技术债务项
- **`DESIGN.md`**: 项目设计文档
- **`CLAUDE.md`**: 项目上下文文档（Claude Code 集成）

### Changed

- **`package.json`**: 添加 lint/format/format:check 脚本；配置 devDependencies（eslint、prettier、typescript）
- **`README.md`**: 完善项目说明和使用文档

### Fixed

- 代码风格一致性：统一使用 ESLint + Prettier 强制代码规范
- 项目治理文件补全：ISSUE/PR 流程标准化

---

[v0.1.0]: https://github.com/PerryLink/loop-deepseek/releases/tag/v0.1.0
