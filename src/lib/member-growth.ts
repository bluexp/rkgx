export async function readMemberGrowth(db: D1Database, userId: string) {
  const [account, reading, completions, attempts, reviews] = await Promise.all([
    db.prepare("SELECT created_at AS joined_at FROM users WHERE id = ?")
      .bind(userId)
      .first<{ joined_at: string }>(),
    db.prepare(
      `SELECT count(DISTINCT article_id) AS total, min(created_at) AS first_at
       FROM article_view_logs WHERE user_id = ? AND series IN ('study', 'notes')`,
    ).bind(userId).first<{ total: number; first_at: string | null }>(),
    db.prepare(
      `SELECT count(CASE WHEN event_type = 'read' THEN 1 END) AS total,
              min(CASE WHEN event_type = 'read' THEN created_at END) AS first_at,
              min(CASE WHEN event_type = 'review_pass' THEN created_at END) AS first_review_at
       FROM point_ledger WHERE user_id = ? AND event_type IN ('read', 'review_pass')`,
    ).bind(userId).first<{ total: number; first_at: string | null; first_review_at: string | null }>(),
    db.prepare(
      `SELECT count(*) AS total, count(CASE WHEN is_correct = 1 THEN 1 END) AS correct,
              min(created_at) AS first_at
       FROM attempts WHERE user_id = ?`,
    ).bind(userId).first<{ total: number; correct: number; first_at: string | null }>(),
    db.prepare("SELECT count(*) AS mastered FROM review_queue WHERE user_id = ? AND stage = 3")
      .bind(userId)
      .first<{ mastered: number }>(),
  ]);

  if (!account) return null;

  return {
    joinedAt: account.joined_at,
    readArticles: reading?.total ?? 0,
    completedArticles: completions?.total ?? 0,
    attempts: attempts?.total ?? 0,
    correct: attempts?.correct ?? 0,
    mastered: reviews?.mastered ?? 0,
    milestones: [
      { label: "注册小站", at: account.joined_at },
      { label: "第一次阅读笔记或改写版", at: reading?.first_at },
      { label: "第一次标记完读", at: completions?.first_at },
      { label: "第一次作答", at: attempts?.first_at },
      { label: "第一次通过错题复测", at: completions?.first_review_at },
    ],
  };
}
