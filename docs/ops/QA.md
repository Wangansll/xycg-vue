# 冒烟测试、一键检查与 CI

| 文件 | 作用 |
| --- | --- |
| [`scripts/qa/auth-smoke.mjs`](../../scripts/qa/auth-smoke.mjs) | 认证/账号接口冒烟测试：只读或“必然被拒绝”的低副作用请求，默认打 `https://xycg.online` |
| [`scripts/qa/feature-smoke.mjs`](../../scripts/qa/feature-smoke.mjs) | 第二轮功能冒烟（审计日志 / 反馈 / 评论审核）：默认只读公开检查；提供管理员凭据时登录并做自动清理的写路径验证，详见第 5 节 |
| [`scripts/ops/monitor.mjs`](../../scripts/ops/monitor.mjs) | 可用性巡检（health / providers / 首页 / 登录页），详见 [MONITORING.md](MONITORING.md) |
| [`scripts/qa/run-all.ps1`](../../scripts/qa/run-all.ps1) | 一键包装：monitor + auth-smoke（`-Feature` 追加 feature-smoke），可选本机 `npm run test` / `lint` / `build` |
| [`.github/workflows/ci.yml`](../../.github/workflows/ci.yml) | GitHub Actions CI：Node 22、`npm ci`、脚本语法检查、lint、test、build |

## 1. auth-smoke.mjs

### 1.1 用法

```powershell
# 默认：检查 https://xycg.online 的公开接口
node scripts\qa\auth-smoke.mjs

# 指向任意环境（本地生产模式、预发等）
node scripts\qa\auth-smoke.mjs --base-url http://127.0.0.1:4173

# 功能尚未部署时先容忍 /api/user-data 的 404（记 SKIP 而不是 FAIL）
$env:SMOKE_ALLOW_UNDEPLOYED = '1'
node scripts\qa\auth-smoke.mjs
```

| 配置 | 命令行 | 环境变量 | 默认值 |
| --- | --- | --- | --- |
| 站点根地址 | `--base-url <url>` | `BASE_URL` | `https://xycg.online` |
| 请求超时（毫秒） | `--timeout-ms <ms>` | `TIMEOUT_MS` | `8000` |
| 容忍 `/api/user-data` 404 | `--allow-undeployed` | `SMOKE_ALLOW_UNDEPLOYED=1` | 关闭（404 算 FAIL） |
| 期望 `email` | — | `EXPECT_EMAIL` | `true` |
| 期望 `oauth.qq` | — | `EXPECT_QQ` | `false` |
| 期望 `oauth.alipay` | — | `EXPECT_ALIPAY` | `false` |
| 期望 `inviteRequired` | — | `EXPECT_INVITE_REQUIRED` | `false` |
| 期望 `requireVerifiedContact` | — | `EXPECT_REQUIRE_VERIFIED_CONTACT` | `true` |

布尔环境变量接受 `true/false`、`1/0`、`yes/no`、`on/off`（大小写不敏感）；非法值会以退出码 `2` 结束并提示。`--help` 显示帮助。

退出码：`0` = 没有 FAIL（允许 SKIP）；`1` = 有 FAIL；`2` = 参数/配置错误。

### 1.2 覆盖范围（10 项）

| # | 检查 | 期望 | 说明 |
| --- | --- | --- | --- |
| 1 | `GET /api/health` | 200 且 `ok=true` | 公开探活 |
| 2 | `GET /api/auth/providers` | 结构合法 + 符合预期值 | `ok=true`；`email`、`inviteRequired`、`requireVerifiedContact` 均为布尔；`oauth` **只能**包含 `qq` / `alipay` 两个布尔键；递归检查整个响应不含 `sms` / `wechat` / `weixin` / `phone` / `mobile` 字段（手机/微信已下线）。预期值见上表，可覆盖 |
| 3 | `GET /api/auth/oauth/wechat/start` | 404 | 微信登录接口已下线（不跟随重定向） |
| 4 | 未登录 `GET /api/auth/me` | 401 | 与当前实现一致（未登录返回 401） |
| 5 | `POST /api/auth/register`（随机用户名 + 随机密码，**不带邮箱**） | 400 或 403 | 只在可以确保被拒时执行，见 1.3 |
| 6 | `POST /api/auth/send-code`（非法邮箱） | 400 | 在参数校验阶段被拒，不会触发真实邮件；不发任何有效邮箱 |
| 7 | `POST /api/auth/reset-password`（非法邮箱） | 400 | 在参数校验阶段被拒，不会消耗验证码或修改密码 |
| 8 | 未登录 `GET /api/auth/admin/users` | 401 | 管理接口未登录不可访问 |
| 9 | 未登录 `GET /api/user-data` | 401 | 个人数据云同步接口（`server/user-data.cjs`）未登录不可读 |
| 10 | 未登录 `PUT /api/user-data`（body `{data:{}}`） | 401 | 未登录不可写；不带任何 Cookie，不会真实写入 |

**遇到 HTTP 429（进程内按 IP 限流）时**：该项记 `SKIP`（不算失败），提示 `Retry-After` 秒数，稍后重跑即可。服务端的令牌桶（见 `server/guard/ratelimit.cjs`）大概是：register 突发 3、约每 12 秒补 1 个；send-code 与 reset-password 突发 5、约每 6 秒补 1 个（同一出口 IP 所有请求共享）。同一分钟连续跑多次可能看到 SKIP。

### 1.3 安全设计（不会写真实数据 / 不触发真实通知）

- **不登录、不带 Cookie**：所有请求都不设置 Cookie，不读取、不使用任何真实账号凭据；不调用登录、修改密码、管理类写接口。
- **不触发真实邮件/短信**：`send-code` 与 `reset-password` 使用的“邮箱”形如 `smoke-<随机>@invalid`——`@invalid` 是保留的不可投递顶级域，而且缺少 `@` 后的点，当前实现的正则校验必然先返回 400，不会走到发信/查库逻辑。
- **不创建账号**：
  - 注册拒绝测试只发送随机生成的用户名（`smoke_<10 位十六进制>`）和随机密码，**不带 `email` 字段**，预期在“必须完成邮箱验证/邀请码”的校验处被拒（400/403）。
  - 发送前先读取本次 `providers` 的**实际值**：如果 `inviteRequired` 与 `requireVerifiedContact` 都是 `false`（此时无邮箱注册可能成功并真的建号），脚本会**跳过**该检查（记 `SKIP`，不算失败）并说明原因；如果 `providers` 检查本身失败、无法确认开关，同样跳过。
  - 如果接口异常返回 200/201（注册竟然成功），该项直接 `FAIL`，并在失败信息中给出本次随机用户名，提示立即检查用户表并清理/禁用该测试账号。
- **不写个人数据**：`PUT /api/user-data` 仅在无 Cookie 状态下验证 401 拒绝路径，服务端在处理前就会因未登录返回 401。
- **只读为主**：其余全部是 GET 公开接口。

> 对生产执行前请确认 `BASE_URL` 无误。测试会在服务端访问日志与内存限流桶里留下少量请求痕迹（属于正常现象）。

### 1.4 当前线上状态（重要）

`server/user-data.cjs` 与新路由是本次并行开发新增的，**线上 https://xycg.online 尚未部署**。因此现在直接跑默认检查时：

- 第 1–8 项 PASS；
- 第 9、10 项因线上返回 `HTTP 404 API 不存在` 而 FAIL（退出码 1）。这是“待发布”的真实差异，不是脚本误报。

发布新版本后重跑默认命令应得到 **10 通过 / 0 失败**（`GET/PUT /api/user-data` 未登录返回 401）。发布前若要在 CI/巡检中先跑一轮，可设置 `SMOKE_ALLOW_UNDEPLOYED=1`，此时这两项记 SKIP、退出码 0（本次交付时实测：8 通过 / 2 跳过）。

> 2026-12-26 02:24 CST 复测更新：线上已部署 `/api/user-data`，`node scripts/qa/auth-smoke.mjs` 现为 **10 通过 / 0 失败 / 0 跳过**（未登录 GET/PUT 均返回 401，退出码 0）；上面“尚未部署”的说明保留为发布前的历史记录。

## 2. run-all.ps1（一键包装）

```powershell
# 线上巡检 + 认证冒烟（默认 BASE_URL=https://xycg.online）
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\qa\run-all.ps1

# 当前线上尚未部署 user-data：先容忍 404 跳过
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\qa\run-all.ps1 -AllowUndeployed

# 检查本地生产模式（server/index.cjs 默认 127.0.0.1:4173）
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\qa\run-all.ps1 -BaseUrl http://127.0.0.1:4173

# 开发机：HTTP 检查 + 本机单测/lint/构建
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\qa\run-all.ps1 -Tests -Lint -Build

# 只跑冒烟
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\qa\run-all.ps1 -SkipMonitor

# 追加第二轮功能冒烟（feature-smoke）：未设置 QA_ADMIN_* 时只跑公开只读检查；
# 设置 QA_ADMIN_USERNAME / QA_ADMIN_PASSWORD 后会登录并执行自动清理的反馈/评论写路径
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\qa\run-all.ps1 -Feature
```

| 参数 | 说明 |
| --- | --- |
| `-BaseUrl <url>` | 传给 monitor、auth-smoke（以及 `-Feature` 时的 feature-smoke）的 `BASE_URL`；不传则由子脚本默认（`https://xycg.online`） |
| `-TimeoutMs <ms>` | 传给子脚本的 `TIMEOUT_MS`；不传默认 8000 |
| `-WebhookUrl <url>` | 只传给 monitor 的告警 Webhook |
| `-AllowUndeployed` | 传给 auth-smoke：`/api/user-data` 404 记 SKIP（等价于 `SMOKE_ALLOW_UNDEPLOYED=1`） |
| `-SkipMonitor` / `-SkipSmoke` | 跳过对应步骤 |
| `-Feature` | 追加运行 feature-smoke.mjs（第二轮功能冒烟）；未设置 `QA_ADMIN_*` 时仅公开只读检查，设置后登录并执行自动清理的反馈/评论写路径。详见第 5 节 |
| `-Tests` / `-Lint` / `-Build` | 追加运行 `npm run test` / `npm run lint` / `npm run build`（需要本机有 Node 22 + npm 且已 `npm ci`；`-Build` 会重写 `dist/`） |
| `-NodePath <path>` | 指定 `node.exe`；查找顺序：`-NodePath` → 环境变量 `XYCG_NODE` → `PATH` 的 `node.exe` → `C:\xycg\runtime\node-v22.14.0-win-x64\node.exe` |

- 默认只通过公开 HTTP 接口检查，**不需要线上写权限、不读线上数据库、不需要任何线上密钥**；可选构建/单测只在本机执行。加 `-Feature` 后，如果调用方环境里设置了 `QA_ADMIN_USERNAME` / `QA_ADMIN_PASSWORD`，会按第 5 节执行带 `finally` 自动清理的写路径；不设置则仍只有公开只读检查。
- 每一步都会打印 `[PASS]`/`[FAIL]`；最后输出汇总并以 `0`（全部通过）或 `1`（有失败）退出。
- 该脚本是 UTF-8 with BOM，Windows PowerShell 5.1 可直接运行。
- `providers` 预期值由环境变量 `EXPECT_*` 控制，在调用 `run-all.ps1` 前设置即可（脚本会把当前环境传给子进程）。

## 3. CI（.github/workflows/ci.yml）

```yaml
on: [push, pull_request]
jobs:
  build-test:
    runs-on: ubuntu-latest
    steps:
      - actions/checkout@v4
      - actions/setup-node@v4 (node-version: '22', cache: npm)
      - npm ci
      - node --check scripts/ops/monitor.mjs && node --check scripts/qa/auth-smoke.mjs
      - npm run lint
      - npm run test
      - npm run build
```

说明与注意事项：

- **无需任何 Secret**：CI 不访问线上站点/数据库，不发送 Webhook，不做部署；`permissions: contents: read`，并对同一分支的连续 push/PR 做 `concurrency` 取消旧运行。
- **当前仓库 `git remote -v` 为空**：workflow 文件已按要求交付，推到 GitHub（或企业支持的 GitHub Actions 环境）后才会运行；本地无法实际触发 Actions。
- **Node 版本**：`engines.node >= 22`，且 devDependencies 中 `vitest@5.1.2` 要求 `^22.12.0 || ^24 || >=26`，因此 `setup-node` 的 `'22'` 会选到 22 的最新小版本（≥22.12），满足要求。本地验证环境为 Node v25.8.2（npm 11.11.1），测试正常但 npm 会打印 `EBADENGINE` 警告；CI 的 Node 22 不会遇到该警告。建议开发机也统一到 Node 22.12+。
- **`npm ci` 要求 `package-lock.json` 与 `package.json` 同步**：改动依赖后请在仓库根目录执行 `npm install` 并提交 lock 文件；否则 CI 会在 `npm ci` 步骤直接失败。交付时 `npm ci --dry-run --ignore-scripts --no-audit --no-fund` 验证为“up to date”。
- **`npm run lint` 是 `eslint .`**：会检查 `scripts/ops/monitor.mjs`、`scripts/qa/auth-smoke.mjs` 等所有 JS/TS/Vue 文件。本次交付的两个 `.mjs` 已修复 ESLint 10 的 `preserve-caught-error`、`no-useless-assignment` 报错，当前 lint 通过；以后新增运维/QA 脚本也请跑一次 lint。
- **`npm run build` 是 `vue-tsc -b && vite build`**：CI 会真实产出 `dist/`（不上传 artifact）。交付时以 `npm run build -- --outDir <临时目录> --emptyOutDir` 验证通过，避免在共享工作区改写 `dist/`；命令与 CI 的构建步骤等价。
- **CI 不跑线上冒烟**：线上结果的时效性与限流不适合放进 push/PR 流水线。需要定时检查时用 [MONITORING.md](MONITORING.md) 的任务计划方式，或由人工在发布后执行 `run-all.ps1`。
- 若仓库将来接入其他 CI（GitLab CI/Jenkins），直接复用同样的步骤即可：`npm ci` → 两个 `node --check` → `npm run lint` → `npm run test` → `npm run build`。

## 4. 交付时验证记录（2026-12-26 01:40–01:55 CST / 2026-12-25 UTC）

| 项目 | 命令 | 结果 |
| --- | --- | --- |
| JS 语法 | `node --check scripts/ops/monitor.mjs`、`node --check scripts/qa/auth-smoke.mjs` | 通过 |
| monitor 线上 | `node scripts/ops/monitor.mjs`（默认 `https://xycg.online`） | **4 通过 / 0 失败，exit 0**：health HTTP 200 ok=true version=0.1.0 upstream=direct；providers email=true qq=false alipay=false inviteRequired=false requireVerifiedContact=true；首页、登录页 HTTP 200 HTML |
| auth-smoke 线上（默认） | `node scripts/qa/auth-smoke.mjs` | **8 通过 / 2 失败，exit 1**：仅 `GET/PUT /api/user-data` 返回 404（线上尚未部署该接口，预期在发布后变成 401） |
| auth-smoke 线上（待发布容忍） | `SMOKE_ALLOW_UNDEPLOYED=1 node scripts/qa/auth-smoke.mjs` | **8 通过 / 0 失败 / 2 跳过，exit 0** |
| 只读/安全 | 上述线上运行 | 未使用 Cookie/真实账号；无邮箱注册尝试返回 400（请先完成邮箱验证再注册）；send-code / reset-password 非法邮箱均 400；未发真实邮件；未写任何用户数据 |
| monitor/auth-smoke 离线 mock 测试 | 本地 mock HTTP 服务 + spawn 子进程（25 条断言） | 全部通过：覆盖 4/4 与 10/10 正常、宽松配置下注册测试 SKIP 且 0 次 POST、user-data 404 → FAIL / `--allow-undeployed` → SKIP、注册返回 201 → FAIL 并告警、providers 出现 `oauth.wechat` → FAIL、默认 `{text}` Webhook 载荷（含失败项与 ISO 时间）及 wecom/feishu 包装、不可达站点 4 项全 FAIL、`EXPECT_*` 覆盖、非法参数 exit 2、全程无 Cookie |
| PowerShell 5.1 离线测试 | Windows PowerShell 5.1.26100.7705 + 临时伪造的 `fake-dump.exe` / `fake-mysql.exe`（不连接任何数据库） | **52 条断言全部通过**：脚本解析；`-DryRun` 不建目录不连接；真实备份流程（临时文件、校验完成标记、SHA256、保留清理、环境变量传密码、`MYSQL_PWD` 不进命令行）；失败分支（导出失败/空输出/缺标记/缺 env 文件）不留正式文件与临时文件且密码脱敏；恢复预览不调用 mysql；`-ConfirmRestore` 先备份再导入（假 mysql 验证从 stdin 读取备份并把 `MYSQL_PWD` 放环境变量）；缺标记拒绝、`-AllowIncompleteBackup` 放行、系统库拒绝、缺备份文件报错、预备份失败中止恢复（未调用 mysql）、导入失败给出回滚提示并脱敏密码；`run-all.ps1` 对线上（`-AllowUndeployed`）exit 0、对不可达地址 exit 1、`-Tests` exit 0 |
| 单元测试 | `npm run test` | **27 个测试文件 / 288 个测试全部通过**（最终复测；其他并行改动可能继续新增测试） |
| lint | `npm run lint` | **通过（最终复测无报错）**。`eslint .` 会检查 `scripts/ops/monitor.mjs`、`scripts/qa/auth-smoke.mjs` 等本任务脚本与并行开发的 `src/**`；交付过程中其他同学新引入的一条 `no-useless-assignment` 已在其负责的文件里修复。改动代码后请先本地跑 `npm run lint` |
| 生产构建 | `npm run build -- --outDir <临时目录> --emptyOutDir` | 通过（最终复测：vue-tsc + vite build，1951 modules，仅有单个 chunk > 500 kB 的提示） |
| lockfile 同步 | `npm ci --dry-run --ignore-scripts --no-audit --no-fund` | `up to date`（交付时点） |

> 说明：以上“线上”结果反映 2026-12-26 01:40 CST 左右的状态；`/api/user-data` 属于待发布功能，上线后请重新执行 `run-all.ps1` 确认 10/10。备份/恢复脚本**没有**在本机或线上真实连接数据库执行，只做了 DryRun 与伪造客户端的离线测试。

## 5. feature-smoke.mjs（第二轮功能：审计日志 / 反馈 / 评论审核）

[`scripts/qa/feature-smoke.mjs`](../../scripts/qa/feature-smoke.mjs) 把第二轮新增的审计日志、用户反馈、评论审核固化为可复用的冒烟测试：零依赖，只使用 Node 22+ 原生 `fetch`；所有请求都带 `TIMEOUT_MS` 超时（默认 8000ms）；不跟随重定向。

### 5.1 两种运行模式

| 模式 | 触发条件 | 行为 | 退出码 |
| --- | --- | --- | --- |
| 公开检查（默认） | 未同时提供管理员用户名与密码 | 只跑 5 项公开只读检查；输出 `未提供 QA_ADMIN_*，跳过写路径测试`（管理员写路径记 1 项 SKIP）。不登录、不写任何数据 | 0（无 FAIL） |
| 管理员全链路 | 同时提供 `QA_ADMIN_USERNAME` 与 `QA_ADMIN_PASSWORD`（或 `--admin-*` / 凭据文件） | 登录后依次验证审计日志、反馈闭环、评论审核闭环，最后退出登录；全程 `finally` 清理本次创建的反馈与评论 | 0（无 FAIL）/ 1（有 FAIL） |

### 5.2 用法

```powershell
# 1) 只跑公开检查（默认打 https://xycg.online）
node scripts\qa\feature-smoke.mjs

# 2) 指向其它环境；--timeout-ms 范围 100-300000
node scripts\qa\feature-smoke.mjs --base-url http://127.0.0.1:4173 --timeout-ms 5000

# 3) 带管理员凭据跑全链路（推荐环境变量；密码不会进入命令历史/进程列表）
$env:QA_ADMIN_USERNAME = '<admin>'
$env:QA_ADMIN_PASSWORD = '<password>'
node scripts\qa\feature-smoke.mjs
Remove-Item Env:QA_ADMIN_USERNAME, Env:QA_ADMIN_PASSWORD

# 4) 从 .env 文件读取（必须显式指定；默认绝不自动读 server/.env.local）
node scripts\qa\feature-smoke.mjs --credentials-file server\.env.local

# 5) --env-file 是等价别名，但必须放在 `--` 之后（原因见下）
node scripts\qa\feature-smoke.mjs -- --env-file server\.env.local

# 6) 通过一键包装追加运行（凭据同样只从当前环境变量读取）
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\qa\run-all.ps1 -Feature
```

| 配置 | 命令行 | 环境变量 | 默认值 |
| --- | --- | --- | --- |
| 站点根地址 | `--base-url <url>` | `BASE_URL` | `https://xycg.online` |
| 请求超时（毫秒） | `--timeout-ms <ms>` | `TIMEOUT_MS` | `8000` |
| 管理员用户名 | `--admin-username <user>` | `QA_ADMIN_USERNAME` | 空（不读凭据文件） |
| 管理员密码 | `--admin-password <pass>` | `QA_ADMIN_PASSWORD` | 空（不读凭据文件） |
| 凭据文件 | `--credentials-file <path>`（别名 `-- --env-file <path>`） | — | 不读取任何 .env 文件 |

凭据解析优先级：**命令行 > 环境变量 `QA_ADMIN_*` > 凭据文件中的 `QA_ADMIN_*` > 凭据文件中的 `ADMIN_USERNAME` / `ADMIN_PASSWORD`**。凭据文件是简单的 `KEY=VALUE` 文本（忽略空行与 `#` 注释，支持 `export ` 前缀，成对单/双引号会去掉；不做变量展开）。`--help` 显示完整帮助。

> **为什么不用 `--env-file` 作首选参数名**：Node 自带同名选项。本机 Node v25.8.2 实测：即使写在脚本路径之后（`node scripts/qa/feature-smoke.mjs --env-file <path>`），Node 也会把它截获并报 `node: <path>: not found`（退出码 9），脚本根本收不到该参数。因此脚本提供 `--credentials-file <path>`；`--env-file` 仍作为别名支持，但必须写成 `node scripts/qa/feature-smoke.mjs -- --env-file <path>`（`--` 之后的参数才会传给脚本）。

退出码：`0` = 没有 FAIL（允许 SKIP）；`1` = 有 FAIL；`2` = 参数/配置错误（未知参数、非法超时、凭据文件读不到、只提供了用户名或密码之一等）。

### 5.3 管理员凭据注意事项

- **默认只读环境变量 `QA_ADMIN_USERNAME` / `QA_ADMIN_PASSWORD`**，不会自动读取 `server/.env.local`。原因是本地 `.env.local` 里的 `ADMIN_USERNAME` / `ADMIN_PASSWORD` 可能是本地/开发管理员，不一定是生产管理员；只有显式传 `--credentials-file server/.env.local` 才会读它。
- **不要把密码写进脚本、仓库、工单或聊天记录**；优先用环境变量，避免 `--admin-password` 出现在 shell 历史和进程列表；用完 `Remove-Item Env:...` / `unset`。脚本输出只包含状态码和必要的短摘要，**不打印密码、Cookie / 会话令牌或完整响应体**；内部还会对密码与 Cookie 值做兜底打码（`***`）。
- 只设置用户名或密码之一会以退出码 `2` 结束（避免“以为跑了写路径其实没跑”）；两个都为空则只跑公开检查、exit 0。
- 凭据要与 `BASE_URL` 匹配：不要拿生产管理员凭据去打预发/本地，反之亦然。
- **登录副作用**：管理员登录会写入 `auth.login.success` 审计日志，并使该账号其它已有会话下线（服务端“一个账号只保留一个有效会话”）；脚本结束会 `POST /api/auth/logout`。如果于生产执行，建议使用专用 QA 管理员账号或在维护窗口进行，以免把正在使用后台的管理员踢下线。
- 写路径只覆盖本轮约定的接口：反馈的提交 / 处理 / 删除，评论的发布 / 审核 / 删除。**不修改新闻本身、不创建或修改用户、不发邮件、不测试其它写接口**。

### 5.4 启用 2FA（TOTP）时的行为

管理员启用 TOTP 后，`POST /api/auth/login` 在密码正确时返回 `HTTP 200` 和无敏感信息的 `{ "ok": true, "need2fa": true, "challengeId": "...", "expiresAt": "...", "expiresIn": 300 }`（**不带 `Set-Cookie`、不建立会话**）。

- 脚本识别到 `need2fa=true` 且没有 `user` 时：登录项记 **SKIP**；其余需要管理员会话的检查聚合为一条 **SKIP**（`管理员写路径（审计日志、反馈、评论审核）`），说明“未尝试绕过、未发送任何写请求”；公开 5 项照常执行；退出码 `0`。
- 脚本**不会**调用 `/api/auth/2fa/verify`、不猜动态码、不读取或复用 `challengeId`，也不会拿它去调需要会话的接口。
- 期望输出：`5 通过 / 0 失败 / 2 跳过 / 共 7 项`。等 TOTP 关闭后重跑应恢复为 `21 通过 / 0 失败 / 0 跳过 / 共 21 项`。
- 如果 root 正在做 2FA 开关验证，看到 SKIP 说明脚本按设计安全退让，不是功能失败。
- 另外两种拿不到管理员会话的情况：登录返回 401（密码错误 → 登录项 **FAIL**、写路径 SKIP、退出码 1，未写任何数据）；登录返回 429（登录项 SKIP、写路径 SKIP、退出码 0，稍后重跑）。

### 5.5 覆盖列表

**公开检查（无凭据也会跑，5 项，全部只读 / 不带 Cookie）**

| # | 检查 | 期望 |
| --- | --- | --- |
| 1 | 未登录 `GET /api/auth/admin/audit-logs?limit=100&offset=0` | 401 |
| 2 | 未登录 `GET /api/feedback/admin?status=open&limit=100&offset=0` | 401 |
| 3 | 未登录 `GET /api/news/admin/comments?status=all&limit=100&offset=0` | 401 |
| 4 | `GET /feedback` | 200 且 `content-type` 为 HTML、页面含 `#app` 挂载点（SPA） |
| 5 | `GET /api/auth/providers` | 200 且结构合法：`email` / `inviteRequired` / `requireVerifiedContact` 为布尔，`oauth` 只含 `qq` / `alipay` 两个布尔键，整个响应不含 `sms` / `wechat` / `weixin` / `phone` / `mobile` 字段（与 auth-smoke 相同口径） |

**管理员全链路（登录成功后 16 项；加公开 5 项共 21 项）**

| # | 检查 | 期望 | 说明 |
| --- | --- | --- | --- |
| 6 | `POST /api/auth/login` `{username,password}` | 200、`ok:true`、`user.role=admin`，响应有 `Set-Cookie` | 401/非 admin/缺 Cookie 记 FAIL；`need2fa` 与 429 记 SKIP（见 5.4）；凭据不会出现在任何输出中 |
| 7 | `GET /api/auth/admin/audit-logs?limit=100&offset=0` | 200 `{ok:true,items,total,limit,offset}`；`limit=100`、`offset=0` 回显正确；`items` 中存在**本次登录**的 `auth.login.success` | 匹配 `action` + actor（`actorUsername` 等于登录返回的用户名，或 `targetId`/`actorUserId` 等于用户 id）+ `createdAt` 时间窗：±12 小时容差内才算候选（兼容时区偏差），±10 分钟内命中会在详情里标注“createdAt 与本次登录吻合” |
| 8 | 匿名 `POST /api/feedback` `{kind:'content', content:'QA feature-smoke <runTag>（自动测试，可删除）', pageUrl:'/qa/feature-smoke'}` | 201 `{ok:true,id}` | **不带管理员 Cookie**；429 记 SKIP 并跳过后续反馈项；内容唯一、长度合规 |
| 9 | `GET /api/feedback/admin?status=open&limit=100&offset=0` | 200 且能找到该 id；`status=open`、`kind=content` | 若返回 item 字段则一并校验 |
| 10 | `PATCH /api/feedback/admin/:id` `{status:'resolved', adminNote:'QA feature-smoke 已处理'}` | 200 `ok:true` | 若返回 `item` 则校验 `status` / `adminNote` 已保存 |
| 11 | `DELETE /api/feedback/admin/:id` | 200 `ok:true` | 成功后才允许下一步 |
| 12 | 再次 `DELETE /api/feedback/admin/:id` | 404 | 验证确已删除 |
| 13 | `GET /api/feedback/admin?status=all&limit=100&offset=0` | 200 且列表**不含**该反馈 | 确认无残留 |
| 14 | `GET /api/news?page=1&pageSize=1` | 200，`items` 中第一篇 `published` 新闻有 `id` | 只用这一篇新闻来挂测试评论；不改新闻 |
| 15 | 匿名 `POST /api/news/:id/comments` `{author:'QA feature-smoke', content:'QA feature-smoke <runTag>'}` | 200 或 201 | 不带管理员 Cookie；429 记 SKIP 并跳过后续评论审核项 |
| 16 | `GET /api/news/:id/comments` | 200，递归（数组 / `items` / `replies` 树）中能找到新评论并取到 id | 兼容新闻详情/树/数组等响应形态；若新评论默认 `pending` 不在公开列表：会尝试从后台 `status=all` 取 id，本项记 **SKIP**，后续审核项继续（见 5.6） |
| 17 | `GET /api/news/admin/comments?status=all&newsId=<id>&limit=100&offset=0` | 200，找到新评论；`newsTitle` 非空且等于公开新闻标题（若公开列表返回了标题）；`newsId` 一致 | 若响应未带公开标题，则只校验 `newsTitle` 非空 |
| 18 | `PATCH /api/news/admin/comments/:id` `{status:'rejected'}` | 200 `ok:true`；随后公开列表**不含**该评论 | 校验隐藏生效 |
| 19 | `PATCH /api/news/admin/comments/:id` `{status:'approved'}` | 200 `ok:true`；随后公开列表**重新包含**该评论 | 校验恢复可见生效 |
| 20 | `DELETE /api/news/admin/comments/:id` | 200 `ok:true`；随后公开列表与后台 `status=all` 列表均**不含**该评论 | 后台为软删（写 `deleted_at`），公开与后台列表都过滤掉 |
| 21 | `POST /api/auth/logout`（带会话 Cookie） | 200 `ok:true`，响应清除会话 Cookie | 即使前面检查失败，也会在 `finally` 中执行 |

### 5.6 如何解释 PASS / SKIP / FAIL

- **PASS**：该断言通过。每行末尾括号里是该项耗时（ms）。
- **SKIP（不算失败）**常见来源：
  - 未提供管理员用户名/密码：只输出一条 `管理员写路径` SKIP，说明 `未提供 QA_ADMIN_*，跳过写路径测试`；退出码 0。
  - 管理员启用 TOTP：`need2fa` 让登录项与写路径各记一条 SKIP，共 2 条；退出码 0。
  - 登录或反馈/评论提交返回 429（限流）：记 SKIP 并跳过其依赖项，稍后重跑即可。
  - 新评论默认 `pending`：`公开评论列表` 一项记 SKIP（后台已能取到 id、审核链路照常验证），其余 PASS 时退出码仍为 0。
  - 前面依赖项失败（例如反馈没创建成功）导致后续某个子项无法执行：记 SKIP，同时前面已有 FAIL，最终退出码为 1。
- **FAIL**：状态码/响应结构/可见性/清理断言不满足、网络错误、超时、未登录接口没有返回 401 等。只要有一项 FAIL，退出码为 1，末尾“失败项”会逐条列出。
- 常见排查：
  - 未登录的 3 个管理接口不是 401：路由是否上线、是否被网关/重写规则改成 302/404，或鉴权顺序有问题。
  - `providers` 结构不合法：`oauth` 只允许 `qq` / `alipay`；字段类型应为布尔（额外顶层字段如 2FA 相关不受影响，只要不叫 `sms` / `wechat` / `weixin` / `phone` / `mobile`）。
  - 审计日志找不到本次 `auth.login.success`：检查 `audit_logs` 是否成功写入、动作名是否仍为 `auth.login.success`、`limit=100` 的最新记录里是否该登录（按时间倒序）。如果账号此前登录过，时间过旧的记录会被排除，避免拿旧日志冒充本次。
  - 反馈/评论项 FAIL：看“失败项”里的状态码与服务端 `error/message` 短摘要（截断到约 120 字符，已做密码/Cookie 脱敏）。
  - 反馈 429：反馈限流按 IP（约 10 分钟 5 条），等窗口过去再重跑；评论 429 同理等待。
- 写路径中途失败时，脚本仍会在 `finally` 尝试清理，并追加输出 `清理评论（finally）` / `清理反馈（finally）` 的 PASS/FAIL。如果清理本身也 FAIL，会打印测试反馈/评论的 **id** 与手动清理入口（后台「用户反馈」/「评论审核」），不会打印凭据。

### 5.7 清理与残留

- **反馈**：`DELETE /api/feedback/admin/:id` 为硬删除（再次 DELETE 返回 404）；删除后还会用 `status=all` 列表确认不再出现。正常与中途失败（`finally`）都会尝试清理。
- **评论**：`DELETE /api/news/admin/comments/:id` 为软删（写 `deleted_at`，数据库保留行便于追溯，脚本不会物理删库）；删除后公开接口与后台 `status=all` 均不再出现。正常与中途失败（`finally`）都会尝试清理。测试评论的作者固定为 `QA feature-smoke`，内容以 `QA feature-smoke <runTag>` 开头。
- **每次运行使用随机 runTag**（时间戳 + 随机十六进制），避免与历史数据冲突；反馈正文格式为 `QA feature-smoke <runTag>（自动测试，可删除）`，页面地址固定 `/qa/feature-smoke`。
- 若进程被强杀（Ctrl+C / 断网 / 机器重启）导致 `finally` 没跑完：按失败输出里的 id，或在后台用内容前缀 `QA feature-smoke`（反馈）和作者/内容 `QA feature-smoke`（评论）找到并删除/软删。
- **不可清理的痕迹**：本次登录/退出与反馈、评论审核操作会按服务端审计设计写入 `audit_logs`（如 `auth.login.success`、`auth.logout`、`admin.feedback.update`、`admin.feedback.delete`、`admin.comment.reject/approve/delete`），以及服务端访问日志与限流桶计数——这属于正常审计痕迹，脚本不会尝试删除。
- 测试只读第一篇 `published` 新闻的 id 并给它新增/审核/软删一条测试评论，不修改新闻的标题、正文、浏览量等字段。

### 5.8 验证记录（2026-12-26）

| 项目 | 命令 | 结果 |
| --- | --- | --- |
| JS 语法 | `node --check scripts/qa/feature-smoke.mjs` | 通过 |
| ESLint | `node node_modules\eslint\bin\eslint.js scripts\qa\feature-smoke.mjs` | 通过（无输出，exit 0） |
| 公开项线上 | `node scripts/qa/feature-smoke.mjs`（默认 `BASE_URL=https://xycg.online`，无 `QA_ADMIN_*`） | **5 通过 / 0 失败 / 1 跳过 / 共 6 项，exit 0**：三个管理 GET 未登录 401；`/feedback` 200 HTML；providers `email=true qq=false alipay=false inviteRequired=false requireVerifiedContact=true`；写路径按预期输出 `未提供 QA_ADMIN_*，跳过写路径测试` |
| 一键包装 | `powershell -NoProfile -ExecutionPolicy Bypass -File scripts\qa\run-all.ps1 -Feature`（PowerShell 5.1，未设置 `QA_ADMIN_*`） | **exit 0**：monitor 4/4 PASS；auth-smoke 10/10 PASS（`/api/user-data` 已上线，未登录返回 401）；feature-smoke 5 通过 / 1 跳过，exit 0；汇总 3 步全 PASS，耗时约 1.4s |
| 离线 mock 全链路 | 本地 mock HTTP 服务 + 异步 spawn 子进程，**102 条断言**（临时脚本，测试后已删除） | **全部通过**。覆盖：无凭据只读（0 次登录/写请求）；管理员全链路 21/21 PASS 且反馈清零、评论软删、会话退出、凭据/令牌不进输出；命令行凭据优先于环境变量；`need2fa` → 5 通过 / 0 失败 / 2 跳过，且 0 次写请求、0 次 `/2fa/verify`；密码错误 → 5/1/1、exit 1、0 写；反馈 DELETE 与评论 DELETE 首次 500 时 `finally` 清理成功并 exit 1；新评论默认 pending → 20/0/1；反馈 429 → 15/0/6 且评论链路照常；审计日志缺少本次登录 → FAIL；审计超时（`--timeout-ms 250`）→ FAIL 且仍完成清理与退出；参数错误/缺凭据文件/凭据不完整 → exit 2；`--credentials-file` 读 `ADMIN_*` 与 `QA_ADMIN_*`、环境变量与命令行优先级、`-- --env-file` 别名、密码不输出等 |
| 管理员全链路线上 | `QA_ADMIN_USERNAME=... QA_ADMIN_PASSWORD=... node scripts\qa\feature-smoke.mjs` | **未在本任务执行**：交付时没有可用的生产管理员凭据。预期在部署后得到 **21 通过 / 0 失败 / 0 跳过，exit 0**；若管理员已启用 TOTP 则为 **5 通过 / 0 失败 / 2 跳过，exit 0**。由 root 在发布后统一验证 |
| PowerShell 解析 | `[System.Management.Automation.Language.Parser]::ParseFile(...)` | `PARSE OK`；参数列表 `BaseUrl, TimeoutMs, WebhookUrl, NodePath, AllowUndeployed, SkipMonitor, SkipSmoke, Feature, Tests, Lint, Build`；文件保持 UTF-8 with BOM（首字节 `EF BB BF`） |

> 说明：以上“线上”结果反映 2026-12-26 02:21–02:25 CST 的线上状态。脚本已包含 `feature-smoke.mjs`，但 `.github/workflows/ci.yml` 的语法检查清单尚未加入它（本次写入范围不含 CI 文件）；CI 仍不访问线上，建议后续在 `ci.yml` 的 `node --check` 行追加 `scripts/qa/feature-smoke.mjs`。

相关文档：[备份与恢复](BACKUP_RESTORE.md)、[监控告警](MONITORING.md)。
