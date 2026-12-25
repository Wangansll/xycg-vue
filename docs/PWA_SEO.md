# PWA、移动端体验与 SEO 基础建设

> 站点：**数科云栖校园**（<https://xycg.online>），个人整理的校园信息与工具站，**非学校官方站点**。
> 本轮只做 PWA / 移动端基础体验 / SEO 基础建设，不改路由、页面业务逻辑、服务端与依赖。

## 1. 改动清单

| 文件 | 类型 | 说明 |
| --- | --- | --- |
| `public/manifest.webmanifest` | 新增 | Web App Manifest：`start_url: /home`、`scope: /`、`display: standalone`、品牌色与 192/512 图标，另含 3 个真实公开路由的快捷方式 |
| `public/sw.js` | 新增 | Service Worker：公开静态壳预缓存、导航 network-first、静态资源 cache-first / SWR、私有路径完全绕过 |
| `public/offline.html` | 新增 | 纯静态中文离线页（内联 CSS，无外部依赖），带「返回首页」「重新加载」按钮 |
| `public/robots.txt` | 新增 | 允许公开页面，禁止 `/api`、`/admin`、`/me`、登录注册等私有路径；指向 sitemap |
| `public/sitemap.xml` | 新增 | 14 个真实公开路由（见 §5.3），`lastmod` 均为 `2026-12-26`（不晚于当前日期） |
| `public/icon-192.png`、`public/icon-512.png` | 新增 | 由现有 `public/img/brand-mark.png` 生成的 192×192 / 512×512 不透明 RGB PNG，用于 `purpose: "any"`（图标、apple-touch-icon） |
| `public/icon-maskable-512.png` | 新增 | 512×512 不透明 PNG：品牌深蓝渐变底（`#173f7a → #245a9e`）+ 白色圆角卡片，图形位于 Android maskable 80% 安全圈内，用于 `purpose: "maskable"` |
| `index.html` | 修改 | `viewport-fit=cover`、SEO/OG/Twitter/JSON-LD、manifest 与 apple-touch-icon、移动端 Web App meta、安全区兜底小样式；保留原有标题、描述、favicon、hash 兼容脚本 |
| `src/lib/pwa.ts` | 新增 | `registerServiceWorker()`：仅生产注册、iframe/开发/Vitest 跳过、更新接管与最多一次刷新、首次安装后的离线预热消息 |
| `src/main.ts` | 修改 | 导入并在 `app.mount('#app')` 之后调用一次 `registerServiceWorker()` |
| `docs/PWA_SEO.md` | 新增 | 本文档 |

**未改**：`src/router.ts`、`src/views/**`、`server/**`、`package.json`、`vite.config.ts`、`src/assets/style.css`、`src/components/SiteFooter.vue`。本轮采用「纯静态 `public/sw.js` + 运行时预热」，不需要 Vite PWA 插件或构建期注入，因此没有动 `vite.config.ts`。

图标生成方式：用 Pillow 从现有 `public/img/brand-mark.png`（480×480 RGBA，主体区域 480×405）生成，未引入新素材；`icon-*.png` 均为真实文件。

## 2. Manifest 与图标

`public/manifest.webmanifest` 关键字段：

| 字段 | 值 | 说明 |
| --- | --- | --- |
| `id` | `/home` | 应用标识，与 `start_url` 一致 |
| `name` / `short_name` | `数科云栖校园 · 校园信息与工具站` / `数科云栖` | 与站点标题、品牌一致 |
| `start_url` | `/home` | 启动后直接进首页（`/` 本身会被路由重定向到 `/home`） |
| `scope` | `/` | 覆盖全站公开路由；私有路径由 SW 单独绕过 |
| `display` | `standalone` | 可安装的独立窗口体验 |
| `theme_color` | `#173f7a` | 对应 `src/assets/style.css` 的 `--blue` |
| `background_color` | `#f1ebdd` | 对应 `--bg`（启动画面底色） |
| `lang` / `dir` | `zh-CN` / `ltr` | |
| `orientation` | `any` | 不锁方向，沿用站点响应式布局 |

图标（全部真实 PNG，已验证字节头与宽高）：

| 文件 | 尺寸 / 模式 | `purpose` | 说明 |
| --- | --- | --- | --- |
| `icon-192.png` | 192×192 / RGB | `any` | 近白底 `#fdfefe` + 品牌图形，图形宽度占 75% |
| `icon-512.png` | 512×512 / RGB | `any` | 同上，高清版；同时用作 OG/Twitter 分享图 |
| `icon-maskable-512.png` | 512×512 / RGB | `maskable` | 深蓝渐变底 + 白色圆角卡片（卡片宽 304px，即 59.4%），主体最远像素离中心约 199px，小于 512×0.4=204.8px 安全圈 |

快捷方式（`shortcuts`，都指向真实公开路由且在 `scope` 内）：

- 小栖问答 → `/xiaoqi`
- 我的课表 → `/timetable`
- 美食鉴赏 → `/food`

安装条件：站点为 HTTPS（`https://xycg.online`），满足 manifest、192/512 图标、`standalone` 与生产 Service Worker 后，Chrome/Edge 地址栏会出现安装入口；本地 `http://localhost:<port>` 也被视为安全上下文，可用来验收安装（开发服务器不注册 SW，需构建后验证）。

## 3. Service Worker 策略与隐私边界

### 3.1 注册条件与时机

- `src/main.ts` 在 `app.mount('#app')` 之后调用一次 `void registerServiceWorker()`；注册是异步的，不阻塞首屏。
- 仅生产注册：`!import.meta.env.PROD && import.meta.env.MODE !== 'production'` 时直接返回 `null`。
  - 正常环境 `vite build` 的 `import.meta.env.PROD === true`；
  - **注意**：有的构建机 shell 预设了 `NODE_ENV=development`（本轮临时命令接口即如此），这会让 `vite build` 时 `import.meta.env.PROD` 变成 `false`，但 `import.meta.env.MODE` 仍是 `'production'`；因此用 MODE 兜底，保证这类构建仍会注册 SW。
  - `vite` 开发服务器默认 `mode=development`、Vitest 为 `mode=test`，均不注册。
- `typeof window === 'undefined' || typeof navigator === 'undefined'` 时返回 `null`（SSR / Node / Vitest 下导入不报错）。
- `window.self !== window.top`（iframe 内）不注册。
- 浏览器不支持 `navigator.serviceWorker`（非安全上下文等）不注册。
- 注册失败只 `console.warn`，不向页面抛错；`scope: '/'`，`updateViaCache: 'none'`。

### 3.2 缓存命名与内容

`public/sw.js` 顶部 `VERSION = 'v1'`，派生两个缓存：

| 缓存 | 内容 |
| --- | --- |
| `xycg-shell-v1` | `/index.html`（公开静态壳）、`/offline.html`、访问过的公开路由标记 `/__xycg_visited__/<route>`（仅路径名，不含 query） |
| `xycg-assets-v1` | `/assets/*`（带内容哈希的入口 + 路由分包 + 样式）、`/data/*.json` 公开快照、manifest、三个图标、`/img/brand-mark.png`、访问时加载的公开图片等 |

`install` 时预缓存：

1. `/offline.html`（进 shell cache）；
2. `/manifest.webmanifest`、`/icon-192.png`、`/icon-512.png`、`/icon-maskable-512.png`、`/img/brand-mark.png`（进 asset cache）；
3. 拉取 `/index.html`（`cache: 'no-store'`），解析其中 `src|href="/assets/..."` 的入口资源并一并缓存（保证拿到 HTML 壳时入口 JS/CSS 齐全）。

`activate` 时：删除所有以 `xycg-` 开头、但不属于当前 `SHELL_CACHE` / `ASSET_CACHE` 的旧缓存；然后 `self.clients.claim()`。不会动其他名字的缓存，也不会缓存任何 API 响应。

### 3.3 请求分发

| 条件 | 处理 |
| --- | --- |
| 非 GET、跨域请求、无法解析 URL | 不拦截（`return`，由浏览器直接走网络） |
| 带 `Range` 或 `Authorization` 请求头；`destination` 为 `video`/`audio` | 不拦截（媒体分片、大视频不写入 Cache Storage） |
| `/api`、`/admin`、`/me`、`/login`、`/register`、`/forgot-password`、`/gxmzdxxshxy_jsxsd`（前缀或包含 `/login`、`/admin`、`/api/`），大小写不敏感 | **直接走网络**：不读缓存、不写缓存、不做离线回退 |
| 顶层公开导航（`mode === 'navigate'` 且路径无扩展名，或 `/index.html`） | **network-first**：成功且是 200 同源 basic HTML 时，把响应写入固定键 `/index.html` 并记录访问过的路由；网络异常时见 §3.5 离线回退 |
| `/assets/*` | **cache-first**：命中即返回；未命中请求网络，200 同源 basic 响应才写缓存 |
| `/data/*.json` | **network-first**：在线拿最新公开快照并写入缓存；离线/网络失败回退缓存 |
| 其他同源公开 GET（`/img/*`、`/news/*`、`/campus-map/*` 等） | **stale-while-revalidate**：有缓存先返回旧值并后台刷新；无缓存等网络；只缓存 200 同源 basic、非重定向响应 |
| `/sw.js`、`/offline.html`、iframe 内 `.html`（如 `/campus-map/index.html`） | `/sw.js` 与 `/offline.html` 不拦截；iframe 的 `.html` 不当作 SPA 壳，按普通静态资源策略处理，避免覆盖 `/index.html` |

`isCacheableResponse()` 统一要求：`response.ok && status === 200 && type === 'basic' && !redirected`。**错误页、404/500、重定向、跨域/opaque 响应一律不缓存**；网络失败时也不会用非 OK 缓存覆盖已有缓存。

### 3.4 隐私边界（绝不缓存）

- 所有 `/api/*`（包括 `/api/auth/*`、`/api/user-data`、`/api/feedback`、`/api/chat*` 等）——直接走网络，不读不写。
- `/admin` 及 `/admin/*`（含 `/admin/login`）、`/login`、`/register`、`/forgot-password`、`/me` 及其子路径——直接走网络，不读不写、不做离线壳回退。
- 教务代理 `/gxmzdxxshxy_jsxsd/*`（同源反代第三方教务，可能带 Cookie 内容）——直接走网络。
- 跨域请求、`Authorization` 请求头、`Range` 请求——不拦截。
- 不做任何 API 响应预缓存；Service Worker 的 `CACHE_URLS` 预热消息也会再次过滤：只接受 `/assets/`、`/data/`、`/img/`、`/campus-map/`、`/news/`、`/media/`、`/fonts/` 前缀的同源 URL，且先经过 `isPrivatePath()`。
- 访问路由标记只记录公开路由的 **pathname**（小写、去尾斜杠），不记录 query、不记录私有路径；用于离线时判断某路由是否访问过。
- 管理后台的构建分包（`/assets/Admin*.js`）是公开静态代码；访问后台页面时可能进入 asset 缓存，但**后台 HTML、接口响应和登录态数据不会进入缓存**。

### 3.5 离线回退流程

1. 在线导航成功 → 新 HTML 写入 `/index.html`，并记录该路由已访问。
2. 离线导航失败时：
   - 若存在缓存 `/index.html`，它的入口 `/assets/*` 全部在 asset 缓存中，**且当前路由是访问过的公开路由** → 返回缓存 SPA 壳（当前 `index.html` 引用的 hashed JS/CSS 已在预缓存中，访问过的路由分包由运行时缓存覆盖）；
   - 否则 → 返回缓存的 `/offline.html`（中文离线页）；
   - `/offline.html` 也不存在（例如断网时首次安装）→ 返回 SW 内置的 503 中文兜底页。
3. 离线访问 `/admin`、`/me`、`/login` 等私有路径：由于不拦截，浏览器直接报网络错误（不会返回缓存壳或离线页）；离线调用 `/api/*` 同样失败。
4. `offline.html` 的「返回首页」指向 `/home`：若 `/home` 访问过且壳完整，会回到缓存 SPA；否则仍停留在离线页。

**首次安装的离线预热**：首次访问时页面不受旧 SW 控制，`install` 只能预缓存入口资源。SW 通过 `clients.claim()` 接管当前页后（`controllerchange`），`src/lib/pwa.ts` 会把本次已加载的公开静态资源（`performance.getEntriesByType('resource')`，最多 80 条）和当前公开路由 `postMessage({ type: 'CACHE_URLS', ... })` 给 SW，由 SW 再次过滤、补缓存。这样首次访问后（例如打开过 `/home`），断网重开也能得到可用的 `/home`；仅访问过 `/home` 时离线打开未访问过的 `/timetable` 会得到离线页而不是白屏。

**更新流程**：页面加载时已有旧 SW，且检测到新版本（`updatefound` 后新 worker 进入 `installed`，或注册时已有 `registration.waiting`）→ 页面发送 `{ type: 'SKIP_WAITING' }` → 新 SW `skipWaiting()` 并 `activate`（清旧缓存 + `clients.claim()`）→ 旧页面收到 `controllerchange` 后 `window.location.reload()` **一次**（有 `reloading` 标志防重复）。首次安装（页面加载时没有 controller）不会触发这次刷新。HTML 始终 network-first，因此即使用户长时间不刷新，下一次导航也能拿到新版本引用的新 hashed 资源，不会长期卡在旧版静态资源上。

### 3.6 已知限制

- 离线只覆盖「访问过的公开路由 + 已加载并缓存的公开静态资源」；从未访问过的路由离线打开会进入 `offline.html`。离线时不支持需要接口的功能（小栖问答、课表 OCR、云同步、登录、后台等），它们会按各自原有逻辑报错/降级。
- `/data/*.json` 离线时使用最后一次成功缓存的公开快照；在线始终优先网络（保持数据新鲜度）。
- 音视频（`video`/`audio`、带 `Range` 的请求）不缓存，离线时宣传片视频不可播放（海报图若已加载会命中缓存）。
- 缓存占用受浏览器配额与淘汰策略影响（Chrome 在存储压力下可能清理 Cache Storage）；无痕/隐私窗口关闭后不保留。
- 依赖浏览器的 Service Worker 支持（现代 Chrome/Edge/Firefox/Safari 均支持）；本站只在 HTTPS 或 `localhost` 注册。
- 页面内 `history.pushState` 的 SPA 跳转不经过网络，不会更新访问路由标记；只有整页导航/刷新会。首次访问路由由预热消息补记。

## 4. 如何更新缓存版本

1. 修改了 `public/sw.js` 的预缓存列表、缓存结构或策略时，把顶部的 `const VERSION = 'v1'` 递增为 `'v2'`（缓存名随之变为 `xycg-shell-v2` / `xycg-assets-v2`）。
2. 重新 `npm run build` 并部署整个 `dist/`。浏览器检查到 `/sw.js` 字节变化后安装新 SW；新 SW 进入 `installed`，旧页面里的 `pwa.ts` 会发 `SKIP_WAITING`，新 SW 接管、删除旧 `v1` 缓存并刷新页面一次。
3. 如果希望用户下次打开才更新，也可以不递增 `VERSION`（HTML 仍 network-first，会拿到新资源）；但**修改了预缓存内容/结构时建议一定递增**，这样 `activate` 才会清理旧缓存条目。
4. 不要给 `/sw.js`、`/index.html`、`/manifest.webmanifest` 设置长期强缓存（当前 Node server 对非 hashed 文件统一 `cache-control: no-cache`，满足要求）；也不要移动或重命名 `/sw.js`，否则旧版本无法自动更新、新 SW 的 scope 也会变化。
5. 改完先运行 `node --check public/sw.js`、`npm run build`、`npm run lint`、`npm run test`，再按 §8 做离线/更新验证。

## 5. SEO 清单

### 5.1 `index.html` 已补充的 meta / link

| 类别 | 内容 |
| --- | --- |
| 基础 | `<title>数科云栖校园 · 校园信息与工具站</title>`；`description` 明确「个人整理…（非学校官方）」；`keywords`（品牌 + 小栖 AI + 主要栏目/工具，不堆砌）；`author`；`robots: index,follow`；`application-name` |
| 移动 / PWA | `viewport: width=device-width,initial-scale=1,viewport-fit=cover`；`theme-color: #173F7A`；`mobile-web-app-capable: yes`；`apple-mobile-web-app-capable: yes`；`apple-mobile-web-app-title: 数科云栖`；`apple-mobile-web-app-status-bar-style: default`；`<link rel="manifest" href="/manifest.webmanifest">`；`apple-touch-icon` 指向不透明 `icon-192.png`（192×192） |
| canonical | `<link rel="canonical" href="https://xycg.online/">` |
| Open Graph | `og:type=website`、`og:site_name=数科云栖校园`、`og:title`、`og:description`、`og:url=https://xycg.online/`、`og:locale=zh_CN`、`og:image=https://xycg.online/icon-512.png`（含 512×512 尺寸、`image:alt`） |
| Twitter Card | `twitter:card=summary`（方图配 `summary` 更合适）、`twitter:title`、`twitter:description`、`twitter:image`、`twitter:image:alt` |
| 图标 | 原有 `<link rel="icon" href="/img/brand-mark.png">` 保留；apple-touch-icon 改为不透明 192 图标（避免 iOS 透明背景变黑） |

### 5.2 JSON-LD

`<script type="application/ld+json">` 只描述真实站点信息：

- `WebSite`：`name=数科云栖校园`、`alternateName=数科云栖`、`url=https://xycg.online/`、`inLanguage=zh-CN`、`description=个人整理的校园信息与工具站，非学校官方站点。`；`publisher` 指向本站 `Organization`；`potentialAction` 为 `SearchAction`，指向真实可用的 `https://xycg.online/search?q={search_term_string}`。
- `Organization`：仅 `name`、`url`、`description`（注明非学校官方）、`logo`（`icon-512.png`）。
- 没有写地址、电话、邮箱、备案号、办学资质或任何学校官方身份/联系方式；未虚构评分、评论或组织成员。

### 5.3 `robots.txt` 与 `sitemap.xml`

`robots.txt`：

- `User-agent: *`、`Allow: /`
- `Disallow: /api`、`/admin`、`/me`、`/login`、`/register`、`/forgot-password`、`/gxmzdxxshxy_jsxsd`、`/offline.html`
- `Sitemap: https://xycg.online/sitemap.xml`

`/me` 采用前缀匹配，会同时挡住以 `/me` 开头的路径（包含 `/media/...` 图片/视频目录）——这是为了严格满足「禁止 `/me`」；公开新闻封面 `/news/covers/`、站点图片 `/img/` 不受影响。如果后续希望图片可被抓取，可改为 `Disallow: /me$` + `Disallow: /me/`（Google/Bing 支持 `$`），或把媒体目录改名。

`sitemap.xml`（14 条，`lastmod` 均为 `2026-12-26`）：

- `/home`、`/xiaoqi`、`/campus`、`/asean`、`/geely`、`/career/coach`、`/timetable`、`/food`、`/gpa`、`/service`、`/web`、`/feedback`、`/privacy`、`/terms`
- 按要求至少包含 `/home`、`/campus`、`/food`、`/geely`、`/timetable`、`/gpa`、`/service`、`/web`、`/feedback`、`/privacy`、`/terms`，并补充了真实公开的 `/xiaoqi`、`/asean`、`/career/coach`。
- **不包含**：`/admin*`、`/me`、`/login`、`/register`、`/forgot-password`、`/search`（查询结果页，SEO 价值低，可选且本次未列入）、纯重定向路由（`/`、`/news`、`/wiki`、`/guide`、`/career`、`/eat`）、动态详情 `/news/:id`（未在构建期枚举，避免写入不存在或无意义的 URL）。

### 5.4 SPA 的 SEO 限制与后续建议

- 当前是 Vue 3 + Vite SPA（Node 服务器对无扩展名路径统一回退 `index.html`）：所有公开路由共用同一份 `<title>`、`description`、`canonical` 与 OG 信息；`src/App.vue` 只在客户端更新 `document.title`。按任务要求本轮写入静态 `canonical=https://xycg.online/`，没有改 `App.vue`/路由来按路由切换 meta。
- 因此百度/必应/Google 是否能索引到各路由的独立摘要取决于爬虫执行 JS 的能力；**若后续需要稳定的分路由 SEO，建议接入预渲染（如 `vite-ssg`）或 SSR/边缘渲染**，并在路由层用 `@unhead/vue` 等为每个公开路由输出独立的 title/description/canonical/OG。
- `og:image` 当前复用 512×512 图标（方形、`twitter:card=summary`）；后续可补一张 1200×630 的 PNG/JPG 作为 `og:image` 并改用 `summary_large_image`。
- 新闻详情 `/news/:id` 可考虑在预渲染后补 `NewsArticle` 结构化数据；当前未在构建期生成静态详情页。
- 上线后可在 Google Search Console / Bing Webmaster Tools 提交 `sitemap.xml`，并检查 robots 抓取测试；`robots.txt` 中的路径与 `sitemap.xml` 已互相一致。

## 6. 移动端体验

- `index.html` 的 viewport 已加 `viewport-fit=cover`；已加 `mobile-web-app-capable`、`apple-mobile-web-app-*`、`theme-color`、`apple-touch-icon` 与 manifest。
- `index.html` 内联了一小段安全区兜底样式（用更高优先级选择器，避免被 Vite 注入的主样式覆盖）：
  - `html body { padding-left/right: env(safe-area-inset-left/right, 0px) }`
  - `header.hdr { padding-top: env(safe-area-inset-top, 0px) }`（刘海屏横屏/状态栏覆盖时顶栏内容不被遮挡，顶栏底色随 padding 一起覆盖）
  - `footer.ftr { padding-bottom: calc(26px + env(safe-area-inset-bottom, 0px)) }`（底部 Home 指示条不压住页脚）
  - 桌面与非刘海设备 `env()` 取 `0px`，不会改变现有布局；未改现有 CSS 文件与断点（`src/assets/style.css` 中原有 980px / 640px 断点保持不变）。
- 离线页 `public/offline.html` 自带 `viewport-fit=cover` 与安全区 `max()` padding，居中卡片布局，小屏（≤420px）按钮自适应占满一行。
- 移动端验证见 §8（无头 Edge 移动视口实测）；**未在真实 iOS Safari / Android Chrome 设备上人工走查**，刘海屏 `env()` 效果、软键盘遮挡与 iOS 安装后的独立窗口行为需要真机确认。
- 未新增“安装应用”按钮 / “离线状态”toast（`SiteFooter.vue` 未改）；如需引导安装，可在页脚或顶栏用 `beforeinstallprompt` 做非侵入式入口；iOS Safari 无该事件，需要手动提示「分享 → 添加到主屏幕」。

## 7. 部署注意

1. **构建产物**：`vite build` 会把 `public/*` 复制到 `dist/` 根目录。本次构建后的 `dist/` 已确认包含：
   `manifest.webmanifest`、`sw.js`、`robots.txt`、`sitemap.xml`、`offline.html`、`icon-192.png`、`icon-512.png`、`icon-maskable-512.png`；`dist/index.html` 含新增 meta 且注入了 hashed 入口资源。
2. **服务端 MIME（建议在部署时一并修复，本轮受写范围限制未改 `server/index.cjs`）**：当前 `server/index.cjs` 的 `MIME` 映射没有 `.webmanifest` / `.xml` / `.txt`，这些文件会以 `application/octet-stream` 返回。浏览器通常仍能解析 manifest，但不符合规范/最佳实践，部分工具与爬虫可能给出警告。建议在该文件的 `MIME` 表补上：
   ```js
   '.webmanifest': 'application/manifest+json; charset=utf-8',
   '.xml': 'application/xml; charset=utf-8',
   '.txt': 'text/plain; charset=utf-8',
   ```
   `.js`（`sw.js`）已有 `application/javascript; charset=utf-8`，`.html`、`.png` 也已覆盖，无需改。
3. **缓存头**：`server/index.cjs` 的 `sendFile()` 对 hashed 文件发 `public, max-age=31536000, immutable`，对非 hashed 文件（`index.html`、`sw.js`、`manifest.webmanifest`、`robots.txt`、`sitemap.xml`、`offline.html`、图标）发 `no-cache`——这符合本方案要求。若前面有 Nginx/CDN，请保持 `/sw.js`、`/index.html`、`/manifest.webmanifest` 不长缓存（或直接不缓存），并确保 `sw.js` 每次可重新验证；否则 SW 更新会延迟。
4. **HTTPS**：Service Worker 只能在安全上下文注册；`https://xycg.online` 已满足。不要通过 HTTP 提供生产站点（否则不会注册 SW，PWA 不可安装）。
5. **SPA 回退**：公开路由（如 `/home`、`/campus`）需要静态服务器回退到 `dist/index.html`；Node 服务器已实现，Nginx 需配置 `try_files $uri $uri/ /index.html;`（不要对 `/api`、`/gxmzdxxshxy_jsxsd` 与带扩展名的缺失静态文件回退）。`/api` 仍由原 Node 服务处理。
6. **上传/发布**：把 `dist/` 中新增的根级文件一并发布（有些部署脚本只同步 `assets/` 与 `index.html`，需确认）；若走 Docker，按现有 `Dockerfile` 重新构建镜像即可。发布后旧用户浏览器里的 `sw.js` 会自动检查更新；部署期间无需手动清 CDN。
7. **上线后验证**（root 部署后执行）：
   - `GET https://xycg.online/manifest.webmanifest` → 200，内容为 JSON，`start_url=/home`，图标 URL 可访问 200；
   - `GET https://xycg.online/sw.js` → 200，`application/javascript`，内容带当前 `VERSION`；
   - `GET https://xycg.online/robots.txt`、`/sitemap.xml` → 200；`sitemap.xml` 为合法 XML；
   - 首页 HTML 源码包含 `viewport-fit=cover`、canonical、manifest、OG/Twitter、JSON-LD；
   - Chrome DevTools → Application → Manifest 可安装（无错误），Service Workers 状态 activated and running；Network 离线后刷新 `/home` 可用、访问 `/me` 失败、`/api` 不返回缓存内容。
8. 未部署前线上没有这些新文件，属正常；不要用 `vite dev` 验证 PWA 注册（开发环境按设计不注册）。

## 8. 验证记录

以下命令均在 `xycg-vue-home-lab` 目录执行（2026-12-26）：

| 检查 | 结果 |
| --- | --- |
| `node --check public/sw.js` | 通过 |
| `npx prettier --check src/lib/pwa.ts src/main.ts` | 通过（All matched files use Prettier code style） |
| `npm run lint` | 通过（0 error / 0 warning 输出） |
| `npm run test` | 通过：27 个测试文件、288 个测试用例全部通过（Vitest 5.1.2，约 0.93s） |
| `npm run build` | 通过：`vue-tsc -b && vite build`，1969 modules transformed，约 1.1s；`dist/index.html 5.38 kB`；主入口 `index-vSaZIVZA.js 627.51 kB (gzip 237.87 kB)`；仅剩原有的「chunk 超过 500 kB」提示，非本次引入 |
| `dist/` 新增文件 | 已确认存在 manifest、sw、robots、sitemap、offline、icon-192、icon-512、icon-maskable-512 |
| 生产构建主包 | 已确认包含 `navigator.serviceWorker.register('/sw.js')` 与 `CACHE_URLS` / `SKIP_WAITING` 逻辑（首次构建因构建机预设 `NODE_ENV=development` 导致 `import.meta.env.PROD` 被替换为 false、整段被摇树，已改为 `PROD || MODE==='production'` 并重新构建验证） |

### 8.1 构建产物 + 本地静态服务器的浏览器实测

> 说明：使用项目 `devDependencies` 中的 `playwright-core` + 系统 Microsoft Edge 159（无头模式）完成，不新增测试文件；测试用临时 Node HTTP 服务器按生产 `server/index.cjs` 的静态回退/缓存头规则托管 `dist/`，其中 `/api/*`、`/login`、`/me`、`/admin*` 响应里注入私有标记字符串，用于检测是否被误缓存。

**PWA / 离线 / 更新（Edge 159 无头，生产构建 `dist/`，全部通过）**

| 测试 | 实测结果 |
| --- | --- |
| 生产构建注册并接管 | `/home` 加载后 `navigator.serviceWorker.controller` 存在；SW 状态 `activated` |
| 首屏后 Cache Storage | `xycg-shell-v1` 3 条：`/offline.html`、`/index.html`、访问标记 `/__xycg_visited__/home`；`xycg-assets-v1` 51 条：入口 JS/CSS（`index-vSaZIVZA.js`、`index-uMw9RiHz.css`）、`HomeView-*.js`、`/data/*.json`、manifest、3 个图标、`/img/brand-mark.png`、已加载菜品图片等 |
| 私有数据不入缓存 | 在线访问 `/api/auth/providers`、`/api/health`、`/gxmzdxxshxy_jsxsd/probe`，并整页访问 `/login`、`/me`、`/admin/login`、`/admin`、`/register`、`/forgot-password` 后，遍历所有缓存条目：无私有路径 URL、无私有路由访问标记、无任何响应体包含测试服务器注入的私有标记字符串（标记只出现在网络响应里） |
| 离线重载已访问的 `/home` | 正常渲染：`header .brand` 显示「数科云栖」、`#app` 文本约 925 字符、7 个主导航项；公开数据来自缓存快照（页面显示「113 条校内资料、18 条办事流程、163 家商户、20 个校企岗位」） |
| 离线访问未访问过的 `/timetable` | 返回 `offline.html`：title「暂时离线 · 数科云栖校园」、h1「网络暂时不可用」、`返回首页` 链接 `/home`、无 SPA 页头；点击「返回首页」可回到缓存的 `/home`（不白屏） |
| 离线访问 `/me` | 浏览器报 `net::ERR_INTERNET_DISCONNECTED`，没有返回缓存壳或离线页（私有路径完全放行给网络） |
| 离线 `fetch('/api/health')` | `fetch` 直接 reject（TypeError），没有从缓存返回 |
| 版本更新 v1 → v2 | 测试服务器把 `sw.js` 中 `VERSION` 替换为 `v2` 后，页面调用 `registration.update()`：新 SW 自动接管并 `activated`，页面自动 `reload` 一次（`reloaded=true`），缓存仅剩 `xycg-shell-v2` / `xycg-assets-v2`（旧的 v1 两个缓存已删除），页面仍正常显示「数科云栖」 |
| 全流程未捕获异常 | `pageerror` 数量为 0 |

**移动视口冒烟（无头 Edge 移动仿真，`serviceWorkers: 'block'`，`deviceScaleFactor: 2`，全部通过）**

- 视口：`390×844`、`360×740`（手机竖屏）与 `768×1024`（平板竖屏）。
- 路由（13 个公开路由）：`/home`、`/campus`、`/food`、`/timetable`、`/gpa`、`/service`、`/web`、`/xiaoqi`、`/geely`、`/asean`、`/feedback`、`/privacy`、`/terms`。
- 共 39 个「视口 × 路由」组合：**0 个页面加载错误、0 个横向溢出**（`max(documentElement.scrollWidth, body.scrollWidth) - innerWidth = 0`），每个页面 `header.hdr` 均可见且高度/宽度正常，`document.title` 与路由对应。
- 人工查看了 390×844 的 `/home`、`/food` 与离线 `/home` 截图：顶栏品牌、搜索框、按钮与 7 个导航项换行显示，无重叠裁切；主内容/卡片为单列或两列自适应；离线 `/home` 正常显示页头、首屏标题、搜索与缓存的通知列表（部分懒加载菜品图为空，属离线未缓存资源，不影响内容与可用性）。
- 说明：无头 Edge 的移动仿真不会产生真实 `env(safe-area-inset-*)` 像素；安全区规则在桌面/仿真下为 0，未改动既有响应式样式。真机（刘海屏、独立窗口、软键盘、iOS 滚动回弹）仍需人工走查；本轮实测**未发现既有移动布局的明显溢出问题**，因此按要求未改 `src/assets/style.css`。

> 说明：以上是构建产物在本地 Node 静态测试服务器（按生产 `server/index.cjs` 的静态回退与缓存头规则）上的实测；线上部署后的 200/MIME/缓存头检查仍由 root 执行（§7.7）。

## 9. 后续建议（按优先级）

1. 部署时补 `server/index.cjs` 的 MIME 映射（§7.2），这是目前唯一发现的部署侧待办。
2. 真机走查：iPhone Safari（含添加到主屏幕后的 safe-area、状态栏）、Android Chrome（安装提示、独立窗口）、软键盘弹出时的布局；无头 Edge 的移动视口不能完全替代真机。
3. 需要更强 SEO 时做预渲染/SSR + 分路由 meta/canonical/OG，并补 1200×630 分享图。
4. 可选：安装引导 UI（`beforeinstallprompt` + iOS 手动提示）、离线状态条、后台更新提示（当前自动刷新一次，正在填写的表单可能被刷新打断；如在意可改为「发现新版本，点击刷新」）。
5. 按需为 `/campus?tab=...` 等带参数页面评估是否纳入 sitemap；本轮的 `/campus` 已覆盖其主页面。
