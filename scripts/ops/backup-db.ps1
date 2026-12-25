<#
.SYNOPSIS
  备份 xycg-vue 使用的 MySQL / MariaDB 数据库为 .sql 文件（Windows PowerShell 5.1+ / PowerShell 7+）。

.DESCRIPTION
  读取 server/.env.local 里的 MYSQL_* 配置（也可用参数或环境变量覆盖），调用本机
  mariadb-dump.exe / mysqldump.exe 导出整个数据库。

  安全设计：
    * 密码只写入导出子进程的 MYSQL_PWD 环境变量，不出现在命令行参数或日志里；
    * 先写到同目录临时文件，退出码为 0、文件非空且包含完成标记（-- Dump completed）后才改名；
    * 失败时清理临时文件并以非 0 退出码结束；
    * 成功后按 RetentionDays 清理本脚本命名的过期备份（xycg_<db>_*.sql）。

  只做备份，不连接除数据库主机以外的任何服务，也不会修改数据库。

.PARAMETER EnvFile
  数据库配置文件。默认 <repo>\server\.env.local。
  显式传入但文件不存在会报错；未传且默认文件不存在时继续尝试环境变量/参数。

.PARAMETER BackupDir
  备份输出目录。默认优先级：参数 > 环境变量 XYCG_BACKUP_DIR > C:\xycg\backups。

.PARAMETER RetentionDays
  保留天数，默认 14；0 表示不清理旧备份。
  仅清理本脚本命名格式的备份（xycg_<database>_*.sql）。

.PARAMETER DbHost
  数据库主机，覆盖 MYSQL_HOST。

.PARAMETER DbPort
  数据库端口，覆盖 MYSQL_PORT。

.PARAMETER DbUser
  数据库用户名，覆盖 MYSQL_USER。

.PARAMETER DbName
  数据库名，覆盖 MYSQL_DATABASE。

.PARAMETER DumpExe
  显式指定 mariadb-dump.exe / mysqldump.exe 的路径；默认自动查找
  （环境变量 XYCG_DUMP_EXE / MARIADB_DUMP_EXE、PATH、常见 MariaDB/MySQL 安装目录）。

.PARAMETER DryRun
  只打印解析后的配置与计划，不连接数据库、不创建目录、不写任何文件。

.NOTES
  密码来源（优先级从高到低）：环境变量 MYSQL_PASSWORD > server/.env.local 的 MYSQL_PASSWORD。
  其他配置优先级：显式参数 > 同名环境变量 > server/.env.local > 默认值。

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\ops\backup-db.ps1

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\ops\backup-db.ps1 -DryRun -EnvFile D:\xycg\app\server\.env.local

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\ops\backup-db.ps1 -BackupDir D:\backups\xycg -RetentionDays 30
#>
[CmdletBinding()]
param(
  [string]$EnvFile = '',
  [string]$BackupDir = '',
  [int]$RetentionDays = -1,
  [string]$DbHost = '',
  [string]$DbPort = '',
  [string]$DbUser = '',
  [string]$DbName = '',
  [string]$DumpExe = '',
  [switch]$DryRun
)

Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'

$script:DbPassword = ''
$script:RepoRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$script:NowUtc = (Get-Date).ToUniversalTime()

function Protect-Secret {
  param([string]$Text)
  if ([string]::IsNullOrEmpty($Text)) { return '' }
  if (-not [string]::IsNullOrEmpty($script:DbPassword)) {
    return $Text.Replace($script:DbPassword, '***')
  }
  return $Text
}

function Write-Log {
  param(
    [Parameter(Mandatory = $true)][string]$Message,
    [ValidateSet('INFO', 'WARN', 'ERROR')][string]$Level = 'INFO'
  )
  $line = '[{0}] [{1}] {2}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Level, (Protect-Secret $Message)
  if ($Level -eq 'ERROR') { [Console]::Error.WriteLine($line) } else { Write-Output $line }
}

function Read-EnvFile {
  param([string]$Path)
  $map = @{}
  if ([string]::IsNullOrEmpty($Path) -or -not (Test-Path -LiteralPath $Path -PathType Leaf)) { return $map }
  foreach ($rawLine in @(Get-Content -LiteralPath $Path -Encoding UTF8)) {
    $line = ([string]$rawLine).Trim()
    if ($line.Length -eq 0 -or $line.StartsWith('#') -or $line.StartsWith(';')) { continue }
    if ($line.StartsWith('export ')) { $line = $line.Substring(7).Trim() }
    $eq = $line.IndexOf('=')
    if ($eq -lt 1) { continue }
    $key = $line.Substring(0, $eq).Trim()
    $value = $line.Substring($eq + 1).Trim()
    if ($value.Length -ge 2) {
      $first = $value.Substring(0, 1)
      $last = $value.Substring($value.Length - 1, 1)
      if (($first -eq '"' -and $last -eq '"') -or ($first -eq "'" -and $last -eq "'")) {
        $value = $value.Substring(1, $value.Length - 2)
      }
    }
    $map[$key] = $value
  }
  return $map
}

function Read-TextFile {
  param([string]$Path)
  if ([string]::IsNullOrEmpty($Path) -or -not (Test-Path -LiteralPath $Path -PathType Leaf)) { return '' }
  $raw = $null
  try { $raw = Get-Content -LiteralPath $Path -Raw -ErrorAction SilentlyContinue } catch { $raw = $null }
  if ($null -eq $raw) { return '' }
  return [string]$raw
}

function Get-ConfigValue {
  param(
    [Parameter(Mandatory = $true)][string]$Name,
    [hashtable]$FileValues = @{},
    [string]$ParamValue = '',
    [string]$Default = ''
  )
  if (-not [string]::IsNullOrWhiteSpace($ParamValue)) { return $ParamValue.Trim() }
  $envValue = [Environment]::GetEnvironmentVariable($Name)
  if (-not [string]::IsNullOrWhiteSpace($envValue)) { return $envValue.Trim() }
  if ($FileValues.ContainsKey($Name) -and -not [string]::IsNullOrWhiteSpace([string]$FileValues[$Name])) {
    return ([string]$FileValues[$Name]).Trim()
  }
  return $Default
}

function Find-DbTool {
  param(
    [string]$Explicit = '',
    [string[]]$ExeNames = @(),
    [string[]]$EnvNames = @(),
    [string[]]$ExtraDirs = @()
  )
  if (-not [string]::IsNullOrWhiteSpace($Explicit)) {
    if (Test-Path -LiteralPath $Explicit -PathType Leaf) { return (Resolve-Path -LiteralPath $Explicit).Path }
    throw "指定的 -DumpExe 不存在: $Explicit"
  }
  foreach ($envName in $EnvNames) {
    $value = [Environment]::GetEnvironmentVariable($envName)
    if (-not [string]::IsNullOrWhiteSpace($value)) {
      if (Test-Path -LiteralPath $value -PathType Leaf) { return (Resolve-Path -LiteralPath $value).Path }
      throw "环境变量 $envName 指向的文件不存在: $value"
    }
  }
  $dirs = @()
  foreach ($homeName in @('MARIADB_HOME', 'MYSQL_HOME')) {
    $homeValue = [Environment]::GetEnvironmentVariable($homeName)
    if (-not [string]::IsNullOrWhiteSpace($homeValue)) { $dirs += (Join-Path $homeValue 'bin') }
  }
  $dirs += $ExtraDirs
  foreach ($exeName in $ExeNames) {
    $cmd = Get-Command -Name $exeName -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($null -ne $cmd -and -not [string]::IsNullOrWhiteSpace([string]$cmd.Source)) { return [string]$cmd.Source }
    foreach ($dir in $dirs) {
      if ([string]::IsNullOrWhiteSpace($dir)) { continue }
      try {
        $found = Get-ChildItem -Path (Join-Path $dir $exeName) -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($null -ne $found) { return $found.FullName }
      } catch {
        # 某个候选目录不可访问时继续尝试其他目录
      }
    }
  }
  return ''
}

function ConvertTo-QuotedArgument {
  param([string]$Value)
  if ($null -eq $Value) { return '""' }
  if ($Value.Length -gt 0 -and $Value -notmatch '[\s"]') { return $Value }
  $builder = New-Object System.Text.StringBuilder
  [void]$builder.Append('"')
  $backslashes = 0
  foreach ($ch in $Value.ToCharArray()) {
    if ($ch -eq '\') { $backslashes++; continue }
    if ($ch -eq '"') {
      if ($backslashes -gt 0) { [void]$builder.Append(('\' * (($backslashes * 2) + 1))) } else { [void]$builder.Append('\') }
      [void]$builder.Append('"')
      $backslashes = 0
      continue
    }
    if ($backslashes -gt 0) {
      [void]$builder.Append(('\' * $backslashes))
      $backslashes = 0
    }
    [void]$builder.Append($ch)
  }
  if ($backslashes -gt 0) { [void]$builder.Append(('\' * ($backslashes * 2))) }
  [void]$builder.Append('"')
  return $builder.ToString()
}

function Test-DumpCompleteMarker {
  param([Parameter(Mandatory = $true)][string]$Path)
  $stream = $null
  try {
    $stream = [System.IO.File]::Open($Path, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::ReadWrite)
    $take = [int][Math]::Min([long]8192, $stream.Length)
    if ($take -le 0) { return $false }
    [void]$stream.Seek(-$take, [System.IO.SeekOrigin]::End)
    $buffer = New-Object 'System.Byte[]' $take
    $read = $stream.Read($buffer, 0, $take)
    $tail = [System.Text.Encoding]::ASCII.GetString($buffer, 0, $read)
    return ($tail -match '--\s*Dump completed')
  } finally {
    if ($null -ne $stream) { $stream.Dispose() }
  }
}

function Get-ToolDirectories {
  $dirs = @(
    'C:\xycg\mariadb\bin',
    'C:\xycg\mariadb-*\bin',
    'C:\xycg\runtime\mariadb-*\bin',
    'C:\xycg\mysql\bin',
    'C:\xycg\mysql-*\bin',
    'C:\xycg\runtime\mysql-*\bin',
    'C:\xampp\mysql\bin',
    'C:\laragon\bin\mysql\*\bin',
    'C:\tools\mariadb*\bin'
  )
  if (-not [string]::IsNullOrWhiteSpace($env:ProgramFiles)) {
    $dirs += (Join-Path $env:ProgramFiles 'MariaDB*\bin')
    $dirs += (Join-Path $env:ProgramFiles 'MySQL\MySQL Server*\bin')
  }
  if (-not [string]::IsNullOrWhiteSpace(${env:ProgramFiles(x86)})) {
    $dirs += (Join-Path ${env:ProgramFiles(x86)} 'MariaDB*\bin')
    $dirs += (Join-Path ${env:ProgramFiles(x86)} 'MySQL\MySQL Server*\bin')
  }
  return $dirs
}

try {
  $envFileWasExplicit = -not [string]::IsNullOrWhiteSpace($EnvFile)
  if (-not $envFileWasExplicit) { $EnvFile = Join-Path $script:RepoRoot 'server\.env.local' }
  $envExists = Test-Path -LiteralPath $EnvFile -PathType Leaf
  if ($envFileWasExplicit -and -not $envExists) { throw "指定的 -EnvFile 不存在: $EnvFile" }
  if ($envExists) { $envValues = Read-EnvFile -Path $EnvFile } else { $envValues = @{} }

  $resolvedHost = Get-ConfigValue -Name 'MYSQL_HOST' -FileValues $envValues -ParamValue $DbHost -Default '127.0.0.1'
  $resolvedPort = Get-ConfigValue -Name 'MYSQL_PORT' -FileValues $envValues -ParamValue $DbPort -Default '3306'
  $resolvedUser = Get-ConfigValue -Name 'MYSQL_USER' -FileValues $envValues -ParamValue $DbUser -Default ''
  $resolvedName = Get-ConfigValue -Name 'MYSQL_DATABASE' -FileValues $envValues -ParamValue $DbName -Default ''

  $resolvedPassword = [Environment]::GetEnvironmentVariable('MYSQL_PASSWORD')
  if ([string]::IsNullOrEmpty($resolvedPassword) -and $envValues.ContainsKey('MYSQL_PASSWORD')) {
    $resolvedPassword = [string]$envValues['MYSQL_PASSWORD']
  }
  if ($null -eq $resolvedPassword) { $resolvedPassword = '' }
  $script:DbPassword = $resolvedPassword

  if ([string]::IsNullOrWhiteSpace($resolvedUser)) { throw '缺少 MYSQL_USER：请在 server/.env.local 配置，或用 -DbUser / 环境变量 MYSQL_USER 提供。' }
  if ([string]::IsNullOrWhiteSpace($resolvedName)) { throw '缺少 MYSQL_DATABASE：请在 server/.env.local 配置，或用 -DbName / 环境变量 MYSQL_DATABASE 提供。' }
  $portNumber = 0
  if (-not [int]::TryParse($resolvedPort, [ref]$portNumber) -or $portNumber -lt 1 -or $portNumber -gt 65535) {
    throw "MYSQL_PORT 不是合法端口: $resolvedPort"
  }

  $resolvedBackupDir = Get-ConfigValue -Name 'XYCG_BACKUP_DIR' -FileValues $envValues -ParamValue $BackupDir -Default 'C:\xycg\backups'

  $resolvedRetention = $RetentionDays
  if ($resolvedRetention -lt 0) {
    $retentionEnv = [Environment]::GetEnvironmentVariable('XYCG_BACKUP_RETENTION_DAYS')
    $parsedDays = 0
    if (-not [string]::IsNullOrWhiteSpace($retentionEnv) -and [int]::TryParse($retentionEnv, [ref]$parsedDays)) {
      $resolvedRetention = $parsedDays
    } else {
      $resolvedRetention = 14
    }
  }
  if ($resolvedRetention -lt 0 -or $resolvedRetention -gt 3660) { throw "RetentionDays 超出范围（0-3660）: $resolvedRetention" }

  $dumpTool = Find-DbTool -Explicit $DumpExe -ExeNames @('mariadb-dump.exe', 'mysqldump.exe') -EnvNames @('XYCG_DUMP_EXE', 'MARIADB_DUMP_EXE') -ExtraDirs (Get-ToolDirectories)

  $safeDb = ($resolvedName -replace '[^A-Za-z0-9_.-]', '_')
  $utcStamp = $script:NowUtc.ToString('yyyyMMdd-HHmmss')
  $fileName = 'xycg_{0}_{1}Z.sql' -f $safeDb, $utcStamp
  $passwordState = '为空'
  if ($resolvedPassword.Length -gt 0) { $passwordState = '已提供，已隐藏' }
  $envState = '不存在，使用参数/环境变量'
  if ($envExists) { $envState = '已读取' }

  if ($DryRun) {
    Write-Log '数据库备份预览（DryRun）：不连接数据库，不写入任何文件。'
    Write-Log "配置文件: $EnvFile（$envState）"
    Write-Log ("目标: {0}@{1}:{2}/{3}（密码{4}）" -f $resolvedUser, $resolvedHost, $portNumber, $resolvedName, $passwordState)
    if ([string]::IsNullOrEmpty($dumpTool)) {
      Write-Log '导出工具: 未找到（正式运行前请安装 MariaDB/MySQL 客户端，或用 -DumpExe 指定）' 'WARN'
    } else {
      Write-Log "导出工具: $dumpTool"
    }
    Write-Log "备份目录: $resolvedBackupDir"
    Write-Log "文件名: $fileName"
    Write-Log '导出参数: --single-transaction --routines --triggers --default-character-set=utf8mb4'
    Write-Log "保留策略: $resolvedRetention 天（0 = 不清理）"
    exit 0
  }

  if ([string]::IsNullOrEmpty($dumpTool)) {
    throw '未找到 mariadb-dump.exe / mysqldump.exe：请安装 MariaDB/MySQL 客户端，或用 -DumpExe / 环境变量 XYCG_DUMP_EXE 指定。'
  }

  if (-not (Test-Path -LiteralPath $resolvedBackupDir -PathType Container)) {
    New-Item -ItemType Directory -Path $resolvedBackupDir -Force | Out-Null
  }
  $backupDirFull = (Resolve-Path -LiteralPath $resolvedBackupDir).Path

  $nonce = [guid]::NewGuid().ToString('N').Substring(0, 10)
  $tmpDump = Join-Path $backupDirFull ('.{0}.{1}.part' -f $fileName, $nonce)
  $tmpErr = Join-Path $backupDirFull ('.{0}.{1}.err' -f $fileName, $nonce)
  $finalPath = ''

  Write-Log '数据库备份开始。'
  Write-Log "配置文件: $EnvFile（$envState）"
  Write-Log ("目标: {0}@{1}:{2}/{3}（密码{4}）" -f $resolvedUser, $resolvedHost, $portNumber, $resolvedName, $passwordState)
  Write-Log "导出工具: $dumpTool"
  Write-Log "备份目录: $backupDirFull"

  try {
    $dumpArgs = @(
      "--host=$resolvedHost",
      "--port=$portNumber",
      "--user=$resolvedUser",
      '--single-transaction',
      '--routines',
      '--triggers',
      '--default-character-set=utf8mb4',
      $resolvedName
    )
    $argLine = ($dumpArgs | ForEach-Object { ConvertTo-QuotedArgument ([string]$_) }) -join ' '
    $stopwatch = [System.Diagnostics.Stopwatch]::StartNew()
    $previousPwd = [Environment]::GetEnvironmentVariable('MYSQL_PWD')
    try {
      [Environment]::SetEnvironmentVariable('MYSQL_PWD', $resolvedPassword)
      $proc = Start-Process -FilePath $dumpTool -ArgumentList $argLine -NoNewWindow -Wait -PassThru -RedirectStandardOutput $tmpDump -RedirectStandardError $tmpErr
      $exitCode = $proc.ExitCode
    } finally {
      [Environment]::SetEnvironmentVariable('MYSQL_PWD', $previousPwd)
    }
    $stopwatch.Stop()

    $stderrText = Read-TextFile -Path $tmpErr
    $length = 0
    $hasMarker = $false
    if (Test-Path -LiteralPath $tmpDump) {
      $length = (Get-Item -LiteralPath $tmpDump).Length
      if ($length -gt 0) { $hasMarker = Test-DumpCompleteMarker -Path $tmpDump }
    }

    if ($exitCode -ne 0 -or $length -le 0 -or -not $hasMarker) {
      $problems = @()
      if ($exitCode -ne 0) { $problems += "导出工具退出码 $exitCode" }
      if ($length -le 0) { $problems += '输出文件为空' }
      elseif (-not $hasMarker) { $problems += '未找到完成标记（-- Dump completed）' }
      $errText = $stderrText.Trim()
      if ($errText.Length -gt 2000) { $errText = $errText.Substring($errText.Length - 2000) }
      if ($errText.Length -gt 0) { Write-Log ("导出工具 stderr: " + $errText) 'WARN' }
      throw ('备份失败: ' + ($problems -join '; '))
    }

    $finalPath = Join-Path $backupDirFull $fileName
    $suffix = 2
    while (Test-Path -LiteralPath $finalPath) {
      $finalPath = Join-Path $backupDirFull ($fileName -replace '\.sql$', "-$suffix.sql")
      $suffix++
    }
    [System.IO.File]::Move($tmpDump, $finalPath)

    $sizeMB = [Math]::Round($length / 1MB, 2)
    $seconds = [Math]::Round($stopwatch.Elapsed.TotalSeconds, 1)
    Write-Log ("备份完成: {0}（{1} MB，耗时 {2}s，退出码 {3}）" -f $finalPath, $sizeMB, $seconds, $exitCode)
    $hash = (Get-FileHash -LiteralPath $finalPath -Algorithm SHA256).Hash.ToLowerInvariant()
    Write-Log "SHA256: $hash"
    $warnText = $stderrText.Trim()
    if ($warnText.Length -gt 0) {
      if ($warnText.Length -gt 1000) { $warnText = $warnText.Substring($warnText.Length - 1000) }
      Write-Log ("导出工具 stderr: " + $warnText) 'WARN'
    }
  } finally {
    foreach ($tmpPath in @($tmpDump, $tmpErr)) {
      if (-not [string]::IsNullOrEmpty($tmpPath) -and (Test-Path -LiteralPath $tmpPath)) {
        Remove-Item -LiteralPath $tmpPath -Force -ErrorAction SilentlyContinue
      }
    }
  }

  if ($resolvedRetention -eq 0) {
    Write-Log '保留策略: RetentionDays=0，跳过清理旧备份。'
  } else {
    $cutoff = (Get-Date).AddDays(-$resolvedRetention)
    $removed = 0
    $pattern = 'xycg_{0}_*.sql' -f $safeDb
    foreach ($old in @(Get-ChildItem -LiteralPath $backupDirFull -Filter $pattern -File -ErrorAction SilentlyContinue)) {
      if ($old.FullName -eq $finalPath) { continue }
      if ($old.LastWriteTime -lt $cutoff) {
        try {
          Remove-Item -LiteralPath $old.FullName -Force -ErrorAction Stop
          $removed++
          Write-Log ("清理过期备份: {0}（修改时间 {1}）" -f $old.Name, $old.LastWriteTime.ToString('yyyy-MM-dd HH:mm:ss'))
        } catch {
          Write-Log ("清理过期备份失败: {0}: {1}" -f $old.Name, $_.Exception.Message) 'WARN'
        }
      }
    }
    Write-Log "保留策略: $resolvedRetention 天，本次清理 $removed 个过期备份。"
  }

  exit 0
} catch {
  Write-Log ([string]$_.Exception.Message) 'ERROR'
  exit 1
}
