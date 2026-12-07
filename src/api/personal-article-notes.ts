import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { getSessionUser } from "@/lib/auth";
import {
  isPersonalNoteArticleId, listPersonalNotes, PERSONAL_NOTE_MAX_LENGTH, readPersonalNote,
} from "@/lib/personal-article-notes";

type Env = {
  Bindings: { DB_CONTENT: D1Database; DB_USER: D1Database };
  Variables: { userId: string };
};

export const personalArticleNotesApp = new Hono<Env>();

personalArticleNotesApp.use("*", async (c, next) => {
  c.header("Cache-Control", "private, no-store");
  const readOnly = c.req.method === "GET" || c.req.method === "HEAD";
  const user = await getSessionUser(c.env.DB_USER, c.req.header("cookie") ?? null,
    readOnly ? c.req.header("authorization") : undefined);
  if (!user || (!readOnly && c.req.header("x-rkgx-note-account") !== user.id)) {
    return c.json({ error: "auth_required", message: "请登录后查看或编辑自己的笔记。" }, 401);
  }
  c.set("userId", user.id);
  await next();
});

personalArticleNotesApp.get("/", async (c) => {
  const after = c.req.query("after") ?? "";
  if (after && !isPersonalNoteArticleId(after)) return c.json({ error: "invalid_cursor" }, 400);
  return c.json(await listPersonalNotes(c.env.DB_USER, c.env.DB_CONTENT, c.var.userId, after));
});

personalArticleNotesApp.get("/:articleId", async (c) => {
  const articleId = c.req.param("articleId");
  if (!isPersonalNoteArticleId(articleId)) return c.json({ error: "article_unavailable" }, 404);
  const note = await readPersonalNote(c.env.DB_USER, c.env.DB_CONTENT, c.var.userId, articleId);
  if (!note) return c.json({ error: "article_unavailable", message: "这篇文章暂时无法打开。" }, 404);
  return c.json(note);
});

personalArticleNotesApp.put("/:articleId", bodyLimit({
  maxSize: 12 * 1024,
  onError: (c) => c.json({ error: "note_too_long", message: "个人笔记最多可写 500 字。" }, 413),
}), async (c) => {
  const articleId = c.req.param("articleId");
  if (!isPersonalNoteArticleId(articleId)) return c.json({ error: "article_unavailable" }, 404);
  const body = await c.req.json<{ revision?: unknown; text?: unknown }>().catch(() => null);
  const revision = body?.revision;
  const text = body?.text;
  if (typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 0
      || typeof text !== "string" || [...text].length > PERSONAL_NOTE_MAX_LENGTH) {
    return c.json({ error: "invalid_note", message: "个人笔记最多可写 500 字。" }, 400);
  }
  const { DB_CONTENT: content, DB_USER: db } = c.env;
  const userId = c.var.userId;
  if (revision === 0) {
    const article = await content.prepare("SELECT 1 FROM articles WHERE id = ? AND series IN ('study', 'notes')")
      .bind(articleId).first();
    const hadHighlights = !article && await db.prepare("SELECT 1 FROM article_highlights WHERE user_id = ? AND article_id = ?")
      .bind(userId, articleId).first();
    if (!article && !hadHighlights) return c.json({ error: "article_unavailable", message: "这篇文章暂时无法打开。" }, 404);
  }
  const result = revision === 0
    ? await db.prepare(
      "INSERT INTO personal_article_notes (user_id, article_id, note_text) VALUES (?, ?, ?) ON CONFLICT DO NOTHING"
    ).bind(userId, articleId, text).run()
    : await db.prepare(
      `UPDATE personal_article_notes SET note_text = ?, revision = revision + 1
       WHERE user_id = ? AND article_id = ? AND revision = ?`
    ).bind(text, userId, articleId, revision).run();
  if (result.meta.changes) return c.json({ revision: revision + 1 });
  const current = await db.prepare("SELECT note_text, revision FROM personal_article_notes WHERE user_id = ? AND article_id = ?")
    .bind(userId, articleId).first<{ note_text: string; revision: number }>();
  if (current?.note_text === text) return c.json({ revision: current.revision });
  return c.json({ error: "note_conflict", message: "个人文字已在其他页面更新。请复制当前草稿，再刷新核对。" }, 409);
});
