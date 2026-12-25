# 内容订阅通知与站内通知中心

第五轮新增：`server/notifications.cjs`（接口 + 投递 helper）、`server/verify-send.cjs` 的通用 `sendMail`、前台通知中心 `/notifications`、邮件退订确认页 `/unsubscribe`、站点头部铃铛 `NotificationBell`。

- 前端入口：登录后头部铃铛 →「通知中心」（通知列表 + 订阅设置 + 退订管理）
- 数据表：`subscriptions`、`notifications`（已由 `server/db/schema.sql` 与 `server/mysql-db.cjs` 建好/迁移，本模块不改 schema）
- 路由挂载：`server/api.cjs` 已将 `/api/subscriptions/*`、`/api/notifications/*` 交给 `handleNotifications`

## 1. 数据表（只读约定）

### subscriptions —— 每个用户一行订阅偏好

| 列 | 说明 |
| --- | --- |
| `user_id` | 主键，对应用户 id |
| `token` | 退订令牌，`crypto.randomBytes(24).toString('hex')`（48 位十六进制），全局唯一；只在邮件链接里出现，不通过 API 返回 |
| `news_in_app` | 站内内容更新通知开关，默认 0 |
| `news_email` | 内容更新邮件开关，默认 0；需要已验证邮箱 |
| `feedback_email` | 反馈 / 评论处理邮件开关，默认 0；需要已验证邮箱 |
| `created_at` / `updated_at` | UTC DATETIME |

- 没有订阅行时，GET 视为三个开关全 `false`、`updatedAt = null`。
- 首次 PUT 时才创建行并生成 token；之后更新只改传入的字段并保留原 token。
- 退订（邮件内链或通知中心）只把 `news_email` / `feedback_email` 置 0，保留行与 token；之后登录可在通知中心重新开启。

### notifications —— 站内通知

| 列 | 说明 |
| --- | --- |
| `id` | BIGINT 自增主键 |
| `user_id` | 接收用户 id |
| `kind` | `news` / `feedback` / `comment` / `system` |
| `title` / `body` | 标题（≤200）/ 正文（≤1000） |
| `link` | 站内跳转路径（如 `/news/n-xxx`、`/notifications`） |
| `source_id` | 来源业务 id（新闻 id / 反馈 id / 评论 id），配合唯一键防重复 |
| `read_at` | 阅读时间；`NULL` 表示未读 |
| `created_at` | UTC DATETIME |

唯一键 `(user_id, kind, source_id)`：新闻用 `INSERT IGNORE`，重复发布/编辑不产生新行、不重置已读；反馈与评论用 `ON DUPLICATE KEY UPDATE`，同一条反馈/评论再次变更时刷新标题、正文、时间并清除 `read_at`（重新变未读），不会无限新增行。

## 2. 订阅语义

| 开关 | 含义 | 默认 | 依赖 |
| --- | --- | --- | --- |
| `newsInApp` | 新内容发布时写站内通知（`kind='news'`） | `false` | 无（不需要邮箱） |
| `newsEmail` | 新内容发布时发送邮件 | `false` | `user_contacts.email_verified = 1` 的有效邮箱 |
| `feedbackEmail` | 反馈有新回复/状态变化、评论审核状态变化时发送邮件 | `false` | `user_contacts.email_verified = 1` 的有效邮箱 |

- 反馈通知（有回复/状态变化）与评论审核通知的**站内通知始终创建**，不依赖订阅开关；`feedbackEmail` 只控制这两类是否额外发邮件。
- `newsInApp` 只控制新内容站内通知；`newsEmail` 只控制新内容邮件；二者互相独立。
- 未验证邮箱时，PUT 中把 `newsEmail` 或 `feedbackEmail` 设为 `true` 会返回 400 中文错误，不会静默成功；只更新 `newsInApp` 不受限制。
- 已验证邮箱的取值：`user_contacts.email_verified = 1` 且邮箱格式合法（≤190 字符）。未验证邮箱不会收到任何通知邮件。
- `newsInApp` / 站内通知不要求邮箱验证。

## 3. HTTP API

所有需要登录的接口复用 `auth-mysql.cjs` 的 `requireUser(req, res, ['admin','editor','user'])`：未登录 401，同源校验失败 403，数据库未配置 503。响应均为 `application/json; charset=utf-8`，`cache-control: no-store`。路由以 `req.url` 为准。

### GET /api/subscriptions/me（需登录，任意角色）

```json
{
  "ok": true,
  "email": "user@example.com",
  "emailVerified": true,
  "subscription": { "newsInApp": false, "newsEmail": false, "feedbackEmail": false, "updatedAt": null }
}
```

- `email` 只返回已验证邮箱；未绑定/未验证时为 `null`，`emailVerified` 为 `false`。
- 无订阅行时三个开关为 `false`、`updatedAt` 为 `null`。

### PUT /api/subscriptions/me（需登录，任意角色）

请求体：`{ newsInApp?: boolean, newsEmail?: boolean, feedbackEmail?: boolean }`，至少一项，出现字段必须是 boolean，否则 400。只更新传入的字段（未传的保持原值；新行未传的为 `false`）。

- 合并后的 `newsEmail` 或 `feedbackEmail` 为 `true` 但用户没有已验证邮箱 → 400，`{ ok:false, error, message }`（中文可读）。
- 新行生成随机 token；已有行保留 token。
- 成功返回与 GET 相同的结构（200）。

### POST /api/subscriptions/unsubscribe（公开，凭邮件随机 token）

- 无需登录；要求同源（`sameOrigin`），按客户端 IP 限流（突发 20 次，之后约 1 次/分钟；超限 429 + `retry-after`）。
- 请求体：`{ token: string, type?: 'news' | 'feedback' | 'all' }`；`type` 缺省视为 `all`。
- 成功：200 `{ ok:true, subscription:{ newsInApp, newsEmail, feedbackEmail } }`
  - `news` → `news_email = 0`；`feedback` → `feedback_email = 0`；`all` → 两者都置 0。`news_in_app` 不受影响。
- token 缺失/形态非法/不存在：404，统一提示「退订链接无效或已失效」，不区分原因，避免探测；`type` 非法：400。
- 失败响应不包含任何订阅信息。

### GET /api/notifications（需登录，任意角色）

查询参数：`limit` 默认 20（收敛到 1..50），`offset` 默认 0（收敛到 0..100000）；非数字回落到默认值。

```json
{
  "ok": true,
  "items": [
    {
      "id": "12",
      "kind": "feedback",
      "title": "你的反馈有新回复",
      "body": "已修复，感谢反馈",
      "link": "/notifications",
      "sourceId": "f-xxx",
      "readAt": null,
      "createdAt": "2026-12-26 03:10:00"
    }
  ],
  "total": 1,
  "unread": 1,
  "limit": 20,
  "offset": 0
}
```

- 只返回当前登录用户的通知，按 `created_at DESC, id DESC`。
- `createdAt` / `readAt` 为 UTC 的 `YYYY-MM-DD HH:MM:SS`，前端转换为本地时间显示；`readAt = null` 表示未读。`id` 以字符串返回（避免 BIGINT 精度问题）。

### POST /api/notifications/:id/read（需登录，仅本人）

- 只更新当前用户自己的通知；不存在或不是本人 → 404（不区分）。
- 已读的通知保留原 `readAt`，不重复刷新；返回 200 `{ ok:true, item:{...} }`。
- 所有 SQL 参数化。

### POST /api/notifications/read-all（需登录）

- 把当前用户所有未读置为 `read_at = now`；返回 `{ ok:true, updated: <affectedRows> }`。

### 其它

- 不支持的请求方法：405，并带 `Allow` 头。
- 未知子路径（`/api/subscriptions/*`、`/api/notifications/*`）：404。
- 未预期错误：503「通知服务暂时不可用，请稍后再试」，日志只输出错误码，不回显 SQL / 敏感信息。

## 4. 投递 helper（内部契约）

`server/notifications.cjs` 另外导出三个异步 helper，均**永不向调用方 throw**（内部 try/catch，失败返回 `{ ok:false }` 或跳过），日志只输出错误码，不输出邮箱、通知正文、回复内容、密钥。

调用方约定（由并行任务接线）：业务模块在成功响应后使用 `lazy require` 调用，并 `Promise.resolve(...).catch(() => {})`，不要阻塞接口响应：

```js
try {
  const notifications = require('./notifications.cjs')
  if (notifications && typeof notifications.notifyFeedbackUpdate === 'function') {
    Promise.resolve(notifications.notifyFeedbackUpdate(payload)).catch(() => {})
  }
} catch (error) {
  /* 通知模块不可用不影响主流程 */
}
```

### notifyNewsPublished(news)

- 入参：`{ id, title, summary?, status }`；只有 `status === 'published'` 才处理，否则跳过。
- 站内通知：遍历 `subscriptions where news_in_app = 1`，`INSERT IGNORE`
  - `kind='news'`、`title='新内容：'+title`（≤200）、`body=summary || title`（≤1000）、`link='/news/'+encodeURIComponent(id)`、`source_id=id`。
  - 重复发布/编辑：唯一键冲突被忽略，不会重复通知，也不重置已读状态。
- 邮件：仅 `news_email=1` 且 `email_verified=1` 且邮箱合法、token 非空：
  - 同时开了 `newsInApp` 的用户：仅当本次 `INSERT IGNORE` 新插入成功才发邮件（同一内容只发一次）。
  - 只开 `newsEmail`、未开 `newsInApp` 的用户：没有站内通知行可作去重标记；以「本内容此前是否存在任何 `news` 通知行」（首次投递）加上进程内去重集合控制，同一进程内不会重复发信（限制见第 8 节）。
  - 同一进程内多次调用按队列串行执行，避免并发首次投递重复发信。
- 邮件主题：`数科云栖校园 · 新内容：${title}`；正文纯文本，包含标题、摘要、公开链接 `${BASE_URL}/news/${id}`、退订链接 `${BASE_URL}/unsubscribe?token=${token}&type=news`，并说明可在站内「通知中心」管理订阅。
- `BASE_URL = (process.env.PUBLIC_BASE_URL || 'https://xycg.online')` 去尾部斜杠；每次调用时读取环境变量。

### notifyFeedbackUpdate({ feedbackId, userId, contact, status, reply, adminNote })

- 标题优先级：`reply` 非空 →「你的反馈有新回复」；否则 `status === 'resolved'` →「你的反馈已处理」；`closed` →「反馈已关闭」；否则「反馈状态已更新」。
- 正文：`reply || adminNote || '反馈状态：' + 状态文本`（≤1000）。`adminNote` 是内部备注，**不会**进入邮件；仅当没有回复时作为站内通知正文的兜底。
- `userId` 存在时：始终创建/更新站内通知（`kind='feedback'`，`link='/notifications'`，`source_id=feedbackId`，upsert 刷新并重新未读），不要求订阅开关。
- 邮件（仅已登录用户）：要求该用户 `subscriptions.feedback_email = 1`、`user_contacts.email_verified = 1`、邮箱合法、token 非空；主题 `数科云栖校园 · <标题>`；正文含回复、当前状态、`${BASE_URL}/notifications` 链接、退订链接 `${BASE_URL}/unsubscribe?token=${token}&type=feedback`。
- `userId` 为空、`contact` 是合法邮箱且 `reply` 非空：发送一次性匿名回复邮件（不含 token、无退订链接，正文含回复与状态及 `${BASE_URL}/feedback`）；发送失败仅记录错误码。`status` 变化但无回复的匿名反馈不会发邮件。
- 返回 `{ ok:true, inApp: 0|1, emails: 0|1 }`（`emails` 为已进入后台发送队列的邮件数，不代表 SMTP 最终送达；下同）。

### notifyCommentModeration({ userId, commentId, newsId, newsTitle, status, content })

- 仅 `userId` 存在时处理（匿名/历史无主评论不通知）。
- 标题：`approved` →「你的评论已通过审核」；`rejected` →「你的评论未通过审核」；`pending`/未知 →「评论状态已更新」。
- 正文：`《${newsTitle}》：${content 截断 200}`；`link='/news/'+encodeURIComponent(newsId)`；`source_id=commentId`；`kind='comment'`。
- 同一评论再次审核：upsert 刷新内容并重新未读，不新增行。
- 邮件：要求该用户 `subscriptions.feedback_email = 1` 且已验证邮箱；主题 `数科云栖校园 · <标题>`；正文含新闻标题、评论内容（截断 200）、状态、`${BASE_URL}/news/${newsId}`、退订链接（`type=feedback`）。

### 邮件发送（server/verify-send.cjs）

- 新增导出 `sendMail({ to, subject, text })`：`to` 必须是字符串且为合法邮箱；`subject` 去除换行并截断 200 字符；`text` 纯文本、统一换行并截断 20000 字符；复用现有 `SMTP_*` / `MAIL_FROM` / `RESEND_API_KEY` 配置，不新增环境变量。
- 未配置邮件服务或发送失败时 reject，由 helper 捕获；`EMAIL_DEV_PRINT=1` 时不真正发送，只打印一条不含收件人/正文/token 的开发日志。
- `sendEmailCode` 的原行为与导出保持不变。

## 5. 触发时机（接线清单）

| 事件 | 调用 | 状态 |
| --- | --- | --- |
| 新建/更新新闻且保存后为 `published` | `server/news-mysql.cjs` 的 `dispatchNewsPublished(item)` 在 `createNews` / `updateNews` 写出响应后 lazy 调用 `notifyNewsPublished({ id, title, summary, status })`；`draft` 由 helper 跳过；重复保存由 `INSERT IGNORE` 去重 | 已接线（comment-ops 并行改动）；草稿状态保存不会通知 |
| 管理员回复反馈、反馈状态实际变化、批量状态变更 | `server/feedback.cjs` 的 `dispatchFeedbackNotification(payload)` 在写出响应后 lazy 调用 `notifyFeedbackUpdate(...)`：单条仅「有回复且回复非空」或「状态实际变化」时触发（只改内部备注不通知）；批量仅对状态实际变化且留有 `user_id` 或 `contact` 的反馈触发 | 已接线（feedback-ops 并行改动） |
| 评论审核状态实际变化（单条/批量；软删除不通知） | `server/news-mysql.cjs` 的 `dispatchModerationNotification(comment, status)` lazy 调用 `notifyCommentModeration(...)`：仅状态实际变化且 `user_id` 非空时触发；新闻标题缺失时回查 `news` 表 | 已接线（comment-ops 并行改动） |
| 订阅变更 / 退订 / 标记已读 | 无通知，仅更新自身状态 | 本模块 |

> 以上调用方均用 lazy require + `Promise.resolve(...).catch(() => {})`，通知模块缺失或失败不影响主流程与响应。`notifyNewsPublished` 自身也会按 `status === 'published'` 过滤；若后续重构发布流程，请保留发布后调用 `dispatchNewsPublished`。

## 6. 前台页面

### 头部铃铛 `src/components/NotificationBell.vue` + `SiteHeader.vue`

- 仅在已登录（`auth.isAuthenticated`）时由 `SiteHeader` 渲染；未登录导航完全不变。
- 显示铃铛和未读数：有未读时显示角标，>99 显示 `99+`；点击进入 `/notifications`。
- 每 60 秒轮询未读数（页面不可见时跳过），路由切换后刷新（3 秒内不重复请求），登录态变化时刷新/清零；卸载时清除定时器、丢弃在途响应。
- 未读数通过 `src/api/notifications.ts` 的 `unreadNotifications` 共享：通知中心加载列表、标记已读后立即同步。

### 通知中心 `src/views/NotificationsView.vue`（`/notifications`，公开路由，页面内按登录态展示）

- 未登录：提示登录与登录/注册入口（带 `redirect=/notifications`）；`auth.restore()` 完成前显示「正在确认登录状态」。
- 已登录：
  - 头部「通知中心」+ 未读数 / 「全部已读」+「全部标为已读」按钮。
  - 通知列表：kind 图标/标签（内容更新 / 反馈回复 / 评论审核 / 系统通知）、标题、正文、时间、未读样式；空态、加载态、错误重试；分页采用「加载更多」（每页 20，最多加载到 offset 100000）。
  - 点击通知：先调用 `POST /api/notifications/:id/read`，成功后再跳转；`link` 只允许站内路径（单个 `/` 开头、非 `/api/`）或与当前页面同源的 `https` 绝对链接，其它（`javascript:`、`data:`、跨站等）一律阻止并提示；无 `link` 的通知只标已读。
  - 订阅设置：显示已验证邮箱与状态；未验证时提示不能开启邮件通知并禁用两个邮件开关；三个开关（站内内容更新通知、内容更新邮件通知、反馈 / 评论处理邮件通知）→ 保存调用 `PUT /api/subscriptions/me`，成功后回填状态、展示「订阅设置已保存」。
  - 退订管理：「一键关闭全部邮件通知」调用 `PUT /api/subscriptions/me` 传 `{ newsEmail:false, feedbackEmail:false }`；同时说明邮件底部退订链接的作用。
  - 移动端单列布局，不横向溢出；沿用站点 `.panel` / `.btn` / CSS 变量风格。

### 退订确认页 `src/views/UnsubscribeView.vue`（`/unsubscribe`，公开路由）

- 读取 `route.query.token` 与 `type`（`news` / `feedback` / `all`，缺省或非法值按 `all` 处理）。
- **不会自动发起退订请求**（避免邮件客户端链接预取误退订）：先展示说明与「确认退订」按钮，点击后才 `POST /api/subscriptions/unsubscribe`。
- 成功：显示已关闭哪类邮件、当前两个邮件开关状态，并提供「登录后重新开启 / 前往通知中心重新开启」和「返回首页」。
- token 缺失/形态非法：直接提示链接不完整并提供登录管理入口；服务端返回无效 token（404）时显示「退订链接无效或已失效」。
- 仅用 `auth.restore()` 决定「重新开启」按钮跳 `/notifications` 还是 `/login?redirect=/notifications`，不影响未登录退订。

### API 封装 `src/api/notifications.ts`

- 复用 `src/api/client.ts` 的 axios 实例（`withCredentials: true`、同源 `/api`）；错误优先取响应 JSON 的 `message`，其次 `error`，再回退原错误。
- 导出类型：`NotificationItem`、`SubscriptionSettings`、`SubscriptionResponse`、`SubscriptionUpdate`、`UnsubscribeType`、`UnsubscribeResult`、`NotificationListResult` 等。
- 导出：`notificationsApi.getSubscription / updateSubscription / unsubscribe / listNotifications / markRead / markAllRead`；`unreadNotifications`、`setUnreadCount`。

### 路由 `src/router.ts`

- 在 `/` 的 `PublicLayout` children 中新增：
  - `{ path: 'notifications', component: NotificationsView, meta: { title: '通知中心 · 数科云栖校园', nav: 'me' } }`
  - `{ path: 'unsubscribe', component: UnsubscribeView, meta: { title: '退订邮件通知 · 数科云栖校园' } }`
- 未改动其它路由与守卫（`/unsubscribe` 不需要登录）。

## 7. 隐私与安全

- 邮件只发送到 `user_contacts.email_verified = 1` 的已验证邮箱；未验证邮箱不可能开启邮件开关，helper 侧也会再次校验。
- 邮件正文为纯文本；主题去除换行；字段有长度上限；不把 `adminNote` 等内部内容写进用户邮件。
- 退订 token 为 192 位随机数（48 位十六进制），只存在于 `subscriptions.token` 和邮件底部的退订链接中，不通过任何 API 返回；`GET /api/subscriptions/me` 不返回 token。
- 退订接口对不存在与形态非法的 token 使用同一提示；不会返回该 token 背后的用户 id、邮箱或订阅状态。
- 不记录邮箱、通知正文、反馈回复、评论内容、密码、token、验证码到服务端日志；helper 失败日志只记录错误码（如数据库 `ER_*`），接口异常日志同样只记录错误码。
- 通知列表/已读/全部已读/订阅修改都按当前登录会话的 `user.id` 过滤，不能读写他人的通知或订阅。
- 所有 SQL 使用参数化占位符；`limit` / `offset` 收敛到安全整数范围。
- 未登录点击邮件退订链接不需要登录、不建立会话；退订确认页仅在用户点击按钮后才发请求。

## 8. 限制与后续建议

- **未做匿名自订阅**：只有登录用户能管理订阅与接收新内容通知；匿名访客不能在页面上填写邮箱订阅（匿名反馈仍可在被回复时收到一次性邮件）。
- **未做 double opt-in**：依赖注册时已验证的邮箱（`user_contacts.email_verified = 1`），不再额外发确认信。
- **邮件发送异步尽力而为**：helper 先落库站内通知，再在后台调用 `sendMail`，不等待结果；调用方无需也不应等待 SMTP。发送失败只记录错误码，不回滚站内通知、不影响业务接口响应。
- **SMTP 故障仅回退站内**：新内容邮件失败时，已开启 `newsInApp` 的用户仍能在通知中心看到通知；失败的邮件不会自动重发队列（下次业务重触发才可能重试，且对已插入站内通知的用户不会重复发信）。
- **仅邮件订阅（未开站内）的去重**：没有站内通知行可作持久化标记，当前依赖「该内容首次出现任何 `news` 通知行」+ 进程内集合。若进程重启后再次对同一条旧内容调用 `notifyNewsPublished`，且该内容从未产生过任何站内通知，则仅邮件订阅者可能再次收到一次邮件；同时开了站内通知的用户不受影响。多实例部署也需改为数据库级去重。
- **token 长期有效**：退订 token 不会过期/轮换；用户可在通知中心重新开启后继续复用同一 token。token 泄露限于他人可关闭该用户的邮件开关（不能开启、不能读取数据）。
- **邮件里没有按分类订阅**：`newsEmail` / `newsInApp` 覆盖全部已发布新内容；不支持按分类/关键词订阅。
- **无实时推送**：铃铛为 60 秒轮询，不提供 SSE/WebSocket 即时提醒；通知中心页面进入时加载，不自动轮询。
- **退订匿名一次性回复没有退订链接**：它只针对单次反馈，不需要后续管理；若邮件被误发/误填，可在通知中心或通过邮件内其它链接管理账号订阅。
- **限流为进程内令牌桶**：重启清零，多实例不共享；`unsubscribe` 的 IP 限流仅为防滥用，不承担账号级风控。
- **邮件模板为纯文本**，不提供 HTML 模板、发信队列、打开/退信追踪。
- 管理员与编辑角色同样可以拥有个人订阅与通知（接口对 `admin` / `editor` / `user` 一视同仁）。
- 触发接线由并行任务完成（`server/feedback.cjs`、`server/news-mysql.cjs`）；若这些文件被回退或重构，需要重新确认释放通知的调用点仍存在。

## 9. 测试方法

### 静态检查与构建（在 `xycg-vue-home-lab` 目录执行）

```powershell
cd C:\Users\001\Documents\deepseek-harness\default-workspace\xycg-vue-home-lab
node --check server/notifications.cjs
node --check server/verify-send.cjs
npm run lint
npm run test
npm run build
```

> 临时命令接口的默认 cwd 可能是桌面副本目录；务必先切到工作区，或使用 `npm --prefix <工作区> run <script>` / 批处理 `cd /d <工作区>` 后再执行，并核对脚本实际读取的路径。

### 接口冒烟（开发服务启动在 127.0.0.1:5174，且已配置 MySQL）

```powershell
# 未登录 → 401
curl.exe -i http://127.0.0.1:5174/api/subscriptions/me
curl.exe -i http://127.0.0.1:5174/api/notifications
# 未验证邮箱 open 邮件开关 → 400（需带登录 Cookie）
curl.exe -i -X PUT -H "content-type: application/json" -b "xy_admin_sid=<会话>" ^
  --data '{"newsEmail":true}' http://127.0.0.1:5174/api/subscriptions/me
# 退订：无效 token → 404；CLI 无 Origin 头可用 -H "origin: http://127.0.0.1:5174"
curl.exe -i -X POST -H "content-type: application/json" -H "origin: http://127.0.0.1:5174" ^
  --data '{"token":"not-a-real-token","type":"all"}' http://127.0.0.1:5174/api/subscriptions/unsubscribe
```

- 成功开启/退订/已读等写操作建议在测试库或临时账号上进行，不要对线上真实用户做退订或标记已读操作。
- 真实 SMTP 联调可设置 `EMAIL_DEV_PRINT=1` 观察「通知邮件已模拟发送」日志（不打印邮箱/正文/token）；正式环境配置 `SMTP_*` / `RESEND_API_KEY` 与 `PUBLIC_BASE_URL`。

### 逻辑自测要点（模拟 DB / 邮件即可）

1. `GET /api/subscriptions/me`、`/api/notifications` 未登录 401；未知子路径 404；错误方法 405。
2. 已验证邮箱用户 PUT `newsEmail:true` 成功；未验证邮箱用户 PUT `newsEmail:true` 或 `feedbackEmail:true` → 400。
3. PUT 只传 `newsInApp:true` 时保留已有 token 与其它开关；首次生成 48 位十六进制 token。
4. `unsubscribe` 分别用 `news` / `feedback` / `all` 正确清零；不存在的 token → 404 且提示一致；`newsInApp` 保持不变。
5. `notifyNewsPublished`：`draft` 直接跳过；同一新闻调用两次只有一条站内通知；只给开启 `newsInApp` 的用户建站内通知；只给 `newsEmail=1` 且已验证邮箱的用户发邮件。
6. `notifyFeedbackUpdate`：有 `userId` 时即使未订阅也创建站内通知；重复调用只有一行并重新未读；`feedbackEmail=1` + 已验证才发邮件；`userId` 为空且 `contact` 为合法邮箱 + 有回复时发一次性邮件（无退订链接）。
7. `notifyCommentModeration`：无 `userId` 不创建；状态对应标题正确；正文按规则截断；重复审核不新增行。
8. 通知列表只含当前用户；`POST /api/notifications/:id/read` 对他人的通知返回 404；`read-all` 返回受影响条数。
