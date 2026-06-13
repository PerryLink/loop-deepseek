# ============================================================================
# loop-deepseek 启动脚本 (Windows PowerShell)
#
# 职责：
#   1. 校验 Bun 运行时是否已安装
#   2. 校验 DEEPSEEK_API_KEY 环境变量
#   3. 透传所有命令行参数给 bun run src/index.ts
#
# 用法：
#   .\scripts\start.ps1 "say hello in 3 languages"
#   .\scripts\start.ps1 "Build a CLI tool" --max-turns 30 --mode auto
#   .\scripts\start.ps1 "hello" --single-step
#
# 注意：如遇到执行策略限制，请先运行：
#   Set-ExecutionPolicy -Scope CurrentUser -ExecutionPolicy RemoteSigned
# ============================================================================

param(
    [Parameter(ValueFromRemainingArguments = $true)]
    [string[]]$RemainingArgs
)

# --- 颜色函数 ---
function Write-ColorOutput {
    param([string]$Message, [string]$Color = "White")
    Write-Host $Message -ForegroundColor $Color
}

Write-ColorOutput "[loop-deepseek] Starting..." "Green"

# --- 1. 校验 Bun 运行时 ---
$bunPath = Get-Command bun -ErrorAction SilentlyContinue
if (-not $bunPath) {
    Write-ColorOutput "[loop-deepseek] ERROR: Bun is not installed." "Red"
    Write-Host ""
    Write-Host "  Install Bun:"
    Write-Host "    powershell -c `"irm bun.sh/install.ps1 | iex`""
    Write-Host ""
    Write-Host "  Or visit: https://bun.sh/docs/installation"
    exit 1
}

$bunVersion = bun --version
Write-ColorOutput "[loop-deepseek] Bun version: $bunVersion" "Green"

# --- 2. 校验 DEEPSEEK_API_KEY ---
if ([string]::IsNullOrEmpty($env:DEEPSEEK_API_KEY)) {
    Write-ColorOutput "[loop-deepseek] ERROR: DEEPSEEK_API_KEY is not set." "Red"
    Write-Host ""
    Write-Host "  Set it via:"
    Write-Host '    $env:DEEPSEEK_API_KEY="sk-your-key"'
    Write-Host ""
    Write-Host "  Get your API key at: https://platform.deepseek.com/api_keys"
    exit 1
}

Write-ColorOutput "[loop-deepseek] DEEPSEEK_API_KEY is set." "Green"

# --- 3. 确定项目根目录并切换 ---
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$projectRoot = Split-Path -Parent $scriptDir
Set-Location $projectRoot

# --- 4. 透传参数启动 ---
$allArgs = $RemainingArgs -join " "
Write-ColorOutput "[loop-deepseek] Running: bun run src/index.ts $allArgs" "Yellow"
Write-Host ""

# 使用 & 调用操作符传递剩余参数
$argList = @("run", "src/index.ts") + $RemainingArgs
& bun $argList

# 捕获退出码
$exitCode = $LASTEXITCODE

Write-ColorOutput "[loop-deepseek] Process exited with code: $exitCode" "Green"
exit $exitCode
