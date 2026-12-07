import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { createMiddleware } from "hono/factory";
import { z } from "zod";
import { getSessionUser } from "@/lib/auth";
import {
  DEVELOPER_LIMITS, OPEN_API_ARTICLES, OPEN_API_ENDPOINTS, OPEN_API_PAPER_ID, OPEN_API_SAMPLE_QUESTIONS_ROUTE,
} from "@/lib/developer-api";
import { admitDeveloperRequest, createDeveloperKey, readDeveloperConsole } from "@/lib/developer-store";
import { checkRateLimit, FREE_QUESTION_LIMIT } from "@/lib/security";

type DeveloperEnv = {
  Bindings: { DB_USER: D1Database; DB_CONTENT: D1Database };
  Variables: { userId: string };
};

export const developerConsoleApp = new Hono<DeveloperEnv>();
export const openApiApp = new Hono<DeveloperEnv>();

for (const router of [developerConsoleApp, openApiApp]) {
  router.use("*", async (c, next) => {
    c.header("Cache-Control", "private, no-store");
    await next();
  });
  router.onError((error, c) => {
    console.error("Developer API request failed", c.req.method, error.name);
    return c.json({ ok: false, error: "service_unavailable", message: "服务暂时不可用，请稍后重试。" }, 503);
  });
}

// Console management uses browser sessions and the parent app's origin checks for writes.
developerConsoleApp.use("*", async (c, next) => {
  const user = await getSessionUser(c.env.DB_USER, c.req.header("cookie") ?? null);
  if (!user) return c.json({ ok: false, error: "auth_required", message: "请登录网站后继续。" }, 401);
  c.set("userId", user.id);
  await next();
});

developerConsoleApp.get("/", async (c) => {
  return c.json(await readDeveloperConsole(c.env.DB_USER, c.var.userId));
});

developerConsoleApp.post("/register", async (c) => {
  await c.env.DB_USER.prepare(
    "INSERT INTO developer_accounts (user_id) VALUES (?) ON CONFLICT(user_id) DO NOTHING",
  ).bind(c.var.userId).run();
  return c.json(await readDeveloperConsole(c.env.DB_USER, c.var.userId));
});

const keyInput = z.object({ name: z.string().trim().min(1).max(40).regex(/^[^\p{Cc}\p{Cf}]+$/u) });
developerConsoleApp.post("/keys", bodyLimit({
  maxSize: 1024,
  onError: (c) => c.json({ ok: false, error: "body_too_large", message: "密钥登记信息过长。" }, 413),
}), async (c) => {
  const input = keyInput.safeParse(await c.req.json<unknown>().catch(() => null));
  if (!input.success) return c.json({ ok: false, error: "invalid_key_name", message: "请输入 1 至 40 字的密钥名称。" }, 400);
  const db = c.env.DB_USER;
  const userId = c.var.userId;
  if (!await checkRateLimit(db, `developer:key-create:${userId}`, 15, 60)) {
    c.header("Retry-After", "60");
    return c.json({ ok: false, error: "rate_limited", message: "创建请求过于频繁，请稍后再试。" }, 429);
  }
  const created = await createDeveloperKey(db, userId, input.data.name);
  if (created) return c.json(created, 201);
  const state = await readDeveloperConsole(db, userId);
  if (!state.registeredAt) {
    return c.json({ ok: false, error: "registration_required", message: "请先注册开发者。" }, 403);
  }
  return c.json({ ok: false, error: "key_conflict", message: `请使用不同名称，或撤销旧密钥。每个账号最多保留 ${DEVELOPER_LIMITS.keys} 把密钥。` }, 409);
});

developerConsoleApp.delete("/keys/:id", async (c) => {
  const result = await c.env.DB_USER.prepare("DELETE FROM developer_api_keys WHERE id = ? AND user_id = ?")
    .bind(c.req.param("id"), c.var.userId).run();
  if (!result.meta.changes) return c.json({ ok: false, error: "not_found", message: "密钥已撤销或不存在。" }, 404);
  return c.json({ ok: true });
});

const requireDeveloperKey = createMiddleware<DeveloperEnv>(async (c, next) => {
  const admission = await admitDeveloperRequest(c.env.DB_USER, c.req.header("authorization"));
  if (admission.status === "invalid") {
    c.header("WWW-Authenticate", 'Bearer realm="rkgx-open-api"');
    return c.json({ ok: false, error: "invalid_api_key", message: "请提供有效的 API 密钥。" }, 401);
  }
  if (admission.status === "suspended") {
    return c.json({ ok: false, error: "account_suspended", message: "开发者所属网站账号暂时停用。" }, 403);
  }
  if (admission.status === "limited") {
    c.header("Retry-After", String(admission.retryAfter));
    return c.json({ ok: false, error: "rate_limited", message: "API 调用已达到当前时段的配额。" }, 429);
  }
  await next();
});

openApiApp.get(OPEN_API_ENDPOINTS.chapters, requireDeveloperKey, async (c) => {
  const { results } = await c.env.DB_CONTENT.prepare(
    `SELECT code, ordinal, title, print_start AS printStart, summary FROM chapters ORDER BY ordinal, code`,
  ).all();
  return c.json({ ok: true, items: results });
});

const positiveInteger = (max: number, defaultValue: number) => z.string().regex(/^[1-9]\d{0,4}$/)
  .default(String(defaultValue)).transform(Number).pipe(z.number().max(max));
const articlesQuery = z.object({
  series: z.enum(OPEN_API_ARTICLES.series).default(OPEN_API_ARTICLES.defaultSeries),
  chapter: z.string().regex(OPEN_API_ARTICLES.chapterPattern).optional(),
  page: positiveInteger(OPEN_API_ARTICLES.maxPage, OPEN_API_ARTICLES.defaultPage),
  limit: positiveInteger(OPEN_API_ARTICLES.maxLimit, OPEN_API_ARTICLES.defaultLimit),
});

openApiApp.get(OPEN_API_ENDPOINTS.articles, requireDeveloperKey, async (c) => {
  const query = articlesQuery.safeParse(c.req.query());
  if (!query.success) return c.json({ ok: false, error: "invalid_query", message: "请检查栏目、章节或分页参数。" }, 400);
  const { series, chapter, page, limit } = query.data;
  const { results } = await c.env.DB_CONTENT.prepare(
    `SELECT id, number, title, summary, chapter_code AS chapterCode, published_date AS publishedDate, route_slug AS slug
     FROM routed_articles WHERE series = ? AND route_slug IS NOT NULL ${chapter ? "AND chapter_code = ?" : ""}
     ORDER BY number, id LIMIT ? OFFSET ?`,
  ).bind(series, ...(chapter ? [chapter] : []), limit + 1, (page - 1) * limit)
    .all<{ id: string; number: number; title: string; summary: string; chapterCode: string | null; publishedDate: string; slug: string }>();
  const items = results.slice(0, limit).map(({ slug, ...article }) => ({
    ...article, url: `/${series}/${encodeURIComponent(slug)}/`,
  }));
  return c.json({ ok: true, series, page, limit, hasMore: results.length > limit, items });
});

openApiApp.get(OPEN_API_ENDPOINTS.papers, requireDeveloperKey, async (c) => {
  const { results } = await c.env.DB_CONTENT.prepare(
    `SELECT id, year, term, batch, subject, source_kind AS sourceKind, observed_numbers AS questionCount
     FROM papers WHERE subject = '综合知识' ORDER BY year DESC, term, batch, id`,
  ).all<{ id: string; year: number; term: string; batch: number; subject: string; sourceKind: string; questionCount: number }>();
  const items = results.map((paper) => ({ ...paper, url: `/exams/?paper=${encodeURIComponent(paper.id)}` }));
  return c.json({ ok: true, items });
});

const questionParts = z.array(z.object({ label: z.string().optional(), choices: z.record(z.string()) }));
function readQuestionParts(json: string) {
  try {
    const parts = questionParts.safeParse(JSON.parse(json));
    return parts.success ? parts.data : [];
  } catch {
    return [];
  }
}

openApiApp.get(OPEN_API_SAMPLE_QUESTIONS_ROUTE, requireDeveloperKey, async (c) => {
  const paperId = c.req.param("paperId");
  const db = c.env.DB_CONTENT;
  const paper = OPEN_API_PAPER_ID.test(paperId) && await db.prepare(
    "SELECT id FROM papers WHERE id = ? AND subject = '综合知识'",
  ).bind(paperId).first();
  if (!paper) return c.json({ ok: false, error: "not_found", message: "找不到该试卷。" }, 404);

  // Match the site's free slots before applying the publication filters.
  const { results } = await db.prepare(
    `SELECT id, source_number AS number, source_label AS label, question_type AS type, stem, parts_json AS partsJson, answer
     FROM (SELECT * FROM questions WHERE paper_id = ? ORDER BY source_number, id LIMIT ?)
     WHERE bank_type = 'general' AND review_status = 'published' AND is_scorable = 1 AND is_holdout = 0
     ORDER BY source_number, id`,
  ).bind(paperId, FREE_QUESTION_LIMIT).all<{
    id: string; number: number | null; label: string; type: string; stem: string; partsJson: string; answer: string;
  }>();
  const items = results.map(({ partsJson, ...question }) => ({
    ...question,
    parts: readQuestionParts(partsJson),
    url: `/exams/questions/${encodeURIComponent(question.id)}/?paper=${encodeURIComponent(paperId)}`,
  }));
  return c.json({ ok: true, paperId, items });
});

openApiApp.all("*", (c) => c.json({ ok: false, error: "not_found", message: "找不到此 API 路由。" }, 404));
