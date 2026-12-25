<#
.SYNOPSIS
  安全恢复 xycg-vue 的 MySQL / MariaDB 备份（默认只预览，必须显式 -ConfirmRestore 才会执行）。

.DESCRIPTION
  这是一个带多重保险的手工恢复脚本，不包含任何定时/自动执行逻辑：
    * 不带 -ConfirmRestore 时只打印恢复目标、备份文件信息与风险提示，不连接数据库；
    * 带 -ConfirmRestore 时先调用 backup-db.ps1 对当前库做一次恢复前备份（失败则中止），
      再用 mariadb.exe / mysql.exe 把备份文件导入目标库；
    * 密码只通过子进程环境变量 MYSQL_PWD 传递，不出现在命令行参数或日志里；
    * 备份文件必须非空且包含完成标记（-- Dump completed），否则拒绝恢复（可用
      -AllowIncompleteBackup 显式放行）；
    * 拒绝恢复到系统库（mysql / information_schema / performance_schema / sys）。

  警告：恢复会覆盖目标库数据！备份中出现的表会被 DROP 后重建，视图、存储过程、触发器
  也会按备份内容覆盖；备份中不存在的表不会被删除。导入过程中遇到 SQL 错误会停止，此时
  目标库可能处于部分恢复状态，应立即用恢复前备份回滚。

.PARAMETER BackupFile
  必填。要恢复的 .sql 文件路径（通常是 backup-db.ps1 的输出）。

.PARAMETER ConfirmRestore
  显式确认执行恢复。不传时脚本只做预览，不连接数据库、不修改任何数据。

.PARAMETER SkipPreBackup
  跳过恢复前的当前库备份。不推荐；预恢复备份失败时脚本默认会中止恢复。

.PARAMETER AllowIncompleteBackup
  允许恢复缺少完成标记的备份文件（默认拒绝）。

.PARAMETER AllowSystemDatabase
  允许把备份恢复到系统库（默认拒绝，危险）。

.PARAMETER EnvFile
  数据库配置文件，默认 <repo>\server\.env.local。

.PARAMETER BackupDir
  恢复前备份的输出目录（传给 backup-db.ps1）。默认 XYCG_BACKUP_DIR 或 C:\xycg\backups。

.PARAMETER DbHost
  数据库主机，覆盖 MYSQL_HOST。

.PARAMETER DbPort
  数据库端口，覆盖 MYSQL_PORT。

.PARAMETER DbUser
  数据库用户名，覆盖 MYSQL_USER。

.PARAMETER DbName
  要恢复到的数据库名，覆盖 MYSQL_DATABASE。不要指向生产库做演练！

.PARAMETER MysqlExe
  显式指定 mariadb.exe / mysql.exe 的路径；默认自动查找（环境变量 XYCG_MYSQL_EXE、
  PATH、常见 MariaDB/MySQL 安装目录）。

.PARAMETER DumpExe
  显式指定 backup-db.ps1 使用的 mariadb-dump.exe / mysqldump.exe（传给恢复前备份）。

.NOTES
  密码来源（优先级从高到低）：环境变量 MYSQL_PASSWORD > server/.env.local 的 MYSQL_PASSWORD。
  其他配置优先级：显式参数 > 同名环境变量 > server/.env.local > 默认值。

.EXAMPLE
  # 只预览，不会连接数据库
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\ops\restore-db.ps1 -BackupFile C:\xycg\backups\xycg_xycg_20261226-020000Z.sql

.EXAMPLE
  # 真正执行（先自动备份当前库，再导入；请在维护窗口手工运行）
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\ops\restore-db.ps1 -BackupFile C:\xycg\backups\xycg_xycg_20261226-020000Z.sql -ConfirmRestore

.EXAMPLE
  # 先在临时空库里做恢复演练
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\ops\restore-db.ps1 -BackupFile D:\drill\backup.sql -DbName xycfg_restore_drill -ConfirmRestore
#>
[CmdletBinding()]
param(
  [string]$BackupFile = '',
  [string]$EnvFile = '',
  [string]$BackupDir = '',
  [string]$DbHost = '',
  [string]$DbPort = '',
  [string]$DbUser = '',
  [string]$DbName = '',
  [string]$MysqlExe = '',
  [string]$DumpExe = '',
  [switch]$ConfirmRestore,
  [switch]$SkipPreBackup,
  [switch]$AllowIncompleteBackup,
  [switch]$AllowSystemDatabase
)

Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'

$script:DbPassword = ''
$script:RepoRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)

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

function Get-ToolDirectories {
  $dirs = @(
    'C:\xycg\mariadb\bin',
    'C:\xycg\mariadb-*\bin',
    'C:\xycg\mysql\bin',
    'C:\xycg\mysql-*\bin',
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

function Find-MySqlClient {
  param([string]$Explicit = '')
  $envNames = @('XYCG_MYSQL_EXE')
  if (-not [string]::IsNullOrWhiteSpace($Explicit)) {
    if (Test-Path -LiteralPath $Explicit -PathType Leaf) { return (Resolve-Path -LiteralPath $Explicit).Path }
    throw "指定的 -MysqlExe 不存在: $Explicit"
  }
  foreach ($envName in $envNames) {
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
  $dirs += (Get-ToolDirectories)
  foreach ($exeName in @('mariadb.exe', 'mysql.exe')) {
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

function Get-LatestBackupFile {
  param([string]$Directory, [string]$Pattern)
  if (-not (Test-Path -LiteralPath $Directory -PathType Container)) { return '' }
  $latest = Get-ChildItem -LiteralPath $Directory -Filter $Pattern -File -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1
  if ($null -eq $latest) { return '' }
  return $latest.FullName
}

try {
  # ---------- 1. 校验备份文件 ----------
  if ([string]::IsNullOrWhiteSpace($BackupFile)) { throw '必须用 -BackupFile 指定要恢复的 .sql 备份文件。' }
  if (-not (Test-Path -LiteralPath $BackupFile -PathType Leaf)) { throw "备份文件不存在或不是文件: $BackupFile" }
  $backupFull = (Resolve-Path -LiteralPath $BackupFile).Path
  $backupInfo = Get-Item -LiteralPath $backupFull
  if ($backupInfo.Length -le 0) { throw "备份文件为空（0 字节）: $backupFull" }
  $hasMarker = Test-DumpCompleteMarker -Path $backupFull

  # ---------- 2. 解析配置 ----------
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
  $safeDb = ($resolvedName -replace '[^A-Za-z0-9_.-]', '_')

  $systemSchemas = @('mysql', 'information_schema', 'performance_schema', 'sys')
  if (($systemSchemas -contains $resolvedName.ToLowerInvariant()) -and -not $AllowSystemDatabase) {
    throw "拒绝恢复到系统库 '$resolvedName'（如确需如此请显式加 -AllowSystemDatabase）。"
  }

  $mysqlClient = Find-MySqlClient -Explicit $MysqlExe

  # ---------- 3. 预览 / 风险提示 ----------
  $passwordState = '为空'
  if ($resolvedPassword.Length -gt 0) { $passwordState = '已提供，已隐藏' }
  $backupMB = [Math]::Round($backupInfo.Length / 1MB, 2)

  Write-Log '==================== xycg-vue 数据库恢复 ===================='
  Write-Log ("目标库: {0}@{1}:{2}/{3}（密码{4}）" -f $resolvedUser, $resolvedHost, $portNumber, $resolvedName, $passwordState)
  Write-Log ("备份文件: {0}（{1} MB，修改时间 {2}）" -f $backupFull, $backupMB, $backupInfo.LastWriteTime.ToString('yyyy-MM-dd HH:mm:ss'))
  if ([string]::IsNullOrEmpty($mysqlClient)) {
    Write-Log '导入客户端: 未找到 mariadb.exe / mysql.exe（正式恢复前必须安装，或用 -MysqlExe 指定）' 'WARN'
  } else {
    Write-Log "导入客户端: $mysqlClient"
  }
  if ($hasMarker) {
    Write-Log '备份完整性: 已找到完成标记（-- Dump completed）'
  } else {
    Write-Log '备份完整性: 未找到完成标记（-- Dump completed），文件可能不完整或被截断！' 'WARN'
  }
  Write-Log '风险提示: 恢复会覆盖目标库数据！与备份同名的表会先 DROP 再重建，视图/存储过程/触发器按备份覆盖；备份里没有的表不会删除。' 'WARN'
  Write-Log '风险提示: 导入遇到 SQL 错误会停止，目标库可能处于部分恢复状态，应立即用恢复前备份回滚并排查。' 'WARN'

  if (-not $ConfirmRestore) {
    Write-Log '预览模式: 未指定 -ConfirmRestore，未连接数据库，未修改任何数据。'
    if (-not $SkipPreBackup) { Write-Log "正式恢复前会自动把当前库备份到: $resolvedBackupDir" }
    Write-Log '确认以上目标与备份文件无误后，显式追加 -ConfirmRestore 再运行本脚本（建议在维护窗口手工执行）。'
    if (-not $hasMarker) { Write-Log '当前备份缺少完成标记，正式恢复还需要 -AllowIncompleteBackup。' 'WARN' }
    exit 0
  }

  # ---------- 4. 正式恢复前检查 ----------
  if (-not $hasMarker -and -not $AllowIncompleteBackup) {
    throw '备份文件缺少完成标记（-- Dump completed），拒绝恢复；如确认文件可用，请显式追加 -AllowIncompleteBackup。'
  }
  if ([string]::IsNullOrEmpty($mysqlClient)) {
    throw '未找到 mariadb.exe / mysql.exe：请安装 MariaDB/MySQL 客户端，或用 -MysqlExe / 环境变量 XYCG_MYSQL_EXE 指定。'
  }

  $preBackupPath = ''
  if ($SkipPreBackup) {
    Write-Log '已指定 -SkipPreBackup: 跳过恢复前备份（不推荐，回滚只能依赖已有备份）。' 'WARN'
  } else {
    $backupScriptPath = Join-Path $PSScriptRoot 'backup-db.ps1'
    if (-not (Test-Path -LiteralPath $backupScriptPath -PathType Leaf)) {
      throw "找不到恢复前备份脚本: $backupScriptPath（无法自动备份当前库，已中止；如确需跳过请显式加 -SkipPreBackup）。"
    }
    Write-Log '恢复前备份: 正在备份当前库……'
    $hostExe = (Get-Process -Id $PID).Path
    $backupArgs = @(
      '-NoProfile', '-File', $backupScriptPath,
      '-EnvFile', $EnvFile,
      '-BackupDir', $resolvedBackupDir,
      '-DbHost', $resolvedHost,
      '-DbPort', "$portNumber",
      '-DbUser', $resolvedUser,
      '-DbName', $resolvedName,
      '-RetentionDays', '0'
    )
    $hostLeaf = [System.IO.Path]::GetFileName($hostExe).ToLowerInvariant()
    if ($hostLeaf -eq 'powershell.exe') { $backupArgs = @('-NoProfile', '-ExecutionPolicy', 'Bypass') + $backupArgs[1..($backupArgs.Length - 1)] }
    if (-not [string]::IsNullOrWhiteSpace($DumpExe)) { $backupArgs += @('-DumpExe', $DumpExe) }
    & $hostExe @backupArgs
    $backupExit = $LASTEXITCODE
    if ($backupExit -ne 0) {
      throw "恢复前备份失败（退出码 $backupExit），已中止恢复；目标库未被修改。"
    }
    $preBackupPath = Get-LatestBackupFile -Directory $resolvedBackupDir -Pattern ('xycg_{0}_*.sql' -f $safeDb)
    if ([string]::IsNullOrEmpty($preBackupPath)) {
      Write-Log '恢复前备份脚本退出码为 0，但未在备份目录中找到新的备份文件，请手动确认。' 'WARN'
    } else {
      Write-Log "恢复前备份完成: $preBackupPath"
    }
  }

  # ---------- 5. 导入备份 ----------
  $tempDir = [System.IO.Path]::GetTempPath()
  $nonce = [guid]::NewGuid().ToString('N').Substring(0, 10)
  $tmpOut = Join-Path $tempDir ("xycg-restore-{0}.out" -f $nonce)
  $tmpErr = Join-Path $tempDir ("xycg-restore-{0}.err" -f $nonce)
  $verifyOut = ''
  $verifyErr = ''
  $restoreSeconds = 0

  try {
    Write-Log '开始导入备份（mysql 客户端批量模式，遇到错误停止）……'
    $restoreArgs = @("--host=$resolvedHost", "--port=$portNumber", "--user=$resolvedUser", '--default-character-set=utf8mb4', $resolvedName)
    $restoreArgLine = ($restoreArgs | ForEach-Object { ConvertTo-QuotedArgument ([string]$_) }) -join ' '
    $previousPwd = [Environment]::GetEnvironmentVariable('MYSQL_PWD')
    try {
      [Environment]::SetEnvironmentVariable('MYSQL_PWD', $resolvedPassword)
      $stopwatch = [System.Diagnostics.Stopwatch]::StartNew()
      $proc = Start-Process -FilePath $mysqlClient -ArgumentList $restoreArgLine -NoNewWindow -Wait -PassThru -RedirectStandardInput $backupFull -RedirectStandardOutput $tmpOut -RedirectStandardError $tmpErr
      $exitCode = $proc.ExitCode
      $stopwatch.Stop()
      $restoreSeconds = [Math]::Round($stopwatch.Elapsed.TotalSeconds, 1)
    } finally {
      [Environment]::SetEnvironmentVariable('MYSQL_PWD', $previousPwd)
    }

    $restoreStderr = Read-TextFile -Path $tmpErr
    $restoreStdout = Read-TextFile -Path $tmpOut

    if ($exitCode -ne 0) {
      $errText = $restoreStderr.Trim()
      if ($errText.Length -gt 2000) { $errText = $errText.Substring($errText.Length - 2000) }
      if ($errText.Length -gt 0) { Write-Log ("导入客户端 stderr: " + $errText) 'WARN' }
      $hint = '目标库可能处于部分恢复状态，请立即按 docs/ops/BACKUP_RESTORE.md 排查并回滚。'
      if (-not [string]::IsNullOrEmpty($preBackupPath)) { $hint = "目标库可能处于部分恢复状态；可用恢复前备份重新恢复: $preBackupPath" }
      throw "恢复失败: mysql 客户端退出码 $exitCode。$hint"
    }

    $outText = $restoreStdout.Trim()
    if ($outText.Length -gt 0) { Write-Log ("导入客户端输出: " + $outText.Substring(0, [Math]::Min(500, $outText.Length))) }
    $errWarn = $restoreStderr.Trim()
    if ($errWarn.Length -gt 0) {
      if ($errWarn.Length -gt 1000) { $errWarn = $errWarn.Substring($errWarn.Length - 1000) }
      Write-Log ("导入客户端 stderr: " + $errWarn) 'WARN'
    }

    Write-Log ("恢复完成: {0}（客户端退出码 0，耗时 {1}s）" -f $backupFull, $restoreSeconds)

    # ---------- 6. 恢复后只读检查：数一下目标库里的表/视图 ----------
    $tableCount = $null
    $verifyOut = Join-Path $tempDir ("xycg-verify-{0}.out" -f $nonce)
    $verifyErr = Join-Path $tempDir ("xycg-verify-{0}.err" -f $nonce)
    try {
      $verifySql = 'SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE()'
      $verifyArgs = @("--host=$resolvedHost", "--port=$portNumber", "--user=$resolvedUser", '--default-character-set=utf8mb4', '--batch', '--skip-column-names', '-e', $verifySql, $resolvedName)
      $verifyArgLine = ($verifyArgs | ForEach-Object { ConvertTo-QuotedArgument ([string]$_) }) -join ' '
      $previousPwd = [Environment]::GetEnvironmentVariable('MYSQL_PWD')
      try {
        [Environment]::SetEnvironmentVariable('MYSQL_PWD', $resolvedPassword)
        $verifyProc = Start-Process -FilePath $mysqlClient -ArgumentList $verifyArgLine -NoNewWindow -Wait -PassThru -RedirectStandardOutput $verifyOut -RedirectStandardError $verifyErr
        $verifyExit = $verifyProc.ExitCode
      } finally {
        [Environment]::SetEnvironmentVariable('MYSQL_PWD', $previousPwd)
      }
      if ($verifyExit -eq 0 -and (Test-Path -LiteralPath $verifyOut)) {
        $verifyText = (Read-TextFile -Path $verifyOut).Trim()
        $parsedCount = 0
        if ([int]::TryParse($verifyText, [ref]$parsedCount)) { $tableCount = $parsedCount }
      }
    } catch {
      Write-Log ("恢复后表数量检查未执行成功: " + $_.Exception.Message) 'WARN'
    }
    if ($null -ne $tableCount) {
      Write-Log "恢复后检查: 目标库当前有 $tableCount 张表/视图（information_schema.tables）。"
    } else {
      Write-Log '恢复后检查: 未取得表数量，请按 docs/ops/BACKUP_RESTORE.md 手动核对。' 'WARN'
    }
    Write-Log '下一步: 打开站点首页与登录页，检查 /api/health、/api/auth/providers，并用管理员账号验证登录与列表查询。'
    exit 0
  } finally {
    foreach ($tmpPath in @($tmpOut, $tmpErr, $verifyOut, $verifyErr)) {
      if (-not [string]::IsNullOrEmpty($tmpPath) -and (Test-Path -LiteralPath $tmpPath)) {
        Remove-Item -LiteralPath $tmpPath -Force -ErrorAction SilentlyContinue
      }
    }
  }
} catch {
  Write-Log ([string]$_.Exception.Message) 'ERROR'
  exit 1
}
