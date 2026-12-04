/**
 * Cloudflare Worker Entrypoint wrapping Astro SSR + Daily 01:00 (Beijing Time) GX Coin Auto-Settlement.
 * - Supports native Cloudflare Cron (`scheduled`) when cron quota is available.
 * - Also performs zero-overhead lazy auto-settlement on the first request at/after 01:00 Beijing Time
 *   (in-memory guard + DB idempotency via UNIQUE(user_id, event_key) and gx_daily_settlements).
 */

// @ts-expect-error generated at build time by `astro build`
import astroWorker from "./dist/_worker.js/index.js";
import { settleDailyTop5GxCoins } from "./src/lib/gx-coins";
import { yesterdayBeijingDate } from "./src/lib/points";
import { applySecurityHeaders, cleanupExpiredSecurityRecords, contentLimitResponse, getClientIp } from "./src/lib/security";
import { getSessionUser } from "./src/lib/auth";
import { ARTICLE_ASSET_FOLDER, ARTICLE_MEDIA_ROUTE, ARTICLE_PREVIEW_COUNT, hasArticleMedia } from "./src/lib/article-media";
import { serveArticleAudioControl } from "./src/lib/article-audio-access";

let lastCheckedSettledDate = "";
let lastSecurityCleanupDate = "";

async function serveArticleMedia(request: Request, url: URL, env: Env): Promise<Response> {
  const missing = new Response(null, { status: 404, headers: { "Cache-Control": "private, no-store" } });
  const match = url.pathname.slice(ARTICLE_MEDIA_ROUTE.length).match(/^((?:study|notes)-\d{3})\/([a-z0-9-]+\.(?:webp|svg))$/);
  if (!match || !["GET", "HEAD"].includes(request.method)) return missing;
  const [, articleId, file] = match;
  if (!hasArticleMedia(articleId, file)) return missing;

  const article = await env.DB_CONTENT.prepare("SELECT number FROM articles WHERE id = ? LIMIT 1")
    .bind(articleId).first<{ number: number }>();
  if (!article) return missing;
  if (article.number > ARTICLE_PREVIEW_COUNT && !await getSessionUser(env.DB_USER, request.headers.get("cookie"))) {
    return missing;
  }

  const asset = await env.ASSETS.fetch(new Request(new URL(ARTICLE_ASSET_FOLDER + file, url), { method: request.method }));
  if (!asset.ok || !(asset.headers.get("Content-Type") ?? "").startsWith("image/")) return missing;
  return asset;
}

function maybeTriggerDailyGxSettlement(env: Env, ctx: ExecutionContext) {
  const now = new Date();
  const bjHour = new Date(now.getTime() + 8 * 3600 * 1000).getUTCHours();
  if (bjHour < 1) return; // Wait until 01:00 Beijing Time

  const targetDate = yesterdayBeijingDate(now);
  if (lastCheckedSettledDate === targetDate) return;
  lastCheckedSettledDate = targetDate;

  ctx.waitUntil(
    (async () => {
      try {
        const exists = await env.DB_USER.prepare(
          "SELECT biz_date FROM gx_daily_settlements WHERE biz_date = ? LIMIT 1"
        )
          .bind(targetDate)
          .first();
        if (exists) return;
        const res = await settleDailyTop5GxCoins(env.DB_USER, targetDate, "cron");
        console.log(
          `[GX Auto 01:00] Settled ${res.bizDate}: winners=${res.winnersCount}, newlyAwarded=${res.newlyAwardedCount}`
        );
      } catch (err) {
        lastCheckedSettledDate = "";
        console.error("[GX Auto 01:00] Daily Top-5 GX coin settlement failed:", err);
      }
    })()
  );
}

function maybeCleanupSecurity(env: Env, ctx: ExecutionContext) {
  const date = new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
  if (date === lastSecurityCleanupDate) return;
  lastSecurityCleanupDate = date;
  ctx.waitUntil(cleanupExpiredSecurityRecords(env.DB_USER).catch((error) => {
    lastSecurityCleanupDate = "";
    console.error("Security cleanup failed", error);
  }));
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (url.hostname === "www.rkgx.cc" || (url.hostname === "rkgx.cc" && url.protocol === "http:")) {
      const target = `https://rkgx.cc${url.pathname}${url.search}`;
      const status = request.method === "GET" || request.method === "HEAD" ? 301 : 308;
      return Response.redirect(target, status);
    }
    if (env.DB_USER) {
      maybeTriggerDailyGxSettlement(env, ctx);
      maybeCleanupSecurity(env, ctx);
    }
    const path = url.pathname;
    const audioResponse = await serveArticleAudioControl(request, path, env);
    if (audioResponse) return audioResponse;
    try {
      if (decodeURIComponent(path).startsWith(ARTICLE_ASSET_FOLDER)) {
        return new Response(null, { status: 404, headers: { "Cache-Control": "private, no-store" } });
      }
    } catch {
      return new Response(null, { status: 400 });
    }
    const api = path.startsWith("/api/");
    const protect = path !== "/api/v1/auth/wechat/mp-webhook" &&
      (api || /^\/(study|notes|exams|learn|miniapp-code)\//.test(path));
    const { success } = protect
      ? await env.CONTENT_IP_RATE_LIMIT.limit({ key: getClientIp(request) })
      : { success: true };
    const response = !success
      ? contentLimitResponse({ message: "请求过于频繁，请稍后再试。", retryAfter: 10 }, api)
      : path.startsWith(ARTICLE_MEDIA_ROUTE)
        ? await serveArticleMedia(request, url, env)
        : await astroWorker.fetch(request, env, ctx);
    const output = new Response(response.body, response);
    applySecurityHeaders(output.headers);
    if (api) output.headers.set("Cache-Control", "private, no-store");
    return output;
  },
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    maybeCleanupSecurity(env, ctx);
    ctx.waitUntil(
      settleDailyTop5GxCoins(env.DB_USER, undefined, "cron")
        .then((res) => {
          console.log(
            `[GX Cron] Settled ${res.bizDate}: winners=${res.winnersCount}, newlyAwarded=${res.newlyAwardedCount}`
          );
        })
        .catch((err) => {
          console.error("[GX Cron] Daily Top-5 GX coin settlement failed:", err);
        })
    );
  },
};
