type QuestionProgress = { count: number; isCorrect: boolean };

export async function getQuestionProgress(
  db: D1Database,
  userId: string | undefined,
  questions: readonly { id: string }[],
) {
  const progress = new Map<string, QuestionProgress>();
  if (!userId || questions.length === 0) return progress;

  // The full-bank lists can exceed D1's limit on bound parameters.
  const { results } = await db.prepare(
    `WITH counts AS (
       SELECT question_id, count(*) AS attempt_count
       FROM attempts
       WHERE user_id = ?1 AND viewed_solution = 0
         AND question_id IN (SELECT value FROM json_each(?2))
       GROUP BY question_id
     )
     SELECT question_id, attempt_count, (
       SELECT a.is_correct FROM attempts a
       WHERE a.user_id = ?1 AND a.question_id = counts.question_id AND a.viewed_solution = 0
       ORDER BY a.created_at DESC, a.rowid DESC LIMIT 1
     ) AS is_correct
     FROM counts`
  ).bind(userId, JSON.stringify(questions.map(({ id }) => id)))
    .all<{ question_id: string; attempt_count: number; is_correct: number }>();

  for (const { question_id, attempt_count, is_correct } of results) {
    progress.set(question_id, { count: attempt_count, isCorrect: is_correct === 1 });
  }
  return progress;
}
