import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import {
  OAUTH_STATE_COOKIE,
  SESSION_COOKIE,
  buildClearSessionCookie,
  buildSessionCookie,
  createSessionForUserId,
  extractSessionToken,
  getSessionUser,
  hashPassword,
  isWeChatBrowser,
  parseCookieHeader,
  randomHex,
  safeNextUrl,
  sha256Hex,
  timingSafeEqual,
  upsertWeChatUserAndCreateSession,
  verifyPassword,
} from "@/lib/auth";
import { mpApp } from "./mp";
import { articleHighlightsApp } from "./article-highlights";
import { personalArticleNotesApp } from "./personal-article-notes";
import { developerConsoleApp, openApiApp } from "./developers";
import { profileUpdateSchema, saveProfile } from "@/lib/profile-rewards";
import { parseStudentNumber } from "@/lib/student-number";
import { articleBookmarkStateQuery, type ArticleBookmarkState } from "@/lib/bookmarks";
import { getQuestionProgress } from "@/lib/question-progress";
import {
  POINT_RULES,
  awardPoints,
  beijingDate,
  checkAndAwardDailyGoal,
  performDailyCheckin,
  redeemReward,
} from "@/lib/points";
import { exchangePointsForGx, MAX_GX_EXCHANGE, POINTS_PER_GX } from "@/lib/gx-exchange";
import { GX_PUBLICATIONS } from "@/lib/gx-publication-options";
import {
  GxPublicationKindSchema, GxPublicationSchema, GxWithdrawalSchema,
  listGxPublications, submitGxPublication, withdrawGxPublication,
} from "@/lib/gx-publications";
import { adjustUserGxCoins, dailyGxSettlementDate, settleDailyGxCoins } from "@/lib/gx-coins";
import { invalidateLocalContentCache } from "@/lib/cache";
import { bindMemberReferrer, ensureMemberReferral, findReferrer, readMemberReferral } from "@/lib/member-referrals";
import { readMemberActivityStats, readMemberActivityTrend } from "@/lib/member-activity";
import {
  checkContentScrapeGuard,
  checkRateLimit,
  escapeHtml,
  contentLimitResponse,
  MIN_ARTICLE_READING_SECONDS,
  getClientIp,
  isFreeGuestQuestion,
  safeHref,
  safeSnippetHtml,
  questionStemPreview,
  readWatermark,
  userWatermark,
  watermarkText,
} from "@/lib/security";

import { annotateLearningAnswer } from "@/lib/learning-concepts";

const WX_POLL_COOKIE = "rkgx_wx_poll_";
const WEBHOOK_PATH = "/api/v1/auth/wechat/mp-webhook";
const MINIAPP_LOGIN_PATH = "/api/v1/auth/wechat/miniapp-login";
const PASSWORD_LOGIN_PATH = "/api/v1/auth/password/login";
const ATTEMPTS_PATH = "/api/v1/attempts";
const MINIAPP_SESSION_WRITES = new Set([
  "/api/v1/auth/logout",
  "/api/v1/mp/me/deletion",
  "/api/v1/mp/me/referrals",
  "/api/v1/mp/me/partners",
  "/api/v1/me/profile",
  "/api/v1/me/credentials",
  ATTEMPTS_PATH,
  "/api/v1/attempts/mark-guessed",
  "/api/v1/bookmarks/toggle",
  "/api/v1/drafts",
  "/api/v1/inbox/messages/read-all",
  "/api/v1/points/checkin",
  "/api/v1/points/read-complete",
  "/api/v1/rewards/redeem",
  "/api/v1/rewards/exchange-gx",
  "/api/v1/rewards/publications",
  "/api/v1/rewards/publications/withdraw",
  "/api/v1/tickets",
]);
const ARTICLE_VIEW_PATH = /^\/api\/v1\/articles\/[^/]+\/view$/;
const MESSAGE_READ_PATH = /^\/api\/v1\/inbox\/messages\/[^/]+\/read$/;

type Bindings = {
  DB_CONTENT: D1Database;
  DB_USER: D1Database;
  DB_EXPERT_UPDATES: D1Database;
  MEDIA_PUBLIC: R2Bucket;
  SITE_ORIGIN: string;
  CONTENT_VERSION: string;
  SESSION_SECRET?: string;
  ARTICLE_VIEW_SYNC_KEY?: string;
  DEV_MOCK_WECHAT?: string;
  WECHAT_MP_APP_ID?: string;
  WECHAT_MP_APP_SECRET?: string;
  WECHAT_OPEN_APP_ID?: string;
  WECHAT_OPEN_APP_SECRET?: string;
  WECHAT_CALLBACK_TOKEN?: string;
  WECHAT_MINIAPP_APP_ID?: string;
  WECHAT_MINIAPP_APP_SECRET?: string;
};

const app = new Hono<{ Bindings: Bindings }>().basePath("/api");

const LEARNER_COUNT_COLUMN = "(SELECT count(*) FROM users WHERE role = 'learner') AS learner_count";
const SITE_STATS_TTL_MS = 10_000;
let cachedSiteStats: {
  totals: { learnerCount: number; articleViews: number };
  expiresAt: number;
} | undefined;

function isAccountSuspended(error: unknown): boolean {
  return error instanceof Error && /\baccount_suspended\b/.test(error.message);
}

app.onError((error, c) => {
  if (isAccountSuspended(error)) {
    if (c.req.path === "/api/v1/auth/wechat/callback") {
      return c.redirect("/login/?error=account_suspended");
    }
    return c.json({
      status: "suspended",
      error: "account_suspended",
      message: "账号暂时停用，请在停用期结束后重新登录。",
    }, 403);
  }
  if (error instanceof HTTPException) return error.getResponse();
  console.error(error);
  return c.text("Internal Server Error", 500);
});

function hasMiniappReferer(referer: string | undefined, appId: string | undefined) {
  const id = appId?.trim();
  if (!referer || !id) return false;
  try {
    const url = new URL(referer);
    return url.origin === "https://servicewechat.com" && url.pathname.startsWith(`/${id}/`);
  } catch {
    return false;
  }
}

// Native clients use bearer tokens. Browser writes must come from the site origin.
app.use("*", async (c, next) => {
  if (["GET", "HEAD", "OPTIONS"].includes(c.req.method)) return next();
  const url = new URL(c.req.url);
  if (url.pathname === WEBHOOK_PATH) return next();
  const cookies = parseCookieHeader(c.req.header("cookie") || null);
  if (c.req.method === "POST" && !cookies[SESSION_COOKIE]
      && /^application\/json(?:\s*;|$)/i.test(c.req.header("content-type") || "")) {
    // Login and guest view counting accept JSON independently of browser session cookies.
    if (url.pathname === MINIAPP_LOGIN_PATH || ARTICLE_VIEW_PATH.test(url.pathname)) return next();
    // Native password sign-in and guest attempts do not have an existing session token.
    if ((url.pathname === PASSWORD_LOGIN_PATH || url.pathname === ATTEMPTS_PATH)
        && hasMiniappReferer(c.req.header("referer"), c.env.WECHAT_MINIAPP_APP_ID)) return next();
    // The allowed handlers authenticate the explicit token or apply the guest trial gate.
    if ((MINIAPP_SESSION_WRITES.has(url.pathname) || MESSAGE_READ_PATH.test(url.pathname))
        && extractSessionToken(null, c.req.header("authorization"))) return next();
  }
  const origin = c.req.header("origin");
  const fetchSite = c.req.header("sec-fetch-site");
  const siteOrigin = c.env.SITE_ORIGIN?.replace(/\/$/, "") || url.origin;
  const allowedOrigin = (value: string) => value === url.origin || value === siteOrigin;
  if (fetchSite === "cross-site" || (origin && !allowedOrigin(origin))) {
    return c.json({ error: "csrf_rejected", message: "来源校验未通过" }, 403);
  }
  if (!origin && fetchSite !== "same-origin" && (cookies[SESSION_COOKIE] || url.pathname.startsWith("/api/v1/auth/wechat/code/"))) {
    const referer = c.req.header("referer");
    let refererOrigin = "";
    try {
      if (referer) refererOrigin = new URL(referer).origin;
    } catch {}
    if (!allowedOrigin(refererOrigin)) {
      return c.json({ error: "csrf_rejected", message: "来源校验未通过" }, 403);
    }
  }
  await next();
});

async function rateLimitLogin(db: D1Database, area: string, ip: string, account: string): Promise<boolean> {
  if (!await checkRateLimit(db, `login:${area}:ip:${ip}`, 35, 300)) return false;
  const accountHash = await sha256Hex(account.toLowerCase());
  return checkRateLimit(db, `login:${area}:account:${accountHash}`, 10, 300);
}

app.route("/v1/mp", mpApp);
app.route("/v1/article-highlights", articleHighlightsApp);
app.route("/v1/personal-notes", personalArticleNotesApp);
app.route("/v1/developers", developerConsoleApp);
app.route("/open/v1", openApiApp);

// Health & content stats (reads synced versions live from site_meta)
app.get("/v1/health", async (c) => {
  const [articles, questions, cases, metaRows] = await Promise.all([
    c.env.DB_CONTENT.prepare("SELECT count(*) AS cnt FROM articles").first<{ cnt: number }>(),
    c.env.DB_CONTENT.prepare("SELECT count(*) AS cnt FROM questions").first<{ cnt: number }>(),
    c.env.DB_CONTENT.prepare("SELECT count(*) AS cnt FROM cases").first<{ cnt: number }>(),
    c.env.DB_CONTENT.prepare(
      "SELECT key, value FROM site_meta WHERE key IN ('study_version', 'notes_version', 'exam_bank_version', 'release_date')"
    ).all<{ key: string; value: string }>(),
  ]);
  const meta = Object.fromEntries((metaRows.results || []).map((r) => [r.key, r.value]));
  const versions = {
    study: meta.study_version || "1.0.3",
    notes: meta.notes_version || "1.0.3",
    examBank: meta.exam_bank_version || "1.0.1",
    releaseDate: meta.release_date || "2026-11-27",
  };
  return c.json({
    ok: true,
    site: c.env.SITE_ORIGIN || "https://rkgx.cc",
    contentVersion: `${versions.releaseDate} · 笔记 v${versions.study} / 改写 v${versions.notes} / 题库 v${versions.examBank}`,
    versions,
    counts: {
      articles: articles?.cnt ?? 0,
      questions: questions?.cnt ?? 0,
      cases: cases?.cnt ?? 0,
    },
  });
});

app.get("/v1/site-stats", async (c) => {
  if (cachedSiteStats && cachedSiteStats.expiresAt > Date.now()) {
    return c.json(cachedSiteStats.totals);
  }

  const row = await c.env.DB_USER.prepare(
    `SELECT ${LEARNER_COUNT_COLUMN},
       (SELECT COALESCE(SUM(view_count), 0) FROM article_stats WHERE series IN ('study', 'notes')) AS textbook_article_views`,
  ).first<{ learner_count: number; textbook_article_views: number }>();
  if (!row) return c.json({ error: "site_stats_unavailable" }, 503);

  const totals = { learnerCount: row.learner_count, articleViews: row.textbook_article_views };
  cachedSiteStats = { totals, expiresAt: Date.now() + SITE_STATS_TTL_MS };
  return c.json(totals);
});

// ============================================================
// 1. WeChat-Only Auth Endpoints
// ============================================================

app.get("/v1/auth/me", async (c) => {
  const user = await getSessionUser(c.env.DB_USER, c.req.header("cookie") || null, c.req.header("authorization") || null);
  const inWeChat = isWeChatBrowser(c.req.header("user-agent") || null);
  return c.json({
    authenticated: Boolean(user),
    user,
    capabilities: {
      inWeChat,
      mpOAuthEnabled: Boolean(c.env.WECHAT_MP_APP_ID && c.env.WECHAT_MP_APP_SECRET),
      openQrEnabled: Boolean(c.env.WECHAT_OPEN_APP_ID && c.env.WECHAT_OPEN_APP_SECRET),
      mpCodeEnabled: true,
      devMockEnabled: c.env.DEV_MOCK_WECHAT === "true",
    },
  });
});

// Redirect to WeChat OAuth2 (MP in WeChat browser / Open Platform QR on desktop)
app.get("/v1/auth/wechat/start", (c) => {
  const mode = c.req.query("mode") || (isWeChatBrowser(c.req.header("user-agent") || null) ? "mp" : "open");
  const next = safeNextUrl(c.req.query("next"));
  const origin = new URL(c.req.url).origin;
  const secure = origin.startsWith("https://");

  const stateNonce = randomHex(16);
  const statePayload = `${stateNonce}:${encodeURIComponent(next)}`;
  const stateCookie = [
    `${OAUTH_STATE_COOKIE}=${encodeURIComponent(statePayload)}`,
    "Path=/api/v1/auth/wechat",
    "HttpOnly",
    "SameSite=Lax",
    "Max-Age=300",
    ...(secure ? ["Secure"] : []),
  ].join("; ");

  const redirectUri = encodeURIComponent(`${origin}/api/v1/auth/wechat/callback?mode=${mode}`);

  if (mode === "mp" && c.env.WECHAT_MP_APP_ID) {
    const authUrl =
      `https://open.weixin.qq.com/connect/oauth2/authorize` +
      `?appid=${encodeURIComponent(c.env.WECHAT_MP_APP_ID)}` +
      `&redirect_uri=${redirectUri}` +
      `&response_type=code&scope=snsapi_userinfo&state=${encodeURIComponent(stateNonce)}#wechat_redirect`;
    return new Response(null, {
      status: 302,
      headers: { Location: authUrl, "Set-Cookie": stateCookie, "Cache-Control": "no-store" },
    });
  }

  if (mode === "open" && c.env.WECHAT_OPEN_APP_ID) {
    const authUrl =
      `https://open.weixin.qq.com/connect/qrconnect` +
      `?appid=${encodeURIComponent(c.env.WECHAT_OPEN_APP_ID)}` +
      `&redirect_uri=${redirectUri}` +
      `&response_type=code&scope=snsapi_login&state=${encodeURIComponent(stateNonce)}#wechat_redirect`;
    return new Response(null, {
      status: 302,
      headers: { Location: authUrl, "Set-Cookie": stateCookie, "Cache-Control": "no-store" },
    });
  }

  return c.json(
    {
      error: "wechat_not_configured",
      message: "微信开放平台或服务号密钥尚未配置，请使用公众号验证码登录或完成 Secrets 配置。",
    },
    503
  );
});

// WeChat OAuth2 Callback (MP + Open Platform)
app.get("/v1/auth/wechat/callback", async (c) => {
  const code = c.req.query("code");
  const state = c.req.query("state");
  const mode = c.req.query("mode") === "mp" ? "mp" : "open";
  const cookies = parseCookieHeader(c.req.header("cookie") || null);
  const stored = cookies[OAUTH_STATE_COOKIE] || "";
  const [expectedNonce, encodedNext] = stored.split(":", 2);
  const next = safeNextUrl(encodedNext ? decodeURIComponent(encodedNext) : "/");

  if (!code || !state || !expectedNonce || !timingSafeEqual(state, expectedNonce)) {
    return c.redirect(`/login/?error=invalid_state`);
  }

  const appId = mode === "mp" ? c.env.WECHAT_MP_APP_ID : c.env.WECHAT_OPEN_APP_ID;
  const appSecret = mode === "mp" ? c.env.WECHAT_MP_APP_SECRET : c.env.WECHAT_OPEN_APP_SECRET;
  if (!appId || !appSecret) {
    return c.redirect(`/login/?error=wechat_not_configured`);
  }

  const tokenUrl =
    `https://api.weixin.qq.com/sns/oauth2/access_token` +
    `?appid=${encodeURIComponent(appId)}&secret=${encodeURIComponent(appSecret)}` +
    `&code=${encodeURIComponent(code)}&grant_type=authorization_code`;
  const tokenRes = await fetch(tokenUrl);
  const tokenJson = (await tokenRes.json()) as {
    access_token?: string;
    openid?: string;
    unionid?: string;
    errcode?: number;
  };

  if (!tokenJson.openid || !tokenJson.access_token) {
    return c.redirect(`/login/?error=wechat_token_failed`);
  }

  let nickname = "";
  let avatarUrl = "";
  let unionid = tokenJson.unionid || null;

  try {
    const infoRes = await fetch(
      `https://api.weixin.qq.com/sns/userinfo?access_token=${encodeURIComponent(tokenJson.access_token)}&openid=${encodeURIComponent(tokenJson.openid)}&lang=zh_CN`
    );
    const info = (await infoRes.json()) as { nickname?: string; headimgurl?: string; unionid?: string };
    if (info.nickname) nickname = info.nickname;
    if (info.headimgurl) avatarUrl = info.headimgurl.replace(/^http:\/\//, "https://");
    if (info.unionid) unionid = info.unionid;
  } catch {
    // Fallback to openid-only profile if userinfo fetch fails
  }

  const { sessionToken } = await upsertWeChatUserAndCreateSession(c.env.DB_USER, {
    provider: mode === "mp" ? "mp_oauth" : "open_qr",
    openid: tokenJson.openid,
    unionid,
    nickname,
    avatarUrl,
    userAgent: c.req.header("user-agent") || "",
  });

  const secure = new URL(c.req.url).protocol === "https:";
  const headers = new Headers({ Location: next, "Cache-Control": "no-store" });
  headers.append("Set-Cookie", buildSessionCookie(sessionToken, secure));
  headers.append(
    "Set-Cookie",
    `${OAUTH_STATE_COOKIE}=; Path=/api/v1/auth/wechat; HttpOnly; SameSite=Lax; Max-Age=0`
  );
  return new Response(null, { status: 302, headers });
});

// Official Account 6-digit reply-code generator (bound to originating client via secret_hash)
app.post("/v1/auth/wechat/code/create", async (c) => {
  const ip = getClientIp(c.req);
  if (!await checkRateLimit(c.env.DB_USER, `wx_code_create:${ip}`, 30, 300)) {
    return c.json({ error: "rate_limited", message: "获取验证码过于频繁，请稍后再试" }, 429);
  }

  const pollSecret = randomHex(32);
  const secretHash = await sha256Hex(pollSecret);
  const nowIso = new Date().toISOString();
  const expiresAt = new Date(Date.now() + 5 * 60 * 1000).toISOString();

  let chosenCode = "";
  for (let attempt = 0; attempt < 6; attempt++) {
    const bytes = new Uint8Array(4);
    crypto.getRandomValues(bytes);
    const num = (((bytes[0] << 16) | (bytes[1] << 8) | bytes[2]) % 900000) + 100000;
    const candidate = String(num);

    await c.env.DB_USER.prepare("DELETE FROM wechat_login_codes WHERE code = ? AND expires_at <= ?")
      .bind(candidate, nowIso)
      .run();

    const ins = await c.env.DB_USER.prepare(
      `INSERT OR IGNORE INTO wechat_login_codes (code, secret_hash, status, expires_at, created_at)
       VALUES (?, ?, 'pending', ?, datetime('now'))`
    )
      .bind(candidate, secretHash, expiresAt)
      .run();

    if ((ins.meta?.changes ?? 0) > 0) {
      chosenCode = candidate;
      break;
    }
  }

  if (!chosenCode) {
    return c.json({ error: "busy", message: "验证码生成繁忙，请重试" }, 503);
  }

  const secure = new URL(c.req.url).protocol === "https:";
  const pollCookie = [
    `${WX_POLL_COOKIE}${chosenCode}=${pollSecret}`,
    "Path=/api/v1/auth/wechat/code",
    "HttpOnly",
    "SameSite=Lax",
    "Max-Age=300",
    ...(secure ? ["Secure"] : []),
  ].join("; ");

  return new Response(
    JSON.stringify({ code: chosenCode, expiresAt, expiresInSeconds: 300 }),
    {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        "Set-Cookie": pollCookie,
      },
    }
  );
});

// Poll status of 6-digit Official Account reply-code (requires matching client pollSecret)
app.post("/v1/auth/wechat/code/poll", async (c) => {
  const body = await c.req.json<{ code?: unknown }>().catch(() => ({ code: "" }));
  const code = typeof body?.code === "string" ? body.code.trim() : "";
  if (!/^\d{6}$/.test(code)) return c.json({ status: "invalid" }, 400);

  const cookies = parseCookieHeader(c.req.header("cookie") || null);
  const pollSecret = cookies[`${WX_POLL_COOKIE}${code}`] || "";
  if (!/^[a-f0-9]{64}$/.test(pollSecret)) return c.json({ status: "invalid" }, 403);
  const secretHash = await sha256Hex(pollSecret);
  const nowIso = new Date().toISOString();
  const row = await c.env.DB_USER.prepare(
    "SELECT status FROM wechat_login_codes WHERE code = ? AND secret_hash = ? AND expires_at > ?"
  ).bind(code, secretHash, nowIso).first<{ status: string }>();
  if (!row) return c.json({ status: "expired" });
  if (!await checkRateLimit(c.env.DB_USER, `wx_code_poll:${secretHash}`, 150, 300)) {
    return c.json({ status: "rate_limited" }, 429, { "Retry-After": "300" });
  }
  if (row.status === "pending") return c.json({ status: "pending" });
  if (row.status === "verified") {
    const verified = await c.env.DB_USER.prepare(
      `UPDATE wechat_login_codes SET status = 'consumed'
       WHERE code = ? AND secret_hash = ? AND status = 'verified' AND expires_at > ? AND openid IS NOT NULL
       RETURNING openid, nickname`
    ).bind(code, secretHash, nowIso).first<{ openid: string; nickname: string | null }>();
    if (!verified) return c.json({ status: "consumed" });

    const { user, sessionToken } = await upsertWeChatUserAndCreateSession(c.env.DB_USER, {
      provider: "mp_code",
      openid: verified.openid,
      nickname: verified.nickname || undefined,
      userAgent: c.req.header("user-agent") || "",
    });
    const secure = new URL(c.req.url).protocol === "https:";
    const headers = new Headers({
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    });
    headers.append("Set-Cookie", buildSessionCookie(sessionToken, secure));
    headers.append(
      "Set-Cookie",
      `${WX_POLL_COOKIE}${code}=; Path=/api/v1/auth/wechat/code; HttpOnly; SameSite=Lax; Max-Age=0${secure ? "; Secure" : ""}`
    );
    return new Response(JSON.stringify({ status: "authenticated", user }), {
      status: 200,
      headers,
    });
  }
  return c.json({ status: "consumed" });
});

// WeChat Official Account Server Callback (GET verify + POST XML message for 6-digit login code)
app.get("/v1/auth/wechat/mp-webhook", async (c) => {
  const token = c.env.WECHAT_CALLBACK_TOKEN;
  const signature = c.req.query("signature") || "";
  const timestamp = c.req.query("timestamp") || "";
  const nonce = c.req.query("nonce") || "";
  const echostr = c.req.query("echostr") || "";
  if (!token) return c.text("token_not_configured", 503);

  const joined = [token, timestamp, nonce].sort().join("");
  const data = new TextEncoder().encode(joined);
  const hash = await crypto.subtle.digest("SHA-1", data);
  const expected = Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
  if (!timingSafeEqual(expected, signature)) return c.text("invalid_signature", 403);
  return c.text(echostr);
});

app.post("/v1/auth/wechat/mp-webhook", async (c) => {
  const token = c.env.WECHAT_CALLBACK_TOKEN;
  const signature = c.req.query("signature") || "";
  const timestamp = c.req.query("timestamp") || "";
  const nonce = c.req.query("nonce") || "";
  if (!token) return c.text("success");

  const joined = [token, timestamp, nonce].sort().join("");
  const hash = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(joined));
  const expected = Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
  if (!timingSafeEqual(expected, signature)) return c.text("invalid_signature", 403);

  const xml = await c.req.text();
  const fromUser = xml.match(/<FromUserName><!\[CDATA\[([^\]]+)\]\]><\/FromUserName>/)?.[1];
  const toUser = xml.match(/<ToUserName><!\[CDATA\[([^\]]+)\]\]><\/ToUserName>/)?.[1];
  const msgType = xml.match(/<MsgType><!\[CDATA\[([^\]]+)\]\]><\/MsgType>/)?.[1];
  const eventType = xml.match(/<Event><!\[CDATA\[([^\]]+)\]\]><\/Event>/)?.[1];
  const content = xml.match(/<Content><!\[CDATA\[([^\]]+)\]\]><\/Content>/)?.[1]?.trim();

  function buildWeChatTextReply(text: string) {
    const replyXml = `<xml><ToUserName><![CDATA[${fromUser}]]></ToUserName><FromUserName><![CDATA[${toUser}]]></FromUserName><CreateTime>${Math.floor(Date.now() / 1000)}</CreateTime><MsgType><![CDATA[text]]></MsgType><Content><![CDATA[${text}]]></Content></xml>`;
    return new Response(replyXml, { headers: { "Content-Type": "application/xml; charset=utf-8" } });
  }

  const origin = c.env.SITE_ORIGIN || "https://rkgx.cc";

  if (fromUser && toUser && msgType === "event" && eventType === "subscribe") {
    return buildWeChatTextReply(
      [
        "欢迎关注「信息系统项目管理师」，祝你高项备考顺利！",
        "【软考高项自学站】\nhttps://xxxtxmgls.com/\nxxxtxmgls 取自「信息系统项目管理师」的拼音首字母。站内提供学习笔记、教材改写版、历年真题、案例分析、错题复习和 AI 论文修改。",
        "【微信小程序】在微信搜索「rkgx」，或扫描官网首页的小程序码。使用同一账号登录后，学习记录和学分可在网页和小程序之间同步。",
        "【网页版登录】\nhttps://xxxtxmgls.com/login/\n把网页上最新的 6 位数字发到本对话框，网页会自动登录。",
        "【开源】网站源码采用 MIT 许可证。\nhttps://github.com/bluexp/rkgx",
      ].join("\n\n")
    );
  }

  if (fromUser && toUser && msgType === "event" && eventType === "SCAN") {
    return buildWeChatTextReply(
      `欢迎回来！请直接回复 ${origin}/login/ 网页上最新的 6 位数字，系统将在 2 秒内自动完成登录。`
    );
  }

  if (
    fromUser &&
    toUser &&
    content &&
    (/(登录|登陆|验证码|扫码|怎么登|注册|密码|rkgx)/i.test(content) || /^(1|网站|网址|学习|刷题|答题)$/.test(content))
  ) {
    return buildWeChatTextReply(
      `登录很简单，分 3 步：\n\n1. 打开 ${origin}/login/\n2. 查看网页上显示的最新 6 位数字\n3. 把这 6 位数字发到本对话框，网页自动登录\n\n同一浏览器登录一次可保持 180 天免登；登录后也可在「个人中心」设置账号密码，方便在电脑上直接登录。`
    );
  }

  if (fromUser && toUser && content && /^\d{6}$/.test(content)) {
    const res = await c.env.DB_USER.prepare(
      `UPDATE wechat_login_codes
       SET status = 'verified', openid = ?
       WHERE code = ? AND status = 'pending' AND secret_hash <> '' AND expires_at > ?`
    )
      .bind(fromUser, content, new Date().toISOString())
      .run();

    const reply =
      (res.meta?.changes ?? 0) > 0
        ? `✅ ${content} 验证成功，请返回网页（2 秒内自动登录）。\n下次登录：\n• 同一浏览器 180 天免登\n• 换设备或重登时，直接发送网页最新 6 位数字即可 注：每次扫码都需要输入6位数字哦`
        : `⚠️ ${content} 已失效，请发送网页上最新的 6 位数字重新登录。`;

    return buildWeChatTextReply(reply);
  }

  if (fromUser && toUser && msgType === "text" && content) {
    return buildWeChatTextReply(
      `留言已收到！\n\n• 自学站：${origin}\n• 登录：打开 ${origin}/login/ 发送网页上的 6 位数字\n• 题目提问或反馈：${origin}/messages/?tab=tickets`
    );
  }
  return c.text("success");
});

// Local Development Mock WeChat Login (STRICTLY disabled unless DEV_MOCK_WECHAT === 'true')
app.post("/v1/auth/wechat/dev-login", async (c) => {
  if (c.env.DEV_MOCK_WECHAT !== "true") {
    return c.json({ error: "forbidden" }, 403);
  }
  const body = (await c.req.json().catch(() => ({}))) as { nickname?: string };
  const nickname = (body.nickname || "高项备考测试号").trim().slice(0, 24);
  const { user, sessionToken } = await upsertWeChatUserAndCreateSession(c.env.DB_USER, {
    provider: "dev_mock",
    openid: "dev_mock_openid_001",
    unionid: "dev_mock_unionid_001",
    nickname,
    userAgent: c.req.header("user-agent") || "",
  });
  const secure = new URL(c.req.url).protocol === "https:";
  return new Response(JSON.stringify({ ok: true, user }), {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Set-Cookie": buildSessionCookie(sessionToken, secure),
    },
  });
});

// WeChat Mini Program One-Tap Login (wx.login code -> jscode2session)
app.post("/v1/auth/wechat/miniapp-login", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { code?: unknown; referralStudentNumber?: unknown };
  const code = typeof body?.code === "string" ? body.code.trim() : "";
  if (!code || code.length < 4) {
    return c.json({ error: "invalid_code", message: "缺少微信登录临时凭证 code" }, 400);
  }

  const referralNumber = typeof body.referralStudentNumber === "string" ? parseStudentNumber(body.referralStudentNumber) : null;
  const db = c.env.DB_USER;
  const completeLogin = async (openid: string, unionid: string | null = null) => {
    // Use the existing Mini Program identity namespace and referral ledger.
    const { user, sessionToken } = await upsertWeChatUserAndCreateSession(db, {
      provider: "mp_oauth",
      openid: `miniapp:${openid}`,
      unionid,
      userAgent: c.req.header("user-agent") || "WeChatMiniProgram",
    });
    const payload = { ok: true, token: sessionToken, user };
    if (referralNumber === null) return c.json(payload);

    try {
      const referrer = await findReferrer(db, referralNumber);
      if (!referrer || referrer.id === user.id) return c.json({ ...payload, referralStatus: "skipped" });
      let member = await ensureMemberReferral(db, user.id);
      if (!member.referred_at) {
        await bindMemberReferrer(db, user.id, referralNumber, referrer.id);
        member = await ensureMemberReferral(db, user.id);
      }
      return c.json({ ...payload, referralStatus: member.referrer_id === referrer.id ? "bound" : "skipped" });
    } catch (_) {
      return c.json({ ...payload, referralStatus: "unavailable" });
    }
  };

  const appId = c.env.WECHAT_MINIAPP_APP_ID?.trim();
  const appSecret = c.env.WECHAT_MINIAPP_APP_SECRET?.trim();

  if (!appId || !appSecret) {
    if (c.env.DEV_MOCK_WECHAT === "true") {
      return completeLogin(`dev_mp_${code.slice(0, 16)}`);
    }
    return c.json(
      {
        error: "miniapp_not_configured",
        message: "后端尚未配置微信小程序 AppID/AppSecret，暂请使用「账号密码登录」或联系管理员配置。",
      },
      503
    );
  }

  try {
    const wxUrl =
      `https://api.weixin.qq.com/sns/jscode2session` +
      `?appid=${encodeURIComponent(appId)}` +
      `&secret=${encodeURIComponent(appSecret)}` +
      `&js_code=${encodeURIComponent(code)}` +
      `&grant_type=authorization_code`;

    const wxRes = await fetch(wxUrl, { redirect: "error" });
    const wxJson = (await wxRes.json().catch(() => ({}))) as {
      openid?: string;
      unionid?: string;
      errcode?: number;
    };

    if (!wxJson.openid) {
      const errorCode = Number.isInteger(wxJson.errcode) ? wxJson.errcode : "unknown";
      return c.json(
        {
          error: "wechat_jscode_failed",
          message: `微信登录校验失败（errcode: ${errorCode}）`,
        },
        401
      );
    }

    return await completeLogin(wxJson.openid, wxJson.unionid || null);
  } catch (err) {
    if (isAccountSuspended(err)) throw err;
    console.error("[miniapp-login] WeChat login request failed");
    return c.json({ error: "miniapp_login_error", message: "微信登录服务暂时异常，请稍后重试。" }, 500);
  }
});

app.post("/v1/auth/logout", async (c) => {
  const token = extractSessionToken(c.req.header("cookie") || null, c.req.header("authorization") || null);
  if (token) {
    const hash = await sha256Hex(token);
    await c.env.DB_USER.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(hash).run();
  }
  const secure = new URL(c.req.url).protocol === "https:";
  return new Response(JSON.stringify({ ok: true }), {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Set-Cookie": buildClearSessionCookie(secure),
    },
  });
});

app.post("/v1/me/profile", async (c) => {
  const user = await getSessionUser(c.env.DB_USER, c.req.header("cookie") || null, c.req.header("authorization") || null);
  if (!user) return c.json({ error: "auth_required" }, 401);
  const parsed = profileUpdateSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message || "资料格式有误" }, 400);
  }
  const saved = await saveProfile(c.env.DB_USER, user.id, parsed.data);
  return c.json({
    ok: true,
    pointsAwarded: saved.rewards.reduce((sum, reward) => sum + reward.points, 0),
    rewards: saved.rewards,
    user: { ...user, nickname: parsed.data.nickname, targetExam: parsed.data.targetExam, dailyGoal: parsed.data.dailyGoal,
      avatarUrl: saved.avatar_url, pointsBalance: saved.points_balance, pointsLifetime: saved.points_lifetime },
  });
});

// ============================================================
// 2. Learning Attempts & Spaced Repetition (Day +1 / Day +7)
// ============================================================

const AttemptSchema = z.object({
  idempotencyKey: z.string().min(8).max(80),
  questionId: z.string().min(3).max(80),
  selectedAnswer: z.string().min(1).max(32),
  isGuessed: z.boolean().optional().default(false),
  viewedSolution: z.boolean().optional().default(false),
  durationMs: z.number().int().min(0).max(3600000).optional().default(0),
});

app.post("/v1/attempts", async (c) => {
  const parsed = AttemptSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "invalid_payload", issues: parsed.error.issues }, 400);
  }
  const input = parsed.data;
  const question = await c.env.DB_CONTENT.prepare(
    `SELECT id, bank_type, paper_id, chapter_code, section_code, answer, explanation,
            textbook_print_page, is_scorable, review_status, content_version, sources_json
     FROM questions WHERE id = ? LIMIT 1`
  )
    .bind(input.questionId)
    .first<{
      id: string;
      bank_type: string;
      paper_id: string | null;
      chapter_code: string | null;
      section_code: string;
      answer: string;
      explanation: string;
      textbook_print_page: number | null;
      is_scorable: number;
      review_status: string;
      content_version: number;
      sources_json: string;
    }>();

  if (!question) return c.json({ error: "question_not_found" }, 404);

  const user = await getSessionUser(c.env.DB_USER, c.req.header("cookie") || null, c.req.header("authorization") || null);
  if (!user && !await isFreeGuestQuestion(c.env.DB_CONTENT, question)) {
    return c.json({ error: "login_required", message: "登录后查看本题解析。" }, 403);
  }
  const denial = await checkContentScrapeGuard(c.env.DB_USER, user, "question", question.id);
  if (denial) return contentLimitResponse(denial, true);

  const normalizedSelected = input.selectedAnswer.trim().toUpperCase();
  const normalizedCorrect = question.answer.trim().toUpperCase();
  const isCorrect = question.is_scorable ? normalizedSelected === normalizedCorrect : true;
  let persisted = false;
  let attemptCount: number | null = null;
  let nextReviewDue: string | null = null;
  let pointsAwarded = 0;
  let pointsBalance: number | null = user?.pointsBalance ?? null;
  const pointsReasons: string[] = [];

  if (user) {
    const attemptId = `att_${randomHex(10)}`;
    const now = new Date();
    const nowIso = now.toISOString();

    const insertion = await c.env.DB_USER.prepare(
      `INSERT OR IGNORE INTO attempts (
        id, idempotency_key, user_id, question_id, bank_type, chapter_code, section_code,
        question_version, selected_answer, correct_answer, is_correct, is_guessed,
        viewed_solution, duration_ms, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        attemptId,
        input.idempotencyKey,
        user.id,
        question.id,
        question.bank_type,
        question.chapter_code || "",
        question.section_code || "",
        question.content_version,
        normalizedSelected,
        normalizedCorrect,
        isCorrect ? 1 : 0,
        input.isGuessed ? 1 : 0,
        input.viewedSolution ? 1 : 0,
        input.durationMs,
        nowIso
      )
      .run();

    persisted = true;
    const inserted = insertion.meta.changes > 0;

    let passedDueReview = false;
    // Update spaced repetition queue (Day +1 if wrong/guessed/viewed-first, Day +7 if stage 1 passed, Stage 3 mastered if stage 2 passed)
    if (inserted && question.is_scorable) {
      const existing = await c.env.DB_USER.prepare(
        "SELECT stage, wrong_count, due_at FROM review_queue WHERE user_id = ? AND question_id = ?"
      )
        .bind(user.id, question.id)
        .first<{ stage: number; wrong_count: number; due_at: string }>();

      const needsReview = !isCorrect || input.isGuessed || input.viewedSolution;
      if (needsReview) {
        const due = new Date(now.getTime() + 24 * 3600 * 1000).toISOString();
        nextReviewDue = due;
        const reason = !isCorrect ? "wrong" : input.isGuessed ? "guessed" : "viewed";
        await c.env.DB_USER.prepare(
          `INSERT INTO review_queue (user_id, question_id, chapter_code, section_code, stage, reason, due_at, last_reviewed_at, wrong_count, created_at)
           VALUES (?, ?, ?, ?, 1, ?, ?, ?, 1, ?)
           ON CONFLICT(user_id, question_id) DO UPDATE SET
             stage = 1,
             reason = excluded.reason,
             due_at = excluded.due_at,
             last_reviewed_at = excluded.last_reviewed_at,
             wrong_count = review_queue.wrong_count + 1`
        )
          .bind(user.id, question.id, question.chapter_code || "", question.section_code || "", reason, due, nowIso, nowIso)
          .run();
      } else if (existing) {
        if (existing.stage < 3 && existing.due_at <= nowIso) {
          passedDueReview = true;
        }
        const nextStage = existing.stage < 2 ? 2 : 3;
        const days = nextStage === 2 ? 7 : 30;
        const due = new Date(now.getTime() + days * 24 * 3600 * 1000).toISOString();
        nextReviewDue = nextStage === 2 ? due : null;
        await c.env.DB_USER.prepare(
          `UPDATE review_queue SET stage = ?, due_at = ?, last_reviewed_at = ? WHERE user_id = ? AND question_id = ?`
        )
          .bind(nextStage, due, nowIso, user.id, question.id)
          .run();
      }
    }

    // Award learning points (skip if learner clicked "view solution" without answering)
    if (inserted && !input.viewedSolution) {
      if (passedDueReview) {
        const rev = await awardPoints(c.env.DB_USER, {
          userId: user.id,
          eventType: "review_pass",
          eventKey: `review_pass:${question.id}:${beijingDate()}`,
          points: POINT_RULES.REVIEW_PASS,
          title: `通过错题复测：${question.id}`,
        });
        if (rev.awarded > 0) {
          pointsAwarded += rev.awarded;
          pointsBalance = rev.balance;
          pointsReasons.push(`错题复测通过 +${rev.awarded}`);
        }
      } else {
        const pts = isCorrect ? POINT_RULES.ATTEMPT_CORRECT : POINT_RULES.ATTEMPT_WRONG;
        const attPt = await awardPoints(c.env.DB_USER, {
          userId: user.id,
          eventType: "attempt",
          eventKey: `attempt:${question.id}`,
          points: pts,
          title: isCorrect ? `独立答对题目：${question.id}` : `完成题目练习：${question.id}`,
          dailyCap: POINT_RULES.ATTEMPT_DAILY_CAP,
        });
        if (attPt.awarded > 0) {
          pointsAwarded += attPt.awarded;
          pointsBalance = attPt.balance;
          pointsReasons.push(isCorrect ? `首次答对 +${attPt.awarded}` : `认真作答 +${attPt.awarded}`);
        }
      }

      const goalBonus = await checkAndAwardDailyGoal(c.env.DB_USER, user.id, user.dailyGoal);
      if (goalBonus > 0) {
        pointsAwarded += goalBonus;
        pointsBalance = (pointsBalance ?? user.pointsBalance) + goalBonus;
        pointsReasons.push(`达成每日目标 +${goalBonus}`);
      }
    }
    const progress = await getQuestionProgress(c.env.DB_USER, user.id, [question]);
    attemptCount = progress.get(question.id)?.count ?? 0;
  }

  const explanation = watermarkText(question.explanation, await userWatermark(c.env.DB_USER, user?.id, c.env.SESSION_SECRET));
  return c.json({
    ok: true,
    persisted,
    attemptCount,
    isScorable: Boolean(question.is_scorable),
    isCorrect,
    correctAnswer: normalizedCorrect,
    explanation,
    learningExplanationHtml: annotateLearningAnswer(explanation, question.id) || undefined,
    reviewStatus: question.review_status,
    textbookSection: question.section_code,
    textbookPrintPage: question.textbook_print_page,
    sources: JSON.parse(question.sources_json || "[]"),
    nextReviewDue,
    pointsAwarded,
    pointsBalance,
    pointsReasons,
  });
});

// Toggle "猜对" flag on latest attempt
app.post("/v1/attempts/mark-guessed", async (c) => {
  const user = await getSessionUser(c.env.DB_USER, c.req.header("cookie") || null, c.req.header("authorization") || null);
  if (!user) return c.json({ error: "auth_required" }, 401);
  const body = (await c.req.json().catch(() => ({}))) as {
    questionId?: string;
    chapterCode?: string;
    sectionCode?: string;
  };
  if (!body.questionId) return c.json({ error: "missing_question_id" }, 400);

  const nowIso = new Date().toISOString();
  const due = new Date(Date.now() + 24 * 3600 * 1000).toISOString();
  await c.env.DB_USER.prepare(
    `INSERT INTO review_queue (user_id, question_id, chapter_code, section_code, stage, reason, due_at, last_reviewed_at, wrong_count, created_at)
     VALUES (?, ?, ?, ?, 1, 'guessed', ?, ?, 1, ?)
     ON CONFLICT(user_id, question_id) DO UPDATE SET stage = 1, reason = 'guessed', due_at = excluded.due_at, last_reviewed_at = excluded.last_reviewed_at`
  )
    .bind(user.id, body.questionId, body.chapterCode || "", body.sectionCode || "", due, nowIso, nowIso)
    .run();

  return c.json({ ok: true, dueAt: due });
});

// Case study draft auto-save & retrieval
app.get("/v1/drafts/:targetType/:targetId", async (c) => {
  const user = await getSessionUser(c.env.DB_USER, c.req.header("cookie") || null, c.req.header("authorization") || null);
  if (!user) return c.json({ drafts: [] });
  const targetType = c.req.param("targetType");
  const targetId = c.req.param("targetId");
  const rows = await c.env.DB_USER.prepare(
    `SELECT part_no, content, self_score, self_notes, updated_at
     FROM drafts WHERE user_id = ? AND target_type = ? AND target_id = ? ORDER BY part_no`
  )
    .bind(user.id, targetType, targetId)
    .all();
  return c.json({ drafts: rows.results || [] });
});

const DraftSchema = z.object({
  targetType: z.enum(["case", "essay"]),
  targetId: z.string().min(2).max(80),
  partNo: z.number().int().min(0).max(20),
  content: z.string().max(20000),
  selfScore: z.number().int().min(0).max(100).nullable().optional(),
  selfNotes: z.string().max(2000).optional().default(""),
});

app.post("/v1/drafts", async (c) => {
  const user = await getSessionUser(c.env.DB_USER, c.req.header("cookie") || null, c.req.header("authorization") || null);
  if (!user) return c.json({ error: "auth_required", message: "请先微信登录以云端保存草稿" }, 401);
  const parsed = DraftSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid_payload" }, 400);

  const d = parsed.data;
  if (d.targetType === "case") {
    const item = await c.env.DB_CONTENT.prepare("SELECT parts_count FROM cases WHERE id = ?")
      .bind(d.targetId).first<{ parts_count: number }>();
    if (!item || d.partNo > item.parts_count) return c.json({ error: "案例或小问不存在。" }, 404);
  }
  const nowIso = new Date().toISOString();
  await c.env.DB_USER.prepare(
    `INSERT INTO drafts (user_id, target_type, target_id, part_no, content, self_score, self_notes, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, target_type, target_id, part_no) DO UPDATE SET
       content = excluded.content,
       self_score = excluded.self_score,
       self_notes = excluded.self_notes,
       updated_at = excluded.updated_at`
  )
    .bind(user.id, d.targetType, d.targetId, d.partNo, d.content, d.selfScore ?? null, d.selfNotes, nowIso)
    .run();

  let pointsAwarded = 0;
  let pointsBalance = user.pointsBalance;
  if (d.targetType === "case" && d.content.trim().length >= 30) {
    const ptRes = await awardPoints(c.env.DB_USER, {
      userId: user.id,
      eventType: "case_draft",
      eventKey: `case_draft:${d.targetType}:${d.targetId}`,
      points: POINT_RULES.CASE_DRAFT,
      title: `撰写案例分析草稿：${d.targetId}`,
    });
    pointsAwarded = ptRes.awarded;
    pointsBalance = ptRes.balance;
  }

  return c.json({ ok: true, updatedAt: nowIso, pointsAwarded, pointsBalance });
});

// ============================================================
// 3. Global Full-Text Search (SQLite FTS5 trigram)
// ============================================================

app.get("/v1/search", async (c) => {
  const raw = (c.req.query("q") || "").trim();
  const typeFilter = (c.req.query("type") || "").trim();
  if (raw.length < 2 || raw.length > 60) {
    return c.json({ query: raw, results: [] });
  }

  // Search full text where available, but only return excerpts of public blog posts.
  const user = await getSessionUser(c.env.DB_USER, c.req.header("cookie") || null, c.req.header("authorization") || null);
  const actor = user?.id || getClientIp(c.req);
  if (!await checkRateLimit(c.env.DB_USER, `search:${actor}`, 60, 60)) {
    return c.json({ error: "rate_limited", message: "搜索过于频繁，请稍后再试。" }, 429, { "Retry-After": "60" });
  }
  const filter = ["study", "notes", "blog", "question", "case"].includes(typeFilter) ? typeFilter : "";
  const phrase = `"${raw.replace(/"/g, '""')}"`;
  const searchUrl = `CASE WHEN entity_type IN ('study', 'notes') THEN
      '/' || entity_type || '/' || (SELECT route_slug FROM routed_articles WHERE id = entity_id) || '/'
    ELSE url END AS url`;
  const sql = `SELECT entity_type, entity_id, ${searchUrl}, title, subtitle,
                      CASE WHEN entity_type = 'blog' THEN
                        snippet(search_index, 5, '[[MARK_S]]', '[[MARK_E]]', '…', 24)
                      ELSE '' END AS excerpt
               FROM search_index
               WHERE search_index MATCH ? AND (? = '' OR entity_type = ?)
                 AND (? = 1 OR entity_type = ?)
               LIMIT 30`;
  const pattern = `%${raw.replace(/[\\%_]/g, "\\$&")}%`;
  const ftsQuery = user ? phrase : `{title subtitle} : ${phrase}`;
  const db = c.env.DB_CONTENT;
  const rows = raw.length >= 3
    ? {
        results: user
          ? (await db.prepare(sql).bind(phrase, filter, filter, 1, "").all<SearchRow>()).results
          : (await db.batch<SearchRow>([
              db.prepare(sql).bind(phrase, filter, filter, 0, "blog"),
              db.prepare(sql.replace("AND (? = 1 OR entity_type = ?)", "AND entity_type NOT IN ('blog', 'question')"))
                .bind(ftsQuery, filter, filter),
            ])).flatMap(({ results }) => results).slice(0, 30),
      }
    : await db.prepare(
        `SELECT entity_type, entity_id, ${searchUrl}, title, subtitle, '' AS excerpt
         FROM search_index
         WHERE (title LIKE ? ESCAPE '\\' OR subtitle LIKE ? ESCAPE '\\')
           AND (? = '' OR entity_type = ?) AND (? = 1 OR entity_type <> 'question')
         LIMIT 30`
      ).bind(pattern, pattern, filter, filter, user ? 1 : 0).all<SearchRow>();
  const results = rows.results.map((row) => ({
    ...row,
    url: safeHref(row.url),
    title: row.entity_type === "question" ? questionStemPreview(row.title) : row.title,
    excerpt: safeSnippetHtml(row.excerpt || ""),
  })).filter((row) => row.url);
  if (hasMiniappReferer(c.req.header("referer"), c.env.WECHAT_MINIAPP_APP_ID)) {
    return c.json({
      query: raw,
      results,
      articles: results.filter(({ entity_type }) => entity_type === "study" || entity_type === "notes")
        .map(({ entity_type, entity_id, title, url }) => ({
          id: entity_id, series: entity_type, title, slug: url.split("/")[2],
        })),
      questions: results.filter(({ entity_type }) => entity_type === "question")
        .map(({ entity_id, title, subtitle }) => ({ id: entity_id, stem: title, source_label: subtitle })),
      cases: results.filter(({ entity_type }) => entity_type === "case")
        .map(({ entity_id, title, subtitle }) => ({ id: entity_id, topic: title, label: subtitle })),
    });
  }
  return c.json({ query: raw, results });
});

type SearchRow = {
  entity_type: string;
  entity_id: string;
  url: string;
  title: string;
  subtitle: string;
  excerpt: string;
};

// ============================================================
// 4. Article Reading Stats & Errata Feedback
// ============================================================

const articleViewCursorSchema = z.object({
  timestamp: z.string().regex(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/),
  id: z.string().regex(/^(?:vw_[0-9a-f]{16})?$/),
});
const legacyArticleViewSchema = articleViewCursorSchema.extend({
  id: z.string().regex(/^vw_[0-9a-f]{16}$/),
  articleId: z.string().regex(/^(study|notes)-[0-9]+$/),
  visitorKey: z.string().regex(/^(?:g:[0-9a-f]{16}|u:[A-Za-z0-9._-]{1,80})$/),
});

type ViewableArticle = { id: string; series: string; title: string; subject: string };

function readArticleViewCount(db: D1Database, id: string) {
  return db.prepare("SELECT view_count, unique_readers FROM article_stats WHERE article_id = ?")
    .bind(id).first<{ view_count: number; unique_readers: number }>();
}

function articleViewStatements(db: D1Database, art: ViewableArticle, view: {
  id: string; userId: string | null; visitorKey: string; timestamp: string;
}, syncBatchId: string | null = null) {
  const displayTitle = art.subject || art.title;
  const checkBatch = syncBatchId
    ? "AND EXISTS (SELECT 1 FROM article_view_sync_checkpoint WHERE source = 'rkgx.cc' AND batch_id = ?)"
    : "";
  return [
    db.prepare(`INSERT INTO article_view_logs (id, article_id, series, title, user_id, visitor_key, created_at)
      SELECT ?, ?, ?, ?, ?, ?, ?
      WHERE NOT EXISTS (
        SELECT 1 FROM article_view_logs WHERE article_id = ? AND visitor_key = ?
          AND created_at BETWEEN datetime(?, '-30 minutes') AND datetime(?, '+30 minutes')
      ) ${checkBatch}
      ON CONFLICT(id) DO NOTHING`)
      .bind(view.id, art.id, art.series, displayTitle, view.userId, view.visitorKey, view.timestamp,
        art.id, view.visitorKey, view.timestamp, view.timestamp, ...(syncBatchId ? [syncBatchId] : [])),
    db.prepare(`INSERT INTO article_stats (article_id, series, title, view_count, unique_readers, last_viewed_at)
      SELECT ?, ?, ?, 1, NOT EXISTS (
        SELECT 1 FROM article_view_logs WHERE article_id = ? AND visitor_key = ? AND id <> ?
      ), ? WHERE changes() = 1
      ON CONFLICT(article_id) DO UPDATE SET
        series = excluded.series, title = excluded.title,
        view_count = article_stats.view_count + 1,
        unique_readers = article_stats.unique_readers + excluded.unique_readers,
        last_viewed_at = max(article_stats.last_viewed_at, excluded.last_viewed_at)`)
      .bind(art.id, art.series, displayTitle, art.id, view.visitorKey, view.id, view.timestamp),
  ];
}

app.get("/v1/articles/:id/view", async (c) => {
  const { id } = c.req.param();
  const stat = await readArticleViewCount(c.env.DB_USER, id);
  return c.json({ ok: true, viewCount: stat?.view_count ?? 0, uniqueReaders: stat?.unique_readers ?? 0 });
});

app.post("/v1/articles/:id/view", async (c) => {
  const articleId = c.req.param("id").trim().slice(0, 80);
  if (!articleId) return c.json({ error: "invalid_id" }, 400);

  const art = await c.env.DB_CONTENT.prepare(
    "SELECT id, series, title, subject FROM articles WHERE id = ? LIMIT 1"
  ).bind(articleId).first<ViewableArticle>();
  if (!art) return c.json({ error: "not_found" }, 404);

  const db = c.env.DB_USER;
  const user = await getSessionUser(db, c.req.header("cookie") || null, c.req.header("authorization") || null);
  const ua = (c.req.header("user-agent") || "").slice(0, 120);
  const visitorKey = user ? `u:${user.id}` : `g:${(await sha256Hex(`${getClientIp(c.req.raw)}|${ua}`)).slice(0, 16)}`;
  const view = {
    id: `vw_${randomHex(8)}`, userId: user?.id ?? null, visitorKey,
    timestamp: new Date().toISOString().slice(0, 19).replace("T", " "),
  };
  const [written] = await db.batch(articleViewStatements(db, art, view));
  if (written.meta.changes) cachedSiteStats = undefined;
  const stat = await readArticleViewCount(db, art.id);
  return c.json({ ok: true, viewCount: stat?.view_count ?? 0, uniqueReaders: stat?.unique_readers ?? 0 });
});

app.on(["GET", "POST"], "/v1/internal/article-view-sync", async (c) => {
  const key = c.env.ARTICLE_VIEW_SYNC_KEY;
  if (!key || !timingSafeEqual(c.req.header("authorization") || "", `Bearer ${key}`)) {
    return c.json({ error: "not_found" }, 404);
  }
  const db = c.env.DB_USER;
  const current = await db.prepare(
    "SELECT timestamp, event_id AS id FROM article_view_sync_checkpoint WHERE source = 'rkgx.cc'"
  ).first<{ timestamp: string; id: string }>();
  if (!current) return c.json({ error: "checkpoint_unavailable" }, 503);
  if (c.req.method === "GET") return c.json(current);

  const payload = z.object({
    after: articleViewCursorSchema,
    views: z.array(legacyArticleViewSchema).min(1).max(24),
  }).safeParse(await c.req.json().catch(() => null));
  if (!payload.success) return c.json({ error: "invalid_batch" }, 400);
  const { after, views } = payload.data;
  if (current.timestamp !== after.timestamp || current.id !== after.id) return c.json({ error: "checkpoint_changed" }, 409);
  let previous = `${after.timestamp}/${after.id}`;
  for (const view of views) {
    const cursor = `${view.timestamp}/${view.id}`;
    if (cursor <= previous || !Number.isFinite(Date.parse(view.timestamp.replace(" ", "T") + "Z")) ||
        Date.parse(view.timestamp.replace(" ", "T") + "Z") > Date.now()) return c.json({ error: "invalid_order" }, 400);
    previous = cursor;
  }
  const ids = [...new Set(views.map((view) => view.articleId))];
  const content = await c.env.DB_CONTENT.prepare(`SELECT id, series, title, subject FROM articles
    WHERE series IN ('study', 'notes') AND id IN (${ids.map(() => "?").join(", ")})`)
    .bind(...ids).all<ViewableArticle>();
  const articles = new Map(content.results.map((article) => [article.id, article]));
  if (articles.size !== ids.length) return c.json({ error: "unknown_legacy_article" }, 409);
  const userIds = [...new Set(views.filter((v) => v.visitorKey.startsWith("u:")).map((v) => v.visitorKey.slice(2)))];
  const users = userIds.length ? await db.prepare(`SELECT id FROM users WHERE id IN (${userIds.map(() => "?").join(", ")})`)
    .bind(...userIds).all<{ id: string }>() : null;
  const knownUsers = new Set(users?.results.map(({ id }) => id));
  const last = views[views.length - 1];
  const batchId = randomHex(16);
  const statements = await Promise.all(views.map(async (view) => {
    const claimedUser = view.visitorKey.startsWith("u:") ? view.visitorKey.slice(2) : null;
    const userId = claimedUser && knownUsers.has(claimedUser) ? claimedUser : null;
    const visitorKey = claimedUser && !userId
      ? `legacy:${(await sha256Hex(view.visitorKey)).slice(0, 32)}` : view.visitorKey;
    return articleViewStatements(db, articles.get(view.articleId)!, { ...view, userId, visitorKey }, batchId);
  }));
  const [advanced, ...results] = await db.batch([
    db.prepare(`UPDATE article_view_sync_checkpoint SET timestamp = ?, event_id = ?, batch_id = ?
      WHERE source = 'rkgx.cc' AND timestamp = ? AND event_id = ?`)
      .bind(last.timestamp, last.id, batchId, after.timestamp, after.id),
    ...statements.flat(),
  ]);
  if (!advanced.meta.changes) return c.json({ error: "checkpoint_changed" }, 409);
  const imported = results.filter((_, index) => index % 2 === 0).reduce((sum, result) => sum + result.meta.changes, 0);
  if (imported) cachedSiteStats = undefined;
  return c.json({ ok: true, imported, duplicates: views.length - imported });
});

app.post("/v1/errata", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    entityType?: string;
    entityId?: string;
    description?: string;
  };
  const description = (body.description || "").trim();
  if (!body.entityType || !body.entityId || description.length < 5 || description.length > 1000) {
    return c.json({ error: "请填写 5–1000 字的勘误说明。" }, 400);
  }
  const user = await getSessionUser(c.env.DB_USER, c.req.header("cookie") || null, c.req.header("authorization") || null);
  const id = `err_${randomHex(8)}`;
  await c.env.DB_USER.prepare(
    `INSERT INTO errata_reports (id, user_id, entity_type, entity_id, description, status, created_at)
     VALUES (?, ?, ?, ?, ?, 'open', datetime('now'))`
  )
    .bind(id, user?.id || null, body.entityType.slice(0, 32), body.entityId.slice(0, 80), description)
    .run();

  let pointsAwarded = 0;
  if (user) {
    const pt = await awardPoints(c.env.DB_USER, {
      userId: user.id,
      eventType: "errata",
      eventKey: `errata:${id}`,
      points: POINT_RULES.ERRATA_SUBMIT,
      title: `提交内容勘误反馈：${body.entityId}`,
      dailyCap: POINT_RULES.ERRATA_DAILY_CAP,
    });
    pointsAwarded = pt.awarded;
  }
  return c.json({ ok: true, id, pointsAwarded });
});

// ============================================================
// 5. Points & Rewards Store API
// ============================================================

app.post("/v1/points/checkin", async (c) => {
  const user = await getSessionUser(c.env.DB_USER, c.req.header("cookie") || null, c.req.header("authorization") || null);
  if (!user) return c.json({ error: "auth_required" }, 401);
  const res = await performDailyCheckin(c.env.DB_USER, user.id);
  return c.json({ ok: true, ...res });
});

app.post("/v1/points/read-complete", async (c) => {
  const user = await getSessionUser(c.env.DB_USER, c.req.header("cookie") || null, c.req.header("authorization") || null);
  if (!user) return c.json({ error: "auth_required" }, 401);
  const body = (await c.req.json().catch(() => ({}))) as { articleId?: string };
  const articleId = (body.articleId || "").trim();
  if (!articleId || articleId.length > 80) return c.json({ error: "invalid_article_id" }, 400);

  const art = await c.env.DB_CONTENT.prepare("SELECT id, title, subject FROM articles WHERE id = ? LIMIT 1")
    .bind(articleId)
    .first<{ id: string; title: string; subject: string }>();
  if (!art) return c.json({ error: "article_not_found" }, 404);

  const opened = await c.env.DB_USER.prepare(
    `SELECT 1 FROM content_access_daily
     WHERE actor_key = ? AND kind = 'article' AND entity_id = ?
       AND biz_date >= ? AND created_at <= ? LIMIT 1`
  ).bind(
    `u:${user.id}`, art.id, beijingDate(new Date(Date.now() - 86_400_000)),
    new Date(Date.now() - MIN_ARTICLE_READING_SECONDS * 1000).toISOString()
  ).first();
  if (!opened) {
    return c.json({
      error: "reading_time_required",
      message: `请先打开正文并阅读至少 ${MIN_ARTICLE_READING_SECONDS} 秒，再标记已读。`,
    }, 409);
  }

  const res = await awardPoints(c.env.DB_USER, {
    userId: user.id,
    eventType: "read",
    eventKey: `read:${art.id}`,
    points: POINT_RULES.READ_ARTICLE,
    title: `完成阅读：${art.subject || art.title}`,
    dailyCap: POINT_RULES.READ_DAILY_CAP,
  });
  return c.json({ ok: true, ...res });
});

app.get("/v1/rewards", async (c) => {
  const user = await getSessionUser(c.env.DB_USER, c.req.header("cookie") || null, c.req.header("authorization") || null);
  const rewardsRes = await c.env.DB_USER.prepare(
    `SELECT id, title, subtitle, description, category, points_cost, gx_coins_cost, pay_mode, stock, redeemed_count, requires_shipping, delivery_hint
     FROM reward_items WHERE is_active = 1 ORDER BY sort_order, gx_coins_cost, points_cost`
  ).all();

  let ledger: unknown[] = [];
  let gxLedger: unknown[] = [];
  let redemptions: unknown[] = [];
  if (user) {
    const [lRes, gRes, rRes] = await Promise.all([
      c.env.DB_USER.prepare(
        "SELECT id, event_type, delta, balance_after, title, created_at FROM point_ledger WHERE user_id = ? ORDER BY created_at DESC LIMIT 40"
      )
        .bind(user.id)
        .all(),
      c.env.DB_USER.prepare(
        "SELECT id, event_type, delta, balance_after, title, biz_date, created_at FROM gx_coin_ledger WHERE user_id = ? ORDER BY created_at DESC LIMIT 40"
      )
        .bind(user.id)
        .all()
        .catch(() => ({ results: [] })),
      c.env.DB_USER.prepare(
        "SELECT id, voucher_code, reward_title, points_spent, gx_coins_spent, status, contact_wechat, created_at FROM redemptions WHERE user_id = ? ORDER BY created_at DESC LIMIT 30"
      )
        .bind(user.id)
        .all(),
    ]);
    ledger = lRes.results || [];
    gxLedger = gRes.results || [];
    redemptions = rRes.results || [];
  }

  return c.json({
    authenticated: Boolean(user),
    accountId: user?.id ?? null,
    pointsPerGx: POINTS_PER_GX,
    balance: user?.pointsBalance ?? 0,
    lifetime: user?.pointsLifetime ?? 0,
    gxBalance: user?.gxCoinsBalance ?? 0,
    gxLifetime: user?.gxCoinsLifetime ?? 0,
    streak: user?.checkinStreak ?? 0,
    checkedInToday: user ? user.lastCheckinDate === beijingDate() : false,
    rewards: rewardsRes.results || [],
    ledger,
    gxLedger,
    redemptions,
  });
});

const rewardsRequestId = z.string().min(16).max(64).regex(/^[a-z0-9-]+$/i);
const rewardsAccountId = z.string().min(1).max(128);
const GxExchangeSchema = z.object({
  accountId: rewardsAccountId,
  requestId: rewardsRequestId,
  amount: z.number().int().positive().max(MAX_GX_EXCHANGE),
});

app.post("/v1/rewards/exchange-gx", async (c) => {
  const user = await getSessionUser(c.env.DB_USER, c.req.header("cookie") || null, c.req.header("authorization") || null);
  if (!user) return c.json({ error: "请先登录后再兑换 GX 币。" }, 401);
  const parsed = GxExchangeSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "请输入有效的 GX 兑换数量。" }, 400);
  if (parsed.data.accountId !== user.id) return c.json({ error: "登录账号已变更，请重新打开商城。" }, 409);
  const result = await exchangePointsForGx(c.env.DB_USER, user.id, parsed.data.amount, parsed.data.requestId);
  return c.json(result, result.ok ? 200 : 409);
});

app.get("/v1/rewards/publications", async (c) => {
  const kind = GxPublicationKindSchema.safeParse(c.req.query("kind"));
  if (!kind.success) return c.json({ error: "发布类别有误。" }, 400);
  const user = await getSessionUser(c.env.DB_USER, c.req.header("cookie") || null, c.req.header("authorization") || null);
  c.header("Cache-Control", "private, no-store");
  const items = user ? await listGxPublications(c.env.DB_USER, user.id, kind.data) : { directory: [], own: [] };
  return c.json({
    ...GX_PUBLICATIONS[kind.data], ...items, accountId: user?.id ?? null, gxBalance: user?.gxCoinsBalance ?? 0,
  });
});

app.post("/v1/rewards/publications", async (c) => {
  const user = await getSessionUser(c.env.DB_USER, c.req.header("cookie") || null, c.req.header("authorization") || null);
  if (!user) return c.json({ error: "请先登录后再提交审核。" }, 401);
  const parsed = GxPublicationSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message || "请核对发布内容。" }, 400);
  if (parsed.data.accountId !== user.id) return c.json({ error: "登录账号已变更，请重新打开页面。" }, 409);
  const result = await submitGxPublication(c.env.DB_USER, user.id, parsed.data);
  return c.json(result, result.ok ? 200 : 409);
});

app.post("/v1/rewards/publications/withdraw", async (c) => {
  const user = await getSessionUser(c.env.DB_USER, c.req.header("cookie") || null, c.req.header("authorization") || null);
  if (!user) return c.json({ error: "请先登录。" }, 401);
  const parsed = GxWithdrawalSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "发布记录有误。" }, 400);
  if (parsed.data.accountId !== user.id) return c.json({ error: "登录账号已变更，请重新打开页面。" }, 409);
  if (!await withdrawGxPublication(c.env.DB_USER, user.id, parsed.data.id)) {
    return c.json({ error: "发布记录已变更，请刷新查看。" }, 409);
  }
  return c.json({ ok: true });
});

const RedeemSchema = z.object({
  rewardId: z.string().min(2).max(64),
  contactWechat: z.string().trim().min(2, "请填写联系微信号").max(40),
  recipientName: z.string().trim().max(30).optional().default(""),
  recipientPhone: z.string().trim().max(20).optional().default(""),
  shippingAddress: z.string().trim().max(200).optional().default(""),
  note: z.string().trim().max(120).optional().default(""),
});

app.post("/v1/rewards/redeem", async (c) => {
  const user = await getSessionUser(c.env.DB_USER, c.req.header("cookie") || null, c.req.header("authorization") || null);
  if (!user) return c.json({ error: "请先微信登录后再兑换礼品" }, 401);
  const parsed = RedeemSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message || "兑换信息有误" }, 400);
  }
  const result = await redeemReward(c.env.DB_USER, {
    userId: user.id,
    ...parsed.data,
  });
  if (!result.ok) {
    return c.json({ error: result.error }, result.status as 400 | 404 | 409);
  }
  return c.json(result);
});

// ============================================================
// 6. Super-Admin Management API
// ============================================================

async function requireAdmin(c: { env: Bindings; req: { header: (k: string) => string | undefined } }) {
  const user = await getSessionUser(c.env.DB_USER, c.req.header("cookie") || null, c.req.header("authorization") || null);
  if (!user || user.role !== "admin") return null;
  return user;
}

app.get("/v1/admin/analytics/member-activity", async (c) => {
  c.header("Cache-Control", "private, no-store");
  if (!await requireAdmin(c)) return c.json({ error: "forbidden" }, 403);
  return c.json(await readMemberActivityStats(c.env.DB_USER));
});

app.get("/v1/admin/analytics/member-activity/trend", async (c) => {
  c.header("Cache-Control", "private, no-store");
  if (!await requireAdmin(c)) return c.json({ error: "forbidden" }, 403);
  return c.json(await readMemberActivityTrend(c.env.DB_USER));
});

app.post("/v1/admin/content-watermark/lookup", async (c) => {
  if (!await requireAdmin(c)) return c.json({ error: "forbidden" }, 403);
  const parsed = z.object({ sample: z.string().max(20_000) }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "请粘贴不超过 20,000 字符的文本。" }, 400);
  const fingerprint = readWatermark(parsed.data.sample);
  if (!fingerprint) return c.json({ error: "文本中未找到完整水印。" }, 404);
  const account = await c.env.DB_USER.prepare(
    "SELECT u.id, u.nickname FROM content_watermarks w JOIN users u ON u.id = w.user_id WHERE w.fingerprint = ?"
  ).bind(fingerprint).first<{ id: string; nickname: string }>();
  if (!account) return c.json({ error: "水印未匹配本站账号。" }, 404);
  return c.json({ ok: true, account });
});

async function listAdminUsers(db: D1Database, studentNumber: number | null = null) {
  const listedUsers = studentNumber === null
    ? `SELECT id FROM (SELECT id FROM users ORDER BY created_at DESC LIMIT 500)
       UNION
       SELECT user_id FROM user_suspensions WHERE suspended_until > unixepoch()`
    : "SELECT user_id FROM learner_student_numbers WHERE number = ?";
  // Initial WeChat sign-in writes the same timestamp to the user and identity rows.
  const query = db.prepare(
    `WITH listed_users(id) AS (${listedUsers})
     SELECT u.id, u.nickname, n.number AS student_number, u.role, u.target_exam, u.points_balance, u.points_lifetime,
            u.gx_coins_balance, u.gx_coins_lifetime,
            u.checkin_streak, u.last_checkin_date, u.created_at,
            s.started_at AS suspension_started_at, s.suspended_until AS suspension_until,
            s.reason AS suspension_reason,
            (SELECT uc.login_id FROM user_credentials uc WHERE uc.user_id = u.id LIMIT 1) AS login_id,
            (SELECT CASE WHEN COUNT(DISTINCT source) = 1 THEN MIN(source) ELSE 'unknown' END
             FROM (
               SELECT CASE
                        WHEN wi.provider = 'mp_oauth' AND substr(wi.openid, 1, 8) = 'miniapp:' THEN 'miniapp'
                        ELSE wi.provider
                      END AS source
               FROM wechat_identities wi
               WHERE wi.user_id = u.id AND wi.created_at = u.created_at
             )) AS registration_source,
            (SELECT count(*) FROM wechat_identities wi WHERE wi.user_id = u.id) AS wechat_count,
            (SELECT MAX(wi.last_login_at) FROM wechat_identities wi WHERE wi.user_id = u.id) AS last_wechat_login,
            (SELECT MAX(s.created_at) FROM sessions s WHERE s.user_id = u.id) AS last_session_at,
            (SELECT count(*) FROM attempts a WHERE a.user_id = u.id) AS attempt_count,
            (SELECT COALESCE(SUM(a.is_correct), 0) FROM attempts a WHERE a.user_id = u.id) AS correct_count,
            (SELECT MAX(a.created_at) FROM attempts a WHERE a.user_id = u.id) AS last_attempt_at,
            (SELECT count(*) FROM point_ledger pl WHERE pl.user_id = u.id AND pl.event_type = 'read') AS read_count,
            (SELECT MAX(pl.created_at) FROM point_ledger pl WHERE pl.user_id = u.id) AS last_ledger_at,
            (SELECT count(*) FROM article_view_logs vl WHERE vl.user_id = u.id) AS view_count,
            (SELECT MAX(vl.created_at) FROM article_view_logs vl WHERE vl.user_id = u.id) AS last_view_at,
            (SELECT count(*) FROM bookmarks b WHERE b.user_id = u.id) AS bookmark_count,
            (SELECT count(*) FROM drafts d WHERE d.user_id = u.id) AS draft_count
     FROM listed_users l JOIN users u ON u.id = l.id
     LEFT JOIN learner_student_numbers n ON n.user_id = u.id
     LEFT JOIN user_suspensions s ON s.user_id = u.id AND s.suspended_until > unixepoch()
     ORDER BY u.created_at DESC`
  );
  const { results } = await (studentNumber === null ? query : query.bind(studentNumber)).all<Record<string, unknown>>();

  return results.map((u) => {
    const timestamps = [
      u.last_wechat_login,
      u.last_session_at,
      u.last_attempt_at,
      u.last_ledger_at,
      u.last_view_at,
      u.created_at,
    ].filter((v): v is string => typeof v === "string" && v.length > 0);
    timestamps.sort();
    const lastActiveAt = timestamps[timestamps.length - 1] || String(u.created_at || "");
    const loginTimes = [u.last_wechat_login, u.last_session_at].filter(
      (v): v is string => typeof v === "string" && v.length > 0
    );
    loginTimes.sort();
    const lastLoginAt = loginTimes[loginTimes.length - 1] || String(u.created_at || "");
    return {
      ...u,
      last_login_at: lastLoginAt,
      last_active_at: lastActiveAt,
    };
  });
}

app.get("/v1/admin/users/by-student-number/:studentNumber", async (c) => {
  if (!await requireAdmin(c)) return c.json({ error: "forbidden" }, 403);

  const studentNumber = parseStudentNumber(c.req.param("studentNumber"));
  if (studentNumber === null) return c.json({ error: "invalid_student_number" }, 400);

  const [user] = await listAdminUsers(c.env.DB_USER, studentNumber);
  return c.json({ ok: true, user: user ?? null });
});

app.get("/v1/admin/overview", async (c) => {
  c.header("Cache-Control", "private, no-store");
  const admin = await requireAdmin(c);
  if (!admin) return c.json({ error: "forbidden" }, 403);

  const section = c.req.query("section");
  if (section !== undefined && !["users", "activity", "gx", "rewards", "orders", "stats"].includes(section)) {
    return c.json({ error: "invalid_section" }, 400);
  }
  const includes = (key: string) => section === undefined || section === key;
  const includeStats = includes("stats") || includes("users") || c.req.query("stats") === "1";
  const [users, recentActivitiesRes, rewardsRes, redemptionsRes, errataRes, gxSettlementsRes, gxLedgerRes, statsRow] = await Promise.all([
    includes("users") ? listAdminUsers(c.env.DB_USER) : undefined,
    includes("activity") ? c.env.DB_USER.prepare(
      `SELECT * FROM (
         SELECT * FROM (
         SELECT 'ledger' AS source, pl.id AS event_id, pl.user_id, u.nickname AS user_nickname,
                pl.event_type AS kind, pl.title AS detail, pl.delta AS points_delta, pl.created_at
         FROM point_ledger pl
         LEFT JOIN users u ON u.id = pl.user_id
         UNION ALL
         SELECT 'gx' AS source, gl.id AS event_id, gl.user_id, u.nickname AS user_nickname,
                'gx_coin' AS kind, gl.title || '（' || CASE WHEN gl.delta > 0 THEN '+' || gl.delta ELSE gl.delta END || ' GX币）' AS detail, 0 AS points_delta, gl.created_at
         FROM gx_coin_ledger gl
         LEFT JOIN users u ON u.id = gl.user_id
         UNION ALL
         SELECT 'view' AS source, vl.id AS event_id, vl.user_id, u.nickname AS user_nickname,
                'view' AS kind, '阅读文档：' || COALESCE(NULLIF(vl.title, ''), vl.article_id) AS detail, 0 AS points_delta, vl.created_at
         FROM article_view_logs vl
         LEFT JOIN users u ON u.id = vl.user_id
         WHERE vl.user_id IS NOT NULL
         )
         UNION ALL
         SELECT * FROM (
         SELECT 'register' AS source, 'reg-' || u.id AS event_id, u.id AS user_id, u.nickname AS user_nickname,
                'register' AS kind, '新学伴注册加入学习站' AS detail, 0 AS points_delta, u.created_at
         FROM users u
         WHERE u.role = 'learner'
         UNION ALL
         SELECT 'ticket' AS source, 'tkt-' || t.id AS event_id, t.user_id, u.nickname AS user_nickname,
                'ticket' AS kind, '提交工单：' || t.subject AS detail, 0 AS points_delta, t.created_at
         FROM support_tickets t
         LEFT JOIN users u ON u.id = t.user_id
         UNION ALL
         SELECT 'security', 'limit:' || e.biz_date || ':' || e.user_id || ':' || e.kind || ':' || e.reason,
                e.user_id, u.nickname, 'content_limit',
                CASE WHEN e.reason = 'auto_suspension' THEN '检测到持续批量请求受限正文，自动停用 7 天'
                  ELSE CASE e.kind WHEN 'article' THEN '文章' WHEN 'question' THEN '题目' ELSE '案例' END
                    || CASE e.reason WHEN 'daily' THEN '达到单日访问额度' ELSE '达到分钟访问额度' END END,
                0, e.created_at
         FROM content_limit_events e JOIN users u ON u.id = e.user_id
         UNION ALL
         SELECT 'security', 'release:' || r.id, r.user_id, u.nickname, 'account_release',
                '管理员 ' || COALESCE(a.nickname, r.released_by) || ' 解除停用（原停用原因：' || r.reason || '）',
                0, r.released_at
         FROM user_suspension_releases r
         LEFT JOIN users u ON u.id = r.user_id
         LEFT JOIN users a ON a.id = r.released_by
         )
       )
       ORDER BY created_at DESC
       LIMIT 200`
    ).all() : undefined,
    includes("rewards") ? c.env.DB_USER.prepare("SELECT * FROM reward_items ORDER BY sort_order, gx_coins_cost, points_cost").all() : undefined,
    includes("orders") ? c.env.DB_USER.prepare(
      `SELECT r.*, u.nickname AS user_nickname
       FROM redemptions r LEFT JOIN users u ON u.id = r.user_id
       ORDER BY r.created_at DESC LIMIT 100`
    ).all() : undefined,
    includes("orders") ? c.env.DB_USER.prepare("SELECT * FROM errata_reports ORDER BY created_at DESC LIMIT 60").all() : undefined,
    includes("gx") ? c.env.DB_USER.prepare("SELECT * FROM gx_daily_settlements ORDER BY biz_date DESC LIMIT 30").all() : undefined,
    includes("gx") ? c.env.DB_USER.prepare(
      `SELECT gl.*, u.nickname AS user_nickname
       FROM gx_coin_ledger gl LEFT JOIN users u ON u.id = gl.user_id
       ORDER BY gl.created_at DESC LIMIT 100`
    ).all() : undefined,
    includeStats ? c.env.DB_USER.prepare(
      `WITH recent_activity AS (
        SELECT user_id, created_at FROM sessions WHERE created_at >= datetime('now', '-7 days')
        UNION ALL SELECT user_id, created_at FROM attempts WHERE created_at >= datetime('now', '-7 days')
        UNION ALL SELECT user_id, created_at FROM point_ledger WHERE created_at >= datetime('now', '-7 days')
        UNION ALL SELECT user_id, created_at FROM article_view_logs WHERE created_at >= datetime('now', '-7 days')
      ), active_members AS (
        SELECT user_id, MAX(created_at) AS last_active_at FROM recent_activity
        WHERE user_id IS NOT NULL GROUP BY user_id
      ), active_counts AS (
        SELECT COUNT(*) AS active_7d,
               COUNT(*) FILTER (WHERE last_active_at >= datetime('now', '-1 day')) AS active_today
        FROM active_members
      )
      SELECT
        ${LEARNER_COUNT_COLUMN},
        (SELECT count(*) FROM users WHERE role = 'learner' AND created_at >= datetime('now', '-1 day')) AS today_new_users,
        (SELECT count(*) FROM users WHERE role = 'learner' AND created_at >= datetime('now', '-7 days')) AS week_new_users,
        active_today, active_7d,
        (SELECT count(*) FROM attempts) AS total_attempts,
        (SELECT count(*) FROM attempts WHERE created_at >= datetime('now', '-1 day')) AS today_attempts,
        (SELECT count(*) FROM point_ledger WHERE event_type = 'read') AS total_reads,
        (SELECT COALESCE(SUM(view_count), 0) FROM article_stats) AS total_article_views,
        (SELECT count(*) FROM article_view_logs WHERE created_at >= datetime('now', '-1 day')) AS today_article_views,
        (SELECT COALESCE(SUM(points_lifetime), 0) FROM users) AS total_points_issued,
        (SELECT COALESCE(SUM(gx_coins_lifetime), 0) FROM users) AS total_gx_coins_issued,
        (SELECT COALESCE(SUM(gx_coins_balance), 0) FROM users) AS total_gx_coins_balance,
        (SELECT count(*) FROM redemptions WHERE status = 'pending') AS pending_redemptions,
        (SELECT count(*) FROM errata_reports WHERE status = 'open') AS open_errata,
        (SELECT count(*) FROM support_tickets WHERE status = 'open' OR unread_by_admin = 1) AS open_tickets
      FROM active_counts`
    ).first() : undefined,
  ]);

  return c.json({
    ok: true,
    stats: statsRow,
    users,
    recent_activities: recentActivitiesRes?.results,
    rewards: rewardsRes?.results,
    redemptions: redemptionsRes?.results,
    errata: errataRes?.results,
    gx_settlements: gxSettlementsRes?.results,
    gx_ledger: gxLedgerRes?.results,
  });
});

app.post("/v1/admin/gx-coins/settle", async (c) => {
  const admin = await requireAdmin(c);
  if (!admin) return c.json({ error: "forbidden" }, 403);
  const body = z.object({ bizDate: z.string().optional() }).safeParse(await c.req.json().catch(() => ({})));
  const bizDate = body.success && dailyGxSettlementDate(body.data.bizDate);
  if (!bizDate) {
    return c.json({ error: "请选择昨天或更早的有效日期。" }, 400);
  }
  const result = await settleDailyGxCoins(c.env.DB_USER, bizDate, "admin");
  return c.json({ ok: true, ...result });
});

const ReleaseSuspensionSchema = z.object({
  startedAt: z.number().int().positive(),
  suspendedUntil: z.number().int().positive(),
});

app.post("/v1/admin/users/:userId/unsuspend", async (c) => {
  const admin = await requireAdmin(c);
  if (!admin) return c.json({ error: "forbidden" }, 403);

  const parsed = ReleaseSuspensionSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid_suspension" }, 400);
  const { startedAt, suspendedUntil } = parsed.data;
  const userId = c.req.param("userId");
  const releaseId = crypto.randomUUID();
  const db = c.env.DB_USER;

  // Record the reviewed suspension and clear its evidence in the same transaction.
  const [release] = await db.batch([
    db.prepare(
      `INSERT INTO user_suspension_releases
         (id, user_id, started_at, suspended_until, reason, source, released_by, released_at)
       SELECT ?, user_id, started_at, suspended_until, reason, source, ?, ?
       FROM user_suspensions
       WHERE user_id = ? AND started_at = ? AND suspended_until = ? AND suspended_until > unixepoch()
       RETURNING id`
    ).bind(releaseId, admin.id, new Date().toISOString(), userId, startedAt, suspendedUntil),
    db.prepare(
      `DELETE FROM user_suspensions WHERE user_id = ?
       AND EXISTS (SELECT 1 FROM user_suspension_releases WHERE id = ?)`
    ).bind(userId, releaseId),
    db.prepare(
      `DELETE FROM article_limit_observations WHERE user_id = ?
       AND EXISTS (SELECT 1 FROM user_suspension_releases WHERE id = ?)`
    ).bind(userId, releaseId),
  ]);
  if (release.results.length === 0) return c.json({ error: "suspension_changed" }, 409);
  return c.json({ ok: true });
});

app.post("/v1/admin/users/:userId/gx-coins", async (c) => {
  const admin = await requireAdmin(c);
  if (!admin) return c.json({ error: "forbidden" }, 403);
  const userId = c.req.param("userId");
  const body = (await c.req.json().catch(() => ({}))) as { delta?: number; reason?: string };
  const delta = Math.trunc(Number(body.delta));
  if (!Number.isFinite(delta) || delta === 0 || Math.abs(delta) > 10000) {
    return c.json({ error: "GX 币变动数量须为 -10000 到 10000 之间的非零整数" }, 400);
  }
  const res = await adjustUserGxCoins(c.env.DB_USER, {
    userId,
    delta,
    reason: (body.reason || "").trim().slice(0, 120),
  });
  if (!res.ok) return c.json({ error: res.error }, res.status as 400);
  return c.json({ ok: true, balance: res.balance });
});

app.get("/v1/admin/users/:userId/activity", async (c) => {
  const admin = await requireAdmin(c);
  if (!admin) return c.json({ error: "forbidden" }, 403);
  const userId = c.req.param("userId");

  const [userRow, identRes, credRow, ledgerRes, viewsRes, attemptsRes, bookmarksRes, draftsRes, ticketsRes, referral] =
    await Promise.all([
      c.env.DB_USER.prepare(
        `SELECT id, nickname, role, target_exam, daily_goal, points_balance, points_lifetime,
                checkin_streak, last_checkin_date, created_at, updated_at
         FROM users WHERE id = ?`
      )
        .bind(userId)
        .first(),
      c.env.DB_USER.prepare(
        `SELECT provider, last_login_at, created_at FROM wechat_identities WHERE user_id = ? ORDER BY last_login_at DESC`
      )
        .bind(userId)
        .all(),
      c.env.DB_USER.prepare(`SELECT login_id, created_at FROM user_credentials WHERE user_id = ?`)
        .bind(userId)
        .first(),
      c.env.DB_USER.prepare(
        `SELECT id, event_type, title, delta, balance_after, biz_date, created_at
         FROM point_ledger WHERE user_id = ? ORDER BY created_at DESC LIMIT 40`
      )
        .bind(userId)
        .all(),
      c.env.DB_USER.prepare(
        `SELECT id, article_id, series, title, created_at
         FROM article_view_logs WHERE user_id = ? ORDER BY created_at DESC LIMIT 40`
      )
        .bind(userId)
        .all(),
      c.env.DB_USER.prepare(
        `SELECT id, question_id, bank_type, chapter_code, is_correct, is_guessed, duration_ms, created_at
         FROM attempts WHERE user_id = ? ORDER BY created_at DESC LIMIT 40`
      )
        .bind(userId)
        .all(),
      c.env.DB_USER.prepare(
        `SELECT entity_type, entity_id, created_at FROM bookmarks WHERE user_id = ? ORDER BY created_at DESC LIMIT 30`
      )
        .bind(userId)
        .all(),
      c.env.DB_USER.prepare(
        `SELECT target_type, target_id, part_no, self_score, length(content) AS content_len, updated_at
         FROM drafts WHERE user_id = ? ORDER BY updated_at DESC LIMIT 20`
      )
        .bind(userId)
        .all(),
      c.env.DB_USER.prepare(
        `SELECT id, ticket_no, category, subject, status, created_at, updated_at
         FROM support_tickets WHERE user_id = ? ORDER BY updated_at DESC LIMIT 15`
      )
        .bind(userId)
        .all(),
      readMemberReferral(c.env.DB_USER, userId),
    ]);

  if (!userRow) return c.json({ error: "not_found" }, 404);

  return c.json({
    ok: true,
    user: userRow,
    referral,
    identities: identRes.results || [],
    credential: credRow || null,
    ledger: ledgerRes.results || [],
    views: viewsRes.results || [],
    attempts: attemptsRes.results || [],
    bookmarks: bookmarksRes.results || [],
    drafts: draftsRes.results || [],
    tickets: ticketsRes.results || [],
  });
});

// Create or update a reward item
const AdminRewardSchema = z.object({
  id: z.string().trim().min(2).max(64).regex(/^[a-z0-9-]+$/).optional(),
  title: z.string().trim().min(2).max(100),
  subtitle: z.string().trim().max(100).optional().default(""),
  description: z.string().trim().max(500).optional().default(""),
  category: z.enum(["digital", "service", "physical"]),
  payMode: z.enum(["gx", "points", "both"]).optional().default("gx"),
  gxCoinsCost: z.number().int().min(0).max(100000).optional().default(1),
  pointsCost: z.number().int().min(1).max(1000000).optional().default(100),
  stock: z.number().int().min(-1).max(100000),
  requiresShipping: z.boolean().optional().default(false),
  deliveryHint: z.string().trim().max(240).optional().default(""),
  isActive: z.boolean().optional().default(true),
  sortOrder: z.number().int().min(0).max(9999).optional().default(100),
});

app.post("/v1/admin/rewards", async (c) => {
  const admin = await requireAdmin(c);
  if (!admin) return c.json({ error: "forbidden" }, 403);
  const parsed = AdminRewardSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message || "参数有误" }, 400);

  const d = parsed.data;
  if ((d.payMode === "gx" || d.payMode === "both") && d.gxCoinsCost < 1) {
    return c.json({ error: "GX 币价格至少为 1 枚" }, 400);
  }
  const id = d.id || `gift-${randomHex(4)}`;
  await c.env.DB_USER.prepare(
    `INSERT INTO reward_items
      (id, title, subtitle, description, category, points_cost, gx_coins_cost, pay_mode, stock, requires_shipping, delivery_hint, is_active, sort_order)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       title = excluded.title,
       subtitle = excluded.subtitle,
       description = excluded.description,
       category = excluded.category,
       points_cost = excluded.points_cost,
       gx_coins_cost = excluded.gx_coins_cost,
       pay_mode = excluded.pay_mode,
       stock = excluded.stock,
       requires_shipping = excluded.requires_shipping,
       delivery_hint = excluded.delivery_hint,
       is_active = excluded.is_active,
       sort_order = excluded.sort_order`
  )
    .bind(
      id,
      d.title,
      d.subtitle,
      d.description,
      d.category,
      d.pointsCost,
      d.gxCoinsCost,
      d.payMode,
      d.stock,
      d.requiresShipping ? 1 : 0,
      d.deliveryHint,
      d.isActive ? 1 : 0,
      d.sortOrder
    )
    .run();

  return c.json({ ok: true, id });
});

// Fulfill or cancel-with-refund a redemption order
app.post("/v1/admin/redemptions/:id/status", async (c) => {
  const admin = await requireAdmin(c);
  if (!admin) return c.json({ error: "forbidden" }, 403);
  const id = c.req.param("id");
  const body = (await c.req.json().catch(() => ({}))) as { status?: string; fulfillmentNote?: string };
  if (body.status !== "fulfilled" && body.status !== "cancelled") {
    return c.json({ error: "无效状态" }, 400);
  }

  const order = await c.env.DB_USER.prepare("SELECT * FROM redemptions WHERE id = ? LIMIT 1")
    .bind(id)
    .first<{
      id: string;
      user_id: string;
      reward_id: string;
      reward_title: string;
      points_spent: number;
      gx_coins_spent: number;
      status: string;
    }>();
  if (!order) return c.json({ error: "订单不存在" }, 404);
  if (order.status !== "pending") return c.json({ error: "该订单已处理，不能重复操作" }, 409);

  const nowIso = new Date().toISOString();
  const note = (body.fulfillmentNote || "").trim().slice(0, 300);

  if (body.status === "fulfilled") {
    const result = await c.env.DB_USER.prepare(
      "UPDATE redemptions SET status = 'fulfilled', fulfillment_note = ?, updated_at = ? WHERE id = ? AND status = 'pending'"
    )
      .bind(note, nowIso, id)
      .run();
    if (!result.meta.changes) return c.json({ error: "订单状态已变更" }, 409);
    return c.json({ ok: true, status: "fulfilled" });
  }

  // Cancel & atomically refund points + GX coins + restore stock if limited
  const upd = await c.env.DB_USER.prepare(
    "UPDATE redemptions SET status = 'cancelled', fulfillment_note = ?, updated_at = ? WHERE id = ? AND status = 'pending'"
  )
    .bind(note || "管理员取消并原路退回", nowIso, id)
    .run();
  if ((upd.meta?.changes ?? 0) === 0) return c.json({ error: "订单状态已变更" }, 409);

  const refundPoints = order.points_spent || 0;
  const refundGx = order.gx_coins_spent || 0;

  await c.env.DB_USER.prepare(
    "UPDATE users SET points_balance = points_balance + ?, gx_coins_balance = round(gx_coins_balance + ?, 1), updated_at = ? WHERE id = ?"
  )
    .bind(refundPoints, refundGx, nowIso, order.user_id)
    .run();
  await c.env.DB_USER.prepare(
    "UPDATE reward_items SET stock = CASE WHEN stock >= 0 THEN stock + 1 ELSE stock END, redeemed_count = MAX(0, redeemed_count - 1) WHERE id = ?"
  )
    .bind(order.reward_id)
    .run();

  const uRow = await c.env.DB_USER.prepare("SELECT points_balance, gx_coins_balance FROM users WHERE id = ?")
    .bind(order.user_id)
    .first<{ points_balance: number; gx_coins_balance: number }>();

  if (refundPoints > 0) {
    await c.env.DB_USER.prepare(
      `INSERT INTO point_ledger (id, user_id, event_type, event_key, delta, balance_after, title, biz_date, created_at)
       VALUES (?, ?, 'refund', ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        `pt_${randomHex(10)}`,
        order.user_id,
        `refund:${order.id}`,
        refundPoints,
        uRow?.points_balance ?? refundPoints,
        `兑换取消退回学分：${order.reward_title}`,
        beijingDate(),
        nowIso
      )
      .run();
  }

  if (refundGx > 0) {
    await c.env.DB_USER.prepare(
      `INSERT INTO gx_coin_ledger (id, user_id, event_type, event_key, delta, balance_after, title, biz_date, created_at)
       VALUES (?, ?, 'refund', ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        `gx_${randomHex(10)}`,
        order.user_id,
        `refund:${order.id}`,
        refundGx,
        uRow?.gx_coins_balance ?? refundGx,
        `兑换取消退回 GX 币：${order.reward_title}`,
        beijingDate(),
        nowIso
      )
      .run();
  }

  return c.json({ ok: true, status: "cancelled" });
});

// Manual points adjustment for a learner
app.post("/v1/admin/users/:userId/points", async (c) => {
  const admin = await requireAdmin(c);
  if (!admin) return c.json({ error: "forbidden" }, 403);
  const targetUserId = c.req.param("userId");
  const body = (await c.req.json().catch(() => ({}))) as { delta?: number; reason?: string };
  const delta = Number(body.delta);
  const reason = (body.reason || "").trim().slice(0, 100);
  if (!Number.isInteger(delta) || delta === 0 || Math.abs(delta) > 100000 || !reason) {
    return c.json({ error: "请输入非零整数分值与调整说明" }, 400);
  }

  const nowIso = new Date().toISOString();
  const upd = await c.env.DB_USER.prepare(
    `UPDATE users
     SET points_balance = points_balance + ?,
         points_lifetime = CASE WHEN ? > 0 THEN points_lifetime + ? ELSE points_lifetime END,
         updated_at = ?
     WHERE id = ? AND points_balance + ? >= 0`
  )
    .bind(delta, delta, delta, nowIso, targetUserId, delta)
    .run();

  if ((upd.meta?.changes ?? 0) === 0) {
    return c.json({ error: "学伴不存在或扣减后学分不能为负" }, 400);
  }

  const uRow = await c.env.DB_USER.prepare("SELECT points_balance FROM users WHERE id = ?")
    .bind(targetUserId)
    .first<{ points_balance: number }>();

  await c.env.DB_USER.prepare(
    `INSERT INTO point_ledger (id, user_id, event_type, event_key, delta, balance_after, title, biz_date, created_at)
     VALUES (?, ?, 'admin', ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      `pt_${randomHex(10)}`,
      targetUserId,
      `admin:${randomHex(8)}`,
      delta,
      uRow?.points_balance ?? 0,
      `管理员调整：${reason}`,
      beijingDate(),
      nowIso
    )
    .run();

  return c.json({ ok: true, balance: uRow?.points_balance ?? 0 });
});

// Resolve or dismiss errata report
app.post("/v1/admin/errata/:id/status", async (c) => {
  const admin = await requireAdmin(c);
  if (!admin) return c.json({ error: "forbidden" }, 403);
  const id = c.req.param("id");
  const body = (await c.req.json().catch(() => ({}))) as { status?: string };
  if (body.status !== "resolved" && body.status !== "dismissed") {
    return c.json({ error: "无效状态" }, 400);
  }
  await c.env.DB_USER.prepare("UPDATE errata_reports SET status = ? WHERE id = ?")
    .bind(body.status, id)
    .run();
  return c.json({ ok: true });
});

// Update user role / nickname (personnel management)
app.post("/v1/admin/users/:userId/role", async (c) => {
  const admin = await requireAdmin(c);
  if (!admin) return c.json({ error: "forbidden" }, 403);
  const targetUserId = c.req.param("userId");
  const body = (await c.req.json().catch(() => ({}))) as { role?: string; nickname?: string };
  if (targetUserId === admin.id && body.role && body.role !== "admin") {
    return c.json({ error: "不能降级当前登录的超级管理员账号" }, 400);
  }
  if (body.role && !["learner", "editor", "admin"].includes(body.role)) {
    return c.json({ error: "无效角色" }, 400);
  }
  const nowIso = new Date().toISOString();
  if (body.role) {
    await c.env.DB_USER.batch([
      c.env.DB_USER.prepare(
        "DELETE FROM sessions WHERE user_id = ? AND EXISTS (SELECT 1 FROM users WHERE id = ? AND role <> ?)"
      ).bind(targetUserId, targetUserId, body.role),
      c.env.DB_USER.prepare("UPDATE users SET role = ?, updated_at = ? WHERE id = ?")
        .bind(body.role, nowIso, targetUserId),
    ]);
  }
  if (body.nickname && body.nickname.trim()) {
    await c.env.DB_USER.prepare("UPDATE users SET nickname = ?, updated_at = ? WHERE id = ?")
      .bind(body.nickname.trim().slice(0, 24), nowIso, targetUserId)
      .run();
  }
  return c.json({ ok: true });
});

// ============================================================
// 7. Super-Admin Document Management (DB_CONTENT articles)
// ============================================================

app.get("/v1/admin/articles", async (c) => {
  const admin = await requireAdmin(c);
  if (!admin) return c.json({ error: "forbidden" }, 403);
  const series = (c.req.query("series") || "").trim();
  const q = (c.req.query("q") || "").trim();

  let sql = `SELECT id, series, number, slug, title, subject, summary, chapter_code, chapter_path,
                    reading_time, version, published_url, published_date, textbook_ref
             FROM articles WHERE 1=1`;
  const params: string[] = [];
  if (series && ["study", "notes", "blog"].includes(series)) {
    sql += " AND series = ?";
    params.push(series);
  }
  if (q) {
    sql += " AND (title LIKE ? OR subject LIKE ? OR summary LIKE ? OR chapter_path LIKE ?)";
    const like = `%${q}%`;
    params.push(like, like, like, like);
  }
  sql += " ORDER BY series, COALESCE(number, 9999), published_date DESC LIMIT 80";
  const [res, statsRes] = await Promise.all([
    c.env.DB_CONTENT.prepare(sql).bind(...params).all<Record<string, unknown>>(),
    c.env.DB_USER.prepare("SELECT article_id, view_count, unique_readers FROM article_stats").all<{
      article_id: string;
      view_count: number;
      unique_readers: number;
    }>(),
  ]);
  const statMap = new Map(
    (statsRes.results || []).map((s) => [s.article_id, { view_count: s.view_count, unique_readers: s.unique_readers }])
  );
  const articles = (res.results || []).map((a) => {
    const st = statMap.get(String(a.id));
    return {
      ...a,
      view_count: st?.view_count ?? 0,
      unique_readers: st?.unique_readers ?? 0,
    };
  });
  return c.json({ ok: true, articles });
});

app.get("/v1/admin/articles/:id", async (c) => {
  const admin = await requireAdmin(c);
  if (!admin) return c.json({ error: "forbidden" }, 403);
  const id = c.req.param("id");
  const art = await c.env.DB_CONTENT.prepare("SELECT * FROM articles WHERE id = ? LIMIT 1").bind(id).first();
  if (!art) return c.json({ error: "文档不存在" }, 404);
  return c.json({ ok: true, article: art });
});

const AdminArticleSchema = z.object({
  id: z.string().trim().min(2).max(80).regex(/^[a-z0-9-]+$/),
  series: z.enum(["study", "notes", "blog"]),
  number: z.number().int().nullable().optional(),
  slug: z.string().trim().min(1).max(80).regex(/^[a-z0-9-]+$/),
  title: z.string().trim().min(2).max(160),
  subject: z.string().trim().max(120).optional().default(""),
  summary: z.string().trim().max(500).optional().default(""),
  chapterCode: z.string().trim().max(10).optional().default(""),
  chapterPath: z.string().trim().max(200).optional().default(""),
  readingTime: z.string().trim().max(40).optional().default(""),
  version: z.string().trim().max(24).optional().default(""),
  publishedUrl: z.string().trim().max(300).optional().default(""),
  publishedDate: z.string().trim().max(20).optional().default(""),
  bodyHtml: z.string().max(100000).optional().default(""),
  practiceQuestion: z.string().max(4000).optional().default(""),
  practiceAnswer: z.string().max(4000).optional().default(""),
  textbookRef: z.string().max(300).optional().default(""),
});

app.post("/v1/admin/articles", async (c) => {
  const admin = await requireAdmin(c);
  if (!admin) return c.json({ error: "forbidden" }, 403);
  const parsed = AdminArticleSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message || "文档参数有误" }, 400);

  const d = parsed.data;
  const plainText = d.bodyHtml.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

  await c.env.DB_CONTENT.prepare(
    `INSERT INTO articles
      (id, series, number, slug, title, subject, summary, chapter_code, chapter_path,
       reading_time, version, published_url, published_date, body_html, body_text,
       practice_question, practice_answer, textbook_ref)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       series = excluded.series,
       number = excluded.number,
       slug = excluded.slug,
       title = excluded.title,
       subject = excluded.subject,
       summary = excluded.summary,
       chapter_code = excluded.chapter_code,
       chapter_path = excluded.chapter_path,
       reading_time = excluded.reading_time,
       version = excluded.version,
       published_url = excluded.published_url,
       published_date = excluded.published_date,
       body_html = excluded.body_html,
       body_text = excluded.body_text,
       practice_question = excluded.practice_question,
       practice_answer = excluded.practice_answer,
       textbook_ref = excluded.textbook_ref`
  )
    .bind(
      d.id,
      d.series,
      d.number ?? null,
      d.slug,
      d.title,
      d.subject || d.title,
      d.summary,
      d.chapterCode,
      d.chapterPath,
      d.readingTime,
      d.version,
      d.publishedUrl,
      d.publishedDate || beijingDate(),
      d.bodyHtml,
      plainText,
      d.practiceQuestion,
      d.practiceAnswer,
      d.textbookRef
    )
    .run();

  // Refresh FTS5 search entry & site_meta counts
  const url = `/${d.series}/${d.slug}/`;
  await c.env.DB_CONTENT.prepare("DELETE FROM search_index WHERE entity_id = ?").bind(d.id).run();
  await c.env.DB_CONTENT.prepare(
    "INSERT INTO search_index (entity_type, entity_id, url, title, subtitle, body) VALUES (?, ?, ?, ?, ?, ?)"
  )
    .bind(d.series, d.id, url, d.subject || d.title, d.chapterPath, `${d.summary} ${plainText}`.slice(0, 1500))
    .run();

  const metaKey = d.series === "study" ? "study_count" : d.series === "notes" ? "notes_count" : "blog_count";
  const cntRow = await c.env.DB_CONTENT.prepare("SELECT count(*) AS cnt FROM articles WHERE series = ?")
    .bind(d.series)
    .first<{ cnt: number }>();
  await c.env.DB_CONTENT.batch([
    c.env.DB_CONTENT.prepare("INSERT OR REPLACE INTO site_meta (key, value) VALUES (?, ?)").bind(
      metaKey,
      String(cntRow?.cnt ?? 0)
    ),
    c.env.DB_CONTENT.prepare("INSERT OR REPLACE INTO site_meta (key, value) VALUES ('content_revision', ?)").bind(
      String(Date.now())
    ),
  ]);
  invalidateLocalContentCache();

  return c.json({ ok: true, id: d.id, url });
});

app.delete("/v1/admin/articles/:id", async (c) => {
  const admin = await requireAdmin(c);
  if (!admin) return c.json({ error: "forbidden" }, 403);
  const id = c.req.param("id");
  const art = await c.env.DB_CONTENT.prepare("SELECT series FROM articles WHERE id = ?").bind(id).first<{ series: string }>();
  if (!art) return c.json({ error: "文档不存在" }, 404);

  await c.env.DB_CONTENT.batch([
    c.env.DB_CONTENT.prepare("DELETE FROM articles WHERE id = ?").bind(id),
    c.env.DB_CONTENT.prepare("DELETE FROM search_index WHERE entity_id = ?").bind(id),
  ]);

  const metaKey = art.series === "study" ? "study_count" : art.series === "notes" ? "notes_count" : "blog_count";
  const cntRow = await c.env.DB_CONTENT.prepare("SELECT count(*) AS cnt FROM articles WHERE series = ?")
    .bind(art.series)
    .first<{ cnt: number }>();
  await c.env.DB_CONTENT.batch([
    c.env.DB_CONTENT.prepare("INSERT OR REPLACE INTO site_meta (key, value) VALUES (?, ?)").bind(
      metaKey,
      String(cntRow?.cnt ?? 0)
    ),
    c.env.DB_CONTENT.prepare("INSERT OR REPLACE INTO site_meta (key, value) VALUES ('content_revision', ?)").bind(
      String(Date.now())
    ),
  ]);
  invalidateLocalContentCache();

  return c.json({ ok: true });
});

// ============================================================
// 8. In-Site Messaging (Broadcast / Direct) & Support Tickets
// ============================================================

app.get("/v1/inbox", async (c) => {
  const user = await getSessionUser(c.env.DB_USER, c.req.header("cookie") || null, c.req.header("authorization") || null);
  if (!user) {
    return c.json({ authenticated: false, unreadMessages: 0, unreadTickets: 0, messages: [], tickets: [] });
  }

  const [msgsRes, ticketsRes] = await Promise.all([
    c.env.DB_USER.prepare(
      `SELECT m.id, m.recipient_user_id, m.category, m.title, m.body, m.link_url, m.is_pinned, m.created_at,
              CASE WHEN r.user_id IS NOT NULL THEN 1 ELSE 0 END AS is_read
       FROM site_messages m
       LEFT JOIN site_message_reads r ON r.message_id = m.id AND r.user_id = ?
       WHERE m.is_published = 1 AND (m.recipient_user_id IS NULL OR m.recipient_user_id = ?)
       ORDER BY m.is_pinned DESC, m.created_at DESC
       LIMIT 80`
    )
      .bind(user.id, user.id)
      .all<{
        id: string;
        recipient_user_id: string | null;
        category: string;
        title: string;
        body: string;
        link_url: string;
        is_pinned: number;
        created_at: string;
        is_read: number;
      }>(),
    c.env.DB_USER.prepare(
      `SELECT t.id, t.ticket_no, t.category, t.subject, t.related_url, t.status, t.unread_by_user, t.created_at, t.updated_at,
              (SELECT count(*) FROM ticket_replies tr WHERE tr.ticket_id = t.id) AS reply_count
       FROM support_tickets t
       WHERE t.user_id = ?
       ORDER BY t.updated_at DESC
       LIMIT 60`
    )
      .bind(user.id)
      .all<{
        id: string;
        ticket_no: string;
        category: string;
        subject: string;
        related_url: string;
        status: string;
        unread_by_user: number;
        created_at: string;
        updated_at: string;
        reply_count: number;
      }>(),
  ]);

  const messages = (msgsRes.results || []).map((message) => ({ ...message, link_url: safeHref(message.link_url) }));
  const tickets = ticketsRes.results || [];
  const unreadMessages = messages.filter((m) => !m.is_read).length;
  const unreadTickets = tickets.filter((t) => t.unread_by_user === 1).length;

  return c.json({
    authenticated: true,
    unreadMessages,
    unreadTickets,
    messages,
    tickets,
  });
});

app.post("/v1/inbox/messages/:id/read", async (c) => {
  const user = await getSessionUser(c.env.DB_USER, c.req.header("cookie") || null, c.req.header("authorization") || null);
  if (!user) return c.json({ error: "unauthorized" }, 401);
  const id = c.req.param("id");
  const nowIso = new Date().toISOString();
  await c.env.DB_USER.prepare(
    `INSERT OR IGNORE INTO site_message_reads (message_id, user_id, read_at)
     SELECT id, ?1, ?2 FROM site_messages
     WHERE id = ?3 AND is_published = 1 AND (recipient_user_id IS NULL OR recipient_user_id = ?1)`
  )
    .bind(user.id, nowIso, id)
    .run();
  return c.json({ ok: true });
});

app.post("/v1/inbox/messages/read-all", async (c) => {
  const user = await getSessionUser(c.env.DB_USER, c.req.header("cookie") || null, c.req.header("authorization") || null);
  if (!user) return c.json({ error: "unauthorized" }, 401);
  const nowIso = new Date().toISOString();
  await c.env.DB_USER.prepare(
    `INSERT OR IGNORE INTO site_message_reads (message_id, user_id, read_at)
     SELECT id, ?, ? FROM site_messages
     WHERE is_published = 1 AND (recipient_user_id IS NULL OR recipient_user_id = ?)`
  )
    .bind(user.id, nowIso, user.id)
    .run();
  return c.json({ ok: true });
});

const CreateTicketSchema = z.object({
  category: z.enum(["question", "content", "account", "suggestion", "other"]).default("question"),
  subject: z.string().trim().min(2, "请填写工单标题（至少2个字）").max(100),
  body: z.string().trim().min(4, "请详细描述问题内容（至少4个字）").max(2000),
  relatedUrl: z.string().trim().max(240).optional().default(""),
});

app.post("/v1/tickets", async (c) => {
  const user = await getSessionUser(c.env.DB_USER, c.req.header("cookie") || null, c.req.header("authorization") || null);
  if (!user) return c.json({ error: "请先登录后提交工单" }, 401);

  const parsed = CreateTicketSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message || "表单填写有误" }, 400);

  const openCnt = await c.env.DB_USER.prepare(
    "SELECT count(*) AS cnt FROM support_tickets WHERE user_id = ? AND status != 'closed'"
  )
    .bind(user.id)
    .first<{ cnt: number }>();
  if ((openCnt?.cnt ?? 0) >= 15) {
    return c.json({ error: "您当前未完结工单较多，请在已有工单内补充或等待处理" }, 429);
  }

  const nowIso = new Date().toISOString();
  const ticketId = `tkt_${randomHex(8)}`;
  const replyId = `tr_${randomHex(8)}`;
  const datePart = beijingDate().replace(/-/g, "").slice(2);
  const ticketNo = `GD-${datePart}-${randomHex(2).toUpperCase()}`;
  const d = parsed.data;

  await c.env.DB_USER.batch([
    c.env.DB_USER.prepare(
      `INSERT INTO support_tickets
        (id, ticket_no, user_id, category, subject, related_url, status, unread_by_user, unread_by_admin, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'open', 0, 1, ?, ?)`
    ).bind(ticketId, ticketNo, user.id, d.category, d.subject, d.relatedUrl, nowIso, nowIso),
    c.env.DB_USER.prepare(
      `INSERT INTO ticket_replies (id, ticket_id, sender_id, sender_role, body, created_at)
       VALUES (?, ?, ?, 'learner', ?, ?)`
    ).bind(replyId, ticketId, user.id, d.body, nowIso),
  ]);

  return c.json({ ok: true, id: ticketId, ticketNo });
});

app.get("/v1/tickets/:id", async (c) => {
  const user = await getSessionUser(c.env.DB_USER, c.req.header("cookie") || null, c.req.header("authorization") || null);
  if (!user) return c.json({ error: "unauthorized" }, 401);
  const id = c.req.param("id");
  const viewer = c.req.query("viewer") || "learner";

  const ticket = await c.env.DB_USER.prepare(
    `SELECT t.*, u.nickname AS user_nickname
     FROM support_tickets t
     LEFT JOIN users u ON u.id = t.user_id
     WHERE t.id = ? LIMIT 1`
  )
    .bind(id)
    .first<{
      id: string;
      ticket_no: string;
      user_id: string;
      user_nickname: string;
      category: string;
      subject: string;
      related_url: string;
      status: string;
      unread_by_user: number;
      unread_by_admin: number;
      created_at: string;
      updated_at: string;
    }>();

  if (!ticket) return c.json({ error: "工单不存在" }, 404);
  if (user.role !== "admin" && ticket.user_id !== user.id) {
    return c.json({ error: "forbidden" }, 403);
  }

  if (viewer === "admin" && user.role === "admin" && ticket.unread_by_admin === 1) {
    await c.env.DB_USER.prepare("UPDATE support_tickets SET unread_by_admin = 0 WHERE id = ?").bind(id).run();
    ticket.unread_by_admin = 0;
  } else if (viewer !== "admin" && ticket.user_id === user.id && ticket.unread_by_user === 1) {
    await c.env.DB_USER.prepare("UPDATE support_tickets SET unread_by_user = 0 WHERE id = ?").bind(id).run();
    ticket.unread_by_user = 0;
  }

  const repliesRes = await c.env.DB_USER.prepare(
    `SELECT tr.id, tr.sender_id, tr.sender_role, tr.body, tr.created_at, u.nickname AS sender_nickname
     FROM ticket_replies tr
     LEFT JOIN users u ON u.id = tr.sender_id
     WHERE tr.ticket_id = ?
     ORDER BY tr.created_at ASC`
  )
    .bind(id)
    .all();

  return c.json({ ok: true, ticket, replies: repliesRes.results || [] });
});

app.post("/v1/tickets/:id/reply", async (c) => {
  const user = await getSessionUser(c.env.DB_USER, c.req.header("cookie") || null, c.req.header("authorization") || null);
  if (!user) return c.json({ error: "unauthorized" }, 401);
  const id = c.req.param("id");
  const payload = (await c.req.json().catch(() => ({}))) as {
    body?: string;
    asAdmin?: boolean;
    closeTicket?: boolean;
  };
  const text = (payload.body || "").trim();
  if (text.length < 1 || text.length > 2000) {
    return c.json({ error: "请输入回复内容（1–2000字）" }, 400);
  }

  const ticket = await c.env.DB_USER.prepare("SELECT id, user_id, status FROM support_tickets WHERE id = ? LIMIT 1")
    .bind(id)
    .first<{ id: string; user_id: string; status: string }>();
  if (!ticket) return c.json({ error: "工单不存在" }, 404);
  if (user.role !== "admin" && ticket.user_id !== user.id) {
    return c.json({ error: "forbidden" }, 403);
  }

  const isAdminReply = user.role === "admin" && Boolean(payload.asAdmin);
  if (!isAdminReply && ticket.status === "closed") {
    return c.json({ error: "该工单已完结，如有新问题请提交新工单" }, 409);
  }

  const nowIso = new Date().toISOString();
  const replyId = `tr_${randomHex(8)}`;
  const nextStatus = isAdminReply ? (payload.closeTicket ? "closed" : "replied") : "open";
  const unreadByUser = isAdminReply ? 1 : 0;
  const unreadByAdmin = isAdminReply ? 0 : 1;

  await c.env.DB_USER.batch([
    c.env.DB_USER.prepare(
      `INSERT INTO ticket_replies (id, ticket_id, sender_id, sender_role, body, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).bind(replyId, id, user.id, isAdminReply ? "admin" : "learner", text, nowIso),
    c.env.DB_USER.prepare(
      `UPDATE support_tickets
       SET status = ?, unread_by_user = ?, unread_by_admin = ?, updated_at = ?
       WHERE id = ?`
    ).bind(nextStatus, unreadByUser, unreadByAdmin, nowIso, id),
  ]);

  return c.json({ ok: true, status: nextStatus });
});

app.post("/v1/tickets/:id/close", async (c) => {
  const user = await getSessionUser(c.env.DB_USER, c.req.header("cookie") || null, c.req.header("authorization") || null);
  if (!user) return c.json({ error: "unauthorized" }, 401);
  const id = c.req.param("id");
  const ticket = await c.env.DB_USER.prepare("SELECT id, user_id FROM support_tickets WHERE id = ? LIMIT 1")
    .bind(id)
    .first<{ id: string; user_id: string }>();
  if (!ticket) return c.json({ error: "工单不存在" }, 404);
  if (user.role !== "admin" && ticket.user_id !== user.id) {
    return c.json({ error: "forbidden" }, 403);
  }
  const nowIso = new Date().toISOString();
  await c.env.DB_USER.prepare(
    "UPDATE support_tickets SET status = 'closed', unread_by_user = 0, unread_by_admin = 0, updated_at = ? WHERE id = ?"
  )
    .bind(nowIso, id)
    .run();
  return c.json({ ok: true, status: "closed" });
});

// Super-Admin: Site Messages CRUD & Tickets List
const AdminSiteMessageSchema = z.object({
  id: z.string().trim().max(64).optional(),
  recipientUserId: z.string().trim().max(64).nullable().optional().default(null),
  category: z.enum(["notice", "update", "exam", "personal"]).default("notice"),
  title: z.string().trim().min(2, "请填写站内信标题").max(120),
  body: z.string().trim().min(2, "请填写站内信正文").max(4000),
  linkUrl: z.string().trim().max(240).optional().default(""),
  isPinned: z.boolean().optional().default(false),
  isPublished: z.boolean().optional().default(true),
});

app.get("/v1/admin/messages", async (c) => {
  const admin = await requireAdmin(c);
  if (!admin) return c.json({ error: "forbidden" }, 403);

  const requestedScope = c.req.query("scope");
  const scopeFilter = requestedScope === "broadcast" ? "WHERE recipient_user_id IS NULL"
    : requestedScope === "direct" ? "WHERE recipient_user_id IS NOT NULL" : "";
  const pageParam = Number(c.req.query("page") ?? 1);
  const pageSizeParam = Number(c.req.query("pageSize") ?? 100);
  const requestedPage = Number.isSafeInteger(pageParam) ? Math.max(1, pageParam) : 1;
  const pageSize = Number.isSafeInteger(pageSizeParam) ? Math.min(100, Math.max(1, pageSizeParam)) : 100;

  const { results } = await c.env.DB_USER.prepare(
    `WITH message_count AS (
       SELECT count(*) AS total FROM site_messages ${scopeFilter}
     ), pagination AS (
       SELECT total, min(?1, max(1, CAST((total + ?2 - 1) / ?2 AS INTEGER))) AS page
       FROM message_count
     ), listed_messages AS (
       SELECT * FROM site_messages ${scopeFilter}
       ORDER BY is_pinned DESC, created_at DESC, id DESC
       LIMIT ?2 OFFSET (SELECT (page - 1) * ?2 FROM pagination)
     )
     SELECT p.total, p.page, m.*, u.nickname AS recipient_nickname,
            count(r.user_id) AS read_count,
            count(CASE WHEN unixepoch(r.read_at) >= unixepoch('now', '-24 hours') THEN 1 END) AS read_count_24h,
            datetime(max(unixepoch(r.read_at)), 'unixepoch') AS last_read_at
     FROM pagination p
     LEFT JOIN listed_messages m ON true
     LEFT JOIN users u ON u.id = m.recipient_user_id
     LEFT JOIN site_message_reads r ON r.message_id = m.id
       AND (m.recipient_user_id IS NULL OR r.user_id = m.recipient_user_id)
     GROUP BY m.id
     ORDER BY m.is_pinned DESC, m.created_at DESC, m.id DESC`
  ).bind(requestedPage, pageSize).all<{ total: number; page: number; id: string | null }>();

  const { total = 0, page = 1 } = results[0] ?? {};
  const messages = results.flatMap(({ total, page, ...message }) => message.id === null ? [] : [message]);
  return c.json({ ok: true, messages, total, page, pageSize });
});

app.post("/v1/admin/messages", async (c) => {
  const admin = await requireAdmin(c);
  if (!admin) return c.json({ error: "forbidden" }, 403);
  const parsed = AdminSiteMessageSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message || "参数有误" }, 400);

  const d = parsed.data;
  const link = safeHref(d.linkUrl);
  if (d.linkUrl?.trim() && !link) return c.json({ error: "请输入有效的站内链接或 HTTP(S) 网址。" }, 400);
  const id = d.id?.trim() || `msg_${randomHex(8)}`;
  const recipientId = d.recipientUserId && d.recipientUserId.trim() ? d.recipientUserId.trim() : null;
  const nowIso = new Date().toISOString();

  await c.env.DB_USER.prepare(
    `INSERT INTO site_messages
      (id, sender_id, recipient_user_id, category, title, body, link_url, is_pinned, is_published, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
      recipient_user_id = excluded.recipient_user_id,
      category = excluded.category,
      title = excluded.title,
      body = excluded.body,
      link_url = excluded.link_url,
      is_pinned = excluded.is_pinned,
      is_published = excluded.is_published,
      updated_at = excluded.updated_at`
  )
    .bind(
      id,
      admin.id,
      recipientId,
      d.category,
      d.title,
      d.body,
      link,
      d.isPinned ? 1 : 0,
      d.isPublished ? 1 : 0,
      nowIso,
      nowIso
    )
    .run();

  return c.json({ ok: true, id });
});

app.delete("/v1/admin/messages/:id", async (c) => {
  const admin = await requireAdmin(c);
  if (!admin) return c.json({ error: "forbidden" }, 403);
  const id = c.req.param("id");
  await c.env.DB_USER.prepare("DELETE FROM site_messages WHERE id = ?").bind(id).run();
  return c.json({ ok: true });
});

app.get("/v1/admin/tickets", async (c) => {
  const admin = await requireAdmin(c);
  if (!admin) return c.json({ error: "forbidden" }, 403);
  const status = c.req.query("status") || "";

  const sql = status
    ? `SELECT t.*, u.nickname AS user_nickname,
              (SELECT count(*) FROM ticket_replies tr WHERE tr.ticket_id = t.id) AS reply_count
       FROM support_tickets t
       LEFT JOIN users u ON u.id = t.user_id
       WHERE t.status = ?
       ORDER BY t.unread_by_admin DESC, t.updated_at DESC
       LIMIT 100`
    : `SELECT t.*, u.nickname AS user_nickname,
              (SELECT count(*) FROM ticket_replies tr WHERE tr.ticket_id = t.id) AS reply_count
       FROM support_tickets t
       LEFT JOIN users u ON u.id = t.user_id
       ORDER BY t.unread_by_admin DESC,
                CASE WHEN t.status = 'open' THEN 0 WHEN t.status = 'replied' THEN 1 ELSE 2 END,
                t.updated_at DESC
       LIMIT 100`;

  const res = status
    ? await c.env.DB_USER.prepare(sql).bind(status).all()
    : await c.env.DB_USER.prepare(sql).all();

  return c.json({ ok: true, tickets: res.results || [] });
});

// ============================================================
// 9. Bookmarks (Study Notes, Rewrite Notes, Questions, Cases)
// ============================================================

app.get("/v1/bookmarks", async (c) => {
  const user = await getSessionUser(c.env.DB_USER, c.req.header("cookie") || null, c.req.header("authorization") || null);
  if (!user) return c.json({ authenticated: false, items: [] });

  const bmRes = await c.env.DB_USER.prepare(
    "SELECT entity_type, entity_id, created_at FROM bookmarks WHERE user_id = ? ORDER BY created_at DESC LIMIT 200"
  )
    .bind(user.id)
    .all<{ entity_type: "article" | "question" | "case"; entity_id: string; created_at: string }>();

  const rows = bmRes.results || [];
  if (rows.length === 0) return c.json({ authenticated: true, items: [] });

  const articleIds = rows.filter((r) => r.entity_type === "article").map((r) => r.entity_id);
  const questionIds = rows.filter((r) => r.entity_type === "question").map((r) => r.entity_id);
  const caseIds = rows.filter((r) => r.entity_type === "case").map((r) => r.entity_id);

  const [articlesMap, questionsMap, casesMap] = await Promise.all([
    articleIds.length > 0
      ? c.env.DB_CONTENT.prepare(
          `SELECT id, series, route_slug AS slug, number, title, subject, chapter_path FROM routed_articles WHERE id IN (${articleIds
            .map(() => "?")
            .join(",")})`
        )
          .bind(...articleIds)
          .all<{
            id: string;
            series: string;
            slug: string;
            number: number | null;
            title: string;
            subject: string;
            chapter_path: string;
          }>()
          .then((r) => new Map((r.results || []).map((x) => [x.id, x])))
      : Promise.resolve(new Map()),
    questionIds.length > 0
      ? c.env.DB_CONTENT.prepare(
          `SELECT id, source_label, question_type, chapter_code, section_code, stem FROM questions WHERE id IN (${questionIds
            .map(() => "?")
            .join(",")})`
        )
          .bind(...questionIds)
          .all<{
            id: string;
            source_label: string;
            question_type: string;
            chapter_code: string | null;
            section_code: string;
            stem: string;
          }>()
          .then((r) => new Map((r.results || []).map((x) => [x.id, x])))
      : Promise.resolve(new Map()),
    caseIds.length > 0
      ? c.env.DB_CONTENT.prepare(
          `SELECT id, year, term, batch, topic, label FROM cases WHERE id IN (${caseIds.map(() => "?").join(",")})`
        )
          .bind(...caseIds)
          .all<{ id: string; year: number; term: string; batch: number; topic: string; label: string }>()
          .then((r) => new Map((r.results || []).map((x) => [x.id, x])))
      : Promise.resolve(new Map()),
  ]);

  const items = rows
    .map((r) => {
      if (r.entity_type === "article") {
        const a = articlesMap.get(r.entity_id);
        if (!a) return null;
        return {
          entityType: "article" as const,
          entityId: r.entity_id,
          category: a.series === "study" ? "study" : a.series === "notes" ? "notes" : "blog",
          title: a.subject || a.title,
          subtitle: a.chapter_path || "",
          url: `/${a.series}/${a.slug}/`,
          createdAt: r.created_at,
        };
      }
      if (r.entity_type === "question") {
        const q = questionsMap.get(r.entity_id);
        if (!q) return null;
        const preview = questionStemPreview(q.stem);
        return {
          entityType: "question" as const,
          entityId: r.entity_id,
          category: "question" as const,
          title: preview,
          subtitle: `${q.source_label || q.question_type}${q.chapter_code ? ` · 第 ${q.chapter_code} 章` : ""}`,
          url: `/exams/questions/${q.id}/`,
          createdAt: r.created_at,
        };
      }
      const cs = casesMap.get(r.entity_id);
      if (!cs) return null;
      return {
        entityType: "case" as const,
        entityId: r.entity_id,
        category: "case" as const,
        title: cs.topic,
        subtitle: `${cs.year}年${cs.term}半年${cs.batch ? `第${cs.batch}批` : ""} · ${cs.label}`,
        url: `/exams/cases/${cs.id}/`,
        createdAt: r.created_at,
      };
    })
    .filter(Boolean);

  return c.json({ authenticated: true, items });
});

const ToggleBookmarkSchema = z.object({
  entityType: z.enum(["article", "question", "case"]),
  entityId: z.string().trim().min(2).max(100),
});

app.post("/v1/bookmarks/toggle", async (c) => {
  const user = await getSessionUser(c.env.DB_USER, c.req.header("cookie") || null, c.req.header("authorization") || null);
  if (!user) return c.json({ error: "请先登录后收藏" }, 401);

  const parsed = ToggleBookmarkSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "参数有误" }, 400);
  const { entityType, entityId } = parsed.data;

  const dbUser = c.env.DB_USER;
  const existing = await dbUser.prepare(
    "SELECT 1 FROM bookmarks WHERE user_id = ? AND entity_type = ? AND entity_id = ? LIMIT 1"
  )
    .bind(user.id, entityType, entityId)
    .first();

  const change = dbUser.prepare(existing
    ? "DELETE FROM bookmarks WHERE user_id = ? AND entity_type = ? AND entity_id = ?"
    : "INSERT OR IGNORE INTO bookmarks (user_id, entity_type, entity_id) VALUES (?, ?, ?)"
  ).bind(user.id, entityType, entityId);

  if (entityType === "article") {
    const [, state] = await dbUser.batch<ArticleBookmarkState>([
      change,
      articleBookmarkStateQuery(dbUser, entityId, user.id),
    ]);
    const bookmark = state.results[0];
    return c.json({ ok: true, bookmarked: Boolean(bookmark.bookmarked), bookmarkCount: bookmark.count });
  }

  await change.run();
  return c.json({ ok: true, bookmarked: !existing });
});

// ============================================================
// 10. Optional Learner Custom Username/Email + Password Auth
// ============================================================

const RESERVED_LOGIN_IDS = new Set([
  "admin",
  "rkgxadmin",
  "root",
  "system",
  "support",
  "superadmin",
  "administrator",
]);

const LoginIdSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3, "账号至少 3 个字符")
  .max(64, "账号最多 64 个字符")
  .regex(/^[a-z0-9._@+-]+$/, "账号仅支持字母、数字、点、下划线或邮箱格式");

const PasswordAuthSchema = z.object({
  loginId: LoginIdSchema,
  password: z.string().min(6, "密码至少 6 位").max(64, "密码最多 64 位"),
});

// Sign-in also accepts the lengths and characters used by legacy administrator credentials.
const PasswordLoginSchema = z.object({
  loginId: z.string().trim().min(2, "请输入账号").max(64, "账号最多 64 个字符")
    .transform((value) => value.replace(/[A-Z]/g, (letter) => letter.toLowerCase())),
  password: z.string().min(6, "密码至少 6 位").max(128, "密码最多 128 位"),
});

app.post("/v1/auth/password/login", async (c) => {
  const parsed = PasswordLoginSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message || "请输入正确的账号和密码" }, 400);
  }
  const { loginId, password } = parsed.data;

  if (!await rateLimitLogin(c.env.DB_USER, "learner", getClientIp(c.req), loginId)) {
    return c.json({ error: "登录尝试过于频繁，请稍后再试。" }, 429, { "Retry-After": "300" });
  }
  const row = await c.env.DB_USER.prepare(
    `SELECT uc.user_id, uc.password_hash, u.nickname, u.avatar_url, u.role, u.target_exam, u.daily_goal,
            u.points_balance, u.points_lifetime, u.gx_coins_balance, u.gx_coins_lifetime,
            u.checkin_streak, u.last_checkin_date
     FROM user_credentials uc
     JOIN users u ON u.id = uc.user_id
     WHERE uc.login_id = ? LIMIT 1`
  )
    .bind(loginId)
    .first<{
      user_id: string;
      password_hash: string;
      nickname: string;
      avatar_url: string;
      role: string;
      target_exam: string;
      daily_goal: number;
      points_balance: number;
      points_lifetime: number;
      gx_coins_balance: number;
      gx_coins_lifetime: number;
      checkin_streak: number;
      last_checkin_date: string;
    }>();

  if (!row || !(await verifyPassword(password, row.password_hash))) {
    return c.json({ error: "账号或密码错误" }, 401);
  }

  const miniapp = hasMiniappReferer(c.req.header("referer"), c.env.WECHAT_MINIAPP_APP_ID);
  if (miniapp && row.role === "admin") {
    return c.json({ error: "请在网站登录管理员账号" }, 403);
  }

  const sessionToken = await createSessionForUserId(
    c.env.DB_USER,
    row.user_id,
    c.req.header("user-agent") || ""
  );
  const secure = new URL(c.req.url).protocol === "https:";
  return new Response(
    JSON.stringify({
      ok: true,
      ...(row.role !== "admin" ? { token: sessionToken } : {}),
      user: {
        id: row.user_id,
        nickname: row.nickname,
        avatarUrl: row.avatar_url || "",
        role: row.role,
        targetExam: row.target_exam,
        dailyGoal: row.daily_goal,
        pointsBalance: row.points_balance ?? 0,
        pointsLifetime: row.points_lifetime ?? 0,
        gxCoinsBalance: row.gx_coins_balance ?? 0,
        gxCoinsLifetime: row.gx_coins_lifetime ?? 0,
        checkinStreak: row.checkin_streak ?? 0,
        lastCheckinDate: row.last_checkin_date ?? "",
      },
    }),
    {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "private, no-store",
        ...(!miniapp ? { "Set-Cookie": buildSessionCookie(sessionToken, secure) } : {}),
      },
    }
  );
});

app.get("/v1/me/credentials", async (c) => {
  const user = await getSessionUser(c.env.DB_USER, c.req.header("cookie") || null, c.req.header("authorization") || null);
  if (!user) return c.json({ error: "auth_required" }, 401);
  const row = await c.env.DB_USER.prepare("SELECT login_id FROM user_credentials WHERE user_id = ? LIMIT 1")
    .bind(user.id)
    .first<{ login_id: string }>();
  return c.json({ ok: true, hasPassword: Boolean(row), loginId: row?.login_id || "" });
});

app.post("/v1/me/credentials", async (c) => {
  const user = await getSessionUser(c.env.DB_USER, c.req.header("cookie") || null, c.req.header("authorization") || null);
  if (!user) return c.json({ error: "auth_required" }, 401);

  // Only WeChat-verified learners (or admins) may bind a custom username/password
  if (user.role !== "admin") {
    const wxLinked = await c.env.DB_USER.prepare(
      "SELECT 1 FROM wechat_identities WHERE user_id = ? LIMIT 1"
    )
      .bind(user.id)
      .first();
    if (!wxLinked) {
      return c.json({ error: "仅完成微信验证的学伴可设置自定义账号密码" }, 403);
    }
  }
  const parsed = PasswordAuthSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message || "账号或密码格式有误" }, 400);
  }
  const { loginId, password } = parsed.data;
  if (RESERVED_LOGIN_IDS.has(loginId)) {
    return c.json({ error: "该账号为系统保留名称，请换一个" }, 400);
  }

  const taken = await c.env.DB_USER.prepare(
    "SELECT user_id FROM user_credentials WHERE login_id = ? AND user_id <> ? LIMIT 1"
  )
    .bind(loginId, user.id)
    .first();
  if (taken) {
    return c.json({ error: "该用户名/邮箱已被其他学伴占用，请换一个" }, 409);
  }

  const passwordHash = await hashPassword(password);
  const nowIso = new Date().toISOString();
  const activeToken = extractSessionToken(c.req.header("cookie") || null, c.req.header("authorization") || null)!;
  const activeHash = await sha256Hex(activeToken);
  await c.env.DB_USER.batch([
    c.env.DB_USER.prepare(
      `INSERT INTO user_credentials (user_id, login_id, password_hash, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         login_id = excluded.login_id,
         password_hash = excluded.password_hash,
         updated_at = excluded.updated_at`
    ).bind(user.id, loginId, passwordHash, nowIso, nowIso),
    c.env.DB_USER.prepare("DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?").bind(user.id, activeHash),
  ]);

  return c.json({ ok: true, loginId });
});

export default app;
