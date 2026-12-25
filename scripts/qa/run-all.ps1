<#
.SYNOPSIS
  一键运行 xycg-vue 的可用性巡检（monitor.mjs）、认证冒烟测试（auth-smoke.mjs），可选第二轮功能冒烟（-Feature）与本机单测/lint/构建检查。

.DESCRIPTION
  默认只通过公开 HTTP 接口做只读/低副作用检查，不需要线上写权限，也不会创建账号或发送真实邮件：

    1. scripts/ops/monitor.mjs    —— 健康检查、providers 结构、首页/登录页（GET）。
    2. scripts/qa/auth-smoke.mjs  —— 认证/账号接口冒烟（只做被拒路径，注册拒绝测试按开关安全跳过）。
    3. -Feature 时追加 scripts/qa/feature-smoke.mjs —— 第二轮功能冒烟（审计日志 / 反馈 / 评论审核）：
       公开检查始终只读；仅当环境中已设置 QA_ADMIN_USERNAME / QA_ADMIN_PASSWORD 时才登录并执行写路径，
       写路径会创建并自动清理测试反馈/评论；管理员启用 TOTP（need2fa）时安全跳过。
    4. -Tests / -Lint / -Build    —— 可选的本机质量检查（需要已安装 Node 22 + npm 并执行过 npm ci）。

  任何一步失败（非 0 退出码）都会让本脚本最终以 1 退出。

.PARAMETER BaseUrl
  目标站点根地址。不传时各子脚本使用其默认值（https://xycg.online）。
  例如本地生产模式：-BaseUrl http://127.0.0.1:4173

.PARAMETER TimeoutMs
  单个 HTTP 请求超时（毫秒）。不传时子脚本默认 8000。

.PARAMETER WebhookUrl
  仅传给 monitor.mjs：失败时 POST 告警的地址（不传则不发告警）。

.PARAMETER NodePath
  指定 node.exe 路径。不传时依次查找环境变量 XYCG_NODE、PATH、C:\xycg\runtime\node-v22.14.0-win-x64\node.exe。

.PARAMETER AllowUndeployed
  传给 auth-smoke.mjs：/api/user-data 尚未部署（404）时记 SKIP 而不是 FAIL（环境变量 SMOKE_ALLOW_UNDEPLOYED=1）。

.PARAMETER SkipMonitor
  跳过 monitor.mjs。

.PARAMETER SkipSmoke
  跳过 auth-smoke.mjs。

.PARAMETER Feature
  追加运行 feature-smoke.mjs（第二轮功能冒烟：审计日志 / 反馈 / 评论审核）。
  未设置 QA_ADMIN_USERNAME / QA_ADMIN_PASSWORD 时只跑公开只读检查（写路径记 SKIP，exit 0）；
  两个环境变量都设置后才登录并执行带 finally 自动清理的反馈/评论写路径。
  凭据只从环境变量读取（不会自动读 server/.env.local），脚本输出不打印密码 / Cookie。

.PARAMETER Tests
  追加运行 npm run test（vitest）。

.PARAMETER Lint
  追加运行 npm run lint（eslint）。

.PARAMETER Build
  追加运行 npm run build（vue-tsc -b && vite build，会重写 dist/，仅建议在开发机使用）。

.NOTES
  providers 预期值可通过环境变量覆盖：EXPECT_EMAIL / EXPECT_QQ / EXPECT_ALIPAY /
  EXPECT_INVITE_REQUIRED / EXPECT_REQUIRE_VERIFIED_CONTACT，详见 docs/ops/QA.md。

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\qa\run-all.ps1

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\qa\run-all.ps1 -BaseUrl http://127.0.0.1:4173 -AllowUndeployed

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\qa\run-all.ps1 -Tests -Lint -Build

.EXAMPLE
  # 追加第二轮功能冒烟：未设置 QA_ADMIN_* 时只跑公开检查；设置后跑管理员全链路（写路径自动清理）
  $env:QA_ADMIN_USERNAME = 'admin'; $env:QA_ADMIN_PASSWORD = '******'
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\qa\run-all.ps1 -Feature
#>
[CmdletBinding()]
param(
  [string]$BaseUrl = '',
  [int]$TimeoutMs = 0,
  [string]$WebhookUrl = '',
  [string]$NodePath = '',
  [switch]$AllowUndeployed,
  [switch]$SkipMonitor,
  [switch]$SkipSmoke,
  [switch]$Feature,
  [switch]$Tests,
  [switch]$Lint,
  [switch]$Build
)

Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'

$script:RepoRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$script:Results = New-Object System.Collections.ArrayList

function Write-Step {
  param([string]$Message, [ValidateSet('INFO', 'WARN', 'ERROR')][string]$Level = 'INFO')
  $line = '[{0}] [{1}] {2}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Level, $Message
  if ($Level -eq 'ERROR') { [Console]::Error.WriteLine($line) } else { Write-Output $line }
}

function Add-StepResult {
  param([string]$Name, [bool]$Ok, [string]$Note = '')
  [void]$script:Results.Add([pscustomobject]@{ Name = $Name; Ok = $Ok; Note = $Note })
  $tag = 'FAIL'
  if ($Ok) { $tag = 'PASS' }
  $suffix = ''
  if ($Note.Length -gt 0) { $suffix = "（$Note）" }
  Write-Step ("[{0}] {1}{2}" -f $tag, $Name, $suffix)
}

function Resolve-NodePath {
  param([string]$Explicit = '')
  if (-not [string]::IsNullOrWhiteSpace($Explicit)) {
    if (Test-Path -LiteralPath $Explicit -PathType Leaf) { return (Resolve-Path -LiteralPath $Explicit).Path }
    throw "指定的 -NodePath 不存在: $Explicit"
  }
  $envNode = [Environment]::GetEnvironmentVariable('XYCG_NODE')
  if (-not [string]::IsNullOrWhiteSpace($envNode)) {
    if (Test-Path -LiteralPath $envNode -PathType Leaf) { return (Resolve-Path -LiteralPath $envNode).Path }
    throw "环境变量 XYCG_NODE 指向的文件不存在: $envNode"
  }
  $cmd = Get-Command -Name 'node.exe' -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($null -eq $cmd) {
    $cmd = Get-Command -Name 'node' -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  }
  if ($null -ne $cmd -and -not [string]::IsNullOrWhiteSpace([string]$cmd.Source)) { return [string]$cmd.Source }
  $known = 'C:\xycg\runtime\node-v22.14.0-win-x64\node.exe'
  if (Test-Path -LiteralPath $known -PathType Leaf) { return $known }
  throw '找不到 Node.js（需要 22+）：请把 node 加入 PATH，或用 -NodePath / 环境变量 XYCG_NODE 指定。'
}

function Find-Npm {
  $cmd = Get-Command -Name 'npm.cmd' -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($null -ne $cmd -and -not [string]::IsNullOrWhiteSpace([string]$cmd.Source)) { return [string]$cmd.Source }
  $cmd = Get-Command -Name 'npm' -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($null -ne $cmd -and -not [string]::IsNullOrWhiteSpace([string]$cmd.Source)) { return [string]$cmd.Source }
  return ''
}

function Invoke-NodeScript {
  param(
    [string]$Name,
    [string]$NodeExe,
    [string]$ScriptPath,
    [hashtable]$EnvVars = @{}
  )
  if (-not (Test-Path -LiteralPath $ScriptPath -PathType Leaf)) {
    Add-StepResult -Name $Name -Ok $false -Note "脚本不存在: $ScriptPath"
    return
  }
  $saved = @{}
  foreach ($key in $EnvVars.Keys) {
    $saved[$key] = [Environment]::GetEnvironmentVariable($key)
    [Environment]::SetEnvironmentVariable($key, [string]$EnvVars[$key])
  }
  $exitCode = 1
  try {
    & $NodeExe $ScriptPath
    $exitCode = $LASTEXITCODE
  } catch {
    Write-Step ("{0}: 启动失败: {1}" -f $Name, $_.Exception.Message) 'ERROR'
    $exitCode = 1
  } finally {
    foreach ($key in $saved.Keys) { [Environment]::SetEnvironmentVariable($key, $saved[$key]) }
  }
  if ($exitCode -eq 0) { Add-StepResult -Name $Name -Ok $true -Note 'exit 0' } else { Add-StepResult -Name $Name -Ok $false -Note "exit $exitCode" }
}

function Invoke-NpmScript {
  param([string]$Name, [string]$NpmCommand, [string]$ScriptName)
  if ([string]::IsNullOrWhiteSpace($NpmCommand)) {
    Add-StepResult -Name $Name -Ok $false -Note '找不到 npm（可选检查需要 Node 22 + npm，且已在仓库根目录执行 npm ci）'
    return
  }
  $exitCode = 1
  Push-Location -LiteralPath $script:RepoRoot
  try {
    & $NpmCommand run $ScriptName
    $exitCode = $LASTEXITCODE
  } catch {
    Write-Step ("{0}: 启动失败: {1}" -f $Name, $_.Exception.Message) 'ERROR'
    $exitCode = 1
  } finally {
    Pop-Location
  }
  if ($exitCode -eq 0) { Add-StepResult -Name $Name -Ok $true -Note 'exit 0' } else { Add-StepResult -Name $Name -Ok $false -Note "exit $exitCode" }
}

$overallStart = Get-Date
$nodeExe = ''
try {
  $nodeExe = Resolve-NodePath -Explicit $NodePath
  Write-Step "仓库根目录: $script:RepoRoot"
  Write-Step "Node: $nodeExe"
} catch {
  Write-Step ([string]$_.Exception.Message) 'ERROR'
  exit 1
}

$httpEnv = @{}
if (-not [string]::IsNullOrWhiteSpace($BaseUrl)) { $httpEnv['BASE_URL'] = $BaseUrl }
if ($TimeoutMs -gt 0) { $httpEnv['TIMEOUT_MS'] = [string]$TimeoutMs }
if (-not [string]::IsNullOrWhiteSpace($WebhookUrl)) { $httpEnv['WEBHOOK_URL'] = $WebhookUrl }

if (-not $SkipMonitor) {
  Write-Step '---------- monitor（可用性巡检） ----------'
  Invoke-NodeScript -Name 'monitor' -NodeExe $nodeExe -ScriptPath (Join-Path $script:RepoRoot 'scripts\ops\monitor.mjs') -EnvVars $httpEnv
}

if (-not $SkipSmoke) {
  Write-Step '---------- auth-smoke（认证冒烟） ----------'
  $smokeEnv = @{}
  foreach ($key in $httpEnv.Keys) { $smokeEnv[$key] = $httpEnv[$key] }
  $smokeEnv.Remove('WEBHOOK_URL')
  if ($AllowUndeployed) { $smokeEnv['SMOKE_ALLOW_UNDEPLOYED'] = '1' }
  Invoke-NodeScript -Name 'auth-smoke' -NodeExe $nodeExe -ScriptPath (Join-Path $script:RepoRoot 'scripts\qa\auth-smoke.mjs') -EnvVars $smokeEnv
}

if ($Feature) {
  Write-Step '---------- feature-smoke（第二轮功能冒烟：审计日志 / 反馈 / 评论审核） ----------'
  $featureEnv = @{}
  foreach ($key in $httpEnv.Keys) { $featureEnv[$key] = $httpEnv[$key] }
  $featureEnv.Remove('WEBHOOK_URL')
  # QA_ADMIN_USERNAME / QA_ADMIN_PASSWORD 不在此处设置：只沿用调用方当前环境，未设置时脚本只跑公开检查。
  Invoke-NodeScript -Name 'feature-smoke' -NodeExe $nodeExe -ScriptPath (Join-Path $script:RepoRoot 'scripts\qa\feature-smoke.mjs') -EnvVars $featureEnv
}

if ($Tests -or $Lint -or $Build) {
  $npmCommand = Find-Npm
  if ($Tests) {
    Write-Step '---------- tests（npm run test） ----------'
    Invoke-NpmScript -Name 'tests' -NpmCommand $npmCommand -ScriptName 'test'
  }
  if ($Lint) {
    Write-Step '---------- lint（npm run lint） ----------'
    Invoke-NpmScript -Name 'lint' -NpmCommand $npmCommand -ScriptName 'lint'
  }
  if ($Build) {
    Write-Step '---------- build（npm run build） ----------'
    Invoke-NpmScript -Name 'build' -NpmCommand $npmCommand -ScriptName 'build'
  }
}

Write-Step '========== 汇总 =========='
foreach ($result in $script:Results) {
  $tag = 'FAIL'
  if ($result.Ok) { $tag = 'PASS' }
  Write-Step ("[{0}] {1} {2}" -f $tag, $result.Name, $result.Note)
}
$failedCount = 0
foreach ($result in $script:Results) { if (-not $result.Ok) { $failedCount++ } }
$passedCount = $script:Results.Count - $failedCount
$elapsed = [Math]::Round(((Get-Date) - $overallStart).TotalSeconds, 1)
$overallTag = 'PASS'
if ($failedCount -gt 0) { $overallTag = 'FAIL' }
Write-Step ("总计 {0} 步: 通过 {1}，失败 {2}，耗时 {3}s → {4}" -f $script:Results.Count, $passedCount, $failedCount, $elapsed, $overallTag)

if ($failedCount -gt 0) { exit 1 }
exit 0
