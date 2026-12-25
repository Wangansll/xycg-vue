# 反馈运营增强：回复用户、批量处理与管理 UI

本文说明意见反馈运营能力（管理员回复用户、批量处理、后台 UI）的字段、接口、通知联动、审计与限制。
涉及文件：`server/feedback.cjs`、`src/views/admin/AdminFeedback.vue`、本文档。

## 1. 数据字段

`feedback` 表新增两列（`server/db/schema.sql` 与 `server/mysql-db.cjs` 的 `migrateWave5` 已包含，老库启动时自动补列）：

| 列           | 类型                 | 说明                                                                                           |
| ------------ | -------------------- | ---------------------------------------------------------------------------------------------- |
| `reply`      | `VARCHAR(1000) NULL` | 管理员回复用户的正文；`NULL` 表示未回复。与 `admin_note`（内部处理备注，仅后台可见）相互独立。 |
| `replied_at` | `DATETIME NULL`      | 最近一次写入非空回复的 UTC 时间；`reply` 为空时恒为 `NULL`。                                   |

后台列表与 PATCH 返回的反馈项（`feedbackItem`）在原有字段之外新增：

- `reply: string | null` —— 回复用户正文。
- `repliedAt: string | null` —— `replied_at` 的 UTC 文本（`YYYY-MM-DD HH:mm:ss`），无回复时为 `null`。

原有字段（`id`、`userId`、`kind`、`content`、`contact`、`pageUrl`、`status`、`adminNote`、`handledBy`、`createdAt`、`updatedAt`）与公开提交接口 `POST /api/feedback` 的形状、校验、限流均保持不变。

## 2. `PATCH /api/feedback/admin/:id`（单条更新）

仅 `admin`；鉴权、同源校验沿用后台管理接口的 `requireUser(req, res, ['admin'])`（未登录 401、非管理员 403、未启用 MySQL 503）。

请求体可提供 `status`、`adminNote`、`reply` 中至少一项：

| 字段        | 取值                           | 说明                                                                                   |
| ----------- | ------------------------------ | -------------------------------------------------------------------------------------- |
| `status`    | `open` / `resolved` / `closed` | 与旧版一致，非法值 400。                                                               |
| `adminNote` | `string \| null`               | 内部处理备注，trim 后空串按 `null` 处理，最长 1000 字符；非法 400。                    |
| `reply`     | `string \| null`               | 回复用户正文，trim 后空串按 `null` 处理，最长 1000 字符；非法值/超长 400（中文提示）。 |

`reply` 语义：

- 传入非空字符串：`reply = 去空白后的文本`，同时 `replied_at = 本次更新的 UTC 时间`。
- 传入 `null` 或只含空白的字符串：`reply = NULL`、`replied_at = NULL`，即清除/撤回回复。
- 不传 `reply`：保留原 `reply` 与 `replied_at` 不变（例如仅改状态或仅改内部备注）。

每次成功 PATCH 仍会更新 `handled_by = 当前管理员 id`、`updated_at = 当前 UTC 时间`；返回 `{ ok: true, item: feedbackItem(row) }`，其中已包含 `reply` 与 `repliedAt`。不存在或已删除的反馈返回 404「反馈不存在或已被删除」。

> 说明：按当前实现，只要请求里带了非空 `reply`，即使文本与之前相同也会刷新 `replied_at` 并再次触发通知（通知去重由 `server/notifications.cjs` 负责）；仅在请求未带 `reply` 字段时才保持原回复时间不变。

### 通知联动

- 成功更新后，若 **(带了非空 `reply`) 或 (`status` 实际发生变化)**，调用并行通知模块：
  `require('./notifications.cjs').notifyFeedbackUpdate({ feedbackId, userId, contact, status, reply, adminNote })`，
  参数取自更新后的反馈行（`feedbackId = id`、`userId = row.user_id`、`contact = row.contact`、`status = row.status`、`reply = row.reply`、`adminNote = row.admin_note`）。
- 仅更新内部 `adminNote`（或仅清空回复且状态未变化）**不会**通知用户。
- 调用方式为运行时懒加载（`require('./notifications.cjs')`），模块不存在、同步抛错或返回的 Promise 被拒绝都会被静默忽略，不阻塞、不影响 PATCH 响应；HTTP 200 先返回，通知异步尽力而为。

## 3. `POST /api/feedback/admin/bulk`（批量处理）

仅 `admin`，鉴权与同源校验同其他后台接口。路由在单条 `:id` 匹配之前处理；非 `POST` 返回 405（`Allow: POST`）。

请求体：

```json
{ "ids": ["f-xxx", "f-yyy"], "action": "resolved" }
```

校验（失败返回 400，中文提示）：

- `ids` 必须为数组，长度 1–100；每一项为非空字符串（去空白后非空、长度不超过 64），重复项自动去重；
- `action` 只能是 `open` / `resolved` / `closed` / `delete`。

### 状态动作（`open` / `resolved` / `closed`）

- 先查出现存记录，再对现存 id 批量执行
  `UPDATE feedback SET status = ?, handled_by = ?, updated_at = ? WHERE id IN (...)`。
- 不存在或已删除的 id 忽略，不报错。
- 响应：`{ ok: true, action, updated, missing }`。
  - `updated`：现存并被本次批量更新覆盖的反馈条数（包含状态本来就与目标相同的记录，其 `handled_by` / `updated_at` 也会更新）。
  - `missing`：请求中去重后不存在的 id 数量。
- 仅对**状态实际发生变化**（更新前状态 ≠ 目标状态）且留有 `user_id` 或 `contact` 的记录逐条触发 `notifyFeedbackUpdate`；其余记录不通知。通知为异步尽力而为，失败不影响批量结果。

### 删除动作（`delete`）

- 批量 `DELETE FROM feedback WHERE id IN (...)`；不发送任何通知。
- 响应：`{ ok: true, action: 'delete', deleted, missing }`，`deleted` 为实际删除条数，`missing` 为去重后未命中的数量。

### 审计

| 动作           | action                       | targetType / targetId | detail                                                                           |
| -------------- | ---------------------------- | --------------------- | -------------------------------------------------------------------------------- |
| 单条更新       | `admin.feedback.update`      | `feedback` / 反馈 id  | `状态 a → b`、`更新处理备注`、`更新用户回复` / `清除用户回复` 等，以「；」连接。 |
| 批量更新状态   | `admin.feedback.bulk`        | `feedback` / `bulk`   | 仅含 `action` 与 `updated` / `missing` 数量。                                    |
| 批量删除       | `admin.feedback.bulk-delete` | `feedback` / `bulk`   | 仅含 `deleted` / `missing` 数量。                                                |
| 单条删除（旧） | `admin.feedback.delete`      | `feedback` / 反馈 id  | `删除反馈记录`。                                                                 |

审计由 `server/audit-log.cjs` 的 `recordAudit` 异步记录；**只记录操作元数据与数量，不记录反馈正文、回复正文或联系方式**。审计模块缺失或写入失败不影响主流程，也不会被反馈接口的日志打印出来。反馈接口自身的错误日志只打印错误码或通用错误消息，不打印正文与联系方式。

## 4. 管理后台 UI（`AdminFeedback.vue`）

### 多选与批量操作

1. 表格每行前新增多选复选框（表头可全选当前页），筛选栏下方显示「已选 N 条（仅当前页）」。
2. 批量操作按钮：**批量标记已解决**（`resolved`）、**批量关闭**（`closed`）、**重新打开**（`open`）、**批量删除**（`delete`）。未选中任何记录或批量请求进行中时按钮禁用并显示加载态。
3. 点击前三者直接调用 `POST /api/feedback/admin/bulk`，成功提示受影响条数并刷新列表；点击「批量删除」先弹出 `ElMessageBox.confirm` 二次确认，确认后调用同一接口并提示删除条数。
4. 批量成功后清空选择并刷新当前页（若当前页被删空会自动回退到最后一页）；失败通过 `ElMessage.error` 展示服务端中文错误信息。批量操作只作用于当前页勾选的反馈，不会误触单条状态/删除按钮。

### 单条处理与回复用户

- 「处理」列保留原有状态选择、保存、删除按钮，并在其下新增两块输入：
  - **内部处理备注**（对应 `adminNote`）：占位提示「仅管理员可见，不会通知用户」。
  - **回复用户**（对应 `reply`）：多行输入，`maxlength=1000` 并显示字数统计，提示「保存后通知用户」及「清空并保存可撤回回复」。
- 点击「保存」会一次性 `PATCH` `{ status, adminNote, reply }`：回复为空时发送 `reply: null`，用于清除回复并同时清空 `replied_at`；状态与内部备注仍照旧更新。
- 列表新增「回复用户」列：已回复时展示回复内容预览与回复时间（本地时区，悬停可看 UTC）；未回复显示「未回复」。展开行展示完整回复内容与回复时间（含 UTC），以及原有的反馈详情。
- 页面提示文案明确区分：**内部处理备注不会通知用户；回复用户保存后会通过通知中心提醒用户，已开启邮件通知时同步发送邮件**。

## 5. 限制与说明

- 通知是异步尽力而为：不等待发送结果、无重试与事务保证；`server/notifications.cjs` 尚未部署或发送失败时，反馈/批量处理本身仍然成功。
- 通知是否发站内信、是否发邮件，以及用户订阅开关、邮箱是否验证等，均由 `server/notifications.cjs` 决定；本模块只负责触发。
- 匿名反馈没有 `user_id` 且未留合法邮箱联系方式时无法联系用户；仅填写联系方式但非合法邮箱时不会发送邮件（由通知模块判定）。
- 批量接口不支持逐条单独回复；需要回复用户请使用单条 PATCH 或在后台「处理」列填写回复。
- 单次批量最多 100 个 id（去重前数组长度也限制在 100 内）；只处理仍存在的记录，已删除/不存在的 id 计入 `missing` 并忽略。
- 后台列表的回复时间按浏览器本地时区显示，接口与数据库存的是 UTC。

## 6. 验证

```bash
node --check server/feedback.cjs
npm run lint
npm run test
npm run build
```

功能冒烟（涉及反馈的既有 21 项 feature-smoke）应继续通过：公开提交、后台列表、单条状态/备注更新、单条删除、错误校验与鉴权行为保持不变。
