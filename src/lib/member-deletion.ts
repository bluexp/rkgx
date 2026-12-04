const freshSession = `SELECT user_id FROM sessions WHERE token_hash = ?
  AND julianday(expires_at) > julianday('now') AND julianday(created_at) >= julianday('now', '-15 minutes')`;

export async function canConfirmDeletion(db: D1Database, accountId: string, sessionHash: string) {
  return (await db.prepare(freshSession).bind(sessionHash).first<string>("user_id")) === accountId;
}

export async function deleteMemberAccount(db: D1Database, accountId: string, sessionHash: string) {
  // The view restricts deletion to learners. Recheck session ownership and age inside the write.
  return db.prepare(
    `DELETE FROM self_service_member_accounts WHERE id = ? AND id = (${freshSession}) RETURNING id`
  ).bind(accountId, sessionHash).first<string>("id");
}
