export const LEARNER_LEADERBOARD_ORDER =
  "u.points_lifetime DESC, u.gx_coins_lifetime DESC, u.checkin_streak DESC, u.created_at ASC, u.id ASC";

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
