# 邮件发件箱（email_outbox）与可靠通知队列

第六轮新增：通知邮件不再「尽力发一次」，而是先写入 MySQL 表 `email_outbox`，由后台 worker 定时重试；
管理员可在后台「邮件队列」页面查看状态、错误与重试失败邮件。

- 后端模块：`server/email-outbox.cjs`（队列 + worker + 管理接口）
- 通知接入：`server/notifications.cjs`（新闻、反馈回复、匿名反馈回复、评论审核、评论回复的通知邮件优先入队，失败回退直接发信）
- 启动接线：`server/index.cjs` 的 `server.listen` 回调中 `startEmailWorker()`（lazy require + catch，不影响服务启动）
- 前端页面：`src/views/admin/AdminEmails.vue`（路由 `/admin/emails`，仅 admin；路由/菜单由 root 在 `router.ts` / `AdminLayout.vue` 接线）
- 数据表：`email_outbox`，已由 `server/db/schema.sql` 建好（本模块不改 schema，也不改 `mysql-db.cjs`）
- 路由挂载：`server/api.cjs` 已把 `/api/admin/emails`（含子路径）交给 `handleEmailAdmin`

## 1. 数据表 `email_outbox`

| 列 | 类型 | 说明 |
| --- | --- | --- |
| `id` | BIGINT UNSIGNED 自增主键 | 队列记录 id；接口以字符串返回，避免 BIGINT 精度问题 |
| `dedupe_key` | VARCHAR(160) NULL | 幂等键，唯一索引 `uq_outbox_dedupe`；NULL 可重复（MySQL 唯一索引允许多个 NULL） |
| `to_email` | VARCHAR(190) NOT NULL | 收件邮箱（仅内部使用，管理接口只返回掩码） |
| `subject` | VARCHAR(255) NOT NULL | 邮件主题（入队时去掉换行并截断到 255） |
| `body` | TEXT NOT NULL | 纯文本正文（按 UTF-8 字节截断到 60000，见下） |
| `kind` | VARCHAR(32) NOT NULL DEFAULT 'notification' | 邮件类型：`notification` / `news` / `feedback` / `comment` / `comment_reply` / `newsletter` 等 |
| `status` | ENUM('pending','sending','sent','failed') DEFAULT 'pending' | 队列状态 |
| `attempts` | INT UNSIGNED DEFAULT 0 | 已失败次数；发送成功不增加；管理员 retry 清零 |
| `max_attempts` | INT UNSIGNED DEFAULT 5 | 最大失败次数（1..20），达到即标记 `failed` |
| `last_error` | VARCHAR(255) NULL | 最后一次失败的错误码/短消息；不保存邮箱、正文、token、SMTP 原始报文 |
| `next_attempt_at` | DATETIME NOT NULL | 下次可领取时间（UTC）；入队与 retry 时为 now，失败后为 now+退避 |
| `sent_at` | DATETIME NULL | 发送成功时间 |
| `created_at` / `updated_at` | DATETIME NOT NULL | 创建/最近更新时间（UTC） |

索引：`UNIQUE uq_outbox_dedupe (dedupe_key)`、`INDEX idx_outbox_due (status, next_attempt_at)`（到期扫描）、`INDEX idx_outbox_created (created_at)`（列表排序）。

> `body` 使用 TEXT（MySQL 上限 65535 字节），因此入队上限取 60000 字节（按 UTF-8 字节截断且不破坏多字节字符），而不是 200KB。
> 现有通知邮件模板最长约数千字符，远低于该上限；`verify-send.cjs` 的 `sendMail` 还会再截断到 20000 字符。

## 2. 模块导出（`server/email-outbox.cjs`）

`require('./email-outbox.cjs')` **不会自动启动 worker**，也不会连接数据库（首次调用时才 `ensureReady()`）。导出：

```js
const {
  enqueueEmail,     // 入队
  processEmailQueue,// 处理一轮到期队列
  startEmailWorker, // 启动后台定时 worker（单例）
  handleEmailAdmin, // /api/admin/emails/* 管理接口
} = require('./email-outbox.cjs')
```

### 2.1 `enqueueEmail({ to, subject, text, kind?, dedupeKey?, maxAttempts? })`

异步，**永不向调用方 throw**，失败返回 `{ ok:false, error:<错误码> }`，日志只输出错误码。

- 校验/归一化：
  - `to`：字符串，trim 后必须是合法邮箱、≤190 字符、不含换行；否则 `INVALID_RECIPIENT`。
  - `subject`：去换行/制表符并压缩空白，截断到 255；为空则 `INVALID_SUBJECT`。
  - `text`：纯文本；`\r\n` 统一为 `\n`、去首尾空白，按 UTF-8 字节截断到 60000；为空则 `INVALID_BODY`。不发送 HTML。
  - `kind`：小写化，仅保留 `[a-z0-9_-]`，截断到 32；为空回落 `notification`。
  - `dedupeKey`：trim 后为空存 `NULL`；>160 字符时用确定性 sha256 折叠为 `sha256:<64位hex>`（71 字符），避免简单截断造成不同邮件碰撞。
  - `maxAttempts`：整数收敛到 1..20，默认 5。
- 写入：`status='pending', attempts=0, last_error=NULL, next_attempt_at=now, sent_at=NULL, created_at=now, updated_at=now`。
- 返回：
  - 新入队：`{ ok:true, id:'<字符串 id>', deduped:false }`
  - `dedupeKey` 已存在（`ER_DUP_ENTRY`）：查询已有行并返回 `{ ok:true, id:'<已有 id>', deduped:true }`（不更新原行、不重复发信；原行即使已是 `sent`/`failed` 也按已存在处理，失败行由管理员在后台「重发」）。
  - 校验失败/DB 未启用：`{ ok:false, error:'INVALID_RECIPIENT' | 'INVALID_SUBJECT' | 'INVALID_BODY' | 'DB_DISABLED' | ... }`。
- `dedupeKey` 约定：不要放收件邮箱；`notifications.cjs` 使用业务 id + 用户 id 或内容指纹（见 NOTIFICATIONS.md）。

### 2.2 `processEmailQueue({ limit } = {})`

异步，处理一轮到期邮件，**异常不崩进程**。`limit` 收敛到 1..100，默认 20。

1. **回收滞留 sending**：`UPDATE email_outbox SET status='pending', updated_at=now WHERE status='sending' AND updated_at < now-10min`。用于 worker 崩溃/进程被杀后回收，避免邮件永远卡在「发送中」。回收行若 `next_attempt_at <= now`（通常如此），本轮就会被重新领取并再发一次。
2. **取到期 pending**：`status='pending' AND next_attempt_at <= now`，`ORDER BY next_attempt_at ASC, id ASC LIMIT ?`。
3. **逐条原子领取**：`UPDATE email_outbox SET status='sending', updated_at=now WHERE id=? AND status='pending'`，仅当 `affectedRows === 1` 才发送；被其他 worker 抢先领取（affectedRows=0）的行计入 `skipped`，不发送。
4. **发送**：调用 `verify-send.cjs` 的 `sendMail({ to, subject, text })`（纯文本）。
5. **成功**：`status='sent', sent_at=now, last_error=NULL, updated_at=now`。
6. **失败**：`attempts+1`、`last_error` 记为短错误码（≤255）。
   - 若 `attempts+1 >= max_attempts` → `status='failed'`、`next_attempt_at=now`、`updated_at=now`；
   - 否则 `status='pending'`、`next_attempt_at = now + 退避(attempts)`、`updated_at=now`。
7. 单行发生未预期异常（如 DB 写失败）只记日志、`skipped+1`，继续处理其他行；若 `sendMail` 已成功但写 `sent` 失败，该行会停留在 `sending`，10 分钟后被回收并重发（at-least-once 重复窗口，见第 8 节）。

`last_error` 取值规则（`mailFailureReason`）：优先用异常上的安全错误码（如 `EAUTH`、`ETIMEDOUT`、`ECONNRESET`、`ECONNECTION`）；否则按 `verify-send.cjs` 固定文案映射：`MAIL_NOT_CONFIGURED`（邮件服务未配置）、`MAIL_TRANSPORT_MISSING`（缺少 nodemailer 依赖）、`INVALID_RECIPIENT`、`MAIL_HTTP_<3位状态码>`（Resend HTTP 失败）、其余统一 `SEND_FAILED`。**不会**保存异常 `message` 原文、邮箱、正文、token。

**退避表**（按第几次失败，固定表、封顶）：

| 第几次失败（attempts） | 下次重试间隔 |
| --- | --- |
| 1 | 60 秒 |
| 2 | 300 秒（5 分钟） |
| 3 | 900 秒（15 分钟） |
| 4 及以上 | 1800 秒（30 分钟，封顶） |

**失败阈值**：默认 `max_attempts=5`，即首次发送失败后最多再自动重试 4 次；第 5 次失败（`attempts` 变为 5）标记 `failed`，不再自动领取。以第 1 次发送失败发生在上表第 1 行计，整封邮件从首次失败到进入 `failed` 约 60+300+900+1800 秒 ≈ 51 分钟（不含发送耗时）。管理员可在后台「重发」把 `failed` 行重置为 `pending`、`attempts=0` 重新开始。

**返回值**：

```json
{ "ok": true, "processed": 2, "sent": 1, "retried": 1, "failed": 0, "skipped": 0 }
```

- `processed`：本轮已完整处理（写回 sent / 退避 pending / failed）的行数，`processed = sent + retried + failed`。
- `sent`：发送成功数；`retried`：失败但未达阈值、已安排下次重试数；`failed`：本次达到阈值标记失败数。
- `skipped`：被选中但未能成功领取（被其他 worker 抢先）或发生未预期异常而跳过的行数（不含被回收的 sending 行数）。
- DB 未启用：`{ ok:false, error:'DB_DISABLED', processed:0, sent:0, retried:0, failed:0, skipped:0 }`；查询/回收异常：`{ ok:false, error:'<错误码>', ...本轮已累计计数 }`，不 throw。

**进程内单飞**：同一进程里 `processEmailQueue` 正在进行时再次调用（worker 定时、管理员手动触发并发）直接返回同一个进行中的 Promise，不会两次领取/发送；`.finally` 后释放。

### 2.3 `startEmailWorker({ intervalMs, initialDelayMs } = {})`

- **单例**：进程内只创建一个 worker；重复调用返回同一个 `stop` 函数。
- 延迟 `initialDelayMs`（默认 1000ms）后立即执行一次 `processEmailQueue()`，之后每 `intervalMs`（默认 30000ms，收敛 1000ms..24h）执行一次。
- 内部 `working` 标志 + `processEmailQueue` 单飞双重防重叠；`tick` 异常只记错误码。
- `setTimeout` / `setInterval` 均调用 `unref()`，**不阻止 Node 进程退出**；退出时无需专门清理（进程退出自动回收）。
- 返回 `stop()`：清除两个定时器、置停止标志；可重复调用；停止后可重新 `startEmailWorker()`。
- `server/index.cjs` 在 `server.listen` 回调里启动一次（默认 30 秒间隔），lazy require + try/catch，失败只打印错误码，不影响 HTTP 服务启动。**不**在任何模块顶层自动启动，开发态 Vite 中间件/测试脚本不会意外起 worker。

### 2.4 `handleEmailAdmin(req, res, pathname)`

仅管理员接口，路由与查询参数以 `req.url` 为准。先匹配路径与方法，再统一调用 `auth-mysql.cjs` 的 `requireUser(req, res, ['admin'])`（它负责同源校验与数据库启用检查）：未登录 401、非 admin（editor/user）403、DB 未配置 503。响应均为 JSON、`cache-control: no-store`。

| 方法 | 路径 | 语义 |
| --- | --- | --- |
| GET | `/api/admin/emails?status=all\|pending\|sending\|sent\|failed&limit=30&offset=0` | 列表 + 计数 |
| POST | `/api/admin/emails/:id/retry` | 仅 `failed`（也允许 `pending` / 超过 10 分钟未更新的卡住 `sending`）重置为待发送 |
| POST | `/api/admin/emails/process` | 管理员立即触发一轮处理 |

未匹配的子路径 → 404 `{ ok:false, error:'邮件队列接口不存在', message }`；路径匹配但方法不支持 → 405，带 `Allow` 头与 `allow` 字段；成功与失败响应都含 `ok` / `error` / `message` 中文可读文案；未预期异常 → 503「邮件队列服务暂时不可用，请稍后再试」/「邮件队列处理暂时不可用，请稍后再试」，日志只打印错误码，不回显 SQL 或内部错误信息。

#### GET `/api/admin/emails`

查询参数（非法/缺省回落默认值，不报错）：

- `status`：`all`（默认）| `pending` | `sending` | `sent` | `failed`；其他值按 `all`。
- `limit`：默认 30，收敛 1..100。
- `offset`：默认 0，收敛 0..1000000。

返回：

```json
{
  "ok": true,
  "items": [
    {
      "id": "12",
      "toEmailMasked": "al***@example.com",
      "subject": "数科云栖校园 · 新内容：……",
      "kind": "news",
      "status": "pending",
      "attempts": 1,
      "maxAttempts": 5,
      "lastError": "MAIL_HTTP_502",
      "nextAttemptAt": "2026-12-26 03:21:00",
      "sentAt": null,
      "createdAt": "2026-12-26 03:20:00",
      "updatedAt": "2026-12-26 03:20:00"
    }
  ],
  "total": 1,
  "limit": 30,
  "offset": 0,
  "counts": { "pending": 1, "sending": 0, "sent": 4, "failed": 0 }
}
```

- 排序：`created_at DESC, id DESC`。
- `total` 为当前 `status` 筛选下的总数；`counts` 为全表四种状态的总数（不受筛选影响，用于顶部统计 chips）。
- 时间字段为 UTC 的 `YYYY-MM-DD HH:MM:SS`（`db.dateTimeText`），前端按浏览器本地时区展示；`sentAt` 未发送时为 `null`。
- **不返回**：`body`（邮件正文）、`to_email`（完整收件邮箱）、`dedupe_key`；SQL 的列表查询根本不 SELECT `body` / `dedupe_key`，`to_email` 只在服务端选项中经 `maskEmail` 掩码后输出。
- 掩码规则：本地部分保留前 1~2 个字符 + `***` + 完整域名，例如 `alice@example.com` → `al***@example.com`、`ab@example.com` → `ab***@example.com`；非法格式回退 `***`。

#### POST `/api/admin/emails/:id/retry`

- `:id` 必须是 1..20 位数字，否则 404「邮件记录不存在」；不存在同样 404。
- 仅 `failed` 行可重发；`pending` 也允许重置；`sending` 仅当超过 10 分钟未更新（`updated_at < now-10min`，与自动回收阈值一致，视为卡住）才允许重置。
- `sent` 行 → 409「已发送的邮件不能重试」，不修改数据；仍在发送中（`sending` 且 `updated_at >= now-10min`）→ 409「邮件正在发送中，请稍后再试」，避免与正在发信的 worker 冲突。
- 重置：`status='pending', attempts=0, next_attempt_at=now, last_error=NULL, updated_at=now`（保留 `max_attempts`、正文、`sent_at` 等原值；重发成功后 `sent_at` 覆盖）。
- 成功：200 `{ ok:true, id:"<字符串 id>", status:"pending" }`。只重置，不立即发送；worker 会在下一轮（≤30 秒）领取，或管理员点「立即处理队列」马上处理。
- 并发安全：`UPDATE ... WHERE id=? AND (status IN ('failed','pending') OR (status='sending' AND updated_at < now-10min))`；若刚好被 worker 领取/发出（affectedRows=0），重新查状态，按同一规则返回 404 / 409 / 200。

#### POST `/api/admin/emails/process`

- 管理员手动触发 `processEmailQueue({ limit: 20 })`；返回其结果（与 2.2 相同）：`{ ok:true, processed, sent, retried, failed, skipped }`。
- 可选 JSON body `{ "limit": 1..20 }`（默认/上限 20，非数字回落 20）；非法 JSON → 400「请求不是 JSON」。无 body 时按 20 处理。
- 与 worker 共用 `processEmailQueue` 的进程内单飞：同时触发时返回同一个进行中的结果，不会重复发送。
- 处理失败（DB 不可用等）：503 `{ ok:false, error:'邮件队列处理暂时不可用，请稍后再试', message, processed, sent, retried, failed, skipped }`，不返回内部错误码。

## 3. 管理页面 `/admin/emails`（`AdminEmails.vue`）

- 顶部：标题「邮件队列」+ 说明；四个统计 chips（待发送 / 发送中 / 已发送 / 失败，数字来自 `counts`，点击 chip 可按该状态筛选，再次点击取消）；「刷新」与「立即处理队列」按钮。
- 「立即处理队列」：`ElMessageBox.confirm` 确认（提示可能触发真实发信）→ `POST /api/admin/emails/process`（axios 超时放宽到 120s）→ 提示并显示结果统计条（共处理/成功/待重试/失败/跳过），然后刷新列表与计数。
- 筛选：状态下拉（全部状态 / 待发送 / 发送中 / 已发送 / 失败）、每页条数（10/20/30/50/100）、总数；分页（上一页/页码/下一页，`total > pageSize` 才显示）。
- 表格列：创建时间、收件人（掩码）、主题、类型 kind（中文标签 + 原值映射）、状态 tag、尝试次数 `attempts / maxAttempts`、最后错误（截断 + tooltip）、下次重试时间、发送时间、操作。
- 操作列：仅 `failed` 行显示「重发」按钮 → `ElMessageBox.confirm` 确认 → `POST /api/admin/emails/:id/retry` → 成功提示并刷新；非失败行显示「—」。重发不会在页面内直接发信，需等 worker 或点「立即处理队列」。
- 状态：加载中（`v-loading`）、空态（`ElEmpty`，区分错误态/无数据）、错误条（含错误文案 + 重试按钮）；401 提示「登录已过期或未登录，请重新登录后台后再试」，403 显示服务端权限提示（如「当前账号没有这项权限」/「当前账号没有邮件队列权限（仅管理员可用）」）。
- 自动刷新：每 30 秒静默刷新（页面不可见、正在加载、正在处理、正在重发时跳过）；`onBeforeUnmount` 清理定时器并丢弃在途响应。
- 移动端：表格容器 `overflow-x: auto` 横向滚动，表格 `min-width: 1400px`；头部/筛选/分页自动换行，页面不横向溢出。
- 页面不展示完整邮箱与邮件正文（接口本身不返回）。

## 4. 配置

**没有新增环境变量。** 复用现有配置：

- `DB_DRIVER=mysql` + `MYSQL_HOST` / `MYSQL_PORT` / `MYSQL_USER` / `MYSQL_PASSWORD` / `MYSQL_DATABASE`：未启用 MySQL 时 `enqueueEmail` 返回 `DB_DISABLED`（通知 helper 回退直接发信），worker 空转不做任何查询，管理接口由 `requireUser` 返回 503。
- `SMTP_HOST` / `SMTP_PORT` / `SMTP_SECURE` / `SMTP_USER` / `SMTP_PASS` / `MAIL_FROM`、`RESEND_API_KEY`、`EMAIL_DEV_PRINT=1`（只打印不含邮箱/正文/token 的模拟发送日志）：沿用 `verify-send.cjs` 的 `sendMail`。
- `PUBLIC_BASE_URL`（默认 `https://xycg.online`）：通知邮件里的原文/退订链接（`notifications.cjs` 读取）。
- worker 间隔：`server/index.cjs` 固定调用 `startEmailWorker()` → 30 秒；代码常量 `DEFAULT_INTERVAL_MS=30000`、首次延迟 `DEFAULT_KICKOFF_MS=1000`、`STALE_SENDING_MS=10min`、`BACKOFF_SECONDS=[60,300,900,1800]`。如需调整间隔/退避/阈值可改常量或启动参数（`startEmailWorker({intervalMs})`、单封 `enqueueEmail({maxAttempts})`），当前不提供环境变量。
- 表结构：`server/db/schema.sql` 已含 `email_outbox`；旧库首次 `ensureReady()` 时随 schema 自动建表（`CREATE TABLE IF NOT EXISTS`）。

## 5. 隐私与安全

- **日志**：只打印错误码（如 `ER_LOCK_DEADLOCK`、`EAUTH`、`MAIL_HTTP_502`）；不打印收件邮箱、主题、正文、退订 token、SQL 参数。发送失败日志形如 `[email-outbox] mail send failed: MAIL_HTTP_502 attempt 2/5`。
- **管理接口**：仅 `admin` 角色（`requireUser(req,res,['admin'])`）；先鉴权后查库；SQL 全部参数化；`limit`/`offset` 收敛为整数；列表不 SELECT `body`/`dedupe_key`，不输出完整邮箱；`lastError` 只可能是上面列出的错误码/短消息；405/404/503 文案为中文且不泄露内部信息。
- **`last_error`**：不保存异常 `message` 原文，避免底层库把收件人/服务器响应写入表或日志。
- **正文**：`email_outbox.body` 以明文 TEXT 存库（见限制）；验证码、密码重置等敏感邮件**不**走 outbox（由 `verify-send.cjs` 的 `sendEmailCode` 直发，不落正文）。
- **退订 token**：只出现在 `body` 的退订链接中；管理接口不返回 `body`，日志不打印 token。
- **`dedupe_key`**：不入列表响应；`notifications.cjs` 的 key 只含业务 id、用户 id 与内容 sha256 指纹，不含邮箱。

## 6. 测试方法

### 静态检查与构建（在 `xycg-vue-home-lab` 目录执行）

```powershell
cd C:\Users\001\Documents\deepseek-harness\default-workspace\xycg-vue-home-lab
node --check server/email-outbox.cjs
node --check server/notifications.cjs
node --check server/index.cjs
npm run lint
npm run test
npm run build
```

> 临时命令接口的默认 cwd 可能是桌面副本目录，务必先 `cd /d` 到工作区再运行 npm。

### 逻辑自测（临时 mock，已在本轮执行并删除临时文件）

用 Node 的 `require.cache` 把 `mysql-db.cjs` / `verify-send.cjs` / `auth-mysql.cjs` 替换为内存 mock（`email_outbox` 用数组模拟，`sendMail` 记录调用与注入错误），对 `server/email-outbox.cjs` 与 `server/notifications.cjs` 验证：

1. `require('./email-outbox.cjs')` 不自动启动 worker。
2. `enqueueEmail`：非法 to/subject/body 返回错误码；首次入队 `deduped:false`；同 `dedupeKey` 二次入队 `deduped:true` 且不新增行；空 key 存 NULL 可重复；超长 key 折叠 sha256；超大正文截断到 60000 字节；DB 未启用返回 `DB_DISABLED`。
3. `processEmailQueue`：成功置 `sent`、写 `sent_at`、清 `last_error`；滞留 >10 分钟的 `sending` 回收并投递，未超时的不动；失败按 60/300/900/1800 秒退避并记错误码；第 5 次失败置 `failed` 不再自动领取；未到期行不被领取；单行失败不影响后续行；领取 affectedRows=0 时 `skipped+1` 且不调用 `sendMail`；`limit` 收敛 1..100；并发调用返回同一 Promise（只发送一次）；DB 未启用/查询异常返回 `ok:false` 不 throw、不崩进程。
4. `handleEmailAdmin`：未登录 401、editor/普通用户 403、admin 200；列表按 `created_at DESC, id DESC`；`counts` 四状态；`status` 过滤；非法 status → all、limit 收敛、offset 收敛；item 字段精确且无 `body`/完整邮箱；未知子路径 404；错误方法 405 + `Allow`；retry 未登录/403 不改数据，failed 行重置为 `attempts=0/last_error=NULL/next_attempt_at=now`，已发送 409、仍在发送中的 sending 409、卡住（>10 分钟）的 sending 可重置，不存在/非法 id 404；process 无 body 处理到期行、`body.limit` 生效、非法 JSON 400；DB 异常 503 且文案不泄露内部错误。
5. `startEmailWorker`：返回 stop、重复调用同一 stop；短延迟立即执行并发送到期邮件；两个定时器都 `unref`；stop 后可重启。
6. `notifications.cjs`：`notifyCommentReply` 站内 upsert + `source_id='reply:<commentId>'`、邮件入队 kind `comment_reply`、正文含标题/回复者/内容/原文链接/退订链接、重复触发幂等且重新未读、`toUserId` 为空直接返回、未订阅/未验证邮箱只建站内、DB 异常返回 `ok:false` 不 throw；`notifyFeedbackUpdate` / `notifyCommentModeration` 邮件入队且保留原站内与邮件内容、`adminNote` 不外发、同内容重放幂等；`notifyNewsPublished` 入队两封、重复发布不重复、草稿跳过、末尾调用 newsletter 且 newsletter 抛错/拒绝/缺失不影响结果；outbox 返回 `!ok`/抛错/模块缺失时回退直接 `sendMail`。

### 接口冒烟（需运行中的服务 + MySQL + 管理员会话 Cookie）

```powershell
# 未登录 → 401；editor → 403；admin → 200
curl.exe -i http://127.0.0.1:4173/api/admin/emails
curl.exe -i -b "xy_admin_sid=<管理员会话>" "http://127.0.0.1:4173/api/admin/emails?status=failed&limit=30&offset=0"
# 手动处理一轮到期邮件（管理员）
curl.exe -i -X POST -H "content-type: application/json" -H "origin: http://127.0.0.1:4173" ^
  -b "xy_admin_sid=<管理员会话>" --data "{}" http://127.0.0.1:4173/api/admin/emails/process
# 重发一条 failed 记录
curl.exe -i -X POST -H "origin: http://127.0.0.1:4173" ^
  -b "xy_admin_sid=<管理员会话>" http://127.0.0.1:4173/api/admin/emails/<id>/retry
```

- 本地联调可设 `EMAIL_DEV_PRINT=1`：`sendMail` 只打印一条不含邮箱/正文/token 的模拟发送日志，worker 会把邮件标为 `sent`。要验证失败退避，可临时把 `SMTP_HOST` 等配错或断开邮件服务。
- 不要对线上真实用户批量触发重试；测试建议用测试库/测试账号。

## 7. 与通知 helper 的接入约定（详见 NOTIFICATIONS.md）

- 通知 helper 先写站内通知，再 `await deliverMail(...)`：优先 `enqueueEmail({ to, subject, text, kind, dedupeKey })`；模块缺失、入队抛错或返回 `!ok` → 回退旧行为（后台直接 `sendMail`，一次性尽力发送）。
- helper 返回的 `emails` 语义：本次**新进入发送通道**的邮件数（outbox 新入队计 1；`deduped:true` 计 0；回退直接发信成功计 1）；不代表 SMTP 最终送达。
- 发送失败/排队不会阻塞或回滚站内通知与业务接口；站内通知始终先落库。
- 各 helper 的 `dedupeKey`：
  - 新闻：`news:<newsId>:<userId>`（同一新闻同一用户只入队一次，跨进程重启也幂等）
  - 反馈（登录用户）：`feedback:u:<feedbackId>:<sha256(主题+正文) 前24位>`；匿名：`feedback:a:<feedbackId>:<指纹>`
  - 评论审核：`comment:moderation:<commentId>:<status>:<指纹>`
  - 评论回复：`comment-reply:<commentId>:<toUserId>`
  - 匿名订阅推送（newsletter.cjs）：`newsletter:<newsId>:<订阅行 id>`（由 newsletter 传入）
- 指纹只用于同一通知重放的幂等：内容/状态变化 → 新 key → 重新入队；若反馈回复内容从 A→B→A，第三次会命中 A 的旧 key 而被去重（用户已收到过 A 的通知，可接受）。

## 8. 限制与后续建议

- **进程内单飞 + 单实例 worker**：`processEmailQueue` 的并发保护是模块内存锁（Promise），`startEmailWorker` 是进程内单例；多实例部署时每个实例都会启动自己的 worker，靠「原子 UPDATE 领取（`WHERE status='pending'`）」避免同一行被同时领取，不依赖内存锁。但每个实例的 `limit` 扫描与定时 tick 各自独立，可能增加空转查询。
- **重复发送窗口（at-least-once）**：`sendMail` 成功之后、写 `status='sent'` 之前若进程崩溃或 DB 失败，行会停留在 `sending`，10 分钟后被回收并再次发送；SMTP 发送耗时超过 10 分钟时也可能被其他 worker 回收重发。当前**无法保证 exactly-once**，接收方可能收到重复邮件（可接受的通知场景）。若需收敛：缩短/延长回收阈值、给 sendMail 加超时、在邮件里带幂等追踪头或记账。
- **崩溃恢复时间**：回收阈值固定 10 分钟；期间的「发送中」行不会重试。
- **正文未加密**：`email_outbox.body` 明文存库（含新闻标题/回复内容/退订 token），依赖数据库访问控制；未做字段级加密或 token 脱敏。日志与管理接口均不暴露正文。
- **保留策略**：worker 每小时清理一次 `sent` / `failed` 且 `updated_at` 早于保留期的记录，默认保留 **30 天**（`EMAIL_OUTBOX_RETENTION_DAYS=1..3650` 可调）；`pending` / `sending` 不清理。账号注销时另按邮箱即时删除该账号的 outbox 记录（见 `DATA_RETENTION.md`）。需要更长审计留存时请先导出再调大环境变量；已投递到收件箱的邮件无法撤回。
- **无发送超时控制**：`sendMail` 的耗时取决于底层 SMTP/Resend 与网络；worker 的 `limit=20` 是串行发送，单轮可能较慢；`setInterval` 的 `working` 标志会跳过重叠 tick，因此实际间隔会顺延。
- **无自动告警**：`failed` 行只体现在管理页面与 `counts.failed`；没有邮件/Webhook 告警（可结合 docs/ops/MONITORING.md 扩展监控查询 `SELECT COUNT(*) FROM email_outbox WHERE status='failed'`，当前未接线）。
- **管理页重置不直接发信**：retry 只重置为 `pending`；需 worker 下一轮（≤30 秒）或管理员点「立即处理队列」。
- **仅通知类邮件入队**：验证码、密码重置等敏感邮件仍由 `verify-send.cjs` 直接发送、不落正文；若未来把验证码入 outbox，需要先解决敏感正文存储/清理。
- **`dedupeKey` 全局唯一**：不同业务必须带不同前缀（`news:` / `feedback:` / `comment:` / `comment-reply:` / `newsletter:`），否则会互相去重；已失败的行保留 key，不会被同 key 重新入队（由管理员重发）。
- **发送失败回退**：通知 helper 在 outbox 不可用时回退直接 `sendMail`（一次性尽力发送，不再重试）——这是为了 outbox 模块缺失/旧库未迁移时的可用性兜底；回退路径不写队列。
- **退避为固定表**，不随 `max_attempts` 动态调整；`max_attempts=1` 时首次失败即 `failed`（不产生 retried）。
- **无 HTML 邮件、打开/退信追踪、附件**：只发纯文本。
- **管理页 30 秒自动刷新**为静默刷新，不做实时推送；操作进行中/页面隐藏时跳过。
