# 数据库备份与恢复（Windows / MySQL · MariaDB）

适用对象：xycg-vue 的 Windows 生产机（应用目录 `C:\xycg\app`，MySQL/MariaDB 端口 `3307`，计划任务 `XycgVueApp`），以及任何配置了 `server/.env.local` 的开发/演练环境。脚本全部参数化，不写死主机、账号或密码。

| 文件 | 作用 |
| --- | --- |
| [`scripts/ops/backup-db.ps1`](../../scripts/ops/backup-db.ps1) | 用 `mariadb-dump.exe` / `mysqldump.exe` 备份整个数据库到 `.sql` 文件，成功后按保留天数清理旧备份 |
| [`scripts/ops/restore-db.ps1`](../../scripts/ops/restore-db.ps1) | 安全恢复：默认只预览；必须显式 `-ConfirmRestore` 才执行，执行前自动备份当前库 |

> 两个脚本都不会自动连接线上库：只在你手工运行（或你配置的计划任务调用备份脚本）时才会连接配置里的数据库主机。**恢复脚本没有、也不应该配置任何计划任务。**

## 1. 前置条件

- Windows PowerShell 5.1 或 PowerShell 7+（脚本文件为 UTF-8 with BOM，Windows PowerShell 5.1 可直接读取中文）。
- 本机已安装 MariaDB / MySQL 命令行客户端（至少 `mariadb-dump.exe` + `mariadb.exe`；或 `mysqldump.exe` + `mysql.exe`）。
  脚本按以下顺序自动查找：`-DumpExe` / `-MysqlExe` 参数 → 环境变量 `XYCG_DUMP_EXE`（或 `MARIADB_DUMP_EXE`）/ `XYCG_MYSQL_EXE` → `PATH`（优先 `mariadb-dump.exe`，其次 `mysqldump.exe`）→ 环境变量 `MARIADB_HOME` / `MYSQL_HOME` 下的 `bin` → 常见目录（`C:\xycg\mariadb*\bin`、`C:\xycg\mysql*\bin`、`C:\Program Files\MariaDB*\bin`、`C:\Program Files\MySQL\MySQL Server*\bin`、`C:\xampp\mysql\bin`、`C:\laragon\bin\mysql\*\bin`、`C:\tools\mariadb*\bin`）。找不到时用参数显式指定即可。
- `server/.env.local`（默认位于脚本向上两级仓库的 `server\.env.local`；若只拷贝了 `scripts\ops` 到别处，用 `-EnvFile` 指向真实配置）包含：

  ```dotenv
  MYSQL_HOST=127.0.0.1
  MYSQL_PORT=3307
  MYSQL_USER=<数据库用户名>
  MYSQL_PASSWORD=<数据库密码>
  MYSQL_DATABASE=<数据库名>
  ```

  该文件已在 `.gitignore` 的 `.env.*` 规则内，**不要提交、不要贴到聊天或工单里**。
- 运行账号需要对 `server\.env.local` 有读权限、对备份目录有写权限；备份目录所在磁盘剩余空间大于「数据库体积 × 保留份数」。

### 配置优先级

密码只接受两种来源，**优先级从高到低**：环境变量 `MYSQL_PASSWORD` → `server/.env.local` 的 `MYSQL_PASSWORD`。脚本刻意不提供 `-Password` 参数，避免密码进入命令行与历史记录。

其余配置：**显式参数 > 同名环境变量 > `server/.env.local` > 默认值**。

| 配置 | 参数 | 环境变量 | 默认值 |
| --- | --- | --- | --- |
| 主机 | `-DbHost` | `MYSQL_HOST` | `127.0.0.1` |
| 端口 | `-DbPort` | `MYSQL_PORT` | `3306`（线上由 env 文件写成 3307） |
| 用户名 | `-DbUser` | `MYSQL_USER` | 无，必填 |
| 库名 | `-DbName` | `MYSQL_DATABASE` | 无，必填 |
| 密码 | 不支持参数 | `MYSQL_PASSWORD` | env 文件里的 `MYSQL_PASSWORD` |
| 备份目录 | `-BackupDir` | `XYCG_BACKUP_DIR` | `C:\xycg\backups` |
| 保留天数 | `-RetentionDays` | `XYCG_BACKUP_RETENTION_DAYS` | `14`（`0` = 不清理） |
| 配置文件 | `-EnvFile` | — | `<repo>\server\.env.local` |
| dump 工具 | `-DumpExe` | `XYCG_DUMP_EXE` / `MARIADB_DUMP_EXE` | 自动查找 |
| mysql 客户端 | `-MysqlExe` | `XYCG_MYSQL_EXE` | 自动查找 |

## 2. 备份

### 2.1 先预览（不连接数据库、不写文件）

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\ops\backup-db.ps1 -DryRun
```

`-DryRun` 会打印：使用的配置文件、解析后的目标（用户名@主机:端口/库名，密码只显示“已提供/为空”）、dump 工具路径、备份目录、文件名（UTC 时间戳）、导出参数、保留策略。**不会**连接数据库，也不会创建目录或文件。

### 2.2 手工备份

```powershell
# 默认：读 <repo>\server\.env.local，写到 C:\xycg\backups，保留 14 天
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\ops\backup-db.ps1

# 生产机推荐写法（应用在 C:\xycg\app，脚本在 C:\xycg\app\scripts\ops）
powershell -NoProfile -ExecutionPolicy Bypass -File C:\xycg\app\scripts\ops\backup-db.ps1 `
  -BackupDir C:\xycg\backups -RetentionDays 14

# 自定义配置 / 自定义工具位置
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\ops\backup-db.ps1 `
  -EnvFile D:\xycg\app\server\.env.local -DbHost 127.0.0.1 -DbPort 3307 `
  -DumpExe "C:\Program Files\MariaDB 11.4\bin\mariadb-dump.exe" -RetentionDays 30
```

### 2.3 它做了什么

1. 解析配置并校验（缺少 `MYSQL_USER` / `MYSQL_DATABASE`、端口非法都会直接失败，退出码 1）。
2. 生成备份目录（不存在则创建）和文件名：`xycg_<database>_<UTC yyyyMMdd-HHmmss>Z.sql`（如 `xycg_xycg_20261226-020000Z.sql`）。同一秒内重名会自动加 `-2`、`-3` 后缀。
3. 调用导出工具（密码只通过子进程环境变量 `MYSQL_PWD` 传递，命令行里没有密码）：

   ```text
   mariadb-dump --host=<host> --port=<port> --user=<user> \
     --single-transaction --routines --triggers --default-character-set=utf8mb4 <database>
   ```

4. 先写到备份目录下的隐藏临时文件（`.<文件名>.<随机串>.part`），stderr 写到 `.<文件名>.<随机串>.err`。
5. **校验**：退出码必须为 0、`.part` 非空、且文件尾部 8KB 内包含完成标记 `-- Dump completed`。任一条不满足 → 删除临时文件、打印脱敏后的 stderr、退出码 1，**不会**生成正式 `.sql` 文件。
6. 校验通过后才改名为正式文件，并输出大小、耗时与 `SHA256`。
7. 成功后按 `RetentionDays` 清理**本脚本命名格式**的过期备份：只匹配 `xycg_<已清理为安全字符的库名>_*.sql`，按文件修改时间判断；不会删除其他文件、其他库的备份或最新生成的这一份。清理失败只告警，不影响本次备份结果。

退出码：`0` 成功；`1` 失败（配置缺失、工具找不到、导出失败、文件为空、缺少完成标记、目录不可写等）。

### 2.4 用任务计划每天自动备份

任务计划程序（GUI）新建任务：

- 常规：无论用户是否登录都运行；使用有权限读取 `server\.env.local` 的账号；不需要“最高权限”（除非你的备份目录确实需要）。
- 触发器：每天（例如 03:30），可勾选“如果错过计划开始时间，尽快启动”。
- 操作：启动程序
  - 程序：`powershell.exe`
  - 参数：`-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "C:\xycg\app\scripts\ops\backup-db.ps1" -BackupDir "C:\xycg\backups" -RetentionDays 14`
  - 起始于：`C:\xycg\app`
- 设置：如果任务运行超过 30 分钟则停止；如果任务已在运行，则不启动新实例。

命令行等价（`SYSTEM` 账号对 `C:\xycg\app\server\.env.local` 需要可读，按需换成实际账号）：

```powershell
schtasks /Create /TN "xycg-db-backup" /SC DAILY /ST 03:30 /RU SYSTEM /RL HIGHEST `
  /TR "powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File \"C:\xycg\app\scripts\ops\backup-db.ps1\" -BackupDir \"C:\xycg\backups\" -RetentionDays 14"
```

要保留执行日志，可用一个简单的包装 `.cmd`（放在 `C:\xycg\scripts\`，由计划任务调用）把输出追加到日志文件：

```bat
@echo off
if not exist C:\xycg\logs mkdir C:\xycg\logs
powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "C:\xycg\app\scripts\ops\backup-db.ps1" -BackupDir "C:\xycg\backups" -RetentionDays 14 >> "C:\xycg\logs\db-backup.log" 2>&1
exit /b %ERRORLEVEL%
```

验证方式：计划任务“上次运行结果”为 `0x0`，备份目录出现新的 `xycg_<db>_<UTC时间>Z.sql`，日志末尾有 `备份完成` 与 `SHA256`。建议同时在监控里检查备份目录是否有当天的新文件（例如由外部巡检核对最新备份的修改时间）。

### 2.5 手工校验一个备份

```powershell
Get-ChildItem C:\xycg\backups\xycg_*.sql | Sort-Object LastWriteTime -Descending | Select-Object -First 5 Name,Length,LastWriteTime
Get-Content C:\xycg\backups\<文件>.sql -Tail 3          # 应看到 "-- Dump completed on ..."
Get-FileHash C:\xycg\backups\<文件>.sql -Algorithm SHA256
```

`-- Dump completed` 只能证明导出正常结束；真正的可恢复性要在隔离的演练库里验证（见第 4 节）。

## 3. 保留策略

- 默认 `RetentionDays = 14`，可用 `-RetentionDays N` 或 `XYCG_BACKUP_RETENTION_DAYS=N` 调整；`0` 表示永不清理。
- 清理只会在**一次成功备份之后**执行，且只删除 `xycg_<database>_*.sql` 中修改时间早于 `now - N 天` 的文件。
- 建议：重要数据不要只留本机一份。每天把最新 `.sql` 复制到另一块盘/对象存储（注意访问控制与传输加密）；保留“日备份 + 周备份 + 月备份”的分层策略；在删除旧备份前确认最近一次演练恢复成功。
- 备份文件含全部业务数据，按敏感数据管理：目录 ACL 只授予运维/备份账号；不要放到 Web 静态目录（`dist/`、站点根目录）下；不要发送到未加密的聊天群或仓库。

## 4. 恢复

> **恢复会覆盖目标库数据。** 备份中出现的表会被 `DROP TABLE` 后重建，视图、存储过程、触发器按备份内容覆盖；备份中不存在的表**不会**被删除。如果目标是生产库，请先确认窗口、通知相关人、暂停写入（应用维护/低峰期），并保留恢复前备份。

### 4.1 先预览（默认行为，必须养成习惯）

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\ops\restore-db.ps1 `
  -BackupFile C:\xycg\backups\<文件>.sql
```

不带 `-ConfirmRestore` 时，脚本只打印：目标库、备份文件大小/修改时间、完成标记检查结果、导入客户端路径、覆盖风险提示、恢复前备份的存放位置；然后以 `0` 退出。**不会连接数据库，不会改任何数据，也不会触发恢复前备份。**

预览时请核对：

- 目标库确实是你要恢复的那个（`-DbName` / env 文件里的 `MYSQL_DATABASE`）；演练时务必用 `-DbName` 指向独立的空库。
- 备份文件是正确的、已通过校验的那一份。
- 显示“已找到完成标记（-- Dump completed）”。若显示缺失，正式恢复需加 `-AllowIncompleteBackup`（见 4.4）。

### 4.2 正式恢复

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\ops\restore-db.ps1 `
  -BackupFile C:\xycg\backups\<文件>.sql -ConfirmRestore
```

执行流程：

1. 再次检查备份文件非空且带完成标记；否则拒绝（退出码 1）。
2. **恢复前备份**：调用同目录的 `backup-db.ps1` 把当前目标库备份到 `-BackupDir`（`XYCG_BACKUP_DIR` 或 `C:\xycg\backups`），并传 `-RetentionDays 0` 以免在恢复前顺手删旧备份。备份失败（退出码非 0）→ **中止恢复，目标库未被修改**。
3. 用 `mariadb.exe` / `mysql.exe` 批量导入备份文件：密码只通过 `MYSQL_PWD` 环境变量传递；未加 `--force`，遇到第一条 SQL 错误即停止并以非 0 退出。
4. 导入成功后做一次只读检查：`SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE()`，日志输出“目标库当前有 N 张表/视图”。
5. 任一阶段失败，退出码 1；若导入失败，错误信息会给出恢复前备份的路径，提示目标库可能处于部分恢复状态。

可调参数：

| 参数 | 说明 |
| --- | --- |
| `-BackupFile <path>` | 必填（不传会直接报错，不会交互式询问）。要恢复的 `.sql` 文件 |
| `-ConfirmRestore` | **必须显式传入才会真正执行恢复**；不传=只预览 |
| `-SkipPreBackup` | 跳过恢复前备份（不推荐；仅在演练或已确认无需回滚点时使用） |
| `-AllowIncompleteBackup` | 允许恢复缺少 `-- Dump completed` 标记的文件（风险自负） |
| `-AllowSystemDatabase` | 允许恢复到 `mysql` / `information_schema` / `performance_schema` / `sys`（默认拒绝） |
| `-BackupDir <dir>` | 恢复前备份的输出目录 |
| `-DumpExe <path>` | 传给 `backup-db.ps1` 的 dump 工具路径（自动查找不到时用） |
| `-MysqlExe <path>` | 显式指定 `mariadb.exe` / `mysql.exe` |

### 4.3 恢复后检查清单

- [ ] 脚本最后几行有 `恢复完成` 和 `恢复后检查: 目标库当前有 N 张表/视图`；N 与预期（源库/备份时的表数量）一致，或记录下差异原因。
- [ ] 站点检查：`node scripts/qa/run-all.ps1`（或 `-SkipSmoke` 只跑监控）全部 PASS；至少确认 `GET /api/health` 200 且 `ok=true`、`GET /api/auth/providers` 与当前部署一致、首页与 `/login` 200。
- [ ] 用管理员账号真实登录一次，打开用户管理列表；用普通测试账号登录后检查个人数据（收藏/课表/云同步）能读能写。
- [ ] 抽查关键业务表的行数/最新时间（与恢复前备份对比，确认没有回退到意外的时间点）。
- [ ] 检查应用日志/数据库日志无新错误；恢复前备份文件仍保留，直到确认业务正常。
- [ ] 在运维记录中写明：恢复原因、使用的备份文件（名称 + SHA256）、开始/结束时间、恢复前备份文件、验证结果。

### 4.4 失败与回滚

| 现象 | 处理 |
| --- | --- |
| `恢复前备份失败 ... 已中止恢复；目标库未被修改` | 目标库没有被动过。先解决备份失败原因（磁盘、权限、数据库连接、dump 工具），再重新预览/恢复；不要为了绕过它随意加 `-SkipPreBackup` |
| `恢复失败: mysql 客户端退出码 N` | 立即停止后续写入；按提示用恢复前备份重新执行本脚本（先预览再 `-ConfirmRestore`），或联系数据库管理员按二进制日志/快照恢复；记录 stderr 报错并排查备份文件与数据库版本/字符集是否匹配 |
| `备份文件缺少完成标记` | 该文件可能被截断。不要用 `-AllowIncompleteBackup` 去赌，换一份已通过校验的备份；确实只有这一份时，先在隔离库尝试恢复并人工检查 |
| `未找到 mariadb.exe / mysql.exe` | 用 `-MysqlExe` 或 `XYCG_MYSQL_EXE` 指定路径 |
| `拒绝恢复到系统库` | 确认 `-DbName` 是否误写；系统库恢复不在本脚本支持范围 |

## 5. 恢复演练（不要在生产库上演练）

建议至少每季度做一次，重大版本升级前额外做一次。目标是在隔离的空库里证明“这份备份真的能恢复”，并量出实际恢复耗时（RTO）。

1. **准备隔离目标库**（在测试实例或同一实例的独立库名下；不要指向生产库名）：

   ```sql
   CREATE DATABASE xycfg_restore_drill CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
   ```

   建议使用单独的演练账号，只授予该库的权限；或者使用只读/脱敏的备份副本。
2. **记录演练前的基线**：最新备份的文件名、大小、SHA256、修改时间；源库的关键表行数（如用户、新闻、课表/云数据等，按实际表名调整）。
3. **预览**：

   ```powershell
   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\ops\restore-db.ps1 `
     -BackupFile D:\drill\<备份>.sql -DbName xycfg_restore_drill
   ```

   确认“目标库”显示的是演练库、完成标记存在。
4. **执行恢复**（演练库不是生产库）：

   ```powershell
   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\ops\restore-db.ps1 `
     -BackupFile D:\drill\<备份>.sql -DbName xycfg_restore_drill `
     -BackupDir D:\drill\pre-backups -ConfirmRestore
   ```

   脚本会先把空的演练库备份一次（这是正常的），再导入。测量耗时并与 RTO 目标比对。
5. **核对结果**：
   - 记录日志中的“目标库当前有 N 张表/视图”，与源库 `information_schema.tables` 的表数量/清单比对；
   - `SELECT COUNT(*)` 或 `MAX(updated_at)` 抽查至少 3 张核心表，与源库基线核对（演练时间与生产有差异时按时间点解释）；
   - 条件允许时，把应用临时指向演练库（复制一份配置，勿改生产 `.env.local`）跑一次 `run-all.ps1` 与管理员登录、关键页面检查。
6. **清理与记录**：确认无误后 `DROP DATABASE xycfg_restore_drill;`（仅删演练库！）；把演练日期、备份文件、耗时、发现的问题与修复动作写入运维记录。若恢复失败或耗时超出预期，调整备份策略/频率并重测。

## 6. 注意事项

- **密码安全**：密码不出现在任何命令行参数中；脚本通过 `MYSQL_PWD` 只传递给导出/导入子进程（调用结束恢复原值）。日志与错误信息里会把密码替换为 `***`。仍请注意：不要用 `echo %MYSQL_PASSWORD%` 之类的命令把密码写入日志；不要把密码写进计划任务参数或脚本；`.env.local` 仅授予必要账号读取权限。
- **版本兼容**：`mariadb-dump` 与本机/服务端 MariaDB 版本差异过大可能不兼容；优先使用与服务端同版本的工具。`--single-transaction` 对 InnoDB 提供一致性快照，但对非事务引擎（如旧 MyISAM 表）不保证一致性；本项目建表使用 InnoDB（见 `server/db/` 初始化脚本）。
- **权限**：`--routines`、`--triggers` 需要导出账号具备相应对象权限；如果因权限失败，请让 DBA 授予所需权限，而不是去掉选项（否则备份会缺存储过程/触发器）。
- **一致性**：备份期间的写入对 `--single-transaction` 的 InnoDB 快照不产生影响；恢复期间应暂停业务写入，避免“恢复完成后旧进程又写入”导致数据错乱。
- **时间戳**：文件名使用 UTC（末尾 `Z`），便于跨时区排序；排查时换算为本地时间（UTC+8）。保留清理使用文件修改时间。
- **临时文件**：备份/恢复过程中的 `.part` / `.err` / `xycg-restore-*.out` 等临时文件在成功或失败后都会清理；如遇进程被强杀遗留 `.part`/`.err`，确认没有正在运行的备份后删除即可。**不要**手工把 `.part` 改名为 `.sql` 当作正式备份。
- **不要**把 `restore-db.ps1` 配进计划任务或任何自动化流水线；不要在聊天/工单中要求“自动恢复线上”。
- **脚本编码**：`.ps1` 保存为 UTF-8 with BOM，否则 Windows PowerShell 5.1 会把中文按 ANSI 读取导致乱码或解析错误。
- 相关文档：[监控告警](MONITORING.md)、[冒烟测试与 CI](QA.md)。
