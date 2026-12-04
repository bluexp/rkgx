/**
 * Learner Points Engine (rkgx-user D1)
 * - Append-only idempotent ledger via UNIQUE(user_id, event_key)
 * - Beijing timezone (UTC+8) daily boundaries & anti-farming daily caps
 * - Atomic redemption with balance & stock guards
 */

import { randomHex } from "./auth";

export const POINT_RULES = {
  CHECKIN_BASE: 10,
  CHECKIN_STREAK_7_BONUS: 20,
  READ_ARTICLE: 10,
  READ_DAILY_CAP: 100, // max 10 articles/day
  ATTEMPT_CORRECT: 5,
  ATTEMPT_WRONG: 2,
  ATTEMPT_DAILY_CAP: 150,
  REVIEW_PASS: 8,
  CASE_DRAFT: 15,
  DAILY_GOAL_BONUS: 20,
  ERRATA_SUBMIT: 10,
  ERRATA_DAILY_CAP: 30,
  PROFILE_NICKNAME: 50,
  PROFILE_TARGET_EXAM: 20,
  PROFILE_DAILY_GOAL: 20,
} as const;

export function beijingDate(now = new Date()): string {
  const shifted = new Date(now.getTime() + 8 * 3600 * 1000);
  return shifted.toISOString().slice(0, 10);
}

export function yesterdayBeijingDate(now = new Date()): string {
  const shifted = new Date(now.getTime() + 8 * 3600 * 1000 - 24 * 3600 * 1000);
  return shifted.toISOString().slice(0, 10);
}

export interface AwardResult {
  awarded: number;
  alreadyClaimed: boolean;
  capped: boolean;
  balance: number;
  title: string;
}

interface PointAward {
  userId: string;
  eventType: "checkin" | "read" | "attempt" | "review_pass" | "case_draft" | "daily_goal" | "errata" | "profile";
  eventKey: string;
  points: number;
  title: string;
  dailyCap?: number;
}

export function preparePointAward(
  dbUser: D1Database,
  params: PointAward,
  now: Date,
  changedField?: { column: "nickname" | "target_exam" | "daily_goal"; value: string | number }
) {
  const bizDate = beijingDate(now);
  const nowIso = now.toISOString();
  const ledgerId = `pt_${randomHex(10)}`;
  const cap = params.dailyCap ?? null;
  const insert = dbUser.prepare(
    `INSERT INTO point_ledger (id, user_id, event_type, event_key, delta, balance_after, title, biz_date, created_at)
     SELECT ?, u.id, ?, ?, ?, u.points_balance + ?, ?, ?, ?
     FROM users u
     WHERE u.id = ? AND (? IS NULL OR ? + (
       SELECT COALESCE(SUM(delta), 0) FROM point_ledger
       WHERE user_id = u.id AND event_type = ? AND biz_date = ? AND delta > 0
     ) <= ?)
     ${changedField ? `AND u.${changedField.column} <> ?` : ""}
     ON CONFLICT(user_id, event_key) DO NOTHING`
  ).bind(ledgerId, params.eventType, params.eventKey, params.points, params.points,
    params.title, bizDate, nowIso, params.userId, cap, params.points, params.eventType, bizDate, cap,
    ...(changedField ? [changedField.value] : []));
  const credit = dbUser.prepare(
    `UPDATE users SET points_balance = points_balance + ?, points_lifetime = points_lifetime + ?, updated_at = ?
     WHERE id = ? AND EXISTS (SELECT 1 FROM point_ledger WHERE id = ?)`
  ).bind(params.points, params.points, nowIso, params.userId, ledgerId);
  return [insert, credit] as const;
}

export async function awardPoints(dbUser: D1Database, params: PointAward): Promise<AwardResult> {
  const [insert, credit] = preparePointAward(dbUser, params, new Date());
  const cap = params.dailyCap ?? null;
  const read = dbUser.prepare(
    `SELECT points_balance, EXISTS (SELECT 1 FROM point_ledger WHERE user_id = users.id AND event_key = ?) AS claimed
     FROM users WHERE id = ?`
  ).bind(params.eventKey, params.userId);

  const [result, , balanceResult] = await dbUser.batch<{ points_balance: number; claimed: number }>([insert, credit, read]);
  const awarded = (result.meta.changes ?? 0) > 0 ? params.points : 0;
  const current = balanceResult.results[0];
  return {
    awarded,
    alreadyClaimed: !awarded && Boolean(current?.claimed),
    capped: !awarded && Boolean(current) && !current.claimed && cap !== null,
    balance: current?.points_balance ?? 0,
    title: params.title,
  };
}

export async function performDailyCheckin(dbUser: D1Database, userId: string): Promise<{
  awarded: number;
  bonusAwarded: number;
  alreadyCheckedIn: boolean;
  streak: number;
  balance: number;
}> {
  const today = beijingDate();
  const yesterday = yesterdayBeijingDate();

  const user = await dbUser
    .prepare("SELECT points_balance, checkin_streak, last_checkin_date FROM users WHERE id = ?")
    .bind(userId)
    .first<{ points_balance: number; checkin_streak: number; last_checkin_date: string }>();

  if (!user) throw new Error("user_not_found");
  if (user.last_checkin_date === today) {
    return {
      awarded: 0,
      bonusAwarded: 0,
      alreadyCheckedIn: true,
      streak: user.checkin_streak,
      balance: user.points_balance,
    };
  }

  const nextStreak = user.last_checkin_date === yesterday ? user.checkin_streak + 1 : 1;
  const baseRes = await awardPoints(dbUser, {
    userId,
    eventType: "checkin",
    eventKey: `checkin:${today}`,
    points: POINT_RULES.CHECKIN_BASE,
    title: `每日签到（连续第 ${nextStreak} 天）`,
  });

  let bonusAwarded = 0;
  let finalBalance = baseRes.balance;

  if (baseRes.awarded > 0) {
    await dbUser
      .prepare("UPDATE users SET checkin_streak = ?, last_checkin_date = ? WHERE id = ?")
      .bind(nextStreak, today, userId)
      .run();

    if (nextStreak % 7 === 0) {
      const bonusRes = await awardPoints(dbUser, {
        userId,
        eventType: "checkin",
        eventKey: `checkin_streak7:${today}`,
        points: POINT_RULES.CHECKIN_STREAK_7_BONUS,
        title: `连续签到 ${nextStreak} 天额外奖励`,
      });
      bonusAwarded = bonusRes.awarded;
      finalBalance = bonusRes.balance;
    }
  }

  return {
    awarded: baseRes.awarded,
    bonusAwarded,
    alreadyCheckedIn: baseRes.alreadyClaimed,
    streak: nextStreak,
    balance: finalBalance,
  };
}

export async function checkAndAwardDailyGoal(dbUser: D1Database, userId: string, dailyGoal: number): Promise<number> {
  const today = beijingDate();
  // Count distinct questions answered today (Beijing time)
  const utcStart = new Date(`${today}T00:00:00+08:00`).toISOString();
  const row = await dbUser
    .prepare("SELECT count(DISTINCT question_id) AS cnt FROM attempts WHERE user_id = ? AND created_at >= ?")
    .bind(userId, utcStart)
    .first<{ cnt: number }>();

  if ((row?.cnt ?? 0) >= dailyGoal) {
    const res = await awardPoints(dbUser, {
      userId,
      eventType: "daily_goal",
      eventKey: `daily_goal:${today}`,
      points: POINT_RULES.DAILY_GOAL_BONUS,
      title: `达成每日 ${dailyGoal} 题练习目标`,
    });
    return res.awarded;
  }
  return 0;
}

export async function redeemReward(
  dbUser: D1Database,
  params: {
    userId: string;
    rewardId: string;
    contactWechat: string;
    recipientName?: string;
    recipientPhone?: string;
    shippingAddress?: string;
    note?: string;
  }
): Promise<{
  ok: true;
  redemptionId: string;
  voucherCode: string;
  balance: number;
  gxBalance: number;
  pointsSpent: number;
  gxCoinsSpent: number;
  rewardTitle: string;
} | { ok: false; error: string; status: number }> {
  const reward = await dbUser
    .prepare("SELECT * FROM reward_items WHERE id = ? AND is_active = 1 LIMIT 1")
    .bind(params.rewardId)
    .first<{
      id: string;
      title: string;
      points_cost: number;
      gx_coins_cost: number;
      pay_mode: "gx" | "points" | "both";
      stock: number;
      requires_shipping: number;
    }>();

  if (!reward) return { ok: false, error: "礼品不存在或已下架", status: 404 };
  if (reward.stock === 0) return { ok: false, error: "该礼品库存已兑完", status: 409 };
  if (reward.requires_shipping) {
    if (!params.recipientName?.trim() || !params.recipientPhone?.trim() || !params.shippingAddress?.trim()) {
      return { ok: false, error: "实物礼品请完整填写收件人、手机号与收货地址", status: 400 };
    }
  }

  const payMode = reward.pay_mode || "gx";
  const pointsNeeded = payMode === "points" || payMode === "both" ? Math.max(0, reward.points_cost || 0) : 0;
  const gxNeeded = payMode === "gx" || payMode === "both" ? Math.max(0, reward.gx_coins_cost || 0) : 0;

  const nowIso = new Date().toISOString();
  const bizDate = beijingDate();

  const redemptionId = `rdm_${randomHex(10)}`;
  const rawCode = randomHex(4).toUpperCase();
  const voucherCode = `RKGX-${rawCode.slice(0, 4)}-${rawCode.slice(4)}`;
  // Reserve stock and charge the member in the same transaction as the order.
  // Account deletion can then release exactly the reservations it removes.
  const hasOrder = "EXISTS (SELECT 1 FROM redemptions WHERE id = ?)";
  const stmts = [
    dbUser.prepare(
      `INSERT INTO redemptions
         (id, voucher_code, user_id, reward_id, reward_title, points_spent, gx_coins_spent, status,
          contact_wechat, recipient_name, recipient_phone, shipping_address, note, created_at, updated_at)
       SELECT ?, ?, u.id, r.id, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?
       FROM users u, reward_items r
       WHERE u.id = ? AND r.id = ? AND r.is_active = 1 AND r.stock <> 0
         AND u.points_balance >= ? AND u.gx_coins_balance >= ?`
    ).bind(redemptionId, voucherCode, reward.title, pointsNeeded, gxNeeded, params.contactWechat.trim(),
      (params.recipientName || "").trim(), (params.recipientPhone || "").trim(),
      (params.shippingAddress || "").trim(), (params.note || "").trim(), nowIso, nowIso,
      params.userId, reward.id, pointsNeeded, gxNeeded),
    dbUser.prepare(
      `UPDATE reward_items SET stock = CASE WHEN stock > 0 THEN stock - 1 ELSE stock END,
         redeemed_count = redeemed_count + 1 WHERE id = ? AND ${hasOrder}`
    ).bind(reward.id, redemptionId),
    dbUser.prepare(
      `UPDATE users SET points_balance = points_balance - ?, gx_coins_balance = round(gx_coins_balance - ?, 1),
         updated_at = ? WHERE id = ? AND ${hasOrder} RETURNING points_balance, gx_coins_balance`
    ).bind(pointsNeeded, gxNeeded, nowIso, params.userId, redemptionId),
  ];

  if (pointsNeeded > 0) {
    stmts.push(dbUser.prepare(
      `INSERT INTO point_ledger (id, user_id, event_type, event_key, delta, balance_after, title, biz_date, created_at)
       SELECT ?, id, 'redeem', ?, ?, points_balance, ?, ?, ? FROM users WHERE id = ? AND ${hasOrder}`
    ).bind(`pt_${randomHex(10)}`, `redeem:${redemptionId}`, -pointsNeeded, `商城兑换：${reward.title}`,
      bizDate, nowIso, params.userId, redemptionId));
  }
  if (gxNeeded > 0) {
    stmts.push(dbUser.prepare(
      `INSERT INTO gx_coin_ledger (id, user_id, event_type, event_key, delta, balance_after, title, biz_date, created_at)
       SELECT ?, id, 'spend', ?, ?, gx_coins_balance, ?, ?, ? FROM users WHERE id = ? AND ${hasOrder}`
    ).bind(`gx_${randomHex(10)}`, `spend:${redemptionId}`, -gxNeeded, `商城购物：${reward.title}`,
      bizDate, nowIso, params.userId, redemptionId));
  }

  const [, , charged] = await dbUser.batch<{ points_balance: number; gx_coins_balance: number }>(stmts);
  const balances = charged.results[0];
  if (!balances) {
    const available = await dbUser.prepare("SELECT stock FROM reward_items WHERE id = ? AND is_active = 1")
      .bind(reward.id).first<{ stock: number }>();
    if (!available) return { ok: false, error: "礼品不存在或已下架", status: 404 };
    if (available.stock === 0) return { ok: false, error: "该礼品库存已兑完", status: 409 };
    const error = payMode === "gx"
      ? `当前 GX 币不足（需 ${gxNeeded} 枚 GX 币）。当日学分超 500 且位列前 5 名，次日凌晨 01:00 自动发放 1 枚 GX 币！`
      : payMode === "both" ? `余额不足（需 ${gxNeeded} GX 币 + ${pointsNeeded} 学分），请继续冲榜攒币！`
      : `当前可用学分不足（需 ${pointsNeeded} 学分），请继续学习积累学分吧！`;
    return { ok: false, error, status: 400 };
  }

  return {
    ok: true,
    redemptionId,
    voucherCode,
    balance: balances.points_balance,
    gxBalance: balances.gx_coins_balance,
    pointsSpent: pointsNeeded,
    gxCoinsSpent: gxNeeded,
    rewardTitle: reward.title,
  };
}
