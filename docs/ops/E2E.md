# 真实浏览器端到端（E2E）点击测试

| 文件 | 作用 |
| --- | --- |
| [`scripts/e2e/smoke.mjs`](../../scripts/e2e/smoke.mjs) | 第四轮真实浏览器 E2E：`playwright-core` 驱动本机 Edge/Chrome（默认 headless + 独立临时 profile），真实点击/输入/等待 DOM |
| [`package.json`](../../package.json) 的 `e2e` 脚本 | `npm run e2e -- [选项]`，等价于 `node scripts/e2e/smoke.mjs [选项]` |
| [`.github/workflows/ci.yml`](../../.github/workflows/ci.yml) | CI 的“Syntax check ops/QA scripts”已包含 `node --check scripts/e2e/smoke.mjs`（只做语法检查，不访问网络） |

> 与 [`QA.md`](QA.md) 里的 `auth-smoke.mjs` / `feature-smoke.mjs` 区别：那两个是 Node `fetch` 接口冒烟；本脚本**真实启动浏览器**，用真实鼠标点击、键盘输入并等待页面 DOM 与下载事件，验证的是线上页面本身能否点得通。

## 1. 前置条件

- Node 22+（本机实测 Node v25.8.2、npm 11.11.1）。
- `npm install`（依赖已写入 `devDependencies`：`playwright-core@^1.66.1`，lock 文件同步；**只安装库，不下载浏览器**）。
- 一个 Chromium 内核浏览器，按以下顺序自动探测（Windows）：
  1. `%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe`（本机实测 Microsoft Edge 159.0.4402.78）
  2. `%ProgramFiles%\Microsoft\Edge\Application\msedge.exe`
  3. `%LOCALAPPDATA%\Microsoft\Edge\Application\msedge.exe`
  4. `%ProgramFiles%\Google\Chrome\Application\chrome.exe`、`%ProgramFiles(x86)%\…`、`%LOCALAPPDATA%\…`
  - macOS 探测 `/Applications/Microsoft Edge.app/...`、`/Applications/Google Chrome.app/...`、`/Applications/Chromium.app/...`；Linux 探测 `/usr/bin/microsoft-edge`、`/usr/bin/google-chrome`、`/usr/bin/chromium` 等常见路径。
  - 也可用 `--executable-path <path>` 或环境变量 `E2E_BROWSER_PATH` 显式指定（文件不存在按配置错误退出 2）。
  - 系统里找不到浏览器时，脚本会回退为 Playwright 自带的 Chromium（需先执行 `npx playwright-core install chromium`；`playwright-core` 自带 CLI，支持 `install chromium`）。

## 2. 用法

```powershell
# 只跑公共检查（不登录、不提交反馈；管理员用例记 SKIP，退出码 0）
npm run e2e
# 等价：node scripts\e2e\smoke.mjs

# 公共检查 + 管理员流程：凭据从本地 .env 文件读取（推荐；不要把凭据写进仓库）
npm run e2e -- --credentials-file C:\Users\001\Documents\deepseek-harness\default-workspace\.tmp\remote-env.local

# 仅用环境变量提供管理员凭据（PowerShell）
$env:E2E_ADMIN_USERNAME = '<管理员用户名>'
$env:E2E_ADMIN_PASSWORD = '<管理员密码>'
npm run e2e

# 其它环境 / 调试
npm run e2e -- --base-url http://127.0.0.1:4173
npm run e2e -- --timeout 30000
npm run e2e -- --headed --screenshots-dir .tmp-e2e-shots
node scripts\e2e\smoke.mjs --help
```

Bash / CI 下等价写法：`E2E_ADMIN_USERNAME=... E2E_ADMIN_PASSWORD=... npm run e2e`。

### 2.1 选项与配置

优先级：命令行 > 环境变量 > 默认值。

| 配置 | 命令行 | 环境变量 | 默认值 |
| --- | --- | --- | --- |
| 站点根地址 | `--base-url <url>` | `BASE_URL` | `https://xycg.online` |
| 单步等待/操作超时（毫秒，1000–300000） | `--timeout <ms>` | `TIMEOUT` | `15000` |
| 管理员凭据文件 | `--credentials-file <path>` | — | 不读任何文件 |
| 管理员用户名 / 密码 | — | `E2E_ADMIN_USERNAME` / `E2E_ADMIN_PASSWORD` | 未设置 → 只跑公共用例 |
| 浏览器可执行文件 | `--executable-path <path>` | `E2E_BROWSER_PATH` | 自动探测 Edge → Chrome → Playwright Chromium |
| 是否 headless | `--headed` / `--headless` | `HEADLESS`（`false`/`0`/`no`/`off` 为有界面） | `true`（headless） |
| 保留临时 profile / 下载目录 | `--keep-profile` | — | 关闭（结束后删除） |
| 保留关键页面截图 | `--screenshots-dir <path>` | — | 不保留（截到临时目录并随 profile 删除） |
| 帮助 | `-h` / `--help` | — | — |

**凭据读取规则**

- 传入 `--credentials-file <path>` 时，只从该文件读取：先找 `ADMIN_USERNAME` / `ADMIN_PASSWORD`，其次 `E2E_ADMIN_USERNAME` / `E2E_ADMIN_PASSWORD`。
- 未传 `--credentials-file` 时，只读环境变量 `E2E_ADMIN_USERNAME` / `E2E_ADMIN_PASSWORD`；脚本**不会自动读取任何 `.env` 文件**。
- 文件格式为 `KEY=VALUE`（支持空行、`#` 注释、`export ` 前缀、成对单/双引号）；文件里的其它键（数据库密码、模型 Key 等）会被忽略，不会进入日志或浏览器。
- 只提供用户名或只提供密码、文件缺键、文件不可读均按配置错误退出 2，不启动浏览器。
- 文件内容与管理员凭据不会被打印或写入仓库；输出中出现的密码会被替换为 `***`，不显示管理员账号名。**凭据文件必须留在仓库外**（例如 `.tmp/remote-env.local`，已被 `.gitignore` 忽略）。

## 3. 安全与清理语义

- **独立临时 profile**：每次运行在系统临时目录创建 `xycg-e2e-*`（含 `profile/`、`downloads/`、`screenshots/`）；`context.close()` 后整目录删除。不读取、不关闭用户已有的 Edge/Chrome 窗口或 profile，也不会杀其它浏览器进程。`--keep-profile` 可保留目录用于排查（结束时打印路径）。
- **管理员用例期间的写操作只有两类**，脚本都会清理：
  1. **测试反馈**：以管理员登录态在公开 `/feedback` 提交一条唯一内容 `E2E 浏览器测试 <ISO 时间戳>（自动清理）`（类型=功能建议 / `suggestion`；不填联系方式，`pageUrl` 由页面自动解析）。提交前就登记为“待清理”；拿到 201 `{ok:true,id}` 后进入 `/admin/feedback`，在列表接口与表格中都确认到该条反馈；然后用**浏览器 context 的 cookie** 调 `DELETE /api/feedback/admin/:id`（Playwright `context.request`，等价于带管理员 Cookie 的 Node 请求），再用 `GET /api/feedback/admin?status=all&limit=100&offset=0` 复查已不存在；最后点击页面“刷新”，确认表格里也不再出现。
  2. **管理员登录 / 退出**：`POST /api/auth/login` 一次（不重试），以及 `POST /api/auth/logout`。
- **兜底清理（`finally`）**：无论前面成功或失败，只要反馈处于“可能已写入、尚未确认删除”，都会用同一管理员会话按编号或唯一内容在后台最新 100 条里查找并删除、再复查；只要管理员仍处于登录态，就会调用 `POST /api/auth/logout` 并复查 `/api/auth/me` 返回 401；随后关闭浏览器并删除临时目录。兜底步骤的结果同样计入摘要，任何清理失败都会记 `FAIL`（退出码 1）并保留“尚未确认清理”的提示。
- **只读边界**：不会点击“生成密钥 / 启用两步验证 / 停用两步验证”，不会展开或提交“注销账号”，不会点击“删除云端数据 / 立即同步 / 从云端恢复”，不改密码、不保存个人资料、不增删新闻/分类/评论/用户。`/me` 只点击“导出账号数据”（`GET /api/account/export`，页面内生成 JSON 下载）并校验下载文件名 `xycg-account-export-YYYY-MM-DD.json`、文件非空、响应结构，**不读取/不打印导出内容**。
- **写请求守卫**：脚本监听页面发出的请求；管理员流程中一旦出现对 `/api/user-data` 的非 GET 请求，或对 `/api/account/delete`、`/api/auth/2fa*`、`/api/auth/password`、`/api/auth/admin/*` 的写请求，`admin/no-cloud-write` 记 FAIL。`/me` 上会额外等 1.4 秒观察是否有自动同步写入。
- **预期副作用**：登录、删除测试反馈、退出会在服务端写入管理员的 `audit_logs`（审计记录本身不清理）；同一账号新登录会使旧会话失效（站点既有规则：同一账号同一时间只保留一个有效会话）。浏览器会访问线上公开页面与接口，服务端访问日志/内存限流桶会留下正常痕迹。

## 4. 覆盖范围

### 4.1 公共流程（无凭据也真实执行）

| 用例 id | 场景与断言 |
| --- | --- |
| `browser/launch` | 真实启动 Edge/Chrome（记录版本与 headless 模式、独立临时 profile）；启动失败给出版本/路径提示并 FAIL |
| `public/home` | 打开 `/home`：`#app` 已挂载且渲染文本完整；品牌“数科云栖”、主标题“校园的事，一页查完。”、`document.title`；监听 `pageerror`，等待异步回调后断言首页期间 **0 个未捕获 JS 报错** |
| `public/privacy-footer` | 在首页**真实点击页脚“隐私政策”链接** → SPA 跳转到 `/privacy`；h1“数科云栖校园隐私政策”、正文小节（适用范围与运营者、我们收集哪些信息）与正文长度 |
| `public/terms` | 点击法律页签“用户协议” → `/terms`；h1“数科云栖校园用户协议”、正文小节（服务说明、账号注册、登录与安全）与正文长度 |
| `public/feedback-ui` | 从页脚“意见反馈”进入 `/feedback`；4 个类型按钮（功能问题/内容纠错/功能建议/其他）、内容文本域 `#fb-content`、联系方式输入框 `#fb-contact`、字数提示 `0 / 2000`；真实点击类型、输入 5 字/3 字/清空验证字数提示与“至少 5 字”；联系方式输入后清空；**不提交** |
| `public/login-ui` | `/login` 登录表单：用户名/密码输入框可输入、密码显示/隐藏切换、提交按钮可用；**不填真实凭据、不点击提交**，不触发登录接口 |

### 4.2 管理员流程（仅当提供了管理员凭据）

| 用例 id | 场景与断言 |
| --- | --- |
| `admin/login` | 打开 `/admin/login`，真实输入 `ADMIN_USERNAME` / `ADMIN_PASSWORD` 并点击“登录”；等待 `POST /api/auth/login` 200 与跳转 `/admin/dashboard`，确认“后台概览”标题与左侧菜单。2FA → SKIP；429 → SKIP；其它失败 → FAIL；均不重试 |
| `admin/menu-feedback` | **点击左侧菜单**“意见反馈”→ `/admin/feedback`；等列表接口 200；标题、筛选栏、`共 N 条`、“刷新”按钮、表格渲染 |
| `admin/menu-comments` | 点击左侧菜单“评论审核”→ `/admin/comments`；等 `/api/news/admin/comments` 200；标题、状态筛选（全部状态）、按新闻 ID 筛选、查询/刷新按钮渲染 |
| `admin/menu-audit` | 点击左侧菜单“操作审计”→ `/admin/audit`；等 `/api/auth/admin/audit-logs` 200；标题、动作/操作人筛选、查询/刷新按钮、结果区渲染 |
| `admin/menu-security` | 点击左侧菜单“登录安全”→ `/admin/security`；等 `/api/auth/2fa/status` 200；状态为“未启用”、**“生成密钥”按钮存在但不点击**、未出现密钥设置面板 |
| `admin/feedback-submit` | 左侧“返回前台”→ 首页页脚“意见反馈”→ `/feedback`（显示当前已登录）；点选“功能建议”，填写唯一内容并核对字数提示；点击“提交反馈”，等 201 与成功区、“反馈编号”回显与接口一致 |
| `admin/feedback-admin-visible` | 打开 `/admin/feedback`，列表接口与表格均找到该条测试反馈 |
| `admin/feedback-cleanup` | 用浏览器 context 的管理员会话调 `DELETE /api/feedback/admin/:id`，并复查后台列表已不存在 |
| `admin/feedback-cleanup-verified` | 点击页面“刷新”重新加载列表（接口 200），表格不再出现该内容 |
| `me/cloud-and-export-panels` | 打开 `/me`：`云端同步` 面板（标题 + 状态徽标 + “删除云端数据”等按钮只检查不点）；`数据导出与账号注销` 区渲染，“导出账号数据”按钮可用；管理员账号按设计显示“不支持自助注销”，确认无注销确认区展开 |
| `me/export-download` | **点击“导出账号数据”**，用 `page.waitForEvent('download')` 捕获真实下载；文件名符合 `xycg-account-export-YYYY-MM-DD.json`、大小 > 0、`GET /api/account/export` 200 且响应含 `ok:true` 与 `account.id` |
| `admin/no-cloud-write` | 管理员流程中无非预期的云端/账号/安全写请求（见第 3 节守卫规则） |
| `admin/logout` | 打开 `/admin/dashboard`，**点击顶栏“退出”**；等 `POST /api/auth/logout` 200 并跳回 `/admin/login`。UI 退出失败时回退调用管理员 API 退出并在结果中注明 |
| `admin/logout-verified` | 退出后 `GET /api/auth/me` 返回 401；再次访问 `/admin/dashboard` 被路由守卫重定向回 `/admin/login` |
| `cleanup/profile` | 独立临时 profile、下载目录与临时截图目录已删除（或按 `--keep-profile` 保留并提示） |
| `cleanup/feedback-final`、`cleanup/logout-final` | 仅在需要兜底时执行：最后清理残留测试反馈 / 最后退出管理员会话并复查 401 |

> 非首页页面的 `pageerror` 只汇总为 `[WARN] warn/pageerror`，不计入失败；首页严格要求 0 个。浏览器内个别截图失败也不影响结论（会在摘要提示）。

## 5. 2FA / 限流 / 失败时的行为

| 情况 | 行为 | 退出码 |
| --- | --- | --- |
| 登录响应 `{ok:true, need2fa:true}`（管理员已开启两步验证） | `admin/login` 记 **SKIP**，不输入动态码、不调用 2FA 验证接口、不重试；其余管理员用例记 SKIP；关闭浏览器 | 0（含 SKIP） |
| 登录 HTTP 429（IP/账号维度限流） | `admin/login` 记 **SKIP**（显示 `retry-after`），不重试；其余管理员用例记 SKIP | 0（含 SKIP） |
| 登录 401/403/5xx、账号是普通用户、超时 | `admin/login` 记 **FAIL**（显示服务端提示，不含密码），不重试；其余管理员用例记 SKIP | 1 |
| 反馈提交 HTTP 429 | `admin/feedback-submit` 记 **SKIP**（不重试）；后台确认/清理/复查记 SKIP；`/me` 导出与退出继续执行 | 0（含 SKIP） |
| 反馈提交其它失败 | `admin/feedback-submit` 记 FAIL；`finally` 若已可能写入，会按唯一内容兜底清理并记录结果 | 1 |
| 任何清理未确认成功 | 记 **FAIL**（`cleanup/feedback-final` 或 `cleanup/logout-final` 等），摘要显示“已提交，尚未确认清理” | 1 |
| 浏览器启动失败 / 网络不可用 / 元素缺失或超时 | 对应用例 FAIL，给出可读原因 | 1 |
| 参数或配置错误（未知选项、超时越界、半套凭据、凭据文件不可读/缺键、浏览器路径不存在、截图目录不可建） | 不启动浏览器，输出 `[配置错误] …` | 2 |

**限流提示**：服务端登录限流按 IP/账号令牌桶（约 1 分钟恢复若干个）；反馈限流为每 IP 10 分钟 0.5 条匀速回补、突发 5 条，登录用户另有额度。脚本设计为一次运行只登录一次、只提交一条反馈；遇到 429 直接 SKIP，不重试。短时间内反复运行可能看到 SKIP，稍后重跑即可。

**人工排查残留**：若摘要显示测试反馈“尚未确认清理”，到线上后台 `/admin/feedback` 搜索 `E2E 浏览器测试` 并手动删除该条（内容形如 `E2E 浏览器测试 2026-…Z（自动清理）`）；若摘要显示管理员登录态“仍可能有效”，到 `/admin/dashboard` 点击“退出”或调用 `POST /api/auth/logout` 即可（管理员会话本身也有 30 分钟空闲过期）。

## 6. 输出与退出码

- 每个检查实时输出一行：`[PASS]/[FAIL]/[SKIP]/[WARN] <id> — <说明>`；末尾输出 `———— E2E 摘要 ————`：通过 / 失败 / 跳过（/ 提示）数量、用时、截图数量、测试反馈状态、管理员登录态、结论。
- 退出码：`0` = 无 FAIL（允许 SKIP）；`1` = 有 FAIL；`2` = 参数/配置错误。
- 截图：默认在所有关键页面各截一张（首页、隐私政策、用户协议、反馈、登录、管理员概览、意见反馈、评论审核、操作审计、登录安全、我的、反馈成功等），存入临时目录并随 profile 删除；`--screenshots-dir <dir>` 可保留到指定目录（不要把大图提交进仓库）。

## 7. 本机实测记录（2026-12-26，真实线上 https://xycg.online）

- 环境：Windows；Node v25.8.2、npm 11.11.1；`playwright-core@1.66.1`；真实浏览器 **Microsoft Edge 159.0.4402.78**（`C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`，headless，独立临时 profile）。
- **公共运行**（不带管理员凭据）：`PASS 7 / FAIL 0 / SKIP 1`，用时约 8s（多次实测 7.7–8.5s），退出码 0；管理员用例 SKIP。
- **管理员运行**（`--credentials-file <本地 remote-env.local>`，凭据不进入仓库/日志）：`PASS 21 / FAIL 0 / SKIP 0`，用时约 22s（两次完整复跑 23.2s / 21.7s 均全绿），退出码 0；测试反馈已提交、经管理员 API 删除并在后台列表与页面“刷新”后复查不存在；`/me` 显示同步状态徽标“云端为空”，导出下载文件名 `xycg-account-export-2026-12-26.json`（262 字节，响应结构校验通过）；已通过 UI 退出登录并确认 `/api/auth/me` 401、`/admin/dashboard` 被重定向回 `/admin/login`；未观察到云同步/安全写请求；13 张截图与临时 profile 已随目录清理。
- 代码检查：`node --check scripts/e2e/smoke.mjs`、`npx eslint scripts/e2e/smoke.mjs`、`npx prettier --check package.json` 均通过。

## 8. CI 说明（可选）

- 仓库现有 [`.github/workflows/ci.yml`](../../.github/workflows/ci.yml) 只把 E2E 脚本纳入 `node --check` 语法检查，**不会**在 CI 访问线上、不需要 Secret。
- 如需在 CI 运行：
  - 只跑公共用例：`npm run e2e`（会真实访问 `BASE_URL`，默认生产；想避免访问生产就把 `--base-url` 指向本地 `npm run preview`/预发地址）。GitHub 托管 runner 若不保证装有 Edge/Chrome，先执行 `npx playwright-core install chromium`（Linux 需要系统依赖时可 `npx playwright-core install --with-deps chromium`）；脚本在探测不到系统浏览器时会自动回退到 Playwright 自带 Chromium。
  - 管理员用例：在受控/预发或明确允许“写入一条反馈并清理”的环境，把 `E2E_ADMIN_USERNAME` / `E2E_ADMIN_PASSWORD` 放进 GitHub Secrets；没有凭据时自动 SKIP 管理员流程。不要把凭据提交进仓库或写进日志。
  - 避免高频调度：真实线上有登录与反馈限流，且每次登录会使该管理员账号已有的网页会话失效。
- 可选 job 片段（仅示意，当前未写入 `ci.yml`）：

```yaml
- name: E2E (public, headless Chromium)
  run: |
    npx playwright-core install chromium
    npm run e2e -- --base-url "${{ vars.E2E_BASE_URL }}"
```
