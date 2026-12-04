/**
 * GX Coin System & Daily 01:00 (Beijing Time) Top-5 Settlement Engine
 * - Append-only idempotent ledger via UNIQUE(user_id, event_key)
 * - Awards +1 GX Coin to the Top 5 learners by positive points earned on a Beijing date
 * - Automatically sends an in-site congratulatory message to each winner
 */

import { randomHex } from "./auth";
import { beijingDate, yesterdayBeijingDate } from "./points";

export const GX_DAILY_TOP_N = 5;
export const GX_DAILY_REWARD_COINS = 1;
export const GX_DAILY_MIN_POINTS = 500; // Must strictly exceed 500 points on that day (> 500)

export interface DailyTopWinner {
  rank: number;
  userId: string;
  nickname: string;
  dailyPoints: number;
  awarded: number;
  alreadyRewarded: boolean;
  balanceAfter: number;
}

export interface SettlementResult {
  bizDate: string;
  triggerSource: string;
  winnersCount: number;
  newlyAwardedCount: number;
  totalCoinsAwarded: number;
  winners: DailyTopWinner[];
}

export async function settleDailyTop5GxCoins(
  dbUser: D1Database,
  targetBizDate?: string,
  triggerSource: "cron" | "admin" = "cron"
): Promise<SettlementResult> {
  const bizDate =
    targetBizDate && /^\d{4}-\d{2}-\d{2}$/.test(targetBizDate)
      ? targetBizDate
      : yesterdayBeijingDate();

  const topRes = await dbUser
    .prepare(
      `SELECT pl.user_id, u.nickname,
              SUM(pl.delta) AS daily_points,
              MAX(pl.created_at) AS last_at
       FROM point_ledger pl
       JOIN users u ON u.id = pl.user_id
       WHERE u.role = 'learner'
         AND pl.biz_date = ?
         AND pl.delta > 0
       GROUP BY pl.user_id
       HAVING SUM(pl.delta) > ?
       ORDER BY daily_points DESC, last_at ASC
       LIMIT ?`
    )
    .bind(bizDate, GX_DAILY_MIN_POINTS, GX_DAILY_TOP_N)
    .all<{ user_id: string; nickname: string; daily_points: number; last_at: string }>();

  const candidates = topRes.results || [];
  const nowIso = new Date().toISOString();
  const eventKey = `daily_top5:${bizDate}`;

  // Pick an admin sender for the system congratulation message (fallback to winner's own id if none)
  const adminRow = await dbUser
    .prepare("SELECT id FROM users WHERE role = 'admin' ORDER BY created_at ASC LIMIT 1")
    .first<{ id: string }>();

  const winners: DailyTopWinner[] = [];
  let newlyAwardedCount = 0;

  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];
    const rank = i + 1;

    const userRow = await dbUser
      .prepare("SELECT gx_coins_balance FROM users WHERE id = ?")
      .bind(c.user_id)
      .first<{ gx_coins_balance: number }>();
    const curBalance = userRow?.gx_coins_balance ?? 0;

    const ledgerId = `gx_${randomHex(10)}`;
    const title = `${bizDate} 每日学分第 ${rank} 名奖励`;

    const ins = await dbUser
      .prepare(
        `INSERT OR IGNORE INTO gx_coin_ledger
          (id, user_id, event_type, event_key, delta, balance_after, title, biz_date, rank_no, daily_points, created_at)
         VALUES (?, ?, 'daily_top5', ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        ledgerId,
        c.user_id,
        eventKey,
        GX_DAILY_REWARD_COINS,
        curBalance + GX_DAILY_REWARD_COINS,
        title,
        bizDate,
        rank,
        c.daily_points,
        nowIso
      )
      .run();

    if ((ins.meta?.changes ?? 0) === 0) {
      winners.push({
        rank,
        userId: c.user_id,
        nickname: c.nickname,
        dailyPoints: c.daily_points,
        awarded: 0,
        alreadyRewarded: true,
        balanceAfter: curBalance,
      });
      continue;
    }

    await dbUser
      .prepare(
        `UPDATE users
         SET gx_coins_balance = round(gx_coins_balance + ?, 1),
             gx_coins_lifetime = round(gx_coins_lifetime + ?, 1),
             updated_at = ?
         WHERE id = ?`
      )
      .bind(GX_DAILY_REWARD_COINS, GX_DAILY_REWARD_COINS, nowIso, c.user_id)
      .run();

    const afterRow = await dbUser
      .prepare("SELECT gx_coins_balance FROM users WHERE id = ?")
      .bind(c.user_id)
      .first<{ gx_coins_balance: number }>();
    const finalBalance = afterRow?.gx_coins_balance ?? curBalance + GX_DAILY_REWARD_COINS;

    await dbUser
      .prepare("UPDATE gx_coin_ledger SET balance_after = ? WHERE id = ?")
      .bind(finalBalance, ledgerId)
      .run();

    // Send an in-site congratulation message
    const senderId = adminRow?.id || c.user_id;
    const msgId = `msg_gx_${bizDate.replace(/-/g, "")}_${c.user_id.slice(-8)}`;
    await dbUser
      .prepare(
        `INSERT OR IGNORE INTO site_messages
          (id, sender_id, recipient_user_id, category, title, body, link_url, is_pinned, is_published, created_at, updated_at)
         VALUES (?, ?, ?, 'personal', ?, ?, '/leaderboard/', 0, 1, ?, ?)`
      )
      .bind(
        msgId,
        senderId,
        c.user_id,
        `🎉 恭喜获得 1 枚 GX 币（${bizDate} 日榜第 ${rank} 名）`,
        `你在 ${bizDate} 每日学分榜位列第 ${rank} 名（当日共获 ${c.daily_points} 学分），系统已于凌晨自动发放 ${GX_DAILY_REWARD_COINS} 枚 GX 币至你的账户，当前余额 ${finalBalance} 枚 GX 币。继续加油！`,
        nowIso,
        nowIso
      )
      .run();

    newlyAwardedCount += 1;
    winners.push({
      rank,
      userId: c.user_id,
      nickname: c.nickname,
      dailyPoints: c.daily_points,
      awarded: GX_DAILY_REWARD_COINS,
      alreadyRewarded: false,
      balanceAfter: finalBalance,
    });
  }

  // Record total winners for this bizDate in settlement audit table
  const countRow = await dbUser
    .prepare(
      `SELECT count(*) AS cnt, COALESCE(SUM(delta), 0) AS coins
       FROM gx_coin_ledger
       WHERE event_type = 'daily_top5' AND biz_date = ?`
    )
    .bind(bizDate)
    .first<{ cnt: number; coins: number }>();

  await dbUser
    .prepare(
      `INSERT INTO gx_daily_settlements (biz_date, winners_count, total_coins, trigger_source, settled_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(biz_date) DO UPDATE SET
         winners_count = excluded.winners_count,
         total_coins = excluded.total_coins,
         trigger_source = excluded.trigger_source,
         settled_at = excluded.settled_at`
    )
    .bind(bizDate, countRow?.cnt ?? 0, countRow?.coins ?? 0, triggerSource, nowIso)
    .run();

  return {
    bizDate,
    triggerSource,
    winnersCount: winners.length,
    newlyAwardedCount,
    totalCoinsAwarded: newlyAwardedCount * GX_DAILY_REWARD_COINS,
    winners,
  };
}

export async function adjustUserGxCoins(
  dbUser: D1Database,
  params: {
    userId: string;
    delta: number;
    reason: string;
  }
): Promise<{ ok: true; balance: number } | { ok: false; error: string; status: number }> {
  if (!Number.isInteger(params.delta) || params.delta === 0) {
    return { ok: false, error: "GX 币变动数量须为非零整数", status: 400 };
  }
  const nowIso = new Date().toISOString();
  const bizDate = beijingDate();

  if (params.delta < 0) {
    const absDelta = Math.abs(params.delta);
    const upd = await dbUser
      .prepare(
        `UPDATE users
         SET gx_coins_balance = round(gx_coins_balance - ?, 1), updated_at = ?
         WHERE id = ? AND gx_coins_balance >= ?`
      )
      .bind(absDelta, nowIso, params.userId, absDelta)
      .run();
    if ((upd.meta?.changes ?? 0) === 0) {
      return { ok: false, error: "该学伴当前 GX 币余额不足扣减", status: 400 };
    }
  } else {
    const upd = await dbUser
      .prepare(
        `UPDATE users
         SET gx_coins_balance = round(gx_coins_balance + ?, 1),
             gx_coins_lifetime = round(gx_coins_lifetime + ?, 1),
             updated_at = ?
         WHERE id = ?`
      )
      .bind(params.delta, params.delta, nowIso, params.userId)
      .run();
    if ((upd.meta?.changes ?? 0) === 0) {
      return { ok: false, error: "用户不存在", status: 404 };
    }
  }

  const after = await dbUser
    .prepare("SELECT gx_coins_balance FROM users WHERE id = ?")
    .bind(params.userId)
    .first<{ gx_coins_balance: number }>();
  const balance = after?.gx_coins_balance ?? 0;

  const ledgerId = `gx_${randomHex(10)}`;
  await dbUser
    .prepare(
      `INSERT INTO gx_coin_ledger
        (id, user_id, event_type, event_key, delta, balance_after, title, biz_date, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      ledgerId,
      params.userId,
      params.delta > 0 ? "admin_grant" : "admin_deduct",
      `admin:${ledgerId}`,
      params.delta,
      balance,
      params.reason.trim() || (params.delta > 0 ? "管理员发放 GX 币" : "管理员扣减 GX 币"),
      bizDate,
      nowIso
    )
    .run();

  return { ok: true, balance };
}
