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

export async function awardPoints(
  dbUser: D1Database,
  params: {
    userId: string;
    eventType: "checkin" | "read" | "attempt" | "review_pass" | "case_draft" | "daily_goal" | "errata" | "profile";
    eventKey: string;
    points: number;
    title: string;
    dailyCap?: number;
  }
): Promise<AwardResult> {
  const bizDate = beijingDate();

  // Check if already claimed
  const dup = await dbUser
    .prepare("SELECT id FROM point_ledger WHERE user_id = ? AND event_key = ? LIMIT 1")
    .bind(params.userId, params.eventKey)
    .first<{ id: string }>();

  const currentUser = await dbUser
    .prepare("SELECT points_balance FROM users WHERE id = ?")
    .bind(params.userId)
    .first<{ points_balance: number }>();
  const curBalance = currentUser?.points_balance ?? 0;

  if (dup) {
    return { awarded: 0, alreadyClaimed: true, capped: false, balance: curBalance, title: params.title };
  }

  // Enforce daily cap for repeatable categories
  if (params.dailyCap) {
    const todaySum = await dbUser
      .prepare("SELECT COALESCE(SUM(delta), 0) AS total FROM point_ledger WHERE user_id = ? AND event_type = ? AND biz_date = ? AND delta > 0")
      .bind(params.userId, params.eventType, bizDate)
      .first<{ total: number }>();
    const earnedToday = todaySum?.total ?? 0;
    if (earnedToday >= params.dailyCap) {
      return { awarded: 0, alreadyClaimed: false, capped: true, balance: curBalance, title: params.title };
    }
  }

  const ledgerId = `pt_${randomHex(10)}`;
  const nowIso = new Date().toISOString();

  // Insert ledger atomically; if unique constraint fires concurrently, do not credit balance
  const insertRes = await dbUser
    .prepare(
      `INSERT OR IGNORE INTO point_ledger (id, user_id, event_type, event_key, delta, balance_after, title, biz_date, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(ledgerId, params.userId, params.eventType, params.eventKey, params.points, curBalance + params.points, params.title, bizDate, nowIso)
    .run();

  if ((insertRes.meta?.changes ?? 0) === 0) {
    return { awarded: 0, alreadyClaimed: true, capped: false, balance: curBalance, title: params.title };
  }

  await dbUser
    .prepare(
      `UPDATE users
       SET points_balance = points_balance + ?,
           points_lifetime = points_lifetime + ?,
           updated_at = ?
       WHERE id = ?`
    )
    .bind(params.points, params.points, nowIso, params.userId)
    .run();

  const updated = await dbUser
    .prepare("SELECT points_balance FROM users WHERE id = ?")
    .bind(params.userId)
    .first<{ points_balance: number }>();
  const finalBalance = updated?.points_balance ?? curBalance + params.points;

  // Keep balance_after accurate if concurrent requests ran
  await dbUser
    .prepare("UPDATE point_ledger SET balance_after = ? WHERE id = ?")
    .bind(finalBalance, ledgerId)
    .run();

  return { awarded: params.points, alreadyClaimed: false, capped: false, balance: finalBalance, title: params.title };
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

  // 1. Atomic conditional dual-currency deduction (prevents race-condition negative balances)
  const deduct = await dbUser
    .prepare(
      `UPDATE users
       SET points_balance = points_balance - ?,
           gx_coins_balance = gx_coins_balance - ?,
           updated_at = ?
       WHERE id = ? AND points_balance >= ? AND gx_coins_balance >= ?`
    )
    .bind(pointsNeeded, gxNeeded, nowIso, params.userId, pointsNeeded, gxNeeded)
    .run();

  if ((deduct.meta?.changes ?? 0) === 0) {
    const errText =
      payMode === "gx"
        ? `当前 GX 币不足（需 ${gxNeeded} 枚 GX 币）。当日积分超 500 且位列前 5 名，次日凌晨 01:00 自动发放 1 枚 GX 币！`
        : payMode === "both"
        ? `余额不足（需 ${gxNeeded} GX 币 + ${pointsNeeded} 积分），请继续冲榜攒币！`
        : "当前可用积分不足，继续学习积累积分吧！";
    return { ok: false, error: errText, status: 400 };
  }

  // 2. Atomic stock deduction (if limited stock)
  if (reward.stock > 0) {
    const stockRes = await dbUser
      .prepare(
        `UPDATE reward_items
         SET stock = stock - 1, redeemed_count = redeemed_count + 1
         WHERE id = ? AND stock > 0`
      )
      .bind(reward.id)
      .run();

    if ((stockRes.meta?.changes ?? 0) === 0) {
      // Refund immediately if stock ran out between check and update
      await dbUser
        .prepare("UPDATE users SET points_balance = points_balance + ?, gx_coins_balance = gx_coins_balance + ? WHERE id = ?")
        .bind(pointsNeeded, gxNeeded, params.userId)
        .run();
      return { ok: false, error: "手慢了一步，该礼品刚刚兑完（已原路退回）", status: 409 };
    }
  } else {
    await dbUser
      .prepare("UPDATE reward_items SET redeemed_count = redeemed_count + 1 WHERE id = ?")
      .bind(reward.id)
      .run();
  }

  const userAfter = await dbUser
    .prepare("SELECT points_balance, gx_coins_balance FROM users WHERE id = ?")
    .bind(params.userId)
    .first<{ points_balance: number; gx_coins_balance: number }>();
  const balance = userAfter?.points_balance ?? 0;
  const gxBalance = userAfter?.gx_coins_balance ?? 0;

  const redemptionId = `rdm_${randomHex(10)}`;
  const rawCode = randomHex(4).toUpperCase();
  const voucherCode = `RKGX-${rawCode.slice(0, 4)}-${rawCode.slice(4, 8)}`;

  const stmts: D1PreparedStatement[] = [
    dbUser
      .prepare(
        `INSERT INTO redemptions
          (id, voucher_code, user_id, reward_id, reward_title, points_spent, gx_coins_spent, status, contact_wechat, recipient_name, recipient_phone, shipping_address, note, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        redemptionId,
        voucherCode,
        params.userId,
        reward.id,
        reward.title,
        pointsNeeded,
        gxNeeded,
        params.contactWechat.trim(),
        (params.recipientName || "").trim(),
        (params.recipientPhone || "").trim(),
        (params.shippingAddress || "").trim(),
        (params.note || "").trim(),
        nowIso,
        nowIso
      ),
  ];

  if (pointsNeeded > 0) {
    stmts.push(
      dbUser
        .prepare(
          `INSERT INTO point_ledger (id, user_id, event_type, event_key, delta, balance_after, title, biz_date, created_at)
           VALUES (?, ?, 'redeem', ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          `pt_${randomHex(10)}`,
          params.userId,
          `redeem:${redemptionId}`,
          -pointsNeeded,
          balance,
          `商城兑换：${reward.title}`,
          bizDate,
          nowIso
        )
    );
  }

  if (gxNeeded > 0) {
    stmts.push(
      dbUser
        .prepare(
          `INSERT INTO gx_coin_ledger (id, user_id, event_type, event_key, delta, balance_after, title, biz_date, created_at)
           VALUES (?, ?, 'spend', ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          `gx_${randomHex(10)}`,
          params.userId,
          `spend:${redemptionId}`,
          -gxNeeded,
          gxBalance,
          `商城购物：${reward.title}`,
          bizDate,
          nowIso
        )
    );
  }

  await dbUser.batch(stmts);

  return {
    ok: true,
    redemptionId,
    voucherCode,
    balance,
    gxBalance,
    pointsSpent: pointsNeeded,
    gxCoinsSpent: gxNeeded,
    rewardTitle: reward.title,
  };
}
