#!/usr/bin/env bash
# ============================================================================
# loop-deepseek 启动脚本 (Linux/macOS)
#
# 职责：
#   1. 校验 Bun 运行时是否已安装
#   2. 校验 DEEPSEEK_API_KEY 环境变量
#   3. 透传所有命令行参数给 bun run src/index.ts
#
# 用法：
#   ./scripts/start.sh "say hello in 3 languages"
#   ./scripts/start.sh "Build a CLI tool" --max-turns 30 --mode auto
#   ./scripts/start.sh "hello" --single-step
# ============================================================================

set -euo pipefail

# --- 颜色定义 ---
RED='\033[0;31m'
YELLOW='\033[0;33m'
GREEN='\033[0;32m'
NC='\033[0m' # No Color

echo -e "${GREEN}[loop-deepseek] Starting...${NC}"

# --- 1. 校验 Bun 运行时 ---
if ! command -v bun &> /dev/null; then
    echo -e "${RED}[loop-deepseek] ERROR: Bun is not installed.${NC}"
    echo ""
    echo "  Install Bun:"
    echo "    curl -fsSL https://bun.sh/install | bash"
    echo ""
    echo "  Or visit: https://bun.sh/docs/installation"
    exit 1
fi

BUN_VERSION=$(bun --version)
echo -e "${GREEN}[loop-deepseek] Bun version: ${BUN_VERSION}${NC}"

# --- 2. 校验 DEEPSEEK_API_KEY ---
if [ -z "${DEEPSEEK_API_KEY:-}" ]; then
    echo -e "${RED}[loop-deepseek] ERROR: DEEPSEEK_API_KEY is not set.${NC}"
    echo ""
    echo "  Set it via:"
    echo "    export DEEPSEEK_API_KEY=\"sk-your-key\""
    echo ""
    echo "  Get your API key at: https://platform.deepseek.com/api_keys"
    exit 1
fi

echo -e "${GREEN}[loop-deepseek] DEEPSEEK_API_KEY is set.${NC}"

# --- 3. 确定项目根目录 ---
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

# --- 4. 切换到项目根目录 ---
cd "$PROJECT_ROOT"

# --- 5. 透传参数启动 ---
echo -e "${YELLOW}[loop-deepseek] Running: bun run src/index.ts $*${NC}"
echo ""

exec bun run src/index.ts "$@"
