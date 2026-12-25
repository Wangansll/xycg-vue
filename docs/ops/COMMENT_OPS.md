# 评论审核运营说明（审核通知 / 批量处理 / 后台 UI）

适用版本：第五轮评论审核增强。涉及代码：

| 文件 | 作用 |
| --- | --- |
| [`server/news-mysql.cjs`](../../server/news-mysql.cjs) | 公开评论写入 `user_id`、后台列表返回 `userId`、单条 PATCH 审核通知、新增批量接口 `POST /api/news/admin/comments/bulk` |
| [`src/views/admin/AdminComments.vue`](../../src/views/admin/AdminComments.vue) | 评论审核后台：多选、批量通过/驳回/待审核/删除、“注册用户”标签 |
| [`server/notifications.cjs`](../../server/notifications.cjs)（并行任务提供） | `notifyCommentModeration({ userId, commentId, newsId, newsTitle, status, content })`：写站内通知并按订阅开关尽力发邮件 |
| [`server/db/schema.sql`](../../server/db/schema.sql) / [`server/mysql-db.cjs`](../../server/mysql-db.cjs) | `news_comments.user_id VARCHAR(64) NULL` 与索引 `idx_comments_user (user_id, created_at)`（由 root 维护，老库自动迁移） |

> 边界：评论表没有 `updated_at` 列，评论写操作不会修改新闻/分类/浏览量等其它数据；公开评论列表、回复树、默认状态（`approved`）、字数限制和既有返回结构保持不变。

## 1. `user_id` 写入规则

- **写入时机**：公开发布评论 `POST /api/news/:id/comments` 时，在完成既有校验（新闻存在、内容非空、回复目标有效等）之后，lazy `require('./auth-mysql.cjs')` 并调用 `currentSession(req)` 识别当前登录用户。
- **写入内容**：已登录 → `news_comments.user_id = String(session.user.id)`（最长 64 位，发往 `VARCHAR(64)`）；未登录、会话过期、Cookie 缺失 → `NULL`。
- **失败降级**：认证模块缺失/抛错、会话查询异常一律按匿名（`NULL`）处理，**不影响评论发布**；匿名评论照常成功（仍返回更新后的新闻 item）。
- **历史数据**：本次改动前已有的评论 `user_id` 为 `NULL`（迁移只加列与索引，不回填、不猜测归属）。
- **不做的事**：`user_id` 不由请求体传入，也不根据 `author` 昵称推断；作者名仍取既有的 `author` 字段（缺省“本机访客”）。
- **公开接口不泄露**：`loadComments()` 的 SQL 列清单没有 `user_id`，公开接口（`GET /api/news`、`GET /api/news/:id`、`GET /api/news/:id/comments`）的评论节点仍是 `id/author/content/createdAt/replies`，不会出现 `user_id`、`userId` 或其它内部字段。
- **后台列表**：`GET /api/news/admin/comments` 的 SELECT 增加 `c.user_id`，item 新增 `userId`（有值时为字符串，匿名/历史评论为 `null`）；仅 admin 可见。前端只用它显示“注册用户”小标签，不回显/不展示 ID 本身。

## 2. 审核通知触发条件

审核结果通知统一由 `notifyCommentModeration` 完成（本仓库只负责触发，通知与邮件实现见 notifications 模块）。触发点与条件：

| 场景 | 是否通知 | 说明 |
| --- | --- | --- |
| 单条 `PATCH /api/news/admin/comments/:id`，状态实际变化（`rejected` / `approved` / `pending`） | 是 | 旧 `status !== 新 status` 且该评论 `user_id` 非空 |
| 单条 PATCH，新旧状态相同（重复点击） | 否 | 不更新通知，避免重复；`updated` 类语义同样不计入 |
| 单条 `DELETE` 或批量 `delete`（软删除） | 否 | 删除不通知，`deleted_at` 写值后前台与后台列表均不再返回 |
| 单条 PATCH / 批量 status，评论 `user_id` 为 `NULL`（匿名或历史评论） | 否 | 无法定位通知对象，只更新审核状态 |
| 批量 status 中某条本来就处于目标状态 | 否 | 只更新确实变化的行（计入 `updated` 的是实际变化条数） |

调用细节（单条与批量共用 `dispatchModerationNotification`）：

- 先 `sendJson` 写出审核响应，再异步触发通知；通知在 `Promise.resolve().then(...).catch(() => {})` 中执行，**lazy `require('./notifications.cjs')`**。
- 入参：`userId`、`commentId`、`newsId`、`newsTitle`（单条/批量 SELECT 通过 `LEFT JOIN news` 带出；缺失时在通知旁路里再查一次，新闻已删或查询失败用 `''`，不抛错）、`status`（新状态）、`content`（评论正文，通知模块自行截断）。
- 通知模块不存在、导出缺失、同步抛错、Promise reject 全部被吞掉；通知失败不会让审核返回 500，也不会回滚已写入的状态。通知模块用 `(user_id, kind, source_id=commentId)` 唯一键 upsert，同一评论只保留一条站内通知，再次审核（状态变化）时刷新内容并重新置为未读。
- 审核状态写入与审计保持原逻辑；审计是可选旁路（模块缺失/失败忽略）。单条审核审计沿用原字段（含原 80 字正文摘要）；**批量审计只记一条**，内容为 `action/requested/updated|deleted/ids`，不写评论正文。

## 3. 批量接口 `POST /api/news/admin/comments/bulk`

- **鉴权**：沿用评论后台鉴权 `requireUser(req, res, ['admin'])` + 同源检查（`sameOrigin` 在 `requireUser` 内）；未登录 401、非 admin 403、来源不被允许 403。路由在 `/api/news/admin/comments/:id` 之前匹配，`bulk` 为保留路径段（评论 ID 由服务端生成 `c-...`，不会冲突）；未匹配路径仍按原逻辑 404/405。
- **请求体**：`{ "ids": string[], "action": "approved" | "rejected" | "pending" | "delete" }`（`application/json`）。
- **校验（非法一律 400，中文错误）**：

  | 条件 | 错误信息 |
  | --- | --- |
  | `ids` 不是数组 | `ids 必须是评论 ID 数组` |
  | `ids` 为空数组 | `请至少选择一条评论` |
  | `ids` 原始长度 > 100 | `一次最多处理 100 条评论` |
  | `ids` 含非字符串或空白字符串 | `ids 只能包含非空字符串` |
  | `action` 不在白名单 | `action 只能是 approved、rejected、pending 或 delete` |

  `ids` 会先校验原始长度 1..100，逐项 `trim()` 后去重（保留首次出现顺序），SQL 全部使用参数占位符。
- **状态动作**（`approved` / `rejected` / `pending`）：
  - 仅处理 `deleted_at IS NULL` 且存在的评论；不存在、已软删、或已处于目标状态的评论跳过、不计入统计。
  - 只对状态确实变化的目标行执行一条 `UPDATE news_comments SET status = ? WHERE id IN (...) AND deleted_at IS NULL`（与单条 PATCH 一致，不改 `updated_at`——该表没有此列）。
  - 对每个状态实际变化且 `user_id` 非空的评论异步触发 `notifyCommentModeration`。
  - 响应：`{ "ok": true, "action": "approved", "updated": <实际状态变化条数> }`。`updated` 可为 `0`（全部跳过或已处于目标状态）。
- **删除动作**（`delete`）：
  - 软删除：`UPDATE news_comments SET deleted_at = <now> WHERE id IN (...) AND deleted_at IS NULL`，不物理删行；软删后公开接口（`loadComments` 过滤 `deleted_at IS NULL`）与后台列表都不再返回。
  - 不发送任何通知。
  - 响应：`{ "ok": true, "action": "delete", "deleted": <实际软删条数> }`。
- **审计**：一次批量请求写一条审计（`recordCommentAudit`，可选旁路，失败忽略）：
  - 动作：`admin.comment.bulk_approve` / `admin.comment.bulk_reject` / `admin.comment.bulk_pending` / `admin.comment.bulk_delete`；
  - `targetType='comment'`、`targetId='bulk'`；
  - `detail` 形如 `action=approved requested=3 updated=2 ids=c-...,...`（不含评论正文，超长由审计模块截断到 500 字符）。
- **兼容性**：单条 `PATCH` / `DELETE` / 后台列表 `GET`、公开评论列表/回复树、默认 `approved`、字数上限 1000、限流与同源校验均未改动；原有评论审核 21 项冒烟用例的路径与响应字段保持兼容（后台列表新增的 `userId` 为附加字段）。

## 4. 后台 UI（评论审核页）

路径：后台「评论审核」`/admin/comments`（仅 admin 菜单可见）。保留原有全部功能，并新增：

- **多选**：表格首列 checkbox（`type="selection"`，`row-key="id"`）；表头全选仅作用于当前页数据。
- **批量操作区**：位于筛选区/错误提示与表格之间，显示“已选 N 条”；按钮为「批量通过」「批量驳回」「设为待审核」「批量删除」：
  - 无选中时按钮禁用；单条操作进行中或批量请求进行中，批量按钮与单条按钮互斥禁用，避免误触/并发。
  - 点击后 `POST /api/news/admin/comments/bulk`（`{ ids, action }`），请求按钮显示 loading。
  - **批量删除需二次确认**（`ElMessageBox.confirm`，提示软删除且不发通知）；其它批量状态动作直接执行。
  - 成功后按返回条数统一提示（如「已批量通过 3 条评论」；无变化时提示「所选评论状态未变化或已不存在」），随后刷新列表并清空勾选；若当前页（尤其是最后一页）被清空会自动回退到仍有数据的页。
  - 失败（含 400/401/403/500）用 `ElMessage.error` 展示后端中文错误信息。
- **注册用户标签**：作者名旁在 `userId` 非空时显示小标签「注册用户」，不显示 `userId` 本身；匿名/历史评论不显示标签。
- **保留的单条功能**：状态/新闻 ID 筛选、分页、刷新、查询、通过/拒绝/删除确认、长内容展开收起均与原来一致；单条操作成功后的提示/刷新逻辑未变。
- **响应式**：批量操作区自动换行；窄屏下筛选控件与批量按钮铺满、表格在卡片内部横向滚动，不把整页撑宽；≤480px 隐藏分页的条数选择与跳页输入。

## 5. 隐私与通知通道

- `user_id` 仅后台评论列表可见（且仅用于“注册用户”标签）；公开接口、公开评论树不返回；控制台/错误日志只打印错误消息，不打印评论正文或作者敏感信息（单条审核审计沿用原有 80 字摘要，批量审计不写正文）。
- 审核结果通知使用评论所属登录用户（`news_comments.user_id`）：
  - **站内通知**：`user_id` 存在时由通知模块写入站内通知中心（`kind='comment'`，以 `source_id=commentId` 唯一键 upsert；不要求任何订阅开关）。
  - **邮件**：由用户订阅开关控制（通知模块当前使用 `subscriptions.feedback_email=1` 且 `user_contacts.email_verified=1` 作为发信条件），按通知模块实现“尽力发送”；未订阅/未绑定已验证邮箱/邮件未配置时仅站内通知或跳过，不影响审核响应。
- 不向评论作者、新闻作者或其他人暴露评论 ID 以外的信息；批量审计不保存正文。

## 6. 限制与已知边界

- **历史匿名评论无法通知**：改动前创建的评论 `user_id` 为 `NULL`，审核状态变化只更新状态、不产生通知（不做回填/推断）。
- **匿名评论**（未登录发布）没有 `user_id`，审核状态变化不通知。
- **被软删的评论不通知**：删除动作只软删；已软删评论不能通过 `PATCH` 或 `bulk` 再改状态（`bulk` 忽略、`PATCH` 404），故不会补发通知。
- **通知异步尽力而为**：审核响应不等待通知；通知模块缺失、写库失败、邮件发送失败都不会让审核失败，也不会重试/回滚。若需要确认通知可自行查询通知中心/通知模块日志；重复审核同一状态不会重复触发（仅状态实际变化才调用）。
- **批量一次最多 100 条**；超过需分批。请求原始数组超过 100 即使去重后 ≤100 也拒绝。
- **保留字**：新闻/评论 ID 为 `bulk` 的评论无法通过单条评论后台接口访问（评论 ID 由服务端 `c-...` 生成，正常不会出现）。
- **news 标题缺失**：评论关联的新闻被删除时，后台列表标题显示“（无标题或新闻已删除）”；审核通知的 `newsTitle` 为空串，不影响站内通知主体。

## 7. 验证清单

```powershell
cd <repo>
node --check server/news-mysql.cjs
npm run lint
npm run test
npm run build
```

- 手工/接口冒烟要点：匿名发布评论 `user_id=NULL`；登录用户发布评论后 `user_id` 落库且公开列表不出现任何 `userId/user_id`；后台列表显示 `userId` 与“注册用户”；单条 PATCH 仅状态变化且 `user_id` 非空时调用一次通知；重复同状态不通知；`bulk` 对空/超长/非法 action/非字符串 ids 返回 400 中文错误；`bulk` 状态动作返回 `updated` 实际变化数且只通知变化行；`bulk delete` 返回 `deleted`、不通知、前后台都不再出现；非 admin/未登录被拒绝；原有 21 项评论审核冒烟保持通过。

## 8. 评论回复通知（第六轮）

公开发布回复（`POST /api/news/:id/comments` 且带 `parentId`）成功后，如果被回复的是某位登录用户的评论，就给该用户发一条站内通知，并按订阅开关尽力发邮件。涉及代码：

| 文件 | 作用 |
| --- | --- |
| [`server/news-mysql.cjs`](../../server/news-mysql.cjs) `addComment` / `dispatchReplyNotification` | 发布回复后按条件 lazy require 并调用 `notifyCommentReply`；成功 INSERT 后先返回响应，再异步触发 |
| [`server/notifications.cjs`](../../server/notifications.cjs)（并行任务提供） | `notifyCommentReply({ toUserId, commentId, newsId, newsTitle, replyContent, replierName, parentAuthor? })`：写站内通知（`kind='comment'`，`source_id='reply:<commentId>'`）并按 `feedback_email` 尽力发邮件，内容/链接自行截断 |

### 8.1 触发条件

一次评论发布只有在以下条件**全部**满足时才调用回复通知：

| 条件 | 说明 |
| --- | --- |
| 回复发布成功 | 校验通过且 INSERT 成功，响应已写出；新闻不存在/内容为空/父评论无效/INSERT 失败均不通知 |
| 请求带 `parentId`，父评论存在 | 父评论校验条件保持原样：`id` 与 `news_id` 匹配、`status='approved'`、`deleted_at IS NULL`；否则仍返回 404「回复目标不存在」 |
| 父评论有 `user_id` | 被回复的是登录用户发表的评论；匿名/历史评论 `user_id` 为 `NULL`，无法联系，不通知 |
| 回复者不是父评论作者 | `String(parent.user_id) !== String(回复者 user_id || '')`；自己回复自己的评论不通知 |
| 回复者身份不限 | 匿名回复者（`user_id=NULL`）回复登录用户的评论时，同样通知被回复的登录用户；登录态沿用 `resolveCommentUserId` 的既有结果，不额外改 session，也不把 `user_id` 暴露到公开接口 |

### 8.2 调用参数与通知内容

- 调用：`notifyCommentReply({ toUserId: String(parent.user_id), commentId, newsId: String(newsId), newsTitle: String(news.title || ''), replyContent: content, replierName: author, parentAuthor: parent.author || '' })`。
  - `commentId` 是本次新回复的评论 ID（`const commentId = newId('c')`，用于 INSERT，并作为 `source_id='reply:<commentId>'` 的后缀）。
  - `newsTitle` 来自发布时查询的新闻标题（`SELECT id, title FROM news WHERE id = ?`），`replyContent` 为清理后（≤1000 字）的回复正文，`replierName` 为回复作者名（缺省「本机访客」），`parentAuthor` 为被回复评论的作者名。
- **站内通知**：`kind='comment'`，`source_id='reply:<commentId>'`（每条新回复唯一，至多一条站内通知）；标题固定「你的评论有新回复」，正文形如 `《<新闻标题>》<回复者昵称，缺省「有人」> 回复了你：<回复内容>`（回复内容截断至约 200 字，正文整体 ≤1000 字），链接指向站内新闻详情 `/news/<newsId>`（由通知模块截断/按白名单兜底）；同一 `commentId` 重复调用只保留一条（由通知模块唯一键 upsert 保证）。
- **邮件**：由被回复用户的订阅开关 `subscriptions.feedback_email` 控制，并需 `user_contacts.email_verified=1` 且已有邮箱/退订 token；主题为「数科云栖校园 · 你的评论有新回复」，正文含新闻标题、回复者、回复内容、原文链接与退订链接（`type=feedback`），由通知模块经发件箱/回退通道尽力发送。未开启、未验证邮箱或邮件通道未配置时，仅保留站内通知或直接跳过，不影响回复发布结果。
- 不要求被回复用户额外开启其它订阅开关，站内通知只要父评论 `user_id` 存在且满足上述条件就会创建。

### 8.3 异步与容错

- `addComment` 先 `sendJson(res, 200, item)` 写出响应，再在 `Promise.resolve().then(...).catch(() => {})` 中执行通知；**评论响应不等待通知**，返回结构仍是最新新闻 item（`fetchNewsItem(newsId)`）。
- lazy `require('./notifications.cjs')`：模块不存在或没有导出 `notifyCommentReply` 时静默跳过；同步抛错与 Promise reject 全部被吞掉，不影响已写入的评论，也不重试/回滚。
- 通知旁路不打印评论正文、作者、邮箱等敏感信息；通知模块内部日志也只记录错误码。
- 评论写入行为不变：默认 `approved`、字数清理（1000）、作者缺省「本机访客」、回复目标校验、单条返回结构均保持原样；`loadComments()` 仍不读取 `user_id`，公开评论树不出现 `userId/user_id`。

### 8.4 测试建议

1. **正常联动**：用户 A 登录对某新闻发表评论（父评论）；用户 B 登录回复它。B 的响应仍是完整新闻 item（评论树含新回复）；稍后 A 的站内通知出现，标题「你的评论有新回复」、`kind='comment'`、`sourceId='reply:<B 的回复 ID>'`，正文为 `《<新闻标题>》<B 昵称> 回复了你：<回复内容>`，链接为 `/news/<newsId>`；`commentId` 与 B 的新回复 ID 一致。
2. **匿名回复者**：匿名访客回复 A 的登录评论，A 仍收到通知，`replierName` 为匿名评论的 `author`（缺省「本机访客」）。
3. **自回复**：A 回复自己的评论，不产生通知。
4. **匿名父评论**：匿名/历史评论（`user_id=NULL`）被回复时，不产生通知。
5. **无效父评论**：不存在的父评论、属于另一新闻的父评论、`status` 为 `pending/rejected` 或已软删的父评论，仍返回 404「回复目标不存在」，不写回复、不通知。
6. **邮件开关**：A 开启 `feedback_email` 且邮箱已验证 → 收到回复邮件；关闭订阅或邮箱未验证 → 不发送邮件（仍可有站内通知）；通知模块缺失/故意抛错 → 评论仍 200 且已落库，通知旁路无正文日志。
7. **异步时序**：通知在响应写出后执行，发布后立即查询可能尚未落库（最终一致）；测试用轮询或短暂等待断言。
8. **无泄露/回归**：公开新闻与评论接口返回体中没有 `userId/user_id`；匿名发布、审核 PATCH、批量审核/删除、原有评论冒烟用例保持通过。
9. **命令**：`node --check server/news-mysql.cjs`、`npm run lint`、`npm run test`、`npm run build`。
