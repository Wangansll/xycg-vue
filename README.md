# 数科云栖校园 · Vue 3 + TypeScript

`xycg-web` 静态站的 Vue 3 / TypeScript 迁移工程，并在迁移后的公共站上新增新闻模块、新闻后台和后台登录入口。原静态站已弃用并删除，公共图片、JSON 数据已复制到 `public/`；小栖 AI 后端也已并入本工程的 `server/`。

更完整的开发说明见 [DEVELOPMENT.md](./DEVELOPMENT.md)。

文档分工：`README.md` 只放运行、部署和契约速查；`DEVELOPMENT.md` 放架构、开发流程、排查和后端接入路线；答辩/评审用的 Word/飞书版从 `DEVELOPMENT.md` 导出，作为只读发布物，不再单独维护一份内容。

## 技术栈

| 层      | 选型                           | 说明                                             |
| ------- | ------------------------------ | ------------------------------------------------ |
| 视图    | Vue 3.5 + `<script setup>` SFC | 公共站与后台统一使用 SFC                         |
| 语言    | TypeScript 6 + `vue-tsc`       | 构建时做类型检查                                 |
| 构建    | Vite 8                         | 开发端口 `5174`                                  |
| 路由    | Vue Router 4                   | history 路由，兼容旧 `#/home` 链接               |
| 状态    | Pinia                          | 新闻、认证、站点数据、UI 状态                    |
| 请求    | Axios                          | 统一实例、Cookie 会话、错误拦截、Mock / 真实分流 |
| 后台 UI | Element Plus                   | **只进入后台路由**，公共站继续使用原有设计系统   |
| AI 服务 | Node `http` + DeepSeek 直连    | 同工程 `server/`，开发/生产都走 `/api/llm/*`     |
| 质量    | ESLint + Prettier + Vitest     | flat config、格式化、纯函数与 store 单测         |

公共站不接入 Element Plus，也不把现有 CSS 重写成 Tailwind。这样保留已经验收过的视觉，同时让后台获得成熟的表格、表单、弹层和反馈组件。

## 运行与检查

```bash
npm install
npm run dev        # 前端 + /api/llm 一体，http://127.0.0.1:5174/home
npm run build      # vue-tsc -b && vite build
npm start          # 生产：dist + /api/llm 同进程，http://127.0.0.1:4173
npm run preview    # Vite preview，同样带 /api/llm
npm run lint
npm run typecheck
npm test
npm run test:watch
npm run format     # Prettier 全量格式化，按需执行
npm run format:check
npm run check      # format:check + lint + test + build
```

`server/.env.local` 放 `DS_KEY`、`DS_BASE`（不要加 `VITE_` 前缀）；开发时由 Vite 插件读取，生产时由 Node 进程读取。该文件已被 `.gitignore` 忽略，不能提交。

当前验证结果：`npm run format:check`、`npm run typecheck`、`npm run lint`、`npm test`、`npm run build` 均通过。

小栖动画默认跟随系统的 `prefers-reduced-motion`；如果系统开了“减少动态”但只想让桌宠动，打开 `/home?xq-motion=force`，用 `/home?xq-motion=auto` 恢复跟随系统。

## 路由与布局

公共站使用 `PublicLayout`，包含 Header、`RouterView`、小栖桌宠和页脚；`App.vue` 只保留根 `RouterView`、全局详情弹层和 Toast。后台使用独立的 `AdminLayout`，不渲染公共 Header、页脚和桌宠。

### 公共站

- `/home` 首页
- `/news` 新闻列表（支持搜索、分类、分页）
- `/news/:id` 新闻详情（多级评论）
- `/xiaoqi/:param?` 小栖问答
- `/food` 美食图鉴 / 转盘
- `/campus` 校园导览
- `/wiki` 校园百科
- `/guide` 办事指南
- `/career` 求职机会
- `/timetable` 课表
- `/service` 校园工具
- `/me` 我的
- `/search` 全站搜索
- `/notfound` 404

### 新闻后台

- `/admin/login` 后台登录
- `/admin/dashboard` 后台概览
- `/admin/news` 新闻管理（服务端分页参数）
- `/admin/news/new` 新建新闻
- `/admin/news/:id/edit` 编辑新闻
- `/admin/categories` 分类管理

后台路由统一带 `meta.layout = 'admin'` 和 `meta.requiresAuth = true`。后台组件懒加载，Element Plus 的样式只进入后台 chunk。

## 目录

```text
src/
  App.vue                       根 RouterView / 全局详情弹层 / Toast
  layouts/PublicLayout.vue      公共站壳层
  config/navigation.ts          主导航与页脚导航配置
  router.ts                     公共路由 + 后台嵌套路由 + 登录守卫
  assets/style.css              原站设计系统、公共页、新闻页样式
  components/
    SiteHeader.vue              公共站 Header / 导航 / 搜索
    SiteFooter.vue              公共页脚
    XiaoQiPet.vue               网页桌宠
    PageHead.vue                公共页面头
    news/CommentNode.vue        递归渲染多级新闻评论
    admin/CategoryTreeNode.vue  递归渲染新闻分类树
  views/
    NewsView.vue                新闻列表 / 搜索 / 分类筛选 / 分页
    NewsDetailView.vue          新闻详情 / 评论提交
    admin/
      AdminLogin.vue            后台登录
      AdminLayout.vue           Element Plus 后台壳层
      AdminDashboard.vue        统计卡片 / 最近更新
      AdminNewsList.vue         新闻表格 / 筛选 / 编辑 / 删除
      AdminNewsEdit.vue         新建 / 编辑表单
      AdminCategories.vue       分类树 / 新建一级或子分类
  api/
    types.ts                    新闻、分类、评论、认证类型
    client.ts                   Axios 实例、Mock / 真实分流、401 事件
    mockNews.ts                 种子数据 + localStorage 持久化
    news.ts                     新闻 API 封装
    auth.ts                     登录 / 当前用户 / 退出
  stores/
    news.ts                     新闻列表与详情状态
    auth.ts                     Cookie 会话状态
  lib/
    newsTree.ts                 分类扁平化、子树 ID、评论计数、新闻过滤
    errors.ts                   统一错误消息提取
    date.ts                     本地日期 YYYY-MM-DD
public/
  data/                         校园 JSON 数据
  img/                          品牌、菜品、服务图标
server/
  api.cjs                       /api/llm/* 路由，开发与生产共用
  llm-direct.cjs                DeepSeek 直连、SSE、看图、联网
  index.cjs                     生产入口：dist + API 同进程
  vite-api.ts                   Vite 开发/preview 中间件
```

## 认证与 API 契约

前端**不把 token 写入 localStorage**。后台采用同源 HttpOnly Cookie 会话，Axios 设置 `withCredentials: true`，页面刷新后通过 `/auth/me` 恢复登录态。

后端需要实现：

| 方法   | 路径               | 用途                                        |
| ------ | ------------------ | ------------------------------------------- |
| `POST` | `/api/auth/login`  | 校验账号密码，设置 HttpOnly + Secure Cookie |
| `GET`  | `/api/auth/me`     | 返回当前用户；未登录返回 401                |
| `POST` | `/api/auth/logout` | 清除会话 Cookie                             |

登录响应：

```json
{
  "user": {
    "id": "u-1",
    "username": "admin",
    "name": "管理员",
    "role": "admin"
  }
}
```

新闻 API：

| 方法     | 路径                     | 用途                                                           |
| -------- | ------------------------ | -------------------------------------------------------------- |
| `GET`    | `/api/news`              | 新闻列表，支持 `page`、`pageSize`、`q`、`categoryId`、`status` |
| `GET`    | `/api/news/:id`          | 新闻详情                                                       |
| `POST`   | `/api/news`              | 新建新闻                                                       |
| `PUT`    | `/api/news/:id`          | 更新新闻                                                       |
| `DELETE` | `/api/news/:id`          | 删除新闻                                                       |
| `GET`    | `/api/news/categories`   | 分类树                                                         |
| `POST`   | `/api/news/categories`   | 新建分类（可带 `parentId`）                                    |
| `POST`   | `/api/news/:id/comments` | 提交评论（可带 `parentId`）                                    |

列表响应为 `{ items, total, page, pageSize }`；分类为嵌套 `children` 的树；新闻状态为 `published | draft`。

新闻数据源：`src/api/newsSeed.ts` 与 `server/data/news.json` 保存同一份学校官网公开新闻快照（来源 `https://www.gxxshxy.edu.cn/`），每条保留官网发布时间和原文链接，不预置演示评论。开发环境 `VITE_USE_MOCK=true` 时读种子；生产环境由 `server/news.cjs` 提供上述接口。后续接 MySQL 时，只需替换该文件里的实现，前端类型和页面不用改。

浏览量、评论和定时抓取的接口约定见 [`docs/news-api.md`](docs/news-api.md)。

## Mock 与生产环境

开发环境读取 `.env.development`，默认：

```bash
VITE_USE_MOCK=true
VITE_API_BASE=/api
VITE_LLM_BASE=/api
VITE_DEMO_ADMIN_USER=admin
VITE_DEMO_ADMIN_PASSWORD=admin123
```

开发 Mock 登录账号为 `admin / admin123`（密码取自 `.env.development` 的 `VITE_DEMO_ADMIN_PASSWORD`），仅用于本机演示。Mock 账号只保存在内存里：不往 localStorage / sessionStorage 写任何账号或密码，刷新页面后注册的演示账号即失效（`admin` 仍可用）。

生产构建必须使用真实接口：

```bash
VITE_USE_MOCK=false
VITE_API_BASE=/api
VITE_LLM_BASE=/api
```

`src/api/client.ts` 中的 `USE_MOCK` 只在 `import.meta.env.DEV` 且显式设置 `VITE_USE_MOCK=true` 时开启。`vite.config.ts` 还会在 `mode === 'production'` 且 `VITE_USE_MOCK=true` 时直接拒绝构建，避免把演示数据带到线上。

## 部署

### Docker

```bash
DS_KEY=sk-... docker compose up --build
# http://localhost:8080
```

镜像运行 `node server/index.cjs`，同一进程托管 `dist/` 和 `/api/llm/*`，不再需要单独的 5173 服务。`DS_KEY` 通过环境变量注入；不要把 `server/.env.local` 打进镜像。

### 手动部署

```bash
npm ci
npm run build
DS_KEY=sk-... npm start
# http://127.0.0.1:4173
```

如果前面还要放 nginx，把整站反代到 `http://127.0.0.1:4173` 即可；只把 `dist/` 交给 nginx 时，必须另起 Node 服务并反代 `/api/`，否则小栖仍会 404。`nginx.conf` 仅保留作可选静态部署示例。

## MySQL 后台（可选启用）

`DB_DRIVER=mysql` 时启用真实登录与 MySQL 存储：`users`、`sessions`、`news_categories`、`news`、`news_comments`；未启用时继续用 `server/data/news*.json`（默认保持原行为）。详细配置、接口权限与迁移步骤见 [`docs/mysql-backend.md`](docs/mysql-backend.md)。

驱动已写入 `package.json/package-lock.json`；新环境首次仍执行：

```bash
npm install mysql2 --save
# server/.env.local 配 DB_DRIVER=mysql、MYSQL_*、ADMIN_USERNAME、ADMIN_PASSWORD、SESSION_SECRET
npm run db:init     # 建库建表 + 导入新闻快照 + 创建首个管理员
```

## 当前边界

- **MySQL 后端已完成本机联调（2026-12-25）**：本机 MySQL 8 临时实例（3308）、`npm run db:init`、`npm run check`、生产模式 4173 接口 20 项验证均通过；Docker 未安装，镜像/compose 尚未在本机实测。启用方式见 [`docs/mysql-backend.md`](docs/mysql-backend.md)。
- **启用 MySQL 后**：后台登录、HttpOnly Cookie 会话、角色权限（admin/editor）、新闻/分类/评论/浏览量的接口鉴权由后端执行；默认 JSON 模式下 `/api/auth/*` 返回 503，仅开发 Mock 登录可用。
- **新闻列表已按 `page/pageSize` 请求**，但后台概览和分类计数仍依赖一次拉取较多数据；真实数据量上来后应增加统计接口。
- **测试只有纯函数和 store 单测，没有组件测试和端到端测试**；CI 已建立，后续补 Playwright。
- 小栖 AI 已内置在 `server/`，开发走 Vite 中间件、生产走 Node 同源服务；MySQL 后台已接入代码，按 `docs/mysql-backend.md` 启用。

## 后续接后端

1. 建 MySQL 表：`users`、`news_categories`、`news`、`news_comments`，评论用 `parent_id` 自关联。
2. 用 Node + Express/Fastify 实现认证与新闻 API，设置 HttpOnly Cookie、CSRF 防护和角色校验。
3. 保留 `VITE_USE_MOCK` 作为本地演示开关；真实环境设置 `VITE_USE_MOCK=false`。
4. 增加统计接口、图片上传、审计日志和错误监控。
5. 补组件测试、Playwright E2E 和部署流水线。
