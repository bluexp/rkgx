import { getCachedChapters } from "./cache";
import { questionStemPreview } from "./security";

export async function getOriginalPracticeChapters(db: D1Database) {
  const [chapters, counts] = await Promise.all([
    getCachedChapters(db),
    db.prepare(`SELECT chapter_code, COUNT(*) AS question_count FROM questions
                WHERE bank_type = 'original' GROUP BY chapter_code`)
      .all<{ chapter_code: string; question_count: number }>(),
  ]);
  const byChapter = new Map(counts.results.map((row) => [row.chapter_code, row.question_count]));
  return chapters.map((chapter) => ({ ...chapter, question_count: byChapter.get(chapter.code) ?? 0 }));
}

const categoryRanges = [
  { title: "信息化与信息系统", from: 1, through: 5 },
  { title: "项目管理基础", from: 6, through: 7 },
  { title: "项目管理十大知识领域", from: 8, through: 17 },
  { title: "项目管理进阶", from: 18, through: 21 },
  { title: "组织治理与法规", from: 22, through: 24 },
];

export function originalPracticeCategories<T extends { ordinal: number }>(chapters: T[]) {
  return categoryRanges.map(({ title, from, through }) => ({
    title,
    chapters: chapters.filter((chapter) => chapter.ordinal >= from && chapter.ordinal <= through),
  })).filter((category) => category.chapters.length > 0);
}

export async function getOriginalPracticeSectionNames(db: D1Database, chapter?: string) {
  const sql = "SELECT chapter_path FROM articles WHERE series = 'study'";
  const query = chapter ? db.prepare(`${sql} AND chapter_code = ?`).bind(chapter) : db.prepare(sql);
  const rows = await query.all<{ chapter_path: string }>();
  const names = new Map<string, string>();
  for (const { chapter_path } of rows.results) {
    const section = chapter_path.split("→")[1]?.trim();
    const match = section?.match(/^(\d+\.\d+)\s+(.+)$/);
    if (match) names.set(match[1], match[2]);
  }
  return names;
}

export function originalPracticeSectionCode(section: string) {
  return section.split(".").slice(0, 2).join(".");
}

export function originalPracticeStemPreview(stem: string) {
  const text = stem.replace(/\s+/g, " ").trim();
  const sentenceEnd = text.search(/[。！？]/);
  const limit = 60;
  if (sentenceEnd >= 0 && sentenceEnd < text.length - 1 && sentenceEnd < limit) {
    return text.slice(0, sentenceEnd + 1);
  }
  return questionStemPreview(text, limit);
}
