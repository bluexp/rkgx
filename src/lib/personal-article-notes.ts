import { isArticleHighlight } from "./article-highlight-data";
import { readArticleHighlights } from "./article-highlight-store";

export const PERSONAL_NOTE_MAX_LENGTH = 500;
const PAGE_SIZE = 20;

export function isPersonalNoteArticleId(value: string) {
  return /^(study|notes)-\d{3,}$/.test(value);
}

type NoteSource = {
  series: "study" | "notes";
  slug: string | null;
  title: string;
};

export type PersonalNoteSummary = {
  articleId: string;
  title: string;
  source: NoteSource | null;
  preview: string;
};

export type PersonalNote = Omit<PersonalNoteSummary, "preview"> & {
  excerpts: string[];
  text: string;
  revision: number;
};

async function readSources(db: D1Database, articleIds: string[]) {
  const { results } = await db.prepare(
    `SELECT id, series, route_slug AS slug, COALESCE(NULLIF(subject, ''), title) AS title
     FROM routed_articles WHERE id IN (${articleIds.map(() => "?").join(",")}) AND series IN ('study', 'notes')`
  ).bind(...articleIds).all<NoteSource & { id: string }>();
  return new Map(results.map(({ id, series, slug, title }) => [id, { series, slug, title }]));
}

function noteHeading(articleId: string, source: NoteSource | undefined) {
  return { articleId, title: source?.title || articleId, source: source ?? null };
}

export async function listPersonalNotes(db: D1Database, content: D1Database, userId: string, after = "") {
  const { results } = await db.prepare(
    `WITH note_articles AS (
       SELECT article_id FROM article_highlights WHERE user_id = ?1 AND article_id > ?2
       UNION
       SELECT article_id FROM personal_article_notes WHERE user_id = ?1 AND article_id > ?2
       ORDER BY article_id LIMIT ?3
     )
     SELECT a.article_id, SUBSTR(COALESCE(NULLIF(TRIM(n.note_text), ''),
       CASE WHEN json_valid(h.marks_json) THEN json_extract(h.marks_json, '$[0].quote') END, ''), 1, 161) AS preview
     FROM note_articles a
     LEFT JOIN personal_article_notes n ON n.user_id = ?1 AND n.article_id = a.article_id
     LEFT JOIN article_highlights h ON h.user_id = ?1 AND h.article_id = a.article_id
     ORDER BY a.article_id`
  ).bind(userId, after, PAGE_SIZE + 1).all<{ article_id: string; preview: string }>();
  const page = results.slice(0, PAGE_SIZE);
  const sources = page.length ? await readSources(content, page.map((row) => row.article_id)) : new Map<string, NoteSource>();
  return {
    items: page.map(({ article_id, preview }): PersonalNoteSummary => {
      const characters = [...preview];
      return {
        ...noteHeading(article_id, sources.get(article_id)),
        preview: characters.length > 160 ? `${characters.slice(0, 160).join("")}…` : preview,
      };
    }),
    next: results.length > PAGE_SIZE ? page.at(-1)!.article_id : null,
  };
}

export async function readPersonalNote(db: D1Database, content: D1Database, userId: string, articleId: string): Promise<PersonalNote | null> {
  const [sources, highlights, row] = await Promise.all([
    readSources(content, [articleId]),
    readArticleHighlights(db, userId, articleId),
    db.prepare("SELECT note_text, revision FROM personal_article_notes WHERE user_id = ? AND article_id = ?")
      .bind(userId, articleId).first<{ note_text: string; revision: number }>(),
  ]);
  const source = sources.get(articleId);
  if (!source && !row && !highlights.revision) return null;
  return {
    ...noteHeading(articleId, source),
    excerpts: highlights.marks.filter(isArticleHighlight).sort((a, b) => a.start - b.start).map((mark) => mark.quote),
    text: row?.note_text ?? "",
    revision: row?.revision ?? 0,
  };
}
