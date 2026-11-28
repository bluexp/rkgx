import { Hono } from "hono";
import { getSessionUser } from "@/lib/auth";
import { formatVersionLabel, getCachedChapters, getCachedSiteMeta } from "@/lib/cache";
import { beijingDate } from "@/lib/points";

export interface MpBindings {
  DB_CONTENT: D1Database;
  DB_USER: D1Database;
  MEDIA_PUBLIC: R2Bucket;
  SITE_ORIGIN: string;
  CONTENT_VERSION: string;
}

const ARTICLE_GUEST_LIMIT = 5;
const EXAM_GUEST_LIMIT = 3;

export const mpApp = new Hono<{ Bindings: MpBindings }>();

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
  } | null = null;

  if (user) {
    const todayUtcStart = new Date(`${today}T00:00:00+08:00`).toISOString();
    const [due, att, todayAtt, readDone, todayPts, recentViewsRes, unreadRow] = await Promise.all([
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
        .prepare(`SELECT id, series, slug FROM articles WHERE id IN (${placeholders})`)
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

  // Determine globally free slugs for guests (first 5 in series)
  let freeSlugs: Set<string> | null = null;
  if (isGuestRestricted) {
    const freeRes = await db
      .prepare("SELECT slug FROM articles WHERE series = ? ORDER BY number ASC, rowid ASC LIMIT ?")
      .bind(series, ARTICLE_GUEST_LIMIT)
      .all<{ slug: string }>();
    freeSlugs = new Set((freeRes.results || []).map((r) => r.slug));
  }

  const where = chapter ? "WHERE series = ? AND chapter_code = ?" : "WHERE series = ?";
  const binds = chapter ? [series, chapter] : [series];
  const orderBy = series === "blog" ? "ORDER BY published_date DESC, rowid ASC" : "ORDER BY number ASC, rowid ASC";

  const [countRow, listRes, chapters] = await Promise.all([
    db.prepare(`SELECT count(*) AS cnt FROM articles ${where}`).bind(...binds).first<{ cnt: number }>(),
    db
      .prepare(
        `SELECT id, series, number, slug, title, summary, chapter_code, chapter_path, reading_time, textbook_ref, published_date
         FROM articles ${where} ${orderBy} LIMIT ? OFFSET ?`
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
    locked: freeSlugs ? !freeSlugs.has(row.slug) : false,
  }));

  return c.json({
    ok: true,
    series,
    chapter,
    page,
    limit,
    total: countRow?.cnt ?? items.length,
    guestLimit: isGuestRestricted ? ARTICLE_GUEST_LIMIT : null,
    chapters,
    items,
  });
});

mpApp.get("/articles/:series/:slug", async (c) => {
  const series = c.req.param("series");
  const slug = c.req.param("slug");
  if (!["study", "notes", "blog"].includes(series)) {
    return c.json({ error: "invalid_series" }, 400);
  }
  const db = c.env.DB_CONTENT;
  const dbUser = c.env.DB_USER;
  const user = await getUserFromRequest(dbUser, c.req);

  const row = await db
    .prepare("SELECT * FROM articles WHERE series = ? AND slug = ? LIMIT 1")
    .bind(series, slug)
    .first<{
      id: string;
      series: string;
      number: number | null;
      slug: string;
      title: string;
      subject: string;
      summary: string;
      chapter_code: string | null;
      chapter_path: string;
      reading_time: string;
      version: string;
      published_date: string;
      body_html: string;
      practice_question: string;
      practice_answer: string;
      textbook_ref: string;
    }>();

  if (!row) return c.json({ error: "not_found" }, 404);

  if (!user && (series === "study" || series === "notes")) {
    const freeRes = await db
      .prepare("SELECT slug FROM articles WHERE series = ? ORDER BY number ASC, rowid ASC LIMIT ?")
      .bind(series, ARTICLE_GUEST_LIMIT)
      .all<{ slug: string }>();
    const freeSlugs = new Set((freeRes.results || []).map((r) => r.slug));
    if (!freeSlugs.has(row.slug)) {
      return c.json(
        {
          ok: false,
          locked: true,
          error: "login_required",
          title: row.title,
          message: `未登录访客仅可免费试读前 ${ARTICLE_GUEST_LIMIT} 篇，微信一键登录后即可解锁全部内容。`,
        },
        403
      );
    }
  }

  const orderBy = series === "blog" ? "ORDER BY published_date DESC, rowid ASC" : "ORDER BY number ASC, rowid ASC";
  const [siblingsRes, viewRow, readDoneRow, bmRow] = await Promise.all([
    db
      .prepare(`SELECT slug, title, number FROM articles WHERE series = ? ${orderBy}`)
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
    user
      ? dbUser
          .prepare("SELECT 1 FROM bookmarks WHERE user_id = ? AND entity_type = 'article' AND entity_id = ? LIMIT 1")
          .bind(user.id, row.id)
          .first()
      : Promise.resolve(null),
  ]);

  const list = siblingsRes.results || [];
  const idx = list.findIndex((x) => x.slug === row.slug);
  const prev = idx > 0 ? list[idx - 1] : null;
  const next = idx >= 0 && idx < list.length - 1 ? list[idx + 1] : null;

  return c.json({
    ok: true,
    article: {
      id: row.id,
      series: row.series,
      number: row.number,
      slug: row.slug,
      title: row.title,
      subject: row.subject,
      summary: row.summary,
      chapterCode: row.chapter_code || "",
      chapterPath: row.chapter_path || "",
      readingTime: row.reading_time || "",
      version: row.version || "",
      publishedDate: row.published_date || "",
      bodyHtml: row.body_html || "",
      practiceQuestion: row.practice_question || "",
      practiceAnswer: row.practice_answer || "",
      textbookRef: row.textbook_ref || "",
    },
    viewCount: viewRow?.view_count ?? 0,
    readCompleted: Boolean(readDoneRow),
    bookmarked: Boolean(bmRow),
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

mpApp.get("/questions", async (c) => {
  const bank = (c.req.query("bank") || "general").trim();
  const paperId = (c.req.query("paperId") || "").trim();
  const chapter = (c.req.query("chapter") || "").trim();
  const db = c.env.DB_CONTENT;
  const dbUser = c.env.DB_USER;
  const user = await getUserFromRequest(dbUser, c.req);

  let sql =
    "SELECT id, bank_type, paper_id, chapter_code, section_code, textbook_print_page, source_number, source_label, question_type, stem FROM questions ";
  const binds: (string | number)[] = [];

  if (paperId) {
    sql += "WHERE paper_id = ? ORDER BY source_number ASC, id ASC";
    binds.push(paperId);
  } else if (chapter) {
    if (bank === "original" || bank === "textbook" || bank === "general") {
      sql += "WHERE chapter_code = ? AND bank_type = ? ORDER BY source_number ASC, id ASC";
      binds.push(chapter, bank);
    } else {
      sql += "WHERE chapter_code = ? ORDER BY CASE bank_type WHEN 'general' THEN 1 WHEN 'original' THEN 2 ELSE 3 END, source_number ASC, id ASC";
      binds.push(chapter);
    }
  } else if (bank === "original" || bank === "textbook" || bank === "general") {
    sql += "WHERE bank_type = ? ORDER BY CAST(COALESCE(chapter_code, '99') AS INTEGER) ASC, source_number ASC, id ASC LIMIT 250";
    binds.push(bank);
  } else {
    return c.json({ error: "missing_filter" }, 400);
  }

  const rowsRes = await db
    .prepare(sql)
    .bind(...binds)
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
    }>();

  const rows = rowsRes.results || [];
  const statusMap = new Map<string, "correct" | "wrong">();

  if (user && rows.length > 0) {
    const attRes = await dbUser
      .prepare(
        `SELECT question_id, is_correct
         FROM attempts
         WHERE user_id = ?
         ORDER BY created_at ASC`
      )
      .bind(user.id)
      .all<{ question_id: string; is_correct: number }>();
    for (const a of attRes.results || []) {
      statusMap.set(a.question_id, a.is_correct === 1 ? "correct" : "wrong");
    }
  }

  const isGuest = !user;
  const items = rows.map((q, idx) => ({
    id: q.id,
    index: idx + 1,
    bankType: q.bank_type,
    paperId: q.paper_id || "",
    chapterCode: q.chapter_code || "",
    sectionCode: q.section_code || "",
    textbookPrintPage: q.textbook_print_page,
    sourceNumber: q.source_number,
    sourceLabel: q.source_label || `第 ${q.source_number ?? idx + 1} 题`,
    questionType: q.question_type || "单选题",
    stemPreview: q.stem.replace(/\s+/g, " ").trim().slice(0, 96),
    status: statusMap.get(q.id) || "unanswered",
    locked: isGuest && idx >= EXAM_GUEST_LIMIT,
  }));

  return c.json({
    ok: true,
    total: items.length,
    guestLimit: isGuest ? EXAM_GUEST_LIMIT : null,
    items,
  });
});

mpApp.get("/questions/:id", async (c) => {
  const qid = c.req.param("id");
  const paperParam = (c.req.query("paperId") || "").trim();
  const chapterParam = (c.req.query("chapter") || "").trim();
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

  // Sibling order for prev/next & guest lock check
  let siblingIds: string[] = [];
  if (paperParam || row.paper_id) {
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
  if (!user && pos >= EXAM_GUEST_LIMIT) {
    return c.json(
      {
        ok: false,
        locked: true,
        error: "login_required",
        message: `未登录访客每组可免费试做前 ${EXAM_GUEST_LIMIT} 题，微信一键登录后解锁全部题库与解析。`,
      },
      403
    );
  }

  const [bmRow, lastAttempt, reviewRow] = await Promise.all([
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
      explanation: row.explanation,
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
          message: `未登录访客可免费试看前 ${EXAM_GUEST_LIMIT} 道案例分析，登录后解锁全部 33 道案例。`,
        },
        403
      );
    }
  }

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
      answer: item.answer,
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
    .prepare("SELECT * FROM supplement_topics ORDER BY group_code ASC, question_id ASC")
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
      stemPreview: (q?.stem || "").replace(/\s+/g, " ").trim().slice(0, 96),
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
        `SELECT u.id, u.nickname, u.target_exam, u.points_lifetime, u.points_balance,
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
          .prepare(
            `SELECT pl.user_id, u.nickname, SUM(pl.delta) AS daily_points
             FROM point_ledger pl
             JOIN users u ON u.id = pl.user_id
             WHERE u.role = 'learner' AND pl.biz_date = ? AND pl.delta > 0
             GROUP BY pl.user_id
             HAVING SUM(pl.delta) > 0
             ORDER BY daily_points DESC, MAX(pl.created_at) ASC
             LIMIT 5`
          )
          .bind(today)
          .all<{ user_id: string; nickname: string; daily_points: number }>()
      : Promise.resolve({ results: [] }),
    isLoggedIn
      ? dbUser
          .prepare(
            `SELECT gl.id, u.nickname, gl.biz_date, gl.rank_no, gl.daily_points, gl.delta
             FROM gx_coin_ledger gl
             JOIN users u ON u.id = gl.user_id
             WHERE gl.event_type = 'daily_top5'
             ORDER BY gl.biz_date DESC, gl.rank_no ASC
             LIMIT 15`
          )
          .all<{
            id: string;
            nickname: string;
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

  const leaders = (topRes.results || []).map((row, idx) =>
    isLoggedIn
      ? {
          rank: idx + 1,
          id: row.id,
          nickname: row.nickname,
          targetExam: row.target_exam,
          pointsLifetime: row.points_lifetime,
          pointsBalance: row.points_balance,
          gxCoinsBalance: row.gx_coins_balance,
          checkinStreak: row.checkin_streak,
          attemptCount: row.attempt_count,
          readCount: row.read_count,
          isMe: user?.id === row.id,
        }
      : {
          rank: idx + 1,
          id: row.id,
          nickname: row.nickname,
          pointsLifetime: row.points_lifetime,
          checkinStreak: row.checkin_streak,
          isMe: false,
        }
  );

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
          pointsLifetime: user.pointsLifetime,
          gxCoinsBalance: user.gxCoinsBalance,
          checkinStreak: user.checkinStreak,
        }
      : null,
    leaders,
    dailyTop5: isLoggedIn
      ? (dailyTopRes.results || []).map((r, i) => ({
          rank: i + 1,
          userId: r.user_id,
          nickname: r.nickname,
          dailyPoints: r.daily_points,
          qualified: r.daily_points > 500,
          gapToQualify: Math.max(0, 501 - r.daily_points),
          isMe: user?.id === r.user_id,
        }))
      : [],
    recentGxAwards: isLoggedIn ? recentGxRes.results || [] : [],
  });
});

// ============================================================
// 6. Personal Center Summary
// ============================================================
mpApp.get("/me", async (c) => {
  const dbUser = c.env.DB_USER;
  const dbContent = c.env.DB_CONTENT;
  const user = await getUserFromRequest(dbUser, c.req);
  if (!user) return c.json({ error: "auth_required" }, 401);

  const [summary, byChapter, reviewStats, chapters, credRow, profileRewardRes, unreadRow, bookmarkCountRow] =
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
      dbUser
        .prepare(
          `SELECT chapter_code, count(*) AS total,
                  sum(CASE WHEN is_correct = 1 THEN 1 ELSE 0 END) AS correct
           FROM attempts WHERE user_id = ? AND chapter_code <> ''
           GROUP BY chapter_code ORDER BY CAST(chapter_code AS INTEGER)`
        )
        .bind(user.id)
        .all<{ chapter_code: string; total: number; correct: number }>(),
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
      getCachedChapters(dbContent),
      dbUser
        .prepare("SELECT login_id FROM user_credentials WHERE user_id = ? LIMIT 1")
        .bind(user.id)
        .first<{ login_id: string }>()
        .catch(() => null),
      dbUser
        .prepare(
          `SELECT event_key FROM point_ledger
           WHERE user_id = ? AND event_key IN ('profile:nickname', 'profile:target_exam', 'profile:daily_goal')`
        )
        .bind(user.id)
        .all<{ event_key: string }>()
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
      dbUser
        .prepare("SELECT count(*) AS cnt FROM bookmarks WHERE user_id = ?")
        .bind(user.id)
        .first<{ cnt: number }>()
        .catch(() => ({ cnt: 0 })),
    ]);

  const chapterMap = Object.fromEntries(chapters.map((ch) => [ch.code, ch.title]));
  const total = summary?.total ?? 0;
  const correct = summary?.correct ?? 0;
  const claimedSet = new Set((profileRewardRes?.results || []).map((r) => r.event_key));

  return c.json({
    ok: true,
    user,
    today: beijingDate(),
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
    byChapter: (byChapter.results || []).map((r) => ({
      chapterCode: r.chapter_code,
      title: chapterMap[r.chapter_code] || "",
      total: r.total,
      correct: r.correct,
      rate: r.total > 0 ? Math.round((r.correct / r.total) * 100) : 0,
    })),
    claimedProfileRewards: {
      nickname: claimedSet.has("profile:nickname"),
      targetExam: claimedSet.has("profile:target_exam"),
      dailyGoal: claimedSet.has("profile:daily_goal"),
    },
    hasPassword: Boolean(credRow?.login_id),
    loginId: credRow?.login_id || "",
  });
});
