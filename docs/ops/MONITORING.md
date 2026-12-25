# 可用性监控（monitor.mjs）

[`scripts/ops/monitor.mjs`](../../scripts/ops/monitor.mjs) 是一个零第三方依赖的 Node 22 单文件巡检脚本：只发 `GET` 请求，不登录、不写数据。它在失败时返回退出码 `1`，并可选择向 Webhook 推送一条文本告警。

## 1. 检查项

| 检查 | 请求 | 通过条件 |
| --- | --- | --- |
| `health` | `GET /api/health` | HTTP 200，JSON 且 `ok === true`；输出里附带 `version` / `upstream` / `uptime` |
| `auth providers` | `GET /api/auth/providers` | HTTP 200，`ok === true`；`email` 为布尔；`oauth` 只包含 `qq` / `alipay` 两个布尔键；`inviteRequired`、`requireVerifiedContact` 为布尔；整个对象不含 `sms` / `wechat` / `weixin` / `phone` / `mobile` 字段（含嵌套） |
| `home page` | `GET /` | HTTP 200，`content-type` 为 HTML，且包含 `#app` 挂载点 |
| `login page` | `GET /login` | HTTP 200，`content-type` 为 HTML，且包含 `#app` 挂载点（history 路由回退到首页 HTML） |

全部通过 → 退出码 `0`；任一失败 → 退出码 `1`；参数/配置错误（如 `TIMEOUT_MS` 非法、`BASE_URL` 不是 http/https）→ 退出码 `2`。

输出示例（正常时）：

```text
xycg monitor | BASE_URL=https://xycg.online | TIMEOUT_MS=8000 | 时间=2026-12-25T17:40:34.804Z
------------------------------------------------------------
[PASS] health          HTTP 200 ok=true version=0.1.0 upstream=direct uptime=836s (150ms)
[PASS] auth providers  HTTP 200 email=true qq=false alipay=false inviteRequired=false requireVerifiedContact=true (94ms)
[PASS] home page       HTTP 200 text/html; charset=utf-8 (34ms)
[PASS] login page      HTTP 200 text/html; charset=utf-8 (32ms)
------------------------------------------------------------
摘要: 4 通过 / 0 失败 / 共 4 项，耗时 310ms，退出码 0
```

## 2. 快速使用

```powershell
# 默认检查正式站点
node scripts\ops\monitor.mjs

# 指定站点与超时（例如检查本机生产模式 4173 端口）
node scripts\ops\monitor.mjs --base-url http://127.0.0.1:4173 --timeout-ms 5000

# 环境变量方式
$env:BASE_URL = 'https://xycg.online'
$env:TIMEOUT_MS = '8000'
$env:WEBHOOK_URL = 'https://example.invalid/webhook-token'
node scripts\ops\monitor.mjs
```

| 配置 | 命令行 | 环境变量 | 默认值 |
| --- | --- | --- | --- |
| 站点根地址 | `--base-url <url>` | `BASE_URL` | `https://xycg.online` |
| 单次请求超时（毫秒） | `--timeout-ms <ms>` | `TIMEOUT_MS` | `8000`（允许 100–300000） |
| 失败告警 Webhook | `--webhook-url <url>` | `WEBHOOK_URL` | 不设置 = 不发告警 |
| Webhook 载荷格式 | `--webhook-format <fmt>` | `WEBHOOK_FORMAT` | `text`（发送 `{ "text": "..." }`） |

优先级：命令行 > 环境变量 > 默认值。`node scripts/ops/monitor.mjs --help` 可查看帮助。

## 3. 告警 Webhook

- 仅当**有检查项失败且配置了 `WEBHOOK_URL`** 时发送**一条** `POST`（`content-type: application/json`），不会每次巡检都发；全部通过时不发送。
- 告警文本包含：`[xycg-vue 监控告警]`、ISO 时间、`BASE_URL`、`失败 N/M 项` 以及每个失败项的名称与原因。
- 默认载荷为：

  ```json
  { "text": "[xycg-vue 监控告警] 2026-12-25T17:45:00.000Z\n站点: https://xycg.online\n失败 1/4 项:\n- health: 请求失败（ECONNREFUSED ...）" }
  ```

  `{ "text": ... }` 适合接自建中转/群机器人网关或任何接受 `text` 字段的告警服务。
- 如果要**直接**发给群机器人原生 Webhook（它们不使用扁平的 `text` 字段），用 `WEBHOOK_FORMAT` 选择包装格式：

  | 格式 | 值 | 发送的 JSON |
  | --- | --- | --- |
  | 默认 | `text` | `{ "text": "<消息>" }` |
  | 企业微信 / 钉钉 | `wecom` 或 `dingtalk` | `{ "msgtype": "text", "text": { "content": "<消息>" } }` |
  | 飞书 | `feishu` | `{ "msg_type": "text", "content": { "text": "<消息>" } }` |

  例如：`$env:WEBHOOK_FORMAT = 'wecom'`。
- Webhook 请求本身也受 `TIMEOUT_MS` 限制；发送成功/失败会在摘要后打印 `[webhook] ...` 一行，**不会改变**脚本的退出码（检查失败仍是 `1`）。Webhook 发送失败属于告警通道问题，请结合外部巡检/日志告警发现。
- `WEBHOOK_URL` 通常包含机器人密钥或 access token，属于敏感信息：只放在系统/用户环境变量或计划任务包装脚本里，**不要提交到仓库、不要写进文档或聊天**。

## 4. 定时运行（Windows 任务计划程序）

### 4.1 GUI 配置

新建任务（例如 `xycg-monitor`）：

- 常规：无论用户是否登录都运行；不需要“最高权限”（巡检只发 HTTPS GET）。
- 触发器：每天 00:00 开始，重复任务间隔 5 分钟，持续时间为“无限期”；如果错过计划开始时间，尽快启动任务。
- 操作：启动程序
  - 程序：`C:\xycg\runtime\node-v22.14.0-win-x64\node.exe`
  - 参数：`"C:\xycg\app\scripts\ops\monitor.mjs"`
  - 起始于：`C:\xycg\app`
- 设置：如果任务运行超过 2 分钟则停止；如果任务已在运行，则不启动新实例（巡检通常 1 秒内结束）。

由于任务计划程序不能按任务单独设置环境变量，**推荐**把 `BASE_URL` / `WEBHOOK_URL` / `WEBHOOK_FORMAT` 放进一个 `.cmd` 包装脚本，由任务调用它，输出追加到日志：

```bat
@echo off
rem C:\xycg\scripts\run-monitor.cmd —— 实际路径按机器调整
set "BASE_URL=https://xycg.online"
set "TIMEOUT_MS=8000"
set "WEBHOOK_FORMAT=wecom"
set "WEBHOOK_URL=<机器人 Webhook 地址，勿提交到仓库>"
if not exist C:\xycg\logs mkdir C:\xycg\logs
"C:\xycg\runtime\node-v22.14.0-win-x64\node.exe" "C:\xycg\app\scripts\ops\monitor.mjs" >> "C:\xycg\logs\monitor.log" 2>&1
exit /b %ERRORLEVEL%
```

任务操作改为：程序 `C:\xycg\scripts\run-monitor.cmd`，起始于 `C:\xycg\app`。日志会一直增长，建议配合日志轮转（例如每月归档/清理 `monitor.log`），或只在失败时记录（去掉 `>>` 重定向，依赖任务历史/Webhook 告警）。

### 4.2 命令行创建（等价）

```powershell
schtasks /Create /TN "xycg-monitor" /SC MINUTE /MO 5 /RU SYSTEM /RL HIGHEST ^
  /TR "\"C:\xycg\scripts\run-monitor.cmd\""
```

（`schtasks` 的 `/TR` 嵌套引号在不同 Windows 版本上容易出错；如果命令行创建失败，请用 GUI 方式配置，或在测试机上先执行 `schtasks /Query /TN "xycg-monitor" /V /FO LIST` 核对“要运行的任务”字段。）

### 4.3 立即验证

```powershell
schtasks /Run /TN "xycg-monitor"
schtasks /Query /TN "xycg-monitor" /V /FO LIST     # 查看“上次运行结果”，正常应为 0
Get-Content C:\xycg\logs\monitor.log -Tail 12
```

注意：任务计划程序里的 `上次运行结果` 只有在脚本非 0 退出时才会显示失败；`0x0` 表示本次巡检全部通过。失败时配合 Webhook 与日志定位。

## 5. 告警含义与处理建议

| 失败项 / 现象 | 常见原因 | 处理建议 |
| --- | --- | --- |
| `health` 请求失败/超时 | 站点不可达、DNS/TLS/防火墙、应用进程（计划任务 `XycgVueApp`）未运行、反代异常 | 先在运维机 `curl https://xycg.online/api/health` 复测；检查 `XycgVueApp` 计划任务、Node 进程、反代/证书与端口监听；查看应用日志 |
| `health` 返回非 200 或 `ok` 不是 `true` | 服务端异常但进程还在、反代返回错误页、上游配置错误 | 查看服务端日志与进程状态；确认最近部署/配置变更；必要时重启应用（按运维变更流程） |
| `health` JSON 非法 | 反代/盾返回 HTML 错误页、接口被其他服务接管 | 核对 `BASE_URL` 是否指向正确站点、反代是否把 `/api/` 转发到 Node 服务 |
| `auth providers` 失败（HTTP 非 200） | 后端路由/部署异常、数据库或认证模块异常 | 查看 `/api/auth/providers` 实际响应与服务端日志 |
| `auth providers` 结构不合法 | 契约回归：`ok` 不是 true；`email` 非布尔；`oauth` 出现 `qq`/`alipay` 之外或非布尔的键；`inviteRequired` / `requireVerifiedContact` 非布尔；响应又出现 `sms`/`wechat`/`weixin`/`phone`/`mobile` 字段 | 先确认是否是有意的接口变更：若是，更新 `monitor.mjs` / `auth-smoke.mjs` 的校验与前端；若不是，回滚本次发布并排查。**手机号/微信登录与相关字段已下线，不应重新出现** |
| `home page` 失败 | 静态文件缺失/权限、反代把 `/` 指错、构建产物 `dist/` 未更新或被清空、HTTPS 证书问题 | 在服务器上确认 `dist/index.html` 存在；查看反代配置与证书；重新发布构建产物 |
| `login page` 失败 | 同上，或站点路由回退到首页 HTML 的逻辑被改坏 | 确认 `/login` 返回的是 SPA 的 `index.html`（200、HTML、包含 `#app`） |
| 告警收到但手动访问正常 | 瞬时网络抖动/重启窗口 | 看失败项与时间；若仅单次，继续观察；频繁出现则排查网络、上游或进程稳定性 |
| Webhook 显示“发送失败” | URL 失效、机器人被限流、网络/DNS、`WEBHOOK_FORMAT` 与服务不匹配 | 修 Webhook 配置并用 `curl`/PowerShell `Invoke-RestMethod` 对 Webhook 做一次测试；确认格式（原生群机器人需要 `wecom` / `dingtalk` / `feishu`） |

补充：

- 巡检是**外部黑盒探活**，不代替进程级监控/磁盘/数据库/备份新鲜度监控；建议再配一个外部拨测服务（异网）作为双保险。
- 巡检只读取公开接口，不消耗登录态；不带 Cookie、不写任何数据。
- 若站点放在子路径或需要自定义 Host/证书，请把 `BASE_URL` 指向可直接访问的根地址；脚本当前不支持自定义 CA 或请求头，需要时用反代/系统证书解决。
- Windows 上 Node 22 位于 `C:\xycg\runtime\node-v22.14.0-win-x64\node.exe`；Linux/CI 上直接使用 `node`。`scripts/qa/run-all.ps1` 可按同样方式查找 Node（`-NodePath`、环境变量 `XYCG_NODE`、`PATH`）。

相关文档：[备份与恢复](BACKUP_RESTORE.md)、[冒烟测试与 CI](QA.md)。
