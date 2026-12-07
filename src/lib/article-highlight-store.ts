import type { HighlightSnapshot } from "./article-highlight-data";

export async function readArticleHighlights(db: D1Database, userId: string, articleId: string): Promise<HighlightSnapshot> {
  const row = await db.prepare(
    "SELECT revision, marks_json FROM article_highlights WHERE user_id = ? AND article_id = ?"
  ).bind(userId, articleId).first<{ revision: number; marks_json: string }>();
  return { revision: row?.revision ?? 0, marks: row ? JSON.parse(row.marks_json) : [] };
}
