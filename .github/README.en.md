[![Visit the GX study site](assets/study-guide.svg)](https://xxxtxmgls.com/)

# RKGX · Information System Project Manager exam guide

RKGX is a free Chinese-language study site for candidates taking China’s Information System Project Manager exam (软考高项). The study notes follow the fourth edition of the exam textbook. Start with the first chapter if you are new to the material, or go straight to a past paper if you are revising.

**[Open the study site](https://xxxtxmgls.com/)** · [Site guide in Chinese](https://xxxtxmgls.com/blog/how-to-use-rkgx/) · [Deployment](#deployment) · [简体中文](../README.md)

## Choose a starting point

| Goal | Where to start |
| --- | --- |
| Understand the textbook | Read the [chapter notes](https://xxxtxmgls.com/study/). For a different explanation or a worked example, try the [plain-language companion](https://xxxtxmgls.com/notes/). |
| Test what you know | Try the [chapter exercises](https://xxxtxmgls.com/learn/) after reading, or choose a [past exam](https://xxxtxmgls.com/exams/) and check the reasoning behind each answer. |
| Revisit mistakes | Sign in to [retry questions you missed](https://xxxtxmgls.com/review/). |
| Work through a case | Pick a [past case study](https://xxxtxmgls.com/exams/cases/) and outline your answer before reading the reference answer. |
| Practise essay writing | Browse [essay prompts and writing notes](https://xxxtxmgls.com/exams/essays/) with textbook page references. The 高项论文专家 assistant on WorkBuddy can review a draft or compare revisions. |

## Study Town and Labs

Study Town appears below the study links for visitors and directly below the navigation after sign-in. Choose from six outdoor scenes and two study rooms, then click or tap a character to see their learning activity. Each character represents a learner active within the past 24 hours. The roster refreshes every five minutes, and each scene can show up to 40 learners per group. [Study Town](https://xxxtxmgls.com/#town)

Sign in to see account nicknames, use 「找自己」 to find your character, or follow and send study partner requests to eligible learners. Following someone for the first time costs five study points. Detailed profiles are opt-in. [Study partners](https://xxxtxmgls.com/me/partners/)

Labs includes Study Town and interactive exercises on the critical path, earned value and completion forecasts, and case change control. [Labs](https://xxxtxmgls.com/labs/)

## Study on your phone

You can sample selected material before signing in. Scan the WeChat Mini Program code on the homepage and sign in with the same account to sync your progress and missed questions. After signing in, expand 「微信小程序与公众号」 to see the QR codes. [Homepage](https://xxxtxmgls.com/)

## Why I built RKGX

I want to keep this project open source, free, and focused on one exam. My aim is to explain difficult textbook concepts, show why an exam answer is correct, and help candidates see what to change the next time they write a case response or an essay.

## Technology stack

| Layer | Implementation |
| --- | --- |
| Pages and interactions | Astro 5 renders pages on the server. Preact powers interactive components such as quizzes and search. Both use TypeScript. |
| API | The web app and the production WeChat Mini Program share the site's Hono HTTPS API. Zod validates request parameters. |
| Data | Separate databases store study content, user records, and essay assistant releases. Production uses D1-compatible SQLite bindings. The repository also supports Cloudflare D1. Drizzle describes the schemas, SQL migrations maintain them, and FTS5 powers full-text search. |
| Hosting | Production runs on Tencent Cloud behind Nginx in a Workers-compatible runtime. The instructions below cover local development and deployment to your own Cloudflare account. |

## Deployment

### Run locally

Use Node.js 22.12 or later, npm, and Python 3.10 or later. Install the locked dependencies and initialise the local databases.

```bash
git clone https://github.com/bluexp/rkgx.git
cd rkgx
npm ci
cp .dev.vars.example .dev.vars
npm run db:migrate:local
npm run dev
```

Open the local address printed in the terminal. At `/api/v1/health`, look for `"ok": true`. Article, question, and case counts start at zero and reflect your dataset after import. The example configuration enables mock WeChat sign-in for local development.

To test the release build, stop the development server and preview the Worker using localhost as its origin.

```bash
npm run check
npm run build
npm run preview -- --local-upstream localhost
```

### Deploy to your Cloudflare account

1. **Create the resources.** From the repository root, sign in, check the target account, and enable R2 in that account. Create the three D1 databases and the media bucket. Record the ID for each database.

   ```bash
   npx wrangler login
   npx wrangler whoami
   npx wrangler d1 create rkgx-content --update-config=false
   npx wrangler d1 create rkgx-user --update-config=false
   npx wrangler d1 create rkgx-expert-updates --update-config=false
   npx wrangler r2 bucket create rkgx-public-media --update-config=false
   ```

2. **Set the bindings and domain.** In [wrangler.jsonc](../wrangler.jsonc), choose your Worker’s `name`. Set the `database_id` for `DB_CONTENT`, `DB_USER`, and `DB_EXPERT_UPDATES` to the corresponding IDs, in the order shown above. Check the `bucket_name` for `MEDIA_PUBLIC`. The migration scripts use the database names in the commands above. Set `vars.SITE_ORIGIN` and the [Astro configuration](../astro.config.mjs) `site` to your HTTPS origin. For a custom domain, replace the entries in `routes` with hostnames in your Cloudflare zone. For `workers.dev`, remove the existing `routes`, set `"workers_dev": true`, and use the full Worker URL as your origin. If you use the www redirect or essay MCP endpoint, update the site addresses in the [Worker entry point](../worker.ts) and [MCP endpoint](../src/pages/api/essay-mcp.ts) respectively.

3. **Configure production secrets.** Keep `vars.DEV_MOCK_WECHAT` set to the string `"false"`. Run the command below and enter a fresh 32-byte random secret for this site. Wrangler may offer to create the named Worker on first use. Configure the App ID, App Secret, or callback token for each WeChat sign-in method you enable. See the [example variables](../.dev.vars.example) for web and QR sign-in. Mini Program sign-in uses `WECHAT_MINIAPP_APP_ID` and `WECHAT_MINIAPP_APP_SECRET`. Store sensitive production values using [Workers Secrets](https://developers.cloudflare.com/workers/configuration/secrets/).

   ```bash
   npx wrangler secret put SESSION_SECRET
   ```

4. **Migrate, deploy, and verify.** Once the configuration points to your resources, run the commands below. The deploy script rebuilds and uploads the Worker and static assets. Open `/api/v1/health` on your domain, check `ok`, `site`, and `counts`, then open the homepage.

   ```bash
   npm run db:migrate:remote
   npm run deploy
   ```

### Import study content (optional)

The public repository contains the application source and database migrations. The full notes, question bank, and illustrations come from a separate content workspace. If you have the corresponding source data, run `npm run export:content` to generate `data/seed_content.sql`. You can also supply a compatible SQL file. To populate a **freshly migrated local content database**, run the following command.

```bash
npx wrangler d1 execute rkgx-content --local --file=data/seed_content.sql
```

To populate your own newly created cloud content database, change `--local` to `--remote`. SQL generated by the project’s exporter clears the existing articles, questions, and search index before loading the new data. Back up a populated content database before importing.

## Feedback and source code

Use the 内容勘误 link on a study page to report a mistake in a question, an explanation, or a textbook reference. For site issues and feature requests, use [GitHub Issues](https://github.com/bluexp/rkgx/issues).

The site’s source code is available under the [MIT License](../LICENSE). If RKGX helps you prepare, share it with another candidate or star the repository.
