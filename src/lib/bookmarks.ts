export type ArticleBookmarkState = { count: number; bookmarked: number };

export function articleBookmarkStateQuery(db: D1Database, articleId: string, userId: string | null) {
  return db.prepare(
    `SELECT count(*) AS count, coalesce(max(user_id = ?), 0) AS bookmarked
     FROM bookmarks WHERE entity_type = 'article' AND entity_id = ?`
  ).bind(userId, articleId);
}
