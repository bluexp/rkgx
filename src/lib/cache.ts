/**
 * Lightweight Worker-isolate cache for read-only D1 metadata & chapter TOC
 * plus cache-generation stamping covering BOTH Worker deploys and D1-only updates.
 *
 * Max propagation delay after a D1-only content update:
 *   - Edge cache key stamp refreshes within META_TTL_MS (60s)
 *   - Browser max-age on public HTML is 60s
 *   -> Worst-case public page freshness delay <= 120s (and 0s on Worker deploy).
 */

declare const __RKGX_BUILD_STAMP__: string | undefined;

export const BUILD_STAMP =
  typeof __RKGX_BUILD_STAMP__ === "string" && __RKGX_BUILD_STAMP__ ? __RKGX_BUILD_STAMP__ : "dev";

const META_TTL_MS = 60 * 1000;

export interface ChapterMeta {
  code: string;
  ordinal: number;
  title: string;
}

let cachedMeta: { expiresAt: number; data: Record<string, string> } | null = null;
let cachedChapters: { expiresAt: number; data: ChapterMeta[] } | null = null;

export function invalidateLocalContentCache() {
  cachedMeta = null;
  cachedChapters = null;
}

export async function getCachedSiteMeta(dbContent: D1Database): Promise<Record<string, string>> {
  const now = Date.now();
  if (cachedMeta && cachedMeta.expiresAt > now) {
    return cachedMeta.data;
  }
  const rows = await dbContent
    .prepare("SELECT key, value FROM site_meta")
    .all<{ key: string; value: string }>();
  const data = Object.fromEntries((rows.results || []).map((r) => [r.key, r.value]));
  cachedMeta = { expiresAt: now + META_TTL_MS, data };
  return data;
}

export async function getCachedChapters(dbContent: D1Database): Promise<ChapterMeta[]> {
  const now = Date.now();
  if (cachedChapters && cachedChapters.expiresAt > now) {
    return cachedChapters.data;
  }
  const rows = await dbContent
    .prepare("SELECT code, ordinal, title FROM chapters ORDER BY ordinal")
    .all<ChapterMeta>();
  const data = rows.results || [];
  cachedChapters = { expiresAt: now + META_TTL_MS, data };
  return data;
}

export function formatVersionLabel(m: Record<string, string>, fallback = ""): string {
  if (m.study_version && m.notes_version && m.exam_bank_version) {
    return `内容版本 ${m.release_date || ""} · 笔记 v${m.study_version} · 改写 v${m.notes_version} · 题库 v${m.exam_bank_version}`;
  }
  return fallback;
}

export async function getCachedVersionLabel(
  dbContent: D1Database | undefined,
  fallback = ""
): Promise<string> {
  if (!dbContent) return fallback;
  try {
    const m = await getCachedSiteMeta(dbContent);
    return formatVersionLabel(m, fallback);
  } catch {}
  return fallback;
}

export async function getCachedContentStamp(dbContent: D1Database | undefined): Promise<string> {
  if (!dbContent) return BUILD_STAMP;
  try {
    const m = await getCachedSiteMeta(dbContent);
    const rev = m.content_revision || m.release_date || "0";
    const vers = `${m.study_version || "0"}.${m.notes_version || "0"}.${m.exam_bank_version || "0"}`;
    const counts = `${m.study_count || "0"}.${m.notes_count || "0"}.${m.blog_count || "0"}`;
    return `${BUILD_STAMP}_${rev}_${vers}_${counts}`.replace(/[^a-zA-Z0-9._-]/g, "");
  } catch {
    return BUILD_STAMP;
  }
}
