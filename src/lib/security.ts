import { beijingDate } from "./points";

const DAILY_CONTENT_QUOTAS = { article: 60, question: 300, case: 25 } as const;
const BURST_CONTENT_LIMITS = { article: 10, question: 25, case: 10 } as const;
const ARTICLE_TEN_MINUTE_WINDOW = { seconds: 600, max: 12 } as const;
const ARTICLE_OPEN_WINDOWS = [{ seconds: 60, max: 4 }, ARTICLE_TEN_MINUTE_WINDOW] as const;
const RECENT_ARTICLE_OPENS = `FROM content_access_daily
  WHERE biz_date IN (?, ?) AND actor_key = ? AND kind = 'article' AND created_at > ?`;
const ARTICLE_SUSPENSION_SECONDS = 7 * 86_400;
export const FREE_QUESTION_LIMIT = 3;
export const MIN_ARTICLE_READING_SECONDS = 30;

export function getClientIp(req: Request | { header: (name: string) => string | undefined }): string {
  const value = "header" in req ? req.header("cf-connecting-ip") : req.headers.get("cf-connecting-ip");
  return value?.trim().slice(0, 64) || "local";
}

export function escapeHtml(str: string): string {
  return str.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

export function safeSnippetHtml(raw: string): string {
  return escapeHtml(raw).replaceAll("[[MARK_S]]", "<mark>").replaceAll("[[MARK_E]]", "</mark>");
}

export function safeHref(raw: string | null | undefined): string {
  const value = raw?.trim() || "";
  if (!value || /[\u0000-\u001f\u007f\\]/.test(value)) return "";
  if (value.startsWith("/") && !value.startsWith("//")) return value;
  if (!/^https?:\/\//i.test(value)) return "";
  try {
    const url = new URL(value);
    return url.username || url.password ? "" : url.href;
  } catch {
    return "";
  }
}

export async function checkRateLimit(
  dbUser: D1Database, bucketKey: string, limit: number, windowSec: number
): Promise<boolean> {
  const now = Math.floor(Date.now() / 1000);
  const row = await dbUser.prepare(
    `INSERT INTO rate_limits (bucket_key, hit_count, expires_at) VALUES (?, 1, ?)
     ON CONFLICT(bucket_key) DO UPDATE SET
       hit_count = CASE WHEN rate_limits.expires_at <= ? THEN 1 ELSE rate_limits.hit_count + 1 END,
       expires_at = CASE WHEN rate_limits.expires_at <= ? THEN excluded.expires_at ELSE rate_limits.expires_at END
     WHERE rate_limits.expires_at <= ? OR rate_limits.hit_count < ?
     RETURNING hit_count`
  ).bind(bucketKey, now + windowSec, now, now, now, limit).first();
  return Boolean(row);
}

type ContentKind = keyof typeof DAILY_CONTENT_QUOTAS;
type ContentUser = { id: string; role: string };
type ContentDenial = { message: string; retryAfter: number; suspended?: boolean };

function isAutomatedArticleCandidate(request: Request): boolean {
  const { headers } = request;
  const purpose = `${headers.get("purpose") || ""} ${headers.get("sec-purpose") || ""} ${headers.get("x-moz") || ""}`;
  return request.method === "GET"
    && !/prefetch|prerender|preview/i.test(purpose)
    && headers.get("sec-fetch-mode") !== "navigate"
    && headers.get("sec-fetch-user") !== "?1"
    && !/\btext\/html\b/i.test(headers.get("accept") || "");
}

async function checkArticleBulkSuspension(
  db: D1Database, userId: string, actor: string, articleId: string, now: Date, bizDate: string,
): Promise<boolean> {
  const nowSec = Math.floor(now.getTime() / 1000);
  const cutoff = nowSec - ARTICLE_TEN_MINUTE_WINDOW.seconds;
  const previousDate = beijingDate(new Date(now.getTime() - 86_400_000));
  const cutoffIso = new Date(now.getTime() - ARTICLE_TEN_MINUTE_WINDOW.seconds * 1000).toISOString();

  const [, suspension] = await db.batch([
    db.prepare(
      `INSERT INTO article_limit_observations (user_id, article_id, observed_at)
       SELECT ?, ?, ?
       WHERE NOT EXISTS (
         SELECT 1 FROM content_access_daily WHERE actor_key = ? AND kind = 'article' AND entity_id = ?
       ) AND (
         (SELECT count(*) ${RECENT_ARTICLE_OPENS}) >= ?
         OR (SELECT count(*) FROM content_access_daily WHERE biz_date = ? AND actor_key = ? AND kind = 'article') >= ?
       )
       ON CONFLICT(user_id, article_id) DO UPDATE SET observed_at = excluded.observed_at
       WHERE article_limit_observations.observed_at <= ?`
    ).bind(
      userId, articleId, nowSec, actor, articleId,
      previousDate, bizDate, actor, cutoffIso, ARTICLE_TEN_MINUTE_WINDOW.max,
      bizDate, actor, DAILY_CONTENT_QUOTAS.article, cutoff,
    ),
    db.prepare(
      `WITH minutes AS (
         SELECT count(*) AS articles, min(observed_at) AS first_seen, max(observed_at) AS last_seen
         FROM article_limit_observations o
         WHERE o.user_id = ? AND o.observed_at > ? AND NOT EXISTS (
           SELECT 1 FROM content_access_daily WHERE actor_key = ? AND kind = 'article' AND entity_id = o.article_id
         )
         GROUP BY observed_at / 60
       ), evidence AS (
         SELECT sum(articles) AS distinct_articles, sum(articles >= 3) AS active_minutes,
                max(last_seen) - min(first_seen) AS span
         FROM minutes
       )
       INSERT INTO user_suspensions (user_id, started_at, suspended_until, reason, source)
       SELECT u.id, ?, ?, '10 分钟内有 ' || e.distinct_articles || ' 篇不同受限正文的请求被拦截，持续 ' || e.span || ' 秒',
              'article_bulk'
       FROM users u, evidence e
       WHERE u.id = ? AND u.role = 'learner'
         AND e.distinct_articles >= 24 AND e.active_minutes >= 3 AND e.span >= 120
       ON CONFLICT(user_id) DO UPDATE SET
         started_at = excluded.started_at, suspended_until = excluded.suspended_until,
         reason = excluded.reason, source = excluded.source
       WHERE user_suspensions.suspended_until <= excluded.started_at
       RETURNING user_id`
    ).bind(userId, cutoff, actor, nowSec, nowSec + ARTICLE_SUSPENSION_SECONDS, userId),
    db.prepare(
      `INSERT OR IGNORE INTO content_limit_events (biz_date, user_id, kind, reason, created_at)
       SELECT ?, user_id, 'article', 'auto_suspension', ? FROM user_suspensions
       WHERE user_id = ? AND started_at = ? AND source = 'article_bulk'`
    ).bind(bizDate, now.toISOString(), userId, nowSec),
  ]);
  return suspension.results.length > 0;
}

/** Charge the same entity ID against the same account on web and mini-program. */
export async function checkContentScrapeGuard(
  dbUser: D1Database, user: ContentUser | null | undefined, kind: ContentKind, entityId: string,
  protectedArticleRequest?: Request,
): Promise<ContentDenial | null> {
  if (!user) return null;
  const actor = `u:${user.id}`;
  const now = new Date();
  const bizDate = beijingDate(now);
  const nowIso = now.toISOString();
  const recordLimit = async (reason: "burst" | "daily", denial: ContentDenial): Promise<ContentDenial> => {
    await dbUser.prepare(
      `INSERT OR IGNORE INTO content_limit_events (biz_date, user_id, kind, reason, created_at)
       VALUES (?, ?, ?, ?, ?)`
    ).bind(bizDate, user.id, kind, reason, nowIso).run();
    if (kind === "article" && user.role === "learner" && protectedArticleRequest
      && isAutomatedArticleCandidate(protectedArticleRequest)) {
      try {
        if (await checkArticleBulkSuspension(dbUser, user.id, actor, entityId, now, bizDate)) {
          return {
            message: "检测到持续批量请求受限正文，账号暂时停用 7 天。",
            retryAfter: ARTICLE_SUSPENSION_SECONDS,
            suspended: true,
          };
        }
      } catch (error) {
        console.error("Article suspension evaluation failed", error);
      }
    }
    return denial;
  };
  if (user.role !== "admin" && !await checkRateLimit(dbUser, `content:${kind}:${actor}`, BURST_CONTENT_LIMITS[kind], 60)) {
    return recordLimit("burst", { message: "访问频率过快，请稍后再试。", retryAfter: 60 });
  }

  const max = DAILY_CONTENT_QUOTAS[kind];
  const articleWindows = kind === "article" && user.role !== "admin" ? ARTICLE_OPEN_WINDOWS : [];
  const previousDate = beijingDate(new Date(now.getTime() - 86_400_000));
  const windows = articleWindows.map(({ seconds, max }) => ({
    seconds,
    max,
    params: [previousDate, bizDate, actor, new Date(now.getTime() - seconds * 1000).toISOString()] as const,
  }));
  const insert = dbUser.prepare(
    `INSERT OR IGNORE INTO content_access_daily (biz_date, actor_key, kind, entity_id, created_at)
     SELECT ?, ?, ?, ?, ?
     WHERE ? = 1 OR (
       (SELECT count(*) FROM content_access_daily WHERE biz_date = ? AND actor_key = ? AND kind = ?) < ?
       ${windows.map(() => `AND (SELECT count(*) ${RECENT_ARTICLE_OPENS}) < ?`).join("\n       ")}
     )`
  ).bind(
    bizDate, actor, kind, entityId, nowIso, user.role === "admin" ? 1 : 0, bizDate, actor, kind, max,
    ...windows.flatMap(({ params, max }) => [...params, max]),
  );
  const existing = dbUser.prepare(
    "SELECT 1 FROM content_access_daily WHERE biz_date = ? AND actor_key = ? AND kind = ? AND entity_id = ?"
  ).bind(bizDate, actor, kind, entityId);
  const [, access] = await dbUser.batch([insert, existing]);
  if (access.results.length) return null;

  if (windows.length > 0) {
    const [today, ...recent] = await dbUser.batch<{ opens: number; oldest?: string }>([
      dbUser.prepare("SELECT count(*) AS opens FROM content_access_daily WHERE biz_date = ? AND actor_key = ? AND kind = 'article'")
        .bind(bizDate, actor),
      ...windows.map(({ params }) => dbUser.prepare(`SELECT count(*) AS opens, min(created_at) AS oldest ${RECENT_ARTICLE_OPENS}`)
        .bind(...params)),
    ]);
    if ((today.results[0]?.opens ?? 0) < max) {
      const retryAfter = Math.max(1, ...windows.map(({ max, seconds }, i) => {
        const stats = recent[i].results[0];
        if (!stats?.oldest || stats.opens < max) return 0;
        return Math.ceil((Date.parse(stats.oldest) - now.getTime()) / 1000) + seconds;
      }));
      return recordLimit("burst", {
        message: "短时间内打开的新文章过多，请稍后再打开新文章。已打开的文章仍可复习。", retryAfter,
      });
    }
  }

  const nextMidnight = Date.parse(`${bizDate}T00:00:00+08:00`) + 86_400_000;
  return recordLimit("daily", {
    message: "今日浏览的新内容已达上限，已读内容仍可复习。明日 00:00 恢复。",
    retryAfter: Math.ceil((nextMidnight - now.getTime()) / 1000),
  });
}

export function contentLimitResponse(denial: ContentDenial, json = false): Response {
  const status = denial.suspended ? 403 : 429;
  const headers = { "Cache-Control": "private, no-store", "Retry-After": String(denial.retryAfter) };
  if (json) return Response.json({
    ok: false, error: denial.suspended ? "account_suspended" : "content_limit", message: denial.message,
  }, { status, headers });
  return new Response(denial.message, { status, headers: { ...headers, "Content-Type": "text/plain; charset=utf-8" } });
}

type QuestionGroup = { id: string; paper_id: string | null; chapter_code: string | null; bank_type: string };
const QUESTION_ORDER = "ORDER BY source_number ASC, id ASC";

export async function isFreeGuestQuestion(db: D1Database, row: QuestionGroup): Promise<boolean> {
  const lookups = [];
  if (row.paper_id) lookups.push(db.prepare(
    `SELECT id FROM questions WHERE paper_id = ? ${QUESTION_ORDER} LIMIT ?`
  ).bind(row.paper_id, FREE_QUESTION_LIMIT));
  if (row.chapter_code) lookups.push(db.prepare(
    `SELECT id FROM questions WHERE chapter_code = ? AND bank_type = ? ${QUESTION_ORDER} LIMIT ?`
  ).bind(row.chapter_code, row.bank_type, FREE_QUESTION_LIMIT));
  if (!lookups.length) return false;
  const results = await db.batch<{ id: string }>(lookups);
  return results.some(({ results }) => results.some(({ id }) => id === row.id));
}

export async function getFreeGuestQuestionIds(db: D1Database): Promise<Set<string>> {
  const result = await db.prepare(
    `SELECT id FROM (
       SELECT id, row_number() OVER (PARTITION BY paper_id ${QUESTION_ORDER}) AS position
       FROM questions WHERE paper_id IS NOT NULL AND paper_id <> ''
       UNION ALL
       SELECT id, row_number() OVER (PARTITION BY chapter_code, bank_type ${QUESTION_ORDER}) AS position
       FROM questions WHERE chapter_code IS NOT NULL AND chapter_code <> ''
     ) WHERE position <= ?`
  ).bind(FREE_QUESTION_LIMIT).all<{ id: string }>();
  return new Set(result.results.map(({ id }) => id));
}

export function questionStemPreview(stem: string, limit = 18): string {
  const text = stem.replace(/\s+/g, " ").trim();
  const chars = Array.from(text);
  return chars.length ? `${chars.slice(0, Math.min(limit, chars.length - 1)).join("")}…` : "";
}

export function questionListStem(stem: string, locked = false): string {
  if (locked) return questionStemPreview(stem);
  const text = stem.replace(/\s+/g, " ").trim();
  const firstPeriod = text.indexOf("。");
  return firstPeriod === -1 ? text : text.slice(0, firstPeriod + 1);
}

export async function userWatermark(dbUser: D1Database, userId: string | undefined, secret: string | undefined): Promise<string> {
  if (!userId || !secret) return "";
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const bytes = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(`rkgx-watermark-v1:${userId}`)));
  const bits = Array.from(bytes.slice(0, 8), (n) => n.toString(2).padStart(8, "0")).join("");
  await dbUser.prepare("INSERT OR IGNORE INTO content_watermarks (fingerprint, user_id) VALUES (?, ?)")
    .bind(bits, userId).run();
  return `\u200D${bits.replaceAll("0", "\u200B").replaceAll("1", "\u200C")}\u200D`;
}

export function readWatermark(sample: string): string | null {
  const marker = sample.match(/\u200D([\u200B\u200C]{64})\u200D/)?.[1];
  return marker ? marker.replaceAll("\u200B", "0").replaceAll("\u200C", "1") : null;
}

export function watermarkHtml(html: string, tag: string): string {
  if (!html || !tag) return html;
  return /<\/p\s*>/i.test(html) ? html.replace(/<\/p\s*>/gi, (end) => tag + end) : html + tag;
}

export function watermarkText(value: string, tag: string): string {
  if (!value || !tag) return value;
  return value.split("\n").map((line) => line.trim() ? line + tag : line).join("\n");
}

export function applySecurityHeaders(headers: Headers): void {
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("X-Frame-Options", "DENY");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  headers.set(
    "Content-Security-Policy",
    "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self' data:; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
  );
}

export async function cleanupExpiredSecurityRecords(db: D1Database): Promise<void> {
  const now = new Date();
  const iso = now.toISOString();
  const oldestDate = beijingDate(new Date(now.getTime() - 7 * 86_400_000));
  // A 30-day trend looks back a further seven days for its oldest rolling window.
  const oldestActivityDay = beijingDate(new Date(now.getTime() - 36 * 86_400_000));
  await db.batch([
    db.prepare("DELETE FROM rate_limits WHERE expires_at <= ?").bind(Math.floor(now.getTime() / 1000)),
    db.prepare("DELETE FROM wechat_login_codes WHERE expires_at <= ?").bind(iso),
    db.prepare("DELETE FROM sessions WHERE expires_at <= ?").bind(iso),
    db.prepare(
      `INSERT INTO member_activity_access_days (biz_date, user_id, last_opened_at)
       SELECT a.biz_date, u.id, max(julianday(a.created_at))
       FROM content_access_daily a JOIN users u ON u.id = substr(a.actor_key, 3)
       WHERE a.biz_date >= ?1 AND a.biz_date < ?2 AND a.kind IN ('article', 'question', 'case')
         AND substr(a.actor_key, 1, 2) = 'u:' AND julianday(a.created_at) IS NOT NULL
       GROUP BY a.biz_date, u.id
       ON CONFLICT(biz_date, user_id) DO UPDATE SET last_opened_at = max(last_opened_at, excluded.last_opened_at)`
    ).bind(oldestActivityDay, oldestDate),
    db.prepare("DELETE FROM content_access_daily WHERE biz_date < ?").bind(oldestDate),
    db.prepare("DELETE FROM member_activity_access_days WHERE biz_date < ?").bind(oldestActivityDay),
    db.prepare("DELETE FROM article_limit_observations WHERE observed_at <= ?")
      .bind(Math.floor(now.getTime() / 1000) - ARTICLE_TEN_MINUTE_WINDOW.seconds),
    db.prepare("DELETE FROM content_limit_events WHERE biz_date < ?")
      .bind(beijingDate(new Date(now.getTime() - 30 * 86_400_000))),
  ]);
}
