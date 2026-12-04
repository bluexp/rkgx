[![GX 软考高项自学站官网，rkgx.cc](.github/assets/study-guide.svg)](https://rkgx.cc/)

# 软考高项自学站 · rkgx.cc

面向**信息系统项目管理师**考生的免费自学网站。学习内容按《信息系统项目管理师教程（第 4 版）》编排。第一次备考，可以从第 1 章的笔记读起。正在冲刺，可以直接选一套历年真题，或练习案例分析和论文。

**[进入自学站](https://rkgx.cc/)** · [网站使用指南](https://rkgx.cc/blog/how-to-use-rkgx/) · [部署方法](#部署方法) · [English overview](.github/README.en.md)

## 选一个入口开始

| 学习目标 | 入口与用法 |
| --- | --- |
| 读懂教材 | 按章读[学习笔记](https://rkgx.cc/study/)。遇到抽象概念时，翻到[教材改写版](https://rkgx.cc/notes/)看解释和例子。 |
| 检验掌握程度 | 学完一章，做一组[章节练习](https://rkgx.cc/learn/)。想按考期练习时，从[历年真题库](https://rkgx.cc/exams/)选卷，做完再看解析。 |
| 重做错题 | 登录后打开[错题复习](https://rkgx.cc/review/)，重新作答，检查上次卡住的知识点。 |
| 练案例分析 | 从[历年案例](https://rkgx.cc/exams/cases/)选一题，先写出作答要点，再对照参考答案查漏。 |
| 练论文写作 | 在[论文练习](https://rkgx.cc/exams/essays/)查题面、解析和教材页码。写完初稿后，可用 WorkBuddy 上的「高项论文专家」批改或对照改稿。 |

## 在手机上学

部分内容可先试读、试做。用微信扫描[官网首页](https://rkgx.cc/)的小程序码，登录同一账号，即可在网页和手机之间同步学习进度与错题。

## 我的理念

> **开源、免费，在一个足够细分的领域做到最好。**

我选择专注于软考高项备考。我的目标是把教材里的难点讲清楚，把真题答案的依据讲明白，让考生练完案例和论文后，知道下一次该怎么改。

## 技术栈

| 层级 | 实现 |
| --- | --- |
| 页面与交互 | Astro 5 在服务端渲染页面，Preact 驱动答题、搜索等交互组件，使用 TypeScript 开发。 |
| 接口 | 网页与正式版微信小程序共用部署在网站上的 Hono HTTPS API。Zod 校验请求参数。 |
| 数据 | Cloudflare D1 分库存放学习内容、用户记录和论文专家版本。Drizzle 描述表结构，SQL 迁移维护数据库，FTS5 提供全文检索。 |
| 运行与发布 | Cloudflare Workers 运行应用，Workers Static Assets 分发构建文件，Wrangler 管理发布。配置中另有 R2 媒体桶绑定。 |

## 部署方法

### 本地运行

准备 Node.js 22.12 或更高版本、npm 和 Python 3.10 或更高版本。首次拉取代码后，用锁文件安装依赖并初始化本地数据库。

```bash
git clone https://github.com/bluexp/rkgx.git
cd rkgx
npm ci
cp .dev.vars.example .dev.vars
npm run db:migrate:local
npm run dev
```

打开终端显示的本地地址。访问 `/api/v1/health`，应看到 `"ok": true`。首次启动时文章、题目和案例数量均为 0，导入学习内容后会显示实际数量。本地可使用示例配置中的模拟微信登录。

要检验发布包，先结束开发服务，再用本机域名启动 Worker 预览。

```bash
npm run check
npm run build
npm run preview -- --local-upstream localhost
```

### 发布到自己的 Cloudflare 账号

1. **创建云资源。** 在仓库根目录登录 Cloudflare，确认目标账号已开通 R2，再创建三个 D1 数据库和媒体桶。记下三个数据库各自的 ID。

   ```bash
   npx wrangler login
   npx wrangler whoami
   npx wrangler d1 create rkgx-content --update-config=false
   npx wrangler d1 create rkgx-user --update-config=false
   npx wrangler d1 create rkgx-expert-updates --update-config=false
   npx wrangler r2 bucket create rkgx-public-media --update-config=false
   ```

2. **绑定资源和域名。** 编辑 [wrangler.jsonc](wrangler.jsonc)，给 Worker 设置自己的 `name`。将三个新 ID 按顺序填入 `DB_CONTENT`、`DB_USER`、`DB_EXPERT_UPDATES` 的 `database_id`，并核对 `MEDIA_PUBLIC.bucket_name` 对应的桶。仓库脚本按上述数据库名称执行迁移。将 `vars.SITE_ORIGIN` 和 [Astro 配置](astro.config.mjs)的 `site` 设为自己的 HTTPS 地址。使用自定义域名时，将 `routes` 改为自己 Cloudflare 区域内的域名。如果使用 `workers.dev`，移除原有 `routes`，设置 `"workers_dev": true`，并使用该 Worker 的完整地址。若启用 www 跳转或论文 MCP，还需更新 [Worker 入口](worker.ts)和 [MCP 端点](src/pages/api/essay-mcp.ts)中相应的站点地址。

3. **配置生产密钥。** 保持 `vars.DEV_MOCK_WECHAT` 为字符串 `"false"`。运行以下命令，按提示输入为该站点单独生成的 32 字节随机密钥。首次创建时，Wrangler 可能会提示创建同名 Worker。微信登录按启用的方式配置对应 App ID、App Secret 或回调 Token。网页授权与扫码配置见[本地变量示例](.dev.vars.example)，小程序登录使用 `WECHAT_MINIAPP_APP_ID` 和 `WECHAT_MINIAPP_APP_SECRET`。线上敏感值通过 [Workers Secrets](https://developers.cloudflare.com/workers/configuration/secrets/) 设置。

   ```bash
   npx wrangler secret put SESSION_SECRET
   ```

4. **迁移、发布并验收。** 确认配置指向自己的资源后执行以下命令。发布脚本会重新构建并上传 Worker 和静态文件。打开自己域名的 `/api/v1/health`，核对 `ok`、`site` 和 `counts`，再打开首页。

   ```bash
   npm run db:migrate:remote
   npm run deploy
   ```

### 导入学习内容（可选）

公开仓库包含源码和数据库迁移。完整笔记、题库及配图来自单独维护的内容工作区。持有配套源数据时，可用 `npm run export:content` 生成 `data/seed_content.sql`。已有兼容的 SQL 文件也可以直接导入。以下命令以**刚完成迁移的本地内容库**为例。

```bash
npx wrangler d1 execute rkgx-content --local --file=data/seed_content.sql
```

首次填充自己的云端内容库时，把 `--local` 改为 `--remote`。项目导出器生成的 SQL 会先清空原有文章、题目及索引，再写入新数据。已有内容的站点应先备份内容库。

## 反馈与开源

题目、解析或教材页码有误，可以在对应学习页面点「内容勘误」。遇到网站问题或有功能建议，欢迎提交到 [GitHub Issues](https://github.com/bluexp/rkgx/issues)。

网站代码采用 [MIT 许可证](LICENSE)。如果这个项目对你的备考有帮助，欢迎点个 **Star**，也欢迎分享给一起备考的朋友。
