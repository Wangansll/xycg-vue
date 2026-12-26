# 账号数据删除、留存与备份边界

本文记录当前代码实际执行的删除/匿名化范围，供注销验收、备份恢复演练与隐私政策核对使用。生产配置与备份保留策略以运营方 `.env.local` 和计划任务为准。

## 1. 普通用户自助注销（POST /api/account/delete）

前置条件：普通用户（role=user）、`confirm: "DELETE"`、本会话签发且未过期未使用的一次性 step-up 票据、IP/用户双维度限流。整个删除在同一个数据库事务内执行，任一步失败全部回滚：

| 数据 | 处理 |
| --- | --- |
| `sessions` | 按 `user_id` 全部删除，立即退出所有设备 |
| `users` | 最后删除该 `role='user'` 行；角色/状态不匹配会回滚 |
| `user_contacts`、`oauth_identities`、`user_data`、`feedback` | 按 `user_id` 删除（含云端同步快照、反馈内容） |
| `notifications`、`subscriptions` | 按 `user_id` 删除；旧库缺表时忽略 |
| `news_comments` | 匿名化：`user_id=NULL`、`author='已注销用户'`；保留评论正文与楼层上下文 |
| `newsletter_subscriptions`、`email_outbox` | 用注销前读取的已验证邮箱，按邮箱删除订阅偏好与该地址的待发/已发/失败队列记录 |
| `auth_codes` | 按已验证邮箱、用户名（以及小写邮箱）删除验证码摘要记录 |
| `audit_logs` | 历史行中该用户作为 `actor` 的 `actor_user_id`/`actor_username` 匿名化；本次注销写入一条 `actor_user_id=NULL`、`target_id='deleted'` 的审计事件 |

说明：

- 历史 `audit_logs` 行的 `target_id` 可能仍保留被操作对象/账号 ID，用于安全审计追溯；这里只做操作者匿名化，不整行删除。若合同要求彻底清除审计关联，需要先确定审计留存义务后另行迁移。
- 已投递到收件人邮箱的邮件无法从对方收件箱撤回；`email_outbox` 中该地址的记录会在注销事务内删除。
- 管理员/编辑账号不支持自助注销；需走后台停用/移交流程。

## 2. 邮件发件箱保留

- worker 每小时清理一次：`status IN ('sent','failed')` 且 `updated_at` 早于保留期的行。
- 默认保留 **30 天**；环境变量 `EMAIL_OUTBOX_RETENTION_DAYS` 可设 1..3650。
- `pending` / `sending` 行不会被保留期清理；失败/发送中排查见 `EMAIL_OUTBOX.md`。

## 3. 数据库备份与恢复

- 按 `BACKUP_RESTORE.md`，备份脚本默认保留 **14 天**（`-RetentionDays` / `XYCG_BACKUP_RETENTION_DAYS`，默认 14，0 表示不自动清理）。
- 备份是删除前的整库快照：账号注销后，旧备份仍可能在保留期内包含该账号。恢复旧备份会把已注销账号带回，必须先重新执行注销/清理，或在恢复前取得数据主体同意并记录处理。
- 生产恢复演练应覆盖：恢复后核对 `users`/`user_contacts`/`news_comments`/`email_outbox` 中是否仍有已注销用户，并按上表再次清理。

## 4. 登录会话与空闲退出

- 服务端 `SESSION_IDLE_MINUTES` 默认 30 分钟无活动会话失效。
- 前端心跳只在页面可见、已登录、且最近 **2 分钟**内有人工输入/点击/滚动/触摸时才续期；页面可见但长时间无人操作时不再续期，按服务端空闲超时约在最后一次人工操作后 30–33 分钟失效。
- 退出登录会删除该账号在 `sessions` 中的全部会话，而不是只删当前浏览器的一条。
- 切到后台/离开页面会停止续期；回到前台时若会话已过期，`/api/auth/me` 返回 401 并清理本地登录态。

## 5. 本机数据

- 访客与登录账号使用独立 localStorage 作用域（见 `src/lib/personalScope.ts`）；换号或退出时重载内存，不合并访客与账号数据。
- 本机“清空数据”只清当前作用域的本机副本，不删云端；清空后暂停自动同步，直到用户明确点“立即同步”或“从云端恢复”。
- 账号注销成功后会清空当前账号作用域的本机个人数据。
- 删除云端数据需要先完成本人二次验证并携带一次性票据（`x-stepup-ticket`）；即使此前没有云快照，也会写入一条 `deleted=1` 的墓碑版本，阻止首次上传并发或其它设备旧版本自动写入重新创建已删除数据。

## 6. 仍由运营方确认的事项

- 生产环境实际 `SESSION_IDLE_MINUTES`、`EMAIL_OUTBOX_RETENTION_DAYS` 与备份保留天数需要部署清单逐项核对。
- 第三方 AI（DeepSeek）与邮件服务商的合同、处理地域与留存周期属于运营方材料，代码无法替代。
- 若将来新增含用户数据的表，应同步更新 `server/account.cjs` 的注销事务与本表。
