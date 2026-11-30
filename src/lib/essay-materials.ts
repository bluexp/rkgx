export interface EssaySummary {
  id: string;
  year: number;
  term: "上" | "下";
  batch: number;
  title: string;
}

interface EssayContents {
  lead: string;
  requirements: { label: string; text: string }[];
  notes: string;
  analysis: string[];
  keywords: string[];
  references: { section: string; pages: number[]; topic: string; note: string }[];
}

export type EssayMaterial = EssaySummary & EssayContents;

const sorted = "ORDER BY year DESC, term DESC, batch ASC";

export async function listEssayMaterials(db: D1Database) {
  const { results } = await db.prepare(
    `SELECT id, year, term, batch, title FROM essay_materials ${sorted}`
  ).all<EssaySummary>();
  return results;
}

export async function readEssayMaterial(db: D1Database, id: string): Promise<EssayMaterial | null> {
  const row = await db.prepare(
    "SELECT id, year, term, batch, title, material_json FROM essay_materials WHERE id = ?"
  ).bind(id).first<EssaySummary & { material_json: string }>();
  if (!row) return null;
  const { material_json, ...summary } = row;
  const { lead, requirements, notes, analysis, keywords, references } = JSON.parse(material_json) as EssayContents;
  return { ...summary, lead, requirements, notes, analysis, keywords, references };
}

export function essayPeriod(paper: EssaySummary) {
  return `${paper.year} 年${paper.term}半年${paper.batch ? ` · 第 ${paper.batch} 批` : ""}`;
}

export function essayPath(id: string) {
  return `/exams/essays/${id}/`;
}

function normalize(text: string) {
  return text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

interface EssaySearch {
  query?: string;
  year?: number;
  term?: "上" | "下";
  batch?: number;
}

export async function searchEssayMaterials(db: D1Database, filter: EssaySearch) {
  const query = filter.query?.trim() || "";
  const year = filter.year ?? (Number(query.match(/20\d{2}/u)?.[0]) || null);
  const term = filter.term ?? (query.includes("上半年") ? "上" : query.includes("下半年") ? "下" : null);
  const batch = filter.batch ?? (Number(query.match(/第\s*([1-9])\s*批/u)?.[1]) || null);
  const topic = normalize(query.replace(/20\d{2}(?:\s*年)?|[上下]半年|第\s*[1-9]\s*批|论文(?:写作|试题|真题)?/gu, ""));
  const { results } = await db.prepare(
    `SELECT id, year, term, batch, title, json_extract(material_json, '$.keywords') AS keywords
     FROM essay_materials
     WHERE (?1 IS NULL OR year = ?1) AND (?2 IS NULL OR term = ?2) AND (?3 IS NULL OR batch = ?3)
     ${sorted}`
  ).bind(year, term, batch).all<EssaySummary & { keywords: string }>();

  return results.flatMap(({ keywords, ...paper }) => {
    const title = normalize(paper.title);
    const aliases = (JSON.parse(keywords) as string[]).map(normalize);
    const score = paper.id === query || title === topic ? 100 :
      !topic ? 1 : topic.includes(title) || title.includes(topic) ? 80 :
      Math.max(0, ...aliases.map(alias => topic.includes(alias) || alias.includes(topic) ? alias.length : 0));
    return score > 0 ? [{ paper, score }] : [];
  }).sort((a, b) => b.score - a.score).slice(0, 8).map(({ paper }) => paper);
}
