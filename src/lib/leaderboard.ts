export const LEARNER_LEADERBOARD_ORDER =
  "u.points_lifetime DESC, u.gx_coins_lifetime DESC, u.checkin_streak DESC, u.created_at ASC, u.id ASC";

export const DAILY_LEADERBOARD_SQL = `SELECT pl.user_id, u.nickname, u.avatar_url,
       SUM(pl.delta) AS daily_points, MAX(pl.created_at) AS last_at
     FROM point_ledger pl JOIN users u ON u.id = pl.user_id
     WHERE u.role = 'learner' AND pl.biz_date = ?1 AND pl.delta > 0
     GROUP BY pl.user_id
     HAVING SUM(pl.delta) > ?2
     ORDER BY daily_points DESC, last_at ASC, pl.user_id ASC
     LIMIT ?3`;

export async function getLearnerRank(db: D1Database, userId: string): Promise<number | null> {
  const row = await db.prepare(
    `WITH ranked AS (
       SELECT u.id, ROW_NUMBER() OVER (ORDER BY ${LEARNER_LEADERBOARD_ORDER}) AS position
       FROM users u
       WHERE u.role = 'learner'
     )
     SELECT position FROM ranked WHERE id = ?`,
  ).bind(userId).first<{ position: number }>();

  return row?.position ?? null;
}
