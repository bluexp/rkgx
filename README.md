# rkgx — 软考高项（信息系统项目管理师）在线自学平台

[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](./LICENSE)

基于 **Astro 5 (SSR) + Preact + Hono API + Drizzle ORM + Cloudflare Workers / D1 / R2** 构建的全栈在线学习与刷题平台，线上站点：[https://rkgx.cc](https://rkgx.cc)。

## 核心特性

- **多维学习与刷题体系**：支持学习笔记、教材改写版、历年真题、按章练习、下午案例分析、计算专题、原创练习与错题间隔复测（Day +1 / Day +7）。
- **微信多模式认证**：支持微信服务号网页授权 OAuth2、微信开放平台扫码、公众号 6 位验证码自动登录（含 180 天免登滑动续期）以及可选自定义账号密码登录。
- **双币激励与排行榜**：内置防刷幂等积分账本（打卡、阅读、刷题、错题复测、首次完善资料、勘误等）与 **GX 币**机制；支持次日凌晨 01:00（北京时间）自动结算昨日积分 Top 5（当日积分 > 500）发放 GX 币并发送站内信通知，配套礼品商城与兑换核销。
- **站内信、内容勘误与管理后台**：文档阅读量统计、一键内容勘误直达工单、学员活动轨迹追踪、双币治理与商城配置。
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
npm run preview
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
# 会话签名密钥
openssl rand -hex 32 | npx wrangler secret put SESSION_SECRET

# 微信公众号回调 Token（6 位验证码登录）
npx wrangler secret put WECHAT_CALLBACK_TOKEN

# 可选：微信服务号 OAuth2 / 开放平台扫码
npx wrangler secret put WECHAT_MP_APP_ID
npx wrangler secret put WECHAT_MP_APP_SECRET
npx wrangler secret put WECHAT_OPEN_APP_ID
npx wrangler secret put WECHAT_OPEN_APP_SECRET
```

### 3. 执行云端迁移与发布

```bash
npm run db:migrate:remote
npm run deploy
```

---

## 开源协议

本项目基于 [MIT License](./LICENSE) 开源。
