export const WEB_ARTICLE_PREVIEW_COUNT = 5;
export const MINI_ARTICLE_PREVIEW_COUNT = 6;

export function notesIndexPage(search: URLSearchParams): number {
  const page = search.get("page") || "";
  return search.get("chapter") === "all" && /^[1-9]\d{0,5}$/.test(page) ? Number(page) : 1;
}

type ArticleSeries = "study" | "notes" | "blog";

type RoutedArticle = {
  id: string;
  series: ArticleSeries;
  number: number | null;
  route_slug: string;
  title: string;
  subject: string;
  summary: string;
  chapter_code: string;
  chapter_path: string;
  reading_time: string;
  version: string;
  published_url: string;
  published_date: string;
  body_html: string;
  practice_question: string;
  practice_answer: string;
  textbook_ref: string;
};

export function isRetiredArticleNumber(slug: string): boolean {
  return /^\d+$/.test(slug) && Number(slug) > WEB_ARTICLE_PREVIEW_COUNT;
}

export async function findRoutedArticle(
  db: D1Database, series: ArticleSeries, slug: string, miniapp = false,
): Promise<RoutedArticle | null> {
  if (series === "blog") {
    return db.prepare("SELECT * FROM routed_articles WHERE series = 'blog' AND slug = ? LIMIT 1")
      .bind(slug).first<RoutedArticle>();
  }
  if (/^r-[0-9a-f]{16}$/.test(slug)) {
    return db.prepare(
      `SELECT * FROM routed_articles
       WHERE id = (SELECT article_id FROM article_route_keys WHERE route_key = ?)
         AND series = ? AND route_slug = ?`
    ).bind(slug, series, slug).first<RoutedArticle>();
  }
  if (!/^\d+$/.test(slug)) return null;
  if (miniapp) {
    // The Mini Program has one additional public trial article with a published numeric link.
    return db.prepare(
      `SELECT * FROM routed_articles WHERE series = ? AND slug = ?
       AND id IN (SELECT id FROM articles WHERE series = ? ORDER BY number, rowid LIMIT ?)`
    ).bind(series, slug, series, MINI_ARTICLE_PREVIEW_COUNT).first<RoutedArticle>();
  }
  const number = Number(slug);
  if (number > WEB_ARTICLE_PREVIEW_COUNT) return null;
  return db.prepare("SELECT * FROM routed_articles WHERE series = ? AND number = ? LIMIT 1")
    .bind(series, number).first<RoutedArticle>();
}

export async function getMiniArticlePreviewIds(db: D1Database, series: string): Promise<Set<string>> {
  const { results } = await db.prepare(
    "SELECT id FROM articles WHERE series = ? ORDER BY number, rowid LIMIT ?"
  ).bind(series, MINI_ARTICLE_PREVIEW_COUNT).all<{ id: string }>();
  return new Set(results.map(({ id }) => id));
}
