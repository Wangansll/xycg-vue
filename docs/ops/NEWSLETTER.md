# 匿名邮件订阅（double opt-in）与新闻邮件推送

第六轮新增：`server/newsletter.cjs`（公开订阅接口 + 新闻发布邮件推送 helper）、三个公开页面 `/newsletter`、`/newsletter/confirm`、`/newsletter/unsubscribe`、页脚「邮件订阅」入口、本文件。

- 数据表：`newsletter_subscriptions`、`email_outbox`（由 `server/db/schema.sql` 建好，本模块不改 schema）
- 路由挂载：`server/api.cjs` 已将 `/api/newsletter/*` 交给 `handleNewsletter`
- 邮件队列：`server/email-outbox.cjs` 提供 `enqueueEmail`（并行任务实现）；缺失或失败时回退 `server/verify-send.cjs` 的 `sendMail`
- 触发接线：`server/notifications.cjs` 的 `notifyNewsPublished` 末尾惰性调用 `notifyNewsletterSubscribers({ id, title, summary })`
- 匿名订阅与账号订阅（`subscriptions` 表、`/notifications` 通知中心）**相互独立**：匿名订阅只需要邮箱，不需要登录；退订/确认 token 与账号无关

## 1. 数据表（只读约定）

### newsletter_subscriptions —— 每个邮箱一行

| 列 | 说明 |
| --- | --- |
| `id` | BIGINT 自增主键（邮件去重键使用） |
| `email` | 规范化后的邮箱（trim + 小写），唯一键 `uq_newsletter_email` |
| `status` | `pending`（待确认）/ `confirmed`（已确认）/ `unsubscribed`（已退订），默认 `pending` |
| `confirm_token` | 确认令牌，`crypto.randomBytes(24).toString('hex')`（48 位小写十六进制），唯一；只在确认邮件链接里出现，不通过 API 返回 |
| `unsubscribe_token` | 退订令牌，同规则生成，唯一；只在更新邮件链接里出现，不通过 API 返回；重新订阅时保留 |
| `created_at` / `updated_at` | UTC DATETIME；`updated_at` 每次状态变更 / 重发确认时刷新 |
| `confirmed_at` | 最近一次待确认 → 已确认的时间；重置为 `pending` 时清空 |
| `unsubscribed_at` | 最近一次退订时间；重置为 `pending` 或确认时清空 |

### email_outbox（本模块只写入，不直接读写表）

`enqueueEmail({ to, subject, text, kind: 'newsletter', dedupeKey })` 入队；表结构、重试、worker 见 `docs/ops/EMAIL_OUTBOX.md`。

## 2. 状态机与 double opt-in 流程

```
             subscribe（新邮箱 / 已退订）
   (无记录) ───────────────────────────▶ pending ──confirm(token)──▶ confirmed
   unsubscribed ──subscribe────────────▶ pending                         │
        ▲                                                                 │
        └──────────────────────── unsubscribe(unsubscribe_token) ◀───────┘
```

1. 访客在 `/newsletter` 填写邮箱 → `POST /api/newsletter/subscribe`。
2. 服务端按邮箱查行：
   - 不存在：`INSERT status='pending'`，新建 `confirm_token` 与 `unsubscribe_token`，发送确认邮件。
   - 已存在 `pending`：**轮换 `confirm_token`**、`updated_at` 刷新（`unsubscribe_token` 保留），重新发送确认邮件；旧确认链接失效。
   - 已存在 `confirmed`：**不发送确认邮件**，仍返回同一条通用成功（不暴露已订阅）。
   - 已存在 `unsubscribed`：重置 `status='pending'`、轮换 `confirm_token`、`updated_at` 刷新、清空 `confirmed_at` / `unsubscribed_at`（`unsubscribe_token` 保留），发送确认邮件。
3. 确认邮件主题 `数科云栖校园 · 请确认你的邮件订阅`，纯文本正文包含确认链接 `${PUBLIC_BASE_URL}/newsletter/confirm?token=<confirm_token>`，并说明必须点击确认才会收到内容更新、不是本人可忽略。确认后才会收到内容更新邮件；`pending` 行不会收到新闻推送。
4. 用户打开 `/newsletter/confirm?token=...`，**页面不会自动 POST**；用户点击「确认邮件订阅」按钮才调用 `POST /api/newsletter/confirm`（避免邮件客户端预取链接导致误确认，保证 double opt-in 是本人主动行为）。
5. 确认成功：`status='confirmed'`，`confirmed_at = now`、`unsubscribed_at = NULL`、`updated_at = now`；`confirm_token` 不轮换，重复点击确认链接返回 `{ ok:true, alreadyConfirmed:true }`。
6. 每封更新邮件底部附带退订链接 `${PUBLIC_BASE_URL}/newsletter/unsubscribe?token=<unsubscribe_token>`。用户打开 `/newsletter/unsubscribe?token=...` 并点击「确认退订」后 → `status='unsubscribed'`、`unsubscribed_at = now`、`updated_at = now`；之后不再收到内容更新邮件。重复点击返回 `{ ok:true, alreadyUnsubscribed:true }`。
7. 退订后仍可回到 `/newsletter` 重新订阅：进入 `pending`，需再次点击新确认邮件里的链接才会恢复 `confirmed`。

`PUBLIC_BASE_URL` 环境变量缺省为 `https://xycg.online`，末尾斜杠会被去掉；每次发信时读取，便于测试/多环境切换。

## 3. Token 语义

| 令牌 | 用途 | 出现位置 | 有效期 / 轮换 |
| --- | --- | --- | --- |
| `confirm_token` | 仅用于确认订阅（`POST /api/newsletter/confirm`） | 确认邮件正文的确认链接 / 确认页 URL query | 每次 pending 重发或退订后重新订阅都会轮换；已确认后保留，重复确认返回 `alreadyConfirmed`；**不能**用于退订 |
| `unsubscribe_token` | 仅用于退订（`POST /api/newsletter/unsubscribe`） | 每封更新邮件底部退订链接 / 退订页 URL query | 长期有效；重新订阅（pending / confirmed）时保留，旧退订链接仍可退订；**不能**用于确认 |

- 两个 token 均由 `crypto.randomBytes(24).toString('hex')` 生成（192 位随机、48 位十六进制），分别有唯一索引。
- token 不通过任何 API 返回：`subscribe` 响应只有 `{ ok, message }`；`confirm` / `unsubscribe` 只返回布尔状态；`notifyNewsletterSubscribers` 只返回计数。
- 已 `unsubscribed` 的行如果仍持有旧 `confirm_token`，再调用确认接口会返回 400「该订阅已退订，此确认链接已失效，请重新提交订阅」，不会凭旧确认链接直接恢复订阅；必须重新走 `subscribe`。
- 退订接口对 `pending` 行同样生效（`unsubscribe_token` 在首次插入时即生成）；退订 `pending` 行后需重新订阅。

## 4. HTTP API

全部为公开接口（无需登录）。响应均为 `application/json; charset=utf-8`、`cache-control: no-store`；错误统一 `{ ok:false, error, message, code? }`，`error` 与 `message` 内容相同（中文可读）。路由以 `pathname` 为准（`api.cjs` 传入已解码、不含 query 的路径；末尾多余 `/` 会被忽略）。

通用规则：

- 所有 POST 都要求同源（`sameOrigin`：带 `Origin` / `Referer` 时必须匹配 `Host`，`Sec-Fetch-Site` 只允许 `same-origin` / `same-site` / `none`；无这些头的 CLI/curl 放行）；不同源 → `403 请求来源不被允许`。
- 未启用 MySQL（`DB_DRIVER !== 'mysql'`）→ `503 邮件订阅服务暂未开启，请稍后再试`。
- 未匹配的 `/api/newsletter` 子路径（含根路径）→ `404 { ok:false, error:'订阅接口不存在' }`。
- 已匹配路径但方法不是 `POST` → `405`，响应头 `Allow: POST`，`{ ok:false, code:'METHOD_NOT_ALLOWED', error:'不支持的请求方法（只支持 POST）' }`。
- 请求体必须是 JSON 对象（`readJson`，上限 64KB）；非 JSON → 400，非对象（数组 / null / 字符串等）→ `400 请求内容格式不正确`。
- 未捕获异常 → `503 邮件订阅服务暂时不可用，请稍后再试`，日志只记录错误码。

### POST /api/newsletter/subscribe

请求：`{ "email": "user@example.com" }`

- 邮箱规范化：`trim()` + 转小写；校验：非空、≤190 字符、不含空白 / 控制字符、有且只有一个 `@`、本地部分与域名非空、域名包含点且不以点开头/结尾、无连续点。不合法 → `400`（`code:'BAD_EMAIL'`，中文原因）。
- 限流：见第 6 节。IP 超限 → `429`（`code:'RATE_LIMITED'`，`retryAfter` + `Retry-After`）；同邮箱 60 秒冷却 → `429 该邮箱操作过于频繁，请 60 秒后再试`。
- 成功（无论新邮箱、pending 重发、已确认未重发，还是发信失败）统一返回：

```json
{ "ok": true, "message": "如果该邮箱可订阅，确认邮件已发送，请查收并点击确认链接。" }
```

- 响应**不包含** token、邮箱、订阅状态；已确认邮箱不重复发确认邮件；发信失败仍返回同一成功（仅服务端记录错误码）。
- 并发：同邮箱并发首次插入触发唯一键冲突时重读已有行，按已有状态处理（已确认则不再发信）。

### POST /api/newsletter/confirm

请求：`{ "token": "<48 位小写十六进制 confirm_token>" }`

| 情况 | 响应 |
| --- | --- |
| token 缺失 | `400 确认链接不完整，缺少确认令牌`（`code:'MISSING_TOKEN'`） |
| token 形态非法（非 48 位小写十六进制） | `400 确认链接无效或已失效` |
| 查无此 confirm_token | `404 确认链接无效或已失效`（不区分原因） |
| 行已是 `confirmed` | `200 { "ok": true, "alreadyConfirmed": true }` |
| 行是 `unsubscribed`（旧确认链接） | `400 该订阅已退订，此确认链接已失效，请重新提交订阅`（`code:'CONFIRM_EXPIRED'`） |
| 行是 `pending` | `200 { "ok": true, "confirmed": true }`（`status='confirmed'`，写入 `confirmed_at` / `updated_at`，清空 `unsubscribed_at`） |

- 不返回邮箱；`UPDATE ... WHERE id=? AND status='pending'` 防并发；受影响行数为 0 时重读，已确认返回 `alreadyConfirmed`，已退订返回上面的 400。
- 本接口不会发送任何邮件。

### POST /api/newsletter/unsubscribe

请求：`{ "token": "<48 位小写十六进制 unsubscribe_token>" }`

| 情况 | 响应 |
| --- | --- |
| token 缺失 | `400 退订链接不完整，缺少退订令牌`（`code:'MISSING_TOKEN'`） |
| token 形态非法 / 查无此 token | `404 退订链接无效或已失效`（同一提示） |
| 行已是 `unsubscribed` | `200 { "ok": true, "alreadyUnsubscribed": true }` |
| 其它（pending / confirmed） | `200 { "ok": true, "unsubscribed": true }`（`status='unsubscribed'`，写入 `unsubscribed_at` / `updated_at`） |

- 不返回邮箱、不影响 `subscriptions` 表的账号订阅与站内通知。

## 5. 新闻邮件推送 helper

```js
const { notifyNewsletterSubscribers } = require('./newsletter.cjs')
// 由 notifications.cjs 的 notifyNewsPublished 末尾调用（仅 published）：
await notifyNewsletterSubscribers({ id: news.id, title: news.title, summary: news.summary })
```

- 异步、**永不 throw**；内部 catch 所有异常，失败只输出含错误码的日志。
- 入参：`{ id, title, summary? }`。`id` 为空或 `title`（去掉 CR/LF/TAB 后）为空 → 返回 `{ ok:false, skippedReason:'invalid-news' }`；`status` 字段被忽略（调用方只对 `published` 调用）。
- 未启用 MySQL → `{ ok:false, skippedReason:'db-disabled' }`。
- 查询：`SELECT id, email, unsubscribe_token FROM newsletter_subscriptions WHERE status = 'confirmed' ORDER BY id ASC LIMIT 2000`；查询失败返回 `{ ok:false, queued:0, failed:0, skippedReason:'query-failed' }`。
- 对每个已确认订阅者：
  - 主题：`数科云栖校园 · 新内容：${title}`（`title` 去换行并截断到 200 字符，主题最长 255）。
  - 正文（纯文本）：问候语、`数科云栖校园发布了新内容：`、标题、摘要（非空且与标题不同时）、`阅读全文：${base}/news/${encodeURIComponent(id)}`、`这是一封匿名邮件订阅的内容更新。如果不再想收到新内容邮件，可随时退订：${base}/newsletter/unsubscribe?token=${unsubscribe_token}`、系统邮件说明。
  - 入队键：`dedupeKey = newsletter:${news.id}:${row.id}`，依赖 `email_outbox.dedupe_key` 唯一键；重复调用 / worker 重试不会重复入队（`enqueueEmail` 遇到重复键返回 `{ ok:true, deduped:true }`，计入 `queued`）。超过 160 字符的 key 由 `email-outbox` 用确定性 SHA-256 折叠，本模块不截断。
  - 单个收件人入队失败或异常 → 回退该收件人的 `sendMail`；仍失败则 `failed += 1`，不阻断后续收件人。
- 返回：`{ ok:true, queued:<入队成功或回退直发成功数>, failed:<两者都失败数>, skipped:<邮箱非法 / 缺退订 token 而跳过数>, total:<取到的行数> }`；顶层异常返回 `{ ok:false, queued:0, failed:0, skippedReason:'error' }`。
- 只发给匿名 `newsletter_subscriptions.status='confirmed'` 的行，不写站内通知、不读取 `subscriptions` 表；登录用户的站内/账号邮件通知仍由 `notifications.cjs` 的原有逻辑负责。

## 6. 邮件入队与回退

`deliverMail({ to, subject, text, dedupeKey })`（模块内部函数）是订阅确认信与新闻推送的统一出口：

1. **优先入队**：惰性 `require('./email-outbox.cjs')`，调用 `enqueueEmail({ to, subject, text, kind: 'newsletter', dedupeKey: dedupeKey || null })`；仅当返回 `result.ok === true` 视为成功（含 `deduped:true`）。
2. **回退直发**：模块不存在（`MODULE_NOT_FOUND`）、`enqueueEmail` 抛错、返回 `ok !== true` 时，回退 `verify-send.cjs` 的 `sendMail({ to, subject, text })`。
3. **都失败**：返回 `{ ok:false }`，只记录错误码（`[newsletter] email outbox ...` / `[newsletter] direct mail failed: <code>`）；订阅接口仍返回通用成功；推送 helper 计入 `failed`。
4. 确认邮件 `dedupeKey: null`（每次重发都是新邮件，不参与去重）；新闻推送按第 5 节生成 `dedupeKey`。
5. 没有 `email-outbox` 模块时新闻推送逐条直接 `sendMail`，**没有持久化去重**（重复调用可能重复发信）；确认邮件不依赖队列。

开发/联调：`EMAIL_DEV_PRINT=1` 时 `sendMail` 只打印一条不含收件人 / 正文 / token 的占位日志；正式环境配置 `SMTP_*` 或 `RESEND_API_KEY` + `MAIL_FROM`。`email-outbox` 的 worker 与管理员队列页见 `docs/ops/EMAIL_OUTBOX.md`。

## 7. 防枚举、限流与隐私

### 防枚举

- `subscribe` 对「新邮箱 / pending / 已确认 / 已退订 / 发信失败」全部返回同一条 200 通用提示，不返回 token、邮箱或状态，不提示「已订阅」「已发送过」。
- `confirm`：未知 token 与形态非法（404/400）都只提示「确认链接无效或已失效」；`unsubscribe`：未知 token 与形态非法统一 404 同一提示。
- 响应中不返回任何邮箱（包括掩码）；错误不包含内部细节。
- 已知局限：未做严格的时间侧信道对齐（已确认邮箱不发信，`subscribe` 耗时会略短于新邮箱）；限流状态只与请求频率有关，与订阅状态无关。

### 限流（`server/guard/ratelimit.cjs`，进程内令牌桶；`clientIp` 取自 `guard/session.cjs`）

| 维度 | key | perMin / burst | 超限 |
| --- | --- | --- | --- |
| 订阅 · 单 IP | `newsletter:subscribe:ip:<ip>` | `0.5` / `5`（突发 5 次，之后约 1 次 / 2 分钟 ≈ 10 分钟 5 次） | 429 `订阅请求过于频繁，请稍后再试` |
| 订阅 · 单邮箱 | `newsletter:subscribe:email:<sha256(email) 前 24 位>` | `1` / `1`（60 秒冷却） | 429 `该邮箱操作过于频繁，请 60 秒后再试` |
| 确认 · 单 IP | `newsletter:confirm:ip:<ip>` | `10` / `20` | 429 `操作过于频繁，请稍后再试` |
| 退订 · 单 IP | `newsletter:unsubscribe:ip:<ip>` | `10` / `20` | 429 `操作过于频繁，请稍后再试` |

- 429 响应带 `retry-after` 响应头与 `retryAfter`（秒）字段；订阅的 IP 限流在读取请求体之前检查，邮箱冷却在邮箱校验通过后检查（非法邮箱不消耗冷却）。
- 限流键里的邮箱只存 SHA-256 前 24 位；限流桶不记录明文邮箱 / token。
- 进程内单实例有效，重启清零；多实例需改用共享限流（如 Redis）。

### 日志与 SQL

- 日志只输出固定前缀 + 错误码（`error.code` / `error.name`，截断 64 字符）或固定文案；**不输出**邮箱、token、确认/退订链接、邮件正文或 SQL 参数。
- 全部 SQL 使用 `?` 占位符（`db.query` / `db.execute`）；`LIMIT 2000` 为常量，客户端不能传入。
- 页面不自动预填邮箱、不读取账号邮箱；登录提示只显示用户名 / 昵称。

## 8. 前端页面

均在 `PublicLayout` 内，公开访问（无需登录），风格沿用 `PageHead` + `.container` + `.panel` / `.btn` 与站点 CSS 变量。

### `/newsletter` — `src/views/NewsletterView.vue`

- 说明「无需账号，用邮箱接收新内容更新」、三步订阅（提交邮箱 → 点击确认链接 → 新内容邮件）与隐私说明（只用于内容更新、可随时退订、双确认）。
- 表单：邮箱输入（`type="email"`、`inputmode="email"`、`autocomplete="off"`、`maxlength=190`）+ 提交按钮；前端校验规则与后端一致；提交期间禁用输入与按钮防重复提交。
- 成功：显示服务端 `message`（通用提示）与「请查收确认邮件」说明（仅点击确认链接才生效、已确认过则无需重复操作、检查垃圾邮件、未收到可稍等 60 秒重试、确认前不会收到内容更新）；提供「返回首页」「更换邮箱 / 重新订阅」。
- 失败：`errorMessage` 优先展示服务端中文 `message`（如 429 限流、400 邮箱格式）。
- 已登录时显示提示：可在`/notifications` 通知中心管理站内通知与账号邮件订阅，与匿名订阅相互独立。
- 不预填、不展示任何邮箱；窄屏单列、按钮全宽，不横向溢出。

### `/newsletter/confirm` — `src/views/NewsletterConfirmView.vue`

- 读取 `route.query.token`（数组取首个、trim）。缺失 → 「确认链接不完整」；非 48 位小写十六进制 → 「确认链接无效或已失效」；均提供「重新提交订阅」「返回首页」。
- 合法 token：展示说明与「确认邮件订阅」按钮，**不自动 POST**；点击后 `POST /api/newsletter/confirm`，提交中禁用按钮。
- 成功：显示「邮件订阅已确认」（服务端返回 `alreadyConfirmed` 时提示此前已确认）、可返回首页 / 了解邮件订阅。
- 服务端报错（404 无效、400 已退订失效等）：显示 `role="alert"` 错误并给出「重新提交订阅」链接。
- 同一页面内 query 变化（前进/后退）会回到待确认状态。

### `/newsletter/unsubscribe` — `src/views/NewsletterUnsubscribeView.vue`

- 读取 `route.query.token`；缺失/形态非法分别提示并给出「前往邮件订阅」「返回首页」。
- 合法 token：展示说明与「确认退订」按钮，**不自动 POST**；点击后 `POST /api/newsletter/unsubscribe`。
- 成功：显示「已退订」（`alreadyUnsubscribed` 时提示此前已退订），明确「后续不会再收到内容更新邮件」，说明不影响账号站内通知 / 账号邮件订阅；提供「重新订阅」（`/newsletter`）与「返回首页」。
- 服务端报错：显示错误并提供重新提交订阅链接。

### 路由 `src/router.ts`（在 `/` 的 `PublicLayout` children 中新增）

| path | component | meta.title |
| --- | --- | --- |
| `newsletter` | `NewsletterView`（懒加载） | `邮件订阅 · 数科云栖校园`（`nav: 'me'`） |
| `newsletter/confirm` | `NewsletterConfirmView` | `确认邮件订阅 · 数科云栖校园` |
| `newsletter/unsubscribe` | `NewsletterUnsubscribeView` | `退订邮件订阅 · 数科云栖校园` |

未改动其它路由与守卫。

### 页脚 `src/components/SiteFooter.vue`

- 在 `.ftr-legal` 链接区加入「邮件订阅」`RouterLink to="/newsletter"`（位于「用户协议」与「意见反馈」之间），保留隐私政策、用户协议、意见反馈与原有样式；`.ftr-legal` 允许换行（`flex-wrap: wrap`）以免窄屏溢出。

## 9. 测试方法

### 静态检查与构建（在 `xycg-vue-home-lab` 目录执行）

```powershell
cd C:\Users\001\Documents\deepseek-harness\default-workspace\xycg-vue-home-lab
node --check server/newsletter.cjs
npm run lint
npm run test
npm run build
```

> 临时命令接口的默认 cwd 可能是桌面副本目录；务必先 `cd /d` 到工作区再运行 npm 脚本。并行开发期间其它成员的文件可能短暂导致 lint/build 失败，需区分来源。

### 接口冒烟（开发服务启动在 127.0.0.1:5174，且已配置 MySQL）

```powershell
# 非法邮箱 → 400
curl.exe -i -X POST -H "content-type: application/json" -H "origin: http://127.0.0.1:5174" ^
  --data '{"email":"not-an-email"}' http://127.0.0.1:5174/api/newsletter/subscribe
# 合法邮箱 → 200 通用提示（响应里不应出现 token / 邮箱）
curl.exe -i -X POST -H "content-type: application/json" -H "origin: http://127.0.0.1:5174" ^
  --data '{"email":"newsletter-test@example.com"}' http://127.0.0.1:5174/api/newsletter/subscribe
# 未知 token → confirm 400/404、unsubscribe 404（通用提示）
curl.exe -i -X POST -H "content-type: application/json" -H "origin: http://127.0.0.1:5174" ^
  --data '{"token":"000000000000000000000000000000000000000000000000"}' http://127.0.0.1:5174/api/newsletter/confirm
curl.exe -i -X POST -H "content-type: application/json" -H "origin: http://127.0.0.1:5174" ^
  --data '{"token":"000000000000000000000000000000000000000000000000"}' http://127.0.0.1:5174/api/newsletter/unsubscribe
# 错误方法 → 405 Allow: POST；未知子路径 → 404
curl.exe -i http://127.0.0.1:5174/api/newsletter/subscribe
curl.exe -i http://127.0.0.1:5174/api/newsletter/unknown
```

- 联调时建议使用测试邮箱（或 `EMAIL_DEV_PRINT=1` + 测试库），确认邮件里的确认链接 / 更新邮件里的退订链接只在邮件正文中出现，不写入日志。
- 真实链路：提交订阅 → 从确认邮件复制 token → `POST /api/newsletter/confirm` → `alreadyConfirmed` → 用测试库中该行的 `unsubscribe_token` 调 `unsubscribe` → 再订阅并确认。
- 新闻推送联调：在测试库把某行置为 `confirmed`，对一条测试新闻调用 `notifyNewsletterSubscribers({ id, title, summary })` 两次，检查 `email_outbox` 只有一条 `dedupe_key = newsletter:<newsId>:<rowId>` 的 `kind='newsletter'` 记录。

### 逻辑自测要点（临时 mock DB / 邮件即可，测试后删除临时文件）

1. 新邮箱：`subscribe` → 200 通用提示、响应不含 token / 邮箱；库中为 `pending`，两个 token 为 48 位十六进制且不同；确认邮件主题 / 正文 / 链接正确，`kind:'newsletter'`、`dedupeKey:null`。
2. 已存在 `pending`：再次 `subscribe` → 轮换 `confirm_token`、`unsubscribe_token` 不变、旧确认 token 失效（404）、新 token 可确认、重发确认邮件。
3. 已存在 `confirmed`：`subscribe` → 通用成功但**不**发确认邮件、不轮换 token、状态不变；同邮箱冷却 60 秒内再次提交 → 429。
4. 已存在 `unsubscribed`：`subscribe` → 重置 `pending`、清空 `confirmed_at` / `unsubscribed_at`、轮换 `confirm_token`、保留 `unsubscribe_token`、发确认邮件。
5. `confirm`：pending → `confirmed:true` 且写 `confirmed_at`；重复 → `alreadyConfirmed:true`；未知 / 形态非法 → 400/404 通用错误；已退订行的旧确认 token → 400 且状态不变。
6. `unsubscribe`：confirmed → `unsubscribed:true` 且写 `unsubscribed_at`；重复 → `alreadyUnsubscribed:true`；未知 / 形态非法 → 404 同一提示；随后用原 `unsubscribe_token` 重新订阅后旧退订链接仍有效。
7. 限流：同 IP 第 6 次订阅 → 429 + `Retry-After`；不同 IP 同邮箱 60 秒内 → 429；`confirm` / `unsubscribe` 超过 20 次突发 → 429。
8. 来源校验：`Origin: http://evil.example` → 403；body 非 JSON / 非对象 → 400；`GET` → 405 + `Allow: POST`；未知子路径 → 404；非 `/api/newsletter` 路径 `handleNewsletter` 返回 `false`；`DB_DRIVER` 非 mysql → 503。
9. 发信回退：`email-outbox.cjs` 缺失 → `sendMail`；`enqueueEmail` 抛错 / 返回 `{ok:false}` → `sendMail`；两者都失败 → 订阅仍返回 200 通用提示，只记录错误码。
10. `notifyNewsletterSubscribers`：只给 `confirmed` 发信；`dedupeKey = newsletter:<newsId>:<rowId>`；主题 / 正文含标题、摘要、`/news/<encodeURIComponent(id)>`、`/newsletter/unsubscribe?token=<unsubscribe_token>` 与匿名订阅说明；单个失败不阻断后续；入队失败逐条回退直发；`dedupe` 命中计入 `queued`；非法入参 / DB 异常不 throw；`status` 不影响（调用方只传 published）。
11. 日志：以上成功 / 失败路径的服务端日志均不出现完整邮箱、token、确认 / 退订链接。

## 10. 限制与后续建议

- **确认 token 不过期、无重发频率高级策略**：`confirm_token` 一直有效（已确认后仅用于返回 `alreadyConfirmed`；已退订行的旧确认 token 不能恢复订阅）；同一邮箱只做 60 秒冷却 + IP 限流，没有「每天最多 N 封」等更细策略。
- **单次推送最多 2000 个已确认订阅者**：`ORDER BY id ASC LIMIT 2000`，不自动分页；订阅者超过 2000 时，超出的行需后续按 `id > lastId` 分页补发（可再配合去重键）。
- **匿名订阅与账号订阅相互独立**：匿名订阅只影响 `newsletter_subscriptions` 与 `/newsletter/*` 页面；账号的 `subscriptions` / 通知中心不受影响，两者即使同一邮箱也不会自动合并或互相退订。
- **邮件发送依赖 SMTP / outbox**：`email-outbox.cjs` 缺失或被回退时逐条直接 `sendMail`，没有持久化去重（重复调用可能重复发信）；队列可用时依赖其 worker 重试，入队失败会回退直发。
- **确认邮件每次重发都直接入队（`dedupeKey:null`）**：不合并重复的待发确认信，目标邮箱已确认时不会重发。
- **`unsubscribed` 行的旧确认 token 保留在库中**：已退订后旧确认链接会得到 400「该订阅已退订」，不会重新确认；重新订阅后 token 轮换。
- **`unsubscribe_token` 长期有效且重新订阅不轮换**：任何拿到旧退订链接的人都能退订该邮箱的匿名订阅（不能读取数据或重新确认）。
- **未做时间侧信道对齐**：`subscribe` 的响应文案一致，但已确认邮箱不发信，耗时可能略有差异。
- **限流为进程内令牌桶**：重启清零、多实例不共享；`clientIp` 取 `X-Forwarded-For` 首段，部署在可信反向代理后使用。
- **新闻推送为串行逐条入队 / 回退逐条直发**：2000 条大列表在回退直发时可能较慢；`notifyNewsletterSubscribers` 期望在发信前已由调用方写库；`notifyNewsPublished` 的接线由并行任务 / root 完成，如果该调用点被移除，新闻发布不会触发匿名推送。
- **仅纯文本邮件**：没有 HTML 模板、追踪像素、按分类 / 关键词订阅、列表管理或管理员订阅者页面；需要运营时直接查询 `newsletter_subscriptions`。
- **数据库依赖**：未启用 MySQL（`DB_DRIVER=mysql`）时订阅接口返回 503；`newsletter_subscriptions` / `email_outbox` 由 `schema.sql` 建表，旧库首次 `ensureReady` 时自动创建。
