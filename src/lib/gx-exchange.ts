import { randomHex } from "./auth";
import { beijingDate } from "./points";

export const POINTS_PER_GX = 1000;
export const MAX_GX_EXCHANGE = Math.floor(Number.MAX_SAFE_INTEGER / POINTS_PER_GX);

interface ExchangeRow {
  balance: number;
  gxBalance: number;
  points_id: string | null;
  points_delta: number | null;
  points_after: number;
  gx_id: string;
  gx_delta: number;
  gx_after: number;
  created_at: string;
  biz_date: string;
}

export async function exchangePointsForGx(
  db: D1Database,
  userId: string,
  amount: number,
  requestId: string,
) {
  const points = amount * POINTS_PER_GX;
  const eventKey = `points_to_gx:${requestId}`;
  const pointsId = `pt_${randomHex(10)}`;
  const gxId = `gx_${randomHex(10)}`;
  const now = new Date();
  const createdAt = now.toISOString();
  const bizDate = beijingDate(now);
  const title = "学分兑换 GX 币";

  // A fresh ledger ID gates both balance changes and the GX record, even when the request is replayed.
  const recordPoints = db.prepare(
    `INSERT INTO point_ledger (id, user_id, event_type, event_key, delta, balance_after, title, biz_date, created_at)
     SELECT ?1, id, 'points_to_gx', ?2, -?3, points_balance - ?3, ?4, ?5, ?6
     FROM users WHERE id = ?7 AND points_balance >= ?3
     ON CONFLICT(user_id, event_key) DO NOTHING`,
  ).bind(pointsId, eventKey, points, title, bizDate, createdAt, userId);
  const updateWallet = db.prepare(
    `UPDATE users SET points_balance = points_balance - ?1, gx_coins_balance = round(gx_coins_balance + ?2, 1),
       gx_coins_lifetime = round(gx_coins_lifetime + ?2, 1), updated_at = ?3
     WHERE id = ?4 AND EXISTS (SELECT 1 FROM point_ledger WHERE id = ?5)`,
  ).bind(points, amount, createdAt, userId, pointsId);
  const recordGx = db.prepare(
    `INSERT INTO gx_coin_ledger (id, user_id, event_type, event_key, delta, balance_after, title, biz_date, created_at)
     SELECT ?, id, 'points_to_gx', ?, ?, gx_coins_balance, ?, ?, ?
     FROM users WHERE id = ? AND EXISTS (SELECT 1 FROM point_ledger WHERE id = ?)`,
  ).bind(gxId, eventKey, amount, title, bizDate, createdAt, userId, pointsId);
  const receipt = db.prepare(
    `SELECT u.points_balance AS balance, u.gx_coins_balance AS gxBalance,
       p.id AS points_id, p.delta AS points_delta, p.balance_after AS points_after,
       g.id AS gx_id, g.delta AS gx_delta, g.balance_after AS gx_after, g.biz_date, g.created_at
     FROM users u LEFT JOIN point_ledger p ON p.user_id = u.id AND p.event_key = ?1
     LEFT JOIN gx_coin_ledger g ON g.user_id = u.id AND g.event_key = ?1
     WHERE u.id = ?2`,
  ).bind(eventKey, userId);

  const [, , , result] = await db.batch<ExchangeRow>([recordPoints, updateWallet, recordGx, receipt]);
  const row = result.results[0];
  if (!row?.points_id) {
    return { ok: false as const, error: "可用学分不足，请核对最新余额。", balance: row?.balance, gxBalance: row?.gxBalance };
  }
  if (row.points_delta !== -points) {
    return { ok: false as const, error: "兑换数量已变更，请重新发起兑换。", balance: row.balance, gxBalance: row.gxBalance };
  }
  const entry = { event_type: "points_to_gx", title, created_at: row.created_at };
  return {
    ok: true as const,
    balance: row.balance,
    gxBalance: row.gxBalance,
    pointsEntry: { ...entry, id: row.points_id, delta: row.points_delta, balance_after: row.points_after },
    gxEntry: { ...entry, id: row.gx_id, delta: row.gx_delta, balance_after: row.gx_after, biz_date: row.biz_date, rank_no: null },
  };
}

export type GxExchangeResult = Awaited<ReturnType<typeof exchangePointsForGx>>;
