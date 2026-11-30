# rkgx — 软考高项（信息系统项目管理师）在线自学平台

[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](./LICENSE)

基于 **Astro 5 (SSR) + Preact + Hono API + Drizzle ORM + Cloudflare Workers / D1 / R2** 构建的全栈在线学习与刷题平台，线上站点：[https://rkgx.cc](https://rkgx.cc)。

## 核心特性

- **多维学习与刷题体系**：支持学习笔记、教材改写版、历年真题、按章练习、下午案例分析、计算专题、原创练习与错题间隔复测（Day +1 / Day +7）。
- **微信多模式认证**：支持微信服务号网页授权 OAuth2、微信开放平台扫码、公众号 6 位验证码自动登录（含 180 天免登滑动续期）以及可选自定义账号密码登录。
- **双币激励与排行榜**：内置防刷幂等积分账本（打卡、阅读、刷题、错题复测、首次完善资料、勘误等）与 **GX 币**机制；支持次日凌晨 01:00（北京时间）自动结算昨日积分 Top 5（当日积分 > 500）发放 GX 币并发送站内信通知，配套礼品商城与兑换核销。
- **站内信、内容勘误与管理后台**：文档阅读量统计、一键内容勘误直达工单、学员活动轨迹追踪、双币治理与商城配置。
- **登录与访问加固**：公众号验证码绑定发起浏览器并一次核销，网页登录、管理员登录和受限内容有服务端限流。
- **边缘性能与缓存**：Cloudflare Workers 智能放置 + 匿名公开页边缘缓存（带内容版本戳自动失效）+ `www` / HTTP 规范化 301 跳转。

> **说明**：本开源仓库仅包含网站全栈源码、D1 数据库迁移脚本与部署配置，不包含受版权保护的教材全文、真题原稿及线上用户数据。

---

## 技术栈

| 层级 | 技术 |
| --- | --- |
| 框架与渲染 | Astro 5 (`@astrojs/cloudflare`, SSR) + Preact 交互岛 |
| 后端 API | Hono + Zod + Web Crypto (PBKDF2 / SHA-256) |
| 数据库与存储 | Cloudflare D1 (`rkgx-content` + `rkgx-user`) + Drizzle ORM + R2 |
| 运行与部署 | Cloudflare Workers + Wrangler |

---

## 本地开发与预览

```bash
npm install
cp .dev.vars.example .dev.vars

# 1. 初始化本地双 D1 表结构
npm run db:migrate:local

# 2. （可选）若有本地内容 SQL，导入到 rkgx-content
# npx wrangler d1 execute rkgx-content --local --file=data/seed_content.sql

# 3. 类型检查与构建
npm run check
npm run build

# 4. 在本地 Cloudflare Workers (workerd) 中预览
npm run preview -- --infer-origin-from-routes false
```

在 `.dev.vars` 中设置 `DEV_MOCK_WECHAT=true` 后，可在 `/login/` 一键使用模拟微信账号体验完整学习、错题复习与积分流程。

---

## 自托管部署到 Cloudflare

### 1. 创建云端资源

```bash
npx wrangler login

# 创建双 D1 数据库
npx wrangler d1 create rkgx-content --location apac
npx wrangler d1 create rkgx-user --location apac

# 创建媒体 R2 桶（可选）
npx wrangler r2 bucket create rkgx-public-media
```

将上述命令返回的 `database_id` 替换到 `wrangler.jsonc` 中，并将 `routes` 与 `vars.SITE_ORIGIN` 修改为你自己的域名。

### 2. 配置生产 Secrets

```bash
# 创建新站时配置服务端密钥，供内容水印等功能使用
openssl rand -hex 32 | npx wrangler secret put SESSION_SECRET

# 微信公众号回调 Token（6 位验证码登录）
npx wrangler secret put WECHAT_CALLBACK_TOKEN

# 可选：微信服务号 OAuth2 / 开放平台扫码
npx wrangler secret put WECHAT_MP_APP_ID
npx wrangler secret put WECHAT_MP_APP_SECRET
npx wrangler secret put WECHAT_OPEN_APP_ID
npx wrangler secret put WECHAT_OPEN_APP_SECRET

# 启用微信小程序登录时配置
npx wrangler secret put WECHAT_MINIAPP_APP_ID
npx wrangler secret put WECHAT_MINIAPP_APP_SECRET
```

### 3. 执行云端迁移与发布

首次部署可用 `npm run db:migrate:remote` 初始化 D1 数据库。已有站点升级时先检查待迁移记录，只迁移本次涉及的数据库。2026-11-28 的安全版本依赖用户库迁移 `0010_security_and_anti_scrape.sql`。

```bash
npm run check
npm run build
npx wrangler deploy --dry-run
npx wrangler d1 migrations list rkgx-user --remote
npx wrangler d1 migrations apply rkgx-user --remote
npx wrangler deploy --keep-vars
```

发布后核对首页、公开试读、搜索、小程序题单、`robots.txt`、`sw.js` 与 `/api/v1/health`。用测试账号确认公众号验证码登录、改密、角色变更及题库试做。应用发布和 Cloudflare 区域规则分别配置。若需紧急恢复 Worker，先核对目标版本的数据库兼容性和访问策略，再执行 `npx wrangler rollback`。

文章图表随 Worker 静态资源发布。构建从同级项目内的 `公众号同步站/study-figures.json`、`textbook-media/` 和 `rewrite_diagrams.py` 生成图表关联及资源。首次运行类型检查前可执行 `python3 scripts/prepare_article_media.py`。发布核对包含试读图、登录后续表、原创图解与文章访问权限。

本地概念库更新后，在 `cloud-app` 目录重新生成两端词表，再构建发布。

```bash
python3 ../真题库/export_learning_concepts.py
node scripts/sync-learning-concepts.mjs
```

## 高项论文专家版本记录

论文页从 `rkgx-expert-updates` 读取版本号、状态、状态日期和逐项更新。新增版本或核实 WorkBuddy 状态有变化时，在 `migrations/expert-updates/` 增加迁移，执行 `npx wrangler d1 migrations apply rkgx-expert-updates --remote`。公开版以 WorkBuddy 分享页核对为准，迁移后刷新论文页即可看到记录。

## 认证、内容保护与缓存

| 项目 | 运行规则 |
| --- | --- |
| 公众号验证码 | 5 分钟有效。发起浏览器持有 HttpOnly Cookie，D1 只保存校验摘要。服务端在核销时确认状态和有效期 |
| 密码登录与会话 | 学员和管理员登录分别按 IP 和账号限流。学员改密保留当前会话并吊销其他会话。角色变更吊销目标账号的会话 |
| 访客权限 | 学习笔记和教材改写版在网页端各开放前 5 篇，在微信小程序各开放前 6 篇。题目按实际所属试卷或章节题库开放前 3 题，网页、题目 API 和答题提交共用规则。锁定题目的列表只输出短预览 |
| 学习访问额度 | 网页和小程序共用账号额度。每分钟文章 10 次、题目 25 次、案例 10 次。新文章另限滚动 60 秒 4 篇、滚动 10 分钟 12 篇。北京时间每天最多打开 60 篇新文章、300 道新题、25 道新案例。当天已打开的内容可以复习，仍适用请求频率限制 |
| 文章批量访问 | 自动停用只针对持续请求受限正文的学员账号。触及滚动 10 分钟或单日新篇额度后，10 分钟内至少 24 篇不同受限正文被拦截，且相关请求至少跨 120 秒、在至少 3 个分钟内各涉及 3 篇时，停用 7 天。普通网页导航、预加载及复习不计入，记录可在管理后台的内容访问限流中查阅 |
| 写请求与安全响应头 | 浏览器写操作校验同站来源。Worker 的动态响应增加防嵌套、MIME 嗅探防护、Referrer-Policy、Permissions-Policy 和基础 CSP |
| 阅读积分 | 打开正文至少 30 秒后可标记完读，每篇 10 分、每日最多 100 分。积分账本与余额在同一事务更新 |
| 搜索和留言 | 访客可搜索公开博客与读物、案例的元数据。公开博客摘要转义后保留高亮，受保护正文和题解通过详情权限读取。站内信链接限定站内路径或 HTTP(S) 地址 |
| 缓存与水印 | 匿名公开 GET 可共享缓存。API 响应私有，带会话的页面绕过共享缓存。Service Worker 只保存服务端标记为公开的阅读页，新版本激活时清理旧页面缓存。管理员可在站内活动中查询内容水印及账号限流记录 |

题单接口 `GET /api/v1/mp/questions` 传 `page` 或 `limit` 时分页，每页最多 30 条。旧客户端仍可读取兼容的简版题单。

### rkgx.cc 生产边缘配置

- WAF 对 `/study/`、`/notes/`、`/exams/`、`/learn/` 按 IP 限流。超过每 10 秒 25 次时拦截 10 秒，规则豁免 Cloudflare 已知自动程序。
- Worker 的 `CONTENT_IP_RATE_LIMIT` 按 Cloudflare 节点近似计算，每 IP 每 10 秒 45 次，覆盖上述学习路径与 API，公众号回调由自身鉴权。API 超限返回 `429`。
- Cloudflare 拦截 AI 搜索与训练爬虫。免费版 Bot Fight Mode 保持关闭，以便小程序和公众号回调正常使用。 [Cloudflare Bot Fight Mode 文档](https://developers.cloudflare.com/bots/get-started/bot-fight-mode/)

---

## 开源协议

本项目基于 [MIT License](./LICENSE) 开源。
