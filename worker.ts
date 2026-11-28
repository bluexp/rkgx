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

let lastCheckedSettledDate = "";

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
    }
    return astroWorker.fetch(request, env, ctx);
  },
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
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
