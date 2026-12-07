import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { getSessionUser } from "@/lib/auth";
import { isArticleHighlight, MAX_ARTICLE_HIGHLIGHTS, type HighlightSnapshot } from "@/lib/article-highlight-data";
import { readArticleHighlights } from "@/lib/article-highlight-store";

type Env = {
  Bindings: { DB_CONTENT: D1Database; DB_USER: D1Database };
  Variables: { userId: string; articleId: string };
};

export const articleHighlightsApp = new Hono<Env>();

articleHighlightsApp.use("/:articleId", async (c, next) => {
  c.header("Cache-Control", "private, no-store");
  const user = await getSessionUser(c.env.DB_USER, c.req.header("cookie") ?? null);
  if (!user || c.req.header("x-rkgx-highlight-account") !== user.id) {
    return c.json({ error: "auth_required", message: "请重新打开文章并登录后同步重点。" }, 401);
  }
  const articleId = c.req.param("articleId");
  const article = /^(study|notes)-\d{3,}$/.test(articleId) && await c.env.DB_CONTENT.prepare(
    "SELECT 1 FROM articles WHERE id = ? AND series IN ('study', 'notes') AND body_html <> ''"
  ).bind(articleId).first();
  if (!article) return c.json({ error: "article_unavailable", message: "这篇文章暂时无法保存重点。" }, 404);
  c.set("userId", user.id);
  c.set("articleId", articleId);
  await next();
});

articleHighlightsApp.get("/:articleId", async (c) => {
  return c.json(await readArticleHighlights(c.env.DB_USER, c.var.userId, c.var.articleId));
});

articleHighlightsApp.put("/:articleId", bodyLimit({
  maxSize: 2 * 1024 * 1024,
  onError: (c) => c.json({ error: "highlights_too_large", message: "标记内容过多，请先移除部分标记。" }, 413),
}), async (c) => {
  const body = await c.req.json<Partial<HighlightSnapshot>>().catch(() => null);
  const revision = body?.revision;
  const marks = body?.marks;
  if (typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 0
      || !Array.isArray(marks) || marks.length > MAX_ARTICLE_HIGHLIGHTS || !marks.every(isArticleHighlight)) {
    return c.json({ error: "invalid_highlights", message: "标记内容无效，请重新选择文字。" }, 400);
  }
  const payload = JSON.stringify(marks.map(({ color, start, quote, before, after }) => (
    { color, start, quote, before, after }
  )));
  // Insert the first snapshot or update only the revision the reader saw.
  const db = c.env.DB_USER;
  const result = revision === 0
    ? await db.prepare(
      "INSERT INTO article_highlights (user_id, article_id, revision, marks_json) VALUES (?, ?, 1, ?) ON CONFLICT DO NOTHING"
    ).bind(c.var.userId, c.var.articleId, payload).run()
    : await db.prepare(
      "UPDATE article_highlights SET revision = revision + 1, marks_json = ? WHERE user_id = ? AND article_id = ? AND revision = ?"
    ).bind(payload, c.var.userId, c.var.articleId, revision).run();
  if (!result.meta.changes) return c.json({ error: "highlight_conflict" }, 409);
  return c.json({ revision: revision + 1 });
});
