# 管理统计看板（ADMIN_STATS）

管理统计看板由只读接口 [`server/admin-stats.cjs`](../../server/admin-stats.cjs) 和后台页面 [`src/views/admin/AdminStats.vue`](../../src/views/admin/AdminStats.vue) 组成，为管理员提供用户、内容、评论、反馈、订阅、通知、审计与登录安全的高层运营快照。

- 接口：`GET /api/admin/stats?range=7|14|30`（仅 admin）
- 页面：`/admin/stats`（路由与后台菜单由 `server/api.cjs`、`src/router.ts`、`src/views/admin/AdminLayout.vue` 统一挂载）
- 特性：只读、全参数化查询、不返回反馈正文/联系方式/评论正文，不新增任何 npm 依赖（趋势图为纯 CSS）

> 下文中的示例数值仅用于说明字段结构，不代表线上真实数据；`recent` 数组示例只列 1–2 条，实际最多返回 5 条。

## 1. 接口契约

### 1.1 请求

```http
GET /api/admin/stats?range=14 HTTP/1.1
Cookie: xy_admin_sid=<管理员会话>
```

| 项目 | 说明 |
| --- | --- |
| 路径 | `/api/admin/stats`（`handleAdminStats` 仅接管该路径，其它路径返回 `false`） |
| 方法 | 仅 `GET`；其它方法返回 `405`，响应头带 `Allow: GET` |
| `range` | `7` / `14` / `30`，默认 `7`；缺省或非法值（如 `99`、`abc`）一律回落到 `7` |
| 鉴权 | `requireUser(req, res, ['admin'])`；同源校验也由 `requireUser` 负责 |
| 响应头 | `Cache-Control: no-store`（由 `sendJson` 统一设置） |
| 查询参数 | 全部由服务端清洗；`range` 只影响服务端在 JS 中算出的 UTC 日期参数，不拼接进 SQL |

### 1.2 状态码与错误

| 场景 | HTTP | 响应体要点 |
| --- | --- | --- |
| 正常 | `200` | 见 1.3 |
| 未登录 / 会话过期 | `401` | `{ "ok": false, "error": "未登录或登录已过期", "message": "未登录或登录已过期" }` |
| 已登录但不是 admin（如 editor） | `403` | `{ "ok": false, "error": "当前账号没有这项权限", "message": "当前账号没有这项权限" }` |
| 跨站来源（Origin/Referer/Sec-Fetch-Site 不匹配） | `403` | `{ "ok": false, "error": "请求来源不被允许", "message": "请求来源不被允许" }` |
| MySQL 未启用（`DB_DRIVER` 非 `mysql` 等） | `503` | `{ "ok": false, "error": "后台数据库未配置（需要 DB_DRIVER=mysql 与 MYSQL_* 环境变量）", "message": "..." }` |
| 查询数据库异常 | `503` | `{ "ok": false, "error": "统计服务暂时不可用，请稍后再试", "message": "统计服务暂时不可用，请稍后再试" }`，不返回底层错误信息 |
| 非 GET | `405` | `{ "ok": false, "error": "不支持的请求方法（只支持 GET）", "message": "..." }` + `Allow: GET` |
| `req.url` 非法 | `400` | `{ "ok": false, "error": "请求路径不合法", "message": "请求路径不合法" }` |

服务端只记录错误码（如 `ECONNREFUSED`）或可选的 `ER_NO_SUCH_TABLE` 告警，不打印 SQL 参数、Cookie、反馈内容或用户数据。

### 1.3 成功响应示例（`range=7`）

```json
{
  "ok": true,
  "generatedAt": "2026-12-26 03:15:00",
  "rangeDays": 7,
  "totals": {
    "users": 128,
    "users7d": 9,
    "news": 46,
    "newsPublished": 40,
    "newsDraft": 6,
    "comments": 57,
    "commentsPending": 3,
    "commentsApproved": 51,
    "commentsRejected": 3,
    "feedback": 12,
    "feedbackOpen": 4,
    "feedbackResolved": 6,
    "feedbackClosed": 2,
    "subscriptions": 18,
    "newsInAppSubscribers": 11,
    "newsEmailSubscribers": 7,
    "feedbackEmailSubscribers": 5,
    "notifications": 33,
    "notificationsUnread": 8,
    "auditLogs7d": 64,
    "loginFailures7d": 7
  },
  "byStatus": {
    "feedback": { "open": 4, "resolved": 6, "closed": 2 },
    "comments": { "approved": 51, "rejected": 3, "pending": 3 }
  },
  "trends": {
    "labels": ["12-20", "12-21", "12-22", "12-23", "12-24", "12-25", "12-26"],
    "users": [0, 1, 2, 0, 3, 1, 2],
    "feedback": [1, 0, 0, 2, 0, 1, 1],
    "comments": [2, 3, 1, 0, 4, 2, 5],
    "newsPublished": [1, 0, 2, 0, 1, 0, 1]
  },
  "recent": {
    "feedback": [
      {
        "id": "f-m8x0a1-9f2c1a",
        "kind": "bug",
        "status": "open",
        "createdAt": "2026-12-26 02:41:09",
        "hasReply": false
      },
      {
        "id": "f-m8w2b3-0a1b2c",
        "kind": "content",
        "status": "resolved",
        "createdAt": "2026-12-25 16:20:31",
        "hasReply": true
      }
    ],
    "comments": [
      {
        "id": "c-m8x1d4-7e8f9a",
        "newsId": "n-m8v9c2-1a2b3c",
        "author": "访客",
        "status": "pending",
        "createdAt": "2026-12-26 01:15:42"
      }
    ]
  }
}
```

### 1.4 顶层字段

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `ok` | boolean | 恒为 `true`（失败见 1.2） |
| `generatedAt` | string | 快照生成时间，UTC 文本 `YYYY-MM-DD HH:mm:ss`（一次请求内只取一次时间） |
| `rangeDays` | number | 实际生效的范围：`7` / `14` / `30`；只影响 `trends`，不影响带 `7d` 的固定指标 |
| `totals` | object | 全量计数与近 7 日计数，见 1.5 |
| `byStatus` | object | 反馈 / 评论按状态计数，见 1.6 |
| `trends` | object | 近 `rangeDays` 个 UTC 自然日的每日趋势，见 1.7 |
| `recent` | object | 最近 5 条反馈与评论的脱敏摘要，见 1.8 |

### 1.5 `totals` 字段

所有值均为非负整数。`*7d` 与 `users7d` 都固定按近 7 个 UTC 自然日（含今天）统计，不受 `range` 影响。

| 字段 | 来源与口径 |
| --- | --- |
| `users` | `users` 全表 `COUNT(*)`，含 `admin` / `editor` / `user` 全部角色 |
| `users7d` | `users.created_at` 落在近 7 个 UTC 自然日内（含今天）的账号数 |
| `news` | `news` 全表 `COUNT(*)` |
| `newsPublished` | `news.status = 'published'` 的篇数 |
| `newsDraft` | `news.status = 'draft'` 的篇数 |
| `comments` | `news_comments` 中 `deleted_at IS NULL` 的评论数（排除软删除） |
| `commentsPending` | 未软删除且 `status = 'pending'` |
| `commentsApproved` | 未软删除且 `status = 'approved'` |
| `commentsRejected` | 未软删除且 `status = 'rejected'` |
| `feedback` | `feedback` 全表 `COUNT(*)`，所有处理状态都计入 |
| `feedbackOpen` | `feedback.status = 'open'` |
| `feedbackResolved` | `feedback.status = 'resolved'` |
| `feedbackClosed` | `feedback.status = 'closed'` |
| `subscriptions` | `subscriptions` 全表 `COUNT(*)`；每个用户最多一行，表示已保存订阅偏好的用户数 |
| `newsInAppSubscribers` | `subscriptions.news_in_app = 1` 的行数（站内内容订阅，**契约外的补充字段**，供页面“站内内容订阅”指标使用） |
| `newsEmailSubscribers` | `subscriptions.news_email = 1` 且与 `subscriptions` 同一 `user_id` 的 `user_contacts.email_verified = 1` 的记录数（INNER JOIN） |
| `feedbackEmailSubscribers` | `subscriptions.feedback_email = 1` 且 `user_contacts.email_verified = 1` 的记录数（INNER JOIN） |
| `notifications` | `notifications` 全表 `COUNT(*)` |
| `notificationsUnread` | `notifications.read_at IS NULL` 的条数 |
| `auditLogs7d` | `audit_logs.created_at` 落在近 7 个 UTC 自然日内的全部审计日志条数 |
| `loginFailures7d` | 近 7 个 UTC 自然日内 `audit_logs.action = 'auth.login.failed'` 的条数 |

说明：

- 邮件订阅人数以 `subscriptions` 为主表 INNER JOIN `user_contacts`，只有偏好开启且邮箱已验证才计数；站内内容订阅不要求验证邮箱。
- 登录失败的真实 action 以 `server/auth-mysql.cjs` 与 `server/admin-2fa.cjs` 写入为准，统一为 `auth.login.failed`。包含：密码错误/账号停用、缺少用户名或密码、登录/IP/账号限流拦截，以及管理员两步验证失败；不包含非登录场景的 `auth.2fa.*`、`auth.password.*` 等其它动作。

### 1.6 `byStatus`

| 字段 | 说明 |
| --- | --- |
| `byStatus.feedback.open` / `.resolved` / `.closed` | 与 `totals.feedbackOpen` / `feedbackResolved` / `feedbackClosed` 相同 |
| `byStatus.comments.approved` / `.rejected` / `.pending` | 与 `totals.commentsApproved` / `commentsRejected` / `commentsPending` 相同，均已排除软删除评论 |

### 1.7 `trends`

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `labels` | string[] | 长度等于 `rangeDays`；从今天往前 `rangeDays - 1` 天到今天的 UTC 日期，格式 `MM-DD`（升序，最后一项是今天） |
| `users` | number[] | 每日新增用户数：`users.created_at` 的 UTC 日期分组计数 |
| `feedback` | number[] | 每日新增反馈数：`feedback.created_at` 的 UTC 日期分组计数（全部状态） |
| `comments` | number[] | 每日新增评论数：`news_comments.created_at` 的 UTC 日期分组计数，**排除软删除** |
| `newsPublished` | number[] | 每日发布新闻数：`news.status = 'published'`，以 `COALESCE(published_at, created_at)` 的 UTC 日期分组计数（`published_at` 为空时回退 `created_at`，草稿不计） |

- 四个数值数组与 `labels` 等长、按同一顺序对齐；查询窗口内没有记录的日期补 `0`。
- 因为按 UTC 自然日补零，`sum(trends.users)` 在 `rangeDays=7` 时与 `users7d` 一致；`sum(trends.feedback)`、`sum(trends.comments)` 分别与窗口内的新增反馈/未删除评论一致。`newsPublished` 按发布日归日，可能与按 `created_at` 落在窗口内的已发布新闻数不同。
- 趋势窗口之外（含 `created_at` 晚于当前 UTC 日期）的记录不计入。

### 1.8 `recent`

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `recent.feedback` | array | 按 `created_at DESC, id DESC` 取最近 5 条反馈，仅含 `id`、`kind`、`status`、`createdAt`、`hasReply` |
| `recent.feedback[].kind` | string | `bug` / `content` / `suggestion` / `other` |
| `recent.feedback[].status` | string | `open` / `resolved` / `closed` |
| `recent.feedback[].hasReply` | boolean | 管理员是否已回复：`reply` 非空字符串（`TRIM(reply) <> ''`）或 `replied_at IS NOT NULL` |
| `recent.comments` | array | 按 `created_at DESC, id DESC` 取最近 5 条**未软删除**评论，仅含 `id`、`newsId`、`author`、`status`、`createdAt` |
| `recent.comments[].status` | string | `pending` / `approved` / `rejected` |

**隐私约束（硬性）**：`recent.feedback` 的 SQL 根本不选择 `content`、`contact`、`page_url`、`admin_note`、`reply`、`user_id`、`handled_by`、`ip` 等列，只选择 `id, kind, status, created_at` 和用于计算 `has_reply` 的布尔表达式；`recent.comments` 不选择 `content`、`user_id`、`parent_id` 等列。`hasReply` 的表达式虽读取 `reply` / `replied_at`，但只输出布尔值，不输出回复正文或时间。

### 1.9 可选新表的降级

`subscriptions`、`notifications`、`user_contacts` 属于第五轮新增/配套表。若查询这些表的语句遇到 `ER_NO_SUCH_TABLE` 或 `ER_BAD_FIELD_ERROR`（例如老库尚未跑迁移）：

- `subscriptions`、`newsInAppSubscribers`、`newsEmailSubscribers`、`feedbackEmailSubscribers` 降级为 `0`；
- `notifications`、`notificationsUnread` 降级为 `0`；
- 只打印一条 `[admin-stats] optional metric unavailable: <错误码>` 告警，其它指标正常返回 `200`。

其它数据库错误（连接失败、权限不足、超时等）不会降级，整个接口返回 1.2 中的 `503`。`feedback.reply/replied_at` 等由 `mysql-db.cjs` 的 `migrateWave5` 在初始化时补齐，查询最近反馈时依赖这两列。

## 2. 统计口径

### 2.1 时间范围与 UTC

- 所有业务时间均由服务端以 UTC 文本写入数据库（`db.dbNow()`，`YYYY-MM-DD HH:mm:ss`）；MySQL 连接配置 `timezone: 'Z'`、`dateStrings: true`。
- 统计时间窗口由接口在 Node 中用请求时刻的 UTC 日期计算，再以**参数化字符串**与库内 `DATETIME` 比较；**不使用** MySQL 的 `NOW()`、`CURDATE()`、`UTC_DATE()`，因此不受 MySQL 会话时区、服务器本地时区或夏令时影响。
- 近 `N` 日窗口：`[UTC 今天 - (N-1) 天 00:00:00, UTC 明天 00:00:00)`，即包含今天在内的连续 `N` 个 UTC 自然日。`rangeDays` 取 `7` / `14` / `30`；`users7d`、`auditLogs7d`、`loginFailures7d` 固定按 `N = 7` 的同口径窗口统计。
- `labels` 与各趋势数组按该窗口生成（升序，最后一项为今天）。`generatedAt` 是一次请求开始处理时的 UTC 时间；接口返回后页面会把它转换成浏览器本地时区显示，并把 UTC 原值放在 `title` 提示里。

### 2.2 软删除与状态过滤

- `news_comments` 的软删除列为 `deleted_at`：评论总数、三种状态计数、每日评论趋势、最近评论**全部**带 `deleted_at IS NULL`。软删除评论不会出现在任何评论统计中，也不会出现在公开接口里。
- 新闻统计依据 `news.status`（`published` / `draft`），没有软删除列。
- 反馈是物理删除，统计 `feedback` 全表；最近反馈的 `hasReply` 见 1.8。

### 2.3 实现方式

- 一次请求用 `Promise.all` 并发执行 17 条只读查询：8 项聚合/汇总、4 项趋势分组、2 项最近记录、3 项可选新表查询。mysql2 连接池 `connectionLimit: 10` 会在池内排队，不改变结果。
- 全部值通过 `?` 占位符传入（包括 `LIMIT ?` 的常量 5）；SQL 文本中不插入任何用户输入，`range` 只经白名单归一化后用于计算日期边界。

## 3. 权限与隐私

- **仅 admin**：复用 `auth-mysql.cjs` 的 `requireUser(req, res, ['admin'])`，与其它后台接口一致的 401 / 403 / 503 语义；editor 与普通用户均不可访问。同源校验（Origin / Referer / Sec-Fetch-Site）由 `requireUser` 负责。
- **只读**：接口不执行任何 INSERT / UPDATE / DELETE；`requireUser` 自身会按既有会话机制续期 `sessions.last_seen_at`，这是后台鉴权的统一行为。
- **不返回**：反馈正文、联系方式、页面地址、处理备注、反馈回复正文、反馈提交人、评论正文、评论者用户 ID、邮箱、密码哈希、验证码、会话令牌、Cookie、IP、User-Agent。最近反馈只输出 `id/kind/status/createdAt/hasReply`，最近评论只输出 `id/newsId/author/status/createdAt`；`author` 是评论公开显示名（注册用户/访客自填），不返回账号标识或邮箱。
- **日志**：异常只记录 `error.code` 或 `error.name`；可选降级只记录错误码，不记录 SQL、参数、用户名或反馈内容。
- **缓存**：成功与错误响应都带 `Cache-Control: no-store`；前端使用同源 `http` 实例（`withCredentials: true`），不把数据写入本地存储。
- 页面在收到 401 时清空已展示的统计并引导重新登录，收到 403 时清空并引导返回后台概览，避免权限变更后继续展示旧快照。

## 4. 前端页面

文件：[`src/views/admin/AdminStats.vue`](../../src/views/admin/AdminStats.vue)

- 路由 `/admin/stats`，后台菜单“统计看板”（`meta.requiresAdmin = true` 由 root 在 `src/router.ts` 挂载；`AdminLayout.vue` 的菜单与高亮由 root 添加）。
- 视觉：沿用后台浅色背景、白色圆角卡片、蓝色主色与现有字号层级；页面最大宽度 1360px。

### 4.1 页面结构

1. **页头与工具条**：标题“统计看板”、说明、`近 7 天 / 近 14 天 / 近 30 天` 单选按钮组（`ElRadioGroup` + `ElRadioButton`）、“刷新”按钮；数据快照下方显示“最后更新”时间（本地时区，`title` 显示 UTC 原值）与“每 60 秒自动刷新”提示。
2. **运营概览（8 张指标卡）**：
   - 用户总数（近 7 日新增）
   - 新闻内容（已发布为主数字；草稿、全部新闻）
   - 评论总数（待审核 / 已通过 / 已驳回）
   - 反馈总数（待处理 / 已解决 / 已关闭）
   - 订阅用户（订阅记录总数；站内内容订阅 / 内容邮件订阅 / 反馈邮件订阅）
   - 站内通知（总数；未读）
   - 近 7 日审计日志（全部审计动作）
   - 近 7 日登录失败（含限流拦截与两步验证失败）
3. **每日趋势**：4 个纯 CSS 迷你柱状图（新增用户 / 新增反馈 / 新增评论 / 发布新闻），每个图显示近 N 日合计；柱高按各指标自身峰值归一化，柱体带 `title` 悬浮显示“日期 + 数值 + 单位”；横轴最多 5 个刻度（7 天时全部显示），避免窄屏挤压；全部为 0 时显示“近 N 日暂无数据”占位。下方“查看每日明细”使用原生 `<details>` 展开按日表格（UTC 日期 + 四列数值）。
4. **最近动态**：最近反馈（类型 / 状态 / 已回复或未回复 / 时间 / 截断的编号）与最近评论（作者 / 状态 / 所属新闻链接 / 时间）；面板右上角分别链接到 `/admin/feedback` 与 `/admin/comments`，评论的“所属新闻 ↗”跳转 `/news/<newsId>`；空列表使用 `ElEmpty` 占位。

### 4.2 状态与交互

- **首次加载**：显示 4 张骨架卡片与 1 个骨架面板（`ElSkeleton`），同时刷新按钮显示 loading。
- **错误**：
  - 401：`ElAlert` 标题“登录状态已失效”，文案“登录状态已失效，请重新登录后再查看统计看板。”，按钮“重新登录”跳转 `/admin/login?redirect=/admin/stats`；
  - 403：标题“没有访问权限”，文案说明统计看板仅对管理员开放，按钮“返回后台概览”；
  - 其它错误（网络、503 等）：显示服务端中文消息或兜底“统计数据加载失败，请稍后重试”，带“重试”按钮；
  - 已有数据时刷新失败：保留上次成功数据，顶部显示“刷新失败：…”警告条与“重试”按钮，并注明当前展示的是上一次成功加载的数据。
- **范围切换**：`rangeDays` 变化后立即隐藏旧范围快照并重新请求；旧请求的迟到响应通过递增的请求序号丢弃，避免竞态覆盖。
- **自动刷新**：`setInterval` 每 60 秒一次；浏览器标签页隐藏（`document.hidden`）、正在加载、尚无快照（首次加载失败待手动重试）或已出现鉴权错误时跳过；`onBeforeUnmount` 清除定时器并递增序号，卸载后不再更新组件状态。
- **数字与时间格式**：数字使用 `Intl.NumberFormat('zh-CN')` 千分位；后端的 UTC 文本在展示前转成浏览器本地时区，缺失/非法值显示 `—`。前端对返回数据做了归一化（非法数字归 0、数组按 `rangeDays` 补齐、最近记录最多取 5 条），并对缺失字段给出安全默认值。

### 4.3 移动端与可访问性

- 指标卡使用 `repeat(auto-fit, minmax(min(100%, 260px), 1fr))`，窄屏自动单列；趋势图与最近动态两列在 `≤ 960px` 时改为单列；720px 以下收窄内边距、工具条换行、刷新按钮右对齐。
- 每日明细表只在自己的 `overflow-x: auto` 包装容器内横向滚动，不会把页面撑宽；趋势柱与刻度使用 `flex: 1 1 0; min-width: 0`，30 天在窄屏下也按比例收缩。
- 标题层级为 `h1 → h2`，各区块用 `<section aria-labelledby>` 关联；趋势图容器带 `role="img"` 与 `aria-label`；所有图标为装饰性（`aria-hidden`）；链接与按钮有可见焦点样式；`prefers-reduced-motion` 下关闭脉冲与过渡动画。
- 仅按需导入实际用到的 Element Plus 组件（`ElAlert`、`ElButton`、`ElEmpty`、`ElIcon`、`ElRadioButton`、`ElRadioGroup`、`ElSkeleton`、`ElTag`）与 `@element-plus/icons-vue` 图标；`ElTag` 的 `type` 只用 `success / info / warning / danger`（另有 `primary` 类型声明）；未引入任何图表库或新依赖。

## 5. 验证记录

以下命令均在任务工作目录 `xycg-vue-home-lab` 中执行（通过临时命令接口 `cd /d` 到该目录后运行，未在线上目录执行，未连接/修改线上库）：

| 检查 | 命令 | 结果 |
| --- | --- | --- |
| 语法检查 | `node --check server/admin-stats.cjs` | 通过 |
| 定向 Lint | `npx eslint server/admin-stats.cjs src/views/admin/AdminStats.vue` | 通过（0 error / 0 warning） |
| 全量 Lint | `npm run lint` | 通过（`eslint .` 无输出，退出码 0） |
| 单元测试 | `npm run test` | 通过：27 个测试文件、288 个测试全部通过（vitest 5.1.2） |
| 生产构建 | `npm run build` | 通过（`vue-tsc -b` 与 `vite build`；见下方备注） |
| 接口自测（临时脚本，已删除） | `node ../admin-stats-selftest.cjs` | 16/16 通过：鉴权透传（401/403）、405、`Allow: GET`、非目标路径返回 `false`、7/14/30 与默认/非法 `range`、UTC 窗口与补零、软删除过滤、已验证邮箱 JOIN、`auth.login.failed`、最近记录字段白名单、数据库错误 503 脱敏、可选表缺失降级为 0 |

构建备注：并行成员同一时间执行 Vite 构建时，Vite 8 会以“Found another Vite build process for this project”加锁拒绝并发构建；首次尝试命中该并行锁，待其它构建结束后重试通过。这属于并行验证的暂态现象，不是源码或类型错误（`vue-tsc -b` 在同一轮已先通过）。另：路由与菜单由 root 统一挂载，本任务验证时 `src/router.ts` 尚未引用 `AdminStats.vue`，因此 `vue-tsc -b` 已覆盖该页面的全量类型检查，但该轮 Vite 产物中尚未出现独立的 `AdminStats-*.js` 路由 chunk；root 完成挂载后的最终构建会产出该 chunk。

接口自测通过 `require.cache` 注入假的 `mysql-db.cjs` 与 `auth-mysql.cjs`，不连接真实数据库；未在真实 MySQL 数据上做接口联调，线上挂载、真实登录 Cookie 访问与页面截图验收由 root 在集成/部署阶段完成。

## 6. 已知限制与后续建议

### 6.1 已知限制

1. **每次请求 17 条查询、无缓存**：`Promise.all` 已并发，但在数据量或同时打开看板的管理员数量增长时，仍会对 MySQL 产生可观的重复计数压力。后续可合并为条件聚合的少量 SQL、加 30–60 秒进程内缓存，或做每日汇总表/物化视图。
2. **时间窗口为 UTC 自然日**：不是管理员所在时区的自然日。临近 UTC 零点（北京时间 08:00）时，“今天”的归属与本地直觉一致但日界不同；若运营需要按本地日统计，应增加显式时区参数并统一口径。
3. **`newsPublished` 趋势按 `published_at` 归日**：`published_at` 可为空（回退 `created_at`），也允许编辑者手动填写/改稿时保留旧值；把旧草稿改为已发布时不会自动刷新 `published_at`，因此它反映的是“新闻标注的发布日期”，不是“状态首次变为 published 的日期”。总量 `totals.newsPublished` 仍按当前 `status='published'` 统计，两者口径不同。
4. **软删除历史不保留在趋势中**：评论被软删除后，其历史新增数也会从 `trends.comments` 中消失（与当前有效评论口径一致）；若需要审计删除前后的差异，应查 `audit_logs` 的 `admin.comment.delete` 动作或另建事件表。
5. **用户总数含后台账号**：`users` 不做 `role` 过滤，包含管理员与编辑；`users7d` 同理。
6. **登录失败只认 `auth.login.failed`**：不含 `auth.2fa.disable_failed`、`auth.password.*` 等非登录动作；数据库不可用导致根本未能写入审计的失败尝试不会体现。
7. **最近记录只回传最小字段**：看板不提供反馈正文/联系方式预览，需要处理具体反馈时请进入“意见反馈”页面（该页面才有相应权限与完整信息）。
8. **仅支持 7 / 14 / 30 天**：不支持自定义起止日期、环比/同比或导出 CSV；`range` 非法时静默回落 7 天而不是报错。
9. **可选表降级为 0**：迁移未完成时订阅与通知类指标显示 0，可能被误读为“没有订阅/通知”；看到 `optional metric unavailable` 日志或指标长期为 0 时请先核对迁移。
10. **无仓库内自动化用例**：受本轮文件写入范围限制（仅接口、页面、本文档三个新文件），验证用临时脚本未纳入仓库；后续可在 `src/**` 或 `scripts` 增加接口与页面单测。

### 6.2 后续建议

- 为 `news_comments (deleted_at, created_at)`、`feedback (created_at)`、`users (created_at)`、`audit_logs (action, created_at)` 评估联合索引；当前聚合在表小时足够，表大后应结合 `EXPLAIN` 验证。
- 增加 30–60 秒的服务端缓存（以 `rangeDays` 为 key）或每日 rollup 表，降低报表查询压力；缓存需在写操作后或按 TTL 失效。
- 如需要“运营本地日”口径，增加 `tz` 参数并在 SQL 外的日期边界计算中统一处理（同时更新 `labels` 与窗口边界）。
- 增加周期对比（较上一周期增减）、按分类/内容类型细分、CSV 导出与可点击的下钻链接（反馈按状态、评论按待审核等）。
- 为接口补仓库内单元测试（可用 `node:test`/vitest 注入假 db 模块），并为 `AdminStats.vue` 补 401/403/加载失败/空数据的组件测试。
