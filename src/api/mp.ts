import { Hono } from "hono";
import { mpPartnersApp } from "./mp-partners";
import { extractSessionToken, getSessionUser, sha256Hex } from "@/lib/auth";
import { canConfirmDeletion, deleteMemberAccount } from "@/lib/member-deletion";
import { bindMemberReferrer, ensureMemberReferral, findReferrer, readReferralStudentNumber, referralCodePattern, type MemberReferral } from "@/lib/member-referrals";
import { findRoutedArticle, getMiniArticlePreviewIds, isRetiredArticleNumber, MINI_ARTICLE_PREVIEW_COUNT } from "@/lib/article-routes";
import { articleBookmarkStateQuery, type ArticleBookmarkState } from "@/lib/bookmarks";
import { readArticleHighlights } from "@/lib/article-highlight-store";
import { formatVersionLabel, getCachedChapters, getCachedSiteMeta } from "@/lib/cache";
import { beijingDate } from "@/lib/points";
import { DAILY_LEADERBOARD_SQL } from "@/lib/leaderboard";
import { GX_DAILY_POINTS_PER_COIN, GX_DAILY_TOP_N } from "@/lib/gx-coins";
import { avatarByUrl, avatarGroups } from "@/lib/avatars";
import { readProfileRewards } from "@/lib/profile-rewards";
import { essayExpert } from "@/lib/essay-expert";
import { essayPeriod, listEssayMaterials, readEssayMaterial } from "@/lib/essay-materials";
import { readExpertVersionHistory } from "@/lib/expert-versions";
import { readExamReadiness } from "@/lib/exam-readiness";
import { getQuestionProgress } from "@/lib/question-progress";
import { formatStudentNumber, parseStudentNumber } from "@/lib/student-number";
import {
  getOriginalPracticeChapters, getOriginalPracticeSectionNames, originalPracticeCategories,
  originalPracticeSectionCode,
} from "@/lib/original-practice";
import {
  checkContentScrapeGuard, checkRateLimit, contentLimitResponse, getFreeGuestQuestionIds,
  isFreeGuestQuestion, questionListStem, userWatermark, watermarkHtml, watermarkText,
} from "@/lib/security";

export interface MpBindings {
  DB_CONTENT: D1Database;
  DB_USER: D1Database;
  DB_EXPERT_UPDATES: D1Database;
  MEDIA_PUBLIC: R2Bucket;
  SITE_ORIGIN: string;
  CONTENT_VERSION: string;
  SESSION_SECRET?: string;
}

const EXAM_GUEST_LIMIT = 3;

export const mpApp = new Hono<{ Bindings: MpBindings }>();
mpApp.route("/me/partners", mpPartnersApp);

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function getUserFromRequest(dbUser: D1Database, req: { header: (name: string) => string | undefined }) {
  return getSessionUser(dbUser, req.header("cookie") || null, req.header("authorization") || null);
}

async function getChapterPracticeRecords(dbUser: D1Database, dbContent: D1Database, userId: string) {
  const [chapters, counts] = await Promise.all([
    getCachedChapters(dbContent),
    dbUser.prepare(
      `SELECT chapter_code, count(*) AS total,
              sum(CASE WHEN is_correct = 1 THEN 1 ELSE 0 END) AS correct
       FROM attempts WHERE user_id = ? AND chapter_code <> ''
       GROUP BY chapter_code ORDER BY CAST(chapter_code AS INTEGER)`
    ).bind(userId).all<{ chapter_code: string; total: number; correct: number }>(),
  ]);
  const titles = new Map(chapters.map(({ code, title }) => [code, title]));
  return counts.results.map(({ chapter_code, total, correct }) => ({
    chapterCode: chapter_code,
    title: titles.get(chapter_code) || "",
    total,
    correct,
    rate: total > 0 ? Math.round((correct / total) * 100) : 0,
  }));
}

// ============================================================
// 1. Personalized / Guest Home Dashboard
// ============================================================
mpApp.get("/home", async (c) => {
  const db = c.env.DB_CONTENT;
  const dbUser = c.env.DB_USER;
  const user = await getUserFromRequest(dbUser, c.req);
  const today = beijingDate();

  const [meta, chapters, latestBlogRes] = await Promise.all([
    getCachedSiteMeta(db),
    getCachedChapters(db),
    db
      .prepare(
        "SELECT id, slug, title, summary, published_date FROM articles WHERE series = 'blog' ORDER BY published_date DESC, rowid ASC LIMIT 4"
      )
      .all<{ id: string; slug: string; title: string; summary: string; published_date: string }>(),
  ]);

  const versionLabel = formatVersionLabel(meta, c.env.CONTENT_VERSION || "");
  const bjHour = new Date(Date.now() + 8 * 3600 * 1000).getUTCHours();
  const greeting = bjHour < 11 ? "早上好" : bjHour < 14 ? "中午好" : bjHour < 18 ? "下午好" : "晚上好";

  const totalQuestions =
    Number(meta.general_count || 0) +
    Number(meta.original_count || 0) +
    Number(meta.textbook_ex_count || 0);

  let stats: {
    dueReviewCount: number;
    userAttemptCount: number;
    userCorrectCount: number;
    accuracy: number | null;
    todayAttemptCount: number;
    userReadDoneCount: number;
    todayPointsEarned: number;
    todayRankNo: number | null;
    checkedInToday: boolean;
    unreadInboxCount: number;
    recentViews: Array<{ articleId: string; series: string; title: string; slug: string }>;
    byChapter: Awaited<ReturnType<typeof getChapterPracticeRecords>>;
  } | null = null;

  if (user) {
    const todayUtcStart = new Date(`${today}T00:00:00+08:00`).toISOString();
    const [due, att, todayAtt, readDone, todayPts, recentViewsRes, unreadRow, byChapter] = await Promise.all([
      dbUser
        .prepare("SELECT count(*) AS cnt FROM review_queue WHERE user_id = ? AND stage < 3 AND due_at <= datetime('now')")
        .bind(user.id)
        .first<{ cnt: number }>(),
      dbUser
        .prepare("SELECT count(*) AS cnt, COALESCE(SUM(is_correct), 0) AS correct FROM attempts WHERE user_id = ?")
        .bind(user.id)
        .first<{ cnt: number; correct: number }>(),
      dbUser
        .prepare("SELECT count(DISTINCT question_id) AS cnt FROM attempts WHERE user_id = ? AND created_at >= ?")
        .bind(user.id, todayUtcStart)
        .first<{ cnt: number }>(),
      dbUser
        .prepare("SELECT count(*) AS cnt FROM point_ledger WHERE user_id = ? AND event_type = 'read'")
        .bind(user.id)
        .first<{ cnt: number }>(),
      dbUser
        .prepare("SELECT COALESCE(SUM(delta), 0) AS total FROM point_ledger WHERE user_id = ? AND biz_date = ? AND delta > 0")
        .bind(user.id, today)
        .first<{ total: number }>(),
      dbUser
        .prepare(
          `SELECT article_id, series, title, MAX(created_at) AS last_at
           FROM article_view_logs
           WHERE user_id = ?
           GROUP BY article_id
           ORDER BY last_at DESC
           LIMIT 3`
        )
        .bind(user.id)
        .all<{ article_id: string; series: string; title: string }>()
        .catch(() => ({ results: [] })),
      dbUser
        .prepare(
          `SELECT
            (SELECT count(*) FROM site_messages m
             WHERE m.is_published = 1
               AND (m.recipient_user_id IS NULL OR m.recipient_user_id = ?)
               AND NOT EXISTS (SELECT 1 FROM site_message_reads r WHERE r.message_id = m.id AND r.user_id = ?))
            +
            (SELECT count(*) FROM support_tickets t WHERE t.user_id = ? AND t.unread_by_user = 1) AS cnt`
        )
        .bind(user.id, user.id, user.id)
        .first<{ cnt: number }>()
        .catch(() => ({ cnt: 0 })),
      getChapterPracticeRecords(dbUser, db, user.id).catch(() => []),
    ]);

    const userAttemptCount = att?.cnt ?? 0;
    const userCorrectCount = att?.correct ?? 0;
    const todayPointsEarned = todayPts?.total ?? 0;

    let todayRankNo: number | null = null;
    if (todayPointsEarned > 0 && user.role === "learner") {
      const rankRow = await dbUser
        .prepare(
          `SELECT count(*) + 1 AS rk FROM (
             SELECT pl.user_id, SUM(pl.delta) AS pts
             FROM point_ledger pl
             JOIN users u ON u.id = pl.user_id
             WHERE u.role = 'learner' AND pl.biz_date = ? AND pl.delta > 0
             GROUP BY pl.user_id
             HAVING SUM(pl.delta) > ?
           )`
        )
        .bind(today, todayPointsEarned)
        .first<{ rk: number }>();
      todayRankNo = rankRow?.rk ?? null;
    }

    const rawViews = recentViewsRes.results || [];
    let recentViews: Array<{ articleId: string; series: string; title: string; slug: string }> = [];
    if (rawViews.length > 0) {
      const placeholders = rawViews.map(() => "?").join(",");
      const slugRows = await db
        .prepare(`SELECT id, series, route_slug AS slug FROM routed_articles WHERE id IN (${placeholders})`)
        .bind(...rawViews.map((v) => v.article_id))
        .all<{ id: string; series: string; slug: string }>();
      const slugMap = new Map((slugRows.results || []).map((r) => [r.id, r]));
      recentViews = rawViews
        .map((v) => ({
          articleId: v.article_id,
          series: v.series,
          title: v.title,
          slug: slugMap.get(v.article_id)?.slug || "",
        }))
        .filter((v) => Boolean(v.slug));
    }

    stats = {
      dueReviewCount: due?.cnt ?? 0,
      userAttemptCount,
      userCorrectCount,
      accuracy: userAttemptCount > 0 ? Math.round((userCorrectCount / userAttemptCount) * 100) : null,
      todayAttemptCount: todayAtt?.cnt ?? 0,
      userReadDoneCount: readDone?.cnt ?? 0,
      todayPointsEarned,
      todayRankNo,
      checkedInToday: user.lastCheckinDate === today,
      unreadInboxCount: unreadRow?.cnt ?? 0,
      recentViews,
      byChapter,
    };
  }

  return c.json({
    ok: true,
    authenticated: Boolean(user),
    user,
    greeting,
    today,
    versionLabel,
    meta: {
      studyCount: Number(meta.study_count || 120),
      notesCount: Number(meta.notes_count || 402),
      generalCount: Number(meta.general_count || 686),
      originalCount: Number(meta.original_count || 192),
      textbookExCount: Number(meta.textbook_ex_count || 225),
      totalQuestions: totalQuestions || 1103,
      caseCount: Number(meta.case_count || 33),
      calcTopicCount: Number(meta.calc_topic_count || 10),
      supplementCount: Number(meta.supplement_count || 28),
      figureCount: Number(meta.figure_count || 49),
    },
    chapters,
    blogs: latestBlogRes.results || [],
    stats,
  });
});

// ============================================================
// 2. Articles List & Detail (Study / Notes / Blog)
// ============================================================
mpApp.get("/articles", async (c) => {
  const series = (c.req.query("series") || "study").trim();
  if (!["study", "notes", "blog"].includes(series)) {
    return c.json({ error: "invalid_series" }, 400);
  }
  const chapter = (c.req.query("chapter") || "").trim();
  const page = Math.max(1, Number.parseInt(c.req.query("page") || "1", 10) || 1);
  const limit = Math.min(100, Math.max(10, Number.parseInt(c.req.query("limit") || "40", 10) || 40));
  const offset = (page - 1) * limit;

  const db = c.env.DB_CONTENT;
  const user = await getUserFromRequest(c.env.DB_USER, c.req);
  const isGuestRestricted = !user && (series === "study" || series === "notes");

  const where = chapter ? "WHERE series = ? AND chapter_code = ?" : "WHERE series = ?";
  const binds = chapter ? [series, chapter] : [series];
  const orderBy = series === "blog" ? "ORDER BY published_date DESC, article_rowid ASC" : "ORDER BY number ASC, article_rowid ASC";

  const [countRow, listRes, chapters, freeIds] = await Promise.all([
    db.prepare(`SELECT count(*) AS cnt FROM articles ${where}`).bind(...binds).first<{ cnt: number }>(),
    db
      .prepare(
        `SELECT id, series, number, route_slug AS slug, title, summary, chapter_code, chapter_path, reading_time, textbook_ref, published_date
         FROM routed_articles ${where} ${orderBy} LIMIT ? OFFSET ?`
      )
      .bind(...binds, limit, offset)
      .all<{
        id: string;
        series: string;
        number: number | null;
        slug: string;
        title: string;
        summary: string;
        chapter_code: string | null;
        chapter_path: string;
        reading_time: string;
        textbook_ref: string;
        published_date: string;
      }>(),
    getCachedChapters(db),
    isGuestRestricted ? getMiniArticlePreviewIds(db, series) : null,
  ]);

  const items = (listRes.results || []).map((row) => ({
    id: row.id,
    series: row.series,
    number: row.number,
    slug: row.slug,
    title: row.title,
    summary: row.summary,
    chapterCode: row.chapter_code || "",
    chapterPath: row.chapter_path || "",
    readingTime: row.reading_time || "",
    textbookRef: row.textbook_ref || "",
    publishedDate: row.published_date || "",
    locked: freeIds ? !freeIds.has(row.id) : false,
  }));

  return c.json({
    ok: true,
    series,
    chapter,
    page,
    limit,
    total: countRow?.cnt ?? items.length,
    guestLimit: isGuestRestricted ? MINI_ARTICLE_PREVIEW_COUNT : null,
    chapters,
    items,
  });
});

mpApp.get("/articles/:series/:slug", async (c) => {
  const series = c.req.param("series");
  const slug = c.req.param("slug");
  if (series !== "study" && series !== "notes" && series !== "blog") {
    return c.json({ error: "invalid_series" }, 400);
  }
  const db = c.env.DB_CONTENT;
  const dbUser = c.env.DB_USER;
  const user = await getUserFromRequest(dbUser, c.req);

  const row = await findRoutedArticle(db, series, slug, true);
  if (!row) {
    if (series !== "blog" && isRetiredArticleNumber(slug)) {
      return c.json({ error: "retired_article_url", message: "文章地址已更新，请从目录重新打开。" }, 410);
    }
    return c.json({ error: "not_found" }, 404);
  }

  if (!user && series !== "blog" && !(await getMiniArticlePreviewIds(db, series)).has(row.id)) {
    return c.json(
      {
        ok: false,
        locked: true,
        error: "login_required",
        title: row.title,
        message: `访客可试读前 ${MINI_ARTICLE_PREVIEW_COUNT} 篇。微信登录后可查看全部篇目。`,
      },
      403
    );
  }

  const protectedRequest = series !== "blog" && (row.number ?? 0) > MINI_ARTICLE_PREVIEW_COUNT && row.body_html
    ? c.req.raw : undefined;
  const denial = await checkContentScrapeGuard(dbUser, user, "article", row.id, protectedRequest);
  if (denial) return contentLimitResponse(denial, true);
  const watermark = series === "blog" ? "" : await userWatermark(dbUser, user?.id, c.env.SESSION_SECRET);
  const includeHighlights = user && series !== "blog" && c.req.query("includeHighlights") === "1";
  if (includeHighlights) c.header("Cache-Control", "private, no-store");

  const orderBy = series === "blog" ? "ORDER BY published_date DESC, article_rowid ASC" : "ORDER BY number ASC, article_rowid ASC";
  const [siblingsRes, viewRow, readDoneRow, bookmarkState, highlights] = await Promise.all([
    db
      .prepare(`SELECT route_slug AS slug, title, number FROM routed_articles WHERE series = ? ${orderBy}`)
      .bind(series)
      .all<{ slug: string; title: string; number: number | null }>(),
    dbUser
      .prepare("SELECT view_count FROM article_stats WHERE article_id = ? LIMIT 1")
      .bind(row.id)
      .first<{ view_count: number }>()
      .catch(() => null),
    user
      ? dbUser
          .prepare("SELECT 1 FROM point_ledger WHERE user_id = ? AND event_key = ? LIMIT 1")
          .bind(user.id, `read:${row.id}`)
          .first()
      : Promise.resolve(null),
    articleBookmarkStateQuery(dbUser, row.id, user?.id ?? null).first<ArticleBookmarkState>(),
    includeHighlights
      ? readArticleHighlights(dbUser, user.id, row.id).catch(() => null)
      : Promise.resolve(null),
  ]);

  const list = siblingsRes.results || [];
  const idx = list.findIndex((x) => x.slug === row.route_slug);
  const prev = idx > 0 ? list[idx - 1] : null;
  const next = idx >= 0 && idx < list.length - 1 ? list[idx + 1] : null;

  return c.json({
    ok: true,
    article: {
      id: row.id,
      series: row.series,
      number: row.number,
      slug: row.route_slug,
      title: row.title,
      subject: row.subject,
      summary: row.summary,
      chapterCode: row.chapter_code || "",
      chapterPath: row.chapter_path || "",
      readingTime: row.reading_time || "",
      version: row.version || "",
      publishedDate: row.published_date || "",
      bodyHtml: watermarkHtml(row.body_html || "", watermark),
      practiceQuestion: row.practice_question || "",
      practiceAnswer: watermarkText(row.practice_answer || "", watermark),
      textbookRef: row.textbook_ref || "",
    },
    viewCount: viewRow?.view_count ?? 0,
    readCompleted: Boolean(readDoneRow),
    bookmarked: Boolean(bookmarkState?.bookmarked),
    bookmarkCount: bookmarkState?.count ?? 0,
    ...(highlights ? { highlights } : {}),
    prev,
    next,
  });
});

// ============================================================
// 3. Exam Bank Overview, Questions, Cases, Calculations, Supplement, Figures
// ============================================================
mpApp.get("/exams/overview", async (c) => {
  const db = c.env.DB_CONTENT;
  const [meta, chapters, papersRes, chapterCountsRes] = await Promise.all([
    getCachedSiteMeta(db),
    getCachedChapters(db),
    db
      .prepare(
        `SELECT p.id, p.year, p.term, p.batch, p.subject, p.observed_numbers,
                (SELECT count(*) FROM questions q WHERE q.paper_id = p.id) AS q_count
         FROM papers p
         WHERE p.subject = '综合知识'
         ORDER BY p.year DESC, p.term DESC, p.batch ASC`
      )
      .all<{
        id: string;
        year: number;
        term: string;
        batch: number;
        subject: string;
        observed_numbers: number;
        q_count: number;
      }>(),
    db
      .prepare(
        `SELECT chapter_code, count(*) AS cnt
         FROM questions
         WHERE chapter_code IS NOT NULL AND chapter_code <> ''
         GROUP BY chapter_code`
      )
      .all<{ chapter_code: string; cnt: number }>(),
  ]);

  const chapterCountMap = Object.fromEntries((chapterCountsRes.results || []).map((r) => [r.chapter_code, r.cnt]));
  return c.json({
    ok: true,
    counts: {
      general: Number(meta.general_count || 686),
      original: Number(meta.original_count || 192),
      textbook: Number(meta.textbook_ex_count || 225),
      cases: Number(meta.case_count || 33),
      calculations: Number(meta.calc_topic_count || 10),
      supplement: Number(meta.supplement_count || 28),
      figures: Number(meta.figure_count || 49),
    },
    papers: (papersRes.results || []).map((p) => ({
      id: p.id,
      year: p.year,
      term: p.term,
      batch: p.batch,
      label: `${p.year}年${p.term}半年${p.batch ? `第${p.batch}批` : ""} · 综合知识`,
      questionCount: p.q_count,
    })),
    chapters: chapters.map((ch) => ({
      code: ch.code,
      title: ch.title,
      questionCount: chapterCountMap[ch.code] ?? 0,
    })),
  });
});

mpApp.get("/essays", async (c) => {
  const [papers, history] = await Promise.all([
    listEssayMaterials(c.env.DB_CONTENT),
    readExpertVersionHistory(c.env.DB_EXPERT_UPDATES),
  ]);
  return c.json({
    ok: true,
    papers: papers.map((paper) => ({ id: paper.id, title: paper.title, period: essayPeriod(paper) })),
    expert: {
      ...essayExpert,
      poster: { ...essayExpert.poster, url: new URL(essayExpert.poster.url, c.env.SITE_ORIGIN).href },
      ...history,
    },
  });
});

mpApp.get("/essays/:id", async (c) => {
  const paper = await readEssayMaterial(c.env.DB_CONTENT, c.req.param("id"));
  if (!paper) return c.json({ error: "未找到该论文题目" }, 404);
  return c.json({ ok: true, paper: { ...paper, period: essayPeriod(paper) } });
});

mpApp.get("/original-practice/chapters", async (c) => {
  const chapters = await getOriginalPracticeChapters(c.env.DB_CONTENT);
  return c.json({
    ok: true,
    total: chapters.reduce((sum, chapter) => sum + chapter.question_count, 0),
    chapterCount: chapters.length,
    categories: originalPracticeCategories(chapters),
  });
});

mpApp.get("/questions", async (c) => {
  const bank = (c.req.query("bank") || "general").trim();
  const paperId = (c.req.query("paperId") || "").trim();
  const chapter = (c.req.query("chapter") || "").trim();
  const db = c.env.DB_CONTENT;
  const dbUser = c.env.DB_USER;
  const user = await getUserFromRequest(dbUser, c.req);
  const practice = !paperId && bank === "original" && Boolean(chapter) && c.req.query("display") === "practice";

  const withPagination = c.req.query("page") !== undefined || c.req.query("limit") !== undefined;
  const page = Math.max(1, Math.min(10_000, Number.parseInt(c.req.query("page") || "1", 10) || 1));
  const limit = Math.max(1, Math.min(30, Number.parseInt(c.req.query("limit") || "30", 10) || 30));
  // Older mini-program builds use the full roster for their answer sheet.
  const offset = withPagination ? (page - 1) * limit : 0;

  let where: string;
  let order = "source_number ASC, id ASC";
  let binds: string[];
  const validBank = ["original", "textbook", "general"].includes(bank);
  if (paperId) {
    where = "paper_id = ?";
    binds = [paperId];
  } else if (chapter && validBank) {
    where = "chapter_code = ? AND bank_type = ?";
    binds = [chapter, bank];
  } else if (chapter) {
    where = "chapter_code = ?";
    binds = [chapter];
    order = "CASE bank_type WHEN 'general' THEN 1 WHEN 'original' THEN 2 ELSE 3 END, " + order;
  } else if (validBank) {
    where = "bank_type = ?";
    binds = [bank];
    order = "CAST(COALESCE(chapter_code, '99') AS INTEGER), " + order;
  } else {
    return c.json({ error: "missing_filter" }, 400);
  }
  const [countRow, freeIds, rowsRes, sectionNames] = await Promise.all([
    db.prepare(`SELECT count(*) AS total FROM questions WHERE ${where}`).bind(...binds).first<{ total: number }>(),
    user ? Promise.resolve(null) : getFreeGuestQuestionIds(db),
    db.prepare(
      `SELECT id, bank_type, paper_id, chapter_code, section_code, textbook_print_page, source_number,
              source_label, question_type, stem
       FROM questions WHERE ${where} ORDER BY ${order} LIMIT ? OFFSET ?`
    ).bind(...binds, withPagination ? limit : paperId || chapter ? -1 : 250, offset)
    .all<{
      id: string;
      bank_type: string;
      paper_id: string | null;
      chapter_code: string | null;
      section_code: string;
      textbook_print_page: number | null;
      source_number: number | null;
      source_label: string;
      question_type: string;
      stem: string;
    }>(),
    practice ? getOriginalPracticeSectionNames(db, chapter) : null,
  ]);

  const rows = rowsRes.results || [];
  const progress = await getQuestionProgress(dbUser, user?.id, rows);

  const isGuest = !user;
  const items = rows.map((q, idx) => {
    const locked = freeIds !== null && !freeIds.has(q.id);
    const record = progress.get(q.id);
    const sectionCode = originalPracticeSectionCode(q.section_code);
    const stemPreview = questionListStem(q.stem, locked);
    return {
      id: q.id,
      index: offset + idx + 1,
      bankType: q.bank_type,
      paperId: q.paper_id || "",
      chapterCode: q.chapter_code || "",
      sectionCode: q.section_code || "",
      textbookPrintPage: q.textbook_print_page,
      sourceNumber: q.source_number,
      sourceLabel: q.source_label || `第 ${q.source_number ?? idx + 1} 题`,
      questionType: q.question_type || "单选题",
      stemPreview,
      status: record ? (record.isCorrect ? "correct" : "wrong") : "unanswered",
      attemptCount: record?.count ?? 0,
      locked,
      ...(practice ? {
        practiceSection: sectionCode,
        practiceSectionTitle: sectionNames?.get(sectionCode) || "",
        practicePreview: stemPreview,
      } : {}),
    };
  });

  return c.json({
    ok: true,
    total: countRow?.total ?? items.length,
    ...(withPagination ? { page, limit, hasMore: offset + items.length < (countRow?.total ?? 0) } : {}),
    guestLimit: isGuest ? EXAM_GUEST_LIMIT : null,
    items,
  });
});

mpApp.get("/questions/:id", async (c) => {
  const qid = c.req.param("id");
  const db = c.env.DB_CONTENT;
  const dbUser = c.env.DB_USER;
  const user = await getUserFromRequest(dbUser, c.req);

  const row = await db
    .prepare("SELECT * FROM questions WHERE id = ? LIMIT 1")
    .bind(qid)
    .first<{
      id: string;
      bank_type: string;
      paper_id: string | null;
      chapter_code: string | null;
      section_code: string;
      textbook_print_page: number | null;
      source_number: number | null;
      source_label: string;
      question_type: string;
      stem: string;
      parts_json: string;
      answer: string;
      explanation: string;
      review_status: string;
      is_scorable: number;
      stem_table_json: string | null;
      sources_json: string;
    }>();

  if (!row) return c.json({ error: "not_found" }, 404);

  if (!user && !await isFreeGuestQuestion(db, row)) {
    return c.json(
      {
        ok: false,
        locked: true,
        error: "login_required",
        message: `访客每组可试做前 ${EXAM_GUEST_LIMIT} 题。微信登录后可查看全部题目与解析。`,
      },
      403
    );
  }

  const denial = await checkContentScrapeGuard(dbUser, user, "question", row.id);
  if (denial) return contentLimitResponse(denial, true);
  const watermark = await userWatermark(dbUser, user?.id, c.env.SESSION_SECRET);

  const paperParam = c.req.query("paperId") === row.paper_id ? row.paper_id : null;
  const chapterParam = c.req.query("chapter") === row.chapter_code ? row.chapter_code : null;
  // User-selected group affects navigation only.
  let siblingIds: string[] = [];
  if (paperParam || (!chapterParam && row.paper_id)) {
    const pid = paperParam || row.paper_id!;
    const siblings = await db
      .prepare("SELECT id FROM questions WHERE paper_id = ? ORDER BY source_number ASC, id ASC")
      .bind(pid)
      .all<{ id: string }>();
    siblingIds = (siblings.results || []).map((x) => x.id);
  } else if (chapterParam || row.chapter_code) {
    const ch = chapterParam || row.chapter_code!;
    const siblings = await db
      .prepare("SELECT id FROM questions WHERE chapter_code = ? AND bank_type = ? ORDER BY source_number ASC, id ASC")
      .bind(ch, row.bank_type)
      .all<{ id: string }>();
    siblingIds = (siblings.results || []).map((x) => x.id);
  }

  const pos = siblingIds.indexOf(row.id);
  const [bmRow, lastAttempt, reviewRow, progress] = await Promise.all([
    user
      ? dbUser
          .prepare("SELECT 1 FROM bookmarks WHERE user_id = ? AND entity_type = 'question' AND entity_id = ? LIMIT 1")
          .bind(user.id, row.id)
          .first()
      : Promise.resolve(null),
    user
      ? dbUser
          .prepare(
            "SELECT selected_answer, is_correct, is_guessed, created_at FROM attempts WHERE user_id = ? AND question_id = ? ORDER BY created_at DESC LIMIT 1"
          )
          .bind(user.id, row.id)
          .first<{ selected_answer: string; is_correct: number; is_guessed: number; created_at: string }>()
      : Promise.resolve(null),
    user
      ? dbUser
          .prepare("SELECT stage, reason, due_at, wrong_count FROM review_queue WHERE user_id = ? AND question_id = ? LIMIT 1")
          .bind(user.id, row.id)
          .first<{ stage: number; reason: string; due_at: string; wrong_count: number }>()
      : Promise.resolve(null),
    getQuestionProgress(dbUser, user?.id, [row]),
  ]);

  return c.json({
    ok: true,
    question: {
      id: row.id,
      bankType: row.bank_type,
      paperId: row.paper_id || "",
      chapterCode: row.chapter_code || "",
      sectionCode: row.section_code || "",
      textbookPrintPage: row.textbook_print_page,
      sourceNumber: row.source_number,
      sourceLabel: row.source_label,
      questionType: row.question_type,
      stem: row.stem,
      parts: safeJsonParse(row.parts_json, []),
      answer: row.answer,
      explanation: watermarkText(row.explanation, watermark),
      reviewStatus: row.review_status,
      isScorable: Boolean(row.is_scorable),
      stemTable: safeJsonParse(row.stem_table_json, null),
      sources: safeJsonParse(row.sources_json, []),
    },
    position: pos >= 0 ? pos + 1 : 1,
    totalInGroup: siblingIds.length || 1,
    prevId: pos > 0 ? siblingIds[pos - 1] : null,
    nextId: pos >= 0 && pos < siblingIds.length - 1 ? siblingIds[pos + 1] : null,
    bookmarked: Boolean(bmRow),
    attemptCount: user ? (progress.get(row.id)?.count ?? 0) : null,
    lastAttempt: lastAttempt || null,
    reviewState: reviewRow || null,
  });
});

mpApp.get("/cases", async (c) => {
  const db = c.env.DB_CONTENT;
  const user = await getUserFromRequest(c.env.DB_USER, c.req);
  const rowsRes = await db
    .prepare(
      "SELECT id, year, term, batch, number, label, topic, parts_count, review_json FROM cases ORDER BY year DESC, term, batch, number"
    )
    .all<{
      id: string;
      year: number;
      term: string;
      batch: number;
      number: number;
      label: string;
      topic: string;
      parts_count: number;
      review_json: string | null;
    }>();

  const isGuest = !user;
  const items = (rowsRes.results || []).map((item, idx) => ({
    id: item.id,
    year: item.year,
    term: item.term,
    batch: item.batch,
    number: item.number,
    label: item.label,
    topic: item.topic,
    partsCount: item.parts_count,
    hasCalcReview: Boolean(item.review_json),
    locked: isGuest && idx >= EXAM_GUEST_LIMIT,
  }));

  return c.json({ ok: true, total: items.length, guestLimit: isGuest ? EXAM_GUEST_LIMIT : null, items });
});

mpApp.get("/cases/:id", async (c) => {
  const id = c.req.param("id");
  const db = c.env.DB_CONTENT;
  const dbUser = c.env.DB_USER;
  const user = await getUserFromRequest(dbUser, c.req);

  const item = await db
    .prepare("SELECT * FROM cases WHERE id = ? LIMIT 1")
    .bind(id)
    .first<{
      id: string;
      year: number;
      term: string;
      batch: number;
      number: number;
      label: string;
      topic: string;
      parts_count: number;
      stem: string;
      answer: string;
      review_json: string | null;
    }>();

  if (!item) return c.json({ error: "not_found" }, 404);

  if (!user) {
    const freeRes = await db
      .prepare("SELECT id FROM cases ORDER BY year DESC, term, batch, number LIMIT ?")
      .bind(EXAM_GUEST_LIMIT)
      .all<{ id: string }>();
    const freeIds = new Set((freeRes.results || []).map((r) => r.id));
    if (!freeIds.has(item.id)) {
      return c.json(
        {
          ok: false,
          locked: true,
          error: "login_required",
          message: `访客可试做前 ${EXAM_GUEST_LIMIT} 道案例分析。登录后可查看全部 33 道案例。`,
        },
        403
      );
    }
  }

  const denial = await checkContentScrapeGuard(dbUser, user, "case", item.id);
  if (denial) return contentLimitResponse(denial, true);
  const watermark = await userWatermark(dbUser, user?.id, c.env.SESSION_SECRET);

  const [bmRow, draftRow] = await Promise.all([
    user
      ? dbUser
          .prepare("SELECT 1 FROM bookmarks WHERE user_id = ? AND entity_type = 'case' AND entity_id = ? LIMIT 1")
          .bind(user.id, item.id)
          .first()
      : Promise.resolve(null),
    user
      ? dbUser
          .prepare(
            "SELECT content, self_score, self_notes, updated_at FROM drafts WHERE user_id = ? AND target_type = 'case' AND target_id = ? AND part_no = 0 LIMIT 1"
          )
          .bind(user.id, item.id)
          .first<{ content: string; self_score: number | null; self_notes: string; updated_at: string }>()
      : Promise.resolve(null),
  ]);

  return c.json({
    ok: true,
    item: {
      id: item.id,
      year: item.year,
      term: item.term,
      batch: item.batch,
      number: item.number,
      label: item.label,
      topic: item.topic,
      partsCount: item.parts_count,
      stem: item.stem,
      answer: watermarkText(item.answer, watermark),
      review: safeJsonParse(item.review_json, null),
    },
    bookmarked: Boolean(bmRow),
    draft: draftRow || null,
  });
});

mpApp.get("/calculations", async (c) => {
  const db = c.env.DB_CONTENT;
  const user = await getUserFromRequest(c.env.DB_USER, c.req);
  const res = await db
    .prepare("SELECT * FROM calculation_topics ORDER BY sort_order ASC")
    .all<{
      id: string;
      sort_order: number;
      title: string;
      pages_json: string;
      recognition: string;
      formulas_json: string;
      steps_json: string;
      concept: string;
      example: string;
      pitfalls: string;
      check_json: string;
      question_ids_json: string;
    }>();

  const isGuest = !user;
  const items = (res.results || []).map((t, idx) => {
    const locked = isGuest && idx >= EXAM_GUEST_LIMIT;
    if (locked) {
      return {
        id: t.id,
        sortOrder: t.sort_order,
        title: t.title,
        recognition: t.recognition.slice(0, 72),
        locked: true,
      };
    }
    return {
      id: t.id,
      sortOrder: t.sort_order,
      title: t.title,
      pages: safeJsonParse<number[]>(t.pages_json, []),
      recognition: t.recognition,
      formulas: safeJsonParse<string[]>(t.formulas_json, []),
      steps: safeJsonParse<string[]>(t.steps_json, []),
      concept: t.concept,
      example: t.example,
      pitfalls: t.pitfalls,
      check: safeJsonParse<{ question?: string; answer?: string }>(t.check_json, {}),
      questionIds: safeJsonParse<string[]>(t.question_ids_json, []),
      locked: false,
    };
  });

  return c.json({ ok: true, total: items.length, guestLimit: isGuest ? EXAM_GUEST_LIMIT : null, items });
});

mpApp.get("/supplement", async (c) => {
  const db = c.env.DB_CONTENT;
  const user = await getUserFromRequest(c.env.DB_USER, c.req);
  const res = await db
    .prepare(
      `SELECT s.question_id, s.group_code, s.group_name, s.title, s.answer, s.review_status,
              s.basis, s.learning, s.practice_question_id,
              q.id AS orig_id, q.source_label AS orig_source
       FROM supplement_topics s
       LEFT JOIN questions q ON q.id = s.question_id
       ORDER BY s.group_code ASC, s.question_id ASC`
    )
    .all<{
      question_id: string;
      group_code: string;
      group_name: string;
      title: string;
      answer: string;
      review_status: string;
      basis: string;
      learning: string;
      practice_question_id: string | null;
      orig_id: string | null;
      orig_source: string | null;
    }>();

  const isGuest = !user;
  const items = (res.results || []).map((r, idx) => {
    const locked = isGuest && idx >= EXAM_GUEST_LIMIT;
    return {
      questionId: r.question_id,
      groupCode: r.group_code,
      groupName: r.group_name,
      title: r.title,
      answer: locked ? "" : r.answer,
      basis: locked ? "" : r.basis,
      learning: locked ? "" : r.learning,
      hasOriginalQuestion: Boolean(r.orig_id),
      sourceLabel: r.orig_source || "",
      practiceQuestionId: locked ? null : r.practice_question_id,
      locked,
    };
  });

  return c.json({ ok: true, total: items.length, guestLimit: isGuest ? EXAM_GUEST_LIMIT : null, items });
});

mpApp.get("/figures", async (c) => {
  const db = c.env.DB_CONTENT;
  const user = await getUserFromRequest(c.env.DB_USER, c.req);
  const res = await db
    .prepare("SELECT id, title, kind, paper_id, question_ids_json, data_json FROM figures ORDER BY id DESC")
    .all<{
      id: string;
      title: string;
      kind: string;
      paper_id: string | null;
      question_ids_json: string;
      data_json: string;
    }>();

  const isGuest = !user;
  const items = (res.results || []).map((f, idx) => {
    const locked = isGuest && idx >= EXAM_GUEST_LIMIT;
    return {
      id: f.id,
      title: f.title,
      kind: f.kind,
      paperId: f.paper_id || "",
      questionIds: locked ? [] : safeJsonParse<string[]>(f.question_ids_json, []),
      data: locked ? null : safeJsonParse(f.data_json, {}),
      locked,
    };
  });

  return c.json({ ok: true, total: items.length, guestLimit: isGuest ? EXAM_GUEST_LIMIT : null, items });
});

// ============================================================
// 4. Spaced Repetition Review Queue
// ============================================================
mpApp.get("/review", async (c) => {
  const dbUser = c.env.DB_USER;
  const dbContent = c.env.DB_CONTENT;
  const user = await getUserFromRequest(dbUser, c.req);
  if (!user) return c.json({ error: "auth_required" }, 401);

  const queueRes = await dbUser
    .prepare(
      `SELECT question_id, chapter_code, section_code, stage, reason, due_at, last_reviewed_at, wrong_count
       FROM review_queue
       WHERE user_id = ?
       ORDER BY CASE WHEN stage < 3 AND due_at <= datetime('now') THEN 0 WHEN stage < 3 THEN 1 ELSE 2 END, due_at ASC`
    )
    .bind(user.id)
    .all<{
      question_id: string;
      chapter_code: string;
      section_code: string;
      stage: number;
      reason: string;
      due_at: string;
      last_reviewed_at: string | null;
      wrong_count: number;
    }>();

  const rawRows = queueRes.results || [];
  const qMap = new Map<string, { source_label: string; stem: string; bank_type: string; textbook_print_page: number | null }>();
  if (rawRows.length > 0) {
    const qIds = rawRows.slice(0, 120).map((r) => r.question_id);
    const placeholders = qIds.map(() => "?").join(",");
    const qRes = await dbContent
      .prepare(`SELECT id, source_label, stem, bank_type, textbook_print_page FROM questions WHERE id IN (${placeholders})`)
      .bind(...qIds)
      .all<{ id: string; source_label: string; stem: string; bank_type: string; textbook_print_page: number | null }>();
    for (const q of qRes.results || []) {
      qMap.set(q.id, q);
    }
  }

  const nowMs = Date.now();
  let dueCount = 0;
  let stage1 = 0;
  let stage2 = 0;
  let mastered = 0;

  const items = rawRows.map((r) => {
    const isDue = r.stage < 3 && Date.parse(r.due_at) <= nowMs;
    if (isDue) dueCount++;
    if (r.stage === 1) stage1++;
    else if (r.stage === 2) stage2++;
    else if (r.stage >= 3) mastered++;

    const q = qMap.get(r.question_id);
    return {
      questionId: r.question_id,
      chapterCode: r.chapter_code,
      sectionCode: r.section_code,
      stage: r.stage,
      reason: r.reason,
      dueAt: r.due_at,
      isDue,
      wrongCount: r.wrong_count,
      sourceLabel: q?.source_label || r.question_id,
      stemPreview: questionListStem(q?.stem || ""),
      bankType: q?.bank_type || "general",
      textbookPrintPage: q?.textbook_print_page ?? null,
    };
  });

  return c.json({
    ok: true,
    summary: { dueCount, stage1, stage2, mastered, total: items.length },
    items,
  });
});

// ============================================================
// 5. Leaderboard (Simplified for Guests — Strictly Hides GX Coins!)
// ============================================================
mpApp.get("/leaderboard", async (c) => {
  const dbUser = c.env.DB_USER;
  const user = await getUserFromRequest(dbUser, c.req);
  const isLoggedIn = Boolean(user);
  const today = beijingDate();

  const [topRes, dailyTopRes, recentGxRes, totalRow, myRankRow] = await Promise.all([
    dbUser
      .prepare(
        `SELECT u.id, u.nickname, u.avatar_url, u.target_exam, u.points_lifetime, u.points_balance,
                u.gx_coins_balance, u.gx_coins_lifetime, u.checkin_streak,
                (SELECT count(*) FROM attempts a WHERE a.user_id = u.id) AS attempt_count,
                (SELECT count(*) FROM point_ledger pl WHERE pl.user_id = u.id AND pl.event_type = 'read') AS read_count
         FROM users u
         WHERE u.role = 'learner'
         ORDER BY u.points_lifetime DESC, u.gx_coins_lifetime DESC, u.checkin_streak DESC, u.created_at ASC
         LIMIT 20`
      )
      .all<{
        id: string;
        nickname: string;
        avatar_url: string;
        target_exam: string;
        points_lifetime: number;
        points_balance: number;
        gx_coins_balance: number;
        gx_coins_lifetime: number;
        checkin_streak: number;
        attempt_count: number;
        read_count: number;
      }>(),
    isLoggedIn
      ? dbUser
          .prepare(DAILY_LEADERBOARD_SQL)
          .bind(today, 0, GX_DAILY_TOP_N)
          .all<{ user_id: string; nickname: string; avatar_url: string; daily_points: number }>()
      : Promise.resolve({ results: [] }),
    isLoggedIn
      ? dbUser
          .prepare(
            `SELECT gl.id, u.nickname, u.avatar_url AS avatarUrl, gl.biz_date, gl.rank_no, gl.daily_points, gl.delta
             FROM gx_coin_ledger gl
             JOIN users u ON u.id = gl.user_id
             WHERE gl.event_type IN ('daily_top5', 'daily_top20')
             ORDER BY gl.biz_date DESC, gl.rank_no ASC
             LIMIT 20`
          )
          .all<{
            id: string;
            nickname: string;
            avatarUrl: string;
            biz_date: string;
            rank_no: number | null;
            daily_points: number | null;
            delta: number;
          }>()
          .catch(() => ({ results: [] }))
      : Promise.resolve({ results: [] }),
    dbUser.prepare("SELECT count(*) AS cnt FROM users WHERE role = 'learner'").first<{ cnt: number }>(),
    user && user.role === "learner"
      ? dbUser
          .prepare(
            `SELECT count(*) + 1 AS rank_no
             FROM users
             WHERE role = 'learner'
               AND (
                 points_lifetime > ?
                 OR (points_lifetime = ? AND checkin_streak > ?)
                 OR (points_lifetime = ? AND checkin_streak = ? AND id < ?)
               )`
          )
          .bind(
            user.pointsLifetime,
            user.pointsLifetime,
            user.checkinStreak,
            user.pointsLifetime,
            user.checkinStreak,
            user.id
          )
          .first<{ rank_no: number }>()
      : Promise.resolve(null),
  ]);

  const leaders = (topRes.results || []).map((row, idx) => ({
    rank: idx + 1,
    id: row.id,
    nickname: row.nickname,
    avatarUrl: avatarByUrl(row.avatar_url)?.url,
    pointsLifetime: row.points_lifetime,
    checkinStreak: row.checkin_streak,
    isMe: user?.id === row.id,
    ...(isLoggedIn && {
      targetExam: row.target_exam,
      pointsBalance: row.points_balance,
      gxCoinsBalance: row.gx_coins_balance,
      attemptCount: row.attempt_count,
      readCount: row.read_count,
    }),
  }));

  const dailyTop20 = dailyTopRes.results.map((row, i) => ({
    rank: i + 1,
    userId: row.user_id,
    nickname: row.nickname,
    avatarUrl: avatarByUrl(row.avatar_url)?.url,
    dailyPoints: row.daily_points,
    rewardGx: Math.round(row.daily_points * 10 / GX_DAILY_POINTS_PER_COIN) / 10,
    isMe: user?.id === row.user_id,
  }));

  return c.json({
    ok: true,
    isLoggedIn,
    today,
    totalLearners: totalRow?.cnt ?? leaders.length,
    myRank: myRankRow?.rank_no ?? null,
    me: user
      ? {
          id: user.id,
          nickname: user.nickname,
          avatarUrl: avatarByUrl(user.avatarUrl)?.url,
          pointsLifetime: user.pointsLifetime,
          gxCoinsBalance: user.gxCoinsBalance,
          checkinStreak: user.checkinStreak,
        }
      : null,
    leaders,
    dailyTop20,
    dailyTop5: dailyTop20.slice(0, 5).map((row) => ({
      ...row,
      qualified: row.dailyPoints > 500,
      gapToQualify: Math.max(0, 501 - row.dailyPoints),
    })),
    recentGxAwards: (recentGxRes.results || []).map(row => ({ ...row, avatarUrl: avatarByUrl(row.avatarUrl)?.url })),
  });
});

// ============================================================
// 6. Personal Center Summary
// ============================================================
function referralSummary(account: string, member: MemberReferral, student: { number: number; discoverable: number } | null) {
  return { account, code: member.code, studentNumber: student ? formatStudentNumber(student.number) : null,
    canInvite: Boolean(student?.discoverable), bound: Boolean(member.referred_at), referrerName: member.referrer_name,
    referralCount: member.referral_count, earnedGx: member.referral_gx };
}

mpApp.on(["GET", "POST"], "/me/referrals", async (c) => {
  const db = c.env.DB_USER;
  c.header("Cache-Control", "private, no-store");
  const user = await getUserFromRequest(db, c.req);
  if (!user) return c.json({ error: "auth_required", message: "请先登录。" }, 401);

  const confirm = c.req.method === "POST";
  const body = confirm
    ? await c.req.json<{ account?: unknown; studentNumber?: unknown; code?: unknown; referrerId?: unknown }>().catch(() => null)
    : null;
  const rawNumber = confirm ? body?.studentNumber : c.req.query("studentNumber");
  const rawCode = confirm ? body?.code : c.req.query("code");
  if (confirm && (body?.account !== user.id || typeof body.referrerId !== "string")) {
    return c.json({ error: "invalid_confirmation", message: "请重新核对当前账号和推荐人。" }, 400);
  }
  const [currentMember, student] = await Promise.all([
    ensureMemberReferral(db, user.id),
    readReferralStudentNumber(db, user.id),
  ]);
  let member = currentMember;
  const byNumber = rawNumber !== undefined;
  if (!confirm && !byNumber && rawCode === undefined) return c.json({ ok: true, member: referralSummary(user.id, member, student) });

  let identifier: number | string;
  if (byNumber) {
    const number = typeof rawNumber === "string" ? parseStudentNumber(rawNumber.trim()) : null;
    if (number === null) return c.json({ error: "invalid_student_number", message: "请填写好友的完整学号，例如 000001。" }, 400);
    if (!await checkRateLimit(db, `referral-lookup:${user.id}`, 60, 3600)) {
      return c.json({ error: "referral_rate_limited", message: "查询频率过高，请稍后再试。" }, 429);
    }
    identifier = number;
  } else {
    const code = typeof rawCode === "string" ? rawCode.trim().toUpperCase() : "";
    if (!referralCodePattern.test(code)) return c.json({ error: "invalid_code", message: "请核对好友的 5 位字母数字推荐码。" }, 400);
    identifier = code;
  }
  const candidate = await findReferrer(db, identifier);
  if (!candidate) return c.json(byNumber
    ? { error: "invalid_student_number", message: "未找到可作为推荐人的账号，请核对好友的完整学号。" }
    : { error: "invalid_code", message: "推荐码无效或已停用，请向好友核对。" }, 400);
  if (candidate.id === user.id) return c.json({ error: "self_referral", message: byNumber
    ? "这是你自己的学号，请填写好友的学号。" : "这是你自己的推荐码，请填写好友的推荐码。" }, 400);
  if (confirm && body?.referrerId !== candidate.id) {
    return c.json({ error: "referrer_changed", message: "推荐人已变更，请重新查询并确认。" }, 409);
  }
  if (confirm && !member.referred_at) {
    await bindMemberReferrer(db, user.id, identifier, candidate.id);
    member = await ensureMemberReferral(db, user.id);
  }
  const summary = referralSummary(user.id, member, student);
  if (member.referred_at) {
    if (member.referrer_id === candidate.id) return c.json({ ok: true, member: summary });
    return c.json({ error: "already_bound", message: "你已确认过推荐人，每位学伴只能绑定一次。", member: summary }, 409);
  }
  if (confirm) return c.json({ error: "binding_conflict", message: "推荐关系已变更或会形成循环，请重新核对。", member: summary }, 409);
  return c.json({ ok: true, member: summary, candidate: { id: candidate.id, nickname: candidate.nickname } });
});

mpApp.on(["GET", "POST"], "/me/deletion", async (c) => {
  const db = c.env.DB_USER;
  const authorization = c.req.header("authorization");
  const token = extractSessionToken(null, authorization);
  const user = token && await getSessionUser(db, null, authorization);
  if (!user || !token) return c.json({ error: "auth_required", message: "请先登录要注销的账号。" }, 401);
  if (user.role !== "learner") return c.json({ error: "forbidden", message: "仅学伴账号可以自助注销。" }, 403);

  const hash = await sha256Hex(token);
  if (c.req.method === "GET") {
    return c.json({ ok: true, account: user.id, nickname: user.nickname, fresh: await canConfirmDeletion(db, user.id, hash) });
  }
  const body = await c.req.json<{ account?: unknown; confirmation?: unknown }>().catch(() => null);
  if (body?.account !== user.id || body.confirmation !== "注销账号") {
    return c.json({ error: "invalid_confirmation", message: "请核对当前账号并输入「注销账号」。" }, 400);
  }
  if (!await deleteMemberAccount(db, user.id, hash)) {
    return c.json({ error: "reauth_required", message: "请重新登录此账号，再确认注销。" }, 409);
  }
  return c.json({ ok: true });
});

mpApp.get("/me", async (c) => {
  const dbUser = c.env.DB_USER;
  const dbContent = c.env.DB_CONTENT;
  const user = await getUserFromRequest(dbUser, c.req);
  if (!user) return c.json({ error: "auth_required" }, 401);

  const [summary, byChapter, reviewStats, credRow, profileRewards, unreadRow, bookmarkCountRow, examReadiness, referralStudent] =
    await Promise.all([
      dbUser
        .prepare(
          `SELECT count(*) AS total,
                  sum(CASE WHEN is_correct = 1 THEN 1 ELSE 0 END) AS correct,
                  sum(CASE WHEN is_guessed = 1 THEN 1 ELSE 0 END) AS guessed
           FROM attempts WHERE user_id = ?`
        )
        .bind(user.id)
        .first<{ total: number; correct: number | null; guessed: number | null }>(),
      getChapterPracticeRecords(dbUser, dbContent, user.id),
      dbUser
        .prepare(
          `SELECT sum(CASE WHEN stage = 1 THEN 1 ELSE 0 END) AS stage1,
                  sum(CASE WHEN stage = 2 THEN 1 ELSE 0 END) AS stage2,
                  sum(CASE WHEN stage = 3 THEN 1 ELSE 0 END) AS mastered,
                  sum(CASE WHEN stage < 3 AND due_at <= datetime('now') THEN 1 ELSE 0 END) AS due_count
           FROM review_queue WHERE user_id = ?`
        )
        .bind(user.id)
        .first<{ stage1: number | null; stage2: number | null; mastered: number | null; due_count: number | null }>(),
      dbUser
        .prepare("SELECT login_id FROM user_credentials WHERE user_id = ? LIMIT 1")
        .bind(user.id)
        .first<{ login_id: string }>()
        .catch(() => null),
      readProfileRewards(dbUser, user.id),
      dbUser
        .prepare(
          `SELECT
            (SELECT count(*) FROM site_messages m
             WHERE m.is_published = 1
               AND (m.recipient_user_id IS NULL OR m.recipient_user_id = ?)
               AND NOT EXISTS (SELECT 1 FROM site_message_reads r WHERE r.message_id = m.id AND r.user_id = ?))
            +
            (SELECT count(*) FROM support_tickets t WHERE t.user_id = ? AND t.unread_by_user = 1) AS cnt`
        )
        .bind(user.id, user.id, user.id)
        .first<{ cnt: number }>()
        .catch(() => ({ cnt: 0 })),
      dbUser
        .prepare("SELECT count(*) AS cnt FROM bookmarks WHERE user_id = ?")
        .bind(user.id)
        .first<{ cnt: number }>()
        .catch(() => ({ cnt: 0 })),
      readExamReadiness(dbUser, dbContent, user.id).catch(() => null),
      readReferralStudentNumber(dbUser, user.id).catch(() => null),
    ]);

  const total = summary?.total ?? 0;
  const correct = summary?.correct ?? 0;

  return c.json({
    ok: true,
    user,
    today: beijingDate(),
    referralStudentNumber: referralStudent?.discoverable ? formatStudentNumber(referralStudent.number) : null,
    checkedInToday: user.lastCheckinDate === beijingDate(),
    summary: {
      total,
      correct,
      guessed: summary?.guessed ?? 0,
      accuracy: total > 0 ? Math.round((correct / total) * 100) : 0,
      dueReview: reviewStats?.due_count ?? 0,
      pendingReview: (reviewStats?.stage1 ?? 0) + (reviewStats?.stage2 ?? 0),
      mastered: reviewStats?.mastered ?? 0,
      unreadInboxCount: unreadRow?.cnt ?? 0,
      bookmarkCount: bookmarkCountRow?.cnt ?? 0,
    },
    byChapter,
    examReadiness,
    avatarGroups,
    profileRewards,
    claimedProfileRewards: {
      nickname: profileRewards.nickname !== null,
      targetExam: profileRewards.targetExam !== null,
      dailyGoal: profileRewards.dailyGoal !== null,
    },
    hasPassword: Boolean(credRow?.login_id),
    loginId: credRow?.login_id || "",
  });
});
