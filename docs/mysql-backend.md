# MySQL 后台接入说明

> 状态：代码已接入并完成本机 MySQL 联调验证（`DB_DRIVER=mysql` 时启用）；默认仍使用 `server/data/news*.json`，不影响当前演示。`mysql2` 已写入 `package.json/package-lock.json`。

## 1. 启用方式

### 1.1 本地

```bash
npm install mysql2 --save

# server/.env.local（不要提交；已被 .gitignore 忽略）
DB_DRIVER=mysql
MYSQL_HOST=127.0.0.1
MYSQL_PORT=3306
MYSQL_USER=xycg
MYSQL_PASSWORD=change-me
MYSQL_DATABASE=xycg_vue
ADMIN_USERNAME=admin
ADMIN_PASSWORD=change-me
SESSION_SECRET=至少32位随机字符串

npm run db:init     # 建库/建表 + 导入新闻快照 + 首次创建管理员
npm run dev         # http://127.0.0.1:5174
# 或生产：npm start（http://127.0.0.1:4173，需先 npm run build）
```

`npm run db:init` 也可不跑：第一次访问 `/api/auth/*` 或 `/api/news*` 时会自动建表、导入快照、按 `ADMIN_PASSWORD` 创建首个管理员。
若账号没有 `CREATE DATABASE` 权限，先手动建库：`CREATE DATABASE xycg_vue CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;`。

### 1.2 生产 / Docker

需要 Node 进程环境变量（不要放前端）：

```yaml
DB_DRIVER: mysql
MYSQL_HOST: mysql
MYSQL_PORT: 3306
MYSQL_USER: xycg
MYSQL_PASSWORD: ...
MYSQL_DATABASE: xycg_vue
ADMIN_USERNAME: admin
ADMIN_PASSWORD: ...
SESSION_SECRET: ...
```

Docker 镜像当前 `npm ci --omit=dev`；安装 `mysql2` 更新 lock 后才会带上驱动。
未配置 `DB_DRIVER=mysql` 时行为与之前完全一致：新闻/评论落 JSON 文件，`/api/auth/*` 返回 503。

## 2. 新增文件

| 文件 | 作用 |
| --- | --- |
| `server/db/schema.sql` | 11 张表：`users`、`sessions`、`news_categories`、`news`、`news_comments`、`user_contacts`、`auth_codes`、`oauth_identities`、`user_data`、`audit_logs`、`feedback` |
| `server/mysql-db.cjs` | 连接池、建库建表、快照导入、管理员初始化、scrypt 密码哈希 |
| `server/auth-mysql.cjs` | 登录/会话/退出、RBAC、同源校验、Cookie |
| `server/user-data.cjs` | 登录用户个人数据云同步（邮箱/QQ/支付宝账号均可）；快照 + 乐观锁版本 + 冲突 409 |
| `server/audit-log.cjs` | 管理员/编辑操作审计日志写入与分页查询（不记录密码、验证码、令牌或用户快照） |
| `server/feedback.cjs` | 公开意见反馈/内容纠错提交，管理员列表、处理与删除；带 IP/用户限流 |
| `server/news-mysql.cjs` | MySQL 版新闻列表/详情/CRUD/分类/评论/浏览量；抓取重载后同步快照 |
| `server/api.cjs` | 路由接入：`/api/auth/*`，DB 启用时 `/api/news*` 走 MySQL |

## 3. 接口行为

| 接口 | 权限 | 说明 |
| --- | --- | --- |
| `POST /api/auth/login` | 公开 | `{username,password}`；成功 `{user}` + `Set-Cookie: xy_admin_sid=...; HttpOnly; SameSite=Lax`，7 天有效 |
| `GET /api/auth/me` | 需登录 | 成功 `{user}`；未登录/过期 401 |
| `POST /api/auth/logout` | 公开 | 删除服务端会话并清 Cookie |
| `GET/PUT/DELETE /api/user-data` | 登录用户（user/editor/admin） | 读取/保存/删除本人个人数据快照（资料、课表、收藏、足迹、GPA、指南进度）；PUT 支持 `baseRevision` 乐观锁，冲突返回 409 与最新云端快照 |
| `GET /api/auth/admin/audit-logs` | 仅 admin | 分页查询审计日志（`limit`、`offset`、`action`、`actor` 过滤） |
| `POST /api/feedback` | 公开（匿名/登录） | 提交反馈/纠错；内容 5-2000 字，IP 与用户限流 |
| `GET/PATCH/DELETE /api/feedback/admin*` | 仅 admin | 反馈列表、处理状态/备注、删除 |
| `GET/PATCH/DELETE /api/news/admin/comments*` | 仅 admin | 评论审核列表、通过/拒绝/待审核、软删除；公开评论只返回 approved 且未删除 |
| `GET /api/news`、`/api/news/:id`、`/api/news/categories`、`/api/news/:id/comments`、`/api/news/:id/views` | 公开 | 与 JSON 版契约一致（列表支持 page/pageSize/q/categoryId/topic/status/sort） |
| `POST/PUT /api/news`、`POST /api/news/categories` | 登录用户（admin/editor） | 新建/修改新闻、新建分类 |
| `DELETE /api/news/:id` | 仅 admin | editor 访问返回 403 |
| `POST /api/news/:id/comments` | 公开 | 评论/回复；`status=approved`，保留审核字段供后续管理端扩展 |
| `POST /api/news/:id/views` | 公开 | 浏览量原子 +1 |
| `PUT /api/news/:id/views` | 登录用户 | 写入真实浏览量（接统计平台用） |
| `/api/news/crawl*`、`/api/news/reload` | 同原逻辑 | 沿用 JSON 抓取器；成功后异步把快照同步进 MySQL，不覆盖本站已有 views/评论 |

安全：

- 密码用 Node 内置 `scrypt` 加盐哈希，不存明文；会话只存 token 的 sha256，Cookie 为 HttpOnly + SameSite=Lax（HTTPS 自动加 Secure）。
- 登录限流：IP 20 次/分、IP+用户名 10 次/分钟；失败返回 401 `{ok:false,error,message}`。
- 写接口校验同源 `Origin/Referer`；未登录 401，角色不足 403；SQL 全部参数化。
- `editor` 可新闻增改/分类；`admin` 额外可删除新闻（后续可按需扩展评论审核/统计权限）。

## 4. 快照与数据初始化

- `server/data/news.json` 的快照导入到 `news_categories`/`news`（`INSERT IGNORE`，已有数据不覆盖）。
- 管理员：表为空且设置了 `ADMIN_PASSWORD` 时创建；`ADMIN_ROLE=editor` 可创建编辑账号；否则只警告不建号。
- 评论与浏览量写 MySQL；新闻抓取器仍写 `server/data/news.json`，抓取成功后同步新增/更新快照字段，**保留本站已有 views 与评论**。
- 评论审核目前默认 `approved`；`news_comments.status` 保留 `pending/approved/rejected`，后续可加后台审核接口。

## 5. 待验证（本机命令执行器恢复后执行）

```bash
npm install mysql2 --save
npm run typecheck && npm run lint && npm test && npm run build
npm run db:init
# 启动后验证：登录 → /api/auth/me → 新建/编辑/删除新闻 → 分类 → 评论 → 浏览量 → 退出
```

## 6. Docker Compose 部署

- `Dockerfile`：三阶段构建；运行阶段 `npm ci --omit=dev` 包含 `mysql2`；启动命令先执行 `node server/mysql-db.cjs` 再启动 `server/index.cjs`。
- `docker-compose.yml`：包含 `mysql:8.0` 与 `web` 两个服务；MySQL 数据落 `mysql-data` 卷，抓取快照目录 `server/data` 落 `news-data` 卷。
- `deploy.env.example`：复制为 `.env` 并改成强密码/强随机 `SESSION_SECRET`、`DS_KEY`。

```bash
cp deploy.env.example .env       # 修改其中的密码、密钥、DS_KEY
docker compose up --build -d
docker compose ps                # 等 mysql healthy、web 启动
curl http://127.0.0.1:8080/api/health
```

生产环境说明：

- 容器内 web 监听 4173，本机映射 8080；正式上线前用 Nginx/负载均衡 + HTTPS 反代到 4173，只开放 80/443。
- 反向代理要透传 `X-Forwarded-Proto https`，SSE 路由 `/api/llm/stream`、`/api/chat/stream` 关闭缓冲。
- `server/.env.local`、根 `.env` 不进镜像（见 `.dockerignore`）；镜像运行配置全部来自 `docker compose` 环境变量。
- 学校官网新闻抓取器写 `server/data/news.json`，已挂 `news-data` 卷；抓取成功后同步进 MySQL。
- 定时抓取在 `server/index.cjs` 的 `onUpdate` 里同时调用 `reloadNewsData()` 与 `syncSnapshotToMysql()`。

## 7. 本机已验证（2026-12-25）

- 本机 MySQL 8 临时实例：`127.0.0.1:3308`，数据目录 `.local/mysql-data`，库 `xycg_vue`，业务账号 `xycg`。
- `npm run db:init` 成功：建 5 张表、导入 69 条新闻/分类、创建管理员 `admin`（本地密码 `admin123`，仅本地演示，上线必须改）。
- `npm run format:check`、`npm run lint`、`npm test`（27 个测试文件 288 项）、`npm run build` 通过。
- 真实 API 联调（生产 `server/index.cjs` 4173 + MySQL）：登录/Cookie/`/api/auth/me`、新闻列表/新建/更新/删除、分类新建、评论/回复、浏览量、退出后 Cookie 失效，20/20 项通过。
- Docker 未安装，本机未实际构建镜像 / 运行 `docker compose up`；Dockerfile / docker-compose 配置需在有 Docker 的机器上再验一次。
