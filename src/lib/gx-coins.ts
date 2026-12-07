import { randomHex } from "./auth";
import { DAILY_LEADERBOARD_SQL } from "./leaderboard";
import { beijingDate, yesterdayBeijingDate } from "./points";

export const GX_DAILY_TOP_N = 20;
export const GX_DAILY_POINTS_PER_COIN = 500;
const GX_DAILY_RULE_START = "2026-12-05";
const GX_DAILY_RULE_VERSION = 2;

interface DailyTopWinner {
  rank: number;
  userId: string;
  nickname: string;
  dailyPoints: number;
  awarded: number;
  alreadyRewarded: boolean;
  balanceAfter: number;
}

interface SettlementResult {
  bizDate: string;
  triggerSource: string;
  winnersCount: number;
  newlyAwardedCount: number;
  totalCoinsAwarded: number;
  winners: DailyTopWinner[];
}

function dailyGxRuleVersion(bizDate: string): number {
  return bizDate >= GX_DAILY_RULE_START ? GX_DAILY_RULE_VERSION : 1;
}

export function dailyGxSettlementDate(value: unknown): string | null {
  const yesterday = yesterdayBeijingDate();
  if (value === undefined) return yesterday;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value > yesterday ||
      !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value) {
    return null;
  }
  return value;
}

export async function hasDailyGxSettlement(dbUser: D1Database, bizDate: string): Promise<boolean> {
  const row = await dbUser
    .prepare("SELECT 1 FROM gx_daily_settlements WHERE biz_date = ? AND rule_version >= ?")
    .bind(bizDate, dailyGxRuleVersion(bizDate))
    .first();
  return !!row;
}

export async function settleDailyGxCoins(
  dbUser: D1Database,
  bizDate = yesterdayBeijingDate(),
  triggerSource: "cron" | "admin" = "cron",
): Promise<SettlementResult> {
  const ruleVersion = dailyGxRuleVersion(bizDate);
  const legacy = ruleVersion === 1;
  const eventType = legacy ? "daily_top5" : "daily_top20";
  const nowIso = new Date().toISOString();
  const batchPrefix = `gx_${randomHex(10)}_`;
  const batchPattern = `${batchPrefix}*`;

  // Keep the date check, ledger, balances, notices and audit row in one transaction.
  // Existing Top 5 credits for the transition date count toward the new award.
  const recordAwards = dbUser.prepare(
    `WITH ranked AS (
       SELECT *, ROW_NUMBER() OVER (ORDER BY daily_points DESC, last_at ASC, user_id ASC) AS rank_no
       FROM (${DAILY_LEADERBOARD_SQL})
     ), awards AS (
       SELECT r.*, round(
         CASE WHEN ?6 = 1 THEN 1.0
              ELSE CAST((r.daily_points * 20 + ?4) / (2.0 * ?4) AS INTEGER) / 10.0 END
         - CASE WHEN ?6 = 1 THEN 0 ELSE COALESCE(old.delta, 0) END,
         1
       ) AS delta
       FROM ranked r
       LEFT JOIN gx_coin_ledger old
         ON old.user_id = r.user_id AND old.event_key = 'daily_top5:' || ?1
     )
     INSERT INTO gx_coin_ledger
       (id, user_id, event_type, event_key, delta, balance_after, title, biz_date, rank_no, daily_points, created_at)
     SELECT ?5 || a.rank_no, a.user_id, ?7, ?7 || ':' || ?1, a.delta, round(u.gx_coins_balance + a.delta, 1),
            ?1 || ' 每日学分第 ' || a.rank_no || ' 名奖励', ?1, a.rank_no, a.daily_points, ?8
     FROM awards a JOIN users u ON u.id = a.user_id
     WHERE a.delta > 0 AND NOT EXISTS (
       SELECT 1 FROM gx_daily_settlements WHERE biz_date = ?1 AND rule_version >= ?6
     )
     ON CONFLICT(user_id, event_key) DO NOTHING`,
  ).bind(bizDate, legacy ? GX_DAILY_POINTS_PER_COIN : 0, legacy ? 5 : GX_DAILY_TOP_N,
    GX_DAILY_POINTS_PER_COIN, batchPrefix, ruleVersion, eventType, nowIso);

  const updateBalances = dbUser.prepare(
    `UPDATE users AS u
     SET gx_coins_balance = g.balance_after, gx_coins_lifetime = round(u.gx_coins_lifetime + g.delta, 1), updated_at = ?1
     FROM gx_coin_ledger g
     WHERE g.id GLOB ?2 AND g.user_id = u.id`,
  ).bind(nowIso, batchPattern);

  const sendNotices = dbUser.prepare(
    `INSERT INTO site_messages
       (id, sender_id, recipient_user_id, category, title, body, link_url, is_pinned, is_published, created_at, updated_at)
     SELECT 'msg_' || g.id,
            COALESCE((SELECT id FROM users WHERE role = 'admin' ORDER BY created_at ASC, id ASC LIMIT 1), g.user_id),
            g.user_id, 'personal',
            ?1 || ' 每日学分榜奖励到账',
            '你在 ' || ?1 || ' 每日学分榜获得第 ' || g.rank_no || ' 名（' || g.daily_points ||
            ' 学分）。本次到账 ' || g.delta || ' GX 币，当前余额 ' || g.balance_after || ' GX 币。',
            '/leaderboard/', 0, 1, ?2, ?2
     FROM gx_coin_ledger g WHERE g.id GLOB ?3`,
  ).bind(bizDate, nowIso, batchPattern);

  const recordSettlement = dbUser.prepare(
    `INSERT INTO gx_daily_settlements (biz_date, winners_count, total_coins, trigger_source, settled_at, rule_version)
     SELECT ?1, COUNT(DISTINCT user_id), round(COALESCE(SUM(delta), 0), 1), ?2, ?3, ?4
     FROM gx_coin_ledger
     WHERE biz_date = ?1 AND (event_type = 'daily_top5' OR (?4 = 2 AND event_type = 'daily_top20'))
     ON CONFLICT(biz_date) DO UPDATE SET winners_count = excluded.winners_count, total_coins = excluded.total_coins,
       trigger_source = excluded.trigger_source, settled_at = excluded.settled_at, rule_version = excluded.rule_version
     WHERE gx_daily_settlements.rule_version < excluded.rule_version`,
  ).bind(bizDate, triggerSource, nowIso, ruleVersion);

  const readWinners = dbUser.prepare(
    `SELECT g.user_id, u.nickname, u.gx_coins_balance, COALESCE(
              MAX(CASE WHEN g.event_type = 'daily_top20' THEN g.rank_no END), MAX(g.rank_no)
            ) AS rank_no,
            COALESCE(MAX(CASE WHEN g.event_type = 'daily_top20' THEN g.daily_points END), MAX(g.daily_points)) AS daily_points,
            COALESCE(SUM(CASE WHEN g.id GLOB ?2 THEN g.delta END), 0) AS awarded
     FROM gx_coin_ledger g JOIN users u ON u.id = g.user_id
     WHERE g.biz_date = ?1 AND (g.event_type = 'daily_top5' OR (?3 = 2 AND g.event_type = 'daily_top20'))
     GROUP BY g.user_id ORDER BY rank_no, g.user_id`,
  ).bind(bizDate, batchPattern, ruleVersion);

  const [awards, , , , result] = await dbUser.batch<{
    user_id: string;
    nickname: string;
    gx_coins_balance: number;
    rank_no: number;
    daily_points: number;
    awarded: number;
  }>([recordAwards, updateBalances, sendNotices, recordSettlement, readWinners]);

  const winners = result.results.map((row) => ({
    rank: row.rank_no,
    userId: row.user_id,
    nickname: row.nickname,
    dailyPoints: row.daily_points,
    awarded: row.awarded,
    alreadyRewarded: row.awarded === 0,
    balanceAfter: row.gx_coins_balance,
  }));

  return {
    bizDate,
    triggerSource,
    winnersCount: winners.length,
    newlyAwardedCount: awards.meta.changes,
    totalCoinsAwarded: Math.round(winners.reduce((sum, winner) => sum + winner.awarded, 0) * 10) / 10,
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
